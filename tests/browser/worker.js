// The whole answer key in a browser worker: differences from spaCy and from the
// Python version of vstf, and speed.

import { Pipeline } from "../../src/pipeline.js";
import { Vstf } from "../../src/vstf.js";

const root = new URL("../../", import.meta.url);
const get = async (path) => {
  const reply = await fetch(new URL(path, root));
  if (!reply.ok) throw new Error(`${path}: ${reply.status}`);
  return reply;
};
const json = async (path) => (await get(path)).json();
const PROSE = ["news", "academic", "public_domain", "legal", "dialogue", "grammar", "names"];

/** Are two JSON values equal, whatever the order of their keys? */
function same(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => same(a[k], b[k]));
}

self.onmessage = async ({ data: kind }) => {
  const files = await json("tests/key/model.json");
  const buffer = await (await get(files[kind].file)).arrayBuffer();
  const start = performance.now();
  const nlp = new Pipeline(buffer);
  const result = { kind, loadMs: Math.round(performance.now() - start), words: 0, different: [] };
  const { sets } = await json("tests/key/manifest.json");
  const prose = [];
  for (const name of Object.keys(sets)) {
    const { units } = await json(`tests/key/${name}.json`);
    if (PROSE.includes(name)) prose.push(...units.map((u) => u.text));
    for (const u of units) {
      const doc = nlp.read(u.text);
      for (const i of u.starts ?? []) doc.starts[Math.abs(i)] = Math.sign(i);
      const got = nlp.parse(doc);
      result.words += u.words.length;
      const same = ["words", "tags", "pos", "heads", "deps", "sents"].every(
        (k) => JSON.stringify(got[k]) === JSON.stringify(u[k]),
      );
      if (!same) result.different.push(u.text);
    }
  }
  // Finished pages, from text to lines.
  const vstf = new Vstf(buffer);
  result.pages = 0;
  result.differentPages = [];
  for (const name of Object.keys(sets).filter((k) => k !== "forced")) {
    const { units } = await json(`tests/key/lines/${name}.json`);
    for (const { file, item, width, mode, page } of units) {
      const content = await (await get(`tests/texts/${file}`)).text();
      const text = item === undefined ? content : JSON.parse(content)[item];
      result.pages++;
      if (!same(vstf.read({ text, width, mode }), page)) result.differentPages.push([file, width, mode]);
    }
  }
  // Ordinary prose by a fresh copy, three times: the parse alone, then all of it.
  const speed = (words, run) =>
    [1, 2, 3].map(() => {
      const t = performance.now();
      for (const text of prose) run(text);
      return Math.round((words / (performance.now() - t)) * 1000);
    });
  const fresh = new Vstf(buffer);
  const { pipeline } = fresh;
  result.proseWords = prose.reduce((n, text) => n + pipeline.read(text).words.length, 0);
  result.parseWordsPerSecond = speed(result.proseWords, (t) => pipeline.parse(pipeline.read(t)));
  result.wordsPerSecond = speed(result.proseWords, (text) => fresh.read({ text }));
  self.postMessage(result);
};
