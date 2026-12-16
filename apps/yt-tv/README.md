# YT TV (custom): YouTube's TV site, with ads filtered out

An experimental, unofficial app. It opens YouTube's own TV interface through a small proxy that runs inside the app, and removes ads from the data YouTube sends. It installs under its own ID (`yt-tv.dev`), next to the official YouTube app, and doesn't touch it.

**Status:** works on a TX-43CX750E with firmware v3.252: browsing, search, playback and signing in (tested December 2026). Removing real ads has been confirmed in desktop Chrome through `dev/server.js`, but not yet on the TV.

## Why a proxy

YouTube only serves its TV app to a user agent with Panasonic's suffix (`Viera DTV/… (Panasonic, …)`). The TV adds that suffix only to apps with the `pana-ext` permission, which sideloaded apps can't have. Gecko 34 also gives an app no way to add a script to a page it shows. A proxy solves both:

```
YouTube  <->  proxy in the app (127.0.0.1:8123)  <->  full-screen mozbrowser frame
              sends the Panasonic user agent
              adds js/mods.js to the page
```

It needs only the `browser` and `tcp-socket` permissions. The TV's socket API listens on every network interface, so the proxy itself refuses other devices, wrong `Host` headers and any host that isn't YouTube's or Google's.

Video goes through the proxy as well, because YouTube's video servers refuse requests from a page that isn't on youtube.com.

## Files

| File | What it is |
|---|---|
| `js/config.js` | Port and user agent. **Change the model and firmware version to match your TV.** |
| `js/proxy.js` | The proxy. Platform-independent. |
| `js/mods.js` | Added to YouTube's page: user agent, request routing, ad filter. |
| `js/main.js` | The TV side: `mozTCPSocket` and the frame. |
| `dev/server.js` | Runs the same proxy on a computer, with Node. |
| `dev/test.js` | Tests for the filter and the proxy. |

## Ad filter

`RULES` in `js/mods.js` lists paths to remove, in uBlock Origin's syntax: `[]` is every array item, and `[-]` drops the items that match. They run on everything the page passes to `JSON.parse`, and cover video ads, ad tiles and banners, and ads in Shorts. Sponsored segments inside videos aren't handled yet (see [To do](#to-do)).

To see what was removed, run `__ytmods` in the console of the YouTube page.

## Running it

On a computer:

```sh
node dev/test.js
node dev/server.js      # then open http://127.0.0.1:8123/tv
```

On the TV, with Devtools on:

```sh
cd ../../tv-deploy && npm install
node deploy.js <TV-IP> ../apps/yt-tv --logs
node deploy.js <TV-IP> --uninstall yt-tv.dev      # to remove it
```

## To do

- [ ] **Log removed ads.** Write a line to the app's console each time the filter removes something, to confirm it works on the TV. The count is only in `__ytmods` now, inside YouTube's page, where the TV's debugger log can't see it.
- [ ] **SponsorBlock.** Skip sponsored segments inside videos, starting with the `sponsor` category. Its API (`sponsor.ajay.app`) accepts requests from any origin, so it doesn't need the proxy. TizenTube's `sponsorblock.js` is a good reference.

## Quirks of the TV's mozTCPSocket

Found on firmware v3.252, in an app's own process:

- In `arraybuffer` mode, `send(buffer)` sends nothing and still returns `true`. Pass the range: `send(buffer, 0, buffer.byteLength)`.
- Sockets accepted by `listen()` never fire `ondrain`, so don't wait for it.

## Known limits

- All traffic, video included, passes through JavaScript. High resolutions haven't been tested on the TV.
- Without an account, YouTube sometimes asks you to sign in to prove you're not a bot.
- YouTube can break this at any time, and blocking ads is against its terms.

## License

GPL-3.0-or-later (see [LICENSE](LICENSE)). The filter is an ES5 port of code from [uBlock Origin](https://github.com/gorhill/uBlock), with rules from [uAssets](https://github.com/uBlockOrigin/uAssets) and [TizenTube](https://github.com/reisxd/TizenTube), all GPL-3.0. This applies to this folder only.
