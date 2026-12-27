/*
 * Cat Lab static site: pure logic, no DOM.
 * In the browser this attaches to window.CatLab; in Node it is module.exports (tests/js/core.test.mjs).
 * Filtering, sorting, pagination, URL-state encode/decode, CSV export, column and condition descriptions, display
 * formatting, dispute and provenance badges, DOI validation, grouping for the paper page, and the scales, ticks and
 * lookups of the digitised-figure pages.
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
  var PAGE_SIZES = [25, 50, 100];   // rows per page in the value browser
  var DEFAULT_PAGE_SIZE = 50;
  var MAX_PAGE = 100000;
  var MAX_WORDS = 25;
  var MAX_CHARS = 400;              // same cap as tools/sync_site_data.py: no string is a block of text
  var ZW = /[\u200b-\u200d\u2060\ufeff]/g;  // zero-width characters: word breaks for counting, never shown

  var DEFAULT_STATE = Object.freeze({
    anode: '', pollutant: '', field: '', q: '', prov: '', disputed: false, adjacent: true, sort: '', dir: 'asc',
    page: 1, size: DEFAULT_PAGE_SIZE
  });
  var PAPER_DEFAULT_STATE = Object.freeze({
    q: '', type: '', adjacent: true, withValues: false, anode: '', sort: 'paper', dir: 'asc'
  });
  var MAX_AUTHORS_SHOWN = 10;
  var DIGITIZED = 'digitized';      // the data's token for a value read off a figure; the pages say "digitised"
  var PROVENANCES = ['reported', 'cited', DIGITIZED];
  var ID_PREFIX = 'id:';            // search token "id:<value id>": that one value (the link from a figure page)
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

  // Every non-empty condition as [label, text, key] triples, for the expanded row.
  function conditionList(c) {
    var out = [];
    if (!c) return out;
    var known = {};
    CONDITION_LABELS.forEach(function (pair) {
      known[pair[0]] = true;
      var t = fmtNum(c[pair[0]]);
      if (t) out.push([pair[1], t, pair[0]]);
    });
    Object.keys(c).forEach(function (k) {
      if (known[k] || k === 'ctx') return;
      var t = fmtNum(c[k]);
      if (t && typeof c[k] !== 'object') out.push([k.replace(/_/g, ' '), t, k]);
    });
    return out;
  }

  /* ---------- quotes ---------- */

  // The page a quote is cited with: quote_page when the value spans pages and the quote is from one of them.
  function quotePageLabel(v) {
    return Number.isInteger(v.quote_page) ? 'p.' + v.quote_page : pageLabel(v);
  }

  // Why there is no quote (the export's quote_status), pointing at the page to check.
  // How a served quote was found, when not in the running text of the page (the export's quote_source): '' for an
  // ordinary quote.
  function quoteSourceText(v) {
    switch (v.quote_source) {
      case 'table':
        return 'a table cell' + (isBlank(v.quote_column) ? '' : ', column “' + clipWords(v.quote_column) + '”')
          + ' (its row as printed; | between cells)';
      case 'row':
        return 'a table row as printed (| between cells)';
      case 'caption':
        return 'a figure caption';
      case 'format':
        return 'the text, where the number is printed in another form (e.g. 1,600 · 1.6 × 10³ · rounded)';
      default:
        return '';
    }
  }

  function noQuoteText(v) {
    if (isDigitised(v) || v.quote_status === 'figure') return 'Read off the figure: there is no sentence to quote.';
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

  /* ---------- provenance ---------- */

  var PROVENANCE_INFO = {
    cited: { label: 'cited', cls: 'cited', title: 'Attributed by the paper to another work',
      detail: 'cited (attributed by the paper to another work)' },
    digitized: { label: 'digitised', cls: 'digitised',
      title: 'Read off a figure by the digitiser; approved by the owner',
      detail: 'digitised (read off a figure by the digitiser; approved by the owner)' }
  };
  var APPROVED = 'approved';
  var UNDER_REVIEW = 'under review';
  var SECOND_PASS = 'second-pass';

  function isDigitised(v) { return !!v && v.provenance === DIGITIZED; }

  // Where a digitised value stands with the owner: 'approved' only when its status says so, 'under review' for
  // anything else (a status this page does not know is never shown as approved); '' for every other value.
  function digitisedStatus(v) {
    if (!isDigitised(v)) return '';
    var d = v.digitised;
    return d && typeof d === 'object' && d.status === APPROVED ? APPROVED : UNDER_REVIEW;
  }

  function isDigitisedReview(v) { return digitisedStatus(v) === UNDER_REVIEW; }

  // Under review: an arbitration flag on the value or on its run, or a digitised value the owner has not approved.
  function isUnderReview(v) { return !!v && (v.disputed === true || isDigitisedReview(v)); }

  // The owner's short note on a digitised value (why it stays under review); '' when there is none.
  function digitisedNoteText(v) {
    var d = isDigitised(v) && v.digitised && typeof v.digitised === 'object' ? v.digitised : null;
    return d && !isBlank(d.note) ? clipWords(d.note) : '';
  }

  // {label, cls, title, detail} for a provenance shown as a badge (cited, digitised); null for reported or unknown.
  // A digitised value the owner keeps under review says so on its badge, with the owner's note in the title.
  function provenanceBadge(v) {
    var p = v && v.provenance;
    if (typeof p !== 'string' || !own(PROVENANCE_INFO, p)) return null;
    if (!isDigitisedReview(v)) return PROVENANCE_INFO[p];
    var note = digitisedNoteText(v);
    var text = 'read off a figure by the digitiser; under review' + (note ? ': ' + note : '');
    return { label: 'digitised · under review', cls: 'digitised review',
      title: text.charAt(0).toUpperCase() + text.slice(1), detail: 'digitised (' + text + ')' };
  }

  // One sentence on a digitised value for its details: which figure it was read off and where it stands with the
  // owner — approved, approved on the second pass over the flagged proposals (with the measurement, or with the
  // reader's value where nothing was measured), or under review with the owner's note. '' for every other value.
  function digitisedSentence(v) {
    if (!isDigitised(v)) return '';
    var d = v.digitised && typeof v.digitised === 'object' ? v.digitised : {};
    var s = 'Read off ' + (isBlank(v.figure) ? 'a figure' : clipWords(v.figure, 6)) + ' by the digitiser';
    var second = d.pass === SECOND_PASS;
    var how = d.method === 'reading' ? 'with the reader’s value and no measurement' : 'with the measurement';
    if (digitisedStatus(v) === APPROVED) {
      return s + (second ? '; approved by the owner on the second pass over the flagged proposals, ' + how + '.'
        : ' and approved by the owner.');
    }
    var note = digitisedNoteText(v);
    return s + (second ? '; taken up on the owner’s second pass over the flagged proposals, ' + how : '')
      + '; under review' + (note ? ': ' + note : '') + '.';
  }

  var DIGITISE_METHODS = {
    vector: 'vector (measured on the figure’s drawing in the PDF)',
    raster: 'raster (measured on the image of the figure)',
    reading: 'reading (read off the figure by eye; not measured)'
  };

  function methodText(m) { return own(DIGITISE_METHODS, m) ? DIGITISE_METHODS[m] : clipWords(str(m), 4); }

  // A number at 4 significant digits ("59.32", "0.01031", "1235000"); '' for anything else.
  function fmtSig(x, digits) {
    if (!isNum(x)) return '';
    return x === 0 ? '0' : String(Number(x.toPrecision(digits || 4)));
  }

  // A residual (reading against measurement, as a fraction of the axis range) as a percentage: 0.0054 → "0.54 %".
  function fmtPct(r) { return isNum(r) ? String(Number((r * 100).toPrecision(2))) + ' %' : ''; }

  // {label, cls, title, note} for where a digitised value stands with the owner, as a badge on its figure's page:
  // "approved", "approved · second pass" or "under review" (with the owner's note); null for every other value.
  function digitisedStanding(v) {
    if (!isDigitised(v)) return null;
    var review = isDigitisedReview(v);
    var second = !!v.digitised && typeof v.digitised === 'object' && v.digitised.pass === SECOND_PASS;
    return { label: review ? UNDER_REVIEW : APPROVED + (second ? ' · second pass' : ''),
      cls: review ? 'dispute-warn' : 'digitised', title: digitisedSentence(v), note: digitisedNoteText(v) };
  }

  // The digitised values taken from one figure, out of a parsed values.json; null when the values are not known.
  function figureValues(values, figureId) {
    if (!Array.isArray(values) || isBlank(figureId)) return null;
    return values.filter(function (v) {
      return isDigitised(v) && !!v.digitised && typeof v.digitised === 'object' && v.digitised.figure_id === figureId;
    });
  }

  // "3 values taken from this figure: 2 approved by the owner, 1 under review" for figureValues(); says so when the
  // values are not known, and when no value is taken from the figure.
  function figureValuesText(values) {
    if (!Array.isArray(values)) return 'where this figure’s values stand with the owner could not be loaded';
    if (!values.length) return 'no value is taken from this figure';
    var review = values.filter(isDigitisedReview).length;
    var approved = values.length - review;
    var parts = [];
    if (approved) parts.push(approved + ' approved by the owner');
    if (review) parts.push(review + ' under review');
    return values.length + (values.length === 1 ? ' value' : ' values') + ' taken from this figure: '
      + parts.join(', ');
  }

  // A digitised value's own details as [label, text] rows: where on the figure it was read, how, how far the reading
  // and the measurement are apart, the plotted value and the arithmetic when the value is derived from it, the
  // reader's estimate and the number the paper prints, when there are any, and where it stands with the owner.
  // [] for every other value.
  function digitisedRows(v) {
    var d = v && v.digitised;
    if (!isDigitised(v) || !d || typeof d !== 'object') return [];
    var out = [];
    if (!isBlank(d.where)) out.push(['where on the figure', clipWords(d.where)]);
    if (!isBlank(d.method)) out.push(['method', methodText(d.method)]);
    if (isNum(d.residual)) {
      out.push(['residual', fmtPct(d.residual) + ' of the axis range between reading and measurement']);
    }
    if (!isBlank(d.derivation)) {
      if (isNum(d.plotted)) out.push(['plotted value', fmtSig(d.plotted, 6)]);
      out.push(['arithmetic', clipWords(d.derivation)]);
    }
    if (isNum(d.estimate)) out.push(['reader’s estimate', fmtSig(d.estimate, 6)]);
    if (isNum(d.printed)) out.push(['printed in the paper', fmtSig(d.printed, 6)]);
    var note = digitisedNoteText(v);
    out.push(['review', digitisedStatus(v) === APPROVED
      ? 'approved by the owner' + (d.pass === SECOND_PASS ? ' on the second pass over the flagged proposals' : '')
      : 'under review' + (note ? ': ' + note : '')]);
    return out;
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
    var info = DISPUTE_CLASSES[d.class] || { cls: 'dispute-warn', short: 'under review', rank: 2 };
    var setup = isSetupScope(d);
    var label = (setup ? 'setup under review' : 'under review') + ' · ' + info.short;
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

  // One row per value: {idx, v, p (its papers.json record or null), adjacent, hay}. hay, the normalised search text,
  // is built once per row on first use (hayOf), or ahead of time in idle slices (indexRows): never per keystroke.
  function prepare(values, papers) {
    var by = indexPapers(papers);
    return (values || []).map(function (v, i) {
      var p = by[v.doc_id] || null;
      return { idx: i, v: v, p: p, adjacent: !!(p && p.adjacent === true), hay: null };
    });
  }

  function hayOf(r) {
    if (r.hay === null || r.hay === undefined) r.hay = haystack(r.v, r.p);
    return r.hay;
  }

  // Builds the search text of rows[from, from + n); returns the next index (rows.length when done).
  function indexRows(rows, from, n) {
    var end = Math.min(rows.length, (from || 0) + (n || rows.length));
    for (var i = from || 0; i < end; i++) hayOf(rows[i]);
    return end;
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

  // {ids, text} of a search: "id:<value id>" tokens name values outright (any of them); the rest searches as usual.
  function splitQuery(q) {
    var ids = [];
    var rest = [];
    str(q).split(/\s+/).filter(Boolean).forEach(function (t) {
      if (t.length > ID_PREFIX.length && t.slice(0, ID_PREFIX.length).toLowerCase() === ID_PREFIX) {
        ids.push(t.slice(ID_PREFIX.length));
      } else rest.push(t);
    });
    return { ids: ids, text: rest.join(' ') };
  }

  // The browser address that shows one value by its id; null without an id.
  function valueHref(id) { return isBlank(id) ? null : '/browse/?q=' + encodeURIComponent(ID_PREFIX + id); }

  function filterRows(rows, state) {
    var s = state || DEFAULT_STATE;
    var sq = splitQuery(s.q);
    var res = tokenMatchers(sq.text);
    return rows.filter(function (r) {
      var v = r.v;
      if (sq.ids.length && sq.ids.indexOf(v.id) < 0) return false;
      if (!matchAnode(v, s.anode)) return false;
      if (!matchPollutant(v, s.pollutant)) return false;
      if (s.field && v.field !== s.field) return false;
      if (s.prov && v.provenance !== s.prov) return false;
      if (s.disputed && !isUnderReview(v)) return false;
      if (s.adjacent === false && r.adjacent) return false;
      return !res.length || matchesAll(hayOf(r), res);
    });
  }

  // Counts for the status line. underReview: values with an arbitration flag or a digitised value the owner has not
  // approved (a value with both counts once). disputed: the arbitration flags, split into flags on the number and
  // flags on the run's setup. digitisedReview: the digitised values under review.
  function summarize(rows) {
    var docs = Object.create(null);
    var n = 0;
    var disputed = 0;
    var setup = 0;
    var digitisedReview = 0;
    var underReview = 0;
    rows.forEach(function (r) {
      if (!docs[r.v.doc_id]) { docs[r.v.doc_id] = true; n++; }
      if (r.v.disputed === true) {
        disputed++;
        if (isSetupScope(r.v.dispute)) setup++;
      }
      if (isDigitisedReview(r.v)) digitisedReview++;
      if (isUnderReview(r.v)) underReview++;
    });
    return { values: rows.length, papers: n, underReview: underReview, disputed: disputed,
      disputedValue: disputed - setup, disputedSetup: setup, digitisedReview: digitisedReview };
  }

  // "548 under review (104 on the number, 439 on the run’s setup, 5 digitised)" from summarize(); '' when none is.
  function underReviewText(s) {
    if (!s || !s.underReview) return '';
    var fmt = function (k) { return s[k].toLocaleString('en-US'); };
    var parts = [];
    if (s.disputed) parts.push(fmt('disputedValue') + ' on the number', fmt('disputedSetup') + ' on the run’s setup');
    if (s.digitisedReview) parts.push(fmt('digitisedReview') + ' digitised');
    return fmt('underReview') + ' under review (' + parts.join(', ') + ')';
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

  // A row's sort key for key/dir, computed once and kept on the row.
  function sortKey(r, key, dir, get) {
    var slot = key + (key === 'value' ? ':' + dir : '');
    if (!r.sk) r.sk = Object.create(null);
    if (!(slot in r.sk)) r.sk[slot] = get(r, dir);
    return r.sk[slot];
  }

  // Stable sort of rows by key/dir; '' or unknown key = the export's own order.
  function sortRows(rows, key, dir) {
    var get = sortFn(key);
    var out = rows.slice();
    if (!get) return out.sort(function (a, b) { return a.idx - b.idx; });
    var sign = dir === 'desc' ? -1 : 1;
    var dec = out.map(function (r) { return { r: r, k: sortKey(r, key, dir, get) }; });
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

  function strList(x) {
    return Array.isArray(x) ? x.filter(function (y) { return typeof y === 'string' && y.trim(); }) : [];
  }

  function paperHay(p) {
    return norm([p.first_author, strList(p.authors).join(' '), p.year, p.title, p.journal, p.doc_id, p.doi, p.type,
      strList(p.process).join(' '), strList(p.anodes).join(' '), strList(p.pollutants).join(' '),
      strList(p.probes).join(' ')]
      .filter(function (x) { return !isBlank(x); }).join(' \u0001 '));
  }

  // The byline: papers.authors when the export has them (the first 10, then "et al."), else the first author and
  // "et al."; '' when neither is known. The names are separate fields, joined.
  function authorsText(p) {
    var list = strList(p && p.authors);
    if (list.length) {
      var shown = list.slice(0, MAX_AUTHORS_SHOWN).map(function (a) { return clipWords(a, 8); }).join(', ');
      return list.length > MAX_AUTHORS_SHOWN ? shown + ' et al.' : shown;
    }
    return p && !isBlank(p.first_author) ? clipWords(p.first_author, 8) + ' et al.' : '';
  }

  // The paper's alphabetically first anode (case-insensitive, numbers in order); null when it lists none.
  function firstAnode(p) {
    var list = strList(p && p.anodes).slice().sort(collator.compare);
    return list.length ? list[0] : null;
  }

  // [[anode, number of papers], …] over the papers' anode lists, sorted by name.
  function paperAnodeCounts(papers) {
    var counts = Object.create(null);
    (papers || []).forEach(function (p) {
      var seen = Object.create(null);
      strList(p.anodes).forEach(function (a) {
        if (seen[a]) return;
        seen[a] = true;
        counts[a] = (counts[a] || 0) + 1;
      });
    });
    return Object.keys(counts).sort(collator.compare).map(function (k) { return [k, counts[k]]; });
  }

  // papers.json records matching {q, type, adjacent, withValues, anode}; the order is kept. anode NONE = papers that
  // list no anode.
  function filterPapers(papers, opts) {
    var o = opts || {};
    var res = tokenMatchers(o.q);
    return (papers || []).filter(function (p) {
      if (o.type && p.type !== o.type) return false;
      if (o.adjacent === false && p.adjacent === true) return false;
      if (o.withValues && !(p.n_values > 0)) return false;
      if (o.anode === NONE && strList(p.anodes).length) return false;
      if (o.anode && o.anode !== NONE && strList(p.anodes).indexOf(o.anode) < 0) return false;
      return !res.length || matchesAll(paperHay(p), res);
    });
  }

  function intOrNull(x) { return Number.isInteger(x) ? x : null; }

  var PAPER_SORTS = {
    paper: function (p) { return [textOrNull(p.first_author), intOrNull(p.year), str(p.doc_id)]; },
    year: function (p) { return [intOrNull(p.year), textOrNull(p.first_author)]; },
    title: function (p) { return [textOrNull(p.title)]; },
    anode: function (p) { return [firstAnode(p), textOrNull(p.first_author), intOrNull(p.year)]; },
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
    if (Number.isInteger(s.page) && s.page > 1) p.set('page', String(Math.min(s.page, MAX_PAGE)));
    if (PAGE_SIZES.indexOf(s.size) >= 0 && s.size !== DEFAULT_PAGE_SIZE) p.set('size', String(s.size));
    var out = p.toString();
    return out ? '?' + out : '';
  }

  function intParam(x) { return /^\d{1,6}$/.test(str(x)) ? parseInt(x, 10) : null; }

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
      dir: sortFn(sort) && p.get('dir') === 'desc' ? 'desc' : 'asc',
      page: Math.min(Math.max(intParam(p.get('page')) || 1, 1), MAX_PAGE),
      size: PAGE_SIZES.indexOf(intParam(p.get('size'))) >= 0 ? intParam(p.get('size')) : DEFAULT_PAGE_SIZE
    };
  }

  /* ---------- pagination ---------- */

  // {page, pages, size, start, end, total} for a 1-based page, clamped to the pages there are (at least one).
  function paginate(total, page, size) {
    var n = Number.isInteger(total) && total > 0 ? total : 0;
    var sz = Number.isInteger(size) && size > 0 ? size : DEFAULT_PAGE_SIZE;
    var pages = Math.max(1, Math.ceil(n / sz));
    var pg = Math.min(Math.max(Number.isInteger(page) ? page : 1, 1), pages);
    var start = (pg - 1) * sz;
    return { page: pg, pages: pages, size: sz, start: start, end: Math.min(start + sz, n), total: n };
  }

  // The page that keeps the row at index `start` in view after the page size changes.
  function pageForRow(start, size) { return Math.floor(Math.max(start, 0) / size) + 1; }

  function isPaperSort(key) { return typeof key === 'string' && Object.prototype.hasOwnProperty.call(PAPER_SORTS, key); }

  // /papers/: {q, type, adjacent, withValues, anode, sort, dir}; defaults (all papers, by first author) are omitted.
  function encodePaperState(state) {
    var s = state || PAPER_DEFAULT_STATE;
    var p = new URLSearchParams();
    if (s.q && s.q.trim()) p.set('q', s.q.trim());
    if (PAPER_TYPES.indexOf(s.type) >= 0) p.set('type', s.type);
    if (s.adjacent === false) p.set('adjacent', '0');
    if (s.withValues) p.set('values', '1');
    if (s.anode) p.set('anode', s.anode);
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
      anode: str(p.get('anode')),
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

  // The paper page's sections: one per field, the metric fields first in meta.fields order (fields the export does
  // not describe next, by name), then "other" quantities. Each {field, label, unit, description, values}; metric
  // values keep the export's order, "other" values are ordered by quantity name.
  function groupByField(values, meta) {
    var groups = Object.create(null);
    (values || []).forEach(function (v) {
      var f = isBlank(v.field) ? 'other' : String(v.field);
      (groups[f] = groups[f] || []).push(v);
    });
    var known = meta && meta.fields && typeof meta.fields === 'object' ? Object.keys(meta.fields) : [];
    var order = known.filter(function (f) { return f !== 'other' && groups[f]; });
    Object.keys(groups).sort(collator.compare).forEach(function (f) {
      if (f !== 'other' && order.indexOf(f) < 0) order.push(f);
    });
    if (groups.other) order.push('other');
    return order.map(function (f) {
      var vs = groups[f];
      if (f === 'other') {
        vs = vs.map(function (v, i) { return { v: v, i: i }; }).sort(function (a, b) {
          return cmpOne(textOrNull(a.v.quantity), textOrNull(b.v.quantity), 1) || a.i - b.i;
        }).map(function (d) { return d.v; });
      }
      var help = fieldHelp(f, meta);
      return { field: f, label: f === 'other' ? 'Other quantities' : help.description || f, unit: help.unit,
        description: help.description, values: vs };
    });
  }

  /* ---------- column and condition descriptions (tooltips) ---------- */

  // Built-in explanations, used when meta.json carries none (meta.columns / meta.condition_fields come from the
  // engine's ontology.yaml). Each is one sentence of at most 25 words.
  var COLUMN_HELP = {
    paper: 'The paper the value comes from: first author and year. Opens the paper’s page.',
    anode: 'Anode or catalyst material of the run, with its dopant and architecture when recorded.',
    pollutant: 'Target pollutant of the run, or the •OH probe or spin trap when the run used no pollutant.',
    field: 'What was measured: a field of the closed vocabulary, or “other” with the paper’s own name for the '
      + 'quantity.',
    value: 'The number as printed in the paper, with its unit; ranges and bounds as printed.',
    unit: 'Unit of the value as printed in the paper.',
    conditions: 'Operating point of the run: current density, potential or cell voltage, pH, temperature and '
      + 'electrolyte. Hover or expand for all conditions.',
    page: 'Page of the paper the number is printed on; p.S… is a page of the supporting information.',
    figure_table: 'Figure or table the number was read from, when it is not only in the text.',
    provenance: 'Reported: measured in this paper. Cited: attributed to another work. Digitised: read off a figure; '
      + 'approved by the owner unless marked under review.',
    dispute: 'Under review: blinded arbitration between two independent extractions flagged this value; the flag '
      + 'is still queued, and the value shown is the knowledge base’s, unchanged.',
    quote: 'Expand for a verbatim quote of at most 25 words from the cited page, and every recorded condition.',
    source: 'Link to the paper by its DOI; the full text is not served here.',
    run: 'The paper’s own label for the run, and its operating conditions.'
  };

  var CONDITION_HELP = {
    j_mA_cm2: { unit: 'mA cm-2', description: 'applied current density' },
    E_V: { unit: 'V', description: 'applied anode potential, against the reference electrode given' },
    E_ref: { unit: null, description: 'reference electrode of the potential' },
    cell_voltage_V: { unit: 'V', description: 'voltage across the two-electrode cell' },
    pH: { unit: null, description: 'pH of the solution' },
    temperature_C: { unit: '°C', description: 'temperature of the solution' },
    c0_mg_L: { unit: 'mg L-1', description: 'initial concentration of the pollutant' },
    supporting_ion: { unit: null, description: 'main ion of the supporting electrolyte' },
    cell_mode: { unit: null, description: 'how the cell was operated, e.g. batch or flow-through' },
    electrolyte: { unit: null, description: 'supporting electrolyte and its concentration' }
  };

  function own(obj, key) { return !!obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key); }

  // The explanation of a table column: meta.columns[key] when the export has one, else the built-in text.
  function columnHelp(key, meta) {
    var cols = meta && meta.columns;
    if (own(cols, key) && typeof cols[key] === 'string' && cols[key].trim()) return clipWords(cols[key]);
    return own(COLUMN_HELP, key) ? COLUMN_HELP[key] : '';
  }

  // {unit, description} of a condition key: meta.condition_fields when present, else the built-in text.
  function conditionHelp(key, meta) {
    var cf = meta && meta.condition_fields;
    var base = own(CONDITION_HELP, key) ? CONDITION_HELP[key] : { unit: null, description: '' };
    var f = own(cf, key) && cf[key] && typeof cf[key] === 'object' ? cf[key] : null;
    var d = f && typeof f.description === 'string' && f.description.trim() ? clipWords(f.description)
      : base.description;
    var u = f && typeof f.unit === 'string' && f.unit.trim() ? clipWords(f.unit, 6) : base.unit;
    return { unit: u || null, description: d || '' };
  }

  // {unit, description} of a metric field from meta.fields; "other" has a fixed explanation.
  function fieldHelp(key, meta) {
    if (key === 'other') return { unit: null, description: 'any other quantity, named as in the paper' };
    var f = meta && own(meta.fields, key) ? meta.fields[key] : null;
    return { unit: f && f.unit ? String(f.unit) : null,
      description: f && f.description ? clipWords(f.description) : '' };
  }

  // The conditions cell's tooltip: one line per recorded condition, "label: value — description". The lines are
  // separate fields side by side; the context line (≤ 25 words, as exported) comes last.
  function conditionTooltip(c, meta) {
    if (!c) return '';
    var lines = [];
    CONDITION_LABELS.forEach(function (pair) {
      var k = pair[0];
      if (k === 'cid') return;
      var t = fmtNum(c[k]);
      if (!t) return;
      var help = conditionHelp(k, meta);
      lines.push(pair[1] + ': ' + t + (help.description ? ' — ' + help.description : ''));
    });
    if (!isBlank(c.ctx)) lines.push('run: ' + clipWords(c.ctx));
    return lines.join('\n');
  }

  /* ---------- digitised figures (dataset/figures.json, the /figure/ pages) ---------- */

  var FIGURE_ID = /^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*$/;   // as in tools/sync_site_data.py: an address and a file name
  var POINT_FLAGS = ['accepted', 'flagged', 'reading only'];   // a point's code 0, 1, 2
  var FIGURE_SOURCES = {
    vector: 'vector (the figure is a drawing in the PDF)',
    raster: 'raster (the figure is an image in the PDF)',
    scanned: 'scanned (the page is a scan)'
  };
  var SERIES_COLOURS = 8;           // .c0 – .c7 in style.css, in the palette's fixed order
  var SERIES_SHAPES = ['circle', 'square', 'triangle', 'diamond'];

  function isFigureId(id) { return typeof id === 'string' && id.length <= 64 && FIGURE_ID.test(id); }

  function figureHref(id) { return isFigureId(id) ? '/figure/?id=' + encodeURIComponent(id) : null; }

  // Where a figure's points are served as a table: only under the name the data contract gives the file.
  function figureCsvHref(fig) {
    return fig && isFigureId(fig.id) && fig.csv === 'series/' + fig.id + '.csv' ? '/dataset/series/' + fig.id + '.csv'
      : null;
  }

  // The local review copy of the paper's figure. It is never part of the published site (git-ignored, not deployed).
  function figureSnapSrc(id) { return isFigureId(id) ? '/figure/snaps/' + id + '/whole.png' : null; }

  // True for this machine or a private network (localhost, 127.x, 10.x, 192.168.x, 172.16–31.x, *.local): the only
  // places where the figure page looks for a review copy of the paper's figure.
  function isLocalHost(hostname) {
    var hn = str(hostname).toLowerCase().replace(/^\[|\]$/g, '');
    if (hn === 'localhost' || hn === '::1' || /\.local(host)?$/.test(hn)) return true;
    var m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(hn);
    if (!m) return false;
    var a = parseInt(m[1], 10);
    var b = parseInt(m[2], 10);
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  }

  // The figure records of a parsed figures.json that have a usable id; [] for anything else.
  function figureList(data) {
    var list = data && Array.isArray(data.figures) ? data.figures : [];
    return list.filter(function (f) { return !!f && typeof f === 'object' && isFigureId(f.id); });
  }

  // The figure for /figure/?id=<figure id>; null when there is no id or no such figure.
  function findFigure(figures, search) {
    var id = str(new URLSearchParams(search || '').get('id')).trim();
    if (!id) return null;
    for (var i = 0; i < (figures || []).length; i++) if (figures[i].id === id) return figures[i];
    return null;
  }

  function byFigureId(a, b) { return collator.compare(str(a.id), str(b.id)); }

  // A paper's figures in natural order (fig2 before fig10).
  function figuresOfPaper(figures, docId) {
    return (figures || []).filter(function (f) { return f.doc_id === docId; }).sort(byFigureId);
  }

  // [{doc_id, paper, figures}], one per paper, in the paper list's order (first author, year, id).
  function groupFiguresByPaper(figures, papers) {
    var by = indexPapers(papers);
    var groups = Object.create(null);
    var order = [];
    (figures || []).forEach(function (f) {
      var k = str(f.doc_id);
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(f);
    });
    var out = order.map(function (k) {
      return { doc_id: k, paper: by[k] || null, figures: groups[k].slice().sort(byFigureId) };
    });
    var key = function (g) { return PAPER_SORTS.paper(g.paper || { doc_id: g.doc_id }); };
    return out.sort(function (a, b) {
      var ka = key(a);
      var kb = key(b);
      for (var i = 0; i < ka.length; i++) {
        var c = cmpOne(ka[i], kb[i], 1);
        if (c) return c;
      }
      return 0;
    });
  }

  // "70 points: 64 accepted, 6 flagged" — the counts that are not zero.
  function figureCountsText(f) {
    var n = Number.isInteger(f && f.points) ? f.points : 0;
    var parts = [];
    [['accepted', f && f.accepted], ['flagged', f && f.flagged], ['reading only', f && f.reading_only]]
      .forEach(function (p) { if (Number.isInteger(p[1]) && p[1] > 0) parts.push(p[1] + ' ' + p[0]); });
    return n + (n === 1 ? ' point' : ' points') + (parts.length ? ': ' + parts.join(', ') : '');
  }

  // An axis as text: "Charge (Ah)"; the unit is left out when the title already carries it ("% colour removal").
  function axisLabel(axis, fallback) {
    var t = clipWords(str(axis && axis.title).trim());
    var u = clipWords(str(axis && axis.unit).trim(), 8);
    if (t && u) return hasUnit(t, u) ? t : t + ' (' + u + ')';
    return t || u || fallback || '';
  }

  // Colour and marker of the i-th series of a panel: eight colours in fixed order; the marker changes with every
  // series and again when the colours come round, so no two of 32 series share both.
  function seriesStyle(i) {
    var n = Number.isInteger(i) && i >= 0 ? i : 0;
    return { colour: n % SERIES_COLOURS,
      shape: SERIES_SHAPES[(n + Math.floor(n / SERIES_COLOURS)) % SERIES_SHAPES.length] };
  }

  // A panel as the charts to draw, one per y axis in use (a second axis gets its own chart, never a second scale on
  // the first): [{key, axis, series: [{s, index}]}], index being the series' place in the panel (its colour).
  function panelCharts(panel) {
    var out = [];
    var all = panel && Array.isArray(panel.series) ? panel.series : [];
    ['y', 'y2'].forEach(function (key) {
      var list = [];
      all.forEach(function (s, i) {
        if (s && typeof s === 'object' && (s.axis === key || (key === 'y' && s.axis !== 'y2'))) {
          list.push({ s: s, index: i });
        }
      });
      if (list.length && panel[key]) out.push({ key: key, axis: panel[key], series: list });
    });
    return out;
  }

  // About n round tick values (steps of 1, 2 or 5 × 10^k) inside [lo, hi]; a tick within 1 % of the span beyond an
  // end counts as inside (a frame measured as 14.98 still gets its 15).
  function niceTicks(lo, hi, n) {
    if (!isNum(lo) || !isNum(hi)) return [];
    if (lo === hi) return [lo];
    var a = Math.min(lo, hi);
    var b = Math.max(lo, hi);
    var raw = (b - a) / Math.max(1, n || 5);
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var f = raw / mag;
    var step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag;
    var slack = (b - a) * 0.01;
    var out = [];
    for (var k = Math.ceil((a - slack) / step); k * step <= b + slack && out.length < 60; k++) {
      out.push(Number((k * step).toPrecision(12)));
    }
    return out;
  }

  // Ticks of a log axis: the powers of ten inside [lo, hi]; 1-2-5 steps when fewer than two fall inside.
  function logTicks(lo, hi) {
    if (!(lo > 0) || !(hi > 0) || !isNum(lo) || !isNum(hi)) return [];
    var a = Math.min(lo, hi) * (1 - 1e-9);
    var b = Math.max(lo, hi) * (1 + 1e-9);
    var e0 = Math.floor(Math.log10(a));
    var e1 = Math.ceil(Math.log10(b));
    var out = [];
    var e;
    for (e = e0; e <= e1; e++) if (Math.pow(10, e) >= a && Math.pow(10, e) <= b) out.push(Math.pow(10, e));
    if (out.length < 2) {
      out = [];
      for (e = e0 - 1; e <= e1; e++) {
        [1, 2, 5].forEach(function (m) {
          var v = Number((m * Math.pow(10, e)).toPrecision(12));
          if (v >= a && v <= b) out.push(v);
        });
      }
    }
    while (out.length > 9) out = out.filter(function (_v, i) { return i % 2 === 0; });
    return out;
  }

  var SUPERSCRIPT = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };

  // A tick value as text: "0", "0.4", "−20", "1500"; a power of ten from 10⁵ up and below 10⁻³ ("10⁻⁴", "2×10⁵").
  function fmtTick(x) {
    if (!isNum(x)) return '';
    if (x === 0) return '0';
    var a = Math.abs(x);
    if (a >= 1e5 || a < 1e-3) {
      var e = Math.floor(Math.log10(a) + 1e-9);
      var m = Number((a / Math.pow(10, e)).toPrecision(3));
      if (m >= 10) { m = m / 10; e += 1; }
      var exp = String(e).split('').map(function (ch) { return SUPERSCRIPT[ch] || ch; }).join('');
      return (x < 0 ? '−' : '') + (m === 1 ? '' : m + '×') + '10' + exp;
    }
    return String(Number(x.toPrecision(6))).replace('-', '−');
  }

  // The numbers an axis has to span in the re-plot: its printed range when the export gives one, widened to hold
  // every point (a point outside the range is still drawn), or the points alone, with a little room. A log axis
  // keeps positive numbers only. {lo, hi, log}; null when there is nothing to draw.
  function axisDomain(axis, vals) {
    var log = !!axis && axis.scale === 'log';
    var ok = function (x) { return isNum(x) && (!log || x > 0); };
    var rng = axis && Array.isArray(axis.range) && axis.range.length === 2 && axis.range.every(ok) ? axis.range : [];
    var lo = Infinity;
    var hi = -Infinity;
    (vals || []).concat(rng).forEach(function (x) {
      if (!ok(x)) return;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    });
    if (lo > hi) return null;
    if (lo === hi) {
      var pad = log ? null : Math.abs(lo) * 0.1 || 1;
      return log ? { lo: lo / 2, hi: hi * 2, log: true } : { lo: lo - pad, hi: hi + pad, log: false };
    }
    var rlo = rng.length ? Math.min(rng[0], rng[1]) : null;
    var rhi = rng.length ? Math.max(rng[0], rng[1]) : null;
    var room = log ? Math.pow(hi / lo, 0.04) : (hi - lo) * 0.04;
    if (rlo === null || lo < rlo) lo = log ? lo / room : lo - room;
    if (rhi === null || hi > rhi) hi = log ? hi * room : hi + room;
    return { lo: lo, hi: hi, log: log };
  }

  // Where v falls in a domain, 0 at lo and 1 at hi; null when it cannot be placed (not a number; ≤ 0 on a log axis).
  function scaleFrac(dom, v) {
    if (!dom || !isNum(v) || (dom.log && !(v > 0))) return null;
    return dom.log ? Math.log(v / dom.lo) / Math.log(dom.hi / dom.lo) : (v - dom.lo) / (dom.hi - dom.lo);
  }

  function axisTicks(dom, n) {
    if (!dom) return [];
    return dom.log ? logTicks(dom.lo, dom.hi) : niceTicks(dom.lo, dom.hi, n);
  }

  // A point's place on a category axis: its x as text; a category without a name takes its place in its series.
  function categoryKey(x, i) { return isBlank(x) ? '#' + (i + 1) : String(x); }

  // The categories of a category axis, in order of first appearance over the series.
  function categoryList(series) {
    var seen = Object.create(null);
    var out = [];
    (series || []).forEach(function (s) {
      (s && Array.isArray(s.points) ? s.points : []).forEach(function (pt, i) {
        var k = categoryKey(Array.isArray(pt) ? pt[0] : null, i);
        if (!seen[k]) { seen[k] = true; out.push(k); }
      });
    });
    return out;
  }

  // "accepted", "flagged" or "reading only" for a point's code; '' for anything else.
  function pointFlag(code) { return own(POINT_FLAGS, code) && Number.isInteger(code) ? POINT_FLAGS[code] : ''; }

  /* ---------- CSV of the filtered view ---------- */

  var CSV_COLUMNS = [
    'id', 'doi', 'doi_url', 'first_author', 'year', 'journal', 'anode', 'dopant', 'pollutant', 'probe', 'field',
    'quantity', 'value', 'value_min', 'value_max', 'value_text', 'unit', 'qualifier', 'page', 'figure', 'table',
    'provenance', 'digitised_status', 'under_review', 'review_class', 'cid', 'j_mA_cm2', 'E_V', 'E_ref',
    'cell_voltage_V', 'pH', 'temperature_C', 'c0_mg_L', 'electrolyte', 'supporting_ion', 'cell_mode', 'context'
  ];
  var PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  var FORMULA_START = /^\s*[=+\-@]|^[\t\r]/;

  function numCell(x) { return isNum(x) ? String(x) : ''; }
  function textCell(x) { return isBlank(x) ? '' : clipWords(String(x)); }

  // The page as a number when the label is just "p.<page>", else the label as printed ("p.S3", "p.3–4").
  function csvPage(v) {
    var label = str(v.page_label);
    if (Number.isInteger(v.page) && (!label || label === 'p.' + v.page)) return String(v.page);
    return pageLabel(v);
  }

  // One value as {column: text} for the CSV: values, units, conditions, page / figure / table, DOI. Never the quote
  // or the dispute note.
  function csvRecord(v) {
    var c = v.conditions || {};
    return {
      id: textCell(v.id), doi: isValidDoi(v.doi) ? v.doi : '', doi_url: doiUrl(v.doi) || '',
      first_author: textCell(v.first_author), year: numCell(v.year), journal: textCell(v.journal),
      anode: textCell(v.anode), dopant: textCell(listText(v.dopant)), pollutant: textCell(v.pollutant),
      probe: textCell(v.probe), field: textCell(v.field), quantity: textCell(v.quantity), value: numCell(v.value),
      value_min: numCell(v.value_min), value_max: numCell(v.value_max), value_text: textCell(v.value_text),
      unit: textCell(v.unit), qualifier: textCell(v.qualifier), page: csvPage(v), figure: textCell(v.figure),
      table: textCell(v.table), provenance: textCell(v.provenance), digitised_status: digitisedStatus(v),
      under_review: isUnderReview(v) ? 'true' : 'false',
      review_class: v.dispute && typeof v.dispute === 'object' ? textCell(v.dispute.class) : '',
      cid: textCell(c.cid), j_mA_cm2: fmtNum(c.j_mA_cm2), E_V: fmtNum(c.E_V), E_ref: textCell(c.E_ref),
      cell_voltage_V: fmtNum(c.cell_voltage_V), pH: fmtNum(c.pH), temperature_C: fmtNum(c.temperature_C),
      c0_mg_L: fmtNum(c.c0_mg_L), electrolyte: textCell(c.electrolyte), supporting_ion: textCell(c.supporting_ion),
      cell_mode: textCell(c.cell_mode), context: textCell(c.ctx)
    };
  }

  // RFC 4180 field: quoted when it holds a comma, quote or line break (quotes doubled). A cell that a spreadsheet
  // would run as a formula (= + - @ first, or a leading tab / carriage return) gets a leading ' unless it is a plain
  // number such as -0.5.
  function csvCell(x) {
    var s = isBlank(x) ? '' : String(x).replace(ZW, '');
    if (FORMULA_START.test(s) && !PLAIN_NUMBER.test(s)) s = '\'' + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  // The whole CSV text: UTF-8 byte-order mark, a header row, one CRLF-terminated line per value.
  function toCsv(values) {
    var lines = [CSV_COLUMNS.join(',')];
    (values || []).forEach(function (v) {
      var rec = csvRecord(v);
      lines.push(CSV_COLUMNS.map(function (k) { return csvCell(rec[k]); }).join(','));
    });
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  function slug(s, max) {
    return norm(s).replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max || 40).replace(/-+$/, '');
  }

  function ymd(d) {
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  // catlab-values-<filters>-<YYYY-MM-DD>.csv, e.g. catlab-values-k_obs_min-1_under-review-2026-12-09.csv; "all" without
  // filters.
  function csvFilename(state, date) {
    var s = state || DEFAULT_STATE;
    var parts = [];
    if (s.field) parts.push(slug(s.field));
    if (s.anode) parts.push(s.anode === NONE ? 'no-anode' : slug(s.anode));
    if (s.pollutant) {
      parts.push(s.pollutant === NONE ? 'no-pollutant' : s.pollutant === PROBE_ANY ? 'probe-runs'
        : slug(s.pollutant.replace(PROBE_PREFIX, 'probe-')));
    }
    if (s.q && s.q.trim()) parts.push('q-' + slug(s.q, 30));
    if (s.prov) parts.push(s.prov);
    if (s.disputed) parts.push('under-review');
    if (s.adjacent === false) parts.push('core');
    var filters = parts.filter(Boolean).join('_').slice(0, 80).replace(/[-_]+$/, '') || 'all';
    return 'catlab-values-' + filters + '-' + ymd(date instanceof Date && !isNaN(date) ? date : new Date()) + '.csv';
  }

  /* ---------- where a column explanation (ⓘ) opens ---------- */

  // anchor: the ⓘ button's box {left, top, bottom}; box: the explanation's {width, height}; view: the viewport's
  // {width, height}. Below the button (above it when there is no room below and there is above), left edge at the
  // button's, then shifted so the whole box stays at least `margin` px inside the viewport. Returns {left, top}.
  function placeTip(anchor, box, view, margin) {
    var m = typeof margin === 'number' ? margin : 8;
    var gap = 4;
    var left = Math.max(m, Math.min(anchor.left, view.width - box.width - m));
    var top = anchor.bottom + gap;
    if (top + box.height > view.height - m && anchor.top - gap - box.height >= m) top = anchor.top - gap - box.height;
    return { left: Math.round(left), top: Math.round(top) };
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
    NONE: NONE, PROBE_PREFIX: PROBE_PREFIX, PROBE_ANY: PROBE_ANY, PAGE_SIZES: PAGE_SIZES,
    DEFAULT_PAGE_SIZE: DEFAULT_PAGE_SIZE, MAX_WORDS: MAX_WORDS,
    MAX_CHARS: MAX_CHARS, DEFAULT_STATE: DEFAULT_STATE, SORT_KEYS: SORT_KEYS, DISPUTE_CLASSES: DISPUTE_CLASSES,
    PAPER_SORT_KEYS: PAPER_SORT_KEYS, PAPER_DEFAULT_STATE: PAPER_DEFAULT_STATE, PAPER_TYPES: PAPER_TYPES,
    norm: norm, tokens: tokens, tokenMatchers: tokenMatchers, wordCount: wordCount, clipWords: clipWords,
    isValidDoi: isValidDoi, doiUrl: doiUrl, isSafeHref: isSafeHref, paperHref: paperHref, findPaper: findPaper,
    pageLabel: pageLabel, figTable: figTable, hasUnit: hasUnit, boundInfo: boundInfo, formatValue: formatValue,
    anodeText: anodeText, runLabel: runLabel, listText: listText, anodeElements: anodeElements, dopantText: dopantText,
    anodeDetail: anodeDetail, compactConditions: compactConditions, conditionList: conditionList,
    quotePageLabel: quotePageLabel, noQuoteText: noQuoteText,
    pollutantInfo: pollutantInfo, isSetupScope: isSetupScope, disputeBadge: disputeBadge, quoteSourceText: quoteSourceText,
    indexPapers: indexPapers, prepare: prepare, filterRows: filterRows, summarize: summarize,
    distinctCounts: distinctCounts, sortRows: sortRows, encodeState: encodeState, decodeState: decodeState,
    groupByCondition: groupByCondition, filterPapers: filterPapers, sortPapers: sortPapers,
    encodePaperState: encodePaperState, decodePaperState: decodePaperState, qaCategories: qaCategories,
    authorsText: authorsText, firstAnode: firstAnode, paperAnodeCounts: paperAnodeCounts, groupByField: groupByField,
    hayOf: hayOf, indexRows: indexRows, paginate: paginate, pageForRow: pageForRow,
    COLUMN_HELP: COLUMN_HELP, CONDITION_HELP: CONDITION_HELP, columnHelp: columnHelp, conditionHelp: conditionHelp,
    fieldHelp: fieldHelp, conditionTooltip: conditionTooltip, placeTip: placeTip,
    CSV_COLUMNS: CSV_COLUMNS, csvRecord: csvRecord, csvCell: csvCell, toCsv: toCsv, csvFilename: csvFilename,
    DIGITIZED: DIGITIZED, PROVENANCES: PROVENANCES, isDigitised: isDigitised, provenanceBadge: provenanceBadge,
    digitisedStatus: digitisedStatus, isDigitisedReview: isDigitisedReview, isUnderReview: isUnderReview,
    digitisedSentence: digitisedSentence, underReviewText: underReviewText, digitisedStanding: digitisedStanding,
    figureValues: figureValues, figureValuesText: figureValuesText,
    digitisedRows: digitisedRows, methodText: methodText, fmtSig: fmtSig, fmtPct: fmtPct, splitQuery: splitQuery,
    valueHref: valueHref, FIGURE_SOURCES: FIGURE_SOURCES, isFigureId: isFigureId, figureHref: figureHref,
    figureCsvHref: figureCsvHref, figureSnapSrc: figureSnapSrc, isLocalHost: isLocalHost, figureList: figureList,
    findFigure: findFigure, figuresOfPaper: figuresOfPaper, groupFiguresByPaper: groupFiguresByPaper,
    figureCountsText: figureCountsText, axisLabel: axisLabel, seriesStyle: seriesStyle, panelCharts: panelCharts,
    niceTicks: niceTicks, logTicks: logTicks, fmtTick: fmtTick, axisDomain: axisDomain, scaleFrac: scaleFrac,
    axisTicks: axisTicks, categoryKey: categoryKey, categoryList: categoryList, pointFlag: pointFlag
  };
});
