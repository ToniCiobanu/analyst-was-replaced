'use strict';
// Turns a SQL query into a story: a list of pictures showing what each clause does to the real rows.
// A picture ("frame") is { tag, at, say, n, unit, grids, links, sweep, chapter }.
// A grid is { name, cols: [{ k, name, fresh }], rows: [{ k, c, s, g, from, into }], more }.
// Rows keep the same key from picture to picture, so the panel can move them instead of redrawing.

// ------------------------------------------------------------ reading SQL
function lex(src) {
  const out = [], re = /(--[^\n]*|\/\*[\s\S]*?\*\/|\s+)|('(?:[^']|'')*')|("(?:[^"]|"")*")|([A-Za-z_]\w*)|(\d+(?:\.\d+)?)|(<>|<=|>=|!=|::|\|\||[\s\S])/g;
  let m, d = 0;
  while ((m = re.exec(src))) {
    if (m[1]) continue; const v = m[0]; if (v === ')') d--;
    out.push({ v, u: m[4] ? v.toUpperCase() : v, t: m[2] ? 'str' : m[3] ? 'qid' : m[4] ? 'word' : m[5] ? 'num' : 'p', s: m.index, e: m.index + v.length, d });
    if (v === '(') d++;
  }
  return out;
}
const name_ = t => t.t === 'qid' ? t.v.slice(1, -1) : t.v;
const quote = s => /^[a-z_]\w*$/i.test(s) ? s : `"${s}"`;
class Skip extends Error {}

class Query {
  constructor(src, tk) { this.src = src; this.tk = tk; this.base = tk.length ? tk[0].d : 0; }
  text(a, b) { return a < b ? this.src.slice(this.tk[a].s, this.tk[b - 1].e) : ''; }
  span(a, b) { return a < b ? [this.tk[a].s, this.tk[b - 1].e] : null; }
  close(i) { const d = this.tk[i].d; let j = i + 1; while (j < this.tk.length && !(this.tk[j].v === ')' && this.tk[j].d === d)) j++; return j; }   // index of the matching )
  split(a, b, test) {   // cut a..b wherever test(token) holds at the outer level, ignoring CASE blocks
    const d = this.base, out = []; let from = a, c = 0;
    for (let i = a; i < b; i++) { const t = this.tk[i]; if (t.d !== d) continue; if (t.u === 'CASE') c++; if (t.u === 'END' && c) c--; if (!c && test(t, i)) { out.push([from, i]); from = i + 1; } }
    out.push([from, b]); return out;
  }
}

function parse(src, tk) {
  const q = new Query(src, tk), out = { ctes: [], parts: [], recursive: false }; let i = 0;
  if (tk[0] && tk[0].u === 'WITH') {
    i++; if (tk[i].u === 'RECURSIVE') { out.recursive = true; i++; }
    for (;;) {
      const start = i, name = name_(tk[i++]); let cols = '';
      if (tk[i] && tk[i].v === '(') { const e = q.close(i); cols = q.text(i, e + 1); i = e + 1; }
      if (!tk[i] || tk[i].u !== 'AS') throw new Skip('with'); i++;
      while (tk[i] && /^(NOT|MATERIALIZED)$/.test(tk[i].u)) i++;
      if (!tk[i] || tk[i].v !== '(') throw new Skip('with'); const e = q.close(i); if (e >= tk.length) throw new Skip('bracket');
      out.ctes.push({ name, cols, body: tk.slice(i + 1, e), full: q.text(start, e + 1), at: q.span(start, e + 1), head: q.span(start, i) }); i = e + 1;
      if (tk[i] && tk[i].v === ',') { i++; continue; } break;
    }
  }
  const rest = new Query(src, tk.slice(i)), r = rest.tk; if (!r.length) throw new Skip('no select');
  let a = 0; const ops = [];
  for (let k = 0; k < r.length; k++) if (r[k].d === rest.base && /^(UNION|INTERSECT|EXCEPT)$/.test(r[k].u)) { out.parts.push(r.slice(a, k)); const all = r[k + 1] && r[k + 1].u === 'ALL'; ops.push({ op: r[k].u + (all ? ' ALL' : ''), at: [r[k].s, r[k + (all ? 1 : 0)].e] }); k += all ? 1 : 0; a = k + 1; }
  out.parts.push(r.slice(a)); out.ops = ops; out.main = [r[0].s, r[r.length - 1].e]; return out;
}

const AGG = /^(COUNT|SUM|AVG|MIN|MAX|MEDIAN|MODE|STDDEV|STDDEV_SAMP|STDDEV_POP|VAR_SAMP|VARIANCE|PERCENTILE_CONT|PERCENTILE_DISC|QUANTILE|QUANTILE_CONT|STRING_AGG|LIST|ARRAY_AGG|ANY_VALUE|FIRST|LAST|ARG_MAX|ARG_MIN|BOOL_AND|BOOL_OR|CORR)$/;
const JOINWORD = /^(JOIN|INNER|LEFT|RIGHT|FULL|OUTER|CROSS|NATURAL|SEMI|ANTI|ASOF|POSITIONAL)$/;

function clauses(src, tk) {   // SELECT ... FROM ... WHERE ... into named ranges
  const q = new Query(src, tk), c = {}, marks = [];
  tk.forEach((t, i) => { if (t.d !== q.base || t.t !== 'word') return; const n = tk[i + 1]; const w = { SELECT: 1, FROM: 1, WHERE: 1, HAVING: 1, QUALIFY: 1, WINDOW: 1, LIMIT: 1, OFFSET: 1 }[t.u] ? t.u : /^(GROUP|ORDER)$/.test(t.u) && n && n.u === 'BY' ? t.u : null; if (w && !(t.u === 'FROM' && marks.some(m => m[0] === 'FROM'))) marks.push([w, i]); });
  if (!marks.length || marks[0][0] !== 'SELECT') throw new Skip('not a select');
  marks.forEach(([w, i], k) => { const e = k + 1 < marks.length ? marks[k + 1][1] : tk.length, a = i + (/GROUP|ORDER/.test(w) ? 2 : 1); c[w] = { a, e, at: q.span(i, e), text: q.text(a, e) }; });
  if (c.WINDOW || c.OFFSET) throw new Skip('window'); c.q = q; return c;
}

function readFrom(c) {
  const { q } = c, { a, e } = c.FROM, tk = q.tk, items = []; let i = a, kind = 'FROM', start = a;
  while (i < e) {
    const it = { kind, s: start }; let st = i;
    if (tk[i].v === '(') i = q.close(i) + 1;
    else { i++; while (i < e && tk[i].v === '.') i += 2; if (i < e && tk[i].v === '(') i = q.close(i) + 1; }
    it.src = q.text(st, i); it.fn = tk[st].v === '(' || !!(tk[st + 1] && tk[st + 1].v === '(' && st + 1 < i); it.name = it.src[0] === '(' ? 'rows' : name_(tk[st]);
    if (i < e && tk[i].u === 'AS') i++;
    let alias = null, cols = '';
    if (i < e && (tk[i].t === 'word' || tk[i].t === 'qid') && !JOINWORD.test(tk[i].u) && !/^(ON|USING|TABLESAMPLE)$/.test(tk[i].u)) { alias = name_(tk[i++]); if (i < e && tk[i].v === '(') { const z = q.close(i); cols = q.text(i, z + 1); i = z + 1; } }
    it.alias = alias || it.name; if (it.src[0] === '(' && alias) it.name = alias; if (cols) it.src = `${it.src} AS ${quote(it.alias)}${cols}`;
    if (i < e && tk[i].u === 'ON') { const f = ++i; while (i < e && !(tk[i].d === q.base && (JOINWORD.test(tk[i].u) && tk[i + 1] && tk[i + 1].v !== '(' || tk[i].v === ','))) i++; it.on = q.text(f, i); it.onTk = tk.slice(f, i); }
    else if (i < e && tk[i].u === 'USING') { const z = q.close(i + 1); it.using = q.text(i + 1, z + 1); it.onTk = tk.slice(i + 1, z + 1); i = z + 1; }
    it.at = q.span(it.s, i); items.push(it); if (i >= e) break;
    start = i; const w = []; if (tk[i].v === ',') { i++; kind = 'CROSS JOIN'; } else { while (i < e && JOINWORD.test(tk[i].u)) w.push(tk[i++].u); if (!w.length) throw new Skip('from'); kind = w.join(' ').replace('INNER ', '').replace(' OUTER', ''); }
    if (/NATURAL|ASOF|SEMI|ANTI|POSITIONAL/.test(kind)) throw new Skip('join kind');
  }
  return items;
}
const wrap = (items, n) => items.slice(0, n).map((t, i) => `${i ? (t.kind === 'JOIN' ? 'JOIN' : t.kind) + ' ' : ''}(SELECT *, row_number() OVER () AS __r${i} FROM ${t.src}) AS ${quote(t.alias)}${t.on ? ` ON ${t.on}` : t.using ? ` USING ${t.using}` : ''}`).join(' ');

function readItems(c) {
  const { q } = c; let { a, e } = c.SELECT; const tk = q.tk; c.distinct = tk[a] && tk[a].u === 'DISTINCT'; if (c.distinct) a++;
  if (tk[a] && tk[a].u === 'ON' && c.distinct) throw new Skip('distinct on');
  return q.split(a, e, t => t.v === ',').filter(([x, y]) => x < y).map(([x, y]) => {
    let z = y, alias = null; const l = tk[y - 1], p = tk[y - 2];
    if (y - x >= 3 && p.u === 'AS' && p.d === q.base) { alias = name_(l); z = y - 2; }
    else if (y - x >= 2 && (l.t === 'qid' || (l.t === 'word' && l.u !== 'END')) && l.d === q.base && (p.t !== 'p' || p.v === ')') && !/^(NOT|AND|OR|IS|IN|BETWEEN|OVER)$/.test(p.u)) { alias = name_(l); z = y - 1; }
    const part = tk.slice(x, z), star = part[part.length - 1].v === '*' && (part.length === 1 || part[1].v === '.');
    const plain = !star && part.every((t, i) => i % 2 ? t.v === '.' : t.t === 'word' || t.t === 'qid') && !/^(NULL|TRUE|FALSE|CURRENT_DATE)$/.test(part[0].u);
    const it = { expr: q.text(x, z), at: q.span(x, y), star, plain, tk: part, name: alias || (plain ? name_(part[part.length - 1]) : q.text(x, z)), col: plain ? name_(part[part.length - 1]) : null, owner: (plain || star) && part.length > 1 ? name_(part[0]) : null };
    it.windows = windows(q.src, part); it.agg = part.some((t, i) => AGG.test(t.u) && part[i + 1] && part[i + 1].v === '(' && !inWindow(it.windows, t));
    return it;
  });
}
const inWindow = (ws, t) => ws.some(w => w.fn[0] <= t.s && t.s < w.fn[1] && t.s === w.fn[0]);

function windows(src, tk) {
  const q = new Query(src, tk), out = [];
  tk.forEach((t, i) => {
    if (t.u !== 'OVER' || !tk[i + 1] || tk[i + 1].v !== '(') return;
    const z = q.close(i + 1); let k = i - 1; if (!tk[k] || tk[k].v !== ')') return; const d = tk[k].d; while (k > 0 && !(tk[k].v === '(' && tk[k].d === d)) k--; k--;
    const w = { fn: [tk[k].s, tk[z].e], text: src.slice(tk[k].s, tk[z].e), name: tk[k].u, call: src.slice(tk[k].s, tk[i - 1].e), over: src.slice(tk[i].s, tk[z].e), part: '', order: '', prec: null, exact: true };
    const inner = tk.slice(i + 2, z); if (inner.length) {
      const b = inner[0].d, at = u => inner.findIndex((x, n) => x.d === b && x.u === u && (!/^(PARTITION|ORDER)$/.test(u) || (inner[n + 1] && inner[n + 1].u === 'BY')));
      const p = at('PARTITION'), o = at('ORDER'), f = inner.findIndex(x => x.d === b && /^(ROWS|RANGE|GROUPS)$/.test(x.u)), end = f < 0 ? inner.length : f, cut = (x, y) => x < y ? src.slice(inner[x].s, inner[y - 1].e) : '';
      if (p >= 0) w.part = cut(p + 2, o >= 0 ? o : end); if (o >= 0) w.order = cut(o + 2, end);
      if (f >= 0) { w.frame = cut(f, inner.length); const m = w.frame.match(/BETWEEN\s+(\d+)\s+PRECEDING\s+AND\s+CURRENT\s+ROW/i) || w.frame.match(/ROWS\s+(\d+)\s+PRECEDING/i); if (m) w.prec = +m[1]; else if (!/UNBOUNDED\s+PRECEDING/i.test(w.frame) || /FOLLOWING/i.test(w.frame)) w.exact = false; }
    }
    out.push(w);
  });
  return out;
}

// ------------------------------------------------------------ words for the captions
const tick = s => '`' + s.replace(/\s+/g, ' ').replace(/`/g, '') + '`';
const short = (s, n = 64) => { s = s.replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 3) + '...' : s; };
const num = n => Number(n).toLocaleString('en');
const count = (n, w = 'row') => `${num(n)} ${w}${+n === 1 ? '' : 's'}`;
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
function sayAgg(it) {
  const t = it.expr.replace(/\s+/g, ' '), u = t.toUpperCase(), arg = (u.match(/\b(?:SUM|AVG|MIN|MAX|COUNT|MEDIAN)\s*\(/) || []).length, inner = (re) => (t.match(re) || [])[1];
  const n = `\`${it.name}\``;
  if (/AVG\s*\(\s*CASE/.test(u) || /AVG\s*\([^()]*::\s*INT/.test(u)) return `${n} averages 1s and 0s, which gives a rate`;
  if (/SUM\s*\(\s*CASE/.test(u) || /FILTER\s*\(/.test(u)) return `${n} adds up only the rows that match its condition`;
  if (/COUNT\s*\(\s*CASE/.test(u)) return `${n} counts only the rows that match`;
  if (/COUNT\s*\(\s*\*\s*\)/.test(u)) return `${n} counts the rows`;
  if (/COUNT\s*\(\s*DISTINCT/.test(u)) return `${n} counts how many different values there are`;
  if (/COUNT\s*\(/.test(u)) return `${n} counts the values that aren't NULL`;
  if (/SUM\s*\(/.test(u)) return `${n} adds up ${tick(short(inner(/SUM\s*\(\s*([^()]+)/i) || 'the values', 40))}`;
  if (/AVG\s*\(/.test(u)) return `${n} takes the average`;
  if (/PERCENTILE|MEDIAN|QUANTILE/.test(u)) return `${n} lines the values up and takes the one at that point`;
  if (/MIN\s*\(/.test(u)) return `${n} keeps the smallest`; if (/MAX\s*\(/.test(u)) return `${n} keeps the biggest`;
  return `${n} is worked out from each pile`;
}
function sayWindow(w, grouped) {
  const all = !w.part && !w.order, where = w.part ? `inside each \`${short(w.part, 40)}\`` : 'over all the rows', by = w.order ? ` in order of ${tick(short(w.order, 44))}` : '';
  if (w.name === 'LAG') return `LAG looks one row back${by}${w.part ? ', ' + where : ''}. The first row has nothing behind it, so it gets NULL.`;
  if (w.name === 'LEAD') return `LEAD looks one row ahead${by}${w.part ? ', ' + where : ''}.`;
  if (w.name === 'ROW_NUMBER') return `Number the rows 1, 2, 3 ${where}${by}. Ties still get different numbers.`;
  if (w.name === 'RANK') return `Rank the rows ${where}${by}. Ties share a number, and the next one is skipped.`;
  if (w.name === 'DENSE_RANK') return `Rank the rows ${where}${by}. Ties share a number and nothing is skipped.`;
  if (w.prec !== null) return `Each row looks at itself and the ${w.prec} rows before it${by}. The window slides down as you go.`;
  if (w.order) return `A running total: each row covers everything above it plus itself${w.part ? ', ' + where : ''}${by}.`.replace('A running total: each', /SUM|COUNT/.test(w.name) ? 'A running total: each' : 'Each');
  return all ? `The empty OVER () means every row can see the whole table. No rows are squashed.` : `Every row sees the others with the same ${tick(short(w.part, 40))}. No rows are squashed.`;
}

// ------------------------------------------------------------ building the pictures
const MAXC = 5;
class Teller {
  constructor(run, code) { this.run = run; this.code = code; this.words = new Set(lex(code).filter(t => t.t === 'word' || t.t === 'qid').map(t => name_(t).toLowerCase())); }
  async ask(...stmts) {   // each statement selects a '<name>' AS __set first, so an empty answer can't be mistaken for the next one
    const sets = await this.run('SET threads=1;\n' + stmts.filter(Boolean).join(';\n')); const out = {};
    for (const s of sets) if (s.columns[0] === '__set' && s.rows.length) out[s.rows[0][0]] = { columns: s.columns.slice(1), rows: s.rows.map(r => r.slice(1)) };
    return out;
  }
  async tell() {
    const tk = lex(this.code), q = new Query(this.code, tk), stmts = q.split(0, tk.length, t => t.v === ';').filter(([a, b]) => a < b);
    if (!stmts.length) throw new Skip('empty'); const [a, b] = stmts[stmts.length - 1];
    if (stmts.length > 1 || !/^(SELECT|WITH|FROM)$/.test(tk[a].u)) throw new Skip('writes');
    return this.query(tk.slice(a, b), '', null);
  }
  async query(tk, pre, chapter) {
    const p = parse(this.code, tk), frames = []; let ctx = pre;
    if (p.recursive) return this.recursive(p, chapter);
    for (const c of p.ctes) {
      const f = await this.query(c.body, ctx, c.name); f[f.length - 1].say += ` Save this result as \`${c.name}\`.`; frames.push(...f);
      ctx = (ctx ? ctx + ', ' : 'WITH ') + c.full;
    }
    const main = p.parts.length > 1 ? await this.union(p, ctx) : await this.core(p.parts[0], ctx);
    main.forEach(f => { f.chapter = chapter || (p.ctes.length ? 'main query' : null); }); frames.push(...main); return frames;
  }

  cols(all, used, max, must = []) {   // which columns to draw: the ones the query mentions, then a few others for context
    const pick = new Set(must); for (const c of all) if (pick.size < max && this.words.has(c.name.toLowerCase())) pick.add(c.k);
    for (const c of all) if (pick.size < Math.min(max, Math.max(used, 4))) pick.add(c.k);
    return all.filter(c => pick.has(c.k));
  }
  split(set, n) {   // columns of "a.*, __r0, b.*, __r1" sorted into tables
    const out = []; let t = 0; set.columns.forEach((c, i) => { if (/^__r\d+$/.test(c)) { t++; return; } if (t < n && !/^__/.test(c)) out.push({ k: `${t}.${c}`, name: c, t, i }); }); return out;
  }

  async core(tk, pre) {
    const c = clauses(this.code, tk), items = readItems(c), P = pre ? pre + ' ' : '';
    if (!c.FROM) { const s = await this.ask(`${P}SELECT 'v' AS __set, q.* FROM (${this.code.slice(tk[0].s, tk[tk.length - 1].e)}) AS q`), v = s.v; return [{ tag: 'SELECT', at: c.SELECT.at, say: 'Work out the values.', n: 1, unit: 'row', grids: [{ name: '', cols: v.columns.map((n, i) => ({ k: 'v' + i, name: n, fresh: true })), rows: v.rows.map((r, i) => ({ k: 'v' + i, c: r })), more: 0 }] }]; }
    const from = readFrom(c), J = from.length, W = wrap(from, J), R = [...Array(J).keys()].map(i => `__r${i}`);
    const id = n => `concat_ws('_', ${[...Array(n).keys()].map(i => `coalesce(__r${i}::VARCHAR, 'x')`).join(', ')})`;
    const conds = this.conds(c), wAll = c.WHERE ? `(${c.WHERE.text})` : 'TRUE', lim = c.LIMIT && /^\d+$/.test(c.LIMIT.text.trim()) ? +c.LIMIT.text : null;
    const star = from.map(t => `${quote(t.alias)}.*`).join(', '), alias = {}; items.forEach(t => { if (!t.star && (!t.plain || t.expr.replace(/"/g, '').split('.').pop().trim().toLowerCase() !== t.name.toLowerCase())) alias[t.name.toLowerCase()] = t; });
    // DuckDB lets HAVING use a name made in SELECT, so swap those names for what they stand for
    c.having = c.HAVING ? c.q.tk.slice(c.HAVING.a, c.HAVING.e).map((t, i, a) => t.t === 'word' && alias[t.v.toLowerCase()] && !(a[i - 1] && a[i - 1].v === '.') && !(a[i + 1] && /^[.(]$/.test(a[i + 1].v)) ? `(${alias[t.v.toLowerCase()].expr})` : this.code.slice(t.s, t.e)).join(' ') : '';
    const wins = items.flatMap(t => t.windows.map(w => ({ ...w, item: t })));
    if (c.QUALIFY) for (const w of windows(this.code, c.q.tk.slice(c.QUALIFY.a, c.QUALIFY.e))) wins.push({ ...w, item: null });
    let groups = null;
    if (c.GROUP) groups = c.q.split(c.GROUP.a, c.GROUP.e, t => t.v === ',').map(([a, b]) => { const t = c.q.text(a, b), l = alias[t.toLowerCase()]; if (/^ALL$/i.test(t)) return null; if (/^\d+$/.test(t)) return { expr: items[+t - 1].expr, name: items[+t - 1].name }; return l ? { expr: l.expr, name: l.name, made: true } : { expr: t, name: t.split('.').pop() }; });
    if (groups && groups.includes(null)) groups = items.filter(t => !t.agg).map(t => ({ expr: t.expr, name: t.name }));
    const squash = !!groups || items.some(t => t.agg); if (!groups && c.distinct) { if (items.some(t => t.star)) throw new Skip('distinct *'); groups = items.map(t => ({ expr: t.expr, name: t.name })); }

    // how many rows survive each step
    const cnt = await this.ask(`${P}SELECT 'cnt' AS __set, count(*) AS n${conds.map((_, i) => `, count(*) FILTER (WHERE ${conds.slice(0, i + 1).map(x => `(${x.text})`).join(' AND ')})`).join('')} FROM ${W}`,
      ...from.slice(0, -1).map((_, j) => `${P}SELECT 'j${j}' AS __set, count(*) AS n FROM ${wrap(from, j + 1)}`));
    const N = cnt.cnt.rows[0], ctx = { c, items, P, from, J, W, R, id, conds, wAll, lim, star, wins, N, cnt };
    return squash || c.distinct ? this.grouped(ctx, groups || []) : this.plain(ctx);
  }
  conds(c) {
    if (!c.WHERE) return []; const { q } = c, { a, e } = c.WHERE; let hasOr = false; q.split(a, e, t => { if (t.u === 'OR') hasOr = true; return false; });
    if (hasOr) return [{ text: c.WHERE.text, at: c.WHERE.at }]; let between = false;
    const cut = q.split(a, e, t => { if (t.u === 'BETWEEN') between = true; if (t.u !== 'AND') return false; if (between) { between = false; return false; } return true; });
    if (cut.length > 4) return [{ text: c.WHERE.text, at: c.WHERE.at }];
    return cut.map(([x, y], i) => ({ text: q.text(x, y), at: q.span(i ? x - 1 : x - 1, y) }));
  }

  // FROM, JOIN and WHERE look the same whether or not rows are grouped later
  async opening(x, sample, base, keep) {
    const { c, from, J, conds, N, cnt, P } = x, frames = [], all = this.split(base, J), idx = Object.fromEntries(base.columns.map((n, i) => [n, i]));
    const cell = (r, col) => r[col.i], r_ = (r, t) => r[idx['__r' + t]], key = (r, n) => 'b' + [...Array(n).keys()].map(t => r_(r, t) === null ? 'x' : r_(r, t)).join('_');
    const onNames = new Set(from.flatMap(t => (t.onTk || []).filter(k => k.t !== 'p').map(k => name_(k).toLowerCase())));
    const must = J > 1 ? all.filter(k => onNames.has(k.name.toLowerCase())).map(k => k.k) : [];
    let shown = J > 1 ? from.flatMap((_, t) => { const mine = all.filter(k => k.t === t), m = must.filter(k => k.startsWith(t + '.')).slice(0, 2); return this.cols(mine, J > 2 ? 2 : 3, J > 2 ? Math.max(2, m.length) : 3, m); }) : this.cols(all, 0, MAXC);
    const inOn = shown.map(k => ({ ...k, key: onNames.has(k.name.toLowerCase()) }));
    if (J === 1) frames.push({ tag: 'FROM', at: from[0].at, say: from[0].fn ? `Start with this list of ${count(N[0])}.` : `Start with every row of \`${from[0].name}\`.`, n: N[0], grids: [{ name: from[0].name, cols: shown, rows: sample.map(r => ({ k: key(r, 1), c: shown.map(k => cell(r, k)) })), more: N[0] - sample.length }] });
    else {
      let left = from[0].name;
      for (let j = 1; j < J; j++) {
        const nL = cnt['j' + (j - 1)].rows[0][0], nJ = j === J - 1 ? N[0] : cnt['j' + j].rows[0][0], cl = inOn.filter(k => k.t < j).sort((a, b) => a.t - b.t).slice(-4), cr = inOn.filter(k => k.t === j), it = from[j], keepsLeft = /LEFT|FULL/.test(it.kind);
        const L = new Map(), Rt = new Map(), links = [];
        for (const r of sample) { const lk = key(r, j), rk = 't' + j + '_' + r_(r, j); if (!L.has(lk)) L.set(lk, { k: lk, c: cl.map(k => cell(r, k)) }); if (r_(r, j) !== null) { if (!Rt.has(rk)) Rt.set(rk, { k: rk, c: cr.map(k => cell(r, k)) }); if (!links.some(l => l[0] === lk && l[1] === rk)) links.push([lk, rk]); } else L.get(lk).s = 'alone'; }
        const spare = await this.ask(`${P}SELECT 'r' AS __set, * FROM (SELECT *, row_number() OVER () AS __r FROM ${it.src}) WHERE __r NOT IN (SELECT __r${j} FROM ${wrap(from, j + 1)} WHERE __r${j} IS NOT NULL) LIMIT 1`, !keepsLeft && j === 1 ? `${P}SELECT 'l' AS __set, * FROM (SELECT *, row_number() OVER () AS __r FROM ${from[0].src}) WHERE __r NOT IN (SELECT __r0 FROM ${wrap(from, 2)}) LIMIT 1` : null).catch(() => ({}));
        const grab = (s, cols) => cols.map(k => { const i = s.columns.indexOf(k.name); return i < 0 ? null : s.rows[0][i]; });
        if (spare.r) Rt.set('sr', { k: 'sr', c: grab(spare.r, cr), s: 'dim' }); if (spare.l) L.set('sl', { k: 'sl', c: grab(spare.l, cl), s: 'drop' });
        const on = it.on ? tick(short(it.on, 70)) : it.using ? tick(it.using) : null, grew = nJ > nL && !/CROSS/.test(it.kind), lgrid = { name: left, cols: cl, rows: [...L.values()], more: nL - [...L.keys()].filter(k => k !== 'sl').length - (spare.l ? 1 : 0) }, rgrid = { name: it.name + (it.alias !== it.name ? ` (${it.alias})` : ''), cols: cr, rows: [...Rt.values()], more: null };
        const lone = [...L.values()].some(r => r.s === 'alone');
        if (j === 1) frames.push({ tag: 'FROM', at: from[0].at, say: from[0].fn ? 'Start with this list.' : `Start with every row of \`${from[0].name}\`${from[0].alias !== from[0].name ? `, called \`${from[0].alias}\` for short` : ''}.`, n: nL, grids: [{ ...lgrid, rows: lgrid.rows.map(r => ({ ...r, s: null })) }] });
        frames.push({ tag: it.kind, at: it.at, say: on ? `Match each row on the left to the rows on the right where ${on}.${spare.l ? ' No match? The row is dropped.' : ''}${lone && keepsLeft ? ' LEFT JOIN keeps rows with no match.' : ''}` : 'Pair every row on the left with every row on the right.', n: nL, grids: [lgrid, rgrid], links });
        const cols = [...cl, ...cr.map(k => ({ ...k, fresh: true }))];
        const seen = new Set(), rows = []; for (const r of sample) { const k = key(r, j + 1); if (seen.has(k)) continue; seen.add(k); rows.push({ k, c: cols.map(q => cell(r, q)), from: cols.map(q => q.t < j ? key(r, j) : 't' + j + '_' + r_(r, j)), s: r_(r, j) === null ? 'alone' : null }); }
        frames.push({ tag: 'matched', at: it.at, say: grew ? `${count(nL)} became ${num(nJ)}. A row with several matches is **repeated** once for each, so be careful what you add up after this.` : `Each match becomes one wider row.${rows.some(r => r.s === 'alone') ? ' Where nothing matched, the right side is NULL.' : ''}`, n: nJ, warn: grew, grids: [{ name: 'joined', cols, rows, more: nJ - rows.length }] });
        left = 'joined so far';
      }
    }
    // WHERE, one condition at a time
    const bcols = J > 1 ? inOn : shown; let live = sample;
    for (let i = 0; i < conds.length; i++) {
      const w = idx['__c' + (i + 1)], before = i ? N[i] : N[0], after = N[i + 1], keys = live.map(r => key(r, J)), sub = await this.subquery(conds[i], P, x, keys);
      let also = null; const each = sub && sub.each; if (each) { also = { k: 'each' + i, name: sub.each.name, fresh: true }; const see = sub.each.by, dash = bcols.slice(0, 4); Object.assign(sub, { grids: [{ name: '', cols: [...dash, also], rows: live.map((r, j) => ({ k: keys[j], c: [...dash.map(k => cell(r, k)), see.get(keys[j])] })), more: Math.max(0, before - live.length) }], col: also.k, sweep: live.map((_, j) => [j, j]) }); }
      if (sub) frames.push(sub); const wc = also ? [...bcols.slice(0, 4), also] : bcols, wv = r => also ? [...bcols.slice(0, 4).map(k => cell(r, k)), each.by.get(key(r, J))] : bcols.map(k => cell(r, k)); if (sub) delete sub.each;
      const nulls = live.some(r => r[w] === null);
      frames.push({ tag: i ? 'AND' : 'WHERE', at: conds[i].at, say: `${i ? 'And also' : 'Keep rows where'} ${tick(short(conds[i].text, 80))}.${nulls && !/IS (NOT )?NULL/i.test(conds[i].text) ? ' For NULL the answer is "don\'t know", so those rows go too.' : ''}${sub && sub.holes ? ' That NULL could be **any** number, so SQL is never sure a row is not in the list. Nobody gets through.' : ''}`, n: after, was: before, test: true, hot: bcols.filter(k => conds[i].text.toLowerCase().split(/\W+/).includes(k.name.toLowerCase())).map(k => k.k), grids: [{ name: '', cols: wc.map(k => ({ ...k, fresh: false })), rows: live.map(r => ({ k: key(r, J), c: wv(r), s: r[w] === true ? 'keep' : 'drop' })), more: Math.max(0, before - live.length) }] });
      live = live.filter(r => r[w] === true);
    }
    return { frames, live, shown: bcols, all, key: r => key(r, J), cell, idx };
  }
  async subquery(cond, P, x, keys) {   // WHERE x > (SELECT ...): show what the brackets work out to
    const tk = lex(cond.text), i = tk.findIndex((t, k) => t.v === '(' && tk[k + 1] && tk[k + 1].u === 'SELECT'); if (i < 0) return null;
    const q = new Query(cond.text, tk), e = q.close(i), inner = cond.text.slice(tk[i].e, tk[e].s), at0 = this.code.indexOf('(' + inner + ')', cond.at[0]);
    try {
      const s = await this.ask(`${P}SELECT 'n' AS __set, count(*) FROM (${inner}) AS q`, `${P}SELECT 's' AS __set, q.* FROM (${inner}) AS q LIMIT 6`); if (!s.s) return null; const n = s.n.rows[0][0]; let holes = 0; if (s.s.columns.length === 1 && i > 1 && tk[i - 1].u === 'IN' && tk[i - 2].u === 'NOT') holes = (await this.ask(`${P}SELECT 'z' AS __set, count(*) - count(c0) FROM (${inner}) AS q(c0)`)).z.rows[0][0];
      return { tag: '( )', at: at0 < 0 ? cond.at : [at0, at0 + inner.length + 2], say: n === 1 ? 'The query in brackets runs first and hands back one value.' : `The query in brackets runs first and hands back a list of ${num(n)}.${holes ? ' Look: there is a NULL in it.' : ''}`, holes, n, grids: [{ name: 'the brackets', cols: s.s.columns.map((k, j) => ({ k: 's' + j, name: short(k, 28), fresh: true })), rows: s.s.rows.map((r, j) => ({ k: 's' + j, c: r })), more: n - s.s.rows.length }] };
    } catch (e2) {   // it mentions the outer row, so it runs again for each one
      const exists = i > 0 && tk[i - 1].u === 'EXISTS', id = x.id(x.J), m = await this.ask(`${P}SELECT 'm' AS __set, ${id} AS k, (${exists ? `SELECT count(*) FROM (${inner}) AS __q` : inner}) AS v FROM ${x.W} WHERE ${id} IN (${keys.map(k => `'${k.slice(1)}'`).join(', ')})`);
      return { tag: 'for each', at: at0 < 0 ? cond.at : [at0, at0 + inner.length + 2], say: exists ? 'This one runs again for every row, looking for matches for that row. Here is how many each one finds.' : 'This one runs again for every row, so each row gets its own answer to compare with.', n: null, each: { name: exists ? 'matches found' : 'its own answer', by: new Map(m.m.rows.map(r => ['b' + r[0], r[1]])) } };
    }
  }
  dropped(x) {   // one label per row: which condition threw it out (0 = none did)
    return x.conds.length ? `CASE ${x.conds.map((k, i) => `WHEN (${k.text}) IS NOT TRUE THEN ${i + 1}`).join(' ')} ELSE 0 END` : '0';
  }
  baseSql(x, extra, pick) { return `${x.P}SELECT 'base' AS __set, ${x.from.map((t, i) => `${quote(t.alias)}.*`).join(', ')}${x.conds.map((k, i) => `, (${k.text}) AS __c${i + 1}`).join('')}${extra} , ${this.dropped(x)} AS __out FROM ${x.W} QUALIFY ${pick} ORDER BY ${x.R.join(', ')}`; }
  winCols(wins, pre = '') { return wins.map((w, i) => `, row_number() OVER (${w.part ? `PARTITION BY ${w.part} ` : ''}${w.order ? `ORDER BY ${w.order}` : ''}) AS __wn${i}, ${w.part ? `dense_rank() OVER (ORDER BY ${w.part.replace(/\s+(ASC|DESC)\b/gi, '')})` : '1'} AS __wp${i}${w.item ? '' : `, ${w.text} AS __wv${i}`}`).join(''); }
  winPick(w) { return w.part ? '(__wp0 <= 2 AND __wn0 <= 4)' : '__wn0 <= 8'; }

  async plain(x) {
    const { c, items, P, W, R, J, id, wAll, lim, wins } = x, sel = items.map(t => t.star ? t.expr : `${t.expr} AS ${quote(t.name)}`).join(', ');
    const inner = `SELECT ${id(J)} AS __id${c.QUALIFY ? `, (${c.QUALIFY.text}) AS __q` : ''}${this.winCols(wins)}, ${sel} FROM ${W} WHERE ${wAll}${c.ORDER ? ` ORDER BY ${c.ORDER.text}` : ''}`;
    const top = lim === null ? 6 : Math.min(lim, 6), kept = c.QUALIFY ? 'row_number() OVER (PARTITION BY __q)' : '__pos';
    const pick = wins.length ? this.winPick(wins[0]) : lim === null ? '__pos <= 6' : `__pos <= ${top} OR (__pos > ${lim} AND __pos <= ${lim + 3})`;
    const s = await this.ask(`${P}SELECT 'n' AS __set, count(*) FROM (${this.code.slice(c.q.tk[0].s, c.q.tk[c.q.tk.length - 1].e)}) AS q`, `${P}SELECT 'fin' AS __set, *, row_number() OVER () AS __pos FROM (${inner}) AS q QUALIFY ${pick}`);
    const fin = s.fin || { columns: ['__id'], rows: [] }, fi = Object.fromEntries(fin.columns.map((n, i) => [n, i])), ids = fin.rows.map(r => r[fi.__id]);
    const b = await this.ask(this.baseSql(x, '', `(${id(J)} IN (${ids.map(v => `'${v}'`).join(',') || "''"})) OR (__out > 0 AND row_number() OVER (PARTITION BY ${this.dropped(x)} ORDER BY ${R.join(', ')}) <= ${ids.length > 4 ? 2 : 3})`));
    if (!b.base) throw new Skip('no rows');
    const o = await this.opening(x, b.base.rows, b.base), frames = o.frames, live = N => x.N[x.N.length - 1];
    // SELECT: which columns stay, which are new
    const out = []; let at = fin.columns.findIndex((n, i) => i > 0 && !/^__/.test(n));
    for (const t of items) { if (t.star) { const mine = o.all.filter(k => t.owner ? quote(x.from[k.t].alias).toLowerCase() === t.owner.toLowerCase() : true), stars = x.from.length; let k = 0; while (at < fin.columns.length && k < mine.length + (t.owner ? 1 : stars)) { if (!/^__r\d/.test(fin.columns[at]) && !/^__/.test(fin.columns[at])) out.push({ k: mine[k] ? mine[k].k : 'x' + at, name: fin.columns[at], i: at, item: t }); k++; at++; } }
      else { const k = t.plain && o.all.find(q => q.name.toLowerCase() === t.col.toLowerCase() && (!t.owner || x.from[q.t].alias.toLowerCase() === t.owner.toLowerCase())); out.push({ k: k ? k.k : 'n' + at, name: t.name, i: at, item: t, fresh: !k && !t.windows.length, made: !k }); at++; } }
    let cols = this.cols(out, 0, MAXC + 1, out.filter(k => k.made).slice(0, 4).map(k => k.k)); const byId = new Map(fin.rows.map(r => ['b' + r[fi.__id], r])), order = o.live.map(r => o.key(r)).filter(k => byId.has(k));
    const total = live(), row = (k, cs, extra) => { const r = byId.get(k), old = b.base.rows.find(q => o.key(q) === k); return { k, c: cs.map(q => q.i < 0 ? old[q.old] : r[q.i]), ...extra }; };
    let keys = order;
    wins.forEach((w, i) => {   // window functions: colour the partitions, then let the window sweep down
      const val = w.item ? out.find(k => k.item === w.item) : { k: 'wv' + i, name: w.name.toLowerCase(), i: fi['__wv' + i], fresh: true }; if (!val) return;
      const base = o.shown.map(k => ({ ...k, i: -1, old: k.i })), prev = wins.slice(0, i).map(u => u.item ? out.find(k => k.item === u.item) : null).filter(Boolean), cs = [...this.trim(base, 5 - prev.length, w), ...prev.map(k => ({ ...k, fresh: false })).filter(k => k.k !== val.k), { ...val, fresh: true }];
      keys = [...order].sort((a, b2) => { const p = byId.get(a), q = byId.get(b2); return p[fi['__wp' + i]] - q[fi['__wp' + i]] || p[fi['__wn' + i]] - q[fi['__wn' + i]]; });
      const g = keys.map(k => w.part ? byId.get(k)[fi['__wp' + i]] - 1 : null), sweep = this.sweep(w, g);
      frames.push({ tag: 'OVER', at: w.fn, say: sayWindow(w), n: total, sweep, col: val.k, grids: [{ name: '', cols: cs, rows: keys.map((k, n) => row(k, cs, { g: g[n] })), more: total - keys.length }] });
    });
    if (c.QUALIFY) {
      const l = frames[frames.length - 1], g = l.grids[0], left = s.n.rows[0][0];
      frames.push({ tag: 'QUALIFY', at: c.QUALIFY.at, say: `Now keep rows where ${tick(short(c.QUALIFY.text, 80))}. WHERE can't do this, because it runs before the window.`, n: left, was: total, test: true, grids: [{ ...g, cols: g.cols.map(k => ({ ...k, fresh: false })), rows: g.rows.map(r => ({ ...r, s: byId.get(r.k)[fi.__q] === true ? 'keep' : 'drop' })), more: g.more }] });
      keys = keys.filter(k => byId.get(k)[fi.__q] === true);
    }
    const n1 = c.QUALIFY ? s.n.rows[0][0] : total, made = out.filter(k => k.fresh && !(k.item && k.item.windows.length)), allStar = items.every(t => t.star), grid = (ks, more, st) => ({ name: '', cols, rows: ks.map(k => row(k, cols, st ? { s: st(k) } : {})), more });
    if (!(allStar && frames.length > 1)) frames.push({ tag: 'SELECT', at: c.SELECT.at, say: allStar ? 'The `*` means keep every column.' : made.length ? `Work out ${list(made.slice(0, 3).map(k => `\`${k.name}\``))} for each row${made[0].item && made[0].item.expr.length < 60 ? `: ${tick(made[0].item.expr)}` : ''}.` : `Keep only ${out.length === 1 ? 'this column' : 'these columns'}: ${list(out.slice(0, 6).map(k => `\`${k.name}\``))}.`, n: n1, grids: [grid(keys, n1 - keys.length)] });
    cols = cols.map(k => ({ ...k, fresh: false }));
    if (c.ORDER) { keys = keys.sort((p, q) => byId.get(p)[fi.__pos] - byId.get(q)[fi.__pos]); frames.push({ tag: 'ORDER BY', at: c.ORDER.at, say: this.sayOrder(c), n: n1, hot: cols.filter(k => c.ORDER.text.toLowerCase().split(/\W+/).includes(k.name.toLowerCase())).map(k => k.k), grids: [grid(keys, n1 - keys.length)] }); }
    if (lim !== null && lim < n1) { const inTop = k => byId.get(k)[fi.__pos] <= lim; frames.push({ tag: 'LIMIT', at: c.LIMIT.at, say: `Keep the first ${lim}.`, n: lim, was: n1, test: true, grids: [grid(keys, n1 - keys.length, k => inTop(k) ? 'keep' : 'drop')] }); keys = keys.filter(inTop); }
    return this.finish(frames, () => grid(keys, s.n.rows[0][0] - keys.length), s.n.rows[0][0]);
  }
  trim(cols, max, w) { const near = (w.part + ' ' + w.order + ' ' + w.call).toLowerCase().split(/\W+/), must = cols.filter(k => near.includes(k.name.toLowerCase())); const keep = new Set([...must, ...cols].slice(0, Math.max(max, 2) + 0).map(k => k.k)); return cols.filter(k => keep.has(k.k)); }
  sweep(w, g) {
    return g.map((p, i) => { let lo = i, hi = i; while (lo > 0 && g[lo - 1] === p) lo--; while (hi < g.length - 1 && g[hi + 1] === p) hi++;
      if (w.name === 'LAG') return [Math.max(lo, i - 1), i > lo ? i - 1 : i]; if (w.name === 'LEAD') return i < hi ? [i + 1, i + 1] : [i, i];
      if (!w.order || !w.exact) return [lo, hi]; if (w.prec !== null) return [Math.max(lo, i - w.prec), i]; return [lo, i]; });
  }
  sayOrder(c) { const t = c.ORDER.text.replace(/\s+/g, ' '); if (/^CASE/i.test(t)) return 'Sort by a number that the CASE gives each value. You choose the order, not the alphabet.'; const [a, ...b] = t.split(','), desc = /\bDESC\b/i.test(a); return `Sort by ${tick(a.replace(/\s+(ASC|DESC)\b.*/i, ''))}, ${desc ? 'biggest first' : 'smallest first'}.${b.length && !/\(/.test(a) ? ` Ties are settled by ${tick(b.join(',').trim())}.` : ''}`; }
  finish(frames, grid, n) { const l = frames[frames.length - 1]; if (l.test) frames.push({ tag: 'result', at: null, say: `And that's the answer: ${count(n)}.`, n, grids: [grid()] }); return frames; }

  async grouped(x, groups) {
    const { c, items, P, W, R, J, id, wAll, lim, wins, conds, N } = x, cur = N[N.length - 1];
    const gk = f => groups.length ? `concat_ws('¦', ${groups.map(g => `coalesce(${f(g.expr)}::VARCHAR, '∅')`).join(', ')})` : "'all'", sel = items.map(t => `${t.expr} AS ${quote(t.name)}`).join(', ');
    if (items.some(t => t.star)) throw new Skip('star with group');
    const by = c.GROUP ? ` GROUP BY ${groups.length ? groups.map(g => g.expr).join(', ') : c.GROUP.text}` : c.distinct && groups.length ? ` GROUP BY ${groups.map(g => g.expr).join(', ')}` : '', lone = J > 1 && /LEFT/.test(x.from[J - 1].kind) ? `, bool_and(${R[J - 1]} IS NULL) AS __lone` : '';
    const inner = `SELECT ${gk(e => `min(${e})`)} AS __id, count(*) AS __cnt${lone}${c.HAVING ? `, (${c.having}) AS __h` : ''}${this.winCols(wins)}, ${sel} FROM ${W} WHERE ${wAll}${by}${c.ORDER ? ` ORDER BY ${c.ORDER.text}` : ''}`;
    const s = await this.ask(`${P}SELECT 'n' AS __set, count(*) FROM (${this.code.slice(c.q.tk[0].s, c.q.tk[c.q.tk.length - 1].e)}) AS q`, `${P}SELECT 'g' AS __set, count(*) FROM (SELECT 1 FROM ${W} WHERE ${wAll}${groups.length ? ` GROUP BY ${groups.map(g => g.expr).join(', ')}` : ' LIMIT 1'}) AS q`,
      `${P}SELECT 'fin' AS __set, *, row_number() OVER () AS __pos, ${c.HAVING ? 'row_number() OVER (PARTITION BY coalesce(__h, false))' : 'row_number() OVER ()'} AS __hp FROM (${inner}) AS q QUALIFY ${wins.length ? this.winPick(wins[0]) : c.HAVING ? `(__h AND __hp <= 4) OR (__h IS NOT TRUE AND __hp <= 3)` : lim !== null ? `__pos <= ${Math.min(lim, 5)} OR (__pos > ${lim} AND __pos <= ${lim + 2})` : `__pos <= 6${lone ? ' OR __lone' : ''}`}`);
    if (!s.fin) throw new Skip('no groups'); let fin = s.fin; const fi = Object.fromEntries(fin.columns.map((n, i) => [n, i])), total = s.g.rows[0][0];
    if (lone) { const l = fin.rows.filter(r => r[fi.__lone] === true).slice(0, 1), o = fin.rows.filter(r => r[fi.__lone] !== true).slice(0, 5); fin = { ...fin, rows: [...o, ...l].sort((a, b) => a[fi.__pos] - b[fi.__pos]) }; }
    const key = r => 'g' + r[fi.__id]; let order = [...fin.rows].sort((a, b) => cmpText(a[fi.__id], b[fi.__id]));
    // the piles: three groups, up to three rows from each
    const mix = c.HAVING ? [...fin.rows.filter(r => r[fi.__h] === true).slice(0, 2), ...fin.rows.filter(r => r[fi.__h] !== true).slice(0, 1)] : lone && fin.rows.some(r => r[fi.__lone] === true) ? [...fin.rows.filter(r => r[fi.__lone] !== true).slice(0, 2), ...fin.rows.filter(r => r[fi.__lone] === true)] : fin.rows.slice(0, 3), piles = order.filter(r => mix.includes(r)), per = groups.length ? (piles.length < 3 ? 4 : 3) : 7;
    const ok = `${this.dropped(x)} = 0`, pk = gk(e => `(${e})`);
    const b = await this.ask(this.baseSql(x, `, ${pk} AS __gk`, `(${ok} AND ${pk} IN (${piles.map(r => `'${String(r[fi.__id]).replace(/'/g, "''")}'`).join(',')}) AND row_number() OVER (PARTITION BY ${ok}, ${pk} ORDER BY ${R.join(', ')}) <= ${per}) OR (NOT (${ok}) AND row_number() OVER (PARTITION BY ${this.dropped(x)} ORDER BY ${R.join(', ')}) <= 2)`));
    const o = await this.opening(x, b.base.rows, b.base), frames = o.frames, gi = Object.fromEntries(piles.map((r, i) => [r[fi.__id], i])), kept = o.live.map(r => ({ r, g: gi[r[o.idx.__gk]] })).sort((p, q) => p.g - q.g);
    const names = groups.map(g => tick(short(g.name, 30))), unique = c.distinct && !c.GROUP, cs = [...o.shown], sizes = piles.map((r, i) => r[fi.__cnt] - kept.filter(k => k.g === i).length);
    if (groups.length) frames.push({ tag: unique ? 'DISTINCT' : 'GROUP BY', at: unique ? c.SELECT.at : c.GROUP.at, say: unique ? `Find the rows with the same ${list(names)}. Repeats collapse into one.` : `Put rows with the same ${list(names)} in one pile. ${num(cur)} rows make ${count(total, 'pile')}.`, n: total, unit: 'pile', piles: true, hot: cs.filter(k => groups.some(g => g.name.toLowerCase() === k.name.toLowerCase())).map(k => k.k), grids: [{ name: '', cols: cs, rows: kept.map(k => ({ k: o.key(k.r), c: cs.map(q => o.cell(k.r, q)), g: k.g })), tails: piles.map(r => ({ name: String(r[fi.__id]).replace(/¦/g, ', ').replace(/[T ]00:00:00/g, '').replace(/∅/g, 'NULL'), n: r[fi.__cnt] })), more: 0, pilesLeft: total - piles.length }] });
    // each pile becomes one row
    let at = fin.columns.length - 2 - items.length; const cols = items.map(t => { const g = t.plain && cs.find(k => k.name.toLowerCase() === t.col.toLowerCase()); const col = { k: g ? 'G' + g.k : 'a' + at, src: g ? g.k : null, name: t.name, i: at, fresh: !g, item: t }; at++; return col; });
    const show = cols.length > 7 ? cols.slice(0, 7) : cols, row = (r, extra) => ({ k: key(r), c: show.map(q => r[q.i]), ...extra }), pi = r => piles.indexOf(r), aggs = items.filter(t => t.agg && !t.windows.length);
    const into = Object.fromEntries(kept.map(k => [o.key(k.r), key(piles[k.g])])); let wsaid = wins.length ? show.filter(k => k.item.windows.length).map(k => k.k) : [];
    frames.push({ tag: 'SELECT', at: c.SELECT.at, say: `${groups.length ? (unique ? 'One row for each combination.' : 'Each pile becomes one row.') : 'All the rows become one.'}${aggs.length ? ' ' + aggs.slice(0, 2).map(sayAgg).join(', and ') + '.' : ''}`, n: total, into, grids: [{ name: '', cols: show.filter(k => !wsaid.includes(k.k)), rows: order.map(r => ({ k: key(r), c: show.filter(k => !wsaid.includes(k.k)).map(q => r[q.i]), g: pi(r) >= 0 && groups.length ? pi(r) : null })), more: total - order.length }] });
    show.forEach(k => { k.fresh = false; });
    wins.forEach((w, i) => { const val = w.item && show.find(k => k.item === w.item); if (!val) return; order = [...order].sort((p, q) => p[fi['__wp' + i]] - q[fi['__wp' + i]] || p[fi['__wn' + i]] - q[fi['__wn' + i]]); const g = order.map(r => w.part ? r[fi['__wp' + i]] - 1 : null), cw = show.filter(k => !wsaid.includes(k.k) || k === val).map(k => ({ ...k, fresh: k === val })); wsaid = wsaid.filter(k => k !== val.k); frames.push({ tag: 'OVER', at: w.fn, say: sayWindow(w, true), n: total, sweep: this.sweep(w, g), col: val.k, grids: [{ name: '', cols: cw, rows: order.map((r, n) => ({ k: key(r), c: cw.map(q => r[q.i]), g: g[n] })), more: total - order.length }] }); });
    const done = s.n.rows[0][0]; let now = total;
    if (c.HAVING) { frames.push({ tag: 'HAVING', at: c.HAVING.at, say: `Keep the piles where ${tick(short(c.HAVING.text, 70))}. WHERE filters rows, HAVING filters piles.`, n: lim === null ? done : null, was: total, test: true, grids: [{ name: '', cols: show, rows: order.map(r => row(r, { s: r[fi.__h] === true ? 'keep' : 'drop' })), more: total - order.length }] }); order = order.filter(r => r[fi.__h] === true); now = done; }
    if (c.ORDER) { order = [...order].sort((p, q) => p[fi.__pos] - q[fi.__pos]); frames.push({ tag: 'ORDER BY', at: c.ORDER.at, say: this.sayOrder(c), n: now, hot: show.filter(k => c.ORDER.text.toLowerCase().split(/\W+/).includes(k.name.toLowerCase())).map(k => k.k), grids: [{ name: '', cols: show, rows: order.map(r => row(r)), more: now - order.length }] }); }
    if (lim !== null && lim < now) { frames.push({ tag: 'LIMIT', at: c.LIMIT.at, say: `Keep the first ${lim}.`, n: lim, was: now, test: true, grids: [{ name: '', cols: show, rows: order.map(r => row(r, { s: r[fi.__pos] <= lim ? 'keep' : 'drop' })), more: now - order.length }] }); order = order.filter(r => r[fi.__pos] <= lim); }
    return this.finish(frames, () => ({ name: '', cols: show, rows: order.map(r => row(r)), more: done - order.length }), done);
  }

  async union(p, pre) {
    const P = pre ? pre + ' ' : '', txt = p.parts.map(t => this.code.slice(t[0].s, t[t.length - 1].e)), sets = await this.ask(...txt.flatMap((t, i) => [`${P}SELECT 'p${i}' AS __set, q.* FROM (${t}) AS q LIMIT 4`, `${P}SELECT 'n${i}' AS __set, count(*) FROM (${t}) AS q`]), `${P}SELECT 'n' AS __set, count(*) FROM (${this.code.slice(...p.main)}) AS q`);
    const frames = [], first = sets.p0 && sets.p0.columns, grid = i => ({ name: `query ${i + 1}`, cols: sets['p' + i].columns.map((n, k) => ({ k: 'u' + k, name: n })), rows: sets['p' + i].rows.map((r, n) => ({ k: `u${i}_${n}`, c: r, g: i })), more: sets['n' + i].rows[0][0] - sets['p' + i].rows.length }); let have = [];
    p.parts.forEach((t, i) => { if (!sets['p' + i]) throw new Skip('empty part'); have.push(grid(i)); frames.push({ tag: i ? 'and' : 'SELECT', at: [t[0].s, t[t.length - 1].e], say: `Query ${i + 1} returns ${count(sets['n' + i].rows[0][0])}.`, n: sets['n' + i].rows[0][0], grids: [...have] }); });
    const n = sets.n.rows[0][0], op = p.ops[0];
    frames.push({ tag: op.op, at: op.at, say: op.op === 'UNION ALL' ? 'Stack them: the second goes under the first. Columns line up by position, not by name.' : op.op === 'UNION' ? 'Stack them, then delete any row that appears twice.' : `Combine them with ${op.op}.`, n, grids: [{ name: '', cols: first.map((c, k) => ({ k: 'u' + k, name: c })), rows: have.flatMap(g => g.rows), more: n - have.reduce((a, g) => a + g.rows.length, 0) }] });
    return frames;
  }
  async recursive(p, chapter) {   // run the start, then the step, one round at a time
    if (p.ctes.length !== 1) throw new Skip('recursive'); const c = p.ctes[0], q = parse(this.code, c.body); if (q.parts.length !== 2) throw new Skip('recursive');
    const [a, b] = q.parts.map(t => this.code.slice(t[0].s, t[t.length - 1].e)), names = readItems(clauses(this.code, q.parts[0])).map(t => quote(t.name)).join(', '), st = [`CREATE TEMP TABLE __i0 AS SELECT * FROM (${a}) AS q(${names})`]; for (let i = 1; i <= 5; i++) st.push(`CREATE TEMP TABLE __i${i} AS WITH ${quote(c.name)} AS (SELECT * FROM __i${i - 1}) SELECT * FROM (${b}) AS q(${names})`);
    for (let i = 0; i <= 5; i++) st.push(`SELECT 'i${i}' AS __set, * FROM __i${i} LIMIT 5`, `SELECT 'n${i}' AS __set, count(*) FROM __i${i}`);
    const s = await this.ask(...st), frames = []; let rows = [], n = 0; const cols = s.i0.columns.map((x, k) => ({ k: 'c' + k, name: x })), used = [q.parts[0], q.parts[1]].map(t => [t[0].s, t[t.length - 1].e]);
    for (let i = 0; i <= 5 && s['i' + i]; i++) { const add = s['i' + i].rows.map((r, k) => ({ k: `i${i}_${k}`, c: r, g: i, s: 'new' })), m = s['n' + i].rows[0][0]; n += m; rows = [...rows.map(r => ({ ...r, s: null })), ...add]; frames.push({ tag: i ? `round ${i}` : 'start', at: used[i ? 1 : 0], say: i ? `Round ${i}: run the second half on the rows found last round. It finds ${count(m, 'new row')}.` : `The first half runs once and gives ${count(m)} to start from.`, n, grids: [{ name: c.name, cols, rows: rows.slice(-12), more: Math.max(0, n - Math.min(rows.length, 12)) }] }); }
    if (!s.i5) frames.push({ tag: 'stop', at: p.main, say: 'The next round finds nothing new, so it stops.', n, grids: [{ name: c.name, cols, rows: rows.slice(-12).map(r => ({ ...r, s: null })), more: 0 }] });
    frames.forEach(f => { f.chapter = chapter; }); return frames;
  }
}
const cmpText = (a, b) => { const x = Number(a), y = Number(b); return !isNaN(x) && !isNaN(y) ? x - y : String(a) < String(b) ? -1 : 1; };

// INSERT, UPDATE and DELETE: the same table before and after each statement
async function tellWrites(run, code) {
  const tk = lex(code), q = new Query(code, tk), st = q.split(0, tk.length, t => t.v === ';').filter(([a, b]) => a < b), frames = [], sql = [];
  const target = ([a]) => name_(tk[a].u === 'UPDATE' ? tk[a + 1] : tk[a + 2]); let first = null;
  st.forEach((s, i) => { const t = target(s); if (i === 0) { first = t; sql.push(`SELECT 'b' AS __set, * FROM ${quote(t)}`); } sql.push(q.text(...s), `SELECT 'a${i}' AS __set, * FROM ${quote(t)}`); if (t !== first) throw new Skip('two tables'); });
  const sets = {}; for (const s of await run('SET threads=1;\n' + sql.join(';\n'))) if (s.columns[0] === '__set' && s.rows.length) sets[s.rows[0][0]] = { columns: s.columns.slice(1), rows: s.rows.map(r => r.slice(1)) };
  const cols = sets.b.columns.slice(0, 6).map((n, i) => ({ k: 'c' + i, name: n })), grid = (rows, more) => [{ name: first, cols, rows, more: more || 0 }]; let old = sets.b.rows;
  const cut = rows => rows.length > 12 ? [...rows.slice(0, 5), ...rows.slice(-6)] : rows;
  frames.push({ tag: 'before', at: null, say: `This is \`${first}\` before anything runs.`, n: old.length, grids: grid(cut(old).map(r => ({ k: 'w' + r[0], c: r.slice(0, 6) })), old.length - cut(old).length) });
  st.forEach((s, i) => {
    const now = sets['a' + i].rows, verb = tk[s[0]].u, was = new Map(old.map(r => [String(r[0]), r])), is = new Map(now.map(r => [String(r[0]), r])), added = now.filter(r => !was.has(String(r[0]))), gone = old.filter(r => !is.has(String(r[0]))), diff = now.filter(r => was.has(String(r[0])) && was.get(String(r[0])).some((v, k) => v !== r[k]));
    const all = verb === 'DELETE' ? old : now, rows = cut([...all].sort((a, b) => 0)), state = r => added.includes(r) ? 'new' : gone.includes(r) ? 'drop' : diff.includes(r) ? 'changed' : null;
    const pick = [...new Set([...all.filter(state).slice(0, 6), ...rows])].slice(0, 10), shown = all.filter(r => pick.includes(r));
    frames.push({ tag: verb, at: q.span(...s), say: verb === 'INSERT' ? `INSERT adds ${count(added.length)} at the bottom.` : verb === 'UPDATE' ? `UPDATE edits ${count(diff.length)}: the ones that match WHERE. The rest stay as they are.` : `DELETE removes ${count(gone.length)}.`, n: now.length, grids: grid(shown.map(r => ({ k: 'w' + r[0], c: r.slice(0, 6), s: state(r), ch: diff.includes(r) ? was.get(String(r[0])).slice(0, 6).map((v, k) => v !== r[k]) : undefined })), all.length - shown.length) }); old = now;
  });
  return frames;
}

// How many rows are left after each clause, for the strip under the farm while you type.
function pulseSql(code) {
  const tk = lex(code), q = new Query(code, tk), st = q.split(0, tk.length, t => t.v === ';').filter(([a, b]) => a < b); if (st.length !== 1 || !/^(SELECT|WITH)$/.test(tk[st[0][0]].u)) return null;
  const p = parse(code, tk.slice(...st[0])); if (p.parts.length > 1 || p.recursive) return null; const c = clauses(code, p.parts[0]); if (!c.FROM) return null;
  const from = readFrom(c), T = new Teller(null, code), conds = T.conds(c), pre = p.ctes.length ? `WITH ${p.ctes.map(k => k.full).join(', ')} ` : '', W = c.FROM.text, all = i => conds.slice(0, i + 1).map(k => `(${k.text})`).join(' AND '), sql = [], steps = [];
  const tiles = from.length === 1 && from[0].name.toLowerCase() === 'plots', want = (n, w) => tiles ? `, string_agg(CASE WHEN ${w} THEN plot_id END, ',')` : ', NULL';
  steps.push({ tag: 'FROM', text: from.map(t => t.name).join(' + '), at: c.FROM.at }); sql.push(`${pre}SELECT 'k0' AS __set, count(*)${want(0, 'TRUE')} FROM ${W}`);
  conds.forEach((k, i) => { steps.push({ tag: i ? 'AND' : 'WHERE', text: short(k.text, 40), at: k.at }); sql.push(`${pre}SELECT 'k${i + 1}' AS __set, count(*) FILTER (WHERE ${all(i)})${want(i, all(i))} FROM ${W}`); });
  if (c.GROUP) { steps.push({ tag: 'GROUP BY', text: short(c.GROUP.text, 34), at: c.GROUP.at, unit: 'group' }); const a = readItems(c).map(t => t.star ? t.expr : `${t.expr} AS ${quote(t.name)}`).join(', '); sql.push(`${pre}SELECT 'k${conds.length + 1}' AS __set, count(*), NULL FROM (SELECT ${a} FROM ${W}${c.WHERE ? ` WHERE ${c.WHERE.text}` : ''} GROUP BY ${c.GROUP.text}) AS q`); }
  const last = ['HAVING', 'QUALIFY', 'LIMIT'].filter(w => c[w]); return { sql: 'SET threads=1;\n' + sql.join(';\n'), steps, last: last.map(w => ({ tag: w, text: short(c[w].text, 34), at: c[w].at })), end: c.SELECT.at };
}

async function tellSql(run, code) { return new Teller(run, code).tell(); }
module.exports = { tellSql, tellWrites, pulseSql, Skip, lex };
