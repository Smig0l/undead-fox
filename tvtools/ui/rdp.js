// Firefox Remote Debugging Protocol client (browser side).
// Packets go through the relay: POST /api/send, and arrive via SSE /api/events.
//
// RDP rule: each actor answers requests in order. Packets that are not replies
// are unsolicited events. We keep a FIFO of pending requests per actor and
// classify packets by type.

const EVENT_TYPES = new Set([
  'consoleAPICall', 'pageError', 'logMessage', 'networkEvent', 'networkEventUpdate',
  'tabNavigated', 'tabDetached', 'tabListChanged', 'newSource', 'newGlobal', 'updatedSource',
  'appOpen', 'appClose', 'appInstall', 'appUninstall', 'frameUpdate', 'documentEvent',
  'newMutations', 'reflowActivity', 'fileActivity', 'lastPrivateContextExited', 'evaluationResult',
  'addonListChanged', 'workerListChanged', 'serviceWorkerRegistrationListChanged',
]);

export class RDP extends EventTarget {
  constructor() {
    super();
    this.pending = new Map(); // actor -> [{packet, resolve, reject}]
    this.connected = false;
    this.es = new EventSource('/api/events');
    this.es.onmessage = (e) => this._onRelay(JSON.parse(e.data));
  }

  _emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }

  _onRelay(msg) {
    if (msg.kind === 'status') {
      this.connected = msg.state === 'connected';
      if (!this.connected) { this._failAll(msg.error || 'connection ' + msg.state); }
      this._emit('status', msg);
    } else if (msg.kind === 'note') {
      this._emit('log', { dir: 'note', packet: msg.text });
    } else if (msg.kind === 'packet') {
      this._onPacket(msg.packet);
    }
  }

  _failAll(reason) {
    for (const q of this.pending.values()) q.forEach((p) => p.reject(new Error(reason)));
    this.pending.clear();
  }

  _isReply(p, head) {
    if (!head) return false;
    if (p.error) return true;
    const sent = head.packet.type;
    // Thread actor: "paused"/"resumed" are both replies and events.
    if (p.type === 'paused') return sent === 'attach' || sent === 'interrupt';
    if (p.type === 'resumed') return sent === 'resume';
    if (p.type === 'tabAttached' || p.type === 'detached') return true;
    if (p.type && EVENT_TYPES.has(p.type)) return false;
    return true;
  }

  _onPacket(p) {
    this._emit('log', { dir: 'in', packet: p });
    const q = this.pending.get(p.from);
    const head = q && q[0];
    if (this._isReply(p, head)) {
      q.shift();
      if (!q.length) this.pending.delete(p.from);
      if (p.error) {
        const err = new Error(p.error + (p.message ? ': ' + p.message : ''));
        err.packet = p;
        head.reject(err);
      } else {
        head.resolve(p);
      }
      // paused/resumed also matter to listeners
      if (p.type === 'paused' || p.type === 'resumed') this._emit('event', p);
      return;
    }
    this._emit('event', p); // greeting from root, console events, network, etc.
  }

  // Send a request and await its reply.
  request(to, type, extra = {}) {
    const packet = { to, type, ...extra };
    return new Promise((resolve, reject) => {
      if (!this.pending.has(to)) this.pending.set(to, []);
      this.pending.get(to).push({ packet, resolve, reject });
      this._emit('log', { dir: 'out', packet });
      fetch('/api/send', { method: 'POST', body: JSON.stringify(packet) }).then(async (r) => {
        if (!r.ok) {
          const q = this.pending.get(to) || [];
          const i = q.findIndex((x) => x.packet === packet);
          if (i >= 0) q.splice(i, 1);
          reject(new Error((await r.json()).error));
        }
      });
    });
  }

  // Fire-and-forget (for packets with no reply).
  send(packet) {
    this._emit('log', { dir: 'out', packet });
    return fetch('/api/send', { method: 'POST', body: JSON.stringify(packet) });
  }

  async connect(host, port) {
    const r = await fetch('/api/connect', { method: 'POST', body: JSON.stringify({ host, port }) });
    if (!r.ok) throw new Error((await r.json()).error);
  }

  disconnect() { return fetch('/api/disconnect', { method: 'POST' }); }

  // Resolve a long string grip to its full text.
  async fullString(v) {
    if (v && typeof v === 'object' && v.type === 'longString') {
      const r = await this.request(v.actor, 'substring', { start: 0, end: v.length });
      return r.substring;
    }
    return v;
  }
}

// Render a value grip as short text.
export function gripText(g) {
  if (g === null) return 'null';
  if (typeof g !== 'object') return typeof g === 'string' ? g : String(g);
  switch (g.type) {
    case 'undefined': return 'undefined';
    case 'null': return 'null';
    case 'NaN': return 'NaN';
    case 'Infinity': return 'Infinity';
    case '-Infinity': return '-Infinity';
    case '-0': return '-0';
    case 'longString': return g.initial + '…';
    case 'object': {
      const pv = g.preview;
      if (g.class === 'Function') return 'function ' + (g.name || g.displayName || '') + '()';
      if (pv && pv.kind === 'ArrayLike') return g.class + '(' + pv.length + ')';
      if (pv && pv.kind === 'DOMNode') return '<' + (pv.nodeName || '').toLowerCase() + '>';
      if (pv && pv.kind === 'Error') return g.class + ': ' + (pv.message || '');
      return g.class || 'Object';
    }
    default: return JSON.stringify(g);
  }
}
