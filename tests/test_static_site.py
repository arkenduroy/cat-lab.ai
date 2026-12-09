"""The static site (/, /browse/, /papers/, /paper/, /methods/, assets/, dataset/; /site/* redirects): data contract and
serving rule, local-only scripts, CSP, no HTML injection."""
from __future__ import annotations

import copy
import importlib.util
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent
DATA = REPO / "dataset"
ASSETS_DIR = REPO / "assets"
HOME = "index.html"
BROWSE = "browse/index.html"
PAPER = "paper/index.html"
PAPERS = "papers/index.html"
METHODS = "methods/index.html"
PAGES = (HOME, BROWSE, PAPER, PAPERS, METHODS)
# The first site version's pages, now redirects that keep the query string and hash.
REDIRECTS = {"site/index.html": "/browse/", "site/paper.html": "/paper/", "site/papers.html": "/papers/",
             "site/methods.html": "/methods/"}
ASSETS = ("core.js", "ui.js", "browser.js", "paper.js", "papers.js", "methods.js", "home.js", "redirect.js",
          "style.css")
CSP_DIRECTIVES = ("default-src 'self'", "script-src 'self'", "connect-src 'self'", "img-src 'self' data:",
                  "style-src 'self' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com",
                  "object-src 'none'", "base-uri 'self'", "form-action 'self'")


def _html(page: str) -> str:
    return (REPO / page).read_text(encoding="utf-8")


def _text(html: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html))

_spec = importlib.util.spec_from_file_location("sync_site_data", REPO / "tools" / "sync_site_data.py")
sync = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sync)


def _value(**kw):
    v = {
        "id": "X001:kn.1", "doc_id": "X001", "doi": "10.5555/x.1", "first_author": "Example", "year": 2020,
        "journal": "J Test", "anode": "BDD", "run_label": "NaCl, pH 3.0", "dopant": "B", "architecture": "film",
        "substrate": "Nb", "pollutant": "phenol", "probe": None, "field": "k_obs_min-1",
        "quantity": "observed pseudo-first-order rate constant", "value": 0.01, "value_min": None, "value_max": None,
        "value_text": "0.01", "unit": "min-1", "conditions": {"cid": "c1", "j_mA_cm2": [10, 50], "ctx": "c1: sweep"},
        "page": 3, "page_label": "p.3", "figure": "Fig. 2", "table": None, "quote": "k reached 0.01 min-1",
        "provenance": "reported", "headline": False, "disputed": False, "dispute": None,
    }
    v.update(kw)
    return v


def _dataset():
    values = [
        _value(),
        _value(id="X001:kn.2", page=None, page_label="p.S3", provenance="cited", disputed=True, quote=None,
               quote_status="no_text",
               dispute={"class": "UNRESOLVED", "note": "arbiters split", "item": "ARB001", "scope": "condition"}),
    ]
    papers = [{
        "doc_id": "X001", "doi": "10.5555/x.1", "title": "A test paper", "first_author": "Example", "year": 2020,
        "journal": "J Test", "type": "paper", "adjacent": False, "process": ["anodic-oxidation"], "anodes": ["BDD"],
        "pollutants": ["phenol"], "probes": [], "oh_detection": [], "n_values": 2, "n_disputed": 1,
        "disputes": [{"field": "mechanism", "class": "PROBABLE Qwen-right", "note": "one line", "item": "ARB002"}],
    }]
    meta = {
        "generated_at": "2026-12-07T23:00:00Z", "generator": "test", "vault_commit": "abc1234",
        "ontology_version": "0.3", "n_papers": 1, "n_papers_with_values": 1, "n_values": 2, "n_disputed": 1,
        "values_per_field": {"k_obs_min-1": 2},
        "fields": {"k_obs_min-1": {"unit": "min-1", "description": "observed pseudo-first-order rate constant"}},
        "flag_batch": {"name": "arbitration-2026-10-01", "status": "queued"}, "disclaimer": "Reference extractions.",
    }
    return values, papers, meta


def _qa():
    return {
        "generated_at": "2026-12-08T01:00:00Z", "generator": "catlab-kb-engine eval/export/qa_report.py",
        "report": "/site/qa/REPORT.md",
        "categories": [
            {"key": "duplicates", "label": "Duplicate values (same paper, field, value and conditions)", "count": 12},
            {"key": "no_page", "label": "Values without a page", "count": 0},
            {"key": "quotes_touching", "label": "Quotes from one page whose spans touch or overlap", "count": 0},
        ],
    }


def _write(dirpath: Path, values, papers, meta, qa=None) -> Path:
    dirpath.mkdir(parents=True, exist_ok=True)
    files = [("values.json", values), ("papers.json", papers), ("meta.json", meta)]
    if qa is not None:
        files.append(("qa.json", qa))
    for name, obj in files:
        (dirpath / name).write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    return dirpath


def _errors(values, papers, meta):
    return sync.validate(values, papers, meta)[0]


# ---------- the data actually in dataset/ ----------

# Errors from the content rules added with the run_label export (vault-internal remarks, units cut from a sentence,
# quotes from a text layer without spaces). The export from before that change is known to carry them.
_CONTENT_RULES = re.compile(r"vault-internal remark|looks cut from a sentence|quote of about \d+ words")


def test_site_data_obeys_contract_and_serving_rule():
    present = sorted(p.name for p in DATA.glob("*.json"))
    if not present:
        pytest.skip("dataset/ holds no export yet (run tools/sync_site_data.py)")
    assert set(sync.FILES) <= set(present) <= set(sync.FILES) | set(sync.OPTIONAL_FILES), \
        f"dataset/ must hold {sync.FILES} (and optionally {sync.OPTIONAL_FILES}), found {present}"
    errors, _warnings, data = sync.validate_dir(DATA)
    content = [e for e in errors if _CONTENT_RULES.search(e)]
    other = [e for e in errors if not _CONTENT_RULES.search(e)]
    assert not other, "\n".join(other[:30])
    assert data["values.json"], "values.json is empty"
    legacy = not any("run_label" in v for v in data["values.json"])
    if content and legacy:
        pytest.xfail(f"dataset/ predates the run_label export: {len(content)} content-rule problems; "
                     f"re-sync with tools/sync_site_data.py (which refuses this export)")
    assert not content, "\n".join(content[:30])


def test_site_data_dir_is_tracked_not_ignored():
    assert (DATA / ".gitkeep").exists()
    if shutil.which("git") is None:
        pytest.skip("git not available")
    for name in ("values.json", "qa.json"):
        r = subprocess.run(["git", "check-ignore", "-q", f"dataset/{name}"], cwd=REPO, capture_output=True)
        assert r.returncode == 1, f"dataset/{name} must not be git-ignored"


# ---------- the validator ----------

def test_validator_accepts_a_valid_export():
    assert _errors(*_dataset()) == []


def test_validator_rejects_a_26_word_string():
    values, papers, meta = _dataset()
    ok = " ".join(["word"] * 25)
    values[0]["quote"] = ok
    assert _errors(values, papers, meta) == []
    values[0]["quote"] = ok + " more"
    errs = _errors(values, papers, meta)
    assert errs and any("26 words" in e for e in errs)
    for where in ("conditions", "papers", "meta"):
        v2, p2, m2 = copy.deepcopy(_dataset())
        long = " ".join(["w"] * 26)
        if where == "conditions":
            v2[0]["conditions"]["ctx"] = long
        elif where == "papers":
            p2[0]["disputes"][0]["note"] = long
        else:
            m2["disclaimer"] = long
        assert any("26 words" in e for e in _errors(v2, p2, m2)), where


@pytest.mark.parametrize("key", ["text", "abstract", "full_text", "pdf", "Abstract"])
def test_validator_rejects_full_text_keys(key):
    values, papers, meta = _dataset()
    papers[0][key] = "short"
    assert any("not allowed" in e for e in _errors(values, papers, meta))


def test_validator_counts_zero_width_joins_and_caps_characters():
    values, papers, meta = _dataset()
    values[0]["quote"] = "\u200b".join(["word"] * 26)          # renders as one run, but is 26 words
    assert any("26 words" in e and "zero-width" in e for e in _errors(values, papers, meta))
    values[0]["quote"] = "\ufeff".join(["word"] * 25)
    assert _errors(values, papers, meta) == []
    for blob in ("x" * 401, "Electro" * 80):                   # one "word": lost spacing in a text layer
        values[0]["conditions"]["ctx"] = blob
        assert any("characters (max 400)" in e for e in _errors(values, papers, meta)), blob[:10]
        values[0]["quote"] = blob                               # in a quote it is also many words
        errs = _errors(values, papers, meta)
        assert any("quote of about" in e for e in errs) and any("characters (max 400)" in e for e in errs), blob[:10]
        values[0]["quote"] = "k reached 0.01 min-1"
    values[0]["conditions"]["ctx"] = "x" * 400
    assert _errors(values, papers, meta) == []


def test_validator_refuses_non_finite_numbers(tmp_path):
    for literal in ("NaN", "Infinity", "-Infinity", "1e999"):
        values, papers, meta = _dataset()
        src = _write(tmp_path / literal, values, papers, meta)
        text = (src / "values.json").read_text(encoding="utf-8")
        (src / "values.json").write_text(text.replace('"value": 0.01', f'"value": {literal}', 1), encoding="utf-8")
        errors, _w, _d = sync.validate_dir(src)
        assert errors and "not valid JSON" in errors[0], literal
        assert sync.main([str(src), "--dest", str(tmp_path / f"{literal}-dest")]) == 1
        assert not (tmp_path / f"{literal}-dest").exists()
    values, papers, meta = _dataset()
    values[0]["value"] = float("nan")              # in memory, e.g. from another loader
    values[1]["conditions"]["pH"] = float("inf")
    errs = _errors(values, papers, meta)
    assert any("value must be a finite number" in e for e in errs) and any("conditions.pH" in e for e in errs)


def test_validator_allows_only_contract_keys():
    chunks = [" ".join(["word"] * 25)] * 10           # a page cut into 25-word pieces
    cases = {
        "summary": lambda v, p, m: p[0].update(summary=chunks),
        "ctx_list": lambda v, p, m: v[0]["conditions"].update(ctx=chunks),
        "notes": lambda v, p, m: v[0]["conditions"].update(notes="short"),
        "extra value key": lambda v, p, m: v[0].update(sentence="short"),
        "extra dispute key": lambda v, p, m: v[1]["dispute"].update(context="short"),
        "extra paper dispute key": lambda v, p, m: p[0]["disputes"][0].update(passage="short"),
        "extra meta key": lambda v, p, m: m.update(page_dump="short"),
        "nested meta": lambda v, p, m: m["flag_batch"].update(items=chunks),
        "long list": lambda v, p, m: p[0].update(pollutants=chunks),
        "field object": lambda v, p, m: m["fields"]["k_obs_min-1"].update(definition="short"),
    }
    for name, mutate in cases.items():
        values, papers, meta = _dataset()
        mutate(values, papers, meta)
        assert _errors(values, papers, meta), name


@pytest.mark.parametrize("key", ["abstract_text", "body", "Full Text", "page_text", "pdf_url", "chunks", "paragraphs",
                                 "caption_text", "x" * 65])
def test_validator_rejects_text_like_or_long_keys(key):
    values, papers, meta = _dataset()
    meta["values_per_field"][key] = 1       # a free-form map: only the key-name rule can catch it
    errs = _errors(values, papers, meta)
    assert any("is not allowed" in e or "too long" in e for e in errs), (key, errs)


def test_validator_accepts_the_exporters_documented_extras():
    values, papers, meta = _dataset()
    values[0].update(quote_page=4, dopant=["Sb", "Er", "Gd"])
    values[1].update(quote_status="withheld")
    values[0]["conditions"].update(section="methods", cited_ref="Li et al., 2012", cited_id="B075", cid_inferred=True,
                                   E_V=[1.5, 2.5], E_ref="SCE", pH=None)
    values[1]["dispute"].update(arbiters="2 of 2", weak=None, n_flags=2)
    papers[0]["disputes"][0]["scope"] = "paper"
    meta.update(contract_version="1.0", n_disputed_value_scope=0, n_disputed_setup_scope=1, excluded_notes=["B012"],
                build={"values_with_quote": 2}, serving_rule="values, ≤ 25-word quotes, DOI links",
                n_values_with_quote=1, n_quote_withheld=1, n_quote_not_located=0, n_quote_no_text=0,
                vault_notes_uncommitted=0, private_terms={"n_terms": 3, "template_unchanged": True})
    assert _errors(values, papers, meta) == []
    meta["n_quote_withheld"] = "1"
    assert any("n_quote_withheld must be an integer" in e for e in _errors(values, papers, meta))
    values[0]["dopant"] = [["Sb"]]
    assert any("dopant" in e for e in _errors(values, papers, meta))


def test_meta_keys_moved_to_the_build_report_are_optional():
    values, papers, meta = _dataset()
    for k in ("build", "private_terms", "excluded_notes", "vault_notes_uncommitted"):
        assert k not in meta
    assert _errors(values, papers, meta) == []


def test_run_label_and_its_old_name_anode_label():
    for key in ("run_label", "anode_label"):
        values, papers, meta = _dataset()
        for v in values:
            v.pop("run_label", None)
            v[key] = "GC background"
        assert _errors(values, papers, meta) == [], key
        values[0][key] = 3
        assert any(f"{key} must be a string or null" in e for e in _errors(values, papers, meta)), key
    values, papers, meta = _dataset()
    for v in values:
        v.pop("run_label")                       # neither name: no label recorded
    assert _errors(values, papers, meta) == []


@pytest.mark.parametrize("status", ["withheld", "not_located", "no_text", None])
def test_quote_status_values(status):
    values, papers, meta = _dataset()
    values[1]["quote_status"] = status
    assert _errors(values, papers, meta) == []
    values[1].pop("quote_status")
    assert _errors(values, papers, meta) == []                   # older exports: no quote_status at all


def test_quote_status_rejects_unknown_values_and_a_status_beside_a_quote():
    values, papers, meta = _dataset()
    values[1]["quote_status"] = "missing"
    assert any("quote_status 'missing' not one of" in e for e in _errors(values, papers, meta))
    values, papers, meta = _dataset()
    values[0]["quote_status"] = "withheld"                       # values[0] has a quote
    assert any("only for a value without a quote" in e for e in _errors(values, papers, meta))


def test_quote_word_estimate_counts_text_layers_that_lost_their_spaces():
    assert sync.quote_word_estimate("k reached 0.01 min-1") == 4
    assert sync.quote_word_estimate("AsitisdepictedinFig. 3") == 2                     # 19 letters: one word
    assert sync.quote_word_estimate("x" * 21) == 3                                     # 21 letters: ceil(21 / 8)
    assert sync.quote_word_estimate("coef- ficientinthecell,determinedusingtheferri") == 1 + 3   # 'determined…' 23
    assert sync.quote_word_estimate("\u200b".join(["w"] * 4)) == 4
    values, papers, meta = _dataset()
    values[0]["quote"] = " ".join(["word"] * 20) + " " + "wasreducedquicklyinallpHvaluesexemptpH"   # 20 + 5
    assert _errors(values, papers, meta) == []
    values[0]["quote"] = " ".join(["word"] * 21) + " " + "wasreducedquicklyinallpHvaluesexemptpH"   # 21 + 5
    errs = _errors(values, papers, meta)
    assert any("quote of about 26 words" in e for e in errs), errs
    assert not any("string of" in e for e in errs)                # split() alone sees only 22 words


@pytest.mark.parametrize("where, text", [
    ("ctx", "NaCl electrolyte, by-product time-course run (no cid — see Notes on structure)"),
    ("ctx", "see ## Key numbers for the rest"),
    ("quantity", "Initial EOI, ethanol, SnO2 (no ontology metric fits EOI)"),
    ("value_text", "0.6 (as printed; ambiguous, see Limitations)"),
    ("run_label", "listed in pollutants.yaml as phenol"),
    ("paper_note", "not in the Ontology"),
])
def test_validator_rejects_vault_internal_remarks(where, text):
    values, papers, meta = _dataset()
    if where == "ctx":
        values[0]["conditions"]["ctx"] = text
    elif where == "paper_note":
        papers[0]["disputes"][0]["note"] = text
    else:
        values[0][where] = text
    assert any("vault-internal remark" in e for e in _errors(values, papers, meta)), where


def test_validator_keeps_ordinary_words_near_the_remark_patterns():
    values, papers, meta = _dataset()
    values[0]["conditions"]["ctx"] = "see Fig. 3; limitations of the cell design; key number of runs; ontological"
    assert _errors(values, papers, meta) == []


@pytest.mark.parametrize("unit", ["mg L-1); Er3+ not detected", "% removal)", "µm — see Limitations", "kg CODr/",
                                  "min-1 /", "O))", "(mA cm-2", "mg L-1 [Fe", "h; then constant"])
def test_validator_rejects_units_cut_from_a_sentence(unit):
    values, papers, meta = _dataset()
    values[0]["unit"] = unit
    assert any("looks cut from a sentence" in e for e in _errors(values, papers, meta)), unit


@pytest.mark.parametrize("unit", ["min-1", "mA cm-2", "V vs Ag/AgCl", "mg L-1 (as TOC)", "kWh (kg COD)-1", "%",
                                  "[M]", "mol/L"])
def test_validator_accepts_ordinary_units(unit):
    values, papers, meta = _dataset()
    values[0]["unit"] = unit
    assert _errors(values, papers, meta) == [], unit
    meta["fields"]["k_obs_min-1"]["unit"] = "mg/"
    assert any("fields.k_obs_min-1.unit" in e for e in _errors(values, papers, meta))


def _quoted(quotes):
    values, papers, meta = _dataset()
    base = values[0]
    values = [dict(base, id=f"X001:q.{i}", quote=q) for i, q in enumerate(quotes)]
    meta["n_values"] = len(values)
    meta["n_disputed"] = 0
    return values, papers, meta


def test_validator_refuses_overlapping_quotes_that_rebuild_a_passage():
    page = [f"w{i}" for i in range(60)]
    window = lambda a: " ".join(page[a:a + 25])  # noqa: E731
    errs = _errors(*_quoted([window(0), window(5), window(10)]))      # sliding windows, offset 5: 35 words
    assert any("overlapping quotes" in e and "about 35 consecutive words" in e for e in errs), errs
    errs = _errors(*_quoted([window(0), window(19)]))                 # 6-word edge overlap: 44 words
    assert any("overlapping quotes" in e and "about 44 consecutive" in e for e in errs), errs
    a = "nd nd nd nd 3 " + " ".join(page[0:20])                          # a recurring phrase is not an overlap
    b = " ".join(page[30:40]) + " have shown iron hydroxide particle size of " + " ".join(page[45:52])
    c = " ".join(page[53:58]) + " have shown iron hydroxide particle size of " + " ".join(page[2:12])
    assert _errors(*_quoted([a, b, c])) == []
    assert _errors(*_quoted([window(0), window(0), window(0)])) == []  # one sentence, several numbers
    assert _errors(*_quoted([window(0), " ".join(page[3:20])])) == []  # a quote inside another
    assert _errors(*_quoted([window(0), window(30)])) == []           # separate passages
    assert _errors(*_quoted([" ".join(page[0:15]), " ".join(page[8:25])])) == []   # overlap, but 25 words in all


def test_copy_writes_exactly_the_bytes_that_were_validated(tmp_path):
    src = _write(tmp_path / "src", *_dataset())
    raw, errors = sync.read_dir(src)
    assert not errors
    data, errors = sync.parse_all(raw, src)
    assert not errors and sync.validate(data["values.json"], data["papers.json"], data["meta.json"])[0] == []
    (src / "values.json").write_text("[]", encoding="utf-8")       # the exporter rewrites the file meanwhile
    dest = tmp_path / "dest"
    sync.copy_into(raw, dest)
    assert (dest / "values.json").read_bytes() == raw["values.json"] != b"[]"
    assert not [p for p in dest.iterdir() if p.name.startswith(".")]


def test_validator_rejects_contract_breaks():
    cases = {
        "duplicate id": lambda v, p, m: v.append(copy.deepcopy(v[0])),
        "no record in papers": lambda v, p, m: v[1].update(doc_id="NOPE"),
        "does not start with '10.'": lambda v, p, m: v[0].update(doi="doi:10.5555/x.1"),
        "missing key 'quote'": lambda v, p, m: v[0].pop("quote"),
        "disputed and dispute disagree": lambda v, p, m: v[0].update(disputed=True),
        "dispute class": lambda v, p, m: v[1]["dispute"].update({"class": "MAYBE"}),
        "dispute scope": lambda v, p, m: v[1]["dispute"].update(scope="paper"),
        "neither a meta.fields key": lambda v, p, m: v[0].update(field="made_up"),
        "provenance": lambda v, p, m: v[0].update(provenance="digitized"),
        "n_values": lambda v, p, m: m.update(n_values=99),
        "page must be an integer": lambda v, p, m: v[0].update(page="5"),
        "value must be a finite number": lambda v, p, m: v[0].update(value="0.01"),
        "missing key 'flag_batch'": lambda v, p, m: m.pop("flag_batch"),
        "dispute note says 'disputed'": lambda v, p, m: v[1]["dispute"].update(note="Setup disputed (c1 pH)."),
        "quote_source": lambda v, p, m: v[0].update(quote_source="ocr"),
        "quote_column belongs to a table-cell quote": lambda v, p, m: v[0].update(quote="a 0.01", quote_column="k"),
        "merged_ids must be": lambda v, p, m: v[0].update(merged_ids="X001:kn.9"),
    }
    for expect, mutate in cases.items():
        values, papers, meta = _dataset()
        mutate(values, papers, meta)
        errs = _errors(values, papers, meta)
        assert any(expect in e for e in errs), (expect, errs)


def test_sync_refuses_bad_export_and_copies_nothing(tmp_path, capsys):
    values, papers, meta = _dataset()
    values[0]["quote"] = " ".join(["word"] * 26)
    src = _write(tmp_path / "src", values, papers, meta)
    dest = tmp_path / "dest"
    assert sync.main([str(src), "--dest", str(dest)]) == 1
    assert not dest.exists() or not any(dest.iterdir())
    assert "REFUSED" in capsys.readouterr().err


def test_sync_copies_good_export(tmp_path, capsys):
    src = _write(tmp_path / "src", *_dataset())
    dest = tmp_path / "dest"
    assert sync.main([str(src), "--dest", str(dest)]) == 0
    # no qa.json in the export: the copy carries the stub ("no QA summary for this snapshot")
    assert sorted(p.name for p in dest.iterdir()) == sorted((*sync.FILES, "qa.json"))
    stub = json.loads((dest / "qa.json").read_text(encoding="utf-8"))
    assert sync.is_qa_stub(stub) and stub["categories"] is None and stub["snapshot"] == _dataset()[2]["generated_at"]
    out = capsys.readouterr().out
    assert "1 papers" in out and "2 values (1 disputed" in out and "a stub is written" in out
    assert sync.main([str(src), "--dest", str(tmp_path / "d2"), "--check"]) == 0
    assert not (tmp_path / "d2").exists()


def test_sync_refuses_missing_or_broken_files(tmp_path):
    src = _write(tmp_path / "src", *_dataset())
    (src / "papers.json").write_text("{not json", encoding="utf-8")
    assert sync.main([str(src), "--dest", str(tmp_path / "dest")]) == 1
    (src / "papers.json").unlink()
    assert sync.main([str(src), "--dest", str(tmp_path / "dest")]) == 1
    assert not (tmp_path / "dest").exists()


# ---------- optional data: qa.json, papers.authors, meta.columns, meta.condition_fields ----------

def test_validator_accepts_the_optional_keys_and_works_without_them():
    values, papers, meta = _dataset()
    assert _errors(values, papers, meta) == []                         # none of them present
    papers[0]["authors"] = ["Iniesta J", "González-García J", "Expósito E"] + [f"Author{i} A" for i in range(40)]
    meta["columns"] = {k: f"What the {k} column shows." for k in sync.META_COLUMNS}
    meta["condition_fields"] = {k: {"unit": None, "description": f"the {k} of the run"}
                                for k in sync.META_CONDITION_FIELDS}
    meta["condition_fields"]["j_mA_cm2"]["unit"] = "mA cm-2"
    assert sync.validate(values, papers, meta, _qa())[0] == []
    papers[0]["authors"] = []
    assert _errors(values, papers, meta) == []


@pytest.mark.parametrize("bad, expect", [
    ("x", "authors must be a list of strings"),
    ([1, 2], "authors must be a list of strings"),
    ([" ".join(["w"] * 9)], "not a short name"),
    (["A"] * 101, "max 100"),
    ([" ".join(["w"] * 7)], "not a short name"),
    (["x" * 61], "not a short name"),
    ([" ".join(["Name"] * 6)] * 51, "words in all (max 300)"),
    ([""], "empty name"),
])
def test_validator_rejects_bad_authors(bad, expect):
    values, papers, meta = _dataset()
    papers[0]["authors"] = bad
    assert any(expect in e for e in _errors(values, papers, meta)), expect


def test_validator_checks_column_and_condition_descriptions():
    cases = {
        "columns must map": lambda m: m.update(columns=["paper"]),
        "columns.doi_text is not one of": lambda m: m.update(columns={"doi_text": "x"}),
        "string of 26 words": lambda m: m.update(columns={"quote": " ".join(["w"] * 26)}),
        "condition_fields must map": lambda m: m.update(condition_fields={"pH": "acidity"}),
        "condition_fields.ctx is not one of": lambda m: m.update(condition_fields={"ctx": {"description": "x"}}),
        "condition_fields.pH": lambda m: m.update(condition_fields={"pH": {"unit": "mg/", "description": "x"}}),
    }
    for expect, mutate in cases.items():
        values, papers, meta = _dataset()
        mutate(meta)
        errs = _errors(values, papers, meta)
        assert any(expect in e for e in errs), (expect, errs)


def test_qa_json_is_validated():
    values, papers, meta = _dataset()
    assert sync.validate(values, papers, meta, _qa())[0] == []
    assert any("qa.json: must be an object" in e for e in sync.validate(values, papers, meta, ["x"])[0])
    cases = {
        "missing key 'categories'": lambda q: q.pop("categories"),
        "not in the data contract": lambda q: q["categories"][0].update(examples=["a quote"]),
        "count must be a non-negative integer": lambda q: q["categories"][0].update(count=-1),
        "label must be a non-empty string": lambda q: q["categories"][1].update(label=""),
        "key must be a short snake_case name": lambda q: q["categories"][1].update(key="No Page"),
        "repeats": lambda q: q["categories"][2].update(key="no_page"),
        "report must be a path on this site": lambda q: q.update(report="https://evil.example/r.md"),
        "string of 26 words": lambda q: q["categories"][0].update(label=" ".join(["w"] * 26)),
        "is not allowed": lambda q: q.update(page_text="short"),
    }
    for expect, mutate in cases.items():
        qa = _qa()
        mutate(qa)
        errs = sync.validate(values, papers, meta, qa)[0]
        assert any(expect in e for e in errs), (expect, errs)
    for report in ("//evil.example/x", "/site/../../etc", "javascript:alert(1)"):
        qa = _qa()
        qa["report"] = report
        assert any("report must be a path" in e for e in sync.validate(values, papers, meta, qa)[0]), report


def test_sync_copies_qa_json_when_present_and_validates_it(tmp_path, capsys):
    src = _write(tmp_path / "src", *_dataset(), qa=_qa())
    dest = tmp_path / "dest"
    assert sync.main([str(src), "--dest", str(dest)]) == 0
    assert sorted(p.name for p in dest.iterdir()) == sorted((*sync.FILES, "qa.json"))
    assert (dest / "qa.json").read_bytes() == (src / "qa.json").read_bytes()
    assert "duplicates 12" in capsys.readouterr().out
    bad = _qa()
    bad["categories"][0]["count"] = "12"
    src2 = _write(tmp_path / "src2", *_dataset(), qa=bad)
    assert sync.main([str(src2), "--dest", str(tmp_path / "dest2")]) == 1
    assert not (tmp_path / "dest2").exists()
    errors, _w, _d = sync.validate_dir(src2)
    assert any("count must be a non-negative integer" in e for e in errors)


def test_sync_accepts_the_engines_qa_json_with_its_snapshot():
    """The engine's qa.json (eval/export/qa_report.py) carries "snapshot": meta.generated_at of its export."""
    values, papers, meta = _dataset()
    qa = _qa()
    qa["snapshot"] = meta["generated_at"]
    assert sync.validate(values, papers, meta, qa)[0] == []
    qa["snapshot"] = "2026-11-01T00:00:00Z"                              # a summary of another export
    assert any("describes another export" in e for e in sync.validate(values, papers, meta, qa)[0])
    qa["snapshot"] = 5
    assert any("snapshot must be a string" in e for e in sync.validate(values, papers, meta, qa)[0])
    qa = _qa()
    qa.update(n_values=meta["n_values"] + 1)
    assert any("n_values" in e and "another export" in e for e in sync.validate(values, papers, meta, qa)[0])


def test_sync_replaces_an_old_qa_json_when_the_export_has_none(tmp_path, capsys):
    dest = tmp_path / "dest"
    assert sync.main([str(_write(tmp_path / "src1", *_dataset(), qa=_qa())), "--dest", str(dest)]) == 0
    assert not sync.is_qa_stub(json.loads((dest / "qa.json").read_text(encoding="utf-8")))
    values, papers, meta = _dataset()
    meta["generated_at"] = "2026-12-09T00:00:00Z"
    assert sync.main([str(_write(tmp_path / "src2", values, papers, meta)), "--dest", str(dest)]) == 0
    qa = json.loads((dest / "qa.json").read_text(encoding="utf-8"))
    assert sync.is_qa_stub(qa) and qa["snapshot"] == "2026-12-09T00:00:00Z"   # never the old counts
    assert sync.check_qa(qa, meta) == []
    errors, _w, _d = sync.validate_dir(dest)
    assert errors == []


def test_qa_json_with_an_unhashable_key_is_refused_not_a_crash():
    values, papers, meta = _dataset()
    for bad in (["x"], {"a": 1}):
        qa = _qa()
        qa["categories"][0]["key"] = bad
        errs = sync.validate(values, papers, meta, qa)[0]
        assert any("key must be a short snake_case name" in e for e in errs), errs


def test_descriptions_shown_on_the_pages_carry_no_vault_remarks():
    values, papers, meta = _dataset()
    meta["columns"] = {"anode": "Anode material from the closed ontology vocabulary."}   # fine: the vocabulary
    errors, warnings = sync.validate(values, papers, meta)
    assert errors == [] and warnings == []
    meta["columns"]["pollutant"] = "Target pollutant (pollutants.yaml canonical name)."
    errors, warnings = sync.validate(values, papers, meta)
    assert errors == [] and any("internal file 'pollutants.yaml'" in w for w in warnings)
    meta["condition_fields"] = {"pH": {"unit": None, "description": "pH; see Limitations"}}
    assert any("condition_fields.pH.description: vault-internal remark" in e
               for e in sync.validate(values, papers, meta)[0])
    qa = _qa()
    qa["categories"][0]["label"] = "Duplicates, see Notes on structure"
    assert any("qa.json: categories[0].label: vault-internal remark" in e
               for e in sync.validate(*_dataset(), qa)[0])


def test_sync_default_destination_is_dataset():
    assert sync.DEST == REPO / "dataset"


# ---------- the pages and scripts ----------

def _scripts(html: str) -> list[str]:
    out = []
    for attrs, body in re.findall(r"<script\b([^>]*)>(.*?)</script>", html, flags=re.S | re.I):
        src = re.search(r'src="([^"]+)"', attrs)
        assert src and not body.strip(), "inline script"
        out.append(src.group(1))
    return out


def _check_csp_and_local_files(page: str, html: str) -> None:
    csp = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)"', html)
    assert csp, f"{page}: no CSP meta"
    policy = csp.group(1)
    for directive in CSP_DIRECTIVES:
        assert directive in policy, f"{page}: CSP lacks {directive}"
    assert "unsafe-inline" not in policy and "unsafe-eval" not in policy
    assert html.index("Content-Security-Policy") < html.index("<script"), f"{page}: CSP must come before scripts"
    for src in _scripts(html):
        assert src.startswith("/assets/") and not src.startswith("//"), f"{page}: script {src} not in /assets/"
        assert (REPO / src.lstrip("/")).is_file(), f"{page}: missing {src}"
    assert not re.search(r"\son[a-z]+\s*=", html, flags=re.I), f"{page}: inline event handler"
    assert not re.search(r"\sstyle\s*=", html, flags=re.I), f"{page}: inline style attribute (blocked by the CSP)"
    assert "<style" not in html.lower(), f"{page}: inline <style> (blocked by the CSP)"
    for link in re.findall(r'<link\b[^>]*href="([^"]+)"', html):
        assert link.startswith(("/assets/", "https://fonts.googleapis.com", "data:image/svg+xml")), link
        if link.startswith("/assets/"):
            assert (REPO / link.lstrip("/")).is_file(), f"{page}: missing {link}"
    assert '<meta name="referrer" content="strict-origin-when-cross-origin">' in html, page


@pytest.mark.parametrize("page", PAGES)
def test_page_exists_with_csp_local_scripts_and_nav(page):
    html = _html(page)
    _check_csp_and_local_files(page, html)
    assert _scripts(html), f"{page}: no scripts"
    header = re.search(r'<header class="top">(.*?)</header>', html, flags=re.S).group(1)
    for href in ('href="/"', 'href="/browse/"', 'href="/papers/"', 'href="/methods/"'):
        assert href in header, f"{page}: nav link {href} missing"
    footer = re.search(r'<footer class="site">(.*?)</footer>', html, flags=re.S).group(1)
    for href in ('href="https://kb.cat-lab.ai/">Owner sign-in', 'href="https://github.com/arkenduroy/cat-lab.ai">'
                 'Site source', 'href="/browse/"', 'href="/papers/"', 'href="/methods/"'):
        assert href in footer, f"{page}: footer link {href} missing"


@pytest.mark.parametrize("page", PAGES)
def test_pages_never_link_the_old_addresses(page):
    html = _html(page)
    for href in re.findall(r'(?:href|action|src)="([^"]+)"', html):
        if href.startswith(("https://", "data:", "#")):
            continue
        assert not href.startswith(("site/", "/site/", "../", "data/")) or href.startswith("/site/qa/"), (page, href)
        assert not href.endswith(".html"), (page, href)
    for name in ("core.js", "ui.js", "browser.js", "paper.js", "papers.js", "methods.js", "home.js"):
        src = (ASSETS_DIR / name).read_text(encoding="utf-8")
        assert not re.search(r"['\"](?:\.\./|site/|data/|paper\.html|papers\.html|methods\.html)", src), name


@pytest.mark.parametrize("page, target", sorted(REDIRECTS.items()))
def test_old_pages_redirect_keeping_query_and_hash(page, target):
    html = _html(page)
    _check_csp_and_local_files(page, html)
    assert '<meta name="robots" content="noindex, nofollow">' in html
    assert f'<meta name="catlab-redirect" content="{target}">' in html
    assert re.search(r'<noscript><meta http-equiv="refresh" content="0; url=' + re.escape(target) + r'"></noscript>',
                     html), "no-JS fallback to the bare target"
    assert _scripts(html) == ["/assets/redirect.js"]
    assert html.index('name="catlab-redirect"') < html.index("/assets/redirect.js")
    assert f'<a id="redirect-link" href="{target}">' in html, "visible link"
    js = (ASSETS_DIR / "redirect.js").read_text(encoding="utf-8")
    assert "location.replace(target + window.location.search + window.location.hash)" in js


def test_assets_exist_and_never_parse_html():
    banned = re.compile(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function|"
                        r"setTimeout\(\s*['\"]|createContextualFragment|DOMParser")
    for name in ASSETS:
        path = ASSETS_DIR / name
        assert path.is_file(), name
        if name.endswith(".js"):
            src = path.read_text(encoding="utf-8")
            hits = banned.findall(src)
            assert not hits, f"{name}: {hits}"
            assert not re.search(r"https?://(?!doi\.org/|kb\.cat-lab\.ai/|localhost)", src), f"{name}: remote URL"


def test_home_has_the_purpose_counts_search_and_entry_points():
    html = _html(HOME)
    h1 = re.search(r"<h1[^>]*>(.*?)</h1>", html, flags=re.S).group(1)
    assert _text(h1).strip() == ("A citation-backed dataset of •OH generation and electro-oxidation of organic "
                                 "pollutants.")
    for key in ("papers", "values", "fields", "disputed"):
        assert f'data-count="{key}"' in html, key
    assert ">values under review<" in html
    form = re.search(r"<form\b([^>]*)>(.*?)</form>", html, flags=re.S)
    assert 'action="browse/"' in form.group(1) and 'method="get"' in form.group(1)
    assert re.search(r'<input id="home-q" name="q" type="search"', form.group(2))
    entries = re.search(r'<nav class="entries"[^>]*>(.*?)</nav>', html, flags=re.S).group(1)
    for href, label in (("browse/", "Browse values"), ("papers/", "Papers"), ("methods/", "Methods")):
        assert re.search(rf'<a href="{href}">{label}\b', entries), label
    js = (ASSETS_DIR / "home.js").read_text(encoding="utf-8")
    assert "fetch('/dataset/meta.json'" in js
    for key in ("meta.n_papers", "meta.n_values", "Object.keys(vpf).length", "meta.n_disputed"):
        assert key in js, key
    assert "Values carry a verbatim quote of at most 25 words where the number could be located" in html
    assert (REPO / "CNAME").read_text().strip() == "cat-lab.ai" and (REPO / ".nojekyll").exists()


def test_methods_page_states_the_status_and_the_serving_rule():
    html = _html(METHODS)
    text = _text(html)
    for phrase in ("not yet fully hand-validated", "Qwen3.5-397B", "at most 25 words", "never silently corrected",
                   "Never full text", "arbiters", "reference extractions",
                   "40 sampled disagreements is pending", "gold set is in progress",
                   "October 2026 cross-check and arbitration run", "before the flags were queued",
                   "at least 25 words apart", "at most 75 quoted words per page"):
        assert phrase.lower() in text.lower(), phrase
    assert "138 production notes" not in text                      # bound to meta.n_papers instead
    assert '<span data-meta="n_papers">…</span> production notes' in html
    for key in ("n_values_with_quote", "n_quote_withheld", "n_quote_not_located", "n_quote_no_text"):
        assert f'data-meta="{key}"' in html, key
    prose = re.search(r'<h2>Scope</h2>(.*)<section class="panel known"', html, flags=re.S).group(1)
    words = len(re.sub(r"<[^>]+>", " ", prose).split())
    assert 300 <= words <= 850, words


def test_methods_page_has_known_issues_from_qa_json():
    html = _html(METHODS)
    section = re.search(r'<section class="panel known" id="known-issues"[^>]*>(.*?)</section>', html, flags=re.S)
    assert section and "<h2" in section.group(1) and "Known issues" in section.group(1)
    assert 'id="qa-list"' in section.group(1)
    assert "The QA report is not available for this snapshot." in section.group(1)
    js = (ASSETS_DIR / "methods.js").read_text(encoding="utf-8")
    assert "getJson('/dataset/qa.json')" in js and "'/site/qa/REPORT.md'" in js


def test_pages_never_show_the_run_label_as_an_electrode():
    for name in ("ui.js", "browser.js", "paper.js", "papers.js"):
        src = (ASSETS_DIR / name).read_text(encoding="utf-8")
        assert not re.search(r"\.(anode_label|run_label)\b", src), f"{name}: read the run label through C.runLabel"
        assert "'electrode'" not in src, name
    ui = (ASSETS_DIR / "ui.js").read_text(encoding="utf-8")
    assert "row('run', C.runLabel(v))" in ui


def test_browser_page_has_the_mixed_units_hint():
    html = _html(BROWSE)
    assert re.search(r'<p class="hint small" id="sort-hint" role="note" hidden>Values of different fields and units '
                     r"are mixed — pick a field\s+to compare like with like\.</p>", html)


PUBLIC_PAGES = list(PAGES) + sorted(REDIRECTS)


@pytest.mark.parametrize("page", PUBLIC_PAGES)
def test_every_public_page_is_noindex_and_free_of_trackers(page):
    html = _html(page)
    assert '<meta name="robots" content="noindex, nofollow">' in html
    lowered = html.lower()
    for tracker in ("googletagmanager", "google-analytics", "gtag(", "plausible", "matomo", "hotjar",
                    'type="email"', 'type="password"', "sign up", "sign-up", "subscribe", "newsletter"):
        assert tracker not in lowered, (page, tracker)
    assert not re.search(r'<script[^>]+src="https?://', html), page
    # Filter forms submit nowhere; the home search is a plain GET into the browser on this site.
    for action in re.findall(r'<form[^>]+action="([^"]*)"', html):
        assert page == HOME and action == "browse/", (page, action)
    assert not re.search(r'<form[^>]+method="post"', html, flags=re.I), page


def test_robots_txt_disallows_everything():
    assert (REPO / "robots.txt").read_text(encoding="utf-8").split() == ["User-agent:", "*", "Disallow:", "/"]


def test_methods_states_the_trust_level():
    text = _text(_html(METHODS))
    for phrase in ("reference extractions", "cross-checked by a second model and arbitrated",
                   "not yet fully hand-validated", "Every value links to its paper's DOI",
                   "quotes are limited to 25 words"):
        assert phrase in text, phrase


def test_readme_documents_the_new_paths():
    readme = (REPO / "README.md").read_text(encoding="utf-8")
    for needle in ("python tools/sync_site_data.py", "dataset/", "/browse/", "/paper/?doi=", "/papers/", "/methods/",
                   "python3 -m http.server"):
        assert needle in readme, needle
    assert "site/data" not in readme.replace("catlab-kb-engine/site/data", "")   # the engine's export dir is fine


def test_browser_shell_renders_before_the_data_and_offers_the_csv():
    html = _html(BROWSE)
    assert re.search(r'<button class="btn csv" id="csv" type="button" disabled[^>]*>Download CSV</button>', html)
    assert '<div id="table" class="loading"' in html                      # height held while values.json loads
    for ctl in ("f-anode", "f-pollutant", "f-field", "f-q", "f-prov", "f-disputed", "f-adjacent", "f-reset"):
        assert re.search(rf'id="{ctl}"[^>]*\sdisabled', html), ctl        # enabled once the data is in
    js = (ASSETS_DIR / "browser.js").read_text(encoding="utf-8")
    assert "var SEARCH_DELAY = 250;" in js
    assert "C.toCsv(filtered.map" in js and "U.downloadText(" in js and "C.csvFilename(state" in js
    # the shell (table head, pager) is built before loadData() resolves
    assert js.index("table = new U.ValueTable(") < js.index("U.loadData().then(")
    css = (ASSETS_DIR / "style.css").read_text(encoding="utf-8")
    assert "#table.loading{min-height:" in css and "#table.loading thead{visibility:hidden}" in css
    ui = (ASSETS_DIR / "ui.js").read_text(encoding="utf-8")
    assert "URL.createObjectURL(blob)" in ui and "setAttribute('download', filename)" in ui
    assert "'aria-describedby': id" in ui and "role: 'tooltip'" in ui           # header explanations are accessible


def test_paper_page_groups_values_by_field_and_shows_authors():
    js = (ASSETS_DIR / "paper.js").read_text(encoding="utf-8")
    assert "C.groupByField(values, meta)" in js and "C.authorsText(paper)" in js
    assert "C.findPaper(data.papers, window.location.search)" in js          # ?doi= or ?id=
    assert "No numeric values were extracted from this paper" in js
    for col in ("'value'", "'run'", "'page'", "'figtable'", "'prov'", "'quantity'"):
        assert col in js, col
    assert "disputeNotes: true" in js
    ui = (ASSETS_DIR / "ui.js").read_text(encoding="utf-8")
    assert "C.quotePageLabel(v)" in ui and "'quote ' + qp" in ui               # quote from another page


def test_papers_index_sorts_and_filters_in_the_url():
    html = _html(PAPERS)
    assert '<select id="p-anode" name="anode">' in html
    for ctl in ('id="p-q"', 'id="p-type"', 'id="p-adjacent"', 'id="p-values"'):
        assert ctl in html, ctl
    js = (ASSETS_DIR / "papers.js").read_text(encoding="utf-8")
    for sort in ("['paper', 'year']", "['title']", "['journal']", "['anode']", "['values']", "['disputed']"):
        assert f"sort: {sort}" in js, sort
    assert "C.encodePaperState(state)" in js and "C.decodePaperState(window.location.search)" in js
    assert "C.paperHref(p)" in js and "U.doiLink(p.doi)" in js


def test_pages_defer_their_scripts_and_tooltips_stay_inside_the_viewport():
    for page in PAGES:
        tags = re.findall(r"<script\b[^>]*>", _html(page))
        assert tags and all(re.search(r"\sdefer\b", t) for t in tags), page   # never render-blocking
    ui = (ASSETS_DIR / "ui.js").read_text(encoding="utf-8")
    assert "C.placeTip(" in ui and "document.addEventListener('keydown', onKey, true)" in ui   # Escape from anywhere
    assert "tip.addEventListener('mouseenter'" in ui                                         # hoverable (WCAG 1.4.13)
    css = (ASSETS_DIR / "style.css").read_text(encoding="utf-8")
    assert ".tip-pop{position:fixed;" in css and ".tip-pop.right" not in css
    assert "min-width:24px;min-height:24px" in css                                          # 24 px targets
    assert ".group .loc-narrow{display:block}" in css                                       # paper rows on a phone
    html = _html(BROWSE)
    assert '<div class="legend" role="group" aria-label="Badge legend">' in html
