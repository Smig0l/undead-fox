#!/bin/sh
# Starts the emulated TV: file server, VM, then b2g (about 3 minutes).
#   tvabi/start.sh [QEMU -display value]     tvabi/start.sh stop
# Run again while the VM is up to restart only b2g, with the latest tvabi.so.
# Needs the one-time setup in docs/b2g-qemu.md.
set -e
cd "$(dirname "$0")/.."
con() { python3 tvabi/tools/console.py "$@"; }
up() { ss -ltn | grep -q "127.0.0.1:$1 "; }
if [ "$1" = stop ]; then
  con 'sync; (sleep 1; shutdown -p now) > /dev/null 2>&1 &'; exit
fi
mkdir -p emu/www
ln -sf ../../tvabi/tvabi.so ../../tvabi/run-b2g.sh emu/www/
up 8000 || setsid python3 -m http.server 8000 --bind 127.0.0.1 -d emu/www > emu/www.log 2>&1 &
if ! up 4444; then
  echo "starting the VM..."
  setsid tvabi/vm.sh "$@" > emu/vm/qemu.log 2>&1 &
  i=0; until up 4444; do
    i=$((i+1)); [ $i -lt 20 ] || { cat emu/vm/qemu.log; echo "QEMU didn't start (a stuck WSL display? try: wsl --shutdown)"; exit 1; }
    sleep 1
  done
fi
con --timeout 300 true
echo "VM is up, starting b2g..."
# The VM has no clock, and Gecko rejects HTTPS certificates with a wrong date.
con --timeout 200 "date -u $(date -u +%Y%m%d%H%M.%S) > /dev/null
pkill -f run-b2g.sh; pkill -9 -f /usr/local/b2g/; sleep 1; rm -f /root/run.log
fetch -qo /root/run-b2g.sh http://10.0.2.2:8000/run-b2g.sh
B2G_ENV='TVABI_QUIET=1 $B2G_ENV' nohup sh /root/run-b2g.sh 8640000 > /root/run.log 2>&1 &
i=0; while [ \$i -lt 150 ]; do grep online /root/run.log && exit 0; sleep 1; i=\$((i+1)); done
echo 'b2g did not come up:'; tail -20 /tmp/b2g.out; exit 1"
echo "ready. The screen is black until an app opens: node tv-deploy/deploy.js 127.0.0.1 apps/tv-inspector"
