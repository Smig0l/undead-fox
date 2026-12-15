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
| **Screenshot** | Grabs the TV screen, optionally every 2 s, and warns if the frame is empty. On the VIERA, start the app with **capturable** first (see [Screenshots](#screenshots)). Four capture methods (the capturable app's frame, device actor, the active app's `getScreenshot()`, chrome `drawWindow`); *auto* tries them in turn, *compare all methods* shows what each returns. |
| **Protocol** | Every raw packet in both directions. You can also send packets by hand. |

## How it works

The relay (`server.js`) only frames and forwards Firefox remote-debugging protocol packets. All the logic runs in the page (`ui/`), so the **Protocol** tab shows exactly what was said when something doesn't work.
Elements and Request rules work by running small helpers inside the app (`ui/page.js`, plain ES5). They don't rely on the inspector protocol, which changed a lot between Gecko versions.

## Screenshots

On the VIERA CX the debugger can't capture the whole screen: the device actor returns an empty frame, the system app is hidden, and there is no chrome console. What works is capturing your own app:

1. In **Apps**, click **capturable** next to the app. It restarts inside a full-screen `mozbrowser` frame.
2. Use it with the remote as usual, then take screenshots in the **Screenshot** tab. They show the live app and take 2–3 seconds each.

The app's manifest must ask for the `browser` permission. The other panels keep working on the app inside the frame. To go back to normal, close the app and launch it.

Use a normal launch to test behaviour, because a framed app isn't quite the same. On the CX750 it loses `systemXHR`, `navigator.mozAlarms` and its own `mozbrowser` frames, and it probably has separate `localStorage` and IndexedDB data. Video probably won't show up in captures (not tested).

## Limits

- Request rules only cover XHR and fetch made after the rules are injected. That rules out requests during the app's first load before attaching, and images, CSS and iframes. To catch those, use a real HTTP proxy.
- Every new connection triggers the OK prompt on the TV.
- On the VIERA the debugger only reaches apps you installed yourself: built-in apps (YouTube, Netflix, Apps Market, the system app) are hidden and can't be attached to. tvtools explains this and other refusals when they happen.
- On the VIERA CX, only apps started with **capturable** can be captured ([#2](https://github.com/Smig0l/undead-fox/issues/2)).
- Built against the protocol as Gecko ~32–45 spoke it. The relay and page helpers have been tested here, but **not yet against a real VIERA**. If a panel misbehaves, check the Protocol tab: there are fallbacks for the older breakpoint and source APIs, but a reply shape may still differ.
