#!/bin/sh
# Inside the VM: run b2g with tvabi for $1 seconds. TRACE=1 adds ktrace.
T=${1:-60}
fetch -qo /tv/tvabi.so http://10.0.2.2:8000/tvabi.so
[ "$(stat -f %z /tv/tmp/MODEL_CONFIG 2>/dev/null)" = 6988 ] || dd if=/dev/zero of=/tv/tmp/MODEL_CONFIG bs=6988 count=1 2>/dev/null
rm -f /tmp/kt.out /tmp/b2g.out /tv/b2g.core
cd /
KT=; [ -n "$TRACE" ] && KT="ktrace -i -f /tmp/kt.out"
$KT env -i HOME=/tmp LD_LIBRARY_PATH=/usr/local/lib:/usr/local/lib/nss:/usr/local/b2g \
  LD_PRELOAD=/tvabi.so $B2G_ENV /rescue/chroot /tv /usr/local/b2g/b2g $B2G_ARGS > /tmp/b2g.out 2>&1 &
P=$!
i=0; while [ $i -lt $T ] && kill -0 $P 2>/dev/null; do sleep 1; i=$((i+1)); done
if kill -0 $P 2>/dev/null; then echo "[still running after ${T}s, killing]"; pkill -9 -f /usr/local/b2g/; sleep 2; else wait $P; echo "[exited after ${i}s, status $?]"; fi
echo "--- output: $(wc -l < /tmp/b2g.out) lines, non-ioctl tail:"
grep -vE '^tvabi: (ioctl|mmap|open|close) ' /tmp/b2g.out | tail -n ${LINES_OUT:-25} | cut -c1-220
