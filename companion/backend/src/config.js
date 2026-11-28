import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const env = process.env;
export const cfg = {
  port: Number(env.PORT || 8787),
  token: env.APP_TOKEN || '',
  publicUrl: env.PUBLIC_URL || '',
  cookiesBrowser: env.YTDLP_COOKIES_BROWSER || '',   // e.g. chrome, safari, firefox (only when running on your own computer)
  geminiKey: env.GEMINI_API_KEY || '',
  groqKey: env.GROQ_API_KEY || '',
  geminiBase: env.GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta',
  groqBase: env.GROQ_BASE || 'https://api.groq.com/openai/v1',
  // Text + vision both default to Gemini 3.8 Flash. Fallbacks are tried automatically
  // if the primary model is unavailable or out of free quota.
  model: env.GEMINI_MODEL || 'gemini-3.8-flash',
  visionModel: env.GEMINI_VISION_MODEL || 'gemini-3.8-flash',
  fallbacks: (env.GEMINI_FALLBACK_MODELS || 'gemini-3.5-flash-lite,gemini-2.5-flash')
    .split(',').map(s => s.trim()).filter(Boolean),
  whisper: env.GROQ_WHISPER_MODEL || 'whisper-large-v3-turbo',
  dataDir: path.resolve(env.DATA_DIR || './data'),
  maxFrames: Number(env.MAX_FRAMES || 12),
  maxVideoMb: Number(env.MAX_VIDEO_MB || 120),
  maxMinutes: Number(env.MAX_MINUTES || 20),
  proxy: env.YTDLP_PROXY || '',
  cookiesText: env.INSTAGRAM_COOKIES || '',
  cookiesFile: env.COOKIES_FILE || '',
};

fs.mkdirSync(cfg.dataDir, { recursive: true });

/** Returns a path to a Netscape cookie file for yt-dlp, or '' if none configured. */
export function cookiesPath() {
  if (cfg.cookiesFile && fs.existsSync(cfg.cookiesFile)) return cfg.cookiesFile;
  if (!cfg.cookiesText) return '';
  const p = path.join(cfg.dataDir, 'cookies.txt');
  let text = cfg.cookiesText;
  if (!text.includes('\t') && /^[A-Za-z0-9+/=\s]+$/.test(text)) {
    try { text = Buffer.from(text, 'base64').toString('utf8'); } catch {}
  }
  text = text.replace(/\\n/g, '\n');
  fs.writeFileSync(p, text, { mode: 0o600 });
  return p;
}

export function lanUrl() {
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) return `http://${n.address}:${cfg.port}`;
  return `http://localhost:${cfg.port}`;
}
