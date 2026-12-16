/* Settings shared by the TV app and dev/server.js. */
(function (root) {
  'use strict';
  var config = {
    // Fixed, because the page's saved data (localStorage) belongs to this port.
    port: 8123,
    startPath: '/tv',
    // YouTube only serves its TV app to a user agent with this suffix. The TV adds
    // it to Panasonic's own app; a sideloaded one has to send it itself.
    // Change the firmware version and model to match your TV.
    baseUserAgent: 'Mozilla/5.0 (FreeBSD; Viera; rv:34.0) Gecko/20100101 Firefox/34.0',
    userAgentSuffix: 'Viera DTV/3.252 (Panasonic, TX-43CX750E, wired)'
  };
  if (typeof module !== 'undefined') { module.exports = config; } else { root.YTConfig = config; }
}(this));
