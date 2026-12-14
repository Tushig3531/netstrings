'use strict';
// Turns raw connection facts into plain language a non expert can read.

const net = require('net');

// ---------- IP helpers ----------

function expandV6(ip) {
  ip = ip.replace(/^\[|\]$/g, '').split('%')[0];
  if (ip.includes('.')) {
    // IPv4 mapped tail
    const i = ip.lastIndexOf(':');
    const v4 = ip.slice(i + 1).split('.').map(Number);
    ip = ip.slice(0, i + 1) + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
  }
  let [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const fill = tail !== undefined ? new Array(8 - h.length - t.length).fill('0') : [];
  return [...h, ...fill, ...t].map(g => parseInt(g || '0', 16));
}

function compressV6(groups) {
  let best = -1, bestLen = 0;
  for (let i = 0; i < 8;) {
    if (groups[i] === 0) {
      let j = i; while (j < 8 && groups[j] === 0) j++;
      if (j - i > bestLen && j - i > 1) { best = i; bestLen = j - i; }
      i = j;
    } else i++;
  }
  const hex = groups.map(g => g.toString(16));
  if (best < 0) return hex.join(':');
  return hex.slice(0, best).join(':') + '::' + hex.slice(best + bestLen).join(':');
}

/** Canonical form so lsof, nettop and the packet parser agree. */
function normalizeIp(ip) {
  if (!ip) return ip;
  ip = ip.replace(/^\[|\]$/g, '').split('%')[0];
  if (net.isIPv4(ip)) return ip;
  if (ip.toLowerCase().startsWith('::ffff:') && net.isIPv4(ip.slice(7))) return ip.slice(7);
  try { return compressV6(expandV6(ip)); } catch { return ip.toLowerCase(); }
}

function v4ToInt(ip) { return ip.split('.').reduce((a, o) => (a * 256) + Number(o), 0); }
function inV4(ip, cidr) {
  const [base, bits] = cidr.split('/');
  const mask = bits === '0' ? 0 : (0xFFFFFFFF << (32 - Number(bits))) >>> 0;
  return ((v4ToInt(ip) & mask) >>> 0) === ((v4ToInt(base) & mask) >>> 0);
}

const memo = (fn, max = 5000) => {
  const cache = new Map();
  return (k) => {
    if (cache.has(k)) return cache.get(k);
    const v = fn(k);
    if (cache.size >= max) cache.delete(cache.keys().next().value);
    cache.set(k, v);
    return v;
  };
};

function ipScope(ip) {
  ip = normalizeIp(ip);
  if (net.isIPv4(ip)) {
    if (inV4(ip, '127.0.0.0/8')) return 'loopback';
    if (inV4(ip, '10.0.0.0/8') || inV4(ip, '172.16.0.0/12') || inV4(ip, '192.168.0.0/16')) return 'local';
    if (inV4(ip, '169.254.0.0/16')) return 'local';
    if (inV4(ip, '100.64.0.0/10')) return 'carrier';
    if (inV4(ip, '224.0.0.0/4')) return 'multicast';
    return 'internet';
  }
  const g = expandV6(ip);
  if (g.every((x, i) => (i < 7 ? x === 0 : x === 1))) return 'loopback';
  if ((g[0] & 0xffc0) === 0xfe80) return 'local';
  if ((g[0] & 0xfe00) === 0xfc00) return 'local';
  if ((g[0] & 0xff00) === 0xff00) return 'multicast';
  return 'internet';
}

// Big, stable address blocks we can name without any lookup.
const KNOWN_V4_BLOCKS = [
  ['17.0.0.0/8', 'Apple'],
  ['8.8.8.0/24', 'Google (DNS)'], ['8.8.4.0/24', 'Google (DNS)'],
  ['142.250.0.0/15', 'Google'], ['172.217.0.0/16', 'Google'], ['216.58.192.0/19', 'Google'],
  ['74.125.0.0/16', 'Google'], ['173.194.0.0/16', 'Google'], ['209.85.128.0/17', 'Google'],
  ['1.1.1.0/24', 'Cloudflare (DNS)'], ['1.0.0.0/24', 'Cloudflare (DNS)'],
  ['104.16.0.0/13', 'Cloudflare'], ['172.64.0.0/13', 'Cloudflare'], ['162.158.0.0/15', 'Cloudflare'],
  ['157.240.0.0/16', 'Meta (Facebook, Instagram, WhatsApp)'], ['31.13.64.0/18', 'Meta (Facebook, Instagram, WhatsApp)'],
  ['140.82.112.0/20', 'GitHub'], ['151.101.0.0/16', 'Fastly'],
  ['13.107.0.0/16', 'Microsoft'], ['20.0.0.0/8', 'Microsoft Azure'], ['52.96.0.0/12', 'Microsoft'],
  ['35.186.224.0/20', 'Spotify'],
  ['23.0.0.0/12', 'Akamai'], ['104.64.0.0/10', 'Akamai'],
  ['13.32.0.0/15', 'Amazon CloudFront (content delivery)'], ['13.224.0.0/14', 'Amazon CloudFront (content delivery)'],
  ['99.84.0.0/16', 'Amazon CloudFront (content delivery)'], ['143.204.0.0/16', 'Amazon CloudFront (content delivery)'],
  ['54.230.0.0/16', 'Amazon CloudFront (content delivery)'], ['54.239.128.0/18', 'Amazon CloudFront (content delivery)'],
  ['205.251.192.0/19', 'Amazon CloudFront (content delivery)'],
  ['54.0.0.0/8', 'Amazon Web Services'], ['3.0.0.0/8', 'Amazon Web Services'],
  ['52.0.0.0/11', 'Amazon Web Services'], ['52.32.0.0/11', 'Amazon Web Services'], ['52.64.0.0/12', 'Amazon Web Services'],
  ['159.89.0.0/16', 'DigitalOcean (cloud hosting)'], ['167.99.0.0/16', 'DigitalOcean (cloud hosting)'], ['138.68.0.0/16', 'DigitalOcean (cloud hosting)'],
  ['45.33.0.0/17', 'Linode (cloud hosting)'], ['139.162.0.0/16', 'Linode (cloud hosting)'], ['172.104.0.0/15', 'Linode (cloud hosting)'],
  ['18.160.0.0/15', 'Amazon CloudFront (content delivery)'], ['18.164.0.0/15', 'Amazon CloudFront (content delivery)'],
  ['100.24.0.0/13', 'Amazon Web Services'], ['44.192.0.0/11', 'Amazon Web Services'], ['34.192.0.0/10', 'Amazon Web Services'],
  ['57.144.0.0/14', 'Meta (Facebook, Instagram, WhatsApp)'], ['129.134.0.0/16', 'Meta (Facebook, Instagram, WhatsApp)'],
  ['160.79.104.0/23', 'Anthropic (Claude)'],
  ['199.38.180.0/22', 'Tailscale'],
  ['45.32.0.0/16', 'Vultr (cloud hosting)'], ['5.9.0.0/16', 'Hetzner (cloud hosting)'], ['88.198.0.0/16', 'Hetzner (cloud hosting)'],
];

const V4_BLOCKS = KNOWN_V4_BLOCKS.map(([cidr, name]) => {
  const [base, bits] = cidr.split('/');
  const mask = bits === '0' ? 0 : (0xFFFFFFFF << (32 - Number(bits))) >>> 0;
  return { net: (v4ToInt(base) & mask) >>> 0, mask, name };
});

const HOST_OWNERS = [
  [/1e100\.net$|google(usercontent|apis|video)?\.com$|gstatic\.com$|googleapis\.com$|youtube\.com$|ytimg\.com$|ggpht\.com$|doubleclick\.net$/i, 'Google'],
  [/apple\.com$|icloud\.com$|aaplimg\.com$|apple-dns\.net$|cdn-apple\.com$|mzstatic\.com$|apple\.news$/i, 'Apple'],
  [/amazonaws\.com$|aws\.amazon\.com$/i, 'Amazon Web Services'],
  [/cloudfront\.net$/i, 'Amazon CloudFront (content delivery)'],
  [/amazon\.com$|media-amazon\.com$/i, 'Amazon'],
  [/akamai(technologies|edge|hd)?\.(net|com)$|akamaized\.net$|edgekey\.net$|edgesuite\.net$/i, 'Akamai (content delivery)'],
  [/fastly(\.net|lb\.net)$/i, 'Fastly (content delivery)'],
  [/cloudflare(\.com|\.net)?$/i, 'Cloudflare'],
  [/facebook\.(com|net)$|fbcdn\.net$|instagram\.com$|whatsapp\.(net|com)$|messenger\.com$|threads\.net$/i, 'Meta (Facebook, Instagram, WhatsApp)'],
  [/microsoft\.com$|msedge\.net$|azure(edge)?\.(net|com)$|office(365)?\.(com|net)$|live\.com$|windows\.net$|skype\.com$/i, 'Microsoft'],
  [/github\.(com|io)$|githubusercontent\.com$/i, 'GitHub'],
  [/spotify\.com$|scdn\.co$|spotifycdn\.com$/i, 'Spotify'],
  [/slack(-edge)?\.com$|slack-msgs\.com$/i, 'Slack'],
  [/zoom\.us$/i, 'Zoom'],
  [/discord(app)?\.(com|gg|net)$/i, 'Discord'],
  [/dropbox(api)?\.com$/i, 'Dropbox'],
  [/netflix\.com$|nflxvideo\.net$|nflxso\.net$/i, 'Netflix'],
  [/anthropic\.com$|claude\.ai$/i, 'Anthropic (Claude)'],
  [/openai\.com$/i, 'OpenAI'],
  [/twitter\.com$|x\.com$|twimg\.com$/i, 'X (Twitter)'],
  [/linkedin\.com$|licdn\.com$/i, 'LinkedIn'],
  [/adobe\.(com|io)$/i, 'Adobe'],
  [/splunk(cloud)?\.com$/i, 'Splunk'],
  [/tailscale\.(com|io)$|ts\.net$/i, 'Tailscale'],
  [/brave(software)?\.com$/i, 'Brave'],
];

function ownerFromHost(host) {
  if (!host) return null;
  for (const [re, name] of HOST_OWNERS) if (re.test(host)) return name;
  return null;
}

// IPv6 blocks, matched on the address as macOS prints it (compressed, lower case)
const V6_PREFIXES = [
  [/^2620:149:|^2403:300:|^2a01:b74[0-7]:/i, 'Apple'],
  [/^2607:f8b0:|^2a00:1450:|^2404:6800:|^2001:4860:/i, 'Google'],
  [/^2a03:2880:/i, 'Meta (Facebook, Instagram, WhatsApp)'],
  [/^2606:4700:|^2803:f800:|^2a06:98c[0-7]:|^2400:cb00:/i, 'Cloudflare'],
  [/^2600:900[0-9a-f]:/i, 'Amazon CloudFront (content delivery)'],
  [/^2600:1f[0-9a-f]{2}:|^2406:da[0-9a-f]{2}:|^2a05:d0[0-7][0-9a-f]:/i, 'Amazon Web Services'],
  [/^2a04:4e4[0-7]:/i, 'Fastly (content delivery)'],
  [/^2600:14[0-9a-f]{2}:|^2a02:26f[0-7]:/i, 'Akamai (content delivery)'],
  [/^2620:1ec:|^2603:10[0-9a-f]{2}:|^2a01:111:/i, 'Microsoft'],
  [/^2607:6bc0:/i, 'Anthropic (Claude)'],
  [/^2606:b740:/i, 'Tailscale'],
  [/^2600:3c[0-9a-f]{2}:/i, 'Linode (cloud hosting)'],
  [/^2604:a880:/i, 'DigitalOcean (cloud hosting)'],
  [/^2001:19f0:/i, 'Vultr (cloud hosting)'],
  [/^2a01:4f[89]:/i, 'Hetzner (cloud hosting)'],
  [/^2001:41d0:/i, 'OVH (cloud hosting)'],
];

function ownerFromIp(ip) {
  ip = normalizeIp(ip);
  if (!net.isIPv4(ip)) {
    for (const [re, name] of V6_PREFIXES) if (re.test(ip)) return name;
    return null;
  }
  const n = v4ToInt(ip);
  for (const b of V4_BLOCKS) if (((n & b.mask) >>> 0) === b.net) return b.name;
  return null;
}

// ---------- Ports ----------

const PORTS = {
  tcp: {
    443: ['secure web traffic (HTTPS)', 'yes'], 80: ['regular web traffic (HTTP)', 'no'],
    5223: ['Apple push notifications', 'yes'], 5228: ['Google push notifications', 'yes'],
    993: ['reading email securely (IMAPS)', 'yes'], 143: ['reading email (IMAP)', 'maybe'],
    995: ['reading email securely (POP3S)', 'yes'], 110: ['reading email (POP3)', 'no'],
    465: ['sending email securely', 'yes'], 587: ['sending email', 'maybe'], 25: ['mail server to mail server', 'maybe'],
    22: ['remote login (SSH)', 'yes'], 23: ['remote login (Telnet)', 'no'], 21: ['file transfer (FTP)', 'no'],
    853: ['private name lookups (DNS over TLS)', 'yes'], 53: ['name lookups (DNS)', 'no'],
    3389: ['remote desktop', 'yes'], 5900: ['screen sharing (VNC)', 'maybe'],
    8080: ['web traffic on a side door (HTTP alt)', 'maybe'], 8443: ['secure web on a side door', 'yes'],
    4070: ['Spotify streaming', 'yes'], 3478: ['calls and video (STUN)', 'maybe'],
    1883: ['smart device messages (MQTT)', 'no'], 8883: ['smart device messages, secure (MQTT)', 'yes'],
    7000: ['AirPlay', 'maybe'], 445: ['file sharing (SMB)', 'maybe'], 548: ['file sharing (AFP)', 'maybe'],
    631: ['printing (IPP)', 'maybe'], 9000: ['local developer tools', 'maybe'], 8089: ['Splunk management', 'yes'],
  },
  udp: {
    443: ['fast secure web traffic (QUIC)', 'yes'], 53: ['name lookups (DNS)', 'no'], 123: ['clock sync (NTP)', 'no'],
    5353: ['finding nearby devices (Bonjour)', 'no'], 1900: ['finding smart devices (SSDP)', 'no'],
    3478: ['calls and video (STUN)', 'maybe'], 3479: ['calls and video', 'maybe'], 3480: ['calls and video', 'maybe'],
    4500: ['VPN or Wi Fi calling (IPsec)', 'yes'], 500: ['VPN setup (IKE)', 'yes'], 51820: ['VPN (WireGuard)', 'yes'],
    67: ['getting a network address (DHCP)', 'no'], 68: ['getting a network address (DHCP)', 'no'],
    19302: ['Google Meet calls', 'yes'], 8801: ['Zoom calls', 'yes'], 41641: ['Tailscale direct device links (WireGuard)', 'yes'],
  },
};

function portInfo(proto, port) {
  const p = (proto || '').toLowerCase().startsWith('udp') ? 'udp' : 'tcp';
  const e = PORTS[p][port];
  if (e) return { meaning: e[0], encrypted: e[1] === 'yes' ? 'yes' : e[1] === 'no' ? 'no' : 'unknown' };
  if (p === 'udp' && port >= 16384 && port <= 16403) return { meaning: 'FaceTime audio and video', encrypted: 'yes' };
  return { meaning: port ? `a custom service on door ${port}` : 'an unknown service', encrypted: 'unknown' };
}

// ---------- Apps ----------

const SYSTEM_PROCS = {
  apsd: 'Apple Push Notifications', mDNSResponder: 'Name lookup service', trustd: 'Certificate checker',
  nsurlsessiond: 'Background downloads', cloudd: 'iCloud sync', bird: 'iCloud Drive', rapportd: 'Nearby Apple devices',
  identityservicesd: 'iMessage and FaceTime identity', imagent: 'Messages', akd: 'Apple ID sign in',
  softwareupdated: 'Software Update', timed: 'Clock sync', ntpd: 'Clock sync', configd: 'Network setup',
  sharingd: 'AirDrop and sharing', 'com.apple.WebKit.Networking': 'Safari web engine', locationd: 'Location services',
  parsecd: 'Spotlight and Siri suggestions', assistantd: 'Siri', remindd: 'Reminders sync', CalendarAgent: 'Calendar sync',
  accountsd: 'Internet accounts', AMPLibraryAgent: 'Music library', commerce: 'App Store', storedownloadd: 'App Store downloads',
  'com.apple.geod': 'Maps data', geod: 'Maps data', mobileassetd: 'System downloads', syspolicyd: 'App security checks',
  netbiosd: 'Windows file sharing discovery', airportd: 'Wi Fi', symptomsd: 'Network diagnostics', launchd: 'System launcher',
  ControlCenter: 'Control Center', WiFiAgent: 'Wi Fi', remoted: 'Device connections', kernel_task: 'macOS kernel',
  'com.apple.Safari.SafeBrowsing.Service': 'Safari safe browsing', SafariBookmarksSyncAgent: 'Safari sync',
  photolibraryd: 'Photos sync', cloudphotod: 'iCloud Photos', findmydeviced: 'Find My', searchpartyd: 'Find My network',
  homed: 'Home app', mediaremoted: 'Media remote', UserEventAgent: 'System events', biomesyncd: 'Device usage sync',
  'Google Chrome Helper': 'Google Chrome',
};

// Background parts of other companies' apps. They often run as root, but they are not macOS.
// keep: 'vpn' or 'security' means cutting it would drop protection, so NetStrings won't.
const THIRD_PARTY = [
  [/^io\.tailscale\.|^tailscaled$|^IPNExtension$/i, 'Tailscale', 'vpn', 'Private network (VPN). Links your own devices to each other securely.'],
  [/wireguard/i, 'WireGuard', 'vpn', 'VPN. Sends your traffic through a secure tunnel.'],
  [/nordvpn/i, 'NordVPN', 'vpn', 'VPN. Sends your traffic through a secure tunnel.'],
  [/expressvpn/i, 'ExpressVPN', 'vpn', 'VPN. Sends your traffic through a secure tunnel.'],
  [/protonvpn|ch\.protonvpn/i, 'Proton VPN', 'vpn', 'VPN. Sends your traffic through a secure tunnel.'],
  [/mullvad/i, 'Mullvad VPN', 'vpn', 'VPN. Sends your traffic through a secure tunnel.'],
  [/cisco|anyconnect|vpnagentd/i, 'Cisco Secure Client', 'vpn', 'Work VPN. Connects you to your company network.'],
  [/globalprotect|paloalto/i, 'GlobalProtect', 'vpn', 'Work VPN. Connects you to your company network.'],
  [/cloudflare.*warp|warp-svc/i, 'Cloudflare WARP', 'vpn', 'VPN and private name lookups from Cloudflare.'],
  [/littlesnitch|obdev/i, 'Little Snitch', 'security', 'Firewall. Watches and controls which apps go online.'],
  [/lulu|objective-see/i, 'LuLu', 'security', 'Firewall. Watches and controls which apps go online.'],
  [/crowdstrike|falcon/i, 'CrowdStrike Falcon', 'security', 'Security software, often installed by an employer.'],
  [/malwarebytes/i, 'Malwarebytes', 'security', 'Antivirus.'],
  [/sentinel/i, 'SentinelOne', 'security', 'Security software, often installed by an employer.'],
  [/docker|com\.docker/i, 'Docker', null, 'Runs developer containers.'],
  [/^OneDrive|onedrive/i, 'OneDrive', null, 'File sync.'],
  [/googledrive|Google Drive/i, 'Google Drive', null, 'File sync.'],
];

function friendlyApp(cmd) {
  if (!cmd) return { name: 'Unknown app', system: false };
  const c = cmd.trim();
  for (const [re, name, keep, what] of THIRD_PARTY) if (re.test(c)) return { name, system: false, thirdParty: true, keep, what, raw: c };
  // other reverse domain names (com.company.product.helper) belong to that company's app
  const rd = /^(com|io|org|net|co|me|app|dev)\.([a-z0-9-]+)\.[\w.-]+$/i.exec(c);
  if (rd && rd[2].toLowerCase() !== 'apple') {
    const co = rd[2].replace(/-/g, ' ').replace(/\b\w/g, (x) => x.toUpperCase());
    return { name: co, system: false, thirdParty: true, keep: null, what: `A background part of ${co}.`, raw: c };
  }
  if (SYSTEM_PROCS[c]) return { name: SYSTEM_PROCS[c], system: !/Chrome/.test(c), raw: c };
  // Merge helpers: "Google Chrome Helper (Renderer)" -> "Google Chrome"
  let n = c.replace(/\s+Helper(\s*\(.*\))?$/i, '').replace(/\s+Networking$/i, '')
    .replace(/^com\.apple\.WebKit.*$/, 'Safari web engine').replace(/\.app$/i, '');
  if (/^Code Helper/.test(c) || c === 'Electron') n = c.startsWith('Code') ? 'VS Code' : n;
  const system = /^com\.apple\./.test(c) || /d$/.test(c) && /^[a-z]/.test(c) && c.length < 22;
  return { name: n || c, system, raw: c };
}

// ---------- Words ----------

function humanBytes(b) {
  if (!b || b < 1) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)} ${u[i]}`;
}
function humanRate(bps) { return bps < 1 ? 'idle' : `${humanBytes(bps)}/s`; }

function activityVerb(rateIn, rateOut) {
  const t = rateIn + rateOut;
  if (t < 50) return 'keeping a quiet line open with';
  if (rateIn > rateOut * 4 && rateIn > 20000) return 'downloading from';
  if (rateOut > rateIn * 4 && rateOut > 20000) return 'uploading to';
  if (t > 200000) return 'trading a lot of data with';
  return 'talking with';
}

function remoteLabel(s) {
  if (s.scope === 'local') return 'a device on your own network';
  if (s.scope === 'carrier') return 'a shared address used by VPNs and some internet providers';
  if (s.domain) return s.domain;
  if (s.owner) { const o = s.owner.replace(/\s*\(.*\)$/, ''); return `${/^[AEIOU]/i.test(o) ? 'an' : 'a'} ${o} server`; }
  if (s.hostname) return s.hostname;
  return `a server at ${s.remoteIp}`;
}

function securityLine(enc, scope) {
  if (enc === 'yes') return 'The contents are encrypted, so only the app and that server can read them. Your Wi Fi, your internet provider and this app can still see who is talking and how much.';
  if (enc === 'no') return scope === 'local'
    ? 'This is not encrypted, which is common for devices talking inside a home network.'
    : 'This is not encrypted. Anyone on the path, such as a public Wi Fi owner, could read it.';
  return 'From the outside we cannot tell for sure whether this is encrypted. Most modern apps encrypt by default.';
}

function sentence(s) {
  const who = s.system ? `${s.app} (a built in macOS service)` : s.app;
  return `${who} is ${activityVerb(s.rateIn, s.rateOut)} ${remoteLabel(s)}.`;
}

/** "www.youtube.com" -> "youtube.com", "news.bbc.co.uk" -> "bbc.co.uk" */
function siteOf(host) {
  host = String(host || '').toLowerCase().replace(/\.$/, '');
  if (net.isIP(host)) return host;
  const p = host.split('.');
  if (p.length <= 2) return host;
  const second = p[p.length - 2];
  const twoPart = p[p.length - 1].length === 2 && ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'].includes(second);
  return p.slice(twoPart ? -3 : -2).join('.');
}

const ipScopeM = memo((ip) => ipScope(ip));
const ownerFromIpM = memo((ip) => ownerFromIp(ip));
const ownerFromHostM = memo((h) => ownerFromHost(h));
const friendlyAppM = memo((c) => friendlyApp(c), 2000);

module.exports = {
  siteOf, normalizeIp, ipScope: ipScopeM, ownerFromIp: ownerFromIpM, ownerFromHost: ownerFromHostM, portInfo, friendlyApp: friendlyAppM,
  humanBytes, humanRate, remoteLabel, securityLine, sentence, activityVerb,
};
