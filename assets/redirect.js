/*
 * Cat Lab: the pages of the first site version (/site/, /site/paper.html, …) moved. Each old page names its new
 * address in <meta name="catlab-redirect">; this sends the visitor there with the query string and hash unchanged
 * (/site/paper.html?doi=… → /paper/?doi=…). Same-site paths only. Without JavaScript a <noscript> meta refresh goes
 * to the bare address, and the page shows a link.
 */
(function () {
  'use strict';
  var meta = document.querySelector('meta[name="catlab-redirect"]');
  var target = meta ? meta.getAttribute('content') || '' : '';
  if (!/^\/(?:[a-z0-9-]+\/)*$/.test(target)) return;          // e.g. /browse/ or /paper/ — never another site
  window.location.replace(target + window.location.search + window.location.hash);
})();
