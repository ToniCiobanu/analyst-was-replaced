'use strict';
// The R and Python runners send back what each step did. This adds the one-line caption under each picture.
const num = n => Number(n).toLocaleString('en'), rows = (n, w = 'row') => `${num(n)} ${w}${+n === 1 ? '' : 's'}`;
const tick = s => '`' + String(s).replace(/\s+/g, ' ').replace(/`/g, '').trim() + '`', short = (s, n = 70) => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 3) + '...' : s; };
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const inside = t => { const i = t.indexOf('('), j = t.lastIndexOf(')'); return i < 0 ? '' : t.slice(i + 1, j < 0 ? undefined : j).trim(); };
const arr = x => x === undefined || x === null ? [] : Array.isArray(x) ? x : [x];
const cols = f => (f.grids[0] ? f.grids[0].cols : []).map(c => tick(c.name));
const GEOM = {
  geom_histogram: 'Cut the numbers into bins and draw one bar per bin. Tall bar, many rows.', geom_col: 'Draw one bar per row. The bar is as long as the number.', geom_bar: 'Count the rows in each group and draw the counts as bars.',
  geom_point: 'Draw one dot per row.', geom_line: 'Join the points from left to right.', geom_boxplot: 'The box holds the middle half of the rows, the line in it is the median, and dots are outliers.', geom_smooth: 'Add a trend line on top.',
  scale_y_log10: 'Stretch the axis so 10, 100 and 1,000 sit evenly apart. Now you can see the boxes.', scale_x_log10: 'Stretch the axis so 10, 100 and 1,000 sit evenly apart.', facet_wrap: 'Split it into one small panel per group, all on the same axes.', labs: 'Add the words: title and axis names.', scale_x_continuous: 'Change how the axis is labelled.', scale_y_continuous: 'Change how the axis is labelled.',
};

function sayR(f) {
  const a = inside(f.text || ''), fresh = arr(f.fresh), v = f.verb;
  if (v === 'plot') return f.fn === 'ggplot' ? `\`ggplot()\` sets out the paper${/aes\s*\((.*)\)/.test(a) ? ` and puts ${short(a.match(/aes\s*\((.*)\)/)[1], 60).split(/,\s*/).slice(0, 3).map(p => { const m = p.match(/^(\w+)\s*=\s*(.+)$/); return m ? `${tick(m[2])} on ${m[1]}` : tick(p); }).join(', ')}` : ''}. Nothing is drawn yet.` : GEOM[f.fn] || `Then ${tick(short(f.text, 60))}.`;
  switch (v) {
    case 'filter': return `Keep rows where ${a.split(/,\s*(?![^()]*\))/).map(p => tick(short(p, 50))).join(' and ')}.`;
    case 'select': return `Keep only these columns: ${list(cols(f))}.`;
    case 'mutate': return fresh.length ? `Work out ${list(fresh.slice(0, 3).map(tick))} for every row.${a.length < 60 ? ` ${tick(a)}` : ''}` : `Change a column: ${tick(short(a))}. No rows come or go.`;
    case 'arrange': { const d = a.match(/^desc\((.+?)\)/); return `Sort by ${tick(d ? d[1] : a)}, ${d ? 'biggest first' : 'smallest first'}.`; }
    case 'slice_head': return `Keep the first ${(a.match(/\d+/) || ['few'])[0]} rows.`; case 'slice_max': return `Keep the ${(a.match(/n\s*=\s*(\d+)/) || [0, ''])[1]} biggest.`; case 'slice_min': return `Keep the ${(a.match(/n\s*=\s*(\d+)/) || [0, ''])[1]} smallest.`;
    case 'anti_join': return `Keep the rows with **no** match in ${tick(a.split(',')[0])}. Everything that matches is thrown out.`; case 'semi_join': return `Keep the rows that do have a match in ${tick(a.split(',')[0])}.`;
    case 'distinct': return 'Keep each different row once.'; case 'drop_na': return 'Drop rows with missing values.'; case 'ungroup': return 'Forget the piles. The rows stay.';
    case 'longer': { const n = (f.n / f.was) | 0, [x, y] = [a.match(/names_to\s*=\s*"([^"]+)"/), a.match(/values_to\s*=\s*"([^"]+)"/)]; return `Each row becomes ${n}. The headers go down into ${tick(x ? x[1] : 'name')} and the numbers follow into ${tick(y ? y[1] : 'value')}.`; }
    case 'wider': { const x = a.match(/names_from\s*=\s*(\w+)/); return `The values of ${tick(x ? x[1] : 'one column')} become the headers, and each number moves under its own.`; }
    case 'clean_names': return 'The headers turn into snake_case: small letters and underscores.';
    case 'map_dbl': case 'map_chr': case 'map_int': case 'map_lgl': return `Run ${tick(a.split(',')[0])} on every column. One answer comes back for each.`;
    case 'tidy': return '`tidy()` lays the result out as a table.'; case 'model': return 'Fit the model. These are its numbers.'; case 'value': return 'That leaves one value.'; case 'pull': return `Pull ${tick(a)} out of the table.`;
    case 'relocate': return 'Move the columns around.'; case 'rename': return 'Give a column a new name.';
  }
  return null;
}
function sayPy(f) {
  const v = String(f.verb).replace(/^str\./, ''), fresh = arr(f.fresh), a = inside((f.text || '').slice((f.text || '').lastIndexOf('.' + f.fn + '(') + 1));
  switch (v) {
    case 'keep': return f.fn === 'if' ? `Keep it only if ${tick(short(f.text, 60))}.` : f.fn === 'head' ? 'Take the first rows of each pile.' : 'The mask says True or False for every row. Only the True rows stay.';
    case 'select': return `Keep only these columns: ${list(cols(f))}.`; case 'mutate': return `Work out ${list(fresh.slice(0, 3).map(tick))} for every row.`;
    case 'arrange': { const by = a.match(/^\[([^\]]+)\]|^"([^"]+)"/), t = by ? (by[1] || by[2]).replace(/"/g, '') : 'it'; return `Sort by ${tick(t)}${/ascending\s*=\s*False/.test(a) ? ', biggest first' : /ascending/.test(a) ? '' : ', smallest first'}.`; }
    case 'round': return 'Round the numbers.'; case 'reset_index': return 'The row labels become a normal column again.'; case 'rename': return 'Change the headers.';
    case 'pivot_table': return 'One column goes down the side, one goes across the top, and the numbers meet in the middle.'; case 'isna': return 'True where a value is missing, False where it isn\'t.'; case 'fillna': return 'Fill the holes.';
    case 'loop': return `Go through ${tick(f.of)} one at a time. Each one is called ${tick(f.text)} while you look at it.`; case 'collect': return `From each one left, take ${tick(f.text)}. They end up in a list.`;
    case 'sum': return 'Add up each column. True counts as 1.'; case 'mean': return 'Take the average of each column.';
    case '.str': return `Do ${tick('.' + f.fn)} to every piece of text in the column.`; case 'strip': return 'Trim the spaces off both ends.'; case 'lower': return 'Make it all lower case.'; case 'replace': return `Swap ${tick(a.split(',')[0] || 'one thing')} for ${/,\s*""/.test(a) ? 'nothing' : tick(a.split(',')[1] || 'another')}.`; case 'astype': return `Turn the text into real numbers: ${tick(a)}.`;
  }
  return null;
}
function both(f, lang) {
  const n = f.n, fresh = arr(f.fresh);
  switch (f.verb) {
    case 'start': return /^\w+$/.test(f.text) ? `Start with ${tick(f.text)}: ${rows(n)}, ${rows(f.cols || 1, 'column')}.` : f.text.length < 60 ? `Start with ${tick(short(f.text, 60))}.` : 'Start here.';
    case 'made': return f.kind === 'function' ? `${tick(f.text)} is now a function. Nothing runs until you call it.` : /model|test/.test(f.kind) ? `${tick(f.text)} now holds a fitted ${f.kind}. These are its numbers.` : f.grids.length ? `${tick(f.text)} now holds ${rows(n)}.` : `${tick(f.text)} is saved for later.`;
    case 'piles': return `Put rows with the same ${list(arr(f.keys).map(tick))} in one pile. ${num(f.was)} rows make ${rows(n, 'pile')}.`;
    case 'squash': return `${f.alone ? 'The whole table becomes one row' : 'Each pile becomes one row'}${fresh.length && fresh.length < 4 ? `, with ${list(fresh.map(tick))} worked out from it` : ''}.`;
    case 'link': return `Match each row on the left to ${tick(f.grids[1].name)}, using ${list(arr(f.by).map(tick))}.${f.grids[0].rows.some(r => r.s === 'alone') ? (f.fn === 'inner_join' ? ' No match? The row is dropped.' : ' A left join keeps rows with no match.') : ''}`;
    case 'joined': return n > f.was ? `${rows(f.was)} became ${num(n)}. Some rows matched more than once and were **repeated**.` : 'The matching columns join on the right. Same number of rows as before.'.replace('Same number of rows as before.', n < f.was ? 'Rows with no match are gone.' : 'Still the same number of rows, which is what you want.');
    case 'result': return `And that's the answer: ${rows(n)}.`;
    case 'vector': return `This is one column on its own: ${rows(n, 'value')}.`; case 'narm': return '`na.rm = TRUE` leaves out the missing ones first.'; case 'nastop': return 'Some values are missing, so R answers NA. It won\'t guess. Add `na.rm = TRUE`.';
    case 'vsquash': return `${tick(f.fn + (lang === 'r' ? '()' : ''))} turns the whole column into one number.`;
  }
  return null;
}
function trace(frames, code) {   // show each line together with what it did, not what it's about to do
  const lines = code.split('\n'), out = []; let start = 0; const off = lines.map(l => { const s = start; start += l.length + 1; return s; });
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i], t = f.trace, nx = frames[i + 1] && frames[i + 1].trace, src = lines[f.line - 1] || '', ind = src.length - src.trimStart().length, at = [off[f.line - 1] + ind, off[f.line - 1] + src.length];
    if (t.ev === 'return') { out.push({ tag: 'return', at, say: t.ret && t.ret.t === 'value' && t.ret.v === null ? 'Nothing was returned, so the answer is `None`.' : 'Hand back the answer.', vars: t.vars, ptr: {}, ret: t.ret }); continue; }
    const now = { vars: (nx || t).vars, ptr: t.ptr }, isFor = /^for\b/.test(src.trim()), key = isFor && Object.keys(now.ptr)[0], arrv = key && now.vars.find(v => v[0] === key), done = arrv && now.ptr[key] >= arrv[1].items.length, old = Object.fromEntries(t.vars.map(v => [v[0], JSON.stringify(v[1])]));
    if (/^return\b/.test(src.trim())) continue;
    const ch = now.vars.filter(v => old[v[0]] !== JSON.stringify(v[1])).map(v => v[0]), isIf = /^(if|elif|while)\b/.test(src.trim());
    out.push({ tag: isFor ? (done ? 'end of loop' : `turn ${key ? now.ptr[key] + 1 : ''}`.trim()) : isIf ? 'check' : 'line ' + f.line, at, vars: now.vars, ptr: done ? {} : now.ptr, ch,
      say: isFor ? (done ? 'Nothing left in the list, so the loop ends.' : key ? `Turn ${now.ptr[key] + 1}: take the next one, ${tick(JSON.stringify(arrv[1].items[now.ptr[key]]))}.` : 'Next turn of the loop.') : isIf ? (nx && nx && frames[i + 1].line === f.line + 1 ? 'Is that true? Yes, so go inside.' : 'Is that true? No, so skip it.') : ch.length ? `${list(ch.map(tick))} ${ch.length > 1 ? 'change' : 'changes'}.` : 'Run this line.' });
  }
  return out;
}
function finish(frames, lang, code) {
  if (frames[0] && frames[0].verb === 'trace') return trace(frames, code);
  const lines = code.split('\n'); let s = 0; const off = lines.map(l => { const o = s; s += l.length + 1; return o; }), base = lang === 'r' ? 1 : 0;
  return frames.map((f, i) => {
    if (f.verb === 'joined' && frames[i - 1] && frames[i - 1].links) {   // new columns slide in from the row they were matched to
      const to = Object.fromEntries([...frames[i - 1].links].reverse()); for (const r of f.grids[0].rows) { const k = to[String(r.k).replace(/~.*/, '')]; r.cf = f.grids[0].cols.map(c => c.fresh && k ? `${k}|${c.k}` : null); }
    }
    const look = /\b(lag|shift)\s*\(/.test(f.text || '') ? j => [Math.max(0, j - 1), Math.max(0, j - 1)] : /\blead\s*\(/.test(f.text || '') ? (j, n) => [Math.min(n - 1, j + 1), Math.min(n - 1, j + 1)] : /\bcum(sum|count|max|min)\s*\(/.test(f.text || '') ? j => [0, j] : null, newCol = look && /^(mutate|assign)$/.test(f.fn || '') && f.grids[0].cols.find(c => c.fresh);
    if (newCol) { f.sweep = f.grids[0].rows.map((_, j, a) => look(j, a.length)); f.col = newCol.k; }
    const at = f.at && f.at.length === 4 ? [off[f.at[0] - 1] + f.at[1] - base, off[f.at[2] - 1] + f.at[3]] : null;
    if (at && lang === 'py' && f.verb !== 'start') while (/[\s.]/.test(code[at[0]] || '') && at[0] < at[1]) at[0]++;
    if (at && lang === 'r') while (/[\s|>+]/.test(code[at[0] - 1] || '') && /[|+>]/.test(code.slice(0, at[0]).trimEnd().slice(-1))) { const t = code.slice(0, at[0]).trimEnd(); at[0] = t.length - (t.endsWith('|>') ? 2 : 1); break; }
    const out = { tag: f.tag, at, n: f.n ?? null, unit: f.unit, was: f.was, test: !!f.test, say: both(f, lang) || (lang === 'r' ? sayR(f) : sayPy(f)) || `Then ${tick(short(f.fn || f.text || f.tag, 60))}.`, grids: f.grids || [] };
    for (const k of ['links', 'into', 'png', 'sweep', 'col']) if (f[k]) out[k] = f[k]; if (f.hot) out.hot = arr(f.hot); if (f.verb === 'piles') out.piles = true; return out;
  });
}
module.exports = { finish };
