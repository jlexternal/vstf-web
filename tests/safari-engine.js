// The answer key in JavaScriptCore, the engine of Safari, without a browser:
//
//   cd tests && /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc \
//     -m safari-engine.js
//
// The command-line tool lacks a few things that browsers have; they come first.

/* global readFile, print, preciseTime */

const bytesOf = (path) => readFile(path, "binary");

globalThis.TextEncoder ??= class {
  encode(string) {
    const out = [];
    for (const c of string) {
      const p = c.codePointAt(0);
      if (p < 0x80) out.push(p);
      else if (p < 0x800) out.push(0xc0 | (p >> 6), 0x80 | (p & 63));
      else if (p < 0x10000) out.push(0xe0 | (p >> 12), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
      else {
        out.push(0xf0 | (p >> 18), 0x80 | ((p >> 12) & 63), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
      }
    }
    return Uint8Array.from(out);
  }
};
globalThis.TextDecoder ??= class {
  decode(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; ) {
      const b = bytes[i];
      const more = b < 0x80 ? 0 : b < 0xe0 ? 1 : b < 0xf0 ? 2 : 3;
      let p = more ? b & (0x3f >> more) : b;
      for (let k = 1; k <= more; k++) p = (p << 6) | (bytes[i + k] & 63);
      out += String.fromCodePoint(p);
      i += more + 1;
    }
    return out;
  }
};

const { Pipeline } = await import("../src/pipeline.js");
const { Vstf } = await import("../src/vstf.js");
const json = (path) => JSON.parse(new TextDecoder().decode(bytesOf(path)));

const file = json("key/model.json").f32.file;
const raw = bytesOf(`../${file}`);
const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const nlp = new Pipeline(buffer);
let words = 0;
let different = 0;
const prose = [];
for (const name of Object.keys(json("key/manifest.json").sets)) {
  const { units } = json(`key/${name}.json`);
  if (["news", "academic", "public_domain", "legal", "grammar"].includes(name)) {
    prose.push(...units.map((u) => u.text));
  }
  for (const u of units) {
    const doc = nlp.read(u.text);
    for (const i of u.starts ?? []) doc.starts[Math.abs(i)] = Math.sign(i);
    const got = nlp.parse(doc);
    words += u.words.length;
    const same = ["words", "tags", "pos", "heads", "deps", "sents"].every(
      (k) => JSON.stringify(got[k]) === JSON.stringify(u[k]),
    );
    if (!same) {
      different++;
      print("differs:", u.text.slice(0, 80));
    }
  }
}
print(`${words} words, ${different} texts with a difference`);

function same(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => same(a[k], b[k]));
}
const vstf = new Vstf(buffer);
let pages = 0;
let differentPages = 0;
for (const name of Object.keys(json("key/manifest.json").sets)) {
  if (name === "forced") continue;
  for (const { file, item, width, mode, page } of json(`key/lines/${name}.json`).units) {
    const content = new TextDecoder().decode(bytesOf(`texts/${file}`));
    const text = item === undefined ? content : JSON.parse(content)[item];
    pages++;
    if (!same(vstf.read({ text, width, mode }), page)) {
      differentPages++;
      print("page differs:", file, width, mode);
    }
  }
}
print(`${pages} finished pages, ${differentPages} with a difference`);

for (let i = 0; i < 3; i++) {
  const start = preciseTime();
  let n = 0;
  for (const text of prose) n += nlp.parse(nlp.read(text)).words.length;
  const parsed = preciseTime();
  for (const text of prose) vstf.read({ text });
  const speed = (seconds) => Math.round(n / seconds);
  print(`words per second on prose: ${speed(parsed - start)} parsed, ${speed(preciseTime() - parsed)} laid out`);
}
