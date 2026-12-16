# undead-fox

Tools and apps for developing on Firefox OS TVs (Panasonic VIERA CX/CR series, my Home Screen 2.0).

| Folder | What it is |
|---|---|
| [tvtools/](tvtools/) | Browser-based devtools that replace WebIDE: install apps, console, elements, network and request rules, debugger, and the raw protocol. No old Firefox needed; zero dependencies. |
| [tv-deploy/](tv-deploy/) | Command-line install, launch and log streaming, built on Mozilla's old `firefox-client` library. |
| [tvabi/](tvabi/) | Preload library that runs the firmware's programs on a stock FreeBSD kernel (in QEMU) despite Panasonic's 32-bit `time_t`, with fake graphics devices. The TV's own `b2g` boots its Gaia and runs sideloaded apps (software rendering, no video). |
| [apps/tv-inspector/](apps/tv-inspector/) | Example app: shows the user agent, declared permissions, available APIs and remote key codes. |
| [apps/youtube/](apps/youtube/) | Panasonic's YouTube app as shipped in the CX750 firmware v3.252, unmodified, with its update files: the "This App will be available soon" placeholder. See its [README](apps/youtube/README.md). |
| [apps/yt-tv/](apps/yt-tv/) | Experimental YouTube app: loads YouTube's TV site through a proxy inside the app and filters out ads. GPL-3.0. See its [README](apps/yt-tv/README.md). |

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
- The firmware can't be run in a VM: the kernel is built for the TV's MediaTek MT53xx board, and the userland uses a 32-bit `time_t` that no stock FreeBSD kernel supports. [tvabi](tvabi/) works around the `time_t` part and fakes the graphics drivers far enough for the TV's Gecko to boot its system app and run sideloaded apps in QEMU, with software rendering and no video ([details](docs/b2g-qemu.md)).

To unpack the firmware yourself and see what's inside, read [docs/firmware.md](docs/firmware.md). To run the TV's own `b2g` in QEMU, read [docs/b2g-qemu.md](docs/b2g-qemu.md).

## Testing without the TV

The TV runs Gecko 34, the engine in both desktop Firefox 34 and Firefox OS 2.1. Mozilla's archive still has both:

| Tool | Download | Good for |
|---|---|---|
| Firefox 34 | [ftp.mozilla.org/pub/firefox/releases/34.0/](https://ftp.mozilla.org/pub/firefox/releases/34.0/) | Opening an app's `index.html` to check which HTML, CSS and JavaScript the TV's engine supports. |
| Firefox OS 2.1 Simulator | [ftp.mozilla.org/pub/labs/fxos-simulator/2.1/](https://ftp.mozilla.org/pub/labs/fxos-simulator/2.1/) | Installing a packaged app into a full Gecko 34 Firefox OS, with `mozApps` and the other device APIs. It's an add-on for an old Firefox's WebIDE; a Firefox around 34 is the safe choice. |

The `2.6_tv` simulator in the same archive is a newer Gecko, so it won't catch engine problems.

Neither one has what's specific to Panasonic, so test these on the TV:

- `navigator.panaSystem` and anything behind the `pana-ext` permission.
- The remote's colour buttons and other TV keys. Arrows and Enter map to keyboard keys.
- The TV's speed and memory, and the limits its system app adds.

Firefox 34 hasn't had security fixes since 2014. Run it with its own profile (`firefox -P -no-remote`) and load only your own apps in it.

When you develop in a current browser, check MDN's compatibility tables against Firefox 34. Some features that catch people out:

| Works on the TV | Missing on the TV |
|---|---|
| Arrow functions, template literals, `Promise`, `for…of`, `Map` and `Set`, `Object.assign` | `fetch` (use `XMLHttpRequest`), `class`, standard `let`, `async`/`await` |
| CSS custom properties, unprefixed flexbox | CSS grid |

## Known limits

- The TV refuses to install certified apps, or apps that ask for certified-only permissions.
- The VIERA CX gives no screenshot of the whole screen ([#2](https://github.com/Smig0l/undead-fox/issues/2)). tvtools can capture apps you installed yourself: start them with **capturable** ([how](tvtools/README.md#screenshots)).
- Source for the TV setup steps: MDN's archived "How to connect WebIDE to TV (VIERA)" page, in [mdn/archived-content](https://github.com/mdn/archived-content) under `files/en-us/mozilla/firefox_os_for_tv/`.
