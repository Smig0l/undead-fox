# Running the TV's b2g in QEMU

This is how to run the Gecko from the TV's own firmware (`/usr/local/b2g/b2g`, Gecko 34 with Panasonic's changes) in an emulated ARM machine, and how far it gets. The Gecko in Mozilla's simulators is close; this one is the actual binary from the CX750 firmware, with Panasonic's widget layer, prefs and JS modules.

**Status (December 2026):** `b2g` boots the TV's Gaia: the B2G shell, Panasonic's system app (`smart-system`) and its core apps, with apps in their own processes. Sideloaded apps install and start through the same devtools port as on the TV, so [tv-deploy](../tv-deploy/) and [tvtools](../tvtools/) work against the emulator, and Marionette gives scripted access, clicks and screenshots. The whole screen shows in QEMU's window, and the keyboard works as the remote ([The screen and the remote](#the-screen-and-the-remote)). With network access, [yt-tv](../apps/yt-tv/) loads YouTube's TV site through its proxy and opens a video. It renders with Gecko's software compositor, not the TV's GPU, and **it can't play video**: there is no hardware decoder, so yt-tv shows YouTube's "Something went wrong". Without tvabi's guard, the first H.264 data appended to a MediaSource crashes the app's process, in the same place every time. That crash and what it says about yt-tv's ad crash are in [yt-tv and the MSE crash](#yt-tv-and-the-mse-crash). It isn't a replacement for testing on the TV.

![tv-inspector running in the emulated TV](images/b2g-qemu-tv-inspector.png)

*[apps/tv-inspector](../apps/tv-inspector/) installed with tv-deploy and running in the TV's own Gecko under QEMU. Screenshot through Marionette.*

## Contents

- [How it works](#how-it-works)
- [Why FreeBSD 14 and not 9.3](#why-freebsd-14-and-not-93)
- [Setup](#setup)
- [Running b2g](#running-b2g)
- [The screen and the remote](#the-screen-and-the-remote)
- [What it needed, step by step](#what-it-needed-step-by-step)
- [Marionette, screenshots and apps](#marionette-screenshots-and-apps)
- [The fake devices](#the-fake-devices)
- [Debugging a crash](#debugging-a-crash)
- [yt-tv and the MSE crash](#yt-tv-and-the-mse-crash)
- [Limits](#limits)
- [Next steps](#next-steps)

## How it works

```
QEMU (virt board, Cortex-A15)
└── stock FreeBSD 14.4 armv7 kernel             64-bit time_t
    └── chroot /tv: the TV's rootfs              Panasonic's FreeBSD 9.3 userland, 32-bit time_t
        └── LD_PRELOAD=/tvabi.so                 converts time structures, fakes the graphics drivers
            └── /usr/local/b2g/b2g -profile /usr/local/b2g/profile -cnode 1 -cnode-mouse 2 -marionette
```

Four pieces make it work:

1. **The kernel ABI.** Panasonic's userland uses a 32-bit `time_t`; every stock FreeBSD kernel for ARM uses 64 bits. [tvabi](../tvabi/) sits in front of the TV's libc and converts every system call that carries a time (`stat`, `kevent`, `_umtx_op` timeouts, `gettimeofday` and about 35 more). See [firmware.md](firmware.md#why-it-fails-32-bit-time_t) for how the difference was found.
2. **The hardware.** The TV's `libxul.so` has Panasonic's graphics code built in, and it opens the TV's drivers directly. tvabi fakes those devices (see [The fake devices](#the-fake-devices)).
3. **What the TV's boot provides.** Window ids, a model description file, the fonts and the profile (see [What it needed](#what-it-needed-step-by-step)).
4. **Prefs for a machine without the TV's GPU.** Software compositing instead of the Mali GPU, and Gecko kept online (see [Profile and prefs](#profile-and-prefs)).

## Why FreeBSD 14 and not 9.3

The TV runs FreeBSD 9.3, but a stock 9.3 would not be any closer:

- **The ABI difference is Panasonic's, not 9.3's.** Upstream FreeBSD has used a 64-bit `time_t` on ARM in every release, 9.3 included. A stock 9.3 kernel would need the same conversion.
- **Stock 9.3 can't run ARMv7 programs.** The TV's binaries need ARMv7 with VFP and NEON. In the `releng/9.3` source, `sys/arm` stops at ARMv5-era CPUs (ARM9, XScale and similar): no Cortex or ARMv7 code, no VFP, and no config for QEMU's `virt` board. There was no 9.3 release for ARM either. The ARMv7 support in the TV's kernel isn't in stock 9.3, and that kernel only fits the TV's MediaTek board.
- **There is no FreeBSD user-mode emulator on Linux.** QEMU's `bsd-user` only runs on BSD hosts.

The kernel only shows through system calls, and tvabi converts those, so a recent kernel is fine.

## Setup

You need a Linux machine with `qemu-system-arm`, U-Boot for QEMU, clang and lld, about 4 GB of disk, and the TV's rootfs. To get the rootfs, follow [firmware.md](firmware.md#unpacking-it); you need `out/PEAKS/root.tgz` and the extracted `rootfs/` folder. No KVM is needed; the VM is fully emulated and slow (a boot takes a few minutes).

On Ubuntu 24.04:

```sh
sudo apt-get install qemu-system-arm qemu-system-gui qemu-utils u-boot-qemu clang lld \
  fonts-liberation fonts-dejavu-core fonts-freefont-ttf fonts-wqy-zenhei
```

Debian 13 has the same packages. The scripts expect the working files in `emu/` (ignored by git): the FreeBSD image in `emu/vm`, and the files for the VM in `emu/www`.

### 1. The VM

```sh
mkdir -p emu/vm emu/www && cd emu/vm
curl -LO https://download.freebsd.org/releases/arm/armv7/ISO-IMAGES/14.4/FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img.xz
xz -dk FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img.xz
qemu-img resize -f raw FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img 8G   # grown on first boot; sparse, about 2 GB used
cd ../..
```

The first boot needs one change made without the graphics card: with a card present, FreeBSD moves its console to it, has no driver to draw there, and the serial port goes silent. Start [`vm.sh`](../tvabi/vm.sh) once with its `bochs-display` and `qemu-xhci` lines taken out, log in on the serial console (`nc 127.0.0.1 4444`, `root` / `root`), and run:

```sh
echo 'boot_serial="YES"' >> /boot/loader.conf          # keep the console on the serial port
echo 'hw.usb.usbhid.enable=1' >> /boot/loader.conf     # the USB driver used for the keyboard here
```

If you connect while U-Boot counts down, a keypress stops it at its `=>` prompt; type `boot`. [`console.py`](../tvabi/tools/console.py) runs single commands on this console, logging in if needed: `python3 tvabi/tools/console.py 'uname -a'`.

The two forwarded ports reach Gecko from the host: 2828 is Marionette, 52222 the devtools server that tvtools and tv-deploy use on the TV.

### 2. Files from the host

QEMU's user network reaches the host as `10.0.2.2`. Serve a folder with `root.tgz`, `tvabi.so`, `fonts.tgz` and `run-b2g.sh` in it:

```sh
python3 -m http.server 8000 --bind 127.0.0.1 -d emu/www
```

Build the two generated files on the host first:

```sh
tvabi/build.sh path/to/rootfs                     # tvabi/tvabi.so
tvabi/setup-fonts.sh path/to/rootfs emu/www/fonts.tgz     # stand-in fonts, see below
```

### 3. The rootfs in the VM

```sh
mkdir -p /tv && cd /tv
fetch -qo - http://10.0.2.2:8000/root.tgz | tar xzf -
fetch -qo - http://10.0.2.2:8000/fonts.tgz | tar xzf -
rm -rf /tv/tmp/fontconfig
echo 'devfs /tv/dev devfs rw,late 0 0' >> /etc/fstab && mount /tv/dev
fetch -qo /root/run-b2g.sh http://10.0.2.2:8000/run-b2g.sh
```

To check that the ABI layer works, run a shell from the TV. Without tvabi it crashes with a segmentation fault:

```sh
env -i LD_PRELOAD=/tvabi.so /rescue/chroot /tv /usr/bin/csh
```

Use `/rescue/chroot`, which is statically linked. The normal `chroot` is dynamic, so the VM's own loader would try to preload `/tvabi.so` into it, and the file only exists inside `/tv`.

## Running b2g

Once set up, one command starts the file server, the VM and `b2g` (about 3 minutes), and sets the VM's clock:

```sh
tvabi/start.sh          # again while the VM is up: restart only b2g, with the latest tvabi.so
tvabi/start.sh stop     # shut the VM down
```

The screen is black until an app opens: the system app is transparent, because on the TV it sits over the TV picture. `node tv-deploy/deploy.js 127.0.0.1 apps/tv-inspector` gives something to look at.

By hand, inside the VM:

```sh
B2G_ENV=TVABI_QUIET=1 sh /root/run-b2g.sh 3600
```

[`run-b2g.sh`](../tvabi/run-b2g.sh):

1. fetches the latest `tvabi.so`, creates `/tmp/MODEL_CONFIG` if needed, and points DNS at QEMU's resolver (`/tv/auto/work/resolv.conf`, which the TV's `/etc/resolv.conf` links to);
2. on the first run, creates the profile as the TV does and adds the emulator's prefs (see [Profile and prefs](#profile-and-prefs));
3. starts `b2g` with the TV's arguments plus `-marionette`;
4. once Marionette listens, switches Gecko online and starts the devtools server on port 52222, through a loopback connection (and, with `CA_B64`, adds a CA certificate);
5. after the given number of seconds, kills `b2g` and prints the end of its output (without the ioctl lines).

It prints `[gecko online: marionette on port 2828, devtools on port 52222]` about a minute after the start. By hand, the command is:

```sh
env -i HOME=/tmp \
  LD_LIBRARY_PATH=/usr/local/lib:/usr/local/lib/nss:/usr/local/b2g \
  LD_PRELOAD=/tvabi.so \
  /rescue/chroot /tv /usr/local/b2g/b2g -profile /usr/local/b2g/profile -cnode 1 -cnode-mouse 2
```

| Variable | Effect |
|---|---|
| `B2G_ARGS` | Arguments for `b2g` (the script). Without `-marionette`, the script doesn't do step 4. |
| `B2G_ENV` | Extra variables, e.g. `TVABI_NO_CRASH_HANDLER=1` (the script) |
| `CA_B64` | A file with a base64 DER certificate that Gecko then trusts for HTTPS, for networks whose proxy re-signs TLS (the script). It's added for the session only, not saved in the profile. |
| `TRACE=1` | Run under `ktrace` (the script). Keep the run short: see [the warning](#debugging-a-crash). |
| `TVABI_QUIET=1` | No `tvabi:` lines |
| `TVABI_DECODERS=<n>` | Fakes the hardware decoder, with `n` available: see [The fake decoder](#the-fake-decoder) |
| `TVABI_NO_APPEND_GUARD=1` | Turns off [the guard](#yt-tv-and-the-mse-crash) against the MSE crash |
| `TVABI_NO_CRASH_HANDLER=1` | Gecko's SIGSEGV/SIGBUS handlers aren't installed, so core dumps show the real fault |

A good run prints:

```
-*- B2GAppMigrator.js: Unhandled topic: profile-after-change
Crash reporter : disabled at build time.LogShake: starting captureLogs listener
-*- SettingsRequestManager: No keys to change entered!
PAC file installed from data: URI
System JS : ERROR (null):0 - Return value of DOMModelData.data is not an object.
JavaScript error: app://smart-system.gaiamobile.org/gaia_build_defer_index.js, line 282: NS_ERROR_UNEXPECTED:
*** UTM:SVC TimerManager:notify - notified @mozilla.org/b2g/webapps-update-timer;1
```

The two errors come from the system app asking for Panasonic services that aren't there, and don't stop it.

**Set the clock.** The `virt` machine has no clock FreeBSD can read, so the VM starts in the past (the firmware's build date, or 1970), and Gecko rejects every HTTPS certificate as not yet valid, or as issued by an expired CA. Set the date before starting `b2g`, from the host's `date -u +%Y%m%d%H%M.%S`: `date -u 202612162315.27`.

## The screen and the remote

**The screen.** Gecko's software compositor asks the window for something to draw each frame on (`nsIWidget::StartRemoteDrawing`). Panasonic's `nsWindow` doesn't implement it, so it returns null and `BasicCompositor::BeginFrame` (libxul `0x871ff8`) drops the frame. tvabi replaces that method and `EndRemoteDrawing` in `nsWindow`'s vtable (`_ZTV8nsWindow`, entries `+0x110` and `+0x114`). The first hands out a DrawTarget over a 1920×1080 buffer, made with Gecko's own `CreateDrawTargetForData` (`0x811c50`). The second copies the changed rows to QEMU's `bochs-display`. This is the finished frame, with apps in their own processes included.

FreeBSD's armv7 kernel has no driver for that card, and doesn't need one: tvabi maps its memory and registers through `/dev/mem`. `run-b2g.sh` finds the two addresses with `pciconf` and passes them as `TVABI_FB`. Without the card, `b2g` runs as before, with nothing shown. The offsets are for firmware 3.252; tvabi checks them and leaves other builds alone.

**The remote.** tvabi reads the USB keyboard from `/dev/input` and calls `notifyKey` and `notifyKeyboard`, which `libxul` exports and the TV's own remote code calls too.

| Key | Remote |
|---|---|
| Arrows, Enter | Arrows, OK |
| Esc, Backspace | BACK/RETURN |
| Home | HOME |
| F1–F4 | Red, green, yellow, blue |
| F5, F6, F7, F8 | APPS, MENU, OPTION, INFO |
| F9, F10, F11 | Play, pause, stop |
| Page Up, Page Down | Channel up, down |
| Letters, digits, symbols | Typed as text, US layout |

There is no mouse.

**On WSL**, the window goes through Windows' WSLg. If no Linux window appears any more, QEMU's included, and QEMU hangs before opening its ports, WSLg is stuck: `wsl --shutdown` in Windows restarts it (and everything else in WSL).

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
| Runs, but nothing is drawn; `shell.js` line 198: `getCharPref` fails | No profile: `b2g.system_startup_url` is unset, so `shell.js` never creates the system app's frame | The TV's profile, `-profile /usr/local/b2g/profile` |
| `ERR base/src/mali_base_context.c 165`, then SIGSEGV in `nsWindow::DoDraw` | The GPU driver has no `/dev/mali`, the compositor can't start, and `nsWindow::GetLayerManager` returns null | GPU prefs off |
| The same SIGSEGV | Gecko drops the software compositor unless asked for it: `CreateCompositor` turns `BASIC` into `NONE` | `layers.offmainthreadcomposition.force-basic` |
| — | The system app runs; sideloaded apps install and render | |

### Profile and prefs

On the TV, `tvsh` unpacks `/usr/local/b2g/profile.tgz` into `/apps_nv/b2g` and starts `b2g -profile /usr/local/b2g/profile -cnode <id> -cnode-mouse <id> -vcnode <id>` (`/usr/local/b2g/profile` links to `/apps_nv/b2g/profile`). The profile's `user.js` sets `b2g.system_startup_url` to `app://smart-system.gaiamobile.org/index.html`. Without it `shell.js` gives up and the window stays empty. `run-b2g.sh` does the same unpacking into `/tv/auto/apps_nv/b2g` (`/apps_nv` links to `/auto/apps_nv` in the rootfs).

It then appends prefs that only the emulator needs:

| Pref | Why |
|---|---|
| `layers.acceleration.disabled` true, `layers.composer2d.enabled` false, `gfx.canvas.azure.accelerated` false, `webgl.disabled` true | There is no Mali GPU. With acceleration on, `libmali` fails and the compositor with it. |
| `layers.offmainthreadcomposition.force-basic` true | Lets Gecko use its software compositor. Panasonic's `nsWindow` has no fallback when the compositor fails, and crashes in `DoDraw`. |
| `network.manage-offline-status` false | One of the two steps that keep Gecko online (see [Marionette](#marionette-screenshots-and-apps)) |

Delete `/tv/auto/apps_nv/b2g` to start again from a clean profile.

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

## Marionette, screenshots and apps

The build includes Marionette, Mozilla's test-automation server; `-marionette` turns it on, on port 2828. [`tvabi/tools/marionette.py`](../tvabi/tools/marionette.py) is a small client for its Gecko 34 protocol:

```sh
python3 tvabi/tools/marionette.py js 'return document.getElementById("systemapp").src'
python3 tvabi/tools/marionette.py shot-app app.png --frame 0     # the first app frame
python3 tvabi/tools/marionette.py shot chrome.png               # the chrome window
python3 tvabi/tools/marionette.py apps                          # open app frames, in --frame order
python3 tvabi/tools/marionette.py click 960,947 --frame 0       # a mouse click in an app
```

Scripts run in the chrome window (`shell.html`) with chrome privileges; reach the system app through `document.getElementById("systemapp").contentWindow`. `shot-app` uses the mozbrowser `getScreenshot()` of an app's frame, which works for apps in their own process. `shot` uses `drawWindow` on the chrome window, which can't see those, and with no app open it's all magenta: the system app is transparent, because on the TV it sits over the TV picture.

Two things stood in the way:

- **Gecko goes offline.** There is no network manager, so Gecko marks itself offline, and an offline Gecko closes every accepted connection except loopback ones. Marionette accepts the host's connection and drops it before its greeting. Loopback works, so the script sends `Services.io.offline = false` through `nc 127.0.0.1 2828` once Marionette listens.
- **`newSession` doesn't answer.** On B2G it waits for the system app's frame to load Marionette's content script, which doesn't happen here. The client sends it without waiting, and chrome-context scripts work after it.

**Apps.** The script also starts the devtools server the way the TV's Devtools switch does (`USBRemoteDebugger.start()` in `chrome://b2g/content/devtools/debugger.js`, on port 52222), and answers its connection prompt with yes. Then the repo's tools work against `127.0.0.1` as against the TV:

```sh
node tv-deploy/deploy.js 127.0.0.1 apps/tv-inspector
```

**Remote keys.** On the TV, a thread in `libxul` connects to `/tmp/gwin`, Panasonic's window server, a Lisp interpreter (`libgwin`). It sends `(load "/usr/local/glisp/surfer/b2g_key_delivery.lsp")` framed as `{u32 0, u32 length, text}`, and reads binary events back: `{u32 type, u32 length}` and a body. Type 2 is key press, 3 key release, 28 repeat, with the body `{u32 TV key code, u32 x, u32 y}`; `TVKeycodeToKeysym()` from `libtvsh` maps the code. The emulator doesn't need it: tvabi calls the same functions directly ([above](#the-screen-and-the-remote)).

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

The main process only allocates the 64×64 mouse pointer buffer. With the software compositor, app content is drawn in Gecko's own memory, and `shot-app` reads it from there.

## Debugging a crash

**Core dumps.** Set `TVABI_NO_CRASH_HANDLER=1`, or the core shows Gecko's handler re-raising the signal. The core lands in `/tv/b2g.core`; an app's process leaves `/tv/plugin-container.core` (its `libxul` is at `0x20074000`), and `dmesg` says which signal ended it. Without a debugger:

- `procstat -v /tv/b2g.core` gives the load addresses. `libxul.so` loads at `0x2030c000` in every run.
- The faulting thread's registers are in the first `NT_PRSTATUS` note. Find the note segment with `readelf -l`, dump it with `od -A n -t x4`, and look for the `FreeBSD\0` note with version 1 and sizes 96, 68, 264. `pc` is the 16th register word.
- For a rough backtrace, dump the stack from the `LOAD` segment that holds `sp`, and keep the words that fall inside libxul's `.text`.

**gdb.** FreeBSD's base system on armv7 has no debugger, but the `gdb` package works. With no network for `pkg` in the VM, download the package and its dependencies on the host from `https://pkg.freebsd.org/FreeBSD:14:armv7/quarterly/All/` (the list is in `packagesite.pkg`), serve them, and unpack each in the VM with `tar -xf <file>.pkg -C / --exclude '+*'`, then `ldconfig -m /usr/local/lib`. On a core, `set sysroot /tv` lets gdb load the chroot's libraries, which gives a backtrace by library and the exported names:

```sh
cd /tv && gdb -batch -ex 'set sysroot /tv' -ex bt -ex 'info registers' \
  /tv/usr/local/b2g/plugin-container /tv/plugin-container.core
```

On a live process gdb didn't find them, so use absolute addresses (`libxul` base + offset). Attach as soon as `libxul` is mapped:

```sh
env -i … /rescue/chroot /tv /usr/local/b2g/b2g … &
P=$!; while ! procstat -v $P | grep -q libxul; do sleep 0.2; done
gdb -batch -x script.gdb -p $P
```

**Reading libxul.** The TV's `libxul.so` is stripped and built without RTTI, but it exports many symbols. In the code segment, file offsets equal addresses; in the data segment, the file offset is the address minus `0x1000`. A class's vtable can be found through its constructor, which stores it, often through a GOT entry that `readelf -r` names. In [tvabi/tools](../tvabi/tools/) (Python, with `numpy` and `capstone`):

| Script | Does |
|---|---|
| `xref.py <elf> 32a9c0 1b129f0 <string addresses>` | Finds the code that loads a string (ARM PIC `ldr rX,[pc,#n]` + `add rX,pc,rX`) |
| `callers.py <elf> 32a9c0 1b129f0 <function addresses>` | Finds `bl`/`b` calls to a function |
| `dis.py <elf> <start> <end>` | Disassembles, naming strings and PLT calls |

Get string addresses with `strings -t x`. `32a9c0` and `1b129f0` are libxul's `.text` offset and size.

**System calls.** `ktrace -i -f /tmp/kt.out env … /rescue/chroot …` and then `kdump -f /tmp/kt.out`, or `TRACE=1` in the script. ktrace goes in front of `env`, because ktrace itself is dynamic. **Warning:** traces of `b2g` grow large fast, and decoding a long one stalled the emulated VM until it was restarted. Trace runs of a minute or two, and filter with `grep`.

## yt-tv and the MSE crash

yt-tv crashes on the TV when an ad starts. In the emulator, yt-tv gets as far as the watch page: it loads YouTube's TV site through its proxy, filters the ads out of the player response (`removed ad: adPlacements`), and the player creates its MediaSource and adds an `avc1` and an `mp4a` source buffer. Then the app's process dies with SIGSEGV. [`tvabi/msetest`](../tvabi/msetest/) reproduces it without YouTube: it appends an fMP4 init segment, then fragments. It crashed on the first fragment every time, until tvabi got the guard described below.

**What happens.** The first append, the init segment, creates the media decoder. Its initialization (`MhsDtvAvDriver`) first asks for a "tube" (`/dev/tube_gen`, through helpers built into `libxul`), then for a hardware video decoder (`/dev/dtv/video0`). The emulator has neither. The log only shows the tube:

```
tube_create: No such file or directory
tube_get_id: Bad file descriptor
tube_set_genid_prio: Bad file descriptor
```

The tube isn't what matters: that step (libxul `0x11a7de4`) returns success even when every call fails. The next one (`0x11a805c`) returns `NS_ERROR_FAILURE` when it can't open a video decoder, and logs nothing.

Gecko then shuts the MediaSource's track buffer down without saying so to the page. `loadedmetadata` still fires, and before the next append, JS sees nothing wrong: the MediaSource is `open`, `video.error` is null, `readyState` is 3. The next `appendBuffer` crashes on the main thread in `TrackBuffer::AppendDataToCurrentResource` (libxul `0x116bd0c`): it calls `mParentDecoder->NotifyBytesDownloaded()`, and `mParentDecoder` is null. The core shows the track buffer as `TrackBuffer::Shutdown()` leaves it: no task queue, no decoders, no parent decoder, but `mCurrentDecoder` still set. Appends run from a runnable (`appendBuffer` is asynchronous, as in Gecko 35), with the data copied, so the page can't catch the crash with try/catch.

| libxul offset | Function (Gecko 34/35 names) |
|---|---|
| `0x116bcb4` | `TrackBuffer::AppendDataToCurrentResource`, crash at `0x116bd0c` |
| `0x116e540` | `TrackBuffer::AppendData` |
| `0x116e858` | `SourceBuffer::AppendData(data, timestampOffset)`, the async part |
| `0x11717b8` | The append runnable's `Run()` |

**b2g dies too.** With yt-tv, the app's crash takes the main process with it, and the screen stays black until b2g is restarted. The app's proxy has TCP sockets open, whose other half is in the main process; after the app's death the log shows `ABORT: __delete__()d actor` in `PTCPSocket.cpp`, and b2g exits with signal 11. This isn't fixed: it can happen whenever an app with open `mozTCPSocket` connections crashes.

**The guard in tvabi.** When the tube is first asked for, `guard_append` in [`tvabi.c`](../tvabi/tvabi.c) patches the start of `TrackBuffer::AppendData` to return false if `mParentDecoder` is null. Gecko then fires `error` on the SourceBuffer and ends the MediaSource, as for any decode error. `msetest` keeps running, and yt-tv retries, then shows YouTube's error screen. To reproduce the original crash, remove the `guard_append()` call in `w_open`. The TV's own libxul isn't changed by this.

**What it suggests for the TV.** On the TV videos play, so a missing decoder is the emulator's problem. But the bug isn't: **whenever Gecko can't get a hardware video decoder, the next append kills the app**, with no JS-visible warning. [The fake decoder](#the-fake-decoder) shows when that can happen around an ad.

### The fake decoder

`TVABI_DECODERS=<n>` makes tvabi fake the tube, video, audio, stream and timer (`aterm`) devices, with at most `n` video decoders in use per process (9 at most). Gecko then sets its decoder up and takes the data, but **nothing plays**: the data is dropped, no event comes, and the clock stays at 0. `TVABI_NO_APPEND_GUARD=1` turns the guard off, so a missing decoder crashes as on the TV. `tvabi: av` lines in `/tmp/b2g.out` show decoders opening and closing.

```sh
B2G_ENV='TVABI_DECODERS=1 TVABI_NO_APPEND_GUARD=1' tvabi/start.sh
```

A throwaway test app (not in this repo) went from one MediaSource to another and back, like an ad break, 5 times in each of three ways:

| Way | 1 decoder, no guard | 2 decoders, no guard | 1 decoder, guard |
|---|---|---|---|
| Drop the source, wait 1 s, attach the new one | fine | fine | fine |
| Give the same `<video>` a new source at once | fine | fine | fine |
| Ad in a second `<video>`, the first keeps its source | **crash, first round** | fine | append errors, no crash |

So on one `<video>`, Gecko closes the old decoder before it opens the next, and switching quickly isn't enough to crash. A second `<video>` with its own MediaSource is, when no decoder is left. Two things the emulator can't tell: how many decoders the TV has, and whether its driver frees one as soon as it's closed. If it takes a moment, switching on the same `<video>` could fail too. In yt-tv with 2 decoders, opening three videos, switching between them and YouTube's own retries never used more than one at a time. Ads weren't covered: yt-tv removes them, and with the clock at 0 a mid-video ad never starts.

The devices, as `libxul` uses them:

| Device | ioctl | Does |
|---|---|---|
| `/dev/tube_gen` | `'t'` 2 | Returns 248 bytes; the first word is the tube's id |
| | `'t'` 1, 0 | Clear, set the generation id |
| | `'t'` 6, 8, 12 | Set priorities: generation id, property, 3D |
| `/dev/dtv/video0` | `'v'` 1 | Get a decoder: 300 bytes, the first word returns its number (negative: none), then opened as `/dev/dtv/video<number>` |
| `/dev/dtv/video<n>` | `'v'` 2 | Commands (play, stop and so on) |
| `/dev/dtv/audio0` | `'a'` 1 | The same for audio, 224 bytes; `'a'` 2 is its commands |
| `/dev/dtv/stream0` | `'s'` 1 | The same for the data stream, 120 bytes |
| `/dev/dtv/stream<n>` | `'s'` 21 | Describes the next chunk (timestamps, encryption), whose data follows with `write()` |
| `/dev/dtv/aterm0` | `'a'` 2 | Opens one of five timers; the number comes back in the second word |

Gecko waits on all of them for events with libevent, then reads each event with an ioctl.

**In yt-tv.** [`mods.js`](../apps/yt-tv/js/mods.js) now refuses appends that the MSE spec says must throw `InvalidStateError` (MediaSource not `open`, buffer removed, media element in error), logs `MediaSource sourceopen/sourceended/sourceclose` and each refusal. That guards one way into the dead track buffer, a closed MediaSource, but **not the one the emulator shows**, where nothing is visible to JS. The emulator run with the guard crashed the same way.

## Limits

- **No video.** Video and audio go to the hardware decoders (`/dev/dtv/video0`, `/dev/dtv/audio0`) and the tube device through Panasonic's middleware, none of which exist here. Opening a video gives a decode error (see [above](#yt-tv-and-the-mse-crash)). Faking those devices wouldn't test the TV's real playback either.
- **YouTube's bot check.** From datacenter addresses, YouTube soon answers with "This content isn't available" or "Sign in to confirm you're not a bot", so yt-tv can't be tested there for long.
- **Software rendering.** The TV composites with its Mali GPU; here Gecko's software compositor does it. Layout and JS are the TV's; GPU bugs and speed aren't.
- **No Panasonic services.** None of the TV's daemons run, so `navigator.panaSystem` and anything that talks to them gets no answers. The sockets Gecko tries:

  | Socket | Server on the TV |
  |---|---|
  | `/tmp/gwin` | Panasonic's window server (`libgwin`): remote keys, see [above](#marionette-screenshots-and-apps) |
  | `/tmp/ua_b2g_socket` | Probably `user_agentd` |
  | `/tmp/tvsh_socket` | `tvsh`, the TV's shell and settings service |

- **Slow.** Everything is emulated: `b2g` takes about a minute to start, and an app a few seconds.

For checking web apps quickly, Mozilla's desktop Gecko 34 builds remain the practical choice (see the [main README](../README.md#testing-without-the-tv)); this emulator is for when the TV's own Gecko, prefs and system app matter.

## Next steps

1. **The ad crash.** Find out whether YouTube's player attaches a second `<video>` at an ad, by logging it in yt-tv's `mods.js` on the TV. If it does, have yt-tv drop the first one's source before the second gets its own.
