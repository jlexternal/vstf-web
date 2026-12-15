import assert from "node:assert/strict";
import { test } from "node:test";

import { Characters } from "../src/characters.js";
import { readModel } from "../src/model.js";
import { Tokenizer } from "../src/tokenizer.js";
import { SETS, modelBuffer, readSet } from "./key.js";

const model = readModel(modelBuffer());
const tokenizer = new Tokenizer(model.tokenizer, new Characters(model.characters));

for (const name of SETS) {
  test(`words and spaces: ${name}`, () => {
    for (const unit of readSet(name)) {
      const words = tokenizer.split(unit.text);
      assert.deepEqual(words.map((w) => w.text), unit.words, unit.text);
      assert.equal(words.map((w) => (w.space ? 1 : 0)).join(""), unit.spaces, unit.text);
    }
  });
}
