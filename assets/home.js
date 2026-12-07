/* Cat Lab home: fills the live counts from dataset/meta.json (never hard-coded). textContent only. */
(function () {
  'use strict';

  function slot(key) { return document.querySelector('[data-count="' + key + '"]'); }

  function set(key, n) {
    var el = slot(key);
    if (el) el.textContent = Number.isInteger(n) && n >= 0 ? n.toLocaleString('en-US') : '—';
  }

  function fill(meta) {
    if (!meta || typeof meta !== 'object') throw new Error('meta.json is not an object');
    var vpf = meta.values_per_field;
    set('papers', meta.n_papers);
    set('values', meta.n_values);
    set('fields', vpf && typeof vpf === 'object' && !Array.isArray(vpf) ? Object.keys(vpf).length : null);
    set('disputed', meta.n_disputed);
    var note = document.getElementById('counts-note');
    var when = typeof meta.generated_at === 'string' ? meta.generated_at.slice(0, 10) : '';
    if (note && /^\d{4}-\d{2}-\d{2}$/.test(when)) {
      note.textContent = 'Counts from the snapshot of ' + when + '. Fields: the metrics of the closed vocabulary, '
        + 'plus “other” for any other quantity named as in the paper.';
    }
    document.body.setAttribute('data-ready', 'true');
  }

  fetch('/dataset/meta.json', { credentials: 'same-origin' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(fill)
    .catch(function () {
      ['papers', 'values', 'fields', 'disputed'].forEach(function (k) { set(k, null); });
      var note = document.getElementById('counts-note');
      if (note) note.textContent = 'The counts could not be loaded; the data browser may still work.';
      document.body.setAttribute('data-ready', 'error');
    });
})();
