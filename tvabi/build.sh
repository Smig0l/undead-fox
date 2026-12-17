#!/bin/sh
# Builds tvabi.so on any machine with clang and lld: ./build.sh <path to the TV's rootfs>
# The TV's libc is only needed to link against.
set -e
ROOTFS=$(realpath "${1:?usage: ./build.sh <rootfs>}")
cd "$(dirname "$0")"
clang --target=armv7-unknown-freebsd9.3 -mfloat-abi=soft -fPIC -O2 -ffreestanding -nostdinc \
  -fno-builtin -fno-stack-protector -Wall -Wno-unused-function -c tvabi.c -o tvabi.o
ld.lld -shared -soname tvabi.so -o tvabi.so tvabi.o "$ROOTFS/lib/libc.so.7"
rm tvabi.o
echo "built $(pwd)/tvabi.so"
