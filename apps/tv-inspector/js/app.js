/*
 * TV Inspector: a Firefox OS (Panasonic VIERA CX/CR) example app.
 *
 * Written in plain ES5 on purpose: the 2015 VIERA firmware runs a Gecko of
 * roughly Firefox 32-34 vintage, so no arrow functions, let/const, classes,
 * template strings or Promise-heavy code.
 */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  function addRow(dl, label, value) {
    var dt = document.createElement('dt');
    var dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = (value === undefined || value === null || value === '') ? '(n/a)' : String(value);
    dl.appendChild(dt);
    dl.appendChild(dd);
  }

  function addItem(ul, cls, text, max) {
    var li = document.createElement('li');
    li.className = cls;
    li.textContent = text;
    if (max && ul.firstChild) {
      ul.insertBefore(li, ul.firstChild);
      while (ul.children.length > max) { ul.removeChild(ul.lastChild); }
    } else {
      ul.appendChild(li);
    }
  }

  /* ---------- 1. User agent & device ---------- */

  function showDevice() {
    var dl = $('device');
    addRow(dl, 'navigator.userAgent', navigator.userAgent);
    addRow(dl, 'platform', navigator.platform);
    addRow(dl, 'language', navigator.language);
    addRow(dl, 'screen', screen.width + ' x ' + screen.height);
    addRow(dl, 'window', window.innerWidth + ' x ' + window.innerHeight);
    addRow(dl, 'devicePixelRatio', window.devicePixelRatio);
    addRow(dl, 'online', navigator.onLine);
  }

  /* ---------- 2. App info & permissions from the manifest ---------- */

  function showApp() {
    var dl = $('app');
    var ul = $('perms');

    if (!navigator.mozApps || !navigator.mozApps.getSelf) {
      addRow(dl, 'mozApps', 'not available (not running as an installed app)');
      return;
    }

    var req = navigator.mozApps.getSelf();
    req.onsuccess = function () {
      var app = req.result;
      if (!app) {
        addRow(dl, 'app', 'not installed (opened as a plain web page)');
        return;
      }
      var m = app.manifest || {};
      addRow(dl, 'name', m.name);
      addRow(dl, 'type', m.type || 'web');
      addRow(dl, 'origin', app.origin);
      addRow(dl, 'installOrigin', app.installOrigin);

      var perms = m.permissions || {};
      var names = Object.keys(perms);
      if (!names.length) {
        addItem(ul, 'info', 'No permissions declared in manifest');
      }
      names.forEach(function (name) {
        var access = perms[name].access ? ' (' + perms[name].access + ')' : '';
        addItem(ul, 'info', name + access);
      });
    };
    req.onerror = function () {
      addRow(dl, 'getSelf error', req.error && req.error.name);
    };
  }

  /* ---------- 3. Which APIs are actually exposed / granted ---------- */

  // Many Firefox OS APIs only appear on navigator if the app holds the matching
  // permission, so feature detection is effectively a grant check.
  var API_CHECKS = [
    ['navigator.mozApps', function () { return !!navigator.mozApps; }],
    ['mozApps.mgmt (certified)', function () { return !!(navigator.mozApps && navigator.mozApps.mgmt); }],
    ['systemXHR (mozSystem)', function () {
      try { return new XMLHttpRequest({ mozSystem: true }).mozSystem === true; } catch (e) { return false; }
    }],
    ['navigator.mozTCPSocket', function () { return !!navigator.mozTCPSocket; }],
    ['navigator.mozAlarms', function () { return !!navigator.mozAlarms; }],
    ['Notification', function () { return typeof Notification !== 'undefined'; }],
    ['iframe mozbrowser', function () {
      var f = document.createElement('iframe');
      f.setAttribute('mozbrowser', 'true');
      return typeof f.getScreenshot === 'function' || typeof f.goBack === 'function';
    }],
    ['navigator.tv (TV tuner, certified)', function () { return !!navigator.tv; }],
    ['navigator.mozSettings (certified)', function () { return !!navigator.mozSettings; }],
    ['navigator.mozPower (certified)', function () { return !!navigator.mozPower; }],
    ['navigator.mozWifiManager', function () { return !!navigator.mozWifiManager; }],
    ['navigator.getDeviceStorage', function () { return !!navigator.getDeviceStorage; }],
    ['navigator.geolocation', function () { return !!navigator.geolocation; }],
    ['getUserMedia', function () { return !!(navigator.mozGetUserMedia || navigator.mediaDevices); }],
    ['RTCPeerConnection', function () { return !!(window.mozRTCPeerConnection || window.RTCPeerConnection); }],
    ['indexedDB', function () { return !!window.indexedDB; }],
    ['localStorage', function () { try { return !!window.localStorage; } catch (e) { return false; } }],
    ['WebGL', function () {
      try {
        var c = document.createElement('canvas');
        return !!(c.getContext('webgl') || c.getContext('experimental-webgl'));
      } catch (e) { return false; }
    }],
    ['Web Audio', function () { return !!(window.AudioContext || window.webkitAudioContext); }],
    ['Gamepad', function () { return !!navigator.getGamepads; }],
    ['Fullscreen', function () { return !!document.documentElement.mozRequestFullScreen; }],
    ['Vibration', function () { return !!navigator.vibrate; }],
    ['Battery', function () { return !!(navigator.battery || navigator.getBattery); }],
    ['Service Worker', function () { return !!navigator.serviceWorker; }],
    ['fetch()', function () { return typeof window.fetch === 'function'; }],
    ['Promise', function () { return typeof window.Promise === 'function'; }]
  ];

  function showApis() {
    var ul = $('apis');
    API_CHECKS.forEach(function (check) {
      var ok;
      try { ok = check[1](); } catch (e) { ok = false; }
      addItem(ul, ok ? 'yes' : 'no', check[0]);
    });
  }

  /* ---------- 4. Remote control: key logging + panel navigation ---------- */

  var panels = [];
  var current = 0;

  function focusPanel(i) {
    current = (i + panels.length) % panels.length;
    panels[current].focus();
  }

  function onKey(evt) {
    addItem($('keys'), 'info',
      'key="' + evt.key + '"  keyCode=' + evt.keyCode, 18);

    var k = evt.key, c = evt.keyCode;
    if (k === 'ArrowRight' || k === 'Right' || c === 39) {
      focusPanel(current + 1); evt.preventDefault();
    } else if (k === 'ArrowLeft' || k === 'Left' || c === 37) {
      focusPanel(current - 1); evt.preventDefault();
    } else if (k === 'Backspace' || c === 8) {
      // BACK on the remote arrives as Backspace (per MDN's key mapping): close the app.
      evt.preventDefault();
      window.close();
    }
  }

  function init() {
    panels = Array.prototype.slice.call(document.querySelectorAll('.panel'));
    showDevice();
    showApp();
    showApis();
    window.addEventListener('keydown', onKey);
    focusPanel(0);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}());
