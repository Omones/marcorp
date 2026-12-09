let DEPLOYMENT_URL = localStorage.getItem('planer_deployment_url') || '';
const AUTH_TOKEN = 'MarcorpSecureKey2026';
const STORAGE_KEY = 'planer_spreadsheet_id';

let SPREADSHEET_ID = localStorage.getItem(STORAGE_KEY) || '';
let activeSyncCount = 0;
let pendingWrites = 0;
const pendingTasks = new Map();
const taskWriteQueues = new Map();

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
    if (!DEPLOYMENT_URL) {
        alert('URL скрипта не задан. Пожалуйста, обновите страницу и введите его.');
        throw new Error('No URL');
    }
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

function askForSpreadsheetId() {
    return new Promise(resolve => {
        const modal = document.getElementById('modalConnect');
        const ssIdInput = document.getElementById('ssIdInput');
        const urlInput = document.getElementById('urlInput');
        const err = document.getElementById('ssError');
        const btn = document.getElementById('ssSave');
        
        modal.style.display = 'flex';
        if (DEPLOYMENT_URL) urlInput.value = DEPLOYMENT_URL;
        if (SPREADSHEET_ID) ssIdInput.value = SPREADSHEET_ID;
        ssIdInput.focus();

        async function attempt() {
            const urlVal = urlInput.value.trim();
            const ssVal = ssIdInput.value.trim();
            if (!urlVal || !ssVal) { err.textContent = 'Заполните оба поля'; return; }
            
            err.textContent = 'Проверяем...';
            btn.disabled = true;
            
            const prevUrl = DEPLOYMENT_URL;
            const prevId = SPREADSHEET_ID;
            DEPLOYMENT_URL = urlVal;
            SPREADSHEET_ID = ssVal;
            
            try {
                const data = await apiCall('GET');
                if (data && data.error) {
                    err.textContent = data.error;
                    DEPLOYMENT_URL = prevUrl;
                    SPREADSHEET_ID = prevId;
                    btn.disabled = false;
                    return;
                }
                localStorage.setItem(STORAGE_KEY, ssVal);
                localStorage.setItem('planer_deployment_url', urlVal);
                modal.style.display = 'none';
                resolve(ssVal);
            } catch (e) {
                err.textContent = 'Сетевая ошибка: ' + e.message;
                DEPLOYMENT_URL = prevUrl;
                SPREADSHEET_ID = prevId;
                btn.disabled = false;
            }
        }
        btn.onclick = attempt;
    });
}

function disconnectSpreadsheet() {
    if (!confirm('Забыть текущую таблицу и ввести другую?')) return;
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem('planer_deployment_url');
    location.reload();
}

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

/* Календарь */
let calYear, calMonth;
let periods = [];

async function loadPeriods() {
    try {
        const data = await apiCall('GET_PERIODS');
        periods = Array.isArray(data) ? data : [];
    } catch (e) { periods = []; }
    renderPeriods();
    renderCalendar();
}
function savePeriodsToServer() { return apiCall('PUT_PERIODS', { periods: periods }); }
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
function calPrevMonth() { calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; } renderCalendar(); }
function calNextMonth() { calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; } renderCalendar(); }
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
        const titleAttr = tooltipParts.length ? ` title="${tooltipParts.join('\n\n').replace(/"/g, '&quot;')}"` : '';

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
function initCalendar() { const now = new Date(); calYear = now.getFullYear(); calMonth = now.getMonth(); initPeriodPalette(); }
