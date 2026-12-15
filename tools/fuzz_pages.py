"""Random documents, transcripts, tables and list markers that try to upset the
layout rules. The same seed gives the same texts."""

from __future__ import annotations

import random

NAMES = [
    "Ana Silva", "JUN", "Dr. Lee (CEO)", "Ana de la Cruz", "jun", "Q", "A", "Speaker 1",
    "speaker #2", "GUEST 3", "Voice ab", "O'Brien", "J. R. Smith Jr.", "Élodie Dubois",
    "Ωμέγα ΠΑΠΠΑΣ", "Mr. X [off]", "Note", "Update", "PS", "Host(s)", "The Bank of Oslo",
    "Ana & Jun", "R2-D2", "Ana Silva 2", "New speaker", "ſpeaker 1", "İnci Işık", "王 伟",
    "Ana (CFO: acting)", "A.", "Unknown?", "ana b", "Ana B C D E F", "٣", "²", "ǅana", "_x",
]  # fmt: skip
TIMES = [
    "0:03", "00:00:03", "1:02:15", "12:5", "00:01,250", "00:01:05.200", "٠:٠٣", "0:１２",
    "0:03 - 0:09", "99:99", "00:00", "0:03–1:00", "1:2:33", "[0:03]", "(0:03)", "(0:03]",
]  # fmt: skip
WORDS = [
    "and", "or", "but", "either", "both", "because", "the plan", "a warm coat", "rent",
    "it rained", "Step", "appendix", "two", "is", "are", "we say:", "things:", "stop.",
    "go!", "(in case", "see", "which failed,", "she said", "Oslo;", "not", "—", "“yes”",
]  # fmt: skip
MARKS = [
    "a)", "b)", "c)", "d)", "(a)", "(b)", "(c)", "1)", "2)", "3)", "(1)", "(2)", "(3)",
    "i)", "ii)", "iii)", "(i)", "(ii)", "(iv)", "A)", "B)", "(I)", "h)", "10)", "(٢)",
]  # fmt: skip
STYLES = [
    ["a)", "b)", "c)", "d)"], ["(a)", "(b)", "(c)"], ["1)", "2)", "3)"],
    ["(1)", "(2)", "(3)"], ["i)", "ii)", "iii)", "iv)"], ["(i)", "(ii)"], ["A)", "B)"],
    MARKS,
]  # fmt: skip
CELLS = [
    "", "a", "India", "5", "5,000,000", "1.5%", "$1,200", "(3)", "–", "n/a", "-", "2 million",
    "3 MİLLION", "4K", "5 k", "7 bn", "12 thouſand", "a \\| b", "![x](y.png)", "1.", "•", "**b**",
    "[map](https://example.com)", "Table: no", "€ 5", "1 000", "~7", "٣٤", "😀", "<b>",
]  # fmt: skip
BITS = [
    " ", "\t", "|", "-", ":", "#", ">", "*", "•", ".", ")", "(", "1", "a", "[", "]", "!",
    '"', "’", "&", ";", "—", "“", "”", "？", "²", "٣", " ", " ", "\x0b", "\x1c",
    "\x85", " ", "\r", "\n", "\n", "\n\n", "\r\n", "](", "http://", "https://",
    "HTTPS://", "mailto:", "![", "Table:", "| ", "|-", "---", "-->", "0:01",
    "00:00:01.000 --> 00:00:02.000", "WEBVTT", "NOTE", "<v ", "<i>", "</v>", ">>", "> ",
    "# ", "## ", "1. ", "2) ", "- ", "Ana: ", "Jun: ", "Ana", "(b)",
]  # fmt: skip
BREAKS = ["\n", "\n", "\n", "\n\n", "\n\n", "\r\n", "\n \n", "\x0b", " "]


class Maker:
    def __init__(self, seed: int, sentences: list[str]):
        self.r = random.Random(seed)
        self.sentences = sentences

    def said(self) -> str:
        count = self.r.choice([1, 1, 1, 2, 3])
        return " ".join(self.r.choice(self.sentences) for _ in range(count))

    def listed(self) -> str:
        """A sentence with list markers, mostly in order."""
        pick = self.r.choice
        out = [pick(["", self.said(), "You need three things:", "She asked whether"])]
        for mark in pick(STYLES):
            out += [pick(["", "", "and", "or", "either", "(", "“"]), mark]
            out.append(pick([self.said(), pick(WORDS), pick(WORDS) + pick(",;.")]))
            if self.r.random() < 0.15:
                out.append(pick(MARKS))
        return " ".join(x for x in out if x).replace("( ", "(").replace("“ ", "“")

    def jumble(self) -> str:
        count = self.r.randint(2, 25)
        return " ".join(self.r.choice(WORDS + MARKS) for _ in range(count))

    def table(self) -> str:
        r, lines = self.r, []
        width, tabs = r.randint(1, 4), r.random() < 0.4
        for k in range(r.randint(2, 5)):
            n = width if r.random() < 0.85 else r.randint(1, 5)
            cells = [r.choice(CELLS) for _ in range(n)]
            if tabs:
                lines.append("\t".join(cells))
                continue
            pad = r.choice(["", " "])
            row = "|".join(pad + c + pad for c in cells)
            lines.append(r.choice([f"|{row}|", f"|{row}|", row, f"  |{row}"]))
            if k == 0:
                rule = "|".join(r.choice(["---", ":-:", "-:", ":--", " - "]) for _ in cells)
                lines.append(r.choice([f"|{rule}|", rule]))
        if r.random() < 0.4:
            lines.append(r.choice(["Table: A caption", " Table:  x ", "Table:", "table: x"]))
        return "\n".join(lines)

    def items(self) -> str:
        mark = self.r.choice(["- ", "* ", "• ", "1. ", "2) ", "  - ", "1.\t", "-", "1234. "])
        return "\n".join(mark + self.said() for _ in range(self.r.randint(1, 3)))

    def quote(self) -> str:
        count = self.r.randint(1, 3)
        return "\n".join(self.r.choice(["> ", ">", " > "]) + self.said() for _ in range(count))

    def heading(self) -> str:
        pick = self.r.choice
        return "#" * self.r.randint(1, 7) + pick([" ", "", "\t"]) + self.said() + pick(["", " ##"])

    def link(self) -> str:
        pick = self.r.choice
        address = pick(["https://x.org/a_(b)", "HTTP://x", "data:x", "/a b", "#c", "ftp://x"])
        title = pick(["", ' "A title"', ' "', " 't'"])
        return pick(["![", "[", "see ["]) + pick(["", "x", "a]b"]) + f"]({address}{title})"

    def block(self) -> str:
        kinds = [self.said, self.listed, self.jumble, self.table, self.items]
        kinds += [self.quote, self.heading, self.link]
        return self.r.choices(kinds, [6, 3, 1, 3, 3, 2, 1, 1])[0]()

    def document(self) -> str:
        count = self.r.randint(1, 6)
        return self.r.choice(BREAKS).join(self.block() for _ in range(count))

    def bits(self) -> str:
        return "".join(self.r.choice(BITS) for _ in range(self.r.randint(1, 60)))

    def turn(self, form: str, names: list[str], k: int) -> str:
        pick = self.r.choice
        name, time = pick(names), pick(TIMES)
        words = pick([self.said, self.said, self.said, self.listed, self.block])()
        if form == "colon":
            return f"{name}: {words}"
        if form == "time first":
            return pick([time, f"[{time}]"]) + f" {name}: {words}"
        if form == "time in brackets":
            return name + pick([" ", ""]) + f"({time}): {words}"
        if form == "name and time":
            return name + pick(["  ", ", ", " · ", " - "]) + f"{time}\n{words}"
        if form == "name, then time":
            return f"{name}\n{time}\n{words}"
        if form == "arrows":
            return ">> " + pick([name + ": ", "", name + " "]) + words
        if form == "subtitles":
            cue = f"00:00:{k:02d}.000 --> 00:00:{k + 1:02d}.000"
            voice = f"<v {name}>{words}</v>"
            words = pick([voice, f"{name}: {words}", words, f">> {words}"])
            return pick([str(k), str(k), ""]) + f"\n{cue}\n{words}\n"
        return " ".join(f"{pick(names)}: {self.said()}" for _ in range(3))

    def transcript(self) -> str:
        r = self.r
        names = r.sample(NAMES, r.randint(1, 4))
        form = r.choice([
            "colon", "colon", "time first", "time in brackets", "name and time",
            "name, then time", "arrows", "subtitles", "cutting in",
        ])  # fmt: skip
        out = []
        if form == "subtitles":
            out.append(r.choice(["WEBVTT", "WEBVTT x", "Kind: captions"]))
        for k in range(r.randint(2, 10)):
            out.append(self.turn(form, names, k))
            if r.random() < 0.15:
                time = r.choice(TIMES)
                more = [time, self.said(), f"{time} {self.said()}", r.choice(names), "- x"]
                out.append(r.choice(more))
        return r.choice(["\n", "\n\n", "\r\n"]).join(out)

    def damaged(self, text: str) -> str:
        chars = list(text)
        for _ in range(self.r.randint(1, 6)):
            at = self.r.randrange(len(chars) + 1)
            if self.r.random() < 0.5:
                chars.insert(at, self.r.choice(BITS))
            else:
                del chars[at : at + self.r.choice([1, 1, 2, 10])]
        return "".join(chars)

    def any(self) -> str:
        kinds = [self.transcript, self.document, self.listed, self.jumble, self.bits]
        text = self.r.choices(kinds, [35, 35, 15, 5, 10])[0]()
        return self.damaged(text) if self.r.random() < 0.3 else text


def documents(seed: int, count: int, sentences: list[str]) -> list[str]:
    """`sentences` are ordinary ones, to fill the documents with."""
    maker = Maker(seed, sentences)
    return [maker.any() for _ in range(count)]
