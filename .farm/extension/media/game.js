'use strict';
(() => {
const vs = acquireVsCodeApi(), send = (cmd, o) => vs.postMessage({ cmd, ...o }), { inline, esc } = Player;
const $ = (s, r = document) => r.querySelector(s), LANG = { sql: 'SQL', r: 'R', py: 'Python' }, big = n => Number(n).toLocaleString('en');
let S = null, R = null, lesson = null, replay = null, pulse = null, tab = 'watch', show = 0, flying = false, query = '', peek = false, picked = null, live = null, liveKey = '', closePic = null;

// ------------------------------------------------------------------ text
const crops = h => h.replace(/<code>('|&quot;)?(\w+)\1<\/code>/g, (m, q, w) => Farm.crops.includes(w) ? `<code class="crop"><img alt="" src="${Farm.icon(w)}">${w}</code>` : m);
function md(t) {
  return crops(t.split(/\n{2,}/).map(b => {
    const out = []; let li = [], para = []; const flush = () => { if (li.length) out.push(`<ul>${li.join('')}</ul>`); li = []; }, pf = () => { if (para.length) out.push(`<p>${para.join(' ')}</p>`); para = []; };
    for (const l of b.split('\n')) { const m = l.match(/^(?:-|\d\.) (.*)/); if (m) { pf(); li.push(`<li>${inline(m[1])}</li>`); } else { flush(); para.push(inline(l)); } }
    pf(); flush(); return out.join('');
  }).join(''));
}
const pre = t => `<pre><code>${esc(t)}</code></pre>`;
const nice = v => typeof v === 'number' && !Number.isInteger(v) ? String(+v.toPrecision(7)) : typeof v === 'string' ? v.replace(/[T ]00:00:00(\.0+)?$/, '') : v;
const stars = n => `<span class="stars" role="img" aria-label="${n} of 3 stars">${'★'.repeat(n)}<u>${'★'.repeat(3 - n)}</u></span>`;
const nil = () => ({ sql: 'NULL', r: 'NA', py: 'NaN' })[S.level.lang];
const cut = v => typeof v === 'string' && v.length > 34 ? esc(v.slice(0, 33)) + '…' : cell(v);
const cell = v => v === null ? nil() : (Farm.crops.includes(v) ? `<img alt="" src="${Farm.icon(v)}">` : '') + esc(nice(v));

// ------------------------------------------------------------------ page
const TABS = { watch: 'Watch how', code: 'My code', map: 'Map', almanac: 'Almanac', shed: 'Shed' };
const tidy = m => m.replace(/^Solved\.$/, 'Solved');

function drawTask() {
  const L = S.level, el = $('.task'), win = R && R.ok && !R.sandbox;
  const state = flying ? ['', L.lang === 'sql' ? 'In the air...' : 'Running your code...'] : R && !(R.stale && !R.ok && pulse && pulse.match) ? [R.ok ? 'win' : R.phase === 'error' ? 'err' : 'bad', win ? `${stars(R.stars)} ${inline(tidy(R.message))}${R.coins ? ` <span class="dim">+${R.coins} coins</span>` : ''}` : inline(R.message)] : pulse && pulse.match ? ['win', 'That matches the goal. Fly the drone to lock it in.'] : S.weeding === L.id ? ['', 'Weeds. Solve it again from a blank file, no peeking.'] : null;
  const next = win && R.next ? `<button class="go" data-open="${R.next}">Next level</button>` : `<button class="go run" data-do="run" ${flying ? 'disabled' : ''}>Fly the drone</button>`;
  const left = win ? '' : L.hintsLeft ? `<button class="quiet" data-do="hint">Hint</button>` : L.canReveal ? '<button class="quiet" data-do="reveal">Show the answer</button>' : '';
  el.innerHTML = `<div class="ask">${R && R.sandbox ? '<p>Anything goes here. Nothing is scored.</p>' : win ? md(R.debrief || 'Your code is below, played back step by step.') : md(L.mission) + L.hints.map(h => `<p class="hint">${inline(h)}</p>`).join('')}</div><div class="acts">${next}${left}</div>${state ? `<p class="radio ${state[0]}${R && R.stale && !R.ok && !(pulse && pulse.match) ? ' old' : ''}" role="status">${state[1]}</p>` : ''}`;
}
function drawTop() {
  const L = S.level, w = S.worlds.find(x => x.n === L.world);
  $('.sign').innerHTML = R && R.sandbox ? '<b>Sandbox</b>' : `<b>${esc(L.id)} ${esc(L.title)}</b><span>${esc(w.name)}, ${LANG[L.lang]}</span>`;
  $('.purse').innerHTML = `<b><i></i>${big(S.coins)}</b><small>${S.solvedCount} of ${S.total}</small>`;
  document.body.classList.toggle('dark-sky', S.wear.sky === 'night' || S.wear.sky === 'dusk');
  $('nav').innerHTML = Object.entries(TABS).map(([k, n]) => `<button role="tab" data-tab="${k}" aria-selected="${tab === k}">${n}${k === 'map' && S.weeds.length ? ` (${S.weeds.length} weedy)` : ''}</button>`).join('');
  document.body.dataset.tab = tab; if (window.onFarmTab) onFarmTab(tab, S.weeds.length);
}
function drawSound() { const b = $('.sound'), on = S.sound !== false; Sound.set(on); b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', 'Sound'); b.title = on ? 'Sound is on' : 'Sound is off'; b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="horn" d="M3 9v6h4l5 5V4L7 9z"/><path d="${on ? 'M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13' : 'M16 9l6 6M22 9l-6 6'}"/></svg>`; }
// What a finished flight sounds like. Tiles make their own sounds on the way, in farm.js.
function hear(r) {
  if (r.phase === 'solved') Sound.play('win', { stars: r.stars, coins: r.coins, boss: S.level.boss, opened: r.opened && r.opened.length > 0, weeded: r.weeded, finale: r.finale });
  else Sound.play(r.phase === 'error' ? 'error' : r.sandbox ? 'landed' : 'miss');
}
function draw() { if (!S) return; drawTop(); drawTask(); drawPage(); }

// ------------------------------------------------------------------ the scene: goal, live preview, result
function table(t, o = {}) {
  const rows = t.rows.slice(0, o.most || 5), cols = t.columns.slice(0, 7), num = cols.map((_, i) => t.rows.some(r => typeof r[i] === 'number')), total = t.total ?? t.rows.length, want = o.want && new Set(o.want.map(c => c.toLowerCase()));
  return `<table><thead><tr>${cols.map((c, i) => `<th class="${num[i] ? 'n' : ''}${c === o.bad ? ' off' : want ? (want.has(c.toLowerCase()) ? ' ok' : ' off') : ''}">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cols.map((c, i) => `<td class="${r[i] === null ? 'nil' : num[i] ? 'n' : ''}${c === o.bad ? ' off' : ''}">${o.most > 9 ? cell(r[i]) : cut(r[i])}</td>`).join('')}</tr>`).join('')}</tbody></table><p class="${o.count !== undefined && o.count !== total ? 'off' : ''}">${total > rows.length ? 'First ' + rows.length + ' of ' : ''}${big(total)} row${total === 1 ? '' : 's'}</p>`;
}
const boardOf = (title, body, cls = '') => `<div class="wood ${cls}"><h3>${title}</h3><div class="paper">${body}</div></div>`;
function legend(items) { $('.legend').classList.toggle('up', items.some(([c]) => c === 'ghost')); $('.legend').innerHTML = items.map(([c, t]) => `<span><i class="${c}"></i>${t}</span>`).join(''); }
function drawScene(quiet) {
  const G = lesson && lesson.goal, L = S && S.level, box = $('.boards'), now = R && !R.stale ? R : null; if (!L) return; box.innerHTML = ''; legend([]);
  const mine = now ? now.table : pulse ? { columns: pulse.columns, rows: pulse.rows, total: pulse.n } : null, sand = now && now.sandbox;
  const tilesOf = t => t && t.columns.some(c => /^plot_id$/i.test(c));
  if (sand ? tilesOf(R.table) : G && G.view === 'field') {
    if (sand || now) { if (R.table && (R.tiles || []).length) { Farm.fly(R.tiles, R.extra || [], R.missing || [], R.phase === 'solved', quiet); legend([['good', 'visited'], ...(R.extra && R.extra.length ? [['bad', 'wrong']] : []), ...(R.missing && R.missing.length ? [['miss', 'missed']] : [])]); return; } if (sand) { Farm.reset(); return; } }
    Farm.reset(); Farm.goalTiles(G.tiles); const sp = picked !== null && pulse && pulse.steps[picked] ? pulse.steps[picked].tiles : pulse && pulse.tiles; if (sp) Farm.spotlight(sp);
    legend([['goal', `goal: ${big(G.tiles.length)} tiles`], ...(sp ? [['mine', `yours: ${big(sp.length)}`]] : [])]); return;
  }
  if (!sand && G && G.view === 'bars' && Farm.bars(G.table, mine && mine.rows.length ? mine : null, quiet)) { legend([['ghost', 'goal'], ...(mine ? [['bar', 'yours']] : [])]); if (now && R.phase === 'solved' && !quiet) Farm.cheer(); return; }
  Farm.boards(); let h = '';
  if (G && !sand) h += boardOf('Make this', G.image ? `<img alt="The chart to make" src="${G.image}">` : table(G.table));
  if (now && R.image) h += boardOf('Yours', `<img alt="Your chart" src="${R.image}">`, R.ok ? 'good' : ''); else if (mine && mine.columns.length) h += boardOf('Yours', table(mine, G && G.table && !sand ? { bad: now && R.badColumn, want: G.table.columns, count: G.table.total } : { most: 9 }), (now ? R.ok : pulse && pulse.match) && !sand ? 'good' : '');
  box.innerHTML = h; if (now && R.phase === 'solved' && !quiet) Farm.cheer();
}
function drawStrip() {   // the query as a chain of clauses, each with how many rows are left
  const el = $('.strip-live'); if (!S || S.level.lang !== 'sql' || R && R.sandbox) { el.innerHTML = ''; return; }
  if (!pulse) { el.innerHTML = R || !lesson ? '' : '<span class="wait">Start typing. Your query draws itself here.</span>'; return; }
  const top = Math.max(1, ...pulse.steps.map(s => s.n || 0)); el.classList.toggle('stale', !!pulse.stale);
  el.innerHTML = pulse.steps.map((s, i) => `${i ? '<em>›</em>' : ''}<button data-pick="${i}" aria-pressed="${picked === i}" title="${esc(s.tag + ' ' + s.text)}"><small>${esc(s.tag)}</small><b>${s.n === null ? '' : big(s.n)}</b><i style="width:${s.n === null ? 0 : Math.max(3, 100 * s.n / top)}%"></i></button>`).join('');
}

// ------------------------------------------------------------------ pages
function mount(host, story, o) { if (live) live.destroy(); live = Player.create(host, story, o); }
const PAGES = {
  watch(main, L, w) {
    if (S.weeding === L.id && !peek) { main.innerHTML = '<p>This one is a memory check, so the lesson is hidden.</p><button class="quiet" data-do="learn">Show it anyway</button>'; return; }
    const shows = lesson ? lesson.shows : [], cur = shows[Math.min(show, shows.length - 1)];
    main.innerHTML = `${L.solution ? `<h2>One way to do it</h2><p class="dim">Read it, close it, then type it yourself. This level grows weeds tomorrow.</p>${pre(L.solution)}` : ''}
      ${lesson && lesson.pic ? '<div class="picture"></div>' : ''}
      ${shows.length > 1 ? `<div class="pick" role="group" aria-label="Examples">${shows.map((s, i) => `<button data-show="${i}" aria-pressed="${s === cur}">${esc(s.title || 'Example')}</button>`).join('')}</div>` : ''}
      <div class="host"></div>
      ${!lesson ? '<p class="dim">Drawing the lesson...</p>' : !cur && !lesson.pic ? `<div class="words">${md(L.learn)}</div>` : ''}
      ${cur || (lesson && lesson.pic) ? `<details><summary>Read it in words</summary><div class="words">${md(L.learn)}</div></details>` : ''}
      ${w.sprint ? `<p class="dim">Goes with Stats Sprint lesson ${esc(w.sprint)}.</p>` : ''}`;
    if (lesson && lesson.pic) try { closePic = Pictures.draw(lesson.pic, $('.picture'), lesson.facts); } catch (e) { console.error(e); $('.picture').remove(); const d = $('main details'); if (d) d.open = true; }
    if (cur && cur.frames) mount($('.host'), cur.frames, { lang: L.lang, code: cur.code, auto: !(lesson.pic) }); else if (cur) $('.host').innerHTML = pre(cur.code);
  },
  code(main) {
    if (flying) { main.innerHTML = '<p class="dim">Waiting for the drone to land.</p>'; return; }
    if (!R) { main.innerHTML = '<p class="dim">Fly the drone, and your own code plays here one step at a time.</p>'; return; }
    let h = '';
    if (R.phase === 'solved') h += `<div class="won">${R.finale ? '<h2>You un-replaced the analyst</h2><p>That query is the hard end of what a bank or insurer asks an entry-level analyst. You wrote it from a blank file. Go apply to something.</p>' : ''}${R.weeded ? `<p>Weeds cleared. They're back in ${R.every} day${R.every === 1 ? '' : 's'}.</p>` : ''}${(R.opened || []).map(o => `<p><b>${esc(o.name)}</b> is open (${LANG[o.lang]}). ${esc(o.blurb)} <button class="quiet" data-open="${o.first}">Go there</button></p>`).join('')}</div>`;
    if (R.phase === 'error' && R.raw) h += `<h2>What it said</h2>${pre(R.raw)}`;
    if (R.warnings && R.warnings.length) h += R.warnings.map(x => `<p class="hint">${esc(x)}</p>`).join('');
    h += '<div class="host"></div>'; if (R.console) h += `<h2>Printed</h2>${pre(R.console)}`;
    if (R.table && R.table.columns.length) { const t = R.table; h += `<details ${replay && replay.frames ? '' : 'open'}><summary>Every row you returned (${big(t.total)})</summary><div class="tbl">${table({ ...t, rows: t.rows }, { most: 300, bad: R.badColumn })}</div></details>`; }
    main.innerHTML = h.replace('<div class="won"></div>', ''); if (replay && replay.frames) mount($('.host'), replay.frames, { lang: replay.lang, code: replay.code, auto: R.phase !== 'error' });
  },
  map(main, L) {
    const weeds = S.weeds.slice(0, 3).map(id => { for (const w of S.worlds) for (const l of w.levels) if (l.id === id) return l; });
    main.innerHTML = `${weeds.length ? `<h2>Weeds are growing</h2><p>Solve these again from a blank file so they stick. Each one pays 5 coins and stays clear for longer.</p><div class="row">${weeds.map(l => `<button class="quiet" data-weed="${l.id}">${l.id} ${esc(l.title)}</button>`).join('')}</div>` : ''}
      ${S.worlds.map(w => { const done = w.levels.filter(l => l.stars).length, boss = w.levels[w.levels.length - 1]; return `<section class="world ${w.open ? '' : 'shut'}"><h2>${w.n}. ${esc(w.name)} <small>${LANG[w.lang]}${w.n === 9 ? ', R and Python' : ''}, ${done} of ${w.levels.length}</small></h2>
        <p>${w.open ? esc(w.blurb) : `Locked. Beat the boss of ${w.needs.map(esc).join(', ').replace(/, ([^,]*)$/, ' and $1')}.`}${w.open && w.n < 9 && !boss.stars && done < 3 ? ' Know this already? Go straight for the boss.' : ''}</p>
        <div class="plots">${w.levels.map(l => `<button class="plot ${l.boss ? 'boss' : ''} ${l.weeds ? 'weedy' : l.stars ? 'done' : l.open ? '' : 'shut'} ${l.id === L.id ? 'now' : ''}" ${l.open ? `data-open="${l.id}"` : 'disabled'} title="${esc(l.title)}">${l.boss ? 'Boss' : l.id.slice(2).replace(/^0/, '')}<small>${'★'.repeat(l.stars)}</small></button>`).join('')}</div></section>`; }).join('')}`;
  },
  almanac(main) {
    const q = query.toLowerCase(), hit = c => !q || (c.name + ' ' + c.what + ' ' + c.use).toLowerCase().includes(q), known = S.cards.filter(c => c.known), farm = Farm.farm, schema = farm ? farm.schema.filter(t => !q || t.table.includes(q) || t.columns.some(c => c.name.toLowerCase().includes(q))) : [];
    main.innerHTML = `<input type="search" placeholder="Find a function, table or column" aria-label="Search the almanac" value="${esc(query)}">
      <h2>Tables on the farm</h2><div class="cards">${schema.map(t => `<div class="card"><b>${t.table}</b><p class="dim">${t.columns.map(c => `${esc(c.name)} <i>${c.type}</i>`).join(', ')}</p></div>`).join('')}</div>
      <h2>Functions you've met: ${known.length} of ${S.cards.length}</h2><p class="dim">New ones appear as you reach their level.<span class="hover-tip"> Hover any of them in your code for the same card.</span></p>
      <div class="cards">${(q ? S.cards : known).filter(hit).map(c => `<div class="card ${c.known ? '' : 'new'}"><b>${esc(c.name)}</b> <span class="dim">${LANG[c.lang]}</span><p>${esc(c.what)}</p><code>${esc(c.use)}</code></div>`).join('')}</div>`;
  },
  shed(main) {
    main.innerHTML = `<p>You have <b>${big(S.coins)} coins</b> to spend on the drone. None of it makes the queries easier.</p><div class="shop">${S.shop.map(i => { const own = S.owned.includes(i.id), on = S.wearIds[i.kind] === i.id; return `<div class="item ${on ? 'on' : ''}"><canvas data-item="${i.id}"></canvas><b>${esc(i.name)}</b><button class="quiet" data-shop="${i.id}" aria-label="${esc(i.name)}, ${on ? 'take off' : own ? 'put on' : `${i.cost} coins`}" ${!own && S.coins < i.cost ? 'disabled' : ''}>${on ? 'Take off' : own ? 'Put on' : `${i.cost} coins`}</button></div>`; }).join('')}</div>
      <h2>Sandbox</h2><p>A blank file to try anything on the farm's tables. Nothing is scored.</p><div class="row">${Object.entries(LANG).map(([k, n]) => `<button class="quiet" data-sandbox="${k}">${n}</button>`).join('')}</div>`;
    for (const c of main.querySelectorAll('canvas[data-item]')) { const it = S.shop.find(i => i.id === c.dataset.item), r = c.getBoundingClientRect(), x = c.getContext('2d'); c.width = r.width * 2; c.height = r.height * 2; x.scale(2, 2); const s = it.kind === 'sky' ? Farm.SKY[it.value] : Farm.SKY.day, gr = x.createLinearGradient(0, 0, 0, r.height); gr.addColorStop(0, s[0]); gr.addColorStop(1, s[1]); x.fillStyle = gr; x.fillRect(0, 0, r.width, r.height); Farm.drawDrone(x, r.width / 2, r.height / 2 + 12, 1.15, 40, { paint: it.kind === 'paint' ? it.value : S.wear.paint, hat: it.kind === 'hat' ? it.value : null }); }
  },
};
function drawPage() {   // leave the lesson alone if nothing on it changed, so a hint doesn't restart the animation
  const L = S.level, key = tab === 'watch' ? [tab, L.id, show, peek, !!lesson, L.solution ? 1 : 0, S.weeding].join() : tab === 'code' ? [tab, L.id, flying, R ? R.stamp : 0, replay ? replay.stamp : 0].join() : ''; if (key && key === liveKey) return; liveKey = key;
  if (live) { live.destroy(); live = null; } if (closePic) { closePic(); closePic = null; } PAGES[tab]($('main'), L, S.worlds.find(x => x.n === L.world));
}

// ------------------------------------------------------------------ input
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return; const d = b.dataset;
  if (d.tab) { tab = d.tab; Sound.play('tab'); draw(); $('main').scrollTop = 0; $(`[data-tab=${tab}]`).focus({ preventScroll: true }); } else if (d.open) { Sound.play('open'); send('open', { id: d.open }); }
  else if (d.show) { show = +d.show; drawPage(); } else if (d.pick) { picked = picked === +d.pick ? null : +d.pick; drawStrip(); if (R) R.stale = true; drawScene(); }
  else if (d.weed) { Sound.play('open'); send('weed', { id: d.weed }); } else if (d.shop) send('shop', { id: d.shop }); else if (d.sandbox) send('sandbox', { lang: d.sandbox });
  else if (d.do === 'learn') { peek = true; drawPage(); } else if (d.do === 'sound') { S.sound = S.sound === false; drawSound(); Sound.play('hint'); send('sound', { on: S.sound }); } else if (d.do) send(d.do);
});
document.addEventListener('input', e => { if (e.target.type === 'search') { query = e.target.value; drawPage(); const i = $('input[type=search]'); i.focus(); i.setSelectionRange(query.length, query.length); } });
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) { e.preventDefault(); send('run'); } });   // saving works from here too
document.addEventListener('keydown', e => { if (e.target.dataset && e.target.dataset.tab && /Arrow(Left|Right)/.test(e.key)) { const k = Object.keys(TABS); tab = k[(k.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : k.length - 1)) % k.length]; draw(); $(`[data-tab=${tab}]`).focus(); } });

// Hints and the shop answer with a new state, so listen for what's different in it.
function changed(was) {
  if (S.owned.length > was.owned.length) Sound.play('buy'); else if (Object.keys(S.wearIds).some(k => S.wearIds[k] !== was.wearIds[k])) Sound.play('wear');
  if (S.level.id === was.level.id && !flying) { if (S.level.solution && !was.level.solution) Sound.play('reveal'); else if (S.level.hints.length > was.level.hints.length) Sound.play('hint'); }
}

const toTop = () => { $('main').scrollTop = 0; $('#app').scrollTop = 0; };   // on a phone the whole panel scrolls
let stamp = 0;
addEventListener('message', ({ data: m }) => {
  if (m.type === 'state') { const was = S; S = m.state; Farm.state(S); drawSound(); draw(); if (was) changed(was); }
  else if (m.type === 'farm') { Farm.load(m); if (S) { draw(); drawScene(true); } }
  else if (m.type === 'level') { R = null; lesson = null; replay = null; pulse = null; picked = null; show = 0; flying = false; tab = 'watch'; peek = false; liveKey = ''; Farm.reset(); $('.boards').innerHTML = ''; legend([]); draw(); drawStrip(); toTop(); }
  else if (m.type === 'lesson') { if (!S || m.id !== S.level.id) return; lesson = m; draw(); drawScene(true); drawStrip(); }
  else if (m.type === 'pulse') { if (!S || m.id !== S.level.id) return; if (!m.pulse) { if (pulse) { pulse.stale = true; pulse.match = false; drawStrip(); drawTask(); } return; } const was = pulse; pulse = m.pulse; if (pulse.match && !(was && was.match) && !m.keep) Sound.play('match'); if (was && picked !== null && !pulse.steps[picked]) picked = null; if (!m.keep && R) R.stale = true; drawStrip(); drawTask(); if (!R || R.stale) drawScene(); }
  else if (m.type === 'edited') { if (R && !flying && !R.stale) { R.stale = true; drawTask(); drawScene(true); } }
  else if (m.type === 'flying') { flying = true; R = null; Sound.play('takeoff'); if (S) drawTask(); toTop(); }
  else if (m.type === 'result') { flying = false; R = { ...m.result, stamp: ++stamp }; replay = null; picked = null; tab = m.quiet ? tab : 'code'; draw(); drawStrip(); drawScene(m.quiet); if (!m.quiet) { toTop(); const r = R; Farm.afterLanding(() => hear(r)); } }
  else if (m.type === 'replay') { if (!R) return; replay = { ...m.replay, stamp: ++stamp }; if (tab === 'code') drawPage(); }
  else if (m.type === 'tab') { tab = m.tab; draw(); if (!/watch|code/.test(tab)) toTop(); }
  else if (m.type === 'typing') { document.body.classList.toggle('typing', m.on); if (m.on) toTop(); Farm.size(); }
  else if (m.type === 'broken') { $('main').innerHTML = `<h2>The farm's data didn't load</h2><p>${esc(m.message)}</p><p>Rebuild it from a terminal in this folder: <code>python3 .farm/tools/build_data.py</code></p>`; }
});
Farm.start(); send('ready');
})();
