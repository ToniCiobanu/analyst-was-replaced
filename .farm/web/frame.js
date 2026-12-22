'use strict';
// The farm panel was written for VS Code. This gives it the same mailbox, connected to app.js instead.
window.acquireVsCodeApi = () => ({ postMessage: m => parent.postMessage(m, location.origin) });
addEventListener('message', e => { if (e.source !== parent || e.origin !== location.origin) e.stopImmediatePropagation(); });
const dark = matchMedia('(prefers-color-scheme: dark)'), paint = () => document.body.classList.toggle('vscode-dark', dark.matches);
paint(); dark.addEventListener('change', paint);
