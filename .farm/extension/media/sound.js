'use strict';
// Every sound in the game, made on the spot from simple waves, so there are no audio files to load.
window.Sound = (() => {
const AC = window.AudioContext || window.webkitAudioContext, LOUD = .8;
let ctx = null, out = null, hiss = null, on = true, lastPick = 0;

function wake() {   // browsers keep audio paused until you click or type
  if (!AC || !on) return null;
  if (!ctx) {
    ctx = new AC(); out = ctx.createGain(); out.gain.value = LOUD;
    const soft = ctx.createDynamicsCompressor(); out.connect(soft); soft.connect(ctx.destination);
    hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = hiss.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return ctx.state === 'running' ? null : ctx.resume().catch(() => {});
}
const env = (t, len, vol) => { const g = ctx.createGain(); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .008); g.gain.exponentialRampToValueAtTime(.0001, t + len); g.connect(out); return g; };
function note(f, t, len, vol, type = 'triangle', to = f) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if (to !== f) o.frequency.exponentialRampToValueAtTime(to, t + len);
  o.connect(env(t, len, vol)); o.start(t); o.stop(t + len + .02);
}
function puff(t, len, vol, from, to = from) {   // filtered noise: wind, leaves, dirt
  const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(); s.buffer = hiss; b.type = 'bandpass'; b.Q.value = 1.1; b.frequency.setValueAtTime(from, t); b.frequency.exponentialRampToValueAtTime(to, t + len);
  s.connect(b); b.connect(env(t, len, vol)); s.start(t, Math.random() * .4); s.stop(t + len + .02);
}
const key = n => 261.63 * 2 ** (n / 12), SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];   // semitones above middle C, picked so any two sound fine together
const bell = (n, t, len = .5, vol = .22) => { note(key(n), t, len, vol); note(key(n) * 2, t, len * .6, vol * .35, 'sine'); };
const coin = t => { note(key(23), t, .07, .1, 'square'); note(key(28), t + .06, .22, .1, 'square'); };

const SOUNDS = {
  takeoff(t) { note(90, t, .42, .16, 'sawtooth', 260); puff(t, .45, .22, 350, 1800); },
  harvest(t, p = 0) { note(key(SCALE[Math.round(p * (SCALE.length - 1))] + 12), t, .16, .2); puff(t, .05, .12, 2600); },   // climbs as the flight goes on
  wrong(t) { note(150, t, .16, .22, 'square', 85); puff(t, .08, .2, 400); },
  match(t) { bell(16, t, .3, .13); bell(21, t + .09, .45, .13); },
  miss(t) { note(key(3), t, .2, .2, 'triangle', key(2)); note(key(-2), t + .2, .42, .2, 'triangle', key(-6)); },
  error(t) { note(130, t, .11, .13, 'square'); note(98, t + .15, .2, .13, 'square'); puff(t, .3, .1, 1400, 500); },
  landed(t) { bell(7, t, .25, .15); },
  win(t, r) {   // a rising chord, one bell per star, then the coins
    const big = r.boss || r.finale, run = big ? [0, 4, 7, 12, 7, 12, 16] : [0, 4, 7, 12]; run.forEach((n, i) => note(key(n), t + i * .09, .3, .18)); t += run.length * .09;
    if (big) for (const n of [-12, 0, 4, 7]) note(key(n), t, 1.1, .12, 'sawtooth');
    for (let i = 0; i < r.stars; i++) bell([16, 19, 24][i], t + i * .17, .6); t += r.stars * .17 + .08;
    const paid = Math.min(8, Math.ceil(r.coins / 5)); for (let i = 0; i < paid; i++) coin(t + i * .1); t += paid * .1 + .12;
    if (r.weeded) puff(t - .5, .4, .25, 3500, 900);
    if (r.opened) { puff(t, .7, .16, 300, 3000); [0, 7, 12, 19, 24].forEach((n, i) => bell(n, t + .1 + i * .11, .8, .16)); t += .75; }
    if (r.finale) [[0, 4, 7], [5, 9, 12], [7, 11, 14], [12, 16, 19, 24]].forEach((c, i) => c.forEach(n => bell(n, t + i * .34, i === 3 ? 2 : .5, .13)));
  },
  open(t) { puff(t, .16, .14, 900, 2600); note(key(12), t + .05, .12, .1); },
  hint(t) { note(key(9), t, .1, .13, 'sine'); note(key(14), t + .08, .2, .13, 'sine'); },
  reveal(t) { note(key(7), t, .5, .15, 'sine', key(-5)); },
  buy(t) { puff(t, .06, .2, 3000); coin(t + .05); coin(t + .18); bell(24, t + .32, .6, .14); },
  wear(t) { note(key(5), t, .07, .15, 'sine', key(12)); },
  tab(t) { note(key(17), t, .035, .07, 'sine'); },
};

function play(name, arg) {
  const wait = wake(); if (!ctx || !on) return;
  const go = () => {
    if (!on || ctx.state !== 'running') return; const t = ctx.currentTime + .01;
    if (name === 'harvest' || name === 'wrong') { if (t - lastPick < .05) return; lastPick = t; }   // a long flight visits tiles faster than ears can follow
    SOUNDS[name](t, arg);
  };
  if (!wait) return go();
  const asked = performance.now(); wait.then(() => { if (performance.now() - asked < 250) go(); });   // too late is worse than never
}
for (const e of ['pointerdown', 'keydown']) addEventListener(e, wake, true);
return { play, wake, names: Object.keys(SOUNDS), get on() { return on; }, set(v) { on = v; if (out) out.gain.value = v ? LOUD : 0; } };
})();
