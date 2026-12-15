// The network: word vectors, the tagger's scores, and the parser's scores.

import { ROWS } from "./features.js";

const CACHE = 20000;
const PAD = 4; // empty words that spaCy puts before and after the text

/** out = W x + b, for a matrix W of rows x cols. Eight rows at a time: each
 * number of x is then read once for all eight. */
export function affine(W, b, x, from, cols, out, to, rows) {
  let w = 0;
  let r = 0;
  for (; r + 8 <= rows; r += 8, w += 8 * cols) {
    const w1 = w + cols;
    const w2 = w1 + cols;
    const w3 = w2 + cols;
    const w4 = w3 + cols;
    const w5 = w4 + cols;
    const w6 = w5 + cols;
    const w7 = w6 + cols;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    let s4 = 0;
    let s5 = 0;
    let s6 = 0;
    let s7 = 0;
    for (let c = 0; c < cols; c++) {
      const v = x[from + c];
      s0 += W[w + c] * v;
      s1 += W[w1 + c] * v;
      s2 += W[w2 + c] * v;
      s3 += W[w3 + c] * v;
      s4 += W[w4 + c] * v;
      s5 += W[w5 + c] * v;
      s6 += W[w6 + c] * v;
      s7 += W[w7 + c] * v;
    }
    const o = to + r;
    out[o] = s0 + b[r];
    out[o + 1] = s1 + b[r + 1];
    out[o + 2] = s2 + b[r + 2];
    out[o + 3] = s3 + b[r + 3];
    out[o + 4] = s4 + b[r + 4];
    out[o + 5] = s5 + b[r + 5];
    out[o + 6] = s6 + b[r + 6];
    out[o + 7] = s7 + b[r + 7];
  }
  for (; r < rows; r++, w += cols) {
    let s = 0;
    for (let c = 0; c < cols; c++) s += W[w + c] * x[from + c];
    out[to + r] = s + b[r];
  }
}

export class Network {
  constructor(arrays) {
    const data = (name) => arrays[name].data;
    // JavaScript calculates in float64; keeping the matrices that way saves
    // converting every number each time it is used.
    const matrix = (name) => Float64Array.from(data(name));
    this.width = arrays.embed0.shape[1];
    this.embed = [0, 1, 2, 3, 4, 5].map((k) => data(`embed${k}`));
    this.mix = [0, 1, 2, 3, 4].map((k) => ({
      W: matrix(`mix${k}.W`),
      b: data(`mix${k}.b`),
      pieces: arrays[`mix${k}.W`].shape[1],
      cols: arrays[`mix${k}.W`].shape[2],
      G: data(`norm${k}.G`),
      shift: data(`norm${k}.b`),
    }));
    this.tagger = { W: matrix("tagger.W"), b: data("tagger.b") };
    this.tags = arrays["tagger.W"].shape[0];
    this.narrow = { W: matrix("narrow.W"), b: data("narrow.b") };
    this.lower = { W: matrix("lower.W"), b: data("lower.b"), pad: data("lower.pad") };
    [this.features, this.hidden, this.pieces, this.state] = arrays["lower.W"].shape;
    this.upper = { W: matrix("upper.W"), b: data("upper.b") };
    this.moves = arrays["upper.W"].shape[0];
    this.cache = new Map();
    this.joined = new Float32Array(ROWS * this.width);
    this.unmaxed = new Float32Array(Math.max(...this.mix.map((m) => m.pieces)) * this.width);
  }

  /** Matrix, keep the largest of every three, then bring to a common scale. */
  layer({ W, b, pieces, cols, G, shift }, x, from, out, to) {
    const { width, unmaxed } = this;
    affine(W, b, x, from, cols, unmaxed, 0, width * pieces);
    let sum = 0;
    for (let i = 0; i < width; i++) {
      let best = unmaxed[i * pieces];
      for (let p = 1; p < pieces; p++) best = Math.max(best, unmaxed[i * pieces + p]);
      out[to + i] = best;
      sum += best;
    }
    const mean = sum / width;
    let spread = 0;
    for (let i = 0; i < width; i++) spread += (out[to + i] - mean) ** 2;
    const scale = 1 / Math.sqrt(spread / width + 1e-8);
    for (let i = 0; i < width; i++) {
      out[to + i] = (out[to + i] - mean) * scale * G[i] + shift[i];
    }
  }

  /** A word on its own: look up its rows and mix them. Kept for the next time. */
  word(rows) {
    const key = String.fromCharCode(...rows);
    let out = this.cache.get(key);
    if (!out) {
      const { width, joined } = this;
      this.embed.forEach((table, k) => {
        for (let i = 0; i < width; i++) {
          joined[k * width + i] =
            table[rows[4 * k] * width + i] +
            table[rows[4 * k + 1] * width + i] +
            table[rows[4 * k + 2] * width + i] +
            table[rows[4 * k + 3] * width + i];
        }
      });
      out = new Float32Array(width);
      this.layer(this.mix[0], joined, 0, out, 0);
      if (this.cache.size >= CACHE) this.cache.clear();
      this.cache.set(key, out);
    }
    return out;
  }

  /** @param rows the 24 rows of each word. @returns one vector per word. */
  vectors(rows) {
    const { width } = this;
    const total = rows.length + 2 * PAD;
    // One more empty word at both ends saves a special case for the neighbours.
    let x = new Float32Array((total + 2) * width);
    let y = new Float32Array((total + 2) * width);
    rows.forEach((r, i) => x.set(this.word(r), (i + PAD + 1) * width));
    for (let k = 1; k < this.mix.length; k++) {
      for (let i = 1; i <= total; i++) {
        this.layer(this.mix[k], x, (i - 1) * width, y, i * width);
        for (let j = i * width; j < (i + 1) * width; j++) y[j] += x[j];
      }
      [x, y] = [y, x];
    }
    return x.slice((PAD + 1) * width, (PAD + 1 + rows.length) * width);
  }

  /** @returns a row of scores per word, one score for each tag. */
  tagScores(vectors) {
    const { W, b } = this.tagger;
    const n = vectors.length / this.width;
    const out = new Float32Array(n * this.tags);
    for (let i = 0; i < n; i++) {
      affine(W, b, vectors, i * this.width, this.width, out, i * this.tags, this.tags);
    }
    return out;
  }

  /** Scores for the parser's next move, given the words at eight positions. */
  scorer(vectors) {
    const { features, hidden, pieces, state, moves } = this;
    const n = vectors.length / this.width;
    const size = hidden * pieces;
    const narrow = new Float32Array(n * state);
    for (let i = 0; i < n; i++) {
      affine(this.narrow.W, this.narrow.b, vectors, i * this.width, this.width, narrow, i * state, state);
    }
    // What a word adds at a position is worked out when it is first needed.
    const parts = new Array(n * features);
    const matrices = Array.from({ length: features }, (_, f) =>
      this.lower.W.subarray(f * size * state, (f + 1) * size * state),
    );
    const none = new Float32Array(size);
    const sums = new Float32Array(size);
    const largest = new Float32Array(hidden);
    const out = new Float32Array(moves);
    return (positions) => {
      sums.set(this.lower.b);
      for (let f = 0; f < features; f++) {
        const word = positions[f];
        let part;
        if (word < 0) {
          part = this.lower.pad.subarray(f * size, (f + 1) * size);
        } else {
          part = parts[word * features + f];
          if (!part) {
            part = parts[word * features + f] = new Float32Array(size);
            affine(matrices[f], none, narrow, word * state, state, part, 0, size);
          }
        }
        for (let i = 0; i < size; i++) sums[i] += part[i];
      }
      for (let h = 0; h < hidden; h++) {
        let best = sums[h * pieces];
        for (let p = 1; p < pieces; p++) best = Math.max(best, sums[h * pieces + p]);
        largest[h] = best;
      }
      affine(this.upper.W, this.upper.b, largest, 0, hidden, out, 0, moves);
      return out;
    };
  }
}
