"""Run spaCy one stage at a time and keep what every stage produced."""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import spacy

MODEL = "en_core_web_sm"
ROOT = Path(__file__).resolve().parent.parent
REFERENCE = ROOT / ".local" / "vstf-ref" / "src"


def load() -> spacy.Language:
    return spacy.load(MODEL, disable=["ner"])


def reference_vstf(src: Path = REFERENCE):
    """The fixed copy of local vstf: its `cascade` and `document` modules."""
    if not (src / "vstf").is_dir():
        sys.exit("The fixed copy of vstf is missing; give its place with --reference")
    sys.dont_write_bytecode = True
    if str(src) not in sys.path and "vstf" not in sys.modules:
        sys.path.insert(0, str(src))
    import vstf.cascade  # noqa: F401
    import vstf.document  # noqa: F401
    import vstf.render  # noqa: F401

    # vstf/__init__.py replaces the attribute `cascade` by a function.
    return sys.modules["vstf.cascade"], sys.modules["vstf.document"]


def page(text: str, width: int = 48, mode: str = "auto") -> dict:
    """What the local server returns for a text, without its comparison of two
    versions: where it lists pairs, this lists the sentences of the new one."""
    _, document = reference_vstf()
    compare, render = sys.modules["vstf.compare"], sys.modules["vstf.render"]
    cascade = sys.modules["vstf.cascade"]
    mode = document.choose_mode(text, mode)
    options = cascade.Options(max_line_chars=max(20, min(width, 200)))
    blocks = render.to_json(compare.compare_document(text, options=options, mode=mode))
    for b in blocks:
        if "rows" in b and b["kind"] != "table":
            b["sentences"] = [
                [{k: v for k, v in ln.items() if k != "changed"} for ln in sentence]
                for row in b.pop("rows")
                for sentence in row["new"]
            ]
    return {"mode": mode, "blocks": blocks}


def make_doc(nlp: spacy.Language, text: str, starts: list[int]):
    doc = nlp.make_doc(text)
    for i in starts:  # -i: no sentence may start at word i
        doc[abs(i)].is_sent_start = i > 0
    return doc


def embed_layers(nlp: spacy.Language):
    """The names of the six word features, and the hash table of each."""
    model = nlp.get_pipe("tok2vec").model
    columns = next(n for n in model.walk() if n.name == "extract_features").attrs[
        "columns"
    ]
    tables = [n for n in model.walk() if n.name == "hashembed"]
    assert [t.attrs["column"] for t in tables] == list(range(len(columns)))
    return columns, tables


def rows(nlp: spacy.Language, doc) -> np.ndarray:
    """The rows that each word picks: one line per word, 6 tables x 4 rows."""
    columns, tables = embed_layers(nlp)
    ids = doc.to_array(columns).astype("uint64").reshape((len(doc), len(columns)))
    out = []
    for k, table in enumerate(tables):
        column = np.ascontiguousarray(ids[:, k])
        keys = table.ops.hash(column, table.attrs["seed"])
        out.append(keys % table.get_param("E").shape[0])
    return np.concatenate(out, axis=1).astype("int64")


def parser_steps(parser, doc) -> tuple[list[int], np.ndarray]:
    """The moves, and the scores before each move."""
    names = parser.move_names
    model = parser.model.predict([doc])
    (state,) = parser.moves.init_batch([doc])
    kinds = {n.split("-")[0]: n for n in names}  # validity only depends on the kind
    moves, scores = [], []
    while not state.is_final():
        row = np.ascontiguousarray(model.predict([state]), dtype="float32")
        ok = {k: parser.moves.is_valid(state, n) for k, n in kinds.items()}
        valid = np.array([bool(ok[n.split("-")[0]]) for n in names])
        assert valid.any()
        moves.append(int(np.where(valid, row[0], -np.inf).argmax()))
        scores.append(row[0].copy())
        parser.transition_states([state], row)
    table = np.stack(scores) if scores else np.zeros((0, len(names)), "float32")
    return moves, table


def final(doc) -> dict:
    return {
        "tags": [t.tag_ for t in doc],
        "pos": [t.pos_ for t in doc],
        "heads": [t.head.i for t in doc],
        "deps": [t.dep_ for t in doc],
        "sents": [s.start for s in doc.sents] if len(doc) else [],
    }


def run(nlp: spacy.Language, text: str, starts: list[int]):
    """Every stage for one text: (what is exact, the arrays of scores).

    The arrays are, for a text of n words and m moves: the network's word vectors
    (n x 96), the tagger's scores (n x 50) and the parser's scores (m x 106)."""
    doc = make_doc(nlp, text, starts)
    out: dict = {"text": text}
    if starts:
        out["starts"] = starts
    out["words"] = [t.text for t in doc]
    out["spaces"] = "".join("1" if t.whitespace_ else "0" for t in doc)
    out["rows"] = rows(nlp, doc).tolist()
    out["moves"] = []
    arrays = []
    for name, pipe in nlp.pipeline:
        if name == "parser" and len(doc):
            out["moves"], scores = parser_steps(pipe, doc)
            arrays.append(scores)
        doc = pipe(doc)
        if len(doc) and name == "tok2vec":
            arrays.append(np.array(doc.tensor))
        elif len(doc) and name == "tagger":
            arrays.append(np.array(pipe.model.predict([doc])[0]))
        if name == "tagger":  # before the tag rules change some of them
            out["tagger"] = [t.tag_ for t in doc]
        elif name == "parser":
            out["parser"] = [t.dep_ for t in doc]
    out.update(final(doc))
    return out, [a.astype("<f4") for a in arrays]
