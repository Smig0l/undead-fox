/*
 * Runs inside YouTube's TV page, before its own scripts. Plain ES5 (Gecko 34).
 *
 * 1. Reports the same Panasonic user agent the proxy sends.
 * 2. Sends the page's requests through the proxy.
 * 3. Removes ads from YouTube's data as it is parsed.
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

  var stats = root.__ytmods = { removed: 0, hits: {} };

  function clean(data) {
    try {
      filter(data).forEach(function (rule) {
        stats.removed++;
        stats.hits[rule] = (stats.hits[rule] || 0) + 1;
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
