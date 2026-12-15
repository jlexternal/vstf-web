// What the network sees of a word: 24 rows of its tables, four for each of six
// features (normal form, first letter, last three letters, shape, whether a space
// follows, whether the word is itself space).

import { hashString, pickRows } from "./hash.js";

const CACHE = 50000;
export const ROWS = 24;

export class Features {
  constructor(model, characters) {
    this.characters = characters;
    this.seeds = model.seeds;
    this.sizes = model.seeds.map((_, k) => model.arrays[`embed${k}`].shape[0]);
    // Words that share a name with one of spaCy's symbols have a fixed number.
    this.symbols = new Map(Object.entries(model.symbols));
    this.baseNorms = new Map(Object.entries(model.base_norms));
    const ids = model.arrays.norm_ids.data;
    this.norms = new Map(
      model.norms.map((norm, i) => [`${ids[2 * i + 1]},${ids[2 * i]}`, norm]),
    );
    this.cache = new Map();
  }

  /** The number spaCy gives a string, as [high, low] halves. */
  id(string) {
    if (!string) return [0, 0];
    const symbol = this.symbols.get(string);
    return symbol === undefined ? hashString(string) : [0, symbol];
  }

  /** The normal form: "colour" is "color", "€" is "$", "The" is "the". */
  norm(word) {
    return (
      this.norms.get(this.id(word).join()) ??
      this.baseNorms.get(word) ??
      this.characters.lower(word)
    );
  }

  /** @param norm the normal form, if the tokenizer's exceptions set one */
  rows(word, norm, space) {
    const key = `${space ? 1 : 0}${norm ?? ""}\0${word}`;
    let rows = this.cache.get(key);
    if (!rows) {
      const chars = [...word];
      const ids = [
        this.id(norm || this.norm(word)),
        this.id(chars[0]),
        this.id(chars.slice(-3).join("")),
        this.id(this.characters.shape(chars)),
        [0, space ? 1 : 0],
        [0, this.characters.allSpace(word) ? 1 : 0],
      ];
      rows = new Uint16Array(ROWS);
      ids.forEach(([hi, lo], k) => pickRows(hi, lo, this.seeds[k], this.sizes[k], rows, 4 * k));
      if (this.cache.size >= CACHE) this.cache.clear();
      this.cache.set(key, rows);
    }
    return rows;
  }
}
