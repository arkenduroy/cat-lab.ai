/*
 * Cat Lab static site: DOM helpers shared by the browser (/browse/), the paper pages and the paper list.
 * Every data string reaches the page through textContent / createTextNode / setAttribute; never through HTML parsing.
 */
(function () {
  'use strict';
  var C = window.CatLab;

  // h('a', {href: …, class: …}, [children]) — attributes are set one by one; hrefs must pass isSafeHref.
  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = String(v);
        else if (k === 'text') el.textContent = String(v);
        else if (k === 'hidden') el.hidden = true;
        else if (k === 'href') { if (C.isSafeHref(String(v))) el.setAttribute('href', String(v)); }
        else el.setAttribute(k, v === true ? '' : String(v));
      });
    }
    append(el, children);
    return el;
  }

  // Appends strings (as text nodes), nodes, and arrays of either, nested to any depth.
  function append(el, children) {
    if (children === null || children === undefined || children === false || children === '') return el;
    if (Array.isArray(children)) {
      children.forEach(function (c) { append(el, c); });
      return el;
    }
    el.appendChild(children instanceof Node ? children : document.createTextNode(String(children)));
    return el;
  }

  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function fetchJson(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
      return r.json();
    });
  }

  // {values, papers, meta} from /dataset/*.json (the site is served at a domain root: cat-lab.ai or a local server).
  function loadData() {
    return Promise.all([fetchJson('/dataset/values.json'), fetchJson('/dataset/papers.json'),
      fetchJson('/dataset/meta.json')])
      .then(function (res) {
        if (!Array.isArray(res[0]) || !Array.isArray(res[1]) || !res[2] || typeof res[2] !== 'object') {
          throw new Error('the data files do not have the expected shape');
        }
        return { values: res[0], papers: res[1], meta: res[2] };
      });
  }

  // The digitised figures of dataset/figures.json as a list; [] when the snapshot has none. Never rejects: the
  // figures are an addition to a page, not its content. With meta given, the file is requested only when meta.json
  // counts digitised figures (snapshots without them have no such file).
  function loadFigures(meta) {
    if (meta && !(Number.isInteger(meta.n_figures_digitised) && meta.n_figures_digitised > 0)) {
      return Promise.resolve([]);
    }
    return fetchJson('/dataset/figures.json').then(C.figureList, function () { return []; });
  }

  // Shown when the data cannot be fetched (phase 'load') or the page fails while drawing it (phase 'render').
  function dataError(container, err, phase) {
    clear(container);
    if (window.console && err) window.console.error(err);
    var proto = window.location.protocol === 'file:';
    if (phase === 'render') {
      append(container, h('div', { class: 'panel notice warn', role: 'alert' }, [
        h('h2', { text: 'The data loaded but could not be displayed.' }),
        h('p', { text: 'Please report this with the page address. (' + (err && err.message ? err.message : err) + ')' })
      ]));
      return;
    }
    append(container, h('div', { class: 'panel notice warn', role: 'alert' }, [
      h('h2', { text: 'The data snapshot could not be loaded.' }),
      h('p', { text: proto
        ? 'Browsers do not let a page read files directly from disk. Serve the folder over HTTP, e.g. '
          + '`python3 -m http.server 8765` in the repository root, then open http://localhost:8765/browse/.'
        : 'The files in dataset/ are missing or unreadable. (' + (err && err.message ? err.message : err) + ')' })
    ]));
  }

  // Saves text as a file: Blob + object URL + <a download>. The URL is made here, never taken from data.
  function downloadText(text, filename, type) {
    var blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.setAttribute('href', url);
    a.setAttribute('download', filename);
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  function badge(text, cls, title) { return h('span', { class: 'badge ' + (cls || ''), title: title || null, text: text }); }

  // The badge of a cited or digitised value; null for a reported one.
  function provenanceBadgeEl(v) {
    var b = C.provenanceBadge(v);
    return b ? badge(b.label, b.cls, b.title) : null;
  }

  function disputeBadgeEl(d) {
    var b = C.disputeBadge(d);
    if (!b) return null;
    return badge(b.label, b.cls, b.title);
  }

  function doiLink(doi, text) {
    var url = C.doiUrl(doi);
    if (!url) return h('span', { class: 'muted', text: '—' });
    return h('a', { href: url, target: '_blank', rel: 'noopener', class: 'doi', title: 'https://doi.org/' + doi },
      text || 'doi ↗');
  }

  var seq = 0;
  var openTip = null;                // the one column explanation that is open, if any

  /*
   * A column explanation: a small ⓘ button that shows the text on hover, focus or tap, and the same text as the
   * accessible description of the button and of the header's sort buttons (aria-describedby). The text opens in a
   * fixed-position box placed from the button's position and kept inside the viewport (CatLab.placeTip), so a table's
   * horizontal scroller never cuts it off. The pointer can move onto the open box (it closes 200 ms after the pointer
   * leaves both), and Escape closes it wherever the focus is. Returns {nodes, id}.
   */
  function infoTip(text, label) {
    var id = 'tip' + (++seq);
    var tip = h('span', { class: 'tip-pop', id: id, role: 'tooltip', hidden: true, text: text });
    var btn = h('button', { type: 'button', class: 'tip-btn', 'aria-label': 'About ' + label,
      'aria-describedby': id, 'aria-expanded': 'false' }, h('span', { 'aria-hidden': 'true', text: 'ⓘ' }));
    var shownAt = 0;
    var hideTimer = null;
    var self = { hide: hide };
    function place() {
      var r = btn.getBoundingClientRect();
      var vw = document.documentElement.clientWidth || window.innerWidth;
      var vh = window.innerHeight;
      if (r.bottom < 0 || r.top > vh) { hide(); return; }          // the header scrolled out of view
      var pos = C.placeTip({ left: r.left, top: r.top, bottom: r.bottom },
        { width: tip.offsetWidth, height: tip.offsetHeight }, { width: vw, height: vh });
      tip.style.left = pos.left + 'px';                             // CSSOM, not a style attribute: CSP-safe
      tip.style.top = pos.top + 'px';
    }
    function onKey(e) { if (e.key === 'Escape' || e.key === 'Esc') hide(); }
    function onMove() { if (!tip.hidden) place(); }
    function show() {
      clearTimeout(hideTimer);
      if (!tip.hidden) return;
      if (openTip && openTip !== self) openTip.hide();
      openTip = self;
      tip.hidden = false;
      place();
      shownAt = Date.now();
      btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('scroll', onMove, true);              // also the table's own horizontal scroller
      window.addEventListener('resize', onMove);
    }
    function hide() {
      clearTimeout(hideTimer);
      if (tip.hidden) return;
      tip.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      if (openTip === self) openTip = null;
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    }
    function hideSoon() {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(function () { if (document.activeElement !== btn) hide(); }, 200);
    }
    btn.addEventListener('focus', show);
    btn.addEventListener('blur', hide);
    btn.addEventListener('mouseenter', show);
    btn.addEventListener('mouseleave', hideSoon);
    tip.addEventListener('mouseenter', function () { clearTimeout(hideTimer); });
    tip.addEventListener('mouseleave', hideSoon);
    // A tap focuses and clicks at once: only a later click closes what the focus opened.
    btn.addEventListener('click', function () { if (tip.hidden) show(); else if (Date.now() - shownAt > 400) hide(); });
    return { nodes: [btn, tip], id: id };
  }

  /* ---------- the value table ---------- */

  // help: the key of the column's explanation (CatLab.columnHelp; meta.columns when the export has it).
  var COLUMNS = {
    toggle: { head: 'Details', srOnly: true, cls: 'c-toggle', help: 'quote' },
    paper: { head: 'Paper', sort: ['paper', 'year'], sortLabels: ['Paper', 'year'], cls: 'c-paper', help: 'paper' },
    anode: { head: 'Anode / catalyst', sort: ['anode'], cls: 'c-anode', help: 'anode' },
    pollutant: { head: 'Pollutant', sort: ['pollutant'], cls: 'c-pollutant', help: 'pollutant' },
    field: { head: 'Field / quantity', sort: ['field'], cls: 'c-field', help: 'field' },
    quantity: { head: 'Quantity', sort: ['field'], cls: 'c-field', help: 'field' },
    value: { head: 'Value', sort: ['value'], cls: 'c-value', help: 'value' },
    conditions: { head: 'Conditions', cls: 'c-cond', help: 'conditions' },
    run: { head: 'Run / conditions', cls: 'c-run', help: 'run' },
    page: { head: 'Page', sort: ['page'], cls: 'c-page', help: 'page' },
    figtable: { head: 'Fig / Table', sort: ['figtable'], cls: 'c-fig', help: 'figure_table' },
    prov: { head: 'Provenance', sort: ['prov'], cls: 'c-prov', help: 'provenance' },
    source: { head: 'Source', cls: 'c-source', help: 'source' }
  };

  /*
   * new ValueTable({container, columns, caption, meta, sort, dir, onSort, presorted, page, pageSize, onPage,
   *                 pagerAlways, emptyText, loadingText, disputeNotes, locInValue})
   * .setRows(rows, page) with rows from CatLab.prepare (already filtered; already sorted when presorted, i.e. when
   * the caller sorts, as the browser does from its cache); .setSort(key, dir, deferRender); .goTo(page).
   * Only the current page's rows are in the DOM. Pager: first / previous / next / last, "page N of M", rows per page
   * (25 / 50 / 100); onPage(page, size) after the reader changes either.
   */
  function ValueTable(opts) {
    this.opts = opts;
    this.columns = opts.columns;
    this.meta = opts.meta || null;
    this.sort = opts.sort || '';
    this.dir = opts.dir || 'asc';
    this.page = opts.page || 1;
    this.size = opts.pageSize || C.DEFAULT_PAGE_SIZE;
    this.rows = [];
    this.sorted = [];
    this.open = Object.create(null);
    this.uid = 't' + (++seq);
    this.build();
  }

  ValueTable.prototype.build = function () {
    var self = this;
    this.table = h('table', { class: 'values' });
    if (this.opts.caption) append(this.table, h('caption', { class: 'sr-only', text: this.opts.caption }));
    var tr = h('tr');
    this.ths = {};
    this.tips = [];
    this.columns.forEach(function (key) {
      var col = COLUMNS[key];
      var help = C.columnHelp(col.help, self.meta);
      // The header's name is the column's name alone (not "Value About the Value column"): the explanation reaches
      // assistive technology as the description of the sort buttons and of the ⓘ.
      var th = h('th', { scope: 'col', class: col.cls, 'aria-label': col.head });
      var tip = help ? infoTip(help, col.head === 'Details' ? 'the details column' : 'the ' + col.head + ' column')
        : null;
      if (tip) self.tips.push({ th: th, pop: tip.nodes[1], help: col.help });
      if (col.srOnly) append(th, h('span', { class: 'sr-only', text: col.head }));
      else if (!col.sort) append(th, h('span', { class: 'th-label', text: col.head }));
      else {
        col.sort.forEach(function (sk, i) {
          var label = col.sortLabels ? col.sortLabels[i] : col.head;
          var btn = h('button', { type: 'button', class: 'sort', 'data-sort': sk,
            'aria-describedby': tip ? tip.id : null }, [label, h('span', { class: 'ind', 'aria-hidden': 'true' })]);
          btn.addEventListener('click', function () { self.toggleSort(sk); });
          append(th, btn);
          self.ths[sk] = { th: th, btn: btn };
        });
      }
      if (tip) append(th, tip.nodes);
      append(tr, th);
    });
    append(this.table, h('thead', null, tr));
    this.tbody = h('tbody');
    append(this.tbody, h('tr', { class: 'empty loading' }, h('td', { colspan: this.columns.length },
      this.opts.loadingText || 'Loading the values…')));
    append(this.table, this.tbody);
    this.buildPager();
    // A hidden-until-focused shortcut to the pager below the table: after a page change the focus is on the table,
    // so Next is two keystrokes away instead of a Tab through every row.
    this.skipPager = h('button', { type: 'button', class: 'skip-pager', hidden: true },
      'Skip to the page controls');
    this.skipPager.addEventListener('click', function () {
      var target = [self.pgNext, self.pgPrev, self.pgSize].filter(function (b) { return !b.disabled; })[0];
      if (target) target.focus();
    });
    // The focus target after a page change: a named region, so a screen reader says which table it is in.
    this.wrap = h('div', { class: 'table-wrap', tabindex: '-1', role: 'region',
      'aria-label': this.opts.caption || 'Values' }, [this.skipPager, this.table]);
    // Announces the page after the reader moves to another one (filter results are announced by the page's own
    // status line).
    this.live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    clear(this.opts.container);
    append(this.opts.container, [this.wrap, this.pager, this.live]);
    this.renderHeader();
  };

  // The header's explanations follow meta.columns once meta.json has arrived (the head is drawn before the data).
  ValueTable.prototype.setMeta = function (meta) {
    this.meta = meta;
    this.tips.forEach(function (t) {
      var help = C.columnHelp(t.help, meta);
      if (!help) return;
      t.pop.textContent = help;
    });
  };

  ValueTable.prototype.buildPager = function () {
    var self = this;
    var label = (this.opts.caption || 'Values') + ': pages';
    // Visible word plus " page" for screen readers: the accessible name ("Previous page") contains the visible
    // label, and the arrows are decoration.
    function btn(before, word, after, fn) {
      var b = h('button', { type: 'button', class: 'btn pg' }, [
        before ? h('span', { 'aria-hidden': 'true', text: before + ' ' }) : null, word,
        h('span', { class: 'sr-only', text: ' page' }),
        after ? h('span', { 'aria-hidden': 'true', text: ' ' + after }) : null
      ]);
      b.addEventListener('click', function () { fn(); });
      return b;
    }
    this.pgFirst = btn('«', 'First', '', function () { self.goTo(1, true); });
    this.pgPrev = btn('‹', 'Previous', '', function () { self.goTo(self.page - 1, true); });
    this.pgNext = btn('', 'Next', '›', function () { self.goTo(self.page + 1, true); });
    this.pgLast = btn('', 'Last', '»', function () { self.goTo(self.info.pages, true); });
    this.pgStatus = h('span', { class: 'pager-status' });
    var sid = this.uid + '-size';
    this.pgSize = h('select', { id: sid, class: 'pg-size' }, C.PAGE_SIZES.map(function (n) {
      return h('option', { value: String(n), text: String(n) });
    }));
    this.pgSize.value = String(this.size);
    // A new page size keeps the first row in view and the focus on the select (no change of context on input).
    this.pgSize.addEventListener('change', function () {
      var size = parseInt(self.pgSize.value, 10);
      var start = self.info ? self.info.start : 0;
      self.size = size;
      self.page = C.pageForRow(start, size);
      self.render();
      self.announce();
      if (self.opts.onPage) self.opts.onPage(self.page, self.size);
    });
    this.pgSizeWrap = h('label', { class: 'pg-size-label', for: sid }, ['Rows per page ', this.pgSize]);
    this.pgButtons = h('div', { class: 'pg-buttons' }, [this.pgFirst, this.pgPrev, this.pgStatus, this.pgNext,
      this.pgLast]);
    this.pager = h('nav', { class: 'pager', 'aria-label': label, hidden: true }, [this.pgButtons, this.pgSizeWrap]);
  };

  ValueTable.prototype.toggleSort = function (key) {
    var dir = this.sort === key && this.dir === 'asc' ? 'desc' : 'asc';
    this.sort = key;
    this.dir = dir;
    this.renderHeader();
    if (this.opts.onSort) this.opts.onSort(this.sort, this.dir);     // the caller re-sorts and calls setRows
    else { this.sorted = C.sortRows(this.rows, this.sort, this.dir); this.page = 1; this.render(); }
  };

  // deferRender: the caller is about to call setRows anyway, so skip the extra re-sort.
  ValueTable.prototype.setSort = function (key, dir, deferRender) {
    this.sort = key || '';
    this.dir = dir === 'desc' ? 'desc' : 'asc';
    this.renderHeader();
    if (deferRender) return;
    this.sorted = this.opts.presorted ? this.rows : C.sortRows(this.rows, this.sort, this.dir);
    this.render();
  };

  ValueTable.prototype.renderHeader = function () {
    var self = this;
    var seen = [];
    Object.keys(this.ths).forEach(function (sk) {
      var o = self.ths[sk];
      var active = sk === self.sort;
      o.btn.querySelector('.ind').textContent = active ? (self.dir === 'asc' ? ' ▲' : ' ▼') : ' ⇅';
      o.btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      o.btn.setAttribute('title', 'Sort by ' + o.btn.firstChild.textContent
        + (active ? (self.dir === 'asc' ? ' (ascending; click for descending)' : ' (descending; click for ascending)')
          : ''));
      if (seen.indexOf(o.th) < 0) { o.th.removeAttribute('aria-sort'); seen.push(o.th); }
    });
    if (this.ths[this.sort]) {
      this.ths[this.sort].th.setAttribute('aria-sort', this.dir === 'asc' ? 'ascending' : 'descending');
    }
  };

  // rows: filtered (and, when presorted, sorted) rows; page: the 1-based page to show (clamped). Returns the page.
  ValueTable.prototype.setRows = function (rows, page, size) {
    this.rows = rows;
    this.sorted = this.opts.presorted ? rows : C.sortRows(rows, this.sort, this.dir);
    if (size) { this.size = size; this.pgSize.value = String(size); }
    this.page = page || 1;
    this.render();
    return this.page;
  };

  // Says which rows are shown (the live region), after the reader moved to another page or changed the page size.
  ValueTable.prototype.announce = function () {
    var i = this.info;
    this.live.textContent = 'Page ' + i.page + ' of ' + i.pages + ': rows ' + (i.total ? i.start + 1 : 0) + ' to '
      + i.end + ' of ' + i.total + '.';
  };

  // Moves to another page; fromPager: the reader asked for it, so announce it and move focus to the table.
  ValueTable.prototype.goTo = function (page, fromPager) {
    this.page = page;
    this.render();
    if (!fromPager) return;
    this.announce();
    this.wrap.focus({ preventScroll: true });
    this.wrap.scrollIntoView({ block: 'start' });
    if (this.opts.onPage) this.opts.onPage(this.page, this.size);
  };

  ValueTable.prototype.render = function () {
    var i = C.paginate(this.sorted.length, this.page, this.size);
    this.info = i;
    this.page = i.page;
    var frag = document.createDocumentFragment();
    for (var k = i.start; k < i.end; k++) {
      var pair = this.renderRow(this.sorted[k]);
      frag.appendChild(pair[0]);
      frag.appendChild(pair[1]);
    }
    clear(this.tbody);
    if (!i.total) {
      frag.appendChild(h('tr', { class: 'empty' }, h('td', { colspan: this.columns.length },
        this.opts.emptyText || 'No values match these filters.')));
    }
    this.tbody.appendChild(frag);
    // The size select alone is worth showing in the browser (pagerAlways); elsewhere only when there are pages.
    this.pager.hidden = !(i.pages > 1 || (this.opts.pagerAlways && i.total > C.PAGE_SIZES[0]));
    this.pgButtons.hidden = i.pages <= 1;
    this.skipPager.hidden = this.pager.hidden;
    this.pgFirst.disabled = this.pgPrev.disabled = i.page <= 1;
    this.pgNext.disabled = this.pgLast.disabled = i.page >= i.pages;
    this.pgStatus.textContent = 'Page ' + i.page + ' of ' + i.pages;
    this.pgSize.value = String(this.size);
  };

  ValueTable.prototype.renderRow = function (r) {
    var self = this;
    var v = r.v;
    var meta = this.meta;
    var detailId = this.uid + '-d' + r.idx;
    var isOpen = !!this.open[r.idx];
    var cls = ['vrow'];
    if (v.disputed === true) cls.push('disputed');
    if (v.provenance === 'cited') cls.push('cited');
    if (C.isDigitised(v)) cls.push('digitised');
    var tr = h('tr', { class: cls.join(' ') });
    var detail = h('tr', { class: 'detail', id: detailId, hidden: !isOpen });
    var btn = null;
    this.columns.forEach(function (key) {
      var td = h('td', { class: COLUMNS[key].cls });
      switch (key) {
        case 'toggle':
          btn = h('button', { type: 'button', class: 'expand', 'aria-expanded': isOpen ? 'true' : 'false',
            'aria-controls': detailId, title: 'Quote and details',
            'aria-label': 'Quote and details for ' + (v.quantity || v.field || 'value') + ' ' + C.formatValue(v) });
          btn.textContent = isOpen ? '−' : '+';
          append(td, btn);
          break;
        case 'paper':
          append(td, [
            h('a', { href: C.paperHref(v), title: r.p && r.p.title ? C.clipWords(r.p.title) : null },
              [v.first_author || v.doc_id, v.year ? ' ' + v.year : '']),
            r.adjacent ? [' ', badge('adjacent', 'tag', 'Adjacent to the core scope; kept for context')] : null
          ]);
          break;
        case 'anode': {
          // The run label (run_label / anode_label) names the run, not the electrode: it is shown in the details only.
          if (v.anode) append(td, h('span', { text: C.anodeText(v) }));
          else append(td, h('span', { class: 'muted', text: '—' }));
          var ad = C.anodeDetail(v);
          if (ad) append(td, h('div', { class: 'sub', text: ad }));
          break;
        }
        case 'pollutant': {
          var pi = C.pollutantInfo(v);
          if (!pi.name) append(td, h('span', { class: 'muted', text: '—' }));
          else if (pi.probeOnly) append(td, [pi.name, ' ', badge('probe', 'tag probe', '•OH probe / spin trap')]);
          else {
            append(td, pi.name);
            if (pi.probe) append(td, h('div', { class: 'sub', text: 'probe: ' + pi.probe }));
          }
          break;
        }
        case 'field': {
          var fh = C.fieldHelp(v.field, meta);
          append(td, [
            h('span', { text: v.quantity || v.field }),
            h('div', { class: 'sub mono', text: v.field, title: fh.description || null }),
            v.headline === true ? badge('headline', 'tag head', 'The paper’s headline value for this field') : null
          ]);
          break;
        }
        case 'quantity':
          append(td, [
            h('span', { text: v.quantity || v.field }),
            v.headline === true ? [' ', badge('headline', 'tag head', 'The paper’s headline value for this field')]
              : null
          ]);
          break;
        case 'value': {
          append(td, h('span', { class: 'val', text: C.formatValue(v) }));
          var db = disputeBadgeEl(v.dispute);
          if (db) append(td, h('div', null, db));
          if (db && self.opts.disputeNotes && v.dispute.note) {
            append(td, h('div', { class: 'sub dispute-note', text: C.clipWords(v.dispute.note) }));
          }
          // Narrow screens (CSS shows it there and hides the page, figure / table and provenance columns): where the
          // number is printed, and its provenance, under the value itself.
          if (self.opts.locInValue) {
            append(td, h('div', { class: 'sub loc-narrow' }, [
              [C.pageLabel(v) || 'no page', C.figTable(v)].filter(Boolean).join(' · '), ' · ',
              provenanceBadgeEl(v) || h('span', { text: v.provenance || '—' })
            ]));
          } else if (C.provenanceBadge(v)) {
            // The browser hides its provenance column on narrow screens: a cited or digitised value says so here.
            append(td, h('div', { class: 'prov-narrow' }, provenanceBadgeEl(v)));
          }
          break;
        }
        case 'conditions': {
          var c = v.conditions || {};
          var compact = C.compactConditions(c);
          append(td, h('span', { class: 'cond', title: C.conditionTooltip(c, meta) || null,
            text: compact || (c.ctx ? c.ctx : '—') }));
          break;
        }
        case 'run': {
          var rc = v.conditions || {};
          var label = C.runLabel(v);
          var cc = C.compactConditions(rc);
          var tipText = C.conditionTooltip(rc, meta) || null;
          if (label) append(td, h('span', { class: 'run-label', title: tipText, text: label }));
          if (cc) append(td, h('div', { class: label ? 'sub' : 'cond', title: tipText, text: cc }));
          if (!label && !cc) append(td, h('span', { class: rc.ctx ? 'cond' : 'muted', title: tipText,
            text: rc.ctx ? rc.ctx : '—' }));
          if (rc.cid) append(td, h('div', { class: 'sub mono', text: String(rc.cid) }));
          break;
        }
        case 'page': {
          td.textContent = C.pageLabel(v) || '—';
          var qp = C.quotePageLabel(v);
          if (v.quote && qp && qp !== C.pageLabel(v)) append(td, h('div', { class: 'sub', text: 'quote ' + qp }));
          break;
        }
        case 'figtable':
          td.textContent = C.figTable(v) || '—';
          break;
        case 'prov':
          append(td, provenanceBadgeEl(v) || h('span', { class: 'muted', text: v.provenance || '—' }));
          break;
        case 'source':
          append(td, doiLink(v.doi));
          break;
        default:
          break;
      }
      append(tr, td);
    });
    var cell = h('td', { colspan: this.columns.length });
    append(detail, cell);
    var filled = false;
    function fill() { if (!filled) { append(cell, self.renderDetail(r)); filled = true; } }
    if (isOpen) fill();
    if (btn) {
      btn.addEventListener('click', function () {
        var nowOpen = detail.hidden;
        if (nowOpen) fill();
        detail.hidden = !nowOpen;
        btn.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
        btn.textContent = nowOpen ? '−' : '+';
        if (nowOpen) self.open[r.idx] = true; else delete self.open[r.idx];
      });
    }
    return [tr, detail];
  };

  ValueTable.prototype.renderDetail = function (r) {
    var v = r.v;
    var c = v.conditions || {};
    var meta = this.meta;
    var box = h('div', { class: 'detail-box' });
    var ql = C.quotePageLabel(v);
    if (v.quote) {
      var qs = C.quoteSourceText(v);
      if (qs) append(box, h('p', { class: 'sub quote-source', text: 'Quote from ' + qs + ':' }));
      append(box, h('blockquote', { class: 'quote' + (qs ? ' quote-' + v.quote_source : '') }, [
        '“' + C.clipWords(v.quote) + '”',
        h('span', { class: 'cite' }, [ql ? ' ' + ql : '', C.figTable(v) ? ' · ' + C.figTable(v) : ''])
      ]));
    } else {
      append(box, h('p', { class: 'muted small no-quote', text: C.noQuoteText(v) }));
    }
    // A digitised value: where on the figure it was read and how, in place of a quote, and the way to its figure page.
    var dig = C.digitisedRows(v);
    if (dig.length) {
      var figHref = C.figureHref(v.digitised.figure_id);
      append(box, h('div', { class: 'digitised-detail' }, [
        provenanceBadgeEl(v),
        h('span', { class: 'note', text: ' Read off ' + (v.figure ? C.clipWords(v.figure, 6) : 'a figure')
          + ' by the digitiser, not printed in the paper; under review until the owner confirms it.' }),
        h('dl', { class: 'kv' }, dig.map(function (pair) {
          return [h('dt', { text: pair[0] }), h('dd', { text: pair[1] })];
        })),
        figHref ? h('p', { class: 'fig-link' }, h('a', { href: figHref, text: 'Figure page' })) : null
      ]));
    }
    if (v.dispute) {
      var b = C.disputeBadge(v.dispute);
      append(box, h('div', { class: 'dispute-detail ' + b.cls }, [
        badge(b.label, b.cls),
        h('span', { class: 'note', text: ' ' + C.clipWords(v.dispute.note) }),
        h('div', { class: 'sub', text: 'Arbitration: ' + (v.dispute.class || 'unknown') + (v.dispute.item
          ? ' · item ' + v.dispute.item : '') + ' · scope: ' + (v.dispute.scope || 'value')
          + (b.setup ? ' (the flag is on the run’s setup, not the number)' : '')
          // a digitised value carries only a flag on its run's setup: the number itself came off the figure
          + (C.isDigitised(v) ? '. The review batch is pending; the run is shown as first extracted. The number itself '
            + 'was read off the figure.'
            : '. The review batch is pending; the value shown is the knowledge base’s, unchanged.') })
      ]));
    }
    var dl = h('dl', { class: 'kv' });
    function row(k, val, title) {
      if (val === null || val === undefined || val === '') return;
      append(dl, [h('dt', { text: k, title: title || null }), h('dd', null, val)]);
    }
    row('quantity', v.quantity);
    row('field', v.field + (v.unit ? ' · ' + v.unit : ''), C.fieldHelp(v.field, meta).description);
    row('qualifier', v.qualifier, C.columnHelp('qualifier', meta) || null);
    var bound = C.boundInfo(v);
    if (bound) row(bound.label, bound.text);
    row('run', C.runLabel(v));
    row('substrate', v.substrate);
    row('context', c.ctx);
    C.conditionList(c).forEach(function (pair) { row(pair[0], pair[1], C.conditionHelp(pair[2], meta).description); });
    row('figure / table', C.figTable(v));
    var pb = C.provenanceBadge(v);
    row('provenance', pb ? pb.detail : v.provenance);
    row('paper', h('span', null, [
      h('a', { href: C.paperHref(v) }, [v.first_author || v.doc_id, v.year ? ' ' + v.year : '']),
      v.journal ? ', ' + v.journal : '',
      ' · ',
      doiLink(v.doi, v.doi && C.isValidDoi(v.doi) ? 'doi:' + v.doi : null)
    ]));
    append(box, dl);
    return box;
  };

  window.CatLabUI = {
    h: h, append: append, clear: clear, fetchJson: fetchJson, loadData: loadData, loadFigures: loadFigures,
    dataError: dataError, badge: badge, disputeBadgeEl: disputeBadgeEl, provenanceBadgeEl: provenanceBadgeEl,
    doiLink: doiLink, downloadText: downloadText, infoTip: infoTip,
    ValueTable: ValueTable, COLUMNS: COLUMNS
  };
})();
