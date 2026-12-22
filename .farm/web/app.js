'use strict';
(() => {
const $ = s => document.querySelector(s), frame = $('iframe'), tab = crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
let ed = null, model = null, at = null, lang = null, seq = 0, timer = null, loading = false, marks = null, cards = [], schema = [], frameUp = false, started = false, online = false, sayTimer;
const LANG = { sql: 'sql', r: 'r', py: 'python' };

// ------------------------------------------------------------ talking to the server
let line = Promise.resolve();   // one at a time, so an edit always lands before the thing you clicked next
const send = m => (line = line.then(async () => {
  try { const r = await fetch(`/do?tab=${tab}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) }); if (r.status === 401) location.reload(); else if (!r.ok) throw 0; }
  catch (e) { say("Couldn't reach the farm. Your code is still here, so try again in a moment."); }
}));
const code = () => ({ at, text: model.getValue(), seq });
const flush = () => { if (timer) { clearTimeout(timer); timer = null; send({ cmd: 'edit', ...code() }); } };
function run() { if (!at) return; clearTimeout(timer); timer = null; send({ cmd: 'run', ...code() }); }
const farm = m => frame.contentWindow.postMessage(m, location.origin);
function say(t) { const el = $('.say'); el.textContent = t; el.hidden = false; clearTimeout(sayTimer); sayTimer = setTimeout(() => { el.hidden = true; }, 5000); }

// Start once the editor, the farm and the connection are all there. After a dropped connection, just catch up.
function begin() { if (!ed || !frameUp || !online) return; send({ cmd: 'ready', first: !started }); if (started && at) send({ cmd: 'edit', ...code() }); started = true; }
addEventListener('message', e => {
  if (e.source !== frame.contentWindow || e.origin !== location.origin) return; const m = e.data;
  if (m.cmd === 'ready') { frameUp = true; begin(); } else if (m.cmd === 'run') run(); else { flush(); send(m); }
});
const live = new EventSource(`/live?tab=${tab}`);
live.onopen = () => { online = true; begin(); }; live.onerror = () => { online = false; };
live.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.type === 'say') { say(m.text); return; }
  if (m.type === 'editor') { load(m); return; }
  if (m.type === 'state') cards = m.state.cards; else if (m.type === 'farm') schema = m.schema;
  else if (m.type === 'pulse') { if (m.seq === seq) count(m.counts); }
  else if (m.type === 'result') mark(m.result);
  farm(m);
};

// ------------------------------------------------------------ the editor
function load(m) {
  clearTimeout(timer); timer = null; loading = true; at = m.at; lang = m.lang;
  monaco.editor.setModelLanguage(model, LANG[lang]); model.setValue(m.text); model.setEOL(monaco.editor.EndOfLineSequence.LF); loading = false;
  clear(); $('.name').textContent = m.name;
  let n = model.getLineCount(); while (n > 1 && !model.getLineContent(n).trim()) n--;
  const p = { lineNumber: n, column: model.getLineMaxColumn(n) }; ed.setPosition(p); ed.revealPosition(p); ed.focus();
}
function clear() { marks.clear(); monaco.editor.setModelMarkers(model, 'farm', []); }
function count(rows) { marks.set(rows.filter(([l]) => l <= model.getLineCount()).map(([l, n]) => { const c = model.getLineMaxColumn(l); return { range: new monaco.Range(l, c, l, c), options: { showIfCollapsed: true, after: { content: `${n.toLocaleString('en')} row${n === 1 ? '' : 's'}`, inlineClassName: 'count', cursorStops: monaco.editor.InjectedTextCursorStops.None } } }; })); }
function mark(r) {
  if (r.phase !== 'error' || !r.line || r.quiet) { monaco.editor.setModelMarkers(model, 'farm', []); return; }
  const n = Math.min(Math.max(r.line, 1), model.getLineCount()), a = model.getLineFirstNonWhitespaceColumn(n) || 1;
  monaco.editor.setModelMarkers(model, 'farm', [{ startLineNumber: n, endLineNumber: n, startColumn: a, endColumn: Math.max(model.getLineMaxColumn(n), a + 1), message: r.message.replace(/\*\*|`/g, ''), severity: monaco.MarkerSeverity.Error, source: 'Farm' }]);
}

// Typing here also lets the farm next door make sounds.
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { const s = frame.contentWindow.Sound; if (s) s.wake(); }, true);

const dark = matchMedia('(prefers-color-scheme: dark)');
require.config({ paths: { vs: '/vs' } });
require(['vs/editor/editor.main'], () => {
  const K = monaco.languages.CompletionItemKind, esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), fence = (l, t) => '```' + l + '\n' + t + '\n```';
  ed = monaco.editor.create($('.editor'), { value: '', language: 'sql', theme: dark.matches ? 'vs-dark' : 'vs', automaticLayout: true, minimap: { enabled: false }, wordWrap: 'on', fontSize: 14, padding: { top: 12 }, scrollBeyondLastLine: false, fixedOverflowWidgets: true, tabSize: 2 });
  model = ed.getModel(); marks = ed.createDecorationsCollection();
  dark.addEventListener('change', () => monaco.editor.setTheme(dark.matches ? 'vs-dark' : 'vs'));
  model.onDidChangeContent(() => { if (loading) return; seq++; monaco.editor.setModelMarkers(model, 'farm', []); farm({ type: 'edited' }); clearTimeout(timer); timer = setTimeout(flush, 300); });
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
  begin();
});

// ------------------------------------------------------------ buttons, keys and the divider
$('.fly').title = /Mac|iP/.test(navigator.platform) ? 'Cmd+S' : 'Ctrl+S'; $('.fly').onclick = run;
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
