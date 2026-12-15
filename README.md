# undead-fox

Tools and apps for developing on Firefox OS TVs (Panasonic VIERA CX/CR series, my Home Screen 2.0).

| Folder | What it is |
|---|---|
| [tvtools/](tvtools/) | Browser-based devtools that replace WebIDE: install apps, console, elements, network and request rules, debugger, and the raw protocol. No old Firefox needed; zero dependencies. |
| [tv-deploy/](tv-deploy/) | Command-line install, launch and log streaming, built on Mozilla's old `firefox-client` library. |
| [apps/tv-inspector/](apps/tv-inspector/) | Example app: shows the user agent, declared permissions, available APIs and remote key codes. |

## Quick start

1. On the TV, turn on Devtools: **MENU → Help → About Firefox OS**, then hold **RED** for 10 seconds and switch Devtools on.
2. Find the TV's IP: **MENU → Network → Network Status → Status Details**.
3. Start tvtools:

   ```sh
   node tvtools/server.js
   open http://127.0.0.1:7000
   ```

4. Enter the TV's IP and click **Connect** (port 52222), then press **OK** on the TV.
5. In **Apps**, install from the folder `apps/tv-inspector`.

## What the TV runs

From the CX750's firmware (update v3.252):

- **FreeBSD 9.3 on 32-bit ARM**, not Android gonk like Mozilla's reference phones. Panasonic's hardware glue isn't in the public B2G source.
- **Gecko 34.0** (`BuildID=20180822032054`), kept on 34 rather than moving to Mozilla's later b2g branches. Code written for tvtools and apps should target that.
- **Gaia** with a Panasonic system app, `smart-system.gaiamobile.org`. Its JS is unminified, so you can read how the TV behaves.
- The firmware can't be booted in a VM: the kernel and drivers are built for Panasonic's own chip.

To look inside yourself, download the update `.zip` for your model from Panasonic's support site and unpack its `SDDL.SEC` with [sddl_dec](https://github.com/theubusu/sddl_dec) (`sddl_dec SDDL.SEC out`). For 2015 sets the rootfs is `out/PEAKS/root.tgz`. Keep it to yourself: it's Panasonic's copyrighted software.

## Known limits

- The TV refuses to install certified apps, or apps that ask for certified-only permissions.
- Screenshots come back empty on the VIERA CX ([#2](https://github.com/Smig0l/undead-fox/issues/2)).
- Source for the TV setup steps: MDN's archived "How to connect WebIDE to TV (VIERA)" page, in [mdn/archived-content](https://github.com/mdn/archived-content) under `files/en-us/mozilla/firefox_os_for_tv/`.
