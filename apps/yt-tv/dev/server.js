#!/usr/bin/env node
/*
 * Runs the app's proxy on a computer, to develop without the TV:
 *   node dev/server.js      then open http://127.0.0.1:8123/tv
 */
'use strict';
var fs = require('fs'), net = require('net'), tls = require('tls'), path = require('path');
var config = require('../js/config.js'), proxy = require('../js/proxy.js');

// Gives a Node socket the parts of mozTCPSocket's interface the proxy uses.
function wrap(sock, openEvent) {
  var s = {
    host: sock.remoteAddress,
    send: function (buf) { return sock.write(Buffer.from(buf)); },
    close: function () { sock.end(); }
  };
  function fire(name, data) { if (s[name]) { s[name]({ data: data }); } }
  if (openEvent) { sock.on(openEvent, function () { fire('onopen'); }); }
  sock.on('data', function (d) { fire('ondata', new Uint8Array(d).buffer); });
  sock.on('error', function (e) { fire('onerror', e); });
  sock.on('close', function () { fire('onclose'); });
  return s;
}

var handle = proxy.create({
  userAgent: config.baseUserAgent + ' ' + config.userAgentSuffix,
  origin: 'http://127.0.0.1:' + config.port,
  mods: fs.readFileSync(path.join(__dirname, '../js/mods.js'), 'utf8'),
  log: function (t) { console.log(t); },
  connect: function (host, port) {
    return wrap(tls.connect({ host: host, port: port, servername: host, ALPNProtocols: ['http/1.1'] }), 'secureConnect');
  }
});

net.createServer(function (sock) { handle(wrap(sock)); }).listen(config.port, '127.0.0.1', function () {
  console.log('open http://127.0.0.1:' + config.port + config.startPath);
});
