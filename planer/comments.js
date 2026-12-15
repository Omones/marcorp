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

function stripCommentTags(s) {
    return String(s || '')
        .replace(/\s*\|\|AUDIO:[^|]*/g, '')
        .replace(/\s*\|\|DEADLINE:[^|]*/g, '')
        .replace(/\s*\|\|UID:[^|]*/g, '')
        .trim();
}

function commentItemHtml(taskId, c, now) {
    const cDl = parseCommentDeadline(c.deadline);
    const cOverdue = cDl && cDl < now;
    const displayText = stripCommentTags(c.text || '');

    let inner = `<div class="comment-content">`;
    inner += `<span class="comment-text" contenteditable="true"
                onblur="updateCommentText('${taskId}', '${c.uid}', this)"
                onkeydown="handleCommentTextKey(event, '${taskId}', '${c.uid}', this)"
              >${displayText}</span>`;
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

function updateCardOverdueState(taskId) {
    const card = cardEl(taskId);
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!card || !task) return;
    card.classList.toggle('has-overdue-comment', taskHasOverdueComment(task));
    const isOverdue = task.deadline && new Date(task.deadline) < new Date();
    card.classList.toggle('overdue', !!isOverdue);
    updateScrollDownHint();
}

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
    const displayText = stripCommentTags(c.text || '');
    if (txtEl && txtEl.innerHTML !== displayText) txtEl.innerHTML = displayText;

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

function handleCommentKey(e, taskId) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addComment(taskId); } }

function handleCommentTextKey(e, taskId, commentUid, el) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); el.blur(); }
    if (e.key === 'Escape') {
        const task = currentTasks.find(t => String(t.id) === String(taskId));
        const c = task && task.comments ? task.comments.find(x => x.uid === commentUid) : null;
        if (c) el.innerHTML = stripCommentTags(c.text || '');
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

function clearCommentDeadline(taskId, commentUid) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    const c = task && task.comments ? task.comments.find(x => x.uid === commentUid) : null;
    if (!c) return;
    c.deadline = null;
    updateCommentDom(taskId, commentUid);
    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'set_deadline', comment_uid: commentUid, comment_deadline: null });
}

const unsentCommentEdits = new Map();

function updateCommentText(taskId, commentUid, el) {
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    if (!task || !task.comments) return;
    const c = task.comments.find(x => x.uid === commentUid);
    if (!c) return;

    let newHtml = el.innerHTML.replace(/\r\n?/g, '\n').trim();
    newHtml = stripCommentTags(newHtml);
    const oldClean = stripCommentTags(c.text || '');
    if (newHtml === oldClean) return;
    newHtml = newHtml.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
                       .replace(/ on\w+="[^"]*"/gi, '')
                       .replace(/ on\w+='[^']*'/gi, '');
    if (!newHtml && !c.audio) { el.innerHTML = oldClean; return; }

    c.text = newHtml;
    c._dirtyText = true;

    const payload = {
        _method: 'PUT',
        token: AUTH_TOKEN,
        spreadsheetId: SPREADSHEET_ID,
        id: taskId,
        comment_action: 'edit_text',
        comment_uid: commentUid,
        comment_text: newHtml
    };
    const key = `${taskId}_${commentUid}`;
    unsentCommentEdits.set(key, payload);

    apiWrite(taskId, 'PUT', {
        id: taskId,
        comment_action: 'edit_text',
        comment_uid: commentUid,
        comment_text: newHtml
    }).then(res => {
        if (res && res.error) {
            alert('Ошибка сохранения комментария: ' + res.error);
            return;
        }
        const cur = unsentCommentEdits.get(key);
        if (cur && cur.comment_text === newHtml) unsentCommentEdits.delete(key);
        delete c._dirtyText;
    }).catch(err => {
        console.error('edit_text error', err);
        alert('Сетевая ошибка при сохранении комментария');
    });
}

function addComment(taskId) {
    const input = document.getElementById(`c-input-${taskId}`);
    if (!input) return;
    const text = stripCommentTags(input.innerHTML);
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

    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'add', comment_text: text, comment_deadline: commentDeadline, comment_uid: tempUid });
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

function flushUnsentCommentEdits() {
    if (unsentCommentEdits.size === 0) return;
    unsentCommentEdits.forEach(payload => {
        try {
            const blob = new Blob([JSON.stringify(payload)], { type: 'text/plain;charset=utf-8' });
            navigator.sendBeacon(DEPLOYMENT_URL, blob);
        } catch (e) {}
    });
    unsentCommentEdits.clear();
}

window.addEventListener('beforeunload', (e) => {
    if (unsentCommentEdits.size > 0) {
        flushUnsentCommentEdits();
        e.preventDefault();
        e.returnValue = '';
    }
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushUnsentCommentEdits();
});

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

function startEditCommentDeadline(taskId, commentUid, badgeEl) {
    document.querySelectorAll('.comment-deadline-input').forEach(inp => {
        if (inp.dataset.temp === '1') inp.remove();
    });
    const task = currentTasks.find(t => String(t.id) === String(taskId));
    const c = task && task.comments ? task.comments.find(x => x.uid === commentUid) : null;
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
        updateCommentDom(taskId, commentUid);
        apiWrite(taskId, 'PUT', {
            id: taskId, comment_action: 'set_deadline', comment_uid: commentUid, comment_deadline: newDeadline
        });
        hiddenInput.remove();
        trigger.remove();
    }, { once: true });

    openCustomPicker(trigger, tempId);
    cpState.isTemp = true;
}

let speechRec = null, speechTaskId = null;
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

const MAX_AUDIO_MS = 15000; const audioStates = {};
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
    const tempUid = 'tmp-' + Date.now();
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

    const tempComment = { id: -Date.now(), uid: tempUid, text: '', time: timeStr, audio: base64, deadline: commentDeadline };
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

    apiWrite(taskId, 'PUT', { id: taskId, comment_action: 'add', comment_text: '', comment_audio: base64, comment_deadline: commentDeadline, comment_uid: tempUid });
}

(async function boot() {
    if (!SPREADSHEET_ID || !DEPLOYMENT_URL) await askForSpreadsheetId();
    initSidebarPalette(); initCalendar();
    await loadPeriods(); await loadTasks();

    let lastPoll = Date.now();
    setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const ae = document.activeElement;
        if (ae && (ae.isContentEditable || ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
        if (pendingWrites > 0 || cpState !== null) return;
        if (Date.now() - lastPoll < 60000) return;
        lastPoll = Date.now();
        loadTasks();
        loadPeriods();
    }, 5000);
})();
