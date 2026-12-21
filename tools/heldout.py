"""Parse a large set of texts that were not used while writing the JavaScript.

    cd tools && uv run python heldout.py

Most of it is other people's documentation that happens to be on a Mac, so it
stays in build/heldout and only the counts are reported. tests/agreement.js
compares it with JavaScript.
"""

from __future__ import annotations

import json
import random
import re
import subprocess
from pathlib import Path

import fuzz
import stages

OUT = stages.ROOT / "build" / "heldout"
PACKAGES = Path(stages.spacy.__file__).parent.parent
PERL = Path("/System/Library/Perl")
OTHER_LANGUAGES = ("cn", "jp", "ko", "tw", "de", "fr", "es", "it", "pt", "ru", "zh")


def text_of(path: Path) -> str:
    return path.read_bytes().decode("utf-8", errors="replace")


def paragraphs(texts) -> list[str]:
    out = {}
    for text in texts:
        for p in re.split(r"\n\s*\n", text):
            if 40 < len(p) < 3000:
                out.setdefault(p.strip("\n"), None)
    return list(out)


def without_markup(pod: str) -> str:
    for _ in range(3):
        pod = re.sub(r"[A-Z]<([^<>]*)>", r"\1", pod)
    return re.sub(r"(?m)^=\w+ ?", "", pod)


def manual(path: Path) -> str:
    run = subprocess.run(
        ["mandoc", "-T", "utf8", str(path)], capture_output=True, check=False
    )
    return re.sub(".\b", "", run.stdout.decode("utf-8", errors="replace"))


def sources(r: random.Random) -> dict[str, tuple[list[str], int]]:
    """For each kind of text its paragraphs, and how many words to take."""
    pods = sorted(PERL.rglob("*.pod"))
    foreign = [
        p for p in pods if re.fullmatch(rf"perl({'|'.join(OTHER_LANGUAGES)})", p.stem)
    ]
    pods = [p for p in pods if p not in foreign]
    modules = Path("/usr/local/lib/node_modules")
    manuals = sorted(Path("/usr/share/man").glob("man[1-8]/*.[1-8]"))
    licences = [
        p for p in PACKAGES.rglob("*") if re.match(r"(LICEN|NOTICE|COPYING)", p.name)
    ]
    licences += sorted(modules.rglob("LICENSE*"))
    readmes = sorted(PACKAGES.glob("*.dist-info/METADATA"))
    readmes += sorted(modules.rglob("*.md"))
    return {
        "perl documentation": (
            paragraphs(without_markup(text_of(p)) for p in pods),
            120_000,
        ),
        "vim help": (
            paragraphs(text_of(p) for p in sorted(Path("/usr/share/vim").rglob("*.txt"))),
            50_000,
        ),
        "read-me files": (paragraphs(map(text_of, readmes)), 80_000),
        "licences": (
            paragraphs(text_of(p) for p in sorted(licences) if p.is_file()),
            40_000,
        ),
        "manual pages": (
            paragraphs(manual(p) for p in r.sample(manuals, min(300, len(manuals)))),
            60_000,
        ),
        "other languages": (paragraphs(map(text_of, foreign)), 40_000),
    }


def vstf_units(nlp, path: Path):
    """As vstf reads it: list markers taken out, some sentence starts set."""
    cascade, document = stages.reference_vstf()
    for block in document.parse(path.read_text()):
        doc = cascade._read(nlp, " ".join(block.text.split()))
        starts = [t for t in doc if t.i and t.is_sent_start is not None]
        yield doc.text, [t.i if t.is_sent_start else -t.i for t in starts]


def main() -> None:
    nlp = stages.load()
    r = random.Random(7)
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.jsonl"):
        old.unlink()
    sets: dict[str, list[tuple[str, list[int]]]] = {}
    for name, (texts, size) in sources(r).items():
        r.shuffle(texts)
        units, words = [], 0
        for text in texts:
            if words >= size:
                break
            # One in ten keeps its line breaks and runs of spaces.
            text = text if r.random() < 0.1 else " ".join(text.split())
            n = len(nlp.make_doc(text))
            # One in ten has sentence starts set in advance, at random.
            starts = []
            if n > 4 and r.random() < 0.1:
                starts = sorted(r.sample(range(1, n), r.randint(1, 1 + n // 12)))
            units.append((text, starts))
            words += n
        sets[name] = units
    sets["new prose"] = list(
        vstf_units(nlp, stages.ROOT / "tests" / "heldout" / "prose.txt")
    )
    common = sorted({w for t, _ in sets["perl documentation"][:500] for w in t.split()})
    rules = sorted(nlp.tokenizer.rules)
    sets["random strings"] = [(t, []) for t in fuzz.strings(2, 5000, common, rules)]

    for name, units in sets.items():
        docs = nlp.pipe(stages.make_doc(nlp, t, s) for t, s in units)
        words = sentences = 0
        with (OUT / f"{name}.jsonl").open("w") as f:
            for (text, starts), doc in zip(units, docs):
                row = {"text": text, "starts": starts, "words": [t.text for t in doc]}
                row["spaces"] = "".join("1" if t.whitespace_ else "0" for t in doc)
                row |= stages.final(doc)
                words += len(doc)
                sentences += len(row["sents"])
                f.write(json.dumps(row) + "\n")
        print(f"{name}: {len(units):,} texts, {words:,} words, {sentences:,} sentences")


if __name__ == "__main__":
    main()
