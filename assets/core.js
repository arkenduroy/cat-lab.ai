/*
 * Cat Lab static data browser: pure logic, no DOM.
 * In the browser this attaches to window.CatLab; in Node it is module.exports (tests/js/core.test.mjs).
 * Filtering, sorting, URL-state encode/decode, display formatting, dispute badges, DOI validation.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.CatLab = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var NONE = '__none__';            // anode: not tied to an anode; pollutant: neither pollutant nor probe recorded
  var PROBE_PREFIX = 'probe:';      // pollutant filter "probe:DMPO" = runs whose •OH probe / spin trap is DMPO
  var PROBE_ANY = 'probe:*';        // pollutant filter: probe-only runs (a probe, no pollutant)
  var PAGE_SIZE = 200;
  var MAX_WORDS = 25;
  var MAX_CHARS = 400;              // same cap as tools/sync_site_data.py: no string is a block of text
  var ZW = /[\u200b-\u200d\u2060\ufeff]/g;  // zero-width characters: word breaks for counting, never shown

  var DEFAULT_STATE = Object.freeze({
    anode: '', pollutant: '', field: '', q: '', prov: '', disputed: false, adjacent: true, sort: '', dir: 'asc'
  });
  var PAPER_DEFAULT_STATE = Object.freeze({
    q: '', type: '', adjacent: true, withValues: false, sort: 'paper', dir: 'asc'
  });
  var PROVENANCES = ['reported', 'cited'];
  var PAPER_TYPES = ['paper', 'review', 'context'];

  var collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function isBlank(x) { return x === null || x === undefined || x === ''; }
  function str(x) { return isBlank(x) ? '' : String(x); }

  /* ---------- text ---------- */

  // Fold case and the typographic variants that matter in this corpus, so "uM" finds "µM", "cm-2" finds "cm⁻²",
  // and "·OH" finds "•OH".
  function norm(s) {
    return str(s).normalize('NFKC').toLowerCase()
      .replace(/[−‐-―]/g, '-')
      .replace(/[·∙⋅]/g, '•')
      .replace(/μ/g, 'u');
  }

  function tokens(q) { return norm(q).split(/\s+/).filter(Boolean); }

  // A search token matches at the start of a word: "um" finds "µM" but not "sodium" or "medium". A token that starts
  // with a symbol ("•oh", "-2") needs no boundary. A page token ("p.3", "p.s3") must also end there: not "p.30".
  var WORD_HEAD = /^[\p{L}\p{N}]/u;
  var PAGE_TOKEN = /^p\.?s?\d+$/;
  function escapeReU(s) { return s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); }

  function tokenMatchers(q) {
    return tokens(q).map(function (t) {
      var head = WORD_HEAD.test(t) ? '(?:^|[^\\p{L}\\p{N}])' : '';
      var tail = PAGE_TOKEN.test(t) ? '(?!\\d)' : '';
      return new RegExp(head + escapeReU(t) + tail, 'u');
    });
  }

  // True when the normalised text matches every token (see tokenMatchers).
  function matchesAll(hay, matchers) {
    for (var i = 0; i < matchers.length; i++) if (!matchers[i].test(hay)) return false;
    return true;
  }

  function words(s) { return str(s).replace(ZW, ' ').split(/\s+/).filter(Boolean); }

  function wordCount(s) { return words(s).length; }

  // Defence in depth for the serving rule: the export is already clipped and validated, but nothing longer than
  // 25 words (zero-width characters count as word breaks) or 400 characters is ever put on the page.
  function clipWords(s, n) {
    var max = n || MAX_WORDS;
    var w = words(s);
    var out = w.length <= max ? str(s).replace(ZW, '') : w.slice(0, max).join(' ') + '\u2026';
    return out.length <= MAX_CHARS ? out : out.slice(0, MAX_CHARS - 1) + '\u2026';
  }

  /* ---------- links ---------- */

  function isValidDoi(doi) {
    return typeof doi === 'string' && doi.length <= 300 && /^10\.\d{4,9}\/\S+$/.test(doi);
  }

  // https://doi.org/ + the DOI with each path segment percent-encoded; null for anything that is not a DOI.
  function doiUrl(doi) {
    if (!isValidDoi(doi)) return null;
    return 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
  }

  // Only https URLs and scheme-less relative URLs are ever written into an href.
  function isSafeHref(u) {
    if (typeof u !== 'string' || u === '') return false;
    if (/^https:\/\/[^\s]+$/.test(u)) return true;
    var head = u.split(/[/?#]/)[0];
    return head.indexOf(':') < 0 && !/[\s\\]/.test(u) && u.slice(0, 2) !== '//';
  }

  function paperHref(rec) {
    if (rec && isValidDoi(rec.doi)) return '/paper/?doi=' + encodeURIComponent(rec.doi);
    return '/paper/?id=' + encodeURIComponent(str(rec && rec.doc_id));
  }

  function cleanDoi(s) {
    return str(s).trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '').toLowerCase();
  }

  // papers.json record for /paper/?doi=… (case-insensitive) or ?id=…; null when unknown.
  function findPaper(papers, search) {
    var p = new URLSearchParams(search || '');
    var doi = cleanDoi(p.get('doi'));
    var id = str(p.get('id')).trim();
    for (var i = 0; i < papers.length; i++) {
      var rec = papers[i];
      if (doi && typeof rec.doi === 'string' && rec.doi.toLowerCase() === doi) return rec;
      if (id && rec.doc_id === id) return rec;
    }
    return null;
  }

  /* ---------- display ---------- */

  function pageLabel(v) {
    if (!isBlank(v.page_label)) return String(v.page_label);
    return Number.isInteger(v.page) ? 'p.' + v.page : '';
  }

  function figTable(v) { return [v.figure, v.table].filter(function (x) { return !isBlank(x); }).join(' · '); }

  function fmtNum(x) {
    if (Array.isArray(x)) return x.filter(function (y) { return !isBlank(y); }).map(String).join('–');
    return isBlank(x) ? '' : String(x);
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&'); }

  // True when the printed form already carries the unit: "96%" with "%", "150 mL" with "mL", "1.2 V vs Ag/AgCl"
  // with "V vs Ag/AgCl", "0.4–4 mA cm−2" with "mA cm-2", "15% (5 min); 54% (30 min)" with "%". The unit must stand
  // on its own: "pH 3" does not carry "h", "0.5 mM" does not carry "M".
  function hasUnit(text, unit) {
    var u = norm(unit).replace(ZW, '').replace(/\s+/g, ' ').trim();
    if (!u) return true;
    var t = norm(text).replace(ZW, '').replace(/\s+/g, ' ');
    var body = u.split(' ').map(escapeRe).join('\\s*');
    return new RegExp('(^|[^a-z])' + body + '(?![a-z0-9])').test(t);
  }

  // How value_min / value_max read: a range (both), a lower bound (">180": value and value_max null), an upper bound
  // ("<5": value and value_min null), or, beside a value, its minimum or maximum. null when neither is set.
  function boundInfo(v) {
    var lo = isNum(v.value_min);
    var hi = isNum(v.value_max);
    if (!lo && !hi) return null;
    if (lo && hi) return { kind: 'range', label: 'range', text: v.value_min + ' – ' + v.value_max };
    if (!isNum(v.value)) {
      return lo ? { kind: 'lower', label: 'lower bound', text: '> ' + v.value_min }
        : { kind: 'upper', label: 'upper bound', text: '< ' + v.value_max };
    }
    return lo ? { kind: 'min', label: 'minimum', text: String(v.value_min) }
      : { kind: 'max', label: 'maximum', text: String(v.value_max) };
  }

  function formatValue(v) {
    var text = str(v.value_text);
    if (!text) {
      var b = boundInfo(v);
      if (isNum(v.value)) text = String(v.value);
      else if (b && b.kind === 'range') text = v.value_min + '–' + v.value_max;
      else if (b) text = b.text;
      else text = '—';
    }
    // No unit after a printed form without a number ("n.d.", "—"): "n.d. M" would read as a value. No unit twice
    // either: the exporter's value_text often already ends with it.
    return v.unit && /\d/.test(text) && !hasUnit(text, v.unit) ? text + ' ' + v.unit : text;
  }

  function anodeText(v) { return str(v.anode); }

  // The paper's own label for the run or condition ("NaCl, pH 3.0", "GC background"); never an electrode name.
  // Older exports called it anode_label.
  function runLabel(v) { return str(v.run_label) || str(v.anode_label); }

  // A dopant is one string, or a list for a co-doped electrode (["Sb", "Er", "Gd"] → "Sb, Er, Gd").
  function listText(x) {
    if (Array.isArray(x)) return x.filter(function (y) { return !isBlank(y); }).map(String).join(', ');
    return str(x);
  }

  // Element symbols named in an anode material: "SnO2-Sb" → Sn, O, Sb; "Ni-Fe-oxide" → Ni, Fe; "BDD" → B
  // (boron-doped diamond). Other all-capital acronyms (MMO, DSA, MOF) name no element.
  function anodeElements(anode) {
    var out = Object.create(null);
    str(anode).split(/[^A-Za-z0-9]+/).forEach(function (tok) {
      if (tok === 'BDD') { out.B = true; return; }
      if (!tok || /^[A-Z]{2,}$/.test(tok)) return;
      (tok.match(/[A-Z][a-z]?/g) || []).forEach(function (el) { out[el] = true; });
    });
    return out;
  }

  // "Ce-doped", or "co-doped: Sb, Er, Gd" for a list; '' when every dopant is already in the anode's name
  // ("SnO2-Sb" with Sb, "BDD" with B).
  function dopantText(v) {
    var list = (Array.isArray(v.dopant) ? v.dopant : [v.dopant])
      .filter(function (d) { return !isBlank(d); }).map(function (d) { return String(d).trim(); });
    if (!list.length) return '';
    var named = anodeElements(v.anode);
    if (list.every(function (d) { return named[d] === true; })) return '';
    return list.length === 1 ? list[0] + '-doped' : 'co-doped: ' + list.join(', ');
  }

  function anodeDetail(v) {
    var parts = [];
    var dop = dopantText(v);
    if (dop) parts.push(dop);
    if (!isBlank(v.architecture)) parts.push(String(v.architecture).replace(/^other:\s*/, ''));
    return parts.join(' · ');
  }

  // Compact operating point: j, E, cell voltage (when no E), pH, T, electrolyte.
  function compactConditions(c) {
    if (!c) return '';
    var parts = [];
    var j = fmtNum(c.j_mA_cm2);
    if (j) parts.push('j ' + j + ' mA cm⁻²');
    var e = fmtNum(c.E_V);
    if (e) parts.push('E ' + e + ' V' + (c.E_ref ? ' vs ' + c.E_ref : ''));
    var u = fmtNum(c.cell_voltage_V);
    if (u && !e) parts.push('U ' + u + ' V');
    var ph = fmtNum(c.pH);
    if (ph) parts.push('pH ' + ph);
    var t = fmtNum(c.temperature_C);
    if (t) parts.push(t + ' °C');
    if (!isBlank(c.electrolyte)) parts.push(String(c.electrolyte));
    else if (!isBlank(c.supporting_ion)) parts.push(String(c.supporting_ion));
    return parts.join(' · ');
  }

  var CONDITION_LABELS = [
    ['cid', 'condition'], ['j_mA_cm2', 'current density (mA cm⁻²)'], ['E_V', 'potential (V)'],
    ['E_ref', 'reference electrode'], ['cell_voltage_V', 'cell voltage (V)'], ['pH', 'pH'],
    ['temperature_C', 'temperature (°C)'], ['c0_mg_L', 'initial concentration (mg L⁻¹)'],
    ['electrolyte', 'electrolyte'], ['supporting_ion', 'supporting ion'], ['cell_mode', 'cell mode']
  ];

  // Every non-empty condition as [label, text] pairs, for the expanded row.
  function conditionList(c) {
    var out = [];
    if (!c) return out;
    var known = {};
    CONDITION_LABELS.forEach(function (pair) {
      known[pair[0]] = true;
      var t = fmtNum(c[pair[0]]);
      if (t) out.push([pair[1], t]);
    });
    Object.keys(c).forEach(function (k) {
      if (known[k] || k === 'ctx') return;
      var t = fmtNum(c[k]);
      if (t && typeof c[k] !== 'object') out.push([k.replace(/_/g, ' '), t]);
    });
    return out;
  }

  /* ---------- quotes ---------- */

  // The page a quote is cited with: quote_page when the value spans pages and the quote is from one of them.
  function quotePageLabel(v) {
    return Number.isInteger(v.quote_page) ? 'p.' + v.quote_page : pageLabel(v);
  }

  // Why there is no quote (the export's quote_status), pointing at the page to check.
  function noQuoteText(v) {
    var pl = pageLabel(v);
    var at = pl ? pl : 'the page in the paper';
    switch (v.quote_status) {
      case 'withheld':
        return 'Quote not served (quotes are spaced out so they cannot be pieced together) — see ' + at;
      case 'not_located':
        return 'Number not located automatically in the text layer — check ' + at;
      case 'no_text':
        return 'No text layer for this page — check ' + at;
      default:
        return 'No verbatim quote served — check ' + at;
    }
  }

  function pollutantInfo(v) {
    if (!isBlank(v.pollutant)) return { name: String(v.pollutant), probe: isBlank(v.probe) ? '' : String(v.probe) };
    if (!isBlank(v.probe)) return { name: String(v.probe), probeOnly: true, probe: String(v.probe) };
    return { name: '' };
  }

  /* ---------- disputes ---------- */

  var DISPUTE_CLASSES = {
    'PROBABLE Qwen-right': { cls: 'dispute-strong', short: 'competing reading favoured', rank: 3 },
    'UNRESOLVED': { cls: 'dispute-warn', short: 'unresolved', rank: 2 },
    'PROBABLE production-right': { cls: 'dispute-mild', short: 'KB reading favoured', rank: 1 }
  };

  // A flag on the run's conditions or record (its setup), not on the number itself.
  function isSetupScope(d) { return !!d && (d.scope === 'condition' || d.scope === 'record'); }

  // {cls, label, title, setup} for a value's or a paper's dispute record; null when there is none.
  function disputeBadge(d) {
    if (!d || typeof d !== 'object') return null;
    var info = DISPUTE_CLASSES[d.class] || { cls: 'dispute-warn', short: 'disputed', rank: 2 };
    var setup = isSetupScope(d);
    var label = (setup ? 'setup disputed' : 'disputed') + ' · ' + info.short;
    var title = clipWords(d.note) || label;
    return { cls: info.cls, label: label, title: title, setup: setup, rank: info.rank };
  }

  /* ---------- rows, filtering ---------- */

  function indexPapers(papers) {
    var by = Object.create(null);
    (papers || []).forEach(function (p) { by[p.doc_id] = p; });
    return by;
  }

  function haystack(v, p) {
    var c = v.conditions || {};
    return norm([
      v.quantity, v.field, v.value_text, v.unit, v.first_author, v.year, v.journal, v.doc_id, v.doi, p && p.title,
      v.anode, runLabel(v), listText(v.dopant), v.architecture, v.substrate, v.pollutant, v.probe,
      c.ctx, c.electrolyte, c.supporting_ion, c.cell_mode, c.E_ref, v.figure, v.table, pageLabel(v), v.quote
    ].filter(function (x) { return !isBlank(x); }).join(' \u0001 '));
  }

  // One row per value: {idx, v, p (its papers.json record or null), adjacent, hay (normalised search text)}.
  function prepare(values, papers) {
    var by = indexPapers(papers);
    return (values || []).map(function (v, i) {
      var p = by[v.doc_id] || null;
      return { idx: i, v: v, p: p, adjacent: !!(p && p.adjacent === true), hay: haystack(v, p) };
    });
  }

  function matchAnode(v, sel) {
    if (!sel) return true;
    if (sel === NONE) return isBlank(v.anode);
    return v.anode === sel;
  }

  function matchPollutant(v, sel) {
    if (!sel) return true;
    if (sel === NONE) return isBlank(v.pollutant) && isBlank(v.probe);
    if (sel === PROBE_ANY) return isBlank(v.pollutant) && !isBlank(v.probe);
    if (sel.indexOf(PROBE_PREFIX) === 0) return v.probe === sel.slice(PROBE_PREFIX.length);
    return v.pollutant === sel;
  }

  function filterRows(rows, state) {
    var s = state || DEFAULT_STATE;
    var res = tokenMatchers(s.q);
    return rows.filter(function (r) {
      var v = r.v;
      if (!matchAnode(v, s.anode)) return false;
      if (!matchPollutant(v, s.pollutant)) return false;
      if (s.field && v.field !== s.field) return false;
      if (s.prov && v.provenance !== s.prov) return false;
      if (s.disputed && v.disputed !== true) return false;
      if (s.adjacent === false && r.adjacent) return false;
      return matchesAll(r.hay, res);
    });
  }

  // Counts for the status line; disputed values split into flags on the number and flags on the run's setup.
  function summarize(rows) {
    var docs = Object.create(null);
    var n = 0;
    var disputed = 0;
    var setup = 0;
    rows.forEach(function (r) {
      if (!docs[r.v.doc_id]) { docs[r.v.doc_id] = true; n++; }
      if (r.v.disputed === true) {
        disputed++;
        if (isSetupScope(r.v.dispute)) setup++;
      }
    });
    return { values: rows.length, papers: n, disputed: disputed, disputedValue: disputed - setup, disputedSetup: setup };
  }

  // [[name, count], …] of the distinct non-empty results of get(v), sorted by name.
  function distinctCounts(rows, get) {
    var counts = Object.create(null);
    rows.forEach(function (r) {
      var k = get(r.v);
      if (isBlank(k)) return;
      k = String(k);
      counts[k] = (counts[k] || 0) + 1;
    });
    return Object.keys(counts).sort(collator.compare).map(function (k) { return [k, counts[k]]; });
  }

  /* ---------- sorting ---------- */

  function pageKey(v) {
    if (Number.isInteger(v.page)) return v.page;
    var m = /^p\.?\s*S(\d+)/i.exec(str(v.page_label));
    return m ? 100000 + parseInt(m[1], 10) : null;
  }

  // A value sorts by itself; a range by its minimum ascending and its maximum descending; a bound by its one number.
  function valueKey(v, dir) {
    if (isNum(v.value)) return v.value;
    var first = dir === 'desc' ? v.value_max : v.value_min;
    var second = dir === 'desc' ? v.value_min : v.value_max;
    if (isNum(first)) return first;
    if (isNum(second)) return second;
    return null;
  }

  function textOrNull(x) { return isBlank(x) ? null : String(x); }

  // Each sort key yields a list of components; text compares with a numeric-aware collator, numbers numerically.
  var SORTS = {
    paper: function (r) { return [textOrNull(r.v.first_author), isNum(r.v.year) ? r.v.year : null, str(r.v.doc_id)]; },
    year: function (r) { return [isNum(r.v.year) ? r.v.year : null]; },
    anode: function (r) { return [textOrNull(r.v.anode)]; },
    pollutant: function (r) { return [textOrNull(pollutantInfo(r.v).name)]; },
    field: function (r) { return [textOrNull(r.v.quantity) || textOrNull(r.v.field)]; },
    value: function (r, dir) { return [valueKey(r.v, dir)]; },
    page: function (r) { return [pageKey(r.v)]; },
    figtable: function (r) { return [textOrNull(figTable(r.v))]; },
    prov: function (r) { return [textOrNull(r.v.provenance)]; }
  };
  var SORT_KEYS = Object.keys(SORTS);

  function sortFn(key) {
    return typeof key === 'string' && Object.prototype.hasOwnProperty.call(SORTS, key) ? SORTS[key] : null;
  }

  function cmpOne(a, b, sign) {
    var an = a === null || a === undefined;
    var bn = b === null || b === undefined;
    if (an || bn) return an === bn ? 0 : (an ? 1 : -1);      // missing values last in both directions
    if (typeof a === 'number' && typeof b === 'number') return sign * (a - b);
    return sign * collator.compare(String(a), String(b));
  }

  // Stable sort of rows by key/dir; '' or unknown key = the export's own order.
  function sortRows(rows, key, dir) {
    var get = sortFn(key);
    var out = rows.slice();
    if (!get) return out.sort(function (a, b) { return a.idx - b.idx; });
    var sign = dir === 'desc' ? -1 : 1;
    var dec = out.map(function (r) { return { r: r, k: get(r, dir) }; });
    dec.sort(function (a, b) {
      for (var i = 0; i < a.k.length; i++) {
        var c = cmpOne(a.k[i], b.k[i], sign);
        if (c) return c;
      }
      return a.r.idx - b.r.idx;
    });
    return dec.map(function (d) { return d.r; });
  }

  /* ---------- the paper list ---------- */

  function paperHay(p) {
    return norm([p.first_author, p.year, p.title, p.journal, p.doc_id, p.doi, p.type, (p.process || []).join(' '),
      (p.anodes || []).join(' '), (p.pollutants || []).join(' '), (p.probes || []).join(' ')]
      .filter(function (x) { return !isBlank(x); }).join(' \u0001 '));
  }

  // papers.json records matching {q, type, adjacent, withValues}; the order is kept.
  function filterPapers(papers, opts) {
    var o = opts || {};
    var res = tokenMatchers(o.q);
    return (papers || []).filter(function (p) {
      if (o.type && p.type !== o.type) return false;
      if (o.adjacent === false && p.adjacent === true) return false;
      if (o.withValues && !(p.n_values > 0)) return false;
      return !res.length || matchesAll(paperHay(p), res);
    });
  }

  function intOrNull(x) { return Number.isInteger(x) ? x : null; }

  var PAPER_SORTS = {
    paper: function (p) { return [textOrNull(p.first_author), intOrNull(p.year), str(p.doc_id)]; },
    year: function (p) { return [intOrNull(p.year), textOrNull(p.first_author)]; },
    title: function (p) { return [textOrNull(p.title)]; },
    journal: function (p) { return [textOrNull(p.journal)]; },
    values: function (p) { return [intOrNull(p.n_values)]; },
    disputed: function (p) {
      return [intOrNull(p.n_disputed) + (Array.isArray(p.disputes) ? p.disputes.length : 0)];
    }
  };
  var PAPER_SORT_KEYS = Object.keys(PAPER_SORTS);

  // Stable sort of papers.json records; unknown key = by first author, then year.
  function sortPapers(papers, key, dir) {
    var get = Object.prototype.hasOwnProperty.call(PAPER_SORTS, key) ? PAPER_SORTS[key] : PAPER_SORTS.paper;
    var sign = dir === 'desc' ? -1 : 1;
    var dec = (papers || []).map(function (p, i) { return { p: p, i: i, k: get(p) }; });
    dec.sort(function (a, b) {
      for (var i = 0; i < a.k.length; i++) {
        var c = cmpOne(a.k[i], b.k[i], sign);
        if (c) return c;
      }
      return a.i - b.i;
    });
    return dec.map(function (d) { return d.p; });
  }

  /* ---------- URL state ---------- */

  function encodeState(state) {
    var s = state || DEFAULT_STATE;
    var p = new URLSearchParams();
    if (s.anode) p.set('anode', s.anode);
    if (s.pollutant) p.set('pollutant', s.pollutant);
    if (s.field) p.set('field', s.field);
    if (s.q && s.q.trim()) p.set('q', s.q.trim());
    if (s.prov) p.set('prov', s.prov);
    if (s.disputed) p.set('disputed', '1');
    if (s.adjacent === false) p.set('adjacent', '0');
    if (sortFn(s.sort)) {
      p.set('sort', s.sort);
      if (s.dir === 'desc') p.set('dir', 'desc');
    }
    var out = p.toString();
    return out ? '?' + out : '';
  }

  function decodeState(search) {
    var p = new URLSearchParams(search || '');
    var flag = function (x) { return /^(1|true|yes|on)$/i.test(str(x)); };
    var off = function (x) { return /^(0|false|no|off)$/i.test(str(x)); };
    var prov = str(p.get('prov'));
    var sort = str(p.get('sort'));
    return {
      anode: str(p.get('anode')),
      pollutant: str(p.get('pollutant')),
      field: str(p.get('field')),
      q: str(p.get('q')),
      prov: PROVENANCES.indexOf(prov) >= 0 ? prov : '',
      disputed: flag(p.get('disputed')),
      adjacent: !off(p.get('adjacent')),
      sort: sortFn(sort) ? sort : '',
      dir: sortFn(sort) && p.get('dir') === 'desc' ? 'desc' : 'asc'
    };
  }

  function isPaperSort(key) { return typeof key === 'string' && Object.prototype.hasOwnProperty.call(PAPER_SORTS, key); }

  // /papers/: {q, type, adjacent, withValues, sort, dir}; defaults (all papers, by first author) are omitted.
  function encodePaperState(state) {
    var s = state || PAPER_DEFAULT_STATE;
    var p = new URLSearchParams();
    if (s.q && s.q.trim()) p.set('q', s.q.trim());
    if (PAPER_TYPES.indexOf(s.type) >= 0) p.set('type', s.type);
    if (s.adjacent === false) p.set('adjacent', '0');
    if (s.withValues) p.set('values', '1');
    var sort = isPaperSort(s.sort) ? s.sort : 'paper';
    if (sort !== 'paper') p.set('sort', sort);
    if (s.dir === 'desc') p.set('dir', 'desc');
    var out = p.toString();
    return out ? '?' + out : '';
  }

  function decodePaperState(search) {
    var p = new URLSearchParams(search || '');
    var type = str(p.get('type'));
    var sort = str(p.get('sort'));
    return {
      q: str(p.get('q')),
      type: PAPER_TYPES.indexOf(type) >= 0 ? type : '',
      adjacent: !/^(0|false|no|off)$/i.test(str(p.get('adjacent'))),
      withValues: /^(1|true|yes|on)$/i.test(str(p.get('values'))),
      sort: isPaperSort(sort) ? sort : 'paper',
      dir: p.get('dir') === 'desc' ? 'desc' : 'asc'
    };
  }

  /* ---------- paper page ---------- */

  // [{cid, values}] in natural condition order (c1, c2, …, c10), values not tied to a condition last.
  function groupByCondition(values) {
    var groups = Object.create(null);
    var order = [];
    (values || []).forEach(function (v) {
      var cid = v.conditions && !isBlank(v.conditions.cid) ? String(v.conditions.cid) : '';
      if (!groups[cid]) { groups[cid] = []; order.push(cid); }
      groups[cid].push(v);
    });
    order.sort(function (a, b) {
      if (!a || !b) return a === b ? 0 : (a ? -1 : 1);
      return collator.compare(a, b);
    });
    return order.map(function (cid) { return { cid: cid || null, values: groups[cid] }; });
  }

  /* ---------- the QA summary (dataset/qa.json, optional) ---------- */

  // [{key, label, count}] from qa.json's categories, skipping malformed entries; null when there is no usable summary.
  function qaCategories(qa) {
    if (!qa || typeof qa !== 'object' || !Array.isArray(qa.categories)) return null;
    var out = [];
    qa.categories.forEach(function (c) {
      if (!c || typeof c !== 'object' || !Number.isInteger(c.count) || c.count < 0) return;
      var label = clipWords(str(c.label) || str(c.key));
      if (!label) return;
      out.push({ key: str(c.key), label: label, count: c.count });
    });
    return out.length ? out : null;
  }

  return {
    NONE: NONE, PROBE_PREFIX: PROBE_PREFIX, PROBE_ANY: PROBE_ANY, PAGE_SIZE: PAGE_SIZE, MAX_WORDS: MAX_WORDS,
    MAX_CHARS: MAX_CHARS, DEFAULT_STATE: DEFAULT_STATE, SORT_KEYS: SORT_KEYS, DISPUTE_CLASSES: DISPUTE_CLASSES,
    PAPER_SORT_KEYS: PAPER_SORT_KEYS, PAPER_DEFAULT_STATE: PAPER_DEFAULT_STATE, PAPER_TYPES: PAPER_TYPES,
    norm: norm, tokens: tokens, tokenMatchers: tokenMatchers, wordCount: wordCount, clipWords: clipWords,
    isValidDoi: isValidDoi, doiUrl: doiUrl, isSafeHref: isSafeHref, paperHref: paperHref, findPaper: findPaper,
    pageLabel: pageLabel, figTable: figTable, hasUnit: hasUnit, boundInfo: boundInfo, formatValue: formatValue,
    anodeText: anodeText, runLabel: runLabel, listText: listText, anodeElements: anodeElements, dopantText: dopantText,
    anodeDetail: anodeDetail, compactConditions: compactConditions, conditionList: conditionList,
    quotePageLabel: quotePageLabel, noQuoteText: noQuoteText,
    pollutantInfo: pollutantInfo, isSetupScope: isSetupScope, disputeBadge: disputeBadge,
    indexPapers: indexPapers, prepare: prepare, filterRows: filterRows, summarize: summarize,
    distinctCounts: distinctCounts, sortRows: sortRows, encodeState: encodeState, decodeState: decodeState,
    groupByCondition: groupByCondition, filterPapers: filterPapers, sortPapers: sortPapers,
    encodePaperState: encodePaperState, decodePaperState: decodePaperState, qaCategories: qaCategories
  };
});
