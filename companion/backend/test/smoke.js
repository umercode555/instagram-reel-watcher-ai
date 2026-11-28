import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-'));
const video = path.join(dir, 'test.mp4');
execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=6:size=320x240:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-shortest', '-pix_fmt', 'yuv420p', video], { stdio: 'ignore' });
const mock = await startMock(8799);
const env = { ...process.env, PORT: '8788', APP_TOKEN: 'secret', GEMINI_API_KEY: 'x', GROQ_API_KEY: 'y', GEMINI_BASE: 'http://localhost:8799/v1beta', GROQ_BASE: 'http://localhost:8799/openai/v1', DATA_DIR: path.join(dir, 'data') };
const srv = spawn('node', ['src/server.js'], { env, stdio: 'inherit' });
const base = 'http://localhost:8788';
const H = { Authorization: 'Bearer secret' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
await sleep(800);
try {
  const h = await (await fetch(base + '/api/health')).json(); ok(h.ok && h.gemini && h.groq && h.ffmpeg, 'health ' + JSON.stringify(h));
  ok((await fetch(base + '/api/items')).status === 401, 'auth blocks without token');
  const fd = new FormData(); fd.append('file', new Blob([fs.readFileSync(video)], { type: 'video/mp4' }), 'test.mp4');
  const { jobId } = await (await fetch(base + '/api/reels/upload', { method: 'POST', headers: H, body: fd })).json();
  let job; for (let i = 0; i < 60; i++) { job = await (await fetch(base + '/api/jobs/' + jobId, { headers: H })).json(); if (job.status !== 'running') break; await sleep(500); }
  ok(job.status === 'done', 'upload job done: ' + JSON.stringify(job.error || job.stage));
  ok(job.item?.recommendations?.length === 5, 'five recommendations saved');
  ok(job.item?.transcript?.includes('Inception'), 'transcript saved');
  ok(job.item?.thumb?.startsWith('data:image'), 'thumbnail made');
  ok(job.item?.research?.items?.length === 1 && job.item.research.sources.length === 1, 'web research with sources');
  const list = await (await fetch(base + '/api/items?q=parasite', { headers: H })).json(); ok(list.items.length === 1, 'search finds item');
  const chat = await (await fetch(base + '/api/chat', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', text: 'hi' }], context: list.items }) })).json(); ok(chat.reply?.includes('mock'), 'chat works');
  const memr = await (await fetch(base + '/api/memory', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ facts: [], summary: '', recent: [{ role: 'user', text: 'I love sci-fi' }] }) })).json(); ok(memr.facts?.[0] === 'Likes sci-fi movies', 'memory learns facts');
  await fetch(base + '/api/profile', { method: 'PUT', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ facts: ['a'], summary: 's', updated: 5 }) });
  ok((await (await fetch(base + '/api/profile', { headers: H })).json()).facts[0] === 'a', 'profile sync stored');
  const chat2 = await (await fetch(base + '/api/chat', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }, { role: 'user', text: 'and now?' }], memory: { facts: ['x'], summary: 'y' } }) })).json(); ok(chat2.reply?.includes('mock'), 'chat with history + memory');
  const aud = new FormData(); aud.append('audio', new Blob([fs.readFileSync(video)], { type: 'audio/mp4' }), 'a.m4a');
  const tr = await (await fetch(base + '/api/transcribe', { method: 'POST', headers: H, body: aud })).json(); ok(tr.text?.includes('five movies'), 'transcribe works');
  const t = await (await fetch(base + '/api/save', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'https://example.com/a', text: 'Some article text about nothing.', title: 'X' }) })).json();
  let j2; for (let i = 0; i < 40; i++) { j2 = await (await fetch(base + '/api/jobs/' + t.jobId, { headers: H })).json(); if (j2.status !== 'running') break; await sleep(300); }
  ok(j2.status === 'done', 'text page save works');
  ok((await fetch(base + '/api/items/' + job.item.id, { method: 'DELETE', headers: H })).ok, 'delete works');
} catch (e) { console.error(e); fails++; }
srv.kill(); mock.close(); fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
