"""Copy the engine's static-site export into dataset/ after validating it against the data contract.

    python tools/sync_site_data.py [SRC_DIR]         # default ../catlab-kb-engine/site/data
    python tools/sync_site_data.py --check dataset   # validate in place, copy nothing

Reads values.json, papers.json and meta.json (and qa.json, the engine's QA summary, when SRC_DIR has one) from SRC_DIR
once, validates those bytes, and writes exactly those bytes into dataset/, which the site serves at /dataset/. When the
export has no qa.json, a stub qa.json ("categories": null: no QA summary for this snapshot) is written in the same
atomic step, so an older summary is never served beside newer data and the Methods page never requests a missing file.
Refuses (exit 1, nothing copied) unless every file parses as strict JSON (no NaN or Infinity), every
record carries only the contract's keys (an allow-list) with the contract's types, value ids are unique, every value's
doc_id is a paper, every DOI starts with "10.", no key is named like full text (abstract, pdf, page_text, chunk, …),
every string and key is at most 25 words and 400 characters (a quote whose text layer lost its spaces is counted by an
estimate), no string, key or series cell holds U+FFFD (what is left of a letter lost before the export), no value or
paper string carries a vault-internal remark (the reader-visible descriptions in meta.json and
the qa.json labels are held to the remarks about a note; a file name there is a warning), units are not cut from a
sentence, qa.json describes this export (its snapshot and counts match meta.json), and the quotes of one paper do not
overlap so that, joined, they rebuild more than 25 consecutive words of the paper. Prints the counts. Standard library
only.

Digitised values (provenance "digitized": read off a figure by the digitiser; approved by the owner or under review,
as digitised.status says) come with two more things in SRC_DIR: figures.json (every digitised figure: its axes,
series, points and proposals) and series/<figure id>.csv (the points as a table). They are validated and copied in
the same step; series files that are no longer in the export are removed. An export without figures.json may hold
no digitised value, and dataset/figures.json and dataset/series/ are then removed. No image is ever copied: a string
that looks like a path or link to an image or a PDF is refused, and series/ may hold nothing but the CSV files the
figures name.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
import os
import re
import shutil
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DEST = REPO / "dataset"
DEFAULT_SRC = REPO.parent / "catlab-kb-engine" / "site" / "data"
FILES = ("values.json", "papers.json", "meta.json")
# qa.json: the QA summary for the Methods page's "Known issues"; figures.json: the digitised figures (with series/).
# The site works without either.
OPTIONAL_FILES = ("qa.json", "figures.json")
FIGURES_FILE = "figures.json"
SERIES_DIR = "series"           # series/<figure id>.csv, one per figure of figures.json
MAX_WORDS = 25
MAX_CHARS = 400           # per string: a "word" without spaces (lost spacing in a PDF text layer) cannot be a page
MAX_KEY_CHARS = 64
DAMAGED = "\ufffd"        # U+FFFD: what is left of a letter lost in decoding before the text reached the export
MAX_LIST_ITEMS = 60       # per list inside a record
MAX_LIST_WORDS = 150      # all strings of one list together
MAX_ERRORS = 60
MAX_AUTHORS = 100         # papers.authors: short name strings ("Iniesta J"); the site shows the first 10
MAX_AUTHOR_CHARS = 60
MAX_AUTHOR_WORDS = 6      # per name ("de la Torre García M J")
MAX_AUTHORS_WORDS = 300   # all names of one paper together
MAX_QA_CATEGORIES = 30
MAX_FIGURES = 5000
MAX_PANELS = 40           # per figure
MAX_SERIES = 60           # per panel
MAX_POINTS = 5000         # per series
MAX_PROPOSALS = 300       # per figure
MAX_REASONS = 20          # per proposal
MAX_CSV_ROWS = 50000      # per series file
OVERLAP_EDGE = 6          # two quotes are pieces of one passage when one ends with (at least) the other's first 6 words
SPACELESS_RUN = 20        # a run of more than 20 letters in a quote is several words whose spaces the text layer lost
LETTERS_PER_WORD = 8      # … counted as one word per 8 letters (rounded up)

# Zero-width characters join words invisibly; they count as separators, never as part of one long "word".
_ZW = re.compile("[​-‍⁠﻿]")
_FORBIDDEN_EXACT = {"text", "full", "body", "content", "html"}
_FORBIDDEN_PARTS = ("abstract", "fulltext", "full_text", "pdf", "page_text", "pagetext", "chunk", "paragraph",
                    "page_image")
_ALLOWED_TEXT_KEYS = {"value_text", "n_quote_no_text"}      # a value's printed form; a count
_LETTER_RUN = re.compile(r"[^\W\d_]+")
# Remarks from the vault's notes that are about the note, not the paper; they must never reach the site.
_VAULT_REMARK = re.compile(r"(?i)\bsee (##\s*)?(Notes on structure|Limitations|Key numbers)\b|pollutants\.yaml|"
                           r"no ontology metric|\bontology\b")
# The reader-visible descriptions in meta.json (columns, condition_fields, fields) and the qa.json labels are the
# exporter's own wording about the dataset: "ontology" (the closed vocabulary the Methods page names) is fine there, a
# remark about a vault note is not, and an internal file name is reported as a warning (reword it in the engine).
_NOTE_REMARK = re.compile(r"(?i)\bsee (##\s*)?(Notes on structure|Limitations|Key numbers)\b|no ontology metric")
_FILE_NAME = re.compile(r"(?i)\b[\w-]+\.(?:ya?ml|py|md|json|csv)\b")
_BRACKETS = {"(": ")", "[": "]", "{": "}"}

DISPUTE_CLASSES = {"PROBABLE production-right", "PROBABLE Qwen-right", "UNRESOLVED"}
DISPUTE_SCOPES = {"value", "condition", "record"}
PAPER_DISPUTE_SCOPES = {"paper", "value", "condition", "record"}
PROVENANCE = {"reported", "cited", "digitized"}
DIGITIZED = "digitized"         # the data token (the contract's spelling); the pages label it "digitised"
PAPER_TYPES = {"paper", "review", "context"}
QUOTE_STATUS = {"withheld", "not_located", "no_text"}    # why quote is null: page budget / not found / no text layer
# where a quote was found when not in the running text (the engine's recovery routes): a table cell with its row and
# column header, a figure caption, the number in another printed form, a table row as printed
QUOTE_SOURCES = {"table", "caption", "format", "row"}
QUOTE_STATUS_FIGURE = "figure"  # a digitised value's quote_status: read off a figure, there is no sentence to quote

# A digitised value's extra object: where on the figure it was read, how, what the reader and the paper say, and
# where it stands with the owner: its status, the pass it was accepted on, and a short note or null.
DIGITISED_KEYS = ("figure_id", "panel", "series", "where", "method", "residual", "plotted", "derivation", "estimate",
                  "printed", "status", "pass", "note")
DIGITISE_METHODS = {"vector", "raster", "reading"}
DIGITISED_APPROVED = "approved"         # by the owner
DIGITISED_REVIEW = "under review"       # kept back by the owner; digitised.note says why when there is a reason
DIGITISED_STATUSES = {DIGITISED_APPROVED, DIGITISED_REVIEW}
DIGITISED_PASSES = {"first", "second-pass"}     # second-pass: a flagged proposal the owner accepted on a second pass
FIGURE_KEYS = ("id", "doc_id", "figure", "page", "source", "status", "points", "accepted", "flagged", "reading_only",
               "reason", "panels", "proposals", "csv")
FIGURE_SOURCES = {"vector", "raster", "scanned"}
FIGURE_STATUS = {"succeeded", "flagged", "failed"}
FIGURE_COUNTS = ("points", "accepted", "flagged", "reading_only")
PANEL_KEYS = ("panel", "kind", "x", "y", "y2", "series")
AXIS_KEYS = ("title", "unit", "scale", "range", "how")
AXIS_SCALES = {"linear", "log", "category"}
SERIES_KEYS = ("label", "axis", "method", "points")
SERIES_AXES = {"y", "y2"}
POINT_CODES = (0, 1, 2)                 # accepted · flagged (the measurement is given) · reading only (not measured)
PROPOSAL_KEYS = ("id", "what", "value", "unit", "field", "quantity", "where", "method", "status", "reasons",
                 "estimate", "printed", "derivation")
SERIES_CSV_HEADER = ("doc_id", "page", "figure", "panel", "series", "x", "y", "units", "method", "residual",
                     "review_flag", "x_read", "y_read")
# A figure id is part of an address (/figure/?id=…) and of a file name (series/<id>.csv): letters, digits, _ and -.
_FIGURE_ID = re.compile(r"[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*")
MAX_FIGURE_ID_CHARS = 64
# No page image leaves the engine: a snap is a copy of the paper's figure. A string naming an image or PDF file, an
# embedded image, or the engine's snap folder is refused wherever it stands.
_IMAGE_REF = re.compile(r"(?i)\.(?:png|jpe?g|gif|webp|svg|bmp|tiff?|pdf)(?![a-z0-9])|\bdata:(?:image/|application/pdf)|"
                        r"(?:^|[/\\])snaps?[/\\]")
_LINK = re.compile(r"(?i)\b[a-z][a-z0-9+.-]*://|\bwww\.")

VALUE_KEYS = (
    "id", "doc_id", "doi", "first_author", "year", "journal", "anode", "dopant", "architecture",
    "substrate", "pollutant", "probe", "field", "quantity", "value", "value_min", "value_max", "value_text", "unit",
    "conditions", "page", "page_label", "figure", "table", "quote", "provenance", "headline", "disputed", "dispute",
)
VALUE_OPTIONAL = (
    "quote_page",       # the page the quote was found on, when the value spans two pages
    "quote_status",     # why quote is null (QUOTE_STATUS; "figure" on a digitised value)
    "run_label",        # the paper's own label for the run or condition; never an electrode
    "anode_label",      # the same, under its name in older exports
    "qualifier",        # what the number is of when the paper's unit cell held more than a unit ('decrease', 'pKa')
    "quote_source",     # QUOTE_SOURCES: how a quote outside the running text was found
    "quote_column",     # the column header of a table-cell quote (verbatim)
    "merged_ids",       # ids of records merged into this one (one number cited to several references)
    "digitised",        # provenance "digitized" only: DIGITISED_KEYS
)
VALUE_STR_OR_NULL = (
    "doi", "first_author", "journal", "anode", "anode_label", "run_label", "architecture", "substrate", "pollutant",
    "probe", "quantity", "unit", "page_label", "figure", "table", "quote", "qualifier", "quote_column",
)
COND_NUMERIC = ("j_mA_cm2", "E_V", "cell_voltage_V", "pH", "temperature_C", "c0_mg_L")   # number, [min, max] or null
COND_STR = ("cid", "E_ref", "electrolyte", "supporting_ion", "cell_mode", "ctx", "section", "cited_ref", "cited_id")
COND_BOOL = ("cid_inferred",)
VALUE_DISPUTE_KEYS = {"class", "note", "item", "scope", "arbiters", "weak", "n_flags"}
PAPER_DISPUTE_KEYS = {"field", "class", "note", "item", "scope"}

PAPER_KEYS = (
    "doc_id", "doi", "title", "first_author", "year", "journal", "type", "adjacent", "process", "anodes", "pollutants",
    "probes", "oh_detection", "n_values", "n_disputed", "disputes",
)
PAPER_OPTIONAL = ("authors",)    # list of short author strings; missing or [] → the site shows first_author + "et al."
PAPER_LISTS = ("process", "anodes", "pollutants", "probes", "oh_detection")
META_KEYS = (
    "generated_at", "generator", "vault_commit", "ontology_version", "n_papers", "n_papers_with_values", "n_values",
    "n_disputed", "values_per_field", "fields", "flag_batch", "disclaimer",
)
META_INT_EXTRAS = (
    "vault_notes_uncommitted", "n_disputed_value_scope", "n_disputed_setup_scope", "n_paper_disputes_listed",
    "n_paper_disputes_setup", "n_paper_disputes_paper_level", "n_values_reported", "n_values_cited",
    "n_values_with_quote", "n_quote_withheld", "n_quote_not_located", "n_quote_no_text",
    "n_values_digitised", "n_figures_digitised",
    "n_proposals_held",     # digitiser proposals that were flagged and are in no export file (a count, never below 0)
)
META_COUNT_MAPS = ("n_quote_by_source",)    # {source: count}: prose (running text) and the QUOTE_SOURCES
META_STR_EXTRAS = ("contract_version", "serving_rule")
# Older exports only (now in the engine's local build report); accepted, never required, never read by the pages.
META_OTHER_EXTRAS = ("excluded_notes", "build", "private_terms")    # private_terms: {n_terms, template_unchanged}
# Descriptions from the engine's ontology.yaml for the site's tooltips; optional (the site has short fallbacks).
META_COLUMNS = ("paper", "anode", "pollutant", "field", "value", "unit", "conditions", "page", "figure_table",
                "provenance", "dispute", "quote", "qualifier")       # meta.columns: column key → one sentence
META_CONDITION_FIELDS = ("j_mA_cm2", "E_V", "E_ref", "cell_voltage_V", "pH", "temperature_C", "c0_mg_L",
                         "supporting_ion", "cell_mode", "electrolyte")  # condition_fields: key → {unit, description}
META_DESC_EXTRAS = ("columns", "condition_fields")
QA_KEYS = ("generated_at", "generator", "report", "categories")
QA_OPTIONAL = ("vault_commit", "n_values", "n_papers", "snapshot")   # snapshot: meta.generated_at of its export
QA_STUB_GENERATOR = "cat-lab.ai tools/sync_site_data.py (no QA summary in this export)"
QA_CATEGORY_KEYS = ("key", "label", "count")


def _reject_constant(name: str):
    raise ValueError(f"non-finite number {name} (NaN and Infinity are not JSON; browsers refuse the file)")


def _finite_float(s: str) -> float:
    x = float(s)
    if not math.isfinite(x):
        raise ValueError(f"number {s} overflows to infinity")
    return x


def parse_json(raw: bytes):
    """Strict JSON: UTF-8, and no NaN, Infinity or overflowing numbers."""
    return json.loads(raw.decode("utf-8"), parse_constant=_reject_constant, parse_float=_finite_float)


def word_count(s: str) -> int:
    return len(_ZW.sub(" ", s).split())


def quote_word_estimate(s: str) -> int:
    """Words in a quote, counting a letter run longer than SPACELESS_RUN as one word per LETTERS_PER_WORD letters.

    A text layer that lost its spaces yields tokens like 'determinedusingtheferricyanide': one "word" to split(), but
    several words of the paper."""
    n = 0
    for tok in _ZW.sub(" ", s).split():
        runs = [len(r) for r in _LETTER_RUN.findall(tok) if len(r) > SPACELESS_RUN]
        n += max(1, sum(math.ceil(r / LETTERS_PER_WORD) for r in runs))
    return n


def unit_problem(unit: str) -> str | None:
    """Why a unit looks cut from a sentence ('mg L-1); Er3+ not detected', 'µm — see Limitations', 'kg CODr/')."""
    stack = []
    for ch in unit:
        if ch in _BRACKETS:
            stack.append(_BRACKETS[ch])
        elif ch in _BRACKETS.values() and (not stack or stack.pop() != ch):
            return "unbalanced brackets"
    if stack:
        return "unbalanced brackets"
    if "see " in unit.lower():
        return "contains 'see '"
    if ";" in unit:
        return "contains ';'"
    if unit.rstrip().endswith("/"):
        return "ends in '/'"
    return None


def _is_num(x) -> bool:
    return isinstance(x, int | float) and not isinstance(x, bool) and math.isfinite(x)


def _is_int(x) -> bool:
    return isinstance(x, int) and not isinstance(x, bool)


def _str_or_none(x) -> bool:
    return x is None or isinstance(x, str)


def _doi_ok(doi) -> bool:
    return isinstance(doi, str) and doi.startswith("10.") and "/" in doi and not any(c.isspace() for c in doi)


def _num_or_range(x) -> bool:
    if x is None or _is_num(x):
        return True
    return isinstance(x, list) and len(x) == 2 and all(_is_num(y) for y in x)


def _scalar(x) -> bool:
    return x is None or isinstance(x, str | bool) or _is_num(x)


def key_forbidden(key) -> bool:
    k = re.sub(r"[^a-z0-9]+", "_", str(key).lower()).strip("_")
    if k in _ALLOWED_TEXT_KEYS:
        return False
    return k in _FORBIDDEN_EXACT or k.endswith("_text") or any(part in k for part in _FORBIDDEN_PARTS)


def walk(obj, where: str):
    """Yield (path, key, string) for every dict key and every string value in a JSON tree."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield f"{where}.{k}", k, None
            yield from walk(v, f"{where}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from walk(v, f"{where}[{i}]")
    elif isinstance(obj, str):
        yield where, None, obj


def check_serving_rule(name: str, obj) -> list[str]:
    errors = []
    for path, key, s in walk(obj, name):
        if key is not None:
            key = str(key)
            if key_forbidden(key):
                errors.append(f"{path}: key {key!r} is not allowed (no full text, abstracts, PDFs or page text)")
            if word_count(key) > MAX_WORDS or len(key) > MAX_KEY_CHARS:
                errors.append(f"{path}: key of {len(key)} characters is too long: {key[:40]!r}…")
            if DAMAGED in key:
                errors.append(f"{path}: U+FFFD in a key, a letter lost before the export (correct it in the engine)")
        if s is not None:
            n = word_count(s)
            if n > MAX_WORDS:
                hint = " (zero-width characters count as word breaks; strip them)" if _ZW.search(s) else ""
                errors.append(f"{path}: string of {n} words (max {MAX_WORDS}){hint}: {s[:60]!r}…")
            if len(s) > MAX_CHARS:
                errors.append(f"{path}: string of {len(s)} characters (max {MAX_CHARS}): {s[:40]!r}…")
            if DAMAGED in s:
                errors.append(f"{path}: U+FFFD, a letter lost before the export (correct it in the engine): {s[:60]!r}")
    return errors


def check_vault_remarks(name: str, obj) -> list[str]:
    """No string may carry a remark about the vault note itself ('see Notes on structure', 'no ontology metric')."""
    errors = []
    for path, _key, s in walk(obj, name):
        if s is not None and (m := _VAULT_REMARK.search(s)):
            errors.append(f"{path}: vault-internal remark {m.group(0)!r} (not about the paper): {s[:60]!r}")
    return errors


def check_description_remarks(meta, qa) -> tuple[list[str], list[str]]:
    """(errors, warnings) for the texts the pages show from meta.json (column, condition and field descriptions) and
    qa.json (category labels): no remark about a vault note (error); no internal file name (warning)."""
    errors, warnings = [], []
    parts = []
    if isinstance(meta, dict):
        parts += [(f"meta.json: {k}", meta[k]) for k in ("columns", "condition_fields", "fields") if k in meta]
    if isinstance(qa, dict) and isinstance(qa.get("categories"), list):
        parts.append(("qa.json: categories", qa["categories"]))
    for name, obj in parts:
        for path, _key, s in walk(obj, name):
            if s is None:
                continue
            if m := _NOTE_REMARK.search(s):
                errors.append(f"{path}: vault-internal remark {m.group(0)!r} (not about the data): {s[:60]!r}")
            elif m := _FILE_NAME.search(s):
                warnings.append(f"{path}: names the internal file {m.group(0)!r}, which readers see in the site's "
                                f"help texts; reword it in the engine's export: {s[:60]!r}")
    return errors, warnings


def _unknown(where: str, obj: dict, allowed) -> list[str]:
    return [f"{where}: key {k!r} is not in the data contract" for k in obj if k not in allowed]


def _check_list_of_str(where: str, x) -> list[str]:
    if not isinstance(x, list) or not all(isinstance(s, str) for s in x):
        return [f"{where} must be a list of strings"]
    errs = []
    if len(x) > MAX_LIST_ITEMS:
        errs.append(f"{where}: {len(x)} items (max {MAX_LIST_ITEMS})")
    words = sum(word_count(s) for s in x)
    if words > MAX_LIST_WORDS:
        errs.append(f"{where}: {words} words in one list (max {MAX_LIST_WORDS})")
    return errs


# the site labels arbitration flags "under review"; a note that still says "disputed" contradicts its own badge
_OLD_FLAG_WORD = re.compile(r"(?i)\bdisputed\b")


def _check_dispute(where: str, d, scoped: bool) -> list[str]:
    if not isinstance(d, dict):
        return [f"{where}: dispute must be an object"]
    errs = _unknown(where, d, VALUE_DISPUTE_KEYS if scoped else PAPER_DISPUTE_KEYS)
    if isinstance(d.get("note"), str) and _OLD_FLAG_WORD.search(d["note"]):
        errs.append(f"{where}: dispute note says 'disputed'; the site calls these flags 'under review'")
    if d.get("class") not in DISPUTE_CLASSES:
        errs.append(f"{where}: dispute class {d.get('class')!r} not one of {sorted(DISPUTE_CLASSES)}")
    if not isinstance(d.get("note"), str) or not d["note"].strip():
        errs.append(f"{where}: dispute note missing")
    if not _str_or_none(d.get("item")):
        errs.append(f"{where}: dispute item must be a string")
    if scoped:
        if d.get("scope") not in DISPUTE_SCOPES:
            errs.append(f"{where}: dispute scope {d.get('scope')!r} not one of {sorted(DISPUTE_SCOPES)}")
        if not _str_or_none(d.get("arbiters")):
            errs.append(f"{where}: dispute arbiters must be a string or null")
        if d.get("weak") is not None and not isinstance(d.get("weak"), bool):
            errs.append(f"{where}: dispute weak must be true, false or null")
        if d.get("n_flags") is not None and not _is_int(d.get("n_flags")):
            errs.append(f"{where}: dispute n_flags must be an integer or null")
    else:
        if not isinstance(d.get("field"), str):
            errs.append(f"{where}: paper dispute needs a field")
        if d.get("scope") is not None and d.get("scope") not in PAPER_DISPUTE_SCOPES:
            errs.append(f"{where}: dispute scope {d.get('scope')!r} not one of {sorted(PAPER_DISPUTE_SCOPES)}")
    return errs


def _check_conditions(where: str, c) -> list[str]:
    if not isinstance(c, dict):
        return [f"{where}: conditions must be an object"]
    errs = _unknown(f"{where} conditions", c, set(COND_NUMERIC) | set(COND_STR) | set(COND_BOOL))
    errs += [f"{where}: conditions.{k} must be a number, a [min, max] pair or null"
             for k in COND_NUMERIC if not _num_or_range(c.get(k))]
    errs += [f"{where}: conditions.{k} must be a string or null" for k in COND_STR if not _str_or_none(c.get(k))]
    errs += [f"{where}: conditions.{k} must be true, false or null"
             for k in COND_BOOL if c.get(k) is not None and not isinstance(c.get(k), bool)]
    return errs


def _figure_id_ok(x) -> bool:
    return isinstance(x, str) and len(x) <= MAX_FIGURE_ID_CHARS and _FIGURE_ID.fullmatch(x) is not None


def _check_digitised_value(where: str, v: dict) -> list[str]:
    """A value read off a figure (provenance "digitized"): its 'digitised' object, and what the record itself must
    then say: no quote (quote_status "figure"), its figure and page, and no flag on the number (its own review status
    is digitised.status: approved by the owner, or under review). A flag on the setup of its run is served with it,
    as with every other value of that run."""
    d = v.get("digitised")
    if not isinstance(d, dict):
        return [f"{where}: provenance {DIGITIZED!r} needs a 'digitised' object ({', '.join(DIGITISED_KEYS)})"]
    errs = [f"{where}: digitised: missing key {k!r}" for k in DIGITISED_KEYS if k not in d]
    errs += _unknown(f"{where} digitised", d, DIGITISED_KEYS)
    if not _figure_id_ok(d.get("figure_id")):
        errs.append(f"{where}: digitised.figure_id {d.get('figure_id')!r} is not a figure id (letters, digits, _ "
                    f"and -)")
    errs += [f"{where}: digitised.{k} must be a string or null"
             for k in ("panel", "series", "derivation") if not _str_or_none(d.get(k))]
    if not (isinstance(d.get("where"), str) and d["where"].strip()):
        errs.append(f"{where}: digitised.where must say where on the figure the value was read")
    if d.get("method") not in DIGITISE_METHODS:
        errs.append(f"{where}: digitised.method {d.get('method')!r} not one of {sorted(DIGITISE_METHODS)}")
    errs += [f"{where}: digitised.{k} must be a finite number or null"
             for k in ("residual", "plotted", "estimate", "printed") if d.get(k) is not None and not _is_num(d[k])]
    if d.get("status") not in DIGITISED_STATUSES:
        errs.append(f"{where}: digitised.status {d.get('status')!r} not one of {sorted(DIGITISED_STATUSES)}")
    if d.get("pass") not in DIGITISED_PASSES:
        errs.append(f"{where}: digitised.pass {d.get('pass')!r} not one of {sorted(DIGITISED_PASSES)}")
    if not _str_or_none(d.get("note")):
        errs.append(f"{where}: digitised.note must be a string or null")
    for path, _key, text in walk(d, f"{where} digitised"):
        if text is not None and (m := _IMAGE_REF.search(text) or _LINK.search(text)):
            errs.append(f"{path}: {m.group(0)!r} looks like a path or link to an image or a PDF (never served)")
    if v["quote"] is not None:
        errs.append(f"{where}: a digitised value has no quote (it was read off a figure)")
    if v.get("quote_status") != QUOTE_STATUS_FIGURE:
        errs.append(f"{where}: a digitised value needs quote_status {QUOTE_STATUS_FIGURE!r}")
    if not (isinstance(v["figure"], str) and v["figure"].strip()):
        errs.append(f"{where}: a digitised value needs its figure")
    if not _is_int(v.get("page")):
        errs.append(f"{where}: a digitised value needs the page of its figure")
    if v["disputed"] is not False and (v.get("dispute") or {}).get("scope") not in ("condition", "record"):
        errs.append(f"{where}: a digitised value carries only a flag on its run's setup (scope condition or record), "
                    "never one on the number (its own review status is digitised.status)")
    return errs


def check_value(i: int, v, fields: set[str]) -> list[str]:
    if not isinstance(v, dict):
        return [f"values.json[{i}]: not an object"]
    where = f"values.json[{i}] ({v.get('id')!r})"
    errs = [f"{where}: missing key {k!r}" for k in VALUE_KEYS if k not in v]
    if errs:
        return errs
    errs = _unknown(where, v, set(VALUE_KEYS) | set(VALUE_OPTIONAL))
    if not isinstance(v["id"], str) or not v["id"]:
        errs.append(f"{where}: id must be a non-empty string")
    if not isinstance(v["doc_id"], str) or not v["doc_id"]:
        errs.append(f"{where}: doc_id must be a non-empty string")
    errs += [f"{where}: {k} must be a string or null" for k in VALUE_STR_OR_NULL if not _str_or_none(v.get(k))]
    digitized = v["provenance"] == DIGITIZED
    status = v.get("quote_status")
    if status is not None:
        if status == QUOTE_STATUS_FIGURE:
            if not digitized:
                errs.append(f"{where}: quote_status {QUOTE_STATUS_FIGURE!r} is only for a digitised value")
        elif status not in QUOTE_STATUS:
            errs.append(f"{where}: quote_status {status!r} not one of {sorted(QUOTE_STATUS)}")
        if v["quote"] is not None:
            errs.append(f"{where}: quote_status is only for a value without a quote")
    if digitized:
        errs += _check_digitised_value(where, v)
    elif "digitised" in v:
        errs.append(f"{where}: a 'digitised' object belongs to a value of provenance {DIGITIZED!r} only "
                    f"(this one is {v['provenance']!r})")
    src = v.get("quote_source")
    if src is not None and (src not in QUOTE_SOURCES or not isinstance(v["quote"], str)):
        errs.append(f"{where}: quote_source {src!r} must be one of {sorted(QUOTE_SOURCES)} and come with a quote")
    if v.get("quote_column") is not None and src != "table":
        errs.append(f"{where}: quote_column belongs to a table-cell quote only")
    if isinstance(v["quote"], str) and isinstance(v.get("quote_column"), str) and (
            n := quote_word_estimate(v["quote_column"] + " " + v["quote"])) > MAX_WORDS:
        errs.append(f"{where}: quote and its column header together about {n} words (max {MAX_WORDS})")
    if "merged_ids" in v and _check_list_of_str("merged_ids", v["merged_ids"]):
        errs.append(f"{where}: merged_ids must be a short list of value ids")
    if isinstance(v["quote"], str) and (n := quote_word_estimate(v["quote"])) > MAX_WORDS:
        errs.append(f"{where}: quote of about {n} words (max {MAX_WORDS}; letter runs over {SPACELESS_RUN} characters "
                    f"are words whose spaces the text layer lost): {v['quote'][:60]!r}")
    if isinstance(v["unit"], str) and (why := unit_problem(v["unit"])):
        errs.append(f"{where}: unit {v['unit']!r} looks cut from a sentence ({why})")
    # dopant: one string, or a list of strings for a co-doped electrode (["Sb", "Er", "Gd"]); the site joins the list.
    if not _str_or_none(v["dopant"]) and _check_list_of_str("dopant", v["dopant"]):
        errs.append(f"{where}: dopant must be a string, a short list of strings or null")
    if v["doi"] is not None and not _doi_ok(v["doi"]):
        errs.append(f"{where}: DOI {v['doi']!r} does not start with '10.'")
    if v["year"] is not None and not _is_int(v["year"]):
        errs.append(f"{where}: year must be an integer or null")
    for k in ("value", "value_min", "value_max"):
        if v[k] is not None and not _is_num(v[k]):
            errs.append(f"{where}: {k} must be a finite number or null")
    if not isinstance(v["value_text"], str):
        errs.append(f"{where}: value_text must be a string")
    for k in ("page", "quote_page"):
        if v.get(k) is not None and not _is_int(v[k]):
            errs.append(f"{where}: {k} must be an integer or null")
    errs += _check_conditions(where, v["conditions"])
    if v["field"] != "other" and v["field"] not in fields:
        errs.append(f"{where}: field {v['field']!r} is neither a meta.fields key nor 'other'")
    if v["provenance"] not in PROVENANCE:
        errs.append(f"{where}: provenance {v['provenance']!r} not one of {sorted(PROVENANCE)}")
    for k in ("headline", "disputed"):
        if not isinstance(v[k], bool):
            errs.append(f"{where}: {k} must be true or false")
    if (v["disputed"] is True and v["dispute"] is None) or (v["disputed"] is False and v["dispute"] is not None):
        errs.append(f"{where}: disputed and dispute disagree")
    if v["dispute"] is not None:
        errs += _check_dispute(where, v["dispute"], scoped=True)
    return errs


def _check_authors(where: str, authors) -> list[str]:
    """papers.authors: a list of short name strings, or null. Names are metadata, not text from the paper."""
    if authors is None:
        return []
    if not isinstance(authors, list) or not all(isinstance(a, str) for a in authors):
        return [f"{where}: authors must be a list of strings"]
    errs = []
    if len(authors) > MAX_AUTHORS:
        errs.append(f"{where}: authors has {len(authors)} names (max {MAX_AUTHORS})")
    long = [a for a in authors if len(a) > MAX_AUTHOR_CHARS or word_count(a) > MAX_AUTHOR_WORDS]
    if long:
        errs.append(f"{where}: author {long[0][:40]!r} is not a short name "
                    f"(max {MAX_AUTHOR_WORDS} words, {MAX_AUTHOR_CHARS} characters)")
    words = sum(word_count(a) for a in authors)
    if words > MAX_AUTHORS_WORDS:
        errs.append(f"{where}: authors has {words} words in all (max {MAX_AUTHORS_WORDS})")
    if any(not a.strip() for a in authors):
        errs.append(f"{where}: authors has an empty name")
    return errs


def check_paper(i: int, p) -> list[str]:
    if not isinstance(p, dict):
        return [f"papers.json[{i}]: not an object"]
    where = f"papers.json[{i}] ({p.get('doc_id')!r})"
    errs = [f"{where}: missing key {k!r}" for k in PAPER_KEYS if k not in p]
    if errs:
        return errs
    errs = _unknown(where, p, set(PAPER_KEYS) | set(PAPER_OPTIONAL))
    if "authors" in p:
        errs += _check_authors(where, p["authors"])
    if not isinstance(p["doc_id"], str) or not p["doc_id"]:
        errs.append(f"{where}: doc_id must be a non-empty string")
    if p["doi"] is not None and not _doi_ok(p["doi"]):
        errs.append(f"{where}: DOI {p['doi']!r} does not start with '10.'")
    for k in ("title", "first_author", "journal"):
        if not _str_or_none(p[k]):
            errs.append(f"{where}: {k} must be a string or null")
    if p["year"] is not None and not _is_int(p["year"]):
        errs.append(f"{where}: year must be an integer or null")
    if p["type"] not in PAPER_TYPES:
        errs.append(f"{where}: type {p['type']!r} not one of {sorted(PAPER_TYPES)}")
    if not isinstance(p["adjacent"], bool):
        errs.append(f"{where}: adjacent must be true or false")
    for k in PAPER_LISTS:
        errs += _check_list_of_str(f"{where}: {k}", p[k])
    for k in ("n_values", "n_disputed"):
        if not _is_int(p[k]):
            errs.append(f"{where}: {k} must be an integer")
    if not isinstance(p["disputes"], list):
        errs.append(f"{where}: disputes must be a list")
    else:
        if len(p["disputes"]) > MAX_LIST_ITEMS:
            errs.append(f"{where}: {len(p['disputes'])} disputes (max {MAX_LIST_ITEMS})")
        for j, d in enumerate(p["disputes"]):
            errs += _check_dispute(f"{where}.disputes[{j}]", d, scoped=False)
    return errs


def _check_descriptions(meta: dict) -> list[str]:
    """meta.columns (column key → one sentence) and meta.condition_fields (key → {unit, description}), both optional.

    Only the contract's keys: a column or condition the site does not know would never be shown."""
    errs = []
    cols = meta.get("columns")
    if "columns" in meta:
        if not isinstance(cols, dict) or not all(isinstance(v, str) for v in cols.values()):
            errs.append("meta.json: columns must map column keys to strings")
        else:
            errs += [f"meta.json: columns.{k} is not one of {list(META_COLUMNS)}"
                     for k in cols if k not in META_COLUMNS]
    cf = meta.get("condition_fields")
    if "condition_fields" in meta:
        if not (isinstance(cf, dict) and all(
                isinstance(f, dict) and set(f) <= {"unit", "description"} and all(_str_or_none(x) for x in f.values())
                for f in cf.values())):
            errs.append("meta.json: condition_fields must map condition keys to {unit, description} objects of strings")
        else:
            errs += [f"meta.json: condition_fields.{k} is not one of {list(META_CONDITION_FIELDS)}"
                     for k in cf if k not in META_CONDITION_FIELDS]
            for k, f in cf.items():
                if isinstance(f.get("unit"), str) and (why := unit_problem(f["unit"])):
                    errs.append(f"meta.json: condition_fields.{k}.unit {f['unit']!r} looks cut from a sentence ({why})")
    return errs


def qa_stub(meta) -> dict:
    """The qa.json written when an export has none: no categories (the Methods page says the QA report is not
    available), tied to the export's snapshot so it can never pass for a summary of another one."""
    snap = meta.get("generated_at") if isinstance(meta, dict) and isinstance(meta.get("generated_at"), str) else None
    return {"generated_at": None, "generator": QA_STUB_GENERATOR, "report": None, "categories": None, "snapshot": snap}


def qa_stub_bytes(meta) -> bytes:
    return (json.dumps(qa_stub(meta), ensure_ascii=False, indent=1) + "\n").encode("utf-8")


def is_qa_stub(qa) -> bool:
    return isinstance(qa, dict) and qa.get("categories") is None and qa.get("generator") == QA_STUB_GENERATOR


def check_qa(qa, meta=None) -> list[str]:
    """dataset/qa.json, the engine's QA summary: counts per category and a link to the report; never examples. It must
    describe the export it is served with: snapshot (and n_values / n_papers, when given) match meta.json. The sync
    tool's stub (categories null, report null) says there is no summary for this snapshot."""
    if not isinstance(qa, dict):
        return ["qa.json: must be an object"]
    stub = is_qa_stub(qa)
    errs = [f"qa.json: missing key {k!r}" for k in QA_KEYS if k not in qa]
    errs += _unknown("qa.json", qa, set(QA_KEYS) | set(QA_OPTIONAL))
    for k in ("generated_at", "generator", "vault_commit", "snapshot"):
        if k in qa and not _str_or_none(qa[k]):
            errs.append(f"qa.json: {k} must be a string")
    for k in ("n_values", "n_papers"):
        if k in qa and not _is_int(qa[k]):
            errs.append(f"qa.json: {k} must be an integer")
    if isinstance(meta, dict):
        snap, gen = qa.get("snapshot"), meta.get("generated_at")
        if isinstance(snap, str) and isinstance(gen, str) and snap != gen:
            errs.append(f"qa.json: snapshot {snap!r} is not this export's meta.generated_at {gen!r}: the QA summary "
                        f"describes another export (re-run the engine's QA report)")
        for k in ("n_values", "n_papers"):
            if _is_int(qa.get(k)) and _is_int(meta.get(k)) and qa[k] != meta[k]:
                errs.append(f"qa.json: {k} {qa[k]} but meta.json has {meta[k]}: the QA summary describes another "
                            f"export")
    report = qa.get("report")
    if "report" in qa and not (stub and report is None) and not (
            isinstance(report, str) and re.fullmatch(r"/[A-Za-z0-9._/-]*", report)
            and not report.startswith("//") and ".." not in report):
        errs.append(f"qa.json: report must be a path on this site such as /site/qa/REPORT.md, not {report!r}")
    cats = qa.get("categories")
    if "categories" in qa and not (stub and cats is None):
        if not isinstance(cats, list):
            errs.append("qa.json: categories must be a list")
        else:
            if len(cats) > MAX_QA_CATEGORIES:
                errs.append(f"qa.json: {len(cats)} categories (max {MAX_QA_CATEGORIES})")
            keys = Counter(c["key"] for c in cats if isinstance(c, dict) and isinstance(c.get("key"), str))
            errs += [f"qa.json: category key {k!r} repeats" for k, n in keys.items() if n > 1]
            for j, c in enumerate(cats):
                where = f"qa.json: categories[{j}]"
                if not isinstance(c, dict):
                    errs.append(f"{where} must be an object")
                    continue
                errs += [f"{where}: missing key {k!r}" for k in QA_CATEGORY_KEYS if k not in c]
                errs += _unknown(where, c, set(QA_CATEGORY_KEYS))
                if not (isinstance(c.get("key"), str) and re.fullmatch(r"[a-z][a-z0-9_]{0,40}", c["key"])):
                    errs.append(f"{where}: key must be a short snake_case name")
                if not (isinstance(c.get("label"), str) and c["label"].strip()):
                    errs.append(f"{where}: label must be a non-empty string")
                if not (_is_int(c.get("count")) and c["count"] >= 0):
                    errs.append(f"{where}: count must be a non-negative integer")
    return errs


def check_meta(meta) -> list[str]:
    if not isinstance(meta, dict):
        return ["meta.json: must be an object"]
    errs = [f"meta.json: missing key {k!r}" for k in META_KEYS if k not in meta]
    errs += _unknown("meta.json", meta, set(META_KEYS) | set(META_INT_EXTRAS) | set(META_STR_EXTRAS)
                     | set(META_OTHER_EXTRAS) | set(META_DESC_EXTRAS) | set(META_COUNT_MAPS))
    errs += _check_descriptions(meta)
    for k in ("generated_at", "generator", "ontology_version", "disclaimer", *META_STR_EXTRAS):
        if k in meta and not isinstance(meta[k], str):
            errs.append(f"meta.json: {k} must be a string")
    if "vault_commit" in meta and not _str_or_none(meta["vault_commit"]):
        errs.append("meta.json: vault_commit must be a string or null")
    for k in ("n_papers", "n_papers_with_values", "n_values", "n_disputed", *META_INT_EXTRAS):
        if k in meta and not _is_int(meta[k]):
            errs.append(f"meta.json: {k} must be an integer")
    if _is_int(meta.get("n_proposals_held")) and meta["n_proposals_held"] < 0:
        errs.append("meta.json: n_proposals_held must not be negative")
    fields = meta.get("fields")
    if "fields" in meta and not (isinstance(fields, dict) and all(
            isinstance(f, dict) and set(f) <= {"unit", "description"} and all(_str_or_none(x) for x in f.values())
            for f in fields.values())):
        errs.append("meta.json: fields must map field keys to {unit, description} objects of strings")
    elif isinstance(fields, dict):
        for k, f in fields.items():
            if isinstance(f.get("unit"), str) and (why := unit_problem(f["unit"])):
                errs.append(f"meta.json: fields.{k}.unit {f['unit']!r} looks cut from a sentence ({why})")
    for k in META_COUNT_MAPS:
        if k in meta and not (isinstance(meta[k], dict) and all(_is_int(n) for n in meta[k].values())
                              and set(meta[k]) <= QUOTE_SOURCES | {"prose"}):
            errs.append(f"meta.json: {k} must map quote sources to integers")
    vpf = meta.get("values_per_field")
    if "values_per_field" in meta and not (isinstance(vpf, dict) and all(_is_int(n) for n in vpf.values())):
        errs.append("meta.json: values_per_field must map field keys to integers")
    for k in ("flag_batch", "build"):
        if k in meta and not (isinstance(meta[k], dict) and all(_scalar(x) for x in meta[k].values())):
            errs.append(f"meta.json: {k} must be an object of numbers, strings and booleans")
    if "excluded_notes" in meta:
        errs += _check_list_of_str("meta.json: excluded_notes", meta["excluded_notes"])
    return errs


def _words_ok(where: str, s) -> list[str]:
    """A string taken from the figure (an axis title, a legend entry, a category) is at most 25 words."""
    if isinstance(s, str) and (n := word_count(s)) > MAX_WORDS:
        return [f"{where}: string of {n} words (max {MAX_WORDS}): {s[:60]!r}…"]
    return []


def check_figure_strings(name: str, obj) -> list[str]:
    """Every key and string of figures.json: no key named like full text, no string over 400 characters, none that
    looks like a path or link to an image or a PDF, and no link at all (the pages build the DOI link themselves).
    The 25-word cap on what was taken from the figure is applied field by field (check_figure)."""
    errors = []
    for path, key, s in walk(obj, name):
        if key is not None:
            key = str(key)
            if key_forbidden(key):
                errors.append(f"{path}: key {key!r} is not allowed (no full text, abstracts, PDFs or page text)")
            if len(key) > MAX_KEY_CHARS:
                errors.append(f"{path}: key of {len(key)} characters is too long: {key[:40]!r}…")
            if DAMAGED in key:
                errors.append(f"{path}: U+FFFD in a key, a letter lost before the export (correct it in the engine)")
        if s is not None:
            if len(s) > MAX_CHARS:
                errors.append(f"{path}: string of {len(s)} characters (max {MAX_CHARS}): {s[:40]!r}…")
            if m := _IMAGE_REF.search(s):
                errors.append(f"{path}: {m.group(0)!r} looks like a path or link to an image or a PDF (never served): "
                              f"{s[:60]!r}")
            elif m := _LINK.search(s):
                errors.append(f"{path}: {m.group(0)!r} is a link; figures.json carries none: {s[:60]!r}")
            if DAMAGED in s:
                errors.append(f"{path}: U+FFFD, a letter lost before the export (correct it in the engine): {s[:60]!r}")
    return errors


def _check_axis(where: str, a, required: bool) -> list[str]:
    if a is None and not required:
        return []
    if not isinstance(a, dict):
        return [f"{where} must be an axis object ({', '.join(AXIS_KEYS)})" + ("" if required else " or null")]
    errs = [f"{where}: missing key {k!r}" for k in AXIS_KEYS if k not in a]
    errs += _unknown(where, a, AXIS_KEYS)
    errs += [f"{where}: {k} must be a string or null" for k in ("title", "unit", "how") if not _str_or_none(a.get(k))]
    errs += _words_ok(f"{where}.title", a.get("title")) + _words_ok(f"{where}.unit", a.get("unit"))
    if a.get("scale") not in AXIS_SCALES:
        errs.append(f"{where}: scale {a.get('scale')!r} not one of {sorted(AXIS_SCALES)}")
    rng = a.get("range")
    if rng is not None and not (isinstance(rng, list) and len(rng) == 2 and all(_is_num(x) for x in rng)):
        errs.append(f"{where}: range must be [number, number] or null")
    elif rng is not None and a.get("scale") == "log" and min(rng) <= 0:
        errs.append(f"{where}: the range of a log axis must be positive")
    return errs


def _check_point(where: str, pt, x_scale) -> str | None:
    if not (isinstance(pt, list) and len(pt) == 4):
        return f"{where} must be [x, y, residual, code]"
    x, y, residual, code = pt
    if isinstance(x, str):
        if not x.strip() or word_count(x) > MAX_WORDS:
            return f"{where}: x must be a number or a category of at most {MAX_WORDS} words"
        if x_scale != "category":
            return f"{where}: x is the category {x[:30]!r} but the x axis is not a category axis"
    elif not _is_num(x):
        return f"{where}: x must be a number or a category string"
    if not _is_num(y):
        return f"{where}: y must be a finite number"
    if residual is not None and not _is_num(residual):
        return f"{where}: residual must be a finite number or null"
    if not (_is_int(code) and code in POINT_CODES):
        return f"{where}: code {code!r} not one of {list(POINT_CODES)} (accepted, flagged, reading only)"
    return None


def _check_panel(where: str, p) -> list[str]:
    if not isinstance(p, dict):
        return [f"{where}: not an object"]
    errs = [f"{where}: missing key {k!r}" for k in PANEL_KEYS if k not in p]
    if errs:
        return errs
    errs = _unknown(where, p, PANEL_KEYS)
    for k in ("panel", "kind"):
        if not _str_or_none(p[k]):
            errs.append(f"{where}: {k} must be a string or null")
        errs += _words_ok(f"{where}.{k}", p[k])
    errs += _check_axis(f"{where}.x", p["x"], True) + _check_axis(f"{where}.y", p["y"], True)
    errs += _check_axis(f"{where}.y2", p["y2"], False)
    x_scale = p["x"].get("scale") if isinstance(p["x"], dict) else None
    if not isinstance(p["series"], list):
        return errs + [f"{where}: series must be a list"]
    if len(p["series"]) > MAX_SERIES:
        errs.append(f"{where}: {len(p['series'])} series (max {MAX_SERIES})")
    for j, s in enumerate(p["series"]):
        sw = f"{where}.series[{j}]"
        if not isinstance(s, dict):
            errs.append(f"{sw}: not an object")
            continue
        missing = [f"{sw}: missing key {k!r}" for k in SERIES_KEYS if k not in s]
        if missing:
            errs += missing
            continue
        errs += _unknown(sw, s, SERIES_KEYS)
        if not isinstance(s["label"], str):
            errs.append(f"{sw}: label must be a string")
        errs += _words_ok(f"{sw}.label", s["label"])
        if s["axis"] not in SERIES_AXES:
            errs.append(f"{sw}: axis {s['axis']!r} not one of {sorted(SERIES_AXES)}")
        elif s["axis"] == "y2" and p["y2"] is None:
            errs.append(f"{sw}: axis 'y2' but the panel has no y2 axis")
        if s["method"] not in DIGITISE_METHODS:
            errs.append(f"{sw}: method {s['method']!r} not one of {sorted(DIGITISE_METHODS)}")
        if not isinstance(s["points"], list):
            errs.append(f"{sw}: points must be a list")
            continue
        if len(s["points"]) > MAX_POINTS:
            errs.append(f"{sw}: {len(s['points'])} points (max {MAX_POINTS})")
        for k, pt in enumerate(s["points"]):
            if why := _check_point(f"{sw}.points[{k}]", pt, x_scale):
                errs.append(why)
                break                       # one per series is enough to refuse the export
    return errs


def _check_proposal(where: str, pr) -> list[str]:
    if not isinstance(pr, dict):
        return [f"{where}: not an object"]
    errs = [f"{where}: missing key {k!r}" for k in PROPOSAL_KEYS if k not in pr]
    if errs:
        return errs
    errs = _unknown(where, pr, PROPOSAL_KEYS)
    if pr["id"] is not None and not (isinstance(pr["id"], str) and pr["id"]):
        errs.append(f"{where}: id must be a value id or null")
    if not (isinstance(pr["what"], str) and pr["what"].strip()):
        errs.append(f"{where}: what must say what is proposed")
    for k in ("unit", "field", "quantity", "where", "derivation"):
        if not _str_or_none(pr[k]):
            errs.append(f"{where}: {k} must be a string or null")
    for k in ("what", "quantity", "where", "unit", "field"):          # taken from the figure or naming a part of it
        errs += _words_ok(f"{where}.{k}", pr[k])
    for k in ("value", "estimate", "printed"):
        if pr[k] is not None and not _is_num(pr[k]):
            errs.append(f"{where}: {k} must be a finite number or null")
    if pr["method"] is not None and pr["method"] not in DIGITISE_METHODS:
        errs.append(f"{where}: method {pr['method']!r} not one of {sorted(DIGITISE_METHODS)} or null")
    if not (isinstance(pr["status"], str) and pr["status"].strip() and word_count(pr["status"]) <= 6):
        errs.append(f"{where}: status must be a short string")
    if not (isinstance(pr["reasons"], list) and all(isinstance(r, str) for r in pr["reasons"])):
        errs.append(f"{where}: reasons must be a list of strings")
    elif len(pr["reasons"]) > MAX_REASONS:
        errs.append(f"{where}: {len(pr['reasons'])} reasons (max {MAX_REASONS})")
    return errs


def check_figure(i: int, f, doc_ids) -> list[str]:
    if not isinstance(f, dict):
        return [f"figures.json: figures[{i}]: not an object"]
    where = f"figures.json: figures[{i}] ({f.get('id')!r})"
    errs = [f"{where}: missing key {k!r}" for k in FIGURE_KEYS if k not in f]
    if errs:
        return errs
    errs = _unknown(where, f, FIGURE_KEYS)
    if not _figure_id_ok(f["id"]):
        errs.append(f"{where}: id must be letters and digits joined by _ or - (at most {MAX_FIGURE_ID_CHARS} "
                    f"characters): it is part of an address and of a file name")
    elif f["csv"] != f"{SERIES_DIR}/{f['id']}.csv":
        errs.append(f"{where}: csv must be '{SERIES_DIR}/{f['id']}.csv', not {f['csv']!r}")
    if not (isinstance(f["doc_id"], str) and f["doc_id"] in doc_ids):
        errs.append(f"{where}: doc_id {f['doc_id']!r} has no record in papers.json")
    if not (isinstance(f["figure"], str) and f["figure"].strip()):
        errs.append(f"{where}: figure must be the figure's label, e.g. 'Fig. 10'")
    errs += _words_ok(f"{where}.figure", f["figure"])
    if f["page"] is not None and not _is_int(f["page"]):
        errs.append(f"{where}: page must be an integer or null")
    if f["source"] not in FIGURE_SOURCES:
        errs.append(f"{where}: source {f['source']!r} not one of {sorted(FIGURE_SOURCES)}")
    if f["status"] not in FIGURE_STATUS:
        errs.append(f"{where}: status {f['status']!r} not one of {sorted(FIGURE_STATUS)}")
    errs += [f"{where}: {k} must be a non-negative integer"
             for k in FIGURE_COUNTS if not (_is_int(f[k]) and f[k] >= 0)]
    if not _str_or_none(f["reason"]):
        errs.append(f"{where}: reason must be a string or null")
    if not isinstance(f["panels"], list):
        errs.append(f"{where}: panels must be a list")
    else:
        if len(f["panels"]) > MAX_PANELS:
            errs.append(f"{where}: {len(f['panels'])} panels (max {MAX_PANELS})")
        for j, p in enumerate(f["panels"]):
            errs += _check_panel(f"{where}.panels[{j}]", p)
    if not isinstance(f["proposals"], list):
        errs.append(f"{where}: proposals must be a list")
    else:
        if len(f["proposals"]) > MAX_PROPOSALS:
            errs.append(f"{where}: {len(f['proposals'])} proposals (max {MAX_PROPOSALS})")
        for j, pr in enumerate(f["proposals"]):
            errs += _check_proposal(f"{where}.proposals[{j}]", pr)
    return errs


def figure_list(figures) -> list[dict]:
    """The figure records of a parsed figures.json ([] when it is not shaped as one)."""
    if isinstance(figures, dict) and isinstance(figures.get("figures"), list):
        return [f for f in figures["figures"] if isinstance(f, dict)]
    return []


def check_figures(figures, doc_ids) -> list[str]:
    """figures.json: {generated_at, figures: [...]}, every figure of a known paper, ids unique."""
    if not isinstance(figures, dict):
        return ["figures.json: must be an object"]
    errs = [f"figures.json: missing key {k!r}" for k in ("generated_at", "figures") if k not in figures]
    errs += _unknown("figures.json", figures, ("generated_at", "figures"))
    if "generated_at" in figures and not isinstance(figures["generated_at"], str):
        errs.append("figures.json: generated_at must be a string")
    figs = figures.get("figures")
    if "figures" in figures and not isinstance(figs, list):
        errs.append("figures.json: figures must be a list")
    elif isinstance(figs, list):
        if len(figs) > MAX_FIGURES:
            errs.append(f"figures.json: {len(figs)} figures (max {MAX_FIGURES})")
        for i, f in enumerate(figs):
            errs += check_figure(i, f, doc_ids)
        ids = Counter(f["id"] for f in figs if isinstance(f, dict) and isinstance(f.get("id"), str))
        errs += [f"figures.json: duplicate figure id {i!r} ({n}×)" for i, n in ids.items() if n > 1]
    errs += check_figure_strings("figures.json", figures)
    errs += check_vault_remarks("figures.json", figures)
    return errs


def check_series_csv(name: str, raw: bytes, fig: dict | None = None) -> list[str]:
    """One series/<figure id>.csv: UTF-8, the contract's header, 13 cells a row, no cell longer than a served string,
    nothing that looks like a path or link to an image or a PDF, and the figure's own doc_id in every row."""
    where = f"{SERIES_DIR}/{name}"
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return [f"{where}: not UTF-8 text"]
    if "\x00" in text:
        return [f"{where}: not a text file"]
    try:
        rows = [r for r in csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline="")) if r]
    except csv.Error as e:
        return [f"{where}: not a CSV file ({e})"]
    if not rows or tuple(rows[0]) != SERIES_CSV_HEADER:
        return [f"{where}: the header must be {','.join(SERIES_CSV_HEADER)}"]
    errs = []
    if len(rows) - 1 > MAX_CSV_ROWS:
        errs.append(f"{where}: {len(rows) - 1} rows (max {MAX_CSV_ROWS})")
    doc = fig.get("doc_id") if isinstance(fig, dict) else None
    for n, row in enumerate(rows[1:], start=2):
        if len(errs) >= 5:
            break
        if len(row) != len(SERIES_CSV_HEADER):
            errs.append(f"{where}: row {n} has {len(row)} cells (the header has {len(SERIES_CSV_HEADER)})")
            continue
        for col, cell in zip(SERIES_CSV_HEADER, row, strict=True):
            if len(cell) > MAX_CHARS or word_count(cell) > MAX_WORDS:
                errs.append(f"{where}: row {n}, {col}: a cell of {word_count(cell)} words, {len(cell)} characters "
                            f"(max {MAX_WORDS} words, {MAX_CHARS} characters)")
            if m := _IMAGE_REF.search(cell) or _LINK.search(cell):
                errs.append(f"{where}: row {n}, {col}: {m.group(0)!r} looks like a path or link (never served)")
            if DAMAGED in cell:
                errs.append(f"{where}: row {n}, {col}: U+FFFD, a letter lost before the export (correct it in the "
                            f"engine): {cell[:60]!r}")
        if doc is not None and row[0] != doc:
            errs.append(f"{where}: row {n}: doc_id {row[0]!r} is not the figure's paper {doc!r}")
    return errs


def check_series(figures, series: dict[str, bytes]) -> list[str]:
    """series/ holds exactly one CSV per figure of figures.json, named <figure id>.csv, and nothing else."""
    errors = []
    wanted = {f"{f['id']}.csv": f for f in figure_list(figures) if _figure_id_ok(f.get("id"))}
    for name in sorted(set(series) - set(wanted)):
        errors.append(f"{SERIES_DIR}/{name}: no figure of figures.json names this file; {SERIES_DIR}/ may hold only "
                      f"the figures' CSV files (delete it or re-export)")
    for name, fig in sorted(wanted.items()):
        if name not in series:
            errors.append(f"{SERIES_DIR}/{name}: missing (figure {fig['id']!r} names it)")
        else:
            errors += check_series_csv(name, series[name], fig)
    return errors


def check_digitised(values, meta, figures, series) -> tuple[list[str], list[str]]:
    """(errors, warnings) for what ties the digitised values, figures.json and series/ together. figures: the parsed
    figures.json or None when the export has none; series: {file name: bytes} of series/, or None when the caller did
    not read it (then the CSV files are not checked)."""
    errors: list[str] = []
    warnings: list[str] = []
    digitised = [v for v in values if isinstance(v, dict) and v.get("provenance") == DIGITIZED]
    n_figs_meta = meta.get("n_figures_digitised") if isinstance(meta, dict) else None
    n_vals_meta = meta.get("n_values_digitised") if isinstance(meta, dict) else None
    if _is_int(n_vals_meta) and n_vals_meta != len(digitised):
        errors.append(f"meta.json: n_values_digitised {n_vals_meta} but values.json has {len(digitised)} digitised "
                      f"values")
    if figures is None:
        if digitised:
            errors.append(f"values.json: {len(digitised)} digitised value(s) (e.g. {digitised[0].get('id')!r}) but the "
                          f"export has no figures.json; digitised values come with their figures")
        if _is_int(n_figs_meta) and n_figs_meta > 0:
            errors.append(f"meta.json: n_figures_digitised {n_figs_meta} but the export has no figures.json")
        if series:
            errors.append(f"{SERIES_DIR}/: {len(series)} file(s) but the export has no figures.json (delete the "
                          f"folder or re-export with the digitised figures)")
        return errors, warnings
    figs = figure_list(figures)
    by_id = {f["id"]: f for f in figs if isinstance(f.get("id"), str)}
    for v in digitised:
        d = v.get("digitised")
        fid = d.get("figure_id") if isinstance(d, dict) else None
        if not isinstance(fid, str):
            continue                        # check_value has said so
        if fid not in by_id:
            errors.append(f"values.json ({v.get('id')!r}): digitised.figure_id {fid!r} is not a figure of figures.json")
        elif by_id[fid].get("doc_id") != v.get("doc_id"):
            errors.append(f"values.json ({v.get('id')!r}): figure {fid!r} belongs to {by_id[fid].get('doc_id')!r}, "
                          f"not to the value's paper {v.get('doc_id')!r}")
    value_by_id = {v["id"]: v for v in values if isinstance(v, dict) and isinstance(v.get("id"), str)}
    for f in figs:
        for j, pr in enumerate(f["proposals"] if isinstance(f.get("proposals"), list) else []):
            pid = pr.get("id") if isinstance(pr, dict) else None
            if not isinstance(pid, str):
                continue
            v = value_by_id.get(pid)
            d = v.get("digitised") if v else None
            if v is None:
                errors.append(f"figures.json ({f.get('id')!r}): proposals[{j}].id {pid!r} is not a value of "
                              f"values.json")
            elif v.get("provenance") != DIGITIZED or not isinstance(d, dict) or d.get("figure_id") != f.get("id"):
                errors.append(f"figures.json ({f.get('id')!r}): proposals[{j}].id {pid!r} is not a digitised value of "
                              f"this figure")
    if _is_int(n_figs_meta) and n_figs_meta != len(figs):
        warnings.append(f"meta.json: n_figures_digitised {n_figs_meta}, figures.json has {len(figs)} figures")
    odd = []
    for f in figs:
        pts = [pt for p in (f.get("panels") if isinstance(f.get("panels"), list) else []) if isinstance(p, dict)
               for s in (p.get("series") if isinstance(p.get("series"), list) else []) if isinstance(s, dict)
               for pt in (s.get("points") if isinstance(s.get("points"), list) else [])]
        if _is_int(f.get("points")) and f["points"] != len(pts):
            odd.append(str(f.get("id")))
    if odd:
        warnings.append(f"figures.json: {len(odd)} figure(s) whose 'points' count is not the number of points in their "
                        f"panels (e.g. {odd[0]})")
    if series is not None:
        errors += check_series(figures, series)
    return errors, warnings


def _quote_tokens(q: str) -> tuple[str, ...]:
    """A quote's words, lower case; ellipses and the ' | ' between the cells of a table-row quote are not words."""
    return tuple(t for t in _ZW.sub(" ", q).replace("…", " ").replace("...", " ").lower().split() if t != "|")


def _overlap_in_doc(quotes: dict[tuple, list[str]]) -> tuple[int, list[str]]:
    """(consecutive words rebuilt, value ids) for the longest chain of overlapping quotes in one paper.

    Two windows of one text overlap exactly when the end of one is the start of the other: an edge A → B means A's
    last m ≥ OVERLAP_EDGE words are B's first m words (B not inside A). Chains of edges are followed; a chain longer
    than MAX_WORDS words is a rebuilt passage. A phrase that merely recurs inside two different quotes (repeated
    wording, table rows of 'nd nd nd') is not an overlap."""
    qs = list(quotes)
    by_head: dict[tuple, list[int]] = defaultdict(list)
    for i, t in enumerate(qs):
        by_head[t[:OVERLAP_EDGE]].append(i)
    edges: dict[int, list[tuple[int, int]]] = defaultdict(list)       # a → [(b, words b adds)]
    for a, ta in enumerate(qs):
        for m in range(len(ta) - 1, OVERLAP_EDGE - 1, -1):
            tail = ta[-m:]
            for b in by_head.get(tail[:OVERLAP_EDGE], ()):
                if b != a and len(qs[b]) > m and qs[b][:m] == tail:
                    edges[a].append((b, len(qs[b]) - m))
    best: dict[int, tuple[int, list[int]]] = {}

    def longest(a: int, path: frozenset) -> tuple[int, list[int]]:
        if a in best:
            return best[a]
        ext = (0, [])
        for b, add in edges.get(a, ()):
            if b in path:
                continue
            sub, chain = longest(b, path | {b})
            if add + sub > ext[0]:
                ext = (add + sub, chain)
        best[a] = (ext[0], [a] + ext[1]) if ext[1] or ext[0] else (0, [a])
        return best[a]

    worst: tuple[int, list[str]] = (0, [])
    for a in range(len(qs)):
        extra, chain = longest(a, frozenset({a}))
        span = len(qs[a]) + extra
        if extra and span > MAX_WORDS and span > worst[0]:
            worst = (span, [quotes[qs[i]][0] for i in chain])
    return worst


def check_quote_overlap(values) -> list[str]:
    """The quotes of one paper must not be overlapping windows that, joined, rebuild more than 25 consecutive words.

    Found without the paper's text: chains of quotes where one ends with the next one's first OVERLAP_EDGE or more
    words (see _overlap_in_doc). Identical quotes (two numbers in one sentence) and a quote inside another are fine.
    Quotes that merely sit next to each other without overlapping cannot be seen here; the engine guarantees and
    checks that against the page text (catlab-kb-engine: eval/export/check_against_vault.py --coverage).
    """
    by_doc: dict[str, dict[tuple, list[str]]] = defaultdict(dict)
    for v in values:
        if isinstance(v, dict) and isinstance(v.get("quote"), str) and isinstance(v.get("doc_id"), str):
            toks = _quote_tokens(v["quote"])
            if toks:
                by_doc[v["doc_id"]].setdefault(toks, []).append(str(v.get("id")))
    errors = []
    for doc, quotes in by_doc.items():
        span, ids = _overlap_in_doc(quotes)
        if span:
            errors.append(f"values.json: {doc}: {len(ids)} overlapping quotes ({', '.join(ids[:3])}"
                          f"{', …' if len(ids) > 3 else ''}) together reproduce about {span} consecutive words "
                          f"(max {MAX_WORDS}); keep one quote per passage and set the others to null")
    return errors


def validate(values, papers, meta, qa=None, figures=None, series=None) -> tuple[list[str], list[str]]:
    """(errors, warnings) for one export (qa: the parsed qa.json, or None when there is none; figures: the parsed
    figures.json, or None when the export has no digitised figures; series: {file name: bytes} of series/, or None when
    the caller did not read it). Any error means the export must not be served."""
    errors: list[str] = []
    warnings: list[str] = []
    if not isinstance(values, list):
        return ["values.json: must be a JSON array"], warnings
    if not isinstance(papers, list):
        return ["papers.json: must be a JSON array"], warnings
    errors += check_meta(meta)
    if qa is not None:
        errors += check_qa(qa, meta)
        errors += check_serving_rule("qa.json", qa)
    fields = set(meta["fields"]) if isinstance(meta, dict) and isinstance(meta.get("fields"), dict) else set()
    for name, obj in (("values.json", values), ("papers.json", papers), ("meta.json", meta)):
        errors += check_serving_rule(name, obj)
    for name, obj in (("values.json", values), ("papers.json", papers)):
        errors += check_vault_remarks(name, obj)
    # meta.json's descriptions and qa.json's labels are shown on the pages too (tooltips, Known issues).
    desc_errors, desc_warnings = check_description_remarks(meta, qa)
    errors += desc_errors
    warnings += desc_warnings
    for i, p in enumerate(papers):
        errors += check_paper(i, p)
    for i, v in enumerate(values):
        errors += check_value(i, v, fields)
    errors += check_quote_overlap(values)

    doc_ids = Counter(p.get("doc_id") for p in papers if isinstance(p, dict))
    if figures is not None:
        errors += check_figures(figures, doc_ids)
    dig_errors, dig_warnings = check_digitised(values, meta, figures, series)
    errors += dig_errors
    warnings += dig_warnings
    errors += [f"papers.json: duplicate doc_id {d!r}" for d, n in doc_ids.items() if n > 1]
    ids = Counter(v.get("id") for v in values if isinstance(v, dict))
    errors += [f"values.json: duplicate id {i!r} ({n}×)" for i, n in ids.items() if n > 1]
    dangling = sorted({str(v.get("doc_id")) for v in values if isinstance(v, dict) and v.get("doc_id") not in doc_ids})
    errors += [f"values.json: doc_id {d!r} has no record in papers.json" for d in dangling]

    if isinstance(meta, dict):
        if meta.get("n_values") != len(values):
            errors.append(f"meta.json: n_values {meta.get('n_values')!r} but values.json has {len(values)} records")
        if meta.get("n_papers") != len(papers):
            errors.append(f"meta.json: n_papers {meta.get('n_papers')!r} but papers.json has {len(papers)} records")
        n_disp = sum(1 for v in values if isinstance(v, dict) and v.get("disputed") is True)
        if meta.get("n_disputed") != n_disp:
            warnings.append(f"meta.json: n_disputed {meta.get('n_disputed')!r}, values.json has {n_disp} disputed")
    if not values:
        warnings.append("values.json is empty")
    return errors, warnings


def counts(values, papers) -> dict:
    per_field = Counter(v["field"] for v in values)
    return {
        "papers": len(papers),
        "papers_with_values": len({v["doc_id"] for v in values}),
        "adjacent_papers": sum(1 for p in papers if p.get("adjacent") is True),
        "values": len(values),
        "disputed": sum(1 for v in values if v.get("disputed") is True),
        "cited": sum(1 for v in values if v.get("provenance") == "cited"),
        "digitised": sum(1 for v in values if v.get("provenance") == DIGITIZED),
        "digitised_status": dict(Counter((v.get("digitised") or {}).get("status") for v in values
                                         if v.get("provenance") == DIGITIZED)),
        "with_quote": sum(1 for v in values if v.get("quote")),
        "quote_status": dict(Counter(v["quote_status"] for v in values if v.get("quote_status")).most_common()),
        "paper_level_disputes": sum(len(p.get("disputes") or []) for p in papers),
        "per_field": dict(per_field.most_common()),
    }


def read_dir(src: Path) -> tuple[dict[str, bytes], list[str]]:
    """The raw bytes of the three files (and of qa.json when present), each read exactly once."""
    raw, errors = {}, []
    for name in FILES:
        path = src / name
        if not path.is_file():
            errors.append(f"{path}: missing")
            continue
        raw[name] = path.read_bytes()
    for name in OPTIONAL_FILES:
        if (src / name).is_file():
            raw[name] = (src / name).read_bytes()
    return raw, errors


def read_series(src: Path) -> tuple[dict[str, bytes], list[str]]:
    """({file name: bytes}, errors) for src/series/, each file read exactly once; {} when there is no such folder.
    Anything that is not a plain file (a folder, a link) is an error: nothing is followed out of the export."""
    folder = src / SERIES_DIR
    out: dict[str, bytes] = {}
    errors: list[str] = []
    if folder.is_symlink() or (folder.exists() and not folder.is_dir()):
        return out, [f"{folder}: must be a plain folder"]
    if not folder.is_dir():
        return out, errors
    for path in sorted(folder.iterdir()):
        if path.is_symlink() or not path.is_file():
            errors.append(f"{path}: only plain CSV files belong in {SERIES_DIR}/")
            continue
        out[path.name] = path.read_bytes()
    return out, errors


def parse_all(raw: dict[str, bytes], src: Path) -> tuple[dict, list[str]]:
    data, errors = {}, []
    for name, b in raw.items():
        try:
            data[name] = parse_json(b)
        except (UnicodeDecodeError, ValueError) as e:    # json.JSONDecodeError is a ValueError too
            errors.append(f"{src / name}: not valid JSON ({e})")
    return data, errors


def load_dir(src: Path) -> tuple[dict, list[str]]:
    raw, errors = read_dir(src)
    if errors:
        return {}, errors
    return parse_all(raw, src)


def validate_dir(src: Path) -> tuple[list[str], list[str], dict]:
    """(errors, warnings, data) for a directory holding the three files."""
    data, errors = load_dir(src)
    if errors:
        return errors, [], data
    series, errors = read_series(src)
    if errors:
        return errors, [], data
    errs, warns = validate(data["values.json"], data["papers.json"], data["meta.json"], data.get("qa.json"),
                           data.get(FIGURES_FILE), series)
    return errs, warns, data


def copy_into(raw: dict[str, bytes], dest: Path, series: dict[str, bytes] | None = None) -> None:
    """Write exactly the validated bytes into dest: every file to a temporary file first, then atomic renames.

    figures.json and series/ go together. With figures.json in raw, the series files (series: {file name: bytes}) are
    written to a temporary folder that then replaces dest/series whole, so a series file that is no longer in the
    export is gone. Without it, dest/figures.json and dest/series are removed: an export without digitised figures
    never leaves another export's figures beside its values."""
    dest.mkdir(parents=True, exist_ok=True)
    names = [n for n in (*FILES, *OPTIONAL_FILES) if n in raw]
    with_figures = FIGURES_FILE in raw
    series = dict(series or {}) if with_figures else {}
    tmps: dict[str, str] = {}
    tmp_dirs: list[str] = []
    try:
        for name in names:
            fd, tmp = tempfile.mkstemp(prefix=f".{name}.", dir=dest)
            tmps[name] = tmp
            with os.fdopen(fd, "wb") as out:
                out.write(raw[name])
        new_series = None
        if with_figures:
            new_series = tempfile.mkdtemp(prefix=f".{SERIES_DIR}.", dir=dest)
            tmp_dirs.append(new_series)
            os.chmod(new_series, 0o755)
            for name, data in series.items():
                if Path(name).name != name or name in (".", ".."):
                    raise RuntimeError(f"{name!r} is not a plain file name")
                (Path(new_series) / name).write_bytes(data)
        for name in names:
            os.replace(tmps.pop(name), dest / name)
        live = dest / SERIES_DIR
        if live.is_symlink() or live.is_file():
            live.unlink()
        elif live.is_dir():
            old = tempfile.mkdtemp(prefix=f".{SERIES_DIR}-old.", dir=dest)
            tmp_dirs.append(old)
            os.replace(live, Path(old) / SERIES_DIR)
        if new_series is not None:
            os.replace(new_series, live)
        else:
            (dest / FIGURES_FILE).unlink(missing_ok=True)
    finally:
        for tmp in tmps.values():
            if os.path.exists(tmp):
                os.unlink(tmp)
        for tmp in tmp_dirs:
            shutil.rmtree(tmp, ignore_errors=True)
    for name in names:
        if hashlib.sha256((dest / name).read_bytes()).digest() != hashlib.sha256(raw[name]).digest():
            raise RuntimeError(f"{dest / name} changed while it was being written")
    for name, data in series.items():
        if (dest / SERIES_DIR / name).read_bytes() != data:
            raise RuntimeError(f"{dest / SERIES_DIR / name} changed while it was being written")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("src", nargs="?", default=str(DEFAULT_SRC), help=f"export directory (default {DEFAULT_SRC})")
    ap.add_argument("--dest", default=str(DEST), help="where the site reads its data (default dataset/)")
    ap.add_argument("--check", action="store_true", help="validate SRC only; copy nothing")
    args = ap.parse_args(argv)
    src, dest = Path(args.src).resolve(), Path(args.dest).resolve()

    raw, errors = read_dir(src)          # the only read: what is validated below is what gets copied
    series, series_errors = read_series(src)
    errors += series_errors
    data: dict = {}
    warnings: list[str] = []
    stub = False
    if not errors:
        data, errors = parse_all(raw, src)
    if not errors and "qa.json" not in raw:
        # No QA summary in this export: a stub replaces any older qa.json in the same atomic copy, so the Methods page
        # says "not available" instead of showing another export's counts (and never requests a missing file).
        raw["qa.json"] = qa_stub_bytes(data["meta.json"])
        data["qa.json"] = parse_json(raw["qa.json"])
        stub = True
    if not errors:
        errors, warnings = validate(data["values.json"], data["papers.json"], data["meta.json"], data.get("qa.json"),
                                    data.get(FIGURES_FILE), series)
    for w in warnings:
        print(f"warning: {w}", file=sys.stderr)
    if errors:
        for e in errors[:MAX_ERRORS]:
            print(f"error: {e}", file=sys.stderr)
        if len(errors) > MAX_ERRORS:
            print(f"error: … and {len(errors) - MAX_ERRORS} more", file=sys.stderr)
        print(f"REFUSED: {len(errors)} problem(s) in {src}; nothing copied.", file=sys.stderr)
        return 1

    c = counts(data["values.json"], data["papers.json"])
    print(f"OK: {c['papers']} papers ({c['papers_with_values']} with values, {c['adjacent_papers']} adjacent), "
          f"{c['values']} values ({c['disputed']} disputed, {c['cited']} cited, {c['with_quote']} with a quote), "
          f"{c['paper_level_disputes']} paper-level flags")
    if c["quote_status"]:
        print("values without a quote: " + ", ".join(f"{n} {k}" for k, n in c["quote_status"].items()))
    figs = figure_list(data.get(FIGURES_FILE))
    if FIGURES_FILE in data:
        by_status = c["digitised_status"]
        print(f"digitised: {c['digitised']} values ({by_status.get(DIGITISED_APPROVED, 0)} approved, "
              f"{by_status.get(DIGITISED_REVIEW, 0)} under review) from {len(figs)} figures in "
              f"{len({f.get('doc_id') for f in figs})} papers; {len(series)} series CSV files")
    else:
        print("digitised: none in this export (no figures.json)"
              + ("" if args.check or src == dest else "; dataset/figures.json and dataset/series/ are removed"))
    qa = data.get("qa.json")
    if stub:
        print("qa.json: none in this export; " + ("a sync writes a stub" if args.check or src == dest
                                                   else "a stub is written")
              + " (the Methods page says the QA report is not available)")
    elif is_qa_stub(qa):
        print("qa.json: stub (no QA summary for this snapshot)")
    else:
        print("qa.json: " + ", ".join(f"{x['key']} {x['count']}" for x in qa["categories"]))
    print("values per field:")
    for field, n in c["per_field"].items():
        print(f"  {field:<28} {n}")
    if args.check or src == dest:
        print("checked only; nothing copied.")
        return 0
    copy_into(raw, dest, series)
    print(f"copied {', '.join(n for n in (*FILES, *OPTIONAL_FILES) if n in raw)}"
          + (f" and {len(series)} files of {SERIES_DIR}/" if FIGURES_FILE in raw else "") + f" → {dest} "
          f"(exactly the bytes validated above{'; qa.json is the stub' if stub else ''})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
