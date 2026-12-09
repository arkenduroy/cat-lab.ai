# M4 — checks before merging site/kb-v3 into main (2026-12-09)

Data: catlab-kb-engine `45d4491` (export/v3), 138 papers, 3,194 values, 1,680 quotes. All checks below passed on the
final code and data; `dataset/` is byte-identical to the engine's export.

| check | result |
|---|---|
| Engine test suite (`catlab-kb-engine`, `pytest`) | 164 passed |
| 25-word rule (`test_no_exported_string_exceeds_25_words` for values / papers / meta, `test_check_rejects_a_26_word_string`) | 4 passed |
| Spacing rule against the page text (`check_against_vault.py --coverage`) | 103 quoted papers, 0 with a covered run over 25 words or two quotes closer than 25 words |
| Private-term guard, `private_terms.txt` (still the 3-line template) | 0 hits |
| Private-term guard + the 18-literal stand-in from `private_terms.CANDIDATES.md`, engine export and served `dataset/` | 0 hits |
| Literal scan of every tracked file of this repository for the same 21 terms | 0 files |
| 10 random values (seed 20261209) against their vault notes and page text | 10 / 10 match |
| All values against their notes and page text | 3,194 / 3,194 match |
| Website contract check (`tools/sync_site_data.py --check dataset`) | passed |
| Site tests (`pytest tests/test_static_site.py`, `node --test tests/js/`) | 113 and 41 passed |
| Headless Chrome (device emulation), home / browser / paper N011 / Methods at 1440 px and 390 px, plus B070's table-cell quote opened | 9 / 9: no console errors, no horizontal overflow, no reader-visible "disputed"; screenshots in [`screenshots/2026-12-09/`](screenshots/2026-12-09/) |
| `noindex, nofollow` on every public page, `robots.txt` disallowing all | yes |

## Independent review

Before merging, three reviewers (engine code, site code, data audit) went through the M1–M3 changes and a second agent
tried to refute each finding: 20 findings, 19 confirmed, 1 refuted. All 19 were fixed except one pre-existing issue
(a value whose number is printed twice in a paper can carry the quote of the other mention, e.g. B101 cited values 9
and 10). The fixes tightened the quote-recovery routes (an index column such as "Run" is never read; a run named in
the value's context must be the row's; merged cells and joined headers are refused; a recovered text quote must show
every bound with its exponent), which brought the served recovered quotes from 15 to 11.

## The 10 values

| value id | note | export | page | quote |
|---|---|---|---|---|
| B065:conditions.c5.metrics.k_obs_min-1 | 0.0137 | 0.0137 min-1 | p.7 | none served |
| N035:key_numbers.15 | 0.2 mM / k = 0.119 min-1 | same | p.7 | verbatim on p.7 |
| N035:key_numbers.16 | 25 mL min-1 | same | p.7 | none served |
| N027:key_numbers.14 | 8.6% | same | p.5 | verbatim on p.5 |
| B076:cited_values.0 | 100 | 100% | p.1 | verbatim on p.1 |
| B086:key_numbers.6 | 1.5 / 1.65 / 1.95 V(SCE) … | same | p.3 | none served |
| N006:conditions.c12.metrics.k_obs_min-1 | 0.005333 | 0.005333 min-1 | p.7 | none served |
| N031:key_numbers.16 | <0.01 mg/L | same | p.10 | verbatim on p.10 |
| B060:key_numbers.4 | 0.3-0.4 | same | p.2 | none served |
| N019:conditions.c2.metrics.cell_voltage_V | 4 | 4 V | p.6 | verbatim on p.6 |
