'use strict';
// The game without VS Code: loads levels, runs code, compares answers, keeps the save file.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const { tellSql, tellWrites, pulseSql } = require('./story.js'), { finish } = require('./words.js');

// ---------------------------------------------------------------- level files
function parseLevels(dir) {
  const worlds = [];
  for (const file of fs.readdirSync(dir).filter(f => /^\d.*\.txt$/.test(f)).sort()) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/);
    let world = null, level = null, buf = null;
    for (const line of lines) {
      let m;
      if ((m = line.match(/^@world (\d+) \| (\S+) \| (.+?) \| (\S+)/))) {
        world = { n: +m[1], slug: m[2], name: m[3], lang: m[4], blurb: '', needs: [], sprint: '', levels: [] };
        worlds.push(world);
      } else if (!level && (m = line.match(/^@(blurb|needs|sprint)\s*(.*)$/))) {
        world[m[1]] = m[1] === 'needs' ? m[2].split(/[,\s]+/).filter(Boolean) : m[2];
      } else if ((m = line.match(/^@@@ (\d\.\d\d) (\S+) \| (.+)$/))) {
        level = { id: m[1], slug: m[2], title: m[3], world: world.n, lang: world.lang, view: 'table', hints: [], wrong: [], must: [], cards: [], order: [], shows: [] };
        world.levels.push(level); buf = null;
      } else if ((m = line.match(/^@@(\w+)(?: (.+))?$/))) {
        buf = []; const key = m[1], b = buf, lv = level;
        if (key === 'show') lv.shows.push({ title: m[2] || '', b }); else if (key === 'hint') lv.hints.push(b); else if (key === 'wrong') lv.wrong.push(b); else lv[key + '_'] = b;
      } else if (buf) buf.push(line);
      else if (level && (m = line.match(/^(\w+): (.+)$/))) {
        const [, k, v] = m;
        if (k === 'cards') level.cards = v.split(',').map(s => s.trim());
        else if (k === 'order') level.order = v.split(',').map(s => s.trim());
        else if (k === 'plot') level.plot = Object.fromEntries(v.split(';').map(s => s.trim().split('=')));
        else level[k] = v === 'yes' ? true : v;
      }
    }
  }
  const txt = b => (b || []).join('\n').replace(/^\n+|\s+$/g, '');
  for (const w of worlds) for (const l of w.levels) {
    for (const k of ['learn', 'example', 'mission', 'start', 'solution', 'probe', 'debrief']) { l[k] = txt(l[k + '_']); delete l[k + '_']; }
    l.must = txt(l.must_).split('\n').filter(Boolean).map(s => { const i = s.indexOf(' :: '); return [new RegExp(s.slice(0, i), 'i'), s.slice(i + 4)]; });
    delete l.must_;
    l.hints = l.hints.map(txt); l.wrong = l.wrong.map(txt); l.shows = l.shows.map(x => ({ title: x.title, code: txt(x.b) }));
    l.file = path.posix.join('levels', `${w.n}-${w.slug}`, `${l.id}-${l.slug}.${EXT[l.lang]}`);
  }
  return worlds;
}
const EXT = { sql: 'sql', r: 'R', py: 'py' };

function parseCards(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#')).map(l => {
    const [name, lang, what, use] = l.split(' ¦ ').map(s => s.trim());
    return { name, lang, what, use };
  });
}

// ---------------------------------------------------------------- reading results
// DuckDB prints JSON with repeated keys and bare Infinity, which JSON.parse gets wrong.
function readDuckJson(text) {
  let i = 0; const results = [];
  const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const str = () => { let j = i + 1; while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1; const s = JSON.parse(text.slice(i, j + 1)); i = j + 1; return s; };
  const val = () => {
    ws(); const c = text[i];
    if (c === '"') return str();
    if (c === '{') { const o = []; i++; ws(); while (text[i] !== '}') { ws(); const k = str(); ws(); i++; o.push([k, val()]); ws(); if (text[i] === ',') i++; ws(); } i++; return { pairs: o }; }
    if (c === '[') { const a = []; i++; ws(); while (text[i] !== ']') { a.push(val()); ws(); if (text[i] === ',') i++; ws(); } i++; return a; }
    const m = /[^\s,\]}]+/y; m.lastIndex = i; const t = m.exec(text)[0]; i += t.length;
    return t === 'null' ? null : t === 'true' ? true : t === 'false' ? false : /^-?(inf|nan)/i.test(t) ? t : Number(t);
  };
  for (ws(); i < text.length; ws()) {
    if (text[i] !== '[') { const nl = text.indexOf('\n', i); i = nl < 0 ? text.length : nl + 1; continue; }
    const rows = val();
    results.push({ columns: rows.length && rows[0].pairs ? rows[0].pairs.map(p => p[0]) : [], rows: rows.map(r => r.pairs ? r.pairs.map(p => p[1] && p[1].pairs ? JSON.stringify(Object.fromEntries(p[1].pairs)) : Array.isArray(p[1]) ? JSON.stringify(p[1]) : p[1]) : [r]) });
  }
  return results;
}

const norm = v => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  const s = String(v).replace(/[T ]00:00:00(\.0+)?$/, '');
  if (/^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(s)) return Number(s);
  if (/^(true|false)$/i.test(s)) return /^t/i.test(s) ? 1 : 0;
  return s;
};
const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 + 1e-6 * Math.max(Math.abs(a), Math.abs(b)));
const cmp = (a, b) => a === b ? 0 : a === null ? -1 : b === null ? 1 : typeof a === typeof b ? (typeof a === 'number' ? (same(a, b) ? 0 : a - b) : a < b ? -1 : 1) : typeof a === 'number' ? -1 : 1;
const show = v => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(+v.toPrecision(8)) : String(v);
const s_ = (n, w) => `${n.toLocaleString('en')} ${w}${n === 1 ? '' : 's'}`;
const decimals = v => (String(v).split('.')[1] || '').length;
const rowWord = { field: 'tile', bars: 'row', table: 'row', plot: 'row' };

// Compare two tables. Returns null when they match, or a plain-English reason.
function compareTables(got, want, level) {
  const word = rowWord[level.view] || 'row';
  const gl = got.columns.map(c => c.toLowerCase()), wl = want.columns.map(c => c.toLowerCase());
  let pick = wl.map(c => gl.indexOf(c));
  const missing = want.columns.filter((_, i) => pick[i] < 0);
  const extra = got.columns.filter(c => !wl.includes(c.toLowerCase()));
  const res = { extra: [], missing: [] };

  if (!got.rows.length && want.rows.length && !got.columns.length)
    return { ...res, missing: tileIds(want), message: `Your code ran, but returned nothing. Needed ${s_(want.rows.length, word)}. A condition is probably too strict.` };
  let renamed = null;
  if (missing.length) {
    if (missing.length === extra.length && got.columns.length === want.columns.length) {
      const guess = wl.map((c, i) => pick[i] >= 0 ? pick[i] : gl.indexOf(extra[missing.indexOf(want.columns[i])].toLowerCase()));
      renamed = extra.map((e, i) => `\`${e}\` should be \`${missing[i]}\``).join(', ');
      pick = guess;
    } else {
      return { ...res, message: `Missing ${missing.length > 1 ? 'columns' : 'column'}: ${missing.map(c => `\`${c}\``).join(', ')}.` + (extra.length ? ` You returned ${got.columns.map(c => `\`${c}\``).join(', ')}.` : '') };
    }
  } else if (extra.length) {
    return { ...res, message: `Too much luggage. Leave out ${extra.map(c => `\`${c}\``).join(', ')}.` };
  }
  const g = got.rows.map(r => pick.map(i => norm(r[i]))), w = want.rows.map(r => r.map(norm));

  // which tiles were right or wrong, when rows are tiles
  const idc = want.columns.findIndex(c => c === 'plot_id' || (level.view === 'field' && c === 'value'));
  if (idc >= 0 && level.view === 'field') {
    const gs = new Set(g.map(r => r[idc])), ws = new Set(w.map(r => r[idc]));
    res.extra = [...gs].filter(x => !ws.has(x)); res.missing = [...ws].filter(x => !gs.has(x));
    if (res.extra.length || res.missing.length) {
      const bits = [];
      if (res.extra.length) bits.push(`${s_(res.extra.length, 'tile')} you shouldn't have visited`);
      if (res.missing.length) bits.push(`${s_(res.missing.length, 'tile')} you missed`);
      return { ...res, message: `Close: ${bits.join(' and ')}. ${[res.extra.length && 'Red is wrong', res.missing.length && 'dashed is missed'].filter(Boolean).join(', ').replace(/^d/, 'D')}.` };
    }
  }
  if (g.length !== w.length) {
    let why = '';
    if (g.length > w.length) why = level.lang === 'sql' && g.length % w.length === 0 && w.length > 1 ? ' Are rows being repeated?' : ' Something should be filtered out or grouped.';
    else why = ' Something is being dropped.';
    return { ...res, message: `You returned ${s_(g.length, word)}, needed ${w.length.toLocaleString('en')}.${why}` };
  }
  // match rows regardless of order: text columns first, numbers break ties
  const textFirst = want.columns.map((_, i) => i).sort((a, b) => (w.some(r => typeof r[a] === 'number' && !Number.isInteger(r[a])) ? 1 : 0) - (w.some(r => typeof r[b] === 'number' && !Number.isInteger(r[b])) ? 1 : 0) || a - b);
  const sorter = (a, b) => { for (const i of textFirst) { const c = cmp(a[i], b[i]); if (c) return c; } return 0; };
  const gs = [...g].sort(sorter), ws = [...w].sort(sorter);
  // Sums that land exactly on half a cent can round either way in SQL, R and pandas. Forgive a last-digit
  // difference in a row or two, but only when the player did round.
  const places = want.columns.map((_, i) => Math.max(0, ...want.rows.map(r => typeof norm(r[i]) === 'number' ? decimals(+(+r[i]).toPrecision(12)) : 0)));
  want.columns.forEach((_, i) => {
    const d = places[i]; if (!d || d > 4) return;
    const off = ws.map((r, k) => k).filter(k => !same(gs[k][i], ws[k][i]));
    const tiny = k => typeof gs[k][i] === 'number' && typeof ws[k][i] === 'number' && decimals(+gs[k][i].toPrecision(12)) <= d && Math.abs(gs[k][i] - ws[k][i]) <= 1.001 * 10 ** -d;
    if (off.length <= Math.max(1, ws.length / 10) && off.every(tiny)) off.forEach(k => { gs[k][i] = ws[k][i]; });
  });
  const bad = want.columns.map((_, i) => ws.reduce((n, r, k) => n + (same(gs[k][i], r[i]) ? 0 : 1), 0));
  if (level.quiz && bad.some(Boolean)) return { ...res, message: `${ws.length - Math.max(...bad)} of ${ws.length} right. Reread the ones you're least sure of.` };
  if (bad.some(Boolean)) {
    const c = bad.indexOf(Math.max(...bad)), swap = extra[missing.indexOf(want.columns[c])];
    if (renamed && bad[c] > ws.length / 2 && swap) return { ...res, badColumn: swap, message: `You returned \`${swap}\` where the mission asks for \`${want.columns[c]}\`, and the values don't match.` };
    const k = ws.findIndex((r, n) => !same(gs[n][c], r[c]));
    const need = places[c];
    const onlyRound = need <= 4 && bad.every((n, i) => !n || i === c) && ws.every((r, n) => same(gs[n][c], r[c]) || (typeof gs[n][c] === 'number' && typeof r[c] === 'number' && Math.abs(gs[n][c] - r[c]) <= 0.5000001 * 10 ** -need));
    if (onlyRound) return { ...res, message: `The numbers are right. Round \`${want.columns[c]}\` to ${s_(need, 'decimal')}.` };
    const label = want.columns.findIndex((_, i) => i !== c && !bad[i]);
    const bool = label >= 0 && want.rows.every(r => typeof r[label] === 'boolean');
    const at = label >= 0 ? ` where \`${want.columns[label]}\` is ${bool ? !!ws[k][label] : show(ws[k][label])}` : '';
    const nul = gs[k][c] === null && ws[k][c] !== null ? ' Something is NULL that shouldn\'t be.' : '';
    return { ...res, badColumn: got.columns[pick[c]], message: ws.length === 1 ? `\`${want.columns[c]}\` is off: you have ${show(gs[k][c])}, it should be ${show(ws[k][c])}.${nul}` : `\`${want.columns[c]}\` is off in ${bad[c]} of ${s_(ws.length, 'row')}. For example${at}: you have ${show(gs[k][c])}, it should be ${show(ws[k][c])}.${nul}` };
  }
  if (renamed) return { ...res, message: `Right values, wrong name: ${renamed}.` + (level.lang === 'sql' ? ' Use AS to name a column.' : '') };
  if (level.order.length) {
    const keys = level.order.map(c => wl.indexOf(c.toLowerCase())).filter(i => i >= 0);
    if (g.some((r, k) => keys.some(i => !same(r[i], w[k][i]) && !(places[i] && typeof r[i] === 'number' && Math.abs(r[i] - w[k][i]) <= 1.001 * 10 ** -places[i])))) return { ...res, message: `Right rows, wrong order. Check the sort: ${level.order.map(c => `\`${c}\``).join(', then ')}.` };
  }
  return null;
}
const tileIds = t => { const i = t.columns.findIndex(c => /^(plot_id|value)$/i.test(c)); return i < 0 ? [] : t.rows.map(r => norm(r[i])); };

function comparePlots(got, want, rule) {
  const res = { extra: [], missing: [] }, no = message => ({ ...res, message });
  if (got.type !== 'plot') return no('That runs, but it isn\'t a chart. End with a ggplot.');
  if (!got.geoms.length) return no('The canvas is empty: there are axes, but no geom yet. Add one with +.');
  const nice = g => 'geom_' + g.replace('Geom', '').replace(/(?!^)([A-Z])/g, '_$1').toLowerCase();
  const alike = { GeomHistogram: ['GeomBar'], GeomCol: ['GeomBar'] };
  if (!got.geoms.some(g => g === rule.geom || (alike[rule.geom] || []).includes(g))) return no(`This one needs ${rule.geom === 'GeomHistogram' ? 'geom_histogram' : nice(rule.geom)}(). You drew ${got.geoms.map(nice).join(' + ')}.`);
  const vars = got.vars.join(' | ');
  for (const v of (rule.vars || '').split(',').filter(Boolean)) if (!new RegExp(`\\b${v}\\b`).test(vars)) return no(`\`${v}\` isn't on the chart yet. Map it inside aes().`);
  if (rule.bars && want.bars.length && (got.bars.length !== want.bars.length || got.bars.some((b, i) => !same(b, want.bars[i])))) return no(got.bars.length !== want.bars.length ? `Your chart has ${s_(got.bars.length, 'bar')}, needed ${want.bars.length}.` : 'The bars are the wrong length. Check the numbers you computed before plotting.');
  if (rule.facet && !got.facets.includes(rule.facet)) return no(`Split it into panels: facet_wrap(~${rule.facet}).`);
  if (rule.scale === 'log' && !got.scales.some(s => /log/.test(s))) return no('Put the money axis on a log scale: scale_y_log10().');
  if (rule.scale === 'percent' && !got.scales.some(s => /percent/.test(s))) return no('Format the rate axis as percent: labels = scales::percent.');
  if (rule.title) {
    if (!got.title) return no('The chart is right. Now give it a headline with labs(title = "...").');
    if (got.title.trim().split(/\s+/).length < 5 || /^(\S+\s){0,4}(by|per|vs\.?|versus) \S+$/i.test(got.title.trim())) return no(`"${got.title}" names the topic. Write what the chart shows, as a full sentence.`);
  }
  return null;
}

// ---------------------------------------------------------------- errors in plain English
const TABLES = 'plots crops harvests drones customers orders policies claims sensor_log flight_days frost_log trials stand_visits market_raw rain_wide bank'.split(' ');
function closest(word, options) {   // the nearest real name, if the typo is small
  const dist = (a, b) => { let p = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); p = q; } return p[b.length]; };
  const best = options.filter(o => o.toLowerCase() !== word.toLowerCase()).map(o => [dist(word.toLowerCase(), o.toLowerCase()), o]).sort((a, b) => a[0] - b[0])[0];
  return best && best[0] <= Math.max(1, Math.floor(word.length / 3)) ? best[1] : null;
}
const EXPLAIN = {
  sql: [
    [/must appear in the GROUP BY clause|must be part of an aggregate/i, 'A plain column is sitting next to an aggregate. Add it to GROUP BY, or wrap it in SUM, MAX or similar.'],
    [/WHERE clause cannot contain aggregates/i, 'WHERE runs before the groups exist. Move the aggregate condition to HAVING.'],
    [/WHERE clause cannot contain window|cannot contain window functions/i, 'WHERE runs before window functions. Put the window in a CTE and filter outside it, or use QUALIFY.'],
    [/Table with name (\S+) does not exist/i, m => { const c = closest(m[1], TABLES); return `There's no table called ${m[1]}. ${c ? `Did you mean \`${c}\`?` : 'The Almanac tab lists them all.'}`; }],
    [/Referenced column "([^"]+)" not found/i, m => { const c = closest(m[1], [...m.input.matchAll(/"([^"]+)"/g)].slice(1).map(x => x[1])); return `There's no column called "${m[1]}" here. ${c ? `Did you mean \`${c}\`?` : `If you meant text, use single quotes: '${m[1]}'.`}`; }],
    [/Referenced table "([^"]+)" not found/i, m => `You used "${m[1]}." but no table has that alias. Check the FROM and JOIN lines.`],
    [/Ambiguous reference to column name "([^"]+)"/i, m => `Two tables both have "${m[1]}". Say which one you mean with its alias, like o.${m[1]}.`],
    [/SELECT clause without selection list/i, 'SELECT needs at least one column after it.'],
    [/syntax error at end of input|syntax error at or near ";"/i, 'The query stops too early. Something is unfinished: a missing bracket, condition or table name.'],
    [/syntax error at or near "([^"]+)"/i, m => `SQL got lost at "${m[1]}". The mistake is usually just **before** it: a missing comma, an extra comma, or a missing keyword.`],
    [/Could not convert string|Conversion Error/i, 'Text and numbers got mixed. Check the quotes, or use CAST.'],
    [/read-only mode/i, 'This level only reads data. Start with SELECT.'],
  ],
  r: [
    [/Column [`'"]([^`'"]+)[`'"] (is not found|doesn't exist)|Problem with [`'"]([^`'"]+)[`'"]/i, m => `There's no column called \`${m[1] || m[3]}\`. Run glimpse() on the table to see the real names.`],
    [/could not find function "([^"]+)"/i, m => m[1] === '%>%' || /^(filter|mutate|summarise|group_by|ggplot|select|arrange|count|tibble)$/.test(m[1]) ? `R doesn't know ${m[1]}() yet. Put library(tidyverse) at the top.` : m[1] === 'tidy' ? 'tidy() lives in broom. Add library(broom) at the top.' : `R doesn't know ${m[1]}(). Check the spelling, or load its package with library().`],
    [/object '([^']+)' not found/i, m => `Nothing called \`${m[1]}\` exists there. Check the spelling, put quotes around text, and remember columns only exist inside verbs like filter().`],
    [/We detected a named input|did you mean .*==|Did you mean `==`/i, 'Use two equals signs to compare: ==. A single = sets an argument.'],
    [/Did you use .*\|>.* or .*%>%.* instead of .*\+/i, 'ggplot layers are joined with +, not the pipe.'],
    [/unexpected (symbol|string constant|numeric constant)/i, 'Two things are next to each other with nothing between them. Usually a missing comma, pipe or closing bracket.'],
    [/unexpected end of input|incomplete/i, 'The code stops too early. A bracket or quote isn\'t closed, or a line ends in |> with nothing after it.'],
    [/unexpected '([^']+)'/i, m => `R didn't expect ${m[1]} there. Check brackets and commas just before it.`],
    [/argument .* is (missing|empty)/i, 'One of the arguments is empty. There\'s a gap still to fill in, or an extra comma.'],
  ],
  py: [
    [/KeyError: '?([^']+)'?/i, m => `There's no column or key called ${m[1]}. Print df.columns to see the real names.`],
    [/NameError: name '([^']+)'/i, m => `Python doesn't know \`${m[1]}\`. Import it, define it above, or check the spelling.`],
    [/truth value of a Series is ambiguous/i, 'Use & and | between masks, not and / or.'],
    [/cannot compare|unsupported operand type.*&|Cannot perform .*(rand_|ror_|and_|or_)/i, 'Put brackets around each comparison: (a > 1) & (b < 2).'],
    [/IndentationError|expected an indented block|unexpected indent/i, 'The indentation is off. Everything inside a def, for or if moves in by 4 spaces.'],
    [/'\(' was never closed|'\[' was never closed|was never closed/i, 'A bracket was opened and never closed.'],
    [/MergeError/i, 'validate caught duplicate keys, so this merge would have multiplied rows.'],
    [/could not convert string to float: '([^']+)'/i, m => `"${m[1]}" still has characters that aren't digits. Strip them before astype(float).`],
    [/'NoneType'/i, 'Something returned None. Check for a function that\'s missing its return.'],
    [/invalid syntax/i, 'Python got lost here. Check the end of the line **above** too: a missing colon, comma or bracket.'],
  ],
};
function explain(lang, raw) {
  for (const [re, say] of EXPLAIN[lang]) { const m = raw.match(re); if (m) return typeof say === 'function' ? say(m) : say; }
  return null;
}
const stripComments = (code, lang) => lang === 'sql' ? code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--.*$/gm, '') : code.replace(/(^|\s)#.*$/gm, '');

// ---------------------------------------------------------------- running code
class Runner {
  constructor(root, extDir) {
    this.root = path.join(root, '.farm'); this.ext = extDir; this.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-')); this.n = 0; this.timeout = 12000;
    this.env = { ...process.env, PATH: `${path.join(os.homedir(), '.local/bin')}:${process.env.PATH || ''}:/usr/local/bin:/usr/bin` };
    for (const k of ['AI_AGENT', 'CLAUDECODE', 'PYTHONSTARTUP']) delete this.env[k];
  }
  dispose() { this.killR(this.r); fs.rmSync(this.tmp, { recursive: true, force: true }); }
  sh(cmd, args, input, cwd, ms) {
    return new Promise(done => {
      const p = cp.spawn(cmd, args, { cwd: cwd || this.root, env: this.env });
      let out = '', err = '', slow = false;
      const t = setTimeout(() => { slow = true; p.kill('SIGKILL'); }, ms || this.timeout);
      p.stdout.on('data', d => { if (out.length < 4e7) out += d; }); p.stderr.on('data', d => { err += d; });
      p.on('error', e => { clearTimeout(t); done({ code: -1, out, err: e.code === 'ENOENT' ? `Can't find ${cmd} on this machine.` : e.message }); });
      p.on('close', code => { clearTimeout(t); done({ code, out, err, slow }); });
      p.stdin.on('error', () => {}); p.stdin.end(input || '');
    });
  }
  async sql(code, farm, level) {
    let db = path.join(this.root, 'data', farm, 'farm.duckdb'), args = ['-json', '-bail', '-readonly'];
    if (level && level.write) { const c = path.join(this.tmp, `w${++this.n}.duckdb`); fs.copyFileSync(db, c); db = c; args = ['-json', '-bail']; }
    const r = await this.sh('duckdb', ['-init', '/dev/null', ...args, db], code.replace(/^\s*\./gm, ' .') + '\n;\n');
    if (r.slow) return { type: 'error', message: TOO_SLOW };
    if (r.code !== 0 || /^\w[\w ]* Error:/m.test(r.err)) {
      const raw = r.err.split('\n').filter(l => !/^(hint: -agent|duckdb agent mode|-- Loading)/.test(l)).join('\n').trim();
      const m = raw.match(/LINE (\d+):/);
      return { type: 'error', message: raw, line: m ? this.sqlLine(code, +m[1], raw) : null };
    }
    if (level && level.write) { const p = await this.sh('duckdb', ['-init', '/dev/null', '-json', db], level.probe + ';'); fs.rmSync(db, { force: true }); return { type: 'table', ...readDuckJson(p.out).pop() }; }
    const sets = readDuckJson(r.out);
    if (!sets.length) return { type: 'error', message: stripComments(code, 'sql').trim() ? 'That ran, but there was no result to show. Start with SELECT.' : 'The file has no query in it yet.' };
    return { type: 'table', ...sets.pop() };
  }
  // Several queries at once, for the pictures. Read-only and cut off from other files, because it also runs on half-typed code.
  async sets(code, write, ms) {
    let db = path.join(this.root, 'data', 'a', 'farm.duckdb'), args = ['-readonly'];
    if (write) { const c = path.join(this.tmp, `w${++this.n}.duckdb`); fs.copyFileSync(db, c); db = c; args = []; }
    const r = await this.sh('duckdb', ['-init', '/dev/null', '-json', '-bail', ...args, db], 'SET enable_external_access=false;\n' + code.replace(/^\s*\./gm, ' .') + '\n;\n', null, ms || 6000);
    if (write) fs.rmSync(db, { force: true });
    if (r.slow) throw new Error('too slow'); if (r.code !== 0 || /^\w[\w ]* Error:/m.test(r.err)) throw new Error(r.err.trim());
    return readDuckJson(r.out);
  }
  // DuckDB counts lines from the start of the failing statement, so find that statement in the file.
  sqlLine(code, n, raw) {
    const m = raw.match(/LINE \d+: (.*)/), text = m ? m[1].replace(/^\.\.\.|\.\.\.$/g, '').trim() : '';
    const lines = code.split('\n');
    if (text) { const hits = lines.map((l, i) => l.includes(text) ? i + 1 : 0).filter(Boolean); if (hits.length) return hits.sort((a, b) => Math.abs(a - n) - Math.abs(b - n))[0]; }
    return Math.min(n, lines.length);
  }
  // R gets its own process group, so a run that is still busy goes away together with the server.
  killR(p) { if (p && p.pid) try { process.kill(-p.pid, 'SIGKILL'); } catch (e) { /* already gone */ } }
  startR() {
    const p = cp.spawn('Rscript', ['--no-init-file', path.join(this.ext, 'runners', 'server.R'), String(this.timeout / 1000)], { cwd: this.root, env: this.env, detached: true });
    this.r = p; this.rWait = null; let buf = ''; p.err = '';
    p.stdin.on('error', () => {});
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (/^(DONE|CRASH|SLOW)/.test(l) && this.r === p && this.rWait) this.rWait(l); } });
    p.stderr.on('data', d => { p.err = (p.err + d).slice(-2000); });
    p.on('error', () => { if (this.r !== p) return; this.r = null; if (this.rWait) this.rWait('CRASH Can\'t find Rscript on this machine.'); });
    p.on('exit', () => { if (this.r !== p) return; this.r = null; if (this.rWait) this.rWait('CRASH ' + p.err); });
  }
  // There is one R session, so its jobs wait their turn.
  job(lang, code, ref, extra) {
    if (lang !== 'r') return this.run(lang, code, ref, extra);
    const p = (this.rTurn || Promise.resolve()).then(() => this.run(lang, code, ref, extra)); this.rTurn = p.catch(() => {}); return p;
  }
  async run(lang, code, ref, extra) {
    const id = ++this.n, jf = path.join(this.tmp, `j${id}.json`), of = path.join(this.tmp, `o${id}.json`);
    fs.writeFileSync(jf, JSON.stringify({ root: this.root, code, ref: ref || null, out: of, ...extra }));
    let note = '';
    if (lang === 'r') {
      if (!this.r) this.startR();
      note = await new Promise(res => {
        const t = setTimeout(() => { this.rWait = null; const p = this.r; this.r = null; this.killR(p); res('SLOW'); }, this.timeout + 20000);
        this.rWait = l => { clearTimeout(t); this.rWait = null; res(l); };
        this.r.stdin.write(jf + '\n');
      });
    } else {
      const venv = path.join(this.root, 'venv/bin/python');
      const r = await this.sh(fs.existsSync(venv) ? venv : 'python3', [path.join(this.ext, 'runners', 'run.py'), jf]);
      note = r.slow ? 'SLOW' : r.err;
    }
    let out;
    try { out = JSON.parse(fs.readFileSync(of, 'utf8')); } catch (e) { return { player: { type: 'error', message: note === 'SLOW' ? TOO_SLOW : 'The runner stopped unexpectedly.\n' + note } }; }
    finally { fs.rmSync(jf, { force: true }); fs.rmSync(of, { force: true }); }
    for (const k of Object.keys(out)) if (out[k].cells) { const c = out[k].cells; out[k].rows = c.length ? c[0].map((_, i) => c.map(col => col[i])) : []; delete out[k].cells; }
    return out;
  }
  // The same code as a list of pictures, one per step.
  async story(lang, code, o = {}) {
    if (lang === 'sql') { const run = (q) => this.sets(q, o.write); return o.write ? tellWrites(run, code) : tellSql(run, code); }
    const r = await this.job(lang, code, null, { mode: 'story', pngs: this.tmp, demo: o.demo || null }); if (r.error || !r.frames) throw new Error(r.error || (r.player && r.player.message) || 'no story');
    const f = finish(r.frames, lang, code); for (const x of f) if (x.png) { x.image = 'data:image/png;base64,' + fs.readFileSync(x.png).toString('base64'); fs.rmSync(x.png, { force: true }); delete x.png; }
    return f;
  }
  // What a level's pictures are made from. If any of it changes, the saved pictures are out of date.
  lessonKey(l) { return crypto.createHash('sha1').update(JSON.stringify([LESSON_FORMAT, l.lang, l.view, l.example, l.shows, l.solution, l.probe, l.demo, l.pic, this.facts(l), l.quiz])).digest('hex').slice(0, 16); }
  facts(l) { if (!l.pic) return null; if (!this.allFacts) try { this.allFacts = JSON.parse(fs.readFileSync(path.join(this.ext, 'facts.json'), 'utf8')); } catch (e) { this.allFacts = {}; } return this.allFacts[l.pic] || null; }
  async lesson(l, redraw) {   // { shows: [{ title, code, frames }], goal, pic, facts }
    const key = this.lessonKey(l), f = path.join(this.ext, 'lessons', l.id + '.json');
    if (!redraw) try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j.key === key) return j; } catch (e) { /* not drawn yet */ }
    const shows = l.shows.length ? l.shows : l.example ? [{ title: '', code: l.example }] : [], out = [];
    for (const x of shows) { try { out.push({ ...x, frames: await this.story(l.lang, x.code, { write: l.write, demo: l.demo }) }); } catch (e) { out.push({ ...x, failed: String(e.message).slice(0, 300) }); } }
    return { key, shows: out, goal: await this.goal(l), pic: l.pic || null, facts: this.facts(l) };
  }
  async goal(l) {   // the result to aim for, as something you can see
    if (l.quiz) return null;
    const png = l.view === 'plot' ? path.join(this.tmp, `g${++this.n}.png`) : null, r = l.lang === 'sql' ? await this.sql(l.solution, 'a', l) : (await this.job(l.lang, l.solution, null, { png, probe: l.probe || null })).player;
    if (r.type === 'error') return null;
    if (r.type === 'plot') { if (!png || !fs.existsSync(png)) return null; const image = 'data:image/png;base64,' + fs.readFileSync(png).toString('base64'); fs.rmSync(png, { force: true }); return { view: 'plot', image }; }
    const table = { columns: r.columns, rows: r.rows.slice(0, l.view === 'bars' ? 18 : 8), total: r.total ?? r.rows.length }; return { view: l.view, table, tiles: l.view === 'field' ? tileIds(r) : null };
  }
  // While you type: how many rows are left after each clause, and which tiles they are.
  async pulse(code, level) {
    let p; try { p = pulseSql(code); } catch (e) { return null; } if (!p) return null;
    const [a, b] = await Promise.all([this.sets(p.sql, false, 2500), this.sets('SET threads=1;\n' + code, false, 2500)]), last = b.pop() || { columns: [], rows: [] }, by = {};
    for (const s of a) if (s.columns[0] === '__set') by[s.rows[0][0]] = s.rows[0];
    const steps = p.steps.map((s, i) => { const r = by['k' + i]; return r ? { ...s, n: r[1], tiles: r[2] === null ? null : String(r[2]).split(',').map(Number) } : { ...s, n: null }; }), id = last.columns.findIndex(c => /^plot_id$/i.test(c));
    const tiles = id < 0 ? null : last.rows.map(r => r[id]); if (p.last.length) steps.push(...p.last.map((s, i) => ({ ...s, n: i === p.last.length - 1 ? last.rows.length : null, tiles: i === p.last.length - 1 ? tiles : null })));
    let match = false;
    if (level && !level.quiz && !level.write) { this.refs = this.refs || {}; const want = this.refs[level.id] = this.refs[level.id] || await this.sql(level.solution, 'a', level); match = want.type !== 'error' && last.columns.length > 0 && !compareTables(last, want, level); }
    return { steps, n: last.rows.length, columns: last.columns, tiles, rows: last.rows.slice(0, 40), match };
  }
  // Run code for a level (or the sandbox when level is null) and judge it.
  async check(level, lang, code) {
    const t0 = Date.now(), png = lang === 'r' ? path.join(this.tmp, `p${++this.n}.png`) : null;
    let o = {};
    if (lang === 'sql') {
      o.player = await this.sql(code, 'a', level);
      if (level && o.player.type !== 'error') [o.ref, o.playerB, o.refB] = await Promise.all([this.sql(level.solution, 'a', level), this.sql(code, 'b', level), this.sql(level.solution, 'b', level)]);
    } else o = await this.job(lang, code, level && level.solution, { png, probe: (level && level.probe) || null });
    const p = o.player, res = { ok: false, ms: Date.now() - t0, view: level ? level.view : p.type === 'plot' ? 'plot' : 'table', console: p.console || '', warnings: p.warnings || [], extra: [], missing: [] };
    if (png && fs.existsSync(png)) res.png = png;
    if (p.type === 'error') return { ...res, phase: 'error', raw: p.message, line: p.line || null, message: p.message === TOO_SLOW ? TOO_SLOW : explain(lang, p.message) || p.message.split('\n')[0] };
    if (p.type === 'table') { res.table = { columns: p.columns, rows: p.rows.slice(0, 300), total: p.total ?? p.rows.length }; res.tiles = tileIds(p).slice(0, 400); }
    if (!level) return { ...res, phase: 'sandbox', ok: true, message: p.type === 'plot' ? 'Painted.' : `${s_(res.table.total, 'row')}.` };
    if (!o.ref || o.ref.type === 'error') return { ...res, phase: 'error', raw: o.ref && o.ref.message, message: 'The game\'s own answer failed to run. That\'s a bug in the level, not in your code.' };
    const judge = (a, b) => a.type === 'error' ? { message: a.message, extra: [], missing: [] } : level.plot ? comparePlots(a, b, level.plot) : a.type === 'plot' ? { message: 'That\'s a chart. This level wants a table.', extra: [], missing: [] } : compareTables(a, b, level);
    const d = judge(o.player, o.ref);
    if (d) return { ...res, ...d, phase: 'mismatch', want: o.ref.rows ? o.ref.rows.length : null };
    const plain = stripComments(code, lang);
    for (const [re, say] of level.must) if (!re.test(plain)) return { ...res, phase: 'must', message: `Right answer. ${say}` };
    const db = judge(o.playerB, o.refB);
    if (db) return { ...res, phase: 'shadow', message: `It works on this farm, but fails on the second one, which has different numbers. Is a value typed in by hand? (${db.message})` };
    return { ...res, ok: true, phase: 'solved', message: 'Solved.' };
  }
}
const LESSON_FORMAT = 2;
const TOO_SLOW = 'That took too long, so the drone turned back. Look for a loop that never ends, a join with no ON, or a loop inside a loop.';

// ---------------------------------------------------------------- progress
const SHOP = [
  { id: 'paint-tomato', kind: 'paint', name: 'Tomato', cost: 40, value: '#d9482b' }, { id: 'paint-bluebird', kind: 'paint', name: 'Bluebird', cost: 40, value: '#3f7fc4' },
  { id: 'paint-bumblebee', kind: 'paint', name: 'Bumblebee', cost: 80, value: '#e8b21e' }, { id: 'paint-midnight', kind: 'paint', name: 'Midnight', cost: 120, value: '#2c3150' },
  { id: 'hat-straw', kind: 'hat', name: 'Straw hat', cost: 60, value: 'straw' }, { id: 'hat-cone', kind: 'hat', name: 'Traffic cone', cost: 100, value: 'cone' },
  { id: 'hat-party', kind: 'hat', name: 'Party hat', cost: 160, value: 'party' }, { id: 'hat-wizard', kind: 'hat', name: 'Wizard hat', cost: 260, value: 'wizard' }, { id: 'hat-crown', kind: 'hat', name: 'Crown', cost: 600, value: 'crown' },
  { id: 'sky-dusk', kind: 'sky', name: 'Dusk', cost: 120, value: 'dusk' }, { id: 'sky-night', kind: 'sky', name: 'Night shift', cost: 200, value: 'night' }, { id: 'sky-snow', kind: 'sky', name: 'First snow', cost: 300, value: 'snow' },
];
const DAY = 864e5;

class Game {
  constructor(root, extDir) {
    this.root = root; this.ext = extDir;
    this.worlds = parseLevels(path.join(extDir, 'levels')); this.levels = this.worlds.flatMap(w => w.levels);
    this.cards = parseCards(path.join(extDir, 'cards.txt'));
    this.runner = new Runner(root, extDir); this.saveFile = path.join(root, '.farm', 'save.json');
    this.save = { solved: {}, tries: {}, hints: {}, coins: 0, owned: [], wear: {}, current: '1.01', weeding: null };
    try { this.save = { ...this.save, ...JSON.parse(fs.readFileSync(this.saveFile, 'utf8')) }; this.seen = this.stamp(); }
    catch (e) { if (e.code !== 'ENOENT') fs.copyFileSync(this.saveFile, this.saveFile + '.broken'); }
  }
  dispose() { this.runner.dispose(); }
  // The browser and VS Code can both be playing, so pick up what the other one saved before changing anything.
  stamp() { try { return fs.statSync(this.saveFile).mtimeMs; } catch (e) { return 0; } }
  pull() { const t = this.stamp(); if (!t || t === this.seen) return; try { this.save = { ...this.save, ...JSON.parse(fs.readFileSync(this.saveFile, 'utf8')) }; this.seen = t; } catch (e) { /* keep what we have */ } }
  persist() { fs.mkdirSync(path.dirname(this.saveFile), { recursive: true }); const t = this.saveFile + '.tmp'; fs.writeFileSync(t, JSON.stringify(this.save, null, 1)); fs.renameSync(t, this.saveFile); this.seen = this.stamp(); }
  // One line per event, never rewritten, so your practice can be analysed later. Times are UTC.
  log(event, id, r) {
    const l = this.level(id), f = path.join(this.root, '.farm', 'attempts.csv'), q = v => `"${String(v).replace(/"/g, '""')}"`;
    const used = this.save.hints[id] || 0;
    const row = [new Date().toISOString(), event, q(id), l.world, l.lang, q(l.title), r ? (r.ok ? 'pass' : 'fail') : '', r && !r.ok ? q(r.phase || '') : '', Math.min(used, l.hints.length), used === 99, this.save.weeding === id];
    try { if (!fs.existsSync(f)) fs.writeFileSync(f, 'at,event,level,world,lang,title,result,fail_phase,hints_used,saw_answer,is_review\n'); fs.appendFileSync(f, row.join(',') + '\n'); } catch (e) { /* never let logging stop the game */ }
  }
  level(id) { return this.levels.find(l => l.id === id); }
  world(n) { return this.worlds.find(w => w.n === n); }
  isSolved(id) { return !!this.save.solved[id]; }
  worldOpen(w) { return w.needs.every(id => this.isSolved(id)); }
  isOpen(l) {
    const w = this.world(l.world); if (!this.worldOpen(w)) return false;
    const i = w.levels.indexOf(l); return i === 0 || l.boss || this.isSolved(l.id) || this.isSolved(w.levels[i - 1].id);
  }
  fromFile(file) { const m = path.relative(this.root, file).split(path.sep).join('/').match(/^levels\/[^/]+\/(\d\.\d\d)-/); return m ? this.level(m[1]) : null; }
  next(after) {
    const l = this.level(after || this.save.current), open = this.levels.filter(x => this.isOpen(x) && !this.isSolved(x.id));
    if (!open.length) return null;
    const w = l && this.world(l.world), bossDone = w && this.isSolved(w.levels[w.levels.length - 1].id);
    return (!bossDone && open.find(x => x.world === l.world && x.id > l.id)) || open.find(x => this.levels.indexOf(x) > this.levels.indexOf(l)) || open[0];
  }
  weeds(now = Date.now()) { return Object.entries(this.save.solved).filter(([id, s]) => s.due && s.due <= now && this.level(id) && !this.level(id).boss).sort((a, b) => a[1].due - b[1].due).map(([id]) => id); }

  // The mission is in the panel, so a level file starts almost empty.
  template(l) { return `${l.lang === 'sql' ? '--' : '#'} ${l.id}  ${l.title}\n\n${l.start}\n`; }
  ensureFile(l) {
    const f = path.join(this.root, l.file);
    if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, this.template(l)); }
    return f;
  }
  open(id) { this.pull(); const l = this.level(id); if (!l || !this.isOpen(l)) return null; this.save.current = id; if (this.save.weeding !== id) this.save.weeding = null; this.persist(); this.log('open', id); return this.ensureFile(l); }
  weed(id) {
    this.pull();
    const l = this.level(id); if (!l || !this.isSolved(id)) return null;
    const f = this.ensureFile(l); this.archive(l, fs.readFileSync(f, 'utf8'), true); fs.writeFileSync(f, this.template(l));
    this.save.current = id; this.save.weeding = id; this.save.hints[id] = 0; this.persist(); this.log('open', id); return f;
  }
  archive(l, code, onlyIfNew) {
    const f = path.join(this.root, 'my-solutions', path.basename(l.file));
    if (onlyIfNew && fs.existsSync(f)) return;
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, code);
  }
  hint(id) {
    this.pull();
    const l = this.level(id), used = this.save.hints[id] || 0;
    if (used < l.hints.length) { this.save.hints[id] = used + 1; this.persist(); this.log('hint', id); }
  }
  canReveal(id) { return (this.save.hints[id] || 0) >= this.level(id).hints.length && (this.save.tries[id] || 0) >= 3; }
  reveal(id) { this.pull(); if (this.canReveal(id)) { this.save.hints[id] = 99; this.persist(); this.log('reveal', id); } }
  async fly(id, code) {
    const l = this.level(id), wasOpen = new Set(this.worlds.filter(w => this.worldOpen(w)).map(w => w.n));
    const r = await this.runner.check(l, l.lang, code); this.pull(); this.log('run', id, r);
    if (!r.ok) { this.save.tries[id] = (this.save.tries[id] || 0) + 1; this.persist(); return r; }
    const used = this.save.hints[id] || 0, stars = used === 0 ? 3 : used < 99 ? 2 : 1, old = this.save.solved[id], weeding = this.save.weeding === id;
    r.first = !old; r.stars = stars; r.coins = 0;
    if (!old) { r.coins = (l.boss ? 40 : 10) + (stars === 3 ? 5 : 0); this.save.solved[id] = { at: Date.now(), stars, every: stars === 3 ? 3 : 1, due: Date.now() + (stars === 3 ? 3 : 1) * DAY }; }
    else if (weeding) { r.coins = 5; r.weeded = true; const every = stars === 1 ? 1 : Math.min(120, Math.round(old.every * (stars === 3 ? 2.6 : 1.3)) || 3); this.save.solved[id] = { ...old, stars: Math.max(old.stars, stars), every, due: Date.now() + every * DAY }; r.every = every; this.save.weeding = null; }
    this.save.coins += r.coins; this.archive(l, code);
    const n = this.next(id); r.next = n ? n.id : null;
    r.opened = this.worlds.filter(w => this.worldOpen(w) && !wasOpen.has(w.n)).map(w => ({ n: w.n, name: w.name, lang: w.lang, first: w.levels[0].id, blurb: w.blurb }));
    if (n && r.first) this.ensureFile(n);
    for (const w of r.opened) this.ensureFile(this.level(w.first));
    r.finale = l.world === 9 && !!l.boss; this.persist(); return r;
  }
  shop(id) {
    this.pull();
    const it = SHOP.find(s => s.id === id); if (!it) return;
    if (!this.save.owned.includes(id)) { if (this.save.coins < it.cost) return; this.save.coins -= it.cost; this.save.owned.push(id); this.save.wear[it.kind] = id; }
    else this.save.wear[it.kind] = this.save.wear[it.kind] === id ? null : id;
    this.persist();
  }
  sound(on) { this.pull(); this.save.sound = !!on; this.persist(); }
  known() { const ok = new Set(); for (const l of this.levels) if (this.isSolved(l.id) || (this.isOpen(l) && l.id === this.save.current)) l.cards.forEach(c => ok.add(l.lang + ':' + c)); return ok; }
  async farmTables() {
    const p = await this.runner.sql('SELECT * FROM plots ORDER BY plot_id', 'a');
    const s = await this.runner.sql("SELECT table_name, string_agg(column_name || ' ' || CASE WHEN data_type LIKE 'VARCHAR%' THEN 'text' WHEN data_type IN ('BIGINT','INTEGER') THEN 'integer' WHEN data_type = 'DOUBLE' THEN 'decimal' WHEN data_type = 'BOOLEAN' THEN 'true/false' ELSE lower(data_type) END, '|' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'main' GROUP BY 1 ORDER BY 1", 'a');
    if (p.type === 'error' || s.type === 'error') throw new Error((p.message || s.message));
    return { plots: p.rows.map(r => Object.fromEntries(p.columns.map((c, i) => [c, r[i]]))), schema: s.rows.map(([t, c]) => ({ table: t, columns: c.split('|').map(x => { const i = x.lastIndexOf(' '); return { name: x.slice(0, i), type: x.slice(i + 1) }; }) })) };
  }
  view() {
    this.pull();
    const s = this.save, cur = this.level(s.current) || this.levels[0], known = this.known(), used = s.hints[cur.id] || 0, weeds = this.weeds();
    return {
      coins: s.coins, sound: s.sound !== false, owned: s.owned, wear: Object.fromEntries(['paint', 'hat', 'sky'].map(k => { const it = SHOP.find(x => x.id === s.wear[k]); return [k, it ? it.value : null]; })), wearIds: s.wear, shop: SHOP, weeds, weeding: s.weeding,
      solvedCount: Object.keys(s.solved).length, total: this.levels.length,
      worlds: this.worlds.map(w => ({ n: w.n, name: w.name, lang: w.lang, blurb: w.blurb, sprint: w.sprint, open: this.worldOpen(w), needs: w.needs.map(id => this.world(this.level(id).world).name), levels: w.levels.map(l => ({ id: l.id, title: l.title, boss: !!l.boss, open: this.isOpen(l), stars: s.solved[l.id] ? s.solved[l.id].stars : 0, weeds: weeds.includes(l.id) })) })),
      level: { id: cur.id, title: cur.title, world: cur.world, lang: cur.lang, view: cur.view, boss: !!cur.boss, learn: cur.learn, example: cur.example, mission: cur.mission, cards: cur.cards, hints: cur.hints.slice(0, used), hintsLeft: Math.max(0, cur.hints.length - used), canReveal: this.canReveal(cur.id) && used < 99, tries: s.tries[cur.id] || 0, solution: used >= 99 ? cur.solution : null, solved: this.isSolved(cur.id), next: (this.next(cur.id) || {}).id || null },
      cards: this.cards.map(c => ({ ...c, known: known.has(c.lang + ':' + c.name) })),
    };
  }
}
module.exports = { Game, Runner, parseLevels, parseCards, readDuckJson, compareTables, explain, EXT, SHOP };
