const DEPLOYMENT_URL = 'https://script.google.com/macros/s/AKfycbxGpVq2N-vU4SPwXtJRPrC174780v6YgE5TI2ceP8IFaouenKKSEiUT6JlAU9s3pmhhEA/exec';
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

let calYear, calMonth;
async function loadPeriods() {
    try {
        const data = await apiCall('GET_PERIODS');
        periods = Array.isArray(data) ? data : [];
    } catch (e) { periods = []; }
    renderPeriods();
    renderCalendar();
}
function savePeriodsToServer() { return apiWrite('periods', 'PUT_PERIODS', { periods: periods }); }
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
function renderCalendar() { /* ... код рендера календаря ... */ }
function initCalendar() { const now = new Date(); calYear = now.getFullYear(); calMonth = now.getMonth(); initPeriodPalette(); }
function switchTab(tab) { activeTab = tab; renderTasks(); }
