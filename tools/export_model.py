"""Write all that JavaScript needs of spaCy's model to one file.

    cd tools && uv run python export_model.py            # float32, to model/
    cd tools && uv run python export_model.py --half     # float16, to build/

The file is read back and compared with spaCy before this
script ends. Layout of the file:

    4 bytes   "VSTF"
    4 bytes   size of the JSON part, little-endian
    JSON      tokenizer, word tables, tag rules, licence notices, and for each
              array its type, shape and place
    arrays    each starts at a multiple of 8 bytes

Left out: base forms, named entities, and tag rules that only set grammar details
that vstf never reads.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import struct
import sys
import unicodedata
from importlib.metadata import distribution
from pathlib import Path

import numpy as np
from spacy.attrs import NORM, ORTH
from spacy.lang.lex_attrs import is_currency, is_punct
from spacy.lang.norm_exceptions import BASE_NORMS
from spacy.symbols import IDS
from spacy.tokenizer import Tokenizer

import stages

BUILD = stages.ROOT / "build"
NOTICES = stages.ROOT / "NOTICES.txt"
UNICODE = Path(__file__).with_name("unicode_license.txt")
MANIFEST = stages.ROOT / "tests" / "key" / "model.json"
POINTS = [c for c in range(sys.maxunicode + 1) if not 0xD800 <= c <= 0xDFFF]

# ---------------------------------------------------------------- characters


def ranges(test) -> list[int]:
    """The characters that pass a test, as [first, last, first, last, ...]."""
    out: list[int] = []
    for c in POINTS:
        if test(chr(c)):
            if out and out[-1] == c - 1:
                out[-1] = c
            else:
                out += [c, c]
    return out


def characters() -> dict:
    """What Python knows about characters. Browsers have newer or older tables
    than Python, so JavaScript uses these and never its own."""
    lower = [(chr(c), chr(c).lower()) for c in POINTS if chr(c).lower() != chr(c)]
    single = [(a, b) for a, b in lower if len(b) == 1]
    # Lower case of a capital sigma depends on the letters around it. These two
    # classes are not in Python's library, but lower() gives them away.
    final = "ς"
    cased = ranges(lambda c: (c + "Σ").lower()[-1] == final)
    skipped = ranges(
        lambda c: (
            ("A" + c + "Σ").lower()[-1] == final
            and (c + "Σ").lower()[-1] != final
        )
    )
    return {
        "unicode": unicodedata.unidata_version,
        "space": ranges(str.isspace),
        "alpha": ranges(str.isalpha),
        "upper": ranges(str.isupper),
        "digit": ranges(str.isdigit),
        # These are for the layout. Runs of decimals start at a zero.
        "decimal": ranges(str.isdecimal),
        "alnum": ranges(str.isalnum),
        "lowercase": ranges(str.islower),
        "title": ranges(lambda c: c.istitle() and not c.isupper()),
        "punct": ranges(is_punct),
        "currency": ranges(is_currency),
        "cased": cased,
        "skipped": skipped,
        "lower_from": "".join(a for a, _ in single),
        "lower_to": "".join(b for _, b in single),
        "lower_long": {a: b for a, b in lower if len(b) > 1},
    }


# ------------------------------------------------------------------ patterns

CATEGORIES = {
    "CATEGORY_DIGIT": ranges(lambda c: re.match(r"\d", c) is not None),
    "CATEGORY_SPACE": ranges(lambda c: re.match(r"\s", c) is not None),
    "CATEGORY_WORD": ranges(lambda c: re.match(r"\w", c) is not None),
}


def invert(spans: list[int]) -> list[int]:
    out, at = [], 0
    for a, b in zip(spans[::2], spans[1::2]):
        if a > at:
            out += [at, a - 1]
        at = b + 1
    return out + ([at, sys.maxunicode] if at <= sys.maxunicode else [])


def merge(pairs: list[tuple[int, int]]) -> list[int]:
    out: list[int] = []
    for a, b in sorted(pairs):
        if out and a <= out[-1] + 1:
            out[-1] = max(out[-1], b)
        else:
            out += [a, b]
    return out


def js_char(c: int) -> str:
    return chr(c) if chr(c).isascii() and chr(c).isalnum() else f"\\u{{{c:x}}}"


def js_class(items, negate: bool = False) -> str:
    """A character class with every member written out as a number."""
    pairs = []
    for op, arg in items:
        op = str(op)
        if op == "NEGATE":
            negate = True
        elif op == "LITERAL":
            pairs.append((arg, arg))
        elif op == "RANGE":
            pairs.append(arg)
        elif op == "CATEGORY":
            name = str(arg)
            spans = CATEGORIES[name.replace("_NOT_", "_")]
            spans = invert(spans) if "_NOT_" in name else spans
            pairs += zip(spans[::2], spans[1::2])
        else:
            raise ValueError(f"cannot translate {op} in a class")
    spans = merge(pairs)
    body = "".join(
        js_char(a) if a == b else f"{js_char(a)}-{js_char(b)}"
        for a, b in zip(spans[::2], spans[1::2])
    )
    return f"[{'^' if negate else ''}{body}]"


def js_pattern(tree) -> str:
    """Write a pattern, as Python understood it, in JavaScript (flag "u").

    Working from Python's own reading of the pattern avoids the places where the
    two languages read the same text differently."""
    out = []
    for op, arg in tree:
        op = str(op)
        if op == "LITERAL":
            out.append(js_char(arg))
        elif op == "NOT_LITERAL":
            out.append(f"[^{js_char(arg)}]")
        elif op == "IN":
            out.append(js_class(arg))
        elif op == "AT" and str(arg) == "AT_BEGINNING":
            out.append("^")
        elif op == "AT" and str(arg) == "AT_END":
            out.append(r"(?=\n?$)")  # Python's $ also matches before a last newline
        elif op == "BRANCH":
            out.append("(?:" + "|".join(js_pattern(t) for t in arg[1]) + ")")
        elif op == "SUBPATTERN":
            _, add, remove, inner = arg
            assert not add and not remove
            out.append("(?:" + js_pattern(inner) + ")")
        elif op == "MAX_REPEAT":
            low, high, inner = arg
            top = "" if str(high) == "MAXREPEAT" else high
            out.append(f"(?:{js_pattern(inner)}){{{low},{top}}}")
        elif op in ("ASSERT", "ASSERT_NOT"):
            way, inner = arg
            sign = "=" if op == "ASSERT" else "!"
            out.append(f"(?{'<' if way < 0 else ''}{sign}{js_pattern(inner)})")
        else:
            raise ValueError(f"cannot translate {op}")
    return "".join(out)


def translate(search) -> str:
    pattern = search.__self__
    assert pattern.flags == re.UNICODE, "no other flags are handled"
    return js_pattern(re._parser.parse(pattern.pattern))


# ----------------------------------------------------------------- tokenizer


def tokenizer(nlp) -> dict:
    tk = nlp.tokenizer
    assert tk.token_match is None and tk.faster_heuristics
    strings = nlp.vocab.strings
    rules = {}
    for text, words in sorted(tk.rules.items()):
        row = []
        for w in words:
            assert set(w) <= {ORTH, NORM}
            row.append(
                [w[ORTH], strings.as_string(w[NORM])] if NORM in w else [w[ORTH]]
            )
        assert "".join(w[0] for w in row) == text
        rules[text] = row
    # Exceptions that the splitter itself would cut: spaCy looks for their pieces
    # in the finished text. The pieces are found without any exceptions.
    plain = Tokenizer(
        nlp.vocab,
        rules={},
        prefix_search=tk.prefix_search,
        suffix_search=tk.suffix_search,
        infix_finditer=tk.infix_finditer,
        url_match=tk.url_match,
    )
    pieces = [
        [t.text for t in plain(text)]
        for text in rules
        if tk.find_prefix(text)
        or tk.find_infix(text)
        or tk.find_suffix(text)
        or " " in text
    ]
    return {
        "prefix": translate(tk.prefix_search),
        "suffix": translate(tk.suffix_search),
        "infix": translate(tk.infix_finditer),
        "url": translate(tk.url_match),
        "rules": rules,
        "pieces": pieces,
    }


# ----------------------------------------------------------------- tag rules

READ = {"TAG", "POS", "DEP"}


def tag_rules(nlp) -> list[dict]:
    """The rules that set something vstf reads, in order: later ones win."""
    out = []
    for rule in nlp.get_pipe("attribute_ruler").patterns:
        sets = {k: v for k, v in rule["attrs"].items() if k in READ}
        if not sets:
            continue
        for pattern in rule["patterns"]:
            for word in pattern:
                assert set(word) <= {"TAG", "LOWER", "DEP", "IS_SPACE"}, word
                for v in word.values():
                    assert not isinstance(v, dict) or set(v) <= {"IN", "NOT_IN"}, v
        out.append({"patterns": rule["patterns"], "index": rule["index"], "set": sets})
    return out


# ------------------------------------------------------------------- weights


def arrays(nlp) -> dict[str, np.ndarray]:
    def one(nodes):
        (node,) = nodes
        return node

    def params(model, name):
        return [n for n in model.walk() if n.name == name]

    out = {}
    t2v = nlp.get_pipe("tok2vec").model
    _, tables = stages.embed_layers(nlp)
    for k, t in enumerate(tables):
        out[f"embed{k}"] = t.get_param("E")
    maxouts, norms = params(t2v, "maxout"), params(t2v, "layernorm")
    assert len(maxouts) == len(norms) == 5  # the mixing layer, then four more
    for k, (m, n) in enumerate(zip(maxouts, norms)):
        out[f"mix{k}.W"], out[f"mix{k}.b"] = m.get_param("W"), m.get_param("b")
        out[f"norm{k}.G"], out[f"norm{k}.b"] = n.get_param("G"), n.get_param("b")
    softmax = one(params(nlp.get_pipe("tagger").model, "softmax"))
    out["tagger.W"], out["tagger.b"] = softmax.get_param("W"), softmax.get_param("b")
    parser = nlp.get_pipe("parser").model
    assert not parser.attrs["unseen_classes"] and parser.attrs["has_upper"]
    narrow = one(params(parser.get_ref("tok2vec"), "linear"))
    out["narrow.W"], out["narrow.b"] = narrow.get_param("W"), narrow.get_param("b")
    lower, upper = parser.get_ref("lower"), parser.get_ref("upper")
    for k in ("W", "b", "pad"):
        out[f"lower.{k}"] = lower.get_param(k)
    out["upper.W"], out["upper.b"] = upper.get_param("W"), upper.get_param("b")
    sizes = 0
    for name in ("tok2vec", "tagger", "parser"):
        for node in nlp.get_pipe(name).model.walk():
            sizes += sum(
                node.get_param(p).size for p in node.param_names if node.has_param(p)
            )
    assert sizes == sum(a.size for a in out.values()), "a weight was left out"
    assert all(a.dtype == np.float32 for a in out.values())
    return out


def notices() -> str:
    def text(package, *names):
        files = [f for f in distribution(package).files if f.name in names]
        files = [f for f in files if ".dist-info" in str(f)]
        assert {f.name for f in files} == set(names), package
        return "\n".join(f.read_text().strip() for f in files)

    line = "=" * 72
    parts = [
        (
            "en_core_web_sm 3.8.0: the trained model (changed: converted to another "
            "file format, parts left out)",
            text("en-core-web-sm", "LICENSE", "LICENSES_SOURCES"),
        ),
        (
            "spaCy 3.8: word tables and tokenizer rules; the JavaScript follows its "
            "source code",
            text("spacy", "LICENSE"),
        ),
        ("Thinc: the JavaScript follows its source code", text("thinc", "LICENSE")),
        (
            "Unicode Character Database: tables of letters, digits and so on, in the "
            "model file",
            UNICODE.read_text().strip(),
        ),
    ]
    out = "Notices for the work of others that this project uses.\n"
    for title, body in parts:
        body = "\n".join(ln.rstrip() for ln in body.splitlines())
        out += f"\n{line}\n{title}\n{line}\n\n{body}\n"
    return out


# ---------------------------------------------------------------------- file


def collect(nlp) -> tuple[dict, dict[str, np.ndarray]]:
    table = nlp.vocab.lookups.get_table("lexeme_norm")
    norms = sorted((int(k), v) for k, v in table.items())
    tagger, parser = nlp.get_pipe("tagger"), nlp.get_pipe("parser")
    assert not parser.cfg.get("learn_tokens") and parser.cfg.get("beam_width", 1) == 1
    _, tables = stages.embed_layers(nlp)
    data = {
        "name": f"{nlp.meta['lang']}_{nlp.meta['name']} {nlp.meta['version']}",
        "notices": notices(),
        "characters": characters(),
        "tokenizer": tokenizer(nlp),
        "symbols": {k: v for k, v in IDS.items() if k},
        "base_norms": BASE_NORMS,
        # spaCy keeps only the numbers of these words, not the words: the numbers
        # are in the array "norm_ids", in the same order.
        "norms": [v for _, v in norms],
        "tag_rules": tag_rules(nlp),
        "tags": list(tagger.labels),
        "moves": list(parser.move_names),
        "seeds": [t.attrs["seed"] for t in tables],
    }
    out = {"norm_ids": np.array([k for k, _ in norms], dtype="uint64"), **arrays(nlp)}
    return data, out


def write(path: Path, data: dict, values: dict[str, np.ndarray], half: bool) -> None:
    table, blob = [], b""
    for name, a in values.items():
        if half and a.dtype == np.float32:
            a = a.astype("float16")
        kind = {"float32": "f4", "float16": "f2", "uint64": "u8"}[a.dtype.name]
        blob += b"\0" * (-len(blob) % 8)
        table.append([name, kind, list(a.shape), len(blob)])
        blob += np.ascontiguousarray(a).astype(f"<{kind}").tobytes()
    head = json.dumps(
        {**data, "arrays": table}, ensure_ascii=False, separators=(",", ":")
    ).encode()
    head += b" " * (-(len(head) + 8) % 8)
    path.parent.mkdir(exist_ok=True)
    path.write_bytes(b"VSTF" + struct.pack("<I", len(head)) + head + blob)


def read(path: Path) -> tuple[dict, dict[str, np.ndarray]]:
    raw = path.read_bytes()
    assert raw[:4] == b"VSTF"
    (size,) = struct.unpack("<I", raw[4:8])
    data = json.loads(raw[8 : 8 + size])
    values = {}
    for name, kind, shape, at in data.pop("arrays"):
        count = int(np.prod(shape))
        a = np.frombuffer(raw, f"<{kind}", count, offset=8 + size + at)
        values[name] = a.reshape(shape)
    return data, values


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--half", action="store_true", help="float16 instead of float32")
    args = p.parse_args()
    nlp = stages.load()
    data, values = collect(nlp)
    kind = "f16" if args.half else "f32"
    folder = BUILD if args.half else stages.ROOT / "model"
    folder.mkdir(exist_ok=True)
    path = folder / f"en_core_web_sm-3.8.0.{kind}.bin"
    write(path, data, values, args.half)

    # Read it back, and compare with a second, freshly loaded copy of the model.
    back, arrays_back = read(path)
    fresh, arrays_fresh = collect(stages.load())
    assert back == json.loads(json.dumps(fresh))
    assert list(arrays_back) == list(arrays_fresh)
    for name, a in arrays_fresh.items():
        want = a.astype("float16") if args.half and a.dtype == np.float32 else a
        assert want.dtype == arrays_back[name].dtype, name
        assert want.tobytes() == arrays_back[name].tobytes(), name
    floats = sum(a.size for a in arrays_back.values() if a.dtype.kind == "f")
    print(f"{path.name}: {path.stat().st_size:,} bytes, {floats:,} weights, read back equal")

    NOTICES.write_text(data["notices"])
    known = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    known[kind] = {
        "file": str(path.relative_to(stages.ROOT)),
        "bytes": path.stat().st_size,
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        # Of the arrays as float32 or uint64 numbers, for the test in JavaScript.
        "arrays": {
            n: hashlib.sha256(
                (a.astype("<f4") if a.dtype.kind == "f" else a).tobytes()
            ).hexdigest()
            for n, a in arrays_back.items()
        },
    }
    MANIFEST.write_text(json.dumps(dict(sorted(known.items())), indent=1) + "\n")


if __name__ == "__main__":
    main()
