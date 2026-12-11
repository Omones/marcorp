/* notify.js — участники, @упоминания, email-уведомления, индикатор синхронизации
   и полная мобильная адаптация интерфейса чата.
   Подключается в <head> ДО основного скрипта чата.
   Ни ключа, ни адреса Google-таблицы здесь нет. */
(function () {
  'use strict';

  /* ---------- 0. ник из регистрации подставляем чату до его запуска ---------- */
  try {
    var savedNick = localStorage.getItem('msNick');
    if (savedNick) sessionStorage.setItem('chat_user_pure_name', savedNick);
  } catch (e) {}

  /* ---------- 1. состояние ---------- */
  var API = '', CHAT_NAME = '';
  var ROSTER = { users: [], online: [], ts: 0, cached: false };
  var PANEL_OPEN = false, FILTER = 'all', QUERY = '', LOADING = false;
  var PENDING = [], RING = { state: 'idle', raf: 0, hold: 0 };
  var ETA = 1800, LAST_SYNC = 0;
  var SUG = { open: false, items: [], index: 0, start: 0, end: 0 };
  var PING_TIMER = 0, META_TIMER = 0, OBS_TIMER = 0, VP_BOUND = false;
  var C = 100.53;
  var HUES = ['#b90f2d', '#f59e0b', '#22c55e', '#38bdf8', '#a78bfa', '#fb7185'];
  var VV = window.visualViewport || null;

  try { var e0 = parseInt(localStorage.getItem('msEta'), 10); if (e0 > 400 && e0 < 12000) ETA = e0; } catch (e) {}

  function isMobile() {
    try { return window.matchMedia('(max-width: 860px), (hover: none) and (pointer: coarse)').matches; }
    catch (e) { return window.innerWidth <= 860; }
  }
  function isNarrow() {
    try { return window.matchMedia('(max-width: 640px)').matches; }
    catch (e) { return window.innerWidth <= 640; }
  }

  /* ---------- 2. перехват адреса, имени и отправок ---------- */
  function normUrl(u) {
    try { return String(typeof u === 'string' ? u : (u && u.url) || ''); } catch (e) { return ''; }
  }
  function isApi(u) { return u.indexOf('script.google.') > -1 && u.indexOf('/exec') > -1; }
  function grabUrl(u) { if (isApi(u)) API = u.split('?')[0]; }
  function grabBody(b) {
    try {
      var n = null;
      if (typeof b === 'string') n = new URLSearchParams(b).get('name');
      else if (b instanceof URLSearchParams) n = b.get('name');
      else if (typeof FormData !== 'undefined' && b instanceof FormData) n = b.get('name');
      if (n) CHAT_NAME = String(n);
    } catch (e) {}
  }
  function chatSend(u, b) {
    if (!isApi(u)) return null;
    if (typeof FormData === 'undefined' || !(b instanceof FormData)) return null;
    if (b.get('action')) return null;
    if (b.get('message') === null) return null;
    return {
      name: String(b.get('name') || ''),
      message: String(b.get('message') || ''),
      type: String(b.get('type') || 'text'),
      ts: String(b.get('timestamp') || '')
    };
  }

  var _fetch = window.fetch;
  if (_fetch) {
    window.fetch = function (u, o) {
      var url = normUrl(u), body = o && o.body;
      grabUrl(url); grabBody(body);
      var send = chatSend(url, body);
      if (send) syncBegin(send);
      var pr = _fetch.apply(this, arguments);
      if (isApi(url)) {
        pr.then(function (res) {
          if (res && res.ok) {
            LAST_SYNC = Date.now(); paintMeta();
            if (send) syncPosted(send);
            if (PENDING.length) {
              try { res.clone().text().then(scanArchive, function () {}); } catch (e) {}
            }
          } else if (send) {
            syncFailed(send, 'HTTP ' + (res ? res.status : '?'));
          }
        }, function (err) {
          if (send) syncFailed(send, (err && err.message) || 'сеть недоступна');
        });
      }
      return pr;
    };
  }
  var _open = XMLHttpRequest.prototype.open, _send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { grabUrl(normUrl(u)); return _open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) { grabBody(b); return _send.apply(this, arguments); };

  function detectApi() {
    if (API) return API;
    try {
      var es = performance.getEntriesByType('resource');
      for (var i = es.length - 1; i >= 0; i--) {
        var n = es[i].name || '';
        if (isApi(n)) { API = n.split('?')[0]; break; }
      }
    } catch (e) {}
    return API;
  }

  /* ---------- 3. общие помощники ---------- */
  function $(s) { return document.querySelector(s); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function parseReply(res) {
    return res.text().then(function (t) {
      try { return JSON.parse(t); }
      catch (e) {
        var plain = t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
        throw new Error('Сервер вернул не JSON (HTTP ' + res.status + '). ' + (plain || 'пустой ответ'));
      }
    });
  }
  function explain(err) {
    var m = (err && err.message) ? err.message : String(err);
    if (/Failed to fetch|NetworkError|Load failed/i.test(m))
      m += ' — проверьте, что скрипт переопубликован новой версией и доступ стоит «Все»';
    return m;
  }
  function post(p) {
    var url = detectApi();
    if (!url) return Promise.reject(new Error('Адрес канала не перехвачен — сначала войдите по ключу'));
    var fd = new FormData();
    Object.keys(p).forEach(function (k) { fd.append(k, p[k]); });
    return fetch(url, { method: 'POST', body: fd }).then(parseReply);
  }
  function getJson(q) {
    var url = detectApi();
    if (!url) return Promise.reject(new Error('Адрес канала не перехвачен'));
    return fetch(url + q, { cache: 'no-store' }).then(parseReply);
  }
  function whenApi(cb, n) {
    n = n || 0;
    if (detectApi()) return cb();
    if (n < 120) setTimeout(function () { whenApi(cb, n + 1); }, 300);
  }
  function toast(msg) {
    var t = el('div', 'ms-toast', msg);
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 5000);
  }
  function chatName() {
    try {
      var s = sessionStorage.getItem('chat_user_pure_name');
      if (s) return s;
    } catch (e) {}
    var b = document.getElementById('myBadge');
    if (b && b.textContent && b.textContent.trim() !== '...') return b.textContent.trim();
    return CHAT_NAME || '';
  }
  function myNick() { return localStorage.getItem('msNick') || chatName(); }
  function currentKey() {
    var h = (location.hash || '').replace(/\D/g, '');
    if (h.length >= 6) return h;
    try {
      var s = sessionStorage.getItem('chat_puzzle_digits') || '';
      if (/^\d{6,20}$/.test(s)) return s;
    } catch (e) {}
    return detectApi().replace(/\D/g, '');
  }
  function hhmmss(t) {
    return new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  function ago(t) {
    if (!t) return 'ещё не было';
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return s + ' с назад';
    var m = Math.floor(s / 60);
    if (m < 60) return m + ' мин назад';
    return Math.floor(m / 60) + ' ч назад';
  }
  function hueOf(nick) {
    var h = 0, s = String(nick);
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973;
    return HUES[h % HUES.length];
  }
  function initials(nick) {
    var s = String(nick).replace(/[^0-9A-Za-zА-Яа-яЁё]/g, '');
    return (s.slice(0, 2) || '??').toUpperCase();
  }
  function nearBottom(node, pad) {
    if (!node) return true;
    return node.scrollHeight - node.scrollTop - node.clientHeight < (pad || 120);
  }
  function toBottom(smooth) {
    var m = $('#chatMessages'); if (!m) return;
    if (smooth && m.scrollTo) m.scrollTo({ top: m.scrollHeight, behavior: 'smooth' });
    else m.scrollTop = m.scrollHeight;
  }

  /* ---------- 4. реестр участников ---------- */
  function loadCache() {
    try {
      var raw = localStorage.getItem('msRoster');
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && d.users) ROSTER = { users: d.users || [], online: d.online || [], ts: d.ts || 0, cached: true };
    } catch (e) {}
  }
  function saveCache() {
    try {
      localStorage.setItem('msRoster', JSON.stringify({ users: ROSTER.users, online: ROSTER.online, ts: ROSTER.ts }));
    } catch (e) {}
  }
  function applyRoster(d) {
    if (!d || !d.users) return false;
    ROSTER = { users: d.users || [], online: d.online || [], ts: Date.now(), cached: false };
    saveCache(); renderPanel(); renderSuggest(); paintMeta();
    return true;
  }
  function ping(force) {
    if (!detectApi()) return Promise.reject(new Error('Канал не активирован'));
    if (LOADING && !force) return Promise.resolve(null);
    LOADING = true; paintRefresh();
    return post({ action: 'ping', name: chatName(), nick: myNick(), key: currentKey() })
      .then(function (d) {
        LOADING = false; paintRefresh();
        if (!applyRoster(d)) throw new Error('Сервер ответил в старом формате — переопубликуйте Apps Script новой версией');
        return d;
      })
      .catch(function (err) {
        return getJson('?action=roster').then(function (d) {
          LOADING = false; paintRefresh();
          if (!applyRoster(d)) throw err;
          return d;
        }, function (err2) {
          LOADING = false; paintRefresh(); throw err2;
        });
      });
  }
  function mergedRows() {
    var map = {}, i;
    for (i = 0; i < ROSTER.online.length; i++) {
      var o = ROSTER.online[i];
      if (!o || !o.name) continue;
      map[String(o.name).toLowerCase()] = { name: String(o.name), ts: o.ts || 0 };
    }
    var rows = [], seen = {};
    for (i = 0; i < ROSTER.users.length; i++) {
      var u = ROSTER.users[i];
      if (!u || !u.nick) continue;
      var k = String(u.nick).toLowerCase();
      seen[k] = 1;
      rows.push({ nick: String(u.nick), email: u.email || '', reg: true, on: !!map[k], ts: map[k] ? map[k].ts : 0 });
    }
    Object.keys(map).forEach(function (k) {
      if (seen[k]) return;
      rows.push({ nick: map[k].name, email: '', reg: false, on: true, ts: map[k].ts });
    });
    rows.sort(function (a, b) {
      if (a.on !== b.on) return a.on ? -1 : 1;
      if (a.reg !== b.reg) return a.reg ? -1 : 1;
      return a.nick.localeCompare(b.nick, 'ru');
    });
    return rows;
  }

  /* ---------- 5. индикатор синхронизации ---------- */
  function ringStop() { if (RING.raf) { cancelAnimationFrame(RING.raf); RING.raf = 0; } }
  function ringStart() { if (!RING.raf) RING.raf = requestAnimationFrame(ringLoop); }
  function paintRing(state, prog, label, title) {
    var box = $('#sendTimerContainer'), cir = $('#timerCircle'), txt = $('#timerText');
    if (!box || !cir || !txt) return;
    var cls = 'timer-container visible ms-ring ms-' + state;
    if (box.className !== cls) box.className = cls;
    if (title && box.title !== title) box.title = title;
    if (state === 'send') {
      if (cir.style.strokeDasharray !== '26 ' + C) cir.style.strokeDasharray = '26 ' + C;
      if (cir.style.strokeDashoffset !== '0') cir.style.strokeDashoffset = '0';
    } else {
      var off = String(Math.round(C * (1 - Math.max(0, Math.min(1, prog))) * 100) / 100);
      if (cir.style.strokeDasharray !== String(C)) cir.style.strokeDasharray = String(C);
      if (cir.style.strokeDashoffset !== off) cir.style.strokeDashoffset = off;
    }
    if (txt.textContent !== label) txt.textContent = label;
  }
  function ringLoop() {
    RING.raf = 0;
    var st = RING.state, box = $('#sendTimerContainer');
    if (st === 'idle') { if (box) box.classList.remove('visible'); return; }
    if (st === 'ok' || st === 'err') return;
    var now = Date.now();
    if (PENDING.length) {
      var p = PENDING[0], elapsed = now - p.start;
      if (elapsed > 60000) { PENDING = []; ringErr('Таблица не подтвердила сообщение за 60 с'); return; }
      if (st === 'send') {
        paintRing('send', 0, '↑', 'Отправка на сервер… ' + (elapsed / 1000).toFixed(1) + ' с');
      } else {
        if (elapsed > 15000) RING.state = 'slow';
        var prog = Math.min(0.94, elapsed / Math.max(600, ETA));
        paintRing(RING.state, prog, elapsed < 1000 ? '·' : String(Math.floor(elapsed / 1000)),
          (RING.state === 'slow' ? 'Ждём подтверждения из таблицы… ' : 'Проверка в таблице… ') +
          (elapsed / 1000).toFixed(1) + ' с');
      }
    } else if (st === 'send') {
      paintRing('send', 0, '↑', 'Отправка…');
    } else {
      RING.state = 'idle';
      if (box) box.classList.remove('visible');
      return;
    }
    RING.raf = requestAnimationFrame(ringLoop);
  }
  function ringOk(dur) {
    RING.state = 'ok'; ringStop();
    paintRing('ok', 1, '✓', 'Синхронизировано с таблицей за ' + (dur / 1000).toFixed(1) + ' с');
    clearTimeout(RING.hold);
    RING.hold = setTimeout(function () {
      RING.state = 'idle';
      var c = $('#sendTimerContainer'); if (c) c.classList.remove('visible');
    }, 1500);
  }
  function ringErr(msg) {
    RING.state = 'err'; ringStop();
    paintRing('err', 1, '!', 'Ошибка синхронизации: ' + msg);
    clearTimeout(RING.hold);
    RING.hold = setTimeout(function () {
      RING.state = 'idle';
      var c = $('#sendTimerContainer'); if (c) c.classList.remove('visible');
    }, 4500);
  }
  function syncBegin(info) {
    clearTimeout(RING.hold);
    PENDING.push({
      name: info.name, message: info.message, type: info.type, ts: info.ts,
      start: Date.now(), posted: false, failed: false, done: false
    });
    RING.state = 'send';
    paintRing('send', 0, '↑', 'Отправка…');
    ringStart();
  }
  function findPending(info) {
    for (var i = PENDING.length - 1; i >= 0; i--) {
      var p = PENDING[i];
      if (!p.posted && !p.failed && p.name === info.name && p.message === info.message && p.ts === info.ts) return p;
    }
    return null;
  }
  function syncPosted(info) {
    var p = findPending(info);
    if (p) { p.posted = true; p.postedAt = Date.now(); }
    var anySend = PENDING.some(function (x) { return !x.posted && !x.failed; });
    RING.state = anySend ? 'send' : 'verify';
    ringStart();
  }
  function syncFailed(info, err) {
    var p = findPending(info);
    if (p) p.failed = true;
    PENDING = PENDING.filter(function (x) { return !x.failed; });
    if (!PENDING.length) ringErr(err);
  }
  function scanArchive(text) {
    if (!PENDING.length) return;
    var list;
    try { list = JSON.parse(text); } catch (e) { return; }
    if (!Array.isArray(list)) return;
    var now = Date.now(), hit = false, lastDur = 0;
    for (var i = 0; i < PENDING.length; i++) {
      var p = PENDING[i];
      if (p.failed || p.done) continue;
      for (var j = list.length - 1; j >= 0 && j > list.length - 60; j--) {
        var it = list[j];
        if (!it) continue;
        var same = String(it.name) === p.name && String(it.message) === p.message;
        var strict = same && String(it.timestamp || '') === p.ts;
        var loose = same && p.posted && j >= list.length - 3;
        if (strict || loose) { p.done = true; hit = true; lastDur = now - p.start; break; }
      }
    }
    if (!hit) return;
    PENDING = PENDING.filter(function (p) { return !p.done && !p.failed; });
    if (lastDur > 0) {
      ETA = Math.max(500, Math.min(9000, Math.round(ETA * 0.6 + lastDur * 0.4)));
      try { localStorage.setItem('msEta', String(ETA)); } catch (e) {}
    }
    if (!PENDING.length) ringOk(lastDur);
  }

  /* ---------- 6. мета-теги и визуальный вьюпорт ---------- */
  function ensureMeta() {
    var vp = document.querySelector('meta[name="viewport"]');
    if (!vp) { vp = document.createElement('meta'); vp.name = 'viewport'; document.head.appendChild(vp); }
    var c = vp.getAttribute('content') || 'width=device-width, initial-scale=1.0';
    if (c.indexOf('viewport-fit') < 0) vp.setAttribute('content', c + ', viewport-fit=cover');
    if (!document.querySelector('meta[name="theme-color"]')) {
      var tc = document.createElement('meta'); tc.name = 'theme-color'; tc.content = '#131417';
      document.head.appendChild(tc);
    }
    if (!document.querySelector('meta[name="color-scheme"]')) {
      var cs = document.createElement('meta'); cs.name = 'color-scheme'; cs.content = 'dark';
      document.head.appendChild(cs);
    }
  }
  function viewportSync() {
    var h = VV ? VV.height : window.innerHeight;
    var top = VV ? VV.offsetTop : 0;
    var kb = Math.max(0, Math.round(window.innerHeight - h - top));
    var root = document.documentElement;
    root.style.setProperty('--ms-vh', Math.round(h) + 'px');
    root.style.setProperty('--ms-vtop', Math.round(top) + 'px');
    root.style.setProperty('--ms-kb', kb + 'px');
    var form = $('#chatForm');
    root.style.setProperty('--ms-composer', (form ? form.offsetHeight : 108) + 'px');
    layoutPanel();
    placeSuggest();
    paintFab();
  }
  function bindViewport() {
    if (VP_BOUND) return;
    VP_BOUND = true;
    var stick = false;
    var m = $('#chatMessages');
    if (m) {
      m.addEventListener('scroll', function () { stick = nearBottom(m, 140); paintFab(); }, { passive: true });
    }
    var run = function () {
      viewportSync();
      if (stick || kbOpen()) toBottom(false);
    };
    if (VV) {
      VV.addEventListener('resize', run);
      VV.addEventListener('scroll', run);
    }
    window.addEventListener('resize', run);
    window.addEventListener('orientationchange', function () { setTimeout(run, 260); });
    viewportSync();
  }
  function kbOpen() {
    if (!VV) return false;
    return window.innerHeight - VV.height - VV.offsetTop > 90;
  }

  /* ---------- 7. стили ---------- */
  function injectCss() {
    var st = document.createElement('style');
    st.id = 'msStyles';
    st.textContent = [
      '.chat-header .online-badge, #onlineUsersList { display: none !important; }',
      '.chat-header .header-row { flex-wrap: wrap; justify-content: flex-end; row-gap: 6px; }',
      '.ms-btn { display: inline-flex; align-items: center; gap: 5px; padding: 5px 11px; border: 1px solid #3f3f46; border-radius: 7px; background: #23242b; color: #e6e6ea; cursor: pointer; font-size: .76rem; transition: .18s; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }',
      '.ms-btn:hover { background: #2f3038; border-color: #82061a; color: #fff; }',
      '.ms-btn.is-on { border-color: #22c55e; color: #22c55e; box-shadow: 0 0 0 1px rgba(34,197,94,.18) inset; }',
      '.ms-toggle { display: inline-flex; align-items: center; gap: 8px; padding: 4px 10px 4px 6px; border: 1px solid #3f3f46; border-radius: 999px; background: #1c1d23; color: #a1a1aa; cursor: pointer; font-size: .76rem; transition: .2s; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }',
      '.ms-toggle:hover { border-color: #5b5c66; color: #f8fafc; }',
      '.ms-toggle-track { width: 30px; height: 16px; border-radius: 999px; background: #33343c; position: relative; transition: .22s; flex: none; }',
      '.ms-toggle-knob { position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: #8b8c96; transition: .22s cubic-bezier(.4,1.4,.5,1); }',
      '.ms-toggle.is-on { color: #f8fafc; border-color: rgba(34,197,94,.45); }',
      '.ms-toggle.is-on .ms-toggle-track { background: linear-gradient(90deg,#15803d,#22c55e); }',
      '.ms-toggle.is-on .ms-toggle-knob { left: 16px; background: #eafff2; }',
      '.ms-toggle-count { min-width: 20px; text-align: center; padding: 1px 6px; border-radius: 999px; background: rgba(34,197,94,.14); color: #22c55e; font-weight: 700; font-size: .72rem; }',
      '#msBackdrop { position: fixed; inset: 0; background: rgba(8,9,12,.62); backdrop-filter: blur(2px); opacity: 0; pointer-events: none; transition: opacity .25s; z-index: 8900; }',
      '#msBackdrop.is-on { opacity: 1; pointer-events: auto; }',
      '#msPanel { position: fixed; right: 0; bottom: 0; top: 0; width: 306px; max-width: 92vw; z-index: 9000; display: flex; flex-direction: column;',
      '  background: linear-gradient(180deg,#1b1c22 0%,#161719 100%); border-left: 1px solid #2d2e35;',
      '  box-shadow: -18px 0 46px rgba(0,0,0,.5); transform: translateX(104%); transition: transform .3s cubic-bezier(.3,.9,.3,1); }',
      '#msPanel.is-open { transform: none; }',
      '#msPanel::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 2px; background: linear-gradient(90deg,#82061a,#b90f2d,#a78bfa,#38bdf8); }',
      '.ms-grab { display: none; }',
      '.ms-p-head { display: flex; align-items: center; gap: 8px; padding: 14px 12px 10px 14px; border-bottom: 1px solid #26272e; }',
      '.ms-p-title { flex: 1; font-size: .92rem; font-weight: 700; color: #f8fafc; display: flex; align-items: center; gap: 8px; letter-spacing: .2px; }',
      '.ms-live { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 0 rgba(34,197,94,.55); animation: msPulse 2.4s infinite; flex: none; }',
      '.ms-live.is-stale { background: #f59e0b; animation: none; }',
      '.ms-icon-btn { width: 28px; height: 28px; border-radius: 8px; border: 1px solid #33343c; background: #212229; color: #a1a1aa; cursor: pointer; font-size: .85rem; line-height: 1; display: flex; align-items: center; justify-content: center; transition: .18s; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }',
      '.ms-icon-btn:hover { color: #fff; border-color: #82061a; background: #2b2c34; }',
      '.ms-icon-btn.is-spin { animation: msSpin .8s linear infinite; color: #38bdf8; }',
      '.ms-p-meta { padding: 8px 14px; font-size: .68rem; color: #71717a; line-height: 1.5; border-bottom: 1px solid #22232a; }',
      '.ms-p-search { padding: 10px 12px 6px; }',
      '.ms-p-search input { width: 100%; background: #121317; border: 1px solid #2d2e35; border-radius: 8px; padding: 8px 10px; color: #f8fafc; font-size: .82rem; outline: none; transition: .18s; }',
      '.ms-p-search input:focus { border-color: #82061a; box-shadow: 0 0 0 3px rgba(130,6,26,.16); }',
      '.ms-p-filters { display: flex; gap: 6px; padding: 4px 12px 10px; }',
      '.ms-chip { flex: 1; padding: 5px 4px; border-radius: 7px; border: 1px solid #2d2e35; background: #1a1b20; color: #9a9aa4; font-size: .68rem; cursor: pointer; transition: .18s; touch-action: manipulation; }',
      '.ms-chip:hover { color: #f8fafc; border-color: #4a4b55; }',
      '.ms-chip.is-on { background: linear-gradient(180deg,#2a1116,#20131a); border-color: #82061a; color: #ffd9df; }',
      '.ms-p-list { flex: 1; overflow-y: auto; padding: 4px 10px 12px; overscroll-behavior: contain; }',
      '.ms-row { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 11px; border: 1px solid transparent; transition: background .18s, border-color .18s; animation: msIn .32s both; animation-delay: var(--d,0ms); }',
      '.ms-row:hover { background: #1e1f26; border-color: #2f3038; }',
      '.ms-row.is-on { background: linear-gradient(90deg, rgba(34,197,94,.07), rgba(34,197,94,0)); }',
      '.ms-av { position: relative; width: 34px; height: 34px; border-radius: 11px; flex: none; display: flex; align-items: center; justify-content: center;',
      '  font-size: .74rem; font-weight: 800; color: #fff; letter-spacing: .3px;',
      '  background: linear-gradient(145deg, var(--h,#82061a), rgba(0,0,0,.55)); box-shadow: 0 0 0 1px rgba(255,255,255,.07) inset; opacity: .55; }',
      '.ms-row.is-on .ms-av { opacity: 1; box-shadow: 0 0 0 1px rgba(255,255,255,.12) inset, 0 0 12px -2px var(--h,#82061a); }',
      '.ms-av-dot { position: absolute; right: -2px; bottom: -2px; width: 10px; height: 10px; border-radius: 50%; border: 2px solid #17181c; background: #f59e0b; }',
      '.ms-av-dot.is-reg { background: #22c55e; animation: msPulse 2.2s infinite; }',
      '.ms-mid { flex: 1; min-width: 0; }',
      '.ms-nick { display: flex; align-items: center; gap: 6px; font-size: .84rem; color: #f8fafc; font-weight: 600; }',
      '.ms-nick span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.ms-badge { flex: none; font-size: .58rem; text-transform: uppercase; letter-spacing: .4px; padding: 1px 5px; border-radius: 5px; background: rgba(56,189,248,.14); color: #7dd3fc; border: 1px solid rgba(56,189,248,.25); }',
      '.ms-sub { font-size: .68rem; color: #7c7c86; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }',
      '.ms-sub b { color: #22c55e; font-weight: 600; }',
      '.ms-act { display: flex; gap: 4px; flex: none; opacity: .35; transition: opacity .18s; }',
      '.ms-row:hover .ms-act { opacity: 1; }',
      '.ms-mini { width: 26px; height: 26px; border-radius: 7px; border: 1px solid #33343c; background: #23242b; color: #c7c7cf; cursor: pointer; font-size: .72rem; line-height: 1; transition: .16s; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }',
      '.ms-mini:hover { background: #82061a; border-color: #b90f2d; color: #fff; }',
      '.ms-mini[disabled] { opacity: .5; cursor: wait; }',
      '.ms-empty { text-align: center; color: #6b6b75; font-size: .78rem; padding: 34px 16px; line-height: 1.6; }',
      '.ms-empty svg { opacity: .5; margin-bottom: 10px; }',
      '.ms-sk { height: 50px; border-radius: 11px; margin-bottom: 6px; background: linear-gradient(90deg,#1c1d23,#24252c,#1c1d23); background-size: 220% 100%; animation: msSh 1.2s infinite; }',
      '.ms-p-foot { padding: 9px 14px; border-top: 1px solid #26272e; font-size: .66rem; color: #6f6f79; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }',
      '.ms-lg { display: inline-flex; align-items: center; gap: 4px; }',
      '.ms-lg i { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }',
      '.ms-p-list::-webkit-scrollbar, #msBox::-webkit-scrollbar, #msDiag::-webkit-scrollbar, .ms-sug-list::-webkit-scrollbar, .chat-messages::-webkit-scrollbar { width: 8px; height: 8px; }',
      '.ms-p-list::-webkit-scrollbar-track, #msBox::-webkit-scrollbar-track, #msDiag::-webkit-scrollbar-track, .ms-sug-list::-webkit-scrollbar-track, .chat-messages::-webkit-scrollbar-track { background: #141519; border-radius: 8px; }',
      '.ms-p-list::-webkit-scrollbar-thumb, #msBox::-webkit-scrollbar-thumb, #msDiag::-webkit-scrollbar-thumb, .ms-sug-list::-webkit-scrollbar-thumb, .chat-messages::-webkit-scrollbar-thumb { background: #3a3b44; border-radius: 8px; border: 2px solid #141519; }',
      '.ms-p-list::-webkit-scrollbar-thumb:hover, #msBox::-webkit-scrollbar-thumb:hover, #msDiag::-webkit-scrollbar-thumb:hover, .ms-sug-list::-webkit-scrollbar-thumb:hover, .chat-messages::-webkit-scrollbar-thumb:hover { background: #82061a; }',
      '.ms-p-list, #msBox, #msDiag, .ms-sug-list, .chat-messages { scrollbar-width: thin; scrollbar-color: #3a3b44 #141519; }',
      '#msSuggest { position: fixed; z-index: 9500; width: 300px; max-width: 94vw; background: #1b1c22; border: 1px solid #34353e; border-radius: 12px;',
      '  box-shadow: 0 18px 40px rgba(0,0,0,.6); overflow: hidden; animation: msPop .16s ease-out; }',
      '#msSuggest[hidden] { display: none; }',
      '.ms-sug-head { padding: 7px 12px; font-size: .64rem; color: #71717a; border-bottom: 1px solid #26272e; display: flex; justify-content: space-between; gap: 8px; }',
      '.ms-sug-list { max-height: 244px; overflow-y: auto; padding: 4px; overscroll-behavior: contain; }',
      '.ms-sug-item { display: flex; align-items: center; gap: 9px; width: 100%; padding: 7px 9px; border: 0; border-radius: 9px; background: transparent; color: #e8e8ee; cursor: pointer; text-align: left; font-size: .84rem; touch-action: manipulation; }',
      '.ms-sug-item:hover, .ms-sug-item.is-sel { background: linear-gradient(90deg,#2a1116,#221a20); box-shadow: 0 0 0 1px #82061a inset; }',
      '.ms-sug-av { width: 24px; height: 24px; border-radius: 8px; flex: none; display: flex; align-items: center; justify-content: center; font-size: .6rem; font-weight: 800; color: #fff; background: linear-gradient(145deg, var(--h,#82061a), rgba(0,0,0,.5)); }',
      '.ms-sug-nick { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.ms-sug-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: #4b4c55; }',
      '.ms-sug-dot.is-on { background: #22c55e; box-shadow: 0 0 7px #22c55e; }',
      '.ms-sug-none { padding: 12px; font-size: .76rem; color: #71717a; text-align: center; }',
      '#sendTimerContainer.ms-ring { opacity: 1; }',
      '#sendTimerContainer.ms-ring .timer-progress { transition: stroke .25s ease; }',
      '#sendTimerContainer.ms-send .timer-progress { stroke: #f59e0b; transform-box: fill-box; transform-origin: 50% 50%; animation: msSpin .9s linear infinite; }',
      '#sendTimerContainer.ms-verify .timer-progress { stroke: #38bdf8; }',
      '#sendTimerContainer.ms-slow .timer-progress { stroke: #f59e0b; }',
      '#sendTimerContainer.ms-ok .timer-progress { stroke: #22c55e; }',
      '#sendTimerContainer.ms-err .timer-progress { stroke: #ef4444; }',
      '#sendTimerContainer.ms-send .timer-text { color: #f59e0b; }',
      '#sendTimerContainer.ms-verify .timer-text { color: #38bdf8; }',
      '#sendTimerContainer.ms-slow .timer-text { color: #f59e0b; }',
      '#sendTimerContainer.ms-ok .timer-text { color: #22c55e; }',
      '#sendTimerContainer.ms-err .timer-text { color: #ef4444; }',
      '#sendTimerContainer.ms-ok .timer-svg { filter: drop-shadow(0 0 5px rgba(34,197,94,.6)); }',
      '#sendTimerContainer.ms-err .timer-svg { filter: drop-shadow(0 0 5px rgba(239,68,68,.6)); animation: msShake .4s; }',
      '.ms-mention { color: #7dd3fc; font-weight: 600; cursor: pointer; border-bottom: 1px dashed rgba(125,211,252,.45); }',
      '.ms-mention:hover { color: #fff; border-bottom-color: #fff; }',
      '#msOverlay { position: fixed; inset: 0; background: rgba(8,9,12,.72); backdrop-filter: blur(3px); display: flex; align-items: center; justify-content: center; z-index: 10000; padding: 20px; }',
      '#msOverlay[hidden] { display: none; }',
      '#msBox { background: linear-gradient(180deg,#1f2026,#191a1f); border: 1px solid #2d2e35; border-radius: 16px; padding: 22px; width: 100%; max-width: 460px; max-height: 86vh; overflow: auto; overscroll-behavior: contain; color: #f8fafc; font: 14px/1.5 -apple-system, "Segoe UI", Roboto, sans-serif; }',
      '#msBox h3 { margin: 0 0 14px; font-size: 1.05rem; }',
      '#msBox label { display: block; margin-bottom: 12px; font-size: .8rem; color: #a1a1aa; }',
      '#msBox input[type=email], #msBox input[type=text] { width: 100%; background: #131417; border: 1px solid #2d2e35; padding: 10px; border-radius: 8px; color: #fff; font-size: .92rem; outline: none; margin-top: 5px; }',
      '#msBox input:focus { border-color: #82061a; box-shadow: 0 0 0 3px rgba(130,6,26,.16); }',
      '.ms-chk { display: flex !important; align-items: center; gap: 8px; }',
      '.ms-chk input { width: auto !important; margin: 0 !important; }',
      '.ms-hint { color: #71717a; font-size: .72rem; margin: 6px 0 12px; line-height: 1.5; }',
      '.ms-row-btns { display: flex; gap: 8px; flex-wrap: wrap; }',
      '.ms-row-btns button { padding: 8px 13px; border: 1px solid #3f3f46; border-radius: 8px; background: #23242b; color: #e8e8ee; cursor: pointer; font-size: .8rem; transition: .18s; touch-action: manipulation; }',
      '.ms-row-btns button:hover { background: #2f3038; }',
      '.ms-row-btns button.ms-primary { background: linear-gradient(180deg,#a00a22,#82061a); border-color: #b90f2d; color: #fff; }',
      '.ms-row-btns button.ms-primary:hover { background: linear-gradient(180deg,#b90f2d,#a00a22); }',
      '#msMsg { margin-top: 12px; font-size: .8rem; color: #c7c7cf; word-break: break-word; }',
      '#msDiag { margin-top: 12px; font: 11.5px/1.5 ui-monospace, Consolas, monospace; white-space: pre-wrap; background: #121317; border: 1px solid #26272e; border-radius: 10px; padding: 10px; max-height: 280px; overflow: auto; color: #b9b9c2; }',
      '#msDiag[hidden] { display: none; }',
      '.ms-toast { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); background: #1f2026; border: 1px solid #34353e; color: #f8fafc; padding: 12px 18px; border-radius: 11px; z-index: 10001; font: 13.5px -apple-system, "Segoe UI", Roboto, sans-serif; max-width: 90%; text-align: center; box-shadow: 0 14px 34px rgba(0,0,0,.55); animation: msPop .2s ease-out; }',
      '.ms-fab { position: fixed; right: 14px; width: 42px; height: 42px; border-radius: 50%; border: 1px solid #82061a; background: linear-gradient(180deg,#241318,#1b1c22); color: #ffd9df; font-size: 1.05rem; line-height: 1; display: none; align-items: center; justify-content: center; cursor: pointer; z-index: 8800; box-shadow: 0 10px 24px rgba(0,0,0,.5); opacity: 0; transform: translateY(8px) scale(.9); transition: opacity .2s, transform .2s; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }',
      '.ms-fab.is-on { opacity: 1; transform: none; }',
      '@keyframes msSpin { to { transform: rotate(360deg); } }',
      '@keyframes msPulse { 0% { box-shadow: 0 0 0 0 rgba(34,197,94,.5); } 70% { box-shadow: 0 0 0 7px rgba(34,197,94,0); } 100% { box-shadow: 0 0 0 0 rgba(34,197,94,0); } }',
      '@keyframes msIn { from { opacity: 0; transform: translateX(14px); } to { opacity: 1; transform: none; } }',
      '@keyframes msPop { from { opacity: 0; transform: translateY(6px) scale(.98); } to { opacity: 1; transform: none; } }',
      '@keyframes msSheet { from { transform: translateY(100%); } to { transform: none; } }',
      '@keyframes msSh { to { background-position: -220% 0; } }',
      '@keyframes msShake { 25% { transform: translateX(-2px); } 75% { transform: translateX(2px); } }',
      '@media (min-width: 900px) { body.ms-panel-open .chat-messages { padding-right: 322px; } body.ms-panel-open .chat-input-form { padding-right: 322px; } #msBackdrop { display: none; } }',

      /* ===== МОБИЛЬНАЯ АДАПТАЦИЯ ===== */
      '@media (max-width: 860px), (hover: none) and (pointer: coarse) {',
      '  html { height: 100%; -webkit-text-size-adjust: 100%; }',
      '  body { position: fixed; left: 0; right: 0; top: var(--ms-vtop, 0px); height: var(--ms-vh, 100%); width: 100%; overflow: hidden; overscroll-behavior: none; align-items: stretch; justify-content: stretch; }',
      '  .chat-box { width: 100%; height: 100%; }',
      '  .chat-messages { overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }',
      '  .auth-overlay { top: var(--ms-vtop, 0px); height: var(--ms-vh, 100%); bottom: auto; padding: 16px; overflow-y: auto; }',
      '  .auth-card { max-height: 100%; overflow-y: auto; }',
      '  #msPanel { top: 0 !important; bottom: auto; height: var(--ms-vh, 100%); width: min(330px, 88vw); padding-top: env(safe-area-inset-top); }',
      '  #msBackdrop { display: block; }',
      '  .ms-grab { display: block; width: 40px; height: 4px; border-radius: 4px; background: #3a3b44; margin: 8px auto 0; flex: none; }',
      '  .ms-act { opacity: 1; }',
      '  .ms-icon-btn { width: 36px; height: 36px; font-size: .95rem; }',
      '  .ms-mini { width: 36px; height: 36px; font-size: .82rem; }',
      '  .ms-chip { padding: 9px 4px; font-size: .72rem; }',
      '  .ms-row { padding: 9px 8px; }',
      '  .ms-p-search input, #msBox input[type=email], #msBox input[type=text] { font-size: 16px; padding: 11px 12px; }',
      '  .ms-sug-item { padding: 11px 10px; font-size: .92rem; }',
      '  .ms-sug-av { width: 28px; height: 28px; font-size: .66rem; }',
      '  .ms-fab { display: flex; bottom: calc(var(--ms-composer, 110px) + var(--ms-kb, 0px) + 14px); }',
      '  .ms-toast { bottom: calc(var(--ms-composer, 110px) + var(--ms-kb, 0px) + 16px); font-size: 13px; }',
      '  .tts-btn { min-height: 40px; padding: 9px 14px; }',
      '  audio { width: min(260px, 64vw); height: 40px; }',
      '  .img-preview { max-width: min(70vw, 280px); max-height: 240px; }',
      '  .msg-block { max-width: 88%; }',
      '  .chat-messages { padding: 14px 12px 8px; gap: 10px; }',
      '}',
      '@media (max-width: 640px) {',
      '  .chat-header { padding: calc(8px + env(safe-area-inset-top)) 10px 8px; font-size: .95rem; gap: 8px; align-items: center; }',
      '  .chat-header > span:first-child { font-size: .88rem; max-width: 32vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '  .header-meta { flex: 1; min-width: 0; }',
      '  .chat-header .header-row { gap: 6px; flex-wrap: nowrap; justify-content: flex-end; }',
      '  .user-badge { font-size: .66rem; padding: 4px 7px; max-width: 74px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '  .logout-btn { padding: 8px 10px; font-size: .7rem; min-height: 34px; }',
      '  .ms-btn { padding: 8px 10px; font-size: .8rem; min-height: 34px; }',
      '  .ms-btn-txt { display: none; }',
      '  .ms-toggle { padding: 6px 9px 6px 7px; min-height: 34px; }',
      '  .ms-toggle-txt { display: none; }',
      '  .chat-input-form { padding: 8px 10px calc(8px + env(safe-area-inset-bottom)); gap: 8px; }',
      '  .input-row { flex-wrap: wrap; gap: 8px; }',
      '  .timer-container { order: 1; width: 32px; height: 32px; }',
      '  .timer-svg { width: 32px; height: 32px; }',
      '  .timer-text { font-size: .68rem; }',
      '  #messageInput { order: 2; flex: 1 1 calc(100% - 44px); min-width: 0; height: 44px; padding: 10px 12px; font-size: 16px; }',
      '  .file-label { order: 3; flex: 0 0 46px; }',
      '  #voiceRecBtn { order: 4; flex: 1 1 auto; }',
      '  #audioBtn { order: 5; flex: 1 1 auto; }',
      '  .chat-input-form button[type="submit"] { order: 6; flex: 1.25 1 auto; }',
      '  .chat-input-form .btn { height: 42px; padding: 8px 6px; font-size: .78rem; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '  .auth-card { padding: 22px 18px; border-radius: 14px; }',
      '  .auth-card h2 { font-size: 1.2rem; }',
      '  .auth-card input[type="text"] { font-size: 1.25rem; letter-spacing: 6px; height: 52px; }',
      '  .auth-card .btn { height: 50px; }',
      '  .auth-hint { word-break: break-all; }',
      '  #msOverlay { align-items: flex-end; padding: 0; top: var(--ms-vtop, 0px); height: var(--ms-vh, 100%); bottom: auto; }',
      '  #msBox { max-width: none; width: 100%; border-radius: 18px 18px 0 0; border-bottom: 0; max-height: calc(var(--ms-vh, 100%) - 16px); padding: 18px 16px calc(18px + env(safe-area-inset-bottom)); animation: msSheet .28s cubic-bezier(.3,.9,.3,1); }',
      '  #msBox::before { content: ""; display: block; width: 40px; height: 4px; border-radius: 4px; background: #3a3b44; margin: -4px auto 14px; }',
      '  .ms-row-btns button { flex: 1 1 calc(50% - 4px); min-height: 44px; font-size: .84rem; }',
      '  #msClose { flex-basis: 100%; }',
      '  #msDiag { max-height: 38vh; font-size: 11px; }',
      '  #msSuggest { max-width: calc(100vw - 16px); }',
      '  .msg-block { max-width: 92%; padding: 9px 12px; }',
      '  .msg-text { font-size: .93rem; }',
      '}',
      '@media (max-width: 420px) { .user-badge { display: none; } .chat-header > span:first-child { max-width: 30vw; font-size: .84rem; } }',
      '@media (max-width: 340px) { .chat-input-form .btn { font-size: .7rem; padding: 8px 4px; } .file-label { flex: 0 0 40px; } }',
      '@media (max-height: 520px) and (orientation: landscape) {',
      '  .chat-header { padding: 6px 10px; font-size: .85rem; }',
      '  .chat-messages { padding: 8px 12px; gap: 8px; }',
      '  .chat-input-form { padding: 6px 10px calc(6px + env(safe-area-inset-bottom)); }',
      '  .chat-input-form .btn { height: 38px; }',
      '  #messageInput { height: 40px; }',
      '  .auth-card { padding: 16px; }',
      '  .auth-card h2 { font-size: 1.05rem; margin-bottom: 8px; }',
      '  .auth-card p { margin-bottom: 12px; font-size: .8rem; }',
      '  .auth-hint { display: none; }',
      '  #msBox { max-height: calc(var(--ms-vh, 100%) - 8px); }',
      '}',
      '@media (prefers-reduced-motion: reduce) { #msPanel, .ms-row, .ms-toast, #msSuggest, #msBox, .ms-fab { animation: none !important; transition: none !important; } .ms-live, .ms-av-dot.is-reg, .ms-sk { animation: none !important; } }'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* ---------- 8. панель участников ---------- */
  function buildPanel() {
    var bd = el('div'); bd.id = 'msBackdrop';
    bd.addEventListener('click', function () { setPanel(false); });
    document.body.appendChild(bd);

    var p = el('aside'); p.id = 'msPanel';
    p.setAttribute('aria-label', 'Участники чата');
    p.innerHTML =
      '<div class="ms-grab"></div>' +
      '<div class="ms-p-head">' +
        '<div class="ms-p-title"><span class="ms-live" id="msLive"></span>Участники</div>' +
        '<button type="button" class="ms-icon-btn" id="msRefresh" title="Обновить список" aria-label="Обновить список">⟳</button>' +
        '<button type="button" class="ms-icon-btn" id="msPanelClose" title="Скрыть список" aria-label="Скрыть список">✕</button>' +
      '</div>' +
      '<div class="ms-p-meta" id="msMeta">Список загружается…</div>' +
      '<div class="ms-p-search"><input type="text" id="msSearch" placeholder="Поиск по нику…" autocomplete="off" enterkeyhint="search"></div>' +
      '<div class="ms-p-filters" id="msFilters">' +
        '<button type="button" class="ms-chip is-on" data-f="all">Все</button>' +
        '<button type="button" class="ms-chip" data-f="online">В сети</button>' +
        '<button type="button" class="ms-chip" data-f="reg">С подпиской</button>' +
      '</div>' +
      '<div class="ms-p-list" id="msList"></div>' +
      '<div class="ms-p-foot" id="msFoot"></div>';
    document.body.appendChild(p);

    $('#msRefresh').addEventListener('click', function () {
      ping(true).then(function () { toast('Список обновлён'); })
        .catch(function (err) { toast('⚠ ' + explain(err)); });
    });
    $('#msPanelClose').addEventListener('click', function () { setPanel(false); });
    $('#msSearch').addEventListener('input', function () { QUERY = this.value.trim().toLowerCase(); renderPanel(); });
    $('#msFilters').addEventListener('click', function (e) {
      var b = e.target.closest('.ms-chip'); if (!b) return;
      FILTER = b.dataset.f;
      Array.prototype.forEach.call(this.querySelectorAll('.ms-chip'), function (c) {
        c.classList.toggle('is-on', c === b);
      });
      renderPanel();
    });
    bindSwipe(p, function () { setPanel(false); });
  }
  function bindSwipe(node, onDone) {
    var sx = 0, sy = 0, dx = 0, dy = 0, active = false, locked = false;
    node.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1 || !PANEL_OPEN) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      dx = dy = 0; active = true; locked = false;
    }, { passive: true });
    node.addEventListener('touchmove', function (e) {
      if (!active) return;
      dx = e.touches[0].clientX - sx; dy = e.touches[0].clientY - sy;
      if (!locked) {
        if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
        if (Math.abs(dx) > Math.abs(dy) && dx > 0) { locked = true; node.style.transition = 'none'; }
        else { active = false; return; }
      }
      node.style.transform = 'translateX(' + Math.max(0, dx) + 'px)';
    }, { passive: true });
    var end = function () {
      if (!active) return;
      active = false;
      node.style.transition = ''; node.style.transform = '';
      if (locked && dx > 72) onDone();
    };
    node.addEventListener('touchend', end, { passive: true });
    node.addEventListener('touchcancel', end, { passive: true });
  }
  function buildToggle() {
    var bar = el('span'); bar.id = 'msBar';
    bar.style.display = 'inline-flex';
    bar.style.alignItems = 'center';
    bar.style.gap = '8px';

    var sub = el('button', 'ms-btn');
    sub.type = 'button'; sub.id = 'msSubBtn';
    sub.addEventListener('click', openMail);

    var t = el('button', 'ms-toggle');
    t.type = 'button'; t.id = 'msToggle';
    t.setAttribute('role', 'switch');
    t.setAttribute('aria-checked', 'false');
    t.setAttribute('aria-label', 'Показать или скрыть список участников');
    t.title = 'Показать / скрыть список участников';
    t.innerHTML = '<span class="ms-toggle-track"><span class="ms-toggle-knob"></span></span>' +
                  '<span class="ms-toggle-txt">В сети</span><span class="ms-toggle-count" id="msCount">0</span>';
    t.addEventListener('click', function () { setPanel(!PANEL_OPEN); });

    bar.appendChild(sub); bar.appendChild(t);
    document.body.appendChild(bar);
    mountBar();
  }
  function mountBar() {
    var bar = $('#msBar'); if (!bar) return;
    var row = document.querySelector('.chat-header .header-row');
    if (row) {
      if (bar.parentNode !== row) row.appendChild(bar);
      bar.style.position = ''; bar.style.top = ''; bar.style.right = ''; bar.style.zIndex = '';
    } else if (!document.body.contains(bar)) {
      document.body.appendChild(bar);
    } else {
      bar.style.position = 'fixed'; bar.style.top = '10px'; bar.style.right = '10px'; bar.style.zIndex = '9200';
    }
  }
  function layoutPanel() {
    var p = $('#msPanel'), h = document.querySelector('.chat-header');
    if (!p) return;
    if (isMobile()) { p.style.top = ''; return; }
    if (h) p.style.top = Math.round(h.getBoundingClientRect().height) + 'px';
  }
  function setPanel(open) {
    PANEL_OPEN = !!open;
    try { localStorage.setItem('msPanel', open ? '1' : '0'); } catch (e) {}
    var p = $('#msPanel'), t = $('#msToggle'), bd = $('#msBackdrop');
    if (p) { p.style.transform = ''; p.classList.toggle('is-open', PANEL_OPEN); }
    if (t) { t.classList.toggle('is-on', PANEL_OPEN); t.setAttribute('aria-checked', PANEL_OPEN ? 'true' : 'false'); }
    if (bd) bd.classList.toggle('is-on', PANEL_OPEN);
    document.body.classList.toggle('ms-panel-open', PANEL_OPEN);
    layoutPanel();
    if (PANEL_OPEN) {
      if (isMobile()) { var i = $('#messageInput'); if (i) i.blur(); suggestClose(); }
      renderPanel(); ping(false).catch(function () {});
    }
    paintFab();
    viewportSync();
  }
  function paintRefresh() {
    var b = $('#msRefresh'); if (b) b.classList.toggle('is-spin', LOADING);
  }
  function paintMeta() {
    var m = $('#msMeta'), live = $('#msLive');
    if (m) {
      m.textContent = (ROSTER.cached ? 'Из кэша: ' + (ROSTER.ts ? hhmmss(ROSTER.ts) : '—')
                                     : 'Обновлено: ' + (ROSTER.ts ? hhmmss(ROSTER.ts) : '—'))
                    + ' · связь с таблицей: ' + ago(LAST_SYNC);
    }
    if (live) live.classList.toggle('is-stale', !LAST_SYNC || Date.now() - LAST_SYNC > 20000);
  }
  function renderPanel() {
    var list = $('#msList'); if (!list) return;
    var rows = mergedRows();
    var onN = 0, regN = 0;
    rows.forEach(function (r) { if (r.on) onN++; if (r.reg) regN++; });
    var cnt = $('#msCount'); if (cnt) cnt.textContent = String(onN);

    var view = rows.filter(function (r) {
      if (FILTER === 'online' && !r.on) return false;
      if (FILTER === 'reg' && !r.reg) return false;
      if (QUERY && r.nick.toLowerCase().indexOf(QUERY) < 0) return false;
      return true;
    });

    list.innerHTML = '';
    if (!view.length) {
      if (LOADING && !rows.length) {
        for (var i = 0; i < 4; i++) list.appendChild(el('div', 'ms-sk'));
      } else {
        var em = el('div', 'ms-empty');
        em.innerHTML = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#82061a" stroke-width="1.6">' +
          '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 3-5 5.5-5s4.9 1.8 5.5 5"/>' +
          '<path d="M16 6.5a3 3 0 0 1 0 5.6M18.5 19c-.3-2-1-3.4-2-4.3"/></svg>';
        em.appendChild(el('div', null, rows.length ? 'Никого не найдено по фильтру' : 'Пока никого нет. Подпишитесь на уведомления, чтобы появиться в списке.'));
        list.appendChild(em);
      }
    } else {
      view.forEach(function (r, i) { list.appendChild(rowNode(r, i)); });
    }

    var foot = $('#msFoot');
    if (foot) {
      foot.innerHTML = '';
      foot.appendChild(el('span', null, 'В сети ' + onN + ' · с подпиской ' + regN + ' · всего ' + rows.length));
      var l1 = el('span', 'ms-lg'); l1.appendChild(el('i')); l1.firstChild.style.background = '#22c55e';
      l1.appendChild(el('span', null, 'подписка + онлайн'));
      var l2 = el('span', 'ms-lg'); l2.appendChild(el('i')); l2.firstChild.style.background = '#f59e0b';
      l2.appendChild(el('span', null, 'гость онлайн'));
      foot.appendChild(l1); foot.appendChild(l2);
    }
    paintMeta();
  }
  function rowNode(r, i) {
    var row = el('div', 'ms-row' + (r.on ? ' is-on' : ''));
    row.style.setProperty('--d', Math.min(i * 24, 320) + 'ms');

    var av = el('div', 'ms-av', initials(r.nick));
    av.style.setProperty('--h', hueOf(r.nick));
    if (r.on) {
      var d = el('i', 'ms-av-dot' + (r.reg ? ' is-reg' : ''));
      d.title = r.reg ? 'Зарегистрирован и в сети' : 'В сети, без подписки';
      av.appendChild(d);
    }

    var mid = el('div', 'ms-mid');
    var nm = el('div', 'ms-nick');
    nm.appendChild(el('span', null, (r.reg ? '@' : '') + r.nick));
    if (r.reg) nm.appendChild(el('span', 'ms-badge', 'email'));
    mid.appendChild(nm);

    var sub = el('div', 'ms-sub');
    if (r.on) {
      sub.appendChild(el('b', null, 'в сети'));
      sub.appendChild(document.createTextNode(r.reg ? ' · ' + (r.email || 'подписка активна') : ' · без подписки'));
    } else {
      sub.appendChild(document.createTextNode('не в сети' + (r.email ? ' · ' + r.email : '')));
    }
    mid.appendChild(sub);

    var act = el('div', 'ms-act');
    var at = el('button', 'ms-mini', '@');
    at.type = 'button'; at.title = 'Упомянуть в сообщении';
    at.setAttribute('aria-label', 'Упомянуть ' + r.nick);
    at.addEventListener('click', function () { insertMention(r.nick); });
    act.appendChild(at);
    if (r.reg) {
      var inv = el('button', 'ms-mini', '✉');
      inv.type = 'button'; inv.title = 'Пригласить по email';
      inv.setAttribute('aria-label', 'Пригласить ' + r.nick);
      inv.addEventListener('click', function () { inviteNick(r.nick, inv); });
      act.appendChild(inv);
    }
    row.appendChild(av); row.appendChild(mid); row.appendChild(act);
    return row;
  }
  function inviteNick(nick, btn) {
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    post({ action: 'invite', to: nick, from: myNick() || 'Гость' }).then(function (r) {
      toast(r.status === 'success' ? '✔ Приглашение отправлено @' + nick : '⚠ ' + r.error);
      if (btn) { btn.disabled = false; btn.textContent = r.status === 'success' ? '✔' : '!'; }
    }).catch(function (err) {
      toast('⚠ ' + explain(err));
      if (btn) { btn.disabled = false; btn.textContent = '✉'; }
    });
  }
  function insertMention(nick) {
    var inp = $('#messageInput');
    if (isMobile() && PANEL_OPEN) setPanel(false);
    if (!inp) { toast('@' + nick); return; }
    inp.value = (inp.value ? inp.value.replace(/\s*$/, ' ') : '') + '@' + nick + ' ';
    inp.focus();
    suggestClose();
    toBottom(false);
  }

  /* ---------- 9. кнопка «вниз» ---------- */
  function buildFab() {
    var b = el('button', 'ms-fab', '↓');
    b.type = 'button'; b.id = 'msToBottom';
    b.setAttribute('aria-label', 'К последним сообщениям');
    b.title = 'К последним сообщениям';
    b.addEventListener('click', function () { toBottom(true); });
    document.body.appendChild(b);
  }
  function paintFab() {
    var b = $('#msToBottom'), m = $('#chatMessages');
    if (!b || !m) return;
    var show = isMobile() && !PANEL_OPEN && !nearBottom(m, 220) && m.scrollHeight > m.clientHeight + 80;
    b.classList.toggle('is-on', show);
    b.style.pointerEvents = show ? 'auto' : 'none';
  }

  /* ---------- 10. подсказка @упоминаний ---------- */
  function buildSuggest() {
    var s = el('div'); s.id = 'msSuggest'; s.hidden = true;
    s.innerHTML = '<div class="ms-sug-head"><span>Зарегистрированные участники</span><span>↑↓ · Enter</span></div>' +
                  '<div class="ms-sug-list" id="msSugList"></div>';
    document.body.appendChild(s);
  }
  function suggestClose() {
    SUG.open = false; SUG.items = []; SUG.index = 0;
    var s = $('#msSuggest'); if (s) s.hidden = true;
  }
  function suggestUpdate() {
    var inp = $('#messageInput'), box = $('#msSuggest');
    if (!inp || !box) return;
    var pos = inp.selectionStart || 0;
    var before = inp.value.slice(0, pos);
    var m = before.match(/(^|[\s(«\[,.!?;:])@([0-9A-Za-zА-Яа-яЁё_\-]{0,32})$/);
    if (!m) { suggestClose(); return; }
    var q = m[2].toLowerCase();
    var onMap = {};
    ROSTER.online.forEach(function (o) { if (o && o.name) onMap[String(o.name).toLowerCase()] = 1; });
    var items = ROSTER.users.filter(function (u) {
      return u && u.nick && u.nick.toLowerCase().indexOf(q) === 0;
    }).sort(function (a, b) {
      var ao = onMap[a.nick.toLowerCase()] ? 1 : 0, bo = onMap[b.nick.toLowerCase()] ? 1 : 0;
      if (ao !== bo) return bo - ao;
      return a.nick.localeCompare(b.nick, 'ru');
    }).slice(0, 8);

    SUG.start = pos - m[2].length - 1;
    SUG.end = pos;
    SUG.items = items;
    SUG.index = 0;
    SUG.open = true;
    renderSuggest();
    placeSuggest();
  }
  function renderSuggest() {
    if (!SUG.open) return;
    var box = $('#msSuggest'), list = $('#msSugList');
    if (!box || !list) return;
    box.hidden = false;
    list.innerHTML = '';
    if (!SUG.items.length) {
      list.appendChild(el('div', 'ms-sug-none', ROSTER.users.length ? 'Никого с таким началом ника' : 'Список пуст — подпишитесь на уведомления'));
      return;
    }
    var onMap = {};
    ROSTER.online.forEach(function (o) { if (o && o.name) onMap[String(o.name).toLowerCase()] = 1; });
    SUG.items.forEach(function (u, i) {
      var b = el('button', 'ms-sug-item' + (i === SUG.index ? ' is-sel' : ''));
      b.type = 'button';
      var av = el('span', 'ms-sug-av', initials(u.nick));
      av.style.setProperty('--h', hueOf(u.nick));
      var nk = el('span', 'ms-sug-nick', '@' + u.nick);
      var dot = el('span', 'ms-sug-dot' + (onMap[u.nick.toLowerCase()] ? ' is-on' : ''));
      dot.title = onMap[u.nick.toLowerCase()] ? 'в сети' : 'не в сети';
      b.appendChild(av); b.appendChild(nk); b.appendChild(dot);
      b.addEventListener('mousedown', function (e) { e.preventDefault(); suggestAccept(i); });
      b.addEventListener('touchstart', function (e) { e.preventDefault(); suggestAccept(i); }, { passive: false });
      list.appendChild(b);
    });
  }
  function placeSuggest() {
    var inp = $('#messageInput'), box = $('#msSuggest'), list = $('#msSugList');
    if (!inp || !box || !list || !SUG.open) return;
    var r = inp.getBoundingClientRect();
    var vw = VV ? VV.width : window.innerWidth;
    var vh = VV ? VV.height : window.innerHeight;
    var w = Math.min(340, Math.max(220, Math.min(r.width, vw - 16)));
    box.style.width = w + 'px';
    box.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + 'px';
    box.style.bottom = 'auto';
    var above = r.top - 16;
    var below = vh - r.bottom - 16;
    if (above >= 150 || above >= below) {
      list.style.maxHeight = Math.max(96, Math.min(260, above - 30)) + 'px';
      box.style.top = Math.max(8, r.top - box.offsetHeight - 8) + 'px';
    } else {
      list.style.maxHeight = Math.max(96, Math.min(260, below - 30)) + 'px';
      box.style.top = Math.min(r.bottom + 8, vh - box.offsetHeight - 8) + 'px';
    }
  }
  function suggestMove(d) {
    if (!SUG.items.length) return;
    SUG.index = (SUG.index + d + SUG.items.length) % SUG.items.length;
    renderSuggest();
    var sel = document.querySelector('.ms-sug-item.is-sel');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' });
  }
  function suggestAccept(i) {
    var u = SUG.items[i], inp = $('#messageInput');
    if (!u || !inp) { suggestClose(); return; }
    var v = inp.value;
    inp.value = v.slice(0, SUG.start) + '@' + u.nick + ' ' + v.slice(SUG.end);
    var caret = SUG.start + u.nick.length + 2;
    suggestClose();
    inp.focus();
    try { inp.setSelectionRange(caret, caret); } catch (e) {}
  }

  /* ---------- 11. модалка подписки ---------- */
  function buildMail() {
    var ov = el('div'); ov.id = 'msOverlay'; ov.hidden = true;
    ov.innerHTML =
      '<div id="msBox">' +
        '<h3>Уведомления на email</h3>' +
        '<label>Email<input id="msEmail" type="email" placeholder="you@mail.ru" autocomplete="off" inputmode="email" enterkeyhint="next"></label>' +
        '<label>Ник для @упоминаний<input id="msNickInput" type="text" placeholder="например, ivan" maxlength="32" autocomplete="off" enterkeyhint="done"></label>' +
        '<label class="ms-chk"><input id="msAll" type="checkbox"> уведомлять обо всех новых сообщениях</label>' +
        '<p class="ms-hint">Подписка включается сразу, письмо подтверждения не нужно. После сохранения ваш ник в чате ' +
        'станет таким же, как здесь, и страница перезагрузится. Упоминания через @ник приходят всегда.</p>' +
        '<div class="ms-row-btns">' +
          '<button type="button" class="ms-primary" id="msSave">Подписаться</button>' +
          '<button type="button" id="msTest">Тест письма</button>' +
          '<button type="button" id="msDiagBtn">Диагностика</button>' +
          '<button type="button" id="msOff">Отключить</button>' +
          '<button type="button" id="msClose">Закрыть</button>' +
        '</div>' +
        '<div id="msMsg"></div><div id="msDiag" hidden></div>' +
      '</div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', function (e) { if (e.target === ov) closeMail(); });
    $('#msClose').addEventListener('click', closeMail);
    $('#msSave').addEventListener('click', saveSub);
    $('#msOff').addEventListener('click', offSub);
    $('#msTest').addEventListener('click', testMail);
    $('#msDiagBtn').addEventListener('click', diagnostics);
    var box = $('#msBox');
    box.addEventListener('touchstart', function (e) {
      if (!isNarrow() || box.scrollTop > 0 || e.touches.length !== 1) { box._sy = null; return; }
      box._sy = e.touches[0].clientY;
    }, { passive: true });
    box.addEventListener('touchend', function (e) {
      if (box._sy == null) return;
      var dy = (e.changedTouches[0].clientY - box._sy);
      box._sy = null;
      if (dy > 90) closeMail();
    }, { passive: true });
  }
  function openMail() {
    var ov = $('#msOverlay'); if (!ov) return;
    ov.hidden = false;
    $('#msEmail').value = localStorage.getItem('msMail') || '';
    $('#msNickInput').value = myNick();
    $('#msAll').checked = localStorage.getItem('msAll') === '1';
    $('#msMsg').textContent = '';
    $('#msDiag').hidden = true;
    var box = $('#msBox'); if (box) box.scrollTop = 0;
    paintSubBtn();
    viewportSync();
  }
  function closeMail() {
    var ov = $('#msOverlay'); if (ov) ov.hidden = true;
    var a = document.activeElement;
    if (a && a.blur && ov && ov.contains(a)) a.blur();
  }
  function paintSubBtn() {
    var b = $('#msSubBtn'); if (!b) return;
    var on = !!localStorage.getItem('msMail');
    var txt = on ? '@' + myNick() : 'Уведомления';
    b.title = on ? 'Уведомления включены для @' + myNick() : 'Уведомлять меня на email';
    b.setAttribute('aria-label', b.title);
    if (b.dataset.label !== txt) {
      b.dataset.label = txt;
      b.innerHTML = '';
      b.appendChild(el('span', 'ms-btn-ico', '🔔'));
      b.appendChild(el('span', 'ms-btn-txt', txt));
    }
    b.classList.toggle('is-on', on);
  }
  function saveSub() {
    var email = $('#msEmail').value.trim(), nick = $('#msNickInput').value.trim();
    var all = $('#msAll').checked ? '1' : '0', msg = $('#msMsg');
    msg.textContent = 'Отправка…';
    post({ action: 'subscribe', email: email, nick: nick, all: all, key: currentKey() }).then(function (r) {
      if (r.status !== 'success') { msg.textContent = '⚠ ' + (r.error || 'Неизвестный ответ сервера'); return; }
      if (!r.token) {
        msg.textContent = '⚠ Сервер ответил в старом формате: подписка НЕ сохранена. Переопубликуйте Apps Script новой версией.';
        return;
      }
      localStorage.setItem('msMail', email);
      localStorage.setItem('msNick', nick);
      localStorage.setItem('msAll', all);
      localStorage.setItem('msToken', r.token);
      try { sessionStorage.setItem('chat_user_pure_name', nick); } catch (e) {}
      paintSubBtn();
      msg.textContent = '✔ Сохранено. Ник в чате меняется на @' + nick + ', страница перезагрузится…';
      setTimeout(function () { location.reload(); }, 1300);
    }).catch(function (err) { msg.textContent = '⚠ ' + explain(err); });
  }
  function offSub() {
    var token = localStorage.getItem('msToken'), msg = $('#msMsg');
    var done = function () {
      localStorage.removeItem('msMail'); localStorage.removeItem('msToken');
      paintSubBtn(); msg.textContent = '✔ Уведомления отключены (ник в чате сохранён)';
    };
    if (token) post({ action: 'unsubscribe', token: token }).then(done).catch(done);
    else done();
  }
  function testMail() {
    var msg = $('#msMsg');
    var email = localStorage.getItem('msMail') || $('#msEmail').value.trim();
    if (!email) { msg.textContent = 'Сначала укажите email.'; return; }
    msg.textContent = 'Отправляю тестовое письмо на ' + email + '…';
    post({ action: 'testmail', email: email }).then(function (r) {
      msg.textContent = r.status === 'success'
        ? '✔ Письмо отправлено (остаток квоты: ' + r.quota + '). Проверьте входящие и «Спам».'
        : '⚠ ' + r.error;
    }).catch(function (err) { msg.textContent = '⚠ ' + explain(err); });
  }
  function diagnostics() {
    var box = $('#msDiag'), msg = $('#msMsg');
    box.hidden = false; box.textContent = 'Запрос диагностики…'; msg.textContent = '';
    getJson('?action=diag').then(function (r) {
      if (!r || !r.version) {
        box.textContent = '⚠ Сервер отвечает в СТАРОМ формате (нет поля version).\n'
          + 'Apps Script не переопубликован новой версией.\n'
          + 'Развернуть → Управление развёртываниями → ✏️ → Новая версия → Развернуть.';
        return;
      }
      var L = [];
      L.push('Версия сервера: ' + r.version);
      L.push('Первый лист (сообщения): ' + r.firstSheet);
      L.push('Лист Subscribers: ' + (r.subsSheet ? 'есть' : 'НЕТ — подписки не сохранялись'));
      L.push('Ключ: ' + r.keyInfo);
      L.push('Сейчас в сети: ' + r.online + ' (окно ' + r.ttl + ' с)');
      L.push('Экран: ' + window.innerWidth + '×' + window.innerHeight + (VV ? ' · видимо ' + Math.round(VV.width) + '×' + Math.round(VV.height) : ''));
      L.push('Квота писем: ' + (r.quota === -1
        ? 'не читается — нет разрешения на почту, запустите testMail() в редакторе'
        : r.quota + ' на сегодня'));
      L.push('Подписчиков: ' + (r.users ? r.users.length : 0));
      (r.users || []).forEach(function (u) {
        L.push('  @' + u.nick + ' [' + u.status + '] все сообщения: ' + (u.all ? 'да' : 'нет') + ' ' + u.email);
      });
      if (r.lastNotify) {
        L.push('');
        L.push('Последнее сообщение: ' + (r.lastNotify.time || ''));
        L.push('  от: ' + r.lastNotify.sender + ' | текст: ' + r.lastNotify.text);
        L.push('  упоминания: ' + JSON.stringify(r.lastNotify.mentions || []));
        L.push('  активных: ' + r.lastNotify.active + ', отправлено: ' + r.lastNotify.sent);
        (r.lastNotify.notes || []).forEach(function (n) { L.push('  → ' + n); });
        if (r.lastNotify.error) L.push('  ОШИБКА: ' + r.lastNotify.error);
      }
      if (r.log && r.log.length) {
        L.push('');
        L.push('Журнал отправок:');
        r.log.forEach(function (s) { L.push('  ' + s); });
      }
      box.textContent = L.join('\n');
    }).catch(function (err) { box.textContent = '⚠ ' + explain(err); });
  }

  /* ---------- 12. подсветка @упоминаний в ленте ---------- */
  function highlight(root) {
    if (!root) return;
    var re = /@([0-9A-Za-zА-Яа-яЁё_\-]{2,32})/g;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || n.nodeValue.indexOf('@') < 0) return NodeFilter.FILTER_REJECT;
        var p = n.parentNode;
        if (!p || p.nodeType !== 1) return NodeFilter.FILTER_REJECT;
        if (p.closest('#msOverlay,#msPanel,#msBar,#msSuggest,.ms-mention,.ms-toast,script,style,textarea,button,a'))
          return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var list = [], n;
    while ((n = walker.nextNode())) list.push(n);
    list.forEach(function (node) {
      var text = node.nodeValue, m, last = 0, frag = null;
      re.lastIndex = 0;
      while ((m = re.exec(text))) {
        if (m.index > 0 && !/[\s(«\[,.!?;:]/.test(text.charAt(m.index - 1))) continue;
        frag = frag || document.createDocumentFragment();
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        var s = el('span', 'ms-mention', '@' + m[1]);
        s.dataset.nick = m[1];
        frag.appendChild(s);
        last = m.index + m[0].length;
      }
      if (frag) {
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        node.parentNode.replaceChild(frag, node);
      }
    });
  }

  /* ---------- 13. ссылки отписки из писем ---------- */
  function handleActionLink() {
    var q = new URLSearchParams(location.search), a = q.get('a'), t = q.get('t');
    if (!a || !t) return;
    history.replaceState(null, '', location.pathname + location.hash);
    whenApi(function () {
      post({ action: a, token: t }).then(function (r) {
        toast(r.status === 'success'
          ? (a === 'unsubscribe' ? '✔ Вы отписались' : '✔ Подписка активна')
          : '⚠ ' + (r.error || 'Ссылка недействительна'));
        if (r.status === 'success' && a === 'unsubscribe') {
          localStorage.removeItem('msMail'); localStorage.removeItem('msToken'); paintSubBtn();
        }
      }).catch(function (err) { toast('⚠ ' + explain(err)); });
    });
  }

  /* ---------- 14. запуск ---------- */
  function init() {
    try {
      var saved = localStorage.getItem('msNick');
      var badge = document.getElementById('myBadge');
      var shown = badge ? (badge.textContent || '').trim() : '';
      if (saved && shown && shown !== '...' && shown !== saved && !sessionStorage.getItem('msNickSync')) {
        sessionStorage.setItem('msNickSync', '1');
        sessionStorage.setItem('chat_user_pure_name', saved);
        location.reload();
        return;
      }
      sessionStorage.removeItem('msNickSync');
    } catch (e) {}

    ensureMeta();
    injectCss();
    loadCache();
    buildPanel();
    buildToggle();
    buildSuggest();
    buildMail();
    buildFab();
    paintSubBtn();
    renderPanel();
    layoutPanel();
    bindViewport();

    try { PANEL_OPEN = localStorage.getItem('msPanel') === '1'; } catch (e) {}
    if (PANEL_OPEN && !isMobile()) setPanel(true);
    else { PANEL_OPEN = false; document.body.classList.remove('ms-panel-open'); }

    window.startSendTimer = function () {
      clearTimeout(RING.hold);
      if (RING.state === 'idle' || RING.state === 'ok' || RING.state === 'err') {
        RING.state = 'send';
        paintRing('send', 0, '↑', 'Отправка…');
        ringStart();
      }
    };

    var inp = $('#messageInput');
    if (inp) {
      inp.setAttribute('enterkeyhint', 'send');
      inp.addEventListener('input', suggestUpdate);
      inp.addEventListener('click', suggestUpdate);
      inp.addEventListener('focus', function () {
        setTimeout(function () { viewportSync(); toBottom(false); }, 320);
      });
      inp.addEventListener('keyup', function (e) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') suggestUpdate();
      });
      inp.addEventListener('keydown', function (e) {
        if (!SUG.open) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); suggestMove(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); suggestMove(-1); }
        else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); suggestAccept(SUG.index); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); suggestClose(); }
      }, true);
      inp.addEventListener('blur', function () { setTimeout(suggestClose, 180); setTimeout(viewportSync, 320); });
    }
    var form = $('#chatForm');
    if (form) form.addEventListener('submit', function () {
      setTimeout(suggestClose, 0);
      setTimeout(function () { viewportSync(); toBottom(false); }, 60);
    });

    document.addEventListener('mousedown', function (e) {
      if (SUG.open && !e.target.closest('#msSuggest') && e.target.id !== 'messageInput') suggestClose();
    });
    document.addEventListener('touchstart', function (e) {
      if (SUG.open && !e.target.closest('#msSuggest') && e.target.id !== 'messageInput') suggestClose();
    }, { passive: true });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeMail(); suggestClose(); if (PANEL_OPEN && isMobile()) setPanel(false); }
    });
    document.addEventListener('click', function (e) {
      var m = e.target.closest ? e.target.closest('.ms-mention') : null;
      if (!m) return;
      if (!confirm('Пригласить @' + m.dataset.nick + ' в чат по email?')) return;
      inviteNick(m.dataset.nick, null);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { viewportSync(); ping(false).catch(function () {}); }
    });

    var obs = new MutationObserver(function () {
      obs.disconnect();
      clearTimeout(OBS_TIMER);
      OBS_TIMER = setTimeout(function () {
        mountBar(); paintSubBtn(); highlight(document.body); paintFab(); viewportSync();
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      }, 220);
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });

    whenApi(function () {
      ping(true).catch(function (err) { toast('⚠ ' + explain(err)); });
      if (!PING_TIMER) PING_TIMER = setInterval(function () {
        if (document.visibilityState === 'visible') ping(false).catch(function () {});
      }, 25000);
      setTimeout(function () { viewportSync(); toBottom(false); }, 400);
    });
    if (!META_TIMER) META_TIMER = setInterval(function () { paintMeta(); paintFab(); }, 5000);

    handleActionLink();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
