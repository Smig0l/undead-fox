/*
 * Runs inside YouTube's TV page, before its own scripts. Plain ES5 (Gecko 34).
 *
 * 1. Reports the same Panasonic user agent the proxy sends.
 * 2. Sends the page's requests through the proxy.
 * 3. Removes ads from YouTube's data as it is parsed.
 * 4. Reports removed ads, errors and player events to the app's log, through
 *    the proxy: the TV's debugger can't see this page's console.
 *
 * Copyright (C) 2026 undead-fox contributors. GPL-3.0-or-later, see ../LICENSE.
 * The path syntax and pruning function are an ES5 port of uBlock Origin's
 * objectFindOwnerFn (https://github.com/gorhill/uBlock, GPL-3.0). The rules come
 * from uBlock Origin's filter lists (https://github.com/uBlockOrigin/uAssets, GPL-3.0)
 * and TizenTube's adblock.js (https://github.com/reisxd/TizenTube, GPL-3.0).
 */
(function (root) {
  'use strict';

  /* ---------- ad filtering ---------- */

  // a.b      property b of a          []   every array item
  // [-]      drop matching items      {}   every property
  var RULES = [
    // Video ads
    'adPlacements', 'playerAds', 'adSlots',
    'playerResponse.adPlacements', 'playerResponse.playerAds', 'playerResponse.adSlots',
    '[].playerResponse.adPlacements', '[].playerResponse.playerAds', '[].playerResponse.adSlots',
    // Home screen: banners and ad tiles
    'contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents.[-].adSlotRenderer',
    'contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents.[].shelfRenderer.content.horizontalListRenderer.items.[-].adSlotRenderer',
    // The same, in what loads while scrolling
    'continuationContents.sectionListContinuation.contents.[-].adSlotRenderer',
    'continuationContents.sectionListContinuation.contents.[].shelfRenderer.content.horizontalListRenderer.items.[-].adSlotRenderer',
    'continuationContents.horizontalListContinuation.items.[-].adSlotRenderer',
    // Search
    'contents.sectionListRenderer.contents.[-].adSlotRenderer',
    'contents.sectionListRenderer.contents.[].shelfRenderer.content.horizontalListRenderer.items.[-].adSlotRenderer',
    // Shorts
    'entries.[-].command.reelWatchEndpoint.adClientParams.isAd'
  ].map(function (rule) { return rule.split('.'); });

  var has = Object.prototype.hasOwnProperty;

  // Follows path from owner. With prune, deletes what it finds. Returns whether it found anything.
  function walk(owner, path, i, prune) {
    if (typeof owner !== 'object' || owner === null) { return false; }
    var key = path[i], found = false, n;
    if (i === path.length - 1) {
      if (!has.call(owner, key)) { return false; }
      if (prune) { delete owner[key]; }
      return true;
    }
    if (key === '[-]') {
      if (!Array.isArray(owner)) { return false; }
      for (n = owner.length - 1; n >= 0; n--) {
        if (walk(owner[n], path, i + 1, false)) { owner.splice(n, 1); found = true; }
      }
      return found;
    }
    if (key === '[]') {
      if (!Array.isArray(owner)) { return false; }
      for (n = 0; n < owner.length; n++) { found = walk(owner[n], path, i + 1, prune) || found; }
      return found;
    }
    if (key === '{}') {
      Object.keys(owner).forEach(function (k) { found = walk(owner[k], path, i + 1, prune) || found; });
      return found;
    }
    return has.call(owner, key) && walk(owner[key], path, i + 1, prune);
  }

  // Edits data in place. Returns the rules that matched.
  function filter(data) {
    var hits = [];
    if (typeof data !== 'object' || data === null) { return hits; }
    for (var r = 0; r < RULES.length; r++) {
      if (walk(data, RULES[r], 0, true)) { hits.push(RULES[r].join('.')); }
    }
    return hits;
  }

  if (typeof module !== 'undefined') { module.exports = { filter: filter }; return; }

  // On the TV, a sideloaded app's page sees a user agent without Panasonic's suffix.
  if (root.__ytUserAgent) {
    Object.defineProperty(navigator, 'userAgent', { get: function () { return root.__ytUserAgent; } });
  }

  /* ---------- reporting ---------- */

  // Kept before the requests section replaces it.
  var nativeOpen = XMLHttpRequest.prototype.open;
  var reported = 0;
  var MAX_REPORTS = 5000; // per page load, in case something repeats endlessly

  // One request per line, sent at once: if the app crashes, what came just
  // before is what matters.
  function report(text) {
    if (reported >= MAX_REPORTS) { return; }
    if (++reported === MAX_REPORTS) { text = 'too many lines, no more for this page load'; }
    try {
      var xhr = new XMLHttpRequest();
      nativeOpen.call(xhr, 'POST', '/__yt/log');
      xhr.send(String(text).slice(0, 500));
    } catch (e) {}
  }

  var stats = root.__ytmods = { removed: 0, hits: {} };

  function clean(data) {
    try {
      filter(data).forEach(function (rule) {
        stats.removed++;
        stats.hits[rule] = (stats.hits[rule] || 0) + 1;
        report('removed ad: ' + rule);
      });
    } catch (e) { console.error('yt-tv filter: ' + e); }
    return data;
  }

  var parse = JSON.parse;
  JSON.parse = function () { return clean(parse.apply(this, arguments)); };

  // Gecko 34 has no fetch(), so there YouTube's replacement ends up in JSON.parse.
  // Newer browsers (for development) parse natively.
  if (root.Response && Response.prototype.json) {
    var json = Response.prototype.json;
    Response.prototype.json = function () { return json.apply(this, arguments).then(clean); };
  }

  /* ---------- requests ---------- */

  // Hosts that refuse requests from a page that isn't on youtube.com.
  // That includes the video servers.
  var THROUGH_PROXY = /(^|\.)(youtube\.com|googleapis\.com|googlevideo\.com)$/;

  function rewrite(url) {
    var m = /^(?:https?:)?\/\/([^\/?#:]+)(?::443)?([\/?#].*)?$/i.exec(String(url));
    if (!m) { return url; }
    var host = m[1].toLowerCase(), path = m[2] || '/';
    if (host === 'www.youtube.com') { return path; }
    return THROUGH_PROXY.test(host) ? '/__p/' + host + path : url;
  }

  var open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function () {
    var args = Array.prototype.slice.call(arguments);
    args[1] = rewrite(args[1]);
    return open.apply(this, args);
  };

  if (root.fetch) {
    var nativeFetch = root.fetch;
    root.fetch = function (input, init) {
      if (root.Request && input instanceof Request) {
        var url = rewrite(input.url);
        return nativeFetch.call(root, url === input.url ? input : new Request(url, input), init);
      }
      return nativeFetch.call(root, rewrite(input), init);
    };
  }

  if (navigator.sendBeacon) {
    var beacon = navigator.sendBeacon;
    navigator.sendBeacon = function (url, data) { return beacon.call(navigator, rewrite(url), data); };
  }

  /* ---------- page and player events ---------- */

  report('page start: ' + location.href);

  root.addEventListener('error', function (e) {
    report('page error: ' + e.message + ' at ' + e.filename + ':' + e.lineno + ':' + e.colno);
  });

  var close = root.close;
  root.close = function () {
    report('page called window.close()');
    return close.apply(this, arguments);
  };

  function describe(video) {
    var range = video.buffered && video.buffered.length ?
      ' buffered ' + video.buffered.start(0).toFixed(1) + '-' + video.buffered.end(video.buffered.length - 1).toFixed(1) : '';
    return 't=' + (video.currentTime || 0).toFixed(1) + ' duration=' + video.duration +
      ' size=' + video.videoWidth + 'x' + video.videoHeight + range;
  }

  // Media events don't bubble, so listen while they go down (capture).
  var lastWaiting = 0;
  ['loadstart', 'loadedmetadata', 'emptied', 'abort', 'error', 'stalled', 'waiting', 'ended', 'seeking'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      var el = e.target;
      if (!el || (el.tagName !== 'VIDEO' && el.tagName !== 'AUDIO')) { return; }
      if (type === 'waiting' || type === 'stalled') {
        if (Date.now() - lastWaiting < 5000) { return; }
        lastWaiting = Date.now();
      }
      var extra = type === 'error' && el.error ? ' code=' + el.error.code : '';
      report(el.tagName.toLowerCase() + ' ' + type + extra + ': ' + describe(el));
    }, true);
  });

  // A codec or format change at an ad break shows here as a new source buffer,
  // or as an exception when data is appended.
  var MS = root.MediaSource || root.WebKitMediaSource;
  if (MS && MS.prototype.addSourceBuffer) {
    var addSourceBuffer = MS.prototype.addSourceBuffer;
    MS.prototype.addSourceBuffer = function (type) {
      report('MediaSource addSourceBuffer ' + type);
      var buffer;
      try { buffer = addSourceBuffer.apply(this, arguments); } catch (e) {
        report('MediaSource addSourceBuffer failed: ' + e);
        throw e;
      }
      watchBuffer(buffer, type, this);
      return buffer;
    };
    ['endOfStream', 'removeSourceBuffer'].forEach(function (name) {
      var fn = MS.prototype[name];
      if (!fn) { return; }
      MS.prototype[name] = function (arg) {
        report('MediaSource ' + name + (typeof arg === 'string' ? ' ' + arg : ''));
        return fn.apply(this, arguments);
      };
    });
  }

  // The TV's Gecko crashes the app's process when data is appended to a
  // SourceBuffer whose decoder has shut down: TrackBuffer's parent decoder is
  // null by then (docs/b2g-qemu.md, "yt-tv and the MSE crash"). Refuse the
  // appends the MSE spec says must throw InvalidStateError (MediaSource not
  // open, buffer removed, media element in error), so they never reach it.
  // This doesn't catch a decoder that died without an error: the emulator
  // shows that case, with the MediaSource still 'open'.
  if (MS && root.URL && URL.createObjectURL) {
    var createObjectURL = URL.createObjectURL;
    URL.createObjectURL = function (obj) {
      var url = createObjectURL.apply(this, arguments);
      if (obj instanceof MS) {
        obj._ytTvUrl = url;
        if (!obj._ytTvId) { trackSource(obj); }
        sourceNames[url] = 'MediaSource ' + obj._ytTvId;
      }
      return url;
    };
  }

  /* ---------- which elements have a source ---------- */

  // Every media element with a source may hold one of the TV's hardware video
  // decoders, and a new one that gets none crashes the app. So each change is
  // logged with all the elements that have a source at that moment. Only names
  // are kept here, never the elements: a reference would keep a dropped element,
  // and its decoder, alive.
  var started = Date.now(), elements = 0, mediaSources = 0;
  var sourceNames = {};   // object URL -> 'MediaSource 3'
  var holders = {};       // 'video 1' -> the name of its source

  function reportSources(text) {
    var list = Object.keys(holders).map(function (name) { return name + ': ' + holders[name]; });
    report('sources: ' + text + '; in use: ' + list.length + (list.length ? ' (' + list.join(', ') + ')' : '') +
      ' at ' + (Date.now() - started) + ' ms');
  }

  function trackSource(source) {
    var name = 'MediaSource ' + (source._ytTvId = ++mediaSources);
    source.addEventListener('sourceclose', function () {
      Object.keys(holders).forEach(function (el) { if (holders[el] === name) { delete holders[el]; } });
      reportSources(name + ' closed');
    });
  }

  function elementName(el) {
    if (!el._ytTvName) { el._ytTvName = el.tagName.toLowerCase() + ' ' + (++elements); }
    return el._ytTvName;
  }

  function sourceSet(el, url) {
    var name = elementName(el);
    if (!url) { reportSources(name + ' src emptied'); return; }
    holders[name] = sourceNames[url] || 'other URL';
    reportSources(name + ' gets ' + holders[name]);
  }

  var Media = root.HTMLMediaElement && HTMLMediaElement.prototype;
  var src = Media && Object.getOwnPropertyDescriptor(Media, 'src');
  if (src && src.set && src.configurable) {
    Object.defineProperty(Media, 'src', {
      configurable: true, enumerable: src.enumerable, get: src.get,
      set: function (url) { sourceSet(this, String(url)); src.set.call(this, url); }
    });
    Media.setAttribute = function (name, value) {
      if (String(name).toLowerCase() === 'src') { sourceSet(this, String(value)); }
      return Element.prototype.setAttribute.apply(this, arguments);
    };
    Media.removeAttribute = function (name) {
      if (String(name).toLowerCase() === 'src') { reportSources(elementName(this) + ' src removed'); }
      return Element.prototype.removeAttribute.apply(this, arguments);
    };
    var load = Media.load;
    Media.load = function () {      // without a src, this lets the old source go
      var name = elementName(this), result = load.apply(this, arguments);
      if (!this.getAttribute('src')) { delete holders[name]; }
      reportSources(name + ' load()');
      return result;
    };
  }

  // An init segment starts a new format, for which Gecko may create another decoder.
  function isInitSegment(data) {
    try {
      var b = new Uint8Array(data.buffer || data, data.byteOffset || 0, Math.min(8, data.byteLength));
      var box = String.fromCharCode(b[4], b[5], b[6], b[7]);
      return box === 'ftyp' || box === 'moov' || (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3);
    } catch (e) { return false; }
  }

  function mediaElementOf(source) {
    if (!source._ytTvUrl) { return null; }
    var els = document.querySelectorAll('video, audio');
    for (var i = 0; i < els.length; i++) {
      if (els[i].src === source._ytTvUrl || els[i].currentSrc === source._ytTvUrl) { return els[i]; }
    }
    return null;
  }

  function staleReason(buffer, source) {
    if (source.readyState !== 'open') { return 'MediaSource is ' + source.readyState; }
    var list = source.sourceBuffers, found = false;
    for (var i = 0; i < list.length; i++) { if (list[i] === buffer) { found = true; } }
    if (!found) { return 'buffer was removed from its MediaSource'; }
    var el = mediaElementOf(source);
    if (el && el.error) { return 'media element has error code ' + el.error.code; }
    return '';
  }

  function invalidState(message) {
    var e = new Error(message);
    e.name = 'InvalidStateError';
    e.code = 11;
    return e;
  }

  function watchBuffer(buffer, type, source) {
    if (!buffer) { return; }
    var label = 'SourceBuffer ' + type.split(';')[0];
    if (source && !source._ytTvWatched) {
      source._ytTvWatched = true;
      ['sourceopen', 'sourceended', 'sourceclose'].forEach(function (name) {
        source.addEventListener(name, function () { report('MediaSource ' + name + ' event'); });
      });
    }
    ['error', 'abort'].forEach(function (name) {
      buffer.addEventListener(name, function () { report(label + ' ' + name + ' event'); });
    });
    ['appendBuffer', 'remove', 'abort'].forEach(function (name) {
      var fn = buffer[name];
      if (typeof fn !== 'function') { return; }
      buffer[name] = function () {
        if (name !== 'appendBuffer') { report(label + ' ' + name + ' ' + Array.prototype.slice.call(arguments).join(' ')); }
        var stale = source && name !== 'abort' ? staleReason(buffer, source) : '';
        if (stale) {
          report(label + ' ' + name + ' refused: ' + stale);
          throw invalidState(label + ' ' + name + ': ' + stale);
        }
        if (name === 'appendBuffer' && isInitSegment(arguments[0])) {
          reportSources(label + ' init segment for MediaSource ' + (source && source._ytTvId));
        }
        try { return fn.apply(this, arguments); } catch (e) {
          report(label + ' ' + name + ' threw ' + e);
          throw e;
        }
      };
    });
  }

  /* ---------- debug banner ---------- */

  // YouTube shows a red "NO DEBUG ACCESS DOMAIN=127.0.0.1" banner off youtube.com.
  var tries = 0;
  var timer = setInterval(function () {
    var nodes = document.querySelectorAll('[aria-hidden="true"]');
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].textContent.indexOf('NO DEBUG ACCESS') === 0) {
        nodes[i].style.display = 'none';
        clearInterval(timer);
        return;
      }
    }
    if (++tries > 60) { clearInterval(timer); }
  }, 1000);
}(this));
