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

## What works

| Program | Without | With tvabi |
|---|---|---|
| `sash`, `csh` | Segmentation fault | Work. File dates and `time` come out right. |
| `ps` | Segmentation fault | Runs, lists no processes: `kinfo_proc` holds times and isn't converted. |
| `b2g` | `Couldn't calculate the application directory.` | Loads `libxul.so` and Panasonic's libraries (needs `LD_LIBRARY_PATH=/usr/local/lib:/usr/local/lib/nss:/usr/local/b2g`), then exits with `/dev/recs0: No such file or directory` / `fail dma_util_init function`. |

## Why b2g stops there

The TV's `libxul.so` has Panasonic's graphics code built in. It talks directly to the TV's kernel drivers: `/dev/recs0` (a 2D blitter and DMA heap), `/dev/genfb_gen` (framebuffer), `/dev/cnode_*`, and the Mali GPU through `libgwin`. Video and audio go to the hardware decoders `/dev/dtv/video0` and `/dev/dtv/audio0`. Going further means faking those drivers' `ioctl` interfaces, reverse-engineered from the binaries. Even then, media playback, where the TV's own bugs tend to be, would run on fakes. To test web apps, Mozilla's desktop Gecko 34 builds remain the practical choice (see the main README).
