'use strict';
// The code editor for phones and tablets. Monaco, the desktop one, doesn't work with touch keyboards,
// so this is a plain text box (your own keyboard, cursor and copy/paste) with the colours drawn behind it.
window.TouchPad = (host, keys, { onEdit, words, onFocus }) => {
  const WORDS = {
    sql: 'SELECT FROM WHERE AND OR NOT IN IS NULL LIKE ILIKE BETWEEN GROUP BY ORDER HAVING LIMIT OFFSET AS ON USING JOIN LEFT RIGHT FULL INNER OUTER CROSS UNION ALL INTERSECT EXCEPT DISTINCT CASE WHEN THEN ELSE END WITH RECURSIVE OVER PARTITION ROWS RANGE PRECEDING FOLLOWING UNBOUNDED CURRENT ROW QUALIFY DESC ASC INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE VIEW EXISTS CAST INTERVAL FILTER COUNT SUM AVG MIN MAX ROUND COALESCE',
    r: 'library function if else for while in TRUE FALSE NULL NA return filter select mutate summarise group_by arrange count left_join inner_join ggplot aes',
    py: 'from import as def return if elif else for while in not and or is None True False lambda with try except class pass print',
  };
  const KEYS = { sql: ['*', ',', '(', ')', '=', "'", '<', '>', '.', '_', '%', ';', '-', '+', '/'], r: ['|>', '(', ')', ',', '<-', '=', '"', '_', '~', '+', '==', '<', '>', '$', '&', '!', '[', ']', '-', '*', '/'], py: ['Tab', '(', ')', '[', ']', '.', ',', '=', '"', "'", '_', ':', '==', '{', '}', '&', '|', '~', '<', '>', '-', '+', '*', '/', '#'] };
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  host.innerHTML = '<div class="pad"><pre aria-hidden="true"></pre><textarea aria-label="Your code" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea></div>';
  const back = host.querySelector('pre'), box = host.querySelector('textarea'); let lang = 'sql', known = new Set(), bad = 0;

  const TOKEN = { sql: /(--.*)|('(?:[^']|'')*'?|"[^"\n]*"?)|\b(\d+(?:\.\d+)?)\b|([A-Za-z_]\w*)/g, r: /(#.*)|("(?:[^"\\]|\\[^])*"?|'(?:[^'\\]|\\[^])*'?)|\b(\d+(?:\.\d+)?)\b|([A-Za-z_][\w.]*)/g };
  function paint() {
    const text = box.value, re = TOKEN[lang === 'sql' ? 'sql' : 'r']; let out = '', at = 0;
    for (const m of text.matchAll(re)) { out += esc(text.slice(at, m.index)); at = m.index + m[0].length; const c = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'n' : known.has(lang === 'sql' ? m[4].toUpperCase() : m[4]) ? 'k' : ''; out += c ? m[0].split('\n').map(x => `<span class="${c}">${esc(x)}</span>`).join('\n') : esc(m[0]); }
    out += esc(text.slice(at));
    back.innerHTML = out.split('\n').map((l, i) => i + 1 === bad ? `<span class="oops">${l || ' '}</span>` : l).join('\n') + '\n ';
    document.body.style.setProperty('--lines', Math.min(back.scrollHeight - 24, 400) + 'px'); follow();
  }
  const follow = () => { back.scrollTop = box.scrollTop; back.scrollLeft = box.scrollLeft; };
  const prefix = () => (box.value.slice(0, box.selectionStart).match(/[A-Za-z_][\w.]*$/) || [''])[0];

  // The row above the keyboard: what you might be typing, then the symbols that are hard to reach.
  let shown = '';
  function row() {
    const p = prefix(), low = p.toLowerCase(), seen = new Set(), hits = [];
    if (p) for (const w of [...words(box.value), ...known]) { const l = w.toLowerCase(); if (l.startsWith(low) && l !== low && !seen.has(l)) { seen.add(l); hits.push(w); if (hits.length === 6) break; } }
    const html = hits.map(w => `<button type="button" class="word" data-word="${esc(w)}">${esc(w)}</button>`).join('') + KEYS[lang].map(k => `<button type="button" data-key="${esc(k)}">${esc(k)}</button>`).join('');
    if (html !== shown) { shown = html; keys.innerHTML = html; keys.scrollLeft = 0; }
  }
  // execCommand is old, but it's the only way to insert text that the phone's own undo still understands.
  const type = t => { box.focus(); if (!document.execCommand('insertText', false, t)) { box.setRangeText(t, box.selectionStart, box.selectionEnd, 'end'); changed(); } };
  function changed() { bad = 0; paint(); row(); onEdit(); }

  keys.addEventListener('mousedown', e => e.preventDefault());   // keep the keyboard open
  keys.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const { word, key } = b.dataset;
    if (word) { const p = prefix(), end = box.selectionStart; box.setSelectionRange(end - p.length, box.selectionEnd); type(word + (/^[ \t]/.test(box.value.slice(box.selectionEnd)) ? '' : ' ')); }
    else type(key === 'Tab' ? '    ' : key === '|>' ? ' |>\n  ' : key === '<-' ? ' <- ' : key);
  });
  box.addEventListener('beforeinput', e => {
    if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;   // a new line keeps the indent
    const l = box.value.slice(0, box.selectionStart).split('\n').pop(), pad = l.match(/^\s*/)[0] + (lang === 'py' && /:\s*$/.test(l) ? '    ' : lang === 'r' && /(\|>|\+)\s*$/.test(l) && !/^\s/.test(l) ? '  ' : ''); if (pad) { e.preventDefault(); type('\n' + pad); }
  });
  box.addEventListener('input', e => {
    if (e.data && /[‘’“”—–]/.test(e.data)) {   // phones like curly quotes and long dashes, code doesn't
      const fix = s => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, '--'), at = box.selectionStart, head = fix(box.value.slice(0, at)); box.value = head + fix(box.value.slice(at)); box.setSelectionRange(head.length, head.length);
    }
    changed();
  });
  box.addEventListener('scroll', follow); document.addEventListener('selectionchange', () => { if (document.activeElement === box) row(); });
  box.addEventListener('focus', () => { row(); onFocus(true); }); box.addEventListener('blur', () => onFocus(false));
  keys.hidden = false;

  return {
    get: () => box.value, blur: () => box.blur(),
    set(text, l) { lang = l; known = new Set(WORDS[l].split(' ')); bad = 0; box.value = text; paint(); shown = ''; row(); const end = text.trimEnd().length; box.setSelectionRange(end, end); box.scrollTop = 0; follow(); },
    count() {},   // no room beside the code; the strip under the farm has the same numbers
    mark(line) { bad = line ? Math.min(Math.max(line, 1), box.value.split('\n').length) : 0; paint(); },
  };
};
