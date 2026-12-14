'use strict';
// Reads live connections with tools that ship with macOS.
// Works without root (you see your own apps). Run as root it sees every process.

const { execFile } = require('child_process');
const { normalizeIp } = require('./enrich');

function run(cmd, args, timeout = 6000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
      resolve(err && !stdout ? '' : String(stdout || ''));
    });
  });
}

/** Split "host:port" where host may be IPv4, [IPv6] or IPv6 with a dot port (nettop). */
function splitEndpoint(s, v6DotPort = false) {
  s = s.trim();
  if (s.startsWith('[')) {
    const i = s.indexOf(']');
    return { ip: normalizeIp(s.slice(1, i)), port: Number(s.slice(i + 2)) || 0 };
  }
  const sep = v6DotPort && s.split(':').length > 2 ? '.' : ':';
  const i = s.lastIndexOf(sep);
  if (i < 0) return { ip: normalizeIp(s), port: 0 };
  const port = s.slice(i + 1);
  return { ip: normalizeIp(s.slice(0, i)), port: port === '*' ? 0 : Number(port) || 0 };
}

const key = (proto, l, r) => `${proto}|${l.ip}:${l.port}|${r.ip}:${r.port}`;

/** lsof -F output -> connections with pid, command, state. */
function parseLsof(text) {
  const out = [];
  let pid = 0, cmd = '', user = '', cur = null;
  const flush = () => { if (cur && cur.name && cur.name.includes('->')) out.push(cur); cur = null; };
  for (const line of text.split('\n')) {
    if (!line) continue;
    const f = line[0], v = line.slice(1);
    if (f === 'p') { flush(); pid = Number(v); cmd = ''; user = ''; }
    else if (f === 'c') cmd = v;
    else if (f === 'L') user = v;
    else if (f === 'f') { flush(); cur = { pid, cmd, user }; }
    else if (!cur) continue;
    else if (f === 'P') cur.proto = v.toLowerCase();
    else if (f === 'n') cur.name = v;
    else if (f === 'T' && v.startsWith('ST=')) cur.state = v.slice(3);
  }
  flush();
  return out.map((c) => {
    const [ls, rs] = c.name.split('->');
    const l = splitEndpoint(ls), r = splitEndpoint(rs);
    const proto = c.proto || 'tcp';
    return { key: key(proto, l, r), pid: c.pid, cmd: c.cmd, user: c.user, proto, local: l, remote: r, state: c.state || (proto === 'udp' ? 'ACTIVE' : '') };
  });
}

/**
 * nettop -L 1 -x -n -J bytes_in,bytes_out output.
 * Process rows look like "Google Chrome H.1234", connection rows like
 * "tcp4 192.168.1.5:52344<->17.57.144.5:5223" or "tcp6 fe80::1.5000<->2607:f8b0::1.443".
 */
function parseNettop(text) {
  const lines = text.split('\n').filter(Boolean);
  if (!lines.length) return [];
  // macOS 26 prints ",bytes_in,bytes_out," (name first); older versions put a time column
  // before it ("time,,bytes_in,..."). The name column is the one with an empty header.
  const header = lines[0].split(',');
  let iName = header.indexOf(''), iIn = header.indexOf('bytes_in'), iOut = header.indexOf('bytes_out');
  if (iName < 0 || iName >= iIn) iName = Math.max(0, iIn - 1);
  if (iIn < 0) { iName = 1; iIn = 2; iOut = 3; }
  if (iOut < 0) iOut = iIn + 1;
  const out = [];
  let pid = 0, cmd = '';
  for (const line of lines.slice(1)) {
    const cols = line.split(',');
    const name = cols[iName] || '';
    // macOS 26 also labels HTTP/3 connections "quic4"/"quic6"; they travel over UDP
    const m = /^(tcp|udp|quic)([46])\s+(.+?)<->(.+)$/.exec(name);
    if (!m) {
      const d = name.lastIndexOf('.');
      if (d > 0) { cmd = name.slice(0, d); pid = Number(name.slice(d + 1)) || 0; }
      continue;
    }
    const proto = m[1] === 'tcp' ? 'tcp' : 'udp';
    const v6 = m[2] === '6';
    const l = splitEndpoint(m[3], v6), r = splitEndpoint(m[4], v6);
    const bytesIn = Number(cols[iIn]) || 0, bytesOut = Number(cols[iOut]) || 0;
    if (r.ip === '*' || !r.port) {
      // A UDP door with no single far end: calls and live video (WebRTC) send to many places
      // through one socket. Keep it when it has carried data, skip quiet listeners.
      if (proto === 'udp' && l.ip !== '*' && l.ip !== '' && bytesIn + bytesOut > 0 && !LISTEN_PORTS.has(l.port)) {
        out.push({ key: `live|${pid}`, pid, cmd, proto, local: l, remote: { ip: '*', port: 0 }, live: true, bytesIn, bytesOut });
      }
      continue;
    }
    out.push({ key: key(proto, l, r), pid, cmd, proto, local: l, remote: r, bytesIn, bytesOut });
  }
  return out;
}

// discovery and housekeeping ports that send to everyone and are never a call
const LISTEN_PORTS = new Set([5353, 137, 138, 123, 67, 68, 1900, 3722]);

/** One combined snapshot of live connections (as the current user). */
async function snapshot() {
  const [lsofText, nettopText] = await Promise.all([
    run('/usr/sbin/lsof', ['-nPw', '-i', '+c', '0', '-F', 'pcLfPnT']),
    run('/usr/bin/nettop', ['-L', '1', '-x', '-n', '-J', 'bytes_in,bytes_out'], 8000),
  ]);
  return merge(lsofText, nettopText);
}

/** Combine lsof (who and state) with nettop (bytes). Also used for the root helper's output. */
function merge(lsofText, nettopText) {
  const map = new Map();
  for (const c of parseLsof(lsofText)) map.set(c.key, c);
  // nettop shortens process names ("Google Chrome H"), so borrow the full name lsof gave the same process
  const fullName = new Map();
  for (const c of map.values()) if (c.pid && c.cmd) fullName.set(c.pid, { cmd: c.cmd, user: c.user });
  // second chance: the same app talking to the same server and port, even if the local
  // address is written differently by the two tools (scope ids, wildcard, mapped IPv4)
  const loose = new Map();
  const looseKey = (c) => `${c.pid}|${c.proto}|${c.remote.ip}:${c.remote.port}`;
  for (const c of map.values()) if (!loose.has(looseKey(c))) loose.set(looseKey(c), c);
  for (const n of parseNettop(nettopText)) {
    if (n.live) {
      // one "live" string per app: add up all its open UDP doors
      const f = fullName.get(n.pid), prev = map.get(n.key);
      if (prev) { prev.bytesIn += n.bytesIn; prev.bytesOut += n.bytesOut; }
      else map.set(n.key, { ...n, cmd: f ? f.cmd : n.cmd, user: f ? f.user : undefined, state: '', fromNettop: true });
      continue;
    }
    let c = map.get(n.key);
    if (!c) { const l = loose.get(looseKey(n)); if (l && l.bytesIn === undefined) c = l; }
    if (c) { c.bytesIn = n.bytesIn; c.bytesOut = n.bytesOut; }
    else if (n.remote.ip !== '*' && n.remote.port) {
      const f = fullName.get(n.pid);
      map.set(n.key, { ...n, cmd: f ? f.cmd : n.cmd, user: f ? f.user : undefined, state: '', fromNettop: true });
    }
  }
  return [...map.values()].filter((c) => c.remote && c.remote.ip && (c.remote.ip !== '*' || c.live));
}

module.exports = { snapshot, merge, parseLsof, parseNettop, splitEndpoint, run };
