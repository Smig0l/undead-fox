#!/usr/bin/env node
/*
 * Minimal WebIDE replacement for Firefox OS TVs (Panasonic VIERA CX/CR).
 *
 * Speaks the same Firefox remote-debugging protocol WebIDE uses, via
 * Mozilla's old `firefox-client` library: zips the app folder, uploads it to
 * the TV's webapps actor, installs it, launches it, and optionally streams
 * console.log / JS errors from the app back to your terminal.
 *
 * Usage:
 *   node deploy.js <tv-ip> <app-folder> [--logs] [--eval "js expression"]
 *   node deploy.js <tv-ip> --list
 *   node deploy.js <tv-ip> --uninstall <appId>
 */
'use strict';

var FirefoxClient = require('firefox-client');
var execFileSync = require('child_process').execFileSync;
var fs = require('fs');
var os = require('os');
var path = require('path');

var PORT = 52222; // fixed devtools port on VIERA TVs

var args = process.argv.slice(2);
var host = args[0];
if (!host) {
  console.error('usage: node deploy.js <tv-ip> <app-folder> [--logs] [--eval "expr"]');
  console.error('       node deploy.js <tv-ip> --list');
  console.error('       node deploy.js <tv-ip> --uninstall <appId>');
  process.exit(1);
}

function flag(name) { return args.indexOf(name) !== -1; }
function flagValue(name) { var i = args.indexOf(name); return i === -1 ? null : args[i + 1]; }

function die(msg, err) {
  console.error('✘ ' + msg + (err ? ': ' + (err.message || JSON.stringify(err)) : ''));
  process.exit(1);
}

function zipApp(dir) {
  if (!fs.existsSync(path.join(dir, 'manifest.webapp'))) {
    die('no manifest.webapp in ' + dir);
  }
  var out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fxos-')), 'application.zip');
  // -X: no extra file attributes; exclude macOS junk. Run inside the folder so
  // manifest.webapp ends up at the zip root, which Firefox OS requires.
  execFileSync('zip', ['-r', '-X', '-q', out, '.', '-x', '.*', '*/.*', '__MACOSX/*'], { cwd: dir });
  return out;
}

// Gecko registers a privileged or certified app that declares its own
// `origin` under that origin, not under app://<id>.
function manifestURLFor(dir, appId) {
  var manifest = {};
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.webapp'), 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    die('manifest.webapp is not valid JSON', e);
  }
  var custom = manifest.origin && (manifest.type === 'privileged' || manifest.type === 'certified');
  return (custom ? manifest.origin.replace(/\/+$/, '') : 'app://' + appId) + '/manifest.webapp';
}

function fmt(v) {
  if (v === null || typeof v !== 'object') { return String(v); }
  return '[' + (v.class || 'object') + ']';
}

var client = new FirefoxClient();
client.on('error', function (e) { die('connection error', e); });
client.on('end', function () { console.log('connection closed by TV'); process.exit(0); });

console.log('→ connecting to ' + host + ':' + PORT + ' (press OK on the TV prompt)…');
client.connect(PORT, host, function (err) {
  if (err) { die('connect failed', err); }
  console.log('✔ connected');

  client.getWebapps(function (err, webapps) {
    if (err) { die('could not get webapps actor', err); }

    if (flag('--list')) {
      return webapps.getInstalledApps(function (err, apps) {
        if (err) { die('getAll failed', err); }
        apps.forEach(function (a) {
          console.log((a.manifest && a.manifest.name || '?') + '\t' + a.manifestURL);
        });
        process.exit(0);
      });
    }

    var uninstallId = flagValue('--uninstall');
    if (uninstallId) {
      return webapps.uninstall('app://' + uninstallId + '/manifest.webapp', function (err) {
        if (err) { die('uninstall failed', err); }
        console.log('✔ uninstalled ' + uninstallId);
        process.exit(0);
      });
    }

    var dir = path.resolve(args[1] || '.');
    // Stable id per folder, so re-deploying replaces the previous install.
    var appId = path.basename(dir).toLowerCase().replace(/[^a-z0-9-]/g, '-') + '.dev';
    var manifestURL = manifestURLFor(dir, appId);
    var zip = zipApp(dir);

    console.log('→ uploading ' + path.basename(dir) + ' (' + fs.statSync(zip).size + ' bytes) as ' + appId + '…');
    webapps.installPackaged(zip, appId, function (err) {
      if (err) { die('install failed (certified app or disallowed permission?)', err); }
      console.log('✔ installed ' + manifestURL);

      // Close a running copy first so the new version is what launches.
      webapps.close(manifestURL, function () {
        webapps.launch(manifestURL, function (err) {
          if (err) { die('launch failed', err); }
          console.log('✔ launched');

          if (!flag('--logs') && !flagValue('--eval')) { process.exit(0); }
          // Give the app a moment to start before attaching to it.
          setTimeout(attach.bind(null, webapps, manifestURL), 1500);
        });
      });
    });
  });
});

function attach(webapps, manifestURL) {
  webapps.getApp(manifestURL, function (err, app) {
    if (err) { die('could not attach to app', err); }
    var con = app.Console;

    var expr = flagValue('--eval');
    if (expr) {
      con.evaluateJS(expr, function (err, resp) {
        if (err) { die('eval failed', err); }
        console.log(resp.exception ? '✘ ' + fmt(resp.exception) : '= ' + fmt(resp.result));
        if (!flag('--logs')) { process.exit(0); }
      });
    }

    if (flag('--logs')) {
      con.on('console-api-call', function (m) {
        console.log('[' + m.level + '] ' + (m.arguments || []).map(fmt).join(' '));
      });
      con.on('page-error', function (e) {
        console.log('[' + (e.warning ? 'warn' : 'error') + '] ' + e.errorMessage +
          '  (' + e.sourceName + ':' + e.lineNumber + ')');
      });
      con.startListening(function (err) {
        if (err) { die('startListeners failed', err); }
        console.log('… streaming app console, Ctrl+C to stop');
      });
    }
  });
}
