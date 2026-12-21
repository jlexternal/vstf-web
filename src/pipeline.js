// Text in; words, tags, parse and sentences out, as spaCy gives them.

import { Characters } from "./characters.js";
import { Features } from "./features.js";
import { readModel } from "./model.js";
import { Network } from "./network.js";
import { parse, splitMove, uncross } from "./parser.js";
import { applyRules } from "./rules.js";
import { Tokenizer } from "./tokenizer.js";

export class Pipeline {
  /** @param {ArrayBuffer} buffer the model file */
  constructor(buffer) {
    const model = readModel(buffer);
    this.model = model;
    this.characters = new Characters(model.characters);
    this.tokenizer = new Tokenizer(model.tokenizer, this.characters);
    this.features = new Features(model, this.characters);
    this.network = new Network(model.arrays);
    this.moves = model.moves.map(splitMove);
  }

  /** The words of a text, not parsed yet. Before parsing, set `starts[i] = 1` to make
   * word i the start of a sentence, or -1 if none may start there. */
  read(text) {
    const words = this.tokenizer.split(text);
    return {
      text,
      words: words.map((w) => w.text),
      norms: words.map((w) => w.norm),
      spaces: words.map((w) => w.space),
      starts: new Int8Array(words.length),
    };
  }

  rows(doc) {
    return doc.words.map((w, i) => this.features.rows(w, doc.norms[i], doc.spaces[i]));
  }

  /** The best tag for each word. */
  tag(scores) {
    const { tags } = this.model;
    const out = [];
    for (let at = 0; at < scores.length; at += tags.length) {
      let best = 0;
      for (let k = 1; k < tags.length; k++) if (scores[at + k] > scores[at + best]) best = k;
      out.push(tags[best]);
    }
    return out;
  }

  /** @returns {heads, deps, starts}: starts[i] is 1 where a sentence starts */
  tree(doc, vectors, seen) {
    const tree = parse(doc.starts, this.moves, this.network.scorer(vectors), seen);
    return uncross(tree, (i) => this.characters.allSpace(doc.words[i]));
  }

  rules(doc, tags, deps) {
    return applyRules(
      this.model.tag_rules,
      doc.words.map((w, i) => ({
        TAG: tags[i],
        DEP: deps[i],
        LOWER: this.characters.lower(w),
        IS_SPACE: this.characters.allSpace(w),
      })),
    );
  }

  /** Adds tags, pos, heads, deps, sents (the first word of each sentence), and
   * left and right (the first and last word of each word's phrase). */
  parse(doc) {
    if (!doc.words.length) {
      return { ...doc, tags: [], pos: [], heads: [], deps: [], sents: [], left: [], right: [] };
    }
    const vectors = this.network.vectors(this.rows(doc));
    const tags = this.tag(this.network.tagScores(vectors));
    const { heads, deps, starts, left, right } = this.tree(doc, vectors);
    const words = this.rules(doc, tags, deps);
    return {
      ...doc,
      tags: words.map((w) => w.TAG),
      pos: words.map((w) => w.POS),
      heads: [...heads],
      deps: words.map((w) => w.DEP),
      sents: [...starts.keys()].filter((i) => i === 0 || starts[i] === 1),
      left,
      right,
    };
  }
}
