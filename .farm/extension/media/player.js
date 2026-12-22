'use strict';
// Plays a story: one picture per step of the code, with the same rows moving from picture to picture.
window.Player = (() => {
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, NS = 'http://www.w3.org/2000/svg';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const ROW = 27, HEAD = 26, CH = 7.45, big = n => Number(n).toLocaleString('en');
const NIL = { sql: 'NULL', r: 'NA', py: 'NaN' };
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };

function text(v, lang) {
  if (v === null || v === undefined) return NIL[lang]; if (typeof v === 'boolean') return lang === 'r' ? String(v).toUpperCase() : lang === 'py' ? (v ? 'True' : 'False') : String(v);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toPrecision(6)); const s = String(v).replace(/[T ]00:00:00(\.0+)?$/, ''); return s.length > 20 ? s.slice(0, 19) + '…' : s;
}

// Works out where every cell, header and row strip goes for one picture.
function layout(f, lang) {
  const cells = [], strips = [], heads = [], notes = []; let x0 = 0, H = 0; const spots = {};
  f.grids.forEach((q, gi) => {
    const flag = q.rows.some(r => ['keep', 'drop', 'alone', 'new', 'changed'].includes(r.s)), left = flag ? 24 : 8, w = q.cols.map((c, i) => { const vals = q.rows.map(r => text(r.c[i], lang)), pic = q.rows.some(r => Farm.crops.includes(r.c[i])); return Math.max(34, Math.max(c.name.length > 20 ? 20 : c.name.length, ...vals.map(v => v.length)) * CH + 20 + (pic ? 20 : 0)); }), W = left + w.reduce((a, b) => a + b, 0) + 4;
    let y = 0; if (f.grids.length > 1 || (q.name && gi === 0 && f.grids.length === 1 && !f.piles)) { notes.push({ k: `name${gi}`, x: x0 + left, y: 0, html: esc(q.name), cls: 'gname' }); y = q.name ? 22 : 0; }
    let x = x0 + left; const xs = w.map(v => { const a = x; x += v; return a; }), num = q.cols.map((_, i) => q.rows.some(r => typeof r.c[i] === 'number')), key = gi ? 'R' : '';
    q.cols.forEach((c, i) => heads.push({ k: key + c.k, x: xs[i], y, w: w[i], name: c.name.length > 20 ? c.name.slice(0, 19) + '…' : c.name, full: c.name, num: num[i], fresh: c.fresh, hot: (f.hot || []).includes(c.k) }));
    y += HEAD; let last = null, pile = -1;
    const label = () => { const t = q.tails && q.tails[pile]; if (t) { notes.push({ k: `tail${pile}`, x: x0 + left, y: y + 1, cls: 'tail', html: `<b>${esc(t.name)}</b> ${big(t.n)} row${t.n === 1 ? '' : 's'}` }); y += 24; } };
    q.rows.forEach((r, ri) => {
      const g = r.g === undefined ? null : r.g; if (f.piles && ri && g !== last) { label(); y += 8; } if (f.piles && g !== last) pile++; last = g;
      strips.push({ k: r.k, x: x0, y, w: W, g, s: r.s || null, i: ri }); spots[r.k] = { x: x0, y, w: W };
      r.c.forEach((v, i) => { if (i >= q.cols.length) return; const c = q.cols[i], from = r.cf ? r.cf[i] : r.from ? `${Array.isArray(r.from) ? r.from[i] : r.from}|${c.k}` : null; cells.push({ k: `${r.k}|${c.k}`, row: r.k, col: c.k, x: xs[i], y, w: w[i], v: text(v, lang), raw: v, nil: v === null || v === undefined, num: num[i], pic: Farm.crops.includes(v) ? v : null, fresh: c.fresh, ch: r.ch && r.ch[i], s: r.s, from, ri }); });
      y += ROW;
    });
    if (f.piles) label();
    if (!q.rows.length) { notes.push({ k: 'none', x: x0 + left, y: y + 4, cls: 'more', html: 'no rows at all' }); y += ROW; }
    if (q.more > 0) { notes.push({ k: `more${gi}`, x: x0 + left, y: y + 3, cls: 'more', html: `and ${big(q.more)} more row${q.more === 1 ? '' : 's'}` }); y += 24; }
    if (q.pilesLeft > 0) { notes.push({ k: 'left', x: x0 + left, y: y + 3, cls: 'more', html: `and ${big(q.pilesLeft)} more pile${q.pilesLeft === 1 ? '' : 's'}` }); y += 24; }
    H = Math.max(H, y); x0 += W + 74;
  });
  return { cells, strips, heads, notes, W: x0 - 74, H, spots };
}

function create(host, story, o) {   // o: { lang, code, auto, title }
  const F = story, lang = o.lang, L = F.map(f => f.grids && f.grids.length ? layout(f, lang) : null), pictures = F.some(f => f.image), tall = Math.max(pictures ? 300 : 60, ...L.map(l => l ? l.H : 0), ...F.map(f => f.vars ? 60 + f.vars.length * 58 + (f.ret ? 58 : 0) : 0));
  const wide = Math.max(1, ...L.map(l => l ? l.W : 0));   // one zoom level for the whole story, so nothing jumps
  host.innerHTML = ''; host.className = 'player'; host.tabIndex = -1;
  const src = el('pre', 'src'), steps = el('div', 'steps'), say = el('p', 'say'), stage = el('div', 'stage'), board = el('div', 'board'), svg = document.createElementNS(NS, 'svg'), ctl = el('div', 'ctl');
  say.setAttribute('aria-live', 'polite'); stage.append(board); board.append(svg); svg.setAttribute('class', 'links');
  let chap = null; F.forEach((f, i) => { if (f.chapter && f.chapter !== chap) { chap = f.chapter; steps.append(el('span', 'chap', esc(chap))); } const b = el('button', 'stepb' + (f.warn ? ' warn' : ''), `${esc(f.tag)}${f.n === null || f.n === undefined ? '' : `<small>${big(f.n)}</small>`}`); b.onclick = () => { stop(); go(i); }; b.setAttribute('aria-label', `Step ${i + 1}: ${f.tag}`); steps.append(b); });
  ctl.innerHTML = '<button data-c="back" aria-label="Previous step">‹</button><button data-c="play" class="play"></button><button data-c="next" aria-label="Next step">›</button>';
  const side = el('div', 'side'); side.append(src, say, ctl); const main = el('div', 'show'); main.append(steps, stage); host.append(side, main);
  let at = -1, timer = null, playing = false, sweepT = []; const cellEl = new Map(), stripEl = new Map(), headEl = new Map(), noteEl = new Map(); let old = {};
  const btn = ctl.querySelector('.play'), label = () => { btn.textContent = playing ? 'Pause' : at >= F.length - 1 ? 'Play again' : 'Play'; };
  ctl.onclick = e => { const c = e.target.dataset.c; if (c === 'back') { stop(); go(Math.max(0, at - 1)); } if (c === 'next') { stop(); go(Math.min(F.length - 1, at + 1)); } if (c === 'play') { if (playing) stop(); else { if (at >= F.length - 1) go(0); play(); } } };
  host.addEventListener('keydown', e => { if (/^Arrow(Left|Right)$/.test(e.key) && e.target.closest('.ctl,.steps')) { stop(); go(Math.max(0, Math.min(F.length - 1, at + (e.key === 'ArrowRight' ? 1 : -1)))); e.preventDefault(); } });
  function stop() { playing = false; clearTimeout(timer); label(); }
  function linger(f) { return 1500 + f.say.length * 34 + (f.test ? 500 : 0) + (f.sweep ? f.sweep.length * 520 : 0) + (f.links ? 600 : 0); }
  function play() { playing = true; label(); clearTimeout(timer); timer = setTimeout(() => { if (!host.isConnected) return; if (at < F.length - 1) { go(at + 1); play(); } else stop(); }, at < 0 ? 0 : linger(F[at])); }
  function fit() { const l = L[at]; if (!l) { board.style.transform = ''; return; } const room = stage.clientWidth - 4, page = host.parentElement ? host.parentElement.clientHeight - 70 : 400, k = Math.max(.66, Math.min(1.25, room / wide, Math.max(1, page / tall))); board.style.transform = `scale(${k})`; board.style.width = l.W + 'px'; stage.style.height = Math.ceil(tall * k + 6) + 'px'; }
  const ro = new ResizeObserver(() => { if (at >= 0) fit(); }); ro.observe(stage);

  const put = (e, x, y) => { e.style.transform = `translate(${x}px,${y}px)`; };
  function sync(map, items, make, update, exit) {   // keep what's still there, add what's new, let go of the rest
    const now = new Set(items.map(i => i.k)); for (const [k, e] of map) if (!now.has(k)) { map.delete(k); exit ? exit(e, k) : e.remove(); }
    for (const i of items) { let e = map.get(i.k); const fresh = !e; if (fresh) { e = make(i); map.set(i.k, e); board.append(e); } update(e, i, fresh); }
  }
  const leave = (e, ms = 420) => { e.style.opacity = 0; e.classList.add('gone'); setTimeout(() => e.remove(), calm ? 0 : ms); };

  function go(i) {
    const f = F[i], l = L[i], before = old, first = at < 0; at = i; sweepT.forEach(clearTimeout); sweepT = []; board.querySelectorAll('.slide').forEach(e => e.remove());
    [...steps.querySelectorAll('.stepb')].forEach((b, k) => { b.setAttribute('aria-current', k === i ? 'step' : 'false'); b.classList.toggle('past', k < i); if (k === i) { const p = b.offsetLeft - steps.clientWidth / 2; steps.scrollTo({ left: p, behavior: calm ? 'auto' : 'smooth' }); } });
    say.innerHTML = inline(f.say); code(f); label(); stage.querySelectorAll('.pic,.vars').forEach(e => e.classList.contains('vars') ? e.remove() : leave(e, 300));
    if (f.image) { const im = new Image(); im.className = 'pic'; im.alt = f.say.replace(/[`*]/g, ''); im.src = f.image; stage.append(im); stage.style.height = '300px'; }
    if (!l && !f.image && !f.vars && f.tag) { const v = el('div', 'vars', `<div class="var ch"><span class="vname">${esc(f.tag)}</span><div><span class="box">${/function/.test(f.say) ? 'a function, ready to use' : 'saved for later'}</span></div></div>`); stage.append(v); stage.style.height = tall + 'px'; }
    if (f.vars) { drawVars(f); stage.style.height = tall + 'px'; }
    svg.innerHTML = ''; const items = l || { cells: [], strips: [], heads: [], notes: [], spots: {}, W: 0, H: 0 }, into = f.into || {}, place = {}; board.style.visibility = l ? '' : 'hidden';
    svg.setAttribute('width', items.W); svg.setAttribute('height', items.H);
    sync(stripEl, items.strips, s => { const e = el('div', 'strip'); e.style.width = s.w + 'px'; put(e, s.x, s.y); return e; }, (e, s, fresh) => {
      e.className = `strip${s.g !== null && s.g !== undefined ? ` g${s.g % 6}` : ''}`; e.style.setProperty('--d', `${s.i * 70 + 380}ms`); if (s.s) requestAnimationFrame(() => e.classList.add('s-' + s.s)); e.innerHTML = { keep: '<i>✓</i>', drop: '<i>✕</i>', alone: '<i>?</i>', new: '<i>+</i>', changed: '<i>~</i>' }[s.s] || '';
      if (fresh && !first) { e.style.opacity = 0; put(e, s.x, s.y); e.offsetWidth; } e.style.opacity = ''; e.style.width = s.w + 'px'; put(e, s.x, s.y);
    }, (e, k) => { const t = into[k] && items.spots[into[k]]; if (t) { put(e, t.x, t.y); leave(e, 620); } else leave(e, 260); });
    sync(headEl, items.heads, () => el('div', 'head'), (e, h, fresh) => { e.className = `head${h.num ? ' n' : ''}${h.fresh ? ' fresh' : ''}${h.hot ? ' hot' : ''}`; e.textContent = h.name; e.title = h.full; if (fresh) { put(e, h.x, h.y); if (!first) { e.style.opacity = 0; e.offsetWidth; } } e.style.opacity = ''; e.style.width = h.w + 'px'; put(e, h.x, h.y); }, e => leave(e, 260));
    sync(noteEl, items.notes, n => el('div', n.cls), (e, n, fresh) => { e.className = n.cls; e.innerHTML = n.html; if (fresh) { put(e, n.x, n.y); if (!first) { e.style.opacity = 0; e.offsetWidth; } } e.style.opacity = ''; put(e, n.x, n.y); }, e => e.remove());
    const wait = f.sweep ? new Set(items.cells.filter(c => c.col === f.col).map(c => c.k)) : new Set();
    sync(cellEl, items.cells, () => el('div', 'cell'), (e, c, fresh) => {
      e.className = `cell${c.num ? ' n' : ''}${c.nil ? ' nil' : ''}${c.fresh ? ' fresh' : ''}${c.ch ? ' ch' : ''}${c.s === 'drop' ? ' lost' : c.s === 'dim' ? ' dim' : ''}`; e.style.setProperty('--d', `${c.ri * 70 + 380}ms`);
      const h = c.pic ? `<img alt="" src="${Farm.icon(c.pic)}">${esc(c.v)}` : esc(c.v); if (e._h !== h) { e.innerHTML = h; e._h = h; }
      if (fresh) { const p = c.from && before[c.from]; e.style.transition = 'none'; put(e, p ? p[0] : c.x, p ? p[1] : c.y); e.style.opacity = p || first ? 1 : 0; e.offsetWidth; e.style.transition = ''; }
      e.style.opacity = wait.has(c.k) ? 0 : ''; e.style.width = c.w + 'px'; put(e, c.x, c.y); place[c.k] = [c.x, c.y];
    }, (e, k) => { const r = k.slice(0, k.indexOf('|')), t = into[r] && items.spots[into[r]], m = /translate\(([-\d.]+)px/.exec(e.style.transform); if (t && m) { put(e, +m[1], t.y); leave(e, 620); } else leave(e, 260); });
    old = place; fit();
    if (f.links && l) for (const [n, [a, b]] of f.links.entries()) { const p = l.spots[a], q = l.spots[b]; if (!p || !q) continue; const path = document.createElementNS(NS, 'path'), x1 = p.x + p.w, y1 = p.y + ROW / 2, x2 = q.x + 2, y2 = q.y + ROW / 2; path.setAttribute('d', `M${x1} ${y1} C${x1 + 36} ${y1} ${x2 - 36} ${y2} ${x2} ${y2}`); path.setAttribute('pathLength', '1'); path.style.setProperty('--d', `${450 + n * 110}ms`); svg.append(path); }
    if (f.sweep && l) sweep(f, l);
  }
  function sweep(f, l) {   // the window slides down the rows, filling in one answer at a time
    const cells = l.cells.filter(c => c.col === f.col), show = c => { const e = cellEl.get(c.k); if (e) e.style.opacity = 1; }; if (calm) { cells.forEach(show); return; }
    const w = el('div', 'slide'), s = l.strips; board.append(w); w.style.opacity = 0; const box = (i, lo, hi) => { w.style.width = s[i].w + 'px'; w.style.height = (s[hi].y - s[lo].y + ROW) + 'px'; put(w, s[i].x, s[lo].y); };
    cells.forEach((c, i) => sweepT.push(setTimeout(() => { if (!s[i] || !f.sweep[i]) return; const [lo, hi] = f.sweep[i]; box(i, lo, hi); w.style.opacity = 1; [...stripEl.values()].forEach(e => e.classList.remove('me')); const me = stripEl.get(s[i].k); if (me) me.classList.add('me'); sweepT.push(setTimeout(() => show(c), 260)); }, 700 + i * 520)));
    sweepT.push(setTimeout(() => { w.style.opacity = 0; [...stripEl.values()].forEach(e => e.classList.remove('me')); }, 900 + cells.length * 520));
  }
  function code(f) {
    const c = o.code, at = f.at || [0, 0], b = at[1], a = at[0] + (/^(\s*(\|>|%>%|\+|\.(?=\w))?\s*)(?=\S)/.exec(c.slice(at[0], b)) || [''])[0].length; const x = t => esc(t.replace(/(\S) {2,}/g, '$1 ')); src.innerHTML = f.at ? `<span>${x(c.slice(0, a))}</span><mark>${x(c.slice(a, b))}</mark><span>${x(c.slice(b))}</span>` : `<span>${x(c)}</span>`;
    const m = src.querySelector('mark'); if (m) src.scrollTop = Math.max(0, m.offsetTop - src.clientHeight / 2 + 12);
  }
  function drawVars(f) {   // Python loops: every variable as a box, with a pointer on the current item
    const v = el('div', 'vars'), val = x => typeof x === 'string' ? `"${x}"` : x === null ? 'None' : String(x);
    const draw = (name, t, ptr, ch) => { const body = t.t === 'list' ? t.items.map((x, i) => `<span class="box${i === ptr ? ' on' : ''}"><em>${i}</em>${esc(val(x))}</span>`).join('') || '<span class="none">empty list</span>' : t.t === 'set' ? t.items.map(x => `<span class="box">${esc(val(x))}</span>`).join('') || '<span class="none">empty set</span>' : t.t === 'dict' ? t.items.map(([k, x]) => `<span class="box pair"><b>${esc(val(k))}</b>${esc(val(x))}</span>`).join('') || '<span class="none">empty dict</span>' : `<span class="box">${esc(val(t.v))}</span>`; return `<div class="var${ch ? ' ch' : ''}"><span class="vname">${esc(name)}</span><div>${body}</div></div>`; };
    v.innerHTML = f.vars.map(([n, t]) => draw(n, t, f.ptr && f.ptr[n], (f.ch || []).includes(n))).join('') + (f.ret ? draw('answer', f.ret, null, true) : ''); stage.append(v);
  }
  go(0); if (o.auto && !calm) play(); else label();
  return { stop, go, destroy() { stop(); sweepT.forEach(clearTimeout); ro.disconnect(); } };
}
return { create, inline, esc, el };
})();
