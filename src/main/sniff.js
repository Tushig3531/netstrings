'use strict';
// Minimal streaming pcap reader. Pulls out only what helps a person understand traffic:
//   DNS answers  -> which website name belongs to which IP
//   TLS hello    -> the website name a secure connection announces (SNI) and its protocol (ALPN)
//   HTTP request -> the first line of anything sent without encryption
// It never stores packet contents; it keeps small summaries in memory only.

const { normalizeIp } = require('./enrich');

class PcapStream {
  constructor(onPacket) {
    this.buf = Buffer.alloc(0);
    this.onPacket = onPacket;
    this.header = null;
  }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    if (!this.header) {
      if (this.buf.length < 24) return;
      const magic = this.buf.readUInt32LE(0);
      const le = magic === 0xa1b2c3d4 || magic === 0xa1b23c4d;
      const be = magic === 0xd4c3b2a1 || magic === 0x4d3cb2a1;
      if (!le && !be) throw new Error('not a pcap stream');
      this.le = le;
      this.header = { linktype: le ? this.buf.readUInt32LE(20) : this.buf.readUInt32BE(20) };
      this.buf = this.buf.subarray(24);
    }
    let off = 0;
    while (this.buf.length - off >= 16) {
      const r = (o) => (this.le ? this.buf.readUInt32LE(off + o) : this.buf.readUInt32BE(off + o));
      const incl = r(8);
      if (incl > 262144) throw new Error('bad pcap record');
      if (this.buf.length - off < 16 + incl) break;
      const ts = r(0) + r(4) / 1e6;
      const data = this.buf.subarray(off + 16, off + 16 + incl);
      off += 16 + incl;
      try { this.onPacket(this.header.linktype, data, ts); } catch { /* skip odd packet */ }
    }
    this.buf = Buffer.from(this.buf.subarray(off));
  }
}

// ---------- link + network layers ----------

function toIpPayload(linktype, d) {
  switch (linktype) {
    case 1: { // Ethernet
      let off = 12, type = d.readUInt16BE(12);
      while (type === 0x8100 || type === 0x88a8) { off += 4; type = d.readUInt16BE(off); }
      return d.subarray(off + 2);
    }
    case 0: case 108: return d.subarray(4); // BSD loopback / utun (address family header)
    case 12: case 101: case 228: case 229: return d; // raw IP
    case 149: case 258: { // Apple PKTAP: header length first, inner DLT at offset 8
      const hl = d.readUInt32LE(0), inner = d.readUInt32LE(8);
      return toIpPayload(inner, d.subarray(hl));
    }
    default: return null;
  }
}

function v6str(b) {
  const g = []; for (let i = 0; i < 16; i += 2) g.push(b.readUInt16BE(i).toString(16));
  return normalizeIp(g.join(':'));
}

function parseIp(p) {
  if (!p || p.length < 20) return null;
  const ver = p[0] >> 4;
  if (ver === 4) {
    const ihl = (p[0] & 15) * 4, total = p.readUInt16BE(2);
    return { proto: p[9], src: `${p[12]}.${p[13]}.${p[14]}.${p[15]}`, dst: `${p[16]}.${p[17]}.${p[18]}.${p[19]}`, body: p.subarray(ihl, Math.min(p.length, total || p.length)) };
  }
  if (ver === 6 && p.length >= 40) {
    let next = p[6], off = 40;
    const plen = p.readUInt16BE(4);
    while ([0, 43, 60].includes(next) && off + 8 <= p.length) { next = p[off]; off += (p[off + 1] + 1) * 8; }
    return { proto: next, src: v6str(p.subarray(8, 24)), dst: v6str(p.subarray(24, 40)), body: p.subarray(off, Math.min(p.length, 40 + plen)) };
  }
  return null;
}

// ---------- DNS ----------

function readName(msg, off, depth = 0) {
  const labels = []; let jumped = false, end = off;
  while (off < msg.length && depth < 20) {
    const len = msg[off];
    if (len === 0) { if (!jumped) end = off + 1; break; }
    if ((len & 0xc0) === 0xc0) {
      if (!jumped) end = off + 2;
      off = ((len & 0x3f) << 8) | msg[off + 1]; jumped = true; depth++; continue;
    }
    labels.push(msg.toString('latin1', off + 1, off + 1 + len));
    off += 1 + len;
  }
  return { name: labels.join('.').toLowerCase(), end };
}

function parseDns(msg) {
  if (msg.length < 12) return null;
  const flags = msg.readUInt16BE(2);
  const qd = msg.readUInt16BE(4), an = msg.readUInt16BE(6);
  let off = 12; const questions = [];
  for (let i = 0; i < qd; i++) { const q = readName(msg, off); questions.push(q.name); off = q.end + 4; }
  const answers = [];
  for (let i = 0; i < an && off < msg.length; i++) {
    const n = readName(msg, off); off = n.end;
    const type = msg.readUInt16BE(off), rdlen = msg.readUInt16BE(off + 8);
    const rd = msg.subarray(off + 10, off + 10 + rdlen);
    if (type === 1 && rdlen === 4) answers.push({ type: 'A', ip: `${rd[0]}.${rd[1]}.${rd[2]}.${rd[3]}` });
    else if (type === 28 && rdlen === 16) answers.push({ type: 'AAAA', ip: v6str(rd) });
    off += 10 + rdlen;
  }
  return { response: !!(flags & 0x8000), questions, answers };
}

// ---------- TLS ClientHello ----------

function parseClientHello(rec) {
  // rec starts at TLS record header
  if (rec.length < 9 || rec[0] !== 0x16 || rec[5] !== 0x01) return null;
  let o = 9; // record(5) + handshake type(1) + length(3)
  o += 2 + 32; // client_version + random
  o += 1 + rec[o]; // session id
  o += 2 + rec.readUInt16BE(o); // cipher suites
  o += 1 + rec[o]; // compression
  if (o + 2 > rec.length) return null;
  const extEnd = Math.min(rec.length, o + 2 + rec.readUInt16BE(o)); o += 2;
  const out = { sni: null, alpn: [], ech: false, tls13: false };
  while (o + 4 <= extEnd) {
    const type = rec.readUInt16BE(o), len = rec.readUInt16BE(o + 2), b = rec.subarray(o + 4, o + 4 + len);
    if (type === 0 && b.length > 5) out.sni = b.toString('latin1', 5, 5 + b.readUInt16BE(3)).toLowerCase();
    else if (type === 16 && b.length > 2) { let i = 2; while (i < b.length) { out.alpn.push(b.toString('latin1', i + 1, i + 1 + b[i])); i += 1 + b[i]; } }
    else if (type === 0xfe0d) out.ech = true;
    else if (type === 43) out.tls13 = b.includes(Buffer.from([3, 4]));
    o += 4 + len;
  }
  return out;
}

// ---------- HTTP ----------

const METHODS = /^(GET|POST|PUT|DELETE|HEAD|OPTIONS|PATCH|CONNECT) (\S+) HTTP\/1\.[01]\r\n/;
function parseHttp(body) {
  const s = body.toString('latin1', 0, Math.min(body.length, 2048));
  const m = METHODS.exec(s);
  if (!m) return null;
  const host = /\r\nHost:\s*([^\r\n]+)/i.exec(s);
  const ua = /\r\nUser-Agent:\s*([^\r\n]+)/i.exec(s);
  return { method: m[1], path: m[2].slice(0, 160), host: host ? host[1].trim() : '', userAgent: ua ? ua[1].slice(0, 120) : '' };
}

// ---------- Sniffer state ----------

class Sniffer {
  constructor() {
    this.ipNames = new Map();   // ip -> { name, ts }
    this.flows = new Map();     // "tcp|src:sp|dst:dp" -> { sni, alpn, ech, http, tls13 }
    this.helloBuf = new Map();  // partial ClientHellos
    this.lookups = [];          // recent DNS questions
    this.packets = 0;
    this.stream = new PcapStream((lt, d, ts) => this.onPacket(lt, d, ts));
  }
  push(chunk) { this.stream.push(chunk); }

  flow(k) { let f = this.flows.get(k); if (!f) { f = { ts: Date.now() }; this.flows.set(k, f); } return f; }

  onPacket(linktype, data) {
    this.packets++;
    const ip = parseIp(toIpPayload(linktype, data));
    if (!ip) return;
    if (ip.proto === 17 && ip.body.length >= 8) {
      const sp = ip.body.readUInt16BE(0), dp = ip.body.readUInt16BE(2);
      if (sp === 53 || dp === 53 || sp === 5353) {
        const d = parseDns(ip.body.subarray(8));
        if (d && d.response && d.questions[0]) {
          const now = Date.now();
          for (const a of d.answers) this.ipNames.set(normalizeIp(a.ip), { name: d.questions[0], ts: now });
          if (sp === 53 && d.answers.length && (!this.lookups.length || this.lookups[0].name !== d.questions[0])) {
            this.lookups.unshift({ name: d.questions[0], ts: now });
            if (this.lookups.length > 200) this.lookups.length = 200;
          }
        } else if (d && !d.response && d.questions[0] && dp === 53) {
          this.lookups.unshift({ name: d.questions[0], ts: Date.now() });
          this.lookups.length = Math.min(this.lookups.length, 200);
        }
      }
      return;
    }
    if (ip.proto !== 6 || ip.body.length < 20) return;
    const t = ip.body, sp = t.readUInt16BE(0), dp = t.readUInt16BE(2);
    const payload = t.subarray((t[12] >> 4) * 4);
    if (!payload.length) return;
    const k = `tcp|${ip.src}:${sp}|${ip.dst}:${dp}`;
    if (dp === 443 || dp === 8443) {
      const f = this.flows.get(k);
      if (f && f.sni !== undefined) return;
      let acc = this.helloBuf.get(k);
      if (!acc) { if (payload[0] !== 0x16) return; acc = { parts: [], n: 0 }; this.helloBuf.set(k, acc); }
      acc.parts.push(Buffer.from(payload)); acc.n++;
      const all = Buffer.concat(acc.parts);
      const need = all.length >= 5 ? all.readUInt16BE(3) + 5 : Infinity;
      if (all.length >= need || acc.n >= 8) {
        this.helloBuf.delete(k);
        const h = parseClientHello(all.subarray(0, Math.min(all.length, need)));
        Object.assign(this.flow(k), h ? { sni: h.sni, alpn: h.alpn, ech: h.ech, tls13: h.tls13, tls: true } : { sni: null });
      }
    } else if (dp === 80 || dp === 8080) {
      // only the first request line of a connection matters, and it starts with a capital letter
      if (payload[0] < 0x41 || payload[0] > 0x5a) return;
      const known = this.flows.get(k);
      if (known && known.http) return;
      const h = parseHttp(payload);
      if (h) { const f = this.flow(k); f.http = h; f.plain = true; }
    }
  }

  /** Forget old entries so memory stays small. */
  prune() {
    const cut = Date.now() - 30 * 60 * 1000;
    for (const [k, v] of this.flows) if (v.ts < cut) this.flows.delete(k);
    const nameCut = Date.now() - 2 * 60 * 60 * 1000;
    for (const [k, v] of this.ipNames) if (v.ts < nameCut) this.ipNames.delete(k);
    if (this.helloBuf.size > 500) this.helloBuf.clear();
  }
}

module.exports = { Sniffer, PcapStream, parseDns, parseClientHello, parseHttp, parseIp, toIpPayload };
