// Reads EPUB books: a zip file with a web page for each part of the book, a list that
// puts them in order, and a table of contents. Everything happens in the browser.
//
// The local version of vstf has the same file, as src/vstf/static/epub.js.

import { agree, kindOfMark, noteAt, numberedLists, pairsWithin, plainMarks, tie } from "./notes.js";

/** What went wrong, in words for the reader. */
export class BookError extends Error {}

const TEXT_BYTES = 40e6; // the most that one file may unpack to
const IMAGE_BYTES = 80e6;
const CHAPTER_CHARS = 60000; // about 10,000 words

// --- The zip file ---

const bytesOf = async (blob) => new DataView(await blob.arrayBuffer());

/** The files in a zip file, by name: {method, locked, from, size}. */
export class Zip {
  static async open(blob) {
    const tail = await bytesOf(blob.slice(Math.max(0, blob.size - 65557)));
    let at = tail.byteLength - 22;
    while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at--;
    if (at < 0) throw new BookError("This is not an EPUB file, or a part of it is missing");
    const size = tail.getUint32(at + 12, true), from = tail.getUint32(at + 16, true);
    if (from === 0xffffffff || size === 0xffffffff) throw new BookError("This file is too large");
    // Where the list really is; anything in front of the zip file moves it.
    const start = blob.size - tail.byteLength + at - size;
    if (start < from) throw new BookError("A part of this file is missing");
    const list = await bytesOf(blob.slice(start, start + size));
    const zip = new Zip();
    zip.blob = blob;
    zip.files = new Map();
    zip.lower = new Map(); // some books get the capitals wrong
    for (let p = 0; p + 46 <= size && list.getUint32(p, true) === 0x02014b50; ) {
      const length = list.getUint16(p + 28, true);
      if (p + 46 + length > size) throw new BookError("This file is damaged");
      const name = new TextDecoder().decode(new Uint8Array(list.buffer, p + 46, length));
      zip.files.set(name, {
        locked: (list.getUint16(p + 8, true) & 1) === 1,
        method: list.getUint16(p + 10, true),
        size: list.getUint32(p + 20, true),
        from: list.getUint32(p + 42, true) + start - from,
      });
      zip.lower.set(name.toLowerCase(), name);
      p += 46 + length + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
    }
    return zip;
  }

  /** The name as the zip file has it, or null. */
  find(name) {
    return this.files.has(name) ? name : (this.lower.get(name.toLowerCase()) ?? null);
  }

  /** The unpacked bytes of a file. */
  async read(name, most) {
    const { locked, method, size, from } = this.files.get(name);
    if (locked) throw new BookError("This file needs a password");
    const head = await bytesOf(this.blob.slice(from, from + 30));
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) {
      throw new BookError("This file is damaged");
    }
    const start = from + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const packed = this.blob.slice(start, start + size);
    if (method !== 0 && method !== 8) throw new BookError("This file is packed in an unknown way");
    const stream = method ? packed.stream().pipeThrough(new DecompressionStream("deflate-raw")) : packed.stream();
    const parts = [];
    let total = 0;
    const reader = stream.getReader();
    try {
      for (let part; !(part = await reader.read()).done; ) {
        parts.push(part.value);
        if ((total += part.value.length) > most) break;
      }
    } catch {
      throw new BookError("This file is damaged");
    }
    if (total > most) {
      reader.cancel().catch(() => {});
      throw new BookError("A part of this book is too large");
    }
    const out = new Uint8Array(total);
    let to = 0;
    for (const part of parts) {
      out.set(part, to);
      to += part.length;
    }
    return out;
  }

  async text(name) {
    const bytes = await this.read(name, TEXT_BYTES);
    let label = "utf-8";
    if (bytes[0] === 0xfe && bytes[1] === 0xff) label = "utf-16be";
    else if (bytes[0] === 0xff && bytes[1] === 0xfe) label = "utf-16le";
    else {
      const top = String.fromCharCode(...bytes.subarray(0, 200));
      label = /^[^<]*<\?xml[^>]*encoding\s*=\s*["']([\w.-]+)/.exec(top)?.[1] ?? label;
    }
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      return new TextDecoder().decode(bytes);
    }
  }
}

// --- Names of files, as the pages of a book write them ---

const HERE = "https://book.invalid/";
const encode = (name) => name.split("/").map(encodeURIComponent).join("/");
const decode = (s) => {
  try { return decodeURIComponent(s); } catch { return s; }
};

/** What `href` in the file `base` points to: [name, place in it], or null. */
function resolve(base, href) {
  const [path, place = ""] = href.trim().split("#");
  if (!path) return [base, decode(place)];
  let url;
  try { url = new URL(path, HERE + encode(base)); } catch { return null; }
  return url.href.startsWith(HERE) ? [decode(url.pathname.slice(1)), decode(place)] : null;
}

// --- XML ---

const parse = (text) => new DOMParser().parseFromString(text, "application/xml");
const isBroken = (doc) => doc.querySelector("parsererror") !== null;

/** XML that may use names of characters, such as "&nbsp;", that only web pages know. */
function xml(text) {
  const doc = parse(text);
  if (!isBroken(doc)) return doc;
  const known = new DOMParser().parseFromString("", "text/html").createElement("p");
  return parse(text.replace(/&(?!(?:amp|lt|gt|quot|apos);)[a-z]\w*;/gi, (name) => {
    known.innerHTML = name;
    return known.textContent.replace(/[&<]/g, (c) => `&#${c.charCodeAt(0)};`);
  }));
}
const all = (node, name) => [...node.getElementsByTagNameNS("*", name)];
const kids = (node, name) => [...node.children].filter((c) => c.localName === name);
const tidy = (t) => (t ?? "").replace(/\s+/g, " ").trim();
const typeOf = (el) => el.getAttribute("epub:type") ?? "";

// Ways to scramble the fonts of a book, which leave its text readable.
const FONTS_ONLY = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);

const PAGE_TYPES = new Set(["application/xhtml+xml", "text/html", "application/x-dtbook+xml"]);

// --- Places in a page of the book ---

// A chapter starts in front of these, not inside them.
const WHOLE = new Set(("P H1 H2 H3 H4 H5 H6 A SPAN B I EM STRONG SMALL BIG FONT SUP SUB CITE U LI DT DD " +
  "TD TH TR TBODY THEAD TABLE CAPTION FIGCAPTION").split(" "));

const holds = (node) => node.textContent.trim() !== ""
  || (node.nodeType === 1 && (/^(IMG|SVG)$/i.test(node.tagName) || node.querySelector("img,svg") !== null));
const near = (node, side) => {
  for (let n = node[side]; n; n = n[side]) if (n.nodeType !== 8 && holds(n)) return true;
  return false;
};

/** The element with which the part named `place` starts, or null for the start of
 * the page. */
function startOf(body, place) {
  const name = CSS.escape(place);
  let el = place ? body.querySelector(`#${name}`) ?? body.querySelector(`[name="${name}"]`) : null;
  if (!el || el === body) return null;
  for (;;) {
    const up = el.parentElement, before = near(el, "previousSibling");
    if (up === body) return before ? el : null;
    if (before && !WHOLE.has(up.tagName)) return el;
    // An empty mark at the end of a paragraph belongs to what comes next.
    if (before && !holds(el) && !near(el, "nextSibling") && up.nextElementSibling) {
      return up.nextElementSibling;
    }
    el = up;
  }
}

// Page numbers of the printed book, in the middle of the text.
const PAGE_MARK = /^(page-?(num(ber)?|no|break)|pg-?num)$/i;
const PAGE_NUMBER = /^[[({\s]*(p(age|g)?\.?\s*)?(\d+|[ivxlc]+)?[\])}\s]*$/i;
const isPageMark = (el) =>
  (/\bpagebreak\b/.test(typeOf(el)) || el.getAttribute("role") === "doc-pagebreak"
    || [...el.classList].some((c) => PAGE_MARK.test(c)))
  && PAGE_NUMBER.test(el.textContent) && !el.querySelector("img");

/** An open book: `title`, and `parts`, the entries of its table of contents in the
 * order of the text: {title, level, page, at}. The last two are a page of the book
 * and the number of an element in it, or 0 for its start. */
export class Book {
  static async open(blob) {
    const book = new Book();
    book.zip = await Zip.open(blob);
    book.urls = new Map(); // images that are on the page
    await book.readPackage();
    await book.readContents();
    return book;
  }

  async xml(name) {
    const found = name && this.zip.find(name);
    return found ? xml(await this.zip.text(found)) : null;
  }

  async readPackage() {
    const container = await this.xml("META-INF/container.xml");
    const named = container && all(container, "rootfile")[0]?.getAttribute("full-path");
    const base = (named && this.zip.find(decode(named))) ?? (named && this.zip.find(named))
      ?? [...this.zip.files.keys()].find((n) => /\.opf$/i.test(n));
    if (!base) throw new BookError("This is not an EPUB file");
    const opf = await this.xml(base);
    this.title = tidy(all(opf, "title")[0]?.textContent) || "Untitled book";
    const items = new Map();
    this.types = new Map(); // of each file, by name
    for (const el of all(opf, "item")) {
      const name = this.zip.find(resolve(base, el.getAttribute("href") ?? "")?.[0] ?? "");
      if (!name) continue;
      const type = el.getAttribute("media-type") ?? "";
      items.set(el.getAttribute("id"), { name, type });
      this.types.set(name, type);
      if (/(^|\s)nav(\s|$)/.test(el.getAttribute("properties") ?? "")) this.nav = name;
      if (type === "application/x-dtbncx+xml") this.ncx = name;
    }
    this.pages = [];
    for (const el of all(opf, "itemref")) {
      const item = items.get(el.getAttribute("idref"));
      if (item && (PAGE_TYPES.has(item.type) || /\.x?html?$/i.test(item.name))) this.pages.push(item.name);
    }
    this.pages = [...new Set(this.pages)];
    this.others = []; // see numberOf
    if (!this.pages.length) throw new BookError("This book has no text");
    await this.checkLock();
  }

  /** Copy protection scrambles the pages; then there is nothing to read. */
  async checkLock() {
    const list = await this.xml("META-INF/encryption.xml");
    for (const el of list ? all(list, "EncryptedData") : []) {
      if (FONTS_ONLY.has(all(el, "EncryptionMethod")[0]?.getAttribute("Algorithm"))) continue;
      const name = decode(all(el, "CipherReference")[0]?.getAttribute("URI") ?? "").replace(/^\//, "");
      if (this.pages.includes(this.zip.find(name))) {
        throw new BookError("This book is copy-protected, so only the app of the shop can open it");
      }
    }
  }

  /** The number of a file with text. Files that the book doesn't list as pages, such
   * as notes that open by themselves, come after the pages. -1 if it is something else. */
  numberOf(name) {
    if (!name) return -1;
    const k = this.pages.indexOf(name);
    if (k >= 0) return k;
    if (!PAGE_TYPES.has(this.types.get(name))) return -1;
    if (!this.others.includes(name)) this.others.push(name);
    return this.pages.length + this.others.indexOf(name);
  }

  /** The body of a page of the book, as in a web page. It is only read: nothing in it
   * runs or loads. */
  async body(k) {
    // Under another name, styles do nothing, and the page's security rule lets them
    // be. paste.js looks at them for hidden text.
    const text = (await this.zip.text(this.pages[k] ?? this.others[k - this.pages.length])).replace(/<[a-z][^<>]*>/gi,
      (tag) => tag.replace(/(\s)style(\s*=)/gi, "$1data-style$2"));
    const doc = document.implementation.createHTMLDocument("");
    const page = xml(text);
    const body = isBroken(page) ? null : all(page, "body")[0];
    if (!body) { // not quite XML, where <a id="x"/> is a whole element
      const open = text.replace(/<(a|b|div|i|p|span|title|script|style|h[1-6])(\s[^<>]*)?\/>/gi, "<$1$2></$1>");
      return new DOMParser().parseFromString(open, "text/html").body;
    }
    doc.body.append(...[...body.childNodes].map((n) => doc.importNode(n, true)));
    if (body.id) doc.body.id = body.id;
    return doc.body;
  }

  async readContents() {
    let found = this.nav ? await this.fromNav() : [];
    if (!found.length && this.ncx) found = await this.fromNcx();
    const bodies = new Map();
    const parts = [];
    for (const { title, level, to } of found) {
      const page = to ? this.pages.indexOf(this.zip.find(to[0])) : -1;
      if (page < 0) continue;
      let at = 0;
      if (to[1]) {
        if (!bodies.has(page)) bodies.set(page, await this.body(page));
        const body = bodies.get(page), start = startOf(body, to[1]);
        if (start) at = [...body.querySelectorAll("*")].indexOf(start) + 1;
      }
      parts.push({ title: title || "Untitled", level, page, at });
    }
    this.parts = parts.length ? parts : await this.fromPages();
    this.parts.sort((a, b) => a.page - b.page || a.at - b.at);
    const [first] = this.parts;
    if (first && (first.page || first.at)) {
      const start = { title: "Beginning", level: 0, page: 0, at: 0 };
      if (holds(await this.cut(start, first))) this.parts.unshift(start);
    }
    if (!this.parts.length) throw new BookError("This book has no text");
  }

  async fromNav() {
    const doc = await this.xml(this.nav);
    const navs = all(doc, "nav");
    const nav = navs.find((n) => /\btoc\b/.test(typeOf(n))) ?? navs[0];
    const out = [];
    const walk = (list, level) => {
      for (const li of kids(list, "li")) {
        const label = [...li.children].find((c) => c.localName !== "ol");
        // A heading without a link stands for the first entry below it.
        const href = all(li, "a").find((a) => a.getAttribute("href"))?.getAttribute("href");
        if (label && href) out.push({ title: tidy(label.textContent), level, to: resolve(this.nav, href) });
        for (const ol of kids(li, "ol")) walk(ol, level + 1);
      }
    };
    const list = nav && all(nav, "ol")[0];
    if (list) walk(list, 0);
    return out;
  }

  async fromNcx() {
    const map = all(await this.xml(this.ncx), "navMap")[0];
    const out = [];
    const walk = (node, level) => {
      for (const point of kids(node, "navPoint")) {
        const src = kids(point, "content")[0]?.getAttribute("src");
        const title = tidy(kids(point, "navLabel")[0]?.textContent);
        if (src) out.push({ title, level, to: resolve(this.ncx, src) });
        walk(point, level + 1);
      }
    };
    if (map) walk(map, 0);
    return out;
  }

  /** Without a table of contents: every page that has text, by its first heading. */
  async fromPages() {
    const out = [];
    for (let page = 0; page < this.pages.length; page++) {
      const body = await this.body(page);
      if (!body.textContent.trim()) continue;
      const title = tidy(body.querySelector("h1,h2,h3,h4,h5,h6")?.textContent).slice(0, 100);
      out.push({ title: title || `Part ${out.length + 1}`, level: 0, page, at: 0 });
    }
    return out;
  }

  /** The text from one place up to another, or to the end of the book. */
  async cut(from, to) {
    const out = document.implementation.createHTMLDocument("").body;
    const last = to ? (to.at ? to.page : to.page - 1) : this.pages.length - 1;
    for (let page = from.page; page <= last; page++) {
      const body = await this.body(page);
      const els = body.querySelectorAll("*");
      this.parts?.forEach((p, k) => { // where each entry of the contents starts, see titlesAt
        if (p.page === page && p.at) els[p.at - 1].dataset.part = k;
      });
      const start = page === from.page && from.at ? els[from.at - 1] : null;
      const end = to && page === to.page ? els[to.at - 1] : null;
      const range = body.ownerDocument.createRange();
      range.selectNodeContents(body);
      if (end) {
        range.setStartBefore(end);
        range.deleteContents();
        range.selectNodeContents(body);
      }
      if (start) {
        range.setEndBefore(start);
        range.deleteContents();
      }
      this.clean(body, page);
      const part = out.ownerDocument.createElement("section");
      part.dataset.page = page;
      const whole = this.parts?.findIndex((p) => p.page === page && !p.at) ?? -1;
      if (whole >= 0) part.dataset.part = whole;
      part.append(...[...body.childNodes].map((n) => out.ownerDocument.importNode(n, true)));
      out.append(part);
    }
    return out;
  }

  /** Takes out page numbers, and gives images an address that image() knows. Links
   * inside the book and the places they lead to get names that hold for all of it:
   * "#p3-note1" is "note1" on page 3. */
  clean(body, page) {
    const name = this.pages[page] ?? this.others[page - this.pages.length];
    for (const el of [...body.querySelectorAll("*")].filter(isPageMark)) el.remove();
    for (const svg of body.querySelectorAll("svg")) { // often a cover: one image in a frame
      const image = svg.querySelector("image");
      if (!image) continue;
      const img = body.ownerDocument.createElement("img");
      img.setAttribute("src", image.getAttribute("href") ?? image.getAttribute("xlink:href") ?? "");
      img.setAttribute("alt", tidy(svg.querySelector("title")?.textContent));
      svg.replaceWith(img);
    }
    for (const el of body.querySelectorAll("picture source")) el.remove();
    for (const img of body.querySelectorAll("img")) {
      const file = this.zip.find(resolve(name, img.getAttribute("src") ?? "")?.[0] ?? "");
      if (file) img.setAttribute("src", "book:" + encode(file));
      img.removeAttribute("srcset");
    }
    for (const el of body.querySelectorAll("[id],[name]")) {
      for (const key of ["id", "name"]) if (el.getAttribute(key)) el.setAttribute(key, `p${page}-${el.getAttribute(key)}`);
    }
    for (const a of body.querySelectorAll("a[href]")) {
      const to = resolve(name, a.getAttribute("href"));
      const there = to ? this.numberOf(this.zip.find(to[0])) : -1;
      if (there >= 0) a.setAttribute("href", `#p${there}-${encodeURIComponent(to[1])}`);
    }
  }

  /** The lists of notes at the end of the book, see numberedLists. */
  async noteLists() {
    if (this.lists) return this.lists;
    this.lists = [];
    const named = this.parts.map((p, k) => k)
      .filter((k) => /^\W*((end|foot|source|chapter)[\s-]?)?(notes|references|citations)\b/i.test(this.parts[k].title));
    if (named.length) {
      for (const k of named) {
        const to = this.parts.find((p, j) => j > k && p.level <= this.parts[k].level && (p.page > this.parts[k].page || p.at > this.parts[k].at));
        this.lists.push(...numberedLists(await this.cut(this.parts[k], to)));
      }
    } else { // the contents may leave them out
      for (let page = Math.max(0, this.pages.length - 8); page < this.pages.length; page++) {
        this.lists.push(...numberedLists(await this.body(page)));
      }
    }
    return this.lists;
  }

  /** What the chapter around `el` may be called, from the inside out: names from the
   * contents, and headings on the page. */
  titlesAt(body, el, from) {
    const before = [...body.querySelectorAll("[data-part],h1,h2,h3,h4,h5,h6")]
      .filter((x) => x.contains(el) || x.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    let k = Number(before.filter((x) => x.dataset.part).at(-1)?.dataset.part ?? from);
    const start = before.findLastIndex((x) => x.dataset.part);
    const heads = before.slice(Math.max(start, 0)).filter((x) => /^H[1-6]$/.test(x.tagName)).slice(0, 2).map((x) => tidy(x.textContent));
    // "Chapter 1" and the title may stand in two elements without a space between them.
    const spaced = before.slice(Math.max(start, 0)).filter((x) => /^H[1-6]$/.test(x.tagName)).slice(0, 2)
      .map((x) => tidy([...x.childNodes].map((c) => c.textContent).join(" ")));
    const out = [[this.parts[k].title, ...heads, heads.join(" "), ...spaced, spaced.join(" ")]];
    for (let level = this.parts[k].level; k >= 0 && level > 0; k--) {
      if (this.parts[k].level < level) {
        ({ level } = this.parts[k]);
        out.push([this.parts[k].title]);
      }
    }
    return out;
  }

  /** The notes of numbers that are no links, from the lists at the end of the book. */
  async plainNotes(body, from) {
    const here = new Set(pairsWithin(body).flatMap(([marks]) => marks.map((m) => m.el)));
    const marks = plainMarks(body).filter((m) => !here.has(m.el));
    if (!marks.length) return [];
    const lists = await this.noteLists();
    const groups = new Map(); // the marks of each list
    const known = new Map();
    for (const mark of marks) {
      const titles = this.titlesAt(body, mark.el, from), key = JSON.stringify(titles);
      if (!known.has(key)) {
        let best = null;
        for (const names of titles) {
          const scores = lists.map((l) => Math.max(...names.map((a) => Math.max(0, ...l.titles.map((b) => agree(a, b))))));
          const top = Math.max(0, ...scores), first = scores.indexOf(top);
          if (!top) continue;
          if (scores.lastIndexOf(top) === first) best = lists[first]; // or else two would do
          break;
        }
        known.set(key, best);
      }
      const list = known.get(key);
      if (!list) continue;
      if (!groups.has(list)) groups.set(list, []);
      groups.get(list).push(mark);
    }
    const doc = body.ownerDocument, out = [];
    for (const [list, own] of groups) {
      const most = Math.max(...own.map((m) => m.n)), k = lists.indexOf(list);
      if (most > list.last + 2) continue; // not its list after all
      const items = new Map();
      for (const { n } of own) {
        if (!list.items.has(n) || items.has(n)) continue;
        const note = doc.createElement("aside"), p = doc.createElement("p");
        note.setAttribute("epub:type", "footnote");
        if (list.kind === "li") note.dataset.numbered = "";
        note.id = `list${k}-${n}`;
        for (const el of list.items.get(n)) p.append(...[...el.childNodes].map((c) => doc.importNode(c, true)), " ");
        for (const el of p.querySelectorAll("[id],[name]")) { el.removeAttribute("id"); el.removeAttribute("name"); }
        // Then the book has lost a note on the way, and nobody can tell which.
        if (most > list.last) p.append(` [This may be the note before or after: the chapter has ${most} numbers, but the book lists ${list.last} notes.]`);
        note.append(p);
        items.set(n, [note]);
        out.push(note);
      }
      tie(own, { items }, `list${k}`);
    }
    return out;
  }

  /** Brings the notes of a chapter that stand elsewhere in the book, under a heading at
   * its end. */
  async bringNotes(body, from) {
    const unlinked = await this.plainNotes(body, from);
    const wanted = [];
    for (const a of body.querySelectorAll("a[href^='#p']")) {
      const kind = kindOfMark(a), place = decode(a.getAttribute("href").slice(1));
      if (!kind || body.querySelector(`#${CSS.escape(place)},[name="${CSS.escape(place)}"]`)) continue;
      const page = Number(/^p(\d+)-/.exec(place)[1]), here = Number(a.closest("[data-page]").dataset.page);
      // Notes come later in a book; what leads back is an index, or a note itself.
      if (page < here && kind !== "named") continue;
      wanted.push({ a, kind, place, page });
    }
    // Short links that lead to many pages are a list of contents.
    const plain = new Set(wanted.filter((w) => w.kind === "plain").map((w) => w.page)).size;
    const byPage = new Map();
    for (const w of wanted) {
      if (w.kind === "plain" && plain > 5) continue;
      if (!byPage.has(w.page)) byPage.set(w.page, []);
      byPage.get(w.page).push(w);
    }
    const doc = body.ownerDocument, notes = unlinked;
    for (const [page, links] of [...byPage].sort((x, y) => x[0] - y[0])) {
      let there;
      try { there = await this.body(page); } catch { continue; }
      this.clean(there, page);
      const order = new Map([...there.querySelectorAll("*")].map((el, k) => [el, k]));
      const found = new Map();
      for (const { a, place } of links) {
        const name = CSS.escape(place);
        const [, own] = /^p\d+-(.*)$/s.exec(place);
        let els;
        if (own) els = noteAt(a, there.querySelector(`#${name}`) ?? there.querySelector(`[name="${name}"]`));
        else els = there.textContent.trim().length <= 5000 && !there.querySelector("h1,h2,h3") ? [...there.children] : null; // a file for each note
        if (!els?.length) continue;
        if (!found.has(els[0])) found.set(els[0], { els, place, also: [] });
        else if (found.get(els[0]).place !== place) found.get(els[0]).also.push(place);
      }
      for (const [, { els, place, also }] of [...found].sort((x, y) => order.get(x[0]) - order.get(y[0]))) {
        if (also.length) continue; // several in one element can't be told apart
        const note = doc.createElement("aside");
        note.setAttribute("epub:type", "footnote");
        note.append(...els.map((el) => doc.importNode(el, true)));
        for (const el of note.querySelectorAll("[id],[name]")) { el.removeAttribute("id"); el.removeAttribute("name"); }
        note.id = place;
        notes.push(note);
      }
    }
    if (!notes.length) return;
    const title = doc.createElement("h2");
    title.textContent = "Notes";
    body.append(title, ...notes);
  }

  /** The text of part k as HTML, and the number of the part that follows it, or null.
   *
   * A chapter comes with its sections. If that gets too long, as with a "Part One" that
   * holds ten chapters, it ends where the next entry starts. */
  async read(k) {
    const { parts } = this, from = parts[k];
    const later = (p) => p.page > from.page || (p.page === from.page && p.at > from.at);
    const next = (test) => {
      const j = parts.findIndex((p, i) => i > k && later(p) && test(p));
      return j < 0 ? null : j;
    };
    let end = next((p) => p.level <= from.level);
    let body = await this.cut(from, parts[end]);
    const nearer = next(() => true);
    if (nearer !== end && body.textContent.length > CHAPTER_CHARS) {
      end = nearer;
      body = await this.cut(from, parts[end]);
    }
    await this.bringNotes(body, k);
    // Hints where a word may be divided would divide it for the parser as well.
    return { html: body.innerHTML.replace(/[\u00ad\u200b\ufeff]/g, ""), next: end };
  }

  /** The part to go back to from part k, or null. */
  before(k) {
    const { level } = this.parts[k];
    const j = this.parts.findLastIndex((p, i) => i < k && p.level <= level);
    return j < 0 ? null : j;
  }

  /** An address for an image of the book, "book:...", that the page can show, or "". */
  image(src) {
    if (!this.urls.has(src)) this.urls.set(src, this.load(src).catch(() => ""));
    return this.urls.get(src);
  }

  async load(src) {
    const name = this.zip.find(decode(src.replace(/^book:/, "")));
    if (!name) return "";
    const ending = /\.(\w+)$/.exec(name)?.[1].toLowerCase();
    const known = { jpg: "jpeg", jpeg: "jpeg", png: "png", gif: "gif", svg: "svg+xml", webp: "webp" }[ending];
    const type = this.types.get(name) || (known ? `image/${known}` : "");
    if (!type.startsWith("image/")) return "";
    return URL.createObjectURL(new Blob([await this.zip.read(name, IMAGE_BYTES)], { type }));
  }

  close() {
    for (const url of this.urls.values()) url.then((u) => u && URL.revokeObjectURL(u));
    this.urls.clear();
  }
}
