/*
 * Cat Lab paper page: /paper/?doi=<doi> (or ?id=<doc_id>) — one paper: title, authors, year, journal, DOI, anodes,
 * pollutants, probes, tags, flags on its categories, and its values grouped by field (metric fields in meta.fields
 * order, then other quantities), each with its run, page, figure / table, provenance, dispute badge and note, and
 * the quote in the row's details. The head (title, authors, DOI, facets, flags) is drawn as soon as papers.json and
 * meta.json are in; values.json is fetched after them and the values follow when it arrives. When the snapshot has
 * digitised figures of the paper (dataset/figures.json), a short section lists them with links to their pages.
 */
(function () {
  'use strict';
  var C = window.CatLab;
  var U = window.CatLabUI;
  var h = U.h;
  var main = document.getElementById('paper');

  function pills(label, list, cls) {
    if (!Array.isArray(list) || !list.length) return null;
    return h('div', { class: 'facet' }, [
      h('span', { class: 'facet-label', text: label }),
      list.map(function (x) { return h('span', { class: 'pill ' + (cls || ''), text: C.clipWords(String(x), 8) }); })
    ]);
  }

  function notFound(search) {
    var p = new URLSearchParams(search);
    var asked = p.get('doi') || p.get('id') || '';
    document.title = 'Paper not found — Cat Lab';
    U.clear(main);
    U.append(main, h('div', { class: 'panel notice' }, [
      h('h1', { text: 'Paper not found' }),
      h('p', null, asked
        ? ['There is no paper with ', h('code', { text: C.clipWords(asked, 5).slice(0, 100) }),
          ' in this snapshot of the knowledge base.']
        : 'No paper was given. Use a link from the value browser or the paper list, or /paper/?doi=<DOI>.'),
      h('p', null, [h('a', { href: '/papers/', text: '← All papers' }), ' · ',
        h('a', { href: '/browse/', text: 'Browse all values' })])
    ]));
  }

  // An id for a section's anchor: letters, digits, - and _ only.
  function anchor(field) { return 'field-' + String(field).replace(/[^A-Za-z0-9_-]+/g, '-'); }

  function distinct(values, get) {
    var seen = Object.create(null);
    values.forEach(function (v) { seen[get(v) || ''] = true; });
    return Object.keys(seen).length;
  }

  // "N values · M under review" from the paper's own counts until values.json is in, then from its values.
  function countText(nValues, nDisputed, hasDoi) {
    return nValues + (nValues === 1 ? ' value' : ' values') + (nDisputed ? ' · ' + nDisputed + ' under review' : '')
      + (hasDoi ? ' · the full text is not served here; follow the DOI to read the paper.'
        : ' · the full text is not served here.');
  }

  function head(paper) {
    var hasDoi = C.isValidDoi(paper.doi);
    var label = (paper.first_author || paper.doc_id) + (paper.year ? ' ' + paper.year : '');
    var tags = [h('span', { class: 'pill', title: 'Type of paper', text: paper.type || 'paper' })];
    if (paper.adjacent === true) {
      tags.push(h('span', { class: 'pill tag', title: 'Adjacent to the core scope; kept for context', text: 'adjacent' }));
    }
    (paper.process || []).forEach(function (p) {
      tags.push(h('span', { class: 'pill', title: 'Process', text: C.clipWords(String(p), 8) }));
    });
    var authors = C.authorsText(paper);
    return h('section', { class: 'panel paper-head' }, [
      h('p', { class: 'crumbs' }, [h('a', { href: '/papers/', text: 'Papers' }), ' / ', paper.doc_id]),
      h('div', { class: 'tags' }, tags),
      h('h1', { text: C.clipWords(paper.title) || label }),
      authors ? h('p', { class: 'authors', text: authors }) : null,
      h('p', { class: 'byline' }, [
        paper.year ? h('strong', { text: String(paper.year) }) : h('span', { class: 'muted', text: 'year not recorded' }),
        paper.journal ? ' · ' + C.clipWords(paper.journal) : '', ' · ',
        hasDoi ? U.doiLink(paper.doi, 'doi:' + paper.doi + ' ↗') : h('span', { class: 'muted', text: 'no DOI recorded' })
      ]),
      h('div', { class: 'facets' }, [
        pills('Anodes', paper.anodes),
        pills('Pollutants', paper.pollutants),
        pills('•OH probes', paper.probes),
        pills('•OH detection', paper.oh_detection)
      ]),
      h('p', { class: 'muted small', id: 'paper-counts',
        text: countText(Number.isInteger(paper.n_values) ? paper.n_values : 0,
          Number.isInteger(paper.n_disputed) ? paper.n_disputed : 0, hasDoi) })
    ]);
  }

  function paperDisputes(paper) {
    var disputes = Array.isArray(paper.disputes) ? paper.disputes : [];
    if (!disputes.length) return null;
    return h('section', { class: 'panel', 'aria-labelledby': 'flags-h' }, [
      h('h2', { id: 'flags-h', text: 'Under review: this paper’s categories' }),
      h('p', { class: 'muted small', text: '“Under review” flags from arbitration on categorical fields (not on a '
        + 'number), still queued for review. The knowledge base’s entries above are shown unchanged.' }),
      h('ul', { class: 'disputes' }, disputes.map(function (d) {
        return h('li', null, [
          U.disputeBadgeEl(d), ' ', h('code', { text: d.field || '?' }), ' — ',
          h('span', { text: C.clipWords(d.note) }), d.item ? h('span', { class: 'muted', text: ' (' + d.item + ')' })
            : null
        ]);
      }))
    ]);
  }

  // "Digitised figures": the paper's figures that have a figure page, in natural order; null when it has none.
  function figuresSection(paper, figures) {
    var list = C.figuresOfPaper(figures, paper.doc_id);
    if (!list.length) return null;
    return h('section', { class: 'panel', id: 'digitised-figures', 'aria-labelledby': 'figs-h' }, [
      h('h2', { id: 'figs-h', text: 'Digitised figures' }),
      h('p', { class: 'muted small', text: 'Figures of this paper whose points the digitiser read off. Each page '
        + 're-plots the points from the numbers; values taken from them are marked “digitised”, and the owner has '
        + 'approved them unless the badge says “under review”. The figures themselves are not served.' }),
      h('ul', { class: 'fig-links' }, list.map(function (f) {
        return h('li', null, [
          h('a', { href: C.figureHref(f.id), text: C.clipWords(f.figure, 6) || f.id }),
          h('span', { class: 'muted small', text: (Number.isInteger(f.page) ? ' p.' + f.page + ' · ' : ' ')
            + C.figureCountsText(f) + (f.status ? ' · ' + C.clipWords(String(f.status), 3) : '') })
        ]);
      }))
    ]);
  }

  // The paper's head and flags, and a placeholder where its values will go. Returns the paper, or null.
  function renderHead(data) {
    var paper = C.findPaper(data.papers, window.location.search);
    if (!paper) { notFound(window.location.search); return null; }
    document.title = (paper.first_author || paper.doc_id) + (paper.year ? ' ' + paper.year : '') + ' — Cat Lab';
    U.clear(main);
    U.append(main, [head(paper), paperDisputes(paper),
      h('section', { class: 'panel', id: 'values-pending' }, h('p', { class: 'muted', role: 'status',
        text: 'Loading the values…' }))]);
    return paper;
  }

  function renderValues(paper, allValues, meta) {
    var values = allValues.filter(function (v) { return v.doc_id === paper.doc_id; });
    var pending = document.getElementById('values-pending');
    if (pending) pending.parentNode.removeChild(pending);
    var counts = document.getElementById('paper-counts');
    if (counts) {
      counts.textContent = countText(values.length, values.filter(C.isUnderReview).length, C.isValidDoi(paper.doi));
    }

    if (!values.length) {
      U.append(main, h('section', { class: 'panel', 'aria-labelledby': 'values-h' }, [
        h('h2', { id: 'values-h', text: 'Values' }),
        h('p', { class: 'muted', text: 'No numeric values were extracted from this paper (it may be a review or kept '
          + 'for context). Its categories above are still part of the knowledge base.' })
      ]));
      return;
    }

    var groups = C.groupByField(values, meta);
    var rowOf = new Map();
    C.prepare(values, [paper]).forEach(function (r) { rowOf.set(r.v, r); });
    // Anode and pollutant columns only when the paper's values differ in them; otherwise the facets above say it.
    var cols = ['toggle', 'value'];
    if (distinct(values, function (v) { return v.anode; }) > 1) cols.push('anode');
    if (distinct(values, function (v) { return C.pollutantInfo(v).name; }) > 1) cols.push('pollutant');
    cols = cols.concat(['run', 'page', 'figtable', 'prov']);

    U.append(main, h('h2', { class: 'section-title', id: 'values-h', text: 'Values, by field' }));
    U.append(main, h('nav', { class: 'field-index', 'aria-label': 'Fields of this paper' },
      h('ul', null, groups.map(function (g) {
        return h('li', null, h('a', { href: '#' + anchor(g.field) }, [g.label,
          h('span', { class: 'muted', text: ' ' + g.values.length })]));
      }))));

    groups.forEach(function (g) {
      var hid = anchor(g.field) + '-h';
      var sec = h('section', { class: 'panel group', id: anchor(g.field), 'aria-labelledby': hid }, [
        h('h3', { id: hid }, [
          g.label,
          h('span', { class: 'muted small',
            text: ' · ' + g.values.length + (g.values.length === 1 ? ' value' : ' values') })
        ]),
        h('p', { class: 'muted small field-key' }, g.field === 'other'
          ? 'Quantities outside the closed vocabulary, each named as in the paper.'
          : [h('code', { text: g.field }), g.unit ? ' · unit ' + g.unit : ''])
      ]);
      var holder = h('div');
      U.append(sec, holder);
      U.append(main, sec);
      var t = new U.ValueTable({
        container: holder, meta: meta, disputeNotes: true, locInValue: true, pageSize: 50,
        columns: g.field === 'other' ? ['toggle', 'quantity'].concat(cols.slice(1)) : cols,
        caption: g.label + ' — values', emptyText: 'No values.'
      });
      t.setRows(g.values.map(function (v) { return rowOf.get(v); }), 1);
    });
  }

  function failed(err, phase) {
    U.dataError(main, err, phase);
    document.body.setAttribute('data-ready', 'error');
  }

  // Resolves once the browser has painted what is on the page (the next frame), so the head is on screen first.
  function afterPaint() {
    return new Promise(function (resolve) {
      var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
      raf(function () { setTimeout(resolve, 0); });
    });
  }

  // The two small files first, so the head is drawn without sharing the connection with values.json (≈ 3 MB,
  // ≈ 0.3 MB gzipped), which is requested once the head is painted (not at all when the paper is not found).
  Promise.all([U.fetchJson('/dataset/papers.json'), U.fetchJson('/dataset/meta.json')]).then(function (res) {
    if (!Array.isArray(res[0]) || !res[1] || typeof res[1] !== 'object') {
      throw new Error('the data files do not have the expected shape');
    }
    var data = { papers: res[0], meta: res[1] };
    var paper;
    try {
      paper = renderHead(data);
    } catch (err) { failed(err, 'render'); return; }
    if (!paper) { document.body.setAttribute('data-ready', 'true'); return; }
    // The digitised figures come with the values (only when meta.json counts some), so the section is in place
    // before the tables are drawn below it; without figures.json the page is the same as before.
    return afterPaint().then(function () {
      return Promise.all([U.fetchJson('/dataset/values.json'), U.loadFigures(data.meta)]);
    }).then(function (res) {
      var values = res[0];
      if (!Array.isArray(values)) throw new Error('values.json is not a list');
      try {
        var figs = figuresSection(paper, res[1]);
        if (figs) main.insertBefore(figs, document.getElementById('values-pending'));
        renderValues(paper, values, data.meta);
        document.body.setAttribute('data-ready', 'true');
      } catch (err) { failed(err, 'render'); }
    }, function (err) {
      // The head stays; the notice takes the values' place.
      var pending = document.getElementById('values-pending');
      if (pending) { U.dataError(pending, err, 'load'); document.body.setAttribute('data-ready', 'error'); }
      else failed(err, 'load');
    });
  }).catch(function (err) { failed(err, 'load'); });
})();
