# Morning report 2 — private terms, missing quotes, QA fixes (2026-12-09)

**Live:** <https://cat-lab.ai/> (GitHub Pages from `main` at `5bc9e73`, HTTPS). Browser <https://cat-lab.ai/browse/> ·
Methods <https://cat-lab.ai/methods/> · QA report <https://cat-lab.ai/site/qa/REPORT.md> · checks
<https://cat-lab.ai/site/qa/M4_CHECKS.md>. Engine `main` = `45d4491` (pushed).
Untouched as asked: DNS, Vercel, `/etc/hosts`, the arbitration batch (still queued, 0 applied). Every page keeps
`noindex, nofollow`; `robots.txt` disallows all.

## Before / after

| | before (8 Dec) | after |
|---|---|---|
| values | 3,197 | 3,194 (3 duplicates merged) |
| values with a quote | 1,672 | 1,680 |
| quote withheld (spacing rule / page budget) | 983 | 1,026 |
| number not located | 542 | 488 |
| duplicate values (QA) | 7 | 0 |
| units that fail normalisation (QA) | 165 | 0 |
| private-term hits | 0 | 0 |

**Live check after the deploy** (GitHub's IP pinned, since this Mac's `/etc/hosts` sends cat-lab.ai to 127.0.0.1):
all pages 200; the four `dataset/*.json` files are byte-identical to the commit; `meta.json` says 138 papers, 3,194
values, 1,680 quotes, 647 under review. Rendered in headless Chrome: the home page counts 138 papers · 3,194 values ·
19 fields · 647 values under review; the browser shows "Showing 3,194 of 3,194 values from 103 papers · 647 under
review (139 on the number, 508 on the run's setup)"; an old `?disputed=1` link still filters to the 647; Methods carries
the pending-batch sentence; no page shows the word "disputed"; no console errors.

## M1 — private terms

**`~/OrgOx_KB/private_terms.txt` is not filled in.** It still holds the template's three example lines (unchanged since 15
Sep), and the copy in `.claude/worktrees/phase3-gold/` is the
same. I did not write it. So I ran the guard twice, before and after: with the file as it is, and with an 18-literal
stand-in (the "add"/"consider" lines of `private_terms.CANDIDATES.md` plus your git e-mail), kept in a scratch file
outside every repository.

| run | terms | hits before | hits after |
|---|---|---|---|
| `private_terms.txt` as it is | 3 | 0 | 0 |
| + the candidates stand-in, engine export and served `dataset/` | 21 | 0 | 0 |
| literal scan of every tracked file of this (public) repository | 21 | 0 files | 0 files |

No hit, so nothing had to be masked, and M1 changed no count. The guard now masks rather than only refusing: a quote
holding a term is dropped and the value kept; a value whose printed value is the term is dropped; elsewhere the term
becomes `[withheld]`. `python -m catlab.export.vault_to_site --check site/data --terms-report <file>` lists every hit
(doc_id, value id, field, term) in a local file. **New:** the export now refuses to write while `private_terms.txt` is
the unedited template, unless `--allow-template` is given. Today's export used that flag; once you fill the file,
the plain command works again.

Two things the M1 work turned up: the export was not reproducible (the order of a number's printed forms depended on
Python's hash seed, so a B018 range quote moved between runs; fixed, four seeds now give identical files), and the
private app's source in `catlab_site/` (Jinja templates, Python) is served by GitHub Pages as plain files, e.g.
`/catlab_site/templates/login.html` — no data, and `robots.txt` disallows all, but see decision 3.

## M2 — missing quotes

The 542 values whose number was not found in the page text get four second chances, in your order, once a paper's
own quotes are placed:

| route | served | located but withheld by the spacing rule / page budget |
|---|---|---|
| 1. table cell (PyMuPDF table: the row, and the column header incl. its `× 10ⁿ` scale) | 1 | 13 |
| 2. figure caption | 0 | 0 |
| 3. number in another form (thousands separators `11 215.9`, flattened or garbled scientific notation `3.3 10 11`, rounding) | 9 | 29 |
| 4. table row as printed | 1 | 1 |
| **total** | **11** | **43** |

**488 remain not located:** 152 numbers are not printed on the page at all (unit conversions, values read off a
figure, "complete removal" taken as 100 %); 79 are printed only on another page of the paper (the note's page may be
off — worth a look); 78 are lists or comparisons with no single number; 93 are printed on the page but without
context that makes the match unambiguous (flattened tables, axis ticks); 75 are mantissas whose exponent cannot be
checked; 11 other. The caption route found nothing new: captions on the cited page are already searched, and no
value's own figure is captioned on another page.

Every served recovery keeps the 25-word limit and the spacing rule (booked in the same per-paper quote book;
`check_against_vault.py --coverage`: 0 of 103 papers with quotes closer than 25 words), and all 11 are verbatim on
their page. The site says where each came from when you expand the row. **Precision over recall:** a first version
served 22, of which 5 were wrong (a current-density row read as an efficiency, figure axis labels read as a table
row, a mantissa without its exponent); then the independent review below found the table route could read a run
number from a "Run" column or another run's row (B048) and that one recovered range quote cut off its upper bound
(N030). The rules were tightened until none of the served ones was wrong, which took the count from 15 to 11.

## M3 — QA fixes

- **Duplicates.** Of the 7 the QA counted, 3 were one number cited to two references (B076 refs 19 + 20; N005 refs
  9 + 11, twice) and are merged into one value listing both references (which vault paper is which reference is
  kept). The other 4 pairs are *different* values the old check conflated — B060 30 % for ozone vs Fenton; B075
  NiOx vs NiCuOx; B088 Mn-NiO reported vs NiO cited; B101 annealed IrOx vs crystalline IrO2 — so I did not merge
  them; the QA duplicate check now compares page, provenance and context.
- **Units.** 165 values failed. Values whose unit cell holds a unit plus words keep the unit and get the words as a
  new `qualifier` (`% decrease` → `%` + `decrease`; `mM ClO4−` → `mM` + `ClO4−`; 31 values); cells with no unit at
  all (`pKa`, `x higher`, `dimensionless`, ratios) leave the unit empty with the cell as qualifier; lists and
  comparisons keep only a leading unit (their printed value already holds the words); the rest were real units the
  grammar did not know (`days`, `angstrom`, `m²Pt/gPt`, `at.%`, `molM %`) and stay as printed. No ontology field was
  needed (`qualifier` is free text about one printed value); noted in the engine's `docs/CONTRACT_CHANGES.md`. Also
  fixed: 11220.75 eV had been shown as 11220.8.
- **"Under review."** Every flag label on the site — badges, legend, filter, counts, paper pages, the notes beside
  each badge, the CSV columns (`under_review`, `review_class`) — and the Methods text now say "under review", and
  Methods says in one sentence that the review batch is pending.

QA totals now: duplicates 0 · no page 0 · units 0 · sparse fields 1 (`oh_rate_umol_h_cm2`, 0 values) · papers
without values 35 (reviews and context notes) · quotes missing their number 0 · touching quotes 0.

## M4 — checks (all passed; details in `site/qa/M4_CHECKS.md`)

| check | result |
|---|---|
| Engine tests | 164 passed |
| 25-word tests / spacing against the page text | 4 / 4 passed; 0 of 103 papers with quotes under 25 words apart |
| Private-term guard | 0 hits (template), 0 hits (with the stand-in), on the export and on the served `dataset/` |
| 10 random values (seed 20261209) vs their vault notes | 10 / 10; all 3,194 also match |
| Headless screenshots, 1440 px and 390 px | 9 / 9 clean (no console errors, no overflow, no "disputed" left): [`site/qa/screenshots/2026-12-09/`](site/qa/screenshots/2026-12-09/) |
| Site tests | 113 Python, 41 JS passed |

**Independent review before merging:** three reviewers (engine code, site code, data audit), each finding re-checked by
a skeptic: 20 findings, 19 confirmed, 1 refuted. 18 are fixed. The one left is pre-existing: a value whose number is
printed twice in a paper can carry the quote of the other mention (B101 cited values 9 and 10 share the first
"60 mV dec−1" sentence).

## M5 — backup

`~/OrgOx_KB_backup_2026-12-09.bundle` (in your home folder) — **18.3 MiB** (19,190,345 bytes), SHA-256
`bbe2741a7d45956f08204df407bc066ad44c9b92262dd1f36e63694f65897f75`. `git bundle verify`: complete history; it holds
`main` (3e5ac48), `worktree-phase3-gold` and the tags `phase2-done`, `pre-v2`, `schema-freeze-2026-09-25`; a test
clone restored all 788 commits and 6,153 files. Restore with `git clone OrgOx_KB_backup_2026-12-09.bundle OrgOx_KB`.

**A bundle holds only what git tracks.** It does *not* contain the PDFs (`By_Journal/`, 555 MB), the text layer
(`_text/`, 9 MB, rebuildable from the PDFs), the figure images (`figures/*/*.png`, 287 MB, rebuildable), `_cache/`,
`_inbox/`, `_Working/`, `Reference_Master.xlsx`, or the uncommitted `private_terms.CANDIDATES.md` and two `_logs`
files. The PDFs are the part you cannot regenerate: copy `By_Journal/` (and `_inbox/`, `_Working/`,
`Reference_Master.xlsx` if you use them) to the external drive alongside the bundle.

## What failed or is limited

- `private_terms.txt` is still the template, so the guard checked 3 example terms plus my stand-in, not your list.
- Quote recovery is small (11 of 542): most missing numbers are not printed as such, and many recoveries in tables
  are withheld by the spacing rule, which I kept.
- Table quotes use PyMuPDF's table finder; its column grid can be approximate, so the ` | ` between cells is a guide,
  the words are verbatim. One table-cell quote is served today (B070).
- Pre-existing: values with the same number printed twice in a paper may show the other mention's quote (above).
- Old CSV column names `disputed` / `dispute_class` are now `under_review` / `review_class`; the URL parameter
  `?disputed=1` still works, so old links keep their filter.

## Decisions for you

1. **Fill `~/OrgOx_KB/private_terms.txt`** (from `private_terms.CANDIDATES.md`, plus anything in `capabilities.md`
   and `hubs/proposal_*`, which I may not read). Then run
   `python -m catlab.export.vault_to_site --check site/data --terms-report /tmp/hits.json` in `~/catlab-kb-engine`;
   if it reports hits, re-export (now without `--allow-template`), `python tools/sync_site_data.py` here, and push.
2. **The arbitration batch** (499 flags, still queued): apply it in the vault after your hand-check, or keep showing
   the flags as "under review" as now.
3. **`catlab_site/` on the public Pages site.** GitHub Pages publishes the whole repository, so the private app's
   source and templates are reachable at cat-lab.ai/catlab_site/… (no data or secrets; the repository is public
   anyway). Options: move the app to its own private repository (touches the Vercel project, so I left it), or publish
   the static site from a `/docs`-style folder or a build step.
