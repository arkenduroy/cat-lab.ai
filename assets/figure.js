/*
 * Cat Lab figure page: /figure/?id=<figure id> — one digitised figure: its paper, how it was digitised, a re-plot of
 * the points drawn here from the numbers (one chart per y axis), a table per series, the CSV of the points and the
 * values proposed from it. /figure/ without an id lists every digitised figure by paper.
 * The paper's figure itself is never served: the page says where to find it (DOI and page). On this machine or a
 * private network only, it also looks for a local review copy (under figure/snaps/, git-ignored and never
 * deployed) and shows it when the file is there.
 * The plot is SVG built with DOM calls; colours and sizes come from classes in style.css (nothing inline).
 */
(function () {
  'use strict';
  var C = window.CatLab;
  var U = window.CatLabUI;
  var h = U.h;
  var main = document.getElementById('figure');
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var NARROW = '(max-width:700px)';   // the same breakpoint as style.css
  var HOVER_REACH = 32;               // how near the pointer must be to a point, in the plot's own units (≈ px)
  var OPEN_ROWS = 30;                 // a series' table starts open up to this many points

  var redraws = [];                   // one function per chart: draws it again when the layout changes width
  var tip = null;                     // the one hover read-out

  // An SVG element. Attributes are set one by one; text goes in through textContent.
  function sv(tag, attrs, children) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'text') el.textContent = String(v);
        else el.setAttribute(k, String(v));
      });
    }
    return U.append(el, children);
  }

  function r1(x) { return Math.round(x * 10) / 10; }

  function isNarrow() { return !!window.matchMedia && window.matchMedia(NARROW).matches; }

  function paperLabel(paper, docId) {
    if (!paper) return docId;
    return (paper.first_author || paper.doc_id) + (paper.year ? ' ' + paper.year : '');
  }

  function pageText(fig) { return Number.isInteger(fig.page) ? 'p.' + fig.page : ''; }

  function pointsOf(s) {
    return (s && Array.isArray(s.points) ? s.points : []).filter(function (pt) { return Array.isArray(pt); });
  }

  function short(text, max) {
    var t = String(text);
    return t.length <= max ? t : t.slice(0, max - 1).replace(/\s+$/, '') + '…';
  }

  /* ---------- markers ---------- */

  // A series' marker at (x, y): circle, square, triangle or diamond of about the same area.
  function marker(shape, x, y, r, cls) {
    switch (shape) {
      case 'square':
        return sv('rect', { class: cls, x: r1(x - r * 0.9), y: r1(y - r * 0.9), width: r1(r * 1.8),
          height: r1(r * 1.8) });
      case 'triangle':
        return sv('path', { class: cls, d: 'M' + r1(x) + ' ' + r1(y - r * 1.2) + 'L' + r1(x + r * 1.15) + ' '
          + r1(y + r * 0.85) + 'L' + r1(x - r * 1.15) + ' ' + r1(y + r * 0.85) + 'Z' });
      case 'diamond':
        return sv('path', { class: cls, d: 'M' + r1(x) + ' ' + r1(y - r * 1.3) + 'L' + r1(x + r * 1.3) + ' ' + r1(y)
          + 'L' + r1(x) + ' ' + r1(y + r * 1.3) + 'L' + r1(x - r * 1.3) + ' ' + r1(y) + 'Z' });
      default:
        return sv('circle', { class: cls, cx: r1(x), cy: r1(y), r: r });
    }
  }

  function pointClass(style, code) { return 'pt c' + style.colour + (code === 2 ? ' reading' : ''); }

  // The small marker beside a legend entry or a table's title: the series' own colour and shape. code 1 adds the
  // "flagged" ring, code 2 draws it hollow and grey ("reading only").
  function keySvg(style, code) {
    return sv('svg', { class: 'key', viewBox: '0 0 18 18', 'aria-hidden': 'true', focusable: 'false' }, [
      marker(style.shape, 9, 9, 4, pointClass(style, code)),
      code === 1 ? sv('circle', { class: 'pt-flag', cx: 9, cy: 9, r: 7.5 }) : null
    ]);
  }

  /* ---------- the hover read-out ---------- */

  function hideTip() { if (tip) tip.hidden = true; }

  // The value leads; the series, with its marker, and the point's flag follow.
  function showTip(ev, d) {
    if (!tip) {
      tip = h('div', { class: 'tip-pop plot-tip', 'aria-hidden': 'true', hidden: true });
      document.body.appendChild(tip);
    }
    U.clear(tip);
    U.append(tip, [
      h('strong', { class: 'tip-value', text: d.yText }),
      h('span', { class: 'tip-line', text: d.xText }),
      h('span', { class: 'tip-line' }, [keySvg(d.mark, d.code), ' ', d.label]),
      h('span', { class: 'tip-line muted', text: d.flag })
    ]);
    tip.hidden = false;
    var pos = C.placeTip({ left: ev.clientX + 14, top: ev.clientY - 10, bottom: ev.clientY + 10 },
      { width: tip.offsetWidth, height: tip.offsetHeight },
      { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight });
    tip.style.left = pos.left + 'px';                               // CSSOM, not a style attribute: CSP-safe
    tip.style.top = pos.top + 'px';
  }

  /* ---------- one chart ---------- */

  /*
   * The re-plot of one y axis of a panel: frame, grid and tick labels from the axis ranges (linear or log; a
   * category axis as evenly spaced groups), every series in its own colour and marker, accepted points filled,
   * flagged points with a ring, reading-only points hollow and grey. Lines join the points of a line figure in the
   * order they were digitised; a bar figure gets thin bars from the baseline. Returns the <svg>, or null when there
   * is nothing to draw.
   */
  function drawChart(panel, chart, narrow) {
    var W = narrow ? 350 : 760;
    var H = narrow ? 290 : 430;
    var m = { l: narrow ? 48 : 64, r: narrow ? 12 : 20, t: 14, b: narrow ? 42 : 48 };
    var R = narrow ? 3.5 : 4;
    var xAxis = panel.x || {};
    var xCat = xAxis.scale === 'category';
    var kind = String(panel.kind || '');
    var list = chart.series;
    var cats = xCat ? C.categoryList(list.map(function (e) { return e.s; })) : [];
    var catAt = Object.create(null);
    cats.forEach(function (k, i) { catAt[k] = i; });
    var longest = cats.reduce(function (n, k) { return Math.max(n, k.length); }, 0);
    var slant = xCat && (cats.length > (narrow ? 4 : 8) || longest > (narrow ? 7 : 12));
    if (slant) m.b += narrow ? 46 : 58;
    var pw = W - m.l - m.r;
    var ph = H - m.t - m.b;

    var xs = [];
    var ys = [];
    list.forEach(function (e) {
      pointsOf(e.s).forEach(function (pt) { if (!xCat) xs.push(pt[0]); ys.push(pt[1]); });
    });
    var xd = xCat ? null : C.axisDomain(xAxis, xs);
    var yd = C.axisDomain(chart.axis, ys);
    if (!yd || (xCat ? !cats.length : !xd)) return null;

    // A category is a band; the series that have a point in it stand side by side around its middle.
    var band = xCat ? pw / cats.length : 0;
    var inBand = cats.map(function () { return []; });
    if (xCat) {
      list.forEach(function (e, j) {
        pointsOf(e.s).forEach(function (pt, i) {
          var k = catAt[C.categoryKey(pt[0], i)];
          if (k !== undefined && inBand[k].indexOf(j) < 0) inBand[k].push(j);
        });
      });
    }
    function px(x, i, j) {
      if (!xCat) {
        var f = C.scaleFrac(xd, x);
        return f === null ? null : m.l + f * pw;
      }
      var k = catAt[C.categoryKey(x, i)];
      if (k === undefined) return null;
      var n = inBand[k].length;
      var step = Math.min(band * 0.7 / n, narrow ? 10 : 14);
      return m.l + (k + 0.5) * band + (inBand[k].indexOf(j) - (n - 1) / 2) * step;
    }
    function py(y) {
      var f = C.scaleFrac(yd, y);
      return f === null ? null : m.t + (1 - f) * ph;
    }

    var xLabel = C.axisLabel(xAxis, 'x');
    var yLabel = C.axisLabel(chart.axis, 'y');
    var svg = sv('svg', { class: 'plot', viewBox: '0 0 ' + W + ' ' + H, role: 'img',
      'aria-label': 'Re-plot of the digitised points: ' + yLabel + ' against ' + xLabel
        + '. The numbers are in the tables below.' });
    var axes = sv('g', { class: 'axes' });
    var marks = sv('g', { class: 'marks' });

    C.axisTicks(yd, narrow ? 4 : 6).forEach(function (v) {
      var y = py(v);
      if (y === null) return;
      U.append(axes, [
        sv('line', { class: 'grid', x1: m.l, x2: m.l + pw, y1: r1(y), y2: r1(y) }),
        sv('text', { class: 'tick t-end', x: m.l - 7, y: r1(y + 3.5), text: C.fmtTick(v) })
      ]);
    });
    if (xCat) {
      cats.forEach(function (k, i) {
        var x = m.l + (i + 0.5) * band;
        var y = m.t + ph;
        U.append(axes, sv('line', { class: 'tickmark', x1: r1(x), x2: r1(x), y1: y, y2: y + 4 }));
        U.append(axes, slant
          ? sv('text', { class: 'tick t-end', x: r1(x + 3), y: y + 13,
            transform: 'rotate(-40 ' + r1(x + 3) + ' ' + (y + 13) + ')', text: short(k, narrow ? 12 : 16) })
          : sv('text', { class: 'tick t-mid', x: r1(x), y: y + 16, text: short(k, narrow ? 7 : 12) }));
      });
    } else {
      C.axisTicks(xd, narrow ? 4 : 7).forEach(function (v) {
        var f = C.scaleFrac(xd, v);
        if (f === null) return;
        var x = m.l + f * pw;
        U.append(axes, [
          sv('line', { class: 'grid', x1: r1(x), x2: r1(x), y1: m.t, y2: m.t + ph }),
          sv('text', { class: 'tick t-mid', x: r1(x), y: m.t + ph + 16, text: C.fmtTick(v) })
        ]);
      });
    }
    U.append(axes, [
      sv('rect', { class: 'frame', x: m.l, y: m.t, width: pw, height: ph }),
      sv('text', { class: 'axis-title t-mid', x: r1(m.l + pw / 2), y: H - 9, text: short(xLabel, narrow ? 40 : 80) }),
      sv('text', { class: 'axis-title t-mid', x: 0, y: 0,
        transform: 'translate(' + (narrow ? 12 : 15) + ' ' + r1(m.t + ph / 2) + ') rotate(-90)',
        text: short(yLabel, narrow ? 30 : 50) })
    ]);

    // Bars start at zero when the axis holds it, else at the bottom of the frame.
    var zero = C.scaleFrac(yd, 0);
    var base = zero !== null && zero >= 0 && zero <= 1 ? m.t + (1 - zero) * ph : m.t + ph;
    var hits = [];
    var lines = sv('g', { class: 'lines' });
    var dots = sv('g', { class: 'dots' });
    list.forEach(function (e, j) {
      var style = C.seriesStyle(e.index);
      var label = C.clipWords(e.s.label) || 'series ' + (e.index + 1);
      var path = [];
      pointsOf(e.s).forEach(function (pt, i) {
        var x = px(pt[0], i, j);
        var y = py(pt[1]);
        if (x === null || y === null) return;
        var code = pt[3];
        if (kind === 'bar') {
          U.append(lines, sv('line', { class: 'bar c' + style.colour + (code === 2 ? ' reading' : ''),
            x1: r1(x), x2: r1(x), y1: r1(base), y2: r1(y) }));
        } else if (kind === 'line' && code !== 2) path.push((path.length ? 'L' : 'M') + r1(x) + ' ' + r1(y));
        U.append(dots, marker(style.shape, x, y, R, pointClass(style, code)));
        if (code === 1) U.append(dots, sv('circle', { class: 'pt-flag', cx: r1(x), cy: r1(y), r: R + 3.5 }));
        hits.push({ x: x, y: y, mark: style, code: code, label: label,
          yText: C.fmtSig(pt[1], 5) + (chart.axis.unit ? ' ' + C.clipWords(chart.axis.unit, 8) : ''),
          xText: short(xLabel, 40) + ': ' + (xCat ? C.categoryKey(pt[0], i) : C.fmtSig(pt[0], 5)),
          flag: C.pointFlag(code) + (C.fmtPct(pt[2]) ? ' · ' + C.fmtPct(pt[2]) + ' from the reading' : '') });
      });
      if (path.length > 1) U.append(lines, sv('path', { class: 'ln c' + style.colour, d: path.join('') }));
    });
    U.append(marks, [lines, dots]);

    // The nearest point within reach answers the pointer: nobody has to land on a 4 px dot.
    var ring = sv('circle', { class: 'pt-hover', r: R + 6, hidden: true });
    function onMove(ev) {
      var box = svg.getBoundingClientRect();
      if (!box.width) return;
      var k = W / box.width;
      var mx = (ev.clientX - box.left) * k;
      var my = (ev.clientY - box.top) * k;
      var best = null;
      var bestD = HOVER_REACH * HOVER_REACH;
      hits.forEach(function (d) {
        var dd = (d.x - mx) * (d.x - mx) + (d.y - my) * (d.y - my);
        if (dd < bestD) { bestD = dd; best = d; }
      });
      if (!best) { ring.setAttribute('hidden', ''); hideTip(); return; }
      ring.setAttribute('cx', r1(best.x));
      ring.setAttribute('cy', r1(best.y));
      ring.removeAttribute('hidden');
      showTip(ev, best);
    }
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerdown', onMove);
    svg.addEventListener('pointerleave', function () { ring.setAttribute('hidden', ''); hideTip(); });
    return U.append(svg, [axes, marks, ring]);
  }

  // The series of a chart with their markers and point counts, then what filled, ringed and hollow points mean.
  function legend(chart) {
    var seen = [false, false, false];
    var items = chart.series.map(function (e) {
      var pts = pointsOf(e.s);
      pts.forEach(function (pt) { if (pt[3] === 0 || pt[3] === 1 || pt[3] === 2) seen[pt[3]] = true; });
      return h('li', null, [keySvg(C.seriesStyle(e.index), 0),
        h('span', { text: C.clipWords(e.s.label) || 'series ' + (e.index + 1) }),
        h('span', { class: 'muted', text: ' ' + pts.length })]);
    });
    var neutral = { colour: 'n', shape: 'circle' };
    var flags = [
      seen[0] ? h('li', null, [keySvg(neutral, 0), 'accepted']) : null,
      seen[1] ? h('li', null, [keySvg(neutral, 1), 'flagged: reading and measurement differ; the measurement is '
        + 'plotted']) : null,
      seen[2] ? h('li', null, [keySvg(neutral, 2), 'reading only: read by eye, not measured']) : null
    ];
    return [h('ul', { class: 'plot-legend', 'aria-label': 'Series' }, items),
      // every point accepted: nothing to tell apart
      seen[1] || seen[2] ? h('ul', { class: 'plot-legend flags', 'aria-label': 'Point marks' }, flags) : null];
  }

  // One series as a table: x, y, method, residual (reading against measurement, % of the axis range) and flag.
  function seriesTable(panel, chart, e) {
    var pts = pointsOf(e.s);
    var style = C.seriesStyle(e.index);
    var label = C.clipWords(e.s.label) || 'series ' + (e.index + 1);
    var xCat = panel.x && panel.x.scale === 'category';
    var xh = C.axisLabel(panel.x, 'x');
    var yh = C.axisLabel(chart.axis, 'y');
    var rows = pts.map(function (pt, i) {
      var flag = C.pointFlag(pt[3]);
      return h('tr', { class: pt[3] === 1 ? 'flagged' : pt[3] === 2 ? 'reading' : null }, [
        h('td', { class: xCat ? null : 'num', text: xCat ? C.clipWords(C.categoryKey(pt[0], i)) : C.fmtSig(pt[0], 5) }),
        h('td', { class: 'num', text: C.fmtSig(pt[1], 5) || '—' }),
        h('td', { text: C.clipWords(String(e.s.method || '—'), 3) }),
        h('td', { class: 'num', text: C.fmtPct(pt[2]) || '—' }),
        h('td', { class: 'flag', text: flag || '—' })
      ]);
    });
    return h('details', { class: 'series-table', open: pts.length <= OPEN_ROWS }, [
      h('summary', null, [keySvg(style, 0), h('span', { class: 'series-name', text: label }),
        h('span', { class: 'muted', text: ' · ' + pts.length + (pts.length === 1 ? ' point' : ' points') })]),
      h('div', { class: 'pts-wrap' }, h('table', { class: 'pts' }, [
        h('caption', { class: 'sr-only', text: 'Digitised points of ' + label }),
        h('thead', null, h('tr', null, [
          h('th', { scope: 'col', title: xh, text: C.clipWords(xh, 5) }),
          h('th', { scope: 'col', title: yh, text: C.clipWords(yh, 5) }),
          h('th', { scope: 'col', text: 'method' }),
          h('th', { scope: 'col', text: 'residual',
            title: 'Distance between the reading and the measurement, as a share of the axis range' }),
          h('th', { scope: 'col', text: 'flag' })
        ])),
        h('tbody', null, rows)
      ]))
    ]);
  }

  function panelSection(panel, n, total) {
    var charts = C.panelCharts(panel);
    var name = String(panel.panel || '').trim();
    var hid = 'panel-' + n + '-h';
    var sec = h('section', { class: 'panel plot-panel', 'aria-labelledby': hid }, [
      h('h2', { id: hid }, [
        total > 1 || name ? 'Re-plot · panel ' + (C.clipWords(name, 6) || n) : 'Re-plot',
        panel.kind ? h('span', { class: 'muted small', text: ' · ' + C.clipWords(String(panel.kind), 3) + ' figure' })
          : null
      ]),
      h('p', { class: 'muted small', text: 'Drawn here from the digitised numbers, not a copy of the paper’s figure.'
        + (charts.length > 1 ? ' The paper’s second y axis has its own chart below.' : '') })
    ]);
    if (!charts.length) {
      U.append(sec, h('p', { class: 'muted', text: 'No series was digitised in this panel.' }));
      return sec;
    }
    charts.forEach(function (chart) {
      var title = C.axisLabel(chart.axis, 'y') + ' against ' + C.axisLabel(panel.x, 'x');
      var box = h('div', { class: 'plot-box' });
      function draw() {
        U.clear(box);
        var svg = drawChart(panel, chart, isNarrow());
        U.append(box, svg || h('p', { class: 'muted', text: 'These points cannot be drawn (no number on an axis).' }));
      }
      redraws.push(draw);
      draw();
      U.append(sec, h('div', { class: 'chart' }, [
        h('h3', { class: 'plot-title' }, [
          charts.length > 1
            ? h('span', { class: 'muted', text: chart.key === 'y2' ? 'Right axis · ' : 'Left axis · ' }) : null,
          title]),
        box, legend(chart)
      ]));
    });
    U.append(sec, h('h3', { class: 'tables-title', text: 'The points, by series' }));
    U.append(sec, h('div', { class: 'series-tables' }, charts.map(function (chart) {
      return chart.series.map(function (e) { return seriesTable(panel, chart, e); });
    })));
    return sec;
  }

  /* ---------- the figure's head ---------- */

  var STATUS_TEXT = {
    succeeded: 'succeeded: the points were measured on the figure',
    flagged: 'flagged: part of the figure needs a second look',
    failed: 'failed: the figure could not be digitised'
  };

  // Local review only: the paper's own figure, when a copy sits in figure/snaps/ on this machine. The block stays
  // hidden unless the image loads; it is not looked for anywhere but on a local address.
  function snapBlock(fig) {
    var src = C.figureSnapSrc(fig.id);
    if (!src || !C.isLocalHost(window.location.hostname)) {
      document.body.setAttribute('data-snap', 'none');
      return null;
    }
    var img = h('img', { class: 'snap-img', alt: 'The paper’s own ' + C.clipWords(fig.figure, 6)
      + ' (local review copy)' });
    var block = h('figure', { class: 'panel snap', hidden: true }, [
      h('figcaption', { text: 'Local review copy of the paper’s figure — not part of the published site.' }), img
    ]);
    img.addEventListener('load', function () {
      block.hidden = false;
      document.body.setAttribute('data-snap', 'shown');
    });
    img.addEventListener('error', function () {
      if (block.parentNode) block.parentNode.removeChild(block);
      document.body.setAttribute('data-snap', 'none');
    });
    img.setAttribute('src', src);
    return block;
  }

  function head(fig, paper, values) {
    var label = C.clipWords(fig.figure, 6) || fig.id;
    var page = pageText(fig);
    var hasDoi = !!paper && C.isValidDoi(paper.doi);
    var authors = paper ? C.authorsText(paper) : '';
    function row(k, val) { return [h('dt', { text: k }), h('dd', null, val)]; }
    return h('section', { class: 'panel paper-head figure-head' }, [
      h('p', { class: 'crumbs' }, [h('a', { href: '/figure/', text: 'Digitised figures' }), ' / ',
        paper ? h('a', { href: C.paperHref(paper), text: paper.doc_id }) : fig.doc_id, ' / ', label]),
      h('div', { class: 'tags' }, [
        U.badge('digitised', 'digitised', 'Points read off this figure by the digitiser'), ' ',
        h('span', { class: 'pill', title: 'What the digitiser says of this figure',
          text: fig.status || 'status unknown' })]),
      h('h1', { text: label + (page ? ', ' + page : '') }),
      paper ? h('p', { class: 'fig-paper' }, h('a', { href: C.paperHref(paper), text: C.clipWords(paper.title)
        || paperLabel(paper, fig.doc_id) })) : null,
      paper ? h('p', { class: 'byline' }, [
        authors ? authors + ' · ' : '',
        paper.year ? h('strong', { text: String(paper.year) })
          : h('span', { class: 'muted', text: 'year not recorded' }),
        paper.journal ? ' · ' + C.clipWords(paper.journal) : '', ' · ',
        hasDoi ? U.doiLink(paper.doi, 'doi:' + paper.doi + ' ↗')
          : h('span', { class: 'muted', text: 'no DOI recorded' })
      ]) : null,
      h('p', { class: 'not-served' }, ['The figure itself is not served here: open the paper',
        hasDoi ? [' at ', U.doiLink(paper.doi, 'doi:' + paper.doi + ' ↗')] : '',
        page ? ', page ' + fig.page : '', '.']),
      h('h2', { text: 'How it was digitised' }),
      h('dl', { class: 'kv' }, [
        row('source', C.FIGURE_SOURCES[fig.source] || C.clipWords(String(fig.source || '—'), 4)),
        row('points', C.figureCountsText(fig)),
        row('status', STATUS_TEXT[fig.status] || C.clipWords(String(fig.status || '—'), 4)),
        fig.reason ? row('note', C.clipWords(String(fig.reason), 80)) : null,
        row('values', C.figureValuesText(values))
      ]),
      h('p', { class: 'muted small', text: 'Accepted points were measured on the figure and agree with the reader. '
        + 'Flagged points differ from the reading (the measurement is plotted). Reading-only points were read by eye '
        + 'and not measured. The residual is the distance between reading and measurement, as a share of the axis '
        + 'range. The owner’s approval is of the values taken from the figure, not of every point.' })
    ]);
  }

  /* ---------- the proposals ---------- */

  // A proposal's own status, shown only when values.json could not be loaded: where its value stands with the owner
  // (approved, approved on the second pass, under review) is on the value.
  var PROPOSAL_STATUS = {
    accepted: { cls: 'digitised', title: 'In the value browser as a digitised value' },
    review: { cls: 'dispute-warn', title: 'Waiting for review: not in the value browser' }
  };

  function proposalReasons(pr) {
    return (Array.isArray(pr.reasons) ? pr.reasons : []).filter(function (r) { return typeof r === 'string' && r; });
  }

  function proposalRow(pr, withReasons, value) {
    var st = PROPOSAL_STATUS[pr.status] || { cls: '', title: null };
    var standing = C.digitisedStanding(value);
    var value = C.fmtSig(pr.value, 6);
    var subs = [];
    if (C.fmtSig(pr.estimate, 6)) subs.push('reader’s estimate ' + C.fmtSig(pr.estimate, 6));
    if (C.fmtSig(pr.printed, 6)) subs.push('printed in the paper ' + C.fmtSig(pr.printed, 6));
    if (pr.derivation) subs.push('arithmetic: ' + C.clipWords(String(pr.derivation), 40));
    var reasons = proposalReasons(pr);
    var link = C.valueHref(pr.id);
    return h('tr', { class: 'vrow' }, [
      h('td', { class: 'c-what' }, [
        h('span', { text: C.clipWords(pr.what) || '—' }),
        pr.quantity && pr.quantity !== pr.field ? h('div', { class: 'sub', text: C.clipWords(pr.quantity) }) : null,
        pr.field ? h('div', { class: 'sub mono', text: C.clipWords(String(pr.field), 4) }) : null
      ]),
      h('td', { class: 'c-value' }, [
        h('span', { class: 'val', text: value ? value + (pr.unit ? ' ' + C.clipWords(pr.unit, 8) : '') : '—' }),
        subs.map(function (t) { return h('div', { class: 'sub', text: t }); })
      ]),
      h('td', { class: 'c-where', text: C.clipWords(pr.where) || '—' }),
      h('td', { class: 'c-method', text: pr.method ? C.clipWords(String(pr.method), 3) : '—' }),
      h('td', { class: 'c-status' }, [
        standing ? U.badge(standing.label, standing.cls, standing.title)
          : U.badge(C.clipWords(String(pr.status || 'unknown'), 4), st.cls, st.title),
        standing && standing.note ? h('div', { class: 'sub', text: standing.note }) : null,
        link ? h('div', { class: 'sub' }, h('a', { href: link, text: 'In the value browser' })) : null
      ]),
      !withReasons ? null : h('td', { class: 'c-reasons' }, reasons.length
        ? h('ul', { class: 'reasons' }, reasons.map(function (r) { return h('li', { text: C.clipWords(r, 60) }); }))
        : h('span', { class: 'muted', text: '—' }))
    ]);
  }

  function proposalsSection(fig, values) {
    var list = (Array.isArray(fig.proposals) ? fig.proposals : [])
      .filter(function (p) { return p && typeof p === 'object'; });
    var byId = Object.create(null);
    (values || []).forEach(function (v) { byId[v.id] = v; });
    var sec = h('section', { class: 'panel', 'aria-labelledby': 'proposals-h' }, [
      h('h2', { id: 'proposals-h', text: 'Values proposed from this figure' }),
      h('p', { class: 'muted small', text: 'The values taken from this figure, each in the value browser as a '
        + 'digitised value. At the first pass a value is taken only when the reading and the measurement agree. A '
        + 'value approved on the owner’s second pass was flagged at first and says why. Flagged proposals that were '
        + 'rejected or still wait for the owner are not published.' })
    ]);
    if (!list.length) {
      U.append(sec, h('p', { class: 'muted', text: 'No value from this figure is published.' }));
      return sec;
    }
    // Only a proposal that was flagged carries reasons (a value approved on the second pass keeps them): the column
    // shows only when one does.
    var withReasons = list.some(function (pr) { return proposalReasons(pr).length > 0; });
    U.append(sec, h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'Proposed values' },
      h('table', { class: 'values props' }, [
        h('caption', { class: 'sr-only', text: 'Values proposed from ' + C.clipWords(fig.figure, 6) }),
        h('thead', null, h('tr', null, ['What', 'Value', 'Where on the figure', 'Method', 'Status']
          .concat(withReasons ? ['Why it was flagged'] : [])
          .map(function (t) { return h('th', { scope: 'col' }, h('span', { class: 'th-label', text: t })); }))),
        h('tbody', null, list.map(function (pr) {
          return proposalRow(pr, withReasons, typeof pr.id === 'string' ? byId[pr.id] : null);
        }))
      ])));
    return sec;
  }

  function downloadSection(fig) {
    var href = C.figureCsvHref(fig);
    if (!href) return null;
    return h('section', { class: 'panel fig-download' }, [
      h('a', { class: 'btn', href: href, download: fig.id + '.csv', text: 'Download CSV' }),
      h('span', { class: 'muted small', text: ' Every point of this figure: paper, page, figure, panel, series, x, y, '
        + 'units, method, residual, review flag and the reader’s own reading.' })
    ]);
  }

  function renderFigure(fig, paper, values) {
    var label = C.clipWords(fig.figure, 6) || fig.id;
    document.title = label + ' · ' + paperLabel(paper, fig.doc_id) + ' — Cat Lab';
    var panels = (Array.isArray(fig.panels) ? fig.panels : [])
      .filter(function (p) { return p && typeof p === 'object'; });
    U.clear(main);
    U.append(main, [head(fig, paper, values), snapBlock(fig)]);
    if (!panels.length) {
      U.append(main, h('section', { class: 'panel' }, h('p', { class: 'muted',
        text: 'No points were digitised from this figure, so there is nothing to re-plot.' })));
    }
    panels.forEach(function (p, i) { U.append(main, panelSection(p, i + 1, panels.length)); });
    U.append(main, [panels.length ? downloadSection(fig) : null, proposalsSection(fig, values),
      h('p', { class: 'muted small' }, [h('a', { href: '/figure/', text: '← All digitised figures' }), ' · ',
        paper ? h('a', { href: C.paperHref(paper), text: 'The paper’s page' }) : null])]);
  }

  /* ---------- the list, and a figure that is not there ---------- */

  function renderList(figures, papers) {
    document.title = 'Digitised figures — Cat Lab';
    U.clear(main);
    U.append(main, [
      h('h1', null, ['Digitised ', h('em', { text: 'figures' })]),
      h('p', { class: 'lead', text: 'Figures whose points were read off by the digitiser. Each page re-plots the '
        + 'points from the numbers, lists them, and shows the values taken from them. The figures themselves are '
        + 'not served. A value taken from a figure is approved by the owner unless it is marked under review.' })
    ]);
    if (!figures.length) {
      U.append(main, h('div', { class: 'panel notice' }, [
        h('p', { text: 'This snapshot of the knowledge base has no digitised figures.' }),
        h('p', null, [h('a', { href: '/browse/', text: 'Browse all values' }), ' · ',
          h('a', { href: '/papers/', text: 'All papers' })])
      ]));
      return;
    }
    var groups = C.groupFiguresByPaper(figures, papers);
    U.append(main, h('p', { class: 'fig-count', role: 'status' }, [h('strong', { text: String(figures.length) }),
      figures.length === 1 ? ' figure from ' : ' figures from ', h('strong', { text: String(groups.length) }),
      groups.length === 1 ? ' paper' : ' papers']));
    // One table, a block of rows per paper: the columns line up down the whole page.
    U.append(main, h('div', { class: 'table-wrap' }, h('table', { class: 'values figs' }, [
      h('caption', { class: 'sr-only', text: 'Digitised figures, by paper' }),
      h('thead', null, h('tr', null, ['Figure', 'Id', 'Page', 'Status', 'Points']
        .map(function (t) { return h('th', { scope: 'col' }, h('span', { class: 'th-label', text: t })); }))),
      groups.map(function (g) {
        var p = g.paper;
        return h('tbody', null, [
          h('tr', { class: 'fig-group' }, h('th', { colspan: 5, scope: 'rowgroup' }, [
            p ? h('a', { href: C.paperHref(p), text: paperLabel(p, g.doc_id) }) : g.doc_id,
            h('span', { class: 'muted', text: ' · ' + g.doc_id + (p && p.title ? ' · ' + C.clipWords(p.title) : '') })
          ])),
          g.figures.map(function (f) {
            return h('tr', { class: 'vrow' }, [
              h('td', null, h('a', { href: C.figureHref(f.id), text: C.clipWords(f.figure, 6) || f.id })),
              h('td', { class: 'mono', text: f.id }),
              h('td', { text: pageText(f) || '—' }),
              h('td', null, [C.clipWords(String(f.status || '—'), 3),
                h('span', { class: 'muted', text: f.source ? ' · ' + C.clipWords(String(f.source), 3) : '' })]),
              h('td', { text: C.figureCountsText(f) })
            ]);
          })
        ]);
      })
    ])));
  }

  function notFound(asked) {
    document.title = 'Figure not found — Cat Lab';
    U.clear(main);
    U.append(main, h('div', { class: 'panel notice' }, [
      h('h1', { text: 'Figure not found' }),
      h('p', null, ['There is no digitised figure ', h('code', { text: C.clipWords(asked, 5).slice(0, 100) }),
        ' in this snapshot of the knowledge base.']),
      h('p', null, [h('a', { href: '/figure/', text: '← All digitised figures' }), ' · ',
        h('a', { href: '/browse/', text: 'Browse all values' })])
    ]));
  }

  function failed(err, phase) {
    U.dataError(main, err, phase);
    document.body.setAttribute('data-ready', 'error');
  }

  // One figure's page also says where its values stand with the owner (approved or under review): that is on the
  // values, so it reads values.json; the list of figures does not. Never rejects: without the values the page says
  // that their standing could not be loaded.
  function loadValues() {
    return U.fetchJson('/dataset/values.json').then(function (values) {
      return Array.isArray(values) ? values : null;
    }, function () { return null; });
  }

  var asked = String(new URLSearchParams(window.location.search).get('id') || '').trim();
  Promise.all([U.loadFigures(), U.fetchJson('/dataset/papers.json'), asked ? loadValues() : null]).then(function (res) {
    var figures = res[0];
    var papers = res[1];
    if (!Array.isArray(papers)) throw new Error('papers.json is not a list');
    try {
      var fig = C.findFigure(figures, window.location.search);
      if (!asked) renderList(figures, papers);
      else if (!fig) notFound(asked);
      else renderFigure(fig, C.indexPapers(papers)[fig.doc_id] || null, C.figureValues(res[2], fig.id));
      document.body.setAttribute('data-ready', 'true');
    } catch (err) { failed(err, 'render'); }
  }).catch(function (err) { failed(err, 'load'); });

  // The plots are laid out for the width they are shown at: draw them again when the page crosses the breakpoint.
  if (window.matchMedia) {
    var mq = window.matchMedia(NARROW);
    var onChange = function () { hideTip(); redraws.forEach(function (fn) { fn(); }); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
})();
