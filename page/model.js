// Gets the model file: from the browser's storage, or else from the site.

/** The file this version of the page needs. A test compares it with the answer key. */
export const MODEL = {
  url: new URL("../model/en_core_web_sm-3.8.0.f32.bin", import.meta.url),
  bytes: 6888448,
  sha256: "f8aa08d1bdbc1331b03ba926ec4d298856206b02cd4140e55f59cd5e694e8fbe",
};

// The start of the checksum is the version, so another file never passes for this one.
const PREFIX = "vstf-model-";
const version = (model) => model.sha256.slice(0, 16);

const hex = (buffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Is this the whole file, unchanged? Browsers offer checksums only to pages from
 * https or this computer; elsewhere the size has to do. */
async function isWhole(buffer, model) {
  if (buffer.byteLength !== model.bytes) return false;
  if (!globalThis.crypto?.subtle) return true;
  return hex(await crypto.subtle.digest("SHA-256", buffer)) === model.sha256;
}

// Storage is only a help: private windows and full disks may refuse it.
async function fromStorage(model) {
  try {
    const cache = await caches.open(PREFIX + version(model));
    const reply = await cache.match(model.url);
    const buffer = await reply?.arrayBuffer();
    return buffer && (await isWhole(buffer, model)) ? buffer : null;
  } catch {
    return null;
  }
}

async function toStorage(buffer, model) {
  try {
    const name = PREFIX + version(model);
    const cache = await caches.open(name);
    await cache.put(model.url, new Response(buffer));
    for (const other of await caches.keys()) {
      if (other.startsWith(PREFIX) && other !== name) await caches.delete(other);
    }
  } catch {
    // The page works without; the next visit downloads the file again.
  }
}

async function download(model, onProgress) {
  const url = new URL(model.url);
  url.searchParams.set("v", version(model)); // past older copies on the way here
  let reply;
  try {
    reply = await fetch(url, { cache: "no-store" });
  } catch {
    throw new Error("the connection failed");
  }
  if (!reply.ok) throw new Error(`the site answered ${reply.status}`);
  const parts = [];
  let done = 0;
  const reader = reply.body.getReader();
  onProgress(0, model.bytes);
  for (;;) {
    let part;
    try {
      part = await reader.read();
    } catch {
      throw new Error("the connection was lost");
    }
    if (part.done) break;
    parts.push(part.value);
    done += part.value.length;
    if (done > model.bytes) {
      reader.cancel().catch(() => {});
      break;
    }
    onProgress(done, model.bytes);
  }
  const buffer = await new Blob(parts).arrayBuffer();
  if (!(await isWhole(buffer, model))) {
    throw new Error("the file is incomplete, or not the version this page needs");
  }
  return buffer;
}

/** The model file as an ArrayBuffer. `onProgress(done, total)` is called during a
 * download, in bytes, and not at all if the file was stored. */
export async function loadModel(onProgress, model = MODEL) {
  const stored = await fromStorage(model);
  if (stored) return stored;
  const buffer = await download(model, onProgress);
  toStorage(buffer, model); // no need to wait for it
  return buffer;
}
