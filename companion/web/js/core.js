/* Companion core: platform bridge, settings, local library (IndexedDB), API client, voice. No build step. */
(function () {
  'use strict';
  const Q = new URLSearchParams(location.search);
  const P = {
    android: !!window.Android,
    ext: !!(window.chrome && chrome.runtime && chrome.runtime.id),
    compact: Q.get('mode') === 'compact',
  };
  if (P.compact) document.documentElement.classList.add('compact');
  const A = window.Android;
  const $ = (s, el = document) => el.querySelector(s);
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (n, cls = '') => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  class Err extends Error { constructor(code, msg) { super(msg); this.code = code; } }

  // ---------- settings ----------
  const DEF = { server: '', token: '', theme: 'system', voice: 'voice', web: false, onboarded: false, connected: false, firstSaved: false, autoSave: true, autoSpeak: false, hands: false };
  let S = { ...DEF };
  try { S = { ...DEF, ...JSON.parse(localStorage.getItem('cmp.settings') || '{}') }; } catch {}
  function setS(patch) {
    Object.assign(S, patch);
    try { localStorage.setItem('cmp.settings', JSON.stringify(S)); } catch {}
    if (A && ('server' in patch || 'token' in patch)) try { A.setConfig(S.server || '', S.token || ''); } catch {}
    if (A && ('autoSave' in patch || 'autoSpeak' in patch)) try { A.setFlags(!!S.autoSave, !!S.autoSpeak); } catch {}
    if ('theme' in patch) applyTheme();
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const dark = S.theme === 'dark' || (S.theme === 'system' && mq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = dark ? '#0D0D16' : '#F6F6FB';
    if (A) try { A.setTheme(dark); } catch {}
  }
  mq.addEventListener && mq.addEventListener('change', applyTheme);
  window.addEventListener('storage', (e) => { if (e.key === 'cmp.settings') { try { S = { ...DEF, ...JSON.parse(e.newValue || '{}') }; applyTheme(); } catch {} } });
  applyTheme();
  if (A) try { A.setConfig(S.server || '', S.token || ''); A.setFlags(!!S.autoSave, !!S.autoSpeak); } catch {}

  // ---------- local library (IndexedDB) ----------
  let db = null; const mem = new Map();
  function openDb() {
    return new Promise((res) => {
      try {
        const r = indexedDB.open('companion', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
        r.onsuccess = () => res(r.result); r.onerror = () => res(null);
      } catch { res(null); }
    });
  }
  const tx = (mode, fn) => new Promise((res) => { if (!db) { res(fn(null)); return; } const t = db.transaction('items', mode); const out = fn(t.objectStore('items')); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => res(null); });
  const Lib = {
    items: [],
    async load() {
      db = await openDb();
      if (db) this.items = await new Promise(r => { const q = db.transaction('items').objectStore('items').getAll(); q.onsuccess = () => r(q.result || []); q.onerror = () => r([]); });
      else this.items = [...mem.values()];
      this.sort(); return this.items;
    },
    sort() { this.items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); },
    async put(it) {
      const i = this.items.findIndex(x => x.id === it.id); if (i >= 0) this.items[i] = it; else this.items.push(it);
      this.sort(); mem.set(it.id, it); if (db) await tx('readwrite', s => s.put(it));
    },
    async del(id) { this.items = this.items.filter(x => x.id !== id); mem.delete(id); if (db) await tx('readwrite', s => s.delete(id)); },
    async clear() { this.items = []; mem.clear(); if (db) await tx('readwrite', s => s.clear()); },
    get: (id) => Lib.items.find(x => x.id === id),
    hay(it) {
      return (it._h = it._h || [it.title, it.summary, (it.tags || []).join(' '), (it.key_points || []).join(' '), (it.recommendations || []).map(r => r.name + ' ' + (r.why || '')).join(' '), (it.steps || []).map(s => s.title + ' ' + (s.detail || '')).join(' '), (it.facts || []).join(' '), it.transcript || '', it.caption || '', it.note || ''].join(' \n ').toLowerCase());
    },
    search(q, kind) {
      const words = (q || '').toLowerCase().split(/\s+/).filter(Boolean);
      let list = this.items; if (kind && kind !== 'all') list = list.filter(i => i.kind === kind);
      if (!words.length) return list;
      return list.map(it => { const h = this.hay(it), t = (it.title || '').toLowerCase(); let s = 0; for (const w of words) { if (!h.includes(w)) return null; s += 1 + (t.includes(w) ? 3 : 0); } return { it, s }; }).filter(Boolean).sort((a, b) => b.s - a.s).map(x => x.it);
    },
    /** Most relevant items for a chat question (soft match: any word). */
    related(text, n = 4) {
      const words = (text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 3);
      if (!words.length || !this.items.length) return [];
      return this.items.map(it => { const h = this.hay(it); let s = 0; for (const w of words) if (h.includes(w)) s++; return { it, s }; }).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, n).map(x => strip(x.it));
    },
  };
  const strip = ({ transcript, thumb, _h, ...r }) => r;

  // ---------- API ----------
  function parseCode(str) {
    str = (str || '').trim(); if (!str) return null;
    if (/^https?:\/\//i.test(str)) return { u: str.replace(/\/+$/, ''), t: '' };
    try { const j = JSON.parse(atob(str.replace(/\s+/g, ''))); if (j && j.u) return { u: String(j.u).replace(/\/+$/, ''), t: j.t || '' }; } catch {}
    return null;
  }
  async function api(path, { method = 'GET', body, form, timeout = 60000, server, token } = {}) {
    const base = (server ?? S.server); if (!base) throw new Err('NO_SERVER', 'Connect to your server first.');
    const h = {}; const tok = token ?? S.token; if (tok) h.Authorization = 'Bearer ' + tok;
    const init = { method, headers: h, signal: AbortSignal.timeout(timeout) };
    if (body) { h['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    if (form) init.body = form;
    let r; try { r = await fetch(base.replace(/\/+$/, '') + path, init); }
    catch (e) { throw new Err('NETWORK', e.name === 'TimeoutError' ? 'The server took too long to answer.' : 'I can’t reach your server. Check your internet and the server address.'); }
    let j = null; try { j = await r.json(); } catch {}
    if (!r.ok) throw new Err(j?.error?.code || 'HTTP_' + r.status, j?.error?.message || 'Server error ' + r.status);
    return j;
  }
  async function watch(jobId, onProgress) {
    const t0 = Date.now();
    for (;;) {
      let j; try { j = await api('/api/jobs/' + jobId, { timeout: 20000 }); }
      catch (e) { if (e.code === 'NETWORK' && Date.now() - t0 < 120000) { await sleep(2500); continue; } throw e; }
      onProgress && onProgress(j);
      if (j.status === 'done') return j.item;
      if (j.status === 'error') throw new Err(j.error.code, j.error.message);
      if (Date.now() - t0 > 600000) throw new Err('TIMEOUT', 'This is taking too long. Try again.');
      await sleep(1400);
    }
  }
  async function syncLibrary() {
    if (!S.server) return;
    try {
      const { items } = await api('/api/items?full=1', { timeout: 30000 });
      const srv = new Map(items.map(i => [i.id, i]));
      for (const it of items) { const loc = Lib.get(it.id); if (!loc || (it.updatedAt || 0) > (loc.updatedAt || 0)) await Lib.put(it); }
      const push = Lib.items.filter(i => !srv.has(i.id) || (i.updatedAt || 0) > (srv.get(i.id).updatedAt || 0)).map(({ _h, ...r }) => r);
      if (push.length) await api('/api/items/import', { method: 'POST', body: { items: push }, timeout: 60000 });
    } catch {}
  }

  // ---------- utils ----------
  const isUrl = (s) => /^https?:\/\/\S+$/i.test((s || '').trim());
  const findUrl = (s) => { const m = /https?:\/\/[^\s<>"']+/i.exec(s || ''); return m ? m[0].replace(/[).,;]+$/, '') : ''; };
  const domainOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const isVideoHost = (u) => /(^|\.)(instagram\.com|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch|x\.com|twitter\.com|vimeo\.com)$/i.test(domainOf(u));
  function ago(ts) {
    const s = (Date.now() - ts) / 1000; if (s < 60) return 'Just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    const d = Math.floor(s / 86400); if (d < 7) return d + (d === 1 ? ' day ago' : ' days ago'); return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }
  const clock = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  const KIND = {
    recommendations: { label: 'Picks', icon: 'star' }, tutorial: { label: 'How-to', icon: 'list' }, strategy: { label: 'Strategy', icon: 'target' },
    ai_tools: { label: 'AI and tools', icon: 'cpu' }, facts: { label: 'Facts', icon: 'bulb' }, news: { label: 'News', icon: 'globe' }, other: { label: 'Note', icon: 'page' },
  };
  let toastT; function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
  function openUrl(u) { if (A) try { A.openUrl(u); return; } catch {} window.open(u, '_blank', 'noopener'); }
  async function copy(text) {
    try { if (A) A.copyText(text); else await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Could not copy'); }
  }
  function itemText(it) {
    const L = [it.title, '', it.summary];
    if (it.steps?.length) { L.push('', 'Steps:'); it.steps.forEach((s, i) => L.push(`${i + 1}. ${s.title}${s.detail ? ' - ' + s.detail : ''}`)); }
    if (it.recommendations?.length) { L.push('', 'Picks:'); it.recommendations.forEach(r => L.push(`- ${r.name}${r.year ? ' (' + r.year + ')' : ''}${r.why ? ': ' + r.why : ''}`)); }
    if (it.key_points?.length) { L.push('', 'Key points:'); it.key_points.forEach(k => L.push('- ' + k)); }
    if (it.facts?.length) { L.push('', 'Facts:'); it.facts.forEach(k => L.push('- ' + k)); }
    if (it.url) L.push('', it.url);
    return L.join('\n');
  }

  // ---------- voice ----------
  const speakClean = (t) => String(t).replace(/https?:\/\/\S+/g, '').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim();
  let speaking = false;
  const Voice = {
    speak(text, lang) {
      text = speakClean(text); if (!text) return; this.stop(); speaking = true;
      if (A) { try { A.speak(text, lang || ''); } catch {} return; }
      if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(text); if (lang) u.lang = lang; u.onend = u.onerror = () => { speaking = false; window.__native && window.__native(JSON.stringify({ type: 'ttsDone' })); }; speechSynthesis.speak(u); }
    },
    stop() { speaking = false; if (A) try { A.stopSpeaking(); } catch {} if ('speechSynthesis' in window) speechSynthesis.cancel(); },
    get busy() { return speaking; },
  };
  let mr = null, chunks = [], stream = null, recStart = 0, actx = null, analyser = null, abuf = null;
  const Rec = {
    get active() { return !!(mr || this._nat); },
    get secs() { return recStart ? (Date.now() - recStart) / 1000 : 0; },
    /** Loudness 0..32767; used to notice when you stop talking. */
    level() {
      if (this._nat) { try { return A.micLevel(); } catch { return 0; } }
      if (!analyser) return 0; analyser.getByteTimeDomainData(abuf); let m = 0; for (let i = 0; i < abuf.length; i++) m = Math.max(m, Math.abs(abuf[i] - 128)); return m / 128 * 32767;
    },
    async start() {
      Voice.stop();
      if (A) {
        if (!A.hasMic()) { if (P.compact) throw new Err('NO_MIC', 'Open the Companion app once and allow the microphone.'); A.requestMic(); throw new Err('ASKED_MIC', 'Allow the microphone, then tap the mic again.'); }
        if (!A.startRecording()) throw new Err('REC', 'The microphone is busy right now.');
        this._nat = true; recStart = Date.now(); return;
      }
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch (e) {
        if (P.ext) { chrome.tabs.create({ url: chrome.runtime.getURL('ui/mic.html') }); throw new Err('NO_MIC', 'Allow the microphone in the new tab, then try again.'); }
        throw new Err('NO_MIC', 'The microphone is blocked. Allow it in your browser settings.');
      }
      chunks = []; const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); analyser = actx.createAnalyser(); analyser.fftSize = 1024; actx.createMediaStreamSource(stream).connect(analyser); abuf = new Uint8Array(analyser.fftSize); } catch { analyser = null; }
      mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      mr.ondataavailable = e => e.data.size && chunks.push(e.data); mr.start(); recStart = Date.now();
    },
    /** Returns {blob, name} or null when cancelled. */
    stop(cancel) {
      const done = (v) => { recStart = 0; return v; };
      if (this._nat) {
        this._nat = false; let b64 = ''; try { b64 = cancel ? (A.cancelRecording(), '') : A.stopRecording(); } catch {}
        if (!b64) return Promise.resolve(done(null));
        const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return Promise.resolve(done({ blob: new Blob([u], { type: 'audio/mp4' }), name: 'voice.m4a' }));
      }
      return new Promise(res => {
        if (!mr) return res(done(null));
        const m = mr; mr = null;
        m.onstop = () => { stream && stream.getTracks().forEach(t => t.stop()); stream = null; try { actx && actx.close(); } catch {} actx = null; analyser = null; res(done(cancel || !chunks.length ? null : { blob: new Blob(chunks, { type: m.mimeType || 'audio/webm' }), name: 'voice.webm' })); };
        try { m.stop(); } catch { res(done(null)); }
      });
    },
  };
  async function transcribeBlob({ blob, name }) {
    const f = new FormData(); f.append('audio', blob, name);
    const r = await api('/api/transcribe', { method: 'POST', form: f, timeout: 60000 });
    return (r.text || '').trim();
  }


  // ---------- conversation memory ----------
  const Mem = {
    d: { facts: [], summary: '', updated: 0, upTo: 0 },
    load() { try { this.d = { ...this.d, ...JSON.parse(localStorage.getItem('cmp.mem') || '{}') }; } catch {} },
    save() { try { localStorage.setItem('cmp.mem', JSON.stringify(this.d)); } catch {} },
    payload() { return { facts: this.d.facts, summary: this.d.summary }; },
    async learn(recent) {
      if (!S.server) return;
      try { const r = await api('/api/memory', { method: 'POST', body: { ...this.payload(), recent }, timeout: 60000 }); this.d.facts = r.facts; this.d.summary = r.summary; this.d.updated = Date.now(); this.save(); this.push(); } catch {}
    },
    async fold(older, upTo) {
      if (!S.server) return;
      try { const r = await api('/api/memory', { method: 'POST', body: { ...this.payload(), fold: older }, timeout: 60000 }); this.d.facts = r.facts; this.d.summary = r.summary; this.d.upTo = upTo; this.d.updated = Date.now(); this.save(); this.push(); } catch {}
    },
    push() { if (S.server) api('/api/profile', { method: 'PUT', body: { facts: this.d.facts, summary: this.d.summary, updated: this.d.updated }, timeout: 15000 }).catch(() => {}); },
    async sync() {
      if (!S.server) return;
      try { const p = await api('/api/profile', { timeout: 15000 }); if ((p.updated || 0) > (this.d.updated || 0)) { this.d.facts = p.facts || []; this.d.summary = p.summary || ''; this.d.updated = p.updated; this.save(); } else if ((this.d.updated || 0) > (p.updated || 0)) this.push(); } catch {}
    },
    remove(i) { this.d.facts.splice(i, 1); this.d.updated = Date.now(); this.save(); this.push(); },
    clear() { this.d = { facts: [], summary: '', updated: Date.now(), upTo: 0 }; this.save(); this.push(); },
  };
  Mem.load();

  // ---------- native events ----------
  const handlers = {};
  window.__native = (json) => { try { const e = JSON.parse(json); (handlers[e.type] || []).forEach(fn => fn(e)); } catch {} };
  const onNative = (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); };

  window.C = { Mem, P, A, $, sleep, esc, icon, Err, S: () => S, setS, Lib, api, watch, syncLibrary, parseCode, isUrl, findUrl, domainOf, isVideoHost, ago, clock, KIND, toast, openUrl, copy, itemText, Voice, Rec, transcribeBlob, onNative, applyTheme };
})();
