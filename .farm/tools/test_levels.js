// Checks every level: the solution passes on both farms, the starting file and each known-wrong answer fail.
// Run with any Node:  node tools/test_levels.js [level or world prefix ...]
const path = require('path'), { Game } = require('../extension/engine.js');
const root = path.join(__dirname, '..', '..'), only = process.argv.slice(2).filter(a => a !== '-v'), verbose = process.argv.includes('-v');
(async () => {
  const g = new Game(root, path.join(__dirname, '..', 'extension')); let bad = 0, n = 0;
  const names = new Set(g.cards.map(c => c.lang + ':' + c.name));
  for (const l of g.levels) {
    for (const c of l.cards) if (!names.has(l.lang + ':' + c)) { console.log(`✗ ${l.id} card missing: ${l.lang}:${c}`); bad++; }
    if (!l.mission || !l.solution || !l.learn || !l.hints.length) { console.log(`✗ ${l.id} is missing a section`); bad++; }
  }
  const todo = g.levels.filter(l => !only.length || only.some(o => l.id.startsWith(o)));
  const one = async (l, runner) => {
    const say = [], fail = m => { say.push('  ✗ ' + m); bad++; };
    const s = await runner.check(l, l.lang, l.solution); n++;
    if (!s.ok) fail(`solution: [${s.phase}] ${s.message} ${s.raw || ''}`);
    const t = await runner.check(l, l.lang, g.template(l)); n++;
    if (t.ok) fail('the starting file already passes');
    for (const w of l.wrong) { const r = await runner.check(l, l.lang, w); n++; if (r.ok) fail('a known-wrong answer passes'); else say.push(`    wrong → [${r.phase}] ${r.message}`); }
    const rows = s.table ? `${s.table.total} rows` : s.view; if (s.table && !s.table.total) fail('solution returns no rows');
    if (s.table) s.table.columns.forEach((c, i) => { if (s.table.rows.every(r => r[i] === null)) fail(`column ${c} is all NULL`); });
    say.unshift(`${s.ok ? '✓' : '✗'} ${l.id} ${l.title}  (${rows}, ${s.ms} ms)`);
    if (verbose) { if (s.table) say.push('    ' + s.table.columns.join(' | '), ...s.table.rows.slice(0, 6).map(r => '    ' + r.join(' | '))); say.push(`    start → [${t.phase}] ${t.message}`); if (s.warnings.length) say.push('    warnings: ' + s.warnings.join(' / ')); }
    return say.join('\n');
  };
  const { Runner } = require('../extension/engine.js'), queue = [...todo], lines = {};
  await Promise.all([...Array(4)].map(async () => { const r = new Runner(root, path.join(__dirname, '..', 'extension')); while (queue.length) { const l = queue.shift(); lines[l.id] = await one(l, r); } r.dispose(); }));
  for (const l of todo) console.log(lines[l.id]);
  g.dispose(); console.log(`\n${todo.length} levels, ${n} runs, ${bad} problems`); process.exit(bad ? 1 : 0);
})();
