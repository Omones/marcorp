let currentTasks = [];
let archivedTasks = [];
let activeTab = 'active';
let activeTaskId = null;
let playedDeadlines = new Set();
let periods = []; // Используется в core.js

// Вспомогательные функции
function mergeComments(localComments, serverComments) {
    const local = Array.isArray(localComments) ? localComments : [];
    const server = Array.isArray(serverComments) ? serverComments : [];
    const serverUids = new Set(server.map(c => c.uid));
    const pendingLocal = local.filter(c => c.id < 0 && !serverUids.has(c.uid));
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

        if (!archData || !archData.error) archivedTasks = Array.isArray(archData) ? archData : [];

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
    if (activeTab === 'archive') { renderTasks(); return; }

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

function parseTaskStatus(statusStr) { /* ... */ }
function parseCommentDeadline(deadlineStr) { /* ... */ }
function taskHasOverdueComment(task) { /* ... */ }
function formatCommentDeadlineShort(deadlineStr) { /* ... */ }
function formatFullDeadline(deadlineStr) { /* ... */ }
function toLocalInputValue(deadlineStr) { /* ... */ }

function commentItemHtml(taskId, c, now) {
    const cDl = parseCommentDeadline(c.deadline);
    const cOverdue = cDl && cDl < now;
    let inner = `<div class="comment-content">`;
    inner += `<span class="comment-text" contenteditable="true"
                onblur="updateCommentText('${taskId}', '${c.uid}', this)"
                onkeydown="handleCommentTextKey(event, '${taskId}', '${c.uid}', this)"
              >${c.text || ''}</span>`;
    inner += `<div class="comment-meta-row">`;
    inner += `<span class="comment-time">${c.time}</span>`;
    if (c.deadline) {
        inner += `<span class="comment-deadline-wrap">
            <span class="comment-deadline ${cOverdue ? 'overdue' : ''}" data-cdl="${c.uid}"
                title="Нажмите, чтобы изменить напоминание"
                onclick="event.stopPropagation();startEditCommentDeadline('${taskId}', '${c.uid}', this)"
            >⏰ ${formatCommentDeadlineShort(c.deadline)}</span>
            <button class="comment-deadline-clear" title="Убрать напоминание"
                onclick="event.stopPropagation();clearCommentDeadline('${taskId}', '${c.uid}')">✕</button>
        </span>`;
    } else {
        inner += `<span class="comment-deadline-wrap">
            <span class="comment-deadline ${cOverdue ? 'overdue' : ''}" data-cdl="${c.uid}"
                title="Добавить напоминание" style="opacity:.7"
                onclick="event.stopPropagation();startEditCommentDeadline('${taskId}', '${c.uid}', this)"
            >⏰ + напоминание</span>
        </span>`;
    }
    inner += `</div>`;
    if (c.audio) inner += `<audio controls src="data:audio/webm;base64,${c.audio}" style="height:28px;max-width:220px;margin-top:4px;"></audio>`;
    inner += `</div>`;
    return `<div class="comment-item ${cOverdue ? 'overdue' : ''}" data-comment-uid="${c.uid}">
        ${inner}
        <button class="btn-comment-del" onclick="event.stopPropagation();deleteComment('${taskId}', '${c.uid}')">✕</button>
    </div>`;
}

function applyCardColor(card, color) {
    card.style.backgroundColor = color;
    if (isLightColor(color)) card.classList.add('light-bg');
    else card.classList.remove('light-bg');
}

function renderTasks() {
    // Сохранение ввода
    const activeInput = document.activeElement;
    let savedCommentText = ''; let savedInputTaskId = null;
    if (activeInput && activeInput.classList.contains('comment-input')) {
        savedInputTaskId = parseInt(activeInput.id.replace('c-input-', ''));
        savedCommentText = activeInput.innerHTML;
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
                </div>`;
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
                </div>`;
        }
        container.appendChild(card);

        if (savedInputTaskId === task.id) {
            const restoredInput = document.getElementById(`c-input-${task.id}`);
            if (restoredInput) {
                restoredInput.innerHTML = savedCommentText; restoredInput.focus();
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

function restoreTask(id) {
    if (!confirm('Восстановить задачу?')) return;
    apiCall('RESTORE', { id: id }).then(res => {
        if (res && res.error) alert(res.error);
        else loadTasks();
    }).catch(err => console.error(err));
}

/* Кастомный пикер */
let cpState = null;
let activeTriggerInput = null;
function closeCustomPicker(save = false) { /* ... */ }
function openCustomPicker(triggerInput, hiddenInputId) { /* ... */ }
function renderCustomPicker() { /* ... */ }

function startEditCommentDeadline(taskId, commentUid, badgeEl) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    const c = task && task.comments ? task.comments.find(x => x.uid === commentUid) : null;
    if (!c) return;
    const tempId = `temp-dl-${Date.now()}`;
    const hiddenInput = document.createElement('input');
    hiddenInput.type = 'hidden'; hiddenInput.id = tempId;
    hiddenInput.value = c.deadline ? toLocalInputValue(c.deadline) : '';
    document.body.appendChild(hiddenInput);

    const trigger = document.createElement('div');
    trigger.className = 'native-dt-replacement';
    trigger.style.position = 'absolute'; trigger.style.opacity = '0'; trigger.style.pointerEvents = 'none';
    const rect = badgeEl.getBoundingClientRect();
    trigger.style.left = rect.left + 'px'; trigger.style.top = rect.top + 'px';
    trigger.style.width = rect.width + 'px'; trigger.style.height = rect.height + 'px';
    document.body.appendChild(trigger);

    hiddenInput.addEventListener('change', () => {
        const newVal = hiddenInput.value;
        const newDeadline = newVal ? (newVal.length === 16 ? newVal + ':00' : newVal) : null;
        c.deadline = newDeadline;
        updateCommentDom(taskId, commentUid);
        apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'set_deadline', comment_uid: commentUid, comment_deadline: newDeadline });
        hiddenInput.remove(); trigger.remove();
    }, { once: true });

    openCustomPicker(trigger, tempId);
    cpState.isTemp = true;
}

/* Палитра */
let activePalettePortal = null;
let activePaletteTaskId = null;
function closePalettePortal() { /* ... */ }
function onDocMouseDownForPalette(e) { /* ... */ }
function onKeyDownForPalette(e) { /* ... */ }
function openPalettePortal(ev, taskId) { /* ... */ }

/* Действия */
function setStatusCircle(taskId, checked) { /* ... */ }
function setCardBg(taskId, color) { /* ... */ }
function updateCardOverdueState(taskId) { /* ... */ }
function updateCommentDom(taskId, commentUid) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!task || !task.comments) return;
    const c = task.comments.find(x => x.uid === commentUid);
    const el = document.querySelector(`.comment-item[data-comment-uid="${commentUid}"]`);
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
                <span class="comment-deadline ${cOverdue ? 'overdue' : ''}" data-cdl="${c.uid}"
                    title="Нажмите, чтобы изменить напоминание"
                    onclick="event.stopPropagation();startEditCommentDeadline('${taskId}', '${commentUid}', this)"
                >⏰ ${formatCommentDeadlineShort(c.deadline)}</span>
                <button class="comment-deadline-clear" title="Убрать напоминание"
                    onclick="event.stopPropagation();clearCommentDeadline('${taskId}', '${commentUid}')">✕</button>
            </span>`;
        } else {
            html += `<span class="comment-deadline-wrap">
                <span class="comment-deadline" data-cdl="${c.uid}"
                    title="Добавить напоминание" style="opacity:.7"
                    onclick="event.stopPropagation();startEditCommentDeadline('${taskId}', '${commentUid}', this)"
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

function toggleTaskStatus(id) { /* ... */ }
function changeTaskColor(id, colorValue) { /* ... */ }
function updateTaskLabelInline(id, el) { /* ... */ }
function handleCommentKey(e, taskId) { /* ... */ }
function handleCommentTextKey(e, taskId, commentUid, el) { /* ... */ }
function toggleCommentDeadlineInput(taskId) { /* ... */ }

function clearCommentDeadline(taskId, commentUid) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    const c = task && task.comments ? task.comments.find(x => x.uid === commentUid) : null;
    if (!c) return;
    c.deadline = null;
    updateCommentDom(taskId, commentUid);
    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'set_deadline', comment_uid: commentUid, comment_deadline: null });
}

function updateCommentText(taskId, commentUid, el) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!task || !task.comments) return;
    const c = task.comments.find(x => x.uid === commentUid);
    if (!c) return;

    let newHtml = el.innerHTML.replace(/\r\n?/g, '\n').trim();
    if (newHtml === (c.text || '')) return;
    newHtml = newHtml.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
                     .replace(/ on\w+="[^"]*"/gi, '')
                     .replace(/ on\w+='[^']*'/gi, '');
    if (!newHtml && !c.audio) { el.innerHTML = c.text || ''; return; }
    c.text = newHtml;
    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'edit_text', comment_uid: commentUid, comment_text: newHtml });
}

function addTask() { /* ... */ }
function addComment(taskId) {
    const input = document.getElementById(`c-input-${taskId}`);
    if (!input) return;
    const text = input.innerHTML.trim();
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
    const tempUid = 'tmp-' + Date.now();
    const tempComment = { id: -Date.now(), uid: tempUid, text: text, time: formatNowPretty(), deadline: commentDeadline };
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

function formatNowPretty() { const d = new Date(); const pad = n => String(n).padStart(2, '0'); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function deleteComment(taskId, commentUid) {
    if (!confirm('Удалить комментарий?')) return;
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (task && task.comments) task.comments = task.comments.filter(c => c.uid !== commentUid);
    const el = document.querySelector(`.comment-item[data-comment-uid="${commentUid}"]`);
    if (el) el.remove();
    updateCardOverdueState(taskId);
    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'delete', comment_uid: commentUid });
}

function updateTaskInline(id, el, field) { /* ... */ }

function updateTaskDeadlineInline(id, val) {
    const task = currentTasks.find(t => String(t.id) === String(id)); if (!task) return;
    const formatted = val ? val.replace('T', ' ') + ':00' : null;
    task.deadline = formatted;

    const card = cardEl(id);
    if (card) {
        const isOverdue = formatted && new Date(formatted) < new Date();
        const dateInput = card.querySelector('.native-dt-replacement');
        if (isOverdue) {
            card.classList.add('overdue'); card.style.borderColor = 'var(--overdue-border)';
            if (dateInput) { dateInput.style.color = '#ff4a6b'; dateInput.style.borderColor = 'var(--overdue-border)'; }
        } else {
            card.classList.remove('overdue'); card.style.borderColor = 'transparent';
            if (dateInput) { dateInput.style.color = 'var(--text)'; dateInput.style.borderColor = 'var(--border)'; }
        }
    }
    renderCalendar();
    apiWrite(id, 'PUT', { id: task.id, deadline: formatted }).then(() => {
        if (pendingWrites === 0 && String(activeTaskId) !== String(id)) sortAndRenderTasks();
    }).catch(err => console.error(err));
}

function deleteTask(id) {
    if (!confirm('Удалить?')) return;
    currentTasks = currentTasks.filter(t => String(t.id) !== String(id));
    const card = cardEl(id); if (card) card.remove();
    renderCalendar();
    apiWrite(id, 'DELETE', { id: id }).catch(err => console.error(err));
}

function exportToExcel() { /* ... */ }

/* Голос и Аудио */
let speechRec = null, speechTaskId = null;
function toggleSpeechToText(taskId) { /* ... */ }
const MAX_AUDIO_MS = 15000; const audioStates = {};
async function toggleAudioRecord(taskId) { /* ... */ }
function addAudioComment(taskId, base64) { /* ... */ }

/* Старт */
(async function boot() {
    if (!SPREADSHEET_ID) await askForSpreadsheetId();
    initSidebarPalette(); initCalendar();
    await loadPeriods(); await loadTasks();

    let lastPoll = Date.now();
    setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const ae = document.activeElement;
        if (ae && (ae.isContentEditable || ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
        if (pendingWrites > 0 || cpState !== null) return; // Жесткая блокировка
        if (Date.now() - lastPoll < 60000) return;
        lastPoll = Date.now();
        loadTasks(); loadPeriods();
    }, 5000);
})();
