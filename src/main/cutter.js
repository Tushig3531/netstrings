'use strict';
// Cutting a string = telling the macOS firewall (pf) to drop traffic to and from one server,
// then killing the live connection state so it stops right away.
// Rules live in their own anchor and vanish on restart, so nothing is permanent.

const net = require('net');

const ANCHOR = 'com.apple/netstrings';
const TABLE = 'netstrings_cut';

function assertIp(ip) {
  if (!net.isIP(ip)) throw new Error('Refusing to cut: not a valid IP address');
  return ip;
}

/** Shell script (run as root) that makes sure our anchor is loaded. */
function ensureScript() {
  return [
    `/sbin/pfctl -s Anchors 2>/dev/null | /usr/bin/grep -q com.apple || /sbin/pfctl -q -f /etc/pf.conf 2>/dev/null`,
    `/sbin/pfctl -E 2>/dev/null >/dev/null`,
    `/sbin/pfctl -a ${ANCHOR} -s rules 2>/dev/null | /usr/bin/grep -q ${TABLE} || ` +
      `/usr/bin/printf 'table <${TABLE}> persist\\nblock drop quick from any to <${TABLE}>\\nblock drop quick from <${TABLE}> to any\\n' | /sbin/pfctl -q -a ${ANCHOR} -f -`,
  ].join('; ');
}

function cutScript(ip) {
  assertIp(ip);
  const any = net.isIPv6(ip) ? '::/0' : '0.0.0.0/0';
  return [
    ensureScript(),
    `/sbin/pfctl -q -a ${ANCHOR} -t ${TABLE} -T add ${ip}`,
    `/sbin/pfctl -q -k ${any} -k ${ip} 2>/dev/null; /sbin/pfctl -q -k ${ip} 2>/dev/null; true`,
  ].join('; ');
}

function restoreScript(ip) {
  return `/sbin/pfctl -q -a ${ANCHOR} -t ${TABLE} -T delete ${assertIp(ip)} 2>/dev/null; true`;
}

function restoreAllScript() {
  return `/sbin/pfctl -q -a ${ANCHOR} -t ${TABLE} -T flush 2>/dev/null; true`;
}

module.exports = { cutScript, restoreScript, restoreAllScript, ANCHOR, TABLE };
