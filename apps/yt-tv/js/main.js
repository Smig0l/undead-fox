/*
 * The TV side: runs the proxy on mozTCPSocket and shows YouTube's TV site,
 * loaded through it, in a full-screen mozbrowser frame. Plain ES5 (Gecko 34).
 */
(function () {
  'use strict';

  var config = window.YTConfig;
  var origin = 'http://127.0.0.1:' + config.port;
  var frame = null;
  var server = null;

  function log(text) { console.log('yt-tv: ' + text); }

  function showMessage(title, text) {
    if (frame) { document.body.removeChild(frame); frame = null; }
    document.getElementById('message-title').textContent = title;
    document.getElementById('message-text').textContent = text;
    document.getElementById('message').hidden = false;
    window.focus();
  }

  function startProxy(mods) {
    var tcp = navigator.mozTCPSocket;
    if (!tcp || !tcp.listen) { throw new Error('mozTCPSocket is not available'); }
    var handle = window.YTProxy.create({
      userAgent: navigator.userAgent.indexOf('Viera DTV/') === -1 ?
        navigator.userAgent + ' ' + config.userAgentSuffix : navigator.userAgent,
      origin: origin,
      mods: mods,
      log: log,
      connect: function (host, port) {
        return tcp.open(host, port, { useSecureTransport: true, binaryType: 'arraybuffer' });
      }
    });
    server = tcp.listen(config.port, { binaryType: 'arraybuffer' }, -1);
    server.onconnect = function (socket) { handle(socket); };
    server.onerror = function () { showMessage('Could not start the proxy', 'Port ' + config.port + ' may be in use.'); };
  }

  function openFrame() {
    document.getElementById('message').hidden = true;
    frame = document.createElement('iframe');
    frame.setAttribute('mozbrowser', 'true');
    frame.setAttribute('mozallowfullscreen', 'true');
    frame.addEventListener('mozbrowserloadend', function () { if (frame) { frame.focus(); } });
    // YouTube's own exit dialog calls window.close().
    frame.addEventListener('mozbrowserclose', function () { window.close(); });
    frame.addEventListener('mozbrowsererror', function (e) {
      showMessage('Could not open YouTube', 'Error: ' + (e.detail && e.detail.type));
    });
    frame.src = origin + config.startPath;
    document.body.appendChild(frame);
    frame.focus();
  }

  function start() {
    if (server) { openFrame(); return; }
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '/js/mods.js');
    xhr.overrideMimeType('text/plain');
    xhr.onload = function () {
      try {
        startProxy(xhr.responseText);
        openFrame();
      } catch (e) { showMessage('Could not start the proxy', String(e)); }
    };
    xhr.onerror = function () { showMessage('Could not start', 'js/mods.js is missing'); };
    xhr.send();
  }

  // Keys only arrive here while the message is showing; otherwise the frame has focus.
  window.addEventListener('keydown', function (e) {
    if (frame) { return; }
    if (e.keyCode === 13) { e.preventDefault(); start(); }
    if (e.keyCode === 8) { e.preventDefault(); window.close(); }
  });

  log('user agent: ' + navigator.userAgent);
  start();
}());
