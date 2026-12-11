/* voice.js — голосовая комната поверх чата.
   Звук идёт напрямую между браузерами (WebRTC), сервер только сводит участников.
   Ни ключа, ни адреса таблицы в коде нет — адрес перехватывается у самого чата.
   Подключается в <head> после notify.js. */
(function () {
  'use strict';

  var DEF = {
    micGain: 100, volume: 100, vad: 6, vadOn: true, pttOn: false,
    ns: true, ec: true, agc: true, sounds: true, deviceId: ''
  };
  var S = {
    api: '', me: '', name: '', joined: false, joining: false, open: false,
    ice: null, since: 0, outbox: [], seen: {}, peers: {},
    raw: null, ac: null, src: null, gain: null, dest: null, analyser: null, buf: null, outTrack: null, outStream: null,
    poll: 0, stats: 0, raf: 0, watch: 0, gateUntil: 0, level: 0,
    muted: false, deaf: false, pttHeld: false, testing: 0, blocked: false,
    watchCount: 0, log: [], cfg: {}, restarts: {}, ready: false
  };
  var HUES = ['#a78bfa', '#38bdf8', '#22c55e', '#f59e0b', '#fb7185', '#b90f2d'];
  var VV = window.visualViewport || null;
  var MQ = null;
  var LAYOUT_QUEUED = false;
  var RO = null;

  /* ---------- настройки ---------- */
  function loadCfg() {
    S.cfg = {};
    Object.keys(DEF).forEach(function (k) { S.cfg[k] = DEF[k]; });
    try {
      var raw = JSON.parse(localStorage.getItem('vcCfg') || '{}');
      Object.keys(DEF).forEach(function (k) { if (raw[k] !== undefined) S.cfg[k] = raw[k]; });
    } catch (e) {}
  }
  function saveCfg() { try { localStorage.setItem('vcCfg', JSON.stringify(S.cfg)); } catch (e) {} }

  /* ---------- перехват адреса таблицы ---------- */
  function norm(u) { try { return String(typeof u === 'string' ? u : (u && u.url) || ''); } catch (e) { return ''; } }
  function isApi(u) { return u.indexOf('script.google.') > -1 && u.indexOf('/exec') > -1; }
  var _fetch = window.fetch;
  if (_fetch) {
    window.fetch = function (u) {
      var s = norm(u);
      if (isApi(s)) S.api = s.split('?')[0];
      return _fetch.apply(this, arguments);
    };
  }
  var _open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) {
    var s = norm(u);
    if (isApi(s)) S.api = s.split('?')[0];
    return _open.apply(this, arguments);
  };
  function api() {
    if (S.api) return S.api;
    try {
      var es = performance.getEntriesByType('resource');
      for (var i = es.length - 1; i >= 0; i--) {
        if (isApi(es[i].name || '')) { S.api = es[i].name.split('?')[0]; break; }
      }
    } catch (e) {}
    return S.api;
  }
  function chatName() {
    try { var n = sessionStorage.getItem('chat_user_pure_name'); if (n) return n; } catch (e) {}
    var b = document.getElementById('myBadge');
    if (b && b.textContent && b.textContent.trim() !== '...') return b.textContent.trim();
    return 'Гость';
  }
  function key() {
    var h = (location.hash || '').replace(/\D/g, '');
    if (h.length >= 6) return h;
    try { var s = sessionStorage.getItem('chat_puzzle_digits') || ''; if (/^\d{6,20}$/.test(s)) return s; } catch (e) {}
    return api().replace(/\D/g, '');
  }

  /* ---------- транспорт ---------- */
  function post(p) {
    var u = api();
    if (!u) return Promise.reject(new Error('Канал не активирован'));
    var fd = new FormData();
    Object.keys(p).forEach(function (k) { fd.append(k, p[k]); });
    return fetch(u, { method: 'POST', body: fd }).then(function (r) {
      return r.text().then(function (t) {
        try { return JSON.parse(t); }
        catch (e) { throw new Error('Сервер вернул не JSON (HTTP ' + r.status + ')'); }
      });
    });
  }
  function push(to, type, data) { S.outbox.push({ to: to, type: type, data: data }); }

  /* ---------- помощники ---------- */
  function $(s) { return document.querySelector(s); }
  function el(t, c, x) { var n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; }
  function hue(s) { var h = 0, v = String(s); for (var i = 0; i < v.length; i++) h = (h * 31 + v.charCodeAt(i)) % 9973; return HUES[h % HUES.length]; }
  function ini(s) { var v = String(s).replace(/[^0-9A-Za-zА-Яа-яЁё]/g, ''); return (v.slice(0, 2) || '??').toUpperCase(); }
  function inline() { var d = $('#vcDock'); return !!(d && d.classList.contains('vc-inline')); }
  function toast(m) {
    var t = el('div', 'vc-toast', m);
    document.body.appendChild(t);
    layout();
    setTimeout(function () { t.remove(); }, 4200);
  }
  function logLine(text, kind) {
    S.log.unshift({ t: Date.now(), text: text, kind: kind || 'info' });
    if (S.log.length > 40) S.log.pop();
    var box = $('#vcLog'); if (!box) return;
    box.innerHTML = '';
    S.log.forEach(function (r) {
      var line = el('div', 'vc-line vc-' + r.kind);
      line.appendChild(el('span', 'vc-time', new Date(r.t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })));
      line.appendChild(el('span', null, r.text));
      box.appendChild(line);
    });
  }

  /* ---------- раскладка: панель никогда не накрывает композер ---------- */
  function queueLayout() {
    if (LAYOUT_QUEUED) return;
    LAYOUT_QUEUED = true;
    requestAnimationFrame(function () { LAYOUT_QUEUED = false; layout(); });
  }
  function placeDock() {
    var dock = $('#vcDock'); if (!dock) return;
    var box = document.getElementById('chatBox');
    var form = $('#chatForm');
    var wantInline = MQ ? MQ.matches : window.innerWidth <= 860;
    if (wantInline && box && form) {
      if (dock.parentNode !== box || dock.nextElementSibling !== form) box.insertBefore(dock, form);
      dock.classList.add('vc-inline');
    } else {
      if (dock.parentNode !== document.body) document.body.appendChild(dock);
      dock.classList.remove('vc-inline');
      dock.style.maxHeight = '';
      dock._cap = 0;
    }
    queueLayout();
  }
  function layout() {
    var dock = $('#vcDock'), fab = $('#vcFab'), form = $('#chatForm');
    var head = document.querySelector('.chat-header');
    var root = document.documentElement;
    var vvH = VV ? VV.height : window.innerHeight;
    root.style.setProperty('--vc-vh', Math.round(vvH) + 'px');

    var isIn = inline();
    if (dock && isIn) {
      var headH = head ? head.offsetHeight : 0;
      var formH = form ? form.offsetHeight : 0;
      var cap = Math.round(vvH * 0.44);
      var room = Math.round(vvH - headH - formH - 96);
      var max = Math.max(138, Math.min(cap, room));
      if (dock._cap !== max) { dock._cap = max; dock.style.maxHeight = max + 'px'; }
    } else if (dock && dock._cap) {
      dock._cap = 0; dock.style.maxHeight = '';
    }

    var anchor = (isIn && S.open && dock) ? dock : form;
    var vh = root.clientHeight || window.innerHeight;
    var bottom = 14;
    if (anchor) {
      var r = anchor.getBoundingClientRect();
      if (r.height || r.top) bottom = Math.max(10, Math.round(vh - r.top + 12));
    }
    if (fab) {
      fab.style.bottom = bottom + 'px';
      fab.style.left = isIn ? '10px' : (S.open && window.innerWidth >= 1200 ? '328px' : '14px');
      fab.style.display = (isIn && S.open) ? 'none' : '';
      fab.style.visibility = S.ready ? 'visible' : 'hidden';
    }
    var toasts = document.querySelectorAll('.vc-toast');
    for (var i = 0; i < toasts.length; i++) toasts[i].style.bottom = (bottom + 56) + 'px';
    root.style.setProperty('--vc-composer', (form ? form.offsetHeight : 112) + 'px');
  }

  /* ---------- звуковые сигналы комнаты ---------- */
  function earcon(kind) {
    if (!S.cfg.sounds || !S.ac) return;
    try {
      var t0 = S.ac.currentTime;
      var seq = kind === 'join' ? [[523, 0], [784, .09]]
        : kind === 'leave' ? [[523, 0], [349, .09]]
        : kind === 'on' ? [[880, 0]]
        : kind === 'off' ? [[392, 0]]
        : kind === 'ptt' ? [[1046, 0]]
        : kind === 'err' ? [[196, 0], [155, .12]]
        : [[660, 0]];
      seq.forEach(function (p) {
        var o = S.ac.createOscillator(), g = S.ac.createGain();
        o.type = kind === 'err' ? 'sawtooth' : 'sine';
        o.frequency.value = p[0];
        g.gain.setValueAtTime(0.0001, t0 + p[1]);
        g.gain.exponentialRampToValueAtTime(0.10, t0 + p[1] + .012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + p[1] + .16);
        o.connect(g); g.connect(S.ac.destination);
        o.start(t0 + p[1]); o.stop(t0 + p[1] + .2);
      });
    } catch (e) {}
  }

  /* ---------- микрофон и граф обработки ---------- */
  function constraints() {
    var a = { echoCancellation: !!S.cfg.ec, noiseSuppression: !!S.cfg.ns, autoGainControl: !!S.cfg.agc, channelCount: 1 };
    if (S.cfg.deviceId) a.deviceId = { exact: S.cfg.deviceId };
    return { audio: a, video: false };
  }
  function ensureGraph() {
    if (!S.ac) {
      var AC = window.AudioContext || window.webkitAudioContext;
      S.ac = new AC();
      S.gain = S.ac.createGain();
      S.analyser = S.ac.createAnalyser();
      S.analyser.fftSize = 1024;
      S.buf = new Uint8Array(S.analyser.fftSize);
      S.dest = S.ac.createMediaStreamDestination();
      S.gain.connect(S.analyser);
      S.gain.connect(S.dest);
      S.outStream = S.dest.stream;
      S.outTrack = S.outStream.getAudioTracks()[0];
    }
    S.gain.gain.value = Math.max(0, Math.min(2, S.cfg.micGain / 100));
    if (S.ac.state === 'suspended') S.ac.resume().catch(function () {});
  }
  function attachSource(stream) {
    if (S.src) { try { S.src.disconnect(); } catch (e) {} }
    S.src = S.ac.createMediaStreamSource(stream);
    S.src.connect(S.gain);
  }
  function getMic() {
    return navigator.mediaDevices.getUserMedia(constraints()).then(function (st) {
      if (S.raw) S.raw.getTracks().forEach(function (t) { t.stop(); });
      S.raw = st;
      ensureGraph();
      attachSource(st);
      applyGate(true);
      return st;
    });
  }
  function refreshDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then(function (list) {
      var sel = $('#vcDev'); if (!sel) return;
      var ins = list.filter(function (d) { return d.kind === 'audioinput'; });
      sel.innerHTML = '';
      var def = el('option', null, 'Системный по умолчанию');
      def.value = '';
      sel.appendChild(def);
      ins.forEach(function (d, i) {
        var o = el('option', null, d.label || ('Микрофон ' + (i + 1)));
        o.value = d.deviceId;
        sel.appendChild(o);
      });
      sel.value = S.cfg.deviceId || '';
    }).catch(function () {});
  }

  /* ---------- ворота микрофона: mute / рация / голос ---------- */
  function applyGate(force) {
    if (!S.outTrack) return;
    var want;
    if (S.muted) want = false;
    else if (S.cfg.pttOn) want = S.pttHeld;
    else if (S.cfg.vadOn) want = force ? false : (Date.now() < S.gateUntil);
    else want = true;
    if (S.outTrack.enabled !== want) {
      S.outTrack.enabled = want;
      paintControls();
      broadcastState();
    }
  }
  function broadcastState() {
    if (!S.joined) return;
    push('*', 'state', { muted: !S.outTrack || !S.outTrack.enabled, deaf: S.deaf });
  }

  /* ---------- WebRTC ---------- */
  function peerEntry(id, name) {
    if (S.peers[id]) { if (name) S.peers[id].name = name; return S.peers[id]; }
    var audio = document.createElement('audio');
    audio.autoplay = true; audio.playsInline = true; audio.setAttribute('playsinline', '');
    $('#vcSink').appendChild(audio);
    S.peers[id] = {
      id: id, name: name || id.split('-')[0], pc: null, audio: audio, queued: [],
      level: 0, vol: 100, state: 'new', rtt: 0, loss: 0, muted: false, deaf: false, born: Date.now()
    };
    renderPeers();
    return S.peers[id];
  }
  function makePC(p, initiator) {
    if (p.pc) return p.pc;
    var pc = new RTCPeerConnection({ iceServers: S.ice || [{ urls: 'stun:stun.l.google.com:19302' }], bundlePolicy: 'max-bundle' });
    p.pc = pc;
    p.queued = [];
    pc.addTrack(S.outTrack, S.outStream);
    pc.onicecandidate = function (e) { if (e.candidate) push(p.id, 'ice', e.candidate.toJSON()); };
    pc.ontrack = function (e) {
      var st = (e.streams && e.streams[0]) ? e.streams[0] : new MediaStream([e.track]);
      p.audio.srcObject = st;
      p.audio.volume = S.deaf ? 0 : Math.max(0, Math.min(1, (S.cfg.volume / 100) * (p.vol / 100)));
      var pr = p.audio.play();
      if (pr && pr.catch) pr.catch(function () { S.blocked = true; paintControls(); });
    };
    pc.onconnectionstatechange = function () {
      p.state = pc.connectionState;
      if (pc.connectionState === 'connected') {
        S.restarts[p.id] = 0;
        logLine('@' + p.name + ' на связи', 'ok');
        earcon('join');
      }
      if (pc.connectionState === 'failed') {
        if ((S.restarts[p.id] || 0) < 1) {
          S.restarts[p.id] = (S.restarts[p.id] || 0) + 1;
          try { pc.restartIce(); } catch (e) {}
          logLine('@' + p.name + ': обрыв, переподключение…', 'warn');
        } else {
          logLine('@' + p.name + ': соединение не удалось (нужен TURN)', 'err');
          earcon('err');
        }
      }
      renderPeers(); paintStat();
    };
    if (initiator) offerTo(p);
    return pc;
  }
  function offerTo(p) {
    var pc = makePC(p, false);
    pc.createOffer().then(function (o) { return pc.setLocalDescription(o); })
      .then(function () { push(p.id, 'offer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp }); })
      .catch(function (e) { logLine('Ошибка offer: ' + e.message, 'err'); });
  }
  function dropPeer(id, quiet) {
    var p = S.peers[id]; if (!p) return;
    try { if (p.pc) p.pc.close(); } catch (e) {}
    try { p.audio.srcObject = null; p.audio.remove(); } catch (e) {}
    delete S.peers[id];
    delete S.restarts[id];
    if (!quiet) { logLine('@' + p.name + ' покинул комнату', 'warn'); earcon('leave'); }
    renderPeers(); paintStat();
  }
  function flushIce(p) {
    if (!p.pc || !p.pc.remoteDescription || !p.queued) return;
    p.queued.forEach(function (c) { p.pc.addIceCandidate(c).catch(function () {}); });
    p.queued = [];
  }
  function handleSignal(s) {
    if (S.seen[s.id]) return;
    S.seen[s.id] = 1;
    if (Object.keys(S.seen).length > 600) S.seen = {};
    var from = s.from, p;
    if (s.type === 'bye') { dropPeer(from); return; }
    if (s.type === 'state') {
      p = peerEntry(from, s.name);
      p.muted = !!(s.data && s.data.muted);
      p.deaf = !!(s.data && s.data.deaf);
      renderPeers(); return;
    }
    if (s.type === 'hello') {
      p = peerEntry(from, s.name);
      logLine('@' + p.name + ' входит в комнату', 'info');
      broadcastState();
      if (S.me > from) offerTo(p);
      return;
    }
    if (s.type === 'offer') {
      p = peerEntry(from, s.name);
      var pc = makePC(p, false);
      var polite = S.me < from;
      var chain = Promise.resolve();
      if (pc.signalingState !== 'stable') {
        if (!polite) return;
        chain = pc.setRemoteDescription({ type: 'rollback' }).catch(function () {});
      }
      chain.then(function () { return pc.setRemoteDescription(new RTCSessionDescription(s.data)); })
        .then(function () { flushIce(p); return pc.createAnswer(); })
        .then(function (a) { return pc.setLocalDescription(a); })
        .then(function () { push(from, 'answer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp }); broadcastState(); })
        .catch(function (e) { logLine('Ошибка answer: ' + e.message, 'err'); });
      return;
    }
    if (s.type === 'answer') {
      p = S.peers[from]; if (!p || !p.pc) return;
      if (p.pc.signalingState !== 'have-local-offer') return;
      p.pc.setRemoteDescription(new RTCSessionDescription(s.data))
        .then(function () { flushIce(p); })
        .catch(function (e) { logLine('Ошибка answer: ' + e.message, 'err'); });
      return;
    }
    if (s.type === 'ice') {
      p = peerEntry(from, s.name);
      var cand = new RTCIceCandidate(s.data);
      if (p.pc && p.pc.remoteDescription) p.pc.addIceCandidate(cand).catch(function () {});
      else { makePC(p, false); p.queued.push(cand); }
    }
  }
  function reconcilePeers(list) {
    var alive = {};
    list.forEach(function (r) {
      alive[r.id] = 1;
      var p = peerEntry(r.id, r.name);
      if (!p.pc && S.me > r.id) offerTo(p);
    });
    Object.keys(S.peers).forEach(function (id) {
      if (!alive[id] && S.peers[id].state !== 'connected' && Date.now() - S.peers[id].born > 30000) dropPeer(id);
      if (!alive[id] && Date.now() - S.peers[id].born > 60000) dropPeer(id);
    });
  }

  /* ---------- цикл сигнализации ---------- */
  function sync(op) {
    if (!S.joined && op !== 'watch') return Promise.resolve(null);
    var out = S.outbox.splice(0, 24);
    return post({
      action: 'rtc', op: op || 'sync', me: S.me, name: S.name,
      since: S.since, out: JSON.stringify(out), key: key()
    }).then(function (r) {
      if (!r || !r.signals) throw new Error('Сервер без поддержки голоса — переопубликуйте Apps Script (v6)');
      S.since = r.now || S.since;
      if (r.ice) S.ice = r.ice;
      if (op === 'watch') {
        S.watchCount = (r.peers || []).length;
        paintFab();
        return r;
      }
      reconcilePeers(r.peers || []);
      (r.signals || []).forEach(handleSignal);
      paintStat();
      return r;
    });
  }
  function startPoll() {
    stopPoll();
    var tick = function () {
      sync('sync').catch(function (e) { logLine('Связь: ' + e.message, 'err'); });
      S.poll = setTimeout(tick, document.visibilityState === 'visible' ? 1200 : 4000);
    };
    S.poll = setTimeout(tick, 350);
  }
  function stopPoll() { if (S.poll) { clearTimeout(S.poll); S.poll = 0; } }
  function startWatch() {
    if (S.watch || S.joined) return;
    var tick = function () {
      if (S.joined) { S.watch = 0; return; }
      if (api() && document.visibilityState === 'visible') sync('watch').catch(function () {});
      S.watch = setTimeout(tick, 15000);
    };
    S.watch = setTimeout(tick, 1500);
  }

  /* ---------- измерители ---------- */
  function meterLoop(ts) {
    S.raf = requestAnimationFrame(meterLoop);
    if (!S.analyser || !meterLoop.last || ts - meterLoop.last > 45) {
      meterLoop.last = ts;
      if (!S.analyser) return;
      S.analyser.getByteTimeDomainData(S.buf);
      var sum = 0;
      for (var i = 0; i < S.buf.length; i++) { var v = (S.buf[i] - 128) / 128; sum += v * v; }
      var rms = Math.sqrt(sum / S.buf.length);
      S.level = rms;
      var thr = S.cfg.vad / 100;
      if (rms > thr) S.gateUntil = Date.now() + 450;
      if (S.joined) applyGate(false);
      var fill = $('#vcMeterFill');
      if (fill) {
        fill.style.width = Math.max(2, Math.min(100, rms * 320)) + '%';
        fill.classList.toggle('is-hot', rms > thr);
      }
      var mark = $('#vcMeterMark');
      if (mark) mark.style.left = Math.min(99, (S.cfg.vad / 100) * 320) + '%';
      var ring = $('#vcSelfRing');
      if (ring) ring.classList.toggle('is-talk', !!S.outTrack && S.outTrack.enabled && rms > thr);
    }
  }
  function statsLoop() {
    Object.keys(S.peers).forEach(function (id) {
      var p = S.peers[id];
      if (!p.pc || p.pc.connectionState !== 'connected') return;
      p.pc.getStats(null).then(function (rep) {
        var lvl = 0, rtt = 0, lost = 0, recv = 0;
        rep.forEach(function (st) {
          if (st.type === 'inbound-rtp' && (st.kind === 'audio' || st.mediaType === 'audio')) {
            if (typeof st.audioLevel === 'number') lvl = st.audioLevel;
            lost = st.packetsLost || 0; recv = st.packetsReceived || 0;
          }
          if (st.type === 'candidate-pair' && st.state === 'succeeded' && st.nominated) rtt = st.currentRoundTripTime || 0;
        });
        p.level = lvl; p.rtt = rtt;
        p.loss = recv + lost > 0 ? lost / (recv + lost) : 0;
        var ring = document.querySelector('[data-ring="' + CSS.escape(id) + '"]');
        if (ring) ring.classList.toggle('is-talk', lvl > 0.02 && !S.deaf);
        var bars = document.querySelector('[data-bars="' + CSS.escape(id) + '"]');
        if (bars) bars.className = 'vc-bars ' + (rtt && rtt < 0.16 && p.loss < 0.02 ? 'q3' : rtt < 0.35 && p.loss < 0.06 ? 'q2' : 'q1');
        var meta = document.querySelector('[data-meta="' + CSS.escape(id) + '"]');
        if (meta) meta.textContent = (rtt ? Math.round(rtt * 1000) + ' мс' : '—') + (p.loss > 0.01 ? ' · потери ' + Math.round(p.loss * 100) + '%' : '');
      }).catch(function () {});
    });
    paintStat();
  }

  /* ---------- вход и выход ---------- */
  function join() {
    if (S.joined || S.joining) return;
    if (!api()) { toast('Сначала войдите в чат по ключу'); return; }
    if (!navigator.mediaDevices || !window.RTCPeerConnection) { toast('Браузер не поддерживает WebRTC'); return; }
    S.joining = true;
    paintFab();
    S.name = chatName();
    S.me = S.name + '-' + Math.random().toString(36).slice(2, 7);
    logLine('Запрашиваю микрофон…', 'info');
    getMic().then(function () {
      ensureGraph();
      refreshDevices();
      S.joined = true; S.joining = false;
      S.since = 0; S.outbox = []; S.seen = {};
      push('*', 'hello', { name: S.name });
      setOpen(true);
      logLine('Вы в комнате как @' + S.name, 'ok');
      earcon('on');
      return sync('sync');
    }).then(function () {
      startPoll();
      if (!S.stats) S.stats = setInterval(statsLoop, 1000);
      paintControls(); paintStat(); paintFab();
    }).catch(function (e) {
      S.joining = false; S.joined = false;
      var m = /Permission|NotAllowed/i.test(e.name || e.message || '') ? 'Доступ к микрофону запрещён' : (e.message || 'Не удалось войти');
      logLine(m, 'err'); toast('⚠ ' + m); earcon('err');
      paintFab(); paintControls();
    });
  }
  function leave(quiet) {
    if (!S.joined && !S.joining) return;
    try { if (S.joined) { push('*', 'bye', null); sync('leave'); } } catch (e) {}
    S.joined = false; S.joining = false;
    stopPoll();
    if (S.stats) { clearInterval(S.stats); S.stats = 0; }
    Object.keys(S.peers).forEach(function (id) { dropPeer(id, true); });
    if (S.raw) { S.raw.getTracks().forEach(function (t) { t.stop(); }); S.raw = null; }
    if (S.src) { try { S.src.disconnect(); } catch (e) {} S.src = null; }
    S.outTrack = null; S.outStream = null;
    if (S.ac) { try { S.ac.close(); } catch (e) {} S.ac = null; S.gain = null; S.analyser = null; S.dest = null; }
    S.pttHeld = false; S.muted = false; S.deaf = false; S.blocked = false;
    if (!quiet) { logLine('Вы вышли из комнаты', 'warn'); earcon('off'); }
    setOpen(false);
    paintFab(); paintControls(); paintStat(); renderPeers();
    startWatch();
  }
  function beaconLeave() {
    if (!S.joined || !api()) return;
    try {
      var fd = new FormData();
      fd.append('action', 'rtc'); fd.append('op', 'leave');
      fd.append('me', S.me); fd.append('name', S.name);
      fd.append('since', String(S.since)); fd.append('out', '[]');
      navigator.sendBeacon(api(), fd);
    } catch (e) {}
  }

  /* ---------- стили ---------- */
  function css() {
    var st = document.createElement('style');
    st.id = 'vcStyles';
    st.textContent = [
      '#vcSink { position: absolute; width: 0; height: 0; overflow: hidden; opacity: 0; pointer-events: none; }',
      '.vc-fab { position: fixed; left: 14px; bottom: 14px; z-index: 9100; display: inline-flex; align-items: stretch; gap: 0;',
      '  border-radius: 999px; border: 1px solid #4c3f7a; background: linear-gradient(135deg,#241b3d,#171a2b 60%,#141a24);',
      '  box-shadow: 0 12px 30px rgba(0,0,0,.55), 0 0 0 1px rgba(167,139,250,.12) inset; overflow: hidden;',
      '  transition: box-shadow .2s, border-color .2s, transform .18s; }',
      '.vc-fab:hover { border-color: #a78bfa; box-shadow: 0 16px 34px rgba(0,0,0,.6), 0 0 22px -6px rgba(167,139,250,.5); }',
      '.vc-fab.is-live { border-color: #22c55e; background: linear-gradient(135deg,#12291d,#141a24); }',
      '.vc-fab.is-busy { opacity: .75; }',
      '.vc-fab-main { display: inline-flex; align-items: center; gap: 8px; padding: 10px 14px; border: 0; background: transparent; color: #e9e6ff;',
      '  cursor: pointer; font: 600 .82rem -apple-system, "Segoe UI", Roboto, sans-serif; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }',
      '.vc-fab.is-live .vc-fab-main { color: #d6ffe6; }',
      '.vc-fab-main i { width: 8px; height: 8px; border-radius: 50%; background: #a78bfa; flex: none; }',
      '.vc-fab.is-live .vc-fab-main i { background: #22c55e; animation: vcPulse 1.8s infinite; }',
      '.vc-fab-main b { padding: 1px 7px; border-radius: 999px; background: rgba(167,139,250,.18); color: #c4b5fd; font-size: .72rem; }',
      '.vc-fab.is-live .vc-fab-main b { background: rgba(34,197,94,.18); color: #86efac; }',
      '.vc-fab-mic { width: 42px; border: 0; border-left: 1px solid rgba(167,139,250,.28); background: rgba(167,139,250,.10); color: #e9e6ff;',
      '  cursor: pointer; font-size: .95rem; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }',
      '.vc-fab-mic[hidden] { display: none; }',
      '.vc-fab-mic.off { background: rgba(239,68,68,.2); color: #fca5a5; border-left-color: rgba(239,68,68,.4); }',
      '#vcDock { position: fixed; left: 0; top: 0; bottom: 0; width: 312px; max-width: 94vw; z-index: 9200; display: flex; flex-direction: column;',
      '  background: linear-gradient(180deg,#191627 0%,#14161d 45%,#121417 100%); border-right: 1px solid #2f2b45;',
      '  box-shadow: 18px 0 46px rgba(0,0,0,.55); transform: translateX(-104%); transition: transform .3s cubic-bezier(.3,.9,.3,1);',
      '  font: 14px/1.45 -apple-system, "Segoe UI", Roboto, sans-serif; color: #f4f4f8; }',
      '#vcDock.is-open { transform: none; }',
      '#vcDock::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 2px; background: linear-gradient(90deg,#a78bfa,#38bdf8,#22c55e,#f59e0b); }',
      '.vc-grab { display: none; }',
      '.vc-head { display: flex; align-items: center; gap: 8px; padding: 14px 12px 10px 14px; border-bottom: 1px solid #2a2740; flex: 0 0 auto; }',
      '.vc-title { flex: 1; display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: .92rem; letter-spacing: .2px; }',
      '.vc-live { width: 8px; height: 8px; border-radius: 50%; background: #6b7280; flex: none; }',
      '.vc-live.on { background: #22c55e; animation: vcPulse 2s infinite; }',
      '.vc-ico { width: 30px; height: 30px; border-radius: 9px; border: 1px solid #3a3556; background: #201d31; color: #c9c4e6; cursor: pointer;',
      '  display: flex; align-items: center; justify-content: center; font-size: .88rem; transition: .18s; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }',
      '.vc-ico:hover { border-color: #a78bfa; color: #fff; background: #2a2542; }',
      '.vc-ico.off { color: #f87171; border-color: #6b2230; }',
      '.vc-stat { padding: 8px 14px; font-size: .68rem; color: #8b86a8; border-bottom: 1px solid #241f36; display: flex; flex-wrap: wrap; gap: 4px 10px; flex: 0 0 auto; }',
      '.vc-stat b { color: #c4b5fd; font-weight: 600; }',
      '.vc-unblock { margin: 8px 12px 0; padding: 9px; border-radius: 9px; border: 1px solid #b45309; background: rgba(245,158,11,.12); color: #fcd34d; font-size: .76rem; cursor: pointer; text-align: center; flex: 0 0 auto; }',
      '.vc-unblock[hidden] { display: none; }',
      '.vc-peers { max-height: 30vh; overflow-y: auto; padding: 8px 10px 4px; overscroll-behavior: contain; flex: 0 0 auto; }',
      '.vc-peer { display: flex; align-items: center; gap: 9px; padding: 7px 6px; border-radius: 11px; transition: background .18s; }',
      '.vc-peer:hover { background: #1d1b2c; }',
      '.vc-av { position: relative; width: 34px; height: 34px; border-radius: 12px; flex: none; display: flex; align-items: center; justify-content: center;',
      '  font-size: .74rem; font-weight: 800; color: #fff; background: linear-gradient(145deg, var(--h,#a78bfa), rgba(0,0,0,.55));',
      '  box-shadow: 0 0 0 1px rgba(255,255,255,.08) inset; }',
      '.vc-ring { position: absolute; inset: -3px; border-radius: 15px; border: 2px solid transparent; transition: border-color .12s, box-shadow .12s; }',
      '.vc-ring.is-talk { border-color: #22c55e; box-shadow: 0 0 14px -2px #22c55e; }',
      '.vc-pmid { flex: 1; min-width: 0; }',
      '.vc-pname { display: flex; align-items: center; gap: 6px; font-size: .84rem; font-weight: 600; }',
      '.vc-pname span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.vc-tag { font-size: .56rem; text-transform: uppercase; letter-spacing: .4px; padding: 1px 5px; border-radius: 5px; border: 1px solid; flex: none; }',
      '.vc-tag.mute { color: #fca5a5; border-color: #7f1d1d; background: rgba(239,68,68,.12); }',
      '.vc-tag.deaf { color: #fcd34d; border-color: #78350f; background: rgba(245,158,11,.12); }',
      '.vc-tag.wait { color: #93c5fd; border-color: #1e3a8a; background: rgba(56,189,248,.12); }',
      '.vc-pmeta { font-size: .64rem; color: #7d7899; margin-top: 2px; }',
      '.vc-bars { display: flex; align-items: flex-end; gap: 2px; height: 14px; flex: none; }',
      '.vc-bars i { width: 3px; background: #3b3654; border-radius: 1px; }',
      '.vc-bars i:nth-child(1) { height: 5px; } .vc-bars i:nth-child(2) { height: 9px; } .vc-bars i:nth-child(3) { height: 14px; }',
      '.vc-bars.q1 i:nth-child(1) { background: #ef4444; }',
      '.vc-bars.q2 i:nth-child(1), .vc-bars.q2 i:nth-child(2) { background: #f59e0b; }',
      '.vc-bars.q3 i { background: #22c55e; }',
      '.vc-pvol { width: 62px; flex: none; -webkit-appearance: none; appearance: none; height: 20px; background: transparent; }',
      '.vc-pvol::-webkit-slider-runnable-track { height: 5px; border-radius: 4px; background: linear-gradient(90deg,#38bdf8,#a78bfa); }',
      '.vc-pvol::-webkit-slider-thumb { -webkit-appearance: none; width: 15px; height: 15px; margin-top: -5px; border-radius: 50%; background: #f4f4f8; border: 2px solid #a78bfa; }',
      '.vc-pvol::-moz-range-track { height: 5px; border-radius: 4px; background: linear-gradient(90deg,#38bdf8,#a78bfa); }',
      '.vc-pvol::-moz-range-thumb { width: 13px; height: 13px; border-radius: 50%; background: #f4f4f8; border: 2px solid #a78bfa; }',
      '.vc-empty { padding: 20px 12px; text-align: center; color: #7d7899; font-size: .76rem; line-height: 1.6; }',
      '.vc-meter { position: relative; height: 8px; margin: 8px 14px 2px; border-radius: 5px; background: #1c1a2b; overflow: hidden; border: 1px solid #2c2842; flex: 0 0 auto; }',
      '#vcMeterFill { height: 100%; width: 2%; background: linear-gradient(90deg,#38bdf8,#a78bfa); transition: width .06s linear; }',
      '#vcMeterFill.is-hot { background: linear-gradient(90deg,#22c55e,#a3e635); }',
      '#vcMeterMark { position: absolute; top: -2px; bottom: -2px; width: 2px; background: #f59e0b; opacity: .85; }',
      '.vc-meter-cap { padding: 0 14px 6px; font-size: .62rem; color: #6f6a8c; display: flex; justify-content: space-between; gap: 8px; flex: 0 0 auto; }',
      '#vcSelfRing.is-talk { color: #86efac; }',
      '.vc-controls { padding: 6px 12px 10px; overflow-y: auto; flex: 1 1 auto; min-height: 0; overscroll-behavior: contain; }',
      '.vc-bigrow { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; margin-bottom: 8px; }',
      '.vc-big { min-height: 52px; border-radius: 12px; border: 1px solid #3a3556; background: linear-gradient(180deg,#232038,#1a1826); color: #e9e6ff;',
      '  cursor: pointer; font-size: .7rem; font-weight: 600; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;',
      '  transition: .16s; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }',
      '.vc-big em { font-style: normal; font-size: 1.05rem; line-height: 1; }',
      '.vc-big:hover { border-color: #a78bfa; background: linear-gradient(180deg,#2c2748,#1e1b2e); }',
      '.vc-big.off { border-color: #7f1d1d; background: linear-gradient(180deg,#33161c,#22131a); color: #fca5a5; }',
      '.vc-big.vc-danger { border-color: #7f1d1d; color: #fecaca; }',
      '.vc-big.vc-danger:hover { background: linear-gradient(180deg,#7f1d1d,#4c1015); color: #fff; }',
      '.vc-ptt { width: 100%; min-height: 56px; margin-bottom: 10px; border-radius: 13px; border: 1px dashed #4c3f7a;',
      '  background: repeating-linear-gradient(135deg,#1c1a2b,#1c1a2b 9px,#201d31 9px,#201d31 18px);',
      '  color: #c4b5fd; font-weight: 700; font-size: .78rem; cursor: pointer; transition: .14s; touch-action: none; -webkit-tap-highlight-color: transparent; }',
      '.vc-ptt[hidden] { display: none; }',
      '.vc-ptt.held { background: linear-gradient(180deg,#f59e0b,#b45309); color: #2b1a03; border-style: solid; border-color: #fbbf24; box-shadow: 0 0 24px -4px #f59e0b; transform: scale(.985); }',
      '.vc-ctl { display: block; margin-bottom: 9px; font-size: .7rem; color: #a8a2c8; }',
      '.vc-ctl .vc-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }',
      '.vc-ctl output { color: #e9e6ff; font-weight: 700; font-size: .72rem; }',
      '.vc-ctl input[type=range] { width: 100%; -webkit-appearance: none; appearance: none; height: 22px; background: transparent; cursor: pointer; }',
      '.vc-ctl input[type=range]::-webkit-slider-runnable-track { height: 6px; border-radius: 4px; background: linear-gradient(90deg,#38bdf8,#a78bfa); border: 1px solid #2c2842; }',
      '.vc-ctl input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; margin-top: -7px; border-radius: 50%; background: #f4f4f8; border: 2px solid #a78bfa; box-shadow: 0 2px 8px rgba(0,0,0,.6); }',
      '.vc-ctl input[type=range]::-moz-range-track { height: 6px; border-radius: 4px; background: linear-gradient(90deg,#38bdf8,#a78bfa); }',
      '.vc-ctl input[type=range]::-moz-range-thumb { width: 16px; height: 16px; border-radius: 50%; background: #f4f4f8; border: 2px solid #a78bfa; }',
      '.vc-ctl select { width: 100%; background: #16141f; border: 1px solid #3a3556; color: #f4f4f8; border-radius: 9px; padding: 9px; font-size: 16px; outline: none; }',
      '.vc-ctl select:focus { border-color: #a78bfa; }',
      '.vc-toggles { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 4px 0 10px; }',
      '.vc-tg { min-height: 38px; border-radius: 10px; border: 1px solid #332e4d; background: #1a1826; color: #9d97bd; font-size: .68rem; cursor: pointer; padding: 5px 7px; transition: .16s; touch-action: manipulation; }',
      '.vc-tg:hover { border-color: #6d5fa8; color: #e9e6ff; }',
      '.vc-tg.on { border-color: #22c55e; background: linear-gradient(180deg,#14291f,#161a24); color: #86efac; box-shadow: 0 0 0 1px rgba(34,197,94,.14) inset; }',
      '.vc-log { height: 108px; overflow-y: auto; border-top: 1px solid #2a2740; padding: 7px 12px; font: 11px/1.5 ui-monospace, Consolas, monospace; color: #8b86a8; overscroll-behavior: contain; flex: 0 0 auto; }',
      '.vc-line { display: flex; gap: 7px; padding: 1px 0; }',
      '.vc-time { color: #5b5677; flex: none; }',
      '.vc-line.vc-ok span:last-child { color: #86efac; }',
      '.vc-line.vc-warn span:last-child { color: #fcd34d; }',
      '.vc-line.vc-err span:last-child { color: #fca5a5; }',
      '.vc-toast { position: fixed; left: 14px; bottom: 80px; z-index: 10002; background: #1d1b2c; border: 1px solid #4c3f7a; color: #f4f4f8; padding: 11px 16px; border-radius: 11px;',
      '  font: 13px -apple-system, "Segoe UI", Roboto, sans-serif; max-width: 78vw; box-shadow: 0 14px 34px rgba(0,0,0,.6); animation: vcPop .2s ease-out; }',
      '.vc-peers::-webkit-scrollbar, .vc-controls::-webkit-scrollbar, .vc-log::-webkit-scrollbar { width: 8px; }',
      '.vc-peers::-webkit-scrollbar-track, .vc-controls::-webkit-scrollbar-track, .vc-log::-webkit-scrollbar-track { background: #141220; border-radius: 8px; }',
      '.vc-peers::-webkit-scrollbar-thumb, .vc-controls::-webkit-scrollbar-thumb, .vc-log::-webkit-scrollbar-thumb { background: #453d6b; border-radius: 8px; border: 2px solid #141220; }',
      '.vc-peers::-webkit-scrollbar-thumb:hover, .vc-controls::-webkit-scrollbar-thumb:hover, .vc-log::-webkit-scrollbar-thumb:hover { background: #a78bfa; }',
      '.vc-peers, .vc-controls, .vc-log { scrollbar-width: thin; scrollbar-color: #453d6b #141220; }',
      '@keyframes vcPulse { 0% { box-shadow: 0 0 0 0 rgba(34,197,94,.5); } 70% { box-shadow: 0 0 0 8px rgba(34,197,94,0); } 100% { box-shadow: 0 0 0 0 rgba(34,197,94,0); } }',
      '@keyframes vcPop { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }',
      '@keyframes vcRise { from { opacity: .4; transform: translateY(16px); } to { opacity: 1; transform: none; } }',
      '@media (min-width: 1200px) { body.vc-open .chat-messages, body.vc-open .chat-input-form { padding-left: 328px; } }',

      /* ===== панель в потоке вёрстки: композер физически не может быть перекрыт ===== */
      '#vcDock.vc-inline { position: relative; left: auto; right: auto; top: auto; bottom: auto; width: auto; max-width: none;',
      '  transform: none; transition: none; flex: 0 0 auto; display: none; min-height: 0; overflow: hidden;',
      '  border-right: 0; border-top: 1px solid #2f2b45; border-radius: 16px 16px 0 0; box-shadow: 0 -14px 34px rgba(0,0,0,.5); z-index: 5; }',
      '#vcDock.vc-inline.is-open { display: flex; animation: vcRise .26s cubic-bezier(.3,.9,.3,1); }',
      '#vcDock.vc-inline .vc-grab { display: block; width: 40px; height: 4px; border-radius: 4px; background: #453d6b; margin: 8px auto 0; flex: 0 0 auto; }',
      '#vcDock.vc-inline .vc-head { padding: 8px 12px 8px 14px; }',
      '#vcDock.vc-inline .vc-peers { max-height: 20vh; }',
      '#vcDock.vc-inline .vc-log { height: 62px; }',
      '#vcDock.vc-inline .vc-ico { width: 36px; height: 36px; }',
      '#vcDock.vc-inline .vc-big { min-height: 54px; }',
      '#vcDock.vc-inline .vc-tg { min-height: 42px; }',
      '@media (max-width: 860px), (hover: none) and (pointer: coarse) {',
      '  .chat-header { flex: 0 0 auto; }',
      '  .chat-messages { min-height: 0; }',
      '  .chat-input-form { flex: 0 0 auto; }',
      '  .input-row { min-width: 0; }',
      '  .vc-fab-main { padding: 9px 12px; font-size: .78rem; }',
      '  .vc-fab-mic { width: 44px; }',
      '  .vc-ico { width: 36px; height: 36px; }',
      '  .vc-big { min-height: 56px; }',
      '  .vc-tg { min-height: 44px; font-size: .7rem; }',
      '  .vc-toast { max-width: calc(100vw - 28px); }',
      '}',
      '@media (max-width: 380px) { .vc-toggles { grid-template-columns: 1fr; } .vc-pvol { width: 46px; } .vc-bigrow { gap: 5px; } .vc-big { font-size: .66rem; } }',
      '@media (max-height: 520px) and (orientation: landscape) { #vcDock.vc-inline .vc-peers { max-height: 16vh; } #vcDock.vc-inline .vc-log { display: none; } }',
      '@media (prefers-reduced-motion: reduce) { #vcDock, .vc-fab, .vc-toast, .vc-ring, .vc-live, .vc-fab-main i { animation: none !important; transition: none !important; } }'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* ---------- сборка интерфейса ---------- */
  function build() {
    var sink = el('div'); sink.id = 'vcSink'; document.body.appendChild(sink);

    var fab = el('div', 'vc-fab'); fab.id = 'vcFab';
    var main = el('button', 'vc-fab-main'); main.type = 'button'; main.id = 'vcFabMain';
    main.innerHTML = '<i></i><span id="vcFabTxt">Голос</span><b id="vcFabN">0</b>';
    main.addEventListener('click', function () { if (S.joined) setOpen(!S.open); else join(); });
    var fmic = el('button', 'vc-fab-mic', '🎙'); fmic.type = 'button'; fmic.id = 'vcFabMic'; fmic.hidden = true;
    fmic.addEventListener('click', function (e) {
      e.stopPropagation();
      if (!S.joined) return;
      S.muted = !S.muted; applyGate(true); paintControls(); paintFab();
      earcon(S.muted ? 'off' : 'on');
      logLine(S.muted ? 'Микрофон выключен' : 'Микрофон включён', S.muted ? 'warn' : 'ok');
    });
    fab.appendChild(main); fab.appendChild(fmic);
    document.body.appendChild(fab);

    var d = el('aside'); d.id = 'vcDock';
    d.setAttribute('aria-label', 'Голосовая комната');
    d.innerHTML =
      '<div class="vc-grab"></div>' +
      '<div class="vc-head">' +
        '<div class="vc-title"><span class="vc-live" id="vcLive"></span>Голосовая комната</div>' +
        '<button type="button" class="vc-ico" id="vcSound" title="Звуковые сигналы комнаты">🔊</button>' +
        '<button type="button" class="vc-ico" id="vcHide" title="Свернуть панель">✕</button>' +
      '</div>' +
      '<div class="vc-stat" id="vcStat"></div>' +
      '<div class="vc-unblock" id="vcUnblock" hidden>Браузер заблокировал воспроизведение — нажмите, чтобы включить звук</div>' +
      '<div class="vc-peers" id="vcPeers"></div>' +
      '<div class="vc-meter"><div id="vcMeterFill"></div><div id="vcMeterMark"></div></div>' +
      '<div class="vc-meter-cap"><span id="vcSelfRing">Ваш микрофон</span><span id="vcGate">—</span></div>' +
      '<div class="vc-controls">' +
        '<div class="vc-bigrow">' +
          '<button type="button" class="vc-big" id="vcMic"><em>🎙</em>Микрофон</button>' +
          '<button type="button" class="vc-big" id="vcDeaf"><em>🔊</em>Приём</button>' +
          '<button type="button" class="vc-big vc-danger" id="vcLeave"><em>⏻</em>Выйти</button>' +
        '</div>' +
        '<button type="button" class="vc-ptt" id="vcPtt" hidden>Удерживайте, чтобы говорить · Пробел</button>' +
        '<label class="vc-ctl"><span class="vc-row">Усиление микрофона<output id="vcGainOut">100%</output></span>' +
          '<input type="range" id="vcGain" min="0" max="200" step="5"></label>' +
        '<label class="vc-ctl"><span class="vc-row">Громкость приёма<output id="vcVolOut">100%</output></span>' +
          '<input type="range" id="vcVol" min="0" max="100" step="5"></label>' +
        '<label class="vc-ctl"><span class="vc-row">Порог активации голосом<output id="vcVadOut">6%</output></span>' +
          '<input type="range" id="vcVad" min="1" max="30" step="1"></label>' +
        '<label class="vc-ctl"><span class="vc-row">Устройство ввода</span><select id="vcDev"></select></label>' +
        '<div class="vc-toggles">' +
          '<button type="button" class="vc-tg" id="vcVadOn">Активация голосом</button>' +
          '<button type="button" class="vc-tg" id="vcPttOn">Режим рации</button>' +
          '<button type="button" class="vc-tg" id="vcNs">Шумоподавление</button>' +
          '<button type="button" class="vc-tg" id="vcEc">Эхоподавление</button>' +
          '<button type="button" class="vc-tg" id="vcAgc">Автоусиление</button>' +
          '<button type="button" class="vc-tg" id="vcTest">Проверка микрофона</button>' +
          '<button type="button" class="vc-tg" id="vcReset">Сброс настроек</button>' +
          '<button type="button" class="vc-tg" id="vcReconnect">Переподключить всех</button>' +
        '</div>' +
      '</div>' +
      '<div class="vc-log" id="vcLog"></div>';
    document.body.appendChild(d);

    $('#vcHide').addEventListener('click', function () { setOpen(false); });
    $('#vcSound').addEventListener('click', function () {
      S.cfg.sounds = !S.cfg.sounds; saveCfg(); paintControls();
      if (S.cfg.sounds) earcon('on');
      toast(S.cfg.sounds ? 'Звуки комнаты включены' : 'Звуки комнаты выключены');
    });
    $('#vcUnblock').addEventListener('click', function () {
      Object.keys(S.peers).forEach(function (id) {
        var pr = S.peers[id].audio.play();
        if (pr && pr.catch) pr.catch(function () {});
      });
      S.blocked = false; paintControls();
    });
    $('#vcMic').addEventListener('click', function () {
      S.muted = !S.muted; applyGate(true); paintControls(); paintFab();
      earcon(S.muted ? 'off' : 'on');
      logLine(S.muted ? 'Микрофон выключен' : 'Микрофон включён', S.muted ? 'warn' : 'ok');
    });
    $('#vcDeaf').addEventListener('click', function () {
      S.deaf = !S.deaf; applyVolumes(); paintControls(); broadcastState();
      earcon(S.deaf ? 'off' : 'on');
    });
    $('#vcLeave').addEventListener('click', function () { leave(false); });

    var ptt = $('#vcPtt');
    var down = function (e) { e.preventDefault(); if (!S.cfg.pttOn) return; S.pttHeld = true; applyGate(true); paintControls(); earcon('ptt'); };
    var up = function () { if (!S.pttHeld) return; S.pttHeld = false; applyGate(true); paintControls(); };
    ptt.addEventListener('pointerdown', down);
    ptt.addEventListener('pointerup', up);
    ptt.addEventListener('pointerleave', up);
    ptt.addEventListener('pointercancel', up);

    bindRange('#vcGain', '#vcGainOut', 'micGain', function () { if (S.gain) S.gain.gain.value = S.cfg.micGain / 100; });
    bindRange('#vcVol', '#vcVolOut', 'volume', applyVolumes);
    bindRange('#vcVad', '#vcVadOut', 'vad', function () {});

    $('#vcDev').addEventListener('change', function () {
      S.cfg.deviceId = this.value; saveCfg();
      if (!S.joined) return;
      getMic().then(function () { logLine('Устройство ввода переключено', 'ok'); })
        .catch(function (e) { logLine('Не удалось открыть устройство: ' + e.message, 'err'); });
    });

    toggle('#vcVadOn', 'vadOn', function () { applyGate(true); });
    toggle('#vcPttOn', 'pttOn', function () { S.pttHeld = false; applyGate(true); paintControls(); });
    toggle('#vcNs', 'ns', reacquire);
    toggle('#vcEc', 'ec', reacquire);
    toggle('#vcAgc', 'agc', reacquire);

    $('#vcTest').addEventListener('click', function () {
      if (!S.joined || S.testing) return;
      S.testing = Date.now();
      var node = S.ac.createGain();
      node.gain.value = 0.9;
      S.gain.connect(node); node.connect(S.ac.destination);
      logLine('Проверка микрофона 3 с — лучше в наушниках', 'warn');
      paintControls();
      setTimeout(function () {
        try { S.gain.disconnect(node); node.disconnect(); } catch (e) {}
        S.testing = 0; paintControls();
        logLine('Проверка завершена', 'ok');
      }, 3000);
    });
    $('#vcReset').addEventListener('click', function () {
      S.cfg = {}; Object.keys(DEF).forEach(function (k) { S.cfg[k] = DEF[k]; });
      saveCfg(); syncInputs(); applyVolumes();
      if (S.gain) S.gain.gain.value = S.cfg.micGain / 100;
      if (S.joined) getMic().catch(function () {});
      applyGate(true); paintControls();
      logLine('Настройки сброшены', 'ok');
    });
    $('#vcReconnect').addEventListener('click', function () {
      Object.keys(S.peers).forEach(function (id) { dropPeer(id, true); });
      S.outbox = []; push('*', 'hello', { name: S.name });
      sync('sync').catch(function () {});
      logLine('Переподключение всех участников…', 'warn');
    });

    document.addEventListener('keydown', function (e) {
      if (e.code !== 'Space' || !S.cfg.pttOn || !S.joined || S.pttHeld) return;
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.tagName === 'SELECT' || t.tagName === 'BUTTON')) return;
      e.preventDefault(); S.pttHeld = true; applyGate(true); paintControls(); earcon('ptt');
    });
    document.addEventListener('keyup', function (e) {
      if (e.code !== 'Space' || !S.pttHeld) return;
      S.pttHeld = false; applyGate(true); paintControls();
    });
    window.addEventListener('blur', function () { if (S.pttHeld) { S.pttHeld = false; applyGate(true); paintControls(); } });
    window.addEventListener('pagehide', beaconLeave);
    window.addEventListener('beforeunload', beaconLeave);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { queueLayout(); if (S.joined) sync('sync').catch(function () {}); }
    });

    var sy = null;
    d.addEventListener('touchstart', function (e) {
      if (!inline() || e.touches.length !== 1) { sy = null; return; }
      var sc = e.target.closest('.vc-controls, .vc-peers, .vc-log');
      if (sc && sc.scrollTop > 0) { sy = null; return; }
      sy = e.touches[0].clientY;
    }, { passive: true });
    d.addEventListener('touchend', function (e) {
      if (sy == null) return;
      var dy = e.changedTouches[0].clientY - sy; sy = null;
      if (dy > 90) setOpen(false);
    }, { passive: true });

    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
    }
  }
  function bindRange(sel, out, prop, after) {
    $(sel).addEventListener('input', function () {
      S.cfg[prop] = Number(this.value);
      $(out).textContent = this.value + '%';
      saveCfg(); after();
    });
  }
  function toggle(sel, prop, after) {
    $(sel).addEventListener('click', function () {
      S.cfg[prop] = !S.cfg[prop]; saveCfg(); paintControls(); after();
    });
  }
  function reacquire() {
    if (!S.joined) return;
    getMic().then(function () { logLine('Обработка звука обновлена', 'ok'); })
      .catch(function (e) { logLine('Микрофон: ' + e.message, 'err'); });
  }
  function applyVolumes() {
    Object.keys(S.peers).forEach(function (id) {
      var p = S.peers[id];
      p.audio.volume = S.deaf ? 0 : Math.max(0, Math.min(1, (S.cfg.volume / 100) * (p.vol / 100)));
    });
  }
  function setOpen(v) {
    S.open = !!v;
    var d = $('#vcDock');
    if (d) d.classList.toggle('is-open', S.open);
    document.body.classList.toggle('vc-open', S.open && S.joined && !inline());
    paintFab();
    queueLayout();
    if (S.open) { var c = $('.vc-controls'); if (c) c.scrollTop = 0; }
  }
  function syncInputs() {
    $('#vcGain').value = S.cfg.micGain; $('#vcGainOut').textContent = S.cfg.micGain + '%';
    $('#vcVol').value = S.cfg.volume; $('#vcVolOut').textContent = S.cfg.volume + '%';
    $('#vcVad').value = S.cfg.vad; $('#vcVadOut').textContent = S.cfg.vad + '%';
  }
  function paintControls() {
    var mic = $('#vcMic'), deaf = $('#vcDeaf'), ptt = $('#vcPtt'), snd = $('#vcSound');
    if (!mic) return;
    var live = !!S.outTrack && S.outTrack.enabled;
    mic.classList.toggle('off', S.muted || !live);
    mic.innerHTML = '<em>' + (S.muted ? '🔇' : live ? '🎙' : '⏸') + '</em>' + (S.muted ? 'Выключен' : live ? 'Говорите' : 'Пауза');
    deaf.classList.toggle('off', S.deaf);
    deaf.innerHTML = '<em>' + (S.deaf ? '🔇' : '🔊') + '</em>' + (S.deaf ? 'Не слышу' : 'Приём');
    ptt.hidden = !S.cfg.pttOn;
    ptt.classList.toggle('held', S.pttHeld);
    ptt.textContent = S.pttHeld ? '● В ЭФИРЕ — отпустите, чтобы закончить' : 'Удерживайте, чтобы говорить · Пробел';
    snd.textContent = S.cfg.sounds ? '🔊' : '🔈';
    snd.classList.toggle('off', !S.cfg.sounds);
    snd.title = S.cfg.sounds ? 'Звуки комнаты включены — нажмите, чтобы выключить' : 'Звуки комнаты выключены';
    [['#vcVadOn', 'vadOn'], ['#vcPttOn', 'pttOn'], ['#vcNs', 'ns'], ['#vcEc', 'ec'], ['#vcAgc', 'agc']].forEach(function (p) {
      $(p[0]).classList.toggle('on', !!S.cfg[p[1]]);
    });
    $('#vcTest').classList.toggle('on', !!S.testing);
    $('#vcUnblock').hidden = !S.blocked;
    $('#vcLive').classList.toggle('on', S.joined);
    $('#vcGate').textContent = !S.joined ? 'не в комнате' : S.muted ? 'микрофон выключен'
      : S.cfg.pttOn ? (S.pttHeld ? 'в эфире' : 'рация: ожидание')
      : S.cfg.vadOn ? (live ? 'голос активен' : 'тишина') : 'открытый микрофон';
    $('#vcSelfRing').textContent = S.joined ? 'Ваш микрофон · @' + S.name : 'Ваш микрофон';
    queueLayout();
  }
  function paintFab() {
    var f = $('#vcFab'); if (!f) return;
    var n = S.joined ? Object.keys(S.peers).length : S.watchCount;
    $('#vcFabN').textContent = String(n);
    $('#vcFabTxt').textContent = S.joining ? 'Подключение…' : S.joined ? (S.muted ? 'Микрофон выкл.' : 'В эфире') : 'Голос';
    f.classList.toggle('is-live', S.joined);
    f.classList.toggle('is-busy', S.joining);
    var mic = $('#vcFabMic');
    mic.hidden = !S.joined;
    mic.textContent = S.muted ? '🔇' : '🎙';
    mic.classList.toggle('off', S.muted);
    mic.title = S.muted ? 'Включить микрофон' : 'Выключить микрофон';
    $('#vcFabMain').title = S.joined ? 'Показать или свернуть голосовую панель' : 'Войти в голосовую комнату';
    queueLayout();
  }
  function paintStat() {
    var box = $('#vcStat'); if (!box) return;
    var ids = Object.keys(S.peers);
    var connected = ids.filter(function (id) { return S.peers[id].state === 'connected'; });
    var rtt = connected.length ? connected.reduce(function (a, id) { return a + (S.peers[id].rtt || 0); }, 0) / connected.length : 0;
    box.innerHTML = '';
    [['Статус: ', S.joined ? (connected.length ? 'на связи' : 'ожидание участников') : 'не в комнате'],
     ['Участников: ', String(connected.length)],
     ['Задержка: ', rtt ? Math.round(rtt * 1000) + ' мс' : '—'],
     ['Канал: ', (S.ice && S.ice.length > 1) ? 'STUN + TURN' : 'STUN']].forEach(function (p) {
      var s = el('span');
      s.appendChild(document.createTextNode(p[0]));
      s.appendChild(el('b', null, p[1]));
      box.appendChild(s);
    });
    paintFab();
  }
  function renderPeers() {
    var box = $('#vcPeers'); if (!box) return;
    var ids = Object.keys(S.peers);
    box.innerHTML = '';
    if (!ids.length) {
      box.appendChild(el('div', 'vc-empty', S.joined
        ? 'Пока вы один. Позовите участников кнопкой «Голос» — соединение установится автоматически.'
        : 'Комната пуста.'));
      paintStat(); return;
    }
    ids.sort(function (a, b) { return S.peers[a].name.localeCompare(S.peers[b].name, 'ru'); });
    ids.forEach(function (id) {
      var p = S.peers[id];
      var row = el('div', 'vc-peer');
      var av = el('div', 'vc-av', ini(p.name));
      av.style.setProperty('--h', hue(p.name));
      var ring = el('div', 'vc-ring'); ring.dataset.ring = id;
      av.appendChild(ring);
      var mid = el('div', 'vc-pmid');
      var nm = el('div', 'vc-pname');
      nm.appendChild(el('span', null, '@' + p.name));
      if (p.state !== 'connected') nm.appendChild(el('span', 'vc-tag wait', p.state === 'failed' ? 'обрыв' : 'соединение'));
      if (p.muted) nm.appendChild(el('span', 'vc-tag mute', 'микро'));
      if (p.deaf) nm.appendChild(el('span', 'vc-tag deaf', 'не слышит'));
      mid.appendChild(nm);
      var meta = el('div', 'vc-pmeta', p.state === 'connected' ? '—' : 'устанавливаем канал…');
      meta.dataset.meta = id;
      mid.appendChild(meta);
      var bars = el('div', 'vc-bars'); bars.dataset.bars = id;
      bars.appendChild(el('i')); bars.appendChild(el('i')); bars.appendChild(el('i'));
      var vol = el('input', 'vc-pvol');
      vol.type = 'range'; vol.min = '0'; vol.max = '150'; vol.step = '5'; vol.value = String(p.vol);
      vol.title = 'Громкость @' + p.name;
      vol.setAttribute('aria-label', 'Громкость ' + p.name);
      vol.addEventListener('input', function () {
        p.vol = Number(this.value);
        p.audio.volume = S.deaf ? 0 : Math.max(0, Math.min(1, (S.cfg.volume / 100) * (p.vol / 100)));
      });
      row.appendChild(av); row.appendChild(mid); row.appendChild(bars); row.appendChild(vol);
      box.appendChild(row);
    });
    paintStat();
  }

  /* ---------- запуск ---------- */
  function init() {
    loadCfg();
    css();
    build();
    syncInputs();
    paintControls();
    renderPeers();
    paintStat();
    paintFab();

    try { MQ = window.matchMedia('(max-width: 860px), (hover: none) and (pointer: coarse)'); } catch (e) { MQ = null; }
    placeDock();
    if (MQ) {
      if (MQ.addEventListener) MQ.addEventListener('change', placeDock);
      else if (MQ.addListener) MQ.addListener(placeDock);
    }
    window.addEventListener('resize', function () { placeDock(); queueLayout(); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { placeDock(); layout(); }, 280); });
    if (VV) { VV.addEventListener('resize', queueLayout); VV.addEventListener('scroll', queueLayout); }
    if (window.ResizeObserver) {
      RO = new ResizeObserver(queueLayout);
      var f = $('#chatForm'); if (f) RO.observe(f);
      var h = document.querySelector('.chat-header'); if (h) RO.observe(h);
    }
    var mi = $('#messageInput');
    if (mi) {
      mi.addEventListener('focus', function () { setTimeout(queueLayout, 320); });
      mi.addEventListener('blur', function () { setTimeout(queueLayout, 320); });
    }
    var cf = $('#chatForm');
    if (cf) cf.addEventListener('submit', function () { setTimeout(queueLayout, 80); });

    layout();
    if (!S.raf) S.raf = requestAnimationFrame(meterLoop);

    var tries = 0;
    var wait = setInterval(function () {
      tries++;
      placeDock();
      if (api()) {
        clearInterval(wait);
        S.ready = true;
        layout();
        startWatch();
        logLine('Голосовая комната готова', 'ok');
      } else if (tries > 150) {
        clearInterval(wait);
        S.ready = true; layout();
      }
    }, 400);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
