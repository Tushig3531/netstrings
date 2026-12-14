// Runs the real root helper script and the real engine against fake macOS tools.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nshelper-'));
const bin = path.join(work, 'bin'); fs.mkdirSync(bin);
const log = path.join(work, 'tools.log');
const tool = (name, body) => { fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${log}\n${body}\n`); fs.chmodSync(path.join(bin, name), 0o755); };

// fake pcap: one DNS answer www.youtube.com -> 142.250.72.14
function pcap() {
  const g = Buffer.alloc(24); g.writeUInt32LE(0xa1b2c3d4, 0); g.writeUInt16LE(2, 4); g.writeUInt16LE(4, 6); g.writeUInt32LE(65535, 16); g.writeUInt32LE(1, 20);
  const name = Buffer.concat(['www', 'youtube', 'com'].map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])).concat([Buffer.from([0, 0, 1, 0, 1])]));
  const dns = Buffer.concat([Buffer.from([0x12, 0x34, 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0]), name, Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 142, 250, 72, 14])]);
  const udp = Buffer.alloc(8); udp.writeUInt16BE(53, 0); udp.writeUInt16BE(5555, 2); udp.writeUInt16BE(8 + dns.length, 4);
  const ip = Buffer.alloc(20); ip[0] = 0x45; ip.writeUInt16BE(20 + 8 + dns.length, 2); ip[9] = 17; [192, 168, 1, 1].forEach((o, i) => (ip[12 + i] = o)); [192, 168, 1, 10].forEach((o, i) => (ip[16 + i] = o));
  const eth = Buffer.alloc(14); eth.writeUInt16BE(0x0800, 12);
  const pkt = Buffer.concat([eth, ip, udp, dns]); const rec = Buffer.alloc(16); rec.writeUInt32LE(pkt.length, 8); rec.writeUInt32LE(pkt.length, 12);
  return Buffer.concat([g, rec, pkt]);
}
fs.writeFileSync(path.join(work, 'cap.pcap'), pcap());
fs.writeFileSync(path.join(work, 'lsof.txt'), 'p512\ncGoogle Chrome Helper\nLtushig\nf23\nPTCP\nn192.168.1.10:52344->142.250.72.14:443\nTST=ESTABLISHED\np88\ncmDNSResponder\nL_mdnsresponder\nf5\nPUDP\nn192.168.1.10:5353->192.168.1.1:53\n');
fs.writeFileSync(path.join(work, 'nettop.txt'), 'time,,bytes_in,bytes_out,\n1,Google Chrome H.512,9000,500,\n1,tcp4 192.168.1.10:52344<->142.250.72.14:443,8000,400,\n');

tool('route', 'echo "   interface: en0"');
tool('tcpdump', `cat ${work}/cap.pcap; exec sleep 600`);
tool('lsof', `cat ${work}/lsof.txt`);
tool('nettop', `cat ${work}/nettop.txt`);
tool('pfctl', 'case "$*" in *"-s Anchors"*) echo "  com.apple";; esac; exit 0');
tool('networksetup', `case "$1" in -listallnetworkservices) printf 'An asterisk (*) denotes that a network service is disabled.\\nWi-Fi\\nThunderbolt Bridge\\n*Old VPN\\n';; -getwebproxy|-getsecurewebproxy) printf 'Enabled: No\\nServer: \\nPort: 0\\n';; esac; exit 0`);
tool('id', 'echo root');

// helper copy that uses the fake tools
const script = fs.readFileSync(path.join(ROOT, 'src/main/helper.sh'), 'utf8').replace('PATH="/usr/bin:/bin:/usr/sbin:/sbin"', `PATH="${bin}:/usr/bin:/bin:/usr/sbin:/sbin"`);
const scriptPath = path.join(work, 'helper.sh'); fs.writeFileSync(scriptPath, script);

// stand in for the macOS password prompt: run the shell command directly
const realExecFile = cp.execFile;
cp.execFile = function (file, args, opts, cb) {
  if (file === '/usr/bin/osascript' && args[0] === '-l') {
    // browser tab lookups: pretend no browser is scriptable here
    const done = typeof opts === 'function' ? opts : cb; return done(null, '[]', '');
  }
  if (file === '/usr/bin/osascript') {
    const m = /^do shell script "(.*)" with prompt/s.exec(args[1]);
    const shellCmd = m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    return realExecFile('/bin/sh', ['-c', shellCmd], opts, cb);
  }
  return realExecFile.apply(this, arguments);
};
const { Engine } = require('../src/main/engine');

(async () => {
  const e = new Engine({ dataDir: path.join(work, 'data'), helperScript: scriptPath, demo: false });
  let last = null; e.on('update', (u) => (last = u));
  const r = await e.setMode('advanced');
  assert.ok(r.ok, 'advanced started: ' + JSON.stringify(r));
  await new Promise((r) => setTimeout(r, 3500));
  const yt = last.strands.find((s) => s.remoteIp === '142.250.72.14');
  assert.ok(yt, 'strand from the root helper data');
  assert.strictEqual(yt.dnsName, 'www.youtube.com', 'website name from the packet pipe');
  assert.ok(last.strands.find((s) => s.app === 'Name lookup service' && s.system), 'system service visible in Advanced');
  console.log('advanced snapshot ok:', yt.sentence);

  let c = await e.cut({ ip: '1.2.3.4', how: 'block', label: 'test' });
  assert.ok(c.ok, 'cut ok ' + JSON.stringify(c));
  assert.ok(/pfctl -q -a com.apple\/netstrings -t netstrings_cut -T add 1.2.3.4/.test(fs.readFileSync(log, 'utf8')));
  c = await e.helperCall('cut', '1.2.3.4;touch${IFS}/tmp/pwned');
  assert.ok(!c.ok, 'engine rejects unsafe address');
  // the helper must reject it on its own too, even if a file appears in its folder
  fs.writeFileSync(path.join(e.helper.dir, 'cmd', 'cut_1.2.3.4;touch${IFS}pwned'), '');
  await new Promise((r) => setTimeout(r, 900));
  assert.strictEqual(fs.readFileSync(path.join(e.helper.dir, 'res', 'cut_1.2.3.4;touch${IFS}pwned'), 'utf8').trim(), 'fail', 'helper rejects unsafe address');
  assert.ok(!fs.existsSync(path.join(e.helper.dir, 'pwned')) && !fs.existsSync('pwned'));
  c = await e.restore('1.2.3.4'); assert.ok(c.ok);

  await e.setMode('regular');
  await new Promise((r) => setTimeout(r, 800));
  const after = fs.readFileSync(log, 'utf8');
  assert.ok(!fs.existsSync(path.join(e.helper ? e.helper.dir : work, 'ready')));
  console.log(fs.readFileSync(path.join(fs.readdirSync(os.tmpdir()).map(n=>path.join(os.tmpdir(),n)).filter(p=>/netstrings-/.test(p)).sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs)[0], 'helper.log'),'utf8'));
  console.log('ALL HELPER TESTS PASSED');
  e.stop(); setTimeout(() => process.exit(0), 300);
})().catch((err) => { console.error(err); process.exit(1); });
setTimeout(() => { console.error('timeout'); process.exit(1); }, 60000).unref();
