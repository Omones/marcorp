const DEPLOYMENT_URL = 'https://script.google.com/macros/s/AKfycbxGpVq2N-vU4SPwXtJRPrC174780v6YgE5TI2ceP8IFaouenKKSEiUT6JlAU9s3pmhhEA/exec';
const AUTH_TOKEN = 'MarcorpSecureKey2026';
const STORAGE_KEY = 'planer_spreadsheet_id';

let SPREADSHEET_ID = localStorage.getItem(STORAGE_KEY) || '';
let currentTasks = [];
let archivedTasks = [];
let activeTab = 'active';
let activeTaskId = null;
let playedDeadlines = new Set();
let periods = [];

const PALETTE_COLORS = [
    '#1e1f25', '#b90f2d', '#1f7246', '#0f6cb9', '#8a6a00',
    '#7c0fb9', '#b9570f', '#0b6e6a', '#2e7d0e', '#444854'
];

function isLightColor(hex) {
    if (!hex) return false;
    let h = String(hex).replace('#', '');
    if (h.length === 3) h = h.split('').map(x => x + x).join('');
    if (h.length !== 6) return false;
    const r = parseInt(h.substring(0, 2), 16);
    const g = parseInt(h.substring(2, 4), 16);
    const b = parseInt(h.substring(4, 6), 16);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return lum > 150;
}

/* ============================================================
   Сеть
   ============================================================ */
let activeSyncCount = 0;
const pendingTasks = new Map();
let pendingWrites = 0;
const taskWriteQueues = new Map();

function markPending(taskId) {
    const k = String(taskId);
    pendingTasks.set(k, (pendingTasks.get(k) || 0) + 1);
    pendingWrites++;
    syncStart();
}
function unmarkPending(taskId) {
    const k = String(taskId);
    const c = (pendingTasks.get(k) || 0) - 1;
    if (c <= 0) pendingTasks.delete(k);
    else pendingTasks.set(k, c);
    pendingWrites = Math.max(0, pendingWrites - 1);
    syncEnd();
}

function syncStart() {
    activeSyncCount++;
    const el = document.getElementById('syncIndicator');
    if (el) el.classList.add('show');
}
function syncEnd() {
    activeSyncCount = Math.max(0, activeSyncCount - 1);
    if (activeSyncCount === 0) {
        const el = document.getElementById('syncIndicator');
        if (el) el.classList.remove('show');
    }
}

async function apiCall(method, payload = {}) {
    syncStart();
    try {
        const body = Object.assign({}, payload, {
            _method: method,
            token: AUTH_TOKEN,
            spreadsheetId: SPREADSHEET_ID
        });
        const res = await fetch(DEPLOYMENT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(body),
            redirect: 'follow'
        });
        return await res.json();
    } finally {
        syncEnd();
    }
}

function apiWrite(taskId, method, payload = {}) {
    const k = String(taskId);
    const prev = taskWriteQueues.get(k) || Promise.resolve();
    const next = prev.then(async () => {
        markPending(k);
        try {
            return await apiCall(method, payload);
        } finally {
            unmarkPending(k);
        }
    }).catch(err => { console.error('write error', err); });
    taskWriteQueues.set(k, next);
    return next;
}

function apiCallBg(method, payload = {}) {
    return apiCall(method, payload).catch(err => console.error('bg api error', err));
}

/* ============================================================
   Модалка подключения
   ============================================================ */
function askForSpreadsheetId() {
    return new Promise(resolve => {
        const modal = document.getElementById('modalConnect');
        const input = document.getElementById('ssIdInput');
        const err = document.getElementById('ssError');
        const btn = document.getElementById('ssSave');
        
        modal.style.display = 'flex';
        input.focus();

        async function attempt() {
            const val = input.value.trim();
            if (!val) return;
            err.textContent = 'Проверяем...';
            btn.disabled = true;
            const prev = SPREADSHEET_ID;
            SPREADSHEET_ID = val;
            try {
                const data = await apiCall('GET');
                if (data && data.error) {
                    err.textContent = data.error;
                    SPREADSHEET_ID = prev;
                    btn.disabled = false;
                    return;
                }
                localStorage.setItem(STORAGE_KEY, val);
                modal.style.display = 'none';
                resolve(val);
            } catch (e) {
                err.textContent = 'Сетевая ошибка: ' + e.message;
                SPREADSHEET_ID = prev;
                btn.disabled = false;
            }
        }
        
        btn.onclick = attempt;
        input.onkeydown = (ev) => { if (ev.key === 'Enter') attempt(); };
    });
}

function disconnectSpreadsheet() {
    if (!confirm('Забыть текущую таблицу и ввести другую?')) return;
    localStorage.removeItem(STORAGE_KEY);
    location.reload();
}

/* ============================================================
   Палитра задач и звук
   ============================================================ */
function initSidebarPalette() {
    const container = document.getElementById('sidebarPalette');
    if(!container) return;
    container.innerHTML = '';
    PALETTE_COLORS.forEach((color, idx) => {
        const cell = document.createElement('div');
        cell.className = 'palette-cell';
        cell.style.backgroundColor = color;
        if (idx === 0) cell.classList.add('selected');
        cell.onclick = () => {
            document.querySelectorAll('#sidebarPalette .palette-cell').forEach(c => c.classList.remove('selected'));
            cell.classList.add('selected');
            document.getElementById('taskColor').value = color;
        };
        container.appendChild(cell);
    });
    document.getElementById('taskColor').value = PALETTE_COLORS[0];
}

function playNotificationSound() {
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const osc1 = audioCtx.createOscillator();
        const gain1 = audioCtx.createGain();
        osc1.type = 'sine'; osc1.frequency.setValueAtTime(587.33, audioCtx.currentTime);
        gain1.gain.setValueAtTime(0.1, audioCtx.currentTime);
        gain1.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.15);
        osc1.connect(gain1); gain1.connect(audioCtx.destination);
        osc1.start(); osc1.stop(audioCtx.currentTime + 0.15);
        setTimeout(() => {
            const osc2 = audioCtx.createOscillator();
            const gain2 = audioCtx.createGain();
            osc2.type = 'sine'; osc2.frequency.setValueAtTime(880.00, audioCtx.currentTime);
            gain2.gain.setValueAtTime(0.1, audioCtx.currentTime);
            gain2.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.4);
            osc2.connect(gain2); gain2.connect(audioCtx.destination);
            osc2.start(); osc2.stop(audioCtx.currentTime + 0.4);
        }, 120);
    } catch (e) { console.error("Ошибка звука:", e); }
}

/* ============================================================
   Календарь периодов
   ============================================================ */
let calYear, calMonth;

async function loadPeriods() {
    try {
        const data = await apiCall('GET_PERIODS');
        periods = Array.isArray(data) ? data : [];
    } catch (e) {
        console.error('loadPeriods network error:', e);
        periods = [];
    }
    renderPeriods();
    renderCalendar();
}

function savePeriodsToServer() {
    return apiCallBg('PUT_PERIODS', { periods: periods });
}

function initPeriodPalette() {
    const container = document.getElementById('periodPalette');
    if (!container) return;
    container.innerHTML = '';
    PALETTE_COLORS.forEach((color, idx) => {
        const cell = document.createElement('div');
        cell.className = 'palette-cell';
        cell.style.backgroundColor = color;
        if (idx === 1) cell.classList.add('selected');
        cell.onclick = () => {
            container.querySelectorAll('.palette-cell').forEach(c => c.classList.remove('selected'));
            cell.classList.add('selected');
            container.dataset.color = color;
        };
        container.appendChild(cell);
    });
    container.dataset.color = PALETTE_COLORS[1];
}

function addPeriod() {
    const start = document.getElementById('periodStart').value;
    const end = document.getElementById('periodEnd').value;
    const label = document.getElementById('periodLabel').value.trim();
    const color = document.getElementById('periodPalette').dataset.color || PALETTE_COLORS[1];
    if (!start || !end) return alert('Укажите начало и конец периода');
    if (new Date(start) > new Date(end)) return alert('Начало позже конца');
    periods.push({ id: Date.now(), start, end, label: label || 'Период', color });
    document.getElementById('periodLabel').value = '';
    renderPeriods();
    renderCalendar();
    savePeriodsToServer();
}

function removePeriod(id) {
    periods = periods.filter(p => String(p.id) !== String(id));
    renderPeriods();
    renderCalendar();
    savePeriodsToServer();
}

function renderPeriods() {
    const list = document.getElementById('periodList');
    if (!list) return;
    list.innerHTML = '';
    periods.slice().sort((a, b) => a.start.localeCompare(b.start)).forEach(p => {
        const el = document.createElement('div');
        el.className = 'period-item';
        const fmt = s => s ? `${s.slice(8,10)}.${s.slice(5,7)}` : '';
        el.innerHTML = `
            <span class="period-swatch" style="background:${p.color}"></span>
            <span class="period-name" title="${p.label}">${p.label}</span>
            <span class="period-dates">${fmt(p.start)} – ${fmt(p.end)}</span>
            <button class="period-del" onclick="removePeriod('${p.id}')">✕</button>`;
        list.appendChild(el);
    });
}

function calPrevMonth() {
    calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; }
    renderCalendar();
}
function calNextMonth() {
    calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; }
    renderCalendar();
}

function renderCalendar() {
    const grid = document.getElementById('calendarGrid');
    const label = document.getElementById('calMonthLabel');
    if (!grid || !label) return;

    const months = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
    label.textContent = `${months[calMonth]} ${calYear}`;

    const first = new Date(calYear, calMonth, 1);
    const startDay = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();

    const deadlineMap = {};
    currentTasks.forEach(t => {
        if (!t.deadline) return;
        const d = new Date(t.deadline.replace(' ', 'T'));
        if (isNaN(d.getTime())) return;
        const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
        if (!deadlineMap[key]) deadlineMap[key] = [];
        const cleanTitle = (t.title || '').replace(/<[^>]*>/g, '').trim() || '(без названия)';
        deadlineMap[key].push(cleanTitle);
    });

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;

    let html = '';
    ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].forEach(w => html += `<div class="cal-weekday">${w}</div>`);
    for (let i = 0; i < startDay; i++) html += `<div class="cal-day other-month"></div>`;

    for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${calYear}-${String(calMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;

        const dayPeriods = periods.filter(p => dateStr >= p.start && dateStr <= p.end);
        const tasksForDay = deadlineMap[dateStr] || [];

        const classes = ['cal-day'];
        if (dateStr === todayStr) classes.push('today');
        if (tasksForDay.length) classes.push('has-deadline');

        const tooltipParts = [];
        if (tasksForDay.length) tooltipParts.push('Задачи:\n• ' + tasksForDay.join('\n• '));
        if (dayPeriods.length) tooltipParts.push('Периоды:\n• ' + dayPeriods.map(p => p.label).join('\n• '));
        const titleAttr = tooltipParts.length
            ? ` title="${tooltipParts.join('\n\n').replace(/"/g, '&quot;')}"`
            : '';

        let fillStyle = '';
        let fillLayer = '';
        if (dayPeriods.length === 1) {
            classes.push('has-period');
            fillStyle = `background:${dayPeriods[0].color};`;
        } else if (dayPeriods.length > 1) {
            classes.push('multi-period');
            const n = dayPeriods.length;
            const linearStops = [];
            dayPeriods.forEach((p, i) => {
                const a = (100 / n) * i;
                const b = (100 / n) * (i + 1);
                linearStops.push(`${p.color} ${a}%`, `${p.color} ${b}%`);
            });
            fillLayer = `<div class="fill-layer" style="background: linear-gradient(135deg, ${linearStops.join(', ')});"></div>`;
        }

        html += `<div class="${classes.join(' ')}"${titleAttr} style="${fillStyle}">${fillLayer}<span>${d}</span></div>`;
    }
    grid.innerHTML = html;
}

function initCalendar() {
    const now = new Date();
    calYear = now.getFullYear();
    calMonth = now.getMonth();
    initPeriodPalette();
}

/* ============================================================
   Загрузка/Мерж/Сортировка
   ============================================================ */
function mergeComments(localComments, serverComments) {
    const local = Array.isArray(localComments) ? localComments : [];
    const server = Array.isArray(serverComments) ? serverComments : [];
    const serverKeys = new Set(server.map(c => `${c.time}||${c.text || ''}||${c.audio || ''}`));
    const pendingLocal = local.filter(c => c.id < 0 && !serverKeys.has(`${c.time}||${c.text || ''}||${c.audio || ''}`));
    return server.concat(pendingLocal);
}

function mergeTask(localTask, serverTask) {
    const merged = Object.assign({}, serverTask);
    if (pendingTasks.has(String(serverTask.id))) {
        merged.title = localTask.title;
        merged.description = localTask.description;
        merged.deadline = localTask.deadline;
        merged.status = localTask.status;
        merged.comments = mergeComments(localTask.comments, serverTask.comments);
    } else {
        merged.comments = mergeComments(localTask.comments, serverTask.comments);
    }
    return merged;
}

async function loadTasks() {
    if (pendingWrites > 0) return;
    try {
        const data = await apiCall('GET');
        const archData = await apiCall('GET_ARCHIVE');
        
        if (data && data.error) { console.error(data.error); return; }
        
        const serverTasks = Array.isArray(data) ? data : [];
        const localById = new Map(currentTasks.map(t => [String(t.id), t]));
        currentTasks = serverTasks.map(st => {
            const lt = localById.get(String(st.id));
            return lt ? mergeTask(lt, st) : st;
        });

        if (!archData || !archData.error) {
            archivedTasks = Array.isArray(archData) ? archData : [];
        }

        sortAndRenderTasks();
    } catch (e) { console.error(e); }
}

function getTaskSortDeadline(task) {
    let min = null;
    if (task.deadline) {
        const d = new Date(task.deadline.replace(' ', 'T'));
        if (!isNaN(d.getTime())) min = d;
    }
    if (task.comments && task.comments.length) {
        task.comments.forEach(c => {
            if (!c.deadline) return;
            const d = new Date(c.deadline);
            if (isNaN(d.getTime())) return;
            if (!min || d < min) min = d;
        });
    }
    return min;
}

function sortAndRenderTasks() {
    if (activeTab === 'archive') {
        renderTasks();
        return;
    }

    const sortBy = document.getElementById('sortSelect').value;
    const activeIndex = activeTaskId != null ? currentTasks.findIndex(t => String(t.id) === String(activeTaskId)) : -1;

    const toSort = currentTasks.slice();
    toSort.sort((a, b) => {
        if (sortBy === 'id_desc') return b.id - a.id;
        if (sortBy === 'id_asc') return a.id - b.id;
        if (sortBy === 'title_asc') return a.title.localeCompare(b.title);
        if (sortBy === 'deadline_asc') {
            const da = getTaskSortDeadline(a), db = getTaskSortDeadline(b);
            if (!da) return 1; if (!db) return -1;
            return da - db;
        }
        if (sortBy === 'deadline_desc') {
            const da = getTaskSortDeadline(a), db = getTaskSortDeadline(b);
            if (!da) return 1; if (!db) return -1;
            return db - da;
        }
        return 0;
    });

    if (activeIndex >= 0 && activeTaskId != null) {
        const activeTask = currentTasks.find(t => String(t.id) === String(activeTaskId));
        if (activeTask) {
            const idxInSorted = toSort.findIndex(t => String(t.id) === String(activeTaskId));
            if (idxInSorted >= 0) toSort.splice(idxInSorted, 1);
            const insertAt = Math.min(activeIndex, toSort.length);
            toSort.splice(insertAt, 0, activeTask);
        }
    }

    currentTasks = toSort;
    renderTasks();
}

function parseTaskStatus(statusStr) {
    const defaultObj = { color: '#1e1f25', checked: false, label: '' };
    if (!statusStr) return defaultObj;
    if (statusStr.startsWith('#') && !statusStr.includes('|')) {
        const isDone = statusStr.endsWith('_done');
        return { color: statusStr.replace('_done', ''), checked: isDone, label: '' };
    }
    const parts = statusStr.split('|');
    return { color: parts[0] || '#1e1f25', checked: parts[1] === '1', label: parts[2] || '' };
}

function parseCommentDeadline(deadlineStr) {
    if (!deadlineStr) return null;
    const d = new Date(deadlineStr);
    return isNaN(d.getTime()) ? null : d;
}

function taskHasOverdueComment(task) {
    if (!task.comments || !task.comments.length) return false;
    const now = new Date();
    return task.comments.some(c => {
        const d = parseCommentDeadline(c.deadline);
        return d && d < now;
    });
}

function formatCommentDeadlineShort(deadlineStr) {
    const d = parseCommentDeadline(deadlineStr);
    if (!d) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}.${pad(d.getMonth()+1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatFullDeadline(deadlineStr) {
    const d = parseCommentDeadline(deadlineStr);
    if (!d) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}.${pad(d.getMonth()+1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toLocalInputValue(deadlineStr) {
    const d = parseCommentDeadline(deadlineStr);
    if (!d) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function commentItemHtml(taskId, c, now) {
    const cDl = parseCommentDeadline(c.deadline);
    const cOverdue = cDl && cDl < now;
    let inner = `<div class="comment-content">`;
    // Вставляем как HTML, чтобы сохранить форматирование
    inner += `<span class="comment-text" contenteditable="true"
                onblur="updateCommentText(${taskId}, ${c.id}, this)"
                onkeydown="handleCommentTextKey(event, ${taskId}, ${c.id}, this)"
              >${c.text || ''}</span>`;
    inner += `<div class="comment-meta-row">`;
    inner += `<span class="comment-time">${c.time}</span>`;
    if (c.deadline) {
        inner += `<span class="comment-deadline-wrap">
            <span class="comment-deadline ${cOverdue ? 'overdue' : ''}" data-cdl="${c.id}"
                title="Нажмите, чтобы изменить напоминание"
                onclick="event.stopPropagation();startEditCommentDeadline(${taskId}, ${c.id}, this)"
            >⏰ ${formatCommentDeadlineShort(c.deadline)}</span>
            <button class="comment-deadline-clear" title="Убрать напоминание"
                onclick="event.stopPropagation();clearCommentDeadline(${taskId}, ${c.id})">✕</button>
        </span>`;
    } else {
        inner += `<span class="comment-deadline-wrap">
            <span class="comment-deadline ${cOverdue ? 'overdue' : ''}" data-cdl="${c.id}"
                title="Добавить напоминание" style="opacity:.7"
                onclick="event.stopPropagation();startEditCommentDeadline(${taskId}, ${c.id}, this)"
            >⏰ + напоминание</span>
        </span>`;
    }
    inner += `</div>`;
    if (c.audio) inner += `<audio controls src="data:audio/webm;base64,${c.audio}" style="height:28px;max-width:220px;margin-top:4px;"></audio>`;
    inner += `</div>`;
    return `<div class="comment-item ${cOverdue ? 'overdue' : ''}" data-comment-id="${c.id}">
        ${inner}
        <button class="btn-comment-del" onclick="event.stopPropagation();deleteComment(${taskId}, ${c.id})">✕</button>
    </div>`;
}

function applyCardColor(card, color) {
    card.style.backgroundColor = color;
    if (isLightColor(color)) card.classList.add('light-bg');
    else card.classList.remove('light-bg');
}

function renderTasks() {
    const activeInput = document.activeElement;
    let savedCommentText = ''; let savedInputTaskId = null;

    if (activeInput && activeInput.classList.contains('comment-input')) {
        savedInputTaskId = parseInt(activeInput.id.replace('c-input-', ''));
        savedCommentText = activeInput.innerHTML; // Сохраняем HTML
    }

    const container = document.getElementById('taskList');
    const isArchive = activeTab === 'archive';
    const sourceList = isArchive ? archivedTasks : currentTasks;

    const oldRects = new Map();
    document.querySelectorAll('.task-card').forEach(el => oldRects.set(el.dataset.taskId, el.getBoundingClientRect()));

    container.innerHTML = '';
    const now = new Date(); let hasNewOverdue = false;

    sourceList.forEach(task => {
        const card = document.createElement('div');
        card.dataset.taskId = task.id;
        const state = parseTaskStatus(task.status);
        const isOverdue = !isArchive && task.deadline && new Date(task.deadline) < now;
        const hasOverdueComment = !isArchive && taskHasOverdueComment(task);

        if (!isArchive && (isOverdue || hasOverdueComment) && !state.checked && !playedDeadlines.has(task.id)) {
            hasNewOverdue = true; playedDeadlines.add(task.id);
        }

        let cardClass = 'task-card';
        if (String(activeTaskId) === String(task.id) && !isArchive) cardClass += ' active';
        if (isOverdue) cardClass += ' overdue';
        if (hasOverdueComment) cardClass += ' has-overdue-comment';
        if (isLightColor(state.color)) cardClass += ' light-bg';
        card.className = cardClass;
        card.style.backgroundColor = state.color;
        card.style.borderColor = isOverdue ? 'var(--overdue-border)' : 'transparent';

        card.onclick = (e) => {
            if (isArchive) return;
            if (e.target.closest('.task-meta-right') || e.target.closest('.comments-section') || e.target.closest('.status-circle') || e.target.closest('.palette-dropdown')) return;
            if (card.classList.contains('active') && (e.target.closest('.editable-title') || e.target.closest('.editable-desc') || e.target.closest('.checkbox-custom-label'))) return;
            const wasActive = card.classList.contains('active');
            
            if (!wasActive) { card.classList.add('active'); activeTaskId = task.id; }
            else { activeTaskId = null; sortAndRenderTasks(); }
        };

        const localDeadline = task.deadline ? task.deadline.replace(' ', 'T').substring(0, 16) : '';
        const displayDeadline = localDeadline ? formatFullDeadline(localDeadline) : '';

        let commentsHtml = '';
        if (task.comments && task.comments.length > 0) {
            task.comments.forEach(c => { commentsHtml += commentItemHtml(task.id, c, now); });
        }

        let paletteBtnHtml = `<button class="palette-summary" onclick="event.stopPropagation();openPalettePortal(event, ${task.id})">🎨</button>`;

        if (isArchive) {
            card.innerHTML = `
                <div class="task-row">
                    <div class="task-main-info">
                        <div class="editable-title" style="cursor:default;">${task.title}</div>
                        <div class="editable-desc" style="cursor:default;">${task.description || ''}</div>
                    </div>
                    <div class="task-meta-right">
                        <button class="btn-ghost" onclick="event.stopPropagation();restoreTask(${task.id})" title="Восстановить">↩ Восстановить</button>
                    </div>
                </div>
            `;
        } else {
            card.innerHTML = `
                <div class="task-row">
                    <div class="task-main-info">
                        <div class="status-circle-container">
                            <span class="status-circle ${state.checked ? 'checked' : ''}" onclick="event.stopPropagation();toggleTaskStatus(${task.id})"></span>
                            <div class="checkbox-custom-label" contenteditable="true" placeholder="Статус..." onblur="updateTaskLabelInline(${task.id}, this)">${state.label}</div>
                        </div>
                        <div class="editable-title" contenteditable="true" onblur="updateTaskInline(${task.id}, this, 'title')">${task.title}</div>
                        <div class="editable-desc" contenteditable="true" onblur="updateTaskInline(${task.id}, this, 'description')">${task.description || ''}</div>
                    </div>
                    <div class="task-meta-right">
                        ${paletteBtnHtml}
                        <input type="text" readonly class="native-dt-replacement" value="${displayDeadline}" onclick="event.stopPropagation();openCustomPicker(this, 'dt-${task.id}')" style="padding:3px 6px; font-size:11px; background:#131417; color:var(--text); border:1px solid var(--border); border-radius:3px; cursor:pointer; width:130px; text-align:center; ${isOverdue ? 'color: #ff4a6b; border-color: var(--overdue-border);' : ''}">
                        <input type="hidden" id="dt-${task.id}" value="${localDeadline}" onchange="updateTaskDeadlineInline(${task.id}, this.value)">
                        
                        <button class="btn-action btn-del" onclick="event.stopPropagation();deleteTask(${task.id})">✕</button>
                    </div>
                </div>
                <div class="comments-section">
                    <div class="comments-list">${commentsHtml}</div>
                    <div class="comment-form">
                        <div class="comment-input-wrap">
                            <div class="comment-input" contenteditable="true" id="c-input-${task.id}" onkeydown="handleCommentKey(event, ${task.id})" placeholder="Комментарий..."></div>
                            <div class="comment-deadline-row" id="c-dl-row-${task.id}">
                                <input type="text" readonly class="native-dt-replacement" id="c-dl-text-${task.id}" value="" onclick="event.stopPropagation();openCustomPicker(this, 'c-dl-${task.id}')" style="padding:4px 8px; font-size:11px; background:#131417; color:var(--text); border:1px solid var(--border); border-radius:4px; cursor:pointer; width:130px;">
                                <input type="hidden" id="c-dl-${task.id}">
                            </div>
                        </div>
                        <button class="btn-clock" id="clock-btn-${task.id}" title="Напоминание к комментарию" onclick="event.stopPropagation();toggleCommentDeadlineInput(${task.id})">⏰</button>
                        <button class="btn-mic" id="mic-btn-${task.id}" title="Голосовой ввод (речь → текст)" onclick="event.stopPropagation();toggleSpeechToText(${task.id})">🎤</button>
                        <button class="btn-rec" id="rec-btn-${task.id}" title="Запись аудио (макс. 15 сек)" onclick="event.stopPropagation();toggleAudioRecord(${task.id})">⏺</button>
                        <button class="btn-comment" onclick="event.stopPropagation();addComment(${task.id})">→</button>
                    </div>
                </div>
            `;
        }
        container.appendChild(card);

        if (savedInputTaskId === task.id) {
            const restoredInput = document.getElementById(`c-input-${task.id}`);
            if (restoredInput) {
                restoredInput.innerHTML = savedCommentText; restoredInput.focus(); // Восстанавливаем HTML
                const range = document.createRange(); const sel = window.getSelection();
                range.selectNodeContents(restoredInput); range.collapse(false);
                sel.removeAllRanges(); sel.addRange(range);
            }
        }
    });

    // FLIP Animation
    document.querySelectorAll('.task-card').forEach(card => {
        const id = card.dataset.taskId;
        const oldRect = oldRects.get(id);
        if (oldRect) {
            const newRect = card.getBoundingClientRect();
            const dx = oldRect.left - newRect.left, dy = oldRect.top - newRect.top;
            if (dx !== 0 || dy !== 0) {
                card.style.transform = `translate(${dx}px, ${dy}px)`;
                card.style.transition = 'none';
                requestAnimationFrame(() => {
                    card.style.transition = 'transform 0.3s ease-out';
                    card.style.transform = '';
                });
            }
        }
    });

    if (hasNewOverdue) playNotificationSound();
    updateScrollDownHint();
    renderCalendar();
}

function switchTab(tab) {
    if (activeTab === tab) return;
    activeTab = tab;
    document.getElementById('tab-active').classList.toggle('active', tab === 'active');
    document.getElementById('tab-archive').classList.toggle('active', tab === 'archive');
    activeTaskId = null; 
    sortAndRenderTasks(); // Пересортировка при переключении
}

function restoreTask(id) {
    if (!confirm('Восстановить задачу?')) return;
    apiCall('RESTORE', { id: id }).then(res => {
        if (res && res.error) alert(res.error);
        else loadTasks();
    }).catch(err => console.error(err));
}

/* ============================================================
   Кастомный пикер
   ============================================================ */
let cpState = null;
let activeTriggerInput = null;

function closeCustomPicker(save = false) {
    if (!cpState) return;
    const overlay = document.getElementById('cp-overlay');
    if (overlay) overlay.remove();
    const hiddenInput = cpState.hiddenInput;
    const triggerInput = activeTriggerInput;

    if (save) {
        const y = cpState.viewYear;
        const m = String(cpState.viewMonth + 1).padStart(2, '0');
        const d = String(cpState.selectedDay).padStart(2, '0');
        const h = String(cpState.selectedHour).padStart(2, '0');
        const min = String(cpState.selectedMinute).padStart(2, '0');
        const strVal = `${y}-${m}-${d}T${h}:${min}`;
        if (hiddenInput) {
            hiddenInput.value = strVal;
            hiddenInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (triggerInput) triggerInput.value = `${d}.${m}.${y} ${h}:${min}`;
    }
    if (cpState.isTemp) {
        if (hiddenInput && hiddenInput.parentElement) hiddenInput.remove();
        if (triggerInput && triggerInput.parentElement) triggerInput.remove();
    }
    cpState = null;
    activeTriggerInput = null;
}

function openCustomPicker(triggerInput, hiddenInputId) {
    if (cpState) closeCustomPicker();
    const hiddenInput = document.getElementById(hiddenInputId);
    if (!hiddenInput) return;
    activeTriggerInput = triggerInput;

    let baseDate = new Date();
    if (hiddenInput.value) {
        const d = new Date(hiddenInput.value);
        if (!isNaN(d.getTime())) baseDate = d;
    }
    cpState = {
        hiddenInput: hiddenInput, viewYear: baseDate.getFullYear(), viewMonth: baseDate.getMonth(),
        selectedDay: baseDate.getDate(), selectedHour: baseDate.getHours(), selectedMinute: baseDate.getMinutes(), isTemp: false
    };
    renderCustomPicker();
}

function renderCustomPicker() {
    let overlay = document.getElementById('cp-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'cp-overlay';
        overlay.className = 'cp-overlay';
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeCustomPicker(false); });
        document.body.appendChild(overlay);
    }
    overlay.innerHTML = ''; 

    const container = document.createElement('div');
    container.className = 'cp-container';
    overlay.appendChild(container);

    const months = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
    
    const topbar = document.createElement('div');
    topbar.className = 'cp-topbar';
    topbar.innerHTML = `
        <div>${months[cpState.viewMonth]} ${cpState.viewYear}</div>
        <div class="cp-arrows">
            <span class="cp-arrow" onclick="event.stopPropagation();cpState.viewMonth--;if(cpState.viewMonth<0){cpState.viewMonth=11;cpState.viewYear--;}renderCustomPicker();">▲</span>
            <span class="cp-arrow" onclick="event.stopPropagation();cpState.viewMonth++;if(cpState.viewMonth>11){cpState.viewMonth=0;cpState.viewYear++;}renderCustomPicker();">▼</span>
        </div>
    `;
    container.appendChild(topbar);

    const main = document.createElement('div');
    main.className = 'cp-main';
    container.appendChild(main);

    const cal = document.createElement('div');
    cal.className = 'cp-calendar';
    cal.innerHTML = `<div class="cp-cal-header"><span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span><span>Вс</span></div>`;
    
    const grid = document.createElement('div');
    grid.className = 'cp-cal-grid';
    const firstDay = new Date(cpState.viewYear, cpState.viewMonth, 1);
    const startDay = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(cpState.viewYear, cpState.viewMonth + 1, 0).getDate();
    const today = new Date();
    
    for (let i = 0; i < startDay; i++) grid.innerHTML += `<div class="cp-cal-day other"></div>`;
    for (let i = 1; i <= daysInMonth; i++) {
        const isToday = (i === today.getDate() && cpState.viewMonth === today.getMonth() && cpState.viewYear === today.getFullYear());
        const isSel = (i === cpState.selectedDay);
        const cls = `cp-cal-day ${isToday?'today':''} ${isSel?'selected':''}`;
        grid.innerHTML += `<div class="${cls}" onclick="event.stopPropagation();cpState.selectedDay=${i};renderCustomPicker();">${i}</div>`;
    }
    cal.appendChild(grid);
    main.appendChild(cal);

    const hCol = document.createElement('div');
    hCol.className = 'cp-time-col';
    hCol.id = 'cp-h-col';
    const hInner = document.createElement('div');
    hInner.className = 'cp-time-inner';
    hInner.innerHTML += `<div class="cp-time-pad"></div>`;
    for (let i = 0; i < 24; i++) {
        const sel = i === cpState.selectedHour ? 'selected' : '';
        hInner.innerHTML += `<div class="cp-time-item ${sel}" data-val="${i}">${String(i).padStart(2, '0')}</div>`;
    }
    hInner.innerHTML += `<div class="cp-time-pad"></div>`;
    hCol.appendChild(hInner);
    main.appendChild(hCol);

    const mCol = document.createElement('div');
    mCol.className = 'cp-time-col';
    mCol.id = 'cp-m-col';
    const mInner = document.createElement('div');
    mInner.className = 'cp-time-inner';
    mInner.innerHTML += `<div class="cp-time-pad"></div>`;
    for (let i = 0; i < 60; i++) {
        const sel = i === cpState.selectedMinute ? 'selected' : '';
        mInner.innerHTML += `<div class="cp-time-item ${sel}" data-val="${i}">${String(i).padStart(2, '0')}</div>`;
    }
    mInner.innerHTML += `<div class="cp-time-pad"></div>`;
    mCol.appendChild(mInner);
    main.appendChild(mCol);

    const footer = document.createElement('div');
    footer.className = 'cp-footer';
    footer.innerHTML = `
        <button class="cp-btn-text" onclick="event.stopPropagation();closeCustomPicker(false);">Отмена</button>
        <span class="cp-selected-preview">${String(cpState.selectedHour).padStart(2,'0')}:${String(cpState.selectedMinute).padStart(2,'0')}</span>
        <button class="cp-btn-text" onclick="event.stopPropagation();closeCustomPicker(true);">Готово</button>
    `;
    container.appendChild(footer);

    setTimeout(() => {
        const elH = hCol.querySelector(`.cp-time-item[data-val="${cpState.selectedHour}"]`);
        const elM = mCol.querySelector(`.cp-time-item[data-val="${cpState.selectedMinute}"]`);
        if (elH) hCol.scrollTop = elH.offsetTop - 87.5;
        if (elM) mCol.scrollTop = elM.offsetTop - 87.5;

        const handleWheel = (e, col, isHour) => {
            e.preventDefault(); e.stopPropagation();
            const dir = e.deltaY < 0 ? -1 : 1;
            let val = isHour ? cpState.selectedHour : cpState.selectedMinute;
            val += dir;
            if (isHour) { if (val < 0) val = 23; if (val > 23) val = 0; }
            else { if (val < 0) val = 59; if (val > 59) val = 0; }
            
            if (isHour) cpState.selectedHour = val;
            else cpState.selectedMinute = val;

            col.querySelectorAll('.cp-time-item').forEach(el => el.classList.toggle('selected', parseInt(el.dataset.val) === val));
            footer.querySelector('.cp-selected-preview').textContent = `${String(cpState.selectedHour).padStart(2,'0')}:${String(cpState.selectedMinute).padStart(2,'0')}`;
            const targetEl = col.querySelector(`.cp-time-item[data-val="${val}"]`);
            if (targetEl) col.scrollTop = targetEl.offsetTop - 87.5;
        };

        hCol.addEventListener('wheel', (e) => handleWheel(e, hCol, true), { passive: false });
        mCol.addEventListener('wheel', (e) => handleWheel(e, mCol, false), { passive: false });
        
        hCol.addEventListener('click', (e) => {
            const item = e.target.closest('.cp-time-item');
            if (item) {
                const val = parseInt(item.dataset.val);
                cpState.selectedHour = val;
                hCol.querySelectorAll('.cp-time-item').forEach(el => el.classList.toggle('selected', parseInt(el.dataset.val) === val));
                footer.querySelector('.cp-selected-preview').textContent = `${String(cpState.selectedHour).padStart(2,'0')}:${String(cpState.selectedMinute).padStart(2,'0')}`;
                hCol.scrollTop = item.offsetTop - 87.5;
            }
        });
        mCol.addEventListener('click', (e) => {
            const item = e.target.closest('.cp-time-item');
            if (item) {
                const val = parseInt(item.dataset.val);
                cpState.selectedMinute = val;
                mCol.querySelectorAll('.cp-time-item').forEach(el => el.classList.toggle('selected', parseInt(el.dataset.val) === val));
                footer.querySelector('.cp-selected-preview').textContent = `${String(cpState.selectedHour).padStart(2,'0')}:${String(cpState.selectedMinute).padStart(2,'0')}`;
                mCol.scrollTop = item.offsetTop - 87.5;
            }
        });
    }, 0);
}

function startEditCommentDeadline(taskId, commentId, badgeEl) {
    document.querySelectorAll('.comment-deadline-input').forEach(inp => {
        if (inp.dataset.temp === '1') inp.remove();
    });
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    const c = task && task.comments ? task.comments.find(x => String(x.id) === String(commentId)) : null;
    if (!c) return;

    const tempId = `temp-dl-${Date.now()}`;
    const hiddenInput = document.createElement('input');
    hiddenInput.type = 'hidden';
    hiddenInput.id = tempId;
    hiddenInput.value = c.deadline ? toLocalInputValue(c.deadline) : '';
    document.body.appendChild(hiddenInput);

    const trigger = document.createElement('div');
    trigger.className = 'native-dt-replacement';
    trigger.style.position = 'absolute';
    trigger.style.opacity = '0';
    trigger.style.pointerEvents = 'none';
    const rect = badgeEl.getBoundingClientRect();
    trigger.style.left = rect.left + 'px';
    trigger.style.top = rect.top + 'px';
    trigger.style.width = rect.width + 'px';
    trigger.style.height = rect.height + 'px';
    document.body.appendChild(trigger);

    hiddenInput.addEventListener('change', () => {
        const newVal = hiddenInput.value;
        const newDeadline = newVal ? (newVal.length === 16 ? newVal + ':00' : newVal) : null;
        c.deadline = newDeadline;
        updateCommentDom(taskId, commentId);
        apiWrite(taskId, 'PUT', {
            id: taskId, comment_action: 'set_deadline', comment_id: commentId, comment_deadline: newDeadline
        });
        hiddenInput.remove();
        trigger.remove();
    }, { once: true });

    openCustomPicker(trigger, tempId);
    cpState.isTemp = true;
}

/* ============================================================
   Палитра
   ============================================================ */
let activePalettePortal = null;
let activePaletteTaskId = null;

function closePalettePortal() {
    if (activePalettePortal && activePalettePortal.parentElement) activePalettePortal.remove();
    activePalettePortal = null;
    activePaletteTaskId = null;
    document.removeEventListener('mousedown', onDocMouseDownForPalette, true);
    document.removeEventListener('keydown', onKeyDownForPalette, true);
    window.removeEventListener('resize', closePalettePortal);
    window.removeEventListener('scroll', closePalettePortal, true);
}

function onDocMouseDownForPalette(e) {
    if (!activePalettePortal) return;
    if (activePalettePortal.contains(e.target)) return;
    closePalettePortal();
}
function onKeyDownForPalette(e) { if (e.key === 'Escape') closePalettePortal(); }

function openPalettePortal(ev, taskId) {
    ev.stopPropagation();
    if (String(activePaletteTaskId) === String(taskId) && activePalettePortal) { closePalettePortal(); return; }
    closePalettePortal();

    const btn = ev.currentTarget;
    const rect = btn.getBoundingClientRect();
    const portal = document.createElement('div');
    portal.className = 'palette-portal';
    let top = rect.bottom + 6, left = rect.right - 5 * 22 - 12;
    if (left < 8) left = 8;
    const estHeight = 2 * 22 + 12 + 4;
    if (top + estHeight > window.innerHeight - 8) { top = rect.top - estHeight - 6; if (top < 8) top = 8; }
    portal.style.top = top + 'px'; portal.style.left = left + 'px';

    PALETTE_COLORS.forEach(color => {
        const cell = document.createElement('div');
        cell.className = 'inline-cell';
        cell.style.backgroundColor = color;
        cell.title = color;
        cell.onclick = (e) => { e.stopPropagation(); changeTaskColor(taskId, color); closePalettePortal(); };
        portal.appendChild(cell);
    });

    document.body.appendChild(portal);
    activePalettePortal = portal;
    activePaletteTaskId = taskId;

    setTimeout(() => {
        document.addEventListener('mousedown', onDocMouseDownForPalette, true);
        document.addEventListener('keydown', onKeyDownForPalette, true);
        window.addEventListener('resize', closePalettePortal);
        window.addEventListener('scroll', closePalettePortal, true);
    }, 0);
}

/* ============================================================
   Обновление DOM
   ============================================================ */
function cardEl(taskId) { return document.querySelector(`.task-card[data-task-id="${taskId}"]`); }
function commentEl(taskId, commentId) {
    const card = cardEl(taskId); return card ? card.querySelector(`.comment-item[data-comment-id="${commentId}"]`) : null;
}

function setStatusCircle(taskId, checked) {
    const card = cardEl(taskId); if (!card) return;
    const circle = card.querySelector('.status-circle');
    if (circle) circle.classList.toggle('checked', !!checked);
}

function setCardBg(taskId, color) {
    const card = cardEl(taskId); if (card) applyCardColor(card, color);
}

function updateCardOverdueState(taskId) {
    const card = cardEl(taskId);
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!card || !task) return;
    card.classList.toggle('has-overdue-comment', taskHasOverdueComment(task));
    const isOverdue = task.deadline && new Date(task.deadline) < new Date();
    card.classList.toggle('overdue', !!isOverdue);
    updateScrollDownHint();
}

function updateCommentDom(taskId, commentId) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!task || !task.comments) return;
    const c = task.comments.find(x => String(x.id) === String(commentId));
    const el = commentEl(taskId, commentId);
    if (!c || !el) return;

    const now = new Date();
    const cDl = parseCommentDeadline(c.deadline);
    const cOverdue = cDl && cDl < now;
    el.classList.toggle('overdue', !!cOverdue);

    const txtEl = el.querySelector('.comment-text');
    if (txtEl && txtEl.innerHTML !== (c.text || '')) txtEl.innerHTML = c.text || '';

    let metaRow = el.querySelector('.comment-meta-row');
    if (metaRow) metaRow.remove();

    const content = el.querySelector('.comment-content');
    if (content) {
        let html = `<div class="comment-meta-row"><span class="comment-time">${c.time}</span>`;
        if (c.deadline) {
            html += `<span class="comment-deadline-wrap">
                <span class="comment-deadline ${cOverdue ? 'overdue' : ''}" data-cdl="${c.id}"
                    title="Нажмите, чтобы изменить напоминание"
                    onclick="event.stopPropagation();startEditCommentDeadline(${taskId}, ${commentId}, this)"
                >⏰ ${formatCommentDeadlineShort(c.deadline)}</span>
                <button class="comment-deadline-clear" title="Убрать напоминание"
                    onclick="event.stopPropagation();clearCommentDeadline(${taskId}, ${commentId})">✕</button>
            </span>`;
        } else {
            html += `<span class="comment-deadline-wrap">
                <span class="comment-deadline" data-cdl="${c.id}"
                    title="Добавить напоминание" style="opacity:.7"
                    onclick="event.stopPropagation();startEditCommentDeadline(${taskId}, ${commentId}, this)"
                >⏰ + напоминание</span>
            </span>`;
        }
        html += `</div>`;
        const tmp = document.createElement('div');
        tmp.innerHTML = html;
        const audioEl = content.querySelector('audio');
        if (audioEl) content.insertBefore(tmp.firstElementChild, audioEl);
        else content.appendChild(tmp.firstElementChild);
    }
    updateCardOverdueState(taskId);
}

/* ============================================================
   Действия
   ============================================================ */
function toggleTaskStatus(id) {
    const task = currentTasks.find(t => String(t.id) === String(id)); if (!task) return;
    const state = parseTaskStatus(task.status);
    const newChecked = !state.checked;
    task.status = `${state.color}|${newChecked ? '1' : '0'}|${state.label}`;
    setStatusCircle(id, newChecked);
    apiWrite(id, 'PUT', { id: id, status: task.status });
}

function changeTaskColor(id, colorValue) {
    if (!colorValue) return;
    const task = currentTasks.find(t => String(t.id) === String(id)); if (!task) return;
    const state = parseTaskStatus(task.status);
    task.status = `${colorValue}|${state.checked ? '1' : '0'}|${state.label}`;
    setCardBg(id, colorValue);
    apiWrite(id, 'PUT', { id: id, status: task.status });
}

function updateTaskLabelInline(id, el) {
    const task = currentTasks.find(t => String(t.id) === String(id)); if (!task) return;
    const state = parseTaskStatus(task.status);
    const cleanLabel = el.innerText.trim().replace(/\|/g, '');
    task.status = `${state.color}|${state.checked ? '1' : '0'}|${cleanLabel}`;
    apiWrite(id, 'PUT', { id: id, status: task.status });
}

function handleCommentKey(e, taskId) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addComment(taskId); } }

function handleCommentTextKey(e, taskId, commentId, el) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); el.blur(); }
    if (e.key === 'Escape') {
        const task = currentTasks.find(t => String(t.id) === String(taskId));
        const c = task && task.comments ? task.comments.find(x => String(x.id) === String(commentId)) : null;
        if (c) el.innerHTML = c.text || '';
        el.blur();
    }
}

function toggleCommentDeadlineInput(taskId) {
    const row = document.getElementById(`c-dl-row-${taskId}`);
    const btn = document.getElementById(`clock-btn-${taskId}`);
    if (!row) return;
    const isOpen = row.classList.toggle('show');
    btn.classList.toggle('active', isOpen);
}

function clearCommentDeadline(taskId, commentId) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    const c = task && task.comments ? task.comments.find(x => String(x.id) === String(commentId)) : null;
    if (!c) return;
    c.deadline = null;
    updateCommentDom(taskId, commentId);
    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'set_deadline', comment_id: commentId, comment_deadline: null });
}

function updateCommentText(taskId, commentId, el) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!task || !task.comments) return;
    const c = task.comments.find(x => String(x.id) === String(commentId));
    if (!c) return;

    let newHtml = el.innerHTML.replace(/\r\n?/g, '\n').trim();
    if (newHtml === (c.text || '')) return;
    
    // Очистка от script и потенциально опасных атрибутов (базовая)
    newHtml = newHtml.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
                     .replace(/ on\w+="[^"]*"/gi, '')
                     .replace(/ on\w+='[^']*'/gi, '');

    if (!newHtml && !c.audio) { el.innerHTML = c.text || ''; return; }
    
    c.text = newHtml;
    apiWrite(taskId, 'PUT', { 
        id: taskId, 
        comment_action: 'edit_text', 
        comment_id: commentId, 
        comment_text: newHtml 
    });
}

function addTask() {
    const t = document.getElementById('title');
    const d = document.getElementById('desc');
    const dl = document.getElementById('deadline');
    const c = document.getElementById('taskColor').value || PALETTE_COLORS[0];
    if (!t.innerHTML.trim()) return alert('Заполните заголовок!');
    const initialStatus = `${c}|0|`;
    const payload = { title: t.innerHTML, description: d.innerHTML, deadline: dl.value, status: initialStatus };
    t.innerHTML = ''; d.innerHTML = ''; dl.value = '';
    document.querySelector('.create-panel .native-dt-replacement').value = '';
    initSidebarPalette();

    apiCall('POST', payload).then(res => {
        if (res && res.id) {
            currentTasks.unshift({
                id: res.id, title: payload.title, description: payload.description,
                deadline: payload.deadline ? payload.deadline.replace('T', ' ') + ':00' : null,
                status: payload.status, comments: []
            });
            sortAndRenderTasks();
        }
    }).catch(err => console.error(err));
}

function addComment(taskId) {
    const input = document.getElementById(`c-input-${taskId}`);
    if (!input) return;
    const text = input.innerHTML.trim(); // Сохраняем HTML
    if (!text) return;
    input.innerHTML = '';

    const dlInput = document.getElementById(`c-dl-${taskId}`);
    let commentDeadline = null;
    if (dlInput && dlInput.value) {
        commentDeadline = dlInput.value.length === 16 ? dlInput.value + ':00' : dlInput.value;
        dlInput.value = '';
        const textInput = document.getElementById(`c-dl-text-${taskId}`);
        if (textInput) textInput.value = '';
        const row = document.getElementById(`c-dl-row-${taskId}`);
        const btn = document.getElementById(`clock-btn-${taskId}`);
        if (row) row.classList.remove('show');
        if (btn) btn.classList.remove('active');
    }

    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!task) return;
    task.comments = task.comments || [];
    const tempId = -Date.now();
    const timeStr = formatNowPretty();
    const tempComment = { id: tempId, text: text, time: timeStr, deadline: commentDeadline };
    task.comments.push(tempComment);

    const card = cardEl(taskId);
    if (card) {
        const list = card.querySelector('.comments-list');
        if (list) {
            const wrapper = document.createElement('div');
            wrapper.innerHTML = commentItemHtml(taskId, tempComment, new Date());
            list.appendChild(wrapper.firstElementChild);
        }
        updateCardOverdueState(taskId);
    }

    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'add', comment_text: text, comment_deadline: commentDeadline });
}

function formatNowPretty() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function deleteComment(taskId, commentId) {
    if (!confirm('Удалить комментарий?')) return;
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (task && task.comments) task.comments = task.comments.filter(c => String(c.id) !== String(commentId));
    const el = commentEl(taskId, commentId);
    if (el) el.remove();
    updateCardOverdueState(taskId);
    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'delete', comment_id: commentId });
}

function updateTaskInline(id, el, field) {
    const task = currentTasks.find(t => String(t.id) === String(id)); if (!task) return;
    let val = el.innerHTML;
    if (field === 'title' && !el.innerText.trim()) { el.innerHTML = task.title; return alert('Заголовок пуст!'); }
    task[field] = val;
    apiWrite(id, 'PUT', { id: task.id, [field]: val });
}

function updateTaskDeadlineInline(id, val) {
    const task = currentTasks.find(t => String(t.id) === String(id)); if (!task) return;
    const formatted = val ? val.replace('T', ' ') + ':00' : null;
    task.deadline = formatted;

    const card = cardEl(id);
    if (card) {
        const isOverdue = formatted && new Date(formatted) < new Date();
        const dateInput = card.querySelector('.native-dt-replacement');
        if (isOverdue) {
            card.classList.add('overdue');
            card.style.borderColor = 'var(--overdue-border)';
            if (dateInput) { dateInput.style.color = '#ff4a6b'; dateInput.style.borderColor = 'var(--overdue-border)'; }
        } else {
            card.classList.remove('overdue');
            card.style.borderColor = 'transparent';
            if (dateInput) { dateInput.style.color = 'var(--text)'; dateInput.style.borderColor = 'var(--border)'; }
        }
    }

    renderCalendar();

    apiWrite(id, 'PUT', { id: task.id, deadline: formatted })
        .then(() => {
            // Блокируем автообновление и сортировку до окончания записи
            if (pendingWrites === 0) {
                if (String(activeTaskId) !== String(id)) sortAndRenderTasks();
            }
        })
        .catch(err => console.error(err));
}

function deleteTask(id) {
    if (!confirm('Удалить?')) return;
    currentTasks = currentTasks.filter(t => String(t.id) !== String(id));
    const card = cardEl(id);
    if (card) card.remove();
    renderCalendar();
    apiWrite(id, 'DELETE', { id: id }).catch(err => console.error(err));
}

function exportToExcel() {
    let csvContent = "\uFEFFID;Название;Описание;Дедлайн;Чекбокс;Статус-Текст;Комментарии\n";
    currentTasks.forEach(task => {
        let commTexts = [];
        if (task.comments) task.comments.forEach(c => {
            const t = c.text ? c.text.replace(/<[^>]*>/g, '') : '';
            const a = c.audio ? '[аудио]' : '';
            const dl = c.deadline ? `[напоминание: ${c.deadline}]` : '';
            commTexts.push(`[${c.time}] ${t} ${a} ${dl}`.trim());
        });
        let cleanTitle = (task.title || "").replace(/<[^>]*>/g, '');
        let cleanDesc = (task.description || "").replace(/<[^>]*>/g, '');
        const state = parseTaskStatus(task.status);
        csvContent += `${task.id};"${cleanTitle.replace(/"/g, '""')}";"${cleanDesc.replace(/"/g, '""')}";"${task.deadline || ""}";"${state.checked ? "Выбрано" : "Нет"}";"${state.label.replace(/"/g, '""')}";"${commTexts.join(" | ").replace(/"/g, '""')}"\n`;
    });
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.setAttribute("download", "task_list.csv");
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
}

/* ============================================================
   Голос и Аудио
   ============================================================ */
let speechRec = null;
let speechTaskId = null;

function toggleSpeechToText(taskId) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { alert('Ваш браузер не поддерживает распознавание речи.'); return; }
    const btn = document.getElementById(`mic-btn-${taskId}`);
    const input = document.getElementById(`c-input-${taskId}`);

    if (speechRec && speechTaskId === taskId) { try { speechRec.stop(); } catch (e) {} return; }
    if (speechRec) { try { speechRec.stop(); } catch (e) {} }

    speechRec = new SR();
    speechRec.lang = 'ru-RU';
    speechRec.interimResults = false;
    speechRec.continuous = false;
    speechRec.onresult = (e) => {
        let txt = '';
        for (let i = e.resultIndex; i < e.results.length; i++) txt += e.results[i][0].transcript;
        if (input) input.innerText = (input.innerText ? input.innerText + ' ' : '') + txt.trim();
    };
    speechRec.onerror = (e) => console.warn('Speech error', e.error);
    speechRec.onend = () => { speechRec = null; speechTaskId = null; if (btn) btn.classList.remove('active'); };
    speechTaskId = taskId;
    btn.classList.add('active');
    speechRec.start();
}

const MAX_AUDIO_MS = 15000;
const audioStates = {};

async function toggleAudioRecord(taskId) {
    const btn = document.getElementById(`rec-btn-${taskId}`);
    const form = btn.parentElement;
    const state = audioStates[taskId];

    if (state && state.recorder && state.recorder.state === 'recording') { try { state.recorder.stop(); } catch (e) {} return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { alert('Микрофон недоступен.'); return; }

    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { alert('Не удалось получить доступ к микрофону: ' + e.message); return; }

    const chunks = [];
    const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    audioStates[taskId] = { recorder, chunks, timer: null, timerEl: null };

    const timerEl = document.createElement('span');
    timerEl.className = 'rec-timer';
    timerEl.textContent = '0:00';
    form.insertBefore(timerEl, btn);
    audioStates[taskId].timerEl = timerEl;

    const startTime = Date.now();
    audioStates[taskId].timer = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const s = Math.floor(elapsed / 1000);
        timerEl.textContent = `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
        if (elapsed >= MAX_AUDIO_MS) { try { recorder.stop(); } catch (e) {} }
    }, 200);

    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    recorder.onstop = () => {
        clearInterval(audioStates[taskId].timer);
        if (timerEl && timerEl.parentElement) timerEl.remove();
        btn.classList.remove('active');
        stream.getTracks().forEach(t => t.stop());

        const blob = new Blob(chunks, { type: mime || 'audio/webm' });
        if (blob.size === 0) return;
        const reader = new FileReader();
        reader.onloadend = () => { addAudioComment(taskId, String(reader.result).split(',')[1]); };
        reader.readAsDataURL(blob);
    };
    btn.classList.add('active');
    recorder.start();
}

function addAudioComment(taskId, base64) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!task) return;
    task.comments = task.comments || [];
    const tempId = -Date.now();
    const timeStr = formatNowPretty();

    let commentDeadline = null;
    const dlInput = document.getElementById(`c-dl-${taskId}`);
    if (dlInput && dlInput.value) {
        commentDeadline = dlInput.value.length === 16 ? dlInput.value + ':00' : dlInput.value;
        dlInput.value = '';
        const textInput = document.getElementById(`c-dl-text-${taskId}`);
        if (textInput) textInput.value = '';
        const row = document.getElementById(`c-dl-row-${taskId}`);
        const btn = document.getElementById(`clock-btn-${taskId}`);
        if (row) row.classList.remove('show');
        if (btn) btn.classList.remove('active');
    }

    const tempComment = { id: tempId, text: '', time: timeStr, audio: base64, deadline: commentDeadline };
    task.comments.push(tempComment);

    const card = cardEl(taskId);
    if (card) {
        const list = card.querySelector('.comments-list');
        if (list) {
            const wrapper = document.createElement('div');
            wrapper.innerHTML = commentItemHtml(taskId, tempComment, new Date());
            list.appendChild(wrapper.firstElementChild);
        }
        updateCardOverdueState(taskId);
    }

    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'add', comment_text: '', comment_audio: base64, comment_deadline: commentDeadline });
}

/* ============================================================
   Старт
   ============================================================ */
(async function boot() {
    if (!SPREADSHEET_ID) await askForSpreadsheetId();

    initSidebarPalette();
    initCalendar();
    await loadPeriods();
    await loadTasks();

    let lastPoll = Date.now();
    setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const ae = document.activeElement;
        if (ae && (ae.isContentEditable || ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
        if (pendingWrites > 0) return;
        // Блокируем автообновление, если открыта задача или пикер
        if (activeTaskId !== null || cpState !== null) return;
        if (Date.now() - lastPoll < 60000) return;
        lastPoll = Date.now();
        loadTasks();
        loadPeriods();
    }, 5000);
})();
