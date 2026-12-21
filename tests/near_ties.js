// Why does the half-precision model differ? For each text that came out
// different, finds the first decision the two models take differently, and
// prints how far apart the two choices were at full precision.
//
//     node tests/agreement.js f16 && node tests/near_ties.js

import { readFileSync } from "node:fs";

import { Pipeline } from "../src/pipeline.js";
import { modelBuffer } from "./key.js";

const full = new Pipeline(modelBuffer("f32"));
const half = new Pipeline(modelBuffer("f16"));
const lines = readFileSync(new URL("../build/differences.f16.jsonl", import.meta.url), "utf8");

function decisions(nlp, u) {
  const doc = nlp.read(u.text);
  for (const i of u.starts) doc.starts[Math.abs(i)] = Math.sign(i);
  const vectors = nlp.network.vectors(nlp.rows(doc));
  const scores = nlp.network.tagScores(vectors);
  const moves = [];
  nlp.tree(doc, vectors, (best, s) => moves.push([best, Float64Array.from(s)]));
  return { doc, scores, tags: nlp.tag(scores), moves };
}

const gaps = [];
const shifts = [];
let unexplained = 0;
for (const u of lines.trim().split("\n").map((l) => JSON.parse(l))) {
  const a = decisions(full, u);
  const b = decisions(half, u);
  let found = 0;
  const names = full.model.tags;
  a.tags.forEach((tag, i) => {
    if (tag === b.tags[i]) return;
    const at = i * names.length;
    const gap = a.scores[at + names.indexOf(tag)] - a.scores[at + names.indexOf(b.tags[i])];
    gaps.push({ gap, set: u.set, what: `${a.doc.words[i]}: ${tag} or ${b.tags[i]}` });
    found++;
  });
  const n = Math.min(a.moves.length, b.moves.length);
  for (let i = 0; i < n; i++) {
    const [x, s] = a.moves[i];
    const [y, t] = b.moves[i];
    for (let k = 0; k < s.length; k++) shifts.push(Math.abs(s[k] - t[k]));
    if (x === y) continue;
    const name = (k) => full.moves[k].filter(Boolean).join("-");
    gaps.push({ gap: s[x] - s[y], set: u.set, what: `move ${i}: ${name(x)} or ${name(y)}` });
    found++;
    break;
  }
  if (!found) unexplained++;
}
gaps.sort((a, b) => b.gap - a.gap);
shifts.sort((a, b) => a - b);
const part = (list, p) => list[Math.floor((list.length - 1) * p)];
console.log(`${gaps.length} first differences; texts with none found: ${unexplained}`);
console.log(`gap at full precision: largest ${gaps[0].gap.toFixed(4)}, middle ${part(gaps, 0.5).gap.toFixed(4)}`);
console.log(`half precision moves a score by: middle ${part(shifts, 0.5).toFixed(4)}, 99% below ${part(shifts, 0.99).toFixed(4)}, most ${part(shifts, 1).toFixed(4)}`);
for (const g of gaps.slice(0, 12)) console.log(g.gap.toFixed(4), `[${g.set}]`, g.what);

// How usual is such a gap? All decisions of the ordinary texts.
const all = [];
for (const name of ["news", "academic", "public_domain", "legal"]) {
  const { units } = JSON.parse(readFileSync(new URL(`key/${name}.json`, import.meta.url)));
  for (const u of units) {
    for (const [best, s] of decisions(full, { text: u.text, starts: u.starts ?? [] }).moves) {
      let second = -Infinity;
      s.forEach((v, k) => k !== best && v <= s[best] && v > second && (second = v));
      all.push(s[best] - second);
    }
  }
}
all.sort((a, b) => a - b);
const under = all.filter((g) => g < gaps[0].gap).length;
console.log(`ordinary texts: middle gap ${part(all, 0.5).toFixed(2)}; ${under} of ${all.length} decisions are closer than the largest above`);
