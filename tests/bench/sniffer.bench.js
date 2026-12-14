// Packet parser throughput: a realistic mix with heavy HTTPS download traffic.
const { Sniffer } = require('../../src/main/sniff');
function pkt(src, dst, sp, dp, payload) {
  const tcp = Buffer.alloc(20); tcp.writeUInt16BE(sp, 0); tcp.writeUInt16BE(dp, 2); tcp[12] = 0x50;
  const ip = Buffer.alloc(20); ip[0] = 0x45; ip.writeUInt16BE(40 + payload.length, 2); ip[9] = 6;
  src.split('.').forEach((o, i) => (ip[12 + i] = +o)); dst.split('.').forEach((o, i) => (ip[16 + i] = +o));
  const eth = Buffer.alloc(14); eth.writeUInt16BE(0x0800, 12);
  const data = Buffer.concat([eth, ip, tcp, payload]); const rec = Buffer.alloc(16); rec.writeUInt32LE(data.length, 8); rec.writeUInt32LE(data.length, 12);
  return Buffer.concat([rec, data]);
}
const hdr = Buffer.alloc(24); hdr.writeUInt32LE(0xa1b2c3d4, 0); hdr.writeUInt32LE(65535, 16); hdr.writeUInt32LE(1, 20);
const big = Buffer.alloc(1400, 0x17);
const parts = [hdr];
for (let i = 0; i < 20000; i++) {
  parts.push(pkt('142.250.72.14', '192.168.1.10', 443, 50000 + (i % 40), big));      // download (server to Mac)
  if (i % 10 === 0) parts.push(pkt('192.168.1.10', '142.250.72.14', 50000 + (i % 40), 443, Buffer.alloc(60, 0x17))); // acks/upload
  if (i % 50 === 0) parts.push(pkt('192.168.1.10', '93.184.215.14', 51000 + (i % 9000), 80, Buffer.from('GET /x HTTP/1.1\r\nHost: neverssl.com\r\n\r\n')));
}
const all = Buffer.concat(parts);
const s = new Sniffer();
const t0 = process.hrtime.bigint();
for (let o = 0; o < all.length; o += 65536) s.push(all.subarray(o, o + 65536));
const ms = Number(process.hrtime.bigint() - t0) / 1e6;
console.log(JSON.stringify({ packets: s.packets, MB: +(all.length / 1048576).toFixed(1), ms: +ms.toFixed(1), MBps: +((all.length / 1048576) / (ms / 1000)).toFixed(0) }));

// What the new kernel capture filter lets through: only traffic this Mac sends to web servers, plus DNS answers.
let kept = 0, total = 0;
for (const p of parts.slice(1)) {
  total += p.length;
  const dport = p.readUInt16BE(16 + 14 + 20 + 2);
  if (dport === 443 || dport === 80) kept += p.length;
}
console.log(JSON.stringify({ captureFilter: { before_MB: +(total / 1048576).toFixed(1), after_MB: +(kept / 1048576).toFixed(2), reduction: `${(100 * (1 - kept / total)).toFixed(1)}%` } }));
