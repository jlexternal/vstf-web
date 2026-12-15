// The answer key and the model file, for the tests.

import { existsSync, readFileSync } from "node:fs";

const at = (path) => new URL(`../${path}`, import.meta.url);
const json = (path) => JSON.parse(readFileSync(at(path), "utf8"));

export const manifest = json("tests/key/manifest.json");
export const modelManifest = json("tests/key/model.json");
export const SETS = Object.keys(manifest.sets);

export function modelBuffer(kind = "f32") {
  const path = modelManifest[kind].file;
  if (!existsSync(at(path))) {
    throw new Error(`${path} is missing: run tools/export_model.py`);
  }
  const b = readFileSync(at(path));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

/** The texts of one set, each with the network's scores that spaCy computed. */
export function readSet(name) {
  const { units } = json(`tests/key/${name}.json`);
  const path = `build/key/${name}.f32`;
  if (!existsSync(at(path))) {
    throw new Error(`${path} is missing: run tools/answer_key.py`);
  }
  const b = readFileSync(at(path));
  const scores = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  let from = 0;
  const take = (n) => scores.subarray(from, (from += n));
  for (const u of units) {
    const n = u.words.length;
    u.vectors = take(n * 96);
    u.tagScores = take(n * 50);
    u.moveScores = take(u.moves.length * 106);
  }
  if (from !== scores.length) throw new Error(`${path} does not fit the key`);
  return units;
}
