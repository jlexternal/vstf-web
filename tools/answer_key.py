"""Save what spaCy and the fixed copy of vstf do with the texts in tests/texts.

    cd tools && uv run python answer_key.py

Writes tests/key/<name>.json (words, rows, moves, tags, parse, sentences),
tests/key/lines/<name>.json (vstf's finished pages) and build/key/<name>.f32 (the
network's scores: large, so not in git; tests/key/manifest.json has their hashes).
Running it again gives identical files.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from spacy.tokens import Doc

import stages

ROOT = stages.ROOT
TEXTS = ROOT / "tests" / "texts"
KEY = ROOT / "tests" / "key"
SCORES = ROOT / "build" / "key"

# A text, and the words that must start a sentence, or with a minus: must not.
Unit = tuple[str, list[int]]


def vstf_units(cascade, document, nlp, text: str, mode: str = "article") -> list[Unit]:
    """Each paragraph as vstf hands it to the parser, with the sentence starts
    that it sets first."""
    units = []
    for block in document.parse(text, mode):
        if block.kind not in document.CASCADED:
            continue
        doc = cascade._read(nlp, " ".join(block.text.split()))
        starts = [t.i if t.is_sent_start else -t.i for t in doc if t.is_sent_start is not None]
        units.append((doc.text, [i for i in starts if i != 0]))
    return units


def raw_units(nlp) -> list[Unit]:
    """Texts that go straight to spaCy, with spaces and line breaks as they are."""
    units = [(t, []) for t in json.loads((TEXTS / "raw.json").read_text())]
    # Every exception of the tokenizer: alone, and with marks around it.
    rules = sorted(nlp.tokenizer.rules)
    for k in range(0, len(rules), 60):
        some = rules[k : k + 60]
        units.append((" ".join(some), []))
        units.append((" ".join(f"({r})." for r in some), []))
        units.append((" ".join(f"“{r}”, {r}-x" for r in some), []))
    return units


def forced_units(nlp) -> list[Unit]:
    """Prose with sentence starts forced at places that make no sense."""
    units = []
    for name in ("news", "grammar", "public_domain"):
        for n, text in enumerate((TEXTS / f"{name}.txt").read_text().split("\n\n")):
            text = " ".join(text.split())
            size = len(nlp.make_doc(text))
            units.append((text, list(range(1 + n % 3, size, 3 + n % 6))))
    return units


def write_json(path: Path, units: list) -> None:
    """One unit per line, so that a change shows up as a small difference."""
    path.parent.mkdir(parents=True, exist_ok=True)
    items = ",\n".join(
        json.dumps(u, ensure_ascii=False, separators=(",", ":")) for u in units
    )
    path.write_text('{"units":[\n' + items + "\n]}\n")


WIDTHS = (48, 24, 100)  # the longest line, in characters


def read(path: Path) -> str:
    return path.read_bytes().decode()  # keeps Windows line ends


def pages(path: Path) -> list[dict]:
    """The finished pages of vstf for a file of tests/texts (see stages.page)."""
    texts = json.loads(read(path)) if path.suffix == ".json" else [read(path)]
    out = []
    for k, text in enumerate(texts):
        asked = [(w, "auto") for w in WIDTHS]
        if "transcripts" in path.parts:  # also when the reader chooses
            asked += [(48, "article"), (48, "transcript")]
        for width, mode in asked:
            row: dict = {"file": str(path.relative_to(TEXTS))}
            if path.suffix == ".json":
                row["item"] = k
            row |= {"width": width, "mode": mode}
            out.append(row | {"page": stages.page(text, width, mode)})
    return out


def reporting_verbs(nlp, cascade) -> list[list]:
    """For every possible form of the verbs in REPORTING: [form, class, the tags with
    which spaCy finds one of those verbs as its base form]."""
    lemmatizer, ruler = nlp.get_pipe("lemmatizer"), nlp.get_pipe("attribute_ruler")
    endings = lemmatizer.lookups.get_table("lemma_rules")["verb"]
    irregular = lemmatizer.lookups.get_table("lemma_exc")["verb"]
    verbs = cascade.REPORTING
    forms = verbs | {form for form, bases in irregular.items() if verbs & set(bases)}
    for verb in verbs:
        for old, new in endings:
            if verb.endswith(new):
                forms.add(verb[: len(verb) - len(new)] + old)
    out = []
    for form in sorted(forms):
        for pos in ("VERB", "AUX"):
            found = []
            for tag in nlp.get_pipe("tagger").labels:
                doc = ruler(Doc(nlp.vocab, words=[form], tags=[tag]))
                doc[0].pos_ = pos
                if lemmatizer(doc)[0].lemma_.lower() in verbs:
                    found.append(tag)
            out.append([form, pos, " ".join(found)])
    return out


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--reference", type=Path, default=stages.REFERENCE)
    args = p.parse_args()

    nlp = stages.load()
    cascade, document = stages.reference_vstf(args.reference)
    sets: dict[str, list[Unit]] = {}
    for path in sorted(TEXTS.glob("*.txt")) + sorted(TEXTS.glob("*.md")):
        sets[path.stem] = vstf_units(cascade, document, nlp, read(path))
        write_json(KEY / "lines" / f"{path.stem}.json", pages(path))
    files = sorted((TEXTS / "transcripts").glob("*.txt"))
    sets["transcripts"] = [
        u for f in files for u in vstf_units(cascade, document, nlp, read(f), "transcript")
    ]
    write_json(KEY / "lines" / "transcripts.json", [p for f in files for p in pages(f)])
    write_json(KEY / "lines" / "raw.json", pages(TEXTS / "raw.json"))
    sets["raw"] = raw_units(nlp)
    sets["forced"] = forced_units(nlp)

    verbs = json.dumps(reporting_verbs(nlp, cascade), separators=(",", ":"))
    (KEY / "verbs.json").write_text(verbs.replace("],[", "],\n[") + "\n")

    SCORES.mkdir(parents=True, exist_ok=True)
    manifest: dict = {
        "spacy": stages.spacy.__version__,
        "model": f"{nlp.meta['lang']}_{nlp.meta['name']} {nlp.meta['version']}",
        "moves": list(nlp.get_pipe("parser").move_names),
        "sets": {},
    }
    for name, units in sets.items():
        records, blob = [], []
        for text, starts in units:
            record, arrays = stages.run(nlp, text, starts)
            records.append(record)
            blob += [a.tobytes() for a in arrays]
        # One stage at a time must equal the ordinary pipeline, as vstf runs it.
        docs = [stages.make_doc(nlp, t, s) for t, s in units]
        for record, doc in zip(records, nlp.pipe(docs)):
            official = stages.final(doc)
            assert {k: record[k] for k in official} == official, record["text"]
        write_json(KEY / f"{name}.json", records)
        data = b"".join(blob)
        (SCORES / f"{name}.f32").write_bytes(data)
        manifest["sets"][name] = {
            "texts": len(records),
            "words": sum(len(r["words"]) for r in records),
            "sentences": sum(len(r["sents"]) for r in records),
            "moves": sum(len(r["moves"]) for r in records),
            "forced_starts": sum(i > 0 for r in records for i in r.get("starts", [])),
            "forbidden_starts": sum(i < 0 for r in records for i in r.get("starts", [])),
            "scores_sha256": hashlib.sha256(data).hexdigest(),
        }
        print(name, {k: v for k, v in manifest["sets"][name].items() if k[:6] != "scores"})
    (KEY / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")


if __name__ == "__main__":
    main()
