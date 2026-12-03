// effects.js — ルール処理(カード効果、戦闘、攻撃、ターン進行)。app.js の関数(card, faceCard, render, log など)を使う
function effectDialogLock(on) {
    let b = $('dialogClose');
    if (b)
        b.style.display = on ? 'none' : '';
}
function effectAsk(title, choices) {
    if (!choices.length)
        return Promise.resolve(null);
    return new Promise(resolve => {
        effectDialogLock(true);
        dialogPick(title, choices.map(o => ({ label: o.label, fn: () => {
                effectDialogLock(false);
                resolve(o.value);
            } })));
    });
}
function effectMany(title, items, max = 1, skipLabel = '選ばない', min = 0) {
    if (!items.length)
        return Promise.resolve([]);
    let need = Math.min(min, items.length, max);
    return new Promise(resolve => {
        effectDialogLock(true);
        let picked = new Set;
        const paint = () => {
            let hint = need ? (need === max ? `${max}枚を選んでください` : `${need}〜${max}枚を選んでください`) : `最大 ${max}`;
            $('dialogContent').innerHTML = `<h3>${title}</h3><p class="sub">選択 ${picked.size} / ${hint}</p><div class="pickgrid">${items.map((x, i) => `<button data-effect-pick="${i}" class="${picked.has(i) ? 'primary' : ''}">${x.label}</button>`).join('')}</div><div class="actionrow"><button class="primary" id="effectConfirm"${picked.size < need ? ' disabled' : ''}>決定</button>${need ? '' : `<button id="effectSkip">${skipLabel}</button>`}</div>`;
            $('overlay').style.display = 'flex';
            document.querySelectorAll('[data-effect-pick]').forEach(b => b.onclick = () => {
                let i = +b.dataset.effectPick;
                if (picked.has(i))
                    picked.delete(i);
                else if (picked.size < max)
                    picked.add(i);
                paint();
            });
            $('effectConfirm').onclick = () => {
                if (picked.size < need)
                    return;
                effectDialogLock(false);
                $('overlay').style.display = 'none';
                resolve([...picked].map(i => items[i].value));
            };
            if (!need)
                $('effectSkip').onclick = () => {
                    effectDialogLock(false);
                    $('overlay').style.display = 'none';
                    resolve([]);
                };
        };
        paint();
    });
}
// 下限(min枚)のある選択。画面では下限に達するまで決定できないが、ダイアログを差し替えたテストなどで足りない場合は、先頭から補う
async function effectPick(title, items, max, min = 0, skipLabel) {
    let need = Math.min(min, items.length, max), picks = await effectMany(title, items, max, skipLabel, need);
    for (let it of items) {
        if (picks.length >= need)
            break;
        if (!picks.includes(it.value))
            picks.push(it.value);
    }
    return picks.slice(0, max);
}
function effectDraw(owner, n) {
    let p = state.players[owner];
    for (let i = 0; i < n; i++) {
        let x = p.deck.pop();
        if (!x) {
            state.winner = 1 - owner;
            state.winReason = '山札切れ';
            log(`${p.name}は山札切れで敗北。`);
            break;
        }
        p.hand.push(x);
    }
}
function takeFrom(p, zone, z) {
    p[zone] = p[zone].filter(a => a.uid !== z.uid);
}
function moveCard(p, from, to, z) {
    takeFrom(p, from, z);
    p[to].push(z);
}
const isCreature = z => faceCard(z).kind === 'creature';
// 場にある(条件に合う)カードの選択肢。value は wrap(持ち主の番号, カード) で作る
function fieldTargets(filter = () => true, wrap = (owner, z) => ({ owner, x: z })) {
    return state.players.flatMap((q, owner) => q.field.filter(filter).map(z => ({ label: `${q.name}：${faceCard(z).name}`, value: wrap(owner, z) })));
}
function effectOptions(owner, zone, filter = () => true) {
    return state.players[owner][zone].filter(filter).map(x => ({ label: faceCard(x).name, value: x }));
}
async function effectMekraid(owner, maxCost = 8) {
    let p = state.players[owner], shown = [];
    for (let i = 0; i < 3 && p.deck.length; i++)
        shown.push(p.deck.pop());
    let can = shown.filter(x => card(x.id)?.deckZone !== 'extra' && faceCard(x).cost <= maxCost);
    let pick = await effectAsk(`SAOメクレイド${maxCost}：使用するカードを選ぶ`, [...can.map(x => ({ label: faceCard(x).name, value: x })), { label: '選ばない', value: null }]);
    if (pick) {
        shown = shown.filter(x => x.uid !== pick.uid);
        await effectFreeCard(owner, pick);
    }
    p.deck.unshift(...shown);
}
async function effectSpell(owner, x) {
    await runAbilities([x], 'cast', { owner, x });
    render();
}
// 自分のクリーチャーが出た時、超次元ゾーンのウエポン(equip.on の条件に合うもの)を装備できる
async function effectAttachTriggers(owner, x) {
    let c = faceCard(x);
    if (c.kind !== 'creature')
        return;
    let p = state.players[owner];
    for (let ph of CATALOG) {
        let faces = (ph.faces || []).map((f, i) => ({ f, i })).filter(({ f }) => f.kind === 'weapon' && matchesEquip(f.equip && f.equip.on, x));
        if (!faces.length)
            continue;
        let options = faces.map(({ f, i }) => ({ label: `${i === 0 ? '表面' : '裏面'}：${f.name}を装備する`, value: i }));
        for (let w of p.extra.filter(z => z.id === ph.id)) {
            if (!p.extra.some(z => z.uid === w.uid))
                continue;
            let f = await effectAsk(`${c.name}の登場：超次元から${ph.name}を装備しますか？`, [...options, { label: 'これ以上は装備しない', value: -1 }]);
            if (f < 0)
                break;
            p.extra = p.extra.filter(z => z.uid !== w.uid);
            w.face = f;
            w.attachedTo = x.uid;
            p.field.push(w);
            log(`${ph.faces[f].name}を${c.name}に装備。`);
            await runAbilities([w], 'enter', { owner, x: w }); // 「このウエポンが出た時」
        }
    }
}
function actionsHTML() {
    let i = state.turn, p = state.players[i], x = p.hand.find(z => z.uid === selected), ex = p.extra.find(z => z.uid === selected), field = p.field.find(z => z.uid === selected);
    if (x) {
        let c = card(x.id);
        return `${c.faces ? `<button data-action="charge" data-owner="${i}" data-uid="${x.uid}">マナに置く</button>${c.faces.map((f, n) => `<button data-action="playface" data-face="${n}" data-owner="${i}" data-uid="${x.uid}">${f.name}で使う</button>`).join('')}` : `<button data-action="charge" data-owner="${i}" data-uid="${x.uid}">マナに置く</button><button class="primary" data-action="play" data-owner="${i}" data-uid="${x.uid}">カードを使う</button>`}<button data-action="inspect" data-owner="${i}" data-uid="${x.uid}">カード文</button>`;
    }
    if (ex) {
        let c = card(ex.id), faces = c.faces || [], usable = faces.map((f, n) => ({ f, n })).filter(z => z.f.kind !== 'weapon');
        return `${usable.map(z => `<button class="primary" data-action="playface" data-face="${z.n}" data-owner="${i}" data-uid="${ex.uid}">${z.f.name}を使う</button>`).join('') || '<span class="hint">ウエポン面は登場時能力で装備</span>'}<button data-action="inspect" data-owner="${i}" data-uid="${ex.uid}">カード文</button>`;
    }
    if (field && state.step === 4 && faceCard(field).kind === 'creature' && !field.attachedTo) {
        let declare = effectKeywords(field, i).includes('マッハファイター') ? `<button data-action="declare" data-owner="${i}" data-uid="${field.uid}" title="相手クリーチャーがいなくても、攻撃時の効果だけを使えます">攻撃宣言のみ</button>` : '';
        return `<button class="primary" data-action="attack" data-owner="${i}" data-uid="${field.uid}">攻撃する</button>${declare}<button data-action="inspect" data-owner="${i}" data-uid="${field.uid}">カード文</button>`;
    }
    if (field)
        return `<button data-action="inspect" data-owner="${i}" data-uid="${field.uid}">カード文</button>`;
    return '';
}
async function effectFreeFromHand(owner, x) {
    let p = state.players[owner], i = p.hand.findIndex(z => z.uid === x.uid);
    if (i < 0)
        return;
    p.hand.splice(i, 1);
    await effectPlay(owner, x, -1, true);
}
function effectIsSao(x) {
    return !!card(x.id);
}
function effectSaoCount(zone) {
    return zone.filter(effectIsSao).length;
}
function effectKeywords(x, owner) {
    let c = faceCard(x), k = [...(c.keywords || [])], p = state.players[owner];
    if (x.speedUntil === state.turnNo)
        k.push('スピード・アタッカー');
    if (x.tempBlockerUntil === state.turnNo)
        k.push('ブロッカー');
    for (let s of effectStatics(x, owner))
        k.push(...(s.keywords || []));
    for (let w of p.field.filter(z => z.attachedTo === x.uid))
        k.push(...(faceCard(w).equip?.grants?.keywords || []));
    return [...new Set(k)];
}
function effectPower(x, owner) {
    let power = faceCard(x).power || 0, field = state.players[owner].field, attacking = !!(attack && attack.owner === owner && attack.uid === x.uid);
    for (let s of effectStatics(x, owner))
        power += s.power || 0;
    for (let w of field.filter(z => z.attachedTo === x.uid)) {
        let g = faceCard(w).equip?.grants;
        if (g) {
            power += g.power || 0;
            if (attacking)
                power += g.attackPower || 0;
        }
    }
    return power;
}
async function effectEntry(owner, x) {
    await runAbilities([x], 'enter', { owner, x }); // このカードが出た時の能力
    await effectAttachTriggers(owner, x);
    await runAbilities(state.players[owner].field, 'friendEnter', { owner, entering: x }); // 自分のカードが出た時の能力(場のカード)
    render();
}
async function effectPlay(owner, x, sourceIndex, free = false) {
    let p = state.players[owner], c = faceCard(x), opp = state.players[1 - owner];
    if (sourceIndex < 0 && c.kind === 'weapon')
        return;
    let rep = firstAbility(opp.field, 'oppPlayReplace', { owner: 1 - owner, playedCost: c.cost, played: x });
    if (rep) {
        if (sourceIndex >= 0)
            p.hand.splice(sourceIndex, 1);
        else if (!free)
            p.extra.splice(p.extra.findIndex(z => z.uid === x.uid), 1);
        p.deck.unshift(x);
        log(rep.ab.log);
        render();
        return;
    }
    let candidates = [], ev = c.kind === 'creature' ? c.evolve : null;
    if (ev) {
        candidates = p.field.filter(z => faceCard(z).kind === 'creature' && effectIsSao(z) && (!ev.fromCiv || faceCard(z).civilizations.includes(ev.fromCiv)));
        if (ev.mode === 'required' && !candidates.length) {
            notify(ev.hint);
            return;
        }
    }
    let cost = c.cost, available = p.mana.filter(z => !z.tapped), ail = false;
    if (!free && c.gzero) {
        let n = effectSaoCount(p.field) + effectSaoCount(p.mana) + effectSaoCount(p.grave);
        if (n >= c.gzero.saoAtLeast) {
            let yes = await effectAsk('G・ゼロ：コストを支払わず召喚しますか？', [{ label: 'G・ゼロで召喚', value: true }, { label: '通常コストで召喚', value: false }]);
            if (yes)
                cost = 0;
        }
    }
    if (!free && c.ail && available.length >= c.cost - c.ail) {
        let yes = await effectAsk(`A.I.L.${c.ail}：${c.ail}コスト軽減し、ターン終了時にマナへ置きますか？`, [{ label: '軽減する', value: true }, { label: '通常コストで召喚', value: false }]);
        if (yes) {
            cost = Math.max(0, cost - c.ail);
            ail = true;
        }
    }
    if (!free && available.length < cost) {
        notify(`コスト${cost}に対して使用可能なマナが足りません`);
        return;
    }
    if (!free && cost > 0 && !(await effectPay(owner, x, c, cost, available)))
        return;
    if (ail)
        x.ail = true;
    let base = null;
    if (candidates.length) {
        let opts = candidates.map(z => ({ label: `進化元：${faceCard(z).name}`, value: z }));
        if (ev.mode !== 'required')
            opts.push({ label: '通常召喚する', value: null });
        base = await effectAsk(ev.mode === 'required' ? '進化元を選ぶ' : '進化しますか？', opts);
    }
    if (sourceIndex >= 0)
        p.hand.splice(sourceIndex, 1);
    else if (!free)
        p.extra.splice(p.extra.findIndex(z => z.uid === x.uid), 1);
    if (base) {
        p.field = p.field.filter(z => z.uid !== base.uid);
        p.field.filter(z => z.attachedTo === base.uid).forEach(z => z.attachedTo = x.uid);
        x.under = base;
    }
    if (c.kind === 'creature') {
        x.summoned = !base;
        x.enteredTurn = state.turnNo;
        x.tapped = base ? !!base.tapped : false;
        runAbilitiesSync(opp.field, 'oppCreatureEnter', { owner: 1 - owner, entering: x });
        p.field.push(x);
    }
    else if (c.kind === 'spell')
        p.grave.push(x);
    else
        p.field.push(x);
    log(`${p.name}は${c.name}を${c.kind === 'creature' ? '召喚' : c.kind === 'spell' ? '唱えた' : '実行'}。`);
    await runAbilities(opp.field, 'oppPlayed', { owner: 1 - owner, playedCost: c.cost, played: x });
    render();
    if (c.kind === 'spell')
        await effectSpell(owner, x);
    else
        await effectEntry(owner, x);
    render();
    if (c.kind !== 'spell')
        showCard(c);
    effectAutoProgress();
}
async function action(type, owner, uid, face) {
    let p = state.players[owner], i = p.hand.findIndex(z => z.uid === uid), ei = p.extra.findIndex(z => z.uid === uid), x = i >= 0 ? p.hand[i] : ei >= 0 ? p.extra[ei] : p.field.find(z => z.uid === uid);
    if (!x)
        return;
    if (type === 'playface') {
        x.face = +face;
        type = 'play';
    }
    let c = faceCard(x);
    if (type === 'inspect') {
        showCard(c);
        return;
    }
    if (owner !== state.turn)
        return;
    if (type === 'charge') {
        if (i < 0 || state.step !== 2 || p.charged) {
            notify('マナチャージステップに手札から1枚だけ置けます');
            return;
        }
        p.charged = true;
        p.hand.splice(i, 1);
        x.placedTurn = state.turnNo;
        effectAddMana(owner, x);
        log(`${p.name}は${c.name}をマナに置いた。`);
        render();
        effectAutoProgress();
        return;
    }
    if (type === 'play') {
        if (state.step !== 3) {
            notify('カードはメインステップに使えます');
            return;
        }
        await effectPlay(owner, x, i >= 0 ? i : -1);
        selected = null;
        render();
        effectAutoProgress();
        return;
    }
    if (type === 'attack' || type === 'declare') {
        if (state.step !== 4) {
            notify('攻撃ステップではありません');
            return;
        }
        if (attack) {
            notify('攻撃の処理中です');
            return;
        }
        let k = effectKeywords(x, owner), mach = k.includes('マッハファイター');
        if (type === 'declare' && !mach) {
            notify('「攻撃宣言のみ」はマッハファイターだけが使えます');
            return;
        }
        if (x.tapped || x.stunnedAt === state.turnNo || x.noAttackUntil === state.turnNo || x.summoned && !k.includes('スピード・アタッカー') && !mach) {
            notify('このクリーチャーは今攻撃できません');
            return;
        }
        let targetUid = null;
        if (type === 'attack' && mach && x.summoned) {
            let speed = k.includes('スピード・アタッカー'), a = state.players[1 - owner].field.filter(z => faceCard(z).kind === 'creature');
            if (!a.length && !speed) {
                notify('マッハファイター：攻撃できる相手クリーチャーがいません（「攻撃宣言のみ」は使えます）');
                return;
            }
            if (a.length) {
                let t = await effectAsk('マッハファイター：攻撃先を選ぶ', [...a.map(z => ({ label: `${faceCard(z).name}（${z.tapped ? 'タップ' : 'アンタップ'}）`, value: z.uid })), speed ? { label: 'プレイヤーへ攻撃', value: null } : { label: '攻撃をやめる', value: '__cancel' }]);
                if (t === '__cancel')
                    return;
                targetUid = t;
            }
        }
        x.tapped = true;
        attack = { owner, uid, targetUid, blocked: false, declareOnly: type === 'declare' };
        selected = null;
        log(type === 'declare' ? `${p.name}の${c.name}が攻撃を宣言（宣言のみ）。` : `${p.name}の${c.name}が攻撃。`);
        render();
        await effectShowBlock();
    }
}
async function effectCastTriggers() {
    for (let owner of [attack.owner, 1 - attack.owner]) {
        let p = state.players[owner], n = effectSaoCount(p.mana);
        for (let x of [...p.hand]) {
            let need = faceCard(x).fla || 0;
            if (!need || n < need)
                continue;
            let yes = await effectAsk(`${faceCard(x).name}のF.L.A.を使いますか？`, [{ label: 'コストなしで使う', value: true }, { label: '使わない', value: false }]);
            if (yes)
                await effectFreeFromHand(owner, x);
        }
    }
}
async function effectRevolutionZero(owner) {
    let p = state.players[owner], x = p.hand.find(z => faceCard(z).revolution0);
    if (!x || p.shields.length || !p.deck.length)
        return;
    let rv = faceCard(x).revolution0;
    let yes = await effectAsk(rv.ask, [{ label: '山札の上を確認する', value: true }, { label: '使わない', value: false }]);
    if (!yes)
        return;
    let base = p.deck.pop(), c = faceCard(base);
    if (!c.civilizations.some(v => rv.civs.includes(v)) || !effectIsSao(base)) {
        p.deck.push(base);
        return;
    }
    p.hand = p.hand.filter(z => z.uid !== x.uid);
    x.under = base;
    x.summoned = false;
    x.tapped = false;
    x.enteredTurn = state.turnNo;
    p.field.push(x);
    log(rv.log);
    await effectEntry(owner, x);
}
async function effectShowBlock() {
    await effectCastTriggers();
    await effectWeaponTriggers();
    let a = state.players[attack.owner].field.find(z => z.uid === attack.uid);
    if (!a) {
        finishAttack();
        return;
    }
    await effectSelfAttackTriggers(attack.owner, a);
    a = state.players[attack.owner].field.find(z => z.uid === attack.uid);
    if (!a) {
        finishAttack();
        return;
    }
    // 攻撃宣言のみ: 攻撃時の効果だけを解決して終わる(ブロック・シールドブレイクなし)
    if (attack.declareOnly) {
        await effectAttackEnd(a);
        finishAttack();
        return;
    }
    if (attack.targetUid) {
        let d = state.players[1 - attack.owner].field.find(z => z.uid === attack.targetUid);
        if (d)
            await effectBattle(attack.owner, a, 1 - attack.owner, d);
        await effectAttackEnd(state.players[attack.owner].field.find(z => z.uid === a.uid));
        finishAttack();
        return;
    }
    await effectRevolutionZero(1 - attack.owner);
    a = state.players[attack.owner].field.find(z => z.uid === attack.uid);
    if (!a) {
        finishAttack();
        return;
    }
    let di = 1 - attack.owner, d = state.players[di], blockers = d.field.filter(z => effectKeywords(z, di).includes('ブロッカー') && !z.tapped && z.stunnedAt !== state.turnNo);
    if (!blockers.length || effectKeywords(a, attack.owner).includes('アンブロッカブル')) {
        await effectResolveAttack();
        return;
    }
    let uid = await effectAsk('ブロックしますか？', [...blockers.map(z => ({ label: `${faceCard(z).name}でブロック`, value: z.uid })), { label: 'ブロックしない', value: null }]);
    if (!uid) {
        await effectResolveAttack();
        return;
    }
    let b = blockers.find(z => z.uid === uid);
    b.tapped = true;
    attack.blocked = true;
    await effectBattle(attack.owner, a, di, b);
    await effectAttackEnd(state.players[attack.owner].field.find(z => z.uid === a.uid));
    finishAttack();
}
async function effectAttackEnd(a) {
    if (!a || !attack)
        return;
    let p = state.players[attack.owner];
    await runAbilities(p.field.filter(z => z.attachedTo === a.uid), 'equipAttackEnd', { owner: attack.owner, creature: a });
}
async function effectResolveAttack() {
    if (!attack)
        return;
    let p = state.players[attack.owner], d = state.players[1 - attack.owner], a = p.field.find(z => z.uid === attack.uid);
    if (!a) {
        attack = null;
        return;
    }
    if (d.shields.length) {
        let kw = effectKeywords(a, attack.owner), n = Math.min(kw.includes('T・ブレイカー') ? 3 : kw.includes('W・ブレイカー') ? 2 : 1, d.shields.length);
        for (let i = 0; i < n; i++) {
            let sh = d.shields.pop(), base = card(sh.id), faces = base.faces || [base], tr = faces.map((c, j) => ({ c, j })).filter(z => z.c.keywords?.includes('S・トリガー'));
            if (tr.length) {
                let use = await effectAsk(`${tr[0].c.name}：S・トリガーで使いますか？`, [{ label: '使う', value: true }, { label: '手札に加える', value: false }]);
                if (use) {
                    let f = tr.length === 1 ? tr[0].j : await effectAsk('使う面を選ぶ', tr.map(z => ({ label: z.c.name, value: z.j })));
                    sh.face = f;
                    await effectFreeCard(1 - attack.owner, sh);
                }
                else
                    d.hand.push(sh);
            }
            else
                d.hand.push(sh);
        }
        log(`${d.name}のシールドを${n}枚ブレイク。`);
    }
    else {
        state.winner = attack.owner;
        state.winReason = 'ダイレクトアタック';
        log(`${p.name}のダイレクトアタック。勝利！`);
    }
    await effectAttackEnd(p.field.find(z => z.uid === a.uid));
    finishAttack();
}
function showCard(c) {
    $('dialogContent').innerHTML = `<div class="eyebrow">${c.rarity} · ${c.civilizations.join(' / ')}</div><h3>${c.name}</h3><div class="sub">コスト ${c.cost}${c.power ? ' · パワー ' + c.power : ''}</div><div class="rule"></div><p style="line-height:1.9;font-size:13px">${c.text.map(t => `・${t}`).join('<br>')}</p>`;
    $('overlay').style.display = 'flex';
}
async function endTurn() {
    let owner = state.turn, p = state.players[owner];
    for (let x of [...p.field])
        if (x.ail) {
            x.ail = false;
            let n = faceCard(x).ail, moved = effectLeaveField(owner, x, 'mana');
            moved.forEach(z => effectAddMana(owner, z));
            log(moved.length ? `${faceCard(x).name}をA.I.L.${n}でマナに置いた。` : `${faceCard(x).name}はA.I.L.${n}で離れなかった。`);
        }
    for (let q of state.players)
        q.field.forEach(x => {
            if (x.stunnedAt === state.turnNo)
                x.stunnedAt = null;
            if (x.noAttackUntil === state.turnNo)
                x.noAttackUntil = null;
            if (x.tempBlockerUntil === state.turnNo)
                x.tempBlockerUntil = null;
            if (x.speedUntil === state.turnNo)
                x.speedUntil = null;
        });
    state.turn = 0;
    state.turnNo++;
    state.step = 0;
    state.players[state.turn].mana.forEach(x => x.tapped = false);
    state.players[state.turn].charged = false;
    state.players[state.turn].field.forEach(x => {
        x.tapped = false;
        x.summoned = false;
    });
    state.players[1 - state.turn].field.forEach(x => {
        x.tapped = false;
        x.summoned = false;
    });
    selected = null;
    attack = null;
    log(`${state.players[state.turn].name}のターン開始。カードをアンタップ。`);
    next();
    render();
}
$('endTurn').onclick = () => operate(() => endTurn());
function effectUnder(x) {
    let out = [], u = x && x.under;
    while (u && out.length < 40) {
        out.push(u);
        u = u.under;
    }
    return out;
}
function effectIsGNeo(x) {
    return !!faceCard(x).evolve?.gneo;
}
function effectResetCard(z, zone) {
    ['ail', 'under', 'attachedTo', 'stunnedAt', 'noAttackUntil', 'tempBlockerUntil', 'speedUntil', 'enteredTurn', 'summoned', 'tapped'].forEach(k => {
        delete z[k];
    });
    if (zone === 'hand' || zone === 'mana' || zone === 'extra')
        delete z.face;
}
// バトルゾーンを離れる処理。戻り値は移動したカード配列。zone==='mana' の場合は呼び出し側が effectAddMana で置く。
// opts.cardOnly: 一番上のカード単体だけが離れる場合（進化元を再構築する）。opts.replaced: 別の置換効果が先に適用済み（G-NEOの置換は不可）。
function effectLeaveField(owner, x, zone, opts = {}) {
    let p = state.players[owner];
    if (!p.field.some(z => z.uid === x.uid))
        return [];
    let under = effectUnder(x);
    if (under.length && !x.attachedTo && !opts.replaced && effectIsGNeo(x)) {
        x.under = null;
        under.forEach(u => {
            effectResetCard(u, 'grave');
            p.grave.push(u);
        });
        log(`${faceCard(x).name}のG-NEO：離れるかわりに下のカード${under.length}枚が墓地へ。`);
        return [];
    }
    let attached = p.field.filter(z => z.attachedTo === x.uid);
    p.field = p.field.filter(z => z.uid !== x.uid && z.attachedTo !== x.uid);
    attached.forEach(w => {
        effectResetCard(w, 'extra');
        p.extra.push(w);
    });
    if (x.attachedTo) {
        effectResetCard(x, 'extra');
        p.extra.push(x);
        return [];
    }
    let stack = [x];
    if (under.length) {
        if (opts.cardOnly) {
            let stay = null, tapped = !!x.tapped;
            x.under = null;
            for (let u of under) {
                if (!stay && ['creature', 'tamaseed', 'weapon'].includes(faceCard(u).kind)) {
                    stay = u;
                }
                else if (!stay) {
                    effectResetCard(u, 'grave');
                    p.grave.push(u);
                }
            }
            if (stay) {
                stay.tapped = tapped;
                stay.summoned = false;
                p.field.push(stay);
                log(`${faceCard(stay).name}が再構築された。`);
            }
        }
        else {
            stack = [x, ...under];
        }
    }
    stack.forEach(z => effectResetCard(z, zone));
    if (zone === 'grave')
        p.grave.push(...stack);
    else if (zone === 'hand')
        p.hand.push(...stack);
    return stack;
}
async function effectFreeCard(owner, x) {
    let p = state.players[owner], c = faceCard(x);
    if (c.kind === 'creature') {
        let base = null;
        if (c.evolve && c.evolve.mode === 'neo') {
            base = await effectAsk(`${c.name}をSAOクリーチャーの上に進化させますか？`, [...p.field.filter(z => faceCard(z).kind === 'creature' && effectIsSao(z)).map(z => ({ label: faceCard(z).name, value: z })), { label: '通常召喚', value: null }]);
            if (base) {
                p.field = p.field.filter(z => z.uid !== base.uid);
                p.field.filter(z => z.attachedTo === base.uid).forEach(z => z.attachedTo = x.uid);
                x.under = base;
            }
        }
        x.summoned = !base;
        x.enteredTurn = state.turnNo;
        x.tapped = base ? !!base.tapped : false;
        runAbilitiesSync(state.players[1 - owner].field, 'oppCreatureEnter', { owner: 1 - owner, entering: x });
        p.field.push(x);
        await effectEntry(owner, x);
    }
    else if (c.kind === 'spell') {
        p.grave.push(x);
        await effectSpell(owner, x);
    }
    else {
        p.field.push(x);
        await effectEntry(owner, x);
    }
}
async function effectBounce(max, filter = () => true, title = '手札に戻すカードを選ぶ', min = 0) {
    let a = fieldTargets(filter);
    let picks = await effectPick(title, a, max, min);
    for (let z of picks)
        effectLeaveField(z.owner, z.x, 'hand');
    return picks.length;
}
async function effectWeaponTriggers() {
    let own = attack.owner, p = state.players[own], a = p.field.find(z => z.uid === attack.uid);
    if (!a)
        return;
    await runAbilities(p.field.filter(z => z.attachedTo === a.uid), 'equipAttack', { owner: own, creature: a });
}
async function effectBattle(ai, a, di, d) {
    if (!a || !d)
        return;
    let ac = faceCard(a), dc = faceCard(d), ap = effectPower(a, ai), dp = effectPower(d, di), aw = ap > dp, dw = dp > ap, tie = ap === dp, asl = !!ac.keywords?.includes('スレイヤー'), dsl = !!dc.keywords?.includes('スレイヤー');
    if (dw || tie || dsl)
        effectLeaveField(ai, a, 'grave');
    if (aw || tie || asl)
        effectLeaveField(di, d, 'grave');
    if (aw)
        await effectBattleWin(ai, a);
    if (dw)
        await effectBattleWin(di, d);
    log(`${ac.name}と${dc.name}がバトル。`);
    render();
}
// バトルに勝ったクリーチャーに装備しているウエポンの能力
async function effectBattleWin(owner, creature) {
    await runAbilities(state.players[owner].field.filter(z => z.attachedTo === creature.uid), 'equipBattleWin', { owner, creature });
}
function effectAddMana(owner, x, trigger = true) {
    let p = state.players[owner];
    if (p.manaPlacedTurn !== state.turnNo) {
        p.manaPlacedTurn = state.turnNo;
        p.manaPlacedCount = 0;
    }
    x.tapped = (card(x.id)?.civilizations || []).length >= 2;
    p.mana.push(x);
    p.manaPlacedCount = (p.manaPlacedCount || 0) + 1;
    if (trigger)
        runAbilitiesSync(state.players[1 - owner].field, 'oppManaPlace', { owner: 1 - owner, manaPlacedCount: p.manaPlacedCount });
}
function effectTopMana(owner, n, trigger = true) {
    let p = state.players[owner];
    for (let i = 0; i < n && p.deck.length; i++)
        effectAddMana(owner, p.deck.pop(), trigger);
}
// このクリーチャーが攻撃(宣言を含む)できるか。マッハファイターは、相手クリーチャーがいなくても「攻撃宣言のみ」ができる
function effectCanAttackWith(x, owner) {
    if (faceCard(x).kind !== 'creature' || x.attachedTo)
        return false;
    let k = effectKeywords(x, owner);
    if (x.tapped || x.stunnedAt === state.turnNo || x.noAttackUntil === state.turnNo)
        return false;
    return !x.summoned || k.includes('スピード・アタッカー') || k.includes('マッハファイター');
}
function effectCanAttack(owner) {
    return state.players[owner].field.some(x => effectCanAttackWith(x, owner));
}
let effectAutoRunning = false;
// ---- マナの支払い ----
// コスト軽減(G・ゼロ / A.I.L.)を考慮した、そのカード面を出すのに必要なコスト
function effectReducedCost(x, c, readyCount, saoCount) {
    let cost = c.cost;
    if (c.gzero && saoCount >= c.gzero.saoAtLeast)
        cost = 0;
    if (c.ail && readyCount >= Math.max(0, c.cost - c.ail))
        cost = Math.min(cost, Math.max(0, c.cost - c.ail));
    return cost;
}
const effectMatchesCiv = (m, c) => faceCard(m).civilizations.some(v => c.civilizations.includes(v));
// 従来の支払い: 文明が合う最初のマナ1枚 + 残りの先頭から
function effectFirstPayment(available, c, cost) {
    let col = available.findIndex(m => effectMatchesCiv(m, c));
    return [available[col], ...available.filter((_, i) => i !== col).slice(0, cost - 1)];
}
function effectBinom(n, k) {
    let r = 1;
    for (let i = 1; i <= k; i++) {
        r = r * (n - k + i) / i;
        if (r > 1e9)
            return Infinity;
    }
    return Math.round(r);
}
// n個からk個を選ぶ組み合わせを辞書順に列挙する
function effectCombos(n, k, visit) {
    let idx = [];
    const rec = start => {
        if (idx.length === k)
            return visit(idx);
        for (let i = start; i <= n - (k - idx.length); i++) {
            idx.push(i);
            if (rec(i + 1))
                return true;
            idx.pop();
        }
        return false;
    };
    rec(0);
}
// おすすめの支払い: 払った後に「他の手札・超次元がまだ出せる枚数」「必要な文明の網羅度」「残る文明の種類」が最大になる組み合わせを選ぶ
function effectChoosePayment(owner, x, c, cost, available) {
    let p = state.players[owner], sao = effectSaoCount(p.field) + effectSaoCount(p.mana) + effectSaoCount(p.grave);
    let others = [...p.hand, ...p.extra].filter(z => z.uid !== x.uid).map(z => {
        let b = card(z.id);
        return { z, faces: (b.faces || [b]).filter(f => f.kind !== 'weapon') };
    });
    let wanted = new Map();
    others.forEach(o => new Set(o.faces.flatMap(f => f.civilizations)).forEach(v => wanted.set(v, (wanted.get(v) || 0) + 1)));
    let score = rest => {
        let castable = others.filter(o => o.faces.some(f => {
            let k = effectReducedCost(o.z, f, rest.length, sao);
            return k <= rest.length && (k === 0 || rest.some(m => effectMatchesCiv(m, f)));
        })).length;
        let civs = new Set(rest.flatMap(m => faceCard(m).civilizations)), cover = 0;
        civs.forEach(v => cover += wanted.get(v) || 0);
        return [castable, cover, civs.size];
    };
    let better = (a, b) => {
        for (let i = 0; i < a.length; i++)
            if (a[i] !== b[i])
                return a[i] > b[i];
        return false;
    };
    let n = available.length;
    if (effectBinom(n, cost) <= 20000) {
        let best = null, bestScore = null;
        effectCombos(n, cost, idx => {
            let chosen = idx.map(i => available[i]);
            if (!chosen.some(m => effectMatchesCiv(m, c)))
                return false;
            let s = score(available.filter((_, i) => !idx.includes(i)));
            if (!best || better(s, bestScore)) {
                best = chosen;
                bestScore = s;
            }
            return false;
        });
        return best;
    }
    // 組み合わせが多すぎる場合: 他のカードに必要とされにくいマナから順に払う
    let keep = m => faceCard(m).civilizations.reduce((a, v) => a + (wanted.get(v) || 0), 0) + (faceCard(m).civilizations.length > 1 ? 0.5 : 0);
    let sorted = [...available].sort((a, b) => keep(a) - keep(b)), first = sorted.find(m => effectMatchesCiv(m, c));
    return [first, ...sorted.filter(m => m !== first).slice(0, cost - 1)];
}
// 手動の支払い: ちょうどコスト分のマナを選ぶ。文明が合うマナを1枚以上含める。キャンセルなら null
async function effectManualPayment(c, cost, available) {
    for (;;) {
        let picks = await effectMany(`${c.name}のコスト${cost}を支払うマナを選ぶ`, available.map(m => ({ label: `${faceCard(m).name}（${faceCard(m).civilizations.join('')}）`, value: m })), cost, 'キャンセル');
        if (!picks.length)
            return null;
        if (picks.length !== cost) {
            notify(`ちょうど${cost}枚選んでください`);
            continue;
        }
        if (!picks.some(m => effectMatchesCiv(m, c))) {
            notify('文明が合うマナを1枚以上含めてください');
            continue;
        }
        return picks;
    }
}
// コストを支払う(マナをタップする)。支払えない/キャンセルなら false
async function effectPay(owner, x, c, cost, available) {
    if (!available.some(m => effectMatchesCiv(m, c))) {
        notify('文明が合うマナが1枚必要です');
        return false;
    }
    let mode = settings.payment;
    let picks = mode === 'manual' ? await effectManualPayment(c, cost, available) : mode === 'first' ? effectFirstPayment(available, c, cost) : effectChoosePayment(owner, x, c, cost, available);
    if (!picks)
        return false;
    picks.forEach(m => m.tapped = true);
    return true;
}
function effectHasPlayable(owner) {
    let p = state.players[owner], ready = p.mana.filter(z => !z.tapped), saoCount = effectSaoCount(p.field) + effectSaoCount(p.mana) + effectSaoCount(p.grave);
    for (let x of [...p.hand, ...p.extra]) {
        let base = card(x.id), faces = base.faces || [base];
        for (let c of faces) {
            if (c.kind === 'weapon')
                continue;
            let cost = effectReducedCost(x, c, ready.length, saoCount);
            if (cost > ready.length)
                continue;
            if (cost === 0 || ready.some(m => effectMatchesCiv(m, c)))
                return true;
        }
    }
    return false;
}
async function effectAutoProgress() {
    if (effectAutoRunning || !state)
        return;
    effectAutoRunning = true;
    try {
        for (let guard = 0; guard < 120 && state && state.winner === null; guard++) {
            let p = state.players[state.turn];
            if (state.step === 0) {
                next();
                continue;
            }
            if (state.step === 2) {
                if (!p.charged && p.hand.length > 0)
                    break;
                enterStep(3);
                continue;
            }
            if (state.step === 3) {
                if (effectHasPlayable(state.turn))
                    break;
                enterStep(4);
                continue;
            }
            if (state.step === 4) {
                if (attack || !settings.autoEnd || effectCanAttack(state.turn))
                    break;
                log(`${p.name}：攻撃できるクリーチャーがいないため、ターンを終了。`);
                endTurn();
                continue;
            }
            break;
        }
    }
    finally {
        effectAutoRunning = false;
    }
}
function finishAttack() {
    attack = null;
    render();
    effectAutoEndAttack();
}
function effectAutoEndAttack() {
    if (state && state.winner === null)
        effectAutoProgress();
}
const STEP_LABEL = { 2: 'マナチャージステップ', 3: 'メインステップ', 4: '攻撃ステップ' };
function enterStep(step) {
    state.step = step;
    log(`${state.players[state.turn].name}：${STEP_LABEL[step]}。`);
    render();
}
function next() {
    if (!state || state.winner !== null)
        return;
    if (state.step === 0) {
        if (!(state.turnNo === 1 && state.turn === state.startingPlayer))
            effectDraw(state.turn, 1);
        enterStep(2);
    }
    else if (state.step === 2)
        enterStep(3);
    else if (state.step === 3)
        enterStep(4);
    else if (state.step === 4) {
        endTurn();
        return;
    }
    effectAutoProgress();
}
$('advance').onclick = () => operate(() => next());
async function effectBreakShield(owner, uid) {
    if (!state || owner !== state.turn)
        return;
    let p = state.players[owner], index = p.shields.findIndex(x => x.uid === uid);
    if (index < 0)
        return;
    let sh = p.shields.splice(index, 1)[0], base = card(sh.id), faces = base?.faces || [base];
    if (!base) {
        p.hand.push(sh);
        render();
        return;
    }
    let triggers = faces.map((c, n) => ({ c, n })).filter(z => z.c?.keywords?.includes('S・トリガー'));
    if (triggers.length) {
        let use = await effectAsk(`${triggers[0].c.name}：自分でブレイクしたシールドのS・トリガーを使いますか？`, [{ label: '使う', value: true }, { label: '手札に加える', value: false }]);
        if (use) {
            let face = triggers.length === 1 ? triggers[0].n : await effectAsk('使う面を選ぶ', triggers.map(z => ({ label: z.c.name, value: z.n })));
            sh.face = face;
            log(`${p.name}がシールドをブレイクし、${triggers.find(z => z.n === face).c.name}のS・トリガーを使う。`);
            await effectFreeCard(owner, sh);
        }
        else {
            p.hand.push(sh);
            log(`${p.name}がシールドをブレイクし、手札に加えた。`);
        }
    }
    else {
        p.hand.push(sh);
        log(`${p.name}がシールドをブレイクし、手札に加えた。`);
    }
    render();
}
// 攻撃するクリーチャー自身の「攻撃した時」の能力(スマッシュ・バーストなど)
async function effectSelfAttackTriggers(owner, attacker) {
    await runAbilities([attacker], 'attack', { owner, creature: attacker });
}
if (typeof window !== 'undefined')
    window.addEventListener('unhandledrejection', e => {
        console.error(e.reason);
        effectDialogLock(false);
        $('overlay').style.display = 'none';
        attack = null;
        effectAutoRunning = false;
        opBusy = false;
        notify('処理中にエラーが発生しました。盤面を確認してください');
        if (state)
            render();
    });
// 最初の画面(デッキ設定ダイアログなしで始められるようにする)。app.js / history.js / effects.js をすべて読み込んだ後に表示する
showReady();
