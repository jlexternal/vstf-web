"""Random strings that try to upset the tokenizer, the word features and the
parser. The same seed gives the same strings."""

from __future__ import annotations

import random
import sys

MARKS = list("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~") + [
    "...", "..", "…", "--", "---", "—", "–", "''", "``", "“", "”", "‘", "’", "«", "»",
    "'s", "’s", "'S", "n't", "°", "°C", "°F.", "€", "£", "US$", "C$", "₿", "％", "、",
    "。", "，", "؟", "،", "।", "·", "•", "§", "¶", "†", "²", "³", "⁻¹", "½", "№", "™",
]  # fmt: skip
UNITS = ["km", "km²", "m/s", "kg", "mg", "%", "GB", "mph", "T", "K", "кг", "كم"]
WEB = [
    "http://", "https://", "www.", "ftp://", "example", ".com", ".co.uk", ".org", "/",
    "?q=", "&", "#", ":80", "@", "a.b", "192.168.0.1", "8.8.8.8", "_", "-", "~", "%20",
]  # fmt: skip
EMOJI = ["😀", "👍", "👍🏽", "❤️", "👨‍👩‍👧", "🇫🇷", "1️⃣", "☕", "→", "★", "𝒜", "𝟙", "𠮷", "🫠"]
SPACES = ["  ", "   ", "\t", "\n", "\n\n", " \n", " ", " ", "　", "\r\n"]
SCRIPTS = [
    (0x20, 0x7E), (0xA0, 0x24F), (0x250, 0x36F), (0x370, 0x52F), (0x590, 0x6FF),
    (0x900, 0xDFF), (0xE00, 0xEFF), (0x1100, 0x11FF), (0x1E00, 0x20CF),
    (0x2100, 0x2BFF), (0x3000, 0x30FF), (0x4E00, 0x4EFF), (0xA640, 0xA7FF),
    (0xAC00, 0xACFF), (0xFB00, 0xFFEF), (0x10000, 0x107FF), (0x1D400, 0x1D7FF),
    (0x1F000, 0x1FAFF), (0x20000, 0x200FF), (0x0, sys.maxunicode),
]  # fmt: skip


def strings(seed: int, count: int, words: list[str], rules: list[str]) -> list[str]:
    """`words` are ordinary words; `rules` are the tokenizer's exceptions."""
    r = random.Random(seed)

    def odd() -> str:
        a, b = r.choice(SCRIPTS)
        while True:
            c = r.randint(a, b)
            if not 0xD800 <= c <= 0xDFFF:
                return chr(c)

    def number() -> str:
        n = str(r.choice([r.randint(0, 99), r.randint(100, 99999), 1990, 2024]))
        return n + r.choice(["", "", ".5", ",000", "th", "s", ":30", "-2", "/3", "am"])

    def part() -> str:
        x = r.random()
        if x < 0.35:
            w = r.choice(words)
            return r.choice([w, w, w, w.lower(), w.upper(), w.title(), w[:3]])
        if x < 0.55:
            return r.choice(MARKS)
        if x < 0.65:
            return r.choice(rules)
        if x < 0.75:
            return number()
        if x < 0.80:
            return r.choice(UNITS)
        if x < 0.86:
            return r.choice(WEB)
        if x < 0.91:
            return r.choice(EMOJI)
        return "".join(odd() for _ in range(r.randint(1, 3)))

    def piece() -> str:
        return "".join(part() for _ in range(r.choice([1, 1, 1, 2, 2, 3, 4, 6])))

    out = []
    for _ in range(count):
        text = ""
        for _ in range(r.randint(1, 25)):
            text += piece() + (" " if r.random() < 0.93 else r.choice(SPACES))
        out.append(text if r.random() < 0.2 else text.strip())
    return out
