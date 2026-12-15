// The finished pages, compared with those of the Python version of vstf.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { isReporting } from "../src/cascade.js";
import { Vstf } from "../src/vstf.js";
import { modelBuffer } from "./key.js";

const vstf = new Vstf(modelBuffer());
const at = (path) => new URL(path, import.meta.url);

for (const name of readdirSync(at("key/lines/")).sort()) {
  const { units } = JSON.parse(readFileSync(at(`key/lines/${name}`), "utf8"));
  test(`finished pages: ${name.replace(".json", "")}`, () => {
    for (const { file, item, width, mode, page } of units) {
      const content = readFileSync(at(`texts/${file}`), "utf8");
      const text = item === undefined ? content : JSON.parse(content)[item];
      assert.deepEqual(vstf.read({ text, width, mode }), page, `${file} ${item ?? ""} ${width} ${mode}`);
    }
  });
}

test("verbs of saying and thinking, in every form", () => {
  const verbs = JSON.parse(readFileSync(at("key/verbs.json"), "utf8"));
  for (const [lower, pos, tags] of verbs) {
    const found = vstf.pipeline.model.tags.filter((tag) => isReporting({ lower, pos, tag }));
    assert.equal(found.join(" "), tags, `${lower} ${pos}`);
  }
});
