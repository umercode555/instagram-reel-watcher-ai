import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.js';
import { ApiError } from './gemini.js';

const MIME = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.wav': 'audio/wav', '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.aac': 'audio/aac' };

/** Transcribe an audio file with Groq Whisper. Max 25 MB on the free tier. */
export async function transcribe(file, { language } = {}) {
  if (!cfg.groqKey) throw new ApiError('The server has no GROQ_API_KEY yet. Add it in the server settings.', 'NO_GROQ_KEY', 500);
  const size = fs.statSync(file).size;
  if (size > 25 * 1024 * 1024) throw new ApiError('Audio is larger than the 25 MB Groq limit.', 'AUDIO_TOO_BIG', 413);
  const ext = path.extname(file).toLowerCase();
  for (let attempt = 0; attempt < 3; attempt++) {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)], { type: MIME[ext] || 'application/octet-stream' }), 'audio' + (ext || '.mp3'));
    form.append('model', cfg.whisper);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    if (language) form.append('language', language);
    let res;
    try {
      res = await fetch(`${cfg.groqBase}/audio/transcriptions`, {
        method: 'POST', headers: { Authorization: `Bearer ${cfg.groqKey}` }, body: form, signal: AbortSignal.timeout(120000),
      });
    } catch (e) { throw new ApiError('Could not reach Groq: ' + e.message, 'NETWORK', 502); }
    if (res.status === 429 && attempt < 2) {
      const wait = Number(res.headers.get('retry-after')) || 6;
      await new Promise(r => setTimeout(r, Math.min(wait, 20) * 1000)); continue;
    }
    const raw = await res.text();
    if (!res.ok) {
      let msg = raw; try { msg = JSON.parse(raw).error?.message || raw; } catch {}
      if (res.status === 401) throw new ApiError('Your Groq API key is not valid. Check GROQ_API_KEY.', 'BAD_GROQ_KEY', 401);
      if (res.status === 429) throw new ApiError('Groq speech limit reached for now. Try again in a minute.', 'QUOTA', 429);
      throw new ApiError(`Groq ${res.status}: ${String(msg).slice(0, 200)}`, 'GROQ_' + res.status, res.status);
    }
    const data = JSON.parse(raw);
    return { text: (data.text || '').trim(), language: data.language || '', duration: data.duration || 0 };
  }
  throw new ApiError('Groq failed', 'GROQ', 502);
}
