/* Cat Lab static data browser: site/index.html. Filters mirrored in the URL; sortable, incrementally rendered table. */
(function () {
  'use strict';
  var C = window.CatLab;
  var U = window.CatLabUI;
  var h = U.h;

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    anode: $('f-anode'), pollutant: $('f-pollutant'), field: $('f-field'), q: $('f-q'), prov: $('f-prov'),
    disputed: $('f-disputed'), adjacent: $('f-adjacent'), reset: $('f-reset'), form: $('filters'),
    count: $('count'), table: $('table'), meta: $('meta-line'), notice: $('notice'), downloads: $('downloads'),
    hint: $('sort-hint')
  };
  var noticeShown = false;

  var rows = [];
  var table = null;
  var state = Object.assign({}, C.DEFAULT_STATE);

  function option(value, label, title) { return h('option', { value: value, title: title || null, text: label }); }

  function ensureOption(select, value) {
    if (!value) return;
    for (var i = 0; i < select.options.length; i++) if (select.options[i].value === value) return;
    // A shared link may name something this snapshot lacks: keep it selectable, shown short, with a zero count.
    var label = value === C.NONE ? '(none)' : C.clipWords(value.replace(C.PROBE_PREFIX, 'probe: '), 8).slice(0, 80);
    U.append(select, option(value, label + ' (0)'));
  }

  function fillSelects(meta) {
    var total = function (n) { return ' (' + n + ')'; };

    var anodes = C.distinctCounts(rows, function (v) { return v.anode; });
    var noAnode = rows.filter(function (r) { return !r.v.anode; }).length;
    U.append(els.anode, anodes.map(function (a) { return option(a[0], a[0] + total(a[1])); }));
    if (noAnode) U.append(els.anode, option(C.NONE, '(not tied to an anode)' + total(noAnode)));

    var pollutants = C.distinctCounts(rows, function (v) { return v.pollutant; });
    var probes = C.distinctCounts(rows, function (v) { return v.probe; });
    var probeOnly = rows.filter(function (r) { return !r.v.pollutant && r.v.probe; }).length;
    var neither = rows.filter(function (r) { return !r.v.pollutant && !r.v.probe; }).length;
    if (probeOnly) U.append(els.pollutant, option(C.PROBE_ANY, '(•OH probe runs, no pollutant)' + total(probeOnly)));
    if (neither) U.append(els.pollutant, option(C.NONE, '(no pollutant or probe recorded)' + total(neither)));
    if (pollutants.length) {
      U.append(els.pollutant, h('optgroup', { label: 'Pollutants' },
        pollutants.map(function (p) { return option(p[0], p[0] + total(p[1])); })));
    }
    if (probes.length) {
      U.append(els.pollutant, h('optgroup', { label: '•OH probes / spin traps (any run using it)' },
        probes.map(function (p) { return option(C.PROBE_PREFIX + p[0], p[0] + total(p[1])); })));
    }

    var fieldCounts = Object.create(null);
    rows.forEach(function (r) { fieldCounts[r.v.field] = (fieldCounts[r.v.field] || 0) + 1; });
    var fields = (meta && meta.fields) || {};
    var listed = Object.create(null);
    Object.keys(fields).forEach(function (k) {
      if (!fieldCounts[k]) return;
      listed[k] = true;
      var f = fields[k] || {};
      var label = k + ' — ' + (f.description || '') + (f.unit ? ' [' + f.unit + ']' : '') + total(fieldCounts[k]);
      U.append(els.field, option(k, label, f.description || null));
    });
    Object.keys(fieldCounts).sort().forEach(function (k) {
      if (listed[k] || k === 'other') return;
      U.append(els.field, option(k, k + total(fieldCounts[k])));
    });
    if (fieldCounts.other) {
      U.append(els.field, option('other', 'other — any other quantity, named as in the paper' + total(fieldCounts.other)));
    }
  }

  function setControls(s) {
    ensureOption(els.anode, s.anode);
    ensureOption(els.pollutant, s.pollutant);
    ensureOption(els.field, s.field);
    els.anode.value = s.anode;
    els.pollutant.value = s.pollutant;
    els.field.value = s.field;
    els.q.value = s.q;
    els.prov.value = s.prov;
    els.disputed.checked = !!s.disputed;
    els.adjacent.checked = s.adjacent !== false;
  }

  function readControls() {
    return {
      anode: els.anode.value, pollutant: els.pollutant.value, field: els.field.value, q: els.q.value,
      prov: els.prov.value, disputed: els.disputed.checked, adjacent: els.adjacent.checked,
      sort: state.sort, dir: state.dir
    };
  }

  // Sorting by value across fields mixes units (% next to min-1): say so until a field is chosen.
  function updateHint() {
    if (els.hint) els.hint.hidden = !(state.sort === 'value' && !state.field);
  }

  function render() {
    updateHint();
    var filtered = C.filterRows(rows, state);
    var s = C.summarize(filtered);
    var all = C.summarize(rows);
    U.clear(els.count);
    U.append(els.count, [
      'Showing ', h('strong', { text: String(s.values) }), ' of ' + all.values + ' values from ',
      h('strong', { text: String(s.papers) }), s.papers === 1 ? ' paper' : ' papers',
      s.disputed ? ' · ' + s.disputed + ' disputed (' + s.disputedValue + ' on the number, ' + s.disputedSetup
        + ' on the run’s setup)' : ''
    ]);
    table.setRows(filtered);
  }

  function commit(replace) {
    var qs = C.encodeState(state);
    var url = window.location.pathname + qs + window.location.hash;
    if (qs !== window.location.search && !(qs === '' && window.location.search === '?')) {
      if (replace) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
  }

  function onChange(replace) {
    var next = readControls();
    state = next;
    commit(replace);
    render();
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(null, args); }, ms);
    };
  }

  function showMeta(meta, papers) {
    U.clear(els.meta);
    var bits = [];
    if (meta.generated_at) bits.push('snapshot ' + String(meta.generated_at).slice(0, 10));
    if (meta.vault_commit) bits.push('vault ' + meta.vault_commit);
    if (meta.ontology_version) bits.push('ontology v' + meta.ontology_version);
    // Every paper, including those without values, is reachable from the paper list.
    U.append(els.meta, [bits.join(' · '), bits.length ? ' · ' : '',
      h('a', { href: 'papers.html', text: papers.length + (papers.length === 1 ? ' paper' : ' papers') })]);

    U.clear(els.notice);
    var fb = meta.flag_batch || {};
    U.append(els.notice, [
      h('strong', { text: 'Reference extractions, not gold. ' }),
      C.clipWords(meta.disclaimer || 'Not yet fully hand-validated.'),
      ' Check any value against the cited page before relying on it. ',
      fb.name ? h('span', null, [
        'Dispute badges come from arbitration batch ', h('code', { text: fb.name }),
        fb.status ? ' (' + fb.status + ')' : '', '. ',
        h('a', { href: 'methods.html#disputes', text: 'What the badges mean' }), '.'
      ]) : null
    ]);
    noticeShown = true;
  }

  function init(data) {
    rows = C.prepare(data.values, data.papers);
    fillSelects(data.meta);
    showMeta(data.meta, data.papers);
    state = C.decodeState(window.location.search);
    setControls(state);
    table = new U.ValueTable({
      container: els.table,
      columns: ['toggle', 'paper', 'anode', 'pollutant', 'field', 'value', 'conditions', 'page', 'figtable', 'prov',
        'source'],
      sort: state.sort, dir: state.dir, caption: 'Extracted values',
      onSort: function (key, dir) { state.sort = key; state.dir = dir; commit(false); updateHint(); }
    });
    render();
    document.body.setAttribute('data-ready', 'true');

    [els.anode, els.pollutant, els.field, els.prov, els.disputed, els.adjacent].forEach(function (el) {
      el.addEventListener('change', function () { onChange(false); });
    });
    els.q.addEventListener('input', debounce(function () { onChange(true); }, 200));
    els.form.addEventListener('submit', function (e) { e.preventDefault(); onChange(false); });
    els.reset.addEventListener('click', function () {
      state = Object.assign({}, C.DEFAULT_STATE);
      setControls(state);
      table.setSort('', 'asc', true);
      commit(false);
      render();
    });
    window.addEventListener('popstate', function () {
      state = C.decodeState(window.location.search);
      setControls(state);
      table.setSort(state.sort, state.dir, true);
      render();
    });
  }

  // Nothing to filter or download: say so in the notice, switch the filters off, drop the dead download links.
  function fail(phase) {
    return function (err) {
      U.dataError(els.table, err, phase);
      els.count.textContent = '';
      Array.prototype.forEach.call(els.form.elements, function (el) { el.disabled = true; });
      els.form.setAttribute('aria-disabled', 'true');
      if (phase !== 'render' || !noticeShown) {
        U.clear(els.notice);
        U.append(els.notice, [h('strong', { text: 'Reference extractions, not gold. ' }),
          phase === 'render' ? 'The snapshot loaded but could not be displayed (see below).'
            : 'The data snapshot could not be loaded, so there is nothing to browse yet (see below).']);
      }
      if (phase !== 'render') els.downloads.hidden = true;
      document.body.setAttribute('data-ready', 'error');
    };
  }

  U.loadData().then(function (data) {
    try { init(data); } catch (err) { fail('render')(err); }
  }, fail('load'));
})();
