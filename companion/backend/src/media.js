import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { cfg, cookiesPath } from './config.js';
import { ApiError } from './gemini.js';

export function run(cmd, args, { timeout = 240000 } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '';
    let p;
    try { p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ code: -1, stdout: '', stderr: String(e) }); }
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, timeout);
    p.stdout.on('data', d => { out += d; if (out.length > 4e6) out = out.slice(-2e6); });
    p.stderr.on('data', d => { err += d; if (err.length > 4e6) err = err.slice(-2e6); });
    p.on('error', e => { clearTimeout(t); resolve({ code: -1, stdout: out, stderr: String(e) }); });
    p.on('close', code => { clearTimeout(t); resolve({ code, stdout: out, stderr: err }); });
  });
}

const YTDLP = process.env.YTDLP_BIN || 'yt-dlp';

export async function toolVersions() {
  const y = await run(YTDLP, ['--version'], { timeout: 8000 });
  const f = await run('ffmpeg', ['-version'], { timeout: 8000 });
  return { ytdlp: y.code === 0 ? y.stdout.trim() : null, ffmpeg: f.code === 0 ? f.stdout.split('\n')[0].slice(0, 40) : null };
}

/** Download with yt-dlp. Tries video first, then audio-only (like a plain `bestaudio` download). */
export async function download(url, dir) {
  const base = ['--no-playlist', '--no-warnings', '--no-progress', '--socket-timeout', '20', '--retries', '2',
    '--max-filesize', `${cfg.maxVideoMb}M`, '--write-info-json', '-o', path.join(dir, 'video.%(ext)s')];
  const ck = cookiesPath(); if (ck) base.push('--cookies', ck);
  else if (cfg.cookiesBrowser) base.push('--cookies-from-browser', cfg.cookiesBrowser);
  if (cfg.proxy) base.push('--proxy', cfg.proxy);
  const found = () => fs.readdirSync(dir).filter(f => f.startsWith('video.') && !f.endsWith('.json') && !f.endsWith('.part'));
  let r = await run(YTDLP, [...base, '-f', 'best[height<=720]/bv*[height<=720]+ba/best', '--merge-output-format', 'mp4', url], { timeout: 180000 });
  let audioOnly = false;
  if (r.code !== 0 || !found().length) {
    for (const f of found()) fs.rmSync(path.join(dir, f), { force: true });
    r = await run(YTDLP, [...base, '-f', 'bestaudio/best', url], { timeout: 180000 });
    audioOnly = true;
  }
  const files = found();
  if (r.code !== 0 || !files.length) {
    const e = (r.stderr || '').toLowerCase();
    let msg = 'I could not download this video.';
    if (r.code === -1) msg = 'The downloader (yt-dlp) is not installed on the server.';
    else if (/login|rate-limit|cookies|empty media response|not available|private/.test(e)) msg = 'Instagram did not let the server download this Reel (it asks for a login, or blocks cloud servers). Run the server on your own computer, or upload the video.';
    else if (/unsupported url/.test(e)) msg = 'This link is not a video I can download.';
    throw new ApiError(msg, 'NEEDS_UPLOAD', 422);
  }
  let info = {};
  try { info = JSON.parse(fs.readFileSync(path.join(dir, 'video.info.json'), 'utf8')); } catch {}
  return { file: path.join(dir, files[0]), info, audioOnly };
}

export async function probe(file) {
  const r = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', file], { timeout: 30000 });
  try {
    const j = JSON.parse(r.stdout);
    return { duration: Number(j.format?.duration) || 0, hasAudio: (j.streams || []).some(s => s.codec_type === 'audio'), hasVideo: (j.streams || []).some(s => s.codec_type === 'video') };
  } catch { return { duration: 0, hasAudio: false, hasVideo: false }; }
}

export async function extractAudio(input, out) {
  const r = await run('ffmpeg', ['-y', '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-t', String(cfg.maxMinutes * 60), out], { timeout: 180000 });
  if (r.code !== 0 || !fs.existsSync(out)) throw new ApiError('Could not read the audio of this file.', 'AUDIO_FAIL', 422);
  return out;
}

/** Mean volume in dB (-91 = digital silence). */
export async function meanVolume(file) {
  const r = await run('ffmpeg', ['-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { timeout: 120000 });
  const m = /mean_volume:\s*(-?[\d.]+|-inf)\s*dB/.exec(r.stderr);
  if (!m) return -91;
  return m[1] === '-inf' ? -91 : Number(m[1]);
}

export async function extractFrames(video, dir, duration, max = cfg.maxFrames) {
  const interval = Math.max(1.5, (duration || 30) / max);
  await run('ffmpeg', ['-y', '-i', video, '-vf', `fps=1/${interval.toFixed(2)},scale=640:-2`, '-frames:v', String(max), '-q:v', '5', path.join(dir, 'frame_%02d.jpg')], { timeout: 180000 });
  return fs.readdirSync(dir).filter(f => /^frame_\d+\.jpg$/.test(f)).sort().map(f => path.join(dir, f));
}

export async function thumbDataUrl(img, dir) {
  const out = path.join(dir, 'thumb.jpg');
  const r = await run('ffmpeg', ['-y', '-i', img, '-vf', 'scale=360:-2', '-q:v', '7', out], { timeout: 30000 });
  if (r.code !== 0 || !fs.existsSync(out)) return '';
  return 'data:image/jpeg;base64,' + fs.readFileSync(out).toString('base64');
}

const decode = (s = '') => s.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

/** Caption/title of a public page via Open Graph tags (works for some Instagram links). */
export async function fetchMeta(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'facebookexternalhit/1.1', 'Accept-Language': 'en' }, signal: AbortSignal.timeout(8000), redirect: 'follow' });
    const html = (await res.text()).slice(0, 400000);
    const og = (p) => { const m = new RegExp(`<meta[^>]+property=["']og:${p}["'][^>]+content=["']([^"']*)["']`, 'i').exec(html) || new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:${p}["']`, 'i').exec(html); return m ? decode(m[1]) : ''; };
    return { title: og('title'), description: og('description') };
  } catch { return { title: '', description: '' }; }
}

/** Plain readable text of a web page. */
export async function fetchPageText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36', 'Accept-Language': 'en' }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
  if (!res.ok) throw new ApiError(`The page answered with error ${res.status}.`, 'PAGE_FAIL', 422);
  const html = (await res.text()).slice(0, 1500000);
  const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '').trim();
  const text = decode(html.replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return { title, text: text.slice(0, 40000) };
}

export const VIDEO_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch|x\.com|twitter\.com|vimeo\.com|reddit\.com|snapchat\.com|pinterest\.com)$/i;
export function isVideoUrl(u) { try { return VIDEO_HOSTS.test(new URL(u).hostname); } catch { return false; } }
