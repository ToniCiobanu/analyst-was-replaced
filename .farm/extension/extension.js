'use strict';
const vscode = require('vscode'), fs = require('fs'), path = require('path');
const { Game } = require('./engine.js');

const isGame = f => !!f && fs.existsSync(path.join(f, '.farm', 'game.json'));
let farm = null;   // the running game, once someone plays

// Where is the farm? Either this window is open on it, or it's somewhere inside the folder that is open.
async function findGame(context) {
  const open = (vscode.workspace.workspaceFolders || []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath), own = open.find(isGame);
  if (own) return { folder: own, own: true };
  let home = null; try { home = JSON.parse(fs.readFileSync(path.join(context.extensionPath, 'home.json'), 'utf8')).folder; } catch (e) { /* packed without one */ }
  if (isGame(home)) return { folder: home, own: false, near: open.some(o => !path.relative(o, home).startsWith('..')) };
  return null;
}

// The game runs the code you write, so in Restricted Mode it waits to be trusted.
async function activate(context) {
  const at = await findGame(context), cmd = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  const play = async () => {
    if (farm) return farm.play();
    if (!at) { vscode.window.showErrorMessage("Can't find the farm's folder. Open it with File > Open Folder, and the game starts by itself."); return; }
    if (!vscode.workspace.isTrusted) { if (await vscode.window.showInformationMessage('The farm runs the code you write, so it needs you to trust this folder first.', 'Trust this folder')) vscode.commands.executeCommand('workbench.trust.manage'); return; }
    farm = start(context, at, bar); if (farm) return farm.play();
  };
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50); bar.command = 'farm.open'; bar.text = '$(rocket) Play the farm'; bar.tooltip = 'Open The Analyst Was Replaced';
  context.subscriptions.push(bar, { dispose: () => farm && farm.dispose() }); if (at && (at.own || at.near)) bar.show();
  cmd('farm.open', play);
  for (const k of ['run', 'hint', 'next', 'sandbox', 'reset']) cmd('farm.' + k, async () => { if (!farm) await play(); if (farm) return farm[k](); });
  vscode.commands.executeCommand('setContext', 'farm.active', !!at); if (!at) return;
  // An old farm tab that VS Code brings back after a reload.
  context.subscriptions.push(vscode.window.registerWebviewPanelSerializer('farm', { async deserializeWebviewPanel(p) { if (vscode.workspace.isTrusted && !farm) farm = start(context, at, bar); if (farm) farm.adopt(p); else p.dispose(); } }));
  // Opening one of the farm's files starts it too, whichever window that happens in.
  const inside = ed => ed && ed.document.uri.scheme === 'file' && !path.relative(at.folder, ed.document.uri.fsPath).startsWith('..');
  let seen = false; const watch = ed => { if (!farm && !seen && inside(ed) && vscode.workspace.isTrusted) { seen = true; play(); } };
  if (at.own) { if (vscode.workspace.isTrusted) setTimeout(play, 700); else { play(); context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(play)); } }
  else { context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(watch)); setTimeout(() => watch(vscode.window.activeTextEditor), 700); }
  return { state: () => farm && farm.state() };
}

function start(context, { folder, own }, bar) {
  // Levels are read from the game's folder, so editing or adding one only needs a window reload.
  const home = fs.existsSync(path.join(folder, '.farm', 'extension', 'levels')) ? path.join(folder, '.farm', 'extension') : context.extensionPath;
  let game;
  try { game = new Game(folder, home); } catch (e) { vscode.window.showErrorMessage(`The farm couldn't load its levels: ${e.message}`); return null; }

  const LANGS = { sql: 'SQL', r: 'R', py: 'Python' };
  const inFarm = { scheme: 'file', pattern: new vscode.RelativePattern(vscode.Uri.file(folder), '{levels,sandbox}/**') };
  const marks = vscode.languages.createDiagnosticCollection('farm');
  const counts = vscode.window.createTextEditorDecorationType({ after: { margin: '0 0 0 2.5em', color: new vscode.ThemeColor('editorCodeLens.foreground') }, rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed });
  let panel = null, tables = null, busy = false, again = null, last = null, replay = null;

  const post = m => panel && panel.webview.postMessage(m);
  const refresh = () => { const v = game.view(); bar.text = `$(rocket) ${v.level.id} ${v.level.title}  ${v.coins} coins`; bar.tooltip = 'Open the farm'; bar.show(); post({ type: 'state', state: v }); };
  const sandboxLang = file => { const m = path.relative(folder, file).split(path.sep).join('/').match(/^sandbox\/.*\.(sql|r|py)$/i); return m ? m[1].toLowerCase() : null; };
  const isPlay = file => !!(game.fromFile(file) || sandboxLang(file));
  const playing = () => vscode.window.visibleTextEditors.find(e => isPlay(e.document.fileName));

  async function show(file, atEnd) {
    const doc = await vscode.workspace.openTextDocument(file), there = playing();
    const ed = await vscode.window.showTextDocument(doc, { viewColumn: there ? there.viewColumn : vscode.ViewColumn.One, preview: false });
    if (atEnd) {
      let n = doc.lineCount - 1; while (n > 0 && !doc.lineAt(n).text.trim()) n--;
      const end = doc.lineAt(n).range.end; ed.selection = new vscode.Selection(end, end); ed.revealRange(new vscode.Range(end, end));
    }
    return ed;
  }
  // The pictures for a level: its lesson and its goal, then whatever is already in the file.
  async function sendLesson() {
    if (!panel) return; const l = game.level(game.save.current);
    try { const j = await game.runner.lesson(l); post({ type: 'lesson', id: l.id, ...j }); } catch (e) { post({ type: 'lesson', id: l.id, shows: [], goal: null, pic: null, facts: null }); }
    const ed = playing(); if (ed && game.fromFile(ed.document.fileName) === l) pulse(ed.document, true);
  }
  function enter() { last = replay = null; refresh(); post({ type: 'level' }); sendLesson(); }
  async function openLevel(id) { const file = game.open(id); if (!file) return; enter(); await show(file, true); }

  // ------------------------------------------------------------ the query, drawn while you type it
  let beat = 0, typing = null;
  async function pulse(doc, keep) {
    const l = game.fromFile(doc.fileName), n = ++beat; if (!l || l.lang !== 'sql' || l.write || !panel || l.id !== game.save.current) return;
    const p = await game.runner.pulse(doc.getText(), l).catch(() => null); if (n !== beat) return;
    post({ type: 'pulse', id: l.id, pulse: p, keep: !!keep });
    const ed = vscode.window.visibleTextEditors.find(e => e.document === doc); if (!ed) return; const by = new Map();
    for (const s of (p ? p.steps : [])) if (s.at && s.n !== null) by.set(doc.positionAt(s.at[1]).line, s.n);
    ed.setDecorations(counts, [...by].map(([line, k]) => ({ range: doc.lineAt(line).range, renderOptions: { after: { contentText: `${k.toLocaleString('en')} row${k === 1 ? '' : 's'}` } } })));
  }
  function edited(doc) {
    marks.delete(doc.uri); if (!isPlay(doc.fileName)) return; post({ type: 'edited' });
    clearTimeout(typing); beat++; typing = setTimeout(() => pulse(doc), 300);
  }

  // ------------------------------------------------------------ flying
  async function fly(doc) {
    const file = doc.fileName, level = game.fromFile(file), sb = sandboxLang(file), code = doc.getText();
    if (!level && !sb) return;
    if (level && !game.isOpen(level)) { vscode.window.showInformationMessage(`${level.title} is still locked. Solve the level before it first.`); return; }
    if (busy) { again = doc; return; }
    busy = true;
    if (level && game.save.current !== level.id) { game.open(level.id); enter(); }
    post({ type: 'flying' });
    let r;
    try { r = level ? await game.fly(level.id, code) : await game.runner.check(null, sb, code); }
    catch (e) { r = { ok: false, phase: 'error', message: `The farm hit a problem: ${e.message}`, raw: e.stack, extra: [], missing: [], warnings: [] }; }
    busy = false;
    if (r.png) { try { r.image = 'data:image/png;base64,' + fs.readFileSync(r.png).toString('base64'); fs.rmSync(r.png, { force: true }); } catch (e) { /* no picture */ } delete r.png; }
    r.sandbox = !level;
    if (level && r.ok && level.debrief) r.debrief = level.debrief;
    marks.delete(doc.uri);
    if (r.phase === 'error' && r.line) {
      const n = Math.min(Math.max(r.line - 1, 0), doc.lineCount - 1), l = doc.lineAt(n);
      const d = new vscode.Diagnostic(new vscode.Range(n, l.firstNonWhitespaceCharacterIndex, n, Math.max(l.text.length, l.firstNonWhitespaceCharacterIndex + 1)), r.message.replace(/\*\*|`/g, ''), vscode.DiagnosticSeverity.Error);
      d.source = 'Farm'; marks.set(doc.uri, [d]);
    }
    last = r; replay = null; refresh(); post({ type: 'result', result: r });
    if (!panel) say(r); else if (r.phase !== 'error') tell(r, level, level ? level.lang : sb, code);
    if (again) { const d = again; again = null; if (d !== doc || d.getText() !== code) fly(d); }
  }
  // Play your own code back as pictures. Some code can't be drawn step by step, and then there's just the result.
  async function tell(r, level, lang, code) {
    try { const frames = await game.runner.story(lang, code, { write: level && level.write, demo: level && level.probe && lang === 'py' ? level.probe.split('\n')[0] : null }); const lead = (code.match(/^(?:[ \t]*(?:(?:--|#).*)?\n)+/) || [''])[0].length; for (const f of frames) if (f.at) f.at = f.at.map(x => Math.max(0, x - lead));   // skip the title line
      if (last === r) { replay = { lang, code: code.slice(lead), frames }; post({ type: 'replay', replay }); } }
    catch (e) { if (last === r) post({ type: 'replay', replay: { failed: true } }); }
  }
  // Only used while the farm panel is closed.
  async function say(r) {
    const text = r.message.replace(/\*\*|`/g, '');
    if (r.ok && r.next) { if (await vscode.window.showInformationMessage(`${text} +${r.coins} coins`, 'Next level')) openLevel(r.next); }
    else if (r.ok) vscode.window.showInformationMessage(text); else vscode.window.showWarningMessage(text, 'Open the farm').then(x => x && open());
  }
  async function runActive() {
    let ed = vscode.window.activeTextEditor;
    if (!ed || !isPlay(ed.document.fileName)) ed = playing();
    if (!ed) { const f = game.open(game.save.current); if (!f) return; ed = await show(f, true); }
    if (ed.document.isDirty) { byHand.add(ed.document.fileName); await ed.document.save(); } else fly(ed.document);
  }
  // Auto-save would launch a flight on every pause in typing, so only saves you make yourself count.
  const byHand = new Set();

  // ------------------------------------------------------------ the farm panel
  function attach(p) {
    panel = p;
    const media = vscode.Uri.joinPath(context.extensionUri, 'media'), web = p.webview;
    web.options = { enableScripts: true, localResourceRoots: [media] };
    const uri = f => web.asWebviewUri(vscode.Uri.joinPath(media, f)), nonce = [...Array(24)].map(() => Math.random().toString(36)[2]).join('');
    p.iconPath = vscode.Uri.joinPath(media, 'icon.svg');
    p.onDidDispose(() => { if (panel === p) panel = null; });
    web.onDidReceiveMessage(async m => {
      const id = game.save.current;
      if (m.cmd === 'ready') {
        try { tables = tables || await game.farmTables(); post({ type: 'farm', ...tables }); }
        catch (e) { post({ type: 'broken', message: e.message }); return; }
        refresh(); await sendLesson(); if (last) { post({ type: 'result', result: last, quiet: true }); if (replay) post({ type: 'replay', replay }); }
      } else if (m.cmd === 'run') runActive();
      else if (m.cmd === 'open') openLevel(m.id);
      else if (m.cmd === 'hint') { game.hint(id); refresh(); }
      else if (m.cmd === 'reveal') { game.reveal(id); refresh(); }
      else if (m.cmd === 'shop') { game.shop(m.id); refresh(); }
      else if (m.cmd === 'sound') game.sound(m.on);
      else if (m.cmd === 'weed') { const f = game.weed(m.id); if (f) { enter(); await reload(f); } }
      else if (m.cmd === 'sandbox') sandbox(m.lang);
    });
    web.html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: ${web.cspSource}; style-src ${web.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${uri('game.css')}"><title>The Farm</title></head><body><div id="app"></div>${['sound', 'farm', 'player', 'pictures', 'game'].map(f => `<script nonce="${nonce}" src="${uri(f + '.js')}"></script>`).join('')}</body></html>`;
  }
  // Show a file we just rewrote on disk, even if the editor held an older copy.
  async function reload(file) {
    const ed = await show(file, false), want = fs.readFileSync(file, 'utf8');
    if (ed.document.getText() !== want) { const e = new vscode.WorkspaceEdit(); e.replace(ed.document.uri, new vscode.Range(0, 0, ed.document.lineCount, 0), want); await vscode.workspace.applyEdit(e); await ed.document.save(); }
    await show(file, true);
  }
  function open() {
    if (panel) { panel.reveal(undefined, true); return; }
    const ed = playing(), col = ed ? ed.viewColumn + 1 : vscode.ViewColumn.Beside;
    attach(vscode.window.createWebviewPanel('farm', 'The Farm', { viewColumn: col, preserveFocus: true }, { enableScripts: true, retainContextWhenHidden: true }));
  }
  // Your file on a third of the window, the farm on the rest.
  async function play() {
    const first = own && !context.globalState.get('tidied'); if (first) { context.globalState.update('tidied', true); for (const c of ['closeSidebar', 'closeAuxiliaryBar', 'closePanel']) await vscode.commands.executeCommand('workbench.action.' + c).then(null, () => {}); }
    const alone = vscode.window.tabGroups.all.length === 1; if (!playing()) await show(game.open(game.save.current) || game.open('1.01'), true);
    const fresh = !panel; open(); if (!fresh) return; refresh();
    if (alone || first) { await new Promise(r => setTimeout(r, 300)); await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [{ size: .36 }, { size: .64 }] }); }
  }
  async function sandbox(lang) {
    if (!lang) { const p = await vscode.window.showQuickPick(Object.entries(LANGS).map(([k, label]) => ({ label, k })), { placeHolder: 'Which language do you want to play in?' }); if (!p) return; lang = p.k; }
    const f = path.join(folder, 'sandbox', { sql: 'play.sql', r: 'play.R', py: 'play.py' }[lang]);
    if (!fs.existsSync(f)) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, { sql: '-- Sandbox: run anything. Save to fly. Nothing here is scored.\n-- Return plot_id and the drone will visit those tiles.\n\nSELECT *\nFROM harvests\nLIMIT 20;\n', r: '# Sandbox: run anything. Save to fly. Nothing here is scored.\nlibrary(tidyverse)\n\norders |>\n  count(channel)\n', py: '# Sandbox: run anything. Save to fly. Nothing here is scored.\nfrom farm import orders\n\norders.head()\n' }[lang]);
    }
    await show(f, true);
  }

  // ------------------------------------------------------------ editor help: hover cards and completions
  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const langOf = doc => ({ '.sql': 'sql', '.r': 'r', '.py': 'py' })[path.extname(doc.fileName).toLowerCase()];
  const hover = { provideHover(doc, pos) {
    const line = doc.lineAt(pos.line).text, lang = langOf(doc); let best = null;
    for (const c of game.cards) {
      if (c.lang !== lang) continue;
      const re = new RegExp(`(?<![\\w.])${escape(c.name).replace(/ /g, '\\s+')}(?![\\w.])`, lang === 'sql' ? 'gi' : 'g'); let m;
      while ((m = re.exec(line))) if (m.index <= pos.character && pos.character <= m.index + m[0].length && (!best || m[0].length > best.len)) best = { c, len: m[0].length, at: m.index };
    }
    if (best) return new vscode.Hover(new vscode.MarkdownString(`**${best.c.name}**  \n${best.c.what}`).appendCodeblock(best.c.use, lang === 'py' ? 'python' : lang), new vscode.Range(pos.line, best.at, pos.line, best.at + best.len));
    const w = doc.getWordRangeAtPosition(pos), t = w && tables && tables.schema.find(s => s.table === doc.getText(w));
    return t ? new vscode.Hover(new vscode.MarkdownString(`**${t.table}** (table)`).appendCodeblock(t.columns.map(c => `${c.name}: ${c.type}`).join('\n'), 'yaml'), w) : null;
  } };
  const complete = { provideCompletionItems(doc) {
    if (!tables) return [];
    const K = vscode.CompletionItemKind, text = doc.getText().toLowerCase(), known = game.known(), out = [];
    const used = tables.schema.filter(t => new RegExp(`\\b${t.table}\\b`).test(text));
    for (const t of tables.schema) { const i = new vscode.CompletionItem(t.table, K.Struct); i.detail = 'table'; i.documentation = t.columns.map(c => c.name).join(', '); out.push(i); }
    const seen = new Set();
    for (const t of used) for (const c of t.columns) { if (seen.has(c.name)) continue; seen.add(c.name); const i = new vscode.CompletionItem(c.name, K.Field); i.detail = `${t.table}, ${c.type}`; i.sortText = '0' + c.name; if (/\W/.test(c.name)) i.insertText = `"${c.name}"`; out.push(i); }
    for (const c of game.cards) if (c.lang === 'sql' && known.has('sql:' + c.name) && !/ISLANDS|SELF|SUBQUERY/.test(c.name)) { const i = new vscode.CompletionItem(c.name, K.Keyword); i.detail = c.what; i.documentation = new vscode.MarkdownString().appendCodeblock(c.use, 'sql'); out.push(i); }
    return out;
  } };
  const lensChanged = new vscode.EventEmitter();
  const lens = { onDidChangeCodeLenses: lensChanged.event, provideCodeLenses(doc) {
    const top = new vscode.Range(0, 0, 0, 0), l = game.fromFile(doc.fileName);
    const out = [new vscode.CodeLens(top, { title: '$(play) Fly the drone (or just save)', command: 'farm.run' })];
    if (l) out.push(new vscode.CodeLens(top, { title: '$(lightbulb) Hint', command: 'farm.hint' }));
    return out;
  } };

  const onEditor = ed => {
    const file = ed && ed.document.fileName, yes = !!file && isPlay(file);
    if (ed && ed.document.uri.scheme === 'file') vscode.commands.executeCommand('setContext', 'farm.levelFile', yes);
    const l = yes && game.fromFile(file);
    if (l && l.id !== game.save.current && game.isOpen(l)) { game.open(l.id); enter(); }
  };
  const on = [marks, counts, lensChanged,
    vscode.workspace.onWillSaveTextDocument(e => { if (e.reason === vscode.TextDocumentSaveReason.Manual && isPlay(e.document.fileName)) byHand.add(e.document.fileName); }),
    vscode.workspace.onDidSaveTextDocument(d => { if (byHand.delete(d.fileName)) fly(d); }),
    vscode.workspace.onDidChangeTextDocument(e => { if (e.contentChanges.length) edited(e.document); }),
    vscode.window.onDidChangeActiveTextEditor(onEditor),
    vscode.languages.registerHoverProvider(inFarm, hover), vscode.languages.registerCodeLensProvider(inFarm, lens),
    vscode.languages.registerCompletionItemProvider({ ...inFarm, language: 'sql' }, complete)];

  refresh(); onEditor(vscode.window.activeTextEditor);
  if (game.levels.some(l => l.lang === 'r' && game.isOpen(l))) game.runner.startR();   // warm up, so the first R level isn't slow
  return {
    play, run: runActive, sandbox: () => sandbox(), hint: () => { open(); game.hint(game.save.current); refresh(); },
    next: () => { const n = game.next(); if (n) openLevel(n.id); else vscode.window.showInformationMessage('Every open level is solved.'); },
    reset: async () => {
      const l = game.level(game.save.current);
      if (await vscode.window.showWarningMessage(`Replace what you've written in ${path.basename(l.file)} with the starting file?`, { modal: true }, 'Start again')) { fs.writeFileSync(path.join(folder, l.file), game.template(l)); await reload(path.join(folder, l.file)); }
    },
    adopt(p) { if (panel) p.dispose(); else attach(p); }, state: () => ({ last, busy, panel: !!panel }), dispose() { on.forEach(d => d.dispose()); game.dispose(); },
  };
}
function deactivate() { if (farm) farm.dispose(); farm = null; }
module.exports = { activate, deactivate };
