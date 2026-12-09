/*
 * Cat Lab static data browser: /browse/. Every filter, the sort, the page and the page size live in the URL (a
 * filtered view can be shared; back and forward restore it). The page shell (filters, status line, table head) is
 * drawn before values.json arrives; then the data is parsed once and indexed once (sort keys cached per row, search
 * text built in idle time), only the current page's rows are in the DOM, and typing in the search box costs nothing
 * until the debounced filter runs. "Download CSV" saves every row of the filtered view, never the quotes.
 */
(function () {
  'use strict';
  var C = window.CatLab;
  var U = window.CatLabUI;
  var h = U.h;
  var SEARCH_DELAY = 250;            // ms after the last keystroke before the view and the URL follow the search box

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    anode: $('f-anode'), pollutant: $('f-pollutant'), field: $('f-field'), q: $('f-q'), prov: $('f-prov'),
    disputed: $('f-disputed'), adjacent: $('f-adjacent'), reset: $('f-reset'), form: $('filters'),
    count: $('count'), table: $('table'), meta: $('meta-line'), notice: $('notice'), disclaimer: $('disclaimer'),
    downloads: $('downloads'), hint: $('sort-hint'), csv: $('csv')
  };
  var controls = [els.anode, els.pollutant, els.field, els.q, els.prov, els.disputed, els.adjacent, els.reset];

  var rows = [];
  var allSummary = null;
  var sortCache = Object.create(null);  // "key:dir" → every row in that order; filtering keeps the order
  var filtered = [];
  var table = null;
  var meta = null;
  var state = C.decodeState(window.location.search);
  var typingCommit = false;             // the last URL update came from the search box (replace, not push)

  function option(value, label, title) { return h('option', { value: value, title: title || null, text: label }); }

  function ensureOption(select, value) {
    if (!value) return;
    for (var i = 0; i < select.options.length; i++) if (select.options[i].value === value) return;
    // A shared link may name something this snapshot lacks: keep it selectable, shown short, with a zero count.
    var label = value === C.NONE ? '(none)' : C.clipWords(value.replace(C.PROBE_PREFIX, 'probe: '), 8).slice(0, 80);
    U.append(select, option(value, label + ' (0)'));
  }

  function fillSelects() {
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

    // Field options carry the field's description (from meta.fields, i.e. the ontology) and its unit.
    var fieldCounts = Object.create(null);
    rows.forEach(function (r) { fieldCounts[r.v.field] = (fieldCounts[r.v.field] || 0) + 1; });
    var fields = (meta && meta.fields) || {};
    var listed = Object.create(null);
    Object.keys(fields).forEach(function (k) {
      if (!fieldCounts[k]) return;
      listed[k] = true;
      var f = C.fieldHelp(k, meta);
      var label = k + ' — ' + f.description + (f.unit ? ' [' + f.unit + ']' : '') + total(fieldCounts[k]);
      U.append(els.field, option(k, label, f.description || null));
    });
    Object.keys(fieldCounts).sort().forEach(function (k) {
      if (listed[k] || k === 'other') return;
      U.append(els.field, option(k, k + total(fieldCounts[k])));
    });
    if (fieldCounts.other) {
      var o = C.fieldHelp('other', meta).description;
      U.append(els.field, option('other', 'other — ' + o + total(fieldCounts.other), o));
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
      sort: state.sort, dir: state.dir, page: 1, size: state.size
    };
  }

  // Sorting by value across fields mixes units (% next to min-1): say so until a field is chosen.
  function updateHint() {
    if (els.hint) els.hint.hidden = !(state.sort === 'value' && !state.field);
  }

  function sortedRows() {
    var key = state.sort + ':' + state.dir;
    if (!sortCache[key]) sortCache[key] = C.sortRows(rows, state.sort, state.dir);
    return sortCache[key];
  }

  function fmt(n) { return n.toLocaleString('en-US'); }

  function render() {
    updateHint();
    filtered = C.filterRows(sortedRows(), state);
    var s = C.summarize(filtered);
    U.clear(els.count);
    U.append(els.count, [
      'Showing ', h('strong', { text: fmt(s.values) }), ' of ' + fmt(allSummary.values) + ' values from ',
      h('strong', { text: fmt(s.papers) }), s.papers === 1 ? ' paper' : ' papers',
      s.disputed ? ' · ' + fmt(s.disputed) + ' under review (' + fmt(s.disputedValue) + ' on the number, '
        + fmt(s.disputedSetup) + ' on the run’s setup)' : ''
    ]);
    var shown = table.setRows(filtered, state.page, state.size);
    if (shown !== state.page) {            // a page past the end (an old link, fewer rows now): show the last one
      state.page = shown;
      commit('replace');
    }
    els.csv.textContent = 'Download CSV (' + fmt(filtered.length) + (filtered.length === 1 ? ' value)' : ' values)');
    els.csv.disabled = !filtered.length;
  }

  // mode: 'push' (a new history entry), 'replace', or 'typing' (push the first time, then replace while typing).
  function commit(mode) {
    var qs = C.encodeState(state);
    var url = window.location.pathname + qs + window.location.hash;
    var replace = mode === 'replace' || (mode === 'typing' && typingCommit);
    typingCommit = mode === 'typing';
    if (qs !== window.location.search && !(qs === '' && window.location.search === '?')) {
      if (replace) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
  }

  // Any filter change: back to page 1.
  function onChange(mode) {
    state = readControls();
    commit(mode);
    render();
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }

  function showMeta(papers) {
    U.clear(els.meta);
    var bits = [];
    if (meta.generated_at) bits.push('snapshot ' + String(meta.generated_at).slice(0, 10));
    if (meta.vault_commit) bits.push('vault ' + meta.vault_commit);
    if (meta.ontology_version) bits.push('ontology v' + meta.ontology_version);
    var fb = meta.flag_batch || {};
    if (fb.name) {
      bits.push('“under review” flags from arbitration batch ' + fb.name + (fb.status ? ' (' + fb.status + ')' : ''));
    }
    // Every paper, including those without values, is reachable from the paper list.
    U.append(els.meta, [bits.join(' · '), bits.length ? ' · ' : '',
      h('a', { href: '/papers/', text: papers.length + (papers.length === 1 ? ' paper' : ' papers') })]);
    if (meta.disclaimer) els.disclaimer.textContent = C.clipWords(meta.disclaimer);
  }

  function downloadCsv() {
    if (!filtered.length) return;
    U.downloadText(C.toCsv(filtered.map(function (r) { return r.v; })), C.csvFilename(state, new Date()),
      'text/csv;charset=utf-8');
  }

  // The search text of every row, built in small slices while the browser is idle, so the first search is instant.
  function warmIndex() {
    var next = 0;
    var idle = window.requestIdleCallback || function (fn) { return setTimeout(function () {
      fn({ timeRemaining: function () { return 8; } });
    }, 50); };
    function step(deadline) {
      do { next = C.indexRows(rows, next, 100); } while (next < rows.length && deadline.timeRemaining() > 4);
      if (next < rows.length) idle(step);
    }
    idle(step);
  }

  // Before the data: the controls show the URL's state, the table its head and a reserved, loading body.
  updateHint();
  setControls(state);
  table = new U.ValueTable({
    container: els.table,
    columns: ['toggle', 'paper', 'anode', 'pollutant', 'field', 'value', 'conditions', 'page', 'figtable', 'prov',
      'source'],
    sort: state.sort, dir: state.dir, page: state.page, pageSize: state.size, presorted: true, pagerAlways: true,
    caption: 'Extracted values',
    onSort: function (key, dir) {
      state.sort = key;
      state.dir = dir;
      state.page = 1;
      commit('push');
      render();
    },
    onPage: function (page, size) {
      state.page = page;
      state.size = size;
      commit('push');
    }
  });

  function init(data) {
    meta = data.meta;
    rows = C.prepare(data.values, data.papers);
    allSummary = C.summarize(rows);
    table.setMeta(meta);
    fillSelects();
    showMeta(data.papers);
    setControls(state);
    controls.forEach(function (el) { el.disabled = false; });
    els.form.removeAttribute('aria-busy');
    render();
    els.table.classList.remove('loading');
    document.body.setAttribute('data-ready', 'true');
    warmIndex();

    [els.anode, els.pollutant, els.field, els.prov, els.disputed, els.adjacent].forEach(function (el) {
      el.addEventListener('change', function () { onChange('push'); });
    });
    els.q.addEventListener('input', debounce(function () { onChange('typing'); }, SEARCH_DELAY));
    els.form.addEventListener('submit', function (e) { e.preventDefault(); onChange('push'); });
    els.csv.addEventListener('click', downloadCsv);
    els.reset.addEventListener('click', function () {
      state = Object.assign({}, C.DEFAULT_STATE, { size: state.size });
      setControls(state);
      table.setSort('', 'asc', true);
      commit('push');
      render();
    });
    window.addEventListener('popstate', function () {
      state = C.decodeState(window.location.search);
      typingCommit = false;
      setControls(state);
      table.setSort(state.sort, state.dir, true);
      render();
    });
  }

  // Nothing to filter or download: say so in the notice, keep the filters off, drop the dead download links.
  function fail(phase) {
    return function (err) {
      U.dataError(els.table, err, phase);
      els.table.classList.remove('loading');
      els.count.textContent = '';
      Array.prototype.forEach.call(els.form.elements, function (el) { el.disabled = true; });
      els.form.setAttribute('aria-disabled', 'true');
      els.csv.disabled = true;
      U.clear(els.notice);
      U.append(els.notice, [h('strong', { text: 'Reference extractions, not gold. ' }),
        phase === 'render' ? 'The snapshot loaded but could not be displayed (see below).'
          : 'The data snapshot could not be loaded, so there is nothing to browse yet (see below).']);
      if (phase !== 'render') els.downloads.hidden = true;
      document.body.setAttribute('data-ready', 'error');
    };
  }

  U.loadData().then(function (data) {
    try { init(data); } catch (err) { fail('render')(err); }
  }, fail('load'));
})();
