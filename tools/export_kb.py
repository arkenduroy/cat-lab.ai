#!/usr/bin/env python3
"""Export the servable slice of a Cat Lab engine store to data/kb.json.

    python tools/export_kb.py /path/to/catlab-kb-engine/fixtures/sample.db [-o data/kb.json]

Applies the engine's serving rule (CLAUDE.md of the engine repo): only extracted values with units and conditions,
verbatim snippets of at most 25 words, page / figure / table references and DOI links. Page text, chunk text, whole
captions and tables never leave the store — captions are cut to their first 25 words and pages/chunks are not exported
at all. This file is a stop-gap for the website until the engine's own read-only API (catlab.mcp.api) is deployed;
then CATLAB_API_URL points the site at it and this export is unused.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from datetime import UTC, datetime
from pathlib import Path

MAX_WORDS = 25
FIELDS_JSON = "schema/fields.json"


def snippet(text: str | None) -> str | None:
    if not text:
        return None
    words = text.split()
    return " ".join(words[:MAX_WORDS]) + (" …" if len(words) > MAX_WORDS else "")


def doi_url(doi: str | None) -> str | None:
    return f"https://doi.org/{doi}" if doi else None


def export(db: Path, fields_path: Path | None) -> dict:
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    meta = dict(con.execute("SELECT key, value FROM meta").fetchall())
    docs = []
    dois = {}
    for r in con.execute("SELECT * FROM documents ORDER BY doc_id"):
        facets = json.loads(r["meta_json"] or "{}")
        disputes = facets.pop("disputes", None)
        facets.pop("ingest", None)
        dois[r["doc_id"]] = r["doi"]
        figs = []
        for f in con.execute("SELECT * FROM figures WHERE doc_id = ? ORDER BY page, label", (r["doc_id"],)):
            fm = json.loads(f["meta_json"] or "{}")
            figs.append({"figure_id": f["figure_id"], "label": f["label"], "page": f["page"], "kind": f["kind"],
                         "caption_snippet": snippet(f["caption"]), "quantities": fm.get("quantities") or [],
                         "digitizable": fm.get("digitizable"), "cids": fm.get("cids") or [],
                         "n_series": fm.get("n_series")})
        docs.append({"doc_id": r["doc_id"], "doi": r["doi"], "doi_url": doi_url(r["doi"]), "title": r["title"],
                     "first_author": r["first_author"], "year": r["year"], "journal": r["journal"], "type": r["type"],
                     "licence": r["licence"], "licence_url": r["licence_url"], "source_url": r["source_url"],
                     "n_pages": r["n_pages"], "facets": facets,
                     "n_disputes_note": len(disputes) if disputes else 0,
                     "n_values": con.execute('SELECT count(*) FROM "values" WHERE doc_id = ?',
                                            (r["doc_id"],)).fetchone()[0],
                     "figures": figs})
    values = []
    for r in con.execute('SELECT * FROM "values" ORDER BY doc_id, cid, field, value_id'):
        q = r["quote"]
        if q and len(q.split()) > MAX_WORDS:            # never: the store enforces it, but the rule is ours too
            q = snippet(q)
        values.append({"value_id": r["value_id"], "doc_id": r["doc_id"], "doi": dois[r["doc_id"]],
                       "doi_url": doi_url(dois[r["doc_id"]]), "field": r["field"], "value": r["value"],
                       "value_min": r["value_min"], "value_max": r["value_max"], "value_text": r["value_text"],
                       "unit": r["unit"], "conditions": json.loads(r["conditions_json"] or "{}"), "page": r["page"],
                       "page_label": r["page_label"], "figure_id": r["figure_id"], "table_id": r["table_id"],
                       "quote": q, "quote_start": r["quote_start"], "quote_end": r["quote_end"],
                       "provenance": r["provenance"], "headline": bool(r["headline"]),
                       "dispute": json.loads(r["dispute_json"]) if r["dispute_json"] else None,
                       "source": r["source"]})
    # evidence snippets: table and caption chunks cut to 25 words (text chunks are never exported)
    evidence = []
    for r in con.execute("SELECT * FROM chunks WHERE kind IN ('caption', 'table') ORDER BY doc_id, page, char_start"):
        evidence.append({"doc_id": r["doc_id"], "doi": dois[r["doc_id"]], "doi_url": doi_url(dois[r["doc_id"]]),
                         "page": r["page"], "start": r["char_start"],
                         "end": r["char_start"] + len(" ".join(r["text"].split()[:MAX_WORDS])),
                         "quote": " ".join(r["text"].split()[:MAX_WORDS]), "kind": r["kind"],
                         "chunk_id": r["chunk_id"], "label": r["label"]})
    fields = json.loads(fields_path.read_text(encoding="utf-8")) if fields_path and fields_path.exists() else {}
    return {"exported_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), "source_db": db.name, "meta": meta,
            "fields": fields, "documents": docs, "values": values, "evidence": evidence}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("db", type=Path)
    ap.add_argument("-o", "--out", type=Path, default=Path(__file__).resolve().parents[1] / "data" / "kb.json")
    ap.add_argument("--fields", type=Path, help="schema/fields.json of the engine (default: next to the store)")
    a = ap.parse_args()
    fields = a.fields or (a.db.resolve().parents[1] / FIELDS_JSON)
    out = export(a.db, fields)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{a.out}: {len(out['documents'])} documents, {len(out['values'])} values, {len(out['evidence'])} "
          f"evidence snippets, {a.out.stat().st_size // 1024} kB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
