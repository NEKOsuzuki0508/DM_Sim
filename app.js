// app.js — 状態、画面の描画、クリック処理、デッキ編集、保存/読込
// 読み込み順: cards.js(カードのデータと効果) → app.js → history.js → abilities.js(効果の実行エンジン) → effects.js(戦闘・ターン進行などのルール)
const STEPS = ['開始', 'ドロー', 'マナ', 'メイン', '攻撃'];
let state = null, selected = null, attack = null, toastTimer;
const $ = id => document.getElementById(id);
// 設定(自動進行・マナの支払い方)。localStorage に保存する
const SETTINGS_KEY = 'dm-sao-settings';
const settings = { autoEnd: true, payment: 'smart' };
try {
    Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
}
catch { }
settings.autoEnd = settings.autoEnd !== false;
if (!['smart', 'manual', 'first'].includes(settings.payment))
    settings.payment = 'smart';
function saveSettings() {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    }
    catch { }
}
const CARD_BY_ID = new Map(CATALOG.map(c => [c.id, c]));
function card(id) {
    return CARD_BY_ID.get(id);
}
function faceCard(x) {
    let c = card(typeof x === 'string' ? x : x.id);
    return c?.faces ? c.faces[x.face || 0] : c;
}
const CIV_COLORS = { '光': '#f2d479', '水': '#77c7ff', '闇': '#bb9bff', '火': '#ff966b', '自然': '#83d6a0' };
function civHTML(c) {
    return `<span class="civilities">${c.civilizations.map(v => `<i class="civ" style="--civ-color:${CIV_COLORS[v] || '#aab7c9'}">${v}</i>`).join('')}</span>`;
}
function freshDeck() {
    let ids = CATALOG.filter(c => c.deckZone !== 'extra' && (c.kind === 'creature' || c.kind === 'spell' || c.kind === 'double')).slice(0, 10).map(c => c.id);
    return ids.flatMap(id => Array(4).fill(id));
}
function player(name, deck, extra = []) {
    return { name, deck: shuffle(deck.map(id => ({ id, uid: uuid() }))), hand: [], mana: [], field: [], grave: [], gr: [], shields: [], extra: extra.map(id => ({ id, uid: uuid() })), charged: false };
}
function uuid() {
    return (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2);
}
function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
        let j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}
function startGame(deck, extras = []) {
    resetHistory();
    state = { players: [player('あなた', deck, extras), player('対戦相手', freshDeck(), [])], turn: 0, startingPlayer: 0, turnNo: 1, step: 0, log: [], winner: null };
    state.players.forEach(p => {
        for (let n = 0; n < 5; n++)
            p.shields.push(p.deck.pop());
        for (let n = 0; n < 5; n++)
            p.hand.push(p.deck.pop());
    });
    log('対戦開始。あなたのターンです。最初のドローはありません。');
    render();
    if (typeof effectAutoProgress === 'function')
        effectAutoProgress();
    commit();
}
const MAX_LOG = 5000; // 保持するログの行数(古いものから捨てる)
// g: この行を出した操作の番号(巻き戻しに使う) / n: そのときのターン数
function log(s) {
    state.log.unshift({ s, t: Date.now(), g: curOp(), n: state.turnNo });
    if (state.log.length > MAX_LOG)
        state.log.length = MAX_LOG;
}
function notify(s) {
    let el = $('toast');
    el.textContent = s;
    el.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.style.display = 'none', 2200);
}
function titleStep() {
    return ['ターン開始', 'ドローステップ', 'マナチャージ', 'メインステップ', '攻撃ステップ'][state.step];
}
function render() {
    if (!state)
        return;
    let me = state.turn;
    $('turnNo').textContent = state.turnNo;
    $('turnPlayer').textContent = state.players[me].name;
    $('stepTitle').textContent = titleStep();
    $('endTurn').disabled = state.winner !== null;
    $('advance').disabled = state.winner !== null;
    $('phaseBar').innerHTML = STEPS.map((x, i) => `<span class="phasechip ${i === state.step ? 'active' : ''}">${String(i + 1).padStart(2, '0')} / ${x}</span>`).join('');
    $('board').innerHTML = playerHTML(state.players[me], me);
    $('turnInfo').textContent = `${state.turnNo}ターン · ${state.players[me].name}`;
    renderResult();
}
// 勝敗が決まったら結果バナーを表示する
function renderResult() {
    let banner = $('resultBanner'), won = state.winner;
    banner.hidden = won === null;
    if (won === null)
        return;
    banner.className = 'result' + (won === 0 ? '' : ' lose');
    $('resultTitle').textContent = won === 0 ? '🏆 あなたの勝利' : 'あなたの敗北';
    $('resultDetail').textContent = `${state.turnNo}ターン${state.winReason ? ' · ' + state.winReason : ''}`;
}
function resultText() {
    let p = state.players[0], won = state.winner === 0, lines = [];
    lines.push(`【対戦結果】${won ? 'あなたの勝利' : 'あなたの敗北'}（${state.turnNo}ターン${state.winReason ? '・' + state.winReason : ''}）`);
    lines.push(`最終局面: 山札${p.deck.length} / 手札${p.hand.length} / マナ${p.mana.length} / バトルゾーン${p.field.length} / 墓地${p.grave.length} / シールド${p.shields.length}`);
    lines.push('--- 経過(古い順) ---');
    [...state.log].reverse().forEach(e => lines.push(e.s));
    return lines.join('\n');
}
async function copyText(t) {
    try {
        await navigator.clipboard.writeText(t);
        return true;
    }
    catch {
        let ta = document.createElement('textarea');
        ta.value = t;
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        }
        catch { }
        ta.remove();
        return ok;
    }
}
function cardHTML(x, zone, owner) {
    let c = faceCard(x), physical = card(x.id), tapped = x.tapped ? 'tap' : '', effective = zone === 'field' && c.kind === 'creature' && typeof effectKeywords === 'function' ? effectKeywords(x, owner) : [], power = zone === 'field' && c.kind === 'creature' && typeof effectPower === 'function' ? effectPower(x, owner) : c.power;
    return `<div class="card ${tapped}" data-card="1" data-zone="${zone}" data-owner="${owner}" data-uid="${x.uid}"><span class="ct">${c.name}</span>${civHTML(c)}<span class="cm">COST ${c.cost}${physical.faces ? ` · ${x.face ? '裏面' : '表面'}` : ''}</span>${power ? `<span class="cp">${power.toLocaleString()} POWER</span>` : ''}${effective.length ? `<span class="granted">能力 ${effective.join(' · ')}</span>` : ''}<span class="smalltext">${c.text.join('　')}</span></div>`;
}
function playerHTML(p, i) {
    let active = i === state.turn;
    return `<section class="playfield ${active ? '' : 'opponent'}"><div class="zonepanel battlepanel"><div class="zonetitle"><span>バトルゾーン (${p.field.length})</span><span class="zonetools">${active ? '自分のターン' : ''}</span></div><div class="zonecards battlecards">${p.field.length ? p.field.map(x => cardHTML(x, 'field', i)).join('') : '<div class="empty">バトルゾーン</div>'}</div></div><div class="midzones"><div class="zonepanel shieldpanel"><div class="zonetitle"><span>シールドゾーン (${p.shields.length})</span>${active ? '<span class="zonetools">クリックでブレイク</span>' : ''}</div><div class="shieldstack">${p.shields.map((x, n) => `<button type="button" class="shieldback" data-shield-break="${x.uid}" data-owner="${i}" title="自分のシールドをブレイク（${n + 1}枚目）"><span>◆</span></button>`).join('') || '<div class="zoneempty">シールドなし</div>'}</div></div><div class="zonepanel manapanel"><div class="zonetitle">マナゾーン (${p.mana.length})</div><div class="zonecards manacards">${p.mana.map(x => cardHTML(x, 'mana', i)).join('') || '<div class="zoneempty">マナゾーン</div>'}</div></div><div class="smallzones"><div class="zonepanel stackpanel"><div class="zonetitle">山札 (${p.deck.length})</div><div class="deckstack"><span>${p.deck.length}</span></div></div><div class="zonepanel stackpanel"><div class="zonetitle">墓地 (${p.grave.length})</div><div class="zonecards gravecards">${p.grave.length ? p.grave.slice(-4).map(x => cardHTML(x, 'grave', i)).join('') : '<div class="zoneempty">空</div>'}</div></div><div class="zonepanel stackpanel"><div class="zonetitle">超GR (${(p.gr || []).length})</div><div class="deckstack grstack"><span>${(p.gr || []).length}</span></div></div><div class="zonepanel stackpanel"><div class="zonetitle">超次元 (${p.extra.length})</div><button type="button" class="deckstack extrastack" data-extra-list="${i}" title="超次元カード一覧を開く"><span>${p.extra.length}</span><small>一覧</small></button></div></div></div><div class="zonepanel handpanel"><div class="zonetitle">手札 (${p.hand.length}) ${active ? '<span class="zonetools">カードを選択して操作</span>' : ''}</div>${active ? `<div class="zonecards handcards">${p.hand.map(x => cardHTML(x, 'hand', i)).join('') || '<div class="zoneempty">手札がありません</div>'}</div><div class="actionrow" id="actionrow">${selected ? actionsHTML() : ''}</div>` : '<div class="zonecards handcards">手番のプレイヤーに切り替わると確認できます</div>'}</div><details class="eventhistory"><summary>最近の処理</summary><div class="log">${state.log.slice(0, 8).map((e, k) => `<div class="${k === 0 ? 'new' : ''}">${e.s}</div>`).join('')}</div></details></section>`;
}
function showExtraList(owner) {
    let p = state.players[owner];
    $('dialogContent').innerHTML = `<div class="eyebrow">EXTRA DECK</div><h3>超次元ゾーン (${p.extra.length})</h3><div class="extra-popup-list">${p.extra.map(x => {
        let c = faceCard(x), physical = card(x.id);
        return `<button type="button" class="extra-popup-item" data-extra-pick="${x.uid}"><span>${civHTML(c)}<b>${c.name}</b></span><small>コスト ${c.cost}${physical.faces ? ` · ${physical.faces.map((f, n) => `${n ? '裏面' : '表面'}：${f.name}`).join(' / ')}` : ''}</small></button>`;
    }).join('') || '<div class="zoneempty">超次元ゾーンは空です</div>'}</div>`;
    $('overlay').style.display = 'flex';
    document.querySelectorAll('[data-extra-pick]').forEach(el => el.onclick = () => {
        $('overlay').style.display = 'none';
        selectCard('extra', owner, el.dataset.extraPick);
    });
}
function selectCard(zone, owner, uid) {
    if (owner !== state.turn && zone !== 'field') {
        notify('相手のカードは操作できません');
        return;
    }
    selected = uid;
    render();
}
function dialogPick(title, items, extra = []) {
    $('dialogContent').innerHTML = `<h3>${title}</h3><div class="pickgrid">${[...items, ...extra].map((x, i) => `<button data-pick="${i}">${x.label}</button>`).join('')}</div>`;
    $('overlay').style.display = 'flex';
    document.querySelectorAll('[data-pick]').forEach((b, i) => b.onclick = () => {
        $('overlay').style.display = 'none';
        [...items, ...extra][i].fn();
    });
}
function showDeck() {
    let deck = deckDraft, extraList = deckDraftExtra;
    $('deckContent').innerHTML = `<div><div class="fieldlabel"><span>あなたのデッキ</span><b class="mono">${deck.length} / 40 · 超次元 ${extraList.length} / 8</b></div><div class="decklist">${deckCounts(deck).map(([id, n]) => `<div class="deckrow"><span>${card(id).name}</span><span class="mono">×${n}</span><button class="tiny" data-remove="${id}">−</button></div>`).join('') || '<div class="empty">カードを追加してください</div>'}</div><div class="rule"></div><div class="fieldlabel"><span>超次元ゾーン</span><span>${extraList.length} / 8</span></div><div class="decklist">${deckCounts(extraList).map(([id, n]) => `<div class="deckrow"><span>${card(id).name}</span><span class="mono">×${n}</span><button class="tiny" data-remove-extra="${id}">−</button></div>`).join('') || '<div class="empty">超次元カードを選んで追加</div>'}</div><div class="rule"></div><div class="catalog">${CATALOG.map(c => `<div class="catalogitem"><b>${civHTML(c)}${c.name} <span class="mono" style="color:var(--gold)">${c.cost}</span></b><p>${(c.faces ? c.faces.map(f => f.name + '：' + f.text.join(' ')).join(' ／ ') : c.text.join(' '))}</p>${c.deckZone === 'extra' ? `<button class="tiny" data-extra="${c.id}">＋ 超次元</button>` : `<button class="tiny" data-add="${c.id}">＋ デッキ</button>`}</div>`).join('')}</div><div class="actionrow"><button class="primary" id="startSolo">このデッキで対戦開始</button></div></div>`;
    $('deckModal').style.display = 'flex';
    document.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
        let id = b.dataset.add;
        if (deckDraft.length >= 40 || deckDraft.filter(x => x === id).length >= 4) {
            notify('40枚上限または同名4枚上限です');
            return;
        }
        deckDraft.push(id);
        showDeck();
    });
    document.querySelectorAll('[data-extra]').forEach(b => b.onclick = () => {
        let id = b.dataset.extra;
        if (deckDraftExtra.length >= 8 || deckDraftExtra.filter(x => x === id).length >= 4) {
            notify('超次元は8枚まで、同名は4枚までです');
            return;
        }
        deckDraftExtra.push(id);
        showDeck();
    });
    document.querySelectorAll('[data-remove-extra]').forEach(b => b.onclick = () => {
        let id = b.dataset.removeExtra, k = deckDraftExtra.lastIndexOf(id);
        if (k >= 0)
            deckDraftExtra.splice(k, 1);
        showDeck();
    });
    document.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => {
        let id = b.dataset.remove, k = deckDraft.lastIndexOf(id);
        if (k >= 0)
            deckDraft.splice(k, 1);
        showDeck();
    });
    $('startSolo').onclick = () => {
        if (deckDraft.length !== 40) {
            notify('あなたのデッキを40枚にしてください');
            return;
        }
        $('deckModal').style.display = 'none';
        startGame(deckDraft, deckDraftExtra);
    };
}
let deckDraft = freshDeck(), deckDraftExtra = [];
const READY_HTML = '<div class="panel" style="padding:30px;text-align:center"><div class="eyebrow">READY TO DUEL</div><h2>デッキを選んで対戦を開始</h2><p class="sub">添付資料のSAOオリカを収録しています。自分のデッキだけ編集すれば対戦できます。相手のターンはありません。</p><button class="primary" onclick="showDeck()">デッキを編集して開始</button></div>';
function showReady() {
    state = null;
    resetHistory();
    $('resultBanner').hidden = true;
    $('board').innerHTML = READY_HTML;
}
function deckCounts(d) {
    let m = new Map;
    d.forEach(x => m.set(x, (m.get(x) || 0) + 1));
    return [...m];
}
function save() {
    try {
        let h = history.slice(), json = JSON.stringify({ state, deckDraft, deckDraftExtra, history: h });
        while (json.length > SAVE_LIMIT && h.length > 1) {
            h = h.slice(Math.ceil(h.length / 4));
            json = JSON.stringify({ state, deckDraft, deckDraftExtra, history: h });
        }
        localStorage.setItem('dm-sao-save', json);
        notify('このブラウザーに局面を保存しました');
    }
    catch {
        notify('保存できませんでした(容量が足りない可能性があります)');
    }
}
function load() {
    let d = localStorage.getItem('dm-sao-save');
    if (!d) {
        notify('保存された局面がありません');
        return;
    }
    try {
        let x = JSON.parse(d);
        if (!x.state || !Array.isArray(x.state.players) || x.state.players.length !== 2)
            throw new Error('invalid');
        state = x.state;
        state.turn = 0;
        attack = null;
        opBusy = false;
        if (!Array.isArray(state.log))
            state.log = [];
        history = Array.isArray(x.history) ? x.history.filter(h => h && Number.isInteger(h.id) && typeof h.s === 'string') : [];
        if (!history.length)
            state.log.forEach(e => { e.g ??= 0; }); // 履歴のない古い保存データ: 読込時点を起点にする
        if (!history.length || history[history.length - 1].s !== snapshotString())
            history.push({ id: curOp(), s: snapshotString() });
        updateHistoryButtons();
        deckDraft = Array.isArray(x.deckDraft?.[0]) ? x.deckDraft[0] : (x.deckDraft || deckDraft);
        deckDraftExtra = Array.isArray(x.deckDraftExtra?.[0]) ? x.deckDraftExtra[0] : (x.deckDraftExtra || []);
        selected = null;
        render();
        notify('局面を読み込みました');
    }
    catch {
        notify('保存データを読み込めません');
    }
}
$('deckBtn').onclick = () => {
    if (state) {
        let p0 = state.players[0], ids = [p0.deck, p0.hand, p0.mana, p0.field, p0.grave, p0.shields, p0.extra].flat().flatMap(x => [x, ...effectUnder(x)]).map(x => x.id);
        deckDraft = ids.filter(id => card(id)?.deckZone !== 'extra');
        deckDraftExtra = ids.filter(id => card(id)?.deckZone === 'extra');
    }
    showDeck();
};
$('closeDeck').onclick = () => $('deckModal').style.display = 'none';
$('dialogClose').onclick = () => $('overlay').style.display = 'none';
$('newGame').onclick = () => {
    if (confirm('現在の局面を終了して新しい対戦を始めますか？')) {
        deckDraft = freshDeck();
        deckDraftExtra = [];
        showDeck();
    }
};
$('saveBtn').onclick = save;
$('loadBtn').onclick = load;
$('resetBtn').onclick = () => {
    if (confirm('現在の局面を破棄しますか？')) {
        deckDraft = freshDeck();
        deckDraftExtra = [];
        showReady();
    }
};
$('autoEnd').checked = settings.autoEnd;
$('autoEnd').onchange = () => {
    settings.autoEnd = $('autoEnd').checked;
    saveSettings();
    if (settings.autoEnd)
        operate(() => effectAutoProgress());
};
$('paymentMode').value = settings.payment;
$('paymentMode').onchange = () => {
    settings.payment = $('paymentMode').value;
    saveSettings();
};
$('resultCopy').onclick = async () => notify((await copyText(resultText())) ? '結果をコピーしました' : 'コピーできませんでした');
$('resultRetry').onclick = () => {
    if (deckDraft.length !== 40)
        return $('deckBtn').onclick();
    startGame(deckDraft, deckDraftExtra);
};
$('resultDeck').onclick = () => $('deckBtn').onclick();
// 盤面のクリックは #board で一括して受ける(描画のたびに要素ごとのハンドラを付け直さない)
$('board').addEventListener('click', e => {
    const hit = sel => e.target.closest(sel);
    let el;
    if (el = hit('[data-action]'))
        operate(() => action(el.dataset.action, Number(el.dataset.owner), el.dataset.uid, el.dataset.face));
    else if (el = hit('[data-shield-break]'))
        operate(() => effectBreakShield(Number(el.dataset.owner), el.dataset.shieldBreak));
    else if (el = hit('[data-extra-list]'))
        showExtraList(Number(el.dataset.extraList));
    else if (el = hit('[data-card]'))
        selectCard(el.dataset.zone, Number(el.dataset.owner), el.dataset.uid);
});
