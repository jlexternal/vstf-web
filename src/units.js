// Stretches of text that stay on one line, whatever the parser makes of them:
//
//     a citation                  (Reed, 2011: On wind)
//     any other short bracket     (n = 12)
//     a short quotation           ‘the price of salt’
//     words that work as one      rather than, as well as, but also
//
// and places where no sentence can start, such as after a comma. All of this goes by
// the words and marks alone. Follows units.py of vstf.

import { size } from "./characters.js";

const CITATION_CHARS = 48; // a longer one may be divided
const BRACKET_CHARS = 20;
const QUOTE_WORDS = 5;
const QUOTE_CHARS = 32;
export const CLOSING = new Map([["(", ")"], ["[", "]"], ["‘", "’"], ["“", "”"]]);
const TOGETHER = [
  ["as", "well", "as"],
  ["rather", "than"],
  ["not", "only"],
  ["but", "also"],
  ["but", "rather"],
];
const ENDS = new Set([".", "!", "?", "…", "...", ":", ";"]);
const PAUSES = new Set([",", ...ENDS]);
const DASHES = new Set(["–", "—", "--"]);
const AFTER = new Set(["’", "”", "'", '"', ")", "]"]); // may follow the end of a sentence

/** Where the bracket or quote that opens here is closed, or null. `texts` are the
 * words of the text. */
export function closing(texts, start) {
  const opening = texts[start];
  const close = CLOSING.get(opening);
  let depth = 0;
  for (let k = start; k < texts.length; k++) {
    if (texts[k] === opening) depth++;
    else if (texts[k] === close && --depth === 0) return k;
  }
  return null;
}

export class Units {
  constructor(characters, words) {
    this.characters = characters;
    this.words = words;
    this.year = characters.pattern("^(?:1[5-9]|20)\\d\\d[a-z]?$");
  }

  /** @param doc the words, not parsed yet
   * @returns the words at which no line may start, each with the first word of the
   *   stretch it is in */
  whole(doc) {
    const { words: texts } = doc;
    const lower = texts.map((w) => this.words.get(w).lower);
    const from = this.places(doc);
    const chars = (a, b) => from[b] + size(texts[b]) - from[a];
    const inside = new Map();
    const add = (k, first) => inside.has(k) || inside.set(k, first);
    for (let i = 0; i < texts.length; i++) {
      const end = CLOSING.has(texts[i]) ? closing(texts, i) : null;
      if (end !== null) {
        const length = chars(i, end);
        if (this.isShortBracket(texts, i, end, length) || this.isShortQuote(texts, i, end, length)) {
          let first = i;
          for (let k = i + 1; k <= end; k++) {
            if (length > QUOTE_CHARS && texts[k - 1] === ";") first = k; // several works: one by one
            else add(k, first);
          }
        }
      }
      for (const pair of TOGETHER) {
        if (!pair.every((w, k) => lower[i + k] === w)) continue;
        for (let k = 1; k < pair.length; k++) add(i + k, i);
      }
    }
    return inside;
  }

  /** Where each word starts in the text. */
  places({ words, spaces }) {
    let at = 0;
    return words.map((w, i) => {
      const from = at;
      at += size(w) + (spaces[i] ? 1 : 0);
      return from;
    });
  }

  /** A short bracket, or a longer one with a year in it: "(1942: 84)". */
  isShortBracket(texts, start, end, length) {
    if (texts[start] !== "(" && texts[start] !== "[") return false;
    if (length <= BRACKET_CHARS) return true;
    return length <= CITATION_CHARS && texts.slice(start, end).some((w) => this.year.test(w));
  }

  /** A few quoted words without a pause between them. */
  isShortQuote(texts, start, end, length) {
    if (texts[start] !== "‘" && texts[start] !== "“") return false;
    if (length > QUOTE_CHARS) return false;
    const words = texts
      .slice(start + 1, end)
      .filter((w) => !this.words.get(w).isPunct && w[0] !== "'" && w[0] !== "’");
    return words.length <= QUOTE_WORDS && !texts.slice(start + 1, end - 1).some((w) => PAUSES.has(w));
  }

  /** Tell the parser where a sentence can't start. */
  forbidStarts(doc) {
    const from = this.places(doc);
    for (let i = 1; i < doc.words.length; i++) {
      if (doc.starts[i] !== 1 && this.continues(doc.words, from, i)) doc.starts[i] = -1;
    }
  }

  continues(texts, from, i) {
    const before = texts[i - 1];
    if (before === "," || DASHES.has(texts[i])) return true;
    if (texts[i] === "(") {
      const end = closing(texts, i);
      if (end !== null) {
        // "... the oldest mills’ (Reed, 2011)."
        const length = from[end] + size(texts[end]) - from[i];
        return !ENDS.has(before) && this.isShortBracket(texts, i, end, length);
      }
    }
    // A small letter after a word or a comma, not after a mark that can end one.
    let last = i - 1;
    while (last > 0 && AFTER.has(texts[last])) last--;
    return this.words.get(texts[i]).small && this.words.get(texts[last]).endsInWord;
  }
}
