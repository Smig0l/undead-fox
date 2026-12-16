# Running the TV's b2g in QEMU

This is how to run the Gecko from the TV's own firmware (`/usr/local/b2g/b2g`, Gecko 34 with Panasonic's changes) in an emulated ARM machine, and how far it gets. The Gecko in Mozilla's simulators is close; this one is the actual binary from the CX750 firmware, with Panasonic's widget layer, prefs and JS modules.

**Status (December 2026):** `b2g` starts and keeps running: XPCOM, the profile, Panasonic's display tree at 1920×1080, the B2G shell (`shell.js`), IndexedDB, update timers and content processes. **It draws nothing yet**, and it can't play video. It isn't a replacement for testing on the TV.

## Contents

- [How it works](#how-it-works)
- [Why FreeBSD 14 and not 9.3](#why-freebsd-14-and-not-93)
- [Setup](#setup)
- [Running b2g](#running-b2g)
- [What it needed, step by step](#what-it-needed-step-by-step)
- [The fake devices](#the-fake-devices)
- [Debugging a crash](#debugging-a-crash)
- [Where it stops](#where-it-stops)
- [Next steps](#next-steps)

## How it works

```
QEMU (virt board, Cortex-A15)
└── stock FreeBSD 14.4 armv7 kernel             64-bit time_t
    └── chroot /tv: the TV's rootfs              Panasonic's FreeBSD 9.3 userland, 32-bit time_t
        └── LD_PRELOAD=/tvabi.so                 converts time structures, fakes the graphics drivers
            └── /usr/local/b2g/b2g -cnode 1 -cnode-mouse 2
```

Three pieces make it work:

1. **The kernel ABI.** Panasonic's userland uses a 32-bit `time_t`; every stock FreeBSD kernel for ARM uses 64 bits. [tvabi](../tvabi/) sits in front of the TV's libc and converts every system call that carries a time (`stat`, `kevent`, `_umtx_op` timeouts, `gettimeofday` and about 35 more). See [firmware.md](firmware.md#why-it-fails-32-bit-time_t) for how the difference was found.
2. **The hardware.** The TV's `libxul.so` has Panasonic's graphics code built in, and it opens the TV's drivers directly. tvabi fakes those devices (see [The fake devices](#the-fake-devices)).
3. **What the TV's boot provides.** Window ids, a model description file and the fonts (see [What it needed](#what-it-needed-step-by-step)).

## Why FreeBSD 14 and not 9.3

The TV runs FreeBSD 9.3, but a stock 9.3 would not be any closer:

- **The ABI difference is Panasonic's, not 9.3's.** Upstream FreeBSD has used a 64-bit `time_t` on ARM in every release, 9.3 included. A stock 9.3 kernel would need the same conversion.
- **9.3 has no kernel for QEMU's generic ARM board.** It supported a handful of specific boards. The one QEMU emulates that 9.3 can boot, `versatilepb`, has an ARMv5 CPU (ARM926), and the TV's binaries need ARMv7 with VFP and NEON.
- **There is no FreeBSD user-mode emulator on Linux.** QEMU's `bsd-user` only runs on BSD hosts.

The kernel only shows through system calls, and tvabi converts those, so a recent kernel is fine.

## Setup

You need a Linux machine with `qemu-system-arm`, U-Boot for QEMU, clang and lld, about 15 GB of disk, and the TV's rootfs. To get the rootfs, follow [firmware.md](firmware.md#unpacking-it); you need `out/PEAKS/root.tgz` and the extracted `rootfs/` folder. No KVM is needed; the VM is fully emulated and slow (a boot takes a few minutes).

On Ubuntu 24.04:

```sh
sudo apt-get install qemu-system-arm u-boot-qemu clang lld
```

### 1. The VM

```sh
curl -LO https://download.freebsd.org/releases/arm/armv7/ISO-IMAGES/14.4/FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img.xz
xz -dk FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img.xz
qemu-img resize -f raw FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img 12G   # grown on first boot

qemu-system-arm -M virt,highmem=off -cpu cortex-a15 -smp 4 -m 3072 \
  -bios /usr/lib/u-boot/qemu_arm/u-boot.bin \
  -drive if=none,file=FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img,format=raw,id=hd0 \
  -device virtio-blk-device,drive=hd0 \
  -netdev user,id=n0 -device virtio-net-device,netdev=n0 \
  -display none -serial tcp:127.0.0.1:4444,server,nowait -monitor none
```

Connect to the console on `127.0.0.1:4444` (for example `nc 127.0.0.1 4444`) and log in as `root` / `root`.

### 2. Files from the host

QEMU's user network reaches the host as `10.0.2.2`. Serve a folder with `root.tgz`, `tvabi.so`, `fonts.tgz` and `run-b2g.sh` in it:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Build the two generated files on the host first:

```sh
tvabi/build.sh path/to/rootfs                     # tvabi/tvabi.so
tvabi/setup-fonts.sh path/to/rootfs fonts.tgz     # stand-in fonts, see below
```

### 3. The rootfs in the VM

```sh
mkdir -p /tv && cd /tv
fetch -qo - http://10.0.2.2:8000/root.tgz | tar xzf -
fetch -qo - http://10.0.2.2:8000/fonts.tgz | tar xzf -
rm -rf /tv/tmp/fontconfig
mount -t devfs devfs /tv/dev                      # again after each reboot
fetch -qo /root/run-b2g.sh http://10.0.2.2:8000/run-b2g.sh
```

To check that the ABI layer works, run a shell from the TV. Without tvabi it crashes with a segmentation fault:

```sh
env -i LD_PRELOAD=/tvabi.so /rescue/chroot /tv /usr/bin/csh
```

Use `/rescue/chroot`, which is statically linked. The normal `chroot` is dynamic, so the VM's own loader would try to preload `/tvabi.so` into it, and the file only exists inside `/tv`.

## Running b2g

```sh
B2G_ARGS='-cnode 1 -cnode-mouse 2' sh /root/run-b2g.sh 150
```

[`run-b2g.sh`](../tvabi/run-b2g.sh) fetches the latest `tvabi.so`, creates `/tmp/MODEL_CONFIG` if needed, runs `b2g` for the given number of seconds and prints the end of its output (without the ioctl lines). By hand, the command is:

```sh
env -i HOME=/tmp \
  LD_LIBRARY_PATH=/usr/local/lib:/usr/local/lib/nss:/usr/local/b2g \
  LD_PRELOAD=/tvabi.so \
  /rescue/chroot /tv /usr/local/b2g/b2g -cnode 1 -cnode-mouse 2
```

| Variable | Effect |
|---|---|
| `B2G_ARGS` | Arguments for `b2g` (the script) |
| `B2G_ENV` | Extra variables, e.g. `TVABI_NO_CRASH_HANDLER=1` (the script) |
| `TRACE=1` | Run under `ktrace` (the script). Keep the run short: see [the warning](#debugging-a-crash). |
| `TVABI_QUIET=1` | No `tvabi:` lines |
| `TVABI_NO_CRASH_HANDLER=1` | Gecko's SIGSEGV/SIGBUS handlers aren't installed, so core dumps show the real fault |

A good run prints, among the `tvabi: ioctl` lines:

```
-*- B2GAppMigrator.js: Unhandled topic: profile-after-change
JavaScript error: chrome://b2g/content/shell.js, line 198: NS_ERROR_UNEXPECTED: … [nsIPrefBranch.getCharPref]
[console:pid1254]
PAC file installed from data: URI
*** UTM:SVC TimerManager:notify - notified @mozilla.org/b2g/webapps-update-timer;1
```

The `shell.js` error is a missing pref and doesn't stop anything.

## What it needed, step by step

Each row is one run: what stopped `b2g`, and what got it further.

| Stopped at | Cause | Fix |
|---|---|---|
| `Couldn't calculate the application directory.` | `lstat` wrote a 64-bit-`time_t` `struct stat` over the caller's path buffer | tvabi's time conversion |
| `Shared object "libharfbuzz.so.0" not found` | The chroot has no linker hints | `LD_LIBRARY_PATH` as above |
| `/dev/recs0: No such file or directory`, `fail dma_util_init function` | Gecko's graphics code opens the DMA heap driver | Fake `/dev/recs*` |
| SIGSEGV right after `open("/tmp/MODEL_CONFIG")` fails | Gecko maps this file and doesn't check the result | Create it |
| SIGBUS with an empty `MODEL_CONFIG` | It's mapped at a fixed 6988 bytes (`0x1b4c`) | 6988 zero bytes |
| `NotifyScreenInitialized: no root id`, `exit(1)` | `get_parent_cnode_id()` returns -1 | `-cnode 1 -cnode-mouse 2` on the command line |
| SIGSEGV in layout (null `nsFontMetrics::mFontGroup`) | No fonts: they live on the user partition | Stand-in fonts, then delete fontconfig's cache |
| — | Runs; nothing drawn | See [Where it stops](#where-it-stops) |

### MODEL_CONFIG

On the TV, `/usr/local/bin/initcfg` builds `/tmp/MODEL_CONFIG` at boot, from `lsidata/output/base.dat` plus a per-model file such as `e43cx750e.dat`, choosing the model from the EEPROM (`/dev/dtv/eeprom1`, or `/work/fake_eeprom`). Gecko maps it read-only, 6988 bytes long. Zeros are enough to get past startup. What Gecko reads from it isn't known; the real file may matter for model-specific behaviour.

### Window ids

Panasonic's widget layer (`widget/mhs/nsWindow.cpp`) doesn't create its own window. It attaches to display nodes that `surfer` creates and passes on the command line:

| Option | Sets | Used for |
|---|---|---|
| `-cnode <id>` | `set_parent_cnode_id()`, also `EGL_DISPLAY_ID` | The root window: `cnode_share_open()` opens `/dev/cnode_cmd/<id>` |
| `-cnode-mouse <id>` | the mouse node | The pointer |
| `-vcnode <id>` | a video node | Not tried |

Found by disassembling `nsAppShell::NotifyScreenInitialized` (`0xff0a6c`) and the command-line parser that calls the setter at `0xfea03c` (from `0x160a524`).

### Fonts

The files in `/usr/local/fonts` are small text files naming fonts in `/data/local/fonts` (`n019003l.ttf`, `DFHeiW5.ttf`, …), on the TV's user partition, which isn't in the update. Gecko's font list (`gfxFT2FontList`, through fontconfig with `/usr/local/etc/fonts/fonts.conf`) then finds nothing, and the first text layout dereferences a null font group.

[`setup-fonts.sh`](../tvabi/setup-fonts.sh) puts stand-ins under the expected names, chosen by their URW-style names: Liberation Sans for `n019*` (Nimbus Sans), Liberation Serif for `n021*`, WenQuanYi for the CJK fonts and DejaVu for the rest. It also turns the text files into symlinks.

Delete `/tv/tmp/fontconfig` after changing fonts. fontconfig caches the directory's contents and trusts the cache even after the files change.

## The fake devices

tvabi gives each `open` of these paths an anonymous shared-memory object (256 MB, sparse), so `mmap` at any offset works and sees the same memory. Every `ioctl` returns 0 and leaves its output zeroed, and is logged. Calls whose answer the code checks are to be added in `fake_ioctl()` in [tvabi.c](../tvabi/tvabi.c).

| Device | Role on the TV |
|---|---|
| `/dev/recs0`, `/dev/recs1` | 2D blitter and DMA heap |
| `/dev/genfb_gen` | Framebuffer surfaces |
| `/dev/cnode_container_gen`, `_image_gen`, `_color_gen`, `_vcontainer_gen`, `_tube_gen` | Creating display-tree nodes |
| `/dev/cnode_cmd/<id>` | Commands to one node |

The ioctls seen in a run so far (`'R'`, `'I'` and `'N'` are each driver's ioctl group letter):

| Device | ioctl | Size, direction | Looks like |
|---|---|---|---|
| recs | `'R'` 1 | 4, in/out | First call after open (version or handshake) |
| recs | `'R'` 73 | 16, in/out | Allocate: `{size 0x4000, align 0x1000, flags 0xe, out}`, then `mmap` at offset 0 |
| recs | `'R'` 121 | 12, in | Cache sync: `{address, size, 1}` |
| recs | `'R'` 122 | 16, in | `{0, 0, size, 2}` |
| recs | `'R'` 7, 83 | 108, in | Blit descriptors (pointers, 64×64, pitch 0x100) |
| recs | `'R'` 20 | none | Wait for completion |
| recs | `'R'` 74 | 4, in/out | |
| genfb | `'I'` 16, 17, 18 | 92 / 1068 / 4, in/out | Create surface, query, get id |
| cnode_* | `'N'` 82 / 83 | 80, in / out | Set / get node geometry: `0x780`×`0x438` = 1920×1080 |
| cnode_color | `'N'` 80 / 81 | 180, in / out | Set / get colour node properties |
| cnode_* | `'N'` 48, 50, 51, 55, 112 | 4–8 | Attach, show, get id |
| cnode_cmd | `'N'` 37 | 4, in | `1000` (a timeout in ms?) |

Only the 64×64 mouse pointer buffer is allocated and mapped in a run.

## Debugging a crash

**Core dumps.** Set `TVABI_NO_CRASH_HANDLER=1`, or the core shows Gecko's handler re-raising the signal. The core lands in `/tv/b2g.core`. FreeBSD's base system on armv7 has no debugger, so:

- `procstat -v /tv/b2g.core` gives the load addresses (`libxul.so` was at `0x2030c000`).
- The faulting thread's registers are in the first `NT_PRSTATUS` note. Find the note segment with `readelf -l`, dump it with `od -A n -t x4`, and look for the `FreeBSD\0` note with version 1 and sizes 96, 68, 264. `pc` is the 16th register word.
- For a rough backtrace, dump the stack from the `LOAD` segment that holds `sp`, and keep the words that fall inside libxul's `.text`.

**Reading libxul.** The TV's `libxul.so` is stripped, but it exports many symbols, and its file offsets equal its addresses. In [tvabi/tools](../tvabi/tools/) (Python, with `numpy` and `capstone`):

| Script | Does |
|---|---|
| `xref.py <elf> 32a9c0 1b129f0 <string addresses>` | Finds the code that loads a string (ARM PIC `ldr rX,[pc,#n]` + `add rX,pc,rX`) |
| `callers.py <elf> 32a9c0 1b129f0 <function addresses>` | Finds `bl`/`b` calls to a function |
| `dis.py <elf> <start> <end>` | Disassembles, naming strings and PLT calls |

Get string addresses with `strings -t x`. `32a9c0` and `1b129f0` are libxul's `.text` offset and size.

**System calls.** `ktrace -i -f /tmp/kt.out env … /rescue/chroot …` and then `kdump -f /tmp/kt.out`, or `TRACE=1` in the script. ktrace goes in front of `env`, because ktrace itself is dynamic. **Warning:** traces of `b2g` grow large fast, and decoding a long one stalled the emulated VM until it was restarted. Trace runs of a minute or two, and filter with `grep`.

## Where it stops

`b2g` never allocates a buffer for its window, so there is nothing to look at yet. It probably waits for Panasonic's daemons, none of which run here:

| Socket | Seen | Server on the TV |
|---|---|---|
| `/tmp/gwin` | In the trace: a `tvsh_thread` and the `PanaTTS Worker` thread connect to it | Panasonic's window server (`libgwin`) |
| `/tmp/ua_b2g_socket` | In the trace | Probably `user_agentd` |
| `/tmp/tvsh_socket` | Named in libxul, not seen in the trace | `tvsh`, the TV's shell and settings service |

## Next steps

1. **Find what triggers the first paint.** Listen on `/tmp/gwin` with a small server that logs what Gecko sends, then work out the answers.
2. **Capture the screen.** Once Gecko renders, its frames land in the shared memory behind the fake `recs` buffers. tvabi can write them out on a signal.
3. **Input.** The remote's keys arrive through `tvsh` (`b2g_key_delivery.lsp`), not through a keyboard device.

What this can't do: video and audio go to the hardware decoders (`/dev/dtv/video0`, `/dev/dtv/audio0`) through Panasonic's middleware. Faking those wouldn't test the TV's real playback, where crashes like yt-tv's ad crash happen. For web apps, Mozilla's desktop Gecko 34 builds remain the practical choice (see the [main README](../README.md#testing-without-the-tv)).
