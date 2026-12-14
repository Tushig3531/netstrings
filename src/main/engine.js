'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const netm = require('net');
const https = require('https');
const { execFile, execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const { snapshot, merge } = require('./collect');
const { Model } = require('./model');
const { Demo } = require('./demo');
const { Sniffer } = require('./sniff');
const { cutScript, restoreScript, restoreAllScript } = require('./cutter');
const { ipScope, normalizeIp, friendlyApp, ownerFromHost } = require('./enrich');
const { Browsers, quitApp } = require('./browsers');
const { serviceOf, CATALOG } = require('./services');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run a shell script with the macOS admin password dialog. Resolves {ok, cancelled, error}. */
function asAdmin(script, prompt) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const as = `do shell script "${esc(script)}" with prompt "${esc(prompt)}" with administrator privileges`;
  return new Promise((resolve) => execFile('/usr/bin/osascript', ['-e', as], { timeout: 180000 }, (err, out, stderr) => {
    if (!err) return resolve({ ok: true, out: String(out) });
    const msg = String(stderr || err.message).trim();
    const cancelled = /-128|User cancel/i.test(msg);
    resolve({ ok: false, cancelled, error: cancelled ? 'The password window was cancelled.' : msg });
  }));
}
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

const CALL_SITES = new Set(['Messenger', 'Google Meet', 'Zoom', 'Microsoft Teams', 'Discord', 'WhatsApp', 'Slack', 'Facebook', 'Instagram']);

class Engine extends EventEmitter {
  constructor({ dataDir, helperScript, demo = false, iconFor = null }) {
    super();
    this.dataDir = dataDir;
    this.helperScript = helperScript;
    this.demo = demo;
    this.iconFor = iconFor;
    this.icons = new Map(); // app name -> data URL | null
    this.appInfo = new Map(); // app name -> { bundle }
    this.browsers = new Browsers();
    this.lastTabs = 0;
    this.demoSrc = demo ? new Demo() : null;
    this.model = new Model({ reverseDns: !demo });
    this.mode = 'regular';
    this.timer = null;
    this.helper = null;       // { dir, sniffer, stream }
    this.geoCache = new Map();
    this.extra = {};
    this.cuts = this.loadCuts();
  }

  // ---------- cut list (cleared after a restart because pf forgets too) ----------
  cutsFile() { return path.join(this.dataDir, 'cuts.json'); }
  bootTime() { return Math.round((Date.now() / 1000 - os.uptime()) / 60); }
  loadCuts() {
    try {
      const j = JSON.parse(fs.readFileSync(this.cutsFile(), 'utf8'));
      if (j.boot === this.bootTime() || this.demo) return j.cuts || [];
    } catch {}
    return [];
  }
  saveCuts() {
    try { fs.mkdirSync(this.dataDir, { recursive: true }); fs.writeFileSync(this.cutsFile(), JSON.stringify({ boot: this.bootTime(), cuts: this.cuts })); } catch {}
  }

  // ---------- scheduling ----------
  // One polling loop, never two. Asking for a refresh while a poll is running just queues one more run.
  start() { this.stopped = false; this.loop(); }
  loop() {
    if (this.stopped) return;
    if (this.busy) { this.again = true; return; }
    clearTimeout(this.timer);
    this.busy = true;
    this.tick().finally(() => {
      this.busy = false;
      if (this.stopped) return;
      if (this.again) { this.again = false; return this.loop(); }
      this.timer = setTimeout(() => this.loop(), this.active === false ? 10000 : 1500);
    });
  }
  /** The window is visible (true) or hidden/minimized (false): poll slowly while nobody is looking. */
  setActive(v) { const was = this.active !== false; this.active = v; if (v && !was) this.loop(); }

  /** Where connections come from; tests replace this. */
  source() {
    if (this.demo) return this.demoSrc.snapshot(this.mode === 'advanced', new Set(this.cuts.map((c) => c.ip)));
    if (this.mode === 'advanced' && this.helper) return this.readHelper();
    return snapshot();
  }

  /** If macOS stops giving byte counts, say so once instead of showing 0 KB/s everywhere. */
  checkSpeeds(conns) {
    if (this.demo || conns.length < 4) return;
    const blind = conns.every((c) => c.bytesIn === undefined);
    this.blind = blind ? (this.blind || 0) + 1 : 0;
    if (this.blind === 3 && !this.blindSaid) {
      this.blindSaid = true;
      this.emit('status', { kind: 'error', text: 'NetStrings can see your connections but macOS isn’t giving it their speeds, so they show 0 KB/s. Try quitting and opening NetStrings again.', details: 'nettop returned no byte counts for 3 checks in a row.' });
    }
  }

  async tick() {
    this.polls = (this.polls || 0) + 1;
    try {
      const conns = await this.source();
      if (conns) { this.checkSpeeds(conns); this.publish(conns); }
    } catch (e) { this.emit('status', { kind: 'error', text: String(e.message || e) }); }
  }

  publish(conns) {
    const m = this.model.build(conns, { mode: this.mode });
    this.model.lastApps = m.apps;
    const cut = new Set(this.cuts.map((c) => c.ip));
    m.strands = m.strands.filter((s) => !cut.has(s.remoteIp));
    this.resolveIcons(conns, m.apps);
    this.refreshTabs(m.apps);
    this.emit('update', {
      mode: this.mode, demo: this.demo, cuts: this.cuts, ...m, tree: this.buildTree(m),
      extra: this.extra,
    });
  }

  refreshTabs(apps) {
    if (this.demo || Date.now() - this.lastTabs < 4000 || this.tabsBusy) return;
    this.lastTabs = Date.now(); this.tabsBusy = true;
    this.browsers.refresh(apps.filter((a) => a.browser).map((a) => a.name)).finally(() => { this.tabsBusy = false; });
  }

  /** App, then the groups inside it (tabs, sites, ads, background), then the strings. */
  buildTree(m) {
    const svcByName = new Map(CATALOG.map((s) => [s.name, s]));
    return m.apps.map((a) => {
      const groups = new Map();
      const g = (name, kind, what) => {
        let x = groups.get(name);
        if (!x) { x = { name, kind, what, strands: [], tabs: [], rateIn: 0, rateOut: 0 }; groups.set(name, x); }
        return x;
      };
      for (const s of m.strands) {
        if (s.app !== a.name) continue;
        const x = g(s.group, s.groupKind, s.groupWhat);
        x.strands.push(s.id); x.rateIn += s.rateIn; x.rateOut += s.rateOut;
      }
      let tabs = [], extensions = [], tabsDenied = false;
      if (a.browser) {
        tabs = this.demo ? this.demoSrc.tabsFor(a.name) : (this.browsers.tabs.get(a.name) || []);
        extensions = this.demo ? this.demoSrc.extensionsFor(a.name) : this.browsers.extensions(a.name);
        tabsDenied = this.browsers.denied.has(a.name);
        for (const t of tabs) {
          const svc = svcByName.get(t.service) || serviceOf(t.host);
          g(t.service, svc ? svc.kind : 'site', svc ? svc.what : t.host ? 'A website.' : 'A browser page.').tabs.push(t);
        }
      }
      // Regular mode can't tell which tab made a string. Best guess: a tab's strings are the
      // ones going to the company that runs that site (YouTube -> "Google servers").
      if (a.browser && this.mode !== 'advanced') {
        for (const x of groups.values()) {
          if (!x.tabs.length || x.strands.length) continue;
          const owner = ownerFromHost(x.tabs[0].host);
          const from = owner && groups.get(`${owner.replace(/\s*\(.*\)$/, '')} servers`);
          if (!from || !from.strands.length) continue;
          x.guess = { from: from.name, strands: from.strands.slice() };
          x.rateIn = from.rateIn; x.rateOut = from.rateOut;
          (from.guessFor || (from.guessFor = [])).push(x.name);
        }
      }
      // A call has no single server, so link it to the tab that is calling:
      // a tab whose title mentions a call, otherwise an open calling site.
      const live = groups.get('Calls and live media');
      if (a.browser && live && live.strands.length) {
        const withTabs = [...groups.values()].filter((x) => x.tabs.length);
        const target = withTabs.find((x) => x.tabs.some((t) => /\b(call|meet|meeting|huddle|video chat)\b/i.test(t.title || '')))
          || withTabs.find((x) => CALL_SITES.has(x.name));
        if (target) {
          target.calls = live.strands.slice();
          target.rateIn += live.rateIn; target.rateOut += live.rateOut;
          live.guessFor = [target.name];
        }
      }
      const order = { site: 0, unknown: 1, local: 2, shared: 3, ads: 4, background: 5, system: 6 };
      const list = [...groups.values()].sort((x, y) => (y.tabs.length > 0) - (x.tabs.length > 0) || (order[x.kind] ?? 1) - (order[y.kind] ?? 1) || (y.rateIn + y.rateOut) - (x.rateIn + x.rateOut));
      return {
        name: a.name, what: a.what, system: a.system, vital: a.vital, vitalWhy: a.vitalWhy, browser: a.browser, pids: a.pids,
        canQuit: !a.vital && (a.pids.length > 0 || this.demo), rateIn: a.rateIn, rateOut: a.rateOut, strands: a.strands,
        groups: list, extensions, tabsDenied,
      };
    }).sort((x, y) => Number(x.vital) - Number(y.vital) || (y.rateIn + y.rateOut) - (x.rateIn + x.rateOut));
  }

  // ---------- quitting apps and closing tabs ----------
  async quit({ app }) {
    const info = this.appInfo.get(app) || {};
    if (this.demo) { this.demoSrc.quit(app); this.loop(); return { ok: true }; }
    const pids = [];
    for (const s of this.model.lastApps || []) if (s.name === app) pids.push(...s.pids);
    const r = await quitApp(info.bundle, app, pids);
    setTimeout(() => this.loop(), 1200);
    return r;
  }
  async closeTabs({ browser, tabs }) {
    if (this.demo) { this.demoSrc.closeTabs(browser, tabs || []); this.loop(); return { ok: true, closed: (tabs || []).length }; }
    const r = await this.browsers.closeTabs(browser, tabs || []);
    this.lastTabs = 0; setTimeout(() => this.loop(), 1000);
    return r;
  }
  openExtensions({ browser, id }) { return this.demo ? Promise.resolve({ ok: true }) : this.browsers.openExtensionsPage(browser, id); }

  async resolveIcons(conns, apps) {
    if (this.demo || process.platform !== 'darwin') return;
    const pidFor = new Map();
    for (const c of conns) if (c.pid && c.cmd) { const n = friendlyApp(c.cmd).name; if (!pidFor.has(n)) pidFor.set(n, c.pid); }
    const fresh = {};
    for (const a of apps) {
      if (this.icons.has(a.name)) continue;
      this.icons.set(a.name, null);
      try {
        let bundle = null;
        const pid = pidFor.get(a.name);
        if (pid) {
          const exe = await new Promise((r) => execFile('/bin/ps', ['-o', 'comm=', '-p', String(pid)], (e, o) => r(String(o || '').trim())));
          const m = /^(.*?\.app)\//.exec(exe);
          if (m) bundle = m[1];
        }
        this.appInfo.set(a.name, { bundle });
        const url = this.iconFor ? await this.iconFor(a.system ? null : bundle, a.system) : null;
        if (url) { this.icons.set(a.name, url); fresh[a.name] = url; }
      } catch {}
    }
    if (Object.keys(fresh).length) this.emit('icons', fresh);
  }
  allIcons() { const o = {}; for (const [k, v] of this.icons) if (v) o[k] = v; return o; }

  // ---------- modes ----------
  async setMode(mode) {
    if (mode === this.mode) return { ok: true };
    if (mode === 'regular') {
      await this.stopHelper();
      this.mode = 'regular'; this.loop();
      return { ok: true };
    }
    if (this.demo) { this.mode = 'advanced'; this.loop(); return { ok: true }; }
    const r = await this.startHelper();
    if (r.ok) { this.mode = 'advanced'; this.loop(); }
    return r;
  }

  async startHelper() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'netstrings-'));
    try {
      fs.chmodSync(dir, 0o700);
      fs.mkdirSync(path.join(dir, 'cmd')); fs.mkdirSync(path.join(dir, 'res'));
      fs.writeFileSync(path.join(dir, 'helper.log'), '');
      execFileSync('/usr/bin/mkfifo', [path.join(dir, 'cap.fifo')]);
    } catch (e) { return { ok: false, error: `Could not prepare the helper folder: ${e.message}` }; }

    // macOS privacy protection blocks even root from reading files in Downloads, Desktop and
    // Documents, so run a copy of the helper from this private folder instead.
    if (!fs.existsSync(this.helperScript)) return { ok: false, error: `Helper script missing at ${this.helperScript}` };
    const script = path.join(dir, 'helper.sh');
    try { fs.copyFileSync(this.helperScript, script); fs.chmodSync(script, 0o500); }
    catch (e) { return { ok: false, error: `Could not copy the helper: ${e.message}` }; }
    const log = path.join(dir, 'helper.log');
    const cmd = `/bin/sh ${shq(script)} ${shq(dir)} ${process.pid} >>${shq(log)} 2>&1 &`;
    const r = await asAdmin(cmd, 'NetStrings needs your password to turn on Advanced mode. It will see every app’s connections and the website names they use. Nothing is saved or uploaded.');
    if (!r.ok) return r;

    for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, 'ready')); i++) await sleep(150);
    if (!fs.existsSync(path.join(dir, 'ready'))) {
      const tail = this.tail(log);
      return { ok: false, error: 'The Advanced helper did not start.', details: tail || `The helper wrote nothing. Folder: ${dir}` };
    }

    const sniffer = new Sniffer();
    const stream = fs.createReadStream(path.join(dir, 'cap.fifo'));
    stream.on('data', (c) => { try { sniffer.push(c); } catch { /* corrupt stream: ignore rest */ stream.destroy(); } });
    stream.on('error', () => {});
    this.helper = { dir, sniffer, stream };
    return { ok: true };
  }

  tail(file, n = 30) { try { return fs.readFileSync(file, 'utf8').trim().split('\n').slice(-n).join('\n'); } catch { return ''; } }

  readHelper() {
    const h = this.helper;
    if (!fs.existsSync(path.join(h.dir, 'ready'))) {
      // helper went away: fall back to Regular
      this.helper = null; this.mode = 'regular';
      this.emit('status', { kind: 'info', text: 'Advanced mode stopped, so NetStrings went back to Regular.', details: this.tail(path.join(h.dir, 'helper.log')) });
      return null;
    }
    let lsofText = '', nettopText = '';
    try { lsofText = fs.readFileSync(path.join(h.dir, 'lsof.txt'), 'utf8'); } catch {}
    try { nettopText = fs.readFileSync(path.join(h.dir, 'nettop.txt'), 'utf8'); } catch {}
    if (!lsofText) return null;
    const conns = merge(lsofText, nettopText);
    const s = h.sniffer;
    for (const c of conns) {
      const name = s.ipNames.get(c.remote.ip);
      if (name) c.dnsName = name.name;
      const f = s.flows.get(`${c.proto}|${c.local.ip}:${c.local.port}|${c.remote.ip}:${c.remote.port}`);
      if (f) c.flow = { sni: f.sni || null, alpn: f.alpn || [], ech: !!f.ech, tls: !!f.tls, tls13: !!f.tls13, http: f.http || null };
    }
    s.prune();
    let iface = ''; try { iface = fs.readFileSync(path.join(h.dir, 'iface'), 'utf8').trim(); } catch {}
    this.extra = { iface, packets: s.packets, lookups: s.lookups.slice(0, 40) };
    return conns;
  }

  /** Ask the root helper for one of its fixed actions and wait for the answer. */
  async helperCall(verb, arg = '') {
    const h = this.helper;
    if (!h) return { ok: false, error: 'Advanced mode is not running.' };
    if (!/^[a-z]+$/.test(verb) || (arg && !/^[0-9a-fA-F:.]{1,45}$/.test(arg))) return { ok: false, error: 'Invalid action.' };
    const name = arg ? `${verb}_${arg}` : verb;
    const res = path.join(h.dir, 'res', name);
    try { fs.unlinkSync(res); } catch {}
    const tmp = path.join(h.dir, 'cmd', name + '.tmp');
    fs.writeFileSync(tmp, ''); fs.renameSync(tmp, path.join(h.dir, 'cmd', name));
    for (let i = 0; i < 80; i++) {
      await sleep(150);
      if (fs.existsSync(res)) {
        const ok = fs.readFileSync(res, 'utf8').trim() === 'ok';
        try { fs.unlinkSync(res); } catch {}
        return ok ? { ok: true } : { ok: false, error: 'macOS refused the action.', details: this.tail(path.join(h.dir, 'helper.log'), 8) };
      }
    }
    return { ok: false, error: 'The Advanced helper did not answer in time.', details: this.tail(path.join(h.dir, 'helper.log'), 8) };
  }

  async stopHelper() {
    const h = this.helper;
    if (!h) return;
    this.helper = null; this.extra = {};
    try { fs.writeFileSync(path.join(h.dir, 'stop'), ''); } catch {}
    try { h.stream.destroy(); } catch {}
    for (let i = 0; i < 20 && fs.existsSync(path.join(h.dir, 'ready')); i++) await sleep(150);
  }

  // ---------- cutting ----------
  async cut({ ip, how, pids, label }) {
    if (!netm.isIP(ip)) return { ok: false, error: 'Not a valid address.' };
    if (how === 'quit') {
      if (this.demo) return { ok: true };
      let killed = 0, lastErr = '';
      for (const pid of pids || []) { try { process.kill(pid, 'SIGTERM'); killed++; } catch (e) { lastErr = e.code === 'EPERM' ? 'That app belongs to macOS or another user.' : e.message; } }
      return killed ? { ok: true } : { ok: false, error: lastErr || 'Nothing to quit.' };
    }
    let r;
    if (this.demo) r = { ok: true };
    else if (this.helper) r = await this.helperCall('cut', ip);
    else r = await asAdmin(cutScript(ip), `NetStrings needs your password to cut the string to ${ip}. Your Mac's firewall will block that server until you reconnect it or restart.`);
    if (r.ok) { this.cuts = this.cuts.filter((c) => c.ip !== ip).concat({ ip, label, at: Date.now() }); this.saveCuts(); this.loop(); }
    return r;
  }

  async restore(ip) {
    let r;
    if (this.demo) r = { ok: true };
    else if (this.helper) r = ip ? await this.helperCall('restore', ip) : await this.helperCall('restoreall');
    else r = await asAdmin(ip ? restoreScript(ip) : restoreAllScript(), 'NetStrings needs your password to reconnect the strings you cut.');
    if (r.ok) { this.cuts = ip ? this.cuts.filter((c) => c.ip !== ip) : []; this.saveCuts(); this.loop(); }
    return r;
  }

  // ---------- optional location lookup (only when the person asks) ----------
  locate(ip) {
    if (ipScope(ip) !== 'internet') return Promise.resolve({ ok: false, error: 'This address is inside your own network, so it has no public location.' });
    if (this.geoCache.has(ip)) return Promise.resolve(this.geoCache.get(ip));
    if (this.demo) return Promise.resolve({ ok: true, country: 'United States', city: 'Mountain View', region: 'California', flag: '\u{1F1FA}\u{1F1F8}', org: 'Demo Networks Inc.' });
    return new Promise((resolve) => {
      const req = https.get(`https://ipwho.is/${encodeURIComponent(ip)}`, { timeout: 6000 }, (res) => {
        let body = ''; res.on('data', (d) => (body += d));
        res.on('end', () => {
          try {
            const j = JSON.parse(body);
            const r = j.success ? { ok: true, country: j.country, city: j.city, region: j.region, flag: j.flag && j.flag.emoji, org: (j.connection && (j.connection.org || j.connection.isp)) || '' } : { ok: false, error: j.message || 'Lookup failed' };
            this.geoCache.set(ip, r); resolve(r);
          } catch { resolve({ ok: false, error: 'Lookup failed' }); }
        });
      });
      req.on('error', () => resolve({ ok: false, error: 'Could not reach the location service.' }));
      req.on('timeout', () => { req.destroy(); });
    });
  }

  async stop() { this.stopped = true; clearTimeout(this.timer); await this.stopHelper(); }
}

module.exports = { Engine, asAdmin };
