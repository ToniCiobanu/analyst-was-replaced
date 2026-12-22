#!/usr/bin/env node
// Draws every level's animated lesson and its goal once, so they open instantly in the game.
// Usage: node build_pictures.js [level or world ...]
const fs = require('fs'), path = require('path'), { Game } = require('../extension/engine.js');
(async () => {
  const ext = path.join(__dirname, '..', 'extension'), g = new Game(path.join(__dirname, '..', '..'), ext), only = process.argv.slice(2), dir = path.join(ext, 'lessons'); let bad = 0, n = 0;
  fs.mkdirSync(dir, { recursive: true });
  for (const l of g.levels) {
    if (only.length && !only.some(o => l.id.startsWith(o))) continue; n++;
    const j = await g.runner.lesson(l, true), miss = j.shows.filter(s => s.failed);
    if (miss.length || (!j.goal && !l.quiz)) { bad++; console.log(`✗ ${l.id} ${l.title}: ${miss.map(s => s.failed).join(' / ') || 'no goal'}`); }
    fs.writeFileSync(path.join(dir, l.id + '.json'), JSON.stringify(j));
  }
  for (const f of only.length ? [] : fs.readdirSync(dir)) if (!g.level(f.replace('.json', ''))) fs.rmSync(path.join(dir, f));
  console.log(`${n} levels drawn, ${bad} with something missing`); g.dispose(); process.exit(bad ? 1 : 0);
})();
