'use strict';
// The farm at the top of the panel: tiles, the drone, the goal, and what your query touches.
window.Farm = (() => {
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = s => document.querySelector(s), nice = v => typeof v === 'number' && !Number.isInteger(v) ? String(+v.toPrecision(7)) : typeof v === 'string' ? v.replace(/[T ]00:00:00(\.0+)?$/, '') : v;
$('#app').innerHTML = `<div class="scene"><canvas aria-label="The farm"></canvas><div class="boards"></div><div class="sign"></div><div class="purse"></div><button class="sound" data-do="sound"></button><div class="legend"></div><div class="strip-live"></div><div class="tip" hidden></div></div>
<div class="task"></div><nav role="tablist"></nav><main tabindex="-1"></main>`;
const cv = $('.scene canvas'), g = cv.getContext('2d');
const FOOT = 46;   // the live query strip covers this much at the bottom
let W = 0, H = 0, TW = 60, ox = 0, oy = 0, dpr = 1, marks = {}, flight = null, scene = 'field', bars = null, bits = [], S = null, farm = null, goal = null, spot = null, landed = null, still = document.createElement('canvas'), dirty = true;
const drone = { x: 5.5, y: 4.5, z: 0, px: 0, py: 0 };
const SOIL = { clay: ['#b0623f', '#96502f'], loam: ['#77533b', '#5f402c'], sand: ['#dcbb85', '#c5a26a'] };
const SKY = { day: ['#bfe0dc', '#e6efd9'], dusk: ['#4a3d6b', '#d98a62'], night: ['#121a33', '#2a3a5e'], snow: ['#c9d6e0', '#eef3f6'] };
const sky = () => (S && S.wear.sky) || 'day';
const at = (x, y) => [ox + (x - y) * TW / 2, oy + (x + y) * TW / 4];
const ease = t => 1 - (1 - t) ** 3;

function size() {
  const r = cv.parentElement.getBoundingClientRect(); dpr = Math.min(devicePixelRatio || 1, 2); W = r.width; H = r.height; cv.width = W * dpr; cv.height = H * dpr;
  const room = H - FOOT - 14; TW = Math.min(W / 11.6, room / 6.25); ox = W / 2 - TW / 2; oy = 8 + (room - TW * 6.25) / 2 + TW * .78; dirty = true;
}
new ResizeObserver(size).observe(cv.parentElement);
const dia = (c, x, y, w) => { c.beginPath(); c.moveTo(x, y - w / 4); c.lineTo(x + w / 2, y); c.lineTo(x, y + w / 4); c.lineTo(x - w / 2, y); c.closePath(); };
const oval = (c, x, y, a, b, f) => { c.fillStyle = f; c.beginPath(); c.ellipse(x, y, a, b, 0, 0, 7); c.fill(); };
const line = (c, f, w, ...p) => { c.strokeStyle = f; c.lineWidth = w; c.lineCap = 'round'; c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.stroke(); };

// Crops are drawn from the real row: height is growth, fruit only shows at 100.
const PLANT = {
  wheat(c, u, k, ripe) { for (const [dx, h] of [[-9, 15], [-4, 20], [1, 18], [6, 21], [10, 14]]) { line(c, ripe ? '#d8a93a' : '#8aa84a', 1.7 * u, dx * u, 2 * u, dx * u * 1.1, -h * k * u); if (ripe) oval(c, dx * u * 1.1, -h * k * u - 2 * u, 1.9 * u, 4.2 * u, '#f0c552'); } },
  corn(c, u, k, ripe) { for (const dx of [-7, 6]) { line(c, '#4f8f3d', 2.4 * u, dx * u, 2 * u, dx * u, -25 * k * u); line(c, '#69a94e', 2 * u, dx * u, -9 * k * u, (dx - 6) * u, -17 * k * u); line(c, '#69a94e', 2 * u, dx * u, -13 * k * u, (dx + 6) * u, -21 * k * u); if (ripe) oval(c, (dx + 2.4) * u, -13 * u, 2.7 * u, 5.4 * u, '#f5ca3c'); } },
  carrot(c, u, k, ripe) { for (const dx of [-8, 0, 8]) { const y = Math.abs(dx) / 3 * u; if (ripe) oval(c, dx * u, y, 3.5 * u, 3.4 * u, '#ef7d2d'); for (const a of [-4, 0, 4]) line(c, '#5aa345', 1.5 * u, dx * u, y - u, (dx + a) * u, y - 13 * k * u); } },
  potato(c, u, k, ripe) { for (const [x, y, r] of [[-6, -3, 7], [6, -3, 7], [0, -7, 8]]) oval(c, x * u, y * k * u, r * k * u, r * .78 * k * u, x ? '#4c8540' : '#5c9a4d'); if (ripe) { oval(c, -8 * u, 4 * u, 4 * u, 2.8 * u, '#d9b98a'); oval(c, 3 * u, 6 * u, 4.4 * u, 3 * u, '#c9a571'); } },
  tomato(c, u, k, ripe) { line(c, '#a98255', 1.6 * u, 0, 3 * u, 0, -21 * k * u); for (const [x, y, r] of [[-5, -7, 6], [5, -9, 6], [0, -15, 6]]) oval(c, x * u, y * k * u, r * k * u, r * k * u, '#4e8f43'); if (ripe) for (const [x, y] of [[-6, -5], [6, -8], [-1, -12], [3, -17]]) oval(c, x * u, y * u, 2.9 * u, 2.9 * u, '#dd3f2c'); },
  pumpkin(c, u, k, ripe) { if (!ripe) { for (const [x, y] of [[-8, 1], [7, 0], [0, -4]]) oval(c, x * u, y * u, 7 * k * u, 4 * k * u, '#5b9449'); return; } for (const [x, f] of [[-7, '#d96a1a'], [7, '#d96a1a'], [-3.5, '#ea7f26'], [3.5, '#ea7f26'], [0, '#f59a3d']]) oval(c, x * u, -5 * u, 5 * u, 8 * u, f); line(c, '#5c7a35', 2.6 * u, 0, -12 * u, 2 * u, -17 * u); },
  sunflower(c, u, k, ripe) { line(c, '#4f8f3d', 2.4 * u, 0, 3 * u, 0, -24 * k * u); line(c, '#69a94e', 2.4 * u, 0, -7 * k * u, 7 * u, -12 * k * u); if (!ripe) { oval(c, 0, -25 * k * u, 3.4 * u, 3.4 * u, '#8db04f'); return; } for (let i = 0; i < 10; i++) { const a = i * .628; oval(c, Math.cos(a) * 6 * u, -26 * u + Math.sin(a) * 6 * u, 3.1 * u, 3.1 * u, '#fbc92f'); } oval(c, 0, -26 * u, 4.4 * u, 4.4 * u, '#6b3f1d'); },
  cactus(c, u, k, ripe) { const f = '#3f8f68'; line(c, f, 7.5 * u, 0, 1 * u, 0, -19 * k * u); line(c, f, 4.2 * u, 0, -7 * k * u, 8 * u, -7 * k * u, 8 * u, -14 * k * u); line(c, f, 4.2 * u, 0, -4 * k * u, -8 * u, -4 * k * u, -8 * u, -10 * k * u); if (ripe) oval(c, 0, -23 * u, 3.6 * u, 3 * u, '#f0679a'); },
};
function plant(c, p, u) { if (p.growth < 25) { line(c, '#7fb356', 2 * u, 0, 2 * u, 0, -4 * u); oval(c, -3 * u, -5 * u, 3.2 * u, 1.8 * u, '#8cc25f'); oval(c, 3 * u, -6 * u, 3.2 * u, 1.8 * u, '#8cc25f'); return; } PLANT[p.crop](c, u, p.growth === 100 ? 1 : .38 + p.growth * .0045, p.growth === 100); }

function paintField(now) {
  if (still.width !== cv.width || still.height !== cv.height) { still.width = cv.width; still.height = cv.height; }
  const c = still.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  if (!farm) return; const u = TW / 60, snow = sky() === 'snow', d = TW * .3;
  // the island the field sits on
  const [ax, ay] = at(-.62, -.62), [bx, by] = at(11.62, -.62), [ex, ey] = at(11.62, 9.62), [fx, fy] = at(-.62, 9.62);
  const face = (f, ...q) => { c.fillStyle = f; c.beginPath(); c.moveTo(q[0], q[1]); for (let i = 2; i < q.length; i += 2) c.lineTo(q[i], q[i + 1]); c.closePath(); c.fill(); };
  face('#6a4630', fx, fy, ex, ey, ex, ey + d, fx, fy + d); face('#54361f', ex, ey, bx, by, bx, by + d, ex, ey + d);
  face(snow ? '#e8eff3' : '#8bb65c', ax, ay, bx, by, ex, ey, fx, fy); face(snow ? '#cddae2' : '#6f9a45', fx, fy, ex, ey, ex, ey + d * .28, fx, fy + d * .28); face(snow ? '#b9c9d4' : '#5d853a', ex, ey, bx, by, bx, by + d * .28, ex, ey + d * .28);
  let moving = false;
  for (const p of farm.plots) {
    const [x, y] = at(p.x, p.y), m = marks[p.plot_id], [f, edge] = SOIL[p.soil], wet = p.water === null ? 0 : p.water / 100;
    dia(c, x, y + 2 * u, TW * .93); c.fillStyle = edge; c.fill(); dia(c, x, y, TW * .93); c.fillStyle = f; c.fill();
    c.fillStyle = `rgba(18,28,40,${(wet * .3).toFixed(2)})`; c.fill();   // wetter soil is darker
    const out = spot && !spot.has(p.plot_id); if (out) { dia(c, x, y + u, TW * .95); c.fillStyle = 'rgba(16,22,30,.62)'; c.fill(); }
    c.save(); c.translate(x, y); if (out) c.globalAlpha = .28; else if (spot) c.translate(0, -5 * u);
    if (m && m.kind === 'good') { const t = Math.min(1, (now - m.t) / 420); if (t < 1) { moving = true; c.translate(0, -26 * u * ease(t)); c.globalAlpha = 1 - t * t; plant(c, p, u * (1 + .25 * t)); c.globalAlpha = 1; } else for (const s of [-7, 0, 7]) line(c, '#c79a5b', 1.6 * u, s * u, 2 * u, s * u, -3 * u); }
    else plant(c, p, u);
    c.restore(); if (spot && !out) { dia(c, x, y, TW * .84); c.lineWidth = 2.2 * u; c.strokeStyle = '#ffffff'; c.stroke(); }
    if (p.water === null) { line(c, '#4b4f55', 1.6 * u, x + 17 * u, y + 1 * u, x + 17 * u, y - 9 * u); oval(c, x + 17 * u, y - 10 * u, 2.5 * u, 2.5 * u, '#e0402b'); }
    if (m) {
      dia(c, x, y, TW * .86); c.lineWidth = 2.4 * u; c.setLineDash(m.kind === 'missed' ? [5 * u, 4 * u] : []);
      c.strokeStyle = m.kind === 'good' ? '#fff3c4' : m.kind === 'bad' ? '#e0301e' : '#ffffff'; c.stroke(); c.setLineDash([]);
      if (m.kind === 'bad') { for (const s of [1, -1]) line(c, '#e0301e', 4 * u, x - 9 * u, y - 5 * u * s - 6 * u, x + 9 * u, y + 5 * u * s - 6 * u); }
    }
  }
  dirty = moving;
}
function hat(c, kind, u) {
  c.save(); c.translate(0, -7 * u);
  if (kind === 'straw') { oval(c, 0, 0, 13 * u, 3.6 * u, '#dcb35c'); oval(c, 0, -3 * u, 7 * u, 5 * u, '#e9c677'); line(c, '#b5402c', 2 * u, -6.6 * u, -1.6 * u, 6.6 * u, -1.6 * u); }
  else if (kind === 'crown') { c.fillStyle = '#f0b92d'; c.beginPath(); [[-8, 1], [-9, -9], [-4, -4], [0, -11], [4, -4], [9, -9], [8, 1]].forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x * u, y * u)); c.closePath(); c.fill(); oval(c, 0, -2 * u, 1.8 * u, 1.8 * u, '#c23a5a'); }
  else { const col = { cone: '#ee6a22', party: '#d64c8a', wizard: '#4b3f94' }[kind], h = kind === 'wizard' ? 22 : 16; oval(c, 0, 1 * u, (kind === 'party' ? 7 : 11) * u, 3 * u, col); c.fillStyle = col; c.beginPath(); c.moveTo(-7 * u, u); c.lineTo(kind === 'wizard' ? 4 * u : 0, -h * u); c.lineTo(7 * u, u); c.fill(); if (kind === 'cone') { line(c, '#fff', 2.6 * u, -4 * u, -5 * u, 4 * u, -5 * u); } if (kind === 'party') oval(c, 0, -h * u, 2.8 * u, 2.8 * u, '#ffe27a'); if (kind === 'wizard') { oval(c, -1 * u, -6 * u, 1.6 * u, 1.6 * u, '#ffe27a'); oval(c, 2 * u, -12 * u, 1.2 * u, 1.2 * u, '#ffe27a'); } }
  c.restore();
}
function drawDrone(c, x, y, u, now, wear, small) {
  const spin = Math.abs(Math.sin(now / 28));
  for (const [dx, dy] of [[-16, -5], [16, -5], [-19, 4], [19, 4]]) { line(c, '#4b4f55', 2.6 * u, x, y, x + dx * u, y + dy * u); oval(c, x + dx * u, y + dy * u - 3 * u, (4 + 6 * spin) * u, 2.1 * u, 'rgba(245,248,250,.82)'); oval(c, x + dx * u, y + dy * u - 2 * u, 2 * u, 1.8 * u, '#33373c'); }
  oval(c, x, y + 1.6 * u, 12 * u, 7.6 * u, 'rgba(0,0,0,.28)'); oval(c, x, y, 12 * u, 7.6 * u, wear.paint || '#f2efe6'); oval(c, x, y + 2.4 * u, 6.4 * u, 3.6 * u, '#23303a'); oval(c, x + 2 * u, y + 1.6 * u, 1.7 * u, 1.3 * u, '#7fe0d2');
  if (wear.hat && !small) { c.save(); c.translate(x, y); hat(c, wear.hat, u); c.restore(); }
}
function icon(crop) { if (!PLANT[crop]) return null; if (icon[crop]) return icon[crop]; const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = c.height = 48; x.translate(24, 37); PLANT[crop](x, 1.25, 1, true); return (icon[crop] = c.toDataURL()); }

function paintBars(now) {
  const n = bars.rows.length, max = Math.max(...bars.rows.flatMap(b => [Math.abs(b.v || 0), Math.abs(b.goal || 0)]), 1e-9), slot = Math.min(92, (W - 48) / n), bw = Math.min(46, slot * .62), base = H - 46 - FOOT, top = 82, x0 = W / 2 - slot * n / 2;
  const dark = document.body.classList.contains('dark-sky'), ink = dark ? '#f3eee2' : '#14221c', dp = bars.rows.some(b => b.v !== undefined) ? bw * .24 : 0, mono = getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace';
  g.fillStyle = sky() === 'snow' ? '#dfe8ed' : '#8bb65c'; g.fillRect(0, base - dp * 1.4, W, H); g.font = `600 ${Math.max(10, Math.min(13, slot / 5.2))}px ${mono}`; g.textAlign = 'center';
  bars.rows.forEach((b, i) => {
    const x = x0 + slot * (i + .5) - dp / 2, has = b.v !== undefined, t = !has ? 0 : calm ? 1 : ease(Math.max(0, Math.min(1, (now - bars.t - i * 45) / 620))), h = (base - top) * Math.abs(b.v || 0) / max * t, y = base - h;
    if (has) {
      g.fillStyle = '#c98f1f'; g.beginPath(); g.moveTo(x + bw / 2, y); g.lineTo(x + bw / 2 + dp, y - dp * .6); g.lineTo(x + bw / 2 + dp, base - dp * .6); g.lineTo(x + bw / 2, base); g.fill();
      g.fillStyle = '#f6d272'; g.beginPath(); g.moveTo(x - bw / 2, y); g.lineTo(x - bw / 2 + dp, y - dp * .6); g.lineTo(x + bw / 2 + dp, y - dp * .6); g.lineTo(x + bw / 2, y); g.fill();
      g.fillStyle = '#e8b235'; g.fillRect(x - bw / 2, y, bw, h);
    }
    let gy = null; if (b.goal !== undefined) { const gh = (base - top) * Math.abs(b.goal) / max; gy = base - gh; g.strokeStyle = ink; g.lineWidth = 1.6; g.setLineDash([5, 4]); g.strokeRect(x - bw / 2 - 2.5, gy - 2, bw + 5, gh + 2); g.setLineDash([]); }
    if (has ? t > .7 : gy !== null) { g.fillStyle = ink; g.fillText(short(has ? b.v : b.goal), x + dp / 2, Math.min(has ? y - dp : 1e9, gy === null ? 1e9 : gy - 2) - 5); }
    g.fillStyle = sky() === 'snow' ? '#14221c' : '#10200f'; const im = pics[b.k]; if (im && slot > 34) g.drawImage(im, x + dp / 2 - 11, base + 1, 22, 22);
    let s = String(b.k); while (s.length > 2 && g.measureText(s).width > slot - 3) s = s.slice(0, -1); g.fillText(s, x + dp / 2, base + (im && slot > 34 ? 33 : 17));
  });
}
const pics = {}; for (const k of Object.keys(PLANT)) { const im = new Image(); im.src = icon(k); pics[k] = im; }
const short = v => Math.abs(v) >= 1e4 ? Math.round(v / 100) / 10 + 'k' : String(+(+v).toPrecision(4));

function ring(x, y, u, colour, w, a) { dia(g, x, y, TW * .8); g.globalAlpha = a; g.lineWidth = w * u; g.strokeStyle = colour; g.stroke(); g.globalAlpha = 1; }
function frame(now) {
  requestAnimationFrame(frame); if (document.hidden || !W || (!flight && !bits.length && !dirty && now - (frame.last || 0) < 32)) return; frame.last = now;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); const [a, b] = SKY[sky()], gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  if (sky() === 'night') for (let i = 0; i < 40; i++) oval(g, (i * 97.3) % W, (i * 53.7) % (H * .6), 1, 1, 'rgba(255,255,240,.7)');
  const u = TW / 60, wear = S ? S.wear : {}, bob = calm ? 0 : Math.sin(now / 420) * 3 * u; let dx, dy;
  if (scene === 'bars') { paintBars(now); dx = W / 2 + Math.sin(now / 1500) * W * .16 * (calm ? 0 : 1); dy = 40 + bob; }
  else {
    if (flight) step(now);
    if (dirty) paintField(now);
    if (scene === 'boards') g.globalAlpha = .45; g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(still, 0, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1;
    if (scene === 'field' && goal && !Object.keys(marks).length && farm) { const beat = calm ? 1 : .82 + .18 * Math.sin(now / 380); for (const p of farm.plots) if (goal.has(p.plot_id)) { const [x, y] = at(p.x, p.y); ring(x, y, u, '#5a3a06', 5, .5); ring(x, y, u, '#ffd23e', 3, beat); } }
    const [sx, sy] = at(drone.x, drone.y); oval(g, sx, sy, 13 * u, 6 * u, 'rgba(0,0,0,.24)'); dx = sx; dy = sy - 44 * u + bob;
    if (S && scene === 'field') { const crew = S.worlds.filter(w => w.levels[w.levels.length - 1].stars).length; for (let i = 0; i < crew; i++) { const t = calm ? i * .7 : now / 5200 + i * .7854, [hx, hy] = at(5.5 + Math.cos(t) * 7.4, 4.5 + Math.sin(t) * 6.4); drawDrone(g, hx, hy - 30 * u, u * .5, now + i * 40, { paint: ['#e8b21e', '#d9482b', '#3f7fc4', '#7a9a4a'][i % 4] }, true); } }
  }
  if (scene !== 'boards') drawDrone(g, dx, dy, u * 1.12, now, wear);
  if (sky() === 'snow' && !calm) for (let i = 0; i < 46; i++) oval(g, (i * 71 + Math.sin(now / 1400 + i) * 14) % W, (i * 43 + now / 38) % H, 1.6, 1.6, 'rgba(255,255,255,.95)');
  bits = bits.filter(p => now - p.t < 900); for (const p of bits) { const t = (now - p.t) / 900; g.globalAlpha = 1 - t; oval(g, p.x + p.vx * t, p.y + p.vy * t + 90 * t * t, 3.4, 3.4, p.f); g.globalAlpha = 1; }
}
function step(now) {
  const f = flight, e = Math.max(0, (now - f.t) / f.per), i = Math.floor(e);
  while (f.done < Math.min(i + 1, f.stops.length) && (e - f.done >= .55 || f.done < i)) { const s = f.stops[f.done++]; marks[s.id] = { kind: s.kind, t: now }; dirty = true; Sound.play(s.kind === 'bad' ? 'wrong' : 'harvest', f.done / f.stops.length); }
  if (i >= f.stops.length) { for (const id of f.missing) marks[id] = { kind: 'missed', t: now }; dirty = true; flight = null; if (f.ok) cheer(); const then = landed; landed = null; if (then) then(); return; }
  const to = f.stops[i], from = i ? f.stops[i - 1] : f.from, t = Math.min(1, (e - i) / .55), k = t * t * (3 - 2 * t); drone.x = from.x + (to.x - from.x) * k; drone.y = from.y + (to.y - from.y) * k;
}
function cheer() { if (calm) return; for (let i = 0; i < 40; i++) { const a = Math.random() * 6.28, v = 60 + Math.random() * 130; bits.push({ x: W / 2, y: H * .4, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 50, f: ['#fbc92f', '#ef7d2d', '#5fa052', '#dd3f2c', '#fff3c4'][i % 5], t: performance.now() }); } }
function rest() { scene = 'field'; marks = {}; flight = null; landed = null; bars = null; spot = null; dirty = true; }

const month = k => k.every(x => /^\d{4}-\d\d-01$/.test(x)) ? k.map(x => 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[+x.slice(5, 7) - 1]) : k;
function asBars(t, col) {   // first column names the bars, the first number column is their height
  if (!t || !t.rows.length || t.rows.length > 18) return null; const isNum = i => t.rows.every(x => x[i] === null || typeof x[i] === 'number' || /^-?\d+(\.\d+)?$/.test(x[i])) && t.rows.some(x => x[i] !== null);
  let c = col ? t.columns.findIndex(n => n.toLowerCase() === col.toLowerCase()) : -1; if (c < 1 || !isNum(c)) c = t.columns.map((_, i) => i).filter(i => i > 0 && isNum(i))[0]; if (!c) return null;
  const k = month(t.rows.map(x => String(nice(x[0]) ?? 'NULL'))); return { name: t.columns[c], rows: t.rows.map((x, i) => ({ k: k[i], v: Number(x[c]) || 0 })) };
}
function mixBars(goalT, mineT) {
  const a = goalT && asBars(goalT), b = mineT && asBars(mineT, a && a.name); if (!a && !b) return null; const rows = b ? b.rows.map(r => ({ ...r })) : a.rows.map(r => ({ k: r.k, goal: r.v }));
  if (a && b) for (const r of a.rows) { const m = rows.find(x => x.k === r.k); if (m) m.goal = r.v; else if (rows.length < 18) rows.push({ k: r.k, goal: r.v }); } return { name: (a || b).name, rows };
}
// hover a tile to read its row
cv.addEventListener('mousemove', e => {
  const tip = $('.tip'); if (scene !== 'field' || !farm) { tip.hidden = true; return; }
  const r = cv.getBoundingClientRect(), mx = e.clientX - r.left - ox, my = e.clientY - r.top - oy, x = Math.round((mx / (TW / 2) + my / (TW / 4)) / 2), y = Math.round((my / (TW / 4) - mx / (TW / 2)) / 2), p = farm.plots.find(q => q.x === x && q.y === y);
  if (!p) { tip.hidden = true; return; } tip.hidden = false; tip.textContent = `plot_id    ${p.plot_id}\ncrop       ${p.crop}\ngrowth     ${p.growth}\nwater      ${p.water === null ? 'NULL' : p.water}\nsoil       ${p.soil}\nseed_batch ${p.seed_batch}`;
  tip.style.left = Math.min(e.clientX - r.left + 14, W - tip.offsetWidth - 6) + 'px'; tip.style.top = Math.min(e.clientY - r.top + 14, H - tip.offsetHeight - 6) + 'px';
});
cv.addEventListener('mouseleave', () => { $('.tip').hidden = true; });
return {
  icon, calm, crops: Object.keys(PLANT), SKY, drawDrone, cheer, size,
  state(s) { S = s; dirty = true; }, load(f) { farm = f; dirty = true; }, get farm() { return farm; },
  reset() { rest(); goal = null; }, goalTiles(ids) { goal = ids ? new Set(ids) : null; dirty = true; },
  boards() { rest(); scene = 'boards'; },
  bars(goalT, mineT, still_) { const b = mixBars(goalT, mineT); if (!b) return false; const old = scene === 'bars' && bars, same = old && old.rows.length === b.rows.length && old.rows.every((r, i) => r.k === b.rows[i].k && r.v === b.rows[i].v); if (same) return true; rest(); bars = { ...b, t: still_ ? -1e4 : performance.now() }; scene = 'bars'; return true; },
  spotlight(ids) { if (scene === 'bars') return; const n = ids ? new Set(ids) : null; marks = {}; flight = null; spot = n; dirty = true; },
  fly(stopsIn, extra, missing, ok, quiet) {
    rest(); const byId = Object.fromEntries(farm.plots.map(p => [p.plot_id, p])), ids = [...new Set(stopsIn)].filter(i => byId[i]), bad = new Set(extra), stops = ids.map(id => ({ ...byId[id], id, kind: bad.has(id) ? 'bad' : 'good' })), miss = missing.filter(i => byId[i]), now = performance.now();
    if (calm || quiet || !stops.length) { stops.forEach(s => { marks[s.id] = { kind: s.kind, t: -1e4 }; }); miss.forEach(id => { marks[id] = { kind: 'missed', t: 0 }; }); if (stops.length) { const l = stops[stops.length - 1]; drone.x = l.x; drone.y = l.y; } if (ok && !quiet) cheer(); }
    else flight = { stops, missing: miss, t: now, per: Math.max(24, Math.min(300, 3400 / stops.length)), done: 0, from: { x: drone.x, y: drone.y }, ok };
  },
  afterLanding(fn) { if (flight) landed = fn; else fn(); },   // right away if nothing is in the air
  start() { size(); requestAnimationFrame(frame); },
};
})();
