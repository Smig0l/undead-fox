#!/usr/bin/env node
/* Tests for the ad filter and the proxy, without the network: node dev/test.js */
'use strict';
var assert = require('assert');
var filter = require('../js/mods.js').filter;
var proxy = require('../js/proxy.js');

/* ---------- filter ---------- */

function shelf(items) { return { shelfRenderer: { content: { horizontalListRenderer: { items: items } } } }; }
function home(contents) {
  return { contents: { tvBrowseRenderer: { content: { tvSurfaceContentRenderer: { content: { sectionListRenderer: { contents: contents } } } } } } };
}

var player = { videoDetails: { videoId: 'x' }, adPlacements: [{}], playerAds: [{}], adSlots: [{}], streamingData: { formats: [] } };
assert.strictEqual(filter(player).length, 3);
assert.deepStrictEqual(player, { videoDetails: { videoId: 'x' }, streamingData: { formats: [] } });

var list = [{ playerResponse: { adSlots: [1], keep: 1 } }, { other: 1 }];
filter(list);
assert.deepStrictEqual(list, [{ playerResponse: { keep: 1 } }, { other: 1 }]);

var page = home([{ adSlotRenderer: {} }, shelf([{ tile: 1 }, { adSlotRenderer: {} }, { tile: 2 }]), { adSlotRenderer: {} }]);
filter(page);
assert.deepStrictEqual(page, home([shelf([{ tile: 1 }, { tile: 2 }])]));

var shorts = { entries: [{ command: { reelWatchEndpoint: { videoId: 'a' } } },
                         { command: { reelWatchEndpoint: { adClientParams: { isAd: true } } } }] };
filter(shorts);
assert.strictEqual(shorts.entries.length, 1);

[null, 1, 'text', [], {}, { entries: null }, { contents: 5 }].forEach(function (v) {
  assert.deepStrictEqual(filter(v), []);
});

/* ---------- proxy ---------- */

var ORIGIN = 'http://127.0.0.1:8123';

// Like the TV's mozTCPSocket, which sends nothing unless given a length.
function take(buffer, from, length) { return proxy.toText(new Uint8Array(buffer, from || 0, length || 0)); }

// Sends one request through the proxy against a canned answer.
function run(request, answer, host) {
  var out = { sent: '', got: '', target: null };
  var client = { host: host || '127.0.0.1', close: function () {}, send: function (b, from, n) { out.got += take(b, from, n); return false; } };
  out.logs = [];
  var handle = proxy.create({
    userAgent: 'UA Viera DTV/3.252', origin: ORIGIN, mods: 'MODS',
    log: function (t) { out.logs.push(t); },
    connect: function (h) {
      out.target = h;
      var up = { close: function () {},
                 send: function (b, from, n) { out.sent += take(b, from, n); } };
      out.up = up;
      return up;
    }
  });
  handle(client);
  if (client.ondata) {
    // In two pieces, to cover split packets.
    [request.slice(0, 9), request.slice(9)].forEach(function (p) { client.ondata({ data: proxy.toBytes(p).buffer }); });
  }
  if (out.up) {
    out.up.onopen();
    [answer.slice(0, 20), answer.slice(20)].forEach(function (p) { out.up.ondata({ data: proxy.toBytes(p).buffer }); });
    out.up.onclose();
  }
  return out;
}

function get(path, extra) { return 'GET ' + path + ' HTTP/1.1\r\nHost: 127.0.0.1:8123\r\n' + (extra || '') + '\r\n'; }

var r = run(get('/tv', 'User-Agent: plain\r\nAccept-Encoding: gzip\r\nCookie: a=1\r\nReferer: ' + ORIGIN + '/tv\r\n'),
  'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nTransfer-Encoding: chunked\r\nContent-Security-Policy: x\r\n' +
  'Set-Cookie: s=1; Domain=.youtube.com; Path=/; Secure; HttpOnly; SameSite=none\r\n\r\n' +
  '6\r\n<head>\r\n7\r\n</head>\r\n0\r\n\r\n');
assert.strictEqual(r.target, 'www.youtube.com');
assert(/User-Agent: UA Viera DTV/.test(r.sent) && !/plain|gzip/.test(r.sent));
assert(/Referer: https:\/\/www\.youtube\.com\/tv/.test(r.sent) && /Cookie: a=1/.test(r.sent));
assert(/<head><script src="\/__yt\/mods\.js"><\/script><\/head>$/.test(r.got));
assert(/Set-Cookie: s=1; Path=\/; HttpOnly\r\n/.test(r.got) && !/Content-Security|chunked/i.test(r.got));

// Other hosts: streamed untouched, and without YouTube's cookies.
r = run(get('/__p/rr1.googlevideo.com/videoplayback?x=1', 'Cookie: a=1\r\n'), 'HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabc');
assert.strictEqual(r.target, 'rr1.googlevideo.com');
assert(/^GET \/videoplayback\?x=1 /.test(r.sent) && !/Cookie/.test(r.sent) && /\r\n\r\nabc$/.test(r.got));

// Refused: unknown hosts, look-alikes, other devices, DNS rebinding.
['example.com', 'notyoutube.com', 'youtube.com.evil.test'].forEach(function (h) {
  r = run(get('/__p/' + h + '/'), '');
  assert(/^HTTP\/1\.1 403/.test(r.got) && r.target === null, h);
});
r = run(get('/tv'), '', '192.168.1.50');
assert(r.got === '' && r.target === null);
r = run('GET /tv HTTP/1.1\r\nHost: evil.test\r\n\r\n', '');
assert(/^HTTP\/1\.1 403/.test(r.got) && r.target === null);

// Lines from the page: written to the log as one line, never forwarded.
var line = unescape(encodeURIComponent('video error code=3 \u00e8\nnext'));
r = run('POST /__yt/log HTTP/1.1\r\nHost: 127.0.0.1:8123\r\nContent-Length: ' + line.length + '\r\n\r\n' + line, '');
assert(/^HTTP\/1\.1 204/.test(r.got) && r.target === null);
assert.deepStrictEqual(r.logs, ['page: video error code=3 \u00e8 next']);

console.log('all tests passed');
