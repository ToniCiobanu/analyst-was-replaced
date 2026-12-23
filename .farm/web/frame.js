'use strict';
// The farm panel was written for VS Code. This gives it the same mailbox, connected to app.js instead.
window.acquireVsCodeApi = () => ({ postMessage: m => parent.postMessage(m, location.origin) });
addEventListener('message', e => { if (e.source !== parent || e.origin !== location.origin) e.stopImmediatePropagation(); });
window.onFarmTab = (tab, weeds) => parent.postMessage({ cmd: 'tab', tab, weeds }, location.origin);
document.body.classList.add('web');
const follow = (query, name) => { const m = parent.matchMedia(query), set = () => document.body.classList.toggle(name, m.matches); set(); m.addEventListener('change', set); };
follow('(prefers-color-scheme: dark)', 'vscode-dark'); follow('(max-width: 760px)', 'phone');
