# Morning report — overnight job, 2026-12-08

**Live:** <https://cat-lab.ai/> (GitHub Pages from `main` at `0dc3480`, HTTPS enforced). Data browser:
<https://cat-lab.ai/browse/> · Papers: <https://cat-lab.ai/papers/> · a paper: <https://cat-lab.ai/paper/?id=B018> ·
Methods: <https://cat-lab.ai/methods/> · QA report: <https://cat-lab.ai/site/qa/REPORT.md>.
All milestones M1–M6 are done; every M5 check passed on its first run. Untouched as asked: DNS, catlab.ai, Vercel
settings, `/etc/hosts`, `private_terms.txt`. Every page keeps `noindex, nofollow`; `robots.txt` disallows all.

## What changed

**Website (`arkenduroy/cat-lab.ai`, branch `site/kb-v2` fast-forwarded into `main`; 6 commits)**
- **M1 — the knowledge base is the site.** New home at `/`: the one-sentence purpose, live counts read from
  `dataset/meta.json` (138 papers · 3,197 values · 19 fields · 647 disputed values), a search box that lands in the
  browser (`/browse/?q=…`), and three entry points (Browse values, Papers, Methods). Brand colours, Inter and the
  background are unchanged. The browser moved to `/browse/`, data to `/dataset/`, assets to `/assets/`;
  `/site/…` pages redirect (query and hash kept), e.g. `/site/paper.html?id=B018` → `/paper/?id=B018`.
- **M2 — browser quality.** Real pagination (25/50/100, default 50; only the current page is in the DOM), 250 ms
  debounced search, every filter/sort/page in the URL (shareable, back/forward work), **Download CSV** of the current
  filtered view (35 columns: values, units, conditions, DOI, page, figure/table, provenance, dispute class; no
  quotes; formula-injection guarded), column help (ⓘ) from the ontology's definitions, page shell rendered before
  the data arrives.
- **M3 — paper pages and Papers index.** `/paper/?doi=` (or `?id=`): title, full author list (Crossref), year,
  journal, DOI, anodes, pollutants, probes, paper-level flags, values **grouped by field** (ontology order, then
  "other" quantities) with page, figure/table, dispute notes and quotes. `/papers/`: sortable by year, anode,
  number of values (and author, title, journal, flags), filters in the URL.
- **M4 — data QA**: `site/qa/REPORT.md` (counts + the 20 worst examples per category) and `dataset/qa.json`; the
  Methods page shows the totals under "Known issues".
- **M5** — `site/qa/M5_CHECKS.md` and `site/qa/screenshots/`.

**Engine (`catlab-kb-engine`)** — `export/vault` fast-forwarded into `main` (`4b31217`, 114 tests pass, pushed):
author lists from Crossref cached in `site/crossref_authors.json` (139/139 DOIs), column and run-condition
explanations in `meta.columns` / `meta.condition_fields`, `meta.fields` in ontology order, and the QA tool
`eval/export/qa_report.py`.

**Vault (`~/OrgOx_KB`)** — committed `eval/gold/B018.form.md` as it stood (`3e5ac48`, local: the vault has no
remote). The arbitration batch was **not** applied. A candidate list for `private_terms.txt` is in
`~/OrgOx_KB/private_terms.CANDIDATES.md` (20 candidates with where they appear and a recommendation each);
`private_terms.txt` itself is unchanged.

## Screenshots (headless Chrome with device emulation)

| page | 1440 px | 390 px |
|---|---|---|
| Home | [home-desktop-1440](site/qa/screenshots/home-desktop-1440.png) | [home-mobile-390](site/qa/screenshots/home-mobile-390.png) |
| Browser | [browse-desktop-1440](site/qa/screenshots/browse-desktop-1440.png) | [browse-mobile-390](site/qa/screenshots/browse-mobile-390.png) |
| Paper B018 | [paper-B018-desktop-1440](site/qa/screenshots/paper-B018-desktop-1440.png) | [paper-B018-mobile-390](site/qa/screenshots/paper-B018-mobile-390.png) |
| Methods | [methods-desktop-1440](site/qa/screenshots/methods-desktop-1440.png) | [methods-mobile-390](site/qa/screenshots/methods-mobile-390.png) |

## M5 checks (all passed)

| check | result |
|---|---|
| Engine export tests / whole engine suite | 81 / 114 passed |
| 25-word quote tests | 4 / 4 passed |
| Quote spacing against the page text | 0 of 103 quoted papers with quotes closer than 25 words |
| Headless Chrome, 4 pages × 2 widths | 8 / 8: complete, no console errors, no horizontal overflow |
| Lighthouse 13.7 on `/browse/` | mobile 100 performance / 100 accessibility; desktop 100 / 100 |
| 10 random values vs their vault notes | 10 / 10 match |
| Live site after deploy | all pages 200; `dataset/*.json` byte-identical to the commit; browser shows "3,197 of 3,197"; redirects work; no console errors |

## QA totals (`site/qa/REPORT.md`)

| issue | count |
|---|---|
| Duplicate values (same paper, field, value and conditions) | 7 |
| Values without a page | 0 |
| Units that fail normalisation | 165 |
| Fields with fewer than 5 values | 1 (`oh_rate_umol_h_cm2`, 0 values) |
| Papers with no values | 35 (reviews and context notes, by design) |
| Quotes that do not contain their number | 0 |
| Quotes from one page whose spans touch or overlap | 0 |

The 165 unit failures are mostly Key-numbers rows whose "unit" is not a unit ("pKa", "x higher", "% decrease",
"dimensionless") or a non-standard notation ("kWh/kg dyerem", "molM %"); they are display issues, the values
themselves match their notes.

## What failed or is limited

- **Nothing in M5 failed.** One tooling hiccup: plain `--window-size=390` screenshots are clipped because desktop
  Chrome has a minimum window width; the screenshots were redone with real 390 px device emulation.
- **Old URLs** `/site/data/*.json` and `/site/assets/*` now return 404 (moved to `/dataset/`, `/assets/`); the
  `/site/*.html` pages redirect.
- **On this Mac** `/etc/hosts` maps cat-lab.ai to 127.0.0.1, so the browser here shows a local server; the live checks
  pinned GitHub's IP instead.
- **Quotes:** 1,672 of 3,197 values carry a quote; 983 are withheld because quotes of a paper are kept ≥ 25 words
  apart (so they can never be pieced together) and 542 numbers were not found automatically in the text layer.
- **Google Fonts** stylesheet is the site's only third-party request (not a script); self-hosting Inter would remove it.
- **Private-terms guard** is still checking only the template's three example lines (see decision 2).
- Pushing `main` also redeploys the private Vercel app if Vercel is connected (its code is unchanged).

## Three decisions I need from you

1. **catlab.ai.** It is registered at Spaceship (2026-01-18, owner hidden), uses Afternic nameservers and shows a
   parking page — it looks listed for sale. If it is yours: point it at GitHub Pages (A `@` → 185.199.108.153,
   185.199.109.153, 185.199.110.153, 185.199.111.153; AAAA `@` → 2606:50c0:8000::153, 2606:50c0:8001::153,
   2606:50c0:8002::153, 2606:50c0:8003::153; CNAME `www` → `arkenduroy.github.io.`) and tell me to switch the Pages
   domain — cat-lab.ai then needs a registrar redirect. If not, keep cat-lab.ai.
2. **Private terms.** Review `~/OrgOx_KB/private_terms.CANDIDATES.md`, scan the three files I did not read (the vault's
   deny list: `capabilities.md`, `hubs/opportunities_*`, `hubs/proposal_*`), and fill `private_terms.txt`; I then
   re-export, re-check and redeploy. Until then the guard is vacuous (my manual scan found nothing private online).
3. **Disputes and validation.** The site shows flags from the arbitration batch `arbitration-2026-10-01`, which is
   still queued (499 pending, 0 applied) and the 40-item hand-check is unmarked. Do you want to (a) review and apply
   the batch in the vault, (b) keep showing the queued flags as now, or (c) hide flags until the hand-check is done?
