#!/usr/bin/env node
/*
 * tvtools relay: bridges a browser UI on http://127.0.0.1:7000 to the Firefox
 * remote-debugging protocol (RDP) of a Firefox OS TV (Panasonic VIERA: port 52222).
 *
 * The relay is deliberately dumb: it frames/unframes RDP packets
 * ("<byteLength>:<json>") and forwards them in both directions. All actor logic
 * lives in the UI (ui/rdp.js), so you can see and debug every packet there.
 *
 * Zero dependencies. Listens on localhost only.
 */
'use strict';

var http = require('http');
var net = require('net');
var fs = require('fs');
var os = require('os');
var path = require('path');
var execFileSync = require('child_process').execFileSync;

var HTTP_PORT = Number(process.env.PORT) || 7000;
var UI_DIR = path.join(__dirname, 'ui');
var MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

var sock = null;          // TCP socket to the TV
var inbuf = Buffer.alloc(0);
var sseClients = [];

function broadcast(obj) {
  var line = 'data: ' + JSON.stringify(obj) + '\n\n';
  sseClients.forEach(function (res) { res.write(line); });
}

/* ---------- RDP framing ---------- */

function parsePackets() {
  for (;;) {
    var colon = inbuf.indexOf(0x3a); // ':'
    if (colon === -1) { return; }
    var header = inbuf.slice(0, colon).toString('utf8');

    var bulk = /^bulk (\S+) (\S+) (\d+)$/.exec(header);
    if (bulk) {
      // Bulk packets carry raw bytes; the UI never asks for them, so skip.
      var blen = Number(bulk[3]);
      if (inbuf.length < colon + 1 + blen) { return; }
      inbuf = inbuf.slice(colon + 1 + blen);
      broadcast({ kind: 'note', text: 'skipped bulk packet from ' + bulk[1] + ' (' + blen + ' bytes)' });
      continue;
    }

    if (!/^\d+$/.test(header)) {
      broadcast({ kind: 'note', text: 'protocol desync, bad header: ' + header.slice(0, 40) });
      closeSock();
      return;
    }
    var len = Number(header);
    if (inbuf.length < colon + 1 + len) { return; }
    var body = inbuf.slice(colon + 1, colon + 1 + len).toString('utf8');
    inbuf = inbuf.slice(colon + 1 + len);
    var packet;
    try { packet = JSON.parse(body); } catch (e) {
      broadcast({ kind: 'note', text: 'unparseable packet: ' + body.slice(0, 200) });
      continue;
    }
    broadcast({ kind: 'packet', packet: packet });
  }
}

function sendPacket(packet) {
  if (!sock) { throw new Error('not connected'); }
  var json = JSON.stringify(packet);
  sock.write(Buffer.byteLength(json, 'utf8') + ':' + json, 'utf8');
}

function closeSock() {
  if (sock) { sock.destroy(); sock = null; }
  inbuf = Buffer.alloc(0);
}

function connect(host, port) {
  closeSock();
  var s = net.connect(port, host);
  sock = s;
  s.setNoDelay(true);
  s.on('connect', function () {
    broadcast({ kind: 'status', state: 'connected', host: host, port: port });
  });
  s.on('data', function (chunk) {
    if (s !== sock) { return; }
    inbuf = Buffer.concat([inbuf, chunk]);
    parsePackets();
  });
  s.on('error', function (e) {
    broadcast({ kind: 'status', state: 'error', error: e.message });
  });
  s.on('close', function () {
    if (s === sock) { sock = null; }
    broadcast({ kind: 'status', state: 'closed' });
  });
}

/* ---------- helpers ---------- */

function readBody(req, cb) {
  var chunks = [];
  req.on('data', function (c) { chunks.push(c); });
  req.on('end', function () {
    var txt = Buffer.concat(chunks).toString('utf8');
    try { cb(null, txt ? JSON.parse(txt) : {}); } catch (e) { cb(e); }
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function zipDir(dir) {
  dir = path.resolve(dir.replace(/^~(?=\/|$)/, os.homedir()));
  if (!fs.existsSync(path.join(dir, 'manifest.webapp'))) {
    throw new Error('no manifest.webapp in ' + dir);
  }
  var out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tvtools-')), 'application.zip');
  execFileSync('zip', ['-r', '-X', '-q', out, '.', '-x', '.*', '*/.*', '__MACOSX/*', 'node_modules/*'], { cwd: dir });
  var data = fs.readFileSync(out);
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
  return { dir: dir, data: data };
}

/* ---------- HTTP ---------- */

var server = http.createServer(function (req, res) {
  var url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': hi\n\n');
    sseClients.push(res);
    res.write('data: ' + JSON.stringify({ kind: 'status', state: sock ? 'connected' : 'closed' }) + '\n\n');
    req.on('close', function () { sseClients = sseClients.filter(function (r) { return r !== res; }); });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/connect') {
    return readBody(req, function (err, b) {
      if (err || !b.host) { return json(res, 400, { error: 'host required' }); }
      connect(b.host, Number(b.port) || 52222);
      json(res, 200, { ok: true });
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/disconnect') {
    closeSock();
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url.pathname === '/api/send') {
    return readBody(req, function (err, packet) {
      if (err) { return json(res, 400, { error: 'bad json' }); }
      try { sendPacket(packet); json(res, 200, { ok: true }); } catch (e) { json(res, 409, { error: e.message }); }
    });
  }

  if (url.pathname === '/api/zip') {
    try {
      var z = zipDir(url.searchParams.get('dir') || '');
      return json(res, 200, { dir: z.dir, size: z.data.length, base64: z.data.toString('base64') });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  // static UI
  var file = path.join(UI_DIR, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (file.indexOf(UI_DIR) !== 0 || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});

server.listen(HTTP_PORT, '127.0.0.1', function () {
  console.log('tvtools running at http://127.0.0.1:' + HTTP_PORT);
});
