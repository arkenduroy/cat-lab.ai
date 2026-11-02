"""The knowledge-base data layer behind the pages and the /v1 passthrough.

Two implementations with one interface, chosen by configuration:
  * RemoteKB — proxies the engine's read-only JSON API (CATLAB_API_URL), schema/api.openapi.yaml of the engine repo.
  * LocalKB  — serves data/kb.json, the serving-rule-compliant export made by tools/export_kb.py (stop-gap until the
    engine API is deployed). It implements the same endpoints with the same shapes.
Every string returned is already within the 25-word serving rule: the export trims captions and snippets, and value
quotes are ≤ 25 words by the store's contract.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_KB = ROOT / "data" / "kb.json"
PROVENANCE = ("reported", "cited", "digitized", "derived", "lab")


class NotFound(Exception):
    pass


class BadRequest(Exception):
    pass


def _bool(v: Any) -> bool | None:
    if v is None or v == "":
        return None
    if isinstance(v, bool):
        return v
    return str(v).lower() in ("1", "true", "yes", "on")


def _int(v: Any, default: int, lo: int, hi: int, name: str) -> int:
    if v is None or v == "":
        return default
    try:
        n = int(v)
    except (TypeError, ValueError) as e:
        raise BadRequest(f"{name} must be an integer") from e
    if not lo <= n <= hi:
        raise BadRequest(f"{name} must be between {lo} and {hi}")
    return n


def _num(v: Any, name: str) -> float | None:
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError) as e:
        raise BadRequest(f"{name} must be a number") from e


class LocalKB:
    def __init__(self, path: Path | str = DEFAULT_KB):
        self.path = Path(path)
        data = json.loads(self.path.read_text(encoding="utf-8"))
        self.meta = data.get("meta", {})
        self.fields_json = data.get("fields", {})
        self.documents: dict[str, dict] = {d["doc_id"]: d for d in data["documents"]}
        self.values: list[dict] = data["values"]
        self.by_id: dict[int, dict] = {v["value_id"]: v for v in self.values}
        self.evidence: list[dict] = data.get("evidence", [])
        self.exported_at = data.get("exported_at")
        self.mode = "local export"

    # ── endpoints ────────────────────────────────────────────────────────────────────────────────────────────────
    def health(self) -> dict:
        return {"status": "ok", "contract_version": self.meta.get("contract_version"),
                "ontology_version": self.meta.get("ontology_version"), "n_documents": len(self.documents),
                "n_values": len(self.values), "built_at": self.meta.get("built_at")}

    def fields(self) -> dict:
        return self.fields_json

    def list_documents(self, anode: str | None = None, process: str | None = None, limit: Any = 50,
                       offset: Any = 0) -> dict:
        limit, offset = _int(limit, 50, 1, 200, "limit"), _int(offset, 0, 0, 10**9, "offset")
        items = []
        for d in self.documents.values():
            f = d.get("facets", {})
            if anode and anode not in (f.get("anode_material") or []):
                continue
            if process and process not in (f.get("process") or []):
                continue
            items.append(self._doc(d))
        return {"items": items[offset:offset + limit], "total": len(items), "limit": limit, "offset": offset}

    def get_document(self, doc_id: str) -> dict:
        d = self.documents.get(doc_id)
        if not d:
            raise NotFound(f"no document {doc_id}")
        return {**self._doc(d), "figures": d.get("figures", [])}

    def search_values(self, **q: Any) -> dict:
        limit, offset = _int(q.get("limit"), 50, 1, 200, "limit"), _int(q.get("offset"), 0, 0, 10**9, "offset")
        lo, hi = _num(q.get("min"), "min"), _num(q.get("max"), "max")
        prov = q.get("provenance") or None
        if prov and prov not in PROVENANCE:
            raise BadRequest(f"provenance must be one of {', '.join(PROVENANCE)}")
        include_cited = _bool(q.get("include_cited")) or False
        disputed = _bool(q.get("disputed"))
        text = (q.get("q") or "").strip().lower()
        if len(text) > 200:
            raise BadRequest("q is longer than 200 characters")
        sort = q.get("sort") or "default"
        if sort not in ("default", "value", "-value"):
            raise BadRequest("sort must be default, value or -value")
        out = []
        for v in self.values:
            c = v.get("conditions", {})
            if q.get("field") and v["field"] != q["field"]:
                continue
            if q.get("doc_id") and v["doc_id"] != q["doc_id"]:
                continue
            for key in ("anode", "pollutant", "cell_mode", "supporting_ion"):
                if q.get(key) and c.get(key) != q[key]:
                    break
            else:
                if prov and v["provenance"] != prov:
                    continue
                if not prov and not include_cited and v["provenance"] == "cited":
                    continue
                if disputed is True and not v.get("dispute"):
                    continue
                if disputed is False and v.get("dispute"):
                    continue
                if lo is not None and (v["value"] is None or v["value"] < lo):
                    continue
                if hi is not None and (v["value"] is None or v["value"] > hi):
                    continue
                if text:
                    hay = " ".join(str(x) for x in (c.get("ctx"), c.get("label"), c.get("pollutant"), c.get("anode"),
                                                    v.get("quote"), v["field"]) if x).lower()
                    if text not in hay:
                        continue
                out.append(v)
        if sort != "default":
            out.sort(key=lambda v: (v["value"] is None, v["value"] or 0), reverse=sort == "-value")
        return {"items": out[offset:offset + limit], "total": len(out), "limit": limit, "offset": offset}

    def get_value(self, value_id: int) -> dict:
        v = self.by_id.get(int(value_id))
        if not v:
            raise NotFound(f"no value {value_id}")
        return v

    def value_evidence(self, value_id: int) -> dict:
        v = self.get_value(value_id)
        ev = []
        if v.get("quote"):
            ev.append({"doc_id": v["doc_id"], "doi": v["doi"], "doi_url": v["doi_url"], "page": v["page"],
                       "start": v["quote_start"], "end": v["quote_end"], "quote": v["quote"], "kind": "text",
                       "chunk_id": None, "label": None})
        figure = None
        if v.get("figure_id"):
            d = self.documents.get(v["doc_id"], {})
            figure = next((f for f in d.get("figures", []) if f["figure_id"] == v["figure_id"]), None)
        if v.get("table_id"):
            label = v["table_id"].split(":", 1)[-1]
            ev += [e for e in self.evidence if e["doc_id"] == v["doc_id"] and e["label"] == label][:2]
        return {"value": v, "evidence": ev, "figure": figure}

    def search_evidence(self, q: str | None, doc_id: str | None = None, kind: str | None = None,
                        limit: Any = 10) -> dict:
        q = (q or "").strip()
        if len(q) < 2 or len(q) > 200:
            raise BadRequest("q must be 2 to 200 characters")
        if kind and kind not in ("text", "table", "caption"):
            raise BadRequest("kind must be text, table or caption")
        limit = _int(limit, 10, 1, 50, "limit")
        words = [w for w in re.split(r"\W+", q.lower()) if w]
        pool = list(self.evidence)
        for v in self.values:                                    # value quotes are text snippets too
            if v.get("quote"):
                pool.append({"doc_id": v["doc_id"], "doi": v["doi"], "doi_url": v["doi_url"], "page": v["page"],
                             "start": v["quote_start"], "end": v["quote_end"], "quote": v["quote"], "kind": "text",
                             "chunk_id": None, "label": None, "value_id": v["value_id"]})
        hits = []
        for e in pool:
            if doc_id and e["doc_id"] != doc_id:
                continue
            if kind and e["kind"] != kind:
                continue
            hay = e["quote"].lower()
            score = sum(1 for w in words if w in hay)
            if score == len(words):
                hits.append((score, e))
        hits.sort(key=lambda t: (-t[0], t[1]["doc_id"], t[1]["page"]))
        return {"items": [e for _, e in hits[:limit]]}

    # ── helpers for pages ────────────────────────────────────────────────────────────────────────────────────────
    def _doc(self, d: dict) -> dict:
        return {k: d.get(k) for k in ("doc_id", "doi", "doi_url", "title", "first_author", "year", "journal", "type",
                                      "licence", "facets", "n_values", "n_pages", "source_url")}

    def summary(self) -> dict:
        """Counts for the dashboard (computed from served objects only)."""
        by_field: dict[str, int] = {}
        by_anode: dict[str, int] = {}
        prov: dict[str, int] = {}
        disputed = 0
        for v in self.values:
            by_field[v["field"]] = by_field.get(v["field"], 0) + 1
            a = v.get("conditions", {}).get("anode") or "—"
            by_anode[a] = by_anode.get(a, 0) + 1
            prov[v["provenance"]] = prov.get(v["provenance"], 0) + 1
            disputed += bool(v.get("dispute"))
        return {"n_documents": len(self.documents), "n_values": len(self.values), "n_disputed": disputed,
                "n_figures": sum(len(d.get("figures", [])) for d in self.documents.values()),
                "by_field": sorted(by_field.items(), key=lambda t: -t[1]),
                "by_anode": sorted(by_anode.items(), key=lambda t: -t[1]), "provenance": prov,
                "exported_at": self.exported_at, "built_at": self.meta.get("built_at"), "mode": self.mode}


class RemoteKB:
    """Thin client of the engine API. Shapes pass through unchanged; errors map to NotFound / BadRequest."""

    def __init__(self, base_url: str, client: httpx.Client | None = None):
        self.base_url = base_url.rstrip("/")
        self.client = client or httpx.Client(timeout=10.0)
        self.mode = f"engine API {self.base_url}"

    def _get(self, path: str, **params: Any) -> dict:
        r = self.client.get(f"{self.base_url}{path}", params={k: v for k, v in params.items() if v not in (None, "")})
        if r.status_code == 404:
            raise NotFound(r.json().get("detail") or path)
        if r.status_code == 400:
            raise BadRequest(r.json().get("detail") or "bad request")
        r.raise_for_status()
        return r.json()

    def health(self) -> dict:
        return self._get("/v1/health")

    def fields(self) -> dict:
        return self._get("/v1/fields")

    def list_documents(self, **q: Any) -> dict:
        return self._get("/v1/documents", **q)

    def get_document(self, doc_id: str) -> dict:
        return self._get(f"/v1/documents/{doc_id}")

    def search_values(self, **q: Any) -> dict:
        return self._get("/v1/values", **q)

    def get_value(self, value_id: int) -> dict:
        return self._get(f"/v1/values/{int(value_id)}")

    def value_evidence(self, value_id: int) -> dict:
        return self._get(f"/v1/values/{int(value_id)}/evidence")

    def search_evidence(self, q: str | None, **rest: Any) -> dict:
        return self._get("/v1/evidence", q=q, **rest)

    def summary(self) -> dict:
        h = self.health()
        page = self.search_values(limit=200, include_cited=True)
        items = page["items"]
        by_field: dict[str, int] = {}
        by_anode: dict[str, int] = {}
        prov: dict[str, int] = {}
        for v in items:
            by_field[v["field"]] = by_field.get(v["field"], 0) + 1
            a = (v.get("conditions") or {}).get("anode") or "—"
            by_anode[a] = by_anode.get(a, 0) + 1
            prov[v["provenance"]] = prov.get(v["provenance"], 0) + 1
        return {"n_documents": h["n_documents"], "n_values": h["n_values"],
                "n_disputed": sum(1 for v in items if v.get("dispute")), "n_figures": None,
                "by_field": sorted(by_field.items(), key=lambda t: -t[1]),
                "by_anode": sorted(by_anode.items(), key=lambda t: -t[1]), "provenance": prov,
                "exported_at": None, "built_at": h.get("built_at"), "mode": self.mode,
                "partial": page["total"] > len(items)}


def make_kb(api_url: str = "", kb_path: str = "") -> LocalKB | RemoteKB:
    if api_url:
        return RemoteKB(api_url)
    return LocalKB(kb_path or DEFAULT_KB)
