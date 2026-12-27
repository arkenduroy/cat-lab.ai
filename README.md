# cat-lab.ai

The public face and the private knowledge-base front end of **Cat Lab** — •OH generation and electro-oxidation of
organic pollutants. The engine that builds the knowledge base lives in `arkenduroy/catlab-kb-engine`; this repository
only consumes what it serves.

```
index.html          home (GitHub Pages, apex domain cat-lab.ai): purpose, live counts, search, entry points
browse/             the data browser                         https://cat-lab.ai/browse/
papers/             the paper list                           https://cat-lab.ai/papers/
paper/              one page per paper                       https://cat-lab.ai/paper/?doi=<DOI> (or ?id=<doc_id>)
methods/            methods, trust level, known issues       https://cat-lab.ai/methods/
figure/             one page per digitised figure, and their list   https://cat-lab.ai/figure/?id=<figure id>
assets/             the pages' CSS and JavaScript (no build step, no third-party scripts)
dataset/            the data they read: values.json, papers.json, meta.json and qa.json (the QA summary, or a stub);
                    with digitised figures also figures.json and series/<figure id>.csv
site/               redirects from the first version's addresses (/site/, /site/paper.html?doi=…, …), keeping the
                    query string and hash; site/qa/ holds the QA report and screenshots
tools/sync_site_data.py  validates the engine's site export and copies it into dataset/
catlab_site/        the private app: FastAPI + Jinja + HTMX, owner login, pages over the knowledge base, /v1 passthrough
api/index.py        Vercel serverless entry point (free Hobby tier; for kb.cat-lab.ai, which is not set up yet)
data/kb.json        serving-rule-compliant export of the engine store (tools/export_kb.py) — stop-gap until the engine API is live
tools/export_kb.py  makes data/kb.json from a store (values, documents, figure caption snippets, ≤ 25-word evidence)
lab/                instrument scripts (syringe pump, Modbus controller) with their own requirements
tests/              pytest: login gate, pages, /v1 shapes, serving rule, static site; tests/js: node --test
```

## Serving rule

Everything the app returns obeys the engine's rule: extracted values with units and conditions, verbatim snippets of at
most 25 words, page / figure / table references and DOI links. No page text, no whole captions or tables, no PDFs. The
export never contains pages or chunks; `tests/test_site.py::test_serving_rule_on_every_served_string` checks the output.

## Static site (home, browser, papers, methods)

A public, read-only snapshot of the knowledge base, served by GitHub Pages from the repository root:

| path | page |
|---|---|
| `/` | home: the one-sentence purpose, live counts (papers, values, fields, disputed values from `dataset/meta.json`), a search box that opens the browser at `/browse/?q=…`, and the entry points |
| `/browse/` | every extracted value: filters (anode, pollutant, field, search, provenance, disputed, adjacent), sortable columns with explanations, pages of 25 / 50 / 100 rows, and a CSV download of the filtered view; every filter, sort and page is in the URL |
| `/papers/` | every paper, sortable by year, anode, number of values, author, title and journal, with filters in the URL |
| `/paper/?doi=<DOI>` | one paper (also `?id=<doc_id>`): authors, journal, anodes, pollutants, flags, and its values grouped by field |
| `/methods/` | how the values were made and how far to trust them, plus "Known issues" from `dataset/qa.json` |
| `/figure/?id=<figure id>` | one digitised figure, re-plotted from its numbers (see "Digitised values and figure pages"); `/figure/` lists them by paper |
| `/site/…` | the first version's addresses, now redirects that keep the query and hash (`/site/paper.html?doi=…` → `/paper/?doi=…`) |

Plain HTML, CSS and JavaScript: no build step, no server, no accounts, no model calls, no analytics, no third-party
scripts. Every page carries `noindex, nofollow`, `robots.txt` disallows everything, and a strict Content-Security-Policy
allows only this site's own scripts; data reaches the page through `textContent` only. The pages read the files the
engine exports (`catlab/export/vault_to_site.py` in `catlab-kb-engine`), whose contract the sync tool checks; the
optional keys `papers[].authors`, `meta.columns`, `meta.condition_fields` and the optional file `qa.json` are used
when present, and the pages fall back to short built-in texts when they are not.

```bash
python tools/sync_site_data.py ../catlab-kb-engine/site/data   # validate, then copy values/papers/meta(/qa/figures).json (and series/) → dataset/
python tools/sync_site_data.py --check dataset                  # validate what is already there
python3 -m http.server 8765 --bind 127.0.0.1                    # in the repo root, then open http://127.0.0.1:8765/
pytest && ruff check . && node --test tests/js/
```

The local server must serve the repository root, as GitHub Pages does: the pages link `/browse/`, `/assets/…` and
`/dataset/…` from the domain root.

The sync tool reads each file once, validates those bytes and copies exactly them. It refuses (exit 1, nothing
copied) if a file is not strict JSON (`NaN` and `Infinity` break browsers), a record has a key outside the contract's
allow-list or a key named like full text (`abstract`, `pdf`, `page_text`, `chunk`, …), any string is longer than
25 words or 400 characters (zero-width characters count as word breaks; in a quote, a run of more than 20 letters
from a text layer that lost its spaces counts as one word per 8 letters), any string, key or series cell holds U+FFFD
(what is left of a letter lost before the export, as in an author name Crossref serves damaged: correct it in the
engine), the quotes of one paper overlap so that
joined they rebuild more than 25 consecutive words, a string carries a vault-internal remark ("see Notes on
structure", "no ontology metric", …), a unit is cut from a sentence (unbalanced brackets, `see `, `;`, a trailing
`/`), `quote_status` is not `withheld`, `not_located` or `no_text` (or is set beside a quote), a DOI does not start
with `10.`, ids repeat, a value points at an unknown paper, an author is not a short name, a column or condition
description names an unknown key, a column, condition or field description or a QA label carries a remark about a
vault note (an internal file name such as `pollutants.yaml` there is a warning: reword it in the engine), or `qa.json`
has anything but counts and labels per category and a same-site report path (never examples or quotes) or describes
another export (its `snapshot`, `n_values` or `n_papers` differ from `meta.json`). When the export has no `qa.json`, the
tool writes a stub (`"categories": null`, tied to the snapshot) in the same atomic copy, so an older summary is never
served beside newer data; the Methods page then says the QA report is not available. Quotes that merely abut cannot be detected without the paper's text; the engine
guarantees spacing against the page text (catlab-kb-engine: `eval/export/check_against_vault.py --coverage`, across
page breaks). Commit `dataset/*.json` with the pages; once merged to `main`, GitHub Pages serves them at
<https://cat-lab.ai/>. The serving rule above applies unchanged, also to the CSV download (values, units, conditions,
page / figure / table and DOI; never quotes). Values are reference extractions, cross-checked and arbitrated but not
yet fully hand-validated; disputed values carry their flag and note.

### Digitised values and figure pages

The engine's digitiser reads points off the papers' figures. The engine exports the digitised values by default once
its `eval/digitize/accepted.json` exists (the owner's list of accepted proposals; `--no-digitised` leaves them out).
Three things then arrive together and the sync tool validates and copies them in one step:

- **values.json** gains values of provenance `digitized` (the data token; the pages say "digitised"): read off a
  figure by the digitiser (some are also printed in the paper). They have no quote (`quote_status: "figure"`), always
  a figure and a page, and a `digitised` object: figure id, panel, series, where on the figure, method
  `vector | raster | reading`, residual, plotted value, arithmetic, the reader's estimate, the printed number, and
  where the value stands with the owner — `status` (`approved` or `under review`), `pass` (`first`, or `second-pass`
  for a flagged proposal the owner accepted on a second pass; with method `reading` it is the reader's value and has
  no residual) and `note` (a short string or null: why a value stays under review). The browser shows them with a
  blue "digitised" badge ("digitised · under review" when the status says so), filters them with
  `/browse/?prov=digitized`, and their details say where on the figure the number was read, that the owner approved
  it (and on which pass) or why it is under review, and link its figure page. "Under review only" and the counts
  take an arbitration flag or a digitised value whose status is `under review`. The CSV download carries `digitized`
  in its provenance column and the status in `digitised_status`.
- **figures.json**: every digitised figure with its axes, series, points (`[x, y, residual, code]`, code 0 accepted,
  1 flagged, 2 reading only) and the accepted proposals, each a digitised value of values.json (a proposal that was
  flagged and then accepted on the second pass keeps its reasons). Flagged proposals that wait for the owner are in
  no export file; `meta.json` counts them in `n_proposals_held`.
- **series/<figure id>.csv**: the same points as a table, one file per figure; a file that is no longer exported is
  removed from `dataset/series/` by the sync.

`/figure/?id=<figure id>` (e.g. `/figure/?id=B086_fig10`) shows the paper, how the figure was digitised, a re-plot
drawn in the page from the numbers (inline SVG; one chart per y axis; accepted points filled, flagged points ringed,
reading-only points hollow), a table per series, the CSV link, and the values taken from the figure with where each
stands with the owner (read from `values.json`); `/figure/` lists all figures by paper, and a paper's page lists its
own under "Digitised figures". `/browse/?q=id:<value id>` shows one value.

**No figure of a paper is ever served.** The figure page says where to find it (DOI and page). The sync tool refuses
any string in `figures.json`, in a digitised value or in a series file that looks like a path or link to an image or
a PDF, any key named like one, and anything in `series/` that is not a CSV a figure names; an export without
`figures.json` may hold no digitised value, and `dataset/figures.json` and `dataset/series/` are then removed. For
**local review only**, the figure page also shows the paper's own figure when a copy sits at
`figure/snaps/<figure id>/whole.png` and the page is opened on this machine or a private network. `figure/snaps/` is
git-ignored (also in `.git/info/exclude`), the deploy workflow deletes it from the published folder and then fails if
any image or PDF is left under `figure/`: snaps are local only. To review with them:

```bash
for id in $(python3 -c "import json; print(' '.join(f['id'] for f in json.load(open('dataset/figures.json'))['figures']))"); do
  mkdir -p "figure/snaps/$id" && cp "../catlab-digitize/eval/digitize/raw/snaps/$id/whole.png" "figure/snaps/$id/"
done
git status --short figure/      # must list nothing
```

Screenshots that are committed under `site/qa/` are published with the site: take them without the snaps.

**Publishing.** Work on a branch (e.g. `site/kb-v2`), push it with `git push -u origin <branch>` (it must track its
own remote branch, not `main`), then open a pull request to `main`. Merging publishes the site at
<https://cat-lab.ai/>.

## Run locally

```bash
python3.11 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
python -m catlab_site.auth hash      # prompts for the owner password → CATLAB_PASSWORD_HASH=...
python -m catlab_site.auth secret    # → CATLAB_SECRET=...
export CATLAB_PASSWORD_HASH=... CATLAB_SECRET=...
uvicorn api.index:app --reload       # http://127.0.0.1:8000
pytest && ruff check .
```

Without the two variables the app shows a setup page and serves nothing.

## Deploy (free)

1. **Vercel** (Hobby, free): *Add New Project* → import `arkenduroy/cat-lab.ai` → Framework "Other" → deploy.
   Settings → Environment Variables: `CATLAB_PASSWORD_HASH`, `CATLAB_SECRET` (values from the two commands above;
   never commit them). Redeploy.
2. **Domain**: Vercel → Settings → Domains → add `kb.cat-lab.ai`; at your DNS provider add
   `CNAME kb → cname.vercel-dns.com`. The apex `cat-lab.ai` stays on GitHub Pages (the `CNAME` file) and serves the
   static site (home, `/browse/`, `/papers/`, `/paper/`, `/methods/`). The public pages do not link to
   `kb.cat-lab.ai`: the app is not deployed there yet, and a test keeps the dead link out. Add an "Owner sign-in"
   link to the footers (and change that test) once it is.
3. **Refresh the data**: `python tools/export_kb.py ../catlab-kb-engine/fixtures/sample.db` (or any store the engine
   builds), commit `data/kb.json`, push — Vercel redeploys. When the engine's read-only API is deployed, set
   `CATLAB_API_URL` and the site proxies it instead.

Every push to `main` redeploys GitHub Pages (the static site), and the Vercel app too once the repository is imported
there.
