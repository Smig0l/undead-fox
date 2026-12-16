# Inside the TV's firmware

Panasonic publishes firmware updates for its TVs as plain downloads. Unpacking one gives you the TV's root filesystem, so you can read what the TV actually runs instead of guessing. Everything below comes from the **TX-xxCX750E** update **v3.252** (`P153_3252_N025.zip`); other 2015 CX/CR sets should look much the same.

## Confirmed on a real TV

Read from the screens of a **TX-43CX750E** (Italy) in December 2026. Everything else in this document comes from the update file.

| What | Value | Where it's shown |
|---|---|---|
| Model | `TX-43CX750E` | YouTube app's device info |
| Firmware | `3252-10400-02550` (v3.252) | The TV's system information screen; YouTube also reports `3.252` |
| Gecko | `Firefox (34.0)` | YouTube app's device info |
| Chipset | `MT5810` | YouTube app's device info. The firmware's build tag says `MT5595` (see [Operating system](#operating-system)) |
| YouTube app | `web_20261213_19_RC00`, client `TVHTML5, 7.20261213.19.00` | YouTube app's device info |

## Unpacking it

You need Rust (`cargo`) and about 1 GB of free disk.

1. **Download the update.** Panasonic's support site lists updates by region and year, e.g. the [2015 EU/UK/CIS list](https://av.jpn.support.panasonic.com/support/global/cs/tv/download/fw/eu_2015/down_eu_uk_cis_02.html). Pick the `.zip` for your exact model.
2. **Unzip it.** It contains a single `SDDL.SEC` (about 130 MB), the encrypted update package.
3. **Build [sddl_dec](https://github.com/theubusu/sddl_dec)**, an open-source (GPLv3) decrypter for this format:

   ```sh
   git clone https://github.com/theubusu/sddl_dec
   cd sddl_dec && cargo build --release
   ```

4. **Decrypt the package:**

   ```sh
   ./target/release/sddl_dec SDDL.SEC out
   ```

   Add `-v` for details on each module, or `-s` to also keep the update's info files.
5. **Extract the rootfs** into an empty folder, as a normal user:

   ```sh
   mkdir rootfs && tar xzf out/PEAKS/root.tgz -C rootfs
   ```

   tar warns that some entries were "saved as a file". Those are links to the TV's other partitions; each comes out as a small text file holding the link target (for example `netflix` contains `/work/netflix`).
6. **Unpack an app** to read its code. Each Gaia app is a zip:

   ```sh
   unzip rootfs/usr/local/b2g/webapps/smart-system.gaiamobile.org/application.zip -d system-app
   ```

## What the package contains

`sddl_dec` writes:

| File | What it is |
|---|---|
| `out/PEAKS/root.tgz` | The root filesystem, about 130 MB compressed, 280 MB unpacked. |
| `out/PEAKS/DLDATA_LIST.TXT` | Where the TV writes it: `/dev/emmc9`, the root partition. |
| `out/BOOT.bin` | The bootloader (512 KB). |

The update only replaces the system. Your apps, settings and other user data live on separate partitions (`/data`, `/auto/apps_nv`, `/auto/work` and more, see `etc/fstab`) and aren't in the package.

## What the rootfs contains

### Operating system

- **FreeBSD 9.3 on 32-bit ARM.** Binaries are `ELF 32-bit ARM ... for FreeBSD 9.3`, with FreeBSD's loader `libexec/ld-elf.so.1`. This differs from Mozilla's reference Firefox OS devices, which run on Android's kernel ("gonk"). Panasonic's hardware glue isn't in the public B2G source.
- **Chip: MediaTek MT53xx family (build-tagged MT5595).** The kernel itself is the proof: its ARM driver tree is `sys/arm/mt53xx/…`, with MediaTek drivers compiled in (`mtk_msdc.c`, the `mtkhc` USB host controller, `[MTK]` error strings) and an **ARM Mali (Midgard) GPU** (`sys/arm/mt53xx/mali/.../gpu/arm/midgard/`). Every Gecko module also carries the build tag `GBL15MT5595` (`GBL` = global, `15` = 2015). Panasonic's own graphics layer sits on top as DirectFB with a `viera` backend (`libdirectfb_viera.so`). Note: a MediaTek TV SoC is not Android-only — here it runs FreeBSD + Firefox OS. The one `UniPhier` string in the rootfs (Panasonic's older chip brand) is just a joke left in the `netflixd` binary, `Do you believe in UniPhier ?`, not evidence of the hardware. On a real TX-43CX750E, YouTube reports the chipset as **`MT5810`**, not MT5595. Which one is the actual chip's name isn't confirmed; MT5595 may only name the software platform.
- **Kernel** in `boot/kernel/kernel`: a Panasonic-specific image that starts with its boot arguments (`root=/dev/emmc8`, `mem=702M`, …).
- **Storage** is eMMC split into many UFS partitions, listed in `etc/fstab` and mounted on demand under `/auto`.

### Firefox OS (B2G)

All of it is in `usr/local/b2g/`:

| Path | What it is |
|---|---|
| `b2g`, `libxul.so` | Gecko itself. `platform.ini` says **Gecko 34.0**, `BuildID=20180822032054`: Panasonic kept maintaining Gecko 34 until at least 2018. |
| `defaults/pref/b2g.js`, `greprefs.js` | Default prefs. Useful ones: `layers.composer2d.enabled = true` (hardware overlay compositing), `gfx.gralloc.enabled = false`, `devtools.debugger.forbid-certified-apps = true`. |
| `modules/devtools/server/` | The remote-debugging server the TV runs, as readable JS. This is what tvtools talks to, so it's the reference for which actors and replies exist. Panasonic patched it: see [What the debugger can reach](#what-the-debugger-can-reach). |
| `chrome/*.jar` | Gecko's chrome UI, including `content/shell.js`, the top-level B2G shell. |
| `webapps/` | The core Gaia apps (below). |
| `preinstall_apps/` | The 71 content apps: Netflix, YouTube, Apps Market and so on (see [Content apps](#content-apps)). |
| `localappslist/` | Which content apps each country gets, by product ID. |
| `components/Pana*.js` | Panasonic's own web APIs, such as `navigator.panaSystem` (see [Panasonic's private APIs](#panasonics-private-apis)). |

### Core Gaia apps

Each folder in `usr/local/b2g/webapps/` holds a `manifest.webapp` and an `application.zip`. The JS is unminified Gaia code.

| App | What it is |
|---|---|
| `smart-system.gaiamobile.org` | The system app: window management, app switching, notifications. Certified. |
| `smart-home.gaiamobile.org` | The home screen. Certified. |
| `keyboard.gaiamobile.org` | On-screen keyboard. Certified. |
| `tv-deck.gaiamobile.org` | Live TV. |
| `app-deck`, `device-deck`, `search`, `recommend_bar`, `recommend_detail`, `pana-dashboard`, `tutorial`, `xumo-launcher` | Other Panasonic apps; the names suggest the home screen decks, search, recommendations, a dashboard, a tutorial and the Xumo launcher. |

Useful files in the system app:

- `js/app_window_manager.js`: `AppWindowManager.getActiveApp()` and `getAppByURL()`, to find an app's window.
- `js/browser_mixin.js` and `js/screenshot_service.js`: how the TV itself takes screenshots of apps.
- `manifest.webapp`: the system app's permissions and its inter-app connections (`screenshot`, `foregroundapp` and others, most limited to certified apps).

### Content apps

`usr/local/b2g/preinstall_apps/` holds 71 apps, one folder each, named by a 16-digit **product ID** (Netflix is `0010000200000001`, YouTube `0070000200000001`, Apps Market `0387878700000102`). Each folder has a small `manifest.webapp` stub and the real app in `application.zip`. The real manifest inside the zip gives the app an origin of `app://<product ID>.myhomescreen.tv`.

`localappslist/apps_list.dfl` lists which IDs each country gets: the UK gets BBC iPlayer, ITV Hub, All 4 and Freeview Play, Germany gets maxdome and WATCHEVER, and so on. TV features (Media Player, TV Guide, Recorded TV, Mirroring, USB Player, eManual) are content apps too.

Most of them are thin. Some, like Netflix and YouTube, are a few KB of launcher code; others, like Apps Market and Browser, are full apps. Their manifests carry a `panasonic_extension` block with TV-only settings: whether the app can be removed or locked, an extra user-agent suffix, and the app's [DIAL](https://en.wikipedia.org/wiki/Discovery_and_Launch) name for launching it from a phone.

**YouTube** (`0070000200000001`). The copy in the firmware is a placeholder: it shows "This App will be available soon" (text fetched from Panasonic's server, under `fxapp/data/youtube_comingsoon/`) and closes. Its manifest has `latest_check: true` and points to `fxapp/data/0070000200000001/application.zip` on Panasonic's server (see [Downloading apps](#downloading-apps-from-panasonics-server)), so the real app is downloaded after setup. It is a `privileged` app with the `browser` permission and a full-screen `mozbrowser` iframe, so the real version most likely loads YouTube's TV web app in that frame. It registers for DIAL as `YouTube`, which is how casting from a phone starts it. On a real TV, the installed app reports `web_20261213_19_RC00` (client `TVHTML5, 7.20261213.19.00`). That date-stamped version was days old when read, which supports the idea that it loads YouTube's TV web app. It is the web app's version, not the installed package's, and will change as YouTube updates it.

**Netflix** (`0010000200000001`). Not a web app at all: its page calls `connect()` on an element with the path from `appinfo.json`, `/tmp/netflixd_sock`. That hands the screen to the native Netflix player (`usr/local/bin/netflixd`, with its files in `usr/local/netflix/`). The JS only shows a network error if that fails. Netflix can't be removed (`removable: false`).

**Apps Market** (`0387878700000102`). Panasonic's app store, a privileged jQuery app (`market_plus.*.js`). It has two catalogs:

- **Panasonic's own**, through `navigator.panaSystem.serverUrl` (the `mhc-*.myhomescreen.tv` servers listed in `usr/local/etc/server_url`). Installs go through the TV's native app sync: the market calls `apps-install-notify` and the TV downloads the package itself.
- **Mozilla's Firefox Marketplace**, through `marketplace.firefox.com/api/v1/apps/search`. Apps from there install with the standard `navigator.mozApps.installPackage(manifestURL)` or `install(manifestURL)`. Mozilla has since retired the Marketplace, so this half is dead.

### Downloading apps from Panasonic's server

The TV fetches content apps and their updates from Panasonic's app server. `modules/Webapps.jsm` turns a relative `package_path` into a URL by putting the `mhc_xpana_https` server from `usr/local/etc/server_url` in front of it:

```
https://mhc-xpana-eu.myhomescreen.tv/fxapp/data/<product ID>/application.zip
https://mhc-xpana-eu.myhomescreen.tv/fxapp/data/<product ID>/manifest.webapp
```

The second is the update manifest the TV checks for newer versions. `mhc-xpana-eu` is the EU server; other regions' firmware lists their own in `server_url`. The servers resolve (to AWS, eu-west-1), but their HTTPS certificates aren't signed by a public certificate authority.

A plain request gets **`406 Not Acceptable`** from nginx. The TV adds headers of its own: for apps whose manifest has `allow_xpana_connection: true`, `Webapps.jsm` marks the request with `need_xpana_header`, and native code in `libxul.so` adds the headers. Their names and formats are in that binary:

| Header | Format |
|---|---|
| `X-Pana-PF` | `MODEL_ID/<model ID> BOARD/<board> PRODUCT/<product> PF/<platform version> PLAYER/<Gecko version>`. The model ID has five parts, `%s-%s-%s-%s-%s`, built from the TV's `OUTER_MAKER_ID`, `OUTER_MODEL_ID`, `INNER_MAKER_ID`, `INNER_MODEL_ID` and `EXT_MODEL_ID`. |
| `X-Pana-Devid` | `02000000000000000000` followed by the TV's 12-character `NET_DEVICE_ID` (its format suggests the MAC address). |
| `X-Pana-DLGuide-Force` | Name only; its value isn't visible in the binary. |

The binary also has fallback values for when the TV can't read its own:

- `X-Pana-PF`: `MODEL_ID/19-05-19-02022200-00000040 BOARD/US08PRO PRODUCT/US08FHD PF/0.002 PLAYER/34.0a1`
- `X-Pana-Devid`: `02000000000000000000ffffffffffff`

The string `PanasonicDTV` sits next to them and is probably part of the User-Agent. Which of these the server checks hasn't been tested.

The debugger can't attach to Apps Market or any other built-in app (see [What the debugger can reach](#what-the-debugger-can-reach)), so tvtools can't show these headers. The only way to see your TV's own values is to capture its traffic, and that traffic is HTTPS. Only use your own TV's values.

### Panasonic's private APIs

Panasonic added its own APIs to Gecko, in `usr/local/b2g/components/`:

| API | What it gives |
|---|---|
| `navigator.panaSystem.modeldata` | Model information. |
| `navigator.panaSystem.serverUrl` | The TV's server URLs (from `usr/local/etc/server_url`). |
| `navigator.panaSystem.tvstore` | TV settings, e.g. `tvstore.get('languageForTranslation')`. |
| `navigator.panaUnixSocket` | Unix-domain sockets to native daemons. |
| `navigator.panaInputDeviceSetting` | Input device settings. |

They go with the **`pana-ext`** permission, which `modules/PermissionsTable.jsm` grants to `privileged` and `certified` apps only. Every content app above asks for it. Exactly which API checks it is compiled into `libxul.so`, so treat the gating as likely rather than confirmed. A sideloaded app can't have it: the TV's debugger refuses to install any app that asks for `pana-ext` (see below).

### What the debugger can reach

Panasonic changed the debugger's webapps actor (`modules/devtools/server/actors/webapps.js`) so that, with `devtools.debugger.forbid-certified-apps = true` as shipped:

- **It only sees apps you installed yourself.** `getAll` and `listRunningApps` filter out every app that wasn't sideloaded, and `getAppActor` answers `appNotFound` for them, even when they are running. So YouTube, Netflix, Apps Market, the home screen and the system app can't be listed, attached to or debugged.
- **It refuses to install some apps.** Certified apps get `Certified app is forbidden`. Apps that ask for any of `embed-apps`, `engineering-mode`, `embed-widgets` (from the `devtools.apps.forbidden-permissions` pref) or **`pana-ext`** (added by Panasonic's patch) get `Installing apps with any of these permissions is forbidden`.

So a sideloaded app can be `privileged`, but can't use Panasonic's private APIs.

### Everything else

`usr/local/` also holds Panasonic's native TV software outside Firefox OS: `bin/` (79 MB of native programs), `netflix/`, `emanual/` (the built-in manual), `minidom/`, `glisp/`, `freetime/`, `asr/` and others. These are not part of B2G and tvtools can't reach them.

## System services and shell

Firefox OS is only one process on this TV. It is launched and supervised by Panasonic's own native stack, which is where most of the system actually lives.

### Boot and shell

- **There is no bash.** The only shells are FreeBSD's `csh` and **`sash`** (BusyBox-style "stand-alone shell", `usr/bin/sash`), plus two tiny Panasonic ones, `mini_sh` and `fifosh`. The whole rootfs contains exactly one shell script, `usr/local/b2g/run-mozilla.sh`.
- **Boot order:** `init` reads `etc/initrc` (a config file, not a script — static network params, hostname `target1`), which runs `/usr/target/startrc`. That is the one real startup script, with a `#!/usr/bin/sash` line: it sets up the environment (NSS, `LD_LIBRARY_PATH`, `ICU_DATA`), starts `automountd` and `initcfg`, then `exec`s **`tvsh`**, the TV shell.
- **`tvsh`** is the top-level supervisor. It launches the native daemons (`idcd`, `tubed`, `exvd`, …) and then **`surfer`**, which starts the B2G/Gecko process. So Firefox OS is a child of `surfer`, not of the system init.

### Lisp

`surfer` embeds a Lisp interpreter, and a large part of the TV's UI logic — panels, the on-screen keyboard, subtitles, auto-setup, parental lock — is written in it. There are **1055 `.lsp` files** under `usr/local/glisp/`, including the glue that waits for the B2G app and routes remote-control keys into it (`glisp/surfer/b2g-app-wait.lsp`, `b2g_key_delivery.lsp`). This is the layer that decides what the hardware does; Gecko mostly just draws the home screen and apps on top.

### Native daemons

`usr/local/bin/` has ~120 native programs. The long-running services include:

| Area | Daemons |
|---|---|
| Networking | `dhcpc`/`dhcpd`, `autoip`, `wpa_supplicant`, `ipnetd`, `thttpd` (a small web server) |
| DLNA / sharing | `dlnad`, `nmbd`, `smbd`, `smbfsd`, `smbscan` (Samba, for media sharing) |
| TV / tuning | `streamd`, `mcastd`, `dsmcc2`, the various `*_scan` programs, `epg_pal`, `infobard` |
| Media playback | `netflixd`, `mplayer`, `hls_player`, `mcast_player`, `omplayer` |
| Bluetooth | `bluetoothd`, `bsa_server`, `bsa_manager`, `btset` |
| Input / remote | `idcd`, `bidicomd`, `ipvoiced`, `asrd` (speech) |
| System | `cron`, `logger`, `card`, `usbd`, `user_agentd`, `customer_download` |

### No remote login

There is **no** `sshd`, `telnetd`, `getty`, `dropbear` or `inetd` in the firmware, so the TV offers no interactive login or remote shell. The only official way in for development is the devtools debugger that tvtools uses (the socket set by `devtools.debugger.unix-domain-socket` in the prefs). That attaches to Gecko only — it reaches the apps, not `tvsh`, the Lisp layer or the native daemons.

## Can it run in a VM?

Not the whole system. The TV's own kernel and drivers are built for its MediaTek MT53xx board, which QEMU doesn't emulate. The userland runs on a stock FreeBSD kernel only with [tvabi](../tvabi/), a preloaded library that converts Panasonic's different binary ABI (below) and fakes the graphics drivers Gecko opens. With it, command-line tools work, and `b2g` boots the TV's system app and runs sideloaded apps, with software rendering and no video ([b2g-qemu.md](b2g-qemu.md)). For most questions, reading the rootfs is enough; to test behaviour, use the TV.

### What was tried

The QEMU CPU is fine: the binaries are 32-bit ARMv7 (Cortex-A, VFPv4, NEON), which `qemu-system-arm` emulates. The test was to boot a stock FreeBSD on QEMU's generic board and `chroot` into the TV's rootfs, so its programs use their own loader and libraries:

1. Boot the official `FreeBSD-14.4-RELEASE-arm-armv7-GENERICSD.img` with `qemu-system-arm -M virt -cpu cortex-a15`, using U-Boot from Ubuntu's `u-boot-qemu` package as `-bios` and the image as a virtio disk. Log in as `root` / `root`.
2. Copy `root.tgz` into the VM and extract it to `/tv`, then `mount -t devfs devfs /tv/dev`.
3. Run programs with `env -i chroot /tv <program>`, and trace them with `ktrace` / `kdump`.

| Program | Result |
|---|---|
| `gzip -V` | Works. The TV's `ld-elf.so.1` and `libc.so.7` load and run on the new kernel. |
| `sash`, `csh`, `tar`, `ps` | Segmentation fault early on: a jump to address 0. |
| `b2g` | Loads its libraries, then exits with `Couldn't calculate the application directory.` before it loads `libxul.so`. |

### Why it fails: 32-bit `time_t`

Panasonic's FreeBSD 9.3 for ARM uses a **32-bit `time_t`**. Upstream FreeBSD has used 64-bit `time_t` on ARM in every release (checked in the 9.3, 10.4, 11.4 and 12.0 sources), and no stock kernel has a compatibility layer for the 32-bit layout.

The evidence is in the TV's libc: its stdio code reads `st_mode` at offset 8 and `st_blksize` at offset 64 of `struct stat`, with a 100-byte buffer on the stack. With 64-bit `time_t`, `st_blksize` would sit at offset 88.

So every system call that passes a structure holding a time, such as `stat`, `fstat`, `getrusage`, `gettimeofday` and `kevent`, has the wrong layout. The kernel's FreeBSD 11 compatibility calls (`compat11.stat`) are otherwise correct, but they write about 20 bytes more than the TV's code reserved:

- In `sash`, `fstat` in libc's stdio buffer setup overwrites the saved return address, and the function returns to address 0.
- `csh` crashes the same way right after `getrusage`, which returns two `timeval`s.
- In `b2g`, resolving its own path calls `lstat("/usr")`, which overwrites the path buffer; the next lookup is for a garbled name and fails, so Gecko can't find its directory.

### What it would take

- **A 32-bit-`time_t` layer** that converts every structure holding a time. Done in userland instead of the kernel: [tvabi](../tvabi/). Command-line tools run with it. With its fake graphics devices, the TV's profile and a few prefs, `b2g` boots the system app and runs sideloaded apps, rendering in software: see [b2g-qemu.md](b2g-qemu.md).
- **Panasonic's middleware and hardware**, for video, the remote and the TV's services. The TV's `libxul.so` has Panasonic's graphics code built in, which opens `/dev/recs*` (blitter and DMA heap), `/dev/genfb_gen`, `/dev/cnode_*` and `/dev/dtv/video0`/`audio0` (hardware decoders) directly. Gecko also links against `libtvsh`, `libtvsh_sys`, `libdecbuf` and other Panasonic libraries, expects `tvsh`, `surfer` and the TV's daemons to be running, and draws through DirectFB's `viera` backend on the Mali GPU. Faking those amounts to emulating the TV.

To test your own apps off the TV, a desktop Gecko 34 build is the practical option: same engine version, without the Panasonic APIs.
