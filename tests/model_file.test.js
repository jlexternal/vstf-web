// How the page gets its model file: storage, versions and failures.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { MODEL, loadModel } from "../page/model.js";
import { modelManifest } from "./key.js";

const bytes = new TextEncoder().encode("a small model");
const digest = await crypto.subtle.digest("SHA-256", bytes);
const model = {
  url: new URL("https://example.org/model.bin"),
  bytes: bytes.length,
  sha256: Buffer.from(digest).toString("hex"),
};
const NAME = "vstf-model-" + model.sha256.slice(0, 16);

/** A stand-in for the storage of a browser. */
function storage(stored = {}) {
  const all = new Map(Object.entries(stored).map(([name, body]) => [name, new Map([[model.url.href, body]])]));
  return {
    all,
    open: async (name) => {
      if (!all.has(name)) all.set(name, new Map());
      const files = all.get(name);
      return {
        match: async (url) => (files.has(url.href) ? new Response(files.get(url.href)) : undefined),
        put: async (url, reply) => void files.set(url.href, new Uint8Array(await reply.arrayBuffer())),
      };
    },
    keys: async () => [...all.keys()],
    delete: async (name) => all.delete(name),
  };
}
const real = globalThis.fetch;
let asked = [];
const site = (reply) => {
  asked = [];
  globalThis.fetch = async (url) => (asked.push(url.href), reply());
};
const text = (buffer) => new TextDecoder().decode(buffer);
const settled = () => new Promise((go) => setTimeout(go, 20));

afterEach(() => {
  globalThis.fetch = real;
  delete globalThis.caches;
});

test("the page asks for the model that was checked", () => {
  assert.equal(MODEL.bytes, modelManifest.f32.bytes);
  assert.equal(MODEL.sha256, modelManifest.f32.sha256);
  assert.ok(MODEL.url.href.endsWith(modelManifest.f32.file));
});

test("a first visit downloads and stores it, and drops other versions only", async () => {
  globalThis.caches = storage({ "vstf-model-old": bytes, "other-site-cache": bytes });
  site(() => new Response(bytes));
  const progress = [];
  assert.equal(text(await loadModel((...p) => progress.push(p), model)), "a small model");
  await settled();
  assert.deepEqual([...caches.all.keys()].sort(), ["other-site-cache", NAME].sort());
  assert.deepEqual(progress[0], [0, bytes.length]);
  assert.deepEqual(progress.at(-1), [bytes.length, bytes.length]);
  assert.ok(asked[0].endsWith("?v=" + model.sha256.slice(0, 16)));
});

test("a later visit downloads nothing", async () => {
  globalThis.caches = storage({ [NAME]: bytes });
  site(() => assert.fail("asked the site"));
  assert.equal(text(await loadModel(assert.fail, model)), "a small model");
});

test("a damaged copy in storage is replaced", async () => {
  globalThis.caches = storage({ [NAME]: new TextEncoder().encode("a small mode!") });
  site(() => new Response(bytes));
  assert.equal(text(await loadModel(() => {}, model)), "a small model");
  await settled();
  assert.deepEqual(caches.all.get(NAME).get(model.url.href), bytes);
});

test("it works without storage, or when storage refuses", async () => {
  site(() => new Response(bytes));
  assert.equal(text(await loadModel(() => {}, model)), "a small model");
  const refuse = async () => { throw new Error("no"); };
  globalThis.caches = { open: refuse, keys: refuse, delete: refuse };
  assert.equal(text(await loadModel(() => {}, model)), "a small model");
});

test("failures are told apart, and nothing wrong is stored", async () => {
  globalThis.caches = storage();
  const fails = async (reply, reason) => {
    site(reply);
    await assert.rejects(loadModel(() => {}, model), { message: reason });
  };
  await fails(() => new Response("", { status: 404 }), "the site answered 404");
  await fails(() => Promise.reject(new TypeError("x")), "the connection failed");
  const wrong = "the file is incomplete, or not the version this page needs";
  await fails(() => new Response(bytes.slice(0, 5)), wrong);
  await fails(() => new Response("a small mode!"), wrong);
  await fails(() => new Response("much longer than the model is"), wrong);
  const broken = () => new Response(new ReadableStream({
    pull: (c) => (c.sent ? c.error(new Error("x")) : ((c.sent = true), c.enqueue(bytes.slice(0, 3)))),
  }));
  await fails(broken, "the connection was lost");
  await settled();
  assert.equal(caches.all.get(NAME)?.size ?? 0, 0);
});
