// node --test tests/js/ — unit tests for assets/core.js (pure logic of the static site).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../../assets/core.js');

const base = {
  doi: '10.5555/a.1', first_author: 'Alpha', year: 2019, journal: 'J', anode: 'BDD', run_label: null, dopant: null,
  architecture: null, substrate: null, pollutant: 'phenol', probe: null, field: 'k_obs_min-1',
  quantity: 'observed pseudo-first-order rate constant', value: 1, value_min: null, value_max: null, value_text: '1',
  unit: 'min-1', conditions: { cid: 'c1' }, page: 3, page_label: 'p.3', figure: null, table: null, quote: null,
  provenance: 'reported', headline: false, disputed: false, dispute: null
};
const V = (id, doc, kw = {}) => ({ ...base, id, doc_id: doc, ...kw });

const papers = [
  { doc_id: 'A', doi: '10.5555/a.1', title: 'Paper A', adjacent: false },
  { doc_id: 'B', doi: '10.5555/B.2', title: 'Paper B on µM •OH', adjacent: false },
  { doc_id: 'Z', doi: null, title: 'Adjacent OER paper', adjacent: true }
];
const values = [
  V('A:1', 'A', { value: 0.5, value_text: '0.5' }),
  V('A:2', 'A', { anode: 'PbO2', field: 'TOC_removal_pct', value: null, value_min: 85, value_max: 92,
    value_text: '85–92', unit: '%', page: null, page_label: 'p.S3' }),
  V('A:3', 'A', { anode: null, pollutant: null, probe: 'DMPO', field: 'oh_yield_uM', value: 12, value_text: '12',
    unit: 'µM', provenance: 'cited', conditions: { cid: 'c2', ctx: 'in 0.05 M Na2SO4 at 30 mA cm⁻²' } }),
  V('B:1', 'B', { first_author: 'beta', year: 2001, value: null, value_text: 'n.d.', disputed: true,
    dispute: { class: 'PROBABLE Qwen-right', note: 'competing reading 3.0', item: 'ARB1', scope: 'value' } }),
  V('B:2', 'B', { first_author: 'beta', year: 2001, pollutant: 'coumarin-free', probe: 'coumarin', value: 10,
    value_text: '10', page: 12, page_label: 'p.12', disputed: true,
    dispute: { class: 'UNRESOLVED', note: 'setup split', item: 'ARB2', scope: 'condition' } }),
  V('Z:1', 'Z', { doi: null, first_author: 'Zed', year: null, anode: 'IrO2', pollutant: null, field: 'other',
    quantity: 'Tafel slope', value: 52, value_text: '52', page: 2, page_label: 'p.2' })
];
const rows = C.prepare(values, papers);
const ids = (rs) => rs.map((r) => r.v.id);
const F = (kw) => C.filterRows(rows, { ...C.DEFAULT_STATE, ...kw });

test('prepare links each value to its paper and marks adjacent papers', () => {
  assert.equal(rows.length, 6);
  assert.equal(rows[0].p.title, 'Paper A');
  assert.deepEqual(rows.filter((r) => r.adjacent).map((r) => r.v.id), ['Z:1']);
});

test('filter by anode, including values not tied to an anode', () => {
  assert.deepEqual(ids(F({ anode: 'BDD' })), ['A:1', 'B:1', 'B:2']);
  assert.deepEqual(ids(F({ anode: C.NONE })), ['A:3']);
  assert.deepEqual(ids(F({ anode: 'nothing' })), []);
});

test('filter by pollutant, probe and probe-only runs', () => {
  assert.deepEqual(ids(F({ pollutant: 'phenol' })), ['A:1', 'A:2', 'B:1']);
  assert.deepEqual(ids(F({ pollutant: C.PROBE_ANY })), ['A:3']);
  assert.deepEqual(ids(F({ pollutant: 'probe:coumarin' })), ['B:2']);
  assert.deepEqual(ids(F({ pollutant: 'probe:DMPO' })), ['A:3']);
  assert.deepEqual(ids(F({ pollutant: C.NONE })), ['Z:1']);
});

test('filter by field, provenance, disputed and adjacent', () => {
  assert.deepEqual(ids(F({ field: 'other' })), ['Z:1']);
  assert.deepEqual(ids(F({ field: 'k_obs_min-1' })), ['A:1', 'B:1', 'B:2']);
  assert.deepEqual(ids(F({ prov: 'cited' })), ['A:3']);
  assert.equal(F({ prov: 'reported' }).length, 5);
  assert.deepEqual(ids(F({ disputed: true })), ['B:1', 'B:2']);
  assert.deepEqual(ids(F({ adjacent: false })), ['A:1', 'A:2', 'A:3', 'B:1', 'B:2']);
  assert.deepEqual(ids(F({ disputed: true, anode: 'BDD', field: 'k_obs_min-1', pollutant: 'phenol' })), ['B:1']);
});

test('free-text search folds case and typographic variants', () => {
  assert.deepEqual(ids(F({ q: 'na2so4 cm-2' })), ['A:3']);          // cm⁻² matches cm-2
  assert.deepEqual(ids(F({ q: 'uM' })).sort(), ['A:3', 'B:1', 'B:2']); // µM unit, or paper title with µM
  assert.deepEqual(ids(F({ q: 'tafel' })), ['Z:1']);
  assert.deepEqual(ids(F({ q: 'BETA n.d.' })), ['B:1']);
  assert.deepEqual(ids(F({ q: '·OH' })), ['B:1', 'B:2']);             // middle dot matches the bullet in the title
  assert.deepEqual(ids(F({ q: '  ' })).length, 6);
});

test('search matches at word starts only: uM is not sodium or medium, p.3 is not p.30', () => {
  const vs = [
    V('W:1', 'A', { unit: 'µM', value_text: '12', page: 7, page_label: 'p.7' }),
    V('W:2', 'A', { page: 8, page_label: 'p.8', conditions: { cid: 'c1', ctx: 'sodium sulfate medium' } }),
    V('W:3', 'A', { page: 30, page_label: 'p.30' }),
    V('W:4', 'A', { page: 3, page_label: 'p.3–4' }),
    V('W:5', 'A', { page: null, page_label: 'p.S3', run_label: 'GC background' }),
    V('W:6', 'A', { page: 39, page_label: 'p.39', conditions: { cid: 'c1', ctx: '12µM DMPO, 0.1 M Na2SO4' } })
  ];
  const rs = C.prepare(vs, papers);
  const S = (q) => ids(C.filterRows(rs, { ...C.DEFAULT_STATE, q }));
  assert.deepEqual(S('uM'), ['W:1']);                       // not 'sodium', 'medium', nor glued to a number
  assert.deepEqual(S('μm'), ['W:1']);                       // Greek mu folds like the micro sign
  assert.deepEqual(S('sod'), ['W:2']);                      // a word start still matches as a prefix
  assert.deepEqual(S('p.3'), ['W:4']);                      // p.3–4, not p.30 or p.39
  assert.deepEqual(S('p.s3'), ['W:5']);
  assert.deepEqual(S('na2so4'), ['W:6']);
  assert.deepEqual(S('background'), ['W:5']);               // the run label is searchable
  assert.deepEqual(S('ackground'), []);
  assert.deepEqual(ids(C.filterRows(C.prepare([V('O:1', 'A', { anode_label: 'GC background' })], papers),
    { ...C.DEFAULT_STATE, q: 'gc' })), ['O:1']);            // the old name of the run label too
  assert.ok(C.tokenMatchers('(x) [y] a+b').every((re) => re instanceof RegExp));   // regex characters are escaped
  assert.deepEqual(C.filterPapers([{ doc_id: 'P', title: 'Sodium persulfate' }, { doc_id: 'Q', title: '5 µM' }],
    { q: 'um' }).map((x) => x.doc_id), ['Q']);
});

test('numeric sort on value puts missing values last in both directions; ranges sort by their minimum', () => {
  assert.deepEqual(ids(C.sortRows(rows, 'value', 'asc')), ['A:1', 'B:2', 'A:3', 'Z:1', 'A:2', 'B:1']);
  assert.deepEqual(ids(C.sortRows(rows, 'value', 'desc')), ['A:2', 'Z:1', 'A:3', 'B:2', 'A:1', 'B:1']);
});

test('value sort: ranges by their maximum when descending; bounds by the number they have', () => {
  const vs = [
    V('R:range', 'A', { value: null, value_min: 1, value_max: 100, value_text: '1–100' }),
    V('R:50', 'A', { value: 50, value_text: '50' }),
    V('R:lower', 'A', { value: null, value_min: 180, value_max: null, value_text: '>180' }),
    V('R:upper', 'A', { value: null, value_min: null, value_max: 5, value_text: '<5' }),
    V('R:none', 'A', { value: null, value_text: 'n.d.' })
  ];
  const rs = C.prepare(vs, papers);
  assert.deepEqual(ids(C.sortRows(rs, 'value', 'asc')), ['R:range', 'R:upper', 'R:50', 'R:lower', 'R:none']);
  assert.deepEqual(ids(C.sortRows(rs, 'value', 'desc')), ['R:lower', 'R:range', 'R:50', 'R:upper', 'R:none']);
});

test('bounds: a lone value_min is a lower bound, a lone value_max an upper bound', () => {
  const b = (value, value_min, value_max) => C.boundInfo({ value, value_min, value_max });
  assert.deepEqual(b(null, 180, null), { kind: 'lower', label: 'lower bound', text: '> 180' });
  assert.deepEqual(b(null, null, 5), { kind: 'upper', label: 'upper bound', text: '< 5' });
  assert.deepEqual(b(null, 85, 92), { kind: 'range', label: 'range', text: '85 – 92' });
  assert.equal(b(50, 40, null).label, 'minimum');
  assert.equal(b(50, null, 60).label, 'maximum');
  assert.equal(b(50, null, null), null);
  assert.equal(C.formatValue({ value_text: '', value: null, value_min: 180, value_max: null, unit: 'min' }), '> 180 min');
  assert.equal(C.formatValue({ value_text: '', value: null, value_min: null, value_max: 5, unit: '%' }), '< 5 %');
  assert.equal(C.formatValue({ value_text: '', value: null, value_min: 85, value_max: 92, unit: '%' }), '85–92 %');
});

test('run label: run_label, or anode_label from older exports; never the anode', () => {
  assert.equal(C.runLabel({ run_label: 'NaCl, pH 3.0' }), 'NaCl, pH 3.0');
  assert.equal(C.runLabel({ anode_label: 'GC background' }), 'GC background');
  assert.equal(C.runLabel({ run_label: 'new', anode_label: 'old' }), 'new');
  assert.equal(C.runLabel({ anode: 'BDD' }), '');
  assert.equal(C.anodeText({ anode: null, anode_label: 'GC background' }), '');
});

test('quotes: cited with quote_page when set; the missing-quote message follows quote_status', () => {
  assert.equal(C.quotePageLabel({ page: 5, page_label: 'p.5, p.7', quote_page: 7 }), 'p.7');
  assert.equal(C.quotePageLabel({ page: 5, page_label: 'p.5' }), 'p.5');
  const m = (quote_status, page_label = 'p.4') => C.noQuoteText({ page: 4, page_label, quote_status });
  assert.equal(m('withheld'), 'Quote not served (quotes are spaced out so they cannot be pieced together) — see p.4');
  assert.equal(m('not_located'), 'Number not located automatically in the text layer — check p.4');
  assert.equal(m('no_text', 'p.S3'), 'No text layer for this page — check p.S3');
  assert.equal(m(undefined), 'No verbatim quote served — check p.4');
  assert.equal(m('something new'), 'No verbatim quote served — check p.4');
  assert.equal(C.noQuoteText({ page: null, page_label: null }), 'No verbatim quote served — check the page in the paper');
});

test('numeric sort on year and page; supplementary pages after printed pages; stable on ties', () => {
  assert.deepEqual(ids(C.sortRows(rows, 'year', 'asc')), ['B:1', 'B:2', 'A:1', 'A:2', 'A:3', 'Z:1']);
  assert.deepEqual(ids(C.sortRows(rows, 'year', 'desc')), ['A:1', 'A:2', 'A:3', 'B:1', 'B:2', 'Z:1']);
  assert.deepEqual(ids(C.sortRows(rows, 'page', 'asc')), ['Z:1', 'A:1', 'A:3', 'B:1', 'B:2', 'A:2']);
});

test('text sort is case-insensitive with nulls last; unknown key keeps export order', () => {
  assert.deepEqual(ids(C.sortRows(rows, 'anode', 'asc')), ['A:1', 'B:1', 'B:2', 'Z:1', 'A:2', 'A:3']);
  assert.deepEqual(ids(C.sortRows(rows, 'anode', 'desc')), ['A:2', 'Z:1', 'A:1', 'B:1', 'B:2', 'A:3']);
  assert.deepEqual(ids(C.sortRows(rows, 'paper', 'asc')), ['A:1', 'A:2', 'A:3', 'B:1', 'B:2', 'Z:1']);
  assert.deepEqual(ids(C.sortRows(rows, 'pollutant', 'asc')), ['B:2', 'A:3', 'A:1', 'A:2', 'B:1', 'Z:1']);
  const shuffled = [rows[3], rows[0], rows[5]];
  assert.deepEqual(ids(C.sortRows(shuffled, '', 'asc')), ['A:1', 'B:1', 'Z:1']);
  assert.deepEqual(ids(C.sortRows(shuffled, 'bogus', 'desc')), ['A:1', 'B:1', 'Z:1']);
});

test('URL state round trip, defaults omitted, junk ignored', () => {
  assert.equal(C.encodeState(C.DEFAULT_STATE), '');
  const s = { anode: 'SnO2-Sb', pollutant: 'probe:DMPO', field: 'k_obs_min-1', q: 'Na2SO4 & "x" •OH', prov: 'cited',
    disputed: true, adjacent: false, sort: 'value', dir: 'desc', page: 1, size: 50 };
  const qs = C.encodeState(s);
  assert.match(qs, /^\?/);
  assert.deepEqual(C.decodeState(qs), s);
  assert.deepEqual(C.decodeState(C.encodeState({ ...C.DEFAULT_STATE, anode: C.NONE })),
    { ...C.DEFAULT_STATE, anode: C.NONE });
  const junk = C.decodeState('?prov=evil&sort=__proto__&dir=up&disputed=maybe&adjacent=yes');
  assert.deepEqual(junk, { ...C.DEFAULT_STATE });
  assert.deepEqual(C.decodeState('?field=other&disputed=1'), { ...C.DEFAULT_STATE, field: 'other', disputed: true });
  assert.equal(C.decodeState('?sort=page').dir, 'asc');
});

test('dispute badge class by arbitration outcome; setup disputes say so', () => {
  const b = (cls, scope = 'value') => C.disputeBadge({ class: cls, note: 'n', item: 'I', scope });
  assert.equal(b('PROBABLE Qwen-right').cls, 'dispute-strong');
  assert.equal(b('UNRESOLVED').cls, 'dispute-warn');
  assert.equal(b('PROBABLE production-right').cls, 'dispute-mild');
  assert.equal(b('SOMETHING NEW').cls, 'dispute-warn');
  assert.match(b('UNRESOLVED', 'condition').label, /^setup under review/);
  assert.match(b('UNRESOLVED', 'record').label, /^setup under review/);
  assert.match(b('UNRESOLVED', 'value').label, /^under review/);
  assert.equal(b('UNRESOLVED').title, 'n');
  assert.equal(C.disputeBadge(null), null);
  assert.equal(C.disputeBadge({ class: 'UNRESOLVED', note: Array(40).fill('w').join(' ') }).title.split(' ').length, 25);
});

test('DOI validation and links', () => {
  assert.ok(C.isValidDoi('10.1149/1.1553790'));
  assert.ok(C.isValidDoi('10.1016/S0013-4686(02)00123-4'));
  for (const bad of [null, '', 'doi:10.1/x', '11.1234/x', '10.12/x', '10.1234/', '10.1234/a b', 'javascript:alert(1)',
    '10.1234', 42]) assert.ok(!C.isValidDoi(bad), String(bad));
  assert.equal(C.doiUrl('10.1149/1.1553790'), 'https://doi.org/10.1149/1.1553790');
  assert.equal(C.doiUrl('10.1002/(SICI)1097-4660(199709)70:1<41::AID-JCTB651>3.0.CO;2-#'),
    'https://doi.org/10.1002/(SICI)1097-4660(199709)70%3A1%3C41%3A%3AAID-JCTB651%3E3.0.CO%3B2-%23');
  assert.equal(C.doiUrl('javascript:alert(1)'), null);
  assert.equal(C.paperHref({ doi: '10.5555/a b', doc_id: 'X&1' }), '/paper/?id=X%261');
  assert.equal(C.paperHref({ doi: '10.5555/a.1', doc_id: 'A' }), '/paper/?doi=10.5555%2Fa.1');
  for (const ok of ['/paper/?doi=10.5555%2Fa.1', '/browse/', '/', '/dataset/values.json', 'https://doi.org/10.1/x'])
    assert.ok(C.isSafeHref(ok), ok);
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:x', 'data:text/html,x', '//evil.example', 'http://x', ''])
    assert.ok(!C.isSafeHref(bad), bad);
});

test('findPaper by DOI (any case, with or without resolver prefix) or by id', () => {
  assert.equal(C.findPaper(papers, '?doi=10.5555%2Fb.2').doc_id, 'B');
  assert.equal(C.findPaper(papers, '?doi=https%3A%2F%2Fdoi.org%2F10.5555%2FA.1').doc_id, 'A');
  assert.equal(C.findPaper(papers, '?id=Z').doc_id, 'Z');
  assert.equal(C.findPaper(papers, '?doi=10.9999%2Fnope'), null);
  assert.equal(C.findPaper(papers, ''), null);
});

test('display helpers: value, page, conditions, condition groups, word clipping', () => {
  assert.equal(C.formatValue(values[1]), '85–92 %');
  assert.equal(C.formatValue({ value_text: '', value: null, value_min: null, value_max: null, unit: null }), '—');
  assert.equal(C.formatValue({ value_text: '', value: null, value_min: null, value_max: null, unit: '%' }), '—');
  assert.equal(C.formatValue({ value_text: 'n.d.', value: null, unit: 'M' }), 'n.d.');
  assert.equal(C.formatValue({ value_text: '> 99', value: null, unit: '%' }), '> 99 %');
  assert.equal(C.formatValue({ value_text: '', value: 0, unit: 'V' }), '0 V');
  assert.equal(C.pageLabel({ page: 7, page_label: null }), 'p.7');
  assert.equal(C.pageLabel({ page: null, page_label: 'p.S3' }), 'p.S3');
  assert.equal(C.compactConditions({ j_mA_cm2: [10, 50], E_V: 2.5, E_ref: 'SCE', pH: 3, temperature_C: 40,
    electrolyte: '0.05 M Na2SO4', ctx: 'x' }), 'j 10–50 mA cm⁻² · E 2.5 V vs SCE · pH 3 · 40 °C · 0.05 M Na2SO4');
  assert.equal(C.compactConditions({ cell_voltage_V: 6 }), 'U 6 V');
  assert.deepEqual(C.groupByCondition([
    { conditions: { cid: 'c10' } }, { conditions: {} }, { conditions: { cid: 'c2' } }, { conditions: { cid: 'c10' } }
  ]).map((g) => [g.cid, g.values.length]), [['c2', 1], ['c10', 2], [null, 1]]);
  assert.equal(C.clipWords('a b c', 25), 'a b c');
  assert.equal(C.wordCount(C.clipWords(Array(30).fill('w').join(' '))), 25); // the ellipsis joins word 25
  assert.equal(C.summarize(rows).papers, 3);
  assert.deepEqual(C.distinctCounts(rows, (v) => v.anode), [['BDD', 3], ['IrO2', 1], ['PbO2', 1]]);
});

test('formatValue never shows the unit twice when value_text already carries it', () => {
  const f = (value_text, unit) => C.formatValue({ value_text, unit, value: null });
  assert.equal(f('96%', '%'), '96%');
  assert.equal(f('150 mL', 'mL'), '150 mL');
  assert.equal(f('6.53 mA cm-2', 'mA cm-2'), '6.53 mA cm-2');
  assert.equal(f('0.4–4 mA cm−2', 'mA cm-2'), '0.4–4 mA cm−2');        // en dash and minus sign fold to '-'
  assert.equal(f('1.2 V vs Ag/AgCl', 'V vs Ag/AgCl'), '1.2 V vs Ag/AgCl');
  assert.equal(f('15% (5 min); 54% (30 min)', '%'), '15% (5 min); 54% (30 min)');
  assert.equal(f('aN = aH = 14.95 G', 'G'), 'aN = aH = 14.95 G');
  assert.equal(f('12.5 µM', 'μM'), '12.5 µM');                         // micro sign vs Greek mu
  assert.equal(f('6 V cell', 'V'), '6 V cell');
  assert.equal(f('~120 min', 'min'), '~120 min');
  // the unit must stand on its own: these still get it appended
  assert.equal(f('12 (pH 3)', 'h'), '12 (pH 3) h');
  assert.equal(f('0.5', 'mM'), '0.5 mM');
  assert.equal(f('85–92', '%'), '85–92 %');
  assert.equal(f('3', 'min-1'), '3 min-1');
  assert.ok(C.hasUnit('96%', '%') && !C.hasUnit('0.5 mM', 'M') && C.hasUnit('x', ''));
});

test('dopants: "co-doped: …" for a list, skipped when the anode name already has them', () => {
  assert.equal(C.anodeDetail({ anode: 'doped-PbO2', dopant: ['Sb', 'Er', 'Gd', 'La', 'Ce'], architecture: 'film' }),
    'co-doped: Sb, Er, Gd, La, Ce · film');
  assert.equal(C.anodeDetail({ anode: 'doped-PbO2', dopant: 'Ce', architecture: null }), 'Ce-doped');
  assert.equal(C.anodeDetail({ anode: 'doped-PbO2', dopant: ['Ce'], architecture: null }), 'Ce-doped');
  assert.equal(C.anodeDetail({ anode: 'SnO2-Sb', dopant: 'Sb', architecture: null }), '');
  assert.equal(C.anodeDetail({ anode: 'SnO2-Sb', dopant: ['Sb', 'Ga'], architecture: null }), 'co-doped: Sb, Ga');
  assert.equal(C.anodeDetail({ anode: 'BDD', dopant: 'B', architecture: 'other: foam' }), 'foam');
  assert.equal(C.anodeDetail({ anode: 'BDD', dopant: ['B'], architecture: null }), '');
  assert.equal(C.anodeDetail({ anode: 'Ni-Fe-oxide', dopant: 'Fe', architecture: null }), '');
  assert.equal(C.anodeDetail({ anode: 'MMO-DSA', dopant: 'Ru', architecture: null }), 'Ru-doped');  // acronyms: no element
  assert.equal(C.anodeDetail({ anode: 'MOF', dopant: 'Fe', architecture: null }), 'Fe-doped');
  assert.equal(C.anodeDetail({ anode: null, dopant: 'B', architecture: 'other: foam' }), 'B-doped · foam');
  assert.equal(C.anodeDetail({ dopant: [], architecture: null }), '');
  const r = C.prepare([V('Q:1', 'A', { dopant: ['Sb', 'Er'] })], papers);
  assert.equal(C.filterRows(r, { ...C.DEFAULT_STATE, q: 'sb, er' }).length, 1);
});

test('clipWords: zero-width characters break words; nothing over 400 characters', () => {
  const zw = Array(30).fill('w').join('​');
  assert.equal(C.wordCount(zw), 30);
  assert.equal(C.wordCount(C.clipWords(zw)), 25);
  assert.equal(C.clipWords('SO4﻿•− here'), 'SO4•− here');                  // shown without the invisible character
  const blob = 'x'.repeat(2000);
  assert.equal(C.clipWords(blob).length, 400);
  assert.ok(C.clipWords(blob).endsWith('…'));
});

test('summarize splits disputed values into flags on the number and on the run setup', () => {
  const s = C.summarize(rows);
  assert.deepEqual([s.disputed, s.disputedValue, s.disputedSetup], [2, 1, 1]);
  assert.ok(C.isSetupScope({ scope: 'record' }) && C.isSetupScope({ scope: 'condition' }) && !C.isSetupScope({ scope: 'value' }));
});

test('paper list URL state round trip, defaults omitted, junk ignored', () => {
  assert.equal(C.encodePaperState(C.PAPER_DEFAULT_STATE), '');
  const s = { q: 'BDD & "x" •OH', type: 'review', adjacent: false, withValues: true, anode: 'SnO2-Sb', sort: 'year',
    dir: 'desc' };
  const qs = C.encodePaperState(s);
  assert.match(qs, /^\?/);
  assert.deepEqual(C.decodePaperState(qs), s);
  assert.deepEqual(C.decodePaperState('?type=review'), { ...C.PAPER_DEFAULT_STATE, type: 'review' });
  assert.equal(C.encodePaperState({ ...C.PAPER_DEFAULT_STATE, type: 'review' }), '?type=review');
  assert.equal(C.encodePaperState({ ...C.PAPER_DEFAULT_STATE, dir: 'desc' }), '?dir=desc');
  assert.deepEqual(C.decodePaperState('?dir=desc'), { ...C.PAPER_DEFAULT_STATE, dir: 'desc' });
  assert.equal(C.encodePaperState({ ...C.PAPER_DEFAULT_STATE, q: '  ' }), '');
  assert.deepEqual(C.decodePaperState('?type=evil&sort=__proto__&dir=up&values=maybe&adjacent=yes'),
    { ...C.PAPER_DEFAULT_STATE });
  assert.equal(C.encodePaperState({ ...C.PAPER_DEFAULT_STATE, type: 'evil', sort: 'constructor' }), '');
});

test('paper list: filter by text, type, adjacency and values; sort with nulls last', () => {
  const ps = [
    { doc_id: 'P1', first_author: 'Marselli', year: 2003, title: 'Electrogeneration of •OH on BDD', journal: 'JES',
      type: 'paper', adjacent: false, anodes: ['BDD'], pollutants: ['formic acid'], n_values: 21, n_disputed: 3,
      disputes: [{}] },
    { doc_id: 'P2', first_author: 'evans', year: null, title: 'A review', journal: null, type: 'review', adjacent: false,
      anodes: [], pollutants: [], n_values: 0, n_disputed: 0, disputes: [] },
    { doc_id: 'P3', first_author: 'Dunn', year: 2020, title: 'OER on IrO2', journal: 'ACS Catal', type: 'paper',
      adjacent: true, anodes: ['IrO2'], pollutants: [], n_values: 4, n_disputed: 0, disputes: [] }
  ];
  const d = (xs) => xs.map((p) => p.doc_id);
  assert.deepEqual(d(C.filterPapers(ps, {})), ['P1', 'P2', 'P3']);
  assert.deepEqual(d(C.filterPapers(ps, { q: 'bdd ·oh' })), ['P1']);
  assert.deepEqual(d(C.filterPapers(ps, { type: 'review' })), ['P2']);
  assert.deepEqual(d(C.filterPapers(ps, { adjacent: false })), ['P1', 'P2']);
  assert.deepEqual(d(C.filterPapers(ps, { withValues: true })), ['P1', 'P3']);
  assert.deepEqual(d(C.sortPapers(ps, 'paper', 'asc')), ['P3', 'P2', 'P1']);
  assert.deepEqual(d(C.sortPapers(ps, 'year', 'asc')), ['P1', 'P3', 'P2']);
  assert.deepEqual(d(C.sortPapers(ps, 'year', 'desc')), ['P3', 'P1', 'P2']);
  assert.deepEqual(d(C.sortPapers(ps, 'values', 'desc')), ['P1', 'P3', 'P2']);
  assert.deepEqual(d(C.sortPapers(ps, 'disputed', 'desc')), ['P1', 'P2', 'P3']);
  assert.deepEqual(d(C.sortPapers(ps, 'journal', 'asc')), ['P3', 'P1', 'P2']);
  assert.deepEqual(d(C.sortPapers(ps, 'bogus', 'asc')), d(C.sortPapers(ps, 'paper', 'asc')));
});

test('QA summary: categories with integer counts, labels clipped, junk skipped; null without a usable summary', () => {
  assert.equal(C.qaCategories(null), null);
  assert.equal(C.qaCategories({}), null);
  assert.equal(C.qaCategories({ categories: 'x' }), null);
  assert.equal(C.qaCategories({ categories: [] }), null);
  // the sync tool's stub for an export without a QA summary
  assert.equal(C.qaCategories({ generated_at: null, generator: 'cat-lab.ai tools/sync_site_data.py', report: null,
    categories: null, snapshot: '2026-12-07T22:42:29Z' }), null);
  const qa = { categories: [
    { key: 'duplicates', label: 'Duplicate values (same paper, field, value and conditions)', count: 12 },
    { key: 'no_page', label: 'Values without a page', count: 0 },
    { key: 'bad', label: 'not a count', count: '3' },
    { key: 'neg', label: 'negative', count: -1 },
    null,
    { key: 'long', label: Array(40).fill('w').join(' '), count: 1 },
    { key: 'nolabel', count: 2 }
  ] };
  const cats = C.qaCategories(qa);
  assert.deepEqual(cats.map((c) => [c.key, c.count]), [['duplicates', 12], ['no_page', 0], ['long', 1], ['nolabel', 2]]);
  assert.equal(C.wordCount(cats[2].label), 25);
  assert.equal(cats[3].label, 'nolabel');
});

test('every internal link of the site is root-relative and passes the href check', () => {
  for (const ok of ['/browse/?q=BDD', '/papers/?sort=year', '/methods/#disputes', '/site/qa/REPORT.md'])
    assert.ok(C.isSafeHref(ok), ok);
  assert.ok(!C.isSafeHref('//evil.example/x'));
});

/* ---------- M2: pagination, URL state with page and size, CSV, explanations ---------- */

test('pagination: pages of 25 / 50 / 100, clamped, at least one page', () => {
  assert.deepEqual(C.PAGE_SIZES, [25, 50, 100]);
  assert.equal(C.DEFAULT_PAGE_SIZE, 50);
  assert.deepEqual(C.paginate(3197, 1, 50), { page: 1, pages: 64, size: 50, start: 0, end: 50, total: 3197 });
  assert.deepEqual(C.paginate(3197, 64, 50), { page: 64, pages: 64, size: 50, start: 3150, end: 3197, total: 3197 });
  assert.equal(C.paginate(3197, 65, 50).page, 64);                 // past the end: the last page
  assert.equal(C.paginate(3197, 0, 50).page, 1);
  assert.equal(C.paginate(3197, -3, 50).page, 1);
  assert.equal(C.paginate(3197, 2.5, 50).page, 1);
  assert.equal(C.paginate(3197, 1, 25).pages, 128);
  assert.equal(C.paginate(3197, 1, 100).pages, 32);
  assert.deepEqual(C.paginate(0, 3, 50), { page: 1, pages: 1, size: 50, start: 0, end: 0, total: 0 });
  assert.deepEqual(C.paginate(50, 2, 50), { page: 1, pages: 1, size: 50, start: 0, end: 50, total: 50 });
  assert.equal(C.paginate(51, 2, 50).end - C.paginate(51, 2, 50).start, 1);
  assert.equal(C.paginate(10, 1, 0).size, 50);                     // nonsense size: the default
});

test('page size change keeps the first row of the page in view', () => {
  assert.equal(C.pageForRow(0, 25), 1);
  assert.equal(C.pageForRow(100, 25), 5);                          // page 3 of 50 (rows 101–150) → page 5 of 25
  assert.equal(C.pageForRow(100, 100), 2);
  assert.equal(C.pageForRow(150, 100), 2);
});

test('URL round trip with page and size; defaults omitted; junk falls back', () => {
  assert.equal(C.encodeState({ ...C.DEFAULT_STATE, page: 1, size: 50 }), '');
  const s = { ...C.DEFAULT_STATE, field: 'k_obs_min-1', disputed: true, sort: 'year', dir: 'desc', page: 3, size: 25 };
  const qs = C.encodeState(s);
  assert.equal(qs, '?field=k_obs_min-1&disputed=1&sort=year&dir=desc&page=3&size=25');
  assert.deepEqual(C.decodeState(qs), s);
  assert.deepEqual(C.decodeState('?q=BDD&page=2'), { ...C.DEFAULT_STATE, q: 'BDD', page: 2 });
  assert.deepEqual(C.decodeState('?size=100'), { ...C.DEFAULT_STATE, size: 100 });
  for (const junk of ['?page=0', '?page=-2', '?page=abc', '?page=1.5', '?page=', '?page=9999999'])
    assert.ok(Number.isInteger(C.decodeState(junk).page) && C.decodeState(junk).page >= 1, junk);
  assert.equal(C.decodeState('?page=0').page, 1);
  for (const junk of ['?size=10', '?size=1000', '?size=x', '?size=-50'])
    assert.equal(C.decodeState(junk).size, 50, junk);
  assert.equal(C.encodeState({ ...C.DEFAULT_STATE, size: 75 }), '');   // not an offered size: not written
  assert.equal(C.encodeState({ ...C.DEFAULT_STATE, page: 1 }), '');
  // the home page's search box lands here with only q
  assert.deepEqual(C.decodeState('?q=BDD+phenol'), { ...C.DEFAULT_STATE, q: 'BDD phenol' });
});

const csvValues = [
  V('A:1', 'A', { value: 0.5, value_text: '0.5', quote: 'k reached 0.5 min-1 SECRET-QUOTE', unit: 'min-1',
    conditions: { cid: 'c1', j_mA_cm2: [10, 50], E_V: 2.5, E_ref: 'SCE', pH: 3, electrolyte: '0.05 M Na2SO4',
      ctx: 'run "a", with commas' }, figure: 'Fig. 2', disputed: true,
    dispute: { class: 'UNRESOLVED', note: 'SECRET-NOTE arbiters split', item: 'ARB1', scope: 'value' } }),
  V('A:2', 'A', { value: -0.25, value_text: '=HYPERLINK("http://x")', unit: '+1 mV', anode: '@anode', pollutant: '-x',
    dopant: ['Sb', 'Er'], page: null, page_label: 'p.S3', conditions: { cid: 'c2', ctx: 'line one\nline two' } }),
  V('A:3', 'A', { doi: '10.1002/(SICI)1097-4660(199709)70:1<41::AID-JCTB651>3.0.CO;2-#', value: null,
    value_min: 85, value_max: 92, value_text: '85–92', unit: '%', page: 3, page_label: 'p.3–4', journal: 'J. “Q”' })
];

function parseCsv(text) {            // a small RFC 4180 reader for the tests
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell); rows.push(row); row = []; cell = ''; i++;
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

test('CSV: BOM, CRLF, header of the contract columns, no quote and no dispute note', () => {
  const text = C.toCsv(csvValues);
  assert.ok(text.startsWith('﻿id,doi,doi_url,first_author,year,journal,anode,dopant,pollutant,probe,field,'));
  assert.ok(text.endsWith('\r\n'));
  const rows = parseCsv(text.slice(1));
  assert.deepEqual(rows[0], C.CSV_COLUMNS);
  assert.equal(C.CSV_COLUMNS.length, 37);
  assert.ok(C.CSV_COLUMNS.includes('qualifier') && C.CSV_COLUMNS.includes('under_review'));
  assert.equal(C.CSV_COLUMNS[C.CSV_COLUMNS.indexOf('provenance') + 1], 'digitised_status');
  assert.ok(!C.CSV_COLUMNS.includes('quote') && !C.CSV_COLUMNS.includes('dispute_note'));
  assert.ok(!text.includes('SECRET-QUOTE') && !text.includes('SECRET-NOTE'));
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.length === 37));
  const rec = Object.fromEntries(C.CSV_COLUMNS.map((k, i) => [k, rows[1][i]]));
  assert.equal(rec.id, 'A:1');
  assert.equal(rec.doi_url, 'https://doi.org/10.5555/a.1');
  assert.equal(rec.value, '0.5');
  assert.equal(rec.unit, 'min-1');
  assert.equal(rec.page, '3');
  assert.equal(rec.figure, 'Fig. 2');
  assert.equal(rec.under_review, 'true');
  assert.equal(rec.review_class, 'UNRESOLVED');
  assert.equal(rec.digitised_status, '');                             // only a digitised value has one
  assert.equal(rec.j_mA_cm2, '10–50');
  assert.equal(rec.E_V, '2.5');
  assert.equal(rec.E_ref, 'SCE');
  assert.equal(rec.pH, '3');
  assert.equal(rec.context, 'run "a", with commas');
});

test('CSV: RFC 4180 quoting and the formula-injection guard', () => {
  assert.equal(C.csvCell('plain'), 'plain');
  assert.equal(C.csvCell('a,b'), '"a,b"');
  assert.equal(C.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(C.csvCell('two\nlines'), '"two\nlines"');
  assert.equal(C.csvCell(null), '');
  assert.equal(C.csvCell(0), '0');
  assert.equal(C.csvCell('=1+2'), "'=1+2");
  assert.equal(C.csvCell('+1 mV'), "'+1 mV");
  assert.equal(C.csvCell('-x'), "'-x");
  assert.equal(C.csvCell('@anode'), "'@anode");
  assert.equal(C.csvCell('\t=cmd'), "'\t=cmd");
  assert.equal(C.csvCell(' =cmd'), "' =cmd");
  assert.equal(C.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  for (const n of ['-0.25', '+3', '-1e-5', '-.5', '12'])          // plain numbers stay numbers
    assert.equal(C.csvCell(n), n);
  assert.equal(C.csvCell('w​ord'), 'word');                 // zero-width characters never reach the file
  const rows = parseCsv(C.toCsv(csvValues).slice(1));
  const rec = Object.fromEntries(C.CSV_COLUMNS.map((k, i) => [k, rows[2][i]]));
  assert.equal(rec.value, '-0.25');
  assert.equal(rec.value_text, "'=HYPERLINK(\"http://x\")");
  assert.equal(rec.unit, "'+1 mV");
  assert.equal(rec.anode, "'@anode");
  assert.equal(rec.pollutant, "'-x");
  assert.equal(rec.dopant, 'Sb, Er');
  assert.equal(rec.page, 'p.S3');
  assert.equal(rec.context, 'line one\nline two');
  const rec3 = Object.fromEntries(C.CSV_COLUMNS.map((k, i) => [k, rows[3][i]]));
  assert.equal(rec3.page, 'p.3–4');                              // the label when it says more than the page number
  assert.equal(rec3.value, '');
  assert.equal(rec3.value_min, '85');
  assert.equal(rec3.value_max, '92');
  assert.equal(rec3.journal, 'J. “Q”');
  assert.match(rec3.doi_url, /^https:\/\/doi\.org\/10\.1002\/\(SICI\)/);
  assert.equal(C.toCsv([]), '﻿' + C.CSV_COLUMNS.join(',') + '\r\n');
});

test('CSV file name names the filters and the date', () => {
  const d = new Date(2026, 11, 8);
  assert.equal(C.csvFilename(C.DEFAULT_STATE, d), 'catlab-values-all-2026-12-08.csv');
  assert.equal(C.csvFilename({ ...C.DEFAULT_STATE, field: 'k_obs_min-1', disputed: true }, d),
    'catlab-values-k_obs_min-1_under-review-2026-12-08.csv');
  assert.equal(C.csvFilename({ ...C.DEFAULT_STATE, anode: 'SnO2-Sb', pollutant: 'probe:DMPO', q: 'Na2SO4 µM',
    prov: 'cited', adjacent: false }, d), 'catlab-values-sno2-sb_probe-dmpo_q-na2so4-um_cited_core-2026-12-08.csv');
  assert.equal(C.csvFilename({ ...C.DEFAULT_STATE, anode: C.NONE, pollutant: C.PROBE_ANY }, d),
    'catlab-values-no-anode_probe-runs-2026-12-08.csv');
  const long = C.csvFilename({ ...C.DEFAULT_STATE, q: 'x'.repeat(300), anode: 'y'.repeat(300) }, d);
  assert.ok(long.length < 120 && /^catlab-values-[a-z0-9._-]+-2026-12-08\.csv$/.test(long), long);
  assert.match(C.csvFilename({ ...C.DEFAULT_STATE, q: '../../etc/passwd' }, d), /^catlab-values-q-etc-passwd-/);
});

test('column and condition explanations: meta first, built-in fallbacks, at most 25 words', () => {
  for (const [k, t] of Object.entries(C.COLUMN_HELP)) assert.ok(C.wordCount(t) <= 25 && t.length > 10, k);
  for (const [k, t] of Object.entries(C.CONDITION_HELP)) assert.ok(t.description && C.wordCount(t.description) <= 25, k);
  for (const k of ['paper', 'anode', 'pollutant', 'field', 'value', 'unit', 'conditions', 'page', 'figure_table',
    'provenance', 'dispute', 'quote']) assert.ok(C.columnHelp(k, null), k);
  const meta = { columns: { page: 'Printed page.', value: '   ', quote: Array(40).fill('w').join(' ') },
    condition_fields: { pH: { unit: null, description: 'acidity of the bulk' }, j_mA_cm2: { unit: 'A m-2' } },
    fields: { 'k_obs_min-1': { unit: 'min-1', description: 'observed rate constant' } } };
  assert.equal(C.columnHelp('page', meta), 'Printed page.');
  assert.equal(C.columnHelp('value', meta), C.COLUMN_HELP.value);  // blank in meta: the fallback
  assert.equal(C.wordCount(C.columnHelp('quote', meta)), 25);
  assert.equal(C.columnHelp('__proto__', meta), '');
  assert.deepEqual(C.conditionHelp('pH', meta), { unit: null, description: 'acidity of the bulk' });
  assert.deepEqual(C.conditionHelp('j_mA_cm2', meta), { unit: 'A m-2', description: 'applied current density' });
  assert.deepEqual(C.conditionHelp('E_V', null), C.CONDITION_HELP.E_V);
  assert.deepEqual(C.fieldHelp('k_obs_min-1', meta), { unit: 'min-1', description: 'observed rate constant' });
  assert.equal(C.fieldHelp('other', meta).description, 'any other quantity, named as in the paper');
  const tip = C.conditionTooltip({ cid: 'c1', j_mA_cm2: 10, pH: 3, ctx: 'NaCl run' }, meta).split('\n');
  assert.deepEqual(tip, ['current density (mA cm⁻²): 10 — applied current density', 'pH: 3 — acidity of the bulk',
    'run: NaCl run']);
  assert.equal(C.conditionTooltip(null, meta), '');
});

test('search text is built once per row, lazily or ahead of time', () => {
  const rs = C.prepare(values, papers);
  assert.ok(rs.every((r) => r.hay === null));
  assert.equal(C.filterRows(rs, { ...C.DEFAULT_STATE, field: 'other' }).length, 1);
  assert.ok(rs.every((r) => r.hay === null));                     // no search: nothing built
  assert.equal(C.indexRows(rs, 0, 2), 2);
  assert.ok(rs[0].hay && rs[1].hay && rs[2].hay === null);
  assert.equal(C.indexRows(rs, 2, 100), 6);
  const before = rs[3].hay;
  assert.deepEqual(ids(C.filterRows(rs, { ...C.DEFAULT_STATE, q: 'tafel' })), ['Z:1']);
  assert.equal(rs[3].hay, before);
});

test('sort keys are computed once per row and key', () => {
  const rs = C.prepare(values, papers);
  C.sortRows(rs, 'value', 'asc');
  assert.ok(rs.every((r) => r.sk && 'value:asc' in r.sk));
  assert.deepEqual(ids(C.sortRows(rs, 'value', 'desc')), ['A:2', 'Z:1', 'A:3', 'B:2', 'A:1', 'B:1']);
  assert.deepEqual(ids(C.sortRows(rs, 'value', 'asc')), ['A:1', 'B:2', 'A:3', 'Z:1', 'A:2', 'B:1']);
});

/* ---------- M3: paper pages and the paper list ---------- */

test('authors: the first 10 then "et al."; without papers.authors the first author and "et al."', () => {
  const names = Array.from({ length: 14 }, (_, i) => `Author${i + 1} A`);
  assert.equal(C.authorsText({ authors: names.slice(0, 3), first_author: 'X' }), 'Author1 A, Author2 A, Author3 A');
  assert.equal(C.authorsText({ authors: names.slice(0, 10) }), names.slice(0, 10).join(', '));
  assert.equal(C.authorsText({ authors: names }), names.slice(0, 10).join(', ') + ' et al.');
  assert.equal(C.authorsText({ authors: [], first_author: 'Iniesta' }), 'Iniesta et al.');
  assert.equal(C.authorsText({ first_author: 'Iniesta' }), 'Iniesta et al.');
  assert.equal(C.authorsText({ authors: null, first_author: 'Iniesta' }), 'Iniesta et al.');
  assert.equal(C.authorsText({ authors: ['', 3, 'González-García J'], first_author: 'X' }), 'González-García J');
  assert.equal(C.authorsText({ authors: [] }), '');
  assert.equal(C.authorsText({}), '');
});

test('values grouped by field: metric fields in meta.fields order, then unknown fields, then "other"', () => {
  const meta = { fields: { 'k_obs_min-1': { unit: 'min-1', description: 'observed pseudo-first-order rate constant' },
    TOC_removal_pct: { unit: '%', description: 'TOC removal' }, oh_yield_uM: { unit: 'uM', description: '•OH yield' } } };
  const vs = [
    { id: 'o1', field: 'other', quantity: 'Tafel slope' },
    { id: 't1', field: 'TOC_removal_pct' },
    { id: 'k1', field: 'k_obs_min-1' },
    { id: 'o2', field: 'other', quantity: 'charge transfer resistance' },
    { id: 'z1', field: 'zeta_new' },
    { id: 'k2', field: 'k_obs_min-1' },
    { id: 'o3', field: 'other', quantity: null },
    { id: 'o4', field: 'other', quantity: 'Tafel slope' }
  ];
  const g = C.groupByField(vs, meta);
  assert.deepEqual(g.map((x) => x.field), ['k_obs_min-1', 'TOC_removal_pct', 'zeta_new', 'other']);
  assert.deepEqual(g.map((x) => x.values.map((v) => v.id)), [['k1', 'k2'], ['t1'], ['z1'], ['o2', 'o1', 'o4', 'o3']]);
  assert.equal(g[0].label, 'observed pseudo-first-order rate constant');
  assert.equal(g[0].unit, 'min-1');
  assert.equal(g[2].label, 'zeta_new');
  assert.equal(g[3].label, 'Other quantities');
  assert.deepEqual(C.groupByField([], meta), []);
  assert.deepEqual(C.groupByField(vs.slice(0, 1), null).map((x) => x.field), ['other']);
  assert.deepEqual(C.groupByField([{ id: 'a', field: 'b' }, { id: 'c', field: 'a' }], null).map((x) => x.field),
    ['a', 'b']);
});

const plist = [
  { doc_id: 'P1', first_author: 'Marselli', year: 2003, anodes: ['PbO2', 'BDD'], n_values: 21, type: 'paper' },
  { doc_id: 'P2', first_author: 'Evans', year: 2019, anodes: [], n_values: 0, type: 'review' },
  { doc_id: 'P3', first_author: 'Dunn', year: 2020, anodes: ['IrO2'], n_values: 4, type: 'paper' },
  { doc_id: 'P4', first_author: 'Abe', year: 2011, anodes: ['bdd-foam'], n_values: 7, type: 'paper' },
  { doc_id: 'P5', first_author: 'Cho', year: 2015, n_values: 2, type: 'paper' },
  { doc_id: 'P6', first_author: 'Ba', year: 2010, anodes: ['BDD'], n_values: 3, type: 'paper',
    authors: ['Ba K', 'Iniesta J'] }
];
const did = (xs) => xs.map((p) => p.doc_id);

test('paper list: anode sort by the first anode alphabetically, papers without anode last in both directions', () => {
  assert.equal(C.firstAnode(plist[0]), 'BDD');
  assert.equal(C.firstAnode(plist[1]), null);
  assert.equal(C.firstAnode(plist[4]), null);
  assert.deepEqual(did(C.sortPapers(plist, 'anode', 'asc')), ['P6', 'P1', 'P4', 'P3', 'P5', 'P2']);
  assert.deepEqual(did(C.sortPapers(plist, 'anode', 'desc')), ['P3', 'P4', 'P1', 'P6', 'P2', 'P5']);   // ties: author, reversed too
  assert.ok(C.PAPER_SORT_KEYS.includes('anode'));
});

test('paper list: sort by year and number of values; filter by anode; search finds authors', () => {
  assert.deepEqual(did(C.sortPapers(plist, 'year', 'asc')), ['P1', 'P6', 'P4', 'P5', 'P2', 'P3']);
  assert.deepEqual(did(C.sortPapers(plist, 'values', 'desc')), ['P1', 'P4', 'P3', 'P6', 'P5', 'P2']);
  assert.deepEqual(did(C.filterPapers(plist, { anode: 'BDD' })), ['P1', 'P6']);
  assert.deepEqual(did(C.filterPapers(plist, { anode: C.NONE })), ['P2', 'P5']);
  assert.deepEqual(did(C.filterPapers(plist, { anode: 'nothing' })), []);
  assert.deepEqual(did(C.filterPapers(plist, { q: 'iniesta' })), ['P6']);
  assert.deepEqual(C.paperAnodeCounts(plist), [['BDD', 2], ['bdd-foam', 1], ['IrO2', 1], ['PbO2', 1]]);
  assert.deepEqual(C.decodePaperState(C.encodePaperState({ ...C.PAPER_DEFAULT_STATE, anode: C.NONE, sort: 'anode' })),
    { ...C.PAPER_DEFAULT_STATE, anode: C.NONE, sort: 'anode' });
  assert.equal(C.encodePaperState({ ...C.PAPER_DEFAULT_STATE, sort: 'anode', dir: 'desc', withValues: true }),
    '?values=1&sort=anode&dir=desc');
});

test('column explanations open inside the viewport at phone width, never cut off at either edge', () => {
  const view = { width: 390, height: 844 };
  const box = { width: 272, height: 60 };
  // ⓘ near the right edge (x = 330): shifted left so the box ends 8 px inside the screen
  assert.deepEqual(C.placeTip({ left: 330, top: 100, bottom: 115 }, box, view), { left: 110, top: 119 });
  // ⓘ near the left edge, or scrolled off it: never left of the margin
  assert.deepEqual(C.placeTip({ left: 20, top: 100, bottom: 115 }, box, view), { left: 20, top: 119 });
  assert.deepEqual(C.placeTip({ left: -40, top: 100, bottom: 115 }, box, view), { left: 8, top: 119 });
  // no room below: opens above the button
  assert.deepEqual(C.placeTip({ left: 100, top: 800, bottom: 815 }, box, view), { left: 100, top: 736 });
  // a box wider than the screen still starts at the margin
  const wide = C.placeTip({ left: 200, top: 10, bottom: 25 }, { width: 500, height: 40 }, view);
  assert.equal(wide.left, 8);
  for (let x = -50; x <= 450; x += 7) {
    const p = C.placeTip({ left: x, top: 300, bottom: 315 }, box, view);
    assert.ok(p.left >= 8 && p.left + box.width <= view.width - 8, `x=${x}`);
  }
});

test('quote source labels and qualifier in the CSV', () => {
  assert.equal(C.quoteSourceText({ quote_source: null }), '');
  assert.match(C.quoteSourceText({ quote_source: 'table', quote_column: '[HO•] (× 10–14 M)' }),
    /^a table cell, column “\[HO•\] \(× 10–14 M\)”/);
  assert.match(C.quoteSourceText({ quote_source: 'row' }), /^a table row/);
  assert.match(C.quoteSourceText({ quote_source: 'format' }), /^the text, where the number is printed in another form/);
  for (const src of ['table', 'row', 'caption', 'format']) {
    assert.doesNotMatch('Quote from ' + C.quoteSourceText({ quote_source: src }), /\ba (the|a)\b/);
  }
  const rec = C.csvRecord({ ...base, id: 'Q:1', doc_id: 'Q', unit: '%', qualifier: 'decrease', value: 36 });
  assert.equal(rec.unit, '%');
  assert.equal(rec.qualifier, 'decrease');
});

/* ---------- digitised values and the figure pages ---------- */

const DIG = V('B086:digitised.fig10.run.c7', 'A', {
  anode: 'PbO2', field: 'other', quantity: 'TOC at Charge = 12.57 Ah', value: 59.32, value_text: '59.32', unit: 'mg',
  page: 5, page_label: null, figure: 'Fig. 10', quote: null, quote_status: 'figure', provenance: 'digitized',
  conditions: { cid: 'c7', ctx: 'Fig. 10, series PbO2, last point' },
  digitised: { figure_id: 'B086_fig10', panel: '', series: 'PbO2', where: 'Fig. 10, series PbO2, last point',
    method: 'raster', residual: 0.0044, plotted: 59.32414247628439, derivation: null, estimate: null, printed: null,
    status: 'approved', pass: 'first', note: null }
});
// the same value in the other places a digitised value can stand with the owner
const digWith = (kw, top = {}) => ({ ...DIG, ...top, digitised: { ...DIG.digitised, ...kw } });
const DIG_REVIEW = digWith({ status: 'under review', note: 'exceeds 100% within digitising error' },
  { id: 'B086:digitised.fig10.run.c8' });
const DIG_SECOND = digWith({ pass: 'second-pass', residual: 0.035 }, { id: 'B086:digitised.fig10.run.c9' });
const DIG_READER = digWith({ pass: 'second-pass', method: 'reading', residual: null },
  { id: 'B086:digitised.fig10.run.c10' });

test('digitised values: a third provenance in the filter, the URL and the CSV', () => {
  assert.deepEqual(C.PROVENANCES, ['reported', 'cited', 'digitized']);
  const rs = C.prepare([...values, DIG], papers);
  const G = (kw) => C.filterRows(rs, { ...C.DEFAULT_STATE, ...kw });
  assert.deepEqual(ids(G({ prov: 'digitized' })), [DIG.id]);
  assert.equal(G({ prov: 'reported' }).length, 5);
  assert.deepEqual(ids(G({ prov: 'cited' })), ['A:3']);
  assert.equal(C.decodeState('?prov=digitized').prov, 'digitized');
  assert.equal(C.decodeState('?prov=digitised').prov, '');            // the data token only
  assert.equal(C.decodeState('?prov=guessed').prov, '');
  assert.equal(C.encodeState({ ...C.DEFAULT_STATE, prov: 'digitized' }), '?prov=digitized');
  const rec = C.csvRecord(DIG);
  assert.equal(rec.provenance, 'digitized');
  assert.equal(rec.figure, 'Fig. 10');
  assert.equal(rec.digitised_status, 'approved');
  assert.equal(rec.under_review, 'false');                            // approved, and no arbitration flag on its run
  const review = C.csvRecord(DIG_REVIEW);
  assert.deepEqual([review.digitised_status, review.under_review, review.review_class], ['under review', 'true', '']);
  assert.equal(C.csvRecord(values[0]).digitised_status, '');
  assert.match(C.csvFilename({ ...C.DEFAULT_STATE, prov: 'digitized' }, new Date(2026, 11, 10)),
    /^catlab-values-digitized-2026-12-10\.csv$/);
});

test('digitised values: badge, no quote to show, and their own details', () => {
  const b = C.provenanceBadge(DIG);
  assert.equal(b.label, 'digitised');
  assert.equal(b.cls, 'digitised');
  assert.equal(b.title, 'Read off a figure by the digitiser; approved by the owner');
  assert.equal(b.detail, 'digitised (read off a figure by the digitiser; approved by the owner)');
  assert.equal(C.provenanceBadge(DIG_SECOND).label, 'digitised');
  assert.equal(C.provenanceBadge({ provenance: 'cited' }).label, 'cited');
  assert.equal(C.provenanceBadge({ provenance: 'reported' }), null);
  assert.equal(C.provenanceBadge({ provenance: '__proto__' }), null);
  assert.equal(C.provenanceBadge({ provenance: 'toString' }), null);
  assert.equal(C.isDigitised(DIG), true);
  assert.equal(C.isDigitised({ provenance: 'cited' }), false);
  assert.equal(C.noQuoteText(DIG), 'Read off the figure: there is no sentence to quote.');
  assert.deepEqual(C.digitisedRows(DIG), [
    ['where on the figure', 'Fig. 10, series PbO2, last point'],
    ['method', 'raster (measured on the image of the figure)'],
    ['residual', '0.44 % of the axis range between reading and measurement'],
    ['review', 'approved by the owner']
  ]);
  const derived = { ...DIG, digitised: { ...DIG.digitised, method: 'vector', residual: null, plotted: 0.0306,
    derivation: '100 × (1 − y) with y = 0.0306', estimate: 96.8, printed: 96.9 } };
  assert.deepEqual(C.digitisedRows(derived).map((r) => r[0]),
    ['where on the figure', 'method', 'plotted value', 'arithmetic', 'reader’s estimate', 'printed in the paper',
      'review']);
  assert.deepEqual(C.digitisedRows(derived)[2], ['plotted value', '0.0306']);
  assert.deepEqual(C.digitisedRows(derived)[5], ['printed in the paper', '96.9']);
  assert.match(C.methodText('reading'), /^reading \(read off the figure by eye/);
  assert.deepEqual(C.digitisedRows({ ...DIG, provenance: 'reported' }), []);       // only for digitised values
  assert.deepEqual(C.digitisedRows({ ...DIG, digitised: null }), []);
  const long = { ...DIG, digitised: { ...DIG.digitised, where: Array(40).fill('w').join(' ') } };
  assert.equal(C.wordCount(C.digitisedRows(long)[0][1]), 25);                      // never more than 25 words
  assert.ok(C.wordCount(C.COLUMN_HELP.provenance) <= 25 && /Digitised: read off a figure/.test(C.COLUMN_HELP.provenance));
  assert.ok(/approved by the owner unless marked under review/.test(C.COLUMN_HELP.provenance));
  assert.ok(C.wordCount(C.COLUMN_HELP.dispute) <= 25 && /still queued/.test(C.COLUMN_HELP.dispute));
});

test('digitised values: approved by the owner, on the second pass, or under review with the owner’s note', () => {
  assert.deepEqual([DIG, DIG_SECOND, DIG_READER, DIG_REVIEW].map(C.digitisedStatus),
    ['approved', 'approved', 'approved', 'under review']);
  assert.equal(C.digitisedStatus(values[0]), '');                                  // not a digitised value
  // never approved unless the data says so: an unknown or missing status stays under review
  assert.equal(C.digitisedStatus(digWith({ status: 'accepted' })), 'under review');
  assert.equal(C.digitisedStatus(digWith({ status: undefined })), 'under review');
  assert.equal(C.digitisedStatus({ ...DIG, digitised: null }), 'under review');

  const rb = C.provenanceBadge(DIG_REVIEW);
  assert.deepEqual([rb.label, rb.cls], ['digitised · under review', 'digitised review']);
  assert.equal(rb.title, 'Read off a figure by the digitiser; under review: exceeds 100% within digitising error');
  assert.equal(C.provenanceBadge(digWith({ status: 'under review' })).title,
    'Read off a figure by the digitiser; under review');
  assert.equal(C.provenanceBadge(DIG).title, 'Read off a figure by the digitiser; approved by the owner');  // not shared

  assert.equal(C.digitisedSentence(DIG), 'Read off Fig. 10 by the digitiser and approved by the owner.');
  assert.equal(C.digitisedSentence(DIG_SECOND), 'Read off Fig. 10 by the digitiser; approved by the owner on the '
    + 'second pass over the flagged proposals, with the measurement.');
  assert.equal(C.digitisedSentence(DIG_READER), 'Read off Fig. 10 by the digitiser; approved by the owner on the '
    + 'second pass over the flagged proposals, with the reader’s value and no measurement.');
  assert.equal(C.digitisedSentence(DIG_REVIEW),
    'Read off Fig. 10 by the digitiser; under review: exceeds 100% within digitising error.');
  assert.equal(C.digitisedSentence({ ...DIG, figure: null }), 'Read off a figure by the digitiser and approved by the owner.');
  assert.equal(C.digitisedSentence(values[0]), '');

  const last = (v) => C.digitisedRows(v).at(-1);
  assert.deepEqual(last(DIG_SECOND), ['review', 'approved by the owner on the second pass over the flagged proposals']);
  assert.deepEqual(last(DIG_REVIEW), ['review', 'under review: exceeds 100% within digitising error']);
  // the reader's value: said to be a reading, and no residual, because nothing was measured
  assert.deepEqual(C.digitisedRows(DIG_READER).map((r) => r[0]), ['where on the figure', 'method', 'review']);
  assert.match(C.digitisedRows(DIG_READER)[1][1], /^reading \(read off the figure by eye; not measured\)$/);
  const longNote = digWith({ status: 'under review', note: Array(40).fill('w').join(' ') });
  assert.ok(C.wordCount(last(longNote)[1]) <= 27);                                 // "under review:" + 25 words
});

test('under review: an arbitration flag, or a digitised value the owner has not approved', () => {
  const flagged = digWith({}, { id: 'B086:digitised.fig10.run.c11', disputed: true,
    dispute: { class: 'UNRESOLVED', note: 'setup split', item: 'ARB3', scope: 'condition' } });
  assert.deepEqual([DIG, DIG_SECOND, DIG_READER, DIG_REVIEW, flagged, values[0], values[3]].map(C.isUnderReview),
    [false, false, false, true, true, false, true]);
  assert.equal(C.isUnderReview(null), false);
  const rs = C.prepare([...values, DIG, DIG_SECOND, DIG_READER, DIG_REVIEW, flagged], papers);
  const G = (kw) => C.filterRows(rs, { ...C.DEFAULT_STATE, ...kw });
  assert.deepEqual(ids(G({ disputed: true })), ['B:1', 'B:2', DIG_REVIEW.id, flagged.id]);
  assert.deepEqual(ids(G({ disputed: true, prov: 'digitized' })), [DIG_REVIEW.id, flagged.id]);
  assert.equal(G({ prov: 'digitized' }).length, 5);

  const s = C.summarize(rs);
  assert.deepEqual([s.underReview, s.disputed, s.disputedValue, s.disputedSetup, s.digitisedReview], [4, 3, 1, 2, 1]);
  assert.equal(C.underReviewText(s), '4 under review (1 on the number, 2 on the run’s setup, 1 digitised)');
  // a value with a flag on its run that is also a digitised value under review counts once
  const both = C.summarize(C.prepare([{ ...DIG_REVIEW, disputed: true, dispute: flagged.dispute }], papers));
  assert.deepEqual([both.underReview, both.disputed, both.digitisedReview], [1, 1, 1]);
  assert.equal(C.underReviewText(both), '1 under review (0 on the number, 1 on the run’s setup, 1 digitised)');
  const digOnly = C.summarize(C.prepare([DIG, DIG_REVIEW], papers));
  assert.equal(C.underReviewText(digOnly), '1 under review (1 digitised)');
  assert.equal(C.underReviewText(C.summarize(rows)), '2 under review (1 on the number, 1 on the run’s setup)');
  assert.equal(C.underReviewText(C.summarize(C.prepare([DIG], papers))), '');
  assert.equal(C.underReviewText(null), '');
});

test('figure pages: where a figure’s values stand with the owner', () => {
  const other = digWith({ figure_id: 'B086_fig12' }, { id: 'B086:digitised.fig12.run.c1' });
  const all = [...values, DIG, DIG_SECOND, DIG_REVIEW, other];
  assert.deepEqual(C.figureValues(all, 'B086_fig10').map((v) => v.id), [DIG.id, DIG_SECOND.id, DIG_REVIEW.id]);
  assert.deepEqual(C.figureValues(all, 'B086_fig99'), []);
  assert.equal(C.figureValues(null, 'B086_fig10'), null);                          // values.json did not load
  assert.equal(C.figureValues(all, ''), null);
  assert.equal(C.figureValuesText(C.figureValues(all, 'B086_fig10')),
    '3 values taken from this figure: 2 approved by the owner, 1 under review');
  assert.equal(C.figureValuesText([DIG]), '1 value taken from this figure: 1 approved by the owner');
  assert.equal(C.figureValuesText([DIG_REVIEW]), '1 value taken from this figure: 1 under review');
  assert.equal(C.figureValuesText([]), 'no value is taken from this figure');
  assert.equal(C.figureValuesText(null), 'where this figure’s values stand with the owner could not be loaded');

  assert.deepEqual(C.digitisedStanding(DIG), { label: 'approved', cls: 'digitised',
    title: 'Read off Fig. 10 by the digitiser and approved by the owner.', note: '' });
  assert.equal(C.digitisedStanding(DIG_READER).label, 'approved · second pass');
  assert.match(C.digitisedStanding(DIG_READER).title, /with the reader’s value and no measurement\.$/);
  const st = C.digitisedStanding(DIG_REVIEW);
  assert.deepEqual([st.label, st.cls, st.note], ['under review', 'dispute-warn', 'exceeds 100% within digitising error']);
  assert.equal(C.digitisedStanding(values[0]), null);
  assert.equal(C.digitisedStanding(undefined), null);
});

test('search token id:<value id> shows that one value; other tokens search as before', () => {
  const rs = C.prepare([...values, DIG], papers);
  const G = (q) => ids(C.filterRows(rs, { ...C.DEFAULT_STATE, q }));
  assert.equal(C.valueHref(DIG.id), '/browse/?q=id%3AB086%3Adigitised.fig10.run.c7');
  assert.equal(C.valueHref(null), null);
  assert.deepEqual(G(C.decodeState(C.valueHref(DIG.id).slice('/browse/'.length)).q), [DIG.id]);
  assert.deepEqual(G('id:A:1'), ['A:1']);
  assert.deepEqual(G('ID:A:1 id:B:2'), ['A:1', 'B:2']);                // any of the ids
  assert.deepEqual(G('id:A:1 PbO2'), []);                              // and the rest of the search still applies
  assert.deepEqual(G('id:nope'), []);
  assert.deepEqual(C.splitQuery('id:A:1  coumarin id:'), { ids: ['A:1'], text: 'coumarin id:' });
  assert.deepEqual(G('coumarin'), ['B:2']);
});

const FIGS = { generated_at: '2026-12-10T00:00:00Z', figures: [
  { id: 'B_fig10', doc_id: 'B', figure: 'Fig. 10', page: 5, source: 'scanned', status: 'succeeded', points: 3,
    accepted: 2, flagged: 1, reading_only: 0, reason: null, csv: 'series/B_fig10.csv', proposals: [],
    panels: [{ panel: 'a', kind: 'line',
      x: { title: 'Charge', unit: 'Ah', scale: 'linear', range: [0, 15], how: 'tick marks' },
      y: { title: 'TOC', unit: 'mg', scale: 'linear', range: [0, 120], how: 'tick marks' },
      y2: { title: 'pH', unit: '', scale: 'linear', range: [0, 14], how: 'tick marks' },
      series: [
        { label: 'SnO2', axis: 'y', method: 'raster', points: [[0.08, 110.1, 0.005, 0], [3.6, 13.8, 0.03, 1]] },
        { label: 'pH', axis: 'y2', method: 'raster', points: [[1, 12, null, 2]] }] }] },
  { id: 'B_fig2', doc_id: 'B', figure: 'Fig. 2', page: 2, source: 'vector', status: 'flagged', points: 0, accepted: 0,
    flagged: 0, reading_only: 0, reason: null, csv: 'series/B_fig2.csv', proposals: [], panels: [] },
  { id: 'A_fig1', doc_id: 'A', figure: 'Fig. 1', page: 3, source: 'raster', status: 'succeeded', points: 0,
    accepted: 0, flagged: 0, reading_only: 0, reason: null, csv: 'series/A_fig1.csv', proposals: [], panels: [] },
  { id: '../../etc/passwd', doc_id: 'A', figure: 'Fig. 9' },
  null
] };

test('figures: ids, addresses, lookups and grouping', () => {
  for (const ok of ['B086_fig10', 'N007_fig4', 'a-b_c1']) assert.ok(C.isFigureId(ok), ok);
  for (const bad of ['', 'a b', '../x', 'a/b', 'a.png', '_a', 'a__b', 'x'.repeat(65), null, 5]) {
    assert.ok(!C.isFigureId(bad), String(bad));
  }
  assert.equal(C.figureHref('B086_fig10'), '/figure/?id=B086_fig10');
  assert.equal(C.figureHref('../x'), null);
  assert.equal(C.figureSnapSrc('B086_fig10'), '/figure/snaps/B086_fig10/whole.png');
  assert.equal(C.figureSnapSrc('a/../b'), null);
  const figs = C.figureList(FIGS);
  assert.deepEqual(figs.map((f) => f.id), ['B_fig10', 'B_fig2', 'A_fig1']);   // unusable ids are dropped
  assert.deepEqual(C.figureList(null), []);
  assert.deepEqual(C.figureList({ figures: 'x' }), []);
  assert.equal(C.figureCsvHref(figs[0]), '/dataset/series/B_fig10.csv');
  assert.equal(C.figureCsvHref({ id: 'B_fig10', csv: 'https://example.org/x.csv' }), null);
  assert.equal(C.figureCsvHref({ id: 'B_fig10', csv: 'series/other.csv' }), null);
  assert.equal(C.findFigure(figs, '?id=B_fig2').figure, 'Fig. 2');
  assert.equal(C.findFigure(figs, '?id=nope'), null);
  assert.equal(C.findFigure(figs, ''), null);
  assert.deepEqual(C.figuresOfPaper(figs, 'B').map((f) => f.id), ['B_fig2', 'B_fig10']);   // 2 before 10
  assert.deepEqual(C.figuresOfPaper(figs, 'Z'), []);
  const groups = C.groupFiguresByPaper(figs, [{ doc_id: 'A', first_author: 'Zeta', year: 2020 },
    { doc_id: 'B', first_author: 'Alpha', year: 2019 }]);
  assert.deepEqual(groups.map((g) => [g.doc_id, g.figures.map((f) => f.id)]),
    [['B', ['B_fig2', 'B_fig10']], ['A', ['A_fig1']]]);                  // papers by first author
  assert.equal(groups[0].paper.first_author, 'Alpha');
  assert.equal(C.figureCountsText(figs[0]), '3 points: 2 accepted, 1 flagged');
  assert.equal(C.figureCountsText(figs[1]), '0 points');
  assert.equal(C.figureCountsText({ points: 1, accepted: 0, flagged: 0, reading_only: 1 }), '1 point: 1 reading only');
});

test('the review copy of a figure is looked for on local addresses only', () => {
  for (const hn of ['localhost', '127.0.0.1', '[::1]', '192.168.1.20', '10.0.0.5', '172.16.0.9', 'mac.local']) {
    assert.ok(C.isLocalHost(hn), hn);
  }
  for (const hn of ['cat-lab.ai', 'www.cat-lab.ai', 'arkenduroy.github.io', '8.8.8.8', '172.32.0.1', '', null,
    'localhost.example.org', '192.168.1.20.example.org']) {
    assert.ok(!C.isLocalHost(hn), String(hn));
  }
});

test('re-plot: one chart per y axis, colours in a fixed order, markers that tell 32 series apart', () => {
  const panel = C.figureList(FIGS)[0].panels[0];
  const charts = C.panelCharts(panel);
  assert.deepEqual(charts.map((c) => [c.key, c.series.map((e) => [e.s.label, e.index])]),
    [['y', [['SnO2', 0]]], ['y2', [['pH', 1]]]]);                        // never two scales on one chart
  assert.deepEqual(C.panelCharts({ ...panel, y2: null }).map((c) => c.key), ['y']);
  assert.deepEqual(C.panelCharts({ series: null }), []);
  assert.deepEqual(C.seriesStyle(0), { colour: 0, shape: 'circle' });
  assert.deepEqual(C.seriesStyle(7), { colour: 7, shape: 'diamond' });
  assert.equal(C.seriesStyle(8).colour, 0);                              // the colours come round…
  assert.notEqual(C.seriesStyle(8).shape, C.seriesStyle(0).shape);       // …with another marker
  const seen = new Set(Array.from({ length: 32 }, (_, i) => JSON.stringify(C.seriesStyle(i))));
  assert.equal(seen.size, 32);
  assert.equal(C.axisLabel(panel.x), 'Charge (Ah)');
  assert.equal(C.axisLabel({ title: '% color removal', unit: '%' }), '% color removal');   // the unit once
  assert.equal(C.axisLabel({ title: '', unit: '' }, 'x'), 'x');
  assert.equal(C.wordCount(C.axisLabel({ title: Array(40).fill('w').join(' '), unit: '' })), 25);
  assert.equal(C.pointFlag(0), 'accepted');
  assert.equal(C.pointFlag(1), 'flagged');
  assert.equal(C.pointFlag(2), 'reading only');
  assert.equal(C.pointFlag(3), '');
  assert.equal(C.pointFlag('length'), '');
});

test('re-plot: axis domains, ticks and positions on linear, log and category axes', () => {
  assert.deepEqual(C.axisDomain({ scale: 'linear', range: [121.4, -0.18] }, [110, 5]), { lo: -0.18, hi: 121.4, log: false });
  const wider = C.axisDomain({ scale: 'linear', range: [0, 100] }, [50, 130]);   // a point outside the printed range
  assert.ok(wider.lo === 0 && wider.hi > 130);
  const free = C.axisDomain({ scale: 'linear', range: null }, [1, 2, 3]);       // no range: room on both sides
  assert.ok(free.lo < 1 && free.hi > 3);
  assert.deepEqual(C.axisDomain({ scale: 'linear', range: null }, [5]), { lo: 4.5, hi: 5.5, log: false });
  const lg = C.axisDomain({ scale: 'log', range: [0.1, 100] }, [0, -3, 5]);       // non-positive numbers have no place
  assert.deepEqual(lg, { lo: 0.1, hi: 100, log: true });
  assert.equal(C.axisDomain({ scale: 'linear', range: null }, []), null);
  assert.equal(C.axisDomain({ scale: 'log', range: null }, [0, -1]), null);
  assert.equal(C.scaleFrac({ lo: 0, hi: 10, log: false }, 2.5), 0.25);
  assert.ok(Math.abs(C.scaleFrac(lg, 1) - 1 / 3) < 1e-12 && Math.abs(C.scaleFrac(lg, 10) - 2 / 3) < 1e-12);
  assert.equal(C.scaleFrac(lg, 0), null);
  assert.equal(C.scaleFrac(lg, 'x'), null);
  assert.deepEqual(C.niceTicks(0, 1, 5), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(C.niceTicks(-0.0168, 14.977, 3), [0, 5, 10, 15]);     // a frame measured at 14.98 keeps its 15
  assert.deepEqual(C.niceTicks(448, 5.8, 5), [100, 200, 300, 400]);
  assert.deepEqual(C.niceTicks(3, 3, 5), [3]);
  assert.ok(C.niceTicks(0, 1e-9, 1000).length <= 60);
  assert.deepEqual(C.logTicks(0.05, 2000), [0.1, 1, 10, 100, 1000]);
  assert.deepEqual(C.logTicks(2, 7), [2, 5]);                            // inside one decade: 1-2-5 steps
  assert.ok(C.logTicks(1e-12, 1e12).length <= 9);
  assert.deepEqual(C.logTicks(-1, 10), []);
  assert.deepEqual(C.axisTicks(lg), [0.1, 1, 10, 100]);
  assert.deepEqual(C.axisTicks(null), []);
  assert.deepEqual([0, 0.4, -20, 1500, 1e5, 2e5, 1e-4, 0.30000000000000004].map(C.fmtTick),
    ['0', '0.4', '−20', '1500', '10⁵', '2×10⁵', '10⁻⁴', '0.3']);
  const series = [{ points: [['O pH 7.4', 1, null, 0], [1, 2, null, 0]] },
    { points: [[null, 3, null, 0], ['O pH 7.4', 4, null, 0], [null, 5, null, 0]] }, null];
  assert.deepEqual(C.categoryList(series), ['O pH 7.4', '1', '#1', '#3']);  // unnamed categories by their place
  assert.equal(C.categoryKey(null, 0), '#1');
  assert.equal(C.categoryKey(2.5, 4), '2.5');
  assert.equal(C.fmtSig(59.32414247628439), '59.32');
  assert.equal(C.fmtSig(0.080625, 5), '0.080625');
  assert.equal(C.fmtSig(null), '');
  assert.equal(C.fmtPct(0.0054), '0.54 %');
  assert.equal(C.fmtPct(null), '');
});
