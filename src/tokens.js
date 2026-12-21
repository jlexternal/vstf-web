// A parsed text as linked words, with the parts of spaCy's Doc and Token that the
// layout rules use.

import { size } from "./characters.js";

const LEFT = new Set(["(", "[", "{", "<", '"', "'", "«", "‘", "‚", "‛", "“", "„", "‟", "‹", "❮", "``"]);
const RIGHT = new Set([")", "]", "}", ">", '"', "'", "»", "’", "”", "›", "❯", "''"]);
const QUOTES = new Set([
  '"', "'", "`", "«", "»", "‘", "’", "‚", "‛", "“", "”", "„", "‟", "‹", "›", "❮", "❯", "''", "``",
]);

/** What can be said about a word without its neighbours. */
export class Words {
  constructor(characters) {
    this.characters = characters;
    this.known = new Map();
  }

  get(text) {
    let word = this.known.get(text);
    if (!word) {
      if (this.known.size > 50000) this.known.clear();
      const c = this.characters;
      const all = (table) => [...text].every((x) => c.in(table, x.codePointAt(0)));
      const alnum = [...text].map((x) => c.in("alnum", x.codePointAt(0)));
      const isSpace = c.allSpace(text);
      const isPunct = all("punct");
      word = {
        lower: c.lower(text),
        size: size(text),
        isSpace,
        isPunct,
        counts: !isSpace && !isPunct, // is it a word at all?
        isAlpha: all("alpha"),
        isCurrency: all("currency"),
        isLeft: LEFT.has(text),
        isRight: RIGHT.has(text),
        isQuote: QUOTES.has(text),
        capital: c.isUpper(String.fromCodePoint(text.codePointAt(0))),
        small: c.in("lowercase", text.codePointAt(0)),
        endsInWord: alnum.at(-1), // its last character is a letter or a digit
        startsInWord: alnum[0],
        isEnding: /^['’]./su.test(text) && alnum.slice(1).every(Boolean), // "'s"
        hasDigit: [...text].some((x) => c.isDigit(x.codePointAt(0))),
      };
      this.known.set(text, word);
    }
    return word;
  }
}

export class Token {
  constructor(doc, i, text, space, word) {
    this.doc = doc; // all words of the text, in order
    this.i = i;
    this.text = text;
    this.space = space; // is it followed by a space?
    Object.assign(this, word);
    this.marker = null; // the list marker in front of it
    this.unit = null; // the first word of the stretch it may not be parted from
  }

  /** The words that depend on this one, as spaCy lists them: only those between
   * the edges of its phrase. */
  get children() {
    return [...this.lefts, ...this.rights];
  }

  get lefts() {
    return this.before.filter((c) => c.i >= this.leftEdge);
  }

  get rights() {
    return this.after.filter((c) => c.i <= this.rightEdge);
  }

  /** How many words its phrase has, without punctuation. */
  get phraseSize() {
    if (this.count === undefined) {
      this.count = this.counts ? 1 : 0;
      for (const c of this.children) this.count += c.phraseSize;
    }
    return this.count;
  }

  isAncestor(other) {
    for (let t = other; t.head !== t; ) {
      t = t.head;
      if (t === this) return true;
    }
    return false;
  }

  /** The words joined to this one by "and", without itself. */
  get conjuncts() {
    let start = this;
    while (start.head !== start && start.dep === "conj") start = start.head;
    const out = [start];
    for (const word of out) out.push(...word.rights.filter((c) => c.dep === "conj"));
    return out.filter((w) => w !== this);
  }
}

/**
 * @param parsed what Pipeline.parse gives
 * @returns {tokens, sentences}: each sentence is {start, end, root}, from its
 *   first word up to, and not with, `end`
 */
export function link(parsed, words) {
  const tokens = [];
  parsed.words.forEach((text, i) => {
    const t = new Token(tokens, i, text, parsed.spaces[i], words.get(text));
    t.tag = parsed.tags[i];
    t.pos = parsed.pos[i];
    t.dep = parsed.deps[i];
    t.leftEdge = parsed.left[i];
    t.rightEdge = parsed.right[i];
    t.before = [];
    t.after = [];
    tokens.push(t);
  });
  for (const t of tokens) {
    t.head = tokens[parsed.heads[t.i]];
    if (t.head !== t) (t.i < t.head.i ? t.head.before : t.head.after).push(t);
  }
  const sentences = parsed.sents.map((start, k) => {
    const end = parsed.sents[k + 1] ?? tokens.length;
    return { start, end, root: root(tokens.slice(start, end), tokens.length) };
  });
  return { tokens, sentences };
}

/** The main word of a sentence. Where links between words cross, a sentence can
 * lack one of its own; then it is the word nearest to one. */
function root(toks, total) {
  const own = toks.find((t) => t.head === t);
  if (own) return own;
  const start = toks[0].i;
  let best = toks[0];
  let least = total;
  for (const t of toks) {
    if (t.head.i >= start && t.head.i < start + toks.length) continue;
    let steps = 0;
    if (!t.counts && !t.before.length && !t.after.length) steps = total - 1;
    else for (let w = t; w.head !== w; w = w.head) steps++;
    if (steps < least) {
      least = steps;
      best = t;
    }
  }
  return best;
}
