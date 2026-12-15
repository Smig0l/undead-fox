# TV Inspector: a Firefox OS app for Panasonic VIERA (CX/CR series)

A small packaged app that shows:

- **User agent and device details**: UA string, screen, devicePixelRatio, language
- **App info and declared permissions**: read from `navigator.mozApps.getSelf()`
- **API availability**: which Firefox OS and web APIs are exposed. Many FxOS APIs only appear when permission has been granted, so this also shows which permissions you actually got. Includes Panasonic's own APIs (`navigator.panaSystem`, `panaUnixSocket`, `panaInputDeviceSetting`).
- **Panasonic**: if `navigator.panaSystem` is exposed, the TV's model data, its app-server URLs and a few TV settings. It normally isn't: those APIs need the `pana-ext` permission, and the TV refuses to install sideloaded apps that ask for it, so this app doesn't declare it.
- **Launch a built-in app**: starts Netflix, YouTube, Apps Market, Browser, Media Player and others by their product ID, with the `pana_apps_launch` web activity the TV's own system app uses. Apps not offered in your country won't start.
- **Remote key log**: press any remote button to see its `key` and `keyCode`

Left and right on the remote move between panels. In the launcher, up and down pick an app and OK starts it. BACK closes the app.

## 1. Prepare the TV

The TV needs firmware **EU V3.206 or newer** (US V2.205, Asia V4.206). WebIDE support arrived in July 2015.
To update: **MENU → Network → Software Update**.

To enable Devtools:

1. Press **MENU** and open **Help → About Firefox OS**.
2. While that window is open, **hold the RED button for 10 seconds** until "Devtool" appears.
3. Turn **Devtools** on.

To find the TV's IP address: **MENU → Network → Network Status → Status Details**.

## 2. Get a Firefox that still has WebIDE

WebIDE was removed from current Firefox, and the TV speaks the 2015 debugger protocol.
Use an old release from <https://ftp.mozilla.org/pub/firefox/releases/>:
**45.9.0esr** is from the TV's era, and **52.9.0esr** is the fallback. Run it with its own profile so it doesn't touch your normal one:

```sh
/Applications/Firefox45.app/Contents/MacOS/firefox -P webide -no-remote
```

Turn off its auto-update when it asks.
These old builds are Intel-only, so on Apple Silicon they need Rosetta.
If one won't start on a current macOS, run it in an old Linux or Windows VM instead.

## 3. Connect and install

1. In Firefox: **Tools → Web Developer → WebIDE** (Shift+F8).
2. **Select Runtime → Remote Runtime**, then enter `<TV-IP>:52222`. Port 52222 is fixed on the TV.
3. Choose **OK** on the prompt that appears on the TV.
4. **Open App → Open Packaged App…**, then pick this `tv-inspector` folder.
5. Click **▶ Install and Run**. The 🔧 button opens a debugger (console, inspector) for the app running on the TV.

## 3b. Or skip Firefox: deploy from the command line

`../../tv-deploy/deploy.js` uses Mozilla's old `firefox-client` Node library. It speaks the same protocol WebIDE does.

```sh
cd ../../tv-deploy && npm install
node deploy.js <TV-IP> ../apps/tv-inspector            # zip, upload, install, launch
node deploy.js <TV-IP> ../apps/tv-inspector --logs     # ...then stream console.log and JS errors
node deploy.js <TV-IP> ../apps/tv-inspector --eval "navigator.userAgent"
node deploy.js <TV-IP> --list                     # list installed apps
node deploy.js <TV-IP> --uninstall tv-inspector.dev
```

Accept the prompt on the TV each time you connect.

For a full devtools UI without old Firefox, use `../../tvtools`: install, console, elements, network with request rules, debugger and screenshots. See `../../tvtools/README.md`.

## Notes and gotchas

- **Certified apps, and apps asking for certified-only permissions, are rejected at install.** That covers `settings`, `power`, `tv`, `webapps-manage` and similar.
  This app requests privileged permissions only.
  If install still fails, change `"type"` to `"web"` in `manifest.webapp` and remove the `permissions` block.
- **Privileged apps have a strict CSP**: no inline `<script>`, no `eval`, and no remote scripts.
- **Use plain ES5.** The TV's Gecko is roughly Firefox 32–34.
- **Not supported on the VIERA**: DeviceStorage, Geolocation and WebRTC.
- **Remote keys arrive as keyboard events.** The arrows are standard arrow keys, OK is Enter and BACK is Backspace.
  On a Mac you can simulate Home with fn+← and Option with fn+ctrl+I.

## Archived documentation

- MDN's archive, files under `files/en-us/mozilla/firefox_os_for_tv/`: <https://github.com/mdn/archived-content>
  - `how_to_connect_webide_to_tv_(viera)`
  - `tv_remote_control_button_mapping_to_keyboard`
  - `tv_remote_control_navigation`
  - `simulating_firefox_os_for_tv`
- Firefox OS app manifest and permissions: `files/en-us/archive/b2g_os/` in the same repo
