/*
 * Cat Lab paper list: /papers/ — every paper in the snapshot, sortable by author, year, title, journal, anode (the
 * paper's alphabetically first anode; papers without one last), number of values and flags, linking to its /paper/
 * page and its DOI. Filters (search, anode, type, adjacent, only with values) and the sort are mirrored in the URL
 * (replaceState while typing, pushState for the other controls; back and forward restore them).
 */
(function () {
  'use strict';
  var C = window.CatLab;
  var U = window.CatLabUI;
  var h = U.h;
  var SEARCH_DELAY = 200;

  var $ = function (id) { return document.getElementById(id); };
  var els = { q: $('p-q'), anode: $('p-anode'), type: $('p-type'), adjacent: $('p-adjacent'), values: $('p-values'),
    form: $('p-filters'), count: $('p-count'), table: $('p-table') };
  var HELP = {
    paper: 'First author and year; opens the paper’s page with its values grouped by field.',
    title: 'Title of the paper as published.',
    journal: 'Journal the paper appeared in.',
    anode: 'Anode materials the paper studies; the sort uses the alphabetically first one, papers without an anode '
      + 'last.',
    type: 'Research paper, review, or context paper; “adjacent” papers sit next to the core scope.',
    values: 'Number of values extracted from the paper.',
    disputed: '“Under review” flags from arbitration that are still queued for review: on values, and on the '
      + 'paper’s categories.',
    source: 'Link to the paper by its DOI; the full text is not served here.'
  };
  var COLS = [
    { key: 'paper', sort: ['paper', 'year'], labels: ['Paper', 'year'], help: 'paper', cls: 'c-paper' },
    { key: 'title', sort: ['title'], labels: ['Title'], help: 'title', cls: 'c-title' },
    { key: 'journal', sort: ['journal'], labels: ['Journal'], help: 'journal', cls: 'c-journal' },
    { key: 'anode', sort: ['anode'], labels: ['Anodes'], help: 'anode', cls: 'c-anodes' },
    { key: 'type', labels: ['Type'], help: 'type', cls: 'c-type' },
    { key: 'values', sort: ['values'], labels: ['Values'], help: 'values', cls: 'c-num' },
    { key: 'disputed', sort: ['disputed'], labels: ['Flags'], help: 'disputed', cls: 'c-num' },
    { key: 'source', labels: ['Source'], help: 'source', cls: 'c-source' }
  ];
  var MAX_ANODES_SHOWN = 3;
  var papers = [];
  var state = Object.assign({}, C.PAPER_DEFAULT_STATE);
  var tbody = null;
  var buttons = {};
  var typingCommit = false;

  function readControls() {
    return { q: els.q.value, anode: els.anode.value, type: els.type.value, adjacent: els.adjacent.checked,
      withValues: els.values.checked, sort: state.sort, dir: state.dir };
  }

  function ensureOption(select, value) {
    if (!value) return;
    for (var i = 0; i < select.options.length; i++) if (select.options[i].value === value) return;
    U.append(select, h('option', { value: value, text: C.clipWords(value, 8).slice(0, 80) + ' (0)' }));
  }

  function setControls(s) {
    ensureOption(els.anode, s.anode);
    els.q.value = s.q;
    els.anode.value = s.anode;
    els.type.value = s.type;
    els.adjacent.checked = s.adjacent !== false;
    els.values.checked = !!s.withValues;
  }

  function fillAnodes() {
    U.append(els.anode, C.paperAnodeCounts(papers).map(function (a) {
      return h('option', { value: a[0], text: a[0] + ' (' + a[1] + (a[1] === 1 ? ' paper)' : ' papers)') });
    }));
    var none = papers.filter(function (p) { return !C.firstAnode(p); }).length;
    if (none) U.append(els.anode, h('option', { value: C.NONE, text: '(no anode recorded) (' + none + ')' }));
  }

  function commit(mode) {
    var qs = C.encodePaperState(state);
    var url = window.location.pathname + qs + window.location.hash;
    var replace = mode === 'typing' && typingCommit;
    typingCommit = mode === 'typing';
    if (qs !== window.location.search && !(qs === '' && window.location.search === '?')) {
      if (replace) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
  }

  function onChange(mode) {
    state = readControls();
    commit(mode);
    render();
  }

  function anodesCell(p) {
    var list = Array.isArray(p.anodes) ? p.anodes.filter(function (a) { return typeof a === 'string' && a; }) : [];
    if (!list.length) return h('span', { class: 'muted', text: '—' });
    var sorted = list.slice().sort(new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare);
    var shown = sorted.slice(0, MAX_ANODES_SHOWN).join(', ');
    var more = sorted.length - MAX_ANODES_SHOWN;
    return h('span', { title: sorted.length > MAX_ANODES_SHOWN ? sorted.join(', ') : null }, [shown,
      more > 0 ? h('span', { class: 'muted', text: ' +' + more }) : null]);
  }

  function row(p) {
    var flags = (p.n_disputed || 0);
    var paperFlags = Array.isArray(p.disputes) ? p.disputes.length : 0;
    var label = (p.first_author || p.doc_id) + (p.year ? ' ' + p.year : '');
    return h('tr', { class: 'vrow' }, [
      h('td', { class: 'c-paper' }, h('a', { href: C.paperHref(p), text: label })),
      h('td', { class: 'c-title' }, h('a', { href: C.paperHref(p), class: 'title-link',
        text: C.clipWords(p.title) || '—' })),
      h('td', { class: 'c-journal' }, p.journal ? C.clipWords(p.journal) : '—'),
      h('td', { class: 'c-anodes' }, anodesCell(p)),
      h('td', { class: 'c-type' }, [
        h('span', { class: 'badge tag', text: p.type || 'paper' }),
        p.adjacent === true ? [' ', h('span', { class: 'badge tag adj', title: 'Adjacent to the core scope; kept for '
          + 'context', text: 'adjacent' })] : null
      ]),
      h('td', { class: 'c-num' }, p.n_values > 0 ? String(p.n_values) : h('span', { class: 'muted', text: '0' })),
      h('td', { class: 'c-num' }, flags || paperFlags ? [
        flags ? h('span', { title: 'values under review', text: flags + ' on values' }) : null,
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
    var nv = list.reduce(function (n, p) { return n + (p.n_values > 0 ? p.n_values : 0); }, 0);
    U.append(els.count, ['Showing ', h('strong', { text: String(list.length) }), ' of ' + papers.length + ' papers',
      ' · ' + nv.toLocaleString('en-US') + ' values']);
    Object.keys(buttons).forEach(function (k) {
      var b = buttons[k];
      var active = k === state.sort;
      b.btn.querySelector('.ind').textContent = active ? (state.dir === 'asc' ? ' ▲' : ' ▼') : ' ⇅';
      b.btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.th.removeAttribute('aria-sort');
    });
    if (buttons[state.sort]) {
      buttons[state.sort].th.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
    }
  }

  function build() {
    var tr = h('tr');
    COLS.forEach(function (c) {
      // The header's name is the column's name alone; the explanation is the sort buttons' and the ⓘ's description.
      var th = h('th', { scope: 'col', class: c.cls, 'aria-label': c.labels[0] });
      var tip = U.infoTip(HELP[c.help], 'the ' + c.labels[0] + ' column');
      if (!c.sort) U.append(th, h('span', { class: 'th-label', text: c.labels[0] }));
      else {
        c.sort.forEach(function (sk, i) {
          var btn = h('button', { type: 'button', class: 'sort', title: 'Sort by ' + c.labels[i].toLowerCase(),
            'aria-describedby': tip.id }, [c.labels[i], h('span', { class: 'ind', 'aria-hidden': 'true' })]);
          btn.addEventListener('click', function () {
            state.dir = state.sort === sk && state.dir === 'asc' ? 'desc' : 'asc';
            state.sort = sk;
            commit('push');
            render();
          });
          U.append(th, btn);
          buttons[sk] = { th: th, btn: btn };
        });
      }
      U.append(th, tip.nodes);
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
    fillAnodes();
    state = C.decodePaperState(window.location.search);
    setControls(state);
    build();
    render();
    [els.anode, els.type, els.adjacent, els.values].forEach(function (el) {
      el.addEventListener('change', function () { onChange('push'); });
    });
    var t = null;
    els.q.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () { onChange('typing'); }, SEARCH_DELAY);
    });
    els.form.addEventListener('submit', function (e) { e.preventDefault(); onChange('push'); });
    window.addEventListener('popstate', function () {
      state = C.decodePaperState(window.location.search);
      typingCommit = false;
      setControls(state);
      render();
    });
    document.body.setAttribute('data-ready', 'true');
  }).catch(fail);
})();
