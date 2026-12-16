# tvabi: the TV's programs on a stock FreeBSD kernel

A small library that lets programs from the TV's firmware run in a `chroot` on a stock FreeBSD armv7 kernel (tested on 14.4 in QEMU), despite Panasonic's 32-bit `time_t` ([why it's needed](../docs/firmware.md#why-it-fails-32-bit-time_t)).

It is preloaded in front of the TV's libc. Each system call that passes a structure holding a time (`stat`, `fstat`, `lstat`, `fstatat`, `gettimeofday`, `clock_gettime`, `nanosleep`, `select`, `pselect`, `kevent`, `_umtx_op` timeouts, `getrusage`, `wait4`, `wait6`, itimers, POSIX timers, `utimes` and others, plus the `kern.boottime` sysctl) goes through a wrapper. The wrapper calls libc's own stub with a buffer in the kernel's layout and converts the result to the TV's. Internal libc and libthr calls go through the PLT, so they are covered too.

## Use

1. Set up the VM and rootfs as in [docs/firmware.md](../docs/firmware.md#what-was-tried): the TV's rootfs in `/tv`, with `devfs` mounted on `/tv/dev`.
2. Build on any machine with clang and lld, then copy `tvabi.so` to `/tv/tvabi.so`:

   ```sh
   ./build.sh path/to/rootfs
   ```

3. Run programs with the static `/rescue/chroot`, so that the VM's own loader doesn't try to preload the library into `chroot` itself:

   ```sh
   env -i LD_PRELOAD=/tvabi.so /rescue/chroot /tv /usr/bin/csh
   ```

## Fake TV devices

The TV's `libxul.so` has Panasonic's graphics code built in and opens the TV's drivers directly. tvabi fakes three of them:

| Device | What it is on the TV |
|---|---|
| `/dev/recs0`, `/dev/recs1` | 2D blitter and DMA heap: Gecko allocates, maps and cache-syncs its buffers here |
| `/dev/genfb_gen` | Framebuffer surfaces |
| `/dev/cnode_*`, `/dev/cnode_cmd/<id>` | The display tree: containers, images, colours, one node per window |

Each `open` gets an anonymous shared-memory object, so `mmap` works at any offset. Every `ioctl` succeeds, leaves its output zeroed, and is logged as `tvabi: ioctl <device> cmd=… 'R' nr=73 len=16 in out arg: …`; set `TVABI_QUIET=1` to silence it. Answers that the code turns out to check go in `fake_ioctl()`.

`TVABI_NO_CRASH_HANDLER=1` stops Gecko from installing its SIGSEGV/SIGBUS handlers, so a core dump shows where the fault happened rather than the handler.

## Running b2g

Besides tvabi, `b2g` needs three things that `surfer` and the TV's boot normally provide:

1. **Window ids on the command line:** `b2g -cnode 1 -cnode-mouse 2`. `surfer` creates the display nodes and passes their ids. Without them, Gecko exits with `NotifyScreenInitialized: no root id`.
2. **`/tmp/MODEL_CONFIG`**: a 6988-byte binary model description that `initcfg` builds at boot. Gecko maps it at a fixed size; 6988 zero bytes are accepted.
3. **Fonts.** The TV keeps them on its user partition (`/data/local/fonts`), which the update doesn't include. Without any, `nsFontMetrics` has no font group and Gecko crashes on the first layout. `./setup-fonts.sh <rootfs> fonts.tgz` makes stand-ins from Liberation, FreeFont, DejaVu and WenQuanYi. Unpack it in `/tv` and delete `/tv/tmp/fontconfig`: fontconfig caches an empty font directory and never rescans it.

`run-b2g.sh` does a run inside the VM. It fetches `tvabi.so` from a web server on the host (QEMU's user network reaches it at `10.0.2.2:8000`):

```sh
B2G_ARGS='-cnode 1 -cnode-mouse 2' sh run-b2g.sh 150     # TRACE=1 adds ktrace, B2G_ENV=... sets variables
```

## What works

| Program | Without | With tvabi |
|---|---|---|
| `sash`, `csh` | Segmentation fault | Work. File dates and `time` come out right. |
| `ps` | Segmentation fault | Runs, lists no processes: `kinfo_proc` holds times and isn't converted. |
| `b2g` | `Couldn't calculate the application directory.` | Starts and keeps running (tested for 150 s): XPCOM, the profile, the fake display tree at 1920×1080, `shell.js`, IndexedDB, update timers, and two content processes. Nothing is drawn yet: Gecko allocates only the 64×64 mouse cursor buffer. |

## Where it stops

Gecko never allocates a buffer for its window, so there is nothing to capture yet. It probably waits for Panasonic's daemons: it tries `/tmp/gwin` (the window server), `/tmp/tvsh_socket` and `/tmp/ua_b2g_socket`, and none of them exist here.

Even with drawing working, video and audio go to the hardware decoders `/dev/dtv/video0` and `/dev/dtv/audio0`, which are not faked. Media playback, where the TV's own bugs tend to be, can't be tested this way. To test web apps, Mozilla's desktop Gecko 34 builds remain the practical choice (see the main README).

## Notes

- `ktrace` on `b2g` produces traces large enough to stall the emulated VM. Trace short runs only.
- Why FreeBSD 14 and not 9.3: stock FreeBSD 9.3 also uses a 64-bit `time_t` on ARM (only Panasonic's build differs), so it would need the same conversion. It also has no kernel for QEMU's generic ARM board, and the board it can run on (`versatilepb`) has an ARMv5 CPU, while the TV's binaries need ARMv7 with VFP and NEON.
