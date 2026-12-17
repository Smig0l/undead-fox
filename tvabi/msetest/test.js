// Appends an fMP4 (init segment, then each fragment, three times over) to a
// MediaSource, waiting a few seconds between appends, and reports what the
// media element and MediaSource say before each append. On the emulated TV the
// content process crashed on the first fragment; with tvabi's guard each append
// fires an error instead: see docs/b2g-qemu.md.
// Copy apps/yt-tv/js/mods.js next to index.html to run it with yt-tv's hooks.
window.addEventListener('load', function () {
  var out = document.getElementById('out'), v = document.getElementById('v'), n = 0;
  // Console messages reach the parent process late and are lost when the
  // content process crashes, so each line is also sent as a synchronous GET to
  // LOG_URL: in the QEMU setup, 10.0.2.2:8000 is the host's http.server, whose
  // access log then shows the lines in order, up to the crash.
  var LOG_URL = 'http://10.0.2.2:8000/msetest/';
  function log(t) {
    console.log('msetest: ' + t);
    out.textContent += t + '\n';
    try {
      var x = new XMLHttpRequest();
      x.open('GET', LOG_URL + Date.now() % 100000 + '/' + encodeURIComponent(t), false);
      x.send();
    } catch (e) {}
  }
  log('guard ' + (window.__ytmods ? 'loaded' : 'not loaded'));
  ['loadstart', 'loadedmetadata', 'error', 'emptied', 'waiting'].forEach(function (t) {
    v.addEventListener(t, function () { log('video ' + t + (v.error ? ' code=' + v.error.code : '')); });
  });
  var xhr = new XMLHttpRequest();
  xhr.open('GET', 'v.mp4'); xhr.responseType = 'arraybuffer';
  xhr.onload = function () {
    var buf = new Uint8Array(xhr.response), dv = new DataView(xhr.response), cuts = [], off = 0;
    while (off + 8 <= buf.length) {
      var size = dv.getUint32(off), type = String.fromCharCode(buf[off + 4], buf[off + 5], buf[off + 6], buf[off + 7]);
      if (type === 'moof') { cuts.push(off); }
      off += size;
    }
    var init = buf.subarray(0, cuts[0]), frags = [];
    for (var i = 0; i < cuts.length; i++) { frags.push(buf.subarray(cuts[i], i + 1 < cuts.length ? cuts[i + 1] : buf.length)); }
    log('init ' + init.length + ' bytes, ' + frags.length + ' fragments');
    var ms = new MediaSource();
    ms.addEventListener('sourceopen', function () {
      log('sourceopen');
      var sb = ms.addSourceBuffer('video/mp4; codecs="avc1.4D401F, mp4a.40.2"');
      var queue = [init].concat(frags, [init], frags, [init], frags);
      function next() {
        if (!queue.length) { log('done, still alive'); return; }
        var data = queue.shift(); n++;
        log('append #' + n + ' (' + data.length + ' bytes) ms=' + ms.readyState + ' error=' + (v.error ? v.error.code : 'none') + ' net=' + v.networkState + ' ready=' + v.readyState + ' dur=' + v.duration + ' ms.dur=' + ms.duration + ' sb.updating=' + sb.updating + ' buffered=' + sb.buffered.length);
        setTimeout(function () { try { sb.appendBuffer(data); } catch (e) { log('append #' + n + ' threw ' + e.name + ': ' + e.message); setTimeout(next, 300); } }, 2000);
      }
      sb.addEventListener('updateend', function () { log('updateend'); setTimeout(next, 3000); });
      sb.addEventListener('error', function () { log('sourcebuffer error'); });
      next();
    });
    v.src = URL.createObjectURL(ms);
    v.play();
  };
  xhr.send();
});
