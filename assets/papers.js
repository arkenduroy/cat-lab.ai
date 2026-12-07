/*
 * Cat Lab static data browser: /papers/ — every paper in the snapshot, sortable, linking to its /paper/ page.
 * Filters and sort are mirrored in the URL (replaceState while typing, pushState for the other controls; back and
 * forward restore them), like the value browser.
 */
(function () {
  'use strict';
  var C = window.CatLab;
  var U = window.CatLabUI;
  var h = U.h;

  var $ = function (id) { return document.getElementById(id); };
  var els = { q: $('p-q'), type: $('p-type'), adjacent: $('p-adjacent'), values: $('p-values'), form: $('p-filters'),
    count: $('p-count'), table: $('p-table') };
  var COLS = [
    { key: 'paper', head: 'Paper' }, { key: 'title', head: 'Title' }, { key: 'journal', head: 'Journal' },
    { key: null, head: 'Type' }, { key: 'values', head: 'Values' }, { key: 'disputed', head: 'Flags' },
    { key: null, head: 'Source' }
  ];
  var papers = [];
  var state = Object.assign({}, C.PAPER_DEFAULT_STATE);
  var tbody = null;
  var buttons = {};

  function readControls() {
    return { q: els.q.value, type: els.type.value, adjacent: els.adjacent.checked, withValues: els.values.checked,
      sort: state.sort, dir: state.dir };
  }

  function setControls(s) {
    els.q.value = s.q;
    els.type.value = s.type;
    els.adjacent.checked = s.adjacent !== false;
    els.values.checked = !!s.withValues;
  }

  function commit(replace) {
    var qs = C.encodePaperState(state);
    var url = window.location.pathname + qs + window.location.hash;
    if (qs !== window.location.search && !(qs === '' && window.location.search === '?')) {
      if (replace) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
  }

  function onChange(replace) {
    state = readControls();
    commit(replace);
    render();
  }

  function row(p) {
    var flags = (p.n_disputed || 0);
    var paperFlags = Array.isArray(p.disputes) ? p.disputes.length : 0;
    var label = (p.first_author || p.doc_id) + (p.year ? ' ' + p.year : '');
    return h('tr', { class: 'vrow' }, [
      h('td', { class: 'c-paper' }, h('a', { href: C.paperHref(p), text: label })),
      h('td', { class: 'c-title' }, C.clipWords(p.title) || '—'),
      h('td', { class: 'c-journal' }, p.journal ? C.clipWords(p.journal) : '—'),
      h('td', { class: 'c-type' }, [
        h('span', { class: 'badge tag', text: p.type || 'paper' }),
        p.adjacent === true ? [' ', h('span', { class: 'badge tag adj', title: 'Adjacent to the core scope; kept for '
          + 'context', text: 'adjacent' })] : null
      ]),
      h('td', { class: 'c-num' }, p.n_values > 0 ? String(p.n_values) : h('span', { class: 'muted', text: '0' })),
      h('td', { class: 'c-num' }, flags || paperFlags ? [
        flags ? h('span', { title: 'values with a dispute flag', text: flags + ' on values' }) : null,
        flags && paperFlags ? h('br') : null,
        paperFlags ? h('span', { class: 'muted', title: 'flags on the paper’s categories',
          text: paperFlags + ' on categories' }) : null
      ] : h('span', { class: 'muted', text: '—' })),
      h('td', { class: 'c-source' }, U.doiLink(p.doi))
    ]);
  }

  function render() {
    var list = C.sortPapers(C.filterPapers(papers, state), state.sort, state.dir);
    U.clear(tbody);
    U.append(tbody, list.length ? list.map(row)
      : h('tr', { class: 'empty' }, h('td', { colspan: COLS.length, text: 'No papers match these filters.' })));
    U.clear(els.count);
    U.append(els.count, ['Showing ', h('strong', { text: String(list.length) }), ' of ' + papers.length + ' papers']);
    Object.keys(buttons).forEach(function (k) {
      var b = buttons[k];
      var active = k === state.sort;
      b.btn.querySelector('.ind').textContent = active ? (state.dir === 'asc' ? ' ▲' : ' ▼') : ' ⇅';
      b.btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) b.th.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
      else b.th.removeAttribute('aria-sort');
    });
  }

  function build() {
    var tr = h('tr');
    COLS.forEach(function (c) {
      var th = h('th', { scope: 'col' });
      if (!c.key) th.textContent = c.head;
      else {
        var btn = h('button', { type: 'button', class: 'sort', title: 'Sort by ' + c.head.toLowerCase() },
          [c.head, h('span', { class: 'ind', 'aria-hidden': 'true' })]);
        btn.addEventListener('click', function () {
          state.dir = state.sort === c.key && state.dir === 'asc' ? 'desc' : 'asc';
          state.sort = c.key;
          commit(false);
          render();
        });
        U.append(th, btn);
        buttons[c.key] = { th: th, btn: btn };
      }
      U.append(tr, th);
    });
    tbody = h('tbody');
    U.clear(els.table);
    U.append(els.table, h('div', { class: 'table-wrap' },
      h('table', { class: 'values papers' }, [h('caption', { class: 'sr-only', text: 'Papers' }), h('thead', null, tr),
        tbody])));
  }

  function fail(err) {
    U.dataError(els.table, err, 'load');
    els.count.textContent = '';
    Array.prototype.forEach.call(els.form.elements, function (el) { el.disabled = true; });
    document.body.setAttribute('data-ready', 'error');
  }

  U.fetchJson('/dataset/papers.json').then(function (data) {
    if (!Array.isArray(data)) throw new Error('papers.json is not a list');
    papers = data;
    state = C.decodePaperState(window.location.search);
    setControls(state);
    build();
    render();
    [els.type, els.adjacent, els.values].forEach(function (el) {
      el.addEventListener('change', function () { onChange(false); });
    });
    var t = null;
    els.q.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () { onChange(true); }, 150);
    });
    els.form.addEventListener('submit', function (e) { e.preventDefault(); onChange(false); });
    window.addEventListener('popstate', function () {
      state = C.decodePaperState(window.location.search);
      setControls(state);
      render();
    });
    document.body.setAttribute('data-ready', 'true');
  }).catch(fail);
})();
