/*
 * A small HTTP proxy: http://127.0.0.1:<port>/... -> https://www.youtube.com/...
 *
 * It knows nothing about the platform. The caller passes in sockets shaped like
 * Firefox OS's mozTCPSocket (js/main.js on the TV, dev/server.js on a computer).
 * Plain ES5: the TV runs Gecko 34.
 *
 *   /__yt/mods.js       the script added to YouTube's page
 *   /__yt/log           POST: a line from the page, written to the app's log
 *   /__p/<host>/<path>  another allowed host
 *   anything else       www.youtube.com
 *
 * One request per connection, on both sides. Responses are streamed, except the
 * page itself and its stylesheet, which are held back to be edited.
 */
(function (root) {
  'use strict';

  var MAIN_HOST = 'www.youtube.com';
  var MAIN_ORIGIN = 'https://' + MAIN_HOST;
  // Only these hosts, so the proxy is no use for reaching anything else.
  var ALLOWED = /(^|\.)(youtube\.com|googlevideo\.com|ytimg\.com|ggpht\.com|googleusercontent\.com|googleapis\.com|gstatic\.com)$/;
  var MAX_HEAD = 64 * 1024;
  var MAX_BODY = 16 * 1024 * 1024;

  function toBytes(str) { // latin-1
    var out = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) { out[i] = str.charCodeAt(i) & 255; }
    return out;
  }

  function toText(bytes) { // latin-1
    var out = '';
    for (var i = 0; i < bytes.length; i += 8192) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return out;
  }

  function concat(a, b) {
    var out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  function join(chunks) {
    var size = 0, pos = 0;
    chunks.forEach(function (c) { size += c.length; });
    var out = new Uint8Array(size);
    chunks.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }

  // A copy with its own buffer: sockets take ArrayBuffers, not views.
  function bufferOf(bytes) {
    return (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) ?
      bytes.buffer : new Uint8Array(bytes).buffer;
  }

  // Always with a length: on the TV, send(buffer) alone sends nothing and reports success.
  function write(socket, bytes) {
    var buffer = bufferOf(bytes);
    return socket.send(buffer, 0, buffer.byteLength);
  }

  function endOfHead(bytes) {
    for (var i = 3; i < bytes.length; i++) {
      if (bytes[i] === 10 && bytes[i - 1] === 13 && bytes[i - 2] === 10 && bytes[i - 3] === 13) { return i + 1; }
    }
    return -1;
  }

  function parseHead(text) {
    var lines = text.split('\r\n');
    var headers = [];
    for (var i = 1; i < lines.length; i++) {
      var pos = lines[i].indexOf(':');
      if (pos > 0) { headers.push([lines[i].slice(0, pos).trim(), lines[i].slice(pos + 1).trim()]); }
    }
    return { first: lines[0], headers: headers };
  }

  function header(head, name) {
    for (var i = 0; i < head.headers.length; i++) {
      if (head.headers[i][0].toLowerCase() === name) { return head.headers[i][1]; }
    }
    return null;
  }

  function serialize(first, headers) {
    return toBytes(first + '\r\n' + headers.map(function (h) { return h[0] + ': ' + h[1]; }).join('\r\n') + '\r\n\r\n');
  }

  function dechunk(bytes) {
    var out = [], pos = 0;
    while (pos < bytes.length) {
      var end = pos;
      while (end < bytes.length && bytes[end] !== 10) { end++; }
      var size = parseInt(toText(bytes.subarray(pos, end)), 16);
      if (!size) { break; }
      out.push(bytes.subarray(end + 1, end + 1 + size));
      pos = end + 1 + size + 2;
    }
    return join(out);
  }

  function isLoopback(host) {
    return host === '127.0.0.1' || host === '::1' || host === '::ffff:127.0.0.1';
  }

  // Where a request goes, or null if it isn't allowed.
  function route(path) {
    var m = /^\/__p\/([a-z0-9.-]+)(\/.*)$/i.exec(path);
    if (!m) { return { host: MAIN_HOST, path: path }; }
    return ALLOWED.test(m[1].toLowerCase()) ? { host: m[1].toLowerCase(), path: m[2] } : null;
  }

  function isPage(target) {
    return target.host === MAIN_HOST && /^\/tv\/?(\?|$)/.test(target.path);
  }

  // Responses that are held back and changed: the page, and the stylesheet naming its fonts.
  function isEdited(target) {
    return isPage(target) || (target.host === MAIN_HOST && /^\/s\/_\/kabuki\/_\/ss\//.test(target.path));
  }

  function requestHeaders(head, target, opts) {
    var out = [['Host', target.host], ['User-Agent', opts.userAgent], ['Connection', 'close']];
    head.headers.forEach(function (h) {
      var name = h[0].toLowerCase();
      if (/^(host|user-agent|connection|keep-alive|proxy-.*|upgrade.*|sec-.*|if-none-match)$/.test(name)) { return; }
      // What gets edited has to arrive uncompressed.
      if (name === 'accept-encoding' && isEdited(target)) { return; }
      // Cookies belong to youtube.com; don't hand them to other hosts.
      if (name === 'cookie' && !/(^|\.)youtube\.com$/.test(target.host)) { return; }
      out.push([h[0], h[1].split(opts.origin).join(MAIN_ORIGIN)]); // Origin, Referer, X-Origin
    });
    if (isEdited(target)) { out.push(['Accept-Encoding', 'identity']); }
    return out;
  }

  function responseHeaders(head, edited) {
    var out = [];
    head.headers.forEach(function (h) {
      var name = h[0].toLowerCase(), value = h[1];
      // CSP would block the added script; HSTS and alt-svc would lead away from the proxy.
      if (/^(connection|keep-alive|content-security-policy.*|x-frame-options|strict-transport-security|alt-svc|cross-origin-.*|report-to|reporting-endpoints|nel)$/.test(name)) { return; }
      if (edited && /^(content-length|transfer-encoding|etag)$/.test(name)) { return; }
      if (name === 'set-cookie') {
        // Store it for 127.0.0.1, which isn't https.
        value = value.replace(/;\s*(domain=[^;]*|secure|partitioned|samesite=[^;]*|priority=[^;]*)/gi, '');
      }
      if (name === 'location' && value.indexOf(MAIN_ORIGIN + '/') === 0) { value = value.slice(MAIN_ORIGIN.length); }
      out.push([h[0], value]);
    });
    out.push(['Connection', 'close']);
    return out;
  }

  function edit(target, body) {
    // Fonts need CORS, and gstatic.com only allows youtube.com.
    var text = toText(body).replace(/(https?:)?\/\/www\.gstatic\.com\/ytlr\/fonts\//g, '/__p/www.gstatic.com/ytlr/fonts/');
    if (isPage(target)) {
      var tag = '<script src="/__yt/mods.js"></script>';
      var out = text.replace(/<head[^>]*>/i, function (m) { return m + tag; });
      text = out === text ? tag + text : out;
    }
    return toBytes(text);
  }

  // A line sent by the page: UTF-8, one line, at most 500 characters.
  function logLine(bytes) {
    var text = toText(bytes.subarray(0, 2000));
    try { text = decodeURIComponent(escape(text)); } catch (e) {}
    return text.replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 500);
  }

  /*
   * opts: userAgent, origin ("http://127.0.0.1:8123"), mods (script source),
   *       connect(host, port) -> TLS socket, log(text)
   * Returns the function to call with each accepted socket.
   */
  function create(opts) {
    var hostHeader = opts.origin.replace(/^https?:\/\//, '');
    var log = opts.log || function () {};

    return function handle(client) {
      var input = new Uint8Array(0);
      var started = false;
      var upstream = null;
      var finished = false;

      function finish() {
        if (finished) { return; }
        finished = true;
        try { client.close(); } catch (e) {}
        try { if (upstream) { upstream.close(); } } catch (e) {}
      }

      function send(bytes) {
        if (finished || !bytes.length) { return; }
        try { write(client, bytes); } catch (e) { finish(); }
      }

      function reply(status, type, text) {
        var body = toBytes(unescape(encodeURIComponent(text)));
        send(serialize('HTTP/1.1 ' + status, [['Content-Type', type], ['Content-Length', body.length],
                                              ['Cache-Control', 'no-store'], ['Connection', 'close']]));
        send(body);
        finish();
      }

      client.onclose = finish;
      client.onerror = finish;

      if (!isLoopback(client.host)) {
        log('refused a connection from another device');
        finish();
        return;
      }

      client.ondata = function (e) {
        if (started) { return; }
        input = concat(input, new Uint8Array(e.data));
        var end = endOfHead(input);
        if (end < 0) {
          if (input.length > MAX_HEAD) { finish(); }
          return;
        }
        var head = parseHead(toText(input.subarray(0, end)));
        var length = parseInt(header(head, 'content-length') || '0', 10);
        if (length > MAX_BODY) { started = true; reply('413 Payload Too Large', 'text/plain', 'too large'); return; }
        if (input.length < end + length) { return; }
        started = true;
        // A wrong Host means another site pointed its own name at 127.0.0.1.
        if (header(head, 'host') !== hostHeader) { reply('403 Forbidden', 'text/plain', 'wrong host'); return; }
        forward(head, input.subarray(end, end + length));
      };

      function forward(head, body) {
        var parts = head.first.split(' ');
        if (parts[1].split('?')[0] === '/__yt/mods.js') {
          reply('200 OK', 'application/javascript; charset=utf-8',
            'window.__ytUserAgent = ' + JSON.stringify(opts.userAgent) + ';\n' + opts.mods);
          return;
        }
        if (parts[0] === 'POST' && parts[1] === '/__yt/log') {
          log('page: ' + logLine(body));
          reply('204 No Content', 'text/plain', '');
          return;
        }
        var target = route(parts[1]);
        if (!target) { reply('403 Forbidden', 'text/plain', 'host not allowed'); return; }

        var pending = new Uint8Array(0); // until the response head is complete
        var answer = null;
        var held = null;                 // the body's chunks, when it is being edited

        upstream = opts.connect(target.host, 443);
        upstream.onopen = function () {
          try {
            write(upstream, serialize(parts[0] + ' ' + target.path + ' HTTP/1.1', requestHeaders(head, target, opts)));
            if (body.length) { write(upstream, new Uint8Array(body)); }
          } catch (e) { finish(); }
        };
        function pass(bytes) {
          if (held) { held.push(bytes); return; }
          // No pausing when the send buffer is full: on the TV, accepted sockets never
          // fire ondrain, so it would wait forever. The browser reads faster than the
          // internet delivers anyway.
          send(bytes);
        }

        upstream.ondata = function (e) {
          var bytes = new Uint8Array(e.data);
          if (answer) { pass(bytes); return; }
          pending = concat(pending, bytes);
          var end = endOfHead(pending);
          if (end < 0) {
            if (pending.length > MAX_HEAD) { finish(); }
            return;
          }
          answer = parseHead(toText(pending.subarray(0, end)));
          var rest = pending.subarray(end);
          if (/ 1\d\d( |$)/.test(answer.first)) { pending = new Uint8Array(rest); answer = null; return; }
          log(answer.first.split(' ')[1] + ' ' + parts[0] + ' ' + target.host + target.path.split('?')[0]);
          if (isEdited(target) && /text\/(html|css)/.test(header(answer, 'content-type') || '')) {
            held = [];
          } else {
            send(serialize(answer.first, responseHeaders(answer, false)));
          }
          if (rest.length) { pass(new Uint8Array(rest)); }
        };

        upstream.onerror = function (e) {
          var why = e && e.data && (e.data.message || e.data.name) || 'unknown';
          log('error ' + target.host + ': ' + why);
          if (answer) { finish(); } else { reply('502 Bad Gateway', 'text/plain', 'Could not reach ' + target.host + ': ' + why); }
        };

        upstream.onclose = function () {
          if (finished) { return; }
          if (!answer) { reply('502 Bad Gateway', 'text/plain', target.host + ' closed the connection'); return; }
          if (held) {
            var text = join(held);
            if (/chunked/i.test(header(answer, 'transfer-encoding') || '')) { text = dechunk(text); }
            text = edit(target, text);
            var headers = responseHeaders(answer, true);
            headers.push(['Content-Length', text.length]);
            send(serialize(answer.first, headers));
            send(text);
          }
          finish();
        };
      }
    };
  }

  var api = { create: create, route: route, dechunk: dechunk, toBytes: toBytes, toText: toText };
  if (typeof module !== 'undefined') { module.exports = api; } else { root.YTProxy = api; }
}(this));
