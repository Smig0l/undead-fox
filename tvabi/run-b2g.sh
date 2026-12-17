#!/bin/sh
# Inside the VM: run b2g with tvabi for $1 seconds.
# TRACE=1 adds ktrace (KTFLAGS="-t n" for paths only).
T=${1:-60}
fetch -qo /tv/tvabi.so http://10.0.2.2:8000/tvabi.so
[ "$(stat -f %z /tv/tmp/MODEL_CONFIG 2>/dev/null)" = 6988 ] || dd if=/dev/zero of=/tv/tmp/MODEL_CONFIG bs=6988 count=1 2>/dev/null

# The profile, as tvsh makes it on the TV: profile.tgz unpacked in /apps_nv/b2g
# (/usr/local/b2g/profile links there). Its user.js names the system app.
# Emulation-only prefs are added: no GPU (there is no Mali device), and the
# software compositor, which Gecko otherwise refuses on this platform.
PROF=/tv/auto/apps_nv/b2g
if [ ! -f $PROF/profile/user.js ]; then
  mkdir -p $PROF && tar xzf /tv/usr/local/b2g/profile.tgz -C $PROF
  cat >> $PROF/profile/user.js <<'P'
user_pref('layers.acceleration.disabled', true);
user_pref('layers.composer2d.enabled', false);
user_pref('layers.offmainthreadcomposition.force-basic', true);
user_pref('gfx.canvas.azure.accelerated', false);
user_pref('webgl.disabled', true);
user_pref('network.manage-offline-status', false);
P
fi

# DNS: the TV's /etc/resolv.conf links to /work/resolv.conf, which its network
# daemon writes; /work links to /auto/work. 10.0.2.3 is QEMU's resolver.
[ -s /tv/auto/work/resolv.conf ] || { mkdir -p /tv/auto/work && echo 'nameserver 10.0.2.3' > /tv/auto/work/resolv.conf; }

# The QEMU screen (vm.sh's bochs-display): tvabi draws b2g's frames on it through
# /dev/mem. No driver claims the card, so its memory decoding is switched on here.
TVABI_FB=
CARD=$(pciconf -l | awk '/device=0x1111/ { sub(/:$/, "", $1); sub(/.*@/, "", $1); print $1 }')
if [ -n "$CARD" ]; then
  pciconf -w -h $CARD 4 $(printf '0x%x' $(( 0x$(pciconf -r -h $CARD 4) | 2 )))
  TVABI_FB=$(pciconf -lb $CARD | sed -n 's/.*base \(0x[0-9a-f]*\),.*/\1/p' | paste -sd, -)
fi
echo "[screen: ${TVABI_FB:-none}]"

# The TV's own arguments (from tvsh), plus Marionette on port 2828.
: ${B2G_ARGS:=-profile /usr/local/b2g/profile -cnode 1 -cnode-mouse 2 -marionette}
rm -f /tmp/kt.out /tmp/b2g.out /tv/b2g.core
cd /
KT=; [ -n "$TRACE" ] && KT="ktrace -i ${KTFLAGS:-} -f /tmp/kt.out"
$KT env -i HOME=/tmp LD_LIBRARY_PATH=/usr/local/lib:/usr/local/lib/nss:/usr/local/b2g \
  LD_PRELOAD=/tvabi.so TVABI_FB=$TVABI_FB $B2G_ENV /rescue/chroot /tv /usr/local/b2g/b2g $B2G_ARGS > /tmp/b2g.out 2>&1 &
P=$!

# Once Marionette listens (and the browser window exists, so it's retried), two things are done through a loopback connection:
# - Gecko is switched online. With no network manager it marks itself offline,
#   and an offline Gecko closes every accepted connection except loopback ones.
# - The devtools server is started on port 52222, as the TV does when Devtools
#   is switched on in its menu, with the connection prompt answered yes. tvtools
#   and tv-deploy connect to it as to the TV.
# - If CA_B64 names a file holding a base64 (DER) certificate, it is trusted
#   for HTTPS: for networks whose proxy re-signs TLS. Not saved in the profile.
online() {
  ADD_CA=
  [ -n "$CA_B64" ] && ADD_CA='Components.classes[\"@mozilla.org/security/x509certdb;1\"].getService(Components.interfaces.nsIX509CertDB).addCertFromBase64(\"'$(tr -d ' \n' < "$CA_B64")'\",\"C,C,C\",\"\");'
  send() { printf '%d:%s' ${#1} "$1"; }
  { send '{"to":"root","name":"getMarionetteID"}'
    send '{"to":"0","name":"newSession"}'
    send '{"to":"0","name":"setContext","parameters":{"value":"chrome"}}'
    send '{"to":"0","name":"executeScript","parameters":{"script":"'"$ADD_CA"'Services.io.manageOfflineStatus=false;Services.io.offline=false;RemoteDebugger.prompt=function(){return true};Services.prefs.setBoolPref(\"devtools.debugger.remote-enabled\",true);USBRemoteDebugger.start();return Services.io.offline","args":[],"newSandbox":true}}'
    sleep 15; } | nc -w 20 127.0.0.1 2828 | grep -q '"value":false' && echo "[gecko online: marionette on port 2828, devtools on port 52222]"
}
case "$B2G_ARGS" in *-marionette*)
  ( j=0; while [ $j -lt 300 ] && ! sockstat -4l | grep -q ':2828 '; do sleep 1; j=$((j+1)); done; for k in 1 2 3 4 5 6; do sleep 5; online && break; done ) & ;;
esac

i=0; while [ $i -lt $T ] && kill -0 $P 2>/dev/null; do sleep 1; i=$((i+1)); done
if kill -0 $P 2>/dev/null; then echo "[still running after ${T}s, killing]"; pkill -9 -f /usr/local/b2g/; sleep 2; else wait $P; echo "[exited after ${i}s, status $?]"; fi
echo "--- output: $(wc -l < /tmp/b2g.out) lines, non-ioctl tail:"
grep -vE '^tvabi: (ioctl|mmap|open|close) ' /tmp/b2g.out | tail -n ${LINES_OUT:-25} | cut -c1-220
