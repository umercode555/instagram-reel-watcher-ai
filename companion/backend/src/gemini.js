import { cfg } from './config.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export class ApiError extends Error {
  constructor(message, code = 'API_ERROR', status = 500) { super(message); this.code = code; this.status = status; }
}

export function parseJson(text) {
  if (!text) throw new Error('empty');
  let t = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  const c = t.indexOf('['), d = t.lastIndexOf(']');
  if (a >= 0 && b > a && (c < 0 || a < c)) return JSON.parse(t.slice(a, b + 1));
  if (c >= 0 && d > c) return JSON.parse(t.slice(c, d + 1));
  throw new Error('no json');
}

/**
 * Calls Gemini generateContent.
 * - contents: [{role:'user'|'model', parts:[{text}|{inlineData:{mimeType,data}}]}]
 * - model fallbacks and "thinking" fallback are handled automatically.
 */
export async function gemini({ model = cfg.model, system, contents, json = false, search = false, thinking = 'low', maxOutputTokens = 8192 }) {
  if (!cfg.geminiKey) throw new ApiError('The server has no GEMINI_API_KEY yet. Add it in the server settings.', 'NO_GEMINI_KEY', 500);
  const models = [model, ...cfg.fallbacks.filter(m => m !== model)];
  let last;
  for (const m of models) {
    for (const useThinking of (thinking ? [true, false] : [false])) {
      const body = { contents, generationConfig: { maxOutputTokens } };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      if (json) body.generationConfig.responseMimeType = 'application/json';
      if (useThinking) body.generationConfig.thinkingConfig = { thinkingLevel: thinking };
      if (search) body.tools = [{ googleSearch: {} }];
      let res, raw;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          res = await fetch(`${cfg.geminiBase}/models/${m}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.geminiKey },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(120000),
          });
        } catch (e) { last = new ApiError('Could not reach Gemini: ' + e.message, 'NETWORK', 502); break; }
        raw = await res.text();
        if (res.status === 503 && attempt === 0) { await sleep(2000); continue; }
        break;
      }
      if (!res) continue;
      if (res.ok) {
        let data; try { data = JSON.parse(raw); } catch { last = new ApiError('Bad response from Gemini', 'BAD_RESPONSE', 502); continue; }
        const cand = data.candidates?.[0];
        const text = (cand?.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('');
        if (!text) {
          last = new ApiError(data.promptFeedback?.blockReason ? 'Gemini blocked this content (' + data.promptFeedback.blockReason + ').' : 'Gemini returned an empty answer.', 'EMPTY', 502);
          break;
        }
        const sources = [];
        for (const ch of cand?.groundingMetadata?.groundingChunks || []) {
          if (ch.web?.uri && !sources.find(s => s.url === ch.web.uri)) sources.push({ title: ch.web.title || ch.web.uri, url: ch.web.uri });
        }
        return { text, sources, model: m };
      }
      let msg = raw; try { msg = JSON.parse(raw).error?.message || raw; } catch {}
      last = new ApiError(`Gemini (${m}) ${res.status}: ${String(msg).slice(0, 300)}`, 'GEMINI_' + res.status, res.status);
      if (res.status === 400 && /api key|API_KEY/i.test(msg)) throw new ApiError('Your Gemini API key is not valid. Check GEMINI_API_KEY.', 'BAD_GEMINI_KEY', 401);
      if (res.status === 400 && useThinking) continue;      // retry same model without thinking config
      break;                                                // otherwise move to next model
    }
  }
  if (last?.status === 429) throw new ApiError('Gemini free limit reached for now. Wait a minute (or until tomorrow) and try again.', 'QUOTA', 429);
  throw last || new ApiError('Gemini failed', 'GEMINI', 502);
}

export const inline = (buf, mimeType) => ({ inlineData: { mimeType, data: Buffer.from(buf).toString('base64') } });
