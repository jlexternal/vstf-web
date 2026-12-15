import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { readModel } from "../src/model.js";
import { modelBuffer, modelManifest } from "./key.js";

for (const kind of ["f32", "f16"]) {
  test(`the ${kind} model file reads back equal, number for number`, () => {
    const { arrays } = readModel(modelBuffer(kind));
    const hashes = Object.fromEntries(
      Object.entries(arrays).map(([name, { data }]) => [
        name,
        createHash("sha256")
          .update(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
          .digest("hex"),
      ]),
    );
    assert.deepEqual(hashes, modelManifest[kind].arrays);
  });
}

test("a broken model file is refused", () => {
  const whole = modelBuffer();
  assert.throws(() => readModel(whole.slice(0, -100)), /cut short/);
  assert.throws(() => readModel(new ArrayBuffer(64)), /not a vstf model/);
});
