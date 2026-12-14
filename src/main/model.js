'use strict';
// Groups raw connections into "strings": one string per (app, remote server).
// Adds speeds, names and the plain language the interface shows.

const dns = require('dns').promises;
const E = require('./enrich');
const { serviceOf, APP_WHAT, VITAL_APPS, BROWSERS } = require('./services');

class Model {
  constructor({ reverseDns = true } = {}) {
    this.prev = new Map();      // conn key -> { bin, bout, t, rin, rout }
    this.firstSeen = new Map(); // strand id -> ms
    this.rdns = new Map();      // ip -> hostname | null | 'pending'
    this.reverseDns = reverseDns;
    this.rdnsQueue = 0;
  }

  lookup(ip) {
    if (!this.reverseDns || this.rdns.has(ip) || this.rdnsQueue > 6) return;
    if (E.ipScope(ip) !== 'internet') { this.rdns.set(ip, null); return; }
    if (this.rdns.size > 4000) { let n = 1000; for (const k of this.rdns.keys()) { this.rdns.delete(k); if (--n <= 0) break; } }
    this.rdns.set(ip, 'pending'); this.rdnsQueue++;
    const timer = new Promise((r) => setTimeout(() => r(null), 2500));
    Promise.race([dns.reverse(ip).then((n) => n[0] || null).catch(() => null), timer])
      .then((h) => { this.rdns.set(ip, h); this.rdnsQueue--; });
  }

  host(ip) { const h = this.rdns.get(ip); return h && h !== 'pending' ? h : null; }

  /** conns: output of collect.snapshot (optionally with dnsName / flow from Advanced mode). */
  build(conns, { mode = 'regular', now = Date.now() } = {}) {
    const strands = new Map();
    const seenKeys = new Set();

    for (const c of conns) {
      const scope = c.live ? 'internet' : E.ipScope(c.remote.ip);
      if (scope === 'loopback' || scope === 'multicast') continue;
      if (!c.remote.port && c.proto === 'tcp') continue;
      if (c.state && /LISTEN|CLOSED|TIME_WAIT/.test(c.state)) continue;
      seenKeys.add(c.key);

      // Speed from the difference since last time.
      const p = this.prev.get(c.key);
      let rin = 0, rout = 0;
      if (p && c.bytesIn !== undefined) {
        const dt = Math.max(0.25, (now - p.t) / 1000);
        rin = Math.max(0, (c.bytesIn - p.bin) / dt); rout = Math.max(0, (c.bytesOut - p.bout) / dt);
        rin = p.rin * 0.35 + rin * 0.65; rout = p.rout * 0.35 + rout * 0.65; // smooth
      }
      this.prev.set(c.key, { bin: c.bytesIn || 0, bout: c.bytesOut || 0, t: now, rin, rout });

      const app = E.friendlyApp(c.cmd);
      // a UDP door with many far ends is a call only in a normal app; for macOS and VPNs it is housekeeping or the tunnel
      if (c.live && (app.system || app.keep || c.user === 'root' || /^_/.test(c.user || '') || VITAL_APPS.has(app.name))) continue;
      // split by service, so one Google address used by YouTube and Gmail becomes two strings
      const name = (c.flow && c.flow.sni) || (c.flow && c.flow.http && c.flow.http.host) || c.dnsName || null;
      const svc = serviceOf(name);
      const id = `${app.name}|${c.remote.ip}${svc ? `|${svc.name}` : name ? `|${E.siteOf(name)}` : ''}`;
      let s = strands.get(id);
      if (!s) {
        if (!this.firstSeen.has(id)) this.firstSeen.set(id, now);
        if (!c.live) this.lookup(c.remote.ip);
        s = {
          id, app: app.name, rawNames: new Set(), pids: new Set(), users: new Set(),
          system: app.system || (!app.thirdParty && (c.user === 'root' || /^_/.test(c.user || ''))),
          keep: app.keep || null, appWhat: app.what || null, live: !!c.live,
          remoteIp: c.remote.ip, scope, connections: [], ports: new Map(),
          rateIn: 0, rateOut: 0, totalIn: 0, totalOut: 0,
          sni: null, dnsName: name, alpn: new Set(), ech: false, tlsSeen: false, http: [],
          firstSeen: this.firstSeen.get(id),
        };
        strands.set(id, s);
      }
      if (c.cmd) s.rawNames.add(c.cmd);
      if (c.pid) s.pids.add(c.pid);
      if (c.user) s.users.add(c.user);
      s.rateIn += rin; s.rateOut += rout;
      s.totalIn += c.bytesIn || 0; s.totalOut += c.bytesOut || 0;
      s.connections.push({ proto: c.proto, localIp: c.local.ip, localPort: c.local.port, remotePort: c.remote.port, state: c.state || '' });
      const pk = `${c.proto}/${c.remote.port}`;
      if (!s.ports.has(pk)) s.ports.set(pk, { proto: c.proto, port: c.remote.port, ...E.portInfo(c.proto, c.remote.port) });
      if (c.dnsName && !s.dnsName) s.dnsName = c.dnsName;
      if (c.flow) {
        if (c.flow.sni) s.sni = c.flow.sni;
        (c.flow.alpn || []).forEach((a) => s.alpn.add(a));
        if (c.flow.ech) s.ech = true;
        if (c.flow.tls) s.tlsSeen = true;
        if (c.flow.http) s.http.push(c.flow.http);
      }
    }

    // Forget speeds for connections that ended.
    for (const k of this.prev.keys()) if (!seenKeys.has(k)) this.prev.delete(k);

    const out = [];
    for (const s of strands.values()) {
      const hostname = s.live ? null : this.host(s.remoteIp);
      const domain = s.sni || s.dnsName || (s.http[0] && s.http[0].host) || null;
      const owner = s.live ? null : E.ownerFromHost(domain) || E.ownerFromHost(hostname) || E.ownerFromIp(s.remoteIp);
      const ports = [...s.ports.values()];

      let encrypted = 'unknown', encWhy = 'We can only guess from the door (port) it uses.';
      if (s.http.length) { encrypted = 'no'; encWhy = 'Advanced mode saw readable web traffic on this string.'; }
      else if (s.tlsSeen) { encrypted = 'yes'; encWhy = 'Advanced mode saw this connection start a secure TLS handshake.'; }
      else if (ports.some((p) => p.encrypted === 'no')) { encrypted = 'no'; encWhy = `It uses ${ports.find((p) => p.encrypted === 'no').meaning}, which is normally not encrypted.`; }
      else if (ports.length && ports.every((p) => p.encrypted === 'yes')) { encrypted = 'yes'; encWhy = `It uses ${ports[0].meaning}, which is encrypted.`; }

      const v = {
        id: s.id, app: s.app, rawNames: [...s.rawNames], pids: [...s.pids], users: [...s.users], system: !!s.system,
        remoteIp: s.remoteIp, scope: s.scope, hostname, domain, owner,
        sni: s.sni, dnsName: s.dnsName, alpn: [...s.alpn], ech: s.ech, http: s.http.slice(0, 5),
        ports, connections: s.connections, count: s.connections.length,
        rateIn: s.rateIn, rateOut: s.rateOut, totalIn: s.totalIn, totalOut: s.totalOut,
        encrypted, encWhy, firstSeen: s.firstSeen, mode,
        category: s.scope === 'local' ? 'local' : encrypted === 'yes' ? 'secure' : encrypted === 'no' ? 'plain' : 'unknown',
      };
      v.remoteLabel = E.remoteLabel(v);
      v.sentence = E.sentence(v);
      v.security = E.securityLine(encrypted, s.scope);
      v.rateText = { in: E.humanRate(v.rateIn), out: E.humanRate(v.rateOut) };
      v.totalText = { in: E.humanBytes(v.totalIn), out: E.humanBytes(v.totalOut) };
      v.purpose = ports.map((p) => p.meaning).filter((x, i, a) => a.indexOf(x) === i).join(', ');
      // which group this string belongs to inside its app
      const svc = serviceOf(domain);
      const ownerShort = owner ? owner.replace(/\s*\(.*\)$/, '') : null;
      const tailnet = s.scope === 'carrier' && s.keep === 'vpn';
      v.group = svc ? svc.name : domain ? E.siteOf(domain) : s.scope === 'local' ? 'Your network' : tailnet ? 'Your other devices'
        : ownerShort ? `${ownerShort} servers` : 'Unnamed servers';
      v.groupKind = svc ? svc.kind : domain ? 'site' : s.scope === 'local' || tailnet ? 'local' : 'unknown';
      v.groupWhat = svc ? svc.what : domain ? 'A website or online service.'
        : s.scope === 'local' ? 'Devices in your home or office, like your router or printer.'
        : tailnet ? `Your own phones, computers and servers, reached privately through ${s.app}.`
        : ownerShort ? `Servers rented from ${ownerShort}. Many apps and websites run on them, so the owner alone doesn't say which service this is.`
        : mode === 'regular' ? `${s.app} is connected to these, but macOS doesn't tell apps which website a connection is for. Advanced mode can see the real names.`
        : `These connections started before Advanced mode was on, or hide their name. They usually belong to something already open in ${s.app}.`;
      if (tailnet) { v.remoteLabel = `another of your devices on ${s.app}`; v.sentence = `${s.app} is ${E.activityVerb(v.rateIn, v.rateOut)} another of your devices.`; }
      if (s.live) {
        v.live = true; v.group = 'Calls and live media'; v.groupKind = 'site';
        v.groupWhat = 'Live audio or video, like a call or a stream. It goes through one door to several people or servers at once, so there is no single address to show.';
        v.remoteLabel = 'several people or servers at once';
        v.sentence = `${s.app} is ${E.activityVerb(v.rateIn, v.rateOut)} several people or servers at once, like in a call.`;
        if (v.category === 'unknown' && BROWSERS.includes(s.app)) { v.category = 'secure'; v.encrypted = 'yes'; v.encWhy = 'Calls in browsers and chat apps are always encrypted (WebRTC requires it).'; v.security = E.securityLine('yes', 'internet'); }
      }
      v.vital = !!(s.system || VITAL_APPS.has(s.app) || s.keep);
      v.vitalWhy = s.system || VITAL_APPS.has(s.app) ? 'system' : s.keep || null;
      out.push(v);
    }

    for (const id of this.firstSeen.keys()) if (!strands.has(id) && now - this.firstSeen.get(id) > 600000) this.firstSeen.delete(id);

    const apps = {};
    for (const s of out) {
      const raw = strands.get(s.id);
      const a = apps[s.app] || (apps[s.app] = { name: s.app, system: s.system, vital: s.vital, vitalWhy: s.vitalWhy, browser: BROWSERS.includes(s.app),
        what: APP_WHAT[s.app] || (raw && raw.appWhat) || (s.system ? 'Part of macOS.' : 'An app on your Mac.'), pids: [], strands: 0, rateIn: 0, rateOut: 0 });
      for (const p of s.pids) if (!a.pids.includes(p)) a.pids.push(p);
      a.strands++; a.rateIn += s.rateIn; a.rateOut += s.rateOut;
    }
    const totals = out.reduce((t, s) => ({ in: t.in + s.rateIn, out: t.out + s.rateOut, conns: t.conns + s.count }), { in: 0, out: 0, conns: 0 });
    totals.inText = E.humanRate(totals.in); totals.outText = E.humanRate(totals.out);
    totals.strands = out.length; totals.apps = Object.keys(apps).length;
    return { strands: out, apps: Object.values(apps), totals };
  }
}

module.exports = { Model };
