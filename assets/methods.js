/*
 * Cat Lab methods page: fills the snapshot counts from /dataset/meta.json (never hard-coded) and the "Known issues"
 * section from /dataset/qa.json (the engine's QA summary; the file may be missing). textContent only.
 */
(function () {
  'use strict';
  var C = window.CatLab;
  var DEFAULT_REPORT = '/site/qa/REPORT.md';
  var pending = 2;
  var failed = false;

  function done() {
    if (--pending === 0) document.body.setAttribute('data-ready', failed ? 'error' : 'true');
  }

  function get(obj, path) {
    return path.split('.').reduce(function (o, k) { return o && typeof o === 'object' ? o[k] : undefined; }, obj);
  }

  function getJson(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
      return r.json();
    });
  }

  function fill(meta) {
    var slots = document.querySelectorAll('[data-meta]');
    Array.prototype.forEach.call(slots, function (el) {
      var v = get(meta, el.getAttribute('data-meta'));
      if (v === undefined || v === null || typeof v === 'object') return;
      var key = el.getAttribute('data-meta');
      var text = key === 'generated_at' ? String(v).slice(0, 10)
        : Number.isInteger(v) && key.indexOf('version') < 0 ? v.toLocaleString('en-US') : String(v);
      el.textContent = C.clipWords(text);
    });
    // The optional parts stay only when the export carries their counts: the split of the disputed values into flags
    // on the number and on the run's setup, how many values carry a quote and why the others do not.
    var ints = function (keys) { return keys.every(function (k) { return Number.isInteger(meta[k]); }); };
    optional(ints(['n_disputed_value_scope', 'n_disputed_setup_scope']), ints(['n_values_with_quote']),
      ints(['n_quote_withheld', 'n_quote_not_located', 'n_quote_no_text']));
    reveal();
  }

  // The snapshot line is laid out at its full length from the start and shown once filled, so neither the numbers
  // arriving nor its optional parts move the text (no layout shift).
  function optional(split, quoteLine, quoteSplit) {
    var set = function (id, on) { var el = document.getElementById(id); if (el) el.hidden = !on; };
    set('disputed-split', split);
    set('quote-line', quoteLine);
    set('quote-split', quoteSplit);
  }

  // Shown a frame after the numbers went in: the text moves while hidden, then appears where it stays.
  function reveal() {
    var line = document.getElementById('snapshot-line');
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    if (line) raf(function () { raf(function () { line.classList.remove('pending'); }); });
  }

  // Only a same-site path is ever linked as the report (the default when qa.json names none or something else).
  function reportHref(qa) {
    var r = qa && qa.report;
    return typeof r === 'string' && /^\/[^/\\]/.test(r) && C.isSafeHref(r) ? r : DEFAULT_REPORT;
  }

  // "Known issues": one line per QA category (count, label) and a link to the report; says so when there is none.
  function known(qa) {
    var list = document.getElementById('qa-list');
    var metaLine = document.getElementById('qa-meta');
    document.getElementById('qa-loading').hidden = true;
    var cats = C.qaCategories(qa);
    if (!cats) { document.getElementById('qa-missing').hidden = false; return; }
    cats.forEach(function (c) {
      var li = document.createElement('li');
      var n = document.createElement('strong');
      n.className = 'issue-count' + (c.count ? '' : ' zero');
      n.textContent = c.count.toLocaleString('en-US');
      li.appendChild(n);
      li.appendChild(document.createTextNode(' ' + c.label));
      list.appendChild(li);
    });
    list.hidden = false;
    var a = document.createElement('a');
    a.setAttribute('href', reportHref(qa));
    a.textContent = 'the QA report';
    metaLine.appendChild(document.createTextNode('Definitions and the worst examples of each kind: '));
    metaLine.appendChild(a);
    var when = typeof qa.generated_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(qa.generated_at)
      ? qa.generated_at.slice(0, 10) : '';
    metaLine.appendChild(document.createTextNode(when ? ' (generated ' + when + ').' : '.'));
    metaLine.hidden = false;
  }

  getJson('/dataset/meta.json').then(fill).catch(function () {
    var note = document.getElementById('snapshot-missing');
    if (note) note.hidden = false;
    optional(false, false, false);
    reveal();
    failed = true;
  }).then(done);

  // A missing qa.json is normal (404): the section then says the report is not available.
  getJson('/dataset/qa.json').then(known, function () { known(null); }).catch(function (err) {
    if (window.console && err) window.console.error(err);
    document.getElementById('qa-loading').hidden = true;
    document.getElementById('qa-missing').hidden = false;
  }).then(done);
})();
