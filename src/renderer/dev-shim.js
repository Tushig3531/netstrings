// Only used when the interface is opened in a normal browser for development.
// The Mac app uses preload.js instead.
const listeners = { update: [], status: [], icons: [] };
const es = new EventSource('/api/events');
for (const k of Object.keys(listeners)) es.addEventListener(k, (e) => listeners[k].forEach((f) => f(JSON.parse(e.data))));
const call = (m) => (arg) => fetch('/api/' + m, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(arg ?? null) }).then((r) => r.json());
window.__nsDev = true;
window.netstrings = {
  onUpdate: (f) => listeners.update.push(f), onStatus: (f) => listeners.status.push(f),
  onIcons: (f) => listeners.icons.push(f), onMenu: () => {},
  setMode: call('setMode'), restore: call('restore'), locate: call('locate'),
  quit: call('quit'), closeTabs: call('closeTabs'), openExtensions: call('openExtensions'),
};
