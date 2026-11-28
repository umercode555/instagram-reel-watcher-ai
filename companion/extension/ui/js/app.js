/* Companion UI (shared by the Android app, the floating panel and the Chrome extension). */
(function () {
  'use strict';
  const { Mem, P, A, $, esc, icon, Err, Lib, api, watch, syncLibrary, parseCode, isUrl, findUrl, domainOf, isVideoHost, ago, clock, KIND, toast, openUrl, copy, itemText, Voice, Rec, transcribeBlob, onNative } = C;
  const S = () => C.S(), setS = C.setS, sleep = C.sleep;

  const st = {
    tab: P.compact ? 'chat' : 'home', detail: null, q: '', kind: 'all', job: null, listen: null, chat: [], pin: null, attach: null,
    recording: false, ob: 0, health: null, clip: '', urlDraft: '', sheet: false, wantBubble: false, testing: null,
  };
  try { st.chat = JSON.parse(localStorage.getItem('cmp.chat') || '[]'); } catch {}
  const saveChat = () => { try { localStorage.setItem('cmp.chat', JSON.stringify(st.chat.filter(m => !m.typing).slice(-40).map(({ img, ...m }) => m))); } catch {} };
  const view = () => $('#view');
  const STAGES = ['Getting the video', 'Listening to it', 'Watching it', 'Understanding it', 'Saving to your library'];
  const stageIdx = { download: 0, audio: 1, transcribe: 1, frames: 2, analyze: 3, research: 3, save: 4 };
  const bubbleOn = () => { try { return !!(A && A.bubbleRunning()); } catch { return false; } };

  // ================= navigation =================
  function go(tab, opts = {}) { st.tab = tab; if (!opts.keepDetail) st.detail = null; render(); const v = view(); if (v && !opts.keepScroll) v.scrollTop = 0; }
  function nav() {
    const n = $('#nav'); const show = !P.compact && S().onboarded;
    n.hidden = !show; if (!show) return;
    const tabs = [['home', 'home', 'Home'], ['chat', 'chat', 'Talk'], ['library', 'lib', 'Library'], ['settings', 'set', 'Settings']];
    n.innerHTML = tabs.map(([k, ic, l]) => `<button data-a="tab" data-t="${k}" class="${st.tab === k ? 'on' : ''}" aria-label="${l}"><span class="pill">${icon(ic)}</span>${l}</button>`).join('');
  }
  function render() {
    const v = view(); if (!v) return;
    v.className = st.tab === 'chat' ? 'flush' : '';
    if (!S().onboarded && !P.compact) { v.className = ''; v.innerHTML = onboarding(); nav(); return; }
    if (st.tab === 'home') v.innerHTML = home();
    else if (st.tab === 'chat') { v.innerHTML = chatShell(); paintMsgs(); paintComposer(); }
    else if (st.tab === 'library') v.innerHTML = st.detail ? detail(Lib.get(st.detail)) : library();
    else v.innerHTML = settings();
    nav(); if (st.tab === 'home') paintJob();
  }

  // ================= onboarding =================
  function onboarding() {
    const dots = `<div class="dots">${[0, 1, 2].map(i => `<i class="${st.ob === i ? 'on' : ''}"></i>`).join('')}</div>`;
    if (st.ob === 0) return `<div class="onb"><div class="art"><div class="orb"><svg><use href="#logo-w"/></svg></div></div>${dots}<h1>Meet your companion</h1><p>Share a Reel with me. I watch it, listen to it, and remember the useful parts so you never have to scroll back.</p><button class="btn" data-a="obNext">Get started ${icon('right')}</button></div>`;
    if (st.ob === 1) {
      const t = st.testing;
      const status = !t ? '' : t.state === 'wait' ? `<div class="status wait">${icon('refresh', 'sm')} Checking…</div>` : t.state === 'ok' ? `<div class="status ok">${icon('check', 'sm')} Connected. Everything looks good.</div>` : `<div class="status bad">${icon('alert', 'sm')} ${esc(t.msg)}</div>`;
      return `<div class="onb">${dots}<h1>Connect your server</h1><p>Paste the connection code your server printed when it started.</p>
      <textarea class="input" id="code" placeholder="Paste connection code here" rows="3">${esc(st.codeDraft || '')}</textarea>
      <div class="row mt"><button class="btn line sm" data-a="pasteCode">${icon('clip', 'sm')} Paste</button><div class="grow" style="flex:1"></div></div>${status}
      <div style="flex:1"></div><div class="mt2">${t && t.state === 'ok' ? `<button class="btn" data-a="obNext">Continue ${icon('right')}</button>` : `<button class="btn" data-a="obTest">Connect</button>`}<button class="btn line mt" data-a="obSkip">Skip for now</button></div></div>`;
    }
    return `<div class="onb">${dots}<h1>Here is how it works</h1><p>Whenever you find something worth keeping, do this.</p>
      <div class="card"><div class="steps3"><div><div class="b">${icon('share', 'lg')}</div>Tap Share in Instagram</div><i>${icon('right', 'sm')}</i><div><div class="b">${icon('spark', 'lg')}</div>Choose Companion</div><i>${icon('right', 'sm')}</i><div><div class="b">${icon('check', 'lg')}</div>It is saved</div></div></div>
      ${A ? `<div class="card"><h2>Optional, but helpful</h2><button class="btn sec2" data-a="askMic">${icon('mic')} Allow the microphone</button><button class="btn sec2 mt" data-a="toggleBubble">${icon('bubble')} ${bubbleOn() ? 'Floating bubble is on' : 'Turn on floating bubble'}</button></div>` : ''}
      <div style="flex:1"></div><div class="mt2"><button class="btn" data-a="obDone">Open my companion</button></div></div>`;
  }

  // ================= home =================
  function home() {
    const h = new Date().getHours(); const greet = h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    const items = Lib.items;
    const tiles = [
      `<button class="tile" data-a="talk"><span class="bub">${icon('mic')}</span><span><b>Talk to me</b><small>Ask with your voice</small></span></button>`,
      `<button class="tile acc" data-a="photo"><span class="bub">${icon('image')}</span><span><b>Look at an image</b><small>Screenshot or photo</small></span></button>`,
    ];
    if (A) tiles.push(`<button class="tile" data-a="listen"><span class="bub">${icon('wave')}</span><span><b>${st.listen ? 'Listening now' : 'Listen along'}</b><small>${st.listen ? 'Tap to stop' : 'Hear and watch with me'}</small></span></button>`,
      `<button class="tile acc" data-a="toggleBubble"><span class="bub">${icon('bubble')}</span><span><b>Floating bubble</b><small>${bubbleOn() ? 'On, tap to hide' : 'Chat from any app'}</small></span></button>`);
    else if (P.ext) tiles.push(`<button class="tile" data-a="savePage"><span class="bub">${icon('page')}</span><span><b>Save this page</b><small>What you are reading</small></span></button>`,
      `<button class="tile acc" data-a="tab" data-t="library"><span class="bub">${icon('lib')}</span><span><b>My library</b><small>${items.length} saved</small></span></button>`);
    const todo = checklist();
    return `<div class="top"><svg class="ic lg" style="width:40px;height:40px"><use href="#logo"/></svg><div class="grow"><h1>${greet}</h1><div class="sub">What did you find today?</div></div></div>
    <div id="listenbox"></div><div id="job"></div>
    <div class="hero"><h2>Save a Reel</h2><p>Paste a link, or share it to me straight from Instagram.</p>
      <div class="field"><input id="url" type="url" inputmode="url" autocomplete="off" placeholder="Paste a link" value="${esc(st.urlDraft)}"><button class="go" data-a="save">${icon('plus', 'sm')} Save</button></div>
      ${st.clip ? `<div class="clip">${icon('link', 'sm')}<span>${esc(domainOf(st.clip))} link copied</span><button data-a="saveClip">Save it</button></div>` : ''}
    </div>
    <div class="tiles">${tiles.join('')}</div>
    ${todo}
    ${items.length === 0 ? `<div class="card"><h2>How it works</h2><div class="steps3"><div><div class="b">${icon('share')}</div>Tap Share in Instagram</div><i>${icon('right', 'sm')}</i><div><div class="b">${icon('spark')}</div>Choose Companion</div><i>${icon('right', 'sm')}</i><div><div class="b">${icon('check')}</div>Find it here</div></div></div>`
      : `<div class="sec">Recently saved</div>${items.slice(0, 5).map(itemCard).join('')}${items.length > 5 ? `<button class="btn sec2" data-a="tab" data-t="library">See all ${items.length}</button>` : ''}`}`;
  }
  function checklist() {
    const rows = [
      { done: !!S().server && S().connected, t: 'Connect your server', s: 'So I can think and remember', a: 'tab', d: 'data-t="settings"' },
      ...(A ? [{ done: bubbleOn(), t: 'Turn on the floating bubble', s: 'Chat while you scroll Instagram', a: 'toggleBubble', d: '' }] : []),
      { done: S().firstSaved || Lib.items.length > 0, t: 'Save your first Reel', s: 'Paste a link above or share one', a: 'focusUrl', d: '' },
    ];
    const n = rows.filter(r => r.done).length; if (n === rows.length) return '';
    return `<div class="card"><div class="row" style="justify-content:space-between;margin-bottom:10px"><h2 style="margin:0">Get set up</h2><span class="tag">${n} of ${rows.length}</span></div><div class="bar"><i style="width:${Math.round(n / rows.length * 100)}%"></i></div><div class="mt">${rows.map(r => `<button class="todo ${r.done ? 'done' : ''}" data-a="${r.a}" ${r.d} style="width:100%;text-align:left"><span class="dot">${icon('check', 'sm')}</span><span style="flex:1"><b>${r.t}</b><small>${r.s}</small></span>${r.done ? '' : icon('right', 'sm')}</button>`).join('')}</div></div>`;
  }
  function itemCard(it) {
    const k = KIND[it.kind] || KIND.other;
    const th = it.thumb ? `<span class="thumb" style="background-image:url(${it.thumb})"></span>` : `<span class="thumb">${icon(k.icon, 'lg')}</span>`;
    return `<button class="item" data-a="open" data-id="${it.id}">${th}<span class="t"><b>${esc(it.title)}</b><small><span class="tag">${k.label}</span>${it.status === 'partial' ? '<span class="tag warn">Partial</span>' : ''}<span>${ago(it.createdAt)}</span></small></span></button>`;
  }

  // ---------- job card ----------
  function paintJob() {
    const el = $('#job'); if (!el) return; const j = st.job; const lb = $('#listenbox');
    if (lb) lb.innerHTML = st.listen ? `<div class="card listen-card"><div class="wv">${icon('wave', 'lg')}</div><div style="flex:1"><b>Listening and watching</b><div class="muted" id="ltime">${clock(st.listen.secs || 0)}</div></div></div><div class="row mt"><button class="btn sm" style="flex:1" data-a="listenStop">Stop and save</button><button class="btn line sm" data-a="listenCancel">Cancel</button></div>` : '';
    if (!j) { el.innerHTML = ''; return; }
    if (j.status === 'running') {
      const cur = stageIdx[j.stage] ?? 0; const isListen = j.kind === 'listen';
      el.innerHTML = `<div class="card job"><div class="row" style="justify-content:space-between"><b style="font-size:18px">${isListen ? 'Saving what I heard' : 'Saving this for you'}</b><span class="muted" style="font-size:14px">${esc(j.label || '')}</span></div>
        <div class="stages">${STAGES.map((s, i) => `<div class="st ${i < cur ? 'done' : i === cur ? 'cur' : ''}"><span class="d">${i < cur ? icon('check', 'sm') : ''}</span>${s}</div>`).join('')}</div><div class="bar"><i style="width:${Math.max(4, j.percent || 0)}%"></i></div>${j.partial ? `<div class="note" style="background:var(--surface2);color:var(--text2)"><b style="color:var(--text)">Heard so far</b><br>${esc(j.partial)}…</div>` : ''}<p class="muted mt" style="font-size:14px">This takes about a minute. You can leave this screen.</p></div>`;
    } else if (j.status === 'done') {
      const it = j.item; const c = [it.recommendations?.length && `${it.recommendations.length} picks`, it.steps?.length && `${it.steps.length} steps`, it.facts?.length && `${it.facts.length} facts`].filter(Boolean).join(' · ');
      el.innerHTML = `<div class="card"><div class="ok-big">${icon('check', 'lg')}</div><b style="font-size:20px">Saved to your library</b><div style="margin-top:6px;font-weight:600">${esc(it.title)}</div><p class="muted" style="margin:4px 0 0">${esc((it.summary || '').slice(0, 160))}</p>${c ? `<div class="mt"><span class="tag ok">${c}</span></div>` : ''}${(it.warnings || []).map(w => `<div class="note">${esc(w)}</div>`).join('')}
        <div class="row mt2"><button class="btn" data-a="talkAbout" data-id="${it.id}">${icon('chat', 'sm')} Talk about it</button><button class="btn sec2" data-a="open" data-id="${it.id}">Open</button></div>${j.fromShare && A ? `<button class="btn line mt" data-a="backToApp">${icon('back', 'sm')} Back to where I was</button>` : ''}<button class="btn line mt" data-a="dismissJob">Done</button></div>`;
    } else {
      const e = j.error || {}; const up = e.code === 'NEEDS_UPLOAD';
      el.innerHTML = `<div class="card"><div class="err">${esc(e.message || 'Something went wrong.')}</div>${up ? `<p class="muted mt">Save the video to your phone, then choose it here. I will watch and listen to it directly.</p><button class="btn mt" data-a="pickVideo">${icon('up')} Choose the video file</button>` : ''}
        <div class="row mt">${j.retry ? `<button class="btn sec2 sm" style="flex:1" data-a="retryJob">${icon('refresh', 'sm')} Try again</button>` : ''}<button class="btn line sm" style="flex:1" data-a="dismissJob">Dismiss</button></div></div>`;
    }
  }
  async function runJob({ label, url, start, fromShare, kind, retry, upload }) {
    if (st.job && st.job.status === 'running') { toast('One moment, I am still saving the last one.'); return; }
    if (!S().server) { toast('Connect to your server first'); go('settings'); return; }
    st.job = { status: 'running', label, url, kind, stage: 'download', percent: 3, fromShare, retry: retry || (() => runJob({ label, url, start, fromShare, kind })) };
    st.urlDraft = ''; if (st.tab !== 'home') go('home'); else { render(); }
    try {
      const { jobId } = await start();
      const item = await watch(jobId, j => { if (st.job) { st.job.stage = j.stage; st.job.percent = j.percent; st.job.partial = j.partial; paintJob(); } });
      await Lib.put(item); setS({ firstSaved: true });
      st.job = { ...st.job, status: 'done', item, percent: 100 }; st.pin = item; if (st.tab !== 'home') toast('Saved: ' + item.title); if (S().autoSpeak && !A) Voice.speak('Saved. ' + item.title + '. ' + item.summary, item.language);
    } catch (e) { st.job = { ...st.job, status: 'error', error: { code: e.code, message: e.message } }; }
    paintJob(); if (st.tab === 'home' && st.job.status === 'done') { const v = view(); v && (v.scrollTop = 0); }
  }
  const saveBody = (url, extra = {}) => () => api('/api/save', { method: 'POST', body: { url, ...extra } });
  function saveUrl(url, o = {}) { runJob({ label: domainOf(url) || 'Link', url, start: saveBody(url, o.extra), fromShare: o.fromShare }); }

  // ================= chat =================
  function chatShell() {
    return `<div class="chat">${P.compact ? `<div class="chathead"><svg class="ic" style="width:30px;height:30px"><use href="#logo"/></svg><b>Companion</b><button class="iconbtn ghost" data-a="hands" aria-label="Hands-free" style="${S().hands ? 'color:var(--primary);background:var(--primary-soft)' : ''}">${icon('wave')}</button><button class="iconbtn ghost" data-a="newChat" aria-label="New chat">${icon('plus')}</button><button class="iconbtn ghost" data-a="closePanel" aria-label="Close">${icon('x')}</button></div>` : `<div class="top" style="padding-left:24px;padding-right:20px"><div class="grow"><h1>Talk to me</h1><div class="sub">${S().hands ? 'Hands-free is on. Just talk.' : 'Speak or type. I remember you.'}</div></div><button class="iconbtn" data-a="hands" aria-label="Hands-free" style="${S().hands ? 'color:var(--primary);background:var(--primary-soft)' : ''}">${icon('wave')}</button>${st.chat.length ? `<button class="iconbtn" data-a="newChat" aria-label="New chat">${icon('plus')}</button>` : ''}</div>`}
      <div class="msgs" id="msgs"></div><div id="pin"></div><div id="composer"></div></div>`;
  }
  function msgHtml(m, i) {
    if (m.typing) return `<div class="m a"><div class="typing"><i></i><i></i><i></i></div></div>`;
    if (m.role === 'u') return `<div class="m u">${m.img ? `<img src="${m.img}" alt="">` : ''}${esc(m.text)}</div>`;
    const src = (m.sources || []).slice(0, 3).map(s => `<a class="src link" href="#" data-a="ext" data-u="${esc(s.url)}">${icon('ext', 'sm')} ${esc((s.title || domainOf(s.url)).slice(0, 40))}</a>`).join('');
    const card = m.itemId && Lib.get(m.itemId) ? `<button class="btn sec2 sm mt" data-a="${P.compact ? 'openApp' : 'open'}" data-id="${m.itemId}">Open in my library</button>` : '';
    const up = m.upload ? `<button class="btn sec2 sm mt" data-a="pickVideo">${icon('up', 'sm')} Choose the video file</button>` : '';
    return `<div class="m a ${m.err ? 'err' : ''}">${esc(m.text)}${card}${up}${src}${m.err || m.live ? '' : `<div class="tools"><button data-a="speakMsg" data-i="${i}" aria-label="Read aloud">${icon('vol', 'sm')}</button><button data-a="copyMsg" data-i="${i}" aria-label="Copy">${icon('copy', 'sm')}</button>${m.hadImage ? `<button data-a="saveImg" data-i="${i}" aria-label="Save to library">${icon('lib', 'sm')}</button>` : ''}</div>`}</div>`;
  }
  function paintMsgs() {
    const el = $('#msgs'); if (!el) return;
    if (!st.chat.length) {
      const sg = st.pin ? ['Give me the steps', 'Explain it simply', 'What should I do first?'] : Lib.items.length ? ['What did I save recently?', 'Summarize my last Reel', 'Search my library'] : ['What can you do?', 'Explain how to save a Reel', 'Tell me something interesting'];
      el.innerHTML = `<div class="big-hello"><svg><use href="#logo"/></svg><b>${st.pin ? 'Ask about “' + esc(st.pin.title.slice(0, 40)) + '”' : P.compact ? 'How can I help?' : 'Ask me anything'}</b><p class="muted">Tap the mic and just talk.</p></div><div class="sugg">${sg.map(s => `<button data-a="sugg" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>`;
    } else el.innerHTML = st.chat.map(msgHtml).join('');
    el.scrollTop = el.scrollHeight;
    const pin = $('#pin'); if (pin) pin.innerHTML = st.pin ? `<div class="attach">${icon('lib', 'sm')}<span>About: ${esc(st.pin.title)}</span><button data-a="unpin" class="mini" aria-label="Remove">${icon('x', 'sm')}</button></div>` : '';
  }
  let recTimer = null;
  function paintComposer() {
    const el = $('#composer'); if (!el) return;
    const prev = $('#msg'); const draft = prev ? prev.value : '';
    if (st.recording) {
      el.innerHTML = `<div class="recbar"><span class="muted" style="color:inherit">${icon('mic', 'sm')}</span><span style="flex:1" id="rtime">Listening… 0:00</span><button data-a="recCancel" style="font-weight:600">Cancel</button></div><div class="composer" style="justify-content:center"><button class="round rec" data-a="recStop" aria-label="Stop and send">${icon('stop')}</button></div>`; return;
    }
    const att = st.attach ? `<div class="attach"><img src="${st.attach.dataUrl}" alt=""><span>Image ready. Ask about it.</span><button data-a="unattach" class="mini" aria-label="Remove">${icon('x', 'sm')}</button></div>` : '';
    const canShot = P.compact && A; const left = canShot ? `<button class="mini" data-a="screenShot" aria-label="Look at my screen">${icon('eye')}</button>` : `<button class="mini" data-a="photo" aria-label="Add an image">${icon('image')}</button>`;
    el.innerHTML = `${att}<div class="composer">${left}<div class="box"><textarea id="msg" rows="1" placeholder="Ask, or paste a link to save" enterkeyhint="send">${esc(draft)}</textarea></div><button class="round" id="act" data-a="${draft.trim() || st.attach ? 'send' : 'mic'}" aria-label="Send">${icon(draft.trim() || st.attach ? 'send' : 'mic')}</button></div>`;
    const ta = $('#msg'); autosize(ta);
  }
  function autosize(ta) { if (!ta) return; ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight) + 'px'; }
  function syncAct() { const ta = $('#msg'), b = $('#act'); if (!ta || !b) return; const has = ta.value.trim() || st.attach; b.dataset.a = has ? 'send' : 'mic'; b.innerHTML = icon(has ? 'send' : 'mic'); autosize(ta); }

  async function send(text, voice) {
    text = (text || '').trim(); const att = st.attach; if (!text && !att) return;
    if (!S().server) { toast('Connect to your server first'); if (!P.compact) go('settings'); return; }
    Voice.stop();
    if (!att && isUrl(text)) { pushUser(text); return chatSave(text); }
    pushUser(text || 'What is in this image?', att && att.dataUrl); st.attach = null;
    const typing = { typing: true, role: 'a' }; st.chat.push(typing); paintMsgs(); paintComposer();
    const msgs = st.chat.filter(m => !m.typing && !m.err && !m.live && !m.itemId && (m.ts || 0) > Mem.d.upTo).slice(-30).map(m => ({ role: m.role === 'u' ? 'user' : 'assistant', text: m.text }));
    const ctx = [...(st.pin ? [(({ thumb, _h, ...r }) => r)(st.pin)] : []), ...Lib.related(text, 4).filter(x => !st.pin || x.id !== st.pin.id)].slice(0, 5);
    try {
      const r = await api('/api/chat', { method: 'POST', timeout: 100000, body: { messages: msgs, context: ctx, memory: Mem.payload(), web: S().web, image: att ? { data: att.b64, mimeType: 'image/jpeg' } : undefined } });
      st.chat[st.chat.indexOf(typing)] = { role: 'a', text: r.reply, sources: r.sources, hadImage: !!att, ts: Date.now() };
      if (S().hands || S().voice === 'always' || (S().voice === 'voice' && voice)) Voice.speak(r.reply, null);
      afterTurn();
      if (att) st.lastImage = att;
    } catch (e) { st.chat[st.chat.indexOf(typing)] = { role: 'a', err: true, text: e.message }; }
    saveChat(); paintMsgs(); paintComposer();
  }
  let turns = 0;
  function afterTurn() {
    turns++;
    const real = st.chat.filter(m => !m.typing && !m.err && !m.live && !m.itemId);
    if (turns % 2 === 1 || /remember|my name|i like|i prefer|i am|i'm/i.test(real.slice(-2)[0]?.text || '')) Mem.learn(real.slice(-4).map(m => ({ role: m.role, text: m.text })));
    const open = real.filter(m => (m.ts || 0) > Mem.d.upTo);
    if (open.length > 36) { const older = open.slice(0, 18); Mem.fold(older.map(m => ({ role: m.role, text: m.text })), older[older.length - 1].ts); }
  }
  function pushUser(text, img) { st.chat.push({ role: 'u', text, img, ts: Date.now() }); paintMsgs(); paintComposer(); saveChat(); }
  async function chatSave(url) {
    const m = { role: 'a', live: true, text: 'Saving this link… I will tell you when it is ready.' }; st.chat.push(m); paintMsgs(); paintComposer();
    try {
      const { jobId } = await api('/api/save', { method: 'POST', body: { url } });
      const item = await watch(jobId, j => { const i = stageIdx[j.stage] ?? 0; m.text = STAGES[i] + '…'; paintMsgs(); });
      await Lib.put(item); setS({ firstSaved: true }); m.live = false; m.itemId = item.id;
      const bits = [item.summary, item.recommendations?.length ? 'Picks: ' + item.recommendations.map(r => r.name).slice(0, 8).join(', ') + '.' : '', item.steps?.length ? item.steps.length + ' steps saved.' : ''].filter(Boolean);
      m.text = 'Saved: ' + item.title + '\n' + bits.join('\n'); if ((item.warnings || []).length) m.text += '\nNote: ' + item.warnings[0];
    } catch (e) { m.live = false; m.err = true; m.text = e.message; m.upload = e.code === 'NEEDS_UPLOAD' && !P.compact; }
    saveChat(); paintMsgs(); paintComposer();
  }
  async function micTap() {
    try { await Rec.start(); } catch (e) { toast(e.message); return; }
    st.recording = true; paintComposer(); clearInterval(recTimer);
    let heard = false, lastLoud = Date.now();
    recTimer = setInterval(() => {
      const t = $('#rtime'); if (t) t.textContent = 'Listening… ' + clock(Rec.secs);
      const lv = Rec.level(); if (lv > 2200) { heard = true; lastLoud = Date.now(); }
      if (heard && Date.now() - lastLoud > 1600) recStop(false);                 // you stopped talking: send
      else if (!heard && Rec.secs > (S().hands ? 12 : 40)) recStop(true);        // nobody spoke: give up
      else if (Rec.secs > 180) recStop(false);
    }, 200);
  }
  async function recStop(cancel) {
    clearInterval(recTimer); st.recording = false; const rec = await Rec.stop(cancel); paintComposer(); if (!rec) return;
    toast('Got it, thinking…');
    try { const text = await transcribeBlob(rec); if (!text) { toast('I did not hear anything. Try again.'); return; } send(text, true); } catch (e) { toast(e.message); }
  }
  function fileToImage(file, max = 1280) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); const d = c.toDataURL('image/jpeg', .85); URL.revokeObjectURL(url); res({ dataUrl: d, b64: d.split(',')[1] }); };
      img.onerror = () => rej(new Error('I could not read that image.')); img.src = url;
    });
  }
  function filePicker(accept, cb) { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = () => i.files[0] && cb(i.files[0]); i.click(); }

  // ================= library =================
  function library() {
    const list = Lib.search(st.q, st.kind); const kinds = [...new Set(Lib.items.map(i => i.kind))];
    return `<div class="top"><div class="grow"><h1>Library</h1><div class="sub">${Lib.items.length} saved ${Lib.items.length === 1 ? 'item' : 'items'}</div></div></div>
    <div class="search"><div class="box">${icon('search')}<input id="q" type="search" placeholder="Search everything you saved" value="${esc(st.q)}" autocomplete="off"></div>
    ${kinds.length > 1 ? `<div class="chips"><button class="chip ${st.kind === 'all' ? 'on' : ''}" data-a="kind" data-k="all">All</button>${kinds.map(k => `<button class="chip ${st.kind === k ? 'on' : ''}" data-a="kind" data-k="${k}">${(KIND[k] || KIND.other).label}</button>`).join('')}</div>` : ''}</div>
    <div id="list">${listHtml(list)}</div>`;
  }
  function listHtml(list) {
    if (list.length) return list.map(itemCard).join('');
    return Lib.items.length ? `<div class="empty">${icon('search')}<b>Nothing found</b>Try a different word.</div>` : `<div class="empty">${icon('lib')}<b>Your library is empty</b>Save your first Reel and it will appear here.<div class="mt2"><button class="btn" data-a="tab" data-t="home">Save a Reel</button></div></div>`;
  }
  function detail(it) {
    if (!it) { st.detail = null; return library(); }
    const k = KIND[it.kind] || KIND.other; const r = it.research;
    const sec = (ic, t, body) => body ? `<div class="sect"><h3>${icon(ic)}${t}</h3>${body}</div>` : '';
    return `<div class="top"><button class="iconbtn" data-a="back" aria-label="Back">${icon('left')}</button><div class="grow"></div></div>
    <div class="detail">${it.thumb ? `<div class="cover" style="background-image:url(${it.thumb})"></div>` : ''}
    <h1>${esc(it.title)}</h1><div class="row" style="flex-wrap:wrap;gap:8px"><span class="tag">${k.label}</span>${it.status === 'partial' ? '<span class="tag warn">Partial</span>' : ''}<span class="muted" style="font-size:14px">${ago(it.createdAt)}${it.duration ? ' · ' + clock(it.duration) : ''}</span></div>
    ${(it.warnings || []).map(w => `<div class="note">${esc(w)}</div>`).join('')}
    <div class="acts"><button class="btn sm" data-a="speakItem" data-id="${it.id}">${icon('vol', 'sm')} Listen</button><button class="btn sec2 sm" data-a="askItem" data-id="${it.id}">${icon('chat', 'sm')} Ask</button><button class="btn sec2 sm" data-a="copyItem" data-id="${it.id}">${icon('copy', 'sm')} Copy</button>${A ? `<button class="btn sec2 sm" data-a="shareItem" data-id="${it.id}">${icon('share', 'sm')} Share</button>` : ''}${it.url ? `<button class="btn sec2 sm" data-a="ext" data-u="${esc(it.url)}">${icon('ext', 'sm')} Original</button>` : ''}</div>
    ${it.summary ? `<p style="font-size:17px">${esc(it.summary)}</p>` : ''}
    ${sec('list', 'Step by step', it.steps?.length ? `<ol class="num" style="padding:0">${it.steps.map(s => `<li><span><b>${esc(s.title)}</b><span>${esc(s.detail || '')}</span></span></li>`).join('')}</ol>` : '')}
    ${sec('star', 'Picks', it.recommendations?.length ? it.recommendations.map(x => `<div class="rec"><b>${esc(x.name)}</b> <span class="y">${esc(x.year || '')}${x.type ? ' · ' + esc(x.type) : ''}</span>${x.why ? `<div class="muted">${esc(x.why)}</div>` : ''}</div>`).join('') : '')}
    ${sec('spark', 'Key points', it.key_points?.length ? `<ul class="bul" style="padding:0">${it.key_points.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '')}
    ${sec('globe', 'From the web', r && r.items?.length ? r.items.map(x => `<div class="rec"><b>${esc(x.name)}</b><div>${esc(x.what)}</div><div class="muted">${esc(x.uses)}</div>${x.link ? `<a class="link" href="#" data-a="ext" data-u="${esc(x.link)}">${icon('ext', 'sm')} ${esc(domainOf(x.link))}</a>` : ''}</div>`).join('') + ((r.sources || []).length ? `<div class="muted" style="font-size:14px">Sources: ${r.sources.slice(0, 5).map(s => `<a class="link" href="#" data-a="ext" data-u="${esc(s.url)}">${esc((s.title || '').slice(0, 30))}</a>`).join(' · ')}</div>` : '') : '')}
    ${sec('bulb', 'Good to know', it.facts?.length ? `<ul class="bul" style="padding:0">${it.facts.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '')}
    ${it.transcript ? `<div class="sect"><details><summary>Everything that was said ${icon('down', 'sm')}</summary><p>${esc(it.transcript)}</p></details></div>` : ''}
    <div class="sect"><button class="btn danger" data-a="delItem" data-id="${it.id}">${icon('trash', 'sm')} Delete from library</button></div></div>`;
  }

  // ================= settings =================
  const seg = (a, cur, opts) => `<div class="seg">${opts.map(([v, l, ic]) => `<button class="${cur === v ? 'on' : ''}" data-a="${a}" data-v="${v}">${ic ? icon(ic, 'sm') : ''}${l}</button>`).join('')}</div>`;
  const sw = (a, on) => `<span class="sw ${on ? 'on' : ''}" data-a="${a}" role="switch" aria-checked="${on}"></span>`;
  function settings() {
    const s = S(), h = st.health; const t = st.testing;
    const status = t ? (t.state === 'wait' ? `<div class="status wait">${icon('refresh', 'sm')} Checking…</div>` : t.state === 'ok' ? `<div class="status ok">${icon('check', 'sm')} Connected</div>` : `<div class="status bad">${icon('alert', 'sm')} ${esc(t.msg)}</div>`) : s.server ? `<div class="status ${s.connected ? 'ok' : 'wait'}">${icon(s.connected ? 'check' : 'info', 'sm')} ${esc(domainOf(s.server) || s.server)}</div>` : '';
    return `<div class="top"><div class="grow"><h1>Settings</h1></div></div>
    <div class="card"><h2>Server</h2><textarea class="input" id="code" rows="2" placeholder="Paste connection code or server address">${esc(st.codeDraft ?? '')}</textarea>
      <div class="row mt"><button class="btn sm" data-a="saveConn">Connect</button><button class="btn line sm" data-a="pasteCode">${icon('clip', 'sm')} Paste</button></div>${status}
      ${h ? `<div class="mt"><div class="kv">Gemini key<b>${h.gemini ? 'Ready' : 'Missing'}</b></div><div class="kv">Groq key<b>${h.groq ? 'Ready' : 'Missing'}</b></div><div class="kv">Video downloader<b>${h.ytdlp ? 'Ready' : 'Not installed'}</b></div><div class="kv">AI model<b>${esc(h.model)}</b></div><div class="kv">Image model<b>${esc(h.visionModel)}</b></div></div>` : ''}</div>
    <div class="card"><h2>Appearance</h2>${seg('theme', s.theme, [['system', 'Auto', 'auto'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']])}</div>
    <div class="card"><h2>Voice replies</h2>${seg('voice', s.voice, [['voice', 'When I talk'], ['always', 'Always'], ['off', 'Off']])}
      <div class="set mt"><div class="l"><b>Hands-free conversation</b><small>After I answer, I listen again by myself</small></div>${sw('handsSet', s.hands)}</div>
      <div class="set"><div class="l"><b>Search the web in chat</b><small>Uses Google Search for fresh answers</small></div>${sw('web', s.web)}</div></div>
    <div class="card"><h2>Copied links</h2>
      <div class="set"><div class="l"><b>Save copied links automatically</b><small>${A ? 'Copy a Reel link and I save it in the background (needs the floating bubble on)' : 'Copy a Reel link, then click here and I save it'}</small></div>${sw('autoSave', s.autoSave)}</div>
      <div class="set"><div class="l"><b>Read it to me when ready</b><small>I speak the summary when a link is saved</small></div>${sw('autoSpeak', s.autoSpeak)}</div></div>
    <div class="card"><h2>What I remember about you</h2>${Mem.d.facts.length ? Mem.d.facts.map((f, i) => `<div class="set"><div class="l"><b style="font-weight:500">${esc(f)}</b></div><button class="mini" data-a="forget" data-i="${i}" aria-label="Forget this">${icon('x', 'sm')}</button></div>`).join('') + `<button class="btn danger sm mt" data-a="forgetAll">Forget everything</button>` : `<p class="muted">Nothing yet. Tell me about yourself in chat and I will remember it, even after you close the app.</p>`}</div>
    ${A ? `<div class="card"><h2>On this phone</h2>
      <button class="set" data-a="toggleBubble"><div class="l"><b>Floating bubble</b><small>Chat over Instagram and other apps</small></div>${sw('', bubbleOn())}</button>
      <button class="set" data-a="askMic"><div class="l"><b>Microphone</b><small>${A.hasMic() ? 'Allowed' : 'Tap to allow'}</small></div>${A.hasMic() ? icon('check', 'sm') : icon('right', 'sm')}</button></div>` : ''}
    <div class="card"><h2>Your library</h2><div class="kv">Saved here<b>${Lib.items.length} items</b></div>
      <div class="row mt"><button class="btn sec2 sm" data-a="export">${icon('up', 'sm')} Export</button><button class="btn sec2 sm" data-a="import">${icon('plus', 'sm')} Import</button></div></div>
    <div class="card"><h2>What I can and cannot do</h2><ul class="honest">
      <li><b>Instagram Reels:</b> the server tries to download the video. Instagram sometimes blocks servers. If so, save the video to your phone and upload it. I always read the public caption.</li>
      <li><b>Listen along:</b> Android lets me capture the sound a video plays, but only if the app allows it. If Instagram blocks it, I still read the screen.</li>
      <li><b>Floating bubble:</b> works over other apps. Android asks you to allow it once.</li>
      <li><b>Free limits:</b> Gemini and Groq free plans have daily limits. If one is reached, wait a bit.</li></ul>
      ${A ? `<div class="kv mt">Version<b>${esc(A.appVersion())}</b></div>` : ''}</div>`;
  }
  async function testConn(raw, silent) {
    const c = parseCode(raw);
    if (!c) { st.testing = { state: 'bad', msg: 'That does not look like a connection code or a web address.' }; return false; }
    st.testing = { state: 'wait' }; rerenderNow();
    try {
      const h = await api('/api/health', { server: c.u, token: c.t, timeout: 20000 });
      await api('/api/items?limit=1', { server: c.u, token: c.t, timeout: 20000 });
      setS({ server: c.u, token: c.t, connected: true }); st.health = h; st.testing = { state: 'ok' };
      if (!h.gemini || !h.groq) st.testing = { state: 'bad', msg: 'Connected, but the server is missing ' + [!h.gemini && 'GEMINI_API_KEY', !h.groq && 'GROQ_API_KEY'].filter(Boolean).join(' and ') + '.' };
      syncLibrary().then(() => { if (st.tab === 'home' || st.tab === 'library') render(); });
      return true;
    } catch (e) { st.testing = { state: 'bad', msg: e.code === 'BAD_TOKEN' ? 'The access token in the code is wrong.' : e.message }; return false; }
  }
  const rerenderNow = () => { const code = $('#code'); if (code) st.codeDraft = code.value; render(); };

  // ================= listen along (Android) =================
  function sheet(html) { st.sheet = true; const d = document.createElement('div'); d.className = 'scrim'; d.id = 'sheet'; d.innerHTML = `<div class="sheet">${html}</div>`; d.addEventListener('click', e => { if (e.target === d) closeSheet(); }); document.body.appendChild(d); }
  function closeSheet() { st.sheet = false; const d = $('#sheet'); d && d.remove(); }
  function listenTap() {
    if (st.listen) return A.stopListen();
    if (!A.hasMic()) { A.requestMic(); toast('Allow the microphone first, then tap again'); return; }
    sheet(`<h2>Listen along</h2><p>I will listen to the sound your phone is playing and watch the screen while you watch a video. Android will ask you to confirm. Nothing is saved until you press Stop.</p><button class="btn" data-a="listenGo">Start listening</button><button class="btn line" data-a="closeSheet">Not now</button><p class="muted mt" style="font-size:13px;margin:12px 0 0">Some apps block sound capture. If that happens I will tell you, and I will still read the screen.</p>`);
  }

  // ================= events =================
  const act = {
    tab: (el) => go(el.dataset.t), obNext: () => { st.ob++; render(); }, obSkip: () => { st.ob = 2; render(); },
    obTest: async () => { const c = $('#code'); st.codeDraft = c ? c.value : ''; await testConn(st.codeDraft); render(); },
    obDone: () => { setS({ onboarded: true }); st.ob = 0; go('home'); },
    pasteCode: async () => { try { const t = A ? A.readClipboard() : await navigator.clipboard.readText(); const c = $('#code'); if (c) { c.value = t.trim(); st.codeDraft = c.value; } else st.codeDraft = t.trim(); } catch { toast('Long-press the box and paste'); } },
    saveConn: async () => { const c = $('#code'); st.codeDraft = c ? c.value : ''; await testConn(st.codeDraft); render(); },
    save: () => { const v = ($('#url').value || '').trim(); const u = findUrl(v); if (!u) { toast('Paste a link first'); return; } saveUrl(u); },
    saveClip: () => { const u = st.clip; st.clip = ''; saveUrl(u); },
    focusUrl: () => { const i = $('#url'); i && i.focus(); },
    talk: () => { go('chat'); setTimeout(micTap, 250); },
    photo: () => filePicker('image/*', async f => { try { st.attach = await fileToImage(f); if (st.tab !== 'chat') go('chat'); else { paintComposer(); } syncAct(); } catch (e) { toast(e.message); } }),
    pickVideo: () => filePicker('video/*,audio/*', f => { const url = st.job && st.job.url; runJob({ label: f.name, url, start: () => { const fd = new FormData(); fd.append('file', f, f.name); if (url) fd.append('url', url); return api('/api/reels/upload', { method: 'POST', form: fd, timeout: 600000 }); } }); }),
    retryJob: () => { const j = st.job; st.job = null; j.retry && j.retry(); },
    dismissJob: () => { st.job = null; paintJob(); },
    backToApp: () => A && A.goBack(),
    open: (el) => { st.detail = el.dataset.id; st.tab = 'library'; render(); view().scrollTop = 0; },
    back: () => { st.detail = null; render(); },
    kind: (el) => { st.kind = el.dataset.k; render(); },
    ext: (el, e) => { e.preventDefault(); openUrl(el.dataset.u); },
    speakItem: (el) => { const it = Lib.get(el.dataset.id); Voice.busy ? Voice.stop() : Voice.speak([it.title, it.summary, ...(it.steps || []).map((s, i) => `Step ${i + 1}. ${s.title}. ${s.detail}`)].join('. '), it.language); },
    askItem: (el) => { st.pin = Lib.get(el.dataset.id); go('chat'); },
    copyItem: (el) => copy(itemText(Lib.get(el.dataset.id))),
    shareItem: (el) => A.shareText(itemText(Lib.get(el.dataset.id))),
    delItem: (el) => sheet(`<h2>Delete this?</h2><p>It will be removed from your library on this device and on your server.</p><button class="btn danger" data-a="delYes" data-id="${el.dataset.id}">Delete</button><button class="btn line" data-a="closeSheet">Keep it</button>`),
    delYes: async (el) => { const id = el.dataset.id; closeSheet(); await Lib.del(id); try { await api('/api/items/' + id, { method: 'DELETE' }); } catch {} st.detail = null; render(); toast('Deleted'); },
    theme: (el) => { setS({ theme: el.dataset.v }); render(); }, voice: (el) => { setS({ voice: el.dataset.v }); render(); },
    web: () => { setS({ web: !S().web }); render(); },
    toggleBubble: () => {
      if (!A) return; if (bubbleOn()) { A.stopBubble(); } else if (!A.hasOverlayPermission()) { st.wantBubble = true; A.requestOverlayPermission(); toast('Turn on “Allow display over other apps”, then come back'); return; } else { A.startBubble(); }
      setTimeout(render, 500);
    },
    askMic: () => { if (!A.hasMic()) A.requestMic(); else toast('Microphone is already allowed'); },
    listen: listenTap, listenGo: () => { closeSheet(); A.startListen(); }, closeSheet,
    listenStop: () => A.stopListen(), listenCancel: () => A.cancelListen(),
    savePage: async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !/^https?:/.test(tab.url || '')) { toast('Open a web page first'); return; }
        if (isVideoHost(tab.url)) return saveUrl(tab.url);
        let text = '', selection = '';
        try { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => ({ t: document.body.innerText.slice(0, 40000), s: String(getSelection()) }) }); text = r.result.t; selection = r.result.s; } catch {}
        runJob({ label: tab.title || domainOf(tab.url), url: tab.url, start: () => api('/api/save', { method: 'POST', body: { url: tab.url, title: tab.title, text, selection } }) });
      } catch (e) { toast('Could not read this page'); }
    },
    send: () => { const t = $('#msg'); const v = t ? t.value : ''; if (t) t.value = ''; send(v, false); }, mic: micTap, recStop: () => recStop(false), recCancel: () => recStop(true),
    sugg: (el) => send(el.dataset.s, false), unpin: () => { st.pin = null; paintMsgs(); }, unattach: () => { st.attach = null; paintComposer(); },
    newChat: () => { st.chat = []; st.pin = null; saveChat(); paintMsgs(); },
    speakMsg: (el) => { const m = st.chat[+el.dataset.i]; Voice.busy ? Voice.stop() : Voice.speak(m.text); },
    copyMsg: (el) => copy(st.chat[+el.dataset.i].text),
    saveImg: async (el) => { const a = st.lastImage; if (!a) { toast('That image is no longer available'); return; } runJob({ label: 'Image', start: () => api('/api/vision', { method: 'POST', body: { image: { data: a.b64, mimeType: 'image/jpeg' }, save: true } }) }); },
    talkAbout: (el) => { st.pin = Lib.get(el.dataset.id) || (st.job && st.job.item); go('chat'); },
    hands: () => { setS({ hands: !S().hands }); toast(S().hands ? 'Hands-free on. I will listen after I answer.' : 'Hands-free off'); if (st.tab === 'chat') { render(); } if (S().hands && !st.recording) micTap(); },
    autoSave: () => { setS({ autoSave: !S().autoSave }); render(); }, autoSpeak: () => { setS({ autoSpeak: !S().autoSpeak }); render(); }, handsSet: () => { setS({ hands: !S().hands }); render(); },
    forget: (el) => { Mem.remove(+el.dataset.i); render(); }, forgetAll: () => { Mem.clear(); render(); toast('I forgot everything about you'); },
    closePanel: () => A && A.closePanel(), openApp: () => A && A.openApp(),
    screenShot: () => { if (!A.listenActive()) { toast('Start “Listen along” in the app first, then I can see your screen'); return; } const b64 = A.latestFrameBase64(); if (!b64) { toast('No screen picture yet. Try again in a moment.'); return; } st.attach = { dataUrl: 'data:image/jpeg;base64,' + b64, b64 }; paintComposer(); syncAct(); },
    export: async () => {
      if (A) { A.openUrl(S().server + '/api/items?full=1&token=' + encodeURIComponent(S().token)); return; }
      const blob = new Blob([JSON.stringify(Lib.items.map(({ _h, ...r }) => r), null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'companion-library.json'; a.click();
    },
    import: () => filePicker('application/json', async f => { try { const arr = JSON.parse(await f.text()); const list = Array.isArray(arr) ? arr : arr.items; for (const it of list) if (it && it.id) await Lib.put(it); await syncLibrary(); toast('Imported ' + list.length); render(); } catch { toast('That file is not a library export'); } }),
  };
  document.addEventListener('click', (e) => { let el = e.target.closest('[data-a]'); if (!el) { const row = e.target.closest('.set'); el = row && row.querySelector('.sw[data-a]'); } if (!el) return; const fn = act[el.dataset.a]; if (fn) { fn(el, e); } });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'url') st.urlDraft = e.target.value;
    else if (e.target.id === 'msg') syncAct();
    else if (e.target.id === 'q') { st.q = e.target.value; const l = $('#list'); if (l) l.innerHTML = listHtml(Lib.search(st.q, st.kind)); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'msg' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); act.send(); }
    if (e.target.id === 'url' && e.key === 'Enter') { e.preventDefault(); act.save(); }
  });
  window.__back = () => { if (st.sheet) { closeSheet(); return true; } if (st.detail) { st.detail = null; render(); return true; } if (st.recording) { recStop(true); return true; } if (st.tab !== 'home' && !P.compact) { go('home'); return true; } return false; };

  // ================= native events (Android) =================
  let pendingUpload = null;
  function handleShared(s) {
    if (!S().onboarded) setS({ onboarded: true });
    if (!S().server) { go('settings'); toast('Connect to your server first, then share again'); return; }
    if (s.kind === 'text') {
      const url = findUrl(s.text);
      if (url) return runJob({ label: domainOf(url) || 'Link', url, fromShare: true, start: saveBody(url, { note: s.text.replace(url, '').trim().slice(0, 500) }) });
      return runJob({ label: 'Note', fromShare: true, start: () => api('/api/save', { method: 'POST', body: { text: s.text, title: s.subject || '' } }) });
    }
    if (s.kind === 'video' || s.kind === 'audio') return runJob({ label: s.name || 'Shared file', fromShare: true, start: () => new Promise((res, rej) => { pendingUpload = { res, rej }; A.uploadShared(S().server, S().token); }) });
    if (s.kind === 'image') { const b64 = A.sharedImageBase64(); if (!b64) { toast('I could not open that image'); return; } st.attach = { dataUrl: 'data:image/jpeg;base64,' + b64, b64 }; go('chat'); syncAct(); }
  }
  onNative('share', handleShared);
  onNative('uploadJob', (e) => { if (e.kind === 'share' && pendingUpload) { pendingUpload.res({ jobId: e.jobId }); pendingUpload = null; } else runJob({ label: 'What I heard', kind: 'listen', start: async () => ({ jobId: e.jobId }) }); });
  onNative('uploadError', (e) => { if (pendingUpload) { pendingUpload.rej(new Err('UPLOAD', e.message)); pendingUpload = null; } else toast(e.message); });
  onNative('auto', (e) => {
    if (e.state === 'start') { if (st.job && st.job.status === 'running') return; st.job = { status: 'running', label: domainOf(e.url), url: e.url, stage: 'download', percent: 3, auto: true, retry: () => saveUrl(e.url) }; if (st.tab === 'home') render(); }
    else if (e.state === 'progress') { if (st.job && st.job.auto) { st.job.stage = e.stage; st.job.percent = e.percent; st.job.partial = e.partial; paintJob(); } }
    else if (e.state === 'done') { Lib.put(e.item).then(() => { setS({ firstSaved: true }); st.pin = e.item; st.job = { ...(st.job || {}), status: 'done', item: e.item, percent: 100 }; if (st.tab === 'home') render(); else toast('Saved: ' + e.item.title); }); }
    else if (e.state === 'error') { st.job = { status: 'error', url: e.url, error: { message: e.message }, retry: () => saveUrl(e.url) }; if (st.tab === 'home') render(); }
  });
  onNative('ttsDone', () => { if (S().hands && st.tab === 'chat' && !st.recording && !document.hidden) setTimeout(() => { if (!st.recording && S().hands) micTap(); }, 350); });
  onNative('listen', (e) => {
    if (e.state === 'started') { st.listen = { secs: 0 }; toast('Listening. Go watch your video.'); }
    else if (e.state === 'tick') { if (st.listen) st.listen.secs = e.secs; const t = $('#ltime'); if (t) t.textContent = clock(e.secs); return; }
    else if (e.state === 'stopped') { st.listen = null; toast(e.heard ? 'Got it. Saving…' : 'Saving the screen. No sound was captured.'); }
    else if (e.state === 'cancelled') { st.listen = null; }
    else if (e.state === 'denied') { st.listen = null; toast('Screen capture was not allowed'); }
    else if (e.state === 'error') { st.listen = null; toast(e.message || 'Could not start listening'); }
    if (st.tab === 'home') { render(); }
  });
  onNative('resume', () => {
    if (st.wantBubble && A.hasOverlayPermission()) { st.wantBubble = false; A.startBubble(); }
    if (A) clipCheck();
    if (st.tab === 'home' || st.tab === 'settings' || !S().onboarded) setTimeout(() => { if (!st.recording && document.activeElement && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') render(); }, 200);
  });

  // ================= boot =================
  async function boot() {
    await Lib.load();
    if (A) {
      try { const s = A.takeShared(); if (s) { st.pendingShare = JSON.parse(s); } } catch {}
      try { st.listen = A.listenActive() ? { secs: 0 } : null; } catch {}
    }
    if (P.ext) {
      chrome.storage.local.get('pending', ({ pending }) => pending && takePending(pending));
      chrome.storage.onChanged.addListener((c) => c.pending && c.pending.newValue && takePending(c.pending.newValue));
    }
    render();
    const sp = $('#splash'); setTimeout(() => { sp.classList.add('hide'); setTimeout(() => sp.remove(), 500); }, P.compact ? 150 : 1100);
    if (st.pendingShare) { const s = st.pendingShare; st.pendingShare = null; setTimeout(() => handleShared(s), P.compact ? 0 : 900); }
    if (A) try { const j = A.takePendingJob(); if (j) setTimeout(() => runJob({ label: 'What I heard', kind: 'listen', start: async () => ({ jobId: j }) }), 900); } catch {}
    if (S().server) { api('/api/health', { timeout: 15000 }).then(h => { st.health = h; setS({ connected: true }); }).catch(() => {}); await syncLibrary(); Mem.sync(); if (st.tab === 'home' || st.tab === 'library') render(); }
    if (A) clipCheck();
  }
  function takePending(p) {
    chrome.storage.local.remove('pending'); if (!S().server) { go('settings'); toast('Connect to your server first'); return; }
    if (p.url && !p.text && !p.selection && isVideoHost(p.url)) saveUrl(p.url);
    else runJob({ label: p.title || domainOf(p.url), url: p.url, start: () => api('/api/save', { method: 'POST', body: { url: p.url, title: p.title, text: p.text || '', selection: p.selection || '' } }) });
  }
  // A copied video link: save it automatically (or show a one-tap chip when auto-save is off).
  function clipFound(u) {
    if (!u || !isVideoHost(u) || u === st.lastClip || (st.job && st.job.status === 'running')) return;
    st.lastClip = u;
    if (Lib.items.some(i => i.url === u && i.status === 'complete')) return;
    if (S().autoSave && S().server && S().onboarded && !P.compact && !(A && bubbleOn())) { toast('Link found. Saving it for you…'); saveUrl(u); }
    else if (!S().autoSave || !S().server) { st.clip = u; if (st.tab === 'home') render(); }
  }
  async function clipCheck() { try { clipFound(findUrl(A ? A.readClipboard() : await navigator.clipboard.readText())); } catch {} }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) clipCheck(); });
  window.addEventListener('focus', () => { if (!A) clipCheck(); });
  boot();
})();
