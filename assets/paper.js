/* Cat Lab static data browser: /paper/?doi=<doi> (or ?id=<doc_id>) — one paper and all its values. */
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
      list.map(function (x) { return h('span', { class: 'pill ' + (cls || ''), text: String(x) }); })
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
        ? ['There is no paper with ', h('code', { text: C.clipWords(asked, 5).slice(0, 100) }), ' in this snapshot of the knowledge base.']
        : 'No paper was given. Use a link from the value browser or the paper list, or /paper/?doi=<DOI>.'),
      h('p', null, [h('a', { href: '/papers/', text: '← All papers' }), ' · ', h('a', { href: '/browse/', text: 'Browse all values' })])
    ]));
  }

  function render(data) {
    var paper = C.findPaper(data.papers, window.location.search);
    if (!paper) { notFound(window.location.search); return; }
    var values = data.values.filter(function (v) { return v.doc_id === paper.doc_id; });
    var hasDoi = C.isValidDoi(paper.doi);
    var label = (paper.first_author || paper.doc_id) + (paper.year ? ' ' + paper.year : '');
    document.title = label + ' — Cat Lab';
    U.clear(main);

    var tags = [h('span', { class: 'pill', text: paper.type || 'paper' })];
    if (paper.adjacent === true) {
      tags.push(h('span', { class: 'pill tag', title: 'Adjacent to the core scope; kept for context', text: 'adjacent' }));
    }
    (paper.process || []).forEach(function (p) { tags.push(h('span', { class: 'pill', text: String(p) })); });

    var head = h('section', { class: 'panel paper-head' }, [
      h('p', { class: 'crumbs' }, [h('a', { href: '/papers/', text: 'Papers' }), ' / ', paper.doc_id]),
      h('div', { class: 'tags' }, tags),
      h('h1', { text: C.clipWords(paper.title) || label }),
      h('p', { class: 'byline' }, [
        h('strong', { text: paper.first_author || '—' }), paper.year ? ' · ' + paper.year : '',
        paper.journal ? ' · ' + paper.journal : '', ' · ',
        hasDoi ? U.doiLink(paper.doi, 'doi:' + paper.doi + ' ↗') : h('span', { class: 'muted', text: 'no DOI recorded' })
      ]),
      h('div', { class: 'facets' }, [
        pills('Anodes', paper.anodes),
        pills('Pollutants', paper.pollutants),
        pills('•OH probes', paper.probes),
        pills('•OH detection', paper.oh_detection)
      ]),
      h('p', { class: 'muted small' }, [
        values.length + (values.length === 1 ? ' value' : ' values'),
        values.filter(function (v) { return v.disputed === true; }).length
          ? ' · ' + values.filter(function (v) { return v.disputed === true; }).length + ' disputed' : '',
        hasDoi ? ' · the full text is not served here; follow the DOI to read the paper.'
          : ' · the full text is not served here.'
      ])
    ]);
    U.append(main, head);

    var disputes = Array.isArray(paper.disputes) ? paper.disputes : [];
    if (disputes.length) {
      U.append(main, h('section', { class: 'panel' }, [
        h('h2', { text: 'Flags on this paper’s categories' }),
        h('p', { class: 'muted small', text: 'Arbitration flags on categorical fields (not on a number). '
          + 'The knowledge base’s entries above are shown unchanged.' }),
        h('ul', { class: 'disputes' }, disputes.map(function (d) {
          return h('li', null, [
            U.disputeBadgeEl(d), ' ', h('code', { text: d.field || '?' }), ' — ',
            h('span', { text: C.clipWords(d.note) }), d.item ? h('span', { class: 'muted', text: ' (' + d.item + ')' }) : null
          ]);
        }))
      ]));
    }

    if (!values.length) {
      U.append(main, h('section', { class: 'panel' }, [
        h('h2', { text: 'Values' }),
        h('p', { class: 'muted', text: 'No numeric values were extracted from this paper (it may be a review or kept '
          + 'for context). Its categories above are still part of the knowledge base.' })
      ]));
      return;
    }

    var groups = C.groupByCondition(values);
    var rowOf = new Map();
    C.prepare(values, [paper]).forEach(function (r) { rowOf.set(r.v, r); });

    U.append(main, h('h2', { class: 'section-title', text: 'Values, by condition' }));
    groups.forEach(function (g) {
      var first = g.values[0] || {};
      var c = (first.conditions) || {};
      var title = g.cid ? 'Condition ' + g.cid : 'Not tied to a condition';
      var sec = h('section', { class: 'panel group' }, [
        h('h3', null, [title, h('span', { class: 'muted small', text: ' · ' + g.values.length
          + (g.values.length === 1 ? ' value' : ' values') })]),
        g.cid && c.ctx ? h('p', { class: 'ctx', text: c.ctx }) : null,
        g.cid && C.compactConditions(c) ? h('p', { class: 'muted small', text: C.compactConditions(c) }) : null
      ]);
      var holder = h('div');
      U.append(sec, holder);
      U.append(main, sec);
      var t = new U.ValueTable({
        container: holder,
        columns: ['toggle', 'anode', 'pollutant', 'field', 'value', 'page', 'figtable', 'prov'],
        caption: title + ' — values'
      });
      t.setRows(g.values.map(function (v) { return rowOf.get(v); }));
    });
  }

  U.loadData().then(function (data) {
    try {
      render(data);
      document.body.setAttribute('data-ready', 'true');
    } catch (err) {
      U.dataError(main, err, 'render');
      document.body.setAttribute('data-ready', 'error');
    }
  }, function (err) {
    U.dataError(main, err, 'load');
    document.body.setAttribute('data-ready', 'error');
  });
})();
