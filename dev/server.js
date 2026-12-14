// Dev preview: serves the interface to a browser with demo data.  node dev/server.js
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { Engine } = require('../src/main/engine');
const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'netstrings-dev-'));
const engine = new Engine({ dataDir, demo: true });
const clients = new Set();
let last = null;
const emit = (ev, d) => { for (const c of clients) c.write(`event: ${ev}\ndata: ${JSON.stringify(d)}\n\n`); };
engine.on('update', (u) => { last = u; emit('update', u); });
engine.on('status', (s) => emit('status', s));
engine.start();
const methods = {
  setMode: (a) => engine.setMode(a), restore: (a) => engine.restore(a), locate: (a) => engine.locate(a),
  quit: (a) => engine.quit(a), closeTabs: (a) => engine.closeTabs(a), openExtensions: (a) => engine.openExtensions(a),
};
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' };
http.createServer(async (req, res) => {
  if (req.url === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    clients.add(res); if (last) res.write(`event: update\ndata: ${JSON.stringify(last)}\n\n`);
    req.on('close', () => clients.delete(res)); return;
  }
  if (req.url.startsWith('/api/')) {
    let b = ''; req.on('data', (d) => (b += d)); await new Promise((r) => req.on('end', r));
    const fn = methods[req.url.slice(5)];
    const out = fn ? await fn(JSON.parse(b || 'null')) : { ok: false };
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(out));
  }
  const p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') { res.writeHead(302, { location: '/src/renderer/index.html' }); return res.end(); }
  const f = path.join(root, path.normalize(p));
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(process.env.PORT || 5173, () => console.log('NetStrings preview on http://localhost:' + (process.env.PORT || 5173)));
