/* notify.js — уведомления, @упоминания, панель "В сети/Участники",
   @-автокомплит и реальный индикатор синхронизации вместо таймера.
   Подключается в <head> ДО основного скрипта чата. index.html не трогается. */
(function () {
  'use strict';

  /* --- 0. подавляем фиксированный 6-секундный таймер чата (колбэк 'step') --- */
  var _raf = window.requestAnimationFrame || function (cb) { return setTimeout(function () { cb(Date.now()); }, 16); };
  window.requestAnimationFrame = function (cb) {
    try { if (typeof cb === 'function' && cb.name === 'step') return 0; } catch (e) {}
    return _raf.call(window, cb);
  };

  /* --- 0б. ник из регистрации подставляем чату до его старта --- */
  try {
    var savedNick = localStorage.getItem('msNick');
    if (savedNick) sessionStorage.setItem('chat_user_pure_name', savedNick);
  } catch (e) {}

  var API = '', CHAT_NAME = '';
  var roster = { online: [], registered: [] };   // кеш списка
  var rosterLoaded = false;
  var syncContainer = null, syncState = 'idle';

  /* --- 1. перехват адреса/имени/отправки --- */
  function grabUrl(u) {
    try {
      var s = String(typeof u === 'string' ? u : (u && u.url) || '');
      if (s.indexOf('script.google.') > -1 && s.indexOf('/exec') > -1) API = s.split('?')[0];
    } catch (e) {}
  }
  function field(b, name) {
    try {
      if (!b) return false;
      if (typeof FormData !== 'undefined' && b instanceof FormData) return b.has(name);
      if (b instanceof URLSearchParams) return b.has(name);
      if (typeof b === 'string') return new URLSearchParams(b).has(name);
    } catch (e) {}
    return false;
  }
  function nameOf(b) {
    try {
      if (typeof FormData !== 'undefined' && b instanceof FormData) return b.get('name');
      if (b instanceof URLSearchParams) return b.get('name');
      if (typeof b === 'string') return new URLSearchParams(b).get('name');
    } catch (e) {}
    return null;
  }
  var _fetch = window.fetch;
  if (_fetch) window.fetch = function (u, o) {
    grabUrl(u);
    var body = o && o.body;
    var n = nameOf(body); if (n) CHAT_NAME = String(n);
    var url = String(typeof u === 'string' ? u : (u && u.url) || '');
    var method = ((o && o.method) || 'GET').toUpperCase();
    var isSend = method === 'POST' && url.indexOf(API) === 0 && API !== '' && body && !field(body, 'action');
    if (isSend) syncStart();
    var p = _fetch.apply(this, arguments);
    if (isSend) {
      p.then(function (res) { if (res && res.ok) syncDone(); else syncFail(); },
             function () { syncFail(); });
    }
    return p;
  };
  var _open = XMLHttpRequest.prototype.open, _send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { grabUrl(u); return _open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) { var n = nameOf(b); if (n) CHAT_NAME = String(n); return _send.apply(this, arguments); };

  function detectApi() {
    if (API) return API;
    try {
      var es = performance.getEntriesByType('resource');
      for (var i = es.length - 1; i >= 0; i--) {
        var n = es[i].name || '';
        if (n.indexOf('script.google.') > -1 && n.indexOf('/exec') > -1) { API = n.split('?')[0]; break; }
      }
    } catch (e) {}
    return API;
  }

  /* --- 2. запросы --- */
  function $(s) { return document.querySelector(s); }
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
      m += ' — проверьте, что скрипт переопубликован новой версией и доступ «Все»';
    return m;
  }
  function post(p) {
    var url = detectApi();
    if (!url) return Promise.reject(new Error('Адрес канала не перехвачен'));
    var fd = new FormData();
    Object.keys(p).forEach(function (k) { fd.append(k, p[k]); });
    return fetch(url, { method: 'POST', body: fd }).then(parseReply);
  }
  function getJson(query) {
    var url = detectApi();
    if (!url) return Promise.reject(new Error('Адрес канала не перехвачен'));
    return fetch(url + query, { cache: 'no-store' }).then(parseReply);
  }
  function whenApi(cb, n) {
    n = n || 0;
    if (detectApi()) return cb();
    if (n < 60) setTimeout(function () { whenApi(cb, n + 1); }, 500);
  }
  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'ms-toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 5000);
  }
  function currentKey() {
    var h = (location.hash || '').replace(/\D/g, '');
    if (h.length >= 6) return h;
    try { var s = sessionStorage.getItem('chat_puzzle_digits') || ''; if (/^\d{6,20}$/.test(s)) return s; } catch (e) {}
    return detectApi().replace(/\D/g, '');
  }
  function myNick() { return localStorage.getItem('msNick') || CHAT_NAME || ''; }

  /* --- 3. roster (онлайн + зарегистрированные) --- */
  function loadRoster(silent) {
    if (!detectApi()) return;
    getJson('?action=roster').then(function (r) {
      if (!r || r.status !== 'success') return;
      roster.online = r.online || [];
      roster.registered = r.registered || [];
      rosterLoaded = true;
      renderRosterPanel();
      // обновим и кеш для модалки/автокомплита
      knownUsers = roster.registered.map(function (x) { return { nick: x.nick }; });
    }).catch(function (err) { if (!silent) toast('⚠ ' + explain(err)); });
  }

  /* --- 4. панель "В сети/Участники" справа --- */
  function buildRosterPanel() {
    var toggle = document.createElement('button');
    toggle.id = 'rosterToggle';
    toggle.type = 'button';
    toggle.className = 'ms-btn roster-toggle';
    toggle.title = 'В сети и участники';
    toggle.textContent = '👥';
    document.body.appendChild(toggle);

    var panel = document.createElement('div');
    panel.id = 'rosterPanel';
    panel.hidden = true;
    panel.innerHTML =
      '<div class="roster-head"><b>В сети и участники</b>' +
      '<button id="rosterRefresh" type="button" title="Обновить">⟳</button>' +
      '<button id="rosterClose" type="button" title="Скрыть">✕</button></div>' +
      '<div class="roster-legend">' +
      '<span><i class="dot on"></i> в сети</span>' +
      '<span><i class="tick"></i> зарегистрирован</span>' +
      '<span><i class="dot on"></i><i class="tick"></i> в сети и зарег.</span>' +
      '</div>' +
      '<div id="rosterList">Загрузка…</div>';
    document.body.appendChild(panel);

    toggle.onclick = function () {
      panel.hidden = !panel.hidden;
      if (!panel.hidden) { if (!rosterLoaded) loadRoster(); else renderRosterPanel(); }
    };
    document.getElementById('rosterClose').onclick = function () { panel.hidden = true; };
    document.getElementById('rosterRefresh').onclick = function () { loadRoster(); };
  }

  function renderRosterPanel() {
    var box = document.getElementById('rosterList');
    if (!box) return;
    var onlineSet = {}, regSet = {}, regAll = {};
    (roster.online || []).forEach(function (n) { onlineSet[n] = true; });
    (roster.registered || []).forEach(function (r) { regSet[r.nick] = true; regAll[r.nick] = r.all; });

    var all = {};
    Object.keys(onlineSet).forEach(function (n) { all[n] = true; });
    Object.keys(regSet).forEach(function (n) { all[n] = true; });
    var names = Object.keys(all);
    if (!names.length) { box.textContent = 'Пока никого нет.'; return; }

    // сортировка: онлайн+зарег, затем онлайн, затем только зарегистрированные; по алфавиту
    names.sort(function (a, b) {
      var sa = (onlineSet[a] && regSet[a]) ? 0 : (onlineSet[a] ? 1 : 2);
      var sb = (onlineSet[b] && regSet[b]) ? 0 : (onlineSet[b] ? 1 : 2);
      if (sa !== sb) return sa - sb;
      return a.localeCompare(b, 'ru');
    });

    box.innerHTML = '';
    names.forEach(function (n) {
      var row = document.createElement('div');
      row.className = 'roster-row';
      var dot = document.createElement('i');
      dot.className = 'dot' + (onlineSet[n] ? ' on' : '');
      var tick = document.createElement('i');
      tick.className = 'tick' + (regSet[n] ? '' : ' hide');
      var label = document.createElement('span');
      label.className = 'roster-name';
      label.textContent = n;
      if (regSet[n]) label.title = '@' + n + (regAll[n] ? ' — все сообщения' : '');
      row.appendChild(dot); row.appendChild(tick); row.appendChild(label);
      box.appendChild(row);
    });
  }

  /* --- 5. индикатор синхронизации вместо таймера --- */
  function initSyncIndicator() {
    var c = document.getElementById('sendTimerContainer');
    if (!c) return;
    syncContainer = c;
    var tc = document.getElementById('timerCircle'); if (tc) tc.style.display = 'none';
    var tt = document.getElementById('timerText'); if (tt) tt.style.display = 'none';
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 36 36');
    svg.setAttribute('width', '36'); svg.setAttribute('height', '36');
    svg.innerHTML = '<circle cx="18" cy="18" r="16" fill="none" stroke="#82061a" stroke-width="3.5" ' +
                    'stroke-dasharray="60 40" stroke-linecap="round" class="sync-arc"></circle>';
    var check = document.createElement('div');
    check.id = 'syncCheck'; check.textContent = '✓'; check.style.display = 'none';
    c.appendChild(svg); c.appendChild(check);
  }
  function syncStart() {
    if (!syncContainer) return;
    syncState = 'sync';
    syncContainer.classList.add('visible');
    var check = document.getElementById('syncCheck'); if (check) check.style.display = 'none';
    var arc = syncContainer.querySelector('.sync-arc'); if (arc) arc.style.opacity = '1';
  }
  function syncDone() {
    if (!syncContainer) return;
    syncState = 'done';
    var check = document.getElementById('syncCheck'); if (check) check.style.display = 'block';
    var arc = syncContainer.querySelector('.sync-arc'); if (arc) arc.style.opacity = '0';
    setTimeout(function () {
      syncContainer.classList.remove('visible');
      if (check) check.style.display = 'none';
      if (arc) arc.style.opacity = '1';
      syncState = 'idle';
    }, 650);
  }
  function syncFail() {
    if (!syncContainer) return;
    syncState = 'fail';
    syncContainer.classList.remove('visible');
    toast('⚠ Не удалось синхронизировать с таблицей');
    syncState = 'idle';
  }

  /* --- 6. @-автокомплит --- */
  var suggestBox = null;
  function buildSuggest() {
    suggestBox = document.createElement('div');
    suggestBox.id = 'suggestBox';
    suggestBox.className = 'suggest-box';
    suggestBox.hidden = true;
    document.body.appendChild(suggestBox);

    var input = document.getElementById('messageInput');
    if (!input) return;

    input.addEventListener('input', function () { updateSuggest(input); });
    input.addEventListener('keydown', function (e) {
      if (!suggestBox || suggestBox.hidden) return;
      var items = suggestBox.querySelectorAll('.suggest-item');
      if (!items.length) return;
      var idx = suggestBox._idx || 0;
      if (e.key === 'ArrowDown') { e.preventDefault(); idx = (idx + 1) % items.length; }
      else if (e.key === 'ArrowUp') { e.preventDefault(); idx = (idx - 1 + items.length) % items.length; }
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applySuggest(input, items[idx].dataset.nick); return; }
      else if (e.key === 'Escape') { suggestBox.hidden = true; return; }
      else return;
      suggestBox._idx = idx;
      Array.prototype.forEach.call(items, function (it, i) { it.classList.toggle('sel', i === idx); });
    });
    document.addEventListener('click', function (e) {
      if (suggestBox && !suggestBox.hidden && !suggestBox.contains(e.target)) suggestBox.hidden = true;
    });
  }
  function updateSuggest(input) {
    if (!suggestBox) return;
    var pos = input.selectionStart || input.value.length;
    var m = input.value.slice(0, pos).match(/@([0-9A-Za-zА-Яа-яЁё_\-]{0,32})$/);
    if (!m) { suggestBox.hidden = true; return; }
    if (!rosterLoaded) loadRoster(true);  // подтянем кеш, если ещё нет
    var q = m[1].toLowerCase();
    var hits = (roster.registered || [])
      .map(function (x) { return x.nick; })
      .filter(function (n) { return n.toLowerCase().indexOf(q) === 0 && n.toLowerCase() !== myNick().toLowerCase(); })
      .slice(0, 6);
    if (!hits.length) { suggestBox.hidden = true; return; }
    suggestBox.innerHTML = '';
    suggestBox._idx = 0;
    hits.forEach(function (n, i) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'suggest-item' + (i === 0 ? ' sel' : '');
      b.textContent = '@' + n; b.dataset.nick = n;
      b.addEventListener('mousedown', function (e) { e.preventDefault(); applySuggest(input, n); });
      suggestBox.appendChild(b);
    });
    var r = input.getBoundingClientRect();
    suggestBox.style.left = r.left + 'px';
    suggestBox.style.bottom = (window.innerHeight - r.top + 8) + 'px';
    suggestBox.hidden = false;
  }
  function applySuggest(input, nick) {
    var pos = input.selectionStart || input.value.length;
    var v = input.value;
    var m = v.slice(0, pos).match(/@([0-9A-Za-zА-Яа-яЁё_\-]{0,32})$/);
    var len = m ? m[0].length : 0;
    input.value = v.slice(0, pos - len) + '@' + nick + ' ' + v.slice(pos);
    suggestBox.hidden = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  }

  /* --- 7. модалка подписки (сохранена) --- */
  var knownUsers = [];
  function buildModal() {
    var bar = document.createElement('span');
    bar.id = 'msBar';
    bar.innerHTML = '<button id="msSubBtn" class="ms-btn" type="button" disabled>🔔 Уведомлять меня на email</button>' +
                    '<button id="msUsersBtn" class="ms-btn" type="button" disabled>👥 Участники</button>';
    document.body.appendChild(bar);

    var ov = document.createElement('div');
    ov.id = 'msOverlay'; ov.hidden = true;
    ov.innerHTML =
      '<div id="msBox">' +
        '<div id="msSub">' +
          '<h3>Уведомления на email</h3>' +
          '<label>Email<input id="msEmail" type="email" placeholder="you@mail.ru"></label>' +
          '<label>Ник для @упоминаний<input id="msNick" type="text" placeholder="например, ivan"></label>' +
          '<label class="ms-chk"><input id="msAll" type="checkbox"> уведомлять обо всех новых сообщениях</label>' +
          '<p class="ms-hint">Подписка включается сразу. После сохранения ник в чате станет таким же, страница перезагрузится.</p>' +
          '<div class="ms-row"><button id="msSave" type="button">Подписаться</button>' +
          '<button id="msTest" type="button" class="ms-gray">Тест письма</button>' +
          '<button id="msDiagBtn" type="button" class="ms-gray">Диагностика</button>' +
          '<button id="msOff" type="button" class="ms-gray">Отключить</button>' +
          '<button class="ms-gray ms-close" type="button">Закрыть</button></div>' +
          '<div id="msMsg"></div><div id="msDiag" hidden></div>' +
        '</div>' +
        '<div id="msUsers" hidden><h3>Зарегистрированные участники</h3><div id="msList">Загрузка…</div>' +
          '<div class="ms-row"><button class="ms-gray ms-close" type="button">Закрыть</button></div></div>' +
      '</div>';
    document.body.appendChild(ov);

    $('#msSubBtn').onclick = function () { open('sub'); };
    $('#msUsersBtn').onclick = function () { open('users'); };
    ov.onclick = function (e) { if (e.target === ov) ov.hidden = true; };
    ov.querySelectorAll('.ms-close').forEach(function (b) { b.onclick = function () { ov.hidden = true; }; });
    $('#msSave').onclick = save;
    $('#msOff').onclick = off;
    $('#msTest').onclick = testMail;
    $('#msDiagBtn').onclick = diagnostics;
  }
  function open(tab) {
    $('#msOverlay').hidden = false;
    $('#msSub').hidden = tab !== 'sub';
    $('#msUsers').hidden = tab !== 'users';
    if (tab === 'sub') {
      $('#msEmail').value = localStorage.getItem('msMail') || '';
      $('#msNick').value = myNick();
      $('#msAll').checked = localStorage.getItem('msAll') === '1';
      $('#msMsg').textContent = '';
      $('#msDiag').hidden = true;
    } else loadUsers();
  }
  function save() {
    var email = $('#msEmail').value.trim(), nick = $('#msNick').value.trim();
    var all = $('#msAll').checked ? '1' : '0', msg = $('#msMsg');
    msg.textContent = 'Отправка…';
    post({ action: 'subscribe', email: email, nick: nick, all: all, key: currentKey() })
      .then(function (r) {
        if (r.status !== 'success') { msg.textContent = '⚠ ' + (r.error || 'Неизвестный ответ'); return; }
        if (!r.token) { msg.textContent = '⚠ Сервер в старом формате: подписка НЕ сохранена. Переопубликуйте скрипт.'; return; }
        localStorage.setItem('msMail', email);
        localStorage.setItem('msNick', nick);
        localStorage.setItem('msAll', all);
        localStorage.setItem('msToken', r.token);
        try { sessionStorage.setItem('chat_user_pure_name', nick); } catch (e) {}
        refresh();
        msg.textContent = '✔ Сохранено. Ник в чате меняется на @' + nick + ', перезагрузка…';
        setTimeout(function () { location.reload(); }, 1300);
      })
      .catch(function (err) { msg.textContent = '⚠ ' + explain(err); });
  }
  function off() {
    var token = localStorage.getItem('msToken'), msg = $('#msMsg');
    var done = function () {
      localStorage.removeItem('msMail'); localStorage.removeItem('msToken');
      refresh(); msg.textContent = '✔ Уведомления отключены (ник сохранён)';
    };
    if (token) post({ action: 'unsubscribe', token: token }).then(done).catch(done);
    else done();
  }
  function testMail() {
    var msg = $('#msMsg');
    var email = localStorage.getItem('msMail') || $('#msEmail').value.trim();
    if (!email) { msg.textContent = 'Сначала укажите email.'; return; }
    msg.textContent = 'Отправляю тест на ' + email + '…';
    post({ action: 'testmail', email: email })
      .then(function (r) {
        msg.textContent = r.status === 'success'
          ? '✔ Отправлено (квота: ' + r.quota + '). Проверьте входящие и спам.'
          : '⚠ ' + r.error;
      })
      .catch(function (err) { msg.textContent = '⚠ ' + explain(err); });
  }
  function diagnostics() {
    var box = $('#msDiag'), msg = $('#msMsg');
    box.hidden = false; box.textContent = 'Запрос диагностики…'; msg.textContent = '';
    getJson('?action=diag').then(function (r) {
      if (!r || !r.version) {
        box.textContent = '⚠ Сервер в СТАРОМ формате (нет version). Переопубликуйте скрипт новой версией.';
        return;
      }
      var L = [];
      L.push('Версия сервера: ' + r.version);
      L.push('Первый лист: ' + r.firstSheet);
      L.push('Лист Subscribers: ' + (r.subsSheet ? 'есть' : 'НЕТ'));
      L.push('Ключ: ' + r.keyInfo);
      L.push('Квота писем: ' + (r.quota === -1 ? 'нет разрешения на почту (запустите testMail())' : r.quota));
      L.push('Подписчиков: ' + (r.users ? r.users.length : 0));
      (r.users || []).forEach(function (u) {
        L.push('  @' + u.nick + ' [' + u.status + '] все: ' + (u.all ? 'да' : 'нет') + ' ' + u.email);
      });
      if (r.lastNotify) {
        L.push('');
        L.push('Последнее сообщение: ' + (r.lastNotify.time || ''));
        L.push('  от: ' + r.lastNotify.sender + ' | текст: ' + r.lastNotify.text);
        L.push('  упоминания: ' + JSON.stringify(r.lastNotify.mentions || []));
        L.push('  подписчиков: ' + r.lastNotify.active + ', отправлено: ' + r.lastNotify.sent);
        (r.lastNotify.notes || []).forEach(function (n) { L.push('  → ' + n); });
        if (r.lastNotify.error) L.push('  ОШИБКА: ' + r.lastNotify.error);
      } else L.push('', 'Сообщений через новый код ещё не было.');
      if (r.log && r.log.length) { L.push('', 'Журнал отправок:'); r.log.forEach(function (s) { L.push('  ' + s); }); }
      box.textContent = L.join('\n');
    }).catch(function (err) { box.textContent = '⚠ ' + explain(err); });
  }
  function loadUsers() {
    var box = $('#msList');
    box.textContent = 'Загрузка…';
    getJson('?action=users').then(function (r) {
      if (!r.users) { box.textContent = '⚠ Сервер в старом формате — переопубликуйте скрипт.'; return; }
      if (!r.users.length) { box.textContent = 'Пока никто не зарегистрирован.'; return; }
      box.innerHTML = '';
      r.users.forEach(function (u) {
        var row = document.createElement('div'); row.className = 'ms-u';
        var nm = document.createElement('b'); nm.textContent = '@' + u.nick;
        var ml = document.createElement('small'); ml.textContent = u.email || '';
        var at = document.createElement('button'); at.textContent = '@ упомянуть';
        at.onclick = function () {
          var inp = document.getElementById('messageInput');
          if (inp) { inp.value = (inp.value ? inp.value.replace(/\s*$/, ' ') : '') + '@' + u.nick + ' '; inp.dispatchEvent(new Event('input', { bubbles: true })); }
          $('#msOverlay').hidden = true;
        };
        row.appendChild(nm); row.appendChild(ml); row.appendChild(at);
        box.appendChild(row);
      });
    }).catch(function (err) { box.textContent = '⚠ ' + explain(err); });
  }

  /* --- 8. подсветка @упоминаний в ленте --- */
  function highlight(root) {
    if (!root) return;
    var re = /@([0-9A-Za-zА-Яа-яЁё_\-]{2,32})/g;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || n.nodeValue.indexOf('@') < 0) return NodeFilter.FILTER_REJECT;
        var p = n.parentNode;
        if (!p || p.nodeType !== 1) return NodeFilter.FILTER_REJECT;
        if (p.closest('#msOverlay,#msBar,#rosterPanel,.ms-mention,.ms-toast,#suggestBox,script,style,textarea,button,a'))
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
        var s = document.createElement('span');
        s.className = 'ms-mention'; s.dataset.nick = m[1]; s.textContent = '@' + m[1];
        frag.appendChild(s);
        last = m.index + m[0].length;
      }
      if (frag) {
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        node.parentNode.replaceChild(frag, node);
      }
    });
  }

  /* --- 9. ссылки отписки из писем --- */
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
          localStorage.removeItem('msMail'); localStorage.removeItem('msToken'); refresh();
        }
      }).catch(function (err) { toast('⚠ ' + explain(err)); });
    });
  }

  /* --- 10. служебное монтирование и состояние кнопок --- */
  function mountButtons() {
    var bar = $('#msBar');
    if (!bar) return;
    var logout = [].slice.call(document.querySelectorAll('button')).filter(function (b) {
      return /выйти/i.test(b.textContent || '') && !b.closest('#msOverlay');
    })[0];
    if (logout && logout.parentNode && bar.nextSibling !== logout) {
      bar.classList.remove('ms-fixed');
      logout.parentNode.insertBefore(bar, logout);
    } else if (!logout && !bar.classList.contains('ms-fixed')) {
      bar.classList.add('ms-fixed');
    }
  }
  function refresh() {
    var b = $('#msSubBtn'), u = $('#msUsersBtn');
    if (!b || !u) return;
    var ready = !!detectApi();
    b.disabled = u.disabled = !ready;
    b.textContent = localStorage.getItem('msMail') ? '🔔 Уведомления: @' + myNick() : '🔔 Уведомлять меня на email';
    b.title = u.title = ready ? '' : 'Сначала войдите в чат по ключу';
  }

  /* --- 11. стили --- */
  function injectStyles() {
    var st = document.createElement('style');
    st.textContent =
      /* кнопки и модалка */
      '.ms-btn{margin:0 4px;padding:6px 12px;border:0;border-radius:6px;background:#2b6cb0;color:#fff;cursor:pointer;font-size:13px}' +
      '.ms-btn[disabled]{opacity:.45;cursor:not-allowed}' +
      '#msBar.ms-fixed{position:fixed;top:10px;right:10px;z-index:9998;display:flex;gap:6px}' +
      '#msOverlay{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:9999}' +
      '#msOverlay[hidden]{display:none}' +
      '#msBox{background:#fff;color:#222;padding:22px;border-radius:12px;max-width:470px;width:92%;font:14px/1.5 Arial,sans-serif;max-height:85vh;overflow:auto}' +
      '#msBox h3{margin:0 0 14px}' +
      '#msBox label{display:block;margin-bottom:12px}' +
      '#msBox input[type=email],#msBox input[type=text]{width:100%;padding:8px;margin-top:4px;box-sizing:border-box;border:1px solid #ccc;border-radius:6px}' +
      '.ms-chk{display:flex!important;gap:8px;align-items:center}' +
      '.ms-hint{color:#888;font-size:12px;margin:6px 0}' +
      '.ms-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}' +
      '.ms-row button{padding:8px 14px;border:0;border-radius:6px;background:#2b6cb0;color:#fff;cursor:pointer;font-size:13px}' +
      '.ms-row button.ms-gray{background:#e2e8f0;color:#222}' +
      '#msMsg{margin-top:10px;font-size:13px;word-break:break-word}' +
      '#msDiag{margin-top:12px;font:12px/1.45 ui-monospace,Consolas,monospace;white-space:pre-wrap;background:#f4f4f5;border-radius:8px;padding:10px;max-height:280px;overflow:auto}' +
      '#msDiag[hidden]{display:none}' +
      '.ms-u{display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #eee}' +
      '.ms-u b{flex:1}.ms-u small{color:#999}' +
      '.ms-u button{padding:5px 10px;border:0;border-radius:6px;background:#e2e8f0;color:#222;cursor:pointer;font-size:12px}' +
      '.ms-mention{color:#2b6cb0;font-weight:600;cursor:pointer}' +
      '.ms-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#222;color:#fff;padding:12px 18px;border-radius:8px;z-index:10000;font:14px Arial;max-width:90%;text-align:center}' +
      /* панель справа */
      '.roster-toggle{position:fixed;top:10px;right:10px;z-index:9998;font-size:16px}' +
      '#msBar{position:fixed;top:10px;right:56px;z-index:9998}' +
      '#rosterPanel{position:fixed;top:0;right:0;bottom:0;width:280px;background:#1f2026;color:#f8fafc;border-left:1px solid #2d2e35;z-index:9999;display:flex;flex-direction:column;padding:14px;box-shadow:-8px 0 20px rgba(0,0,0,.35)}' +
      '#rosterPanel[hidden]{display:none}' +
      '.roster-head{display:flex;align-items:center;gap:8px;margin-bottom:10px}' +
      '.roster-head b{flex:1;font-size:14px}' +
      '.roster-head button{background:#2d2e35;color:#fff;border:0;border-radius:6px;padding:4px 8px;cursor:pointer}' +
      '.roster-legend{font-size:11px;color:#a1a1aa;display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px}' +
      '.roster-legend span{display:inline-flex;align-items:center;gap:4px}' +
      '#rosterList{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:6px}' +
      '.roster-row{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;background:#23242b}' +
      '.roster-name{flex:1;font-size:14px}' +
      '.dot{width:10px;height:10px;border-radius:50%;background:#4b5563;display:inline-block;flex:none}' +
      '.dot.on{background:#22c55e;box-shadow:0 0 6px rgba(34,197,94,.8)}' +
      '.tick{width:14px;height:14px;border-radius:4px;background:#2b6cb0;color:#fff;font-size:10px;display:inline-flex;align-items:center;justify-content:center;flex:none}' +
      '.tick::after{content:"✓"}' +
      '.tick.hide{visibility:hidden}' +
      /* автокомплит */
      '.suggest-box{position:fixed;background:#1f2026;border:1px solid #2d2e35;border-radius:8px;padding:4px;z-index:10000;display:flex;flex-direction:column;gap:2px;box-shadow:0 8px 20px rgba(0,0,0,.5)}' +
      '.suggest-box[hidden]{display:none}' +
      '.suggest-item{background:transparent;border:none;color:#f8fafc;text-align:left;padding:6px 12px;border-radius:6px;cursor:pointer;font-size:14px}' +
      '.suggest-item:hover,.suggest-item.sel{background:#82061a}' +
      /* индикатор синхронизации */
      '.sync-arc{transition:opacity .2s;transform-origin:center;animation:ms-spin 1s linear infinite}' +
      '@keyframes ms-spin{to{transform:rotate(360deg)}}' +
      '#syncCheck{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#22c55e;font-weight:700;font-size:16px}';
    document.head.appendChild(st);
  }

  /* --- 12. init --- */
  function init() {
    /* если чат уже стартовал со случайным ником — разово перезапускаем под сохранённый */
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

    injectStyles();
    buildModal();
    buildRosterPanel();
    buildSuggest();
    initSyncIndicator();
    mountButtons();
    refresh();
    handleActionLink();

    /* предзагрузка списка сразу после активации канала */
    whenApi(function () { loadRoster(true); refresh(); });

    /* лёгкий наблюдатель: монтирование кнопок, подсветка упоминаний */
    var timer = null;
    var obs = new MutationObserver(function () {
      obs.disconnect();
      clearTimeout(timer);
      timer = setTimeout(function () {
        mountButtons(); refresh(); highlight(document.body);
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      }, 200);
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });

    document.addEventListener('click', function (e) {
      var m = e.target.closest && e.target.closest('.ms-mention');
      if (!m) return;
      if (!confirm('Пригласить @' + m.dataset.nick + ' в чат по email?')) return;
      post({ action: 'invite', to: m.dataset.nick, from: myNick() || 'Гость' })
        .then(function (r) { toast(r.status === 'success' ? '✔ Приглашение отправлено' : '⚠ ' + r.error); })
        .catch(function (err) { toast('⚠ ' + explain(err)); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
