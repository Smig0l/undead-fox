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
    ['Promise', function () { return typeof window.Promise === 'function'; }],
    // Panasonic's own APIs (components/Pana*.js in the firmware), meant for apps with pana-ext.
    ['navigator.panaSystem (Panasonic)', function () { return !!navigator.panaSystem; }],
    ['navigator.panaUnixSocket (Panasonic)', function () { return !!navigator.panaUnixSocket; }],
    ['navigator.panaInputDeviceSetting (Panasonic)', function () { return !!navigator.panaInputDeviceSetting; }]
  ];

  function showApis() {
    var ul = $('apis');
    API_CHECKS.forEach(function (check) {
      var ok;
      try { ok = check[1](); } catch (e) { ok = false; }
      addItem(ul, ok ? 'yes' : 'no', check[0]);
    });
  }

  /* ---------- 4. Panasonic's private API ---------- */

  // navigator.panaSystem gives model data, the TV's server URLs and TV settings.
  // It is meant for apps with the pana-ext permission, but this app can't declare
  // it: the TV's debugger refuses to install any app that asks for pana-ext
  // (see docs/firmware.md). So this panel mostly shows whether the API leaks
  // through without the permission.

  // TV settings read by Panasonic's own apps. 'lockPin' (the parental-control PIN)
  // is deliberately left out.
  var TVSTORE_KEYS = ['countryEnv', 'languageEnv', 'languageForTranslation',
                      'firmwareRevision', 'storeMode', 'ftudone'];
  var SERVER_KEYS = ['serverURL', 'latestURL', 'mhcXpanaHttps', 'mhcSecHttp', 'mhcSecHttps'];

  function show(value) {
    if (value === undefined || value === null) { return value; }
    if (typeof value === 'object') {
      try { return JSON.stringify(value); } catch (e) { return String(value); }
    }
    return value;
  }

  function showPana() {
    var dl = $('pana');
    var pana;
    try { pana = navigator.panaSystem; } catch (e) { pana = null; }
    if (!pana) {
      addRow(dl, 'navigator.panaSystem', 'not available (needs pana-ext, which sideloaded apps can\'t get)');
      return;
    }

    try {
      var data = pana.modeldata && pana.modeldata.data;
      var keys = data ? Object.keys(data) : [];
      keys.slice(0, 10).forEach(function (k) { addRow(dl, 'modeldata.' + k, show(data[k])); });
      if (keys.length > 10) { addRow(dl, 'modeldata', '+' + (keys.length - 10) + ' more'); }
      if (!keys.length) { addRow(dl, 'modeldata', '(empty)'); }
    } catch (e) { addRow(dl, 'modeldata', 'error: ' + e.message); }

    SERVER_KEYS.forEach(function (k) {
      try { addRow(dl, 'serverUrl.' + k, pana.serverUrl[k]); } catch (e) { addRow(dl, 'serverUrl.' + k, 'error: ' + e.message); }
    });

    TVSTORE_KEYS.forEach(function (k) {
      try { addRow(dl, 'tvstore ' + k, show(pana.tvstore.get(k))); } catch (e) { addRow(dl, 'tvstore ' + k, 'error: ' + e.message); }
    });
  }

  /* ---------- 5. Launch a built-in app by product ID ---------- */

  // The TV's own system app starts content apps with this web activity
  // (js/app_direct_launcher.js); each app registers for it with its product ID.
  var LAUNCH_APPS = [
    ['Netflix', '0010000200000001'],
    ['YouTube', '0070000200000001'],
    ['Apps Market', '0387878700000102'],
    ['Browser', '0077777700140002'],
    ['Media Player', '0387878700000032'],
    ['TV Guide', '0387878700000003'],
    ['Recorded TV', '0387878700000013'],
    ['eManual', '0387878700000095']
  ];
  var launchIndex = 0;

  function showLaunch() {
    var ul = $('launch');
    LAUNCH_APPS.forEach(function (a) { addItem(ul, 'info', a[0] + '  ' + a[1]); });
    selectLaunch(0);
  }

  function selectLaunch(i) {
    var items = $('launch').children;
    launchIndex = (i + items.length) % items.length;
    for (var j = 0; j < items.length; j++) {
      items[j].className = j === launchIndex ? 'sel' : 'info';
    }
  }

  function launchSelected() {
    var a = LAUNCH_APPS[launchIndex];
    var status = $('launch-status');
    if (typeof MozActivity === 'undefined') {
      status.textContent = 'MozActivity is not available here';
      return;
    }
    status.textContent = 'launching ' + a[0] + '…';
    try {
      var act = new MozActivity({ name: 'pana_apps_launch', data: { productid: a[1], arg: {} } });
      act.onsuccess = function () { status.textContent = a[0] + ': launched'; };
      act.onerror = function () {
        status.textContent = a[0] + ': ' + (act.error && act.error.name || 'error') +
          ' (not installed in this country, or not allowed)';
      };
    } catch (e) {
      status.textContent = a[0] + ': ' + e.message;
    }
  }

  /* ---------- 6. Remote control: key logging + panel navigation ---------- */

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
    var inLauncher = panels[current] && panels[current].id === 'panel-launch';
    if (inLauncher && (k === 'ArrowDown' || k === 'Down' || c === 40)) {
      selectLaunch(launchIndex + 1); evt.preventDefault();
    } else if (inLauncher && (k === 'ArrowUp' || k === 'Up' || c === 38)) {
      selectLaunch(launchIndex - 1); evt.preventDefault();
    } else if (inLauncher && (k === 'Enter' || c === 13)) {
      launchSelected(); evt.preventDefault();
    } else if (k === 'ArrowRight' || k === 'Right' || c === 39) {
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
    showPana();
    showLaunch();
    window.addEventListener('keydown', onKey);
    focusPanel(0);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}());
