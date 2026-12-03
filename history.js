// history.js — 操作履歴・巻き戻し・ログの全件表示
// 1回の操作(クリック1回分の処理。選択ダイアログの待ちを含む)が終わるたびに局面を保存し、
// ログの各行がどの操作で出たかを記録する。ログの操作を選んで、その操作が終わった時点の局面まで巻き戻せる。
const MAX_HISTORY = 200; // 保持する局面の数(古いものから捨てる)
const SAVE_LIMIT = 2500000; // 保存データの上限(文字数)。超える場合は古い履歴から減らして保存する
let history = []; // [{ id, s }]  s: ログを除いた局面のJSON
let opBusy = false; // 操作の処理中(選択ダイアログの待ちを含む)

// いま進行中(または次)の操作の番号。ログの各行はこの番号(g)を持つ
function curOp() {
    return history.length ? history[history.length - 1].id + 1 : 0;
}
function snapshotString() {
    const rest = { ...state };
    delete rest.log;
    return JSON.stringify(rest);
}
function resetHistory() {
    history = [];
    updateHistoryButtons();
}
// 操作が終わった時点の局面を保存する。局面もログも変わらなかった操作(選択など)は保存しない
function commit() {
    if (!state)
        return;
    const s = snapshotString(), last = history[history.length - 1];
    const logged = state.log.length > 0 && state.log[0].g === curOp();
    if (!last || last.s !== s || logged) {
        history.push({ id: curOp(), s });
        if (history.length > MAX_HISTORY)
            history.splice(0, history.length - MAX_HISTORY);
    }
    updateHistoryButtons();
}
// ボタンやクリックから始まる処理は、すべてこれを通す。処理中の二重操作は無視する
async function operate(fn) {
    if (opBusy)
        return;
    opBusy = true;
    updateHistoryButtons();
    try {
        return await fn();
    }
    finally {
        opBusy = false;
        commit();
    }
}
// 指定した操作が終わった時点の局面に戻す。以降のログと履歴は削除する
function rewindTo(id) {
    if (!state || opBusy)
        return false;
    const i = history.findIndex(h => h.id === id);
    if (i < 0)
        return false;
    const kept = state.log.filter(e => e.g === undefined || e.g <= id);
    state = JSON.parse(history[i].s);
    state.log = kept;
    history.length = i + 1;
    selected = null;
    attack = null;
    render();
    updateHistoryButtons();
    if ($('logModal').style.display === 'flex')
        renderLogViewer();
    return true;
}
function undo() {
    if (!state || opBusy || history.length < 2) {
        notify('これ以上は戻せません');
        return false;
    }
    const id = history[history.length - 2].id;
    rewindTo(id);
    notify('1つ前の操作の終了時点に戻しました');
    return true;
}
function updateHistoryButtons() {
    $('undoBtn').disabled = !state || opBusy || history.length < 2;
    $('logBtn').disabled = !state;
}

// ---- ログの全件表示 ----
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// ログを操作ごとにまとめる(古い順)
function logGroups() {
    const groups = [];
    for (const e of [...state.log].reverse()) {
        const g = e.g ?? 0, last = groups[groups.length - 1];
        if (last && last.g === g)
            last.items.push(e);
        else
            groups.push({ g, n: e.n, items: [e] });
    }
    return groups;
}
function renderLogViewer() {
    if (!state)
        return;
    const q = $('logFilter').value.trim(), lastId = history.length ? history[history.length - 1].id : -1, groups = logGroups();
    $('logCount').textContent = `${state.log.length}行 · ${groups.length}操作`;
    let html = '';
    for (const grp of groups) {
        const items = q ? grp.items.filter(e => e.s.includes(q)) : grp.items;
        if (!items.length)
            continue;
        const current = grp.g === lastId, canRewind = history.some(h => h.id === grp.g);
        const tool = current ? '<span class="logbadge">現在の局面</span>' : canRewind ? `<button class="tiny" data-rewind="${grp.g}">ここまで戻す</button>` : '<span class="logmuted">巻き戻し不可</span>';
        html += `<section class="logop ${current ? 'current' : ''}"><div class="logophead"><span>${grp.g === 0 ? '開始時点' : `操作 ${grp.g}`}${grp.n ? ` · ターン${grp.n}` : ''}</span>${tool}</div>${items.map(e => `<div class="logline">${esc(e.s)}</div>`).join('')}</section>`;
    }
    $('logList').innerHTML = html || '<div class="logmuted">該当するログがありません</div>';
}
function logText() {
    return logGroups().map(grp => `■ ${grp.g === 0 ? '開始時点' : `操作 ${grp.g}`}${grp.n ? `（ターン${grp.n}）` : ''}\n${grp.items.map(e => e.s).join('\n')}`).join('\n');
}
function openLog() {
    if (!state)
        return;
    $('logFilter').value = '';
    renderLogViewer();
    $('logModal').style.display = 'flex';
    $('logList').scrollIntoView?.({ block: 'end' });
    const m = $('logModal').querySelector?.('.modal');
    if (m)
        m.scrollTop = m.scrollHeight;
}
$('logBtn').onclick = openLog;
$('logClose').onclick = () => $('logModal').style.display = 'none';
$('logFilter').oninput = renderLogViewer;
$('logCopy').onclick = async () => notify((await copyText(logText())) ? 'ログをコピーしました' : 'コピーできませんでした');
$('undoBtn').onclick = undo;
$('logList').addEventListener('click', e => {
    const b = e.target.closest('[data-rewind]');
    if (!b)
        return;
    const id = Number(b.dataset.rewind), n = history.filter(h => h.id > id).length;
    if (n > 1 && !confirm(`${n}個の操作を取り消して、この時点まで戻します。以降のログと履歴は削除されます。よろしいですか？`))
        return;
    if (rewindTo(id))
        notify('選んだ操作の終了時点に戻しました');
});
