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

## Known limits

- The TV refuses to install certified apps, or apps that ask for certified-only permissions.
- Screenshots come back empty (fully transparent) on the VIERA CX. The TV doesn't let software read back the screen.
- Source for the TV setup steps: MDN's archived "How to connect WebIDE to TV (VIERA)" page, in [mdn/archived-content](https://github.com/mdn/archived-content) under `files/en-us/mozilla/firefox_os_for_tv/`.
