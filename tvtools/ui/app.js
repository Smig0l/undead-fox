import { RDP, gripText } from './rdp.js';
import { domHelperSource, interceptorSource, hostNavigate, hostSetup, hostShot } from './page.js';

const $ = (s) => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const rdp = new RDP();
const S = {
  root: null, webapps: null, device: null,
  target: null, targetName: '', console: null, thread: null,
  frame: null, framing: false, // capturable launch: { hostId, grip } while attached inside the host's frame
  paused: null, internalPause: 0, frames: [], selFrame: null,
  sources: new Map(), curSource: null, bps: [],
  net: new Map(),
  rules: JSON.parse(localStorage.getItem('tvtools.rules') || '[]'),
};

/* ================= shell: tabs, connect, status ================= */

document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showPanel(b.dataset.panel)));
function showPanel(name) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.panel === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + name));
  if (name === 'elements' && S.target && !$('#dom-tree').firstChild) refreshTree();
}

$('#host').value = localStorage.getItem('tvtools.host') || '';
$('#port').value = localStorage.getItem('tvtools.port') || '52222';
$('#connect').addEventListener('click', async () => {
  if (rdp.connected) { rdp.disconnect(); return; }
  const host = $('#host').value.trim();
  if (!host) { $('#host').focus(); return; }
  localStorage.setItem('tvtools.host', host);
  localStorage.setItem('tvtools.port', $('#port').value);
  setStatus('connecting… accept the prompt on the TV', 'warn');
  try { await rdp.connect(host, Number($('#port').value)); } catch (e) { setStatus(e.message, 'bad'); }
});

function setStatus(text, cls = '') {
  const s = $('#status');
  s.textContent = text;
  s.className = 'pill ' + cls;
}

rdp.addEventListener('status', (e) => {
  const m = e.detail;
  if (m.state === 'connected') {
    setStatus('waiting for TV… (press OK on the TV)', 'warn');
    $('#connect').textContent = 'Disconnect';
  } else {
    if (m.state === 'error') setStatus('error: ' + m.error, 'bad');
    else setStatus('disconnected');
    $('#connect').textContent = 'Connect';
    resetTarget();
    S.root = S.webapps = S.device = null;
  }
});

rdp.addEventListener('event', (e) => route(e.detail));

function route(p) {
  if (p.from === 'root' && p.applicationType) return onGreeting(p);
  if (S.console && p.from === S.console) {
    if (p.type === 'consoleAPICall') return logConsoleAPI(p.message);
    if (p.type === 'pageError') return logPageError(p.pageError);
    if (p.type === 'logMessage') return logLine('info', p.message);
    if (p.type === 'networkEvent') return netAdd(p.eventActor);
  }
  if (p.type === 'networkEventUpdate' && S.net.has(p.from)) return netUpdate(p);
  if (S.thread && p.from === S.thread) {
    if (p.type === 'paused') return onPaused(p);
    if (p.type === 'resumed') return onResumed();
    if (p.type === 'newSource') return addSource(p.source);
  }
  if (S.target && p.from === S.target.actor) {
    if (p.type === 'tabNavigated') return onNavigated(p);
    if (p.type === 'tabDetached') { logLine('warn', 'target detached (app closed?)'); return resetTarget(); }
  }
  if (S.webapps && p.from === S.webapps && /^app(Open|Close|Install|Uninstall)$/.test(p.type)) {
    if (p.type === 'appClose' && S.target && p.manifestURL === S.target._manifestURL) {
      logLine('warn', 'attached app was closed');
      resetTarget();
    }
    return refreshApps();
  }
}

async function onGreeting(greet) {
  setStatus('connected · ' + (greet.applicationType || 'runtime'), 'ok');
  try {
    S.root = await rdp.request('root', 'listTabs');
  } catch (e) { setStatus('listTabs failed: ' + e.message, 'bad'); return; }
  S.webapps = S.root.webappsActor || null;
  S.device = S.root.deviceActor || null;
  renderTabsList(S.root.tabs || []);
  loadDevice();
  if (S.webapps) {
    rdp.request(S.webapps, 'watchApps').catch(() => {});
    refreshApps();
  }
}

/* ================= Apps panel ================= */

async function loadDevice() {
  const dl = $('#device');
  dl.textContent = '';
  if (!S.device) { dl.append(h('dd', { class: 'dim' }, 'no device actor')); return; }
  try {
    const r = await rdp.request(S.device, 'getDescription');
    const d = r.value || r;
    for (const [k, v] of Object.entries(d)) {
      if (k === 'from') continue;
      dl.append(h('dt', {}, k), h('dd', {}, typeof v === 'object' ? JSON.stringify(v) : String(v)));
    }
  } catch (e) { dl.append(h('dd', { class: 'dim' }, e.message)); }
}

async function refreshApps() {
  const tb = $('#apps tbody');
  if (!S.webapps) { tb.innerHTML = '<tr><td colspan=4 class=dim>this runtime has no webapps actor</td></tr>'; return; }
  try {
    const [all, running] = await Promise.all([
      rdp.request(S.webapps, 'getAll'),
      rdp.request(S.webapps, 'listRunningApps'),
    ]);
    const run = new Set(running.apps || []);
    const apps = (all.apps || []).slice().sort((a, b) =>
      (run.has(b.manifestURL) - run.has(a.manifestURL)) || String(a.name || '').localeCompare(b.name || ''));
    tb.textContent = '';
    for (const a of apps) {
      const name = a.name || (a.manifest && a.manifest.name) || a.manifestURL;
      const isRunning = run.has(a.manifestURL);
      tb.append(h('tr', { class: S.target && S.target._manifestURL === a.manifestURL ? 'sel' : '' },
        h('td', {}, isRunning ? '● ' : '', name),
        h('td', { class: 'dim' }, a.manifest && a.manifest.type || ''),
        h('td', { class: 'url dim' }, a.manifestURL),
        h('td', {},
          isRunning
            ? [h('button', { class: 'small', onclick: () => attachApp(a.manifestURL, name) }, 'attach'), ' ',
               captureButton(a, name), ' ',
               h('button', { class: 'small', onclick: () => rdp.request(S.webapps, 'close', { manifestURL: a.manifestURL }).then(refreshApps) }, 'close')]
            : [h('button', { class: 'small', onclick: () => launchAndAttach(a.manifestURL, name) }, 'launch'), ' ',
               captureButton(a, name)],
          ' ',
          a.removable !== false ? h('button', { class: 'small', onclick: () => uninstall(a.manifestURL, name) }, 'uninstall') : null)));
    }
  } catch (e) {
    tb.innerHTML = '';
    tb.append(h('tr', {}, h('td', { colspan: 4, class: 'st-err' }, e.message)));
  }
}
$('#refresh-apps').addEventListener('click', refreshApps);

async function uninstall(manifestURL, name) {
  if (!confirm('Uninstall ' + name + ' from the TV?')) return;
  try { await rdp.request(S.webapps, 'uninstall', { manifestURL }); } catch (e) { alert(e.message + explainRefusal(e.message)); }
  refreshApps();
}

function renderTabsList(tabs) {
  const tb = $('#tabs-list tbody');
  tb.textContent = '';
  if (!tabs.length) { tb.append(h('tr', {}, h('td', { colspan: 3, class: 'dim' }, 'none (normal on a TV: use Apps)'))); return; }
  for (const t of tabs) {
    tb.append(h('tr', {},
      h('td', {}, t.title || ''), h('td', { class: 'url dim' }, t.url || ''),
      h('td', {}, h('button', { class: 'small', onclick: () => attachTarget(t, t.title || t.url) }, 'attach'))));
  }
}

// The TV's debugger refuses some things with errors that don't say why
// (getAppActor even answers 'appNotFound' for an app that is running). These
// are the refusals the VIERA firmware's webapps actor can give; see docs/firmware.md.
function explainRefusal(msg) {
  if (/appNotFound/.test(msg)) {
    return ' — the TV only lets the debugger reach apps you installed yourself. Built-in apps ' +
      '(YouTube, Netflix, Apps Market, the system app…) are hidden from it. If this is your app, it may still be starting.';
  }
  if (/Certified app is forbidden/i.test(msg)) {
    return ' — the TV refuses to install certified apps. Use "type": "privileged" or leave type out.';
  }
  if (/permissions is forbidden/i.test(msg)) {
    return ' — the TV refuses apps that ask for embed-apps, engineering-mode, embed-widgets or pana-ext. ' +
      'Remove those from the manifest.';
  }
  if (/\bforbidden\b/.test(msg)) {
    return ' — the TV only lets the debugger manage apps you installed yourself.';
  }
  return '';
}

// "capturable" (re)starts the app inside a full-screen mozbrowser frame, which the Screenshot tab
// can capture. Only apps with the `browser` permission can host one.
function captureButton(a, name) {
  const perms = a.manifest && a.manifest.permissions;
  const ok = !a.manifest || !!(perms && perms.browser);
  return h('button', {
    class: 'small', disabled: !ok,
    title: ok ? 'Restart the app inside a frame that the Screenshot tab can capture'
      : 'Needs "browser" in the manifest\'s permissions',
    onclick: () => launchCapturable(a.manifestURL, name),
  }, 'capturable');
}

async function launchCapturable(manifestURL, name) {
  if (S.target && S.target._manifestURL === manifestURL) await detachTarget();
  try {
    const { apps = [] } = await rdp.request(S.webapps, 'listRunningApps');
    if (apps.includes(manifestURL)) {
      await rdp.request(S.webapps, 'close', { manifestURL });
      await new Promise((res) => setTimeout(res, 1500));
    }
  } catch (e) { alert('restart failed: ' + e.message + explainRefusal(e.message)); return; }
  await launchAndAttach(manifestURL, name, true);
}

async function launchAndAttach(manifestURL, name, capturable = false) {
  try { await rdp.request(S.webapps, 'launch', { manifestURL }); } catch (e) { alert('launch failed: ' + e.message + explainRefusal(e.message)); return; }
  await attachApp(manifestURL, name, 10, capturable);
}

async function attachApp(manifestURL, name, retries = 0, capturable = false) {
  for (let i = 0; ; i++) {
    try {
      const r = await rdp.request(S.webapps, 'getAppActor', { manifestURL });
      const form = r.actor;
      form._manifestURL = manifestURL;
      await attachTarget(form, name, capturable);
      refreshApps();
      return;
    } catch (e) {
      if (i >= retries) { alert('attach failed: ' + e.message + explainRefusal(e.message)); return; }
      await new Promise((res) => setTimeout(res, 700));
    }
  }
}

// Install: zip on the relay, then push through the webapps actor in chunks
// (the same uploadPackage/chunk/done/install sequence WebIDE used).
$('#install-dir').value = localStorage.getItem('tvtools.installDir') || '';
$('#install').addEventListener('click', async () => {
  const st = $('#install-status');
  const dir = $('#install-dir').value.trim();
  if (!S.webapps) { st.textContent = 'not connected to a Firefox OS runtime'; return; }
  localStorage.setItem('tvtools.installDir', dir);
  try {
    st.textContent = 'zipping…';
    const z = await (await fetch('/api/zip?dir=' + encodeURIComponent(dir))).json();
    if (z.error) throw new Error(z.error);
    const bin = atob(z.base64);
    const up = await rdp.request(S.webapps, 'uploadPackage');
    const CHUNK = 20480;
    for (let i = 0; i < bin.length; i += CHUNK) {
      st.textContent = `uploading ${Math.min(100, Math.round((i / bin.length) * 100))}% of ${z.size} bytes…`;
      await rdp.request(up.actor, 'chunk', { chunk: bin.slice(i, i + CHUNK) });
    }
    await rdp.request(up.actor, 'done');
    const appId = z.dir.split('/').pop().toLowerCase().replace(/[^a-z0-9-]/g, '-') + '.dev';
    st.textContent = 'installing ' + appId + '…';
    const res = await rdp.request(S.webapps, 'install', { appId, upload: up.actor });
    rdp.request(up.actor, 'remove').catch(() => {});
    const manifestURL = 'app://' + (res.appId || appId) + '/manifest.webapp';
    if (S.target && S.target._manifestURL === manifestURL) await detachTarget();
    await rdp.request(S.webapps, 'close', { manifestURL }).catch(() => {});
    st.textContent = 'installed ' + manifestURL + '. Launching…';
    await launchAndAttach(manifestURL, appId);
    st.textContent = '✔ installed and attached: ' + manifestURL;
  } catch (e) {
    st.textContent = '✘ ' + e.message + (explainRefusal(e.message) ||
      (/denied|certified|permission/i.test(e.message) ? ' (certified app or disallowed permission?)' : ''));
  }
});

/* ================= target attach / detach ================= */

async function waitFor(what, test, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    try { if (await test()) return; } catch { /* page is between documents */ }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error('timed out waiting for ' + what);
}

// Put the attached app inside a mozbrowser frame (or adopt the frame from an earlier attach), then
// point the tab actor at it so every panel works on the app and not on the host page.
async function enterFrame(form, create) {
  const hosted = () => evalStr('!!window.__tvtHost');
  if (!(await hosted())) {
    if (!create) return;
    await waitFor('the app to load', () => evalStr('document.readyState === "complete" && location.href !== "about:blank"'));
    const url = await evalStr(`(${hostNavigate})()`);
    await waitFor('the host page', () => evalStr('location.protocol === "blob:" && document.readyState === "complete"'));
    if (!(await evalStr(`(${hostSetup})(${JSON.stringify(url)})`))) {
      await evalStr(`location.href = ${JSON.stringify(url)}; 1`);
      throw new Error('the TV gave the frame no getScreenshot(). Does the manifest ask for the "browser" permission?');
    }
    await waitFor('the app to load in its frame', () => evalStr('window.__tvtHost.loaded'));
  }
  const r = await rdp.request(S.console, 'evaluateJS', { text: 'window.__tvtHost.frame' });
  // Listed depth first: the host, then the app's frame, then any frames of the app's own.
  // Once switched, listFrames no longer shows the host, so keep its id for the way back.
  const { frames = [] } = await rdp.request(form.actor, 'listFrames');
  const i = frames.findIndex((f) => /^blob:/.test(f.url));
  if (i < 0 || !frames[i + 1] || !r.result || !r.result.actor) throw new Error('the TV does not list the app\'s frame');
  await rdp.request(form.actor, 'switchToFrame', { windowId: frames[i + 1].id });
  S.frame = { hostId: frames[i].id, grip: r.result.actor };
  await waitFor('devtools to enter the frame', () => evalStr('!window.__tvtHost'));
}

async function attachTarget(form, name, capturable = false) {
  await detachTarget();
  S.target = form;
  S.targetName = name;
  S.console = form.consoleActor;
  $('#target').textContent = 'attaching ' + name + '…';
  try {
    const r = await rdp.request(form.actor, 'attach');
    S.thread = r.threadActor || null;
  } catch (e) {
    logLine('warn', 'tab attach failed (' + e.message + '): debugger disabled');
  }

  if (S.console) {
    S.framing = true;
    try { await enterFrame(form, capturable); } catch (e) { logLine('warn', 'capturable launch failed: ' + e.message); if (capturable) alert('capturable launch failed: ' + e.message); }
    S.framing = false;
    if (S.target !== form) return; // app closed meanwhile
    await rdp.request(S.console, 'startListeners', { listeners: ['PageError', 'ConsoleAPI', 'NetworkActivity'] })
      .catch((e) => logLine('warn', 'startListeners: ' + e.message));
    setBodyCapture();
    try {
      const c = await rdp.request(S.console, 'getCachedMessages', { messageTypes: ['PageError', 'ConsoleAPI'] });
      for (const m of c.messages || []) {
        if (m._type === 'PageError') logPageError(m);
        else logConsoleAPI(m);
      }
    } catch { /* ignore */ }
  }

  $('#target').textContent = name + (S.frame ? ' (capturable)' : '');
  $('#target').className = 'pill ok';
  $('#reload').disabled = false;
  logLine('info', '— attached to ' + name + ' —');

  await injectPage();
  if (S.thread) await threadAttach();
  $('#dom-tree').textContent = '';
  if ($('#panel-elements').classList.contains('active')) refreshTree();
}

async function detachTarget() {
  if (!S.target) return;
  const t = S.target, c = S.console, th = S.thread, fr = S.frame;
  resetTarget();
  if (th) await rdp.request(th, 'detach').catch(() => {});
  if (c) await rdp.request(c, 'stopListeners', { listeners: ['PageError', 'ConsoleAPI', 'NetworkActivity'] }).catch(() => {});
  if (fr) await rdp.request(t.actor, 'switchToFrame', { windowId: fr.hostId }).catch(() => {});
  await rdp.request(t.actor, 'detach').catch(() => {});
}

function resetTarget() {
  S.target = S.console = S.thread = S.frame = null;
  S.framing = false;
  S.paused = null; S.frames = []; S.selFrame = null;
  S.sources.clear(); S.curSource = null; S.bps = [];
  $('#target').textContent = 'no target';
  $('#target').className = 'pill dim';
  $('#reload').disabled = true;
  renderSources(); renderBps(); setPausedUI(false);
  $('#dbg-code').textContent = '';
  $('#dom-tree').textContent = '';
  $('#dom-side').textContent = '';
}

$('#reload').addEventListener('click', () => {
  // Reloading the tab would reload the host page, so reload the framed app itself.
  if (S.frame) evalStr('location.reload()').catch((e) => alert(e.message));
  else if (S.target) rdp.request(S.target.actor, 'reload').catch((e) => evalStr('location.reload()').catch(() => alert(e.message)));
});

async function onNavigated(p) {
  if (S.framing || p.isFrameSwitching) return;
  if (p.state === 'start') {
    logLine('info', '— navigating to ' + p.url + ' —');
    S.sources.clear(); renderSources();
    return;
  }
  if (p.state === 'stop') {
    await injectPage();
    $('#dom-tree').textContent = '';
    if ($('#panel-elements').classList.contains('active')) refreshTree();
    if (S.thread) loadSources();
  }
}

// Evaluate JS in the app and return the result as a plain string.
async function evalStr(code, frameActor) { return evalOn(S.console, code, frameActor); }

// Same, but on any console actor (used to reach the system app or the chrome process).
async function evalOn(consoleActor, code, frameActor, extra = {}) {
  const r = await rdp.request(consoleActor, 'evaluateJS', { text: code, ...(frameActor ? { frameActor } : {}), ...extra });
  if (r.exception !== undefined && r.exception !== null) {
    const ex = await rdp.fullString(r.exception);
    throw new Error(typeof ex === 'object' ? (r.exceptionMessage || gripText(ex)) : String(ex));
  }
  return rdp.fullString(r.result);
}

async function injectPage() {
  if (!S.console) return;
  try { await evalStr(domHelperSource()); } catch (e) { logLine('warn', 'DOM helper inject failed: ' + e.message); }
  if (S.rules.length) {
    try { await evalStr(interceptorSource(S.rules)); } catch (e) { logLine('warn', 'rules inject failed: ' + e.message); }
  }
}

/* ================= Console ================= */

const out = $('#console-out');
function append(el) {
  const stick = out.scrollTop + out.clientHeight >= out.scrollHeight - 30;
  out.append(el);
  while (out.childNodes.length > 3000) out.firstChild.remove();
  if (stick) out.scrollTop = out.scrollHeight;
}
function logLine(cls, ...parts) { append(h('div', { class: cls }, ...parts)); }

function logConsoleAPI(m) {
  if (!$('#console-logs').checked) return;
  const lvl = m.level === 'warn' ? 'warn' : m.level === 'error' || m.level === 'exception' ? 'error' : m.level === 'info' ? 'info' : '';
  const src = m.filename ? h('span', { class: 'src' }, short(m.filename) + ':' + m.lineNumber) : null;
  const args = (m.arguments || []).flatMap((a, i) => [i ? ' ' : '', renderGrip(a, true)]);
  logLine(lvl, src, ...args);
}

function logPageError(e) {
  if (!$('#console-errors').checked) return;
  const warn = e.warning || (e.flags & 1);
  logLine(warn ? 'warn' : 'error',
    h('span', { class: 'src' }, short(e.sourceName || '') + ':' + (e.lineNumber || '')),
    String(e.errorMessage && e.errorMessage.type === 'longString' ? e.errorMessage.initial : e.errorMessage));
}

function short(url) { return String(url).split('/').slice(-1)[0] || url; }

// Expandable view of a value grip.
function renderGrip(g, bareStrings = false) {
  if (g === null || typeof g !== 'object') {
    if (typeof g === 'string') return bareStrings ? g : JSON.stringify(g);
    return h('span', { class: 'k' }, String(g));
  }
  if (g.type === 'longString') {
    const s = h('span', { class: 'obj', title: 'click to load full string' }, JSON.stringify(g.initial) + '…(' + g.length + ')');
    s.onclick = async () => { s.textContent = JSON.stringify(await rdp.fullString(g)); s.className = ''; };
    return s;
  }
  if (g.type !== 'object' || !g.actor) return h('span', { class: 'k' }, gripText(g));

  const wrap = h('span');
  const head = h('span', { class: 'obj' }, '▸ ' + gripText(g));
  let body = null;
  head.onclick = async () => {
    if (body) { body.remove(); body = null; head.textContent = '▸ ' + gripText(g); return; }
    head.textContent = '▾ ' + gripText(g);
    body = h('div', { class: 'obj-body' }, '…');
    wrap.append(body);
    try {
      const r = await rdp.request(g.actor, 'prototypeAndProperties');
      body.textContent = '';
      const props = Object.entries(r.ownProperties || {});
      for (const [k, d] of props.slice(0, 500)) {
        body.append(h('div', {}, h('span', { class: 'k' }, k), ': ',
          'value' in d ? renderGrip(d.value) : h('span', { class: 'dim' }, '(getter/setter)')));
      }
      for (const [k, d] of Object.entries(r.safeGetterValues || {})) {
        body.append(h('div', {}, h('span', { class: 'k' }, k), ': ', renderGrip(d.getterValue)));
      }
      if (r.prototype && r.prototype.type === 'object') body.append(h('div', {}, h('span', { class: 'dim' }, '__proto__'), ': ', renderGrip(r.prototype)));
      if (!body.childNodes.length) body.append(h('span', { class: 'dim' }, '(no own properties)'));
    } catch (e) { body.textContent = e.message; }
  };
  wrap.append(head);
  return wrap;
}

const hist = JSON.parse(localStorage.getItem('tvtools.hist') || '[]');
let histPos = hist.length;
const cin = $('#console-in');
cin.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const text = cin.value.trim();
    if (!text) return;
    cin.value = '';
    hist.push(text); if (hist.length > 200) hist.shift();
    localStorage.setItem('tvtools.hist', JSON.stringify(hist));
    histPos = hist.length;
    logLine('input', '» ' + text);
    if (!S.console) { logLine('error', 'not attached to an app'); return; }
    try {
      const frameActor = S.paused && S.selFrame ? S.selFrame.actor : undefined;
      const r = await rdp.request(S.console, 'evaluateJS', frameActor ? { text, frameActor } : { text });
      if (r.exception !== undefined && r.exception !== null) logLine('error', '✘ ', r.exceptionMessage || renderGrip(r.exception));
      else logLine('result', '← ', renderGrip(r.result));
    } catch (err) { logLine('error', err.message); }
  } else if (e.key === 'ArrowUp' && !cin.value.includes('\n') && histPos > 0) {
    e.preventDefault(); cin.value = hist[--histPos];
  } else if (e.key === 'ArrowDown' && !cin.value.includes('\n')) {
    e.preventDefault(); histPos = Math.min(hist.length, histPos + 1); cin.value = hist[histPos] || '';
  }
});
$('#console-clear').addEventListener('click', () => { out.textContent = ''; });

/* ================= Elements ================= */

const T = (call) => evalStr('window.__tvt ? __tvt.' + call + ' : "__nohelper"').then(async (s) => {
  if (s === '__nohelper') { await evalStr(domHelperSource()); return evalStr('__tvt.' + call); }
  return s;
});
let selNode = null;

async function refreshTree() {
  const tree = $('#dom-tree');
  if (!S.console) { tree.textContent = 'attach to an app first'; return; }
  tree.textContent = 'loading…';
  try {
    const root = JSON.parse(await T('tree(null, 3)'));
    tree.textContent = '';
    tree.append(renderNode(root, 2));
  } catch (e) { tree.textContent = e.message; }
}

function renderNode(n, openDepth) {
  if (n.t === 3) return h('div', { class: 'node', dataset: { id: n.id } }, h('div', { class: 'line' }, h('span', { class: 'tw' }), h('span', { class: 'tx' }, '"' + n.text + '"')));
  if (n.t === 8) return h('div', { class: 'node', dataset: { id: n.id } }, h('div', { class: 'line' }, h('span', { class: 'tw' }), h('span', { class: 'cm' }, '<!--' + n.text + '-->')));
  const el = h('div', { class: 'node', dataset: { id: n.id } });
  const tw = h('span', { class: 'tw' }, n.n ? '▸' : '');
  const open = h('span', {}, h('span', { class: 'tag' }, '<' + n.name),
    ...n.attrs.map(([k, v]) => [' ', h('span', { class: 'an' }, k), '="', h('span', { class: 'av' }, v.length > 120 ? v.slice(0, 120) + '…' : v), '"']).flat(),
    h('span', { class: 'tag' }, '>'));
  const line = h('div', { class: 'line' }, tw, open, n.n ? h('span', { class: 'dim ellip' }, '…') : null, h('span', { class: 'tag' }, '</' + n.name + '>'));
  const kids = h('div', { class: 'kids', hidden: true });
  el.append(line, kids);
  el._n = n;
  el._loaded = false;

  const expand = async (force) => {
    if (!n.n) return;
    const isOpen = !kids.hidden;
    if (isOpen && !force) { kids.hidden = true; tw.textContent = '▸'; line.querySelector('.ellip') && (line.querySelector('.ellip').hidden = false); return; }
    if (!el._loaded) {
      const data = n.kids ? n : JSON.parse(await T(`tree(${n.id}, 1)`));
      kids.textContent = '';
      for (const c of data.kids || []) kids.append(renderNode(c, openDepth - 1));
      el._loaded = true;
    }
    kids.hidden = false; tw.textContent = '▾';
    const ell = line.querySelector('.ellip'); if (ell) ell.hidden = true;
  };
  el._expand = expand;
  tw.onclick = (e) => { e.stopPropagation(); expand(); };
  line.onclick = () => selectNode(el);
  line.ondblclick = () => expand();
  line.onmouseenter = () => { if ($('#dom-hover').checked) T(`highlight(${n.id})`).catch(() => {}); };
  if (openDepth > 0 && n.kids) expand(true);
  return el;
}
$('#dom-tree').addEventListener('mouseleave', () => { if (S.console && $('#dom-hover').checked) T('unhighlight()').catch(() => {}); });

async function selectNode(el) {
  document.querySelectorAll('#dom-tree .node.sel').forEach((x) => x.classList.remove('sel'));
  el.classList.add('sel');
  selNode = el;
  const n = el._n;
  T(`reveal(${n.id})`).catch(() => {});
  const side = $('#dom-side');
  side.textContent = 'loading…';
  let st;
  try { st = JSON.parse(await T(`styles(${n.id})`)); } catch (e) { side.textContent = e.message; return; }
  side.textContent = '';

  side.append(h('h4', {}, 'Attributes'));
  const at = h('table', { class: 'grid' });
  for (const [k, v] of n.attrs) {
    const inp = h('input', { value: v });
    inp.onchange = async () => { await T(`setAttr(${n.id}, ${JSON.stringify(k)}, ${JSON.stringify(inp.value)})`); n.attrs.find((a) => a[0] === k)[1] = inp.value; };
    at.append(h('tr', {}, h('td', { class: 'an' }, k), h('td', {}, inp),
      h('td', {}, h('button', { class: 'small', onclick: async () => { await T(`removeAttr(${n.id}, ${JSON.stringify(k)})`); n.attrs = n.attrs.filter((a) => a[0] !== k); selectNode(el); } }, '×'))));
  }
  const newK = h('input', { placeholder: 'name' }), newV = h('input', { placeholder: 'value' });
  at.append(h('tr', {}, h('td', {}, newK), h('td', {}, newV), h('td', {}, h('button', {
    class: 'small', onclick: async () => {
      if (!newK.value) return;
      await T(`setAttr(${n.id}, ${JSON.stringify(newK.value)}, ${JSON.stringify(newV.value)})`);
      n.attrs.push([newK.value, newV.value]); selectNode(el);
    },
  }, '+'))));
  side.append(at);

  side.append(h('h4', {}, 'Inline style'));
  const style = h('textarea', { rows: 3, style: 'width:100%' });
  style.value = st.inline;
  style.onchange = () => T(`setAttr(${n.id}, "style", ${JSON.stringify(style.value)})`);
  side.append(style);

  side.append(h('h4', {}, 'Box'),
    h('div', { class: 'mono' }, `${Math.round(st.rect.w)} × ${Math.round(st.rect.h)} at (${Math.round(st.rect.x)}, ${Math.round(st.rect.y)})`, st.focused ? '  · has focus' : ''));

  side.append(h('div', { class: 'toolbar', style: 'margin-top:8px' },
    h('button', { class: 'small', onclick: () => T(`focus(${n.id})`) }, 'focus()'),
    h('button', { class: 'small', onclick: () => T(`scrollTo(${n.id})`) }, 'scroll into view'),
    h('button', { class: 'small', onclick: async () => { await T(`remove(${n.id})`); el.remove(); side.textContent = ''; } }, 'delete node'),
    h('span', { class: 'dim' }, 'console: $el')));

  side.append(h('h4', {}, 'Computed'));
  const ct = h('table', { class: 'grid' });
  for (const [k, v] of Object.entries(st.computed)) ct.append(h('tr', {}, h('td', { class: 'an' }, k), h('td', {}, v)));
  side.append(ct);
}

$('#dom-refresh').addEventListener('click', refreshTree);
$('#dom-focused').addEventListener('click', async () => {
  if (!S.console) return;
  if (!$('#dom-tree .node')) await refreshTree();
  const chain = JSON.parse(await T('focused()'));
  let el = null;
  for (let i = 0; i < chain.length; i++) {
    const found = document.querySelector(`#dom-tree .node[data-id="${chain[i]}"]`);
    if (!found) break;
    el = found;
    if (i < chain.length - 1) await el._expand(true);
  }
  if (el) { selectNode(el); el.scrollIntoView({ block: 'center' }); T(`highlight(${chain[chain.length - 1]})`); }
});

/* ================= Network ================= */

function setBodyCapture() {
  if (!S.console) return;
  rdp.request(S.console, 'setPreferences', { preferences: { 'NetworkMonitor.saveRequestAndResponseBodies': $('#net-bodies').checked } }).catch(() => {});
}
$('#net-bodies').addEventListener('change', setBodyCapture);

function netAdd(ev) {
  const row = h('tr', {},
    h('td', {}, ev.method), h('td', { class: 'st' }, '…'), h('td', { class: 'url' }, ev.url),
    h('td', { class: 'dim mime' }, ev.isXHR ? 'xhr' : ''), h('td', { class: 'dim size' }), h('td', { class: 'dim time' }));
  const entry = { ev, row, status: null };
  S.net.set(ev.actor, entry);
  row.onclick = () => netDetail(entry);
  applyNetFilter(row);
  $('#net tbody').append(row);
}

function netUpdate(p) {
  const e = S.net.get(p.from);
  const r = e.row;
  if (p.updateType === 'responseStart' && p.response) {
    e.status = p.response.status;
    const st = r.querySelector('.st');
    st.textContent = p.response.status;
    st.className = 'st ' + (p.response.status >= 400 ? 'st-err' : p.response.status >= 300 ? 'st-warn' : 'st-ok');
  } else if (p.updateType === 'responseContent') {
    r.querySelector('.mime').textContent = (p.mimeType || '').split(';')[0];
    r.querySelector('.size').textContent = fmtSize(p.contentSize);
  } else if (p.updateType === 'eventTimings') {
    r.querySelector('.time').textContent = Math.round(p.totalTime) + ' ms';
  }
}
function fmtSize(n) { return n == null ? '' : n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' kB'; }

function applyNetFilter(row) {
  const f = $('#net-filter').value.toLowerCase();
  row.hidden = !!f && !row.querySelector('.url').textContent.toLowerCase().includes(f);
}
$('#net-filter').addEventListener('input', () => document.querySelectorAll('#net tbody tr').forEach(applyNetFilter));
$('#net-clear').addEventListener('click', () => { S.net.clear(); $('#net tbody').textContent = ''; $('#net-detail').textContent = ''; });

async function netDetail(entry) {
  document.querySelectorAll('#net tr.sel').forEach((r) => r.classList.remove('sel'));
  entry.row.classList.add('sel');
  const d = $('#net-detail');
  d.textContent = '';
  const a = entry.ev.actor;
  const safe = (type) => rdp.request(a, type).catch((e) => ({ error: e.message }));
  const [rq, rs, post, content] = await Promise.all([
    safe('getRequestHeaders'), safe('getResponseHeaders'), safe('getRequestPostData'), safe('getResponseContent'),
  ]);
  d.append(h('h4', {}, 'General'), h('div', { class: 'mono url' }, entry.ev.method + ' ' + entry.ev.url), h('div', {}, 'status: ' + (entry.status ?? '…')));
  const hdrTable = (r) => r.headers
    ? h('table', { class: 'grid' }, ...r.headers.map((x) => h('tr', {}, h('td', { class: 'an' }, x.name), h('td', { class: 'url' }, gripText(x.value)))))
    : h('div', { class: 'dim' }, r.error || '—');
  d.append(h('h4', {}, 'Request headers'), hdrTable(rq), h('h4', {}, 'Response headers'), hdrTable(rs));
  if (post.postData && post.postData.text) {
    d.append(h('h4', {}, 'Request body'), h('pre', { class: 'mono' }, await rdp.fullString(post.postData.text)));
  }
  d.append(h('h4', {}, 'Response body'));
  const c = content.content;
  if (!c || c.text === undefined) { d.append(h('div', { class: 'dim' }, content.error || 'not captured (enable "capture response bodies" before the request)')); return; }
  const text = await rdp.fullString(c.text);
  if (c.encoding === 'base64' && /^image\//.test(c.mimeType)) {
    d.append(h('img', { src: `data:${c.mimeType};base64,${text}`, style: 'max-width:100%' }));
  } else {
    let shown = text;
    if (/json/.test(c.mimeType || '')) { try { shown = JSON.stringify(JSON.parse(text), null, 2); } catch { /* raw */ } }
    d.append(h('pre', { class: 'mono', style: 'white-space:pre-wrap' }, shown.length > 200000 ? shown.slice(0, 200000) + '\n…' : shown));
  }
}

// ---- request rules (block / delay / mock) ----
function saveRules() { localStorage.setItem('tvtools.rules', JSON.stringify(S.rules)); }
function renderRules() {
  const tb = $('#rules tbody');
  tb.textContent = '';
  S.rules.forEach((r, i) => {
    const bind = (el, key, prop = 'value') => { el[prop] = r[key] ?? ''; el.onchange = () => { r[key] = el[prop]; saveRules(); }; return el; };
    const action = bind(h('select', {}, ...['mock', 'block', 'delay'].map((a) => h('option', { value: a }, a))), 'action');
    tb.append(h('tr', {},
      h('td', {}, bind(h('input', { type: 'checkbox' }), 'enabled', 'checked')),
      h('td', {}, bind(h('input', { size: 4 }), 'method')),
      h('td', {}, bind(h('input', {}), 'pattern')),
      h('td', {}, action),
      h('td', {}, bind(h('input', { size: 3 }), 'status')),
      h('td', {}, bind(h('input', { size: 5 }), 'delay')),
      h('td', {}, bind(h('input', { size: 14 }), 'contentType')),
      h('td', {}, bind(h('textarea', { rows: 1, cols: 30 }), 'body')),
      h('td', {}, h('button', { class: 'small', onclick: () => { S.rules.splice(i, 1); saveRules(); renderRules(); } }, '×'))));
  });
}
$('#rule-add').addEventListener('click', () => {
  S.rules.push({ enabled: true, method: '*', pattern: '/api/', action: 'mock', status: '200', delay: '0', contentType: 'application/json', body: '{"mocked": true}' });
  saveRules(); renderRules();
});
$('#rules-apply').addEventListener('click', async () => {
  if (!S.console) { alert('attach to an app first'); return; }
  try { logLine('info', '[tvtools] ' + await evalStr(interceptorSource(S.rules))); } catch (e) { alert(e.message); }
});
renderRules();

/* ================= Debugger ================= */

async function threadAttach() {
  S.internalPause++;
  try {
    await rdp.request(S.thread, 'attach', { options: { useSourceMaps: false } });
    await loadSources();
  } catch (e) {
    logLine('warn', 'thread attach failed: ' + e.message);
  } finally {
    await resume(null, true);
  }
}

async function loadSources() {
  try {
    const r = await rdp.request(S.thread, 'sources');
    for (const s of r.sources || []) addSource(s);
  } catch (e) { logLine('warn', 'sources: ' + e.message); }
}

function addSource(src) {
  if (!src || !src.url) return;
  S.sources.set(src.url, src);
  renderSources();
}

function renderSources() {
  const ul = $('#dbg-sources');
  ul.textContent = '';
  [...S.sources.values()].sort((a, b) => a.url.localeCompare(b.url)).forEach((s) => {
    ul.append(h('li', { class: S.curSource && S.curSource.url === s.url ? 'sel' : '', title: s.url, onclick: () => showSource(s) }, s.url.replace(/^app:\/\/[^/]+/, '')));
  });
}

const sourceText = new Map();
async function showSource(src, line) {
  S.curSource = src;
  renderSources();
  const pre = $('#dbg-code');
  if (!sourceText.has(src.actor)) {
    pre.textContent = 'loading…';
    try {
      const r = await rdp.request(src.actor, 'source');
      sourceText.set(src.actor, String(await rdp.fullString(r.source)));
    } catch (e) { pre.textContent = e.message; return; }
  }
  if (S.curSource !== src) return;
  pre.textContent = '';
  const lines = sourceText.get(src.actor).split('\n');
  const frag = document.createDocumentFragment();
  lines.forEach((t, i) => frag.append(h('span', { class: 'ln', dataset: { line: i + 1 } }, t || ' ')));
  pre.append(frag);
  markLines(line);
}

function markLines(scrollLine) {
  const pre = $('#dbg-code');
  if (!S.curSource) return;
  pre.querySelectorAll('.ln.bp, .ln.cur').forEach((el) => el.classList.remove('bp', 'cur'));
  for (const b of S.bps) if (b.url === S.curSource.url) pre.querySelector(`.ln[data-line="${b.line}"]`)?.classList.add('bp');
  const where = S.selFrame && frameWhere(S.selFrame);
  if (where && where.url === S.curSource.url) pre.querySelector(`.ln[data-line="${where.line}"]`)?.classList.add('cur');
  if (scrollLine) pre.querySelector(`.ln[data-line="${scrollLine}"]`)?.scrollIntoView({ block: 'center' });
}

$('#dbg-code').addEventListener('click', (e) => {
  const ln = e.target.closest('.ln');
  if (!ln || e.offsetX > 64 || !S.curSource) return; // clicks on the gutter only
  toggleBp(S.curSource, Number(ln.dataset.line));
});

// Run fn with the thread paused (some Gecko versions refuse breakpoint changes while running).
async function withPaused(fn) {
  if (S.paused) return fn();
  S.internalPause++;
  await rdp.request(S.thread, 'interrupt');
  try { return await fn(); } finally { await resume(null, true); }
}

async function toggleBp(src, line) {
  const existing = S.bps.find((b) => b.url === src.url && b.line === line);
  try {
    if (existing) {
      await rdp.request(existing.actor, 'delete').catch(() => withPaused(() => rdp.request(existing.actor, 'delete')));
      S.bps = S.bps.filter((b) => b !== existing);
    } else {
      const set = async () => {
        try {
          return await rdp.request(src.actor, 'setBreakpoint', { location: { line } }); // Gecko 36+
        } catch (e) {
          if (!/unrecognizedPacketType/.test(e.message)) throw e;
          return rdp.request(S.thread, 'setBreakpoint', { location: { url: src.url, line } }); // older Gecko
        }
      };
      let r;
      try { r = await set(); } catch (e) {
        if (!/wrongState|notPaused|paused/i.test(e.message)) throw e;
        r = await withPaused(set);
      }
      const actual = r.actualLocation ? r.actualLocation.line : line;
      S.bps.push({ url: src.url, line: actual, actor: r.actor, src });
    }
  } catch (e) { alert('breakpoint: ' + e.message); }
  renderBps(); markLines();
}

function renderBps() {
  const ul = $('#dbg-bps');
  ul.textContent = '';
  if (!S.bps.length) ul.append(h('li', { class: 'dim' }, 'click a line number to add'));
  for (const b of S.bps) {
    ul.append(h('li', { onclick: () => showSource(b.src, b.line) }, short(b.url) + ':' + b.line, ' ',
      h('button', { class: 'small', onclick: (e) => { e.stopPropagation(); toggleBp(b.src, b.line); } }, '×')));
  }
}

function frameWhere(f) {
  const w = f.where || {};
  const url = w.url || (w.source && w.source.url) || (f.source && f.source.url) || '';
  return { url, line: w.line, column: w.column };
}

async function onPaused(p) {
  if (S.internalPause > 0 && p.why && (p.why.type === 'interrupted' || p.why.type === 'attached')) {
    S.paused = p; // paused for an internal operation; don't touch the UI
    return;
  }
  S.paused = p;
  setPausedUI(true, p.why ? p.why.type : 'paused');
  showPanel('debugger');
  try {
    const r = await rdp.request(S.thread, 'frames', { start: 0, count: 50 });
    S.frames = r.frames || [];
  } catch (e) { S.frames = p.frame ? [p.frame] : []; }
  renderStack();
  if (S.frames[0]) selectFrame(S.frames[0]);
  if (p.why && p.why.type === 'exception' && p.why.exception) {
    logLine('error', '⏸ paused on exception: ', renderGrip(p.why.exception));
  }
}

function onResumed() {
  if (S.internalPause > 0) return;
  S.paused = null; S.frames = []; S.selFrame = null;
  setPausedUI(false);
  renderStack(); $('#dbg-scopes').textContent = '';
  markLines();
}

function setPausedUI(paused, why = '') {
  for (const id of ['#dbg-resume', '#dbg-over', '#dbg-in', '#dbg-out']) $(id).disabled = !paused;
  $('#dbg-pause').disabled = paused || !S.thread;
  $('#dbg-state').textContent = paused ? 'paused: ' + why : 'running';
  $('#dbg-state').className = 'pill ' + (paused ? 'warn' : 'dim');
  $('#paused-eval-hint').textContent = paused ? 'paused: evaluating in the selected frame' : '';
}

function renderStack() {
  const ul = $('#dbg-stack');
  ul.textContent = '';
  for (const f of S.frames) {
    const w = frameWhere(f);
    const name = (f.callee && (f.callee.name || f.callee.displayName || f.callee.userDisplayName)) || f.type || '(anonymous)';
    ul.append(h('li', { class: f === S.selFrame ? 'sel' : '', onclick: () => selectFrame(f) }, name, h('span', { class: 'dim' }, '  ' + short(w.url) + ':' + w.line)));
  }
}

async function selectFrame(f) {
  S.selFrame = f;
  renderStack();
  const w = frameWhere(f);
  let src = S.sources.get(w.url);
  if (!src && f.where && f.where.source && f.where.source.actor) { src = f.where.source; addSource(src); }
  if (src) await showSource(src, w.line); else markLines();
  renderScopes(f);
}

function renderScopes(f) {
  const box = $('#dbg-scopes');
  box.textContent = '';
  if (f.this) box.append(h('div', {}, h('span', { class: 'k' }, 'this'), ': ', renderGrip(f.this)));
  for (let env = f.environment, depth = 0; env && depth < 20; env = env.parent, depth++) {
    const title = env.type === 'function' ? 'function ' + ((env.function && (env.function.name || env.function.displayName)) || '') : env.type;
    box.append(h('div', { class: 'scope-h' }, title));
    if (env.bindings) {
      for (const a of env.bindings.arguments || []) {
        for (const [k, d] of Object.entries(a)) box.append(h('div', {}, h('span', { class: 'k' }, k), ': ', renderGrip(d.value)));
      }
      for (const [k, d] of Object.entries(env.bindings.variables || {})) {
        box.append(h('div', {}, h('span', { class: 'k' }, k), ': ', 'value' in d ? renderGrip(d.value) : '(uninitialized)'));
      }
    } else if (env.object) {
      box.append(h('div', {}, renderGrip(env.object)));
    }
  }
}

async function resume(limit, internal = false) {
  if (!S.thread) return;
  try {
    await rdp.request(S.thread, 'resume', {
      resumeLimit: limit ? { type: limit } : null,
      pauseOnExceptions: $('#dbg-exc').checked,
      ignoreCaughtExceptions: true,
    });
  } catch (e) {
    if (!internal) logLine('warn', 'resume: ' + e.message);
  } finally {
    if (internal) { S.internalPause = Math.max(0, S.internalPause - 1); S.paused = null; }
  }
}

$('#dbg-resume').addEventListener('click', () => resume(null));
$('#dbg-over').addEventListener('click', () => resume('next'));
$('#dbg-in').addEventListener('click', () => resume('step'));
$('#dbg-out').addEventListener('click', () => resume('finish'));
$('#dbg-pause').addEventListener('click', () => S.thread && rdp.request(S.thread, 'interrupt').catch((e) => alert(e.message)));
$('#dbg-exc').addEventListener('change', () => {
  // takes effect on resume; if running, bounce through a pause to apply it now
  if (S.thread && !S.paused) withPaused(() => null);
});
document.addEventListener('keydown', (e) => {
  if (!S.paused || e.target.matches('input, textarea')) return;
  if (e.key === 'F8') { e.preventDefault(); resume(null); }
  if (e.key === 'F10') { e.preventDefault(); resume('next'); }
  if (e.key === 'F11') { e.preventDefault(); resume(e.shiftKey ? 'finish' : 'step'); }
});
setPausedUI(false);

/* ================= Screenshot ================= */

// The device actor draws the chrome window with DRAWWINDOW_USE_WIDGET_LAYERS. On a TV with an
// asynchronous compositor nothing is read back, so the canvas stays rgba(0,0,0,0) (see issue #2).
// So there are several ways to get a screen, and the Screenshot tab can try each one:
//   frame  : getScreenshot() on the frame a "capturable" launch put the app in. Works on the CX750.
//   device : the deviceActor, as before
//   app    : iframe.getScreenshot() on the active app, evaluated in the system app
//   chrome : drawWindow() without WIDGET_LAYERS, evaluated in a chrome-privileged console

let shotTimer = null;
let shotBusy = false;
let shotPreferred = null; // method that last gave a usable image in auto mode
const shotInfo = (text, cls = 'dim') => { $('#shot-info').textContent = text; $('#shot-info').className = cls; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Binding the host's iframe makes the console evaluate in the host page, so the debugger and the
// other panels stay in the app.
async function shotViaFrame() {
  if (!S.frame) throw new Error('the attached app was not launched with "capturable" (Apps tab)');
  const run = (code) => evalOn(S.console, code, null, { bindObjectActor: S.frame.grip });
  await run(`(${hostShot})()`);
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    const st = await run('window.__tvtHost.shot.state');
    if (st === 'ok') return run('window.__tvtHost.shot.url');
    if (st !== 'pending') throw new Error('getScreenshot: ' + st);
  }
  throw new Error('getScreenshot did not answer within 15 s' + (S.paused ? ' (the app is paused in the debugger)' : ''));
}

async function shotViaDevice() {
  if (!S.device) throw new Error('no device actor on this runtime');
  const r = await rdp.request(S.device, 'screenshotToDataURL');
  const v = r.value !== undefined ? r.value : r.dataURL;
  return rdp.fullString(v);
}

// Runs inside the system app (plain ES5). Starts getScreenshot() on the active app's iframe and
// stores the outcome in window.__tvtShot, because evaluateJS cannot wait for a DOMRequest.
// Uses the same lookup Gaia's own system app uses internally (js/screenshot_service.js
// and js/app_window_manager.js in smart-system.gaiamobile.org, confirmed by unpacking the
// CX750's own firmware - see issue #2): AppWindowManager.getActiveApp().iframe,
// rather than guessing at DOM structure.
function appShotKick() {
  window.__tvtShot = { state: 'pending' };
  try {
    if (typeof AppWindowManager === 'undefined' || !AppWindowManager.getActiveApp) {
      throw new Error('no AppWindowManager in this page (not the system app, or a different Gaia build)');
    }
    var app = AppWindowManager.getActiveApp();
    if (!app || !app.iframe || typeof app.iframe.getScreenshot !== 'function') {
      throw new Error('no active app with a getScreenshot-capable iframe');
    }
    var best = app.iframe;
    // Same call as Panasonic's screenshot_service.js (width, height; the default type is PNG).
    // getActiveApp() falls back to the homescreen when no app is active, so say which it was.
    var home = !!app.isHomescreen;
    var req = best.getScreenshot(window.innerWidth, window.innerHeight);
    req.onsuccess = function () {
      var fr = new FileReader();
      fr.onload = function () { window.__tvtShot = { state: 'ok', url: fr.result, home: home, from: String(best.src || best.getAttribute('src')) }; };
      fr.onerror = function () { window.__tvtShot = { state: 'error', why: 'FileReader failed' }; };
      fr.readAsDataURL(req.result);
    };
    req.onerror = function () { window.__tvtShot = { state: 'error', why: 'getScreenshot error: ' + (req.error && (req.error.name || req.error)) }; };
  } catch (e) { window.__tvtShot = { state: 'error', why: String(e && e.message || e) }; }
  return 'started';
}

// Runs in a chrome-privileged console. No WIDGET_LAYERS, so Gecko paints into the canvas itself.
function chromeShotSource() {
  var win = Components.classes['@mozilla.org/appshell/window-mediator;1']
    .getService(Components.interfaces.nsIWindowMediator).getMostRecentWindow('navigator:browser');
  if (!win) throw new Error('no chrome window');
  var dpr = win.devicePixelRatio || 1, w = win.innerWidth, h = win.innerHeight;
  var c = win.document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  var ctx = c.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.drawWindow(win, 0, 0, w, h, 'rgb(255,255,255)', ctx.DRAWWINDOW_DRAW_VIEW);
  return c.toDataURL('image/png');
}

// Console of the system app, found from a fresh listTabs.
async function systemConsole() {
  const root = await rdp.request('root', 'listTabs');
  const tab = (root.tabs || []).find((t) => /system\.gaiamobile/.test(t.url || ''));
  if (!tab || !tab.consoleActor) throw new Error('the system app is not in the tab list');
  return tab;
}

async function shotViaApp() {
  const tab = await systemConsole();
  const run = (code) => evalOn(tab.consoleActor, code);
  try { await run('1'); } catch (e) {
    await rdp.request(tab.actor, 'attach');
    await run('1');
  }
  shotNotes.app = '';
  await run('(' + appShotKick.toString() + ')()');
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const j = await run('JSON.stringify(window.__tvtShot||{})');
    const st = JSON.parse(j);
    if (st.state === 'ok') {
      shotNotes.app = st.home ? 'homescreen, no app is active' : '';
      return st.url;
    }
    if (st.state === 'error') throw new Error(st.why);
  }
  throw new Error('getScreenshot did not answer within 10 s');
}

async function shotViaChrome() {
  const target = S.root && (S.root.consoleActor);
  if (!target) throw new Error('this runtime exposes no chrome console actor');
  return evalOn(target, '(' + chromeShotSource.toString() + ')()');
}

// Extra per-method remark from the last run, shown next to the result.
const shotNotes = {};
const SHOT_METHODS = { frame: shotViaFrame, device: shotViaDevice, app: shotViaApp, chrome: shotViaChrome };

// Decode the PNG here and report what came back, so a blank result can be told
// apart from a broken one.
function inspectImage(url) {
  return new Promise((resolve) => {
    if (typeof url !== 'string' || !url.startsWith('data:image')) {
      resolve({ ok: false, why: 'reply is not an image data URL: ' + JSON.stringify(String(url).slice(0, 80)) });
      return;
    }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, c.width, c.height).data;
      const step = Math.max(4, Math.floor(px.length / 4 / 5000) * 4);
      let uniform = true;
      for (let i = step; i < px.length; i += step) {
        if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2] || px[i + 3] !== px[3]) { uniform = false; break; }
      }
      resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight, uniform, color: `rgba(${px[0]},${px[1]},${px[2]},${px[3]})` });
    };
    img.onerror = () => resolve({ ok: false, why: 'image data could not be decoded (' + url.length + ' chars, starts ' + url.slice(0, 40) + ')' });
    img.src = url;
  });
}

// Run one method and summarise it: { method, url, ok, usable, text }.
async function tryShot(method) {
  try {
    const url = await SHOT_METHODS[method]();
    const info = await inspectImage(url);
    if (!info.ok) return { method, ok: false, usable: false, text: info.why };
    const size = `${info.w}×${info.h}, ${Math.round(url.length / 1024)} kB`;
    if (info.uniform) return { method, url, ok: true, usable: false, text: `${size}: one colour only (${info.color}), empty frame` };
    return { method, url, ok: true, usable: true, text: size + (shotNotes[method] ? ` (${shotNotes[method]})` : '') };
  } catch (e) {
    return { method, ok: false, usable: false, text: e.message };
  }
}

function showShot(r) {
  $('#shot-img').src = r.url;
  $('#shot-save').href = r.url;
  $('#shot-save').hidden = false;
}

async function takeShot() {
  if (shotBusy) return;
  shotBusy = true;
  try {
    const mode = $('#shot-mode').value;
    if (mode === 'all') {
      shotInfo('trying every method…');
      const lines = [];
      let first = null;
      for (const m of Object.keys(SHOT_METHODS)) {
        const r = await tryShot(m);
        lines.push(`${r.usable ? '✔' : r.ok ? '⚠' : '✘'} ${m}: ${r.text}`);
        if (r.url && (r.usable || !first)) first = r;
        shotInfo(lines.join('\n'));
      }
      if (first) showShot(first);
      return;
    }
    // auto: the frame when there is one, then the method that worked last time. Skip chrome when no chrome console exists.
    const order = mode === 'auto'
      ? ['frame', 'device', 'app', 'chrome'].filter((m) => (m !== 'frame' || S.frame) && (m !== 'chrome' || (S.root && S.root.consoleActor)))
      : [mode];
    if (mode === 'auto' && !S.frame && shotPreferred && order.includes(shotPreferred)) {
      order.splice(order.indexOf(shotPreferred), 1);
      order.unshift(shotPreferred);
    }
    const notes = [];
    let fallback = null; // an unusable (blank) image, shown only if nothing better turns up
    for (const m of order) {
      shotInfo(`requesting screen from the TV (${m})…`);
      const r = await tryShot(m);
      if (r.url && !r.usable && !fallback) fallback = r;
      if (r.usable) {
        showShot(r);
        if (mode === 'auto') shotPreferred = m;
        shotInfo(`✔ ${m}: ${r.text}` + (notes.length ? '\n(earlier: ' + notes.join('; ') + ')' : ''));
        return;
      }
      notes.push(`${m}: ${r.text}`);
    }
    if (mode === 'auto') shotPreferred = null;
    if (fallback) showShot(fallback);
    shotInfo((mode === 'auto' ? '⚠ no method gave a usable image\n' : '⚠ ') + notes.join('\n') +
      (S.frame ? '' : '\nTo capture your own app, start it with "capturable" in the Apps tab.'), 'st-warn');
  } catch (e) {
    if (shotTimer) { clearInterval(shotTimer); shotTimer = null; $('#shot-auto').checked = false; }
    shotInfo('✘ screenshot failed: ' + e.message, 'st-err');
  } finally {
    shotBusy = false;
  }
}
$('#shot').addEventListener('click', takeShot);
$('#shot-auto').addEventListener('change', (e) => {
  clearInterval(shotTimer); shotTimer = null;
  if (e.target.checked) { takeShot(); shotTimer = setInterval(takeShot, 2000); }
});

/* ================= Protocol log ================= */

const pout = $('#proto-out');
rdp.addEventListener('log', (e) => {
  if (!$('#proto-on').checked) return;
  const { dir, packet } = e.detail;
  const text = typeof packet === 'string' ? packet : JSON.stringify(packet);
  const row = h('div', { class: dir }, (dir === 'out' ? '→ ' : dir === 'in' ? '← ' : '! ') + (text.length > 4000 ? text.slice(0, 4000) + '…' : text));
  const f = $('#proto-filter').value;
  if (f && !text.includes(f)) row.hidden = true;
  const stick = pout.scrollTop + pout.clientHeight >= pout.scrollHeight - 30;
  pout.append(row);
  while (pout.childNodes.length > 2000) pout.firstChild.remove();
  if (stick) pout.scrollTop = pout.scrollHeight;
});
$('#proto-clear').addEventListener('click', () => { pout.textContent = ''; });
$('#proto-filter').addEventListener('input', (e) => {
  for (const row of pout.childNodes) row.hidden = !!e.target.value && !row.textContent.includes(e.target.value);
});
$('#proto-in').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  let p;
  try { p = JSON.parse(e.target.value); } catch (err) { alert('invalid JSON: ' + err.message); return; }
  const { to, type, ...rest } = p;
  rdp.request(to, type, rest).catch(() => {}); // reply shows up in the log
});
