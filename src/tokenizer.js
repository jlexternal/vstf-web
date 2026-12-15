// spaCy's tokenizer (spacy/tokenizer.pyx): cut the text at spaces, peel marks off
// both ends of each piece, look for exceptions, then for web addresses, and split
// what is left at marks inside it.

const CACHE = 20000;

export class Tokenizer {
  constructor(data, characters) {
    this.characters = characters;
    this.prefix = new RegExp(data.prefix, "u");
    this.suffix = new RegExp(data.suffix, "u");
    this.infix = new RegExp(data.infix, "gu");
    this.url = new RegExp(data.url, "u");
    // Exceptions: text -> its words, each {text, norm} (norm is usually absent).
    this.rules = new Map();
    for (const [text, words] of Object.entries(data.rules)) {
      this.rules.set(text, words.map(([word, norm]) => ({ text: word, norm })));
    }
    // Exceptions that the splitter cuts, by their first piece.
    this.pieces = new Map();
    for (const words of data.pieces) {
      if (!this.pieces.has(words[0])) this.pieces.set(words[0], []);
      this.pieces.get(words[0]).push(words);
    }
    this.cache = new Map();
  }

  /** @returns words as {text, norm, space}; space: is it followed by a space? */
  split(text) {
    const words = [];
    const add = (from, to) => {
      for (const { text: word, norm } of this.piece(text.slice(from, to))) {
        words.push({ text: word, norm, space: false });
      }
    };
    if (!text) return words;
    // Stretches of space and of other characters take turns; a single space
    // between two of them only marks the word before it. No space character
    // needs two UTF-16 units, so going unit by unit is safe.
    const isSpace = (i) => this.characters.isSpace(text.charCodeAt(i));
    let start = 0;
    let inSpace = isSpace(0);
    for (let i = 0; i < text.length; i++) {
      if (isSpace(i) === inSpace) continue;
      if (start < i) add(start, i);
      if (text[i] === " ") {
        words[words.length - 1].space = true;
        start = i + 1;
      } else {
        start = i;
      }
      inSpace = !inSpace;
    }
    if (start < text.length) {
      add(start, text.length);
      words[words.length - 1].space = text.endsWith(" ") && !inSpace;
    }
    return this.joinExceptions(words);
  }

  piece(string) {
    let found = this.rules.get(string) ?? this.cache.get(string);
    if (!found) {
      found = this.cut(string);
      if (this.cache.size >= CACHE) this.cache.clear();
      this.cache.set(string, found);
    }
    return found;
  }

  cut(string) {
    const before = [];
    const after = [];
    let size = -1;
    while (string && string.length !== size) {
      if (this.rules.has(string)) break;
      size = string.length;
      const pre = this.prefix.exec(string)?.[0] ?? "";
      const noPre = string.slice(pre.length);
      if (pre && noPre && this.rules.has(noPre)) {
        before.push(pre);
        string = noPre;
        break;
      }
      const suf = this.suffix.exec(noPre)?.[0] ?? "";
      const noSuf = string.slice(0, string.length - suf.length);
      if (suf && noSuf && this.rules.has(noSuf)) {
        after.push(suf);
        string = noSuf;
        break;
      }
      if (pre) before.push(pre);
      if (suf) after.push(suf);
      string = string.slice(pre.length, string.length - suf.length);
    }
    const plain = (text) => ({ text, norm: undefined });
    return [...before.map(plain), ...this.middle(string), ...after.reverse().map(plain)];
  }

  /** What is left when both ends have been peeled. */
  middle(string) {
    if (!string) return [];
    const rule = this.rules.get(string);
    if (rule) return rule;
    if (this.url.test(string)) return [{ text: string, norm: undefined }];
    const out = [];
    const add = (text) => text && out.push({ text, norm: undefined });
    let start = 0;
    for (const m of string.matchAll(this.infix)) {
      if (m.index === 0) continue; // spaCy skips a mark at the very start
      add(string.slice(start, m.index));
      add(m[0]);
      start = m.index + m[0].length;
    }
    add(string.slice(start));
    return out;
  }

  /** Some exceptions, such as ":)", were cut into pieces: put them back. */
  joinExceptions(words) {
    const found = [];
    words.forEach(({ text }, i) => {
      for (const pieces of this.pieces.get(text) ?? []) {
        if (pieces.every((p, k) => words[i + k]?.text === p)) {
          found.push([i, i + pieces.length]);
        }
      }
    });
    if (!found.length) return words;
    // The longest first, then the leftmost.
    found.sort((a, b) => b[1] - b[0] - (a[1] - a[0]) || a[0] - b[0]);
    const taken = new Set();
    const ends = new Map();
    for (const [from, to] of found) {
      if (!taken.has(from) && !taken.has(to - 1)) ends.set(from, to);
      for (let i = from; i < to; i++) taken.add(i);
    }
    const out = [];
    for (let i = 0; i < words.length; ) {
      const end = ends.get(i) ?? i + 1;
      const here = words.slice(i, end);
      const last = here.length - 1;
      const text = here.map((w, k) => w.text + (w.space && k < last ? " " : "")).join("");
      const rule = ends.has(i) && this.rules.get(text);
      if (rule) {
        rule.forEach((w, k) =>
          out.push({ ...w, space: k === rule.length - 1 && here[last].space }),
        );
      } else {
        out.push(...here);
      }
      i = end;
    }
    return out;
  }
}
