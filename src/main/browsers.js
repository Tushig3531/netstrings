'use strict';
// Open tabs and installed extensions of the browsers on this Mac, plus quitting apps and closing tabs.
// Uses JavaScript for Automation (osascript -l JavaScript). macOS asks once for permission to control each browser.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { serviceOf } = require('./services');
const { siteOf } = require('./enrich');

const CHROMIUM = {
  'Google Chrome': 'Google/Chrome', 'Brave Browser': 'BraveSoftware/Brave-Browser', 'Microsoft Edge': 'Microsoft Edge',
  'Arc': 'Arc/User Data', 'Vivaldi': 'Vivaldi', 'Chromium': 'Chromium', 'Opera': 'com.operasoftware.Opera',
};

function jxa(script, args = []) {
  return new Promise((resolve) => execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, ...args], { timeout: 8000 }, (err, out, errOut) => {
    resolve(err ? { ok: false, error: String(errOut || err.message).trim() } : { ok: true, out: String(out).trim() });
  }));
}

// Bulk property reads: four Apple Events in total, however many tabs are open
// (reading tab by tab costs two events per tab and gets slow with many tabs).
const TABS_SCRIPT = `
function run(argv) {
  var app = Application(argv[0]);
  if (!app.running()) return '[]';
  var safari = argv[0] === 'Safari';
  var wids = app.windows.id();
  if (!wids.length) return '[]';
  var urls = app.windows.tabs.url();
  var titles = safari ? app.windows.tabs.name() : app.windows.tabs.title();
  var tids = safari ? null : app.windows.tabs.id();
  var out = [];
  for (var w = 0; w < wids.length; w++) {
    var u = urls[w] || [];
    for (var t = 0; t < u.length; t++) out.push({ w: wids[w], t: safari ? t : tids[w][t], url: u[t] || '', title: (titles[w] && titles[w][t]) || '' });
  }
  return JSON.stringify(out);
}`;

const CLOSE_SCRIPT = `
function run(argv) {
  var app = Application(argv[0]), safari = argv[0] === 'Safari';
  var list = JSON.parse(argv[1]), closed = 0;
  // close from the highest index down so Safari indexes stay valid
  list.sort(function (a, b) { return b.t - a.t; }).forEach(function (x) {
    try { var w = app.windows.byId(x.w); (safari ? w.tabs[x.t] : w.tabs.byId(x.t)).close(); closed++; } catch (e) {}
  });
  return String(closed);
}`;

class Browsers {
  constructor() {
    this.tabs = new Map();       // browser -> [{w,t,url,title,host,service,site}]
    this.denied = new Set();     // browsers where macOS said no
    this.extCache = new Map();   // browser -> { at, list }
  }

  /** Refresh tabs for the browsers that are online right now. */
  async refresh(browserNames) {
    for (const b of browserNames) {
      if (this.denied.has(b)) continue;
      const r = await jxa(TABS_SCRIPT, [b]);
      if (!r.ok) { if (/-1743|not allowed|Not authorized/i.test(r.error)) this.denied.add(b); continue; }
      let list = []; try { list = JSON.parse(r.out || '[]'); } catch {}
      this.tabs.set(b, list.map((x) => {
        let host = ''; try { host = new URL(x.url).hostname; } catch {}
        const svc = serviceOf(host);
        return { ...x, host, service: svc ? svc.name : host ? siteOf(host) : 'Browser page', site: host ? siteOf(host) : '' };
      }));
    }
    for (const b of [...this.tabs.keys()]) if (!browserNames.includes(b)) this.tabs.delete(b);
  }

  async closeTabs(browser, tabs) {
    const r = await jxa(CLOSE_SCRIPT, [browser, JSON.stringify(tabs.map((t) => ({ w: t.w, t: t.t })))]);
    if (!r.ok) return { ok: false, error: /-1743|not allowed/i.test(r.error) ? `macOS did not allow NetStrings to control ${browser}. Allow it in System Settings, Privacy and Security, Automation.` : r.error };
    return { ok: Number(r.out) > 0, closed: Number(r.out), error: Number(r.out) ? null : 'That tab was already closed.' };
  }

  /** Installed extensions. Returns the last known list at once and refreshes it in the background. */
  extensions(browser) {
    if (!CHROMIUM[browser]) return [];
    const cached = this.extCache.get(browser);
    if ((!cached || Date.now() - cached.at > 60000) && !this.extBusy) {
      this.extBusy = true;
      readExtensions(browser, cached).then((list) => { this.extCache.set(browser, list); }).catch(() => {}).finally(() => { this.extBusy = false; });
    }
    return cached ? cached.list : [];
  }

  async openExtensionsPage(browser, id) {
    const url = browser === 'Microsoft Edge' ? 'edge://extensions/' : browser === 'Brave Browser' ? 'brave://extensions/' : 'chrome://extensions/';
    const r = await jxa(`function run(a){ var app = Application(a[0]); app.activate(); var w = app.windows.length ? app.windows[0] : null; if (!w) { app.Window().make(); w = app.windows[0]; } var t = app.Tab({ url: a[1] }); w.tabs.push(t); return 'ok'; }`, [browser, url + (id ? `?id=${id}` : '')]);
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  }
}

/** Read extensions from the profile folders without blocking; skip re-reading files that did not change. */
async function readExtensions(browser, cached) {
  const fsp = fs.promises;
  const base = path.join(os.homedir(), 'Library', 'Application Support', CHROMIUM[browser]);
  let profiles = [];
  try { profiles = (await fsp.readdir(base)).filter((p) => p === 'Default' || /^Profile \d+$/.test(p)); } catch {}
  const stamps = {};
  for (const prof of profiles) {
    for (const f of ['Secure Preferences', 'Preferences']) { try { stamps[`${prof}/${f}`] = (await fsp.stat(path.join(base, prof, f))).mtimeMs; } catch {} }
    try { stamps[`${prof}/Extensions`] = (await fsp.stat(path.join(base, prof, 'Extensions'))).mtimeMs; } catch {}
  }
  const sig = JSON.stringify(stamps);
  if (cached && cached.sig === sig) return { ...cached, at: Date.now() };
  const list = [];
  for (const prof of profiles) {
    const dir = path.join(base, prof, 'Extensions');
    const settings = {};
    for (const f of ['Secure Preferences', 'Preferences']) {
      try { Object.assign(settings, JSON.parse(await fsp.readFile(path.join(base, prof, f), 'utf8')).extensions.settings || {}); } catch {}
    }
    let ids = []; try { ids = (await fsp.readdir(dir)).filter((x) => /^[a-p]{32}$/.test(x)); } catch {}
    for (const id of ids) {
      try {
        const vers = (await fsp.readdir(path.join(dir, id))).filter((v) => !v.startsWith('.')).sort();
        const root = path.join(dir, id, vers[vers.length - 1]);
        const man = JSON.parse(await fsp.readFile(path.join(root, 'manifest.json'), 'utf8'));
        if (man.theme) continue;
        let name = man.name || id;
        const msg = /^__MSG_(.+)__$/.exec(name);
        if (msg) {
          for (const loc of [man.default_locale, 'en', 'en_US'].filter(Boolean)) {
            try { const m = JSON.parse(await fsp.readFile(path.join(root, '_locales', loc, 'messages.json'), 'utf8')); const k = Object.keys(m).find((x) => x.toLowerCase() === msg[1].toLowerCase()); if (k) { name = m[k].message; break; } } catch {}
          }
        }
        const st = settings[id] || {};
        const disabled = st.state === 0 || (Array.isArray(st.disable_reasons) ? st.disable_reasons.length > 0 : !!st.disable_reasons);
        if (!list.find((e) => e.id === id)) list.push({ id, name, version: man.version || '', enabled: !disabled, profile: prof });
      } catch {}
    }
  }
  list.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
  return { at: Date.now(), sig, list };
}

/** Ask an app to quit politely, the same as choosing Quit from its menu. */
async function quitApp(bundlePath, name, pids) {
  if (bundlePath) {
    const r = await jxa('function run(a){ Application(a[0]).quit(); return "ok"; }', [bundlePath]);
    if (r.ok) return { ok: true };
  }
  let n = 0, lastErr = '';
  for (const pid of pids || []) { try { process.kill(pid, 'SIGTERM'); n++; } catch (e) { lastErr = e.code === 'EPERM' ? `${name} belongs to macOS or another user.` : e.message; } }
  return n ? { ok: true } : { ok: false, error: lastErr || `Could not quit ${name}.` };
}

module.exports = { Browsers, quitApp, CHROMIUM };
