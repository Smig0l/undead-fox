#!/bin/sh
# Starts the emulator's VM: tvabi/vm.sh [QEMU -display value, default gtk]
# The display is QEMU's bochs-display, which tvabi draws b2g's screen on; the keyboard is
# the remote. FreeBSD's own console is the serial port, 127.0.0.1:4444 (tools/console.py).
# Marionette is forwarded on 2828, devtools on 52222.
# 4 CPUs is the most FreeBSD's armv7 kernel takes: with 8 it hangs at boot.
set -e
cd "$(dirname "$0")/.."
IMG=${IMG:-emu/vm/FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img}
exec qemu-system-arm -name 'Emulated TV' -M virt,highmem=off -cpu cortex-a15 \
  -accel tcg,thread=multi -smp 4 -m 3072 \
  -bios /usr/lib/u-boot/qemu_arm/u-boot.bin \
  -drive if=none,file="$IMG",format=raw,id=hd0,discard=unmap \
  -device virtio-blk-device,drive=hd0 \
  -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2828-:2828,hostfwd=tcp:127.0.0.1:52222-:52222 \
  -device virtio-net-device,netdev=n0 \
  -device bochs-display,romfile=,vgamem=16M,xres=1920,yres=1080 \
  -device qemu-xhci -device usb-kbd \
  -display "${1:-gtk,zoom-to-fit=on}" \
  -serial tcp:127.0.0.1:4444,server,nowait \
  -monitor unix:emu/vm/monitor.sock,server,nowait
