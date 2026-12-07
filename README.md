# cat-lab.ai

The public face and the private knowledge-base front end of **Cat Lab** — •OH generation and electro-oxidation of
organic pollutants. The engine that builds the knowledge base lives in `arkenduroy/catlab-kb-engine`; this repository
only consumes what it serves.

```
index.html          public landing page (GitHub Pages, apex domain cat-lab.ai)
catlab_site/        the private app: FastAPI + Jinja + HTMX, owner login, pages over the knowledge base, /v1 passthrough
api/index.py        Vercel serverless entry point (free Hobby tier; kb.cat-lab.ai)
data/kb.json        serving-rule-compliant export of the engine store (tools/export_kb.py) — stop-gap until the engine API is live
tools/export_kb.py  makes data/kb.json from a store (values, documents, figure caption snippets, ≤ 25-word evidence)
site/               public static data browser (GitHub Pages, cat-lab.ai/site/): values, paper pages, methods
tools/sync_site_data.py  validates the engine's site export and copies it into site/data/
lab/                instrument scripts (syringe pump, Modbus controller) with their own requirements
tests/              pytest: login gate, pages, /v1 shapes, serving rule, static site; tests/js: node --test
```

## Serving rule

Everything the app returns obeys the engine's rule: extracted values with units and conditions, verbatim snippets of at
most 25 words, page / figure / table references and DOI links. No page text, no whole captions or tables, no PDFs. The
export never contains pages or chunks; `tests/test_site.py::test_serving_rule_on_every_served_string` checks the output.

## Static data browser (`site/`)

A public, read-only snapshot of the knowledge base: a filterable, sortable table of every extracted value (anode,
pollutant, field, conditions, page, figure / table, quote of at most 25 words, DOI link, dispute badge), a list of
all papers (`site/papers.html`), a page per paper (`site/paper.html?doi=<DOI>`), and a short Methods page. Plain
HTML, CSS and JavaScript: no build step, no server, no accounts, no model calls, no third-party scripts (a strict
Content-Security-Policy is set on every page). It reads three files that the engine exports
(`catlab/export/vault_to_site.py` in `catlab-kb-engine`), whose contract is checked by the sync tool.

```bash
python tools/sync_site_data.py ../catlab-kb-engine/site/data   # validate, then copy values/papers/meta.json → site/data/
python tools/sync_site_data.py --check site/data                # validate what is already there
python3 -m http.server 8765                                     # in the repo root, then open http://localhost:8765/site/
pytest && ruff check . && node --test tests/js/
```

The sync tool reads each file once, validates those bytes and copies exactly them. It refuses (exit 1, nothing
copied) if a file is not strict JSON (`NaN` and `Infinity` break browsers), a record has a key outside the contract's
allow-list or a key named like full text (`abstract`, `pdf`, `page_text`, `chunk`, …), any string is longer than
25 words or 400 characters (zero-width characters count as word breaks; in a quote, a run of more than 20 letters
from a text layer that lost its spaces counts as one word per 8 letters), the quotes of one paper overlap so that
joined they rebuild more than 25 consecutive words, a string carries a vault-internal remark ("see Notes on
structure", "no ontology metric", …), a unit is cut from a sentence (unbalanced brackets, `see `, `;`, a trailing
`/`), `quote_status` is not `withheld`, `not_located` or `no_text` (or is set beside a quote), a DOI does not start
with `10.`, ids repeat, or a value points at an unknown paper. Quotes that merely abut cannot be detected without the paper's text; the engine guarantees
spacing against the page text (catlab-kb-engine: `eval/export/check_against_vault.py --coverage`, across page breaks).
Commit `site/data/*.json` with the pages; once merged to `main`, GitHub Pages serves the browser at
<https://cat-lab.ai/site/>. The serving rule above applies to it unchanged. Values are reference extractions,
cross-checked and arbitrated but not yet fully hand-validated; disputed values carry their flag and note.

**Publishing.** Work on the `site/kb-data` branch and push it with `git push -u origin site/kb-data` (it must track
its own remote branch, not `main`), then open a pull request to `main`. Merging publishes the browser at
<https://cat-lab.ai/site/>.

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
   landing page, whose main button opens the static data browser at `/site/`; a secondary "Owner sign-in" button goes
   to `kb.cat-lab.ai`.
3. **Refresh the data**: `python tools/export_kb.py ../catlab-kb-engine/fixtures/sample.db` (or any store the engine
   builds), commit `data/kb.json`, push — Vercel redeploys. When the engine's read-only API is deployed, set
   `CATLAB_API_URL` and the site proxies it instead.

Every push to `main` redeploys both GitHub Pages (landing page and data browser) and Vercel (app).
