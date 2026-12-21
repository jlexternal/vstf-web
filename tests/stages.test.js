// Each stage on what spaCy itself gave the stage before, then all of it together.

import assert from "node:assert/strict";
import { test } from "node:test";

import { Pipeline } from "../src/pipeline.js";
import { SETS, modelBuffer, readSet } from "./key.js";

const nlp = new Pipeline(modelBuffer());

// How far a number may be from spaCy's, whose scores on these texts run from -50
// to 29. The largest difference seen is 0.000023.
const TOLERANCE = 5e-5;

function close(got, want, what) {
  assert.equal(got.length, want.length, what);
  let worst = 0;
  for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i] - want[i]));
  assert.ok(worst <= TOLERANCE, `${what}: off by ${worst}`);
  return worst;
}

/** The text as spaCy split it. */
function docOf(unit) {
  const doc = nlp.read(unit.text);
  for (const i of unit.starts ?? []) doc.starts[Math.abs(i)] = Math.sign(i);
  return doc;
}

for (const name of SETS) {
  const units = readSet(name).filter((u) => u.words.length);

  test(`rows: ${name}`, () => {
    for (const u of units) {
      assert.deepEqual(nlp.rows(docOf(u)).map((r) => [...r]), u.rows, u.text);
    }
  });

  test(`word vectors from spaCy's rows: ${name}`, (t) => {
    let worst = 0;
    for (const u of units) {
      worst = Math.max(worst, close(nlp.network.vectors(u.rows), u.vectors, u.text));
    }
    t.diagnostic(`largest difference ${worst.toExponential(1)}`);
  });

  test(`tags from spaCy's word vectors: ${name}`, (t) => {
    let worst = 0;
    for (const u of units) {
      const scores = nlp.network.tagScores(u.vectors);
      worst = Math.max(worst, close(scores, u.tagScores, u.text));
      assert.deepEqual(nlp.tag(scores), u.tagger, u.text);
    }
    t.diagnostic(`largest difference ${worst.toExponential(1)}`);
  });

  test(`moves and parse from spaCy's word vectors: ${name}`, (t) => {
    let worst = 0;
    for (const u of units) {
      const moves = [];
      const all = [];
      const tree = nlp.tree(docOf(u), u.vectors, (move, scores) => {
        moves.push(move);
        all.push(...scores);
      });
      assert.deepEqual(moves, u.moves, u.text);
      worst = Math.max(worst, close(all, u.moveScores, u.text));
      assert.deepEqual([...tree.heads], u.heads, u.text);
      assert.deepEqual(tree.deps, u.parser, u.text);
      const starts = [...tree.starts.keys()].filter((i) => i === 0 || tree.starts[i] === 1);
      assert.deepEqual(starts, u.sents, u.text);
    }
    t.diagnostic(`largest difference ${worst.toExponential(1)}`);
  });

  test(`tag rules on spaCy's tags and relations: ${name}`, () => {
    for (const u of units) {
      const words = nlp.rules(docOf(u), u.tagger, u.parser);
      assert.deepEqual(words.map((w) => w.TAG), u.tags, u.text);
      assert.deepEqual(words.map((w) => w.POS), u.pos, u.text);
      assert.deepEqual(words.map((w) => w.DEP), u.deps, u.text);
    }
  });

  test(`from text to parse: ${name}`, () => {
    for (const u of readSet(name)) {
      const doc = nlp.parse(docOf(u));
      for (const part of ["words", "tags", "pos", "heads", "deps", "sents"]) {
        assert.deepEqual(doc[part], u[part], `${part} of ${u.text}`);
      }
    }
  });
}
