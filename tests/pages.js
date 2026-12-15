// How often are the finished pages the same as those of the Python version?
//
//     node tests/pages.js [names of sets in build/pages, all by default]
//
// tools/heldout_pages.py makes the sets. Pages that differ go to
// build/pages.different.jsonl. Also counts the blocks whose words do not all come
// back, in order, in their lines; LOST=1 prints them.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

import { Vstf } from "../src/vstf.js";
import { modelBuffer } from "./key.js";

const vstf = new Vstf(modelBuffer());
const { characters } = vstf.pipeline;
const squeeze = (s) => characters.split(s).join("");
const textOf = (sentences) =>
  sentences.flat().map((line) => line.runs.map((run) => run[0]).join("")).join(" ");

const folder = new URL("../build/pages/", import.meta.url);
if (!existsSync(folder)) throw new Error("build/pages is missing: run tools/heldout_pages.py");
const names = process.argv.slice(2);
const different = [];
const table = {};

for (const file of readdirSync(folder).sort()) {
  const name = file.replace(".jsonl", "");
  if (names.length && !names.includes(name)) continue;
  const n = {
    texts: 0, transcripts: 0, tables: 0, words: 0, sentences: 0, lines: 0, different: 0, losing: 0,
  };
  let ms = 0;
  for (const row of readFileSync(new URL(file, folder), "utf8").split("\n").filter(Boolean)) {
    const { text, width, mode, page } = JSON.parse(row);
    const start = performance.now();
    let got;
    try {
      got = vstf.read({ text, width, mode });
    } catch (e) {
      got = { error: e.stack, blocks: [] };
    }
    ms += performance.now() - start;
    n.texts++;
    if (page.mode === "transcript") n.transcripts++;
    if (!isDeepStrictEqual(got, page)) {
      n.different++;
      different.push({ set: name, text, width, mode, page, got });
    }
    for (const { kind, sentences } of page.blocks) {
      if (kind === "table") n.tables++;
      if (!sentences) continue;
      n.sentences += sentences.length;
      n.lines += sentences.flat().length;
      n.words += characters.split(textOf(sentences)).length;
    }
    if (got.error) continue;
    const blocks = vstf.documents.read(text, got.mode);
    got.blocks.forEach(({ sentences }, k) => {
      if (!sentences || squeeze(textOf(sentences)) === squeeze(blocks[k].text)) return;
      n.losing++;
      if (process.env.LOST) {
        console.log(JSON.stringify({ text: blocks[k].text, width, shown: textOf(sentences) }));
      }
    });
  }
  n["words/s"] = Math.round((n.words / ms) * 1000);
  table[name] = n;
}
console.table(table);
writeFileSync(
  new URL("../build/pages.different.jsonl", import.meta.url),
  different.map((d) => `${JSON.stringify(d)}\n`).join(""),
);
