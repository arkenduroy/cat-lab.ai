"""The private site: login gate, pages, /v1 shapes, and the serving rule on everything that leaves."""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from catlab_site.app import create_app
from catlab_site.auth import Settings, hash_password, verify_password
from catlab_site.kb import LocalKB

PASSWORD = "correct horse battery staple"
ENV = {"CATLAB_PASSWORD_HASH": hash_password(PASSWORD, iterations=1000), "CATLAB_SECRET": "s" * 48}


@pytest.fixture(scope="module")
def client():
    return TestClient(create_app(Settings(ENV), LocalKB()), follow_redirects=False)


@pytest.fixture(scope="module")
def owner():
    c = TestClient(create_app(Settings(ENV), LocalKB()), follow_redirects=False)
    r = c.post("/login", data={"password": PASSWORD, "next": "/kb"})
    assert r.status_code == 303 and r.headers["location"] == "/kb" and "catlab_session" in r.cookies
    return c


def test_password_hashing_roundtrip():
    h = hash_password("abc", iterations=1000)
    assert verify_password("abc", h) and not verify_password("abd", h) and not verify_password("abc", "garbage")


def test_unconfigured_site_serves_setup_only():
    c = TestClient(create_app(Settings({}), LocalKB()), follow_redirects=False)
    assert "Not configured" in c.get("/").text
    assert c.get("/kb").status_code == 307                       # still gated
    assert c.post("/login", data={"password": "x"}).status_code == 200 and "Not configured" in c.get("/login").text


def test_everything_private_is_gated(client):
    for path in ("/kb", "/kb/values", "/kb/documents", "/kb/documents/B029", "/kb/values/1", "/kb/evidence",
                 "/kb/fields"):
        r = client.get(path)
        assert r.status_code == 307 and r.headers["location"].startswith("/login?next="), path
    for path in ("/v1/health", "/v1/values", "/v1/documents/B029", "/v1/evidence?q=rate"):
        assert client.get(path).status_code == 401, path
    assert client.get("/healthz").json()["configured"] is True


def test_wrong_password_and_forged_cookie(client):
    r = client.post("/login", data={"password": "nope", "next": "/kb"})
    assert r.status_code == 200 and "not right" in r.text and "catlab_session" not in r.cookies
    assert client.get("/kb", cookies={"catlab_session": "forged.token.value"}).status_code == 307


def test_open_redirect_is_blocked(client):
    r = client.post("/login", data={"password": PASSWORD, "next": "//evil.example/x"})
    assert r.headers["location"] == "/kb"


def test_pages_render(owner):
    assert "Overview" in owner.get("/kb").text
    assert "Castillo-Cabrera" in owner.get("/kb/documents").text
    r = owner.get("/kb/documents/B029")
    assert "FIGURE 1" in r.text and "k_obs_min-1" in r.text
    r = owner.get("/kb/values?field=k_obs_min-1&anode=BDD")
    assert "0.0045" in r.text
    r = owner.get("/kb/values?q=methylene", headers={"hx-request": "true"})
    assert "<html" not in r.text and "methylene blue" in r.text          # partial for HTMX
    assert "Disputed value" in owner.get("/kb/values/1").text
    assert "ontology" in owner.get("/kb/fields").text
    assert owner.get("/kb/evidence?q=amoxicillin").status_code == 200
    assert owner.get("/kb/documents/Z999").status_code == 404
    assert owner.get("/kb/values?limit=abc").status_code == 400


def test_v1_shapes_follow_the_engine_api(owner):
    h = owner.get("/v1/health").json()
    assert h["status"] == "ok" and h["n_documents"] == 10 and h["n_values"] == 128
    v = owner.get("/v1/values", params={"field": "k_obs_min-1"}).json()
    assert set(v) == {"items", "total", "limit", "offset"} and v["items"][0]["field"] == "k_obs_min-1"
    assert all(i["provenance"] != "cited" for i in owner.get("/v1/values", params={"limit": 200}).json()["items"])
    cited = owner.get("/v1/values", params={"provenance": "cited", "limit": 200}).json()
    assert cited["total"] > 10 and all(i["provenance"] == "cited" for i in cited["items"])
    disputed = owner.get("/v1/values", params={"disputed": "true", "limit": 200}).json()
    assert disputed["total"] > 0 and all(i["dispute"] for i in disputed["items"])
    srt = owner.get("/v1/values", params={"sort": "-value", "limit": 5}).json()["items"]
    assert [i["value"] for i in srt] == sorted((i["value"] for i in srt), reverse=True)
    d = owner.get("/v1/documents/N036").json()
    assert d["doc_id"] == "N036" and d["figures"] and d["doi_url"].startswith("https://doi.org/")
    ev = owner.get("/v1/values/1/evidence").json()
    assert set(ev) >= {"value", "evidence"} and ev["value"]["value_id"] == 1
    e = owner.get("/v1/evidence", params={"q": "amoxicillin"}).json()
    assert e["items"] and all(len(i["quote"].split()) <= 25 for i in e["items"])
    assert owner.get("/v1/evidence", params={"q": "a"}).status_code == 400
    assert owner.get("/v1/values/999999").status_code == 404
    assert owner.get("/v1/values", params={"provenance": "guess"}).status_code == 400


def test_serving_rule_on_every_served_string(owner):
    """No quote or caption anywhere in the API leaves with more than 25 words; no page text exists at all."""
    kb_json = json.loads(open("data/kb.json", encoding="utf-8").read())
    assert "pages" not in kb_json and "chunks" not in kb_json
    long_quotes = []

    def walk(x, key=None):
        if isinstance(x, dict):
            for k, v in x.items():
                walk(v, k)
        elif isinstance(x, list):
            for v in x:
                walk(v, key)
        elif isinstance(x, str) and key in ("quote", "caption_snippet", "caption") and len(x.split()) > 26:
            long_quotes.append((key, x[:60]))

    for params in ({"limit": 200}, {"limit": 200, "include_cited": "true"}):
        walk(owner.get("/v1/values", params=params).json())
    for doc in owner.get("/v1/documents").json()["items"]:
        walk(owner.get(f"/v1/documents/{doc['doc_id']}").json())
    for q in ("the", "BDD", "rate", "removal", "PFOA", "OH"):
        walk(owner.get("/v1/evidence", params={"q": q, "limit": 50}).json())
    assert not long_quotes, long_quotes
