/* Cat Lab methods page: fills the snapshot counts from data/meta.json (never hard-coded). */
(function () {
  'use strict';
  var C = window.CatLab;

  function get(obj, path) {
    return path.split('.').reduce(function (o, k) { return o && typeof o === 'object' ? o[k] : undefined; }, obj);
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
    // Split of the disputed values into flags on the number and on the run's setup, when the export carries it.
    var split = document.getElementById('disputed-split');
    if (split && Number.isInteger(meta.n_disputed_value_scope) && Number.isInteger(meta.n_disputed_setup_scope)) {
      split.hidden = false;
    }
    // How many values carry a quote and, when the export says, why the others do not.
    var ints = function (keys) { return keys.every(function (k) { return Number.isInteger(meta[k]); }); };
    var quoteLine = document.getElementById('quote-line');
    if (quoteLine && ints(['n_values_with_quote'])) quoteLine.hidden = false;
    var quoteSplit = document.getElementById('quote-split');
    if (quoteSplit && ints(['n_quote_withheld', 'n_quote_not_located', 'n_quote_no_text'])) quoteSplit.hidden = false;
    document.body.setAttribute('data-ready', 'true');
  }

  fetch('data/meta.json', { credentials: 'same-origin' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(fill)
    .catch(function () {
      var note = document.getElementById('snapshot-missing');
      if (note) note.hidden = false;
      document.body.setAttribute('data-ready', 'error');
    });
})();
