// The polling loop must never run twice at the same time, however often a refresh is requested.
const assert = require('assert'), os = require('os'), path = require('path'), fs = require('fs');
const { Engine } = require('../src/main/engine');

(async () => {
  const e = new Engine({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'nseng-')), demo: true });
  let running = 0, maxRunning = 0, polls = 0;
  const real = e.source.bind(e);
  e.source = async () => { running++; polls++; maxRunning = Math.max(maxRunning, running); await new Promise((r) => setTimeout(r, 120)); running--; return real(); };
  let updates = 0; e.on('update', () => updates++);
  e.start();
  // hammer it with refresh requests, like many cuts and quits in a row
  const t0 = Date.now();
  while (Date.now() - t0 < 1500) { e.loop(); await new Promise((r) => setTimeout(r, 15)); }
  await new Promise((r) => setTimeout(r, 400));
  console.log({ polls, maxRunning, updates });
  assert.strictEqual(maxRunning, 1, 'never two polls at once');
  assert.ok(polls <= 1500 / 120 + 3, 'requests merge into the next run instead of piling up');

  // hidden window: slow polling
  e.setActive(false);
  const before = polls;
  await new Promise((r) => setTimeout(r, 3200));
  assert.ok(polls - before <= 1, 'slow polling while hidden');
  e.setActive(true);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(polls - before >= 1, 'polls again right away when visible');
  await e.stop();
  const after = polls; await new Promise((r) => setTimeout(r, 1800));
  assert.strictEqual(polls, after, 'no polling after stop');
  console.log('ALL ENGINE TESTS PASSED');
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
