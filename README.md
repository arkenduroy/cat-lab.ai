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
lab/                instrument scripts (syringe pump, Modbus controller) with their own requirements
tests/              pytest: login gate, pages, /v1 shapes, serving rule
```

## Serving rule

Everything the app returns obeys the engine's rule: extracted values with units and conditions, verbatim snippets of at
most 25 words, page / figure / table references and DOI links. No page text, no whole captions or tables, no PDFs. The
export never contains pages or chunks; `tests/test_site.py::test_serving_rule_on_every_served_string` checks the output.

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
   landing page, whose button points at `kb.cat-lab.ai`.
3. **Refresh the data**: `python tools/export_kb.py ../catlab-kb-engine/fixtures/sample.db` (or any store the engine
   builds), commit `data/kb.json`, push — Vercel redeploys. When the engine's read-only API is deployed, set
   `CATLAB_API_URL` and the site proxies it instead.

Every push to `main` redeploys both GitHub Pages (landing) and Vercel (app).
