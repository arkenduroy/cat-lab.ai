"""The FastAPI application: owner login, HTML pages over the knowledge base, and a /v1 JSON passthrough."""
from __future__ import annotations

import time
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from . import __version__
from .auth import COOKIE, Settings, verify_password
from .kb import BadRequest, LocalKB, NotFound, RemoteKB, make_kb

HERE = Path(__file__).resolve().parent
templates = Jinja2Templates(directory=str(HERE / "templates"))


def _fmt_value(v: dict) -> str:
    if v.get("value_text"):
        return v["value_text"]
    if v.get("value_min") is not None and v.get("value_max") is not None:
        return f"{v['value_min']:g}–{v['value_max']:g}"
    if v.get("value") is None:
        return "—"
    x = v["value"]
    return f"{x:.4g}" if abs(x) < 1e-3 or abs(x) >= 1e6 else f"{x:g}"


templates.env.filters["fmt_value"] = _fmt_value
templates.env.globals["version"] = __version__


def create_app(settings: Settings | None = None, kb: LocalKB | RemoteKB | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title="cat-lab.ai", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.kb = kb
    app.mount("/static", StaticFiles(directory=str(HERE / "static")), name="static")

    def get_kb() -> LocalKB | RemoteKB:
        if app.state.kb is None:
            app.state.kb = make_kb(settings.api_url, settings.kb_path)
        return app.state.kb

    def current_user(request: Request) -> dict | None:
        return settings.read_session(request.cookies.get(COOKIE))

    def require_user(request: Request) -> dict:
        user = current_user(request)
        if not user:
            if request.headers.get("accept", "").startswith("application/json") or request.url.path.startswith("/v1"):
                raise HTTPException(status_code=401, detail="sign in required")
            raise HTTPException(status_code=307, headers={"Location": f"/login?next={request.url.path}"})
        return user

    def render(request: Request, name: str, status_code: int = 200, **ctx: Any) -> HTMLResponse:
        ctx.setdefault("user", current_user(request))
        ctx.setdefault("site_name", settings.site_name)
        ctx.setdefault("path", request.url.path)
        return templates.TemplateResponse(request, name, ctx, status_code=status_code)

    @app.exception_handler(HTTPException)
    async def _http_error(request: Request, exc: HTTPException):
        if exc.status_code == 307 and exc.headers:
            return RedirectResponse(exc.headers["Location"], status_code=307)
        if request.url.path.startswith("/v1") or exc.status_code == 401:
            return JSONResponse({"error": exc.detail, "detail": None}, status_code=exc.status_code)
        return render(request, "error.html", exc.status_code, status=exc.status_code, detail=exc.detail)

    @app.exception_handler(NotFound)
    async def _not_found(request: Request, exc: NotFound):
        if request.url.path.startswith("/v1"):
            return JSONResponse({"error": "not found", "detail": str(exc)}, status_code=404)
        return render(request, "error.html", 404, status=404, detail=str(exc))

    @app.exception_handler(BadRequest)
    async def _bad_request(request: Request, exc: BadRequest):
        if request.url.path.startswith("/v1"):
            return JSONResponse({"error": "bad request", "detail": str(exc)}, status_code=400)
        return render(request, "error.html", 400, status=400, detail=str(exc))

    # ── public ──────────────────────────────────────────────────────────────────────────────────────────────────
    @app.get("/", response_class=HTMLResponse)
    def home(request: Request):
        if not settings.configured:
            return render(request, "setup.html")
        if current_user(request):
            return RedirectResponse("/kb", status_code=302)
        return render(request, "login.html", next="/kb", error=None)

    @app.get("/login", response_class=HTMLResponse)
    def login_form(request: Request, next: str = "/kb"):
        if not settings.configured:
            return render(request, "setup.html")
        return render(request, "login.html", next=next if next.startswith("/") else "/kb", error=None)

    @app.post("/login", response_class=HTMLResponse)
    def login(request: Request, password: str = Form(...), next: str = Form("/kb")):
        if not settings.configured:
            return render(request, "setup.html")
        if not verify_password(password, settings.password_hash):
            time.sleep(0.4)                                    # blunt the obvious brute force on a single account
            return render(request, "login.html", next=next, error="That password is not right.")
        target = next if next.startswith("/") and not next.startswith("//") else "/kb"
        resp = RedirectResponse(target, status_code=303)
        secure = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
        resp.set_cookie(COOKIE, settings.issue_session(), max_age=30 * 24 * 3600, httponly=True, secure=secure,
                        samesite="lax")
        return resp

    @app.post("/logout")
    def logout():
        resp = RedirectResponse("/", status_code=303)
        resp.delete_cookie(COOKIE)
        return resp

    @app.get("/healthz")
    def healthz():
        return {"status": "ok", "configured": settings.configured, "version": __version__}

    # ── pages (owner only) ─────────────────────────────────────────────────────────────────────────────────────
    @app.get("/kb", response_class=HTMLResponse)
    def dashboard(request: Request, user: dict = Depends(require_user)):
        kb = get_kb()
        docs = kb.list_documents(limit=200)["items"]
        return render(request, "dashboard.html", summary=kb.summary(), documents=docs)

    @app.get("/kb/values", response_class=HTMLResponse)
    def values_page(request: Request, user: dict = Depends(require_user)):
        kb = get_kb()
        q = dict(request.query_params)
        result = kb.search_values(**q)
        fields = kb.fields()
        ctx = {"result": result, "q": q, "fields": fields, "docs": {d["doc_id"]: d for d in
                                                                     kb.list_documents(limit=200)["items"]}}
        if request.headers.get("hx-request"):
            return render(request, "_values_table.html", **ctx)
        return render(request, "values.html", **ctx)

    @app.get("/kb/values/{value_id}", response_class=HTMLResponse)
    def value_page(request: Request, value_id: int, user: dict = Depends(require_user)):
        kb = get_kb()
        ev = kb.value_evidence(value_id)
        doc = kb.get_document(ev["value"]["doc_id"])
        return render(request, "value.html", v=ev["value"], evidence=ev["evidence"], figure=ev["figure"], doc=doc)

    @app.get("/kb/documents", response_class=HTMLResponse)
    def documents_page(request: Request, user: dict = Depends(require_user)):
        kb = get_kb()
        q = dict(request.query_params)
        return render(request, "documents.html", result=kb.list_documents(limit=200, **{k: q.get(k) for k in
                                                                                        ("anode", "process")}),
                      q=q, fields=kb.fields())

    @app.get("/kb/documents/{doc_id}", response_class=HTMLResponse)
    def document_page(request: Request, doc_id: str, user: dict = Depends(require_user)):
        kb = get_kb()
        doc = kb.get_document(doc_id)
        values = kb.search_values(doc_id=doc_id, include_cited=True, limit=200)
        return render(request, "document.html", doc=doc, values=values)

    @app.get("/kb/evidence", response_class=HTMLResponse)
    def evidence_page(request: Request, user: dict = Depends(require_user)):
        kb = get_kb()
        q = (request.query_params.get("q") or "").strip()
        result = kb.search_evidence(q, doc_id=request.query_params.get("doc_id") or None, limit=50) if len(q) >= 2 \
            else {"items": []}
        ctx = {"result": result, "q": q}
        if request.headers.get("hx-request"):
            return render(request, "_evidence_list.html", **ctx)
        return render(request, "evidence.html", **ctx)

    @app.get("/kb/fields", response_class=HTMLResponse)
    def fields_page(request: Request, user: dict = Depends(require_user)):
        return render(request, "fields.html", fields=get_kb().fields())

    # ── /v1 passthrough (owner only; same shapes as the engine API) ───────────────────────────────────────────
    @app.get("/v1/health")
    def v1_health(user: dict = Depends(require_user)):
        return get_kb().health()

    @app.get("/v1/fields")
    def v1_fields(user: dict = Depends(require_user)):
        return get_kb().fields()

    @app.get("/v1/documents")
    def v1_documents(request: Request, user: dict = Depends(require_user)):
        q = dict(request.query_params)
        return get_kb().list_documents(**{k: q.get(k) for k in ("anode", "process", "limit", "offset")})

    @app.get("/v1/documents/{doc_id}")
    def v1_document(doc_id: str, user: dict = Depends(require_user)):
        return get_kb().get_document(doc_id)

    @app.get("/v1/values")
    def v1_values(request: Request, user: dict = Depends(require_user)):
        return get_kb().search_values(**dict(request.query_params))

    @app.get("/v1/values/{value_id}")
    def v1_value(value_id: int, user: dict = Depends(require_user)):
        return get_kb().get_value(value_id)

    @app.get("/v1/values/{value_id}/evidence")
    def v1_value_evidence(value_id: int, user: dict = Depends(require_user)):
        return get_kb().value_evidence(value_id)

    @app.get("/v1/evidence")
    def v1_evidence(request: Request, user: dict = Depends(require_user)):
        q = dict(request.query_params)
        return get_kb().search_evidence(q.get("q"), doc_id=q.get("doc_id"), kind=q.get("kind"), limit=q.get("limit"))

    return app


@lru_cache(maxsize=1)
def default_app() -> FastAPI:
    return create_app()
