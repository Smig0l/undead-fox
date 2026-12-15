# YouTube (from the CX750 firmware)

Panasonic's YouTube app, product ID `0070000200000001`, as shipped in the CX750 firmware v3.252 under `usr/local/b2g/preinstall_apps/0070000200000001/`. None of the files are modified.

It is a placeholder, not the real YouTube app. On launch it shows an alert, "This App will be available soon", then closes. Its manifest has `latest_check: true`, so a TV replaces it with the real app from Panasonic's server after setup (see [docs/firmware.md](../../docs/firmware.md#content-apps)).

## Files

| File | What it is |
|---|---|
| `manifest.webapp`, `index.html`, `js/main.js`, `icon.png` | The app itself: the contents of the firmware's `application.zip`. |
| `META-INF/` | The package's signature files, from the same zip. |
| `firmware/manifest.webapp` | The update manifest that sits next to the zip in the firmware. Its `package_path` says where the package lives on Panasonic's app server; `version` and `size` describe the package. |
| `firmware/metadata.pana.json` | Where the update manifest lives on Panasonic's server (`manifestPath`). |

The app doesn't use either file in `firmware/`. They're how the TV pre-installs the app and checks for updates, and they're here for reference.

## What the app does

1. On load, unless it was opened by an activity, it calls `showMessage()`. It also handles `activity` messages, which is how other apps (such as Search) open it.
2. `loadMessageText()` fetches `/fxapp/data/youtube_comingsoon/resource/message_text.json` from `navigator.panaSystem.serverUrl.mhcXpanaHttps`. It picks the text for the TV's language, read with `navigator.panaSystem.tvstore.get('languageForTranslation')`. If the request fails, it uses the built-in English text.
3. It shows the text with `window.alert()`, then closes. If an activity opened it, it first goes back to the app that launched it: Search through a `search` activity, other apps through Panasonic's `pana_apps_launch` activity.

## Running it

- **On the TV, it can't be sideloaded.** The manifest asks for the `pana-ext` permission, and the TV's debugger refuses any app that does (`Installing apps with any of these permissions is forbidden`). The TV already has this app built in.
- **On other Firefox OS runtimes**, it installs with tvtools or `tv-deploy`, but stops at `navigator.panaSystem is undefined`: Panasonic's APIs only exist on the TV.
- Its manifest sets `"origin": "app://0070000200000001.myhomescreen.tv"`, so Gecko registers it under that address, not `app://<folder>.dev`.
