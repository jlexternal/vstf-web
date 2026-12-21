// How often does JavaScript agree with spaCy, from text to parse?
//
//     node tests/agreement.js [f32|f16]
//
// Compares the answer key and, if tools/heldout.py has been run, the held-out
// texts. Texts with any difference go to build/differences.<kind>.jsonl.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

import { Pipeline } from "../src/pipeline.js";
import { SETS, modelBuffer, readSet } from "./key.js";

const kind = process.argv[2] ?? "f32";
const nlp = new Pipeline(modelBuffer(kind));
const heldout = new URL("../build/heldout/", import.meta.url);
const different = [];

function compare(title, units) {
  const n = { texts: 0, words: 0, sentences: 0, split: 0, tags: 0, pos: 0, parse: 0, sents: 0, changed: 0 };
  const start = performance.now();
  for (const u of units) {
    const doc = nlp.read(u.text);
    for (const i of u.starts ?? []) doc.starts[Math.abs(i)] = Math.sign(i);
    const got = nlp.parse(doc);
    n.texts++;
    n.words += u.words.length;
    n.sentences += u.sents.length;
    const spaces = got.spaces.map((s) => (s ? 1 : 0)).join("");
    let same = true;
    if (got.words.join("\0") !== u.words.join("\0") || spaces !== u.spaces) {
      n.split++;
      same = false;
    } else {
      const count = (differs) => {
        const k = u.words.filter((_, i) => differs(i)).length;
        if (k) same = false;
        return k;
      };
      n.tags += count((i) => got.tags[i] !== u.tags[i]);
      n.pos += count((i) => got.pos[i] !== u.pos[i]);
      n.parse += count((i) => got.heads[i] !== u.heads[i] || got.deps[i] !== u.deps[i]);
      if (got.sents.join() !== u.sents.join()) {
        n.sents++;
        same = false;
      }
    }
    if (!same) {
      n.changed++;
      const { text, words, tags, pos, heads, deps, sents } = got;
      different.push({ set: title, text, starts: u.starts ?? [], words, tags, pos, heads, deps, sents });
    }
  }
  n.speed = Math.round((n.words / (performance.now() - start)) * 1000);
  return n;
}

const table = {};
const sum = (rows) =>
  rows.reduce((a, b) => Object.fromEntries(Object.keys(b).map((k) => [k, (a[k] ?? 0) + b[k]])), {});

const key = compare("answer key", SETS.flatMap(readSet));
table["answer key"] = key;
const rows = [];
if (existsSync(heldout)) {
  for (const file of readdirSync(heldout).sort()) {
    const lines = readFileSync(new URL(file, heldout), "utf8").trim().split("\n");
    const title = file.replace(".jsonl", "");
    rows.push((table[title] = compare(title, lines.map((l) => JSON.parse(l)))));
  }
  table["held-out, all"] = { ...sum(rows), speed: "" };
}
console.log(`${kind}: texts, words and sentences compared; then differences:`);
console.log("texts split differently, words with another tag, class or parse,");
console.log("texts with other sentences, texts with any difference; words per second");
console.table(table);
writeFileSync(
  new URL(`../build/differences.${kind}.jsonl`, import.meta.url),
  different.map((d) => JSON.stringify(d) + "\n").join(""),
);
