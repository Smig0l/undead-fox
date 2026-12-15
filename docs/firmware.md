# Inside the TV's firmware

Panasonic publishes firmware updates for its TVs as plain downloads. Unpacking one gives you the TV's root filesystem, so you can read what the TV actually runs instead of guessing. Everything below comes from the **TX-xxCX750E** update **v3.252** (`P153_3252_N025.zip`); other 2015 CX/CR sets should look much the same.

The firmware is Panasonic's copyrighted software. Unpack it for your own reference and don't commit or share the files.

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
- **Kernel** in `boot/kernel/kernel`: a Panasonic-specific image that starts with its boot arguments (`root=/dev/emmc8`, `mem=702M`, …).
- **Storage** is eMMC split into many UFS partitions, listed in `etc/fstab` and mounted on demand under `/auto`.

### Firefox OS (B2G)

All of it is in `usr/local/b2g/`:

| Path | What it is |
|---|---|
| `b2g`, `libxul.so` | Gecko itself. `platform.ini` says **Gecko 34.0**, `BuildID=20180822032054`: Panasonic kept maintaining Gecko 34 until at least 2018. |
| `defaults/pref/b2g.js`, `greprefs.js` | Default prefs. Useful ones: `layers.composer2d.enabled = true` (hardware overlay compositing), `gfx.gralloc.enabled = false`, `devtools.debugger.forbid-certified-apps = true`. |
| `modules/devtools/server/` | The remote-debugging server the TV runs, as readable JS. This is what tvtools talks to, so it's the reference for which actors and replies exist. |
| `chrome/*.jar` | Gecko's chrome UI, including `content/shell.js`, the top-level B2G shell. |
| `webapps/` | The preinstalled Gaia apps (below). |

### Preinstalled apps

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

### Everything else

`usr/local/` also holds Panasonic's native TV software outside Firefox OS: `bin/` (79 MB of native programs), `netflix/`, `emanual/` (the built-in manual), `minidom/`, `glisp/`, `freetime/`, `asr/` and others. These are not part of B2G and tvtools can't reach them.

## Can it run in a VM?

No. The kernel and drivers are built for Panasonic's own chip, which QEMU doesn't emulate. A different FreeBSD kernel won't load Panasonic's drivers, and Gecko here depends on the TV's video hardware and overlay planes. For most questions, reading the rootfs is enough; to test behaviour, use the TV.
