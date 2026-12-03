// abilities.js — カード効果の実行エンジン(データ駆動)
// カードの効果は cards.js のデータ(abilities / statics / equip など)として書き、ここで解釈して実行する。
// カードごとの分岐は書かない。新しい種類の効果が必要になったら、EFFECT_STEPS に「ステップ」を1つ足す。
// 書き方は docs/CARD_DATA.md を参照。

// ---- 起点(いつ誘発するか) ----
// sync: true の起点は同期で実行されるため、ダイアログを開くステップ(sync でないもの)は使えない。weapon: true の起点は、ウエポンの面にだけ書ける
const EVENTS = {
    enter: {}, // このカードが出た時(ウエポンは装備された時)
    cast: {}, // 呪文として唱えた時
    friendEnter: {}, // 自分のカードが出た時(filter でそのカードを絞る)
    attack: {}, // このクリーチャーが攻撃した時
    equipAttack: { weapon: true }, // 装備したクリーチャーが攻撃した時(ウエポンの能力)
    equipAttackEnd: { weapon: true }, // 装備したクリーチャーの攻撃が終わった時(ウエポンの能力)
    equipBattleWin: { weapon: true }, // 装備したクリーチャーがバトルに勝った時(ウエポンの能力)
    oppPlayReplace: { sync: true }, // 相手がカードを出す時(置換効果)
    oppPlayed: {}, // 相手がカードを出した時
    oppCreatureEnter: { sync: true }, // 相手のクリーチャーが出る時
    oppManaPlace: { sync: true }, // 相手がマナゾーンにカードを置いた時
};

// ---- 条件・絞り込み ----
// when の条件。ctx: { owner(能力の持ち主), x(能力を持つカード), playedCost, manaPlacedCount }
const WHEN = {
    // 相手が出したカードのコストが、相手のマナゾーンの枚数より大きい(コストを軽減して出した場合など)
    costGtOppMana: (v, ctx) => !v || ctx.playedCost > state.players[1 - ctx.owner].mana.length,
    // 相手のターン中(このシミュレーターには相手のターンがないので、実際には起きない)
    oppTurn: (v, ctx) => !v || state.turn !== ctx.owner,
    // 相手のそのターン2枚目以降のマナ配置
    notFirstThisTurn: (v, ctx) => !v || ctx.manaPlacedCount > 1,
    // 持ち主の場に、名前に nameIncludes を含むカードがある(other: true なら自分自身を除く)
    ownerFieldHas: (spec, ctx) => state.players[ctx.owner].field.some(z => (!spec.other || z.uid !== ctx.x.uid) && (!spec.nameIncludes || faceCard(z).name.includes(spec.nameIncludes))),
};
function whenOk(when, ctx) {
    return !when || Object.entries(when).every(([k, v]) => WHEN[k](v, ctx));
}
// カードの絞り込み: { kind, kindNot, costMax, sao, nameIncludes, deckZone: 'main'|'extra' }(省略した項目は見ない)
function matchCard(spec, z) {
    if (!spec)
        return true;
    let c = faceCard(z);
    return (!spec.kind || c.kind === spec.kind) && (!spec.kindNot || c.kind !== spec.kindNot) && (spec.costMax === undefined || c.cost <= spec.costMax) && (!spec.sao || effectIsSao(z))
        && (!spec.nameIncludes || c.name.includes(spec.nameIncludes)) && (!spec.deckZone || (card(z.id)?.deckZone === 'extra' ? 'extra' : 'main') === spec.deckZone);
}
// ウエポンの装備条件(equip.on)
function matchesEquip(on, x) {
    return !!on && (!!on.sao && effectIsSao(x) || !!on.nameIncludes && faceCard(x).name.includes(on.nameIncludes));
}
// カード自身の常時効果(statics)のうち、条件を満たすもの
function effectStatics(x, owner) {
    return (faceCard(x).statics || []).filter(s => whenOk(s.when, { owner, x }));
}
const COND = { deckNotEmpty: ctx => state.players[ctx.owner].deck.length > 0 };
const STATUS = { blocker: 'tempBlockerUntil', speed: 'speedUntil' }; // そのターンだけ有効な状態
const ZONES = ['deck', 'hand', 'mana', 'field', 'grave', 'shields', 'extra'];
// 文中の {name}(能力を持つカード名) と、ステップが残した値({taken} など)を置き換える
function fmt(str, ctx) {
    return str.replace(/\{(\w+)\}/g, (_, k) => k === 'name' ? faceCard(ctx.x).name : (ctx.vars && ctx.vars[k]) ?? '');
}

// ---- ステップ(効果の部品) ----
// params: 必須の項目(検証に使う)。sync: true は同期で実行できる。run(step, ctx) が効果を実行する
const EFFECT_STEPS = {
    log: { sync: true, params: ['text'], run: (s, ctx) => log(fmt(s.text, ctx)) },
    draw: { sync: true, params: ['n'], run: (s, ctx) => effectDraw(ctx.owner, s.n) },
    topMana: { sync: true, params: ['n'], run: (s, ctx) => effectTopMana(ctx.owner, s.n, s.trigger !== false) }, // 山札の上からn枚をマナへ
    // 山札の上から、n枚まで(0枚でもよい)の中から枚数を選んでマナへ置く
    topManaUpTo: { params: ['n', 'title'], run: async (s, ctx) => {
        let max = Math.min(s.n, state.players[ctx.owner].deck.length);
        if (!max)
            return;
        let k = await effectAsk(s.title, [...Array.from({ length: max }, (_, i) => ({ label: `${max - i}枚置く`, value: max - i })), { label: '置かない', value: 0 }]);
        if (k > 0)
            effectTopMana(ctx.owner, k, s.trigger !== false);
    } },
    topShield: { sync: true, params: ['n'], run: (s, ctx) => { let p = state.players[ctx.owner]; for (let i = 0; i < s.n && p.deck.length; i++) p.shields.push(p.deck.pop()); } },
    mill: { sync: true, params: ['n'], run: (s, ctx) => { let p = state.players[ctx.owner]; for (let i = 0; i < s.n && p.deck.length; i++) p.grave.push(p.deck.pop()); } },
    untapCreature: { sync: true, params: [], run: (s, ctx) => { ctx.creature.tapped = false; } }, // 装備先(攻撃したクリーチャー)をアンタップ
    unequipAll: { sync: true, params: [], run: (s, ctx) => { // 装備先のウエポンをすべて超次元ゾーンへ戻す
        let p = state.players[ctx.owner];
        p.field.filter(z => z.attachedTo === ctx.creature.uid).forEach(z => { z.attachedTo = null; p.field = p.field.filter(q => q.uid !== z.uid); p.extra.push(z); });
    } },
    noAttackThisTurn: { sync: true, params: [], run: (s, ctx) => { ctx.entering.noAttackUntil = state.turnNo; } }, // 出たクリーチャーはそのターン攻撃できない
    grantAll: { sync: true, params: ['status'], run: (s, ctx) => state.players[ctx.owner].field.filter(z => matchCard(s.filter, z)).forEach(z => { z[STATUS[s.status]] = state.turnNo; }) },
    revealTop: { sync: true, params: ['n', 'take', 'log'], run: (s, ctx) => { // 上からn枚を見て、take に合うカードは手札へ、残りは山札の下へ
        let p = state.players[ctx.owner], shown = [];
        for (let i = 0; i < s.n && p.deck.length; i++) shown.push(p.deck.pop());
        let taken = shown.filter(z => matchCard(s.take, z)), rest = shown.filter(z => !matchCard(s.take, z));
        p.hand.push(...taken);
        p.deck.unshift(...rest);
        ctx.vars.taken = taken.length;
        log(fmt(s.log, ctx));
    } },
    // 選んだカードを from から to へ動かす(to が mana ならマナ配置の処理を通す)。max: 'all' は from の枚数。min を付けると、その枚数を必ず選ぶ(強制)。as で選んだカードを覚える
    choose: { params: ['title', 'from', 'to', 'max'], run: async (s, ctx) => {
        let p = state.players[ctx.owner];
        let picks = await effectPick(s.title, effectOptions(ctx.owner, s.from), s.max === 'all' ? p[s.from].length : s.max, s.min || 0);
        for (let z of picks) {
            if (s.to === 'mana') { takeFrom(p, s.from, z); effectAddMana(ctx.owner, z); }
            else moveCard(p, s.from, s.to, z);
        }
        if (s.as) ctx.vars[s.as] = picks;
    } },
    // steps を繰り返す。times は数、または { countOf: 覚えた値の名前, plus: 加える数 }
    repeat: { params: ['times', 'steps'], run: async (s, ctx) => {
        let times = typeof s.times === 'number' ? s.times : ((ctx.vars[s.times.countOf] || []).length + (s.times.plus || 0));
        for (let i = 0; i < times; i++) await runSteps(s.steps, ctx);
    } },
    mekraid: { params: ['cost'], run: (s, ctx) => effectMekraid(ctx.owner, s.cost) },
    // 場のクリーチャーを1体選んで破壊する。skip(選ばない時の選択肢の文言)を書くと任意、書かないと強制
    destroy: { params: ['title'], run: async (s, ctx) => {
        let t = await effectAsk(s.title, [...fieldTargets(isCreature), ...(s.skip ? [{ label: s.skip, value: null }] : [])]);
        if (t) effectLeaveField(t.owner, t.x, 'grave');
    } },
    // 相手のクリーチャーを max 体まで選び、そのターン攻撃もブロックもできなくする
    stun: { params: ['title', 'max'], run: async (s, ctx) => {
        let a = state.players[1 - ctx.owner].field.filter(isCreature);
        let picks = await effectMany(s.title, a.map(z => ({ label: faceCard(z).name, value: z })), s.max);
        picks.forEach(z => { z.stunnedAt = state.turnNo; });
    } },
    // 自分以外のクリーチャーを1体選んで、このカードとバトルさせる
    battle: { params: ['title', 'skip'], run: async (s, ctx) => {
        let t = await effectAsk(s.title, [...fieldTargets(z => z.uid !== ctx.x.uid && isCreature(z)), { label: s.skip, value: null }]);
        if (t) await effectBattle(ctx.owner, ctx.x, t.owner, t.x);
    } },
    toggleTap: { params: ['title', 'max'], run: async (s, ctx) => {
        let picks = await effectMany(s.title, fieldTargets(isCreature, (owner, z) => z), s.max);
        picks.forEach(z => { z.tapped = !z.tapped; });
    } },
    // 自分の場のカード(このカード以外)を max 枚まで(min を付けると必ず)選び、そのターンだけ status(blocker / speed)を与える
    grantTemp: { params: ['title', 'max', 'status'], run: async (s, ctx) => {
        let picks = await effectPick(s.title, effectOptions(ctx.owner, 'field', z => z.uid !== ctx.x.uid), s.max, s.min || 0);
        picks.forEach(z => { z[STATUS[s.status]] = state.turnNo; });
    } },
    bounce: { params: ['max', 'title'], run: (s, ctx) => effectBounce(s.max, z => matchCard(s.filter, z), s.title, s.min || 0) }, // min を付けると必ず選ぶ
    // modes から times 回、効果を選んで使う(同じものを選んでもよい)
    modal: { params: ['title', 'times', 'modes'], run: async (s, ctx) => {
        for (let n = 0; n < s.times; n++) {
            let k = await effectAsk(`${s.title}（${n + 1}/${s.times}）`, s.modes.map((m, i) => ({ label: m.label, value: i })));
            if (s.modes[k]) await runSteps(s.modes[k].steps, ctx);
        }
    } },
    ask: { params: ['title', 'yes', 'no', 'then'], run: async (s, ctx) => {
        if (await effectAsk(s.title, [{ label: s.yes, value: true }, { label: s.no, value: false }])) await runSteps(s.then, ctx);
    } },
    if: { params: ['cond', 'then'], run: async (s, ctx) => { if (COND[s.cond](ctx)) await runSteps(s.then, ctx); } },
    // 山札の上を1枚めくり、条件に合えばコストなしで使う。合わなければ墓地へ
    topFreeCast: { params: ['filter', 'logCast', 'logMiss'], run: async (s, ctx) => {
        let p = state.players[ctx.owner];
        if (!p.deck.length) return;
        let top = p.deck.pop();
        if (matchCard(s.filter, top)) {
            ctx.vars.card = faceCard(top).name;
            log(fmt(s.logCast, ctx));
            await effectFreeCard(ctx.owner, top);
        }
        else {
            p.grave.push(top);
            log(fmt(s.logMiss, ctx));
        }
    } },
    // このカードの別の面(呪文面)を、場に残したまま唱える
    castFace: { params: ['face', 'log'], run: async (s, ctx) => {
        log(fmt(s.log, ctx));
        await effectSpell(ctx.owner, { id: ctx.x.id, face: s.face, uid: ctx.x.uid });
    } },
};

// ---- 実行 ----
async function runSteps(steps, ctx) {
    for (let s of steps) await EFFECT_STEPS[s.do].run(s, ctx);
}
function runStepsSync(steps, ctx) {
    for (let s of steps) {
        let r = EFFECT_STEPS[s.do].run(s, ctx);
        if (r && typeof r.then === 'function')
            throw new Error(`同期の起点では使えないステップです: ${s.do}`);
    }
}
// cards のうち、いまの面が event の能力を持つものを集める。同じカードが複数あれば、それぞれが誘発する
function collectAbilities(cards, event, base) {
    let found = [];
    for (let z of cards) {
        (faceCard(z).abilities || []).forEach(ab => {
            let ctx = { ...base, x: z, vars: {} };
            if (ab.on === event && whenOk(ab.when, ctx) && !(ab.filter && !matchCard(ab.filter, base.entering || base.played)))
                found.push({ z, ab, ctx });
        });
    }
    return found;
}
// 実行する時に、能力の持ち主がまだ有効か(先の効果で、装備が外れた・場から離れた場合は誘発しない)
function sourceValid(z, event, base) {
    if (EVENTS[event].weapon)
        return z.attachedTo === base.creature.uid;
    if (event === 'friendEnter' || event.startsWith('opp'))
        return state.players[base.owner].field.some(q => q.uid === z.uid);
    return true;
}
async function runAbilities(cards, event, base) {
    for (let { z, ab, ctx } of collectAbilities(cards, event, base))
        if (sourceValid(z, event, base))
            await runSteps(ab.steps || [], ctx);
}
function runAbilitiesSync(cards, event, base) {
    for (let { z, ab, ctx } of collectAbilities(cards, event, base))
        if (sourceValid(z, event, base))
            runStepsSync(ab.steps || [], ctx);
}
function firstAbility(cards, event, base) {
    return collectAbilities(cards, event, base)[0] || null;
}

// ---- カードデータの検証 ----
// cards.js の書き間違い(存在しない起点・ステップ、足りない項目など)を、起動時と tests/cards.js で検出する
function validateCatalog(catalog = CATALOG) {
    let errs = [], ids = new Set();
    const KINDS = ['creature', 'spell', 'weapon', 'tamaseed', 'double'];
    const checkSteps = (steps, where, sync) => {
        if (!Array.isArray(steps)) return errs.push(`${where}: steps が配列ではありません`);
        steps.forEach((s, i) => {
            let w = `${where} steps[${i}]`, def = s && EFFECT_STEPS[s.do];
            if (!def) return errs.push(`${w}: 未知のステップ「${s && s.do}」`);
            for (let k of def.params) if (s[k] === undefined) errs.push(`${w}(${s.do}): 必須項目「${k}」がありません`);
            if (sync && !def.sync) errs.push(`${w}(${s.do}): 同期の起点では使えません`);
            if (s.do === 'choose' && !(ZONES.includes(s.from) && ZONES.includes(s.to))) errs.push(`${w}(choose): from/to は ${ZONES.join('/')} のいずれか`);
            if (s.min !== undefined && !(Number.isInteger(s.min) && s.min >= 0 && (s.max === 'all' || s.min <= s.max))) errs.push(`${w}(${s.do}): min は 0 以上で max 以下の整数`);
            if ((s.do === 'grantTemp' || s.do === 'grantAll') && !STATUS[s.status]) errs.push(`${w}(${s.do}): status は ${Object.keys(STATUS).join('/')} のいずれか`);
            if (s.do === 'if' && !COND[s.cond]) errs.push(`${w}(if): 未知の条件「${s.cond}」`);
            if (s.do === 'modal' && Array.isArray(s.modes)) s.modes.forEach((m, j) => { if (!m.label) errs.push(`${w}(modal) modes[${j}]: label がありません`); checkSteps(m.steps, `${w} modes[${j}]`, sync); });
            if (['ask', 'if'].includes(s.do) && Array.isArray(s.then)) checkSteps(s.then, `${w}.then`, sync);
            if (s.do === 'repeat' && Array.isArray(s.steps)) checkSteps(s.steps, `${w}.steps`, sync);
        });
    };
    const checkFace = (f, where) => {
        if (!f.name) errs.push(`${where}: name がありません`);
        if (!Array.isArray(f.text)) errs.push(`${where}: text が配列ではありません`);
        if (!Array.isArray(f.civilizations)) errs.push(`${where}: civilizations が配列ではありません`);
        if (typeof f.cost !== 'number') errs.push(`${where}: cost が数ではありません`);
        if (!KINDS.includes(f.kind)) errs.push(`${where}: 未知の kind「${f.kind}」`);
        if (f.gzero && typeof f.gzero.saoAtLeast !== 'number') errs.push(`${where}: gzero.saoAtLeast が数ではありません`);
        if (f.ail !== undefined && typeof f.ail !== 'number') errs.push(`${where}: ail が数ではありません`);
        if (f.fla !== undefined && typeof f.fla !== 'number') errs.push(`${where}: fla が数ではありません`);
        if (f.evolve) {
            if (!['neo', 'required'].includes(f.evolve.mode)) errs.push(`${where}: evolve.mode は neo / required`);
            if (f.evolve.mode === 'required' && !f.evolve.hint) errs.push(`${where}: evolve.mode が required のときは hint(進化元がない時の案内)が必要です`);
            if (f.evolve.gneo && f.evolve.mode !== 'neo') errs.push(`${where}: gneo は neo のときだけ使えます`);
        }
        if (f.revolution0 && !(Array.isArray(f.revolution0.civs) && f.revolution0.ask && f.revolution0.log)) errs.push(`${where}: revolution0 には civs / ask / log が必要です`);
        if (f.equip) {
            if (f.kind !== 'weapon') errs.push(`${where}: equip は kind が weapon の面にだけ書けます`);
            if (!f.equip.on || !(f.equip.on.sao || f.equip.on.nameIncludes)) errs.push(`${where}: equip.on には sao か nameIncludes が必要です`);
        }
        (f.statics || []).forEach((s, i) => Object.keys(s.when || {}).forEach(k => { if (!WHEN[k]) errs.push(`${where} statics[${i}]: 未知の条件「${k}」`); }));
        (f.abilities || []).forEach((ab, i) => {
            let w = `${where} abilities[${i}]`, ev = EVENTS[ab.on];
            if (!ev) return errs.push(`${w}: 未知の起点「${ab.on}」`);
            Object.keys(ab.when || {}).forEach(k => { if (!WHEN[k]) errs.push(`${w}: 未知の条件「${k}」`); });
            if (ev.weapon && f.kind !== 'weapon') errs.push(`${w}: ${ab.on} はウエポンの面にだけ書けます`);
            if (ab.on === 'oppPlayReplace') { if (ab.to !== 'deckBottom' || !ab.log) errs.push(`${w}: oppPlayReplace には to: 'deckBottom' と log が必要です`); }
            else checkSteps(ab.steps, w, !!ev.sync);
        });
    };
    for (let c of catalog) {
        if (!c.id) { errs.push('id がないカードがあります'); continue; }
        if (ids.has(c.id)) errs.push(`${c.id}: id が重複しています`);
        ids.add(c.id);
        if (c.faces) c.faces.forEach((f, i) => checkFace(f, `${c.id} 面${i}`));
        else checkFace(c, c.id);
    }
    return errs;
}
const CATALOG_ERRORS = validateCatalog();
if (CATALOG_ERRORS.length)
    console.error('cards.js に問題があります:\n' + CATALOG_ERRORS.join('\n'));
