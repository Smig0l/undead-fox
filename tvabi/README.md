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

The TV's `libxul.so` opens Panasonic's graphics drivers directly. tvabi fakes `/dev/recs*` (blitter and DMA heap), `/dev/genfb*` (framebuffer surfaces) and `/dev/cnode_*` (the display tree). Each `open` gets anonymous shared memory, so `mmap` works. Every `ioctl` succeeds with zeroed output and is logged; set `TVABI_QUIET=1` to silence it. `TVABI_NO_CRASH_HANDLER=1` keeps Gecko's SIGSEGV/SIGBUS handlers out, so core dumps show the real fault.

With `TVABI_FB` set, it also shows `b2g`'s screen on QEMU's display and passes the keyboard on as the TV's remote ([how](../docs/b2g-qemu.md#the-screen-and-the-remote)).

## What works

| Program | Without | With tvabi |
|---|---|---|
| `sash`, `csh` | Segmentation fault | Work. File dates and `time` come out right. |
| `ps` | Segmentation fault | Runs, lists no processes: `kinfo_proc` holds times and isn't converted. |
| `b2g` | `Couldn't calculate the application directory.` | Boots the system app and runs sideloaded apps, with software rendering. It also needs window ids, `/tmp/MODEL_CONFIG`, fonts, the TV's profile and a few prefs. |

Running the TV's `b2g`, what it needs, the fake devices' ioctls and how to debug it are in **[docs/b2g-qemu.md](../docs/b2g-qemu.md)**.

## Files

| File | What it is |
|---|---|
| `tvabi.c`, `build.sh` | The library |
| `start.sh`, `vm.sh` | Start everything, or just the VM ([how](../docs/b2g-qemu.md#running-b2g)) |
| `run-b2g.sh` | Runs `b2g` inside the VM ([how](../docs/b2g-qemu.md#running-b2g)) |
| `msetest/` | A test app that reproduces the MediaSource crash ([why](../docs/b2g-qemu.md#yt-tv-and-the-mse-crash)); run `make-video.sh` before installing it |
| `setup-fonts.sh` | Stand-in fonts for the chroot ([why](../docs/b2g-qemu.md#fonts)) |
| `tools/` | Scripts for reading the TV's stripped `libxul.so` ([how](../docs/b2g-qemu.md#debugging-a-crash)), `console.py` for commands on the VM's serial console, and `marionette.py` for scripts and screenshots ([how](../docs/b2g-qemu.md#marionette-screenshots-and-apps)) |
