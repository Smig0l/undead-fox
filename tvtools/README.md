# tvtools: browser devtools for Firefox OS TVs

tvtools replaces WebIDE. It runs natively on Apple Silicon with no old Firefox: a small Node relay plus a page you open in any modern browser.

```sh
node tvtools/server.js        # no npm install needed
open http://127.0.0.1:7000
```

Enter the TV's IP (port **52222**) and click **Connect**, then press **OK** on the TV's prompt.

| Panel | What it does |
|---|---|
| **Apps** | Device info. Install a packaged app from a folder path, then launch, close, attach to or uninstall it. |
| **Console** | Live `console.*` output and JS errors with expandable objects. A REPL runs code in the app; while paused, it runs in the selected stack frame. |
| **Elements** | Live DOM tree with highlight on hover. Edit attributes and inline style, view computed styles and box size. **Reveal focused element** jumps to whatever remote navigation focused. `$el` in the console is the selected node. |
| **Network** | Every request with status, type, size and time. Click a row for headers, request body and response body; images show as previews. |
| **Request rules** | Block, delay or mock any XHR or fetch inside the app. Match by substring or `/regex/`; the rules are re-applied after reloads. |
| **Debugger** | Sources, breakpoints (click a line number), pause, step over/in/out (F8/F10/F11), pause on exceptions, call stack, scopes. |
| **Screenshot** | Grabs the TV screen, optionally every 2 s. Each shot reports its size and warns if the TV sent an empty, single-colour frame. Three methods (device actor, `getScreenshot()` on the active app, chrome `drawWindow`); *auto* tries them in turn (remembering the one that worked, and skipping *chrome* when the runtime has no chrome console) and *compare all methods* shows what each returns. |
| **Protocol** | Every raw packet in both directions. You can also send packets by hand. |

## How it works

The relay (`server.js`) only frames and forwards Firefox remote-debugging protocol packets. All the logic runs in the page (`ui/`), so the **Protocol** tab shows exactly what was said when something doesn't work.
Elements and Request rules work by running small helpers inside the app (`ui/page.js`, plain ES5). They don't rely on the inspector protocol, which changed a lot between Gecko versions.

## Empty screenshots

On the VIERA the device actor returns a fully transparent frame (`rgba(0,0,0,0)`). The device actor calls `drawWindow(..., USE_WIDGET_LAYERS)` on the chrome window; with an asynchronous compositor nothing is read back, and `DrawWindow` ignores the failure, so even the white background is never painted. This path hasn't changed between Gecko 34 and 44: I diffed `devtools/server/actors/device.js` and `dom/browser-element/BrowserElementChildPreload.js` on `mozilla-b2g34_v2_1s` and `mozilla-b2g44_v2_5`, and they agree in everything that matters here.

**Confirmed against the CX750's own firmware.** Panasonic publishes a firmware update for the CX750 (`TX-43/49/55/60CX750E` and others) on their [EU support site](https://av.jpn.support.panasonic.com/support/global/cs/tv/download/fw/eu_2015/down_eu_uk_cis_02.html) (file `P153_3252_N025.zip`, update v3.252). Its `SDDL.SEC` unpacks with [sddl_dec](https://github.com/theubusu/sddl_dec) into a `root.tgz` that is a full B2G/Gaia rootfs. From it:

- `usr/local/b2g/b2g` is `ELF 32-bit ARM ... for FreeBSD 9.3` — this platform ("gbl15_neoarch" per the SDIT update-info text) is **FreeBSD-based**, not the Android-kernel gonk that Mozilla's own reference devices (flame, nexus, dolphin) use. The public B2G source mirrors reference-device gonk; Panasonic's FreeBSD HAL/compositor glue isn't in it and doesn't seem to be published anywhere.
- `platform.ini` / `application.ini`: Gecko **34.0**, `BuildID=20180822032054` — an actively-serviced fork held on Gecko 34 rather than Mozilla's later b2g37/44 branches.
- `defaults/pref/b2g.js` sets `layers.composer2d.enabled = true` and `gfx.gralloc.enabled = false`. `composer2d` hands whole layers to a hardware overlay/plane instead of compositing them into a readable gralloc buffer — a plausible, concrete reason `drawWindow`'s widget-layers readback comes back empty on this TV specifically, beyond the generic "async compositor" explanation above. I haven't found the composer2d backend's own source (it's compiled into the stripped `b2g` binary), so this is firmware evidence for the cause, not a proof from source.
- The system app (`usr/local/b2g/webapps/smart-system.gaiamobile.org`, unpacked from its `application.zip`) is genuine, unminified Gaia JS. `js/screenshot_service.js` shows Panasonic's own IAC-based screenshot mechanism (`"screenshot"` connection in `manifest.webapp`, restricted to certified apps): it resolves the target with `AppWindowManager.getAppByURL(...)` and calls `iframe.getScreenshot()` on its real frame, matching `AppWindowManager.getActiveApp()` in `js/app_window_manager.js`. The *app* method below now calls that same API from the console, instead of guessing at DOM/class structure.
- `AppWindow.prototype.CLASS_LIST = 'appWindow'` and `js/app_transition_controller.js` does `this.app.element.classList.add('active')`, confirming the `.appWindow.active` pattern an earlier version of this fallback guessed at.

The *app* method runs `getScreenshot()` on the active app's own iframe, found via `AppWindowManager.getActiveApp()`, same as Panasonic's own code. The *chrome* method needs a chrome console actor, which many runtimes don't expose. Video on a hardware overlay is not captured by any of them. Against the unpacked firmware only the APIs were checked (they exist and are called the same way Panasonic's own code calls them); none of the three methods has been run against a live TV yet. Two things could still stop *app*: `devtools.debugger.forbid-certified-apps` is `true` in this firmware's `greprefs.js`, and `getActiveApp()` falls back to the homescreen when no app is active (the result then says so).

**If you want to unpack a CX750 (or other 2014-2018 Panasonic TV) firmware file yourself:** find the update `.zip` for your exact model on Panasonic's regional support site (search "panasonic tv firmware download" plus your model, or browse `av.jpn.support.panasonic.com/support/global/cs/tv/download/fw/`), then run [sddl_dec](https://github.com/theubusu/sddl_dec) (`cargo build --release`, then `sddl_dec SDDL.SEC out`) on the `SDDL.SEC` it contains. For this platform generation the output is `PEAKS/root.tgz`, a plain rootfs tarball you can extract with `tar`.

## Limits

- Request rules only cover XHR and fetch made after the rules are injected. That rules out requests during the app's first load before attaching, and images, CSS and iframes. To catch those, use a real HTTP proxy.
- Every new connection triggers the OK prompt on the TV.
- Built against the protocol as Gecko ~32–45 spoke it. The relay and page helpers have been tested here, but **not yet against a real VIERA**. If a panel misbehaves, check the Protocol tab: there are fallbacks for the older breakpoint and source APIs, but a reply shape may still differ.
