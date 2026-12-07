/*
 * Cat Lab static data browser: DOM helpers shared by the browser (/browse/), the paper pages and the paper list.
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

  function badge(text, cls, title) { return h('span', { class: 'badge ' + (cls || ''), title: title || null, text: text }); }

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

  /* ---------- the value table ---------- */

  var COLUMNS = {
    toggle: { head: 'Details', srOnly: true, cls: 'c-toggle' },
    paper: { head: 'Paper', sort: ['paper', 'year'], sortLabels: ['Paper', 'year'], cls: 'c-paper' },
    anode: { head: 'Anode / catalyst', sort: ['anode'], cls: 'c-anode' },
    pollutant: { head: 'Pollutant', sort: ['pollutant'], cls: 'c-pollutant' },
    field: { head: 'Field / quantity', sort: ['field'], cls: 'c-field' },
    value: { head: 'Value', sort: ['value'], cls: 'c-value' },
    conditions: { head: 'Conditions', cls: 'c-cond' },
    page: { head: 'Page', sort: ['page'], cls: 'c-page' },
    figtable: { head: 'Fig / Table', sort: ['figtable'], cls: 'c-fig' },
    prov: { head: 'Provenance', sort: ['prov'], cls: 'c-prov' },
    source: { head: 'Source', cls: 'c-source' }
  };

  var seq = 0;

  /*
   * new ValueTable({container, columns, sort, dir, onSort, caption, pageSize})
   * .setRows(rows) with rows from CatLab.prepare (already filtered); .setSort(key, dir).
   * Renders pageSize rows at a time with "show more" / "show all".
   */
  function ValueTable(opts) {
    this.opts = opts;
    this.columns = opts.columns;
    this.sort = opts.sort || '';
    this.dir = opts.dir || 'asc';
    this.pageSize = opts.pageSize || C.PAGE_SIZE;
    this.limit = this.pageSize;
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
    this.columns.forEach(function (key) {
      var col = COLUMNS[key];
      var th = h('th', { scope: 'col', class: col.cls });
      if (col.srOnly) append(th, h('span', { class: 'sr-only', text: col.head }));
      else if (!col.sort) th.textContent = col.head;
      else {
        col.sort.forEach(function (sk, i) {
          var label = col.sortLabels ? col.sortLabels[i] : col.head;
          var btn = h('button', { type: 'button', class: 'sort', 'data-sort': sk }, [
            label, h('span', { class: 'ind', 'aria-hidden': 'true' })
          ]);
          btn.addEventListener('click', function () { self.toggleSort(sk); });
          append(th, btn);
          self.ths[sk] = { th: th, btn: btn };
        });
      }
      append(tr, th);
    });
    append(this.table, h('thead', null, tr));
    this.tbody = h('tbody');
    append(this.table, this.tbody);
    this.more = h('div', { class: 'more', hidden: true });
    this.moreText = h('span', { class: 'muted' });
    var moreBtn = h('button', { type: 'button', class: 'btn' }, 'Show ' + this.pageSize + ' more');
    var allBtn = h('button', { type: 'button', class: 'btn ghost' }, 'Show all');
    moreBtn.addEventListener('click', function () { self.showMoreFromButton(self.limit + self.pageSize); });
    allBtn.addEventListener('click', function () { self.showMoreFromButton(self.sorted.length); });
    append(this.more, [this.moreText, moreBtn, allBtn]);
    // Announces rows added by "show more" / "show all"; stays in the page when the buttons are hidden.
    this.live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    this.wrap = h('div', { class: 'table-wrap', tabindex: '-1' }, this.table);
    clear(this.opts.container);
    append(this.opts.container, [this.wrap, this.more, this.live]);
    this.renderHeader();
  };

  // The button that was clicked disappears once every row is shown: keyboard focus then moves to the first new row
  // (its expand button) instead of falling back to the top of the page, and the new count is announced.
  ValueTable.prototype.showMoreFromButton = function (limit) {
    var first = this.rendered;
    this.showMore(limit);
    this.live.textContent = 'Showing ' + this.rendered + ' of ' + this.sorted.length + ' rows.';
    if (!this.more.hidden) return;
    var tr = this.tbody.querySelectorAll('tr.vrow')[first];
    var target = tr ? tr.querySelector('button.expand, a[href]') : null;
    (target || this.wrap).focus();
  };

  ValueTable.prototype.toggleSort = function (key) {
    var dir = this.sort === key && this.dir === 'asc' ? 'desc' : 'asc';
    this.setSort(key, dir);
    if (this.opts.onSort) this.opts.onSort(this.sort, this.dir);
  };

  // deferRender: the caller is about to call setRows anyway, so skip the extra re-sort.
  ValueTable.prototype.setSort = function (key, dir, deferRender) {
    this.sort = key || '';
    this.dir = dir === 'desc' ? 'desc' : 'asc';
    this.renderHeader();
    if (!deferRender) this.resort();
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

  ValueTable.prototype.setRows = function (rows) {
    this.rows = rows;
    this.limit = this.pageSize;
    this.resort();
  };

  ValueTable.prototype.resort = function () {
    this.sorted = C.sortRows(this.rows, this.sort, this.dir);
    clear(this.tbody);
    this.rendered = 0;
    this.showMore(this.limit);
    if (!this.sorted.length) {
      append(this.tbody, h('tr', { class: 'empty' }, h('td', { colspan: this.columns.length },
        this.opts.emptyText || 'No values match these filters.')));
    }
  };

  ValueTable.prototype.showMore = function (limit) {
    this.limit = Math.min(Math.max(limit, this.pageSize), Math.max(this.sorted.length, this.pageSize));
    var frag = document.createDocumentFragment();
    var end = Math.min(this.limit, this.sorted.length);
    for (var i = this.rendered; i < end; i++) {
      var pair = this.renderRow(this.sorted[i]);
      frag.appendChild(pair[0]);
      frag.appendChild(pair[1]);
    }
    this.tbody.appendChild(frag);
    this.rendered = end;
    var rest = this.sorted.length - end;
    this.more.hidden = rest <= 0;
    this.moreText.textContent = 'Displaying ' + end + ' of ' + this.sorted.length + ' rows.';
  };

  ValueTable.prototype.renderRow = function (r) {
    var self = this;
    var v = r.v;
    var detailId = this.uid + '-d' + r.idx;
    var isOpen = !!this.open[r.idx];
    var cls = ['vrow'];
    if (v.disputed === true) cls.push('disputed');
    if (v.provenance === 'cited') cls.push('cited');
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
        case 'field':
          append(td, [
            h('span', { text: v.quantity || v.field }),
            h('div', { class: 'sub mono', text: v.field }),
            v.headline === true ? badge('headline', 'tag head', 'The paper’s headline value for this field') : null
          ]);
          break;
        case 'value': {
          append(td, h('span', { class: 'val', text: C.formatValue(v) }));
          var db = disputeBadgeEl(v.dispute);
          if (db) append(td, h('div', null, db));
          break;
        }
        case 'conditions': {
          var c = v.conditions || {};
          var compact = C.compactConditions(c);
          append(td, h('span', { class: 'cond', title: c.ctx || null, text: compact || (c.ctx ? c.ctx : '—') }));
          break;
        }
        case 'page':
          td.textContent = C.pageLabel(v) || '—';
          break;
        case 'figtable':
          td.textContent = C.figTable(v) || '—';
          break;
        case 'prov':
          if (v.provenance === 'cited') append(td, badge('cited', 'cited', 'Attributed by the paper to another work'));
          else append(td, h('span', { class: 'muted', text: v.provenance || '—' }));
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
    var box = h('div', { class: 'detail-box' });
    var ql = C.quotePageLabel(v);
    if (v.quote) {
      append(box, h('blockquote', { class: 'quote' }, [
        '“' + C.clipWords(v.quote) + '”',
        h('span', { class: 'cite' }, [ql ? ' ' + ql : '', C.figTable(v) ? ' · ' + C.figTable(v) : ''])
      ]));
    } else {
      append(box, h('p', { class: 'muted small no-quote', text: C.noQuoteText(v) }));
    }
    if (v.dispute) {
      var b = C.disputeBadge(v.dispute);
      append(box, h('div', { class: 'dispute-detail ' + b.cls }, [
        badge(b.label, b.cls),
        h('span', { class: 'note', text: ' ' + C.clipWords(v.dispute.note) }),
        h('div', { class: 'sub', text: 'Arbitration: ' + (v.dispute.class || 'unknown') + (v.dispute.item
          ? ' · item ' + v.dispute.item : '') + ' · scope: ' + (v.dispute.scope || 'value')
          + (b.setup ? ' (the flag is on the run’s setup, not the number)' : '')
          + '. The value shown is the knowledge base’s, unchanged.' })
      ]));
    }
    var dl = h('dl', { class: 'kv' });
    function row(k, val) {
      if (val === null || val === undefined || val === '') return;
      append(dl, [h('dt', { text: k }), h('dd', null, val)]);
    }
    row('quantity', v.quantity);
    row('field', v.field + (v.unit ? ' · ' + v.unit : ''));
    var bound = C.boundInfo(v);
    if (bound) row(bound.label, bound.text);
    row('run', C.runLabel(v));
    row('substrate', v.substrate);
    row('context', c.ctx);
    C.conditionList(c).forEach(function (pair) { row(pair[0], pair[1]); });
    row('figure / table', C.figTable(v));
    row('provenance', v.provenance === 'cited' ? 'cited (attributed by the paper to another work)' : v.provenance);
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
    h: h, append: append, clear: clear, fetchJson: fetchJson, loadData: loadData, dataError: dataError, badge: badge,
    disputeBadgeEl: disputeBadgeEl, doiLink: doiLink, ValueTable: ValueTable
  };
})();
