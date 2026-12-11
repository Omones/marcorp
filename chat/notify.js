/* notify.js — email-уведомления, @упоминания и синхронизация ника.
   Ни ключа, ни ссылки на Google-таблицу здесь нет:
   адрес веб-приложения перехватывается у самого чата после входа.
   Подключается в <head> ДО основного скрипта чата. */
(function () {
  'use strict';

  /* --- 0. ник из регистрации подставляем чату ДО его запуска --- */
  try {
    var savedNick = localStorage.getItem('msNick');
    if (savedNick) sessionStorage.setItem('chat_user_pure_name', savedNick);
  } catch (e) {}

  var API = '', CHAT_NAME = '';

  /* --- 1. перехват адреса и имени --- */
  function grabUrl(u) {
    try {
      var s = String(typeof u === 'string' ? u : (u && u.url) || '');
      if (s.indexOf('script.google.') > -1 && s.indexOf('/exec') > -1) API = s.split('?')[0];
    } catch (e) {}
  }
  function grabBody(b) {
    try {
      var n = null;
      if (typeof b === 'string') n = new URLSearchParams(b).get('name');
      else if (b instanceof URLSearchParams) n = b.get('name');
      else if (typeof FormData !== 'undefined' && b instanceof FormData) n = b.get('name');
      if (n) CHAT_NAME = String(n);
    } catch (e) {}
  }
  var _fetch = window.fetch;
  if (_fetch) window.fetch = function (u, o) { grabUrl(u); if (o) grabBody(o.body); return _fetch.apply(this, arguments); };
  var _open = XMLHttpRequest.prototype.open, _send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { grabUrl(u); return _open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) { grabBody(b); return _send.apply(this, arguments); };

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
    try {
      var s = sessionStorage.getItem('chat_puzzle_digits') || '';
      if (/^\d{6,20}$/.test(s)) return s;
    } catch (e) {}
    return detectApi().replace(/\D/g, '');
  }
  function myNick() { return localStorage.getItem('msNick') || CHAT_NAME || ''; }

  /* --- 3. интерфейс --- */
  function init() {
    /* если чат успел стартовать со случайным ником — один раз перезапускаем */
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

    var st = document.createElement('style');
    st.textContent =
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
      '#msDiag{margin-top:12px;font:12px/1.45 ui-monospace,Consolas,monospace;white-space:pre-wrap;background:#f4f4f5;' +
      'border-radius:8px;padding:10px;max-height:280px;overflow:auto}' +
      '#msDiag[hidden]{display:none}' +
      '.ms-u{display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #eee}' +
      '.ms-u b{flex:1}.ms-u small{color:#999}' +
      '.ms-u button{padding:5px 10px;border:0;border-radius:6px;background:#e2e8f0;color:#222;cursor:pointer;font-size:12px}' +
      '.ms-mention{color:#2b6cb0;font-weight:600;cursor:pointer}' +
      '.ms-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#222;color:#fff;' +
      'padding:12px 18px;border-radius:8px;z-index:10000;font:14px Arial;max-width:90%;text-align:center}';
    document.head.appendChild(st);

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
          '<p class="ms-hint">Подписка включается сразу. После сохранения ваш ник в чате станет таким же, ' +
          'как здесь, и страница перезагрузится. Упоминания через @ник приходят всегда.</p>' +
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

    $('#msSubBtn').onclick   = function () { open('sub'); };
    $('#msUsersBtn').onclick = function () { open('users'); };
    ov.onclick = function (e) { if (e.target === ov) ov.hidden = true; };
    ov.querySelectorAll('.ms-close').forEach(function (b) { b.onclick = function () { ov.hidden = true; }; });
    $('#msSave').onclick    = save;
    $('#msOff').onclick     = off;
    $('#msTest').onclick    = testMail;
    $('#msDiagBtn').onclick = diagnostics;

    document.addEventListener('click', function (e) {
      var m = e.target.closest && e.target.closest('.ms-mention');
      if (!m) return;
      if (!confirm('Пригласить @' + m.dataset.nick + ' в чат по email?')) return;
      post({ action: 'invite', to: m.dataset.nick, from: myNick() || 'Гость' })
        .then(function (r) { toast(r.status === 'success' ? '✔ Приглашение отправлено' : '⚠ ' + r.error); })
        .catch(function (err) { toast('⚠ ' + explain(err)); });
    });

    mount(); refresh(); handleActionLink();

    var timer = null;
    var obs = new MutationObserver(function () {
      obs.disconnect();
      clearTimeout(timer);
      timer = setTimeout(function () {
        mount(); refresh(); highlight(document.body);
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      }, 200);
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function mount() {
    var bar = $('#msBar'), ov = $('#msOverlay');
    if (ov && !document.body.contains(ov)) document.body.appendChild(ov);
    if (!bar) return;
    if (!document.body.contains(bar)) document.body.appendChild(bar);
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
  function open(tab) {
    $('#msOverlay').hidden = false;
    $('#msSub').hidden   = tab !== 'sub';
    $('#msUsers').hidden = tab !== 'users';
    if (tab === 'sub') {
      $('#msEmail').value = localStorage.getItem('msMail') || '';
      $('#msNick').value  = myNick();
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
        if (r.status !== 'success') { msg.textContent = '⚠ ' + (r.error || 'Неизвестный ответ сервера'); return; }
        if (!r.token) {
          msg.textContent = '⚠ Сервер ответил в старом формате: подписка НЕ сохранена. '
                          + 'Переопубликуйте Apps Script новой версией.';
          return;
        }
        localStorage.setItem('msMail', email);
        localStorage.setItem('msNick', nick);
        localStorage.setItem('msAll', all);
        localStorage.setItem('msToken', r.token);
        try { sessionStorage.setItem('chat_user_pure_name', nick); } catch (e) {}
        refresh();
        msg.textContent = '✔ Сохранено. Ник в чате меняется на @' + nick + ', страница перезагрузится…';
        setTimeout(function () { location.reload(); }, 1300);
      })
      .catch(function (err) { msg.textContent = '⚠ ' + explain(err); console.error('subscribe:', err); });
  }

  function off() {
    var token = localStorage.getItem('msToken'), msg = $('#msMsg');
    var done = function () {
      localStorage.removeItem('msMail'); localStorage.removeItem('msToken');
      refresh(); msg.textContent = '✔ Уведомления отключены (ник в чате сохранён)';
    };
    if (token) post({ action: 'unsubscribe', token: token }).then(done).catch(done);
    else done();
  }

  function testMail() {
    var msg = $('#msMsg');
    var email = localStorage.getItem('msMail') || $('#msEmail').value.trim();
    if (!email) { msg.textContent = 'Сначала укажите email.'; return; }
    msg.textContent = 'Отправляю тестовое письмо на ' + email + '…';
    post({ action: 'testmail', email: email })
      .then(function (r) {
        msg.textContent = r.status === 'success'
          ? '✔ Письмо отправлено (остаток квоты: ' + r.quota + '). Проверьте входящие и папку «Спам».'
          : '⚠ ' + r.error;
      })
      .catch(function (err) { msg.textContent = '⚠ ' + explain(err); });
  }

  function diagnostics() {
    var box = $('#msDiag'), msg = $('#msMsg');
    box.hidden = false; box.textContent = 'Запрос диагностики…'; msg.textContent = '';
    getJson('?action=diag').then(function (r) {
      if (!r || !r.version) {
        box.textContent = '⚠ Сервер отвечает в СТАРОМ формате (нет поля version).\n'
                        + 'Значит Apps Script не переопубликован новой версией.\n'
                        + 'Развернуть → Управление развёртываниями → ✏️ → Новая версия → Развернуть.';
        return;
      }
      var L = [];
      L.push('Версия сервера: ' + r.version);
      L.push('Первый лист (сообщения): ' + r.firstSheet);
      L.push('Лист Subscribers: ' + (r.subsSheet ? 'есть' : 'НЕТ — подписки не сохранялись'));
      L.push('Ключ: ' + r.keyInfo);
      L.push('Квота писем: ' + (r.quota === -1
        ? 'не читается — нет разрешения на почту, запустите testMail() в редакторе'
        : r.quota + ' писем на сегодня'));
      L.push('Подписчиков: ' + (r.users ? r.users.length : 0));
      (r.users || []).forEach(function (u) {
        L.push('  @' + u.nick + ' [' + u.status + '] все сообщения: ' + (u.all ? 'да' : 'нет') + ' ' + u.email);
      });
      if (r.lastNotify) {
        L.push('');
        L.push('Последнее сообщение: ' + (r.lastNotify.time || ''));
        L.push('  от: ' + r.lastNotify.sender + ' | текст: ' + r.lastNotify.text);
        L.push('  упоминания: ' + JSON.stringify(r.lastNotify.mentions || []));
        L.push('  активных подписчиков: ' + r.lastNotify.active + ', отправлено: ' + r.lastNotify.sent);
        (r.lastNotify.notes || []).forEach(function (n) { L.push('  → ' + n); });
        if (r.lastNotify.error) L.push('  ОШИБКА: ' + r.lastNotify.error);
      } else {
        L.push('');
        L.push('Сообщений через новый код ещё не проходило.');
      }
      if (r.log && r.log.length) {
        L.push('');
        L.push('Журнал отправок:');
        r.log.forEach(function (s) { L.push('  ' + s); });
      }
      box.textContent = L.join('\n');
    }).catch(function (err) { box.textContent = '⚠ ' + explain(err); });
  }

  function loadUsers() {
    var box = $('#msList');
    box.textContent = 'Загрузка…';
    getJson('?action=users').then(function (r) {
      if (!r.users) {
        box.textContent = '⚠ Сервер отвечает в старом формате — переопубликуйте скрипт новой версией.';
        return;
      }
      if (!r.users.length) { box.textContent = 'Пока никто не зарегистрирован.'; return; }
      box.innerHTML = '';
      r.users.forEach(function (u) {
        var row = document.createElement('div'); row.className = 'ms-u';
        var name = document.createElement('b'); name.textContent = '@' + u.nick;
        var mail = document.createElement('small'); mail.textContent = u.email || '';
        var at = document.createElement('button'); at.textContent = '@ упомянуть';
        at.onclick = function () { insertMention(u.nick); $('#msOverlay').hidden = true; };
        var inv = document.createElement('button'); inv.textContent = 'Пригласить';
        inv.onclick = function () {
          inv.disabled = true; inv.textContent = '…';
          post({ action: 'invite', to: u.nick, from: myNick() || 'Гость' }).then(function (res) {
            inv.textContent = res.status === 'success' ? '✔' : '⚠';
            if (res.error) toast(res.error);
          }).catch(function (err) { inv.textContent = '⚠'; toast(explain(err)); });
        };
        row.appendChild(name); row.appendChild(mail); row.appendChild(at); row.appendChild(inv);
        box.appendChild(row);
      });
    }).catch(function (err) { box.textContent = '⚠ ' + explain(err); });
  }

  function msgInput() {
    var send = [].slice.call(document.querySelectorAll('button')).filter(function (b) {
      return /отправить/i.test(b.textContent || '');
    })[0];
    var box = send;
    for (var i = 0; i < 4 && box; i++) {
      box = box.parentNode;
      var f = box && box.querySelector && box.querySelector('textarea, input[type=text], [contenteditable="true"]');
      if (f) return f;
    }
    var all = [].slice.call(document.querySelectorAll('textarea, input[type=text], [contenteditable="true"]'))
      .filter(function (e) { return !e.closest('#msOverlay') && e.offsetParent !== null; });
    return all[all.length - 1] || null;
  }
  function insertMention(nk) {
    var inp = msgInput();
    if (!inp) { prompt('Скопируйте упоминание:', '@' + nk); return; }
    if (inp.isContentEditable) inp.textContent += '@' + nk + ' ';
    else inp.value = (inp.value ? inp.value.replace(/\s*$/, ' ') : '') + '@' + nk + ' ';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.focus();
  }

  /* --- 4. подсветка @упоминаний в ленте --- */
  function highlight(root) {
    if (!root) return;
    var re = /@([0-9A-Za-zА-Яа-яЁё_\-]{2,32})/g;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || n.nodeValue.indexOf('@') < 0) return NodeFilter.FILTER_REJECT;
        var p = n.parentNode;
        if (!p || p.nodeType !== 1) return NodeFilter.FILTER_REJECT;
        if (p.closest('#msOverlay,#msBar,.ms-mention,.ms-toast,script,style,textarea,button,a'))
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

  /* --- 5. ссылки отписки из писем --- */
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

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
