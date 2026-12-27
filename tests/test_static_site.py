"""The static site (/, /browse/, /papers/, /paper/, /figure/, /methods/, assets/, dataset/; /site/* redirects): data
contract and serving rule (digitised values, figures.json and series/ included), local-only scripts, CSP, no HTML
injection, no page image in git or in the deploy."""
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
FIGURE = "figure/index.html"
PAGES = (HOME, BROWSE, PAPER, PAPERS, METHODS, FIGURE)
# The first site version's pages, now redirects that keep the query string and hash.
REDIRECTS = {"site/index.html": "/browse/", "site/paper.html": "/paper/", "site/papers.html": "/papers/",
             "site/methods.html": "/methods/"}
ASSETS = ("core.js", "ui.js", "browser.js", "paper.js", "papers.js", "methods.js", "home.js", "redirect.js",
          "figure.js", "style.css")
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
        "provenance 'guessed' not one of": lambda v, p, m: v[0].update(provenance="guessed"),
        "provenance 'digitized' needs a 'digitised' object": lambda v, p, m: v[0].update(provenance="digitized"),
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
    papers[0]["authors"] = (["Iniesta J", "González-García J", "Expósito E", "Kötz R"]
                            + [f"Author{i} A" for i in range(40)])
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
    (["K\ufffdtz R", "Stucki S"], "U+FFFD"),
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


# ---------- digitised values, figures.json and series/ ----------

CSV_HEAD = "doc_id,page,figure,panel,series,x,y,units,method,residual,review_flag,x_read,y_read"


def _digitised_value(**kw):
    """A well-formed digitised value: read off Fig. 10 of X001, no quote, approved by the owner at the first pass."""
    v = _value(
        id="X001:digitised.fig10.run.c7", anode="PbO2", field="k_obs_min-1", value=59.32, value_text="59.32",
        unit="mg", page=5, page_label=None, figure="Fig. 10", quote=None, quote_status="figure",
        provenance="digitized", conditions={"cid": "c7", "ctx": "Fig. 10, series 'PbO2', last point"},
        digitised={"figure_id": "X001_fig10", "panel": "", "series": "PbO2",
                   "where": "Fig. 10, series 'PbO2', last point (Charge = 12.57 Ah)", "method": "raster",
                   "residual": 0.0044, "plotted": 59.32414247628439, "derivation": None, "estimate": None,
                   "printed": None, "status": "approved", "pass": "first", "note": None})
    v.update(kw)
    return v


def _figure(**kw):
    f = {
        "id": "X001_fig10", "doc_id": "X001", "figure": "Fig. 10", "page": 5, "source": "scanned",
        "status": "succeeded", "points": 4, "accepted": 2, "flagged": 1, "reading_only": 1, "reason": None,
        "panels": [{
            "panel": "", "kind": "line",
            "x": {"title": "Charge", "unit": "Ah", "scale": "linear", "range": [0, 15], "how": "tick marks"},
            "y": {"title": "TOC", "unit": "mg", "scale": "linear", "range": [0, 120], "how": "tick marks"},
            "y2": None,
            "series": [
                {"label": "SnO2", "axis": "y", "method": "raster",
                 "points": [[0.08, 110.1, 0.0054, 0], [3.59, 13.8, 0.031, 1]]},
                {"label": "PbO2", "axis": "y", "method": "raster",
                 "points": [[0.06, 117.6, 0.0046, 0], [12.57, 59.3, None, 2]]},
            ],
        }],
        "proposals": [{
            "id": "X001:digitised.fig10.run.c7", "what": "end of the PbO2 curve", "value": 59.32, "unit": "mg",
            "field": "other", "quantity": "TOC at Charge = 12.57 Ah",
            "where": "Fig. 10, series 'PbO2', last point (Charge = 12.57 Ah)", "method": "raster",
            "status": "accepted", "reasons": [], "estimate": None, "printed": None, "derivation": None,
        }, {
            "id": None, "what": "end of the SnO2 curve", "value": 13.8, "unit": "mg", "field": "other",
            "quantity": None, "where": None, "method": "raster", "status": "review",
            "reasons": ["reading and measurement differ by 3.1 % of the axis range: read (3.6, 14), measured (3.59, "
                        "13.8) — the reader's own position agrees with the measurement: the value read is the odd one"],
            "estimate": 14, "printed": None, "derivation": None,
        }],
        "csv": "series/X001_fig10.csv",
    }
    f.update(kw)
    return f


def _series_csv(doc="X001"):
    rows = [CSV_HEAD,
            f"{doc},5,fig10,,SnO2,0.08,110.1,x: Ah; y: mg,raster,0.0054,,0,110",
            f"{doc},5,fig10,,SnO2,3.59,13.8,x: Ah; y: mg,raster,0.031,reading and measurement differ,3.6,14"]
    return ("\n".join(rows) + "\n").encode("utf-8")


def _digitised_dataset():
    """(values, papers, meta, figures, series): the plain export plus one digitised value and its figure."""
    values, papers, meta = _dataset()
    values.append(_digitised_value())
    papers[0]["n_values"] = 3
    meta.update(n_values=3, n_values_digitised=1, n_figures_digitised=1)
    figures = {"generated_at": meta["generated_at"], "figures": [_figure()]}
    return values, papers, meta, figures, {"X001_fig10.csv": _series_csv()}


def _dig_errors(values, papers, meta, figures, series):
    return sync.validate(values, papers, meta, None, figures, series)[0]


def _write_digitised(dirpath: Path, values, papers, meta, figures, series) -> Path:
    _write(dirpath, values, papers, meta)
    if figures is not None:
        (dirpath / "figures.json").write_text(json.dumps(figures, ensure_ascii=False), encoding="utf-8")
    if series:
        (dirpath / "series").mkdir()
        for name, raw in series.items():
            (dirpath / "series" / name).write_bytes(raw)
    return dirpath


def test_validator_accepts_a_well_formed_digitised_value_with_its_figure():
    assert sync.validate(*_digitised_dataset()[:3], None, *_digitised_dataset()[3:]) == ([], [])
    values, papers, meta, figures, series = _digitised_dataset()
    assert _dig_errors(values, papers, meta, figures, None) == []      # the caller did not read series/


def test_provenance_is_reported_cited_or_digitized_with_its_object():
    values, papers, meta = _dataset()
    values[0]["provenance"] = "guessed"                                # an unknown word
    assert any("provenance 'guessed' not one of" in e for e in _errors(values, papers, meta))
    values, papers, meta = _dataset()
    values[0]["provenance"] = "digitised"                              # the label is not the data token
    assert any("provenance 'digitised' not one of" in e for e in _errors(values, papers, meta))
    values, papers, meta = _dataset()
    values[0]["provenance"] = "digitized"                              # the token without its object
    errs = _errors(values, papers, meta)
    assert any("needs a 'digitised' object" in e for e in errs), errs
    values, papers, meta, figures, series = _digitised_dataset()
    values[0]["digitised"] = dict(values[2]["digitised"])              # the object on a reported value
    errs = _dig_errors(values, papers, meta, figures, series)
    assert any("belongs to a value of provenance 'digitized' only" in e for e in errs), errs
    values[0]["digitised"] = None                                      # the key alone is refused too
    assert any("belongs to a value of provenance 'digitized' only" in e
               for e in _dig_errors(values, papers, meta, figures, series))


def test_a_digitised_value_has_no_quote_a_figure_a_page_and_no_flag_on_the_number():
    cases = {
        "a digitised value has no quote": lambda v: v.update(quote="k reached 0.01 min-1", quote_status=None),
        "needs quote_status 'figure'": lambda v: v.update(quote_status="withheld"),
        "needs quote_status 'figure' ": lambda v: v.pop("quote_status"),
        "needs its figure": lambda v: v.update(figure=None),
        "needs its figure ": lambda v: v.update(figure="  "),
        "needs the page of its figure": lambda v: v.update(page=None),
        "never one on the number": lambda v: v.update(disputed=True, dispute={
            "class": "UNRESOLVED", "note": "arbiters split", "item": "ARB9", "scope": "value"}),
        "digitised: missing key 'where'": lambda v: v["digitised"].pop("where"),
        "digitised.where must say where": lambda v: v["digitised"].update(where=""),
        "digitised.method 'ocr' not one of": lambda v: v["digitised"].update(method="ocr"),
        "digitised.status 'accepted' not one of ['approved', 'under review']":
            lambda v: v["digitised"].update(status="accepted"),
        "digitised.status None not one of": lambda v: v["digitised"].update(status=None),
        "digitised: missing key 'status'": lambda v: v["digitised"].pop("status"),
        "digitised.pass 'second' not one of ['first', 'second-pass']":
            lambda v: v["digitised"].update({"pass": "second"}),
        "digitised.pass None not one of": lambda v: v["digitised"].update({"pass": None}),
        "digitised: missing key 'pass'": lambda v: v["digitised"].pop("pass"),
        "digitised: missing key 'note'": lambda v: v["digitised"].pop("note"),
        "digitised.note must be a string or null": lambda v: v["digitised"].update(note=["exceeds 100%"]),
        "digitised.note: string of 26 words": lambda v: v["digitised"].update(note=" ".join(["w"] * 26)),
        "digitised.note: '.png' looks like a path or link to an image":
            lambda v: v["digitised"].update(note="see page.png"),
        "digitised.residual must be a finite number or null": lambda v: v["digitised"].update(residual="0.4 %"),
        "digitised.plotted must be a finite number or null": lambda v: v["digitised"].update(plotted=float("nan")),
        "digitised.derivation must be a string or null": lambda v: v["digitised"].update(derivation=3),
        "is not in the data contract": lambda v: v["digitised"].update(snap="whole"),
        "is not a figure id": lambda v: v["digitised"].update(figure_id="../figures"),
        "looks like a path or link to an image": lambda v: v["digitised"].update(where="see snaps/X001/whole.png"),
        "string of 26 words": lambda v: v["digitised"].update(where=" ".join(["w"] * 26)),
        "is not a figure of figures.json": lambda v: v["digitised"].update(figure_id="X001_fig11"),
    }
    for expect, mutate in cases.items():
        values, papers, meta, figures, series = _digitised_dataset()
        mutate(values[2])
        errs = _dig_errors(values, papers, meta, figures, series)
        assert any(expect.strip() in e for e in errs), (expect, errs)
    # where a value stands with the owner: approved or under review, at the first pass or the second, with a short note
    for status, which, note, method, residual in (
            ("approved", "first", None, "raster", 0.0044),
            ("under review", "first", "exceeds 100% within digitising error", "vector", 0.0016),
            ("approved", "second-pass", None, "raster", 0.035),
            ("approved", "second-pass", None, "reading", None)):        # the reader's value: no measurement
        values, papers, meta, figures, series = _digitised_dataset()
        values[2]["digitised"].update({"status": status, "pass": which, "note": note, "method": method,
                                       "residual": residual})
        assert _dig_errors(values, papers, meta, figures, series) == [], (status, which)
    # a flag on the setup of the value's run is served with the digitised value, as with the run's other values
    values, papers, meta, figures, series = _digitised_dataset()
    values[2].update(disputed=True, dispute={"class": "UNRESOLVED", "note": "Setup under review (c1 pH).",
                                             "item": "ARB9", "scope": "condition"})
    assert not any("flag on its run's setup" in e for e in _dig_errors(values, papers, meta, figures, series))
    # quote_status "figure" says "read off a figure": never on a reported or cited value
    values, papers, meta, figures, series = _digitised_dataset()
    values[1]["quote_status"] = "figure"
    assert any("quote_status 'figure' is only for a digitised value" in e
               for e in _dig_errors(values, papers, meta, figures, series))


def test_digitised_values_come_with_figures_json_and_today_s_exports_have_neither():
    assert _errors(*_dataset()) == []                                   # no figures.json, no digitised value
    values, papers, meta, figures, series = _digitised_dataset()
    errs = sync.validate(values, papers, meta)[0]                       # the values without their figures
    assert any("digitised value(s)" in e and "no figures.json" in e for e in errs), errs
    assert any("n_figures_digitised 1 but the export has no figures.json" in e for e in errs), errs
    values, papers, meta = _dataset()
    assert any("series/: 1 file(s) but the export has no figures.json" in e
               for e in sync.validate(values, papers, meta, None, None, {"X001_fig10.csv": _series_csv()})[0])
    values, papers, meta, figures, series = _digitised_dataset()
    meta["n_values_digitised"] = 5
    assert any("n_values_digitised 5 but values.json has 1" in e
               for e in _dig_errors(values, papers, meta, figures, series))
    values, papers, meta, figures, series = _digitised_dataset()
    meta["n_figures_digitised"] = "1"
    assert any("n_figures_digitised must be an integer" in e
               for e in _dig_errors(values, papers, meta, figures, series))
    # the count of flagged proposals the engine keeps out of every export file: an integer, never below 0
    values, papers, meta, figures, series = _digitised_dataset()
    meta["n_proposals_held"] = 88
    assert _dig_errors(values, papers, meta, figures, series) == []
    meta["n_proposals_held"] = 0
    assert _dig_errors(values, papers, meta, figures, series) == []
    for bad, message in ((-1, "n_proposals_held must not be negative"), ("88", "n_proposals_held must be an integer"),
                         (True, "n_proposals_held must be an integer"), (88.0, "n_proposals_held must be an integer"),
                         (None, "n_proposals_held must be an integer")):
        meta["n_proposals_held"] = bad
        assert any(message in e for e in _dig_errors(values, papers, meta, figures, series)), bad
    values, papers, meta, figures, series = _digitised_dataset()
    figures["figures"][0]["doc_id"] = "X002"
    papers.append(dict(papers[0], doc_id="X002", n_values=0, n_disputed=0, disputes=[]))
    meta["n_papers"] = 2
    series["X001_fig10.csv"] = _series_csv("X002")
    assert any("belongs to 'X002', not to the value's paper 'X001'" in e
               for e in _dig_errors(values, papers, meta, figures, series))


def test_figures_json_is_validated():
    values, papers, meta, _figures, series = _digitised_dataset()
    assert any("figures.json: must be an object" in e for e in _dig_errors(values, papers, meta, [], series))
    cases = {
        "missing key 'generated_at'": lambda F: F.pop("generated_at"),
        "figures must be a list": lambda F: F.update(figures={}),
        "key 'page_dump' is not in the data contract": lambda F: F.update(page_dump="x"),
        "duplicate figure id 'X001_fig10'": lambda F: F["figures"].append(_figure(proposals=[])),
        "id must be letters and digits": lambda F: F["figures"][0].update(id="X001/fig10"),
        "id must be letters and digits ": lambda F: F["figures"][0].update(id="x" * 65),
        "csv must be 'series/X001_fig10.csv'": lambda F: F["figures"][0].update(csv="series/other.csv"),
        "csv must be 'series/X001_fig10.csv' ": lambda F: F["figures"][0].update(csv="/tmp/X001_fig10.csv"),
        "doc_id 'NOPE' has no record in papers.json": lambda F: F["figures"][0].update(doc_id="NOPE"),
        "figure must be the figure's label": lambda F: F["figures"][0].update(figure=""),
        "page must be an integer or null": lambda F: F["figures"][0].update(page="5"),
        "source 'photo' not one of": lambda F: F["figures"][0].update(source="photo"),
        "status 'done' not one of": lambda F: F["figures"][0].update(status="done"),
        "accepted must be a non-negative integer": lambda F: F["figures"][0].update(accepted=-1),
        "reason must be a string or null": lambda F: F["figures"][0].update(reason=["x"]),
        "missing key 'proposals'": lambda F: F["figures"][0].pop("proposals"),
        "key 'box_px' is not in the data contract": lambda F: F["figures"][0]["panels"][0].update(box_px=[1, 2, 3, 4]),
        "missing key 'y2'": lambda F: F["figures"][0]["panels"][0].pop("y2"),
        "scale 'symlog' not one of": lambda F: F["figures"][0]["panels"][0]["x"].update(scale="symlog"),
        "range must be [number, number] or null": lambda F: F["figures"][0]["panels"][0]["y"].update(range=[0]),
        "the range of a log axis must be positive": lambda F: F["figures"][0]["panels"][0]["y"].update(
            scale="log", range=[0, 100]),
        "key 'ticks' is not in the data contract": lambda F: F["figures"][0]["panels"][0]["x"].update(ticks=[]),
        ".x.title: string of 26 words": lambda F: F["figures"][0]["panels"][0]["x"].update(title=" ".join(["w"] * 26)),
        "series[0].label: string of 26 words": lambda F: F["figures"][0]["panels"][0]["series"][0].update(
            label=" ".join(["w"] * 26)),
        "axis 'y2' but the panel has no y2 axis": lambda F: F["figures"][0]["panels"][0]["series"][0].update(axis="y2"),
        "axis 'x' not one of": lambda F: F["figures"][0]["panels"][0]["series"][0].update(axis="x"),
        "method 'guess' not one of": lambda F: F["figures"][0]["panels"][0]["series"][0].update(method="guess"),
        "key 'color' is not in the data contract": lambda F: F["figures"][0]["panels"][0]["series"][0].update(
            color="#000"),
        "must be [x, y, residual, code]": lambda F: F["figures"][0]["panels"][0]["series"][0]["points"].append([1, 2]),
        "code 3 not one of": lambda F: F["figures"][0]["panels"][0]["series"][0]["points"].append([1, 2, None, 3]),
        "y must be a finite number": lambda F: F["figures"][0]["panels"][0]["series"][0]["points"].append(
            [1, None, None, 0]),
        "x must be a number or a category string": lambda F: F["figures"][0]["panels"][0]["series"][0][
            "points"].append([None, 2, None, 0]),
        "but the x axis is not a category axis": lambda F: F["figures"][0]["panels"][0]["series"][0][
            "points"].append(["O pH 7.4", 2, None, 0]),
        "residual must be a finite number or null": lambda F: F["figures"][0]["panels"][0]["series"][0][
            "points"].append([1, 2, "1 %", 0]),
        "what must say what is proposed": lambda F: F["figures"][0]["proposals"][0].update(what=""),
        "proposals[0].what: string of 26 words": lambda F: F["figures"][0]["proposals"][0].update(
            what=" ".join(["w"] * 26)),
        "proposals[0].quantity: string of 26 words": lambda F: F["figures"][0]["proposals"][0].update(
            quantity=" ".join(["w"] * 26)),
        "proposals[0].where: string of 26 words": lambda F: F["figures"][0]["proposals"][0].update(
            where=" ".join(["w"] * 26)),
        "value must be a finite number or null": lambda F: F["figures"][0]["proposals"][0].update(value="59.32"),
        "reasons must be a list of strings": lambda F: F["figures"][0]["proposals"][0].update(reasons="none"),
        "status must be a short string": lambda F: F["figures"][0]["proposals"][0].update(status=""),
        "key 'measured' is not in the data contract": lambda F: F["figures"][0]["proposals"][0].update(measured=59.3),
        "is not a value of values.json": lambda F: F["figures"][0]["proposals"][0].update(id="X001:nope"),
        "is not a digitised value of this figure": lambda F: F["figures"][0]["proposals"][0].update(id="X001:kn.1"),
        "string of 401 characters (max 400)": lambda F: F["figures"][0].update(reason="x" * 401),
        "vault-internal remark": lambda F: F["figures"][0].update(reason="not plotted, see Limitations"),
    }
    for expect, mutate in cases.items():
        values, papers, meta, figures, series = _digitised_dataset()
        mutate(figures)
        errs = _dig_errors(values, papers, meta, figures, series)
        assert any(expect.strip() in e for e in errs), (expect, errs)
    # the digitiser's own sentences (reason, reasons, how, derivation) may run past 25 words, never past 400 characters
    values, papers, meta, figures, series = _digitised_dataset()
    figures["figures"][0]["reason"] = " ".join(["word"] * 60)
    figures["figures"][0]["proposals"][1]["derivation"] = " ".join(["w"] * 30)
    assert _dig_errors(values, papers, meta, figures, series) == []
    # a category axis names its points; a linear axis without a printed range is fine
    values, papers, meta, figures, series = _digitised_dataset()
    panel = figures["figures"][0]["panels"][0]
    panel["x"].update(scale="category", range=None)
    panel["series"][0]["points"] = [["O pH 7.4", 0.0078, 0.01, 0], [1.0, 0.04, None, 2]]
    panel["y"]["range"] = None
    assert _dig_errors(values, papers, meta, figures, series) == []


@pytest.mark.parametrize("key", ["pdf", "page_image", "page_text", "abstract", "snap_pdf", "chunks", "text", "html"])
def test_figures_json_refuses_keys_named_like_full_text_or_page_images(key):
    for where in ("figure", "panel", "axis", "series", "proposal"):
        values, papers, meta, figures, series = _digitised_dataset()
        fig = figures["figures"][0]
        target = {"figure": fig, "panel": fig["panels"][0], "axis": fig["panels"][0]["x"],
                  "series": fig["panels"][0]["series"][0], "proposal": fig["proposals"][0]}[where]
        target[key] = "short"
        errs = _dig_errors(values, papers, meta, figures, series)
        assert any(f"key {key!r} is not allowed" in e for e in errs), (where, key, errs)
        assert any("is not in the data contract" in e for e in errs), (where, key)


@pytest.mark.parametrize("text", [
    "whole.png", "snaps/B086_fig10/whole.grid.png", "/figure/snaps/B086_fig10/whole.png", "fig10.JPG", "plot.jpeg",
    "crop.webp", "anim.gif", "eval/digitize/raw/snaps/x", "paper.pdf", "B086.PDF, page 5", "scan.tiff",
    "data:image/png;base64,iVBORw0KGgo=", "https://example.org/fig10", "www.example.org/fig10", "file:///tmp/x",
])
def test_figures_json_refuses_anything_that_looks_like_an_image_a_pdf_or_a_link(text):
    spots = {
        "reason": lambda f: f.update(reason=text),
        "figure label": lambda f: f.update(figure=text),
        "axis how": lambda f: f["panels"][0]["x"].update(how=text),
        "series label": lambda f: f["panels"][0]["series"][0].update(label=text),
        "category": lambda f: (f["panels"][0]["x"].update(scale="category", range=None),
                               f["panels"][0]["series"][0]["points"].append([text, 1, None, 0])),
        "proposal where": lambda f: f["proposals"][0].update(where=text),
        "reasons": lambda f: f["proposals"][1]["reasons"].append(text),
    }
    for name, mutate in spots.items():
        values, papers, meta, figures, series = _digitised_dataset()
        mutate(figures["figures"][0])
        errs = _dig_errors(values, papers, meta, figures, series)
        assert any("looks like a path or link to an image or a PDF" in e or "is a link; figures.json carries none" in e
                   for e in errs), (name, text, errs)


def test_strings_about_figures_that_are_not_image_paths_pass():
    for text in ("Fig. 10, series 'PbO2', last point (Charge = 12.57 Ah)", "ratio 1:2 // not a link", "pngs",
                 "pH 7.4 e.g. in 0.5 M Na2SO4", "snapshot of the run", "c(H2O2) / mmol dm-3"):
        values, papers, meta, figures, series = _digitised_dataset()
        figures["figures"][0]["proposals"][0]["where"] = text
        figures["figures"][0]["panels"][0]["series"][0]["label"] = text
        assert _dig_errors(values, papers, meta, figures, series) == [], text


def test_series_csv_files_are_validated():
    def errs_for(series):
        values, papers, meta, figures, _series = _digitised_dataset()
        return _dig_errors(values, papers, meta, figures, series)

    good = _series_csv()
    assert errs_for({"X001_fig10.csv": good}) == []
    assert errs_for({"X001_fig10.csv": b"\xef\xbb\xbf" + good}) == []                 # a byte-order mark is fine
    assert any("series/X001_fig10.csv: missing" in e for e in errs_for({}))
    extra = errs_for({"X001_fig10.csv": good, "X001_fig11.csv": good})
    assert any("series/X001_fig11.csv: no figure of figures.json names this file" in e for e in extra), extra
    for name in ("whole.png", "X001_fig10.png", ".DS_Store", "notes.txt"):
        assert any(f"series/{name}: no figure of figures.json names this file" in e
                   for e in errs_for({"X001_fig10.csv": good, name: b"\x89PNG\r\n"})), name
    head = CSV_HEAD.encode()
    long = (" ".join(["w"] * 26)).encode()
    cases = {
        "the header must be doc_id,page,figure": good.replace(b"review_flag,", b""),
        "the header must be doc_id,page,figure ": good.replace(b"doc_id,page", b"page,doc_id"),
        "the header must be doc_id,page,figure  ": b"",
        "not UTF-8 text": b"\xff\xfe" + good,
        "not a text file": good + b"\x00\x00",
        "row 2 has 12 cells (the header has 13)": head + b"\nX001,5,fig10,,SnO2,0.08,110.1,x: Ah,raster,0.0054,,0\n",
        "doc_id 'X002' is not the figure's paper 'X001'": _series_csv("X002"),
        "row 2, series: a cell of 26 words": good.replace(b"SnO2,0.08", long + b",0.08"),
        "row 2, review_flag: a cell of 26 words": good.replace(b"0.0054,,0", b"0.0054," + long + b",0"),
        "row 2, units: a cell of 1 words, 401 characters": good.replace(b"x: Ah; y: mg,raster,0.0054", b"x" * 401
                                                                         + b",raster,0.0054"),
        "'.png' looks like a path or link": good.replace(b"SnO2,0.08", b"X001_fig10.png,0.08"),
        "snaps/' looks like a path or link": good.replace(b"SnO2,0.08", b"raw/snaps/X001_fig10,0.08"),
        "'https://' looks like a path or link": good.replace(b"0.0054,,0", b"0.0054,https://example.org/x,0"),
    }
    for expect, raw in cases.items():
        errs = errs_for({"X001_fig10.csv": raw})
        assert any(expect.strip() in e for e in errs), (expect, errs)


def test_validator_refuses_a_replacement_character_in_every_served_file():
    """U+FFFD is what is left of a letter lost in decoding (Crossref serves 'K\ufffdtz' for Kötz): never served."""
    def errs(change):
        values, papers, meta, figures, series = _digitised_dataset()
        change(values, papers, meta, figures["figures"][0], series)
        return _dig_errors(values, papers, meta, figures, series)

    assert errs(lambda *_: None) == []
    damaged_csv = _series_csv().replace(b"SnO2,0.08", "SnO\ufffd,0.08".encode())
    cases = {
        "values.json[0].run_label: U+FFFD": lambda v, p, m, f, s: v[0].update(run_label="SnO\ufffd anode"),
        "papers.json[0].title: U+FFFD": lambda v, p, m, f, s: p[0].update(title="Waste water treatment, R. K\ufffdtz"),
        "papers.json[0].authors[0]: U+FFFD": lambda v, p, m, f, s: p[0].update(authors=["K\ufffdtz R", "Stucki S"]),
        "meta.json.disclaimer: U+FFFD": lambda v, p, m, f, s: m.update(disclaimer="Reference extracti\ufffdns."),
        "figures.json.figures[0].panels[0].x.title: U+FFFD":
            lambda v, p, m, f, s: f["panels"][0]["x"].update(title="Ch\ufffdrge"),
        "series/X001_fig10.csv: row 2, series: U+FFFD": lambda v, p, m, f, s: s.update({"X001_fig10.csv": damaged_csv}),
    }
    for expect, change in cases.items():
        got = errs(change)
        assert any(expect in e for e in got), (expect, got)
    # a key, and the QA summary (which the pages show under "Known issues")
    got = errs(lambda v, p, m, f, s: m["flag_batch"].update({"st\ufffdtus": "queued"}))
    assert any("meta.json.flag_batch.st\ufffdtus: U+FFFD in a key" in e for e in got), got
    values, papers, meta = _dataset()
    qa = _qa()
    qa["categories"][0]["label"] = "Duplic\ufffdte values"
    got = sync.validate(values, papers, meta, qa)[0]
    assert any("qa.json.categories[0].label: U+FFFD" in e for e in got), got


def test_sync_copies_figures_and_series_and_removes_what_is_no_longer_exported(tmp_path, capsys):
    values, papers, meta, figures, series = _digitised_dataset()
    src = _write_digitised(tmp_path / "src", values, papers, meta, figures, series)
    (src / "READY").write_bytes(b"")                                   # the exporter's marker: never copied
    dest = tmp_path / "dest"
    assert sync.main([str(src), "--dest", str(dest)]) == 0
    out = capsys.readouterr().out
    assert "digitised: 1 values (1 approved, 0 under review) from 1 figures in 1 papers; 1 series CSV files" in out
    assert "figures.json and 1 files of series/" in out
    assert sorted(p.name for p in dest.iterdir()) == ["figures.json", "meta.json", "papers.json", "qa.json", "series",
                                                      "values.json"]
    assert [p.name for p in (dest / "series").iterdir()] == ["X001_fig10.csv"]
    assert (dest / "series" / "X001_fig10.csv").read_bytes() == series["X001_fig10.csv"]
    assert (dest / "figures.json").read_bytes() == (src / "figures.json").read_bytes()
    assert sync.validate_dir(dest)[0] == []                            # what was copied passes the check in place
    assert sync.main(["--check", str(dest)]) == 0

    # the next export digitised another figure instead: the old series file is gone with it
    values, papers, meta, figures, series = _digitised_dataset()
    values[2]["id"] = "X001:digitised.fig11.run.c7"
    values[2]["figure"] = "Fig. 11"
    values[2]["digitised"]["figure_id"] = "X001_fig11"
    figures["figures"][0].update(id="X001_fig11", figure="Fig. 11", csv="series/X001_fig11.csv")
    figures["figures"][0]["proposals"][0]["id"] = "X001:digitised.fig11.run.c7"
    src2 = _write_digitised(tmp_path / "src2", values, papers, meta, figures, {"X001_fig11.csv": _series_csv()})
    assert sync.main([str(src2), "--dest", str(dest)]) == 0
    assert [p.name for p in (dest / "series").iterdir()] == ["X001_fig11.csv"]
    assert not [p for p in dest.iterdir() if p.name.startswith(".")]   # no temporary file or folder left behind

    # an export without figures.json (today's): figures.json and series/ leave dataset/ with it
    src3 = _write(tmp_path / "src3", *_dataset())
    assert sync.main([str(src3), "--dest", str(dest)]) == 0
    assert "dataset/figures.json and dataset/series/ are removed" in capsys.readouterr().out
    assert sorted(p.name for p in dest.iterdir()) == sorted((*sync.FILES, "qa.json"))
    assert sync.validate_dir(dest)[0] == []


def test_sync_refuses_an_export_with_a_page_image_and_copies_nothing(tmp_path, capsys):
    values, papers, meta, figures, series = _digitised_dataset()
    bad = dict(series, **{"whole.png": b"\x89PNG\r\n\x1a\n"})
    src = _write_digitised(tmp_path / "src", values, papers, meta, figures, bad)
    dest = tmp_path / "dest"
    assert sync.main([str(src), "--dest", str(dest)]) == 1
    assert not dest.exists()
    assert "series/whole.png: no figure of figures.json names this file" in capsys.readouterr().err
    # a folder or a link inside series/ is refused before anything is read through it
    src2 = _write_digitised(tmp_path / "src2", values, papers, meta, figures, series)
    (src2 / "series" / "snaps").mkdir()
    (src2 / "series" / "snaps" / "whole.png").write_bytes(b"\x89PNG")
    assert sync.main([str(src2), "--dest", str(dest)]) == 1 and not dest.exists()
    assert "only plain CSV files belong in series/" in capsys.readouterr().err
    src3 = _write_digitised(tmp_path / "src3", values, papers, meta, figures, series)
    (src3 / "series" / "link.csv").symlink_to(src3 / "values.json")
    assert sync.main([str(src3), "--dest", str(dest)]) == 1 and not dest.exists()
    # a stale series/ beside an export without figures.json is refused too (in dataset/ it would be served)
    src4 = _write(tmp_path / "src4", *_dataset())
    (src4 / "series").mkdir()
    (src4 / "series" / "X001_fig10.csv").write_bytes(_series_csv())
    errors, _w, _d = sync.validate_dir(src4)
    assert any("but the export has no figures.json" in e for e in errors)


def test_figures_and_series_in_dataset_are_what_the_contract_allows():
    """What is committed under dataset/: no file but the contract's, and under series/ nothing but CSV."""
    series_dir = DATA / "series"
    if not (DATA / "figures.json").exists():
        assert not series_dir.exists(), "dataset/series/ without dataset/figures.json"
        return
    figs = json.loads((DATA / "figures.json").read_text(encoding="utf-8"))["figures"]
    assert sorted(p.name for p in series_dir.iterdir()) == sorted(f"{f['id']}.csv" for f in figs)


def test_page_images_stay_out_of_git_and_out_of_the_deploy():
    lines = (REPO / ".gitignore").read_text(encoding="utf-8").split()
    assert "figure/snaps/" in lines
    if shutil.which("git") is not None and (REPO / ".git").exists():
        r = subprocess.run(["git", "check-ignore", "-q", "figure/snaps/B086_fig10/whole.png"], cwd=REPO,
                           capture_output=True)
        assert r.returncode == 0, "figure/snaps/ must be git-ignored"
        tracked = subprocess.run(["git", "ls-files", "figure", "dataset"], cwd=REPO, capture_output=True, text=True)
        images = [f for f in tracked.stdout.split("\n")
                  if re.search(r"\.(png|jpe?g|gif|webp|svg|bmp|tiff?|pdf)$", f, flags=re.I)]
        assert not images, f"page images tracked in git: {images[:5]}"
    workflow = (REPO / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
    assert re.search(r"for d in assets browse papers paper methods figure dataset site; do cp -R", workflow)
    assert "rm -rf _site/figure/snaps" in workflow
    guard = re.search(r'test -z "\$\(find _site/figure -type f \\\((.*?)\\\)\)"', workflow)
    assert guard, "the deploy must fail when an image or PDF sits under _site/figure"
    for ext in ("png", "jpg", "jpeg", "gif", "webp", "pdf"):
        assert f"-iname '*.{ext}'" in guard.group(1), ext
    assert workflow.index("rm -rf _site/figure/snaps") < workflow.index(guard.group(0)) \
        < workflow.index("actions/upload-pages-artifact")
    assert "find _site/dataset/series ! -type d ! -name '*.csv'" in workflow
    # the figure page asks for a review copy on a local address only, and shows it only once it has loaded
    js = (ASSETS_DIR / "figure.js").read_text(encoding="utf-8")
    assert "C.isLocalHost(window.location.hostname)" in js
    assert "img.addEventListener('load'" in js and "img.addEventListener('error'" in js
    assert "class: 'panel snap', hidden: true" in js
    assert "Local review copy of the paper’s figure — not part of the published site." in js
    assert js.count("figureSnapSrc") == 1 and "whole.png" not in js       # one place, through the id check in core.js
    core = (ASSETS_DIR / "core.js").read_text(encoding="utf-8")
    assert "isFigureId(id) ? '/figure/snaps/' + id + '/whole.png' : null" in core
    assert not (REPO / "figure" / "snaps").exists() or not subprocess.run(
        ["git", "ls-files", "figure/snaps"], cwd=REPO, capture_output=True, text=True).stdout.strip()


def test_digitised_badge_filter_and_details_are_in_the_pages():
    html = _html(BROWSE)
    assert '<option value="digitized">Digitised (read off a figure)</option>' in html
    assert '<span class="badge digitised">digitised</span>' in html
    css = (ASSETS_DIR / "style.css").read_text(encoding="utf-8")
    assert "--digitised:#60a5fa" in css and ".badge.digitised{" in css and "color:var(--digitised)" in css
    core = (ASSETS_DIR / "core.js").read_text(encoding="utf-8")
    assert "var PROVENANCES = ['reported', 'cited', DIGITIZED];" in core and "var DIGITIZED = 'digitized';" in core
    assert "title: 'Read off a figure by the digitiser; approved by the owner'" in core
    # a digitised value is under review only when its status says so; then its badge, the filter, the counts and the
    # CSV say so too
    assert "return d && typeof d === 'object' && d.status === APPROVED ? APPROVED : UNDER_REVIEW;" in core
    assert "label: 'digitised · under review', cls: 'digitised review'" in core
    assert "if (s.disputed && !isUnderReview(v)) return false;" in core
    assert "under_review: isUnderReview(v) ? 'true' : 'false'" in core
    assert "digitised_status: digitisedStatus(v)" in core
    browser = (ASSETS_DIR / "browser.js").read_text(encoding="utf-8")
    assert "s.underReview ? ' · ' + C.underReviewText(s) : ''" in browser
    assert ".badge.digitised.review{" in css
    # some digitised numbers are also printed in the paper: no page says they are not
    for page in (BROWSE, METHODS, FIGURE, PAPER):
        assert "not printed" not in _html(page), page
    for name in ("core.js", "ui.js", "browser.js", "paper.js", "figure.js"):
        assert "not printed" not in (ASSETS_DIR / name).read_text(encoding="utf-8"), name
    assert ("<span>“digitised”: read off a figure by the digitiser; approved by the owner unless it says “under "
            "review”</span>") in html
    # no page or script says of every digitised value that it is under review, or that the owner has confirmed nothing
    for name in ("core.js", "ui.js", "browser.js", "paper.js", "figure.js"):
        src = (ASSETS_DIR / name).read_text(encoding="utf-8")
        for stale in ("until the owner confirms", "nothing here is confirmed", "everything here is under review",
                      "still under review", "and are under review", "review batch is pending"):
            assert stale not in src, (name, stale)
    assert "'Read off the figure: there is no sentence to quote.'" in core
    ui = (ASSETS_DIR / "ui.js").read_text(encoding="utf-8")
    assert ui.count("provenanceBadgeEl(v)") >= 4                     # the column, the narrow layouts, the details
    assert "C.digitisedRows(v)" in ui and "C.figureHref(v.digitised.figure_id)" in ui and "text: 'Figure page'" in ui
    assert "row('provenance', pb ? pb.detail : v.provenance)" in ui
    # a digitised value may carry a flag on its run's setup: both badges show, and the note does not call the number
    # the knowledge base's
    assert "C.isDigitised(v) ? '. The flag is still queued for review; the run is shown as first extracted." in ui
    assert "text: ' ' + C.digitisedSentence(v)" in ui                 # approved, second pass, or under review and why
    assert "if (C.isDigitisedReview(v)) cls.push('digitised-review');" in ui
    assert "td.c-value .badge{white-space:normal;border-radius:.7rem}" in css
    paper = (ASSETS_DIR / "paper.js").read_text(encoding="utf-8")
    assert "text: 'Digitised figures'" in paper and "U.loadFigures(data.meta)" in paper
    assert "values.filter(C.isUnderReview).length" in paper           # the paper's own count of values under review
    assert "approved them unless the badge says “under review”" in paper
    assert "C.figuresOfPaper(figures, paper.doc_id)" in paper and "C.figureHref(f.id)" in paper


def test_figure_page_replots_from_the_numbers_and_serves_no_figure():
    html = _html(FIGURE)
    assert '<main id="figure" tabindex="-1">' in html and "<img" not in html and "<svg" not in html
    assert _scripts(html) == ["/assets/core.js", "/assets/ui.js", "/assets/figure.js"]
    js = (ASSETS_DIR / "figure.js").read_text(encoding="utf-8")
    assert "document.createElementNS(SVG_NS, tag)" in js             # the plot is built with DOM calls
    assert "'The figure itself is not served here: open the paper'" in js and "', page ' + fig.page" in js
    for needle in ("C.panelCharts(panel)", "C.axisDomain(", "C.axisTicks(", "C.categoryList(", "C.seriesStyle(",
                   "class: 'pt-flag'", "' reading'", "class: 'plot-legend'", "text: 'Download CSV'",
                   "C.figureCsvHref(fig)", "C.valueHref(pr.id)", "C.groupFiguresByPaper(figures, papers)",
                   "C.findFigure(figures, window.location.search)", "U.loadFigures()", "text: 'residual'",
                   "'Values proposed from this figure'", "'rejected or still wait for the owner are not published.'",
                   "'No value from this figure is published.'", ".concat(withReasons ? ['Why it was flagged'] : [])",
                   # where the figure's values stand with the owner comes from the values, never from a fixed sentence
                   "row('values', C.figureValuesText(values))", "C.digitisedStanding(value)",
                   "C.figureValues(res[2], fig.id)", "asked ? loadValues() : null",
                   "The owner’s approval is of the values taken from the figure, not of every point.",
                   "This snapshot of the knowledge base has no digitised figures."):
        assert needle in js, needle
    # one figure's page reads values.json for the standing of its values (and never fails without it); the list of
    # figures needs figures.json and papers.json only
    assert js.count("values.json") == 3 and "U.fetchJson('/dataset/values.json')" in js
    assert "}, function () { return null; });" in js
    css = (ASSETS_DIR / "style.css").read_text(encoding="utf-8")
    for needle in ("svg .pt{fill:var(--c)", "svg .pt.reading{fill:var(--plot-bg)", "svg .pt-flag{fill:none",
                   ".c0{--c:var(--s1)}", ".c7{--c:var(--s8)}", "--plot-bg:#0f1620"):
        assert needle in css, needle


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
    for href in ('href="https://github.com/arkenduroy/cat-lab.ai">Site source', 'href="/browse/"', 'href="/papers/"',
                 'href="/methods/"'):
        assert href in footer, f"{page}: footer link {href} missing"


@pytest.mark.parametrize("page", PAGES)
def test_pages_never_link_the_old_addresses(page):
    html = _html(page)
    for href in re.findall(r'(?:href|action|src)="([^"]+)"', html):
        if href.startswith(("https://", "data:", "#")):
            continue
        assert not href.startswith(("site/", "/site/", "../", "data/")) or href.startswith("/site/qa/"), (page, href)
        assert not href.endswith(".html"), (page, href)
    for name in ("core.js", "ui.js", "browser.js", "paper.js", "papers.js", "methods.js", "home.js", "figure.js"):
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
            # the SVG namespace is a name passed to createElementNS, not an address that is ever fetched
            src = src.replace("var SVG_NS = 'http://www.w3.org/2000/svg';", "")
            assert not re.search(r"https?://(?!doi\.org/|localhost)", src), f"{name}: remote URL"
            assert not re.search(r"setAttribute\(\s*['\"]style|\.cssText|['\"]?style['\"]?\s*:", src), \
                f"{name}: inline style (blocked by the CSP; use a class)"


def test_home_has_the_purpose_counts_search_and_entry_points():
    html = _html(HOME)
    h1 = re.search(r"<h1[^>]*>(.*?)</h1>", html, flags=re.S).group(1)
    assert _text(h1).strip() == ("A citation-backed dataset of •OH generation and electro-oxidation of organic "
                                 "pollutants.")
    for key in ("papers", "values", "fields", "disputed"):
        assert f'data-count="{key}"' in html, key
    assert ">values flagged in arbitration<" in html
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


def _methods_digitised_section(html: str) -> str:
    """The Methods page's one section on digitised values: from its heading to the next heading."""
    assert html.count('id="digitised"') == 1, "one section on digitised values, not two"
    section = re.search(r'<h2 id="digitised">Digitised values</h2>(.*?)<h2>Validation status</h2>', html, flags=re.S)
    assert section, "the legend's link lands on the Methods page: it must say what a digitised value is"
    return section.group(1)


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
    digitised = _methods_digitised_section(html)                   # bounded on its own, below
    words = len(re.sub(r"<[^>]+>", " ", prose.replace(digitised, " ")).split())
    assert 300 <= words <= 850, words
    assert 200 <= len(_text(digitised).split()) <= 480, len(_text(digitised).split())


def test_methods_page_states_the_arbitration_batch_as_meta_json_has_it():
    """The review batch is no longer wholly pending: the page's numbers are the snapshot's (meta.flag_batch)."""
    html = _html(METHODS)
    text = _text(html)
    meta = json.loads((DATA / "meta.json").read_text(encoding="utf-8"))
    batch = meta["flag_batch"]
    applied, pending = batch["n_applied"], batch["n_pending"]
    disagreements, excluded = (int(re.search(rx, text).group(1)) for rx in
                               (r"(\d+) disagreements", r"(\d+) items were excluded as cross-check artefacts"))
    queued = disagreements - excluded                                 # the batch as it was queued in October
    rejected = queued - applied - pending
    assert 0 <= rejected <= batch["n_rejected_skipped"]
    panel = _text(re.search(r'<h2 id="disputes">.*?</h2>\s*<p class="panel">(.*?)</p>', html, flags=re.S).group(1))
    if applied or rejected:
        assert "The review batch is partly applied." in panel and batch["status"] == "partly applied to the notes"
        assert (f"Of the {queued} flags queued in October, {applied} have been applied to the notes and {rejected} "
                "rejected") in panel
        assert "after two further independent readings of the PDF agreed with the earlier arbiters" in panel
        assert f"{pending} are still queued for the owner’s review" in panel
        assert "none has yet been applied" not in text and "review batch is pending" not in text.lower()
    else:
        assert "none has yet been applied" in panel
    assert "marked “under review” and shown as first extracted" in panel
    # the counts in the snapshot line and after the flag classes are filled from meta.json, never typed in
    for key in ("n_disputed", "n_disputed_value_scope", "n_disputed_setup_scope", "flag_batch.name",
                "flag_batch.status", "flag_batch.n_pending"):
        assert f'data-meta="{key}"' in html, key
    assert '<span data-meta="n_disputed">…</span> of them under review after arbitration' in html
    for stale in ("499 pending", "787"):                              # the October counts, where the page gave them
        assert stale not in text, stale
    assert str(meta["n_disputed"]) not in text                        # only through data-meta


def test_methods_page_has_known_issues_from_qa_json():
    html = _html(METHODS)
    section = re.search(r'<section class="panel known" id="known-issues"[^>]*>(.*?)</section>', html, flags=re.S)
    assert section and "<h2" in section.group(1) and "Known issues" in section.group(1)
    assert 'id="qa-list"' in section.group(1)
    assert "The QA report is not available for this snapshot." in section.group(1)
    js = (ASSETS_DIR / "methods.js").read_text(encoding="utf-8")
    assert "getJson('/dataset/qa.json')" in js and "'/site/qa/REPORT.md'" in js


def test_methods_page_explains_digitised_values():
    html = _html(METHODS)
    section = _methods_digitised_section(html)
    text = _text(section)
    assert '<span class="badge digitised">digitised</span>' in section
    # how a figure is digitised, and what makes a value at the first pass
    for phrase in ("read off figures in the paper’s PDF by the digitiser", "located on its PDF page and cropped",
                   "A model reads the axes, the tick labels, the legend and a rough value for every point",
                   "measured independently", "from the PDF’s drawing operators where the figure is vector",
                   "from the pixels otherwise", "on axes calibrated at the tick marks",
                   "At the first pass a value is offered only when the reading and its measurement agree within 3 % "
                   "of the axis range", "anything else is flagged and left to the owner"):
        assert phrase in text, phrase
    # the validation numbers (catlab-kb-engine eval/digitize/VALIDATION.md) and the independent check (AUDIT_752.md)
    for phrase in ("On 48 synthetic plots with known truth the median error is 0.09 % of the axis range from vector "
                   "PDFs (90th percentile 0.15 %)",
                   "0.21 % and 0.24 % from rasters at 300 and 150 dpi (90th percentile 0.82 % and 0.86 %)",
                   "a model reading 16 of those plots end to end, none of the 360 accepted points was more than 3 % "
                   "from the truth (median 0.16 %)",
                   "118 digitised numbers that the papers also print differ from the printed number by a median of "
                   "0.44 %; 104 of them are within 3 % of the axis range",
                   "read again by a reader that had not seen the digitiser’s output",
                   "59 agreed within 3 % of the axis range at first reading",
                   "a different point of the plot, not a different value of the same point",
                   "a second blind reader of the labelled point agreed"):
        assert phrase in text, phrase

    # where the values stand with the owner: every count is this snapshot's
    meta = json.loads((DATA / "meta.json").read_text(encoding="utf-8"))
    n, n_figs = meta["n_values_digitised"], meta["n_figures_digitised"]
    values = json.loads((DATA / "values.json").read_text(encoding="utf-8"))
    digitised = [v["digitised"] | {"id": v["id"], "value": v["value"], "field": v["field"]}
                 for v in values if v.get("provenance") == sync.DIGITIZED]
    assert len(digitised) == n

    def count(**kw):
        return sum(1 for d in digitised if all(d[k.rstrip("_")] == want for k, want in kw.items()))

    approved, review = count(status="approved"), count(status="under review")
    first, second = count(pass_="first"), count(pass_="second-pass")
    assert approved + review == n == first + second and review > 0
    assert (f"The snapshot holds {n} digitised values from {n_figs} figures: {approved} approved by the owner and "
            f"{review} under review.") in text
    assert f"{first} passed the agreement test at the first pass, and the owner approved that batch on 2026-12-20" \
        in text
    assert f"60 of the {first} first-pass values were drawn at random" in text
    assert ("The approval rests on the audit of 60 values drawn at random, described above, not on a hand check of "
            "every value.") in text
    # the values kept under review: first-pass removals just above 100 %, kept as measured, with the owner's note
    kept = [d for d in digitised if d["status"] == "under review"]
    assert {(d["pass"], d["field"], d["note"]) for d in kept} == \
        {("first", "pollutant_removal_pct", "exceeds 100% within digitising error")}
    assert all(d["method"] in ("vector", "raster") and d["residual"] is not None for d in kept)
    lo, hi = min(d["value"] for d in kept), max(d["value"] for d in kept)
    assert (f"{review} of the {first} stay under review: removals of {lo:g}–{hi:g} %, kept as measured, which exceed "
            "100 % by less than the digitising error.") in text
    # the first pass takes a measured value only; the second pass is the owner's, with the measurement or the reader's
    # value (then there is no measurement, so no residual)
    assert all(d["method"] in ("vector", "raster") for d in digitised if d["pass"] == "first")
    reader = [d for d in digitised if d["method"] == "reading"]
    assert all(d["pass"] == "second-pass" and d["residual"] is None and d["status"] == "approved" for d in reader)
    assert count(pass_="second-pass", status="approved") == second
    held = meta["n_proposals_held"]
    flagged, rejected = (int(re.search(rx, text).group(1)) for rx in
                         (r"(\d+) further proposals were flagged at the first pass", r"(\d+) were rejected"))
    assert flagged == second + rejected + held and rejected > 0 and sync._is_int(held) and held > 0
    assert (f"On a second pass over them the owner approved {second} where a second blind reading agreed with the "
            f"first, {second - len(reader)} with the measurement and {len(reader)} with the reader’s value") in text
    assert f"{rejected} were rejected and {held} still wait for the owner; neither are published as values." in text
    # what figures.json lists is exactly the digitised values: no flagged proposal is on a figure page
    figures = json.loads((DATA / "figures.json").read_text(encoding="utf-8"))["figures"]
    proposals = [p for f in figures for p in f["proposals"]]
    assert len(proposals) == n and {p["status"] for p in proposals} == {"accepted"}
    assert sorted(p["id"] for p in proposals) == sorted(d["id"] for d in digitised)
    # a proposal carries reasons only when it was flagged at first, i.e. when its value is a second-pass value
    by_id = {d["id"]: d for d in digitised}
    assert all(bool(p["reasons"]) == (by_id[p["id"]]["pass"] == "second-pass") for p in proposals)
    # the points stay: a figure page shows every point, flagged or not
    codes = {pt[3] for f in figures for panel in f["panels"] for srs in panel["series"] for pt in srs["points"]}
    assert codes == {0, 1, 2}
    assert ("The figures themselves are not served: each figure page re-plots every point read off the figure, with "
            "flagged points and readings that were not measured marked as such, and links to the paper") in text
    for stale in ("not print", "are marked “under review”", "not hand-validated", "2026-12-19", "756"):
        assert stale not in text, stale
    served = re.search(r'<section class="panel served"[^>]*>(.*?)</section>', html, flags=re.S).group(1)
    assert "no figure image is served" in _text(served)
    assert "<img" not in html                                         # the Methods page shows no image at all
    assert html.index('id="disputes"') < html.index('id="digitised"') < html.index("<h2>Validation status</h2>")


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
    # The private app is not deployed and kb.cat-lab.ai does not resolve: no published page links to it.
    for dead in ("kb.cat-lab.ai", "owner sign-in"):
        assert dead not in lowered, (page, dead)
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
                   "python3 -m http.server", "/figure/?id=", "figures.json", "figure/snaps/", "digitised"):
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
