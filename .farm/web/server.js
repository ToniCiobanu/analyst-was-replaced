'use strict';
// The game in a browser, with no VS Code. Run it with:  .farm/bin/node .farm/web/server.js
// It runs whatever code you type, so it only listens on this machine and asks for the key in .farm/web/key.
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { Game } = require('../extension/engine.js');
const WEB = __dirname, FOLDER = process.env.FARM_FOLDER || path.join(WEB, '..', '..'), HOME = path.join(WEB, '..', 'extension'), PORT = +process.env.FARM_PORT || 8790;

const keyFile = path.join(WEB, 'key');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(18).toString('base64url') + '\n', { mode: 0o600 });
const KEY = fs.readFileSync(keyFile, 'utf8').trim(), hash = s => crypto.createHash('sha256').update(String(s)).digest();
const isKey = s => !!KEY && crypto.timingSafeEqual(hash(s || ''), hash(KEY));
const signedIn = req => isKey((String(req.headers.cookie || '').match(/(?:^|;\s*)farm_key=([^;]+)/) || [])[1]);

const game = new Game(FOLDER, HOME); let tables = null;
const SANDBOX = {
  sql: ['play.sql', '-- Sandbox: run anything. Save to fly. Nothing here is scored.\n-- Return plot_id and the drone will visit those tiles.\n\nSELECT *\nFROM harvests\nLIMIT 20;\n'],
  r: ['play.R', '# Sandbox: run anything. Save to fly. Nothing here is scored.\nlibrary(tidyverse)\n\norders |>\n  count(channel)\n'],
  py: ['play.py', '# Sandbox: run anything. Save to fly. Nothing here is scored.\nfrom farm import orders\n\norders.head()\n'],
};

// ------------------------------------------------------------ one open browser tab
const tabs = new Map();
class Tab {
  constructor() { this.out = null; this.busy = false; this.again = null; this.last = this.replay = null; this.beat = 0; this.seq = 0; this.text = ''; this.at = null; }
  post(m) { if (this.out) this.out.write(`data: ${JSON.stringify(m)}\n\n`); }
  refresh() { this.post({ type: 'state', state: game.view() }); }
  // A tab names a level or a sandbox, never a path.
  where(at) {
    if (at && at.level) { const l = game.level(at.level); return l ? { at: { level: l.id }, level: l, lang: l.lang, file: path.join(FOLDER, l.file) } : null; }
    if (at && Object.hasOwn(SANDBOX, at.sandbox)) return { at: { sandbox: at.sandbox }, level: null, lang: at.sandbox, file: path.join(FOLDER, 'sandbox', SANDBOX[at.sandbox][0]) };
    return null;
  }
  show(at) { const w = this.where(at); this.at = w.at; this.text = fs.readFileSync(w.file, 'utf8').replace(/\r\n/g, '\n'); this.post({ type: 'editor', at: w.at, lang: w.lang, name: path.basename(w.file), text: this.text }); }
  async lesson() {
    const l = game.level(game.save.current);
    try { this.post({ type: 'lesson', id: l.id, ...await game.runner.lesson(l) }); } catch (e) { this.post({ type: 'lesson', id: l.id, shows: [], goal: null, pic: null, facts: null }); }
    if (this.at && this.at.level === l.id) this.pulse(true);
  }
  enter() { this.last = this.replay = null; this.refresh(); this.post({ type: 'level' }); this.lesson(); }
  open(id) { if (!game.open(id)) return; this.show({ level: id }); this.enter(); }
  sandbox(lang) {
    const w = this.where({ sandbox: lang }); if (!w) return;
    if (!fs.existsSync(w.file)) { fs.mkdirSync(path.dirname(w.file), { recursive: true }); fs.writeFileSync(w.file, SANDBOX[lang][1]); }
    this.show(w.at);
  }
  // Your typing goes to the level's file as you go, so nothing is lost when the tab closes.
  keep(m) {
    const w = this.where(m.at); if (!w || typeof m.text !== 'string') return null;
    if (w.level && !game.isOpen(w.level)) { this.post({ type: 'say', text: `${w.level.title} is still locked. Solve the level before it first.` }); return null; }
    this.at = w.at; this.text = m.text; this.seq = m.seq || 0;
    let old = null; try { old = fs.readFileSync(w.file, 'utf8'); } catch (e) { fs.mkdirSync(path.dirname(w.file), { recursive: true }); }
    if (old !== m.text) fs.writeFileSync(w.file, m.text);
    if (w.level && game.save.current !== w.level.id) { game.open(w.level.id); this.enter(); }
    return w;
  }
  async pulse(keep) {
    const w = this.where(this.at), l = w && w.level, n = ++this.beat, text = this.text, seq = this.seq;
    if (!l || l.lang !== 'sql' || l.write || l.id !== game.save.current) return;
    const p = await game.runner.pulse(text, l).catch(() => null); if (n !== this.beat) return;
    const by = new Map(); for (const s of (p ? p.steps : [])) if (s.at && s.n !== null) by.set(text.slice(0, s.at[1]).split('\n').length, s.n);
    this.post({ type: 'pulse', id: l.id, pulse: p, keep: !!keep, counts: [...by], seq });
  }
  async fly(w, code) {
    if (this.busy) { this.again = [w, code]; return; }
    this.busy = true; this.beat++; const level = w.level; this.post({ type: 'flying' });
    let r;
    try { r = level ? await game.fly(level.id, code) : await game.runner.check(null, w.lang, code); }
    catch (e) { r = { ok: false, phase: 'error', message: `The farm hit a problem: ${e.message}`, raw: e.stack, extra: [], missing: [], warnings: [] }; }
    this.busy = false;
    if (r.png) { try { r.image = 'data:image/png;base64,' + fs.readFileSync(r.png).toString('base64'); fs.rmSync(r.png, { force: true }); } catch (e) { /* no picture */ } delete r.png; }
    r.sandbox = !level; if (level && r.ok && level.debrief) r.debrief = level.debrief;
    this.last = r; this.replay = null; this.refresh(); this.post({ type: 'result', result: r });
    if (r.phase !== 'error') this.tell(r, level, w.lang, code);
    if (this.again) { const [w2, c2] = this.again; this.again = null; if (w2.file !== w.file || c2 !== code) this.fly(w2, c2); }
  }
  async tell(r, level, lang, code) {
    try {
      const frames = await game.runner.story(lang, code, { write: level && level.write, demo: level && level.probe && lang === 'py' ? level.probe.split('\n')[0] : null });
      const lead = (code.match(/^(?:[ \t]*(?:(?:--|#).*)?\n)+/) || [''])[0].length; for (const f of frames) if (f.at) f.at = f.at.map(x => Math.max(0, x - lead));
      if (this.last === r) { this.replay = { lang, code: code.slice(lead), frames }; this.post({ type: 'replay', replay: this.replay }); }
    } catch (e) { if (this.last === r) this.post({ type: 'replay', replay: { failed: true } }); }
  }
  async ready(first) {
    if (first) { game.pull(); let id = game.save.current; if (!game.open(id)) { id = '1.01'; game.open(id); } this.show({ level: id }); }
    try { tables = tables || await game.farmTables(); this.post({ type: 'farm', ...tables }); } catch (e) { this.post({ type: 'broken', message: e.message }); return; }
    this.refresh(); await this.lesson();
    if (this.last) { this.post({ type: 'result', result: this.last, quiet: true }); if (this.replay) this.post({ type: 'replay', replay: this.replay }); }
    if (!game.runner.r && game.levels.some(l => l.lang === 'r' && game.isOpen(l))) game.runner.startR();   // so the first R level isn't slow
  }
  handle(m) {
    const id = game.save.current;
    if (m.cmd === 'ready') return this.ready(m.first);
    if (m.cmd === 'edit') { if (this.keep(m)) return this.pulse(); }
    else if (m.cmd === 'run') { const w = this.keep(m); if (w) return this.fly(w, m.text); }
    else if (m.cmd === 'open') this.open(m.id);
    else if (m.cmd === 'hint') { game.hint(id); this.refresh(); }
    else if (m.cmd === 'reveal') { game.reveal(id); this.refresh(); }
    else if (m.cmd === 'shop') { game.shop(m.id); this.refresh(); }
    else if (m.cmd === 'sound') game.sound(m.on);
    else if (m.cmd === 'weed') { if (game.weed(m.id)) { this.show({ level: m.id }); this.enter(); } }
    else if (m.cmd === 'sandbox') this.sandbox(m.lang);
    else if (m.cmd === 'reset') {
      const w = this.where(m.at); if (!w || (w.level && !game.isOpen(w.level))) return;
      fs.writeFileSync(w.file, w.level ? game.template(w.level) : SANDBOX[w.lang][1]); this.beat++; this.show(w.at); this.post({ type: 'edited' }); if (w.level) return this.pulse();
    }
  }
}

// ------------------------------------------------------------ the web part
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' }, packed = new Map();
const HEAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'self'; form-action 'self'; base-uri 'none'" };
const PAGES = { '/': 'index.html', '/frame': 'frame.html', '/app.js': 'app.js', '/touch.js': 'touch.js', '/app.css': 'app.css', '/frame.js': 'frame.js', '/theme.css': 'theme.css' };
function sendFile(req, res, file, cache) {
  let st; try { st = fs.statSync(file); if (!st.isFile()) throw 0; } catch (e) { res.writeHead(404, HEAD).end('Not found'); return; }
  const h = { ...HEAD, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache || 'no-cache', Vary: 'Accept-Encoding' };
  if (!/gzip/.test(req.headers['accept-encoding'] || '')) { res.writeHead(200, h).end(fs.readFileSync(file)); return; }
  let p = packed.get(file); if (!p || p.t !== st.mtimeMs) { p = { t: st.mtimeMs, b: zlib.gzipSync(fs.readFileSync(file)) }; packed.set(file, p); }
  res.writeHead(200, { ...h, 'Content-Encoding': 'gzip' }).end(p.b);
}
const door = wrong => `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>The Analyst Was Replaced</title><style>:root{color-scheme:light dark}*{box-sizing:border-box}body{font:16px/1.5 system-ui,sans-serif;min-height:100dvh;margin:0;padding:1rem;display:grid;place-content:center;grid-template-columns:minmax(0,24rem);background:linear-gradient(#8ccdea,#e4f4e4 60%,#a3d196 60%,#86c078)}form{background:#fafcf7;color:#21302a;border-radius:18px;padding:1.4rem;box-shadow:0 14px 40px #1b3a2433}h1{font:700 1.5rem/1.2 ui-rounded,system-ui,sans-serif;margin:0 0 1rem}input,button{font:inherit;width:100%;min-height:48px;border-radius:10px;padding:.5rem .8rem}input{margin:.3rem 0 .9rem;border:1.5px solid #bccab8;background:#fff;color:#21302a}button{border:0;font-weight:700;background:#2c7a3f;color:#fff;box-shadow:0 3px 0 #1c5029;cursor:pointer}p{margin:0 0 .8rem;color:#bf2f16}</style><form method="get" action="/"><h1>The Analyst Was Replaced</h1><label>Farm key<input name="key" type="password" autofocus autocomplete="current-password"></label>${wrong ? '<p role="alert">That key didn\'t match.</p>' : ''}<button>Play</button></form>`;

const server = http.createServer((req, res) => {
  let u; try { u = new URL(req.url, 'http://farm'); decodeURIComponent(u.pathname); } catch (e) { res.writeHead(400).end(); return; }
  const p = decodeURIComponent(u.pathname), key = u.searchParams.get('key');
  if (p === '/' && isKey(key)) { res.writeHead(302, { ...HEAD, Location: '/', 'Cache-Control': 'no-store', 'Set-Cookie': `farm_key=${KEY}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}` }).end(); return; }
  if (!signedIn(req)) { const page = p === '/'; res.writeHead(401, { ...HEAD, 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8' }).end(page ? door(key !== null) : 'Sign in first'); return; }
  const id = u.searchParams.get('tab') || '';
  if (req.method === 'POST' && p === '/do') {
    // Only this page may send commands, not some other site open in the same browser.
    let from = null; try { from = new URL(req.headers.origin).host; } catch (e) { /* none */ }
    if (from !== req.headers.host || !/^application\/json/.test(req.headers['content-type'] || '')) { res.writeHead(403).end(); return; }
    const t = tabs.get(id); if (!t) { res.writeHead(409).end(); return; }
    const parts = []; let size = 0;
    req.on('data', d => { size += d.length; if (size > 1e6) { res.writeHead(413).end(); req.destroy(); } else parts.push(d); });
    req.on('end', () => {
      if (res.writableEnded) return; let m; try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (e) { res.writeHead(400).end(); return; }
      const oops = e => { console.error(e); t.post({ type: 'say', text: `The farm hit a problem: ${e.message}` }); };
      try { Promise.resolve(t.handle(m || {})).catch(oops); } catch (e) { oops(e); }
      res.writeHead(204).end();
    });
    return;
  }
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  if (p === '/live' && /^[\w-]{8,64}$/.test(id)) {
    let t = tabs.get(id); if (!t) tabs.set(id, t = new Tab()); clearTimeout(t.gone); if (t.out) t.out.end();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }); res.write('retry: 1500\n\n'); t.out = res;
    const beat = setInterval(() => res.write(': still here\n\n'), 25000);
    res.on('close', () => { clearInterval(beat); if (t.out !== res) return; t.out = null; t.gone = setTimeout(() => { tabs.delete(id); if (!tabs.size) game.runner.killR(game.runner.r); }, 10 * 60e3); });   // R naps when nobody is playing
    return;
  }
  if (PAGES[p]) return sendFile(req, res, path.join(WEB, PAGES[p]));
  const m = p.match(/^\/(vs|media)\/((?:[\w-][\w.-]*\/)*[\w-][\w.-]*)$/);
  if (m) return sendFile(req, res, path.join(m[1] === 'vs' ? path.join(WEB, 'vs') : path.join(HOME, 'media'), m[2]), m[1] === 'vs' ? 'private, max-age=2592000' : null);
  res.writeHead(404, HEAD).end('Not found');
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is taken. The farm may already be running.` : e); game.dispose(); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`The farm is open on http://localhost:${PORT}  (key: .farm/web/key)`));
const stop = () => { game.dispose(); process.exit(0); }; process.on('SIGTERM', stop); process.on('SIGINT', stop);
