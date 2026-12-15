// Code that gets evaluated INSIDE the app on the TV (via the console actor's
// evaluateJS). It must be plain ES5: the TV's Gecko is ~Firefox 32-34.
// Each function is stringified and wrapped, so it can't close over anything here.

/* eslint-disable no-var, prefer-arrow-callback, object-shorthand */

// DOM helper, installed once per page load as window.__tvt.
function installDomHelper() {
  if (window.__tvt) { return 'ok'; }
  var T = window.__tvt = { nodes: [] };

  T.id = function (n) {
    var i = T.nodes.indexOf(n);
    if (i < 0) { T.nodes.push(n); i = T.nodes.length - 1; }
    return i;
  };

  function kids(n) {
    var out = [];
    for (var c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1) { out.push(c); }
      else if (c.nodeType === 3 && /\S/.test(c.nodeValue)) { out.push(c); }
      else if (c.nodeType === 8) { out.push(c); }
    }
    return out;
  }

  function ser(n, depth) {
    var o = { id: T.id(n), t: n.nodeType };
    if (n.nodeType === 1) {
      o.name = n.nodeName.toLowerCase();
      o.attrs = [];
      for (var i = 0; i < n.attributes.length; i++) {
        o.attrs.push([n.attributes[i].name, n.attributes[i].value]);
      }
      var k = kids(n);
      o.n = k.length;
      if (depth > 0) { o.kids = k.map(function (c) { return ser(c, depth - 1); }); }
    } else {
      o.text = String(n.nodeValue).replace(/\s+/g, ' ').slice(0, 300);
    }
    return o;
  }

  T.tree = function (id, depth) {
    var n = id == null ? document.documentElement : T.nodes[id];
    return JSON.stringify(ser(n, depth));
  };

  T.focused = function () {
    var n = document.activeElement || document.body;
    var chain = [];
    for (var p = n; p && p.nodeType === 1; p = p.parentNode) { chain.unshift(T.id(p)); }
    return JSON.stringify(chain);
  };

  var box;
  T.highlight = function (id) {
    var n = T.nodes[id];
    if (!box) {
      box = document.createElement('div');
      box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;' +
        'background:rgba(255,138,0,.25);outline:3px solid #ff8a00;transition:all .08s';
      document.documentElement.appendChild(box);
    }
    if (!n || n.nodeType !== 1) { box.style.display = 'none'; return 'none'; }
    var r = n.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = r.left + 'px'; box.style.top = r.top + 'px';
    box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
    return 'ok';
  };
  T.unhighlight = function () { if (box) { box.style.display = 'none'; } return 'ok'; };

  var PROPS = ['display', 'position', 'top', 'left', 'width', 'height', 'margin', 'padding',
    'border', 'box-sizing', 'color', 'background-color', 'background-image', 'font-family',
    'font-size', 'font-weight', 'line-height', 'opacity', 'transform', 'transition',
    'z-index', 'overflow', 'visibility', 'flex', 'flex-direction'];

  T.styles = function (id) {
    var n = T.nodes[id];
    if (!n || n.nodeType !== 1) { return '{}'; }
    var cs = getComputedStyle(n), comp = {};
    PROPS.forEach(function (p) { comp[p] = cs.getPropertyValue(p); });
    var r = n.getBoundingClientRect();
    return JSON.stringify({
      inline: n.getAttribute('style') || '',
      computed: comp,
      rect: { x: r.left, y: r.top, w: r.width, h: r.height },
      focused: document.activeElement === n
    });
  };

  T.setAttr = function (id, name, value) { T.nodes[id].setAttribute(name, value); return 'ok'; };
  T.removeAttr = function (id, name) { T.nodes[id].removeAttribute(name); return 'ok'; };
  T.setText = function (id, text) { T.nodes[id].nodeValue = text; return 'ok'; };
  T.remove = function (id) { var n = T.nodes[id]; n.parentNode.removeChild(n); return 'ok'; };
  T.focus = function (id) { T.nodes[id].focus(); return 'ok'; };
  T.scrollTo = function (id) { T.nodes[id].scrollIntoView(); return 'ok'; };
  T.reveal = function (id) { window.$el = T.nodes[id]; return 'ok'; };
  return 'installed';
}

// Request interception: patches XMLHttpRequest (and fetch, if present) so
// that rules can block, delay or mock responses.
// RULES is replaced with a JSON array before evaluation.
function installInterceptor() {
  var rules = __RULES__;
  var N = window.__tvtNet;
  if (!N) {
    N = window.__tvtNet = { rules: [] };
    var XP = XMLHttpRequest.prototype;
    var origOpen = XP.open, origSend = XP.send;

    N.match = function (method, url) {
      for (var i = 0; i < N.rules.length; i++) {
        var r = N.rules[i];
        if (!r.enabled) { continue; }
        if (r.method && r.method !== '*' && r.method.toUpperCase() !== String(method).toUpperCase()) { continue; }
        var hit = false;
        if (r.pattern.charAt(0) === '/' && r.pattern.lastIndexOf('/') > 0) {
          var last = r.pattern.lastIndexOf('/');
          try { hit = new RegExp(r.pattern.slice(1, last), r.pattern.slice(last + 1)).test(url); } catch (e) { hit = false; }
        } else {
          hit = url.indexOf(r.pattern) !== -1;
        }
        if (hit) { return r; }
      }
      return null;
    };

    XP.open = function (method, url) {
      this.__tvtMethod = method;
      this.__tvtUrl = String(url);
      return origOpen.apply(this, arguments);
    };

    function fake(xhr, props, events) {
      Object.keys(props).forEach(function (k) {
        Object.defineProperty(xhr, k, { value: props[k], configurable: true });
      });
      events.forEach(function (type) { xhr.dispatchEvent(new Event(type)); });
    }

    XP.send = function (body) {
      var xhr = this, args = arguments;
      var r = N.match(xhr.__tvtMethod, xhr.__tvtUrl);
      if (!r) { return origSend.apply(xhr, args); }
      console.info('[tvtools] ' + r.action + ' ' + xhr.__tvtMethod + ' ' + xhr.__tvtUrl);
      if (r.action === 'delay') {
        setTimeout(function () { origSend.apply(xhr, args); }, Number(r.delay) || 0);
      } else if (r.action === 'block') {
        setTimeout(function () {
          fake(xhr, { readyState: 4, status: 0, statusText: '', responseText: '', response: '' },
            ['readystatechange', 'error', 'loadend']);
        }, 0);
      } else if (r.action === 'mock') {
        setTimeout(function () {
          var text = r.body || '';
          var resp = text;
          if (xhr.responseType === 'json') { try { resp = JSON.parse(text); } catch (e) { resp = null; } }
          var hdrs = { 'content-type': r.contentType || 'application/json' };
          Object.defineProperty(xhr, 'getResponseHeader', { configurable: true, value: function (h) { return hdrs[String(h).toLowerCase()] || null; } });
          Object.defineProperty(xhr, 'getAllResponseHeaders', { configurable: true, value: function () { return 'content-type: ' + hdrs['content-type'] + '\r\n'; } });
          fake(xhr, {
            readyState: 4, status: Number(r.status) || 200, statusText: 'Mocked',
            responseText: text, response: resp, responseURL: xhr.__tvtUrl
          }, ['readystatechange', 'load', 'loadend']);
        }, Number(r.delay) || 0);
      }
    };

    if (typeof window.fetch === 'function') {
      var origFetch = window.fetch;
      window.fetch = function (input, init) {
        var url = typeof input === 'string' ? input : input.url;
        var method = (init && init.method) || (input && input.method) || 'GET';
        var r = N.match(method, url);
        if (!r) { return origFetch.apply(this, arguments); }
        console.info('[tvtools] ' + r.action + ' ' + method + ' ' + url);
        var self = this, args = arguments;
        return new Promise(function (resolve, reject) {
          setTimeout(function () {
            if (r.action === 'block') { reject(new TypeError('NetworkError (blocked by tvtools)')); }
            else if (r.action === 'mock') {
              resolve(new Response(r.body || '', { status: Number(r.status) || 200, headers: { 'Content-Type': r.contentType || 'application/json' } }));
            } else { origFetch.apply(self, args).then(resolve, reject); }
          }, Number(r.delay) || 0);
        });
      };
    }
  }
  N.rules = rules;
  return 'rules: ' + rules.length;
}

export function domHelperSource() {
  return '(' + installDomHelper.toString() + ')()';
}

export function interceptorSource(rules) {
  return '(' + installInterceptor.toString().replace('__RULES__', JSON.stringify(rules)) + ')()';
}

/* ---------- capturable launch: the host page around the app's frame ---------- */

// Replace the app's page with an empty one. A blob: page keeps the app's origin and permissions,
// and unlike clearing the DOM it also stops the app's scripts. Returns the app's URL.
export function hostNavigate() {
  var url = location.href;
  var html = '<!DOCTYPE html><html><head><title>tvtools host</title></head>' +
    '<body style="margin:0;background:#000;overflow:hidden"></body></html>';
  setTimeout(function () { location.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); }, 0);
  return url;
}

// Runs in the host page: load the app in a full-screen frame. False if the TV gives it no getScreenshot().
export function hostSetup(url) {
  var f = document.createElement('iframe');
  var H = window.__tvtHost = { frame: f, loaded: false, shot: null };
  f.setAttribute('mozbrowser', 'true');
  f.setAttribute('mozallowfullscreen', 'true');
  f.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;border:0';
  f.addEventListener('mozbrowserloadend', function () { H.loaded = true; });
  f.addEventListener('mozbrowserclose', function () { window.close(); }); // the app called window.close()
  window.addEventListener('focus', function () { f.focus(); });           // remote keys go to the app
  f.src = url;
  document.body.appendChild(f);
  f.focus();
  return typeof f.getScreenshot === 'function';
}

// Runs in the host page. evaluateJS can't wait for a DOMRequest, so the result is left in H.shot.
export function hostShot() {
  var s = window.__tvtHost.shot = { state: 'pending', url: null };
  var req = window.__tvtHost.frame.getScreenshot(window.innerWidth, window.innerHeight, 'image/png');
  req.onsuccess = function () {
    var fr = new FileReader();
    fr.onload = function () { s.url = fr.result; s.state = 'ok'; };
    fr.onerror = function () { s.state = 'FileReader failed'; };
    fr.readAsDataURL(req.result);
  };
  req.onerror = function () { s.state = String(req.error && req.error.name || 'failed'); };
}
