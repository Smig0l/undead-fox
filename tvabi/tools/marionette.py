#!/usr/bin/env python3
"""Minimal client for Gecko 34's Marionette server (b2g started with -marionette).

  marionette.py [--host H] [--port P] js '<script>'      runs in the chrome window (shell.html)
  marionette.py ... jsasync '<script>'           async: call marionetteScriptFinished(value)
  marionette.py ... shot out.png                 chrome window drawn with drawWindow
  marionette.py ... shot-app out.png [--frame N]   the Nth app frame (mozbrowser getScreenshot,
                                                 works for out-of-process apps)
  marionette.py ... click X,Y [--frame N]        mouse click in the Nth app frame (CSS pixels,
                                                 1920x1080 on the TV; mozbrowser sendMouseEvent)
  marionette.py ... apps                         the open app frames, in --frame order

Scripts run with "return ..." semantics. Protocol: "<length>:<json>" packets.
"""
import argparse, base64, json, socket, sys

class Marionette:
    def __init__(self, host, port, timeout):
        self.s = socket.create_connection((host, port), timeout=timeout)
        self.buf = b''
        self.hello = self.recv()
        self.actor = self.call('root', 'getMarionetteID')['id']
        # newSession sets up the chrome window. On the emulated TV its reply
        # never comes (it waits for the system app's frame), so don't wait.
        self.send(self.actor, 'newSession')

    def recv(self):
        while b':' not in self.buf:
            self.more()
        n, rest = self.buf.split(b':', 1)
        n = int(n)
        while len(rest) < n:
            self.more(); rest = self.buf.split(b':', 1)[1]
        self.buf = rest[n:]
        return json.loads(rest[:n].decode('utf-8'))

    def more(self):
        d = self.s.recv(65536)
        if not d:
            raise EOFError('connection closed')
        self.buf += d

    def send(self, to, name, **params):
        msg = {'to': to, 'name': name}
        if params:
            msg['parameters'] = params
        data = json.dumps(msg).encode('utf-8')
        self.s.sendall(str(len(data)).encode() + b':' + data)

    def call(self, to, name, **params):
        self.send(to, name, **params)
        r = self.recv()
        while isinstance(r.get('value'), dict) and 'browserName' in r['value']:
            r = self.recv()  # a late newSession reply
        if 'error' in r:
            raise RuntimeError(json.dumps(r['error'])[:2000])
        return r

    def run(self, name, **params):
        return self.call(self.actor, name, **params)

APPSHOT = r'''
var w = Services.wm.getMostRecentWindow(null);
var frames = w.document.getElementById('systemapp').contentWindow.document.querySelectorAll('iframe[mozapp]');
var f = frames[arguments[0]].wrappedJSObject;
var req = f.getScreenshot(f.clientWidth, f.clientHeight, 'image/png');
req.onsuccess = function() {
  var rd = new w.FileReader();
  rd.onload = function() { marionetteScriptFinished([f.getAttribute('mozapp'), rd.result]); };
  rd.readAsDataURL(req.result);
};
req.onerror = function() { marionetteScriptFinished(['error', String(req.error && req.error.name)]); };
'''

DRAW = r'''
var w = Services.wm.getMostRecentWindow(null);
var W = w.innerWidth, H = w.innerHeight, s = arguments[0];
var c = w.document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
c.width = Math.round(W * s); c.height = Math.round(H * s);
var g = c.getContext('2d'); g.scale(s, s);
g.drawWindow(w, 0, 0, W, H, 'rgb(255,0,255)');
return c.toDataURL('image/png');
'''

CLICK = '''
var frames = document.getElementById('systemapp').contentWindow.document.querySelectorAll('iframe[mozapp]');
if (arguments[0] == 'apps') { return [].map.call(frames, function (f) { return f.getAttribute('mozapp'); }); }
var f = frames[arguments[1]].wrappedJSObject, x = arguments[2], y = arguments[3];
['mousemove', 'mousedown', 'mouseup'].forEach(function (t) { f.sendMouseEvent(t, x, y, 0, 1, 0); });
return f.getAttribute('mozapp');
'''

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--host', default='127.0.0.1')
    p.add_argument('--port', type=int, default=2828)
    p.add_argument('--timeout', type=float, default=120)
    p.add_argument('--scale', type=float, default=0.5)
    p.add_argument('--frame', type=int, default=0)
    p.add_argument('cmd')
    p.add_argument('arg', nargs='?', default='')
    a = p.parse_args()
    m = Marionette(a.host, a.port, a.timeout)
    m.run('setContext', value='chrome')  # content needs the session that never completes
    if a.cmd == 'js':
        r = m.run('executeScript', script=a.arg, args=[], newSandbox=True)
        v = r.get('value')
        print(v if isinstance(v, str) else json.dumps(v, indent=1))
    elif a.cmd == 'jsasync':
        m.run('setScriptTimeout', ms=int(a.timeout * 1000))
        v = m.run('executeAsyncScript', script=a.arg, args=[], newSandbox=True).get('value')
        print(v if isinstance(v, str) else json.dumps(v, indent=1))
    elif a.cmd in ('click', 'apps'):
        x, y = (int(v) for v in a.arg.split(',')) if a.cmd == 'click' else (0, 0)
        r = m.run('executeScript', script=CLICK, args=[a.cmd, a.frame, x, y], newSandbox=True)
        print(json.dumps(r.get('value'), indent=1))
    elif a.cmd == 'shot':
        r = m.run('executeScript', script=DRAW, args=[a.scale], newSandbox=True)
        open(a.arg, 'wb').write(base64.b64decode(r['value'].split(',', 1)[1]))
    elif a.cmd == 'shot-app':
        m.run('setScriptTimeout', ms=int(a.timeout * 1000))
        r = m.run('executeAsyncScript', script=APPSHOT, args=[a.frame], newSandbox=True)['value']
        if r[0] == 'error':
            sys.exit('getScreenshot failed: ' + r[1])
        print(r[0])
        open(a.arg, 'wb').write(base64.b64decode(r[1].split(',', 1)[1]))
    else:
        sys.exit('unknown command ' + a.cmd)

if __name__ == '__main__':
    main()
