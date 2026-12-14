const assert = require('assert');
const net = require('net'), tls = require('tls');
const P = require('path').join(__dirname, '..', 'src', 'main') + '/';
const { parseLsof, parseNettop } = require(P + 'collect');
const { Sniffer } = require(P + 'sniff');
const { Model } = require(P + 'model');
const E = require(P + 'enrich');

// lsof -F pcLfPnT sample
const lsof = `p512\ncGoogle Chrome Helper\nLtushig\nf23\nPTCP\nn192.168.1.10:52344->142.250.72.14:443\nTST=ESTABLISHED\nTQR=0\nf24\nPTCP\nn*:5000\nTST=LISTEN\nf25\nPUDP\nn[2601:6c0::1a]:61000->[2607:f8b0:4009:80b::200e]:443\np700\ncSpotify\nLtushig\nf40\nPTCP\nn192.168.1.10:52400->35.186.224.25:4070\nTST=ESTABLISHED\n`;
const l = parseLsof(lsof);
assert.strictEqual(l.length, 3, 'lsof count');
assert.strictEqual(l[0].key, 'tcp|192.168.1.10:52344|142.250.72.14:443');
assert.strictEqual(l[1].remote.ip, '2607:f8b0:4009:80b::200e');
assert.strictEqual(l[2].cmd, 'Spotify');

const nettop = `time,,bytes_in,bytes_out,\n21:40:01.1,Google Chrome H.512,9000,500,\n21:40:01.1,tcp4 192.168.1.10:52344<->142.250.72.14:443,8000,400,\n21:40:01.1,udp6 2601:6c0::1a.61000<->2607:f8b0:4009:80b::200e.443,1000,100,\n21:40:01.1,Spotify.700,77,7,\n21:40:01.1,tcp4 192.168.1.10:52400<->35.186.224.25:4070,77,7,\n`;
const n = parseNettop(nettop);
assert.strictEqual(n.length, 3);
assert.strictEqual(n[1].key, l[1].key, 'v6 keys match between lsof and nettop');
assert.strictEqual(n[0].bytesIn, 8000);

assert.strictEqual(E.normalizeIp('::ffff:1.2.3.4'), '1.2.3.4');
assert.strictEqual(E.normalizeIp('2607:F8B0:0:0:0:0:0:1'), '2607:f8b0::1');
assert.strictEqual(E.ipScope('192.168.1.1'), 'local');
assert.strictEqual(E.ownerFromIp('17.57.144.84'), 'Apple');

// ---- pcap ----
function csum(){return 0}
function eth(ipPkt){ const h=Buffer.alloc(14); h.writeUInt16BE(0x0800,12); return Buffer.concat([h,ipPkt]); }
function ipv4(proto, src, dst, body){ const h=Buffer.alloc(20); h[0]=0x45; h.writeUInt16BE(20+body.length,2); h[8]=64; h[9]=proto; src.split('.').forEach((o,i)=>h[12+i]=+o); dst.split('.').forEach((o,i)=>h[16+i]=+o); return Buffer.concat([h,body]); }
function tcp(sp,dp,payload){ const h=Buffer.alloc(20); h.writeUInt16BE(sp,0); h.writeUInt16BE(dp,2); h[12]=0x50; h[13]=0x18; return Buffer.concat([h,payload]); }
function udp(sp,dp,payload){ const h=Buffer.alloc(8); h.writeUInt16BE(sp,0); h.writeUInt16BE(dp,2); h.writeUInt16BE(8+payload.length,4); return Buffer.concat([h,payload]); }
function pcap(pkts){ const g=Buffer.alloc(24); g.writeUInt32LE(0xa1b2c3d4,0); g.writeUInt16LE(2,4); g.writeUInt16LE(4,6); g.writeUInt32LE(65535,16); g.writeUInt32LE(1,20);
  return Buffer.concat([g,...pkts.map(p=>{const r=Buffer.alloc(16); r.writeUInt32LE(1,0); r.writeUInt32LE(p.length,8); r.writeUInt32LE(p.length,12); return Buffer.concat([r,p]);})]); }
function dnsResp(name, ip){
  const h=Buffer.alloc(12); h.writeUInt16BE(0x1234,0); h.writeUInt16BE(0x8180,2); h.writeUInt16BE(1,4); h.writeUInt16BE(2,6);
  const q=Buffer.concat([...name.split('.').map(l=>Buffer.concat([Buffer.from([l.length]),Buffer.from(l)])),Buffer.from([0,0,1,0,1])]);
  const cname=Buffer.concat([Buffer.from([0xc0,12,0,5,0,1,0,0,0,60,0,2]),Buffer.from([0xc0,12])]);
  const a=Buffer.concat([Buffer.from([0xc0,12,0,1,0,1,0,0,0,60,0,4]),Buffer.from(ip.split('.').map(Number))]);
  return Buffer.concat([h,q,cname,a]);
}

(async () => {
  // capture a real ClientHello from Node's TLS stack
  const hello = await new Promise((res) => {
    const srv = net.createServer(s => { s.once('data', d => { res(d); s.destroy(); srv.close(); }); }).listen(0, () => {
      const c = tls.connect({ port: srv.address().port, host: '127.0.0.1', servername: 'www.youtube.com', ALPNProtocols: ['h2','http/1.1'], rejectUnauthorized:false });
      c.on('error', () => {});
    });
  });
  console.log('real ClientHello bytes:', hello.length);
  const half = Math.floor(hello.length/2);
  const http = Buffer.from('GET /online HTTP/1.1\r\nHost: neverssl.com\r\nUser-Agent: test\r\n\r\n');
  const file = pcap([
    eth(ipv4(17,'192.168.1.1','192.168.1.10',udp(53,55555,dnsResp('www.youtube.com','142.250.72.14')))),
    eth(ipv4(6,'192.168.1.10','142.250.72.14',tcp(52344,443,hello.subarray(0,half)))),
    eth(ipv4(6,'192.168.1.10','142.250.72.14',tcp(52344,443,hello.subarray(half)))),
    eth(ipv4(6,'192.168.1.10','93.184.215.14',tcp(52500,80,http))),
  ]);
  const s = new Sniffer();
  // feed in awkward chunk sizes to test streaming
  for (let i=0;i<file.length;i+=37) s.push(file.subarray(i,i+37));
  assert.strictEqual(s.packets, 4);
  assert.strictEqual(s.ipNames.get('142.250.72.14').name, 'www.youtube.com');
  const f = s.flows.get('tcp|192.168.1.10:52344|142.250.72.14:443');
  assert.strictEqual(f.sni, 'www.youtube.com'); assert.deepStrictEqual(f.alpn, ['h2','http/1.1']);
  const h = s.flows.get('tcp|192.168.1.10:52500|93.184.215.14:80').http;
  assert.strictEqual(h.host, 'neverssl.com'); assert.strictEqual(h.path, '/online');

  // model end to end
  const m = new Model({ reverseDns:false });
  const conns = l.map(c => ({...c, bytesIn: 100, bytesOut: 10}));
  m.build(conns, { now: 1000 });
  conns[0].bytesIn = 300100; conns[0].dnsName='www.youtube.com'; conns[0].flow={sni:'www.youtube.com',tls:true,alpn:['h2']};
  const out = m.build(conns, { now: 2500, mode:'advanced' });
  const yt = out.strands.find(x=>x.remoteIp==='142.250.72.14');
  console.log(yt.sentence, '|', yt.rateText, '|', yt.encrypted, '|', yt.owner);
  assert.ok(yt.rateIn > 100000); assert.strictEqual(yt.app, 'Google Chrome'); assert.strictEqual(yt.encrypted,'yes');
  console.log(out.strands.map(x=>x.sentence).join('\n'));
  // macOS 26: no time column, quic flows, and a call through one UDP door with no fixed far end
{
  const n26 = ',bytes_in,bytes_out,\nGoogle Chrome H.743,55037118,27924010,\ntcp4 192.168.1.10:58146<->57.144.204.145:443,80005,1768591,\nquic6 2001:db8::8c60.53916<->2620:149:a42:aff::2:7.443,1097714,30378,\nudp4 192.168.1.10:59072<->*:*,51776085,22269230,\nudp6 fd7a:115c:a1e0::1.51772<->*.*,0,2724,\nudp4 *:5353<->*:*,301905,0,\nudp4 *:*<->*:*,,,\n';
  const f = parseNettop(n26);
  assert.strictEqual(f[0].bytesIn, 80005, 'reads bytes when there is no time column');
  assert.strictEqual(f[0].cmd, 'Google Chrome H', 'reads the process name from the first column');
  assert(f.some((x) => x.proto === 'udp' && x.remote.port === 443 && x.bytesIn === 1097714), 'quic6 flows are kept as udp');
  const live = f.filter((x) => x.live);
  assert.strictEqual(live.length, 2, 'call sockets kept, listeners and empty rows skipped');
  const { merge } = require('../src/main/collect');
  const m = merge('', n26).filter((c) => c.live);
  assert.strictEqual(m.length, 1, 'one live string per app');
  assert.strictEqual(m[0].bytesIn, 51776085, 'live bytes are added up');
  console.log('macOS 26 nettop format OK');
}
console.log('ALL PARSER TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
