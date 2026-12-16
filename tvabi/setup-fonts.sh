#!/bin/sh
# Fills the TV's font links with stand-in fonts from this machine (Debian/Ubuntu paths), as a
# tarball to unpack into the chroot: ./setup-fonts.sh <rootfs> fonts.tgz ; then in the VM:
#   cd /tv && tar xzf fonts.tgz && rm -rf /tv/tmp/fontconfig
# The TV keeps its fonts on the user partition (/data/local/fonts), which isn't in the update;
# /usr/local/fonts only holds small text files naming them.
set -e
ROOTFS=${1:?usage: ./setup-fonts.sh <rootfs> <out.tgz>}; OUT=$(realpath -m "${2:?}")
F=/usr/share/fonts/truetype; T=$(mktemp -d)
mkdir -p "$T/data/local/fonts" "$T/usr/local/fonts"
for f in "$ROOTFS"/usr/local/fonts/*; do
  n=$(basename "$f")
  case $n in
    n019004*|n019th3g*|na19004*) src=$F/liberation/LiberationSans-Bold.ttf ;;
    n019*|na19003*) src=$F/liberation/LiberationSans-Regular.ttf ;;
    n021*|n060*|l021*) src=$F/liberation/LiberationSerif-Regular.ttf ;;
    f015*|tt7268*) src=$F/freefont/FreeSans.ttf ;;
    DFHei*|ZYXiHei*|PUDGo*) src=$F/wqy/wqy-zenhei.ttc ;;
    *) src=$F/dejavu/DejaVuSans.ttf ;;
  esac
  cp "$src" "$T/data/local/fonts/$n"
  ln -s "/data/local/fonts/$n" "$T/usr/local/fonts/$n"
done
tar czf "$OUT" -C "$T" data usr && rm -rf "$T" && echo "wrote $OUT"
