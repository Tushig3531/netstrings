#!/bin/sh
# NetStrings Advanced helper.
# Started once with the person's admin password and runs as root only while the app is open.
# It runs built in macOS tools and writes their output into the app's private folder.
# The app asks for actions by dropping files into cmd/; only a fixed list of actions exists.
#
# Usage: helper.sh <private folder> <app pid>

DIR="$1"
PARENT="$2"
PATH="/usr/bin:/bin:/usr/sbin:/sbin"
export PATH
umask 022

[ -d "$DIR/cmd" ] && [ -d "$DIR/res" ] || { echo "helper: folder missing" >&2; exit 2; }
case "$PARENT" in ""|*[!0-9]*) echo "helper: bad parent pid" >&2; exit 2 ;; esac

LOG="$DIR/helper.log"
exec >>"$LOG" 2>&1
echo "helper started as $(id -un) at $(date)"

ANCHOR="com.apple/netstrings"
TABLE="netstrings_cut"

IFACE="$(route -n get default 2>/dev/null | awk '/interface:/{print $2; exit}')"
[ -n "$IFACE" ] || IFACE="en0"
echo "$IFACE" > "$DIR/iface"
echo "capturing on $IFACE"

# Packet capture streams into a pipe that the app reads. Only name lookups (DNS answers), and what
# this Mac sends to web servers (where website names and plain requests appear) are useful.
# Downloads, which are most of the traffic, are filtered out in the kernel and never copied.
tcpdump -i "$IFACE" -n -U -s 1600 -w - \
  'udp src port 53 or tcp dst port 80 or tcp dst port 8080 or tcp dst port 443 or tcp dst port 8443' > "$DIR/cap.fifo" &
TCPDUMP=$!

# Connection list for every process on the Mac, refreshed about every second.
(
  while kill -0 "$PARENT" 2>/dev/null && [ ! -f "$DIR/stop" ]; do
    lsof -nPw -i +c 0 -F pcLfPnT > "$DIR/lsof.tmp" 2>/dev/null && mv -f "$DIR/lsof.tmp" "$DIR/lsof.txt"
    nettop -L 1 -x -n -J bytes_in,bytes_out > "$DIR/nettop.tmp" 2>/dev/null && mv -f "$DIR/nettop.tmp" "$DIR/nettop.txt"
    sleep 1
  done
) &
DATA=$!

valid_ip() {
  [ ${#1} -le 45 ] || return 1
  case "$1" in ""|*[!0-9a-fA-F:.]*) return 1 ;; esac
  return 0
}
ensure_anchor() {
  pfctl -s Anchors 2>/dev/null | grep -q com.apple || pfctl -q -f /etc/pf.conf 2>/dev/null
  pfctl -E >/dev/null 2>&1
  pfctl -a "$ANCHOR" -s rules 2>/dev/null | grep -q "$TABLE" || \
    printf 'table <%s> persist\nblock drop quick from any to <%s>\nblock drop quick from <%s> to any\n' "$TABLE" "$TABLE" "$TABLE" | pfctl -q -a "$ANCHOR" -f -
}

do_cut() {
  ensure_anchor
  pfctl -q -a "$ANCHOR" -t "$TABLE" -T add "$1" || return 1
  case "$1" in *:*) ANY="::/0" ;; *) ANY="0.0.0.0/0" ;; esac
  pfctl -q -k "$ANY" -k "$1" 2>/dev/null
  pfctl -q -k "$1" 2>/dev/null
  return 0
}

handle() {
  name="$1"; verb="${name%%_*}"; arg="${name#*_}"
  case "$verb" in
    cut)        valid_ip "$arg" && do_cut "$arg" ;;
    restore)    valid_ip "$arg" && pfctl -q -a "$ANCHOR" -t "$TABLE" -T delete "$arg" ;;
    restoreall) pfctl -q -a "$ANCHOR" -t "$TABLE" -T flush ;;
    ping)       true ;;
    *)          false ;;
  esac
}

cleanup() {
  trap - INT TERM HUP
  kill "$TCPDUMP" "$DATA" 2>/dev/null
  pkill -P "$TCPDUMP" 2>/dev/null
  rm -f "$DIR/ready" "$DIR/cap.fifo"
  echo "helper stopped at $(date)"
  exit 0
}
trap cleanup INT TERM HUP

echo "$$" > "$DIR/helper.pid"
touch "$DIR/ready"

while kill -0 "$PARENT" 2>/dev/null && [ ! -f "$DIR/stop" ]; do
  for f in "$DIR"/cmd/*; do
    [ -f "$f" ] || continue
    n="$(basename "$f")"
    rm -f "$f"
    case "$n" in *.tmp) continue ;; esac
    if handle "$n"; then echo ok > "$DIR/res/$n"; else echo fail > "$DIR/res/$n"; echo "action failed: $n"; fi
  done
  sleep 0.3
done
cleanup
