'use strict';
(() => {
const $ = s => document.querySelector(s), frame = $('iframe'), tab = crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
// Touch screens get a plain text box (touch.js), everything else gets Monaco. Both answer to the same few calls.
const touch = matchMedia('(pointer: coarse)').matches, narrow = matchMedia('(max-width: 760px)');
let pad = null, at = null, lang = null, seq = 0, timer = null, loading = false, cards = [], schema = [], frameUp = false, started = false, online = false, sayTimer;
const LANG = { sql: 'sql', r: 'r', py: 'python' };

// ------------------------------------------------------------ talking to the server
let line = Promise.resolve();   // one at a time, so an edit always lands before the thing you clicked next
const send = m => (line = line.then(async () => {
  try { const r = await fetch(`/do?tab=${tab}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) }); if (r.status === 401) location.reload(); else if (!r.ok) throw 0; }
  catch (e) { say("Couldn't reach the farm. Your code is still here, so try again in a moment."); }
}));
const code = () => ({ at, text: pad.get(), seq });
const flush = () => { if (timer) { clearTimeout(timer); timer = null; send({ cmd: 'edit', ...code() }); } };
function run() { if (!at) return; if (touch) pad.blur(); clearTimeout(timer); timer = null; send({ cmd: 'run', ...code() }); }
const farm = m => frame.contentWindow.postMessage(m, location.origin);
function say(t) { const el = $('.say'); el.textContent = t; el.hidden = false; clearTimeout(sayTimer); sayTimer = setTimeout(() => { el.hidden = true; }, 5000); }

// Start once the editor, the farm and the connection are all there. After a dropped connection, just catch up.
function begin() { if (!pad || !frameUp || !online) return; send({ cmd: 'ready', first: !started }); if (started && at) send({ cmd: 'edit', ...code() }); started = true; }
addEventListener('message', e => {
  if (e.source !== frame.contentWindow || e.origin !== location.origin) return; const m = e.data;
  if (m.cmd === 'ready') { frameUp = true; begin(); } else if (m.cmd === 'tab') place(m.tab, m.weeds); else if (m.cmd === 'run') run(); else { flush(); send(m); }
});
const live = new EventSource(`/live?tab=${tab}`);
live.onopen = () => { online = true; begin(); }; live.onerror = () => { online = false; };
live.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.type === 'say') { say(m.text); return; }
  if (m.type === 'editor') { load(m); return; }
  if (m.type === 'state') cards = m.state.cards; else if (m.type === 'farm') schema = m.schema;
  else if (m.type === 'pulse') { if (m.seq === seq) pad.count(m.counts); }
  else if (m.type === 'result') { const x = m.result; pad.mark(x.phase === 'error' && !x.quiet ? x.line : 0, x.message); }
  farm(m);
};

// ------------------------------------------------------------ the editor
function load(m) {
  clearTimeout(timer); timer = null; loading = true; at = m.at; lang = m.lang; pad.set(m.text, lang); loading = false; $('.name').textContent = m.name;
  if (at.sandbox) farm({ type: 'tab', tab: 'code' });   // on a phone the Shed hides the code
}
const edited = () => { if (loading) return; seq++; farm({ type: 'edited' }); clearTimeout(timer); timer = setTimeout(flush, 300); };

// Typing here also lets the farm next door make sounds.
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { const s = frame.contentWindow.Sound; if (s) s.wake(); }, true);

function useTouch() {
  pad = TouchPad($('.editor'), $('.keys'), { onEdit: edited, onFocus: typing, words(text) {
    const low = text.toLowerCase(), used = schema.filter(t => new RegExp(`\\b${t.table}\\b`).test(low)), cols = (used.length ? used : lang === 'sql' ? [] : schema).flatMap(t => t.columns.map(c => /\W/.test(c.name) ? `"${c.name}"` : c.name));
    return [...cols, ...schema.map(t => t.table), ...cards.filter(c => c.lang === lang && c.known && /^[\w.]+$/.test(c.name)).map(c => c.name)];
  } });
  begin();
}
function useMonaco() {
const tag = document.createElement('script'); tag.src = '/vs/loader.js'; tag.onload = () => {
const dark = matchMedia('(prefers-color-scheme: dark)');
require.config({ paths: { vs: '/vs' } });
require(['vs/editor/editor.main'], () => {
  const K = monaco.languages.CompletionItemKind, esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), fence = (l, t) => '```' + l + '\n' + t + '\n```', css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), hex = n => css(n).slice(1);
  const paint = () => { monaco.editor.defineTheme('farm', { base: dark.matches ? 'vs-dark' : 'vs', inherit: true, colors: { 'editor.background': css('--vscode-input-background') }, rules: [['keyword', '--kw'], ['string', '--str'], ['string.sql', '--str'], ['number', '--num'], ['comment', '--com']].map(([token, n]) => ({ token, foreground: hex(n) })) }); monaco.editor.setTheme('farm'); }; paint();
  const ed = monaco.editor.create($('.editor'), { value: '', language: 'sql', theme: 'farm', automaticLayout: true, minimap: { enabled: false }, wordWrap: 'on', fontSize: 14, lineHeight: 22, padding: { top: 12 }, scrollBeyondLastLine: false, fixedOverflowWidgets: true, tabSize: 2 });
  const model = ed.getModel(), marks = ed.createDecorationsCollection();
  dark.addEventListener('change', paint);
  model.onDidChangeContent(() => { if (loading) return; pad.mark(0); edited(); });
  ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, run);

  for (const [mine, theirs] of Object.entries(LANG)) monaco.languages.registerHoverProvider(theirs, { provideHover(doc, pos) {
    const text = doc.getLineContent(pos.lineNumber), col = pos.column - 1; let best = null;
    for (const c of cards) {
      if (c.lang !== mine) continue; let m;
      const re = new RegExp(`(?<![\\w.])${esc(c.name).replace(/ /g, '\\s+')}(?![\\w.])`, mine === 'sql' ? 'gi' : 'g');
      while ((m = re.exec(text))) if (m.index <= col && col <= m.index + m[0].length && (!best || m[0].length > best.len)) best = { c, len: m[0].length, at: m.index };
    }
    if (best) return { range: new monaco.Range(pos.lineNumber, best.at + 1, pos.lineNumber, best.at + best.len + 1), contents: [{ value: `**${best.c.name}**  \n${best.c.what}` }, { value: fence(theirs, best.c.use) }] };
    const w = doc.getWordAtPosition(pos), t = w && schema.find(s => s.table === w.word);
    return t ? { contents: [{ value: `**${t.table}** (table)` }, { value: fence('', t.columns.map(c => `${c.name}: ${c.type}`).join('\n')) }] } : null;
  } });
  monaco.languages.registerCompletionItemProvider('sql', { provideCompletionItems(doc, pos) {
    const w = doc.getWordUntilPosition(pos), range = new monaco.Range(pos.lineNumber, w.startColumn, pos.lineNumber, w.endColumn), text = doc.getValue().toLowerCase(), seen = new Set();
    const out = schema.map(t => ({ label: t.table, insertText: t.table, kind: K.Struct, detail: 'table', documentation: t.columns.map(c => c.name).join(', '), range }));
    for (const t of schema) if (new RegExp(`\\b${t.table}\\b`).test(text)) for (const c of t.columns) if (!seen.has(c.name)) { seen.add(c.name); out.push({ label: c.name, insertText: /\W/.test(c.name) ? `"${c.name}"` : c.name, kind: K.Field, detail: `${t.table}, ${c.type}`, sortText: '0' + c.name, range }); }
    for (const c of cards) if (c.lang === 'sql' && c.known && !/ISLANDS|SELF|SUBQUERY/.test(c.name)) out.push({ label: c.name, insertText: c.name, kind: K.Keyword, detail: c.what, documentation: { value: fence('sql', c.use) }, range });
    return { suggestions: out };
  } });
  pad = {
    get: () => model.getValue(),
    set(text) {
      monaco.editor.setModelLanguage(model, LANG[lang]); model.setValue(text); model.setEOL(monaco.editor.EndOfLineSequence.LF); pad.clear();
      let n = model.getLineCount(); while (n > 1 && !model.getLineContent(n).trim()) n--;
      const p = { lineNumber: n, column: model.getLineMaxColumn(n) }; ed.setPosition(p); ed.revealPosition(p); ed.focus();
    },
    clear() { marks.clear(); pad.mark(0); },
    count(rows) { marks.set(rows.filter(([l]) => l <= model.getLineCount()).map(([l, n]) => { const c = model.getLineMaxColumn(l); return { range: new monaco.Range(l, c, l, c), options: { showIfCollapsed: true, after: { content: `${n.toLocaleString('en')} row${n === 1 ? '' : 's'}`, inlineClassName: 'count', cursorStops: monaco.editor.InjectedTextCursorStops.None } } }; })); },
    mark(l, message) {
      if (!l) { monaco.editor.setModelMarkers(model, 'farm', []); return; }
      const n = Math.min(Math.max(l, 1), model.getLineCount()), a = model.getLineFirstNonWhitespaceColumn(n) || 1;
      monaco.editor.setModelMarkers(model, 'farm', [{ startLineNumber: n, endLineNumber: n, startColumn: a, endColumn: Math.max(model.getLineMaxColumn(n), a + 1), message: message.replace(/\*\*|`/g, ''), severity: monaco.MarkerSeverity.Error, source: 'Farm' }]);
    },
  };
  begin();
});
}; document.head.append(tag);
}

// ------------------------------------------------------------ phones: the bar along the bottom, and making room for the keyboard
function place(tab, weeds) {
  const go = /map|almanac|shed/.test(tab) ? tab : 'watch'; document.body.classList.toggle('away', go !== 'watch');
  for (const b of document.querySelectorAll('.places button')) { if (b.dataset.go === go) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); if (b.dataset.go === 'map') { b.classList.toggle('weedy', weeds > 0); b.setAttribute('aria-label', weeds ? `Map, ${weeds} weedy` : 'Map'); } }
}
$('.places').onclick = e => { const b = e.target.closest('button'); if (b) farm({ type: 'tab', tab: b.dataset.go }); };
function typing(on) { on = on && narrow.matches; document.body.classList.toggle('typing', on); farm({ type: 'typing', on }); }
const view = window.visualViewport; let low = Infinity;
if (touch && view) {   // iPhones slide the page under the keyboard instead of shrinking it, so size it to what's visible
  const fit = () => {
    if (view.scale > 1.01) return; const h = Math.round(view.height), up = document.body.classList.contains('typing');
    document.body.style.setProperty('--tall', h + 'px'); if (scrollY) scrollTo(0, 0);
    if (!up) low = Infinity; else if (h > low + 120) { low = Infinity; pad.blur(); } else low = Math.min(low, h);   // the keyboard was put away
  };
  view.addEventListener('resize', fit); view.addEventListener('scroll', fit); fit();
}
if (touch) useTouch(); else useMonaco();

// ------------------------------------------------------------ buttons, keys and the divider
$('.fly').title = /Mac|iP/.test(navigator.platform) ? 'Cmd+S' : 'Ctrl+S'; $('.fly').onclick = run;
$('.fly').onmousedown = e => { if (touch) e.preventDefault(); };   // or the keyboard closes and the button moves before the tap counts
$('.reset').onclick = () => { if (at && confirm(`Replace what you've written in ${$('.name').textContent} with the starting file?`)) { clearTimeout(timer); timer = null; send({ cmd: 'reset', at }); } };
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!e.repeat) run(); } }, true);
addEventListener('pagehide', () => { if (timer && at) navigator.sendBeacon(`/do?tab=${tab}`, new Blob([JSON.stringify({ cmd: 'edit', ...code() })], { type: 'application/json' })); });
const split = $('.split'), size = p => { p = Math.min(70, Math.max(20, p)); document.body.style.setProperty('--left', p + '%'); try { localStorage.left = p; } catch (e) { /* private window */ } }, now = () => 100 * split.getBoundingClientRect().left / innerWidth;
try { if (+localStorage.left) size(+localStorage.left); } catch (e) { /* private window */ }
split.onpointerdown = e => { split.setPointerCapture(e.pointerId); document.body.classList.add('dragging'); };
split.onpointermove = e => { if (split.hasPointerCapture(e.pointerId)) size(100 * e.clientX / innerWidth); };
split.onlostpointercapture = () => document.body.classList.remove('dragging');
split.onkeydown = e => { const d = { ArrowLeft: -2, ArrowRight: 2 }[e.key]; if (d) { e.preventDefault(); size(now() + d); } };
})();
