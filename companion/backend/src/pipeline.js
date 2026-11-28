import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg } from './config.js';
import { gemini, parseJson, inline, ApiError } from './gemini.js';
import { transcribe } from './groq.js';
import * as media from './media.js';
import { store } from './store.js';

const SYSTEM = `You are the analysis engine of a personal knowledge assistant.
You receive material from ONE short video or post: its caption, an audio transcript, and still frames sampled in time order.
Use ALL of it. The transcript carries spoken facts; the frames reveal on-screen text, titles, lists, product names, app screens.
Reply with ONLY a JSON object (no markdown) with exactly these keys:
{
 "title": "short clear title, max 8 words",
 "kind": "recommendations" | "tutorial" | "strategy" | "ai_tools" | "facts" | "news" | "other",
 "summary": "2-4 plain sentences, max 70 words",
 "key_points": ["the most useful points, each one sentence"],
 "recommendations": [{"name": "exact title/name", "type": "movie|book|app|tool|place|product|person|other", "why": "one short sentence", "year": "if known else empty"}],
 "steps": [{"title": "short imperative title", "detail": "one or two sentences that make the step doable"}],
 "facts": ["concrete facts, numbers, names worth remembering"],
 "entities_to_research": [{"name": "AI model, tool, product, book, term or person worth looking up", "kind": "..."}],
 "tags": ["3-6 lowercase topic tags"],
 "language": "ISO code of the main language"
}
Rules:
- Be faithful. Never invent items that are not in the material. If a list is only visible on screen, read it from the frames.
- "recommendations": include EVERY item that is recommended (all five movies, all tools...). Empty array if none.
- "steps": fill whenever the content teaches something or explains a strategy/process. Make them ordered, numbered by array position, specific and actionable. Empty array if the content has no process.
- "entities_to_research": only things the viewer would want to look up (max 6). Empty array if none.
- Write in the same language as the content, simple words.`;

const stageLabel = { download: 'Getting the video', audio: 'Extracting the sound', transcribe: 'Listening', frames: 'Watching', analyze: 'Understanding', research: 'Searching the web', save: 'Saving' };

function newId() { return crypto.randomBytes(8).toString('hex'); }
export function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cmp-')); }
export function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

const cap = (a, n) => (Array.isArray(a) ? a.slice(0, n) : []);
const str = (v, n = 600) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

function normalize(a) {
  return {
    title: str(a.title, 120) || 'Untitled',
    kind: ['recommendations', 'tutorial', 'strategy', 'ai_tools', 'facts', 'news', 'other'].includes(a.kind) ? a.kind : 'other',
    summary: str(a.summary, 900),
    key_points: cap(a.key_points, 12).map(x => str(x, 300)).filter(Boolean),
    recommendations: cap(a.recommendations, 30).map(r => ({ name: str(r?.name, 140), type: str(r?.type, 24), why: str(r?.why, 300), year: str(r?.year, 8) })).filter(r => r.name),
    steps: cap(a.steps, 30).map(s => ({ title: str(s?.title, 140), detail: str(s?.detail, 500) })).filter(s => s.title),
    facts: cap(a.facts, 20).map(x => str(x, 300)).filter(Boolean),
    entities: cap(a.entities_to_research, 6).map(e => ({ name: str(e?.name, 80), kind: str(e?.kind, 30) })).filter(e => e.name),
    tags: cap(a.tags, 8).map(x => str(x, 24).toLowerCase()).filter(Boolean),
    language: str(a.language, 8),
  };
}

async function research(entities, context) {
  const names = entities.map(e => e.name).join('; ');
  const prompt = `Look these up on the web and explain each one simply for a normal person: ${names}.\nContext (what the video was about): ${context}\nReturn ONLY a JSON array, one object per item: [{"name":"","what":"what it is in one sentence","uses":"what it is good for, 1-2 sentences","link":"official website if you found one, else empty"}]`;
  const r = await gemini({ model: cfg.model, contents: [{ role: 'user', parts: [{ text: prompt }] }], search: true, thinking: 'low' });
  let items = [];
  try { items = parseJson(r.text); } catch {}
  if (!Array.isArray(items)) items = [];
  return {
    items: items.slice(0, 8).map(x => ({ name: str(x.name, 80), what: str(x.what, 300), uses: str(x.uses, 400), link: str(x.link, 300) })).filter(x => x.name),
    sources: r.sources.slice(0, 8),
    raw: items.length ? '' : r.text.slice(0, 1500),
  };
}

/**
 * Core: turn material (caption + transcript + frames) into a saved library item.
 * stage(name, percent) is called as work proceeds.
 */
export async function analyzeAndSave({ url = '', source, title = '', caption = '', transcript = '', frames = [], thumb = '', duration = 0, warnings = [], stage = () => {}, note = '', image = null }) {
  stage('analyze', 70);
  const parts = [{ text: `SOURCE LINK: ${url || 'none'}\nORIGINAL TITLE: ${title || 'none'}\nCAPTION / DESCRIPTION:\n${caption || '(none)'}\n\nAUDIO TRANSCRIPT:\n${transcript ? transcript.slice(0, 24000) : '(no speech was heard)'}\n${note ? '\nUSER NOTE: ' + note + '\n' : ''}\nThe following ${frames.length + (image ? 1 : 0)} image(s) are still frames in time order.` }];
  for (const f of frames) parts.push(inline(fs.readFileSync(f), 'image/jpeg'));
  if (image) parts.push(inline(image.buffer, image.mimeType));
  const r = await gemini({ model: frames.length || image ? cfg.visionModel : cfg.model, system: SYSTEM, contents: [{ role: 'user', parts }], json: true, thinking: 'low' });
  let a; try { a = normalize(parseJson(r.text)); } catch { throw new ApiError('Gemini answered in an unexpected format. Please try again.', 'BAD_JSON', 502); }

  let res = null;
  if (a.entities.length && cfg.geminiKey) {
    stage('research', 85);
    try { res = await research(a.entities, a.summary || a.title); } catch (e) { warnings.push('Online search was skipped: ' + e.message); }
  }
  stage('save', 96);
  const now = Date.now();
  const item = {
    id: newId(), createdAt: now, updatedAt: now, source, url, title: a.title, kind: a.kind, summary: a.summary,
    key_points: a.key_points, recommendations: a.recommendations, steps: a.steps, facts: a.facts, tags: a.tags, language: a.language,
    research: res, transcript, caption: caption.slice(0, 3000), duration: Math.round(duration), thumb,
    status: warnings.length ? 'partial' : 'complete', warnings, model: r.model,
  };
  store.upsert(item);
  return item;
}

/** Video/audio file already on disk -> item */
export async function processFile({ file, url = '', source = 'upload', title = '', caption = '', stage = () => {}, warnings = [], workDir, audioOnly = false }) {
  const dir = workDir || tmpDir();
  try {
    const info = await media.probe(file);
    if (audioOnly) warnings.push('Only the sound could be downloaded, so I used the transcript and caption (no pictures).');
    if (info.duration > cfg.maxMinutes * 60) warnings.push(`Only the first ${cfg.maxMinutes} minutes were used.`);
    let transcript = '';
    if (info.hasAudio) {
      stage('audio', 25);
      const mp3 = await media.extractAudio(file, path.join(dir, 'audio.mp3'));
      const vol = await media.meanVolume(mp3);
      if (vol < -55) warnings.push('The sound was silent, so only the pictures were used.');
      else { stage('transcribe', 40); try { transcript = (await transcribe(mp3)).text; stage('transcribe', 50, { transcript: transcript.slice(0, 600) }); } catch (e) { if (e.code === 'NO_GROQ_KEY' || e.code === 'BAD_GROQ_KEY') throw e; warnings.push('Speech-to-text failed: ' + e.message); } }
    } else if (info.hasVideo) warnings.push('This video has no sound.');
    let frames = [], thumb = '';
    if (info.hasVideo) {
      stage('frames', 55);
      const fdir = path.join(dir, 'frames'); fs.mkdirSync(fdir, { recursive: true });
      frames = await media.extractFrames(file, fdir, info.duration);
      if (frames[0]) thumb = await media.thumbDataUrl(frames[0], dir);
    }
    return await analyzeAndSave({ url, source, title, caption, transcript, frames, thumb, duration: info.duration, warnings, stage });
  } finally { if (!workDir) cleanup(dir); }
}

/** A share link (Instagram Reel, TikTok, YouTube...) -> item */
export async function processVideoUrl({ url, note = '', stage = () => {} }) {
  const dir = tmpDir();
  try {
    stage('download', 8);
    let dl;
    try { dl = await media.download(url, dir); }
    catch (e) {
      if (e.code !== 'NEEDS_UPLOAD') throw e;
      // Fallback: public caption only
      const meta = await media.fetchMeta(url);
      if (meta.description || meta.title) {
        const warnings = [e.message + ' I used the public caption only. Upload the video to get the full result.'];
        return await analyzeAndSave({ url, source: sourceOf(url), title: meta.title, caption: meta.description, warnings, stage, note });
      }
      throw e;
    }
    const caption = [dl.info.description, dl.info.uploader ? 'Posted by ' + dl.info.uploader : ''].filter(Boolean).join('\n');
    return await processFile({ file: dl.file, url, source: sourceOf(url), title: dl.info.title || '', caption, stage, workDir: dir, audioOnly: dl.audioOnly });
  } finally { cleanup(dir); }
}

/** Plain web page text (Chrome extension or a normal link) -> item */
export async function processText({ url = '', title = '', text = '', selection = '', stage = () => {}, note = '' }) {
  stage('download', 10);
  if (!text && url) { const p = await media.fetchPageText(url); text = p.text; title = title || p.title; }
  if (!text && !selection) throw new ApiError('There was no readable text on that page.', 'NO_TEXT', 422);
  const body = (selection ? 'SELECTED BY USER:\n' + selection.slice(0, 8000) + '\n\nPAGE:\n' : '') + text.slice(0, 30000);
  return await analyzeAndSave({ url, source: 'page', title, caption: body, stage, note });
}

/** Screen-listening session: wav audio + screen frames -> item */
export async function processListen({ audio, frames, stage = () => {}, title = 'Listening session' }) {
  const dir = tmpDir();
  try {
    const warnings = []; let transcript = '';
    if (audio) {
      stage('audio', 25);
      const mp3 = await media.extractAudio(audio, path.join(dir, 'audio.mp3'));
      const vol = await media.meanVolume(mp3);
      if (vol < -55) warnings.push('No sound could be captured. Some apps (and DRM video) block Android audio capture, so only the screen pictures were used.');
      else { stage('transcribe', 40); transcript = (await transcribe(mp3)).text; }
    }
    if (!transcript && !frames.length) throw new ApiError('Nothing was captured (no sound and no pictures).', 'NOTHING', 422);
    let thumb = '';
    if (frames[0]) thumb = await media.thumbDataUrl(frames[0], dir);
    return await analyzeAndSave({ source: 'listen', title, transcript, frames: frames.slice(0, cfg.maxFrames), thumb, warnings, stage });
  } finally { cleanup(dir); }
}

function sourceOf(u) { try { const h = new URL(u).hostname; return /instagram/.test(h) ? 'instagram' : /tiktok/.test(h) ? 'tiktok' : /youtu/.test(h) ? 'youtube' : 'link'; } catch { return 'link'; } }

export { stageLabel };
