'use strict';
// The farm at the top of the panel: tiles, the drone, the goal, and what your query touches.
window.Farm = (() => {
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = s => document.querySelector(s), nice = v => typeof v === 'number' && !Number.isInteger(v) ? String(+v.toPrecision(7)) : typeof v === 'string' ? v.replace(/[T ]00:00:00(\.0+)?$/, '') : v;
$('#app').innerHTML = `<div class="scene"><canvas aria-label="The farm"></canvas><div class="boards"></div><div class="sign"></div><div class="purse"></div><button class="sound" data-do="sound"></button><div class="legend"></div><div class="strip-live"></div><div class="tip" hidden></div></div>
<div class="task"></div><nav role="tablist"></nav><main tabindex="-1"></main>`;
const cv = $('.scene canvas'), g = cv.getContext('2d');
const FOOT = 46;   // the live query strip covers this much at the bottom
const BACK = 1.25, FRONT = .62;   // how far the grass runs past the tiles, in tiles
let W = 0, H = 0, TW = 60, ox = 0, oy = 0, dpr = 1, marks = {}, flight = null, scene = 'field', bars = null, bits = [], S = null, farm = null, goal = null, spot = null, landed = null, still = document.createElement('canvas'), dirty = true;
const drone = { x: 5.5, y: 4.5, tilt: 0 }, stamps = new Map(); let back = null, backKey = '';
// For each soil: top, furrow, lit edge, side
const SOIL = { clay: ['#b8694a', '#9d5439', '#cd8160', '#7c3f2a'], loam: ['#805a41', '#6a4832', '#987053', '#4d3323'], sand: ['#dfc08c', '#cba871', '#eed6aa', '#a98a58'] };
const SKY = { day: ['#8ccdea', '#e4f4e4'], dusk: ['#4a3d6b', '#e79a6b'], night: ['#0f1730', '#2f4470'], snow: ['#b9cddc', '#eef4f8'] };
const HILLS = { day: ['#c3e3bd', '#a3d196', '#86c078'], dusk: ['#a4657a', '#7d4d70', '#5d3c60'], night: ['#26395f', '#1e2f52', '#172543'], snow: ['#e3ecf2', '#d3e0e9', '#c3d3de'] };
const TINT = { dusk: 'rgba(96,40,96,.16)', night: 'rgba(14,24,72,.34)' };
const sky = () => (S && S.wear.sky) || 'day';
const at = (x, y) => [ox + (x - y) * TW / 2, oy + (x + y) * TW / 4];
const ease = t => 1 - (1 - t) ** 3;

function size() {
  const r = cv.parentElement.getBoundingClientRect(); dpr = Math.min(devicePixelRatio || 1, 2); W = r.width; H = r.height; cv.width = W * dpr; cv.height = H * dpr;
  const tight = document.body.classList.contains('typing'), top = tight ? 4 : W < 560 ? 44 : 8, room = Math.max(40, H - FOOT - top - 4), tall = tight ? 6.8 : 7;
  TW = Math.min(W / 12.2, room / tall); ox = W / 2 - TW / 2; oy = top + (room - TW * tall) / 2 + TW * (tight ? 1.15 : 1.2); stamps.clear(); dirty = true;
}
new ResizeObserver(size).observe(cv.parentElement);
const dia = (c, x, y, w) => { c.beginPath(); c.moveTo(x, y - w / 4); c.lineTo(x + w / 2, y); c.lineTo(x, y + w / 4); c.lineTo(x - w / 2, y); c.closePath(); };
const oval = (c, x, y, a, b, f, r = 0) => { c.fillStyle = f; c.beginPath(); c.ellipse(x, y, a, b, r, 0, 7); c.fill(); };
const line = (c, f, w, ...p) => { c.strokeStyle = f; c.lineWidth = w; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.stroke(); };
const face = (c, f, ...p) => { c.fillStyle = f; c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.closePath(); c.fill(); };
const leaf = (c, x, y, len, a, w, f) => { c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = f; c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * .45, -w, len, 0); c.quadraticCurveTo(len * .45, w, 0, 0); c.fill(); c.restore(); };
const luck = n => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };   // the same "random" every time
// Draw a small thing once, then stamp it. The box is in units of 1/60 of a tile, around the point it stands on.
function stamp(c, key, box, draw, x, y, k = 1) {
  const u = TW / 60; let im = stamps.get(key);
  if (!im) { im = document.createElement('canvas'); im.width = Math.max(1, Math.ceil((box[2] - box[0]) * u * dpr)); im.height = Math.max(1, Math.ceil((box[3] - box[1]) * u * dpr)); const s = im.getContext('2d'); s.setTransform(dpr, 0, 0, dpr, -box[0] * u * dpr, -box[1] * u * dpr); draw(s, u); stamps.set(key, im); }
  c.drawImage(im, x + box[0] * u * k, y + box[1] * u * k, im.width / dpr * k, im.height / dpr * k);
}

// Crops are drawn from the real row: height is growth, fruit only shows at 100.
const PLANT = {
  wheat(c, u, k, ripe) {
    [[-13, 17], [-8, 23], [-3, 26], [3, 24], [8, 27], [13, 19]].forEach(([x, h], i) => {
      const tx = x * 1.15 * u, ty = -h * k * u; line(c, ripe ? (i % 2 ? '#c8922c' : '#dbaa42') : (i % 2 ? '#6d9c3d' : '#86b34e'), 2.2 * u, x * .7 * u, 3 * u, tx, ty);
      if (ripe) { oval(c, tx, ty - 1 * u, 3 * u, 6.4 * u, '#e0a62f', x * .02); oval(c, tx - .8 * u, ty - 2.4 * u, 1.5 * u, 4 * u, '#ffdc77', x * .02); } else leaf(c, x * .85 * u, -h * k * .45 * u, 8 * u, x < 0 ? -2.5 : -.6, 1.8 * u, '#9ac75f');
    });
  },
  corn(c, u, k, ripe) {
    for (const x of [-8, 8]) {
      line(c, '#3f7f35', 3 * u, x * u, 3 * u, x * u, -30 * k * u);
      for (const [y, a, l] of [[-5, -.5, 13], [-9, -2.6, 13], [-17, -.7, 12], [-21, -2.4, 11], [-29, -1.2, 9], [-29, -2, 9]]) leaf(c, x * u, y * k * u, l * (.5 + k / 2) * u, a, 2.8 * u, a < -1.5 ? '#4f9a41' : '#6fb856');
      if (ripe) { oval(c, (x + 2.5) * u, -14 * u, 3.7 * u, 7.4 * u, '#e9ac22', .15); oval(c, (x + 1.8) * u, -16 * u, 1.9 * u, 5 * u, '#ffe06a', .15); leaf(c, (x + 2) * u, -6 * u, 9 * u, -1.1, 3 * u, '#5aa648'); }
    }
  },
  carrot(c, u, k, ripe) {
    for (const [x, y] of [[0, -4], [-11, 1], [11, 1], [0, 5]]) {
      if (ripe) { oval(c, x * u, y * u, 5 * u, 4.6 * u, '#df6a1c'); oval(c, (x - 1) * u, (y - 1.2) * u, 3.2 * u, 2.6 * u, '#ff9b45'); }
      for (const [a, l] of [[-2.3, 12], [-1.95, 15], [-1.57, 17], [-1.2, 15], [-.85, 12]]) leaf(c, x * u, (y - 2) * u, l * k * u, a, 1.9 * u, a % .5 > -.3 ? '#4d9a3c' : '#73bd55');
    }
  },
  potato(c, u, k, ripe) {
    if (ripe) for (const [x, y, r] of [[-13, 5, 5], [2, 8, 5.4], [14, 4, 4.6]]) { oval(c, x * u, y * u, r * u, r * .72 * u, '#b98d57'); oval(c, (x - 1) * u, (y - 1) * u, r * .62 * u, r * .4 * u, '#e6c793'); }
    for (const [x, y, r, f] of [[-9, -3, 9, '#3b7a37'], [9, -3, 9, '#3b7a37'], [0, 0, 9, '#458a3d'], [0, -9, 10, '#549c48'], [-4, -11, 5, '#74b85d']]) oval(c, x * u, y * k * u, r * k * u, r * .8 * k * u, f);
    if (ripe) for (const [x, y] of [[-8, -8], [6, -12], [9, -4]]) { oval(c, x * u, y * u, 2.4 * u, 2.2 * u, '#fff'); oval(c, x * u, y * u, .9 * u, .9 * u, '#f5c93f'); }
  },
  tomato(c, u, k, ripe) {
    line(c, '#a27a4c', 2.4 * u, 0, 4 * u, 0, -29 * k * u);
    for (const [x, y, r, f] of [[-7, -7, 8.5, '#3a7c39'], [7, -8, 8.5, '#3a7c39'], [0, -15, 9, '#4c9544'], [-2, -21, 6, '#6ab258']]) oval(c, x * u, y * k * u, r * k * u, r * k * .92 * u, f);
    if (ripe) for (const [x, y] of [[-9, -5], [8, -7], [-1, -10], [5, -18], [-6, -17]]) { oval(c, x * u, y * u, 4 * u, 3.8 * u, '#d2321f'); oval(c, (x - 1.2) * u, (y - 1.3) * u, 1.4 * u, 1.1 * u, '#ff9d86'); }
  },
  pumpkin(c, u, k, ripe) {
    for (const [x, y, a] of [[-6, 3, 2.9], [6, 3, .2], [-4, -1, -2.6], [5, -1, -.5]]) leaf(c, x * u, y * u, 17 * k * u, a, 7 * k * u, a > 0 ? '#478d3d' : '#62ab4d');
    if (!ripe) { oval(c, 0, -3 * u, 5.5 * k * u, 5 * k * u, '#79ad48'); oval(c, 9 * u, -6 * k * u, 2.8 * u, 2.6 * u, '#f7bf3a'); return; }
    for (const [x, w, f] of [[-9, 6, '#c9540f'], [9, 6, '#c9540f'], [-5, 6, '#e06c18'], [5, 6, '#e06c18'], [0, 6, '#f58a2c']]) oval(c, x * u, -7 * u, w * u, 10 * u, f);
    oval(c, -3 * u, -11 * u, 2.2 * u, 4.4 * u, '#ffb566'); line(c, '#557532', 3.4 * u, 0, -16 * u, 2.5 * u, -22 * u);
  },
  sunflower(c, u, k, ripe) {
    line(c, '#3f8436', 3.2 * u, 0, 4 * u, 0, -28 * k * u); leaf(c, 0, -6 * k * u, 14 * k * u, -.5, 4.6 * u, '#5fae4a'); leaf(c, 0, -10 * k * u, 13 * k * u, -2.6, 4.4 * u, '#4b9640');
    if (!ripe) { oval(c, 0, -29 * k * u, 5 * u, 5 * u, '#5fa040'); oval(c, 0, -30 * k * u, 2.8 * u, 2.6 * u, '#a5cc58'); return; }
    for (let i = 0; i < 12; i++) leaf(c, 0, -29 * u, 14 * u, i * .5236, 3.4 * u, i % 2 ? '#f4ab1b' : '#ffd23e'); oval(c, 0, -29 * u, 6 * u, 6 * u, '#5a3216'); oval(c, -1 * u, -30 * u, 3.4 * u, 3.2 * u, '#86502a');
  },
  cactus(c, u, k, ripe) {
    const h = -25 * k * u, d = '#2f7a58', f = '#4aa57c'; line(c, d, 11 * u, 0, u, 0, h); line(c, d, 6 * u, 0, -8 * k * u, 12 * u, -8 * k * u, 12 * u, -18 * k * u); line(c, d, 6 * u, 0, -4 * k * u, -12 * u, -4 * k * u, -12 * u, -13 * k * u);
    line(c, f, 5 * u, -1.5 * u, 0, -1.5 * u, h); line(c, f, 2.4 * u, 11.4 * u, -10 * k * u, 11.4 * u, -18 * k * u); line(c, f, 2.4 * u, -12.6 * u, -6 * k * u, -12.6 * u, -13 * k * u); line(c, '#8fd4b0', 1 * u, -1.5 * u, -2 * u, -1.5 * u, h);
    if (ripe) { for (let i = 0; i < 6; i++) leaf(c, 0, -31 * u, 8 * u, -.2 - i * .55, 2.6 * u, i % 2 ? '#e84d8a' : '#ff86b3'); oval(c, 0, -31 * u, 2.2 * u, 2 * u, '#ffe27a'); oval(c, 12 * u, -22 * u, 3 * u, 2.6 * u, '#f0679a'); }
  },
};
function plant(c, p, x, y, k) {
  const ripe = p.growth === 100, baby = p.growth < 25, step = Math.round(p.growth / 12);
  stamp(c, baby ? 'baby' : ripe ? `${p.crop}!` : `${p.crop}${step}`, [-26, -46, 26, 16], (s, u) => {
    oval(s, 0, 4 * u, (baby ? 7 : 17) * u, (baby ? 3 : 6) * u, 'rgba(30,18,8,.24)');
    if (baby) { line(s, '#6da84a', 2.4 * u, 0, 3 * u, 0, -5 * u); leaf(s, 0, -4 * u, 10 * u, -.6, 3.2 * u, '#93cf66'); leaf(s, 0, -4 * u, 10 * u, -2.5, 3.2 * u, '#7fbd55'); } else PLANT[p.crop](s, u, ripe ? 1 : .42 + step * .06, ripe);
  }, x, y, k);
}
function tile(c, soil, x, y) {
  stamp(c, 'soil' + soil, [-31, -17, 31, 24], (s, u) => {
    const [f, dark, lit, edge] = SOIL[soil], w = 28.4 * u, h = 14.2 * u, d = 5 * u;
    face(s, edge, -w, 0, 0, h, w, 0, w, d * .8, 0, h + d * .8, -w, d * .8); face(s, f, 0, -h, w, 0, 0, h, -w, 0);
    for (const t of [-.6, -.2, .2, .6]) { line(s, dark, 2.6 * u, (-.5 + t / 2) * w * .86, (.5 + t / 2) * h * .86, (.5 + t / 2) * w * .86, (-.5 + t / 2) * h * .86); }
    line(s, lit, 1.3 * u, -w + 2 * u, -.4 * u, 0, -h + .7 * u, w - 2 * u, -.4 * u);
  }, x, y);
}

// ------------------------------------------------------------ the land around the tiles
function tree(c, x, y, k, snow) {
  stamp(c, `tree${snow}`, [-24, -62, 24, 10], (s, u) => {
    oval(s, 0, 2 * u, 17 * u, 6 * u, 'rgba(20,40,16,.28)'); line(s, '#6f4a2f', 6 * u, 0, 0, 0, -18 * u);
    for (const [a, b, r, f] of [[-9, -22, 12, '#3d7f3a'], [9, -23, 12, '#347235'], [0, -36, 15, '#4a9443'], [-5, -41, 8, '#73b95a']]) oval(s, a * u, b * u, r * u, r * .94 * u, snow && b < -30 ? '#f4f9fc' : f);
  }, x, y, k);
}
function pine(c, x, y, k, snow) {
  stamp(c, `pine${snow}`, [-20, -66, 20, 10], (s, u) => {
    oval(s, 0, 2 * u, 14 * u, 5 * u, 'rgba(20,40,16,.28)'); line(s, '#6f4a2f', 5 * u, 0, 1 * u, 0, -10 * u);
    for (const [b, w, h] of [[-8, 17, 24], [-22, 14, 22], [-36, 10, 22]]) { face(s, '#2f6d45', -w * u, b * u, 0, (b - h) * u, w * u, b * u); face(s, snow ? '#f4f9fc' : '#4b9560', -w * u, b * u, 0, (b - h) * u, -w * .15 * u, b * u); }
  }, x, y, k);
}
function barn(c, snow) {   // its corner stands on the back corner of the field
  const p = (x, y, z) => { const [a, b] = at(x, y); return [a, b - z * TW]; }, x0 = -1.12, x1 = -.1, y0 = -1.12, y1 = -.42, m = (y0 + y1) / 2, w = .36, r = .68, o = .07;
  const [sx, sy] = at(-.35, -.55); oval(c, sx, sy, TW * .8, TW * .3, 'rgba(20,40,16,.22)');
  face(c, '#c2402f', ...p(x0, y1, 0), ...p(x1, y1, 0), ...p(x1, y1, w), ...p(x0, y1, w));
  face(c, '#9c2f24', ...p(x1, y1, 0), ...p(x1, y0, 0), ...p(x1, y0, w), ...p(x1, m, r), ...p(x1, y1, w));
  face(c, '#f7ead2', ...p(x1, y1 - .2, 0), ...p(x1, y0 + .2, 0), ...p(x1, y0 + .2, .27), ...p(x1, y1 - .2, .27)); face(c, '#6d2018', ...p(x1, y1 - .25, 0), ...p(x1, y0 + .25, 0), ...p(x1, y0 + .25, .23), ...p(x1, y1 - .25, .23));
  for (const a of [.25, .6]) face(c, '#f7ead2', ...p(x0 + a, y1, .1), ...p(x0 + a + .18, y1, .1), ...p(x0 + a + .18, y1, .26), ...p(x0 + a, y1, .26));
  face(c, snow ? '#f6fafc' : '#5e6b74', ...p(x0 - o, y1 + o, w - .05), ...p(x1 + o, y1 + o, w - .05), ...p(x1 + o, m, r + .03), ...p(x0 - o, m, r + .03)); line(c, snow ? '#fff' : '#87959e', Math.max(1, TW * .035), ...p(x0 - o, m, r + .03), ...p(x1 + o, m, r + .03));
}
function island(c) {
  const snow = sky() === 'snow', u = TW / 60, lo = -BACK, hx = 11 + FRONT, hy = 9 + FRONT, [ax, ay] = at(lo, lo), [bx, by] = at(hx, lo), [ex, ey] = at(hx, hy), [fx, fy] = at(lo, hy), d = 24 * u;
  c.save(); c.translate(ex, ey + 16 * u); c.scale(1, .25); const sh = c.createRadialGradient(0, -8 * TW, TW, 0, -8 * TW, TW * 8); sh.addColorStop(0, 'rgba(24,44,30,.4)'); sh.addColorStop(1, 'rgba(24,44,30,0)'); c.fillStyle = sh; c.fillRect(-9 * TW, -18 * TW, 18 * TW, 24 * TW); c.restore();
  // The earth under the grass, with an uneven bottom edge
  const cliff = (f, x0, y0, x1, y1, deep, seed) => { const n = 14, q = []; for (let i = n; i >= 0; i--) q.push(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n + deep * (i && i < n ? .8 + luck(i + seed) * .32 : 1)); face(c, f, x0, y0, x1, y1, ...q); };
  cliff('#6b452e', fx, fy, ex, ey, d, 3); cliff('#523322', ex, ey, bx, by, d, 40); cliff('#85593c', fx, fy, ex, ey, d * .58, 11); cliff('#684229', ex, ey, bx, by, d * .58, 60);
  for (let i = 0; i < 16; i++) { const t = .04 + luck(i + 5) * .92, r = i % 2, x = r ? ex + (bx - ex) * t : fx + (ex - fx) * t, y = (r ? ey + (by - ey) * t : fy + (ey - fy) * t) + d * (.5 + luck(i + 80) * .3); oval(c, x, y, (2 + luck(i) * 2.4) * u, (1.4 + luck(i + 9) * 1.4) * u, r ? '#7d6a5b' : '#a08b78'); }
  const grass = snow ? ['#eef4f7', '#d6e2ea', '#bfd0db'] : ['#8fca5f', '#6fac47', '#588f39'];
  cliff(grass[1], fx, fy, ex, ey, d * .3, 21); cliff(grass[2], ex, ey, bx, by, d * .3, 90);
  const gr = c.createLinearGradient(ax, ay, ex, ey); gr.addColorStop(0, snow ? '#fbfdfe' : '#a4d86f'); gr.addColorStop(1, grass[0]); face(c, gr, ax, ay, bx, by, ex, ey, fx, fy);
  // a worn path round the tiles, tufts and flowers
  const [p0, p1, p2, p3] = [at(-.62, -.62), at(11.62 - .1, -.62), at(11.52, 9.52), at(-.62, 9.52)]; face(c, snow ? '#dfe8ee' : '#7fba52', ...p0, ...p1, ...p2, ...p3);
  for (let i = 0; i < 46; i++) { const side = i % 4, t = luck(i + 200), j = luck(i + 300) * .4, [x, y] = side === 0 ? at(t * 12.4 - .9, -1.1 + j) : side === 1 ? at(-1.1 + j, t * 10.4 - .9) : side === 2 ? at(11.56, t * 10 - .4) : at(t * 12 - .4, 9.56); if (i % 3 || snow) { for (const s of [-2, 0, 2]) line(c, snow ? '#c5d5df' : '#5d9a3b', 1.2 * u, x + s * .5 * u, y, x + s * 1.2 * u, y - (4 + (s ? 0 : 2)) * u); } else { line(c, '#5d9a3b', 1.1 * u, x, y, x, y - 4 * u); oval(c, x, y - 5 * u, 2.1 * u, 1.9 * u, ['#fff', '#ffd23e', '#ff9ec0'][i % 9 / 3 | 0]); } }
  // fence, barn and trees along the back
  const post = (x, y) => { const [a, b] = at(x, y); line(c, snow ? '#8c7a6a' : '#b98a57', 3.2 * u, a, b, a, b - 12 * u); }, rail = (x0, y0, x1, y1) => { const [a, b] = at(x0, y0), [e, f] = at(x1, y1); for (const h of [5, 10]) line(c, snow ? '#a59383' : '#d9b27c', 2.2 * u, a, b - h * u, e, f - h * u); };
  rail(.5, -1.12, 11.4, -1.12); for (let x = .5; x <= 11.5; x += .99) post(x, -1.12); rail(-1.12, .3, -1.12, 9.4); for (let y = .3; y <= 9.5; y += .91) post(-1.12, y);
  barn(c, snow); const put = (f, x, y, k) => { const [a, b] = at(x, y); f(c, a, b, k, snow); };
  put(pine, 1.05, -.95, .62); put(tree, 1.75, -.9, .6); put(tree, -.95, 1, .62); put(pine, -.95, 1.7, .66); put(tree, 6.4, -.92, .52); put(pine, 10.6, -.92, .66); put(tree, 11.2, -.85, .6); put(tree, -.92, 5.2, .52); put(pine, -.95, 8.3, .62); put(tree, -.88, 9.05, .62);
}

function ringed(c, x, y, w, f, k, u, fill) { dia(c, x, y, w); if (fill) { c.fillStyle = fill; c.fill(); } c.lineJoin = 'round'; c.lineWidth = k * u; c.strokeStyle = f; c.stroke(); }
function paintField(now) {
  if (still.width !== cv.width || still.height !== cv.height) { still.width = cv.width; still.height = cv.height; }
  const c = still.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  if (!farm) return; const u = TW / 60, key = 'island' + sky(); let land = stamps.get(key);
  if (!land) { land = document.createElement('canvas'); land.width = cv.width; land.height = cv.height; const s = land.getContext('2d'); s.setTransform(dpr, 0, 0, dpr, 0, 0); island(s); stamps.set(key, land); }
  c.drawImage(land, 0, 0, W, H);
  let moving = false; const aim = scene === 'field' && goal && !Object.keys(marks).length ? goal : null;
  for (const p of farm.plots) {
    const [x, y0] = at(p.x, p.y), m = marks[p.plot_id], wet = p.water === null ? 0 : p.water / 100, out = spot && !spot.has(p.plot_id), y = spot && !out ? y0 - 5 * u : y0;
    tile(c, p.soil, x, y); dia(c, x, y, 56.8 * u); c.fillStyle = `rgba(16,30,56,${(wet * .3).toFixed(2)})`; c.fill();   // wetter soil is darker
    if (out) { dia(c, x, y, 57 * u); c.fillStyle = 'rgba(16,24,30,.6)'; c.fill(); }
    if (aim && aim.has(p.plot_id)) ringed(c, x, y, 45 * u, '#ffd23e', 3, u, 'rgba(255,205,50,.16)');
    if (spot && !out) ringed(c, x, y, 54 * u, '#fff', 2.6, u);
    if (m) { c.setLineDash(m.kind === 'missed' ? [6 * u, 4.5 * u] : []); ringed(c, x, y, 50 * u, m.kind === 'good' ? '#d9f7b0' : m.kind === 'bad' ? '#ff4b36' : '#fff', 3, u, m.kind === 'good' ? 'rgba(120,205,80,.5)' : m.kind === 'bad' ? 'rgba(200,30,20,.5)' : 'rgba(10,20,30,.35)'); c.setLineDash([]); }
    if (m && m.kind === 'good') {
      const t = Math.min(1, (now - m.t) / 420); for (const s of [-10, 0, 10]) for (const r of [-3, 3]) line(c, '#d9b36c', 2 * u, x + (s + r) * u, y + r * u, x + (s + r) * u, y + (r - 5) * u);
      if (t < 1) { moving = true; c.globalAlpha = 1 - t * t; plant(c, p, x, y - 30 * u * ease(t), 1 + .3 * t); c.globalAlpha = 1; }
    } else { if (out) c.globalAlpha = .35; plant(c, p, x, y); c.globalAlpha = 1; }
    if (p.water === null) { line(c, '#e9edf0', 2.2 * u, x + 18 * u, y + 1 * u, x + 18 * u, y - 11 * u); oval(c, x + 18 * u, y - 13 * u, 3.6 * u, 3.6 * u, '#fff'); oval(c, x + 18 * u, y - 13 * u, 2.5 * u, 2.5 * u, '#e0402b'); }
    if (m && m.kind === 'bad') for (const [f, w] of [['#fff', 7], ['#e0301e', 4]]) for (const s of [1, -1]) line(c, f, w * u, x - 8 * u, y - 8 * u * s - 8 * u, x + 8 * u, y + 8 * u * s - 8 * u);
  }
  if (TINT[sky()]) { c.globalCompositeOperation = 'source-atop'; c.fillStyle = TINT[sky()]; c.fillRect(0, 0, W, H); c.globalCompositeOperation = 'source-over'; }
  dirty = moving;
}
function hat(c, kind, u) {
  c.save(); c.translate(0, -8 * u);
  if (kind === 'straw') { oval(c, 0, 0, 13 * u, 3.6 * u, '#dcb35c'); oval(c, 0, -3 * u, 7 * u, 5 * u, '#e9c677'); line(c, '#b5402c', 2 * u, -6.6 * u, -1.6 * u, 6.6 * u, -1.6 * u); }
  else if (kind === 'crown') { c.fillStyle = '#f0b92d'; c.beginPath(); [[-8, 1], [-9, -9], [-4, -4], [0, -11], [4, -4], [9, -9], [8, 1]].forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x * u, y * u)); c.closePath(); c.fill(); oval(c, 0, -2 * u, 1.8 * u, 1.8 * u, '#c23a5a'); }
  else { const col = { cone: '#ee6a22', party: '#d64c8a', wizard: '#4b3f94' }[kind], h = kind === 'wizard' ? 22 : 16; oval(c, 0, 1 * u, (kind === 'party' ? 7 : 11) * u, 3 * u, col); c.fillStyle = col; c.beginPath(); c.moveTo(-7 * u, u); c.lineTo(kind === 'wizard' ? 4 * u : 0, -h * u); c.lineTo(7 * u, u); c.fill(); if (kind === 'cone') { line(c, '#fff', 2.6 * u, -4 * u, -5 * u, 4 * u, -5 * u); } if (kind === 'party') oval(c, 0, -h * u, 2.8 * u, 2.8 * u, '#ffe27a'); if (kind === 'wizard') { oval(c, -1 * u, -6 * u, 1.6 * u, 1.6 * u, '#ffe27a'); oval(c, 2 * u, -12 * u, 1.2 * u, 1.2 * u, '#ffe27a'); } }
  c.restore();
}
function drawDrone(c, x, y, u, now, wear, small) {
  const spin = Math.abs(Math.sin(now / 28));
  const arm = (dx, dy) => { line(c, '#39424a', 3.4 * u, x, y, x + dx * u, y + dy * u); oval(c, x + dx * u, y + (dy - 1) * u, 3.2 * u, 2.8 * u, '#2a3138'); oval(c, x + dx * u, y + (dy - 4) * u, 11.5 * u, 3.6 * u, 'rgba(240,248,252,.42)'); oval(c, x + dx * u, y + (dy - 4) * u, (4 + 7 * spin) * u, 1.7 * u, 'rgba(255,255,255,.9)'); };
  arm(-19, -6); arm(19, -6);
  line(c, '#39424a', 1.8 * u, x - 7 * u, y + 5 * u, x - 10 * u, y + 13 * u); line(c, '#39424a', 1.8 * u, x + 7 * u, y + 5 * u, x + 10 * u, y + 13 * u);
  arm(-23, 5); arm(23, 5);
  oval(c, x, y + 2.4 * u, 14.5 * u, 9.6 * u, '#28313a'); oval(c, x, y, 14.5 * u, 9.6 * u, wear.paint || '#f7f4ec'); oval(c, x - 3.5 * u, y - 4 * u, 7.5 * u, 3 * u, 'rgba(255,255,255,.5)', -.2);
  oval(c, x, y + 2.8 * u, 7.6 * u, 5.4 * u, '#16202a'); oval(c, x, y + 2.8 * u, 4.6 * u, 3.8 * u, '#2bbfae'); oval(c, x + .4 * u, y + 3 * u, 2.2 * u, 2 * u, '#0c1a20'); oval(c, x - 1.6 * u, y + 1.4 * u, 1.5 * u, 1.2 * u, '#eafffb');
  if (wear.hat && !small) { c.save(); c.translate(x, y); hat(c, wear.hat, u); c.restore(); }
}
function icon(crop) { if (!PLANT[crop]) return null; if (icon[crop]) return icon[crop]; const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = c.height = 96; x.translate(48, 78); PLANT[crop](x, 2.05, 1, true); return (icon[crop] = c.toDataURL()); }

function paintBars(now) {
  const n = bars.rows.length, max = Math.max(...bars.rows.flatMap(b => [Math.abs(b.v || 0), Math.abs(b.goal || 0)]), 1e-9), slot = Math.min(92, (W - (W < 560 ? 20 : 48)) / n), bw = Math.min(46, slot * .62), base = H - 46 - FOOT, top = H < 230 ? 26 : 96, x0 = W / 2 - slot * n / 2;
  const dark = document.body.classList.contains('dark-sky'), ink = dark ? '#f3eee2' : '#14221c', dp = bars.rows.some(b => b.v !== undefined) ? bw * .24 : 0, mono = getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace', snow = sky() === 'snow';
  const land = g.createLinearGradient(0, base - 20, 0, H); land.addColorStop(0, snow ? '#f4f8fa' : '#9ad46a'); land.addColorStop(1, snow ? '#cfdde6' : '#68a744'); g.fillStyle = land; g.fillRect(0, base - dp * 1.4, W, H); g.font = `600 ${Math.max(10, Math.min(13, slot / 5.2))}px ${mono}`; g.textAlign = 'center';
  bars.rows.forEach((b, i) => {
    const x = x0 + slot * (i + .5) - dp / 2, has = b.v !== undefined, t = !has ? 0 : calm ? 1 : ease(Math.max(0, Math.min(1, (now - bars.t - i * 45) / 620))), h = (base - top) * Math.abs(b.v || 0) / max * t, y = base - h;
    if (has) {
      oval(g, x + dp, base, bw * .72, bw * .16, 'rgba(20,40,16,.25)'); face(g, '#bd7d17', x + bw / 2, y, x + bw / 2 + dp, y - dp * .6, x + bw / 2 + dp, base - dp * .6, x + bw / 2, base); face(g, '#ffe79a', x - bw / 2, y, x - bw / 2 + dp, y - dp * .6, x + bw / 2 + dp, y - dp * .6, x + bw / 2, y);
      const f = g.createLinearGradient(0, y, 0, base); f.addColorStop(0, '#f8c946'); f.addColorStop(1, '#e09f25'); g.fillStyle = f; g.fillRect(x - bw / 2, y, bw, h);
    }
    let gy = null; if (b.goal !== undefined) { const gh = (base - top) * Math.abs(b.goal) / max; gy = base - gh; g.strokeStyle = ink; g.lineWidth = 1.6; g.setLineDash([5, 4]); g.strokeRect(x - bw / 2 - 2.5, gy - 2, bw + 5, gh + 2); g.setLineDash([]); }
    if (has ? t > .7 : gy !== null) { g.fillStyle = ink; g.fillText(short(has ? b.v : b.goal), x + dp / 2, Math.min(has ? y - dp : 1e9, gy === null ? 1e9 : gy - 2) - 5); }
    g.fillStyle = snow ? '#14221c' : '#10200f'; const im = pics[b.k]; if (im && slot > 34) g.drawImage(im, x + dp / 2 - 12, base - 1, 24, 24);
    let s = String(b.k); while (s.length > 2 && g.measureText(s).width > slot - 3) s = s.slice(0, -1); g.fillText(s, x + dp / 2, base + (im && slot > 34 ? 37 : 17));
  });
}
const pics = {}; for (const k of Object.keys(PLANT)) { const im = new Image(); im.src = icon(k); pics[k] = im; }
const short = v => Math.abs(v) >= 1e4 ? Math.round(v / 100) / 10 + 'k' : String(+(+v).toPrecision(4));

// Sky, sun and hills only change with the size or the weather, so they're painted once.
function backdrop() {
  const key = [sky(), W, H, dpr].join(); if (key === backKey) return back; backKey = key; back = back || document.createElement('canvas'); back.width = cv.width; back.height = cv.height;
  const c = back.getContext('2d'), k = sky(), [a, b] = SKY[k], gr = c.createLinearGradient(0, 0, 0, H * .75); c.setTransform(dpr, 0, 0, dpr, 0, 0); gr.addColorStop(0, a); gr.addColorStop(1, b); c.fillStyle = gr; c.fillRect(0, 0, W, H);
  const sx = W * .8, sy = H * (k === 'dusk' ? .42 : .3), r = Math.min(W, H) * .075, glow = c.createRadialGradient(sx, sy, r * .5, sx, sy, r * 6), light = { day: '255,250,214', dusk: '255,214,150', night: '200,216,255', snow: '255,255,255' }[k];
  glow.addColorStop(0, `rgba(${light},.75)`); glow.addColorStop(1, `rgba(${light},0)`); c.fillStyle = glow; c.fillRect(0, 0, W, H); if (k !== 'snow') oval(c, sx, sy, r, r, { day: '#fff6cf', dusk: '#ffe0ac', night: '#eef2ff' }[k]);
  if (k === 'night') { for (const [p, q, s] of [[-.3, -.2, .2], [.3, .25, .26], [.1, -.45, .13]]) oval(c, sx + r * p, sy + r * q, r * s, r * s, '#d0d8f2'); for (let i = 0; i < 70; i++) oval(c, luck(i) * W, luck(i + 500) * H * .55, .6 + luck(i + 40), .6 + luck(i + 40), `rgba(255,255,240,${.35 + luck(i + 70) * .6})`); }
  HILLS[k].forEach((f, i) => { const y = H * (.5 + i * .13), m = H * .05, q = W < 560 ? 90 : 170; c.fillStyle = f; c.beginPath(); c.moveTo(0, H); for (let x = 0; x <= W + 8; x += 8) c.lineTo(x, y + Math.sin(x / (q - i * 18) + i * 2.1) * m + Math.sin(x / (q * .37) + i) * m * .3); c.lineTo(W, H); c.fill(); });
  return back;
}
function cloud(x, y, k, a) { g.globalAlpha = a; for (const [dx, dy, r] of [[-22, 3, 13], [-7, -5, 17], [12, -2, 15], [27, 4, 11]]) oval(g, x + dx * k, y + dy * k, r * k, r * .72 * k, '#fff'); g.globalAlpha = 1; }

function frame(now) {
  requestAnimationFrame(frame); if (document.hidden || !W || (!flight && !bits.length && !dirty && now - (frame.last || 0) < 32)) return; frame.last = now;
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(backdrop(), 0, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const k = sky(), u = TW / 60, wear = S ? S.wear : {}, bob = calm ? 0 : Math.sin(now / 420) * 3 * u; let dx, dy;
  if (k !== 'night') for (let i = 0; i < 4; i++) { const s = (.55 + luck(i + 3) * .6) * Math.min(1.1, W / 620), span = W + 140 * s; cloud(((luck(i + 11) * span + (calm ? 0 : now / (130 + i * 45))) % span) - 70 * s, H * (.12 + i * .075), s, k === 'dusk' ? .28 : .72); }
  if (scene === 'bars') { paintBars(now); dx = W / 2 + Math.sin(now / 1500) * W * .16 * (calm ? 0 : 1); dy = 58 + bob; }
  else {
    if (flight) step(now);
    if (dirty) paintField(now);
    if (scene === 'boards') g.globalAlpha = .45; g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(still, 0, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1;
    // a glint runs across the tiles you're aiming for
    if (!calm && scene === 'field' && goal && !spot && farm && !Object.keys(marks).length) for (const p of farm.plots) if (goal.has(p.plot_id)) { const v = Math.sin((p.x + p.y) * .42 - now / 520); if (v > .45) { const [x, y] = at(p.x, p.y); dia(g, x, y, TW * .75); g.fillStyle = `rgba(255,236,150,${((v - .45) * .55).toFixed(2)})`; g.fill(); } }
    const [sx, sy] = at(drone.x, drone.y), big = Math.max(u, .62); oval(g, sx, sy, 17 * big, 7.5 * big, 'rgba(0,0,0,.28)'); dx = sx; dy = sy - 50 * big + bob;
    if (flight) { const gr = g.createLinearGradient(0, dy, 0, sy); gr.addColorStop(0, 'rgba(160,255,240,.55)'); gr.addColorStop(1, 'rgba(160,255,240,.1)'); g.fillStyle = gr; g.beginPath(); g.moveTo(dx - 5 * big, dy + 5 * big); g.lineTo(dx + 5 * big, dy + 5 * big); g.lineTo(sx + 26 * u, sy); g.lineTo(sx, sy + 13 * u); g.lineTo(sx - 26 * u, sy); g.fill(); }
    if (S && scene === 'field') { const crew = S.worlds.filter(w => w.levels[w.levels.length - 1].stars).length; for (let i = 0; i < crew; i++) { const t = calm ? i * .7 : now / 5200 + i * .7854, [hx, hy] = at(5.5 + Math.cos(t) * 7.4, 4.5 + Math.sin(t) * 6.4); drawDrone(g, hx, hy - 30 * u, u * .5, now + i * 40, { paint: ['#e8b21e', '#d9482b', '#3f7fc4', '#7a9a4a'][i % 4] }, true); } }
  }
  if (scene !== 'boards') { drone.tilt += ((flight ? flight.lean || 0 : 0) - drone.tilt) * .2; g.save(); g.translate(dx, dy); g.rotate(drone.tilt); drawDrone(g, 0, 0, Math.max(u, .62) * 1.1, now, wear); g.restore(); }
  if (k === 'snow' && !calm) for (let i = 0; i < 46; i++) oval(g, (i * 71 + Math.sin(now / 1400 + i) * 14) % W, (i * 43 + now / 38) % H, 1.8, 1.8, 'rgba(255,255,255,.95)');
  bits = bits.filter(p => now - p.t < 1100); for (const p of bits) { const t = (now - p.t) / 1100; g.save(); g.globalAlpha = 1 - t * t; g.translate(p.x + p.vx * t, p.y + p.vy * t + 130 * t * t); g.rotate(p.r + t * 9 * (p.r - 3)); g.fillStyle = p.f; g.fillRect(-4, -2.5, 8, 5); g.restore(); }
}
function step(now) {
  const f = flight, e = Math.max(0, (now - f.t) / f.per), i = Math.floor(e);
  while (f.done < Math.min(i + 1, f.stops.length) && (e - f.done >= .55 || f.done < i)) { const s = f.stops[f.done++]; marks[s.id] = { kind: s.kind, t: now }; dirty = true; Sound.play(s.kind === 'bad' ? 'wrong' : 'harvest', f.done / f.stops.length); }
  if (i >= f.stops.length) { for (const id of f.missing) marks[id] = { kind: 'missed', t: now }; dirty = true; flight = null; if (f.ok) cheer(); const then = landed; landed = null; if (then) then(); return; }
  const to = f.stops[i], from = i ? f.stops[i - 1] : f.from, t = Math.min(1, (e - i) / .55), k = t * t * (3 - 2 * t); f.lean = Math.max(-.3, Math.min(.3, ((to.x - from.x) - (to.y - from.y)) * .06)); drone.x = from.x + (to.x - from.x) * k; drone.y = from.y + (to.y - from.y) * k;
}
function cheer() { if (calm) return; for (let i = 0; i < 70; i++) { const a = Math.random() * 6.28, v = 70 + Math.random() * 190; bits.push({ x: W / 2, y: H * .4, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 50, r: Math.random() * 6, f: ['#fbc92f', '#ef7d2d', '#5fa052', '#dd3f2c', '#fff3c4'][i % 5], t: performance.now() }); } }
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
