# M5 — checks before merging site/kb-v2 into main (2026-12-08)

All checks passed on the first run of this M5 pass; nothing had to be fixed and re-run.

| check | result |
|---|---|
| Engine export tests (`catlab-kb-engine`, `pytest tests/export`) | 81 passed (whole engine suite: 114 passed) |
| 25-word rule (`test_no_exported_string_exceeds_25_words` for values / papers / meta, `test_check_rejects_a_26_word_string`) | 4 passed |
| Quote spacing against the page text (`check_against_vault.py --coverage`) | 103 quoted papers, 0 with a covered run over 25 words or two quotes closer than 25 words |
| Website contract check (`tools/sync_site_data.py --check dataset`) | passed |
| Headless Chrome (DevTools device emulation), home / browser / paper B018 / Methods at 1440 px and 390 px | 8 of 8 render complete, no console errors or CSP violations, no horizontal overflow; screenshots in [`screenshots/`](screenshots/) |
| Lighthouse 13.7 on `/browse/`, mobile (default throttling) | performance **100**, accessibility **100** (LCP 1.4 s, CLS 0, TBT 0 ms) |
| Lighthouse 13.7 on `/browse/`, desktop preset | performance **100**, accessibility **100** (LCP 0.4 s, CLS 0.001, TBT 0 ms) |
| 10 random values (seed 20261208) against their vault notes and page text | 10 / 10 match (value, page; 3 quotes verbatim on their page) |
| `noindex, nofollow` on every public HTML page (9, incl. the /site/ redirects) and `robots.txt` disallowing all | yes |

Lighthouse ran against a local static server that gzips text like GitHub Pages does
(this Mac's /etc/hosts points cat-lab.ai at 127.0.0.1, so the live site was checked separately after deploy).
The remaining Lighthouse notes are unscored suggestions only: unminified JavaScript, cache lifetime (set by GitHub
Pages), the request chain to `dataset/values.json`, and the render-blocking Google Fonts stylesheet.

## The 10 values

| value id | note | export | page | quote |
|---|---|---|---|---|
| N001:conditions.c2.metrics.pollutant_removal_pct | 100 | 100% | p.2 | none served |
| B039:key_numbers.19 | MB decol 92.7%, kdec 0.02… | same | p.6 (p.6-7) | none served |
| N021:key_numbers.27 | OH ~49%, superoxide ~16% | same | p.8 | none served |
| B022:key_numbers.9 | 0.3% | same | p.3 | verbatim on p.3 |
| N005:key_numbers.37 | 1.4 × 10^−4 cm s−1 | same | p.7 | none served |
| N022:conditions.c1.metrics.energy_kWh_kgCOD | 50 | 50 kWh kg-1 | p.9 | none served |
| B075:key_numbers.11 | 0.42 V | same | p.5 | none served |
| B071:key_numbers.37 | 1.53 A g-1 | same | p.7 | none served |
| B034:key_numbers.28 | 0.15 | same | p.2 | verbatim on p.2 |
| N014:key_numbers.6 | ~4:1 | same | p.6 (p.6-7) | verbatim on p.6 |
