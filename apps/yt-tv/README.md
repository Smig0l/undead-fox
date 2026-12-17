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

Each removal is written to the app's log as `page: removed ad: <rule>` (see [Logs](#logs)). `__ytmods` in the YouTube page's console also counts them.

Some videos get their ads stitched into the video stream by YouTube's servers (SABR with `adBreakHeartbeatParams` in the player response, and no `adPlacements`). The filter can't remove those, because they never pass through `JSON.parse`.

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

## Logs

`node deploy.js <TV-IP> ../apps/yt-tv --logs` shows the app's log. The TV's debugger can't see the YouTube page's console, so `js/mods.js` sends its lines to the proxy (`POST /__yt/log`), which logs them with a `page:` prefix.

| Line | Meaning |
|---|---|
| `yt-tv: 200 POST rr1---….googlevideo.com/videoplayback` | A request through the proxy. |
| `yt-tv: page: removed ad: …` | The filter removed an ad. |
| `yt-tv: page: page error: …` | An uncaught error in YouTube's page. |
| `yt-tv: page: video loadstart/loadedmetadata/error code=N/…` | Player events, with time, size and buffered range. |
| `yt-tv: page: MediaSource addSourceBuffer <type>`, `SourceBuffer … threw …` | Video formats as the player sets them up, and failed appends. A new type in the middle of a video points to an ad switching format. |
| `yt-tv: page: MediaSource sourceopen/sourceended/sourceclose event` | The player opening and closing a MediaSource. At an ad break, look for a `sourceclose` and a new `addSourceBuffer` just before the crash. |
| `yt-tv: page: sources: …; in use: <n> (…) at <time> ms` | A `<video>` got or lost its source, or a new format started (`init segment`), with every element that has a source at that moment. `in use: 2` just before a crash points to an ad in a second `<video>`, when no hardware decoder is left. `in use: 1` with a switch or an init segment just before points to a decoder freed too late, or to the format change. |
| `yt-tv: page: SourceBuffer … appendBuffer refused: …` | An append the MSE spec forbids (MediaSource not open, buffer removed, video in error) was refused with `InvalidStateError` instead of reaching the TV's Gecko, which can crash on it. |
| `yt-tv: page: page called window.close()` | YouTube closed itself; the app closes with it. |
| `yt-tv: frame: error type=fatal` | The YouTube frame's process crashed. |

If the app vanishes with none of the last two, the whole app process died (the frame most likely shares it): the last `page:` lines show what was happening.

## To do

- [x] **Log removed ads**, errors and player events (see [Logs](#logs)).
- [ ] **Ads stitched into the stream.** Find out how the player crashes on them (the logs above), then skip them. The emulator shows a likely mechanism: the TV's Gecko kills the app on the next append whenever a new video decoder can't get its hardware video path, with nothing visible to JS (see [yt-tv and the MSE crash](../../docs/b2g-qemu.md#yt-tv-and-the-mse-crash)).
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
