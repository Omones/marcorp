let currentTasks = [];
let archivedTasks = [];
let activeTab = 'active';
let activeTaskId = null;
let activeTaskFixedIndex = -1;
let playedDeadlines = new Set();

/* Палитра */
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

/* Логика задач */
function mergeComments(localComments, serverComments) {
    const local = Array.isArray(localComments) ? localComments : [];
    const server = Array.isArray(serverComments) ? serverComments : [];
    const serverByUid = new Map(server.map(c => [c.uid, c]));
    const result = [];

    // Сначала идут серверные, но для тех, у кого есть локальное изменение текста (pending),
    // берём локальный текст
    server.forEach(sc => {
        const lc = local.find(x => x.uid === sc.uid);
        if (lc && lc._dirtyText) {
            result.push(Object.assign({}, sc, { text: lc.text }));
        } else {
            result.push(sc);
        }
    });

    // Добавляем локальные временные (id < 0), которых нет на сервере
    local.forEach(lc => {
        if (lc.id < 0 && !serverByUid.has(lc.uid)) result.push(lc);
    });

    return result;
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

    if (activeTaskId != null && activeTaskFixedIndex < 0) {
        activeTaskFixedIndex = currentTasks.findIndex(t => String(t.id) === String(activeTaskId));
    }

    const activeTask = activeTaskId != null
        ? currentTasks.find(t => String(t.id) === String(activeTaskId))
        : null;

    const fixedIndex = activeTaskFixedIndex;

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

    if (activeTask && fixedIndex >= 0) {
        const idxInSorted = toSort.findIndex(t => String(t.id) === String(activeTaskId));
        if (idxInSorted >= 0) toSort.splice(idxInSorted, 1);
        const insertAt = Math.min(fixedIndex, toSort.length);
        toSort.splice(insertAt, 0, activeTask);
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
        savedCommentText = activeInput.innerHTML;
    }

    // Сохраняем фокус в редактируемом комментарии
    let focusedCommentInfo = null;
    if (activeInput && activeInput.classList && activeInput.classList.contains('comment-text')) {
        const item = activeInput.closest('.comment-item');
        const card = activeInput.closest('.task-card');
        if (item && card) {
            focusedCommentInfo = {
                taskId: card.dataset.taskId,
                commentUid: item.dataset.commentUid
            };
        }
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
            
            if (!wasActive) {
                card.classList.add('active');
                activeTaskId = task.id;
                activeTaskFixedIndex = currentTasks.findIndex(t => String(t.id) === String(task.id));
            } else {
                activeTaskId = null;
                activeTaskFixedIndex = -1;
                sortAndRenderTasks();
            }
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
                restoredInput.innerHTML = savedCommentText; restoredInput.focus();
                const range = document.createRange(); const sel = window.getSelection();
                range.selectNodeContents(restoredInput); range.collapse(false);
                sel.removeAllRanges(); sel.addRange(range);
            }
        }
    });

    // Восстанавливаем фокус в редактируемом комментарии
    if (focusedCommentInfo) {
        const card = document.querySelector(`.task-card[data-task-id="${focusedCommentInfo.taskId}"]`);
        if (card) {
            const item = card.querySelector(`.comment-item[data-comment-uid="${focusedCommentInfo.commentUid}"]`);
            if (item) {
                const txt = item.querySelector('.comment-text');
                if (txt) {
                    txt.focus();
                    const range = document.createRange();
                    const sel = window.getSelection();
                    range.selectNodeContents(txt);
                    range.collapse(false);
                    sel.removeAllRanges();
                    sel.addRange(range);
                }
            }
        }
    }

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
    activeTaskFixedIndex = -1;
    sortAndRenderTasks();
}

function restoreTask(id) {
    if (!confirm('Восстановить задачу?')) return;
    apiCall('RESTORE', { id: id }).then(res => {
        if (res && res.error) alert(res.error);
        else loadTasks();
    }).catch(err => console.error(err));
}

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

function cardEl(taskId) { return document.querySelector(`.task-card[data-task-id="${taskId}"]`); }

function setStatusCircle(taskId, checked) {
    const card = cardEl(taskId); if (!card) return;
    const circle = card.querySelector('.status-circle');
    if (circle) circle.classList.toggle('checked', !!checked);
}

function setCardBg(taskId, color) {
    const card = cardEl(taskId); if (card) applyCardColor(card, color);
}

function updateScrollDownHint() {
    const hint = document.getElementById('scrollDownHint');
    if (!hint) return;
    const cards = document.querySelectorAll('.task-card');
    let anyBelow = false;
    const vh = window.innerHeight;
    cards.forEach(card => {
        if (!card.classList.contains('overdue') && !card.classList.contains('has-overdue-comment')) return;
        const rect = card.getBoundingClientRect();
        if (rect.top > vh - 40) anyBelow = true;
    });
    hint.classList.toggle('show', anyBelow);
}

function scrollToNextOverdue() {
    const cards = document.querySelectorAll('.task-card');
    const vh = window.innerHeight;
    for (const card of cards) {
        if (!card.classList.contains('overdue') && !card.classList.contains('has-overdue-comment')) continue;
        const rect = card.getBoundingClientRect();
        if (rect.top > vh - 40) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.classList.add('active');
            activeTaskId = parseInt(card.dataset.taskId);
            activeTaskFixedIndex = currentTasks.findIndex(t => String(t.id) === String(activeTaskId));
            break;
        }
    }
}
window.addEventListener('scroll', updateScrollDownHint, { passive: true });
window.addEventListener('resize', updateScrollDownHint);

setInterval(() => {
    if (activeTab !== 'active') return;
    const now = new Date();
    let changed = false;
    currentTasks.forEach(task => {
        const card = cardEl(task.id);
        if (!card) return;
        const isOverdue = task.deadline && new Date(task.deadline.replace(' ', 'T')) < now;
        const hasOverdue = taskHasOverdueComment(task);
        if (card.classList.contains('overdue') !== !!isOverdue) {
            card.classList.toggle('overdue', !!isOverdue);
            changed = true;
        }
        if (card.classList.contains('has-overdue-comment') !== hasOverdue) {
            card.classList.toggle('has-overdue-comment', hasOverdue);
            changed = true;
        }
    });
    if (changed) updateScrollDownHint();
}, 60000);
