"""Finished pages of the Python version of vstf for many texts that were not used
while writing the JavaScript. tests/pages.js compares them.

    cd tools && uv run python heldout.py && uv run python heldout_pages.py

Writes build/pages/<set>.jsonl. With --seed N only random documents are made, in
build/pages/random N.jsonl, and --count says how many.
"""

from __future__ import annotations

import argparse
import json
import random
import re
from pathlib import Path

import fuzz_pages
import heldout
import stages

OUT = stages.ROOT / "build" / "pages"
PROSE = {"news", "academic", "grammar", "legal", "dialogue", "public_domain"}


def sentences() -> list[str]:
    """Ordinary sentences to fill random documents with."""
    paths = sorted((stages.ROOT / "tests" / "texts").glob("*.txt"))
    words = " ".join(p.read_text() for p in paths if p.stem in PROSE).split()
    found = re.split(r"(?<=[.?!”])\s+", " ".join(words))
    return [s for s in found if 5 < len(s) < 250]


def whole_files(r: random.Random) -> list[str]:
    """Files as they are, with their headings, lists and tables."""
    modules = Path("/usr/local/lib/node_modules")
    groups = [
        (sorted(modules.rglob("*.md")), 120, heldout.text_of),
        (sorted(heldout.PACKAGES.glob("*.dist-info/METADATA")), 40, heldout.text_of),
        (sorted(Path("/usr/share/man").glob("man[1-8]/*.[1-8]")), 60, heldout.manual),
        (sorted(heldout.PERL.rglob("*.pod")), 60, heldout.text_of),
    ]
    out = []
    for paths, count, read in groups:
        for path in r.sample(paths, min(count, len(paths))):
            text = read(path)
            at = r.randrange(max(1, len(text) - 6000))
            out.append(text[at : at + 6000])
    return out


def write(name: str, texts: list[str], r: random.Random) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    lines = 0
    with (OUT / f"{name}.jsonl").open("w") as f:
        for text in texts:
            width = r.choice([48, 48, 48, 20, 30, 64, 90, 200])
            mode = r.choice(["auto", "auto", "auto", "article", "transcript"])
            page = stages.page(text, width, mode)
            for b in page["blocks"]:
                lines += sum(map(len, b.get("sentences", [])))
            row = {"text": text, "width": width, "mode": mode, "page": page}
            f.write(json.dumps(row) + "\n")
    print(f"{name}: {len(texts):,} texts, {lines:,} lines", flush=True)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--seed", type=int)
    p.add_argument("--count", type=int, default=3000)
    args = p.parse_args()
    if args.seed is not None:
        texts = fuzz_pages.documents(args.seed, args.count, sentences())
        write(f"random {args.seed}", texts, random.Random(args.seed))
        return
    r = random.Random(5)
    for path in sorted(heldout.OUT.glob("*.jsonl")):
        with path.open() as f:
            write(path.stem, [json.loads(line)["text"] for line in f], r)
    write("whole files", whole_files(r), r)
    write("random documents", fuzz_pages.documents(2, 6000, sentences()), r)


if __name__ == "__main__":
    main()
