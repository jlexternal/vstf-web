"""Do the texts that JavaScript parsed differently also get other lines in vstf?

    cd tools && uv run python layout.py f16

Reads build/differences.<kind>.jsonl, which tests/agreement.js writes.
"""

from __future__ import annotations

import json
import sys

from spacy.tokens import Doc

import stages


def main() -> None:
    kind = sys.argv[1]
    nlp = stages.load()
    cascade, _ = stages.reference_vstf()
    lemmatizer = nlp.get_pipe("lemmatizer")

    def lines(doc) -> list:
        doc.user_data["markers"] = {}
        cues = cascade.mark(doc)
        return [
            [(ln.level, ln.text, ln.runs) for ln in lines]
            for sent in doc.sents
            for lines in [cascade.cascade_sentence(sent, cascade.Options(), cues)]
        ]

    totals: dict[str, list[int]] = {}
    path = stages.ROOT / "build" / f"differences.{kind}.jsonl"
    for row in path.read_text().splitlines():
        u = json.loads(row)
        want = nlp(stages.make_doc(nlp, u["text"], u["starts"]))
        counts = totals.setdefault(u["set"], [0, 0, 0])
        counts[0] += 1
        if [t.text for t in want] != u["words"]:
            print("split differently:", u["text"][:100])
            continue
        starts = set(u["sents"])
        got = Doc(
            nlp.vocab,
            words=u["words"],
            spaces=[bool(t.whitespace_) for t in want],
            tags=u["tags"],
            pos=u["pos"],
            heads=u["heads"],
            deps=u["deps"],
        )
        assert {s.start for s in got.sents} == starts, "sentences do not fit the tree"
        for t, w in zip(got, want):  # the normal forms that exceptions set
            t.norm_ = w.norm_
        a, b = lines(lemmatizer(got)), lines(want)
        changed = sum(x not in b for x in a)
        counts[1] += bool(changed)
        counts[2] += changed
        words = [
            f"{w.text}: {w.tag_}/{w.pos_} {w.dep_}<-{w.head.text} "
            f"=> {g.tag_}/{g.pos_} {g.dep_}<-{g.head.text}"
            for w, g in zip(want, got)
            if (w.tag_, w.pos_, w.dep_, w.head.i) != (g.tag_, g.pos_, g.dep_, g.head.i)
        ]
        if "-v" in sys.argv:
            print(f"[{u['set']}] lines changed: {changed}; " + "; ".join(words)[:400])
    for name, (texts, other, sentences) in totals.items():
        print(
            f"{name}: {texts} texts parsed differently, {other} laid out "
            f"differently ({sentences} sentences)"
        )


if __name__ == "__main__":
    main()
