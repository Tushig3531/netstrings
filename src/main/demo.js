'use strict';
// Realistic fake traffic for demo mode and for testing the visuals off a Mac.

const PLAN = [
  // cmd, user, remote ip, port, proto, typical down B/s, up B/s, sni / dns name
  ['Google Chrome Helper', 'me', '142.250.72.14', 443, 'tcp', 380000, 9000, 'www.youtube.com'],
  ['Google Chrome Helper', 'me', '142.250.72.110', 443, 'udp', 120000, 4000, 'rr3---sn-a5mekn6s.googlevideo.com'],
  ['Google Chrome Helper', 'me', '151.101.1.140', 443, 'tcp', 6000, 900, 'www.reddit.com'],
  ['Google Chrome Helper', 'me', '104.18.32.47', 443, 'tcp', 1500, 300, 'claude.ai'],
  ['Google Chrome Helper', 'me', '93.184.215.14', 80, 'tcp', 800, 400, 'neverssl.com', true],
  ['Spotify', 'me', '35.186.224.25', 4070, 'tcp', 42000, 600, 'ap-gew4.spotify.com'],
  ['Spotify', 'me', '199.232.210.248', 443, 'tcp', 3000, 200, 'i.scdn.co'],
  ['Slack Helper', 'me', '3.94.64.12', 443, 'tcp', 400, 300, 'wss-primary.slack.com'],
  ['Slack Helper', 'me', '13.224.14.82', 443, 'tcp', 1200, 100, 'a.slack-edge.com'],
  ['Mail', 'me', '17.42.251.41', 993, 'tcp', 200, 80, 'p71-imap.mail.me.com'],
  ['Code Helper (Plugin)', 'me', '140.82.112.25', 443, 'tcp', 900, 600, 'api.github.com'],
  ['Code Helper (Plugin)', 'me', '13.107.5.80', 443, 'tcp', 300, 200, 'marketplace.visualstudio.com'],
  ['Discord Helper', 'me', '162.159.135.234', 443, 'tcp', 2500, 900, 'gateway.discord.gg'],
  ['zoom.us', 'me', '170.114.10.81', 8801, 'udp', 0, 0, 'zoomus.zoom.us'],
  ['Splunk', 'me', '192.168.1.42', 8089, 'tcp', 4000, 9000, null],
  ['Dropbox', 'me', '162.125.6.18', 443, 'tcp', 100, 2600, 'bolt.dropbox.com'],
  ['apsd', 'root', '17.57.144.84', 5223, 'tcp', 30, 20, 'courier.push.apple.com'],
  ['cloudd', 'me', '17.248.185.66', 443, 'tcp', 600, 1800, 'gateway.icloud.com'],
  ['nsurlsessiond', 'me', '23.215.0.136', 443, 'tcp', 90000, 500, 'updates.cdn-apple.com'],
  ['mDNSResponder', '_mdnsresponder', '192.168.1.1', 53, 'udp', 120, 80, null],
  ['timed', 'root', '17.253.4.125', 123, 'udp', 10, 10, 'time.apple.com'],
  ['trustd', 'root', '17.253.17.201', 80, 'tcp', 300, 100, 'ocsp2.apple.com', true],
  ['rapportd', 'me', '192.168.1.23', 49152, 'tcp', 50, 50, null],
  ['identityservicesd', 'me', '17.57.146.68', 5223, 'tcp', 40, 30, 'identity.ess.apple.com'],
  ['WhatsApp', 'me', '157.240.22.54', 443, 'tcp', 700, 500, 'g.whatsapp.net'],
  ['Claude', 'me', '160.79.104.10', 443, 'tcp', 2400, 1300, 'api.anthropic.com'],
];

class Demo {
  constructor() {
    this.t0 = Date.now();
    this.state = PLAN.map((p, i) => ({ p, bin: 0, bout: 0, alive: Math.random() > 0.1, lp: 50000 + i * 7 }));
  }
  snapshot(advanced, cutIps = new Set()) {
    const t = (Date.now() - this.t0) / 1000;
    const conns = [];
    this.state.forEach((s, i) => {
      if (Math.random() < 0.015) s.alive = !s.alive; // strings come and go
      if (i < 6) s.alive = true;
      const [cmd, user, ip, port, proto, din, dout, name, plain] = s.p;
      if (!s.alive || cutIps.has(ip)) return;
      if (!advanced && (user === 'root' || user.startsWith('_'))) return; // regular mode cannot see these
      const wave = 0.5 + 0.5 * Math.sin(t * (0.3 + (i % 5) * 0.17) + i);
      const burst = Math.random() < 0.05 ? 6 : 1;
      s.bin += din * wave * burst * 1.5 + Math.random() * 40;
      s.bout += dout * wave * 1.5 + Math.random() * 20;
      const c = {
        key: `${proto}|192.168.1.10:${s.lp}|${ip}:${port}`, pid: 400 + i * 13, cmd, user, proto,
        local: { ip: '192.168.1.10', port: s.lp }, remote: { ip, port }, state: proto === 'tcp' ? 'ESTABLISHED' : '',
        bytesIn: Math.round(s.bin), bytesOut: Math.round(s.bout),
      };
      if (advanced && name) {
        c.dnsName = name;
        if (plain) c.flow = { http: { method: 'GET', host: name, path: i === 4 ? '/online' : '/MFQwUjBQME4wTDAJBgUrDgMCGgUABBS', userAgent: 'Mozilla/5.0' } };
        else if (port === 443 || port === 993) c.flow = { sni: name, alpn: proto === 'udp' ? ['h3'] : ['h2', 'http/1.1'], tls: true, tls13: true };
      }
      conns.push(c);
    });
    return conns;
  }
}

module.exports = { Demo };

// ---------- fake browser tabs and extensions, quitting and closing in demo mode ----------
const { serviceOf } = require('./services');
const { friendlyApp, siteOf } = require('./enrich');
PLAN.push(
  ['Google Chrome Helper', 'me', '157.240.22.19', 443, 'tcp', 900, 400, 'edge-chat.messenger.com'],
  ['Google Chrome Helper', 'me', '157.240.22.35', 443, 'tcp', 22000, 300, 'static.xx.fbcdn.net'],
  ['Google Chrome Helper', 'me', '142.250.72.130', 443, 'tcp', 6000, 1200, 'securepubads.g.doubleclick.net'],
  ['Google Chrome Helper', 'me', '142.250.72.142', 443, 'tcp', 200, 2400, 'www.google-analytics.com'],
  ['Google Chrome Helper', 'me', '142.250.72.163', 443, 'tcp', 30000, 500, 'www.gstatic.com'],
  ['Google Chrome Helper', 'me', '142.250.72.174', 443, 'tcp', 300, 200, 'clients4.google.com'],
  ['Brave Browser Helper', 'me', '2600:9000:2007:7800:12:bd7a:5b00:93a1', 443, 'tcp', 0, 0, null],
  ['Brave Browser Helper', 'me', '104.16.249.249', 443, 'tcp', 2500, 300, 'search.brave.com'],
  ['io.tailscale.ipn.macsys.network', 'root', '100.101.12.7', 41641, 'udp', 1800, 900, null],
  ['io.tailscale.ipn.macsys.network', 'root', '100.88.4.21', 41641, 'udp', 40, 30, null],
  ['io.tailscale.ipn.macsys.network', 'root', '192.200.0.104', 443, 'tcp', 60, 40, 'derp12-all.tailscale.com'],
  ['io.tailscale.ipn.macsys.network', 'root', '3.33.153.84', 443, 'tcp', 20, 20, 'controlplane.tailscale.com'],
);
const DEMO_TABS = {
  'Google Chrome': [
    { w: 1, t: 11, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Never Gonna Give You Up - YouTube' },
    { w: 1, t: 12, url: 'https://www.messenger.com/t/1029384756', title: 'Messenger' },
    { w: 1, t: 13, url: 'https://www.reddit.com/r/cybersecurity/', title: 'r/cybersecurity' },
    { w: 2, t: 21, url: 'http://neverssl.com/online', title: 'NeverSSL' },
  ],
};
const DEMO_EXT = {
  'Google Chrome': [
    { id: 'cjpalhdlnbpafiamejdnhcphjbkeiagm', name: 'uBlock Origin', version: '1.61.0', enabled: true },
    { id: 'kbfnbcaeplbcioakkpcpgfkobkghlhen', name: 'Grammarly', version: '14.1210', enabled: true },
    { id: 'ghbmnnjooekpmoecnnnilnnbdlolhkhi', name: 'Google Docs Offline', version: '1.84', enabled: false },
  ],
};
Demo.prototype.tabsFor = function (browser) {
  this.closedTabs = this.closedTabs || new Set();
  return (DEMO_TABS[browser] || []).filter((t) => !this.closedTabs.has(t.t)).map((x) => {
    const host = new URL(x.url).hostname, svc = serviceOf(host);
    return { ...x, host, service: svc ? svc.name : siteOf(host), site: siteOf(host) };
  });
};
Demo.prototype.extensionsFor = (browser) => DEMO_EXT[browser] || [];
Demo.prototype.quit = function (app) { (this.gone = this.gone || new Map()).set('app:' + app, Date.now()); };
Demo.prototype.closeTabs = function (browser, tabs) {
  this.closedTabs = this.closedTabs || new Set();
  for (const t of tabs) {
    this.closedTabs.add(t.t);
    const tab = (DEMO_TABS[browser] || []).find((x) => x.t === t.t);
    if (tab) { const svc = serviceOf(new URL(tab.url).hostname); (this.gone = this.gone || new Map()).set('svc:' + (svc ? svc.name : siteOf(new URL(tab.url).hostname)), Date.now()); }
  }
};
const baseSnapshot = Demo.prototype.snapshot;
Demo.prototype.snapshot = function (advanced, cutIps) {
  const gone = this.gone || new Map();
  for (const [k, t] of gone) if (Date.now() - t > 25000) gone.delete(k); // apps come back after a while in the demo
  return baseSnapshot.call(this, advanced, cutIps).filter((c) => {
    if (gone.has('app:' + friendlyApp(c.cmd).name)) return false;
    const svc = serviceOf(c.dnsName); const g = svc ? svc.name : c.dnsName ? siteOf(c.dnsName) : null;
    return !(g && gone.has('svc:' + g));
  });
};
