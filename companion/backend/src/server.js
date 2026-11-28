import express from 'express';
import cors from 'cors';
import multer from 'multer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cfg, lanUrl } from './config.js';
import { store, profile } from './store.js';
import { gemini, inline, ApiError, parseJson } from './gemini.js';
import { transcribe } from './groq.js';
import { toolVersions, isVideoUrl } from './media.js';
import { processVideoUrl, processFile, processText, processListen, analyzeAndSave, stageLabel } from './pipeline.js';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: true, allowedHeaders: ['Content-Type', 'Authorization'] }));
app.use(express.json({ limit: '30mb' }));
const upload = multer({ dest: path.join(os.tmpdir(), 'cmp-up'), limits: { fileSize: (cfg.maxVideoMb + 10) * 1024 * 1024, files: 40 } });

// ---------- helpers ----------
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(e => fail(res, e));
function fail(res, e) {
  const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
  if (status >= 500) console.error('[error]', e.code || '', e.message);
  res.status(status).json({ error: { code: e.code || 'ERROR', message: e.message || 'Something went wrong.' } });
}
function auth(req, res, next) {
  if (!cfg.token) return next();
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
  const a = Buffer.from(String(t || '')), b = Buffer.from(cfg.token);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  res.status(401).json({ error: { code: 'BAD_TOKEN', message: 'The access token is wrong.' } });
}

// ---------- jobs (processing takes 20-90 s, so clients poll) ----------
const jobs = new Map();
function startJob(run) {
  const id = crypto.randomBytes(6).toString('hex');
  const job = { id, status: 'running', stage: 'download', label: 'Starting', percent: 2, createdAt: Date.now() };
  jobs.set(id, job);
  const stage = (name, pct, extra) => { job.stage = name; job.label = stageLabel[name] || name; job.percent = pct; if (extra && extra.transcript) job.partial = extra.transcript; };
  run(stage).then(item => { job.status = 'done'; job.percent = 100; job.item = item; })
    .catch(e => { console.error('[job]', e.code || '', e.message); job.status = 'error'; job.error = { code: e.code || 'ERROR', message: e.message || 'Something went wrong.' }; });
  return id;
}
setInterval(() => { const old = Date.now() - 3600e3; for (const [k, j] of jobs) if (j.createdAt < old) jobs.delete(k); }, 600e3).unref();

// ---------- routes ----------
app.get('/api/health', wrap(async (req, res) => {
  const t = await toolVersions();
  res.json({ ok: true, name: 'companion', version: '1.0.0', authRequired: !!cfg.token, gemini: !!cfg.geminiKey, groq: !!cfg.groqKey, model: cfg.model, visionModel: cfg.visionModel, ytdlp: t.ytdlp, ffmpeg: !!t.ffmpeg, items: store.all().length });
}));

app.use('/api', auth);

// Save a link (video link or web page)
const saveHandler = wrap(async (req, res) => {
  const { url = '', text = '', title = '', selection = '', note = '' } = req.body || {};
  const u = String(url).trim();
  if (!u && !text && !selection) throw new ApiError('Send a link or some text to save.', 'BAD_REQUEST', 400);
  if (u && !/^https?:\/\//i.test(u)) throw new ApiError('That does not look like a web link.', 'BAD_URL', 400);
  const existing = u && store.all().find(i => i.url === u && i.status === 'complete');
  if (existing && !req.body.force) return res.json({ jobId: startJob(async () => existing), existing: true });
  const id = startJob((stage) => (!text && !selection && isVideoUrl(u)) ? processVideoUrl({ url: u, note, stage }) : processText({ url: u, title, text, selection, note, stage }));
  res.json({ jobId: id });
});
app.post('/api/save', saveHandler);
app.post('/api/reels', saveHandler);

// Upload a video/audio file manually
app.post('/api/reels/upload', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new ApiError('No file received.', 'BAD_REQUEST', 400);
  const ext = path.extname(req.file.originalname || '') || '.mp4';
  const file = req.file.path + ext; fs.renameSync(req.file.path, file);
  const { url = '', title = '', caption = '' } = req.body || {};
  const id = startJob(async (stage) => { try { return await processFile({ file, url, title, caption, source: url ? 'upload' : 'upload', stage }); } finally { fs.rm(file, () => {}); } });
  res.json({ jobId: id });
}));

// Listen-along session from the Android app: wav audio + screen frames
app.post('/api/listen', upload.fields([{ name: 'audio', maxCount: 1 }, { name: 'frames', maxCount: 30 }]), wrap(async (req, res) => {
  const audio = req.files?.audio?.[0]; const frames = req.files?.frames || [];
  const af = audio ? audio.path + '.wav' : null; if (audio) fs.renameSync(audio.path, af);
  const ff = frames.map(f => { const p = f.path + '.jpg'; fs.renameSync(f.path, p); return p; });
  const id = startJob(async (stage) => { try { return await processListen({ audio: af, frames: ff, stage, title: req.body?.title || 'Listening session' }); } finally { [af, ...ff].filter(Boolean).forEach(p => fs.rm(p, () => {})); } });
  res.json({ jobId: id });
}));

app.get('/api/jobs/:id', (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j) return res.status(404).json({ error: { code: 'NO_JOB', message: 'That job is gone. Start again.' } });
  res.json(j);
});

// Library
app.get('/api/items', (req, res) => {
  const list = store.search(req.query.q, Math.min(Number(req.query.limit) || 500, 2000));
  res.json({ items: req.query.full ? list : list.map(({ transcript, ...rest }) => rest) });
});
app.get('/api/items/:id', (req, res) => { const it = store.get(req.params.id); it ? res.json(it) : res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }); });
app.patch('/api/items/:id', (req, res) => {
  const it = store.get(req.params.id); if (!it) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
  const { title, tags, note } = req.body || {};
  if (typeof title === 'string') it.title = title.slice(0, 160);
  if (Array.isArray(tags)) it.tags = tags.slice(0, 12).map(String);
  if (typeof note === 'string') it.note = note.slice(0, 4000);
  it.updatedAt = Date.now(); store.upsert(it); res.json(it);
});
app.delete('/api/items/:id', (req, res) => res.json({ deleted: store.remove(req.params.id) }));
app.post('/api/items/import', (req, res) => res.json({ merged: store.merge(req.body?.items) }));

// Speech to text (Groq Whisper)
app.post('/api/transcribe', upload.single('audio'), wrap(async (req, res) => {
  if (!req.file) throw new ApiError('No audio received.', 'BAD_REQUEST', 400);
  const ext = path.extname(req.file.originalname || '') || '.m4a';
  const file = req.file.path + ext; fs.renameSync(req.file.path, file);
  try { res.json(await transcribe(file, { language: req.body?.language || undefined })); } finally { fs.rm(file, () => {}); }
}));

// Chat (Gemini). Client sends history + the most relevant library items as context.
const CHAT_SYSTEM = `You are Companion, a warm, sharp personal assistant that lives on the user's phone. You are having an ongoing conversation with ONE person.
Style: talk like a smart, kind friend. Simple words, short paragraphs, no jargon, no emojis, no markdown headings or asterisks.
Conversation: you can see the earlier messages, so use them. Understand follow-ups like "that one", "the second", "why?", "do it". When a request is vague, make a sensible assumption and answer, then ask ONE short follow-up question if it would help. Never ask several questions at once.
Memory: MEMORY lists things you already know about the user and a summary of older conversation. Use it naturally; do not recite it. Never claim to remember something that is not in MEMORY or this conversation.
Library: CONTEXT holds items the user saved (video summaries, steps, picks, transcripts). When you use one, name it. If the answer is not there, say so briefly and answer from general knowledge. If the user asks "how do I do this" about a saved item, give clear numbered steps.
Replies are often read aloud: keep them to a few sentences unless the user asks for detail. Reply in the user's language.`;

app.post('/api/chat', wrap(async (req, res) => {
  const { messages = [], context = [], image, web = false, memory = {} } = req.body || {};
  const msgs = messages.filter(m => m && typeof m.text === 'string' && m.text.trim()).slice(-30);
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') throw new ApiError('Say something first.', 'BAD_REQUEST', 400);
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  const contents = msgs.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text.slice(0, 6000) }] }));
  const ctx = (context || []).slice(0, 6).map((c, i) => `[${i + 1}] ${c.title}\n${c.summary || ''}\n${(c.recommendations || []).map(r => '- ' + r.name + (r.why ? ': ' + r.why : '')).join('\n')}${(c.steps || []).length ? '\nSteps:\n' + c.steps.map((s, n) => `${n + 1}. ${s.title}${s.detail ? ' - ' + s.detail : ''}`).join('\n') : ''}${(c.facts || []).length ? '\nFacts: ' + c.facts.join('; ') : ''}${c.transcript ? '\nTranscript: ' + String(c.transcript).slice(0, 7000) : ''}`.slice(0, 9500)).join('\n\n');
  const mem = [(memory.facts || []).length ? 'Known about the user:\n' + memory.facts.slice(0, 50).map(f => '- ' + f).join('\n') : '', memory.summary ? 'Summary of earlier conversation:\n' + String(memory.summary).slice(0, 3000) : ''].filter(Boolean).join('\n\n');
  const now = `Today is ${new Date().toDateString()}.`;
  const last = contents[contents.length - 1];
  if (ctx || mem) last.parts.unshift({ text: `${now}\n${mem ? 'MEMORY:\n' + mem + '\n\n' : ''}${ctx ? "CONTEXT (user's saved library):\n" + ctx + '\n\n' : ''}USER MESSAGE:\n` });
  let model = cfg.model;
  if (image?.data) { last.parts.push({ inlineData: { mimeType: image.mimeType || 'image/jpeg', data: image.data } }); model = cfg.visionModel; }
  const r = await gemini({ model, system: CHAT_SYSTEM, contents, search: !!web, thinking: 'low', maxOutputTokens: 3072 });
  res.json({ reply: r.text.trim(), sources: r.sources, model: r.model });
}));

// Long-term memory: distil durable facts about the user, and fold old messages into a short summary.
app.post('/api/memory', wrap(async (req, res) => {
  const { facts = [], summary = '', recent = [], fold = [] } = req.body || {};
  const fmt = (a) => a.filter(m => m && m.text).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.text).slice(0, 700)}`).join('\n');
  const prompt = `You maintain the long-term memory of a personal assistant.
CURRENT FACTS ABOUT THE USER:\n${facts.map(f => '- ' + f).join('\n') || '(none)'}
CURRENT SUMMARY OF OLDER CONVERSATION:\n${summary || '(none)'}
${fold.length ? 'OLDER MESSAGES TO FOLD INTO THE SUMMARY:\n' + fmt(fold) + '\n' : ''}${recent.length ? 'LATEST MESSAGES (look here for new durable facts):\n' + fmt(recent) + '\n' : ''}
Return ONLY JSON: {"facts":[...], "summary":"..."}
Rules: facts are short, durable, about the user (name, language, goals, preferences, projects, tastes, things they asked you to remember). Max 40, merge duplicates, drop outdated or contradicted ones. Never store secrets, passwords or one-off questions. The summary (max 120 words) keeps what matters from the conversation so far: topics, decisions, open questions.`;
  const r = await gemini({ model: cfg.model, contents: [{ role: 'user', parts: [{ text: prompt }] }], json: true, thinking: 'low', maxOutputTokens: 2048 });
  let j; try { j = parseJson(r.text); } catch { return res.json({ facts, summary }); }
  res.json({ facts: (Array.isArray(j.facts) ? j.facts : facts).map(String).slice(0, 40), summary: String(j.summary ?? summary).slice(0, 1500) });
}));
app.get('/api/profile', (req, res) => res.json(profile.get()));
app.put('/api/profile', (req, res) => { const b = req.body || {}; res.json(profile.set({ facts: (b.facts || []).slice(0, 40).map(String), summary: String(b.summary || '').slice(0, 1500), updated: Number(b.updated) || Date.now() })); });

// Vision: analyze a screenshot / photo with gemini-3.8-flash
app.post('/api/vision', wrap(async (req, res) => {
  const { image, prompt = '', save = false } = req.body || {};
  if (!image?.data) throw new ApiError('Send an image.', 'BAD_REQUEST', 400);
  const mimeType = image.mimeType || 'image/jpeg';
  if (save) {
    const thumb = image.data.length < 150000 ? `data:${mimeType};base64,${image.data}` : '';
    const id = startJob((stage) => analyzeAndSave({ source: 'image', title: 'Screenshot', caption: prompt, image: { buffer: Buffer.from(image.data, 'base64'), mimeType }, thumb, stage }));
    return res.json({ jobId: id });
  }
  const q = prompt.trim() || 'Describe what is in this image. Read any text in it. Then say what is useful or interesting about it.';
  const r = await gemini({ model: cfg.visionModel, system: CHAT_SYSTEM, contents: [{ role: 'user', parts: [{ text: q }, { inlineData: { mimeType, data: image.data } }] }], thinking: 'low', maxOutputTokens: 2048 });
  res.json({ reply: r.text.trim(), model: r.model });
}));

app.use('/api', (req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint.' } }));

// Optional: serve the web UI (so you can also open the server URL in any browser)
const here = path.dirname(fileURLToPath(import.meta.url));
for (const dir of [process.env.WEB_DIR, path.join(here, '../public'), path.join(here, '../../web')].filter(Boolean)) {
  if (fs.existsSync(path.join(dir, 'index.html'))) { app.use(express.static(dir)); console.log('Serving web UI from', dir); break; }
}

app.listen(cfg.port, '0.0.0.0', () => {
  console.log(`Companion backend listening on :${cfg.port}`);
  console.log(`  Gemini key: ${cfg.geminiKey ? 'set' : 'MISSING'}   Groq key: ${cfg.groqKey ? 'set' : 'MISSING'}   Token: ${cfg.token ? 'set' : 'none (open server!)'}`);
  console.log(`  Models: ${cfg.model} (text), ${cfg.visionModel} (vision), fallbacks: ${cfg.fallbacks.join(', ')}`);
  const base = cfg.publicUrl || lanUrl();
  const code = Buffer.from(JSON.stringify({ u: base, t: cfg.token })).toString('base64');
  console.log(`\n  CONNECTION CODE (paste into the app):\n  ${code}\n`);
});
