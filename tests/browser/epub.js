// Makes small books, whole and broken, and checks what the page reads in them. This
// needs a browser, because Node can't read XML.

import { Book } from "../../page/epub.js";
import { htmlToDoc } from "../../page/paste.js";

// --- Making books ---

const utf8 = (s) => (typeof s === "string" ? new TextEncoder().encode(s) : s);
async function deflate(bytes) {
  const packed = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

/** A zip file. Checksums are left at 0: the reader doesn't use them. */
async function zip(files, { stored = false, before = "", flags = 0 } = {}) {
  const parts = [utf8(before)], list = [];
  let at = utf8(before).length, count = 0, size = 0;
  const from = at;
  const header = (signature, length, fill) => {
    const view = new DataView(new ArrayBuffer(length));
    view.setUint32(0, signature, true);
    fill(view);
    return new Uint8Array(view.buffer);
  };
  for (const [name, content] of Object.entries(files)) {
    const title = utf8(name), plain = utf8(content), data = stored ? plain : await deflate(plain);
    const common = (v, p) => {
      v.setUint16(p, flags, true);
      v.setUint16(p + 2, stored ? 0 : 8, true);
      v.setUint32(p + 12, data.length, true);
      v.setUint32(p + 16, plain.length, true);
      v.setUint16(p + 20, title.length, true);
    };
    const place = at - from;
    parts.push(header(0x04034b50, 30, (v) => common(v, 6)), title, data);
    at += 30 + title.length + data.length;
    list.push(header(0x02014b50, 46, (v) => { common(v, 8); v.setUint32(42, place, true); }), title);
    size += 46 + title.length;
    count++;
  }
  const end = header(0x06054b50, 22, (v) => {
    v.setUint16(8, count, true);
    v.setUint16(10, count, true);
    v.setUint32(12, size, true);
    v.setUint32(16, at - from, true);
  });
  return new Blob([...parts, ...list, end]);
}

const CONTAINER = `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
const page = (body, title = "") => `<?xml version="1.0" encoding="utf-8"?>
  <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${title}</title></head><body>${body}</body></html>`;
const nav = (list) => page(`<nav epub:type="landmarks"><ol><li><a href="one.xhtml">Start</a></li></ol></nav>
  <nav epub:type="toc"><ol>${list}</ol></nav>`);
const ncx = (points) => `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>${points}</navMap></ncx>`;
const point = (title, src, inner = "") =>
  `<navPoint><navLabel><text>${title}</text></navLabel><content src="${src}"/>${inner}</navPoint>`;

/** The files of a book. `pages` are its pages in order, by name. */
function files(pages, { contents, old, title = "A Book", extra = {}, items = "" } = {}) {
  const names = Object.keys(pages);
  const opf = `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <metadata><dc:title>${title}</dc:title></metadata><manifest>
    ${names.map((n, k) => `<item id="p${k}" href="${n}" media-type="application/xhtml+xml"/>`).join("")}
    ${contents ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ""}
    ${old ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>' : ""}${items}
    </manifest><spine>${names.map((n, k) => `<itemref idref="p${k}"/>`).join("")}</spine></package>`;
  const out = { mimetype: "application/epub+zip", "META-INF/container.xml": CONTAINER, "OEBPS/book.opf": opf };
  for (const n of names) out["OEBPS/" + decodeURIComponent(n)] = pages[n];
  if (contents) out["OEBPS/nav.xhtml"] = nav(contents);
  if (old) out["OEBPS/toc.ncx"] = ncx(old);
  return { ...out, ...extra };
}
const open = async (content, how) => Book.open(await zip(content, how));
const read = async (book, k) => {
  const { html, next } = await book.read(k);
  return [htmlToDoc(html, true), next];
};
const list = (book) => book.parts.map((p) => "-".repeat(p.level) + p.title);

// --- Checks ---

const results = [];
function same(got, want, what) {
  const [a, b] = [got, want].map((v) => JSON.stringify(v));
  if (a !== b) throw new Error(`${what}\n    got  ${a}\n    want ${b}`);
}
async function fails(work, words) {
  let message = "nothing";
  try { await work(); } catch (e) { message = `${e.constructor.name}: ${e.message}`; }
  if (!message.includes(words)) throw new Error(`wanted "${words}", got "${message}"`);
}
async function test(name, work) {
  document.getElementById("out").textContent = `Working: ${name}…`;
  try {
    await work();
    results.push(`ok    ${name}`);
  } catch (e) {
    results.push(`WRONG ${name}: ${e.message}`);
  }
}

const TWO = {
  "one.xhtml": page("<h1>One</h1><p>The mill stood by the river.</p>"),
  "two.xhtml": page("<h1>Two</h1><p>The boats came home.</p>"),
};
const LINKS = '<li><a href="one.xhtml">One</a></li><li><a href="two.xhtml">Two</a></li>';

for (const [name, how] of [["packed", {}], ["not packed", { stored: true }], ["with something in front", { before: "junk" }]]) {
  await test(`a book, ${name}`, async () => {
    const book = await open(files(TWO, { contents: LINKS }), how);
    same(book.title, "A Book", "title");
    same(list(book), ["One", "Two"], "contents");
    same(await read(book, 0), ["# One\n\nThe mill stood by the river.", 1], "first");
    same(await read(book, 1), ["# Two\n\nThe boats came home.", null], "last");
    same([book.before(0), book.before(1)], [null, 0], "going back");
  });
}
await test("the older table of contents, with sections", async () => {
  const pages = { "one.xhtml": page('<h1>One</h1><p>A.</p><h2 id="s">Part</h2><p>B.</p>'), "two.xhtml": TWO["two.xhtml"] };
  const book = await open(files(pages, { old: point("One", "one.xhtml", point("Part", "one.xhtml#s")) + point("Two", "two.xhtml") }));
  same(list(book), ["One", "-Part", "Two"], "contents");
  same(await read(book, 0), ["# One\n\nA.\n\n## Part\n\nB.", 2], "a chapter has its sections");
  same(await read(book, 1), ["## Part\n\nB.", 2], "a section alone");
  same(book.before(2), 0, "back to the chapter, not to its section");
});
await test("chapters inside one page, marked in several ways", async () => {
  const body = `<div class="book"><p>By nobody.</p><p><a id="c1"/></p><h2>I</h2><p>First.</p>
    <h2><a name="c2"></a>II</h2><p>Second.<a id="c3"></a></p><div class="chapter"><h2>III</h2><p>Third.</p></div>
    <section><h2 id="c4">IV</h2><p>Fourth.</p></section></div>`;
  const links = [1, 2, 3, 4].map((k) => `<li><a href="all.xhtml#c${k}">${k}</a></li>`).join("");
  const book = await open(files({ "all.xhtml": page(body) }, { contents: links }));
  same(list(book), ["Beginning", "1", "2", "3", "4"], "contents");
  const texts = [];
  for (let k = 0; k < 5; k++) texts.push((await read(book, k))[0]);
  same(texts, ["By nobody.", "## I\n\nFirst.", "## II\n\nSecond.", "## III\n\nThird.", "## IV\n\nFourth."], "text");
});
await test("a chapter over several pages, and pages that the contents leave out", async () => {
  const pages = { "a.xhtml": page("<p>Cover.</p>"), "b.xhtml": page("<h1>One</h1><p>x</p>"), "c.xhtml": page("<p>y</p>"), "d.xhtml": page("<h1>Two</h1>") };
  const book = await open(files(pages, { contents: '<li><a href="d.xhtml">Two</a></li><li><a href="b.xhtml">One</a></li>' }));
  same(list(book), ["Beginning", "One", "Two"], "in the order of the text");
  same((await read(book, 1))[0], "# One\n\nx\n\ny", "text");
});
await test("a long part ends at its first chapter", async () => {
  const long = page(`<h1>Chapter</h1><p>${"word ".repeat(20000)}</p>`);
  const book = await open(files({ "p.xhtml": page("<h1>Part</h1>"), "a.xhtml": long, "b.xhtml": long },
    { contents: '<li><span>Part</span><ol><li><a href="a.xhtml">A</a></li><li><a href="b.xhtml">B</a></li></ol></li>' }));
  same(list(book), ["Beginning", "Part", "-A", "-B"], "a heading without a link counts");
  const [text, next] = await read(book, 1);
  same([text.length > 90000 && text.length < 110000, next], [true, 3], "only the first chapter");
});
await test("no table of contents", async () => {
  const book = await open(files({ ...TWO, "three.xhtml": page("<p>No heading.</p>"), "four.xhtml": page(" ") }));
  same(list(book), ["One", "Two", "Part 3"], "headings instead");
});
await test("contents that lead nowhere", async () => {
  const book = await open(files(TWO, { contents: '<li><a href="gone.xhtml">Gone</a></li><li><a href="two.xhtml#gone">Two</a></li><li><a href="https://a.org/">Site</a></li>' }));
  same(list(book), ["Beginning", "Two"], "contents");
});
await test("odd names of files", async () => {
  const pages = { "a%20b%25(1).xhtml": page("<p>Here.</p>"), "Two.XHTML": page("<p>There.</p>") };
  const book = await open(files(pages, { contents: '<li><a href="a%20b%25(1).xhtml">A</a></li><li><a href="two.xhtml">B</a></li>' }));
  same([await read(book, 0), await read(book, 1)], [["Here.", 1], ["There.", null]], "text");
});
await test("pages that are not quite XML", async () => {
  const pages = {
    "one.xhtml": page('<p>Salt&nbsp;&amp;&nbsp;bread &mdash; caf&eacute;.</p>'),
    "two.xhtml": '<html><head><title/></head><body><p><a id="x"/>Loose<br>ends<p>and &amp; more</body></html>',
  };
  const book = await open(files(pages, { contents: LINKS }));
  same([(await read(book, 0))[0], (await read(book, 1))[0]], ["Salt & bread — café.", "Loose\n\nends\n\nand & more"], "text");
});
await test("page numbers and hints for dividing words go, other numbers stay", async () => {
  const body = `<p>The har\u00adbour <span class="pagenum">[Pg 12]</span>was <span epub:type="pagebreak" title="13"/>calm<span role="doc-pagebreak">xiv</span>.
    In <span class="pagenumber">about fifty</span> of 12 cases.</p>`;
  const book = await open(files({ "one.xhtml": page(body) }));
  same((await read(book, 0))[0], "The harbour was calm. In about fifty of 12 cases.", "text");
});
const HIDDEN = `<p>Sum <span style="position:absolute;clip:rect(1px,1px,1px,1px)">secret</span>visible, a style="none" and
  <span class="x" STYLE='display: none'>gone</span>kept, <span style="color:red">red</span>.</p>`;
await test("hidden text goes, in a book and in a pasted page", async () => {
  const want = 'Sum visible, a style="none" and kept, red.';
  const book = await open(files({ "one.xhtml": page(HIDDEN.replace("STYLE", "style")) }));
  same([(await read(book, 0))[0], htmlToDoc(HIDDEN)], [want, want], "text");
});
// --- Notes ---

const marked = (n, to) => `<sup><a href="${to}" id="r${n}">${n}</a></sup>`;
await test("notes at the end of a page", async () => {
  const body = `<h1>One</h1><p>It fell.${marked(1, "#n1")} The king left,<a href="#n2">[2]</a> alone.</p><p>See <a href="#n1">here</a>.</p>
    <h2>Notes</h2><ol><li id="n1"><p>First <i>note</i>. <a href="#r1">↩</a></p><p>More of it, 10<sup>5</sup>.</p></li><li id="n2">Second, <a href="https://a.org">see</a>. <a href="#r2">Back to text</a></li></ol>`;
  const book = await open(files({ "one.xhtml": page(body) }));
  same((await read(book, 0))[0], "# One\n\nIt fell.[^1] The king left,[^2] alone.\n\nSee here.\n\n## Notes\n\n[^1]: First note. More of it, 10⁵.\n\n[^2]: Second, [see](https://a.org/).", "text");
});
await test("notes in another file, numbered again in each chapter", async () => {
  const back = (c, n) => `<p id="c${c}n${n}"><a href="${c}.xhtml#r${n}">${n}</a>. Note ${n} of ${c}.</p>`;
  const book = await open(files({
    "a.xhtml": page(`<h1>A</h1><p>One.${marked(1, "notes.xhtml#an1")} Two.${marked(2, "notes.xhtml#an2")}</p>`),
    "b.xhtml": page(`<h1>B</h1><p>Three.${marked(1, "notes.xhtml#bn1")}</p>`),
    "notes.xhtml": page(`<h1>Notes</h1>${back("a", 1)}${back("a", 2)}<p>It goes on.</p>${back("b", 1)}`.replace(/id="c/g, 'id="')),
  }));
  same([(await read(book, 0))[0], (await read(book, 1))[0]], [
    "# A\n\nOne.[^1] Two.[^2]\n\n## Notes\n\n[^1]: Note 1 of a.\n\n[^2]: Note 2 of a. It goes on.",
    "# B\n\nThree.[^1]\n\n## Notes\n\n[^1]: Note 1 of b.",
  ], "chapters");
  same((await read(book, 2))[0].includes("[^"), false, "the notes themselves have no marks");
});
await test("two chapters on the screen with the same numbers", async () => {
  const part = (c) => page(`<h${c}>P${c}</h${c}><p>Text.${marked(1, "#n1")}</p><p id="n1">1. Note of ${c}.</p>`);
  const book = await open(files({ "a.xhtml": part(1), "b.xhtml": part(2) },
    { contents: '<li><a href="a.xhtml">P1</a><ol><li><a href="b.xhtml">P2</a></li></ol></li>' }));
  same((await read(book, 0))[0], "# P1\n\nText.[^1]\n\n[^1]: Note of 1.\n\n## P2\n\nText.[^1~2]\n\n[^1~2]: Note of 2.", "text");
});
await test("notes by their type, and a file for each note", async () => {
  const body = `<p>A<a epub:type="noteref" href="#x">*</a> and <a epub:type="noteref" href="#y">some words</a>.<sup><a href="pop.xhtml">7</a></sup></p>
    <aside epub:type="footnote" id="x"><p>* Star.</p></aside><aside epub:type="footnote" id="y" style="display:none"><p>Words.</p></aside>`;
  const book = await open(files({ "one.xhtml": page(body) }, { items: '<item id="q" href="pop.xhtml" media-type="application/xhtml+xml"/>',
    extra: { "OEBPS/pop.xhtml": page("<p>Popped up.</p>") } }));
  same((await read(book, 0))[0], "A[^*] and some words[^1].[^7]\n\n[^*]: Star.\n\n[^1]: Words.\n\n## Notes\n\n[^7]: Popped up.", "text");
});
await test("numbers without links, and a list for each chapter at the end", async () => {
  const sup = (n) => `<sup class="en">${n}</sup>`, item = (c, n) => `<li>Note ${n} of ${c}.</li>`;
  const body = `<section id="c1"><h1><span>Chapter 1</span>Mad Dogs</h1><p>In 1966${sup(1)} it was 10<sup>2</sup> m<sup>2</sup>.<span class="en x">2</span> Then.${sup(3)}</p></section>
    <section id="p2"><h1>Part Two</h1></section><section id="c2"><h1>Chapter 2 The Cold</h1><p>It fell.${sup(1)} More.${sup(2)}</p></section>
    <section id="c10"><h1>Ten</h1><p>Lost.${sup(1)} Two.${sup(2)} Three.${sup(3)}</p></section>
    <section id="n"><h1>Notes</h1><p>AB — Alex</p><h2>Chapter One: Mad Dogs</h2><ol>${item("one", 1)}${item("one", 2)}${item("one", 3)}</ol>
    <h2>2. The Cold</h2><p>1. First,</p><p>going on.</p><p>2. Second.</p><h2>Chapter 10</h2><ol>${item("ten", 1)}${item("ten", 2)}</ol></section>`;
  const entry = (title, id, inner = "") => `<li><a href="one.xhtml#${id}">${title}</a>${inner}</li>`;
  const book = await open(files({ "one.xhtml": page(body) }, { contents: entry("Chapter 1: Mad Dgos", "c1")
    + entry("Part Two", "p2", `<ol>${entry("Chapter 2: The Cold", "c2")}${entry("Chapter 10", "c10")}</ol>`) + entry("Notes", "n") }));
  same((await read(book, 0))[0], "# Chapter 1Mad Dogs\n\nIn 1966[^1] it was 10² m².[^2] Then.[^3]\n\n## Notes\n\n[^1]: Note 1 of one.\n\n[^2]: Note 2 of one.\n\n[^3]: Note 3 of one.", "by the heading");
  const part = (await read(book, 1))[0];
  same(part.includes("It fell.[^1] More.[^2]") && part.includes("[^1]: First, going on.\n\n[^2]: Second.") && part.includes("Lost.[^1~2] Two.[^2~2] Three.³"), true, part);
  same(part.includes("[^1~2]: Note 1 of ten. [This may be the note before or after: the chapter has 3 numbers, but the book lists 2 notes.]"), true, "a warning");
  same((await read(book, 4))[0].includes("[^"), false, "the notes themselves");
});
await test("numbers without links on a pasted page", async () => {
  const text = "<p>One.<sup>1</sup> Two m<sup>2</sup>.<sup>2</sup> Three.<sup>3</sup></p>", list = "<ol><li>A.</li><li>B.</li><li>C.</li></ol>";
  const want = "One.[^1] Two m².[^2] Three.[^3]\n\n";
  const notes = "[^1]: A.\n\n[^2]: B.\n\n[^3]: C.";
  same(htmlToDoc(`${text}<h2>Notes</h2>${list}`), `${want}## Notes\n\n${notes}`, "under a heading");
  same(htmlToDoc(text + "<p><sup>1</sup> A.</p><p><sup>2</sup> B.</p><p><sup>3</sup> C.</p>"), want + notes, "as many notes as numbers");
  same(htmlToDoc(`<p>One.<sup>1</sup></p><h2>How to cook</h2>${list}`).includes("[^"), false, "a list of something else");
});
await test("links that are no notes", async () => {
  const body = `<ul><li><a href="#s1">1</a></li><li><a href="#s2">2</a></li></ul><h2 id="s1">1</h2><p>Text <a href="#eq">(3)</a> and <a href="#p9">9</a>.</p>
    <h2 id="s2">2</h2><p id="eq">x = y</p><p id="p9">Nine lives.</p>`;
  const book = await open(files({ "one.xhtml": page(body), "two.xhtml": page('<h1>Index</h1><p>Cats, <a href="one.xhtml#p9">9</a></p>') }));
  same([(await read(book, 0))[0], (await read(book, 1))[0]].join("").includes("[^"), false, "marks");
});
await test("pasted pages", async () => {
  const wiki = `<p>Bees dance.<sup id="cite_ref-1" class="reference"><a href="https://w.org/wiki/Bee#cite_note-1"><span>[</span>1<span>]</span></a></sup><sup><a href="https://w.org/wiki/Bee#cite_note-2">[2]</a></sup> Yes.<sup><a href="https://w.org/wiki/Bee#cite_note-1">[1]</a></sup></p>
    <h2>References</h2><ol><li id="cite_note-1"><span class="mw-cite-backlink">^ <a href="https://w.org/wiki/Bee#cite_ref-1"><sup><i>a</i></sup></a> <a href="#x"><sup>b</sup></a></span> <span>Frisch (<a href="https://w.org/wiki/1967">1967</a>).</span></li><li id="cite_note-2"><b><a href="https://w.org/wiki/Bee#cite_ref-2">^</a></b> Seeley.</li></ol>`;
  same(htmlToDoc(wiki), "Bees dance.[^1][^2] Yes.[^1]\n\n## References\n\n[^1]: Frisch ([1967](https://w.org/wiki/1967)).\n\n[^2]: Seeley.", "encyclopedia");
  const word = `<p>One<sup><a href="#a1">1</a>, <a href="#a2">2</a></sup> two [<a href="#a3">c</a>].</p><hr><p><a name="a1"></a><sup>1</sup>1912 was cold.</p><p><a name="a2"></a>2 Warm.</p><p><a name="a3"></a>(c) Third</p><p>The end.</p>`;
  same(htmlToDoc(word), "One[^1][^2] two[^c].\n\n[^1]: 1912 was cold.\n\n[^2]: Warm.\n\n[^c]: Third\n\nThe end.", "word processor");
  same(htmlToDoc('<p>Raised<sup><a href="https://a.org/#n1">1</a></sup> only.</p>'), "Raised[¹](https://a.org/#n1) only.", "without its note");
  same(htmlToDoc('<table><tr><th>a</th><th>b</th></tr><tr><td>x<sup><a href="#t1">a</a></sup></td><td>1</td></tr></table><p id="t1"><sup>a</sup> Estimate.</p>'),
    "| a | b |\n| --- | --- |\n| x[^a] | 1 |\n\n[^a]: Estimate.", "table");
});
await test("text without paragraphs", async () => {
  const book = await open(files({ "one.xhtml": page("<div>First.</div><div>Second.</div>") }));
  same((await read(book, 0))[0], "First.\n\nSecond.", "text");
});
await test("images", async () => {
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAEUlEQVR42mP8z8BQz4AEmBgAGvQBg5dHvCgAAAAASUVORK5CYII="), (c) => c.charCodeAt(0));
  const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 3"><image xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="../img/a (1).png"/></svg>
    <figure><img src="../img/a%20(1).png" srcset="b.png 2x" alt="A mill"/><figcaption>The mill</figcaption></figure><p><img src="gone.png" alt="Gone"/></p>`;
  const book = await open(files({ "text/one.xhtml": page(body) },
    { items: '<item id="i" href="img/a%20(1).png" media-type="image/png"/>', extra: { "OEBPS/img/a (1).png": png } }));
  const src = "book:OEBPS/img/a%20%281%29.png";
  same((await read(book, 0))[0], `![](${src})\n\n![A mill](${src} "The mill")\n\n![Gone](about:blank)`, "text");
  const img = new Image();
  const url = await book.image(src);
  // Not img.decode(): that waits until the browser draws the page.
  await new Promise((done, failed) => { img.onload = done; img.onerror = failed; img.src = url; });
  same([img.naturalWidth, img.naturalHeight], [2, 3], "size");
  same([await book.image("book:gone.png"), await book.image("book:OEBPS/book.opf")], ["", ""], "only images");
  book.close();
});
await test("nothing in a book runs or loads", async () => {
  window.ran = false;
  const book = await open(files({ "one.xhtml": page('<script>window.ran = true</script><p onclick="x()">Text.<img src="x" onerror="window.ran = true"/></p>') }));
  same((await read(book, 0))[0], "Text.\n\n![](about:blank)", "text");
  await new Promise((go) => setTimeout(go, 200));
  same(window.ran, false, "scripts");
});
const lock = (algorithm, name) => ({ extra: { "META-INF/encryption.xml": `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/><enc:CipherData><enc:CipherReference URI="${name}"/></enc:CipherData></enc:EncryptedData></encryption>` } });
await test("copy protection", async () => {
  await fails(() => open(files(TWO, lock("http://www.w3.org/2001/04/xmlenc#aes128-cbc", "OEBPS/one.xhtml"))), "BookError: This book is copy-protected");
  const fonts = await open(files(TWO, { contents: LINKS, ...lock("http://www.idpf.org/2008/embedding", "OEBPS/font.otf") }));
  same(list(fonts), ["One", "Two"], "scrambled fonts are fine");
});
await test("files that are no books", async () => {
  await fails(() => Book.open(new Blob(["Hello"])), "BookError: This is not an EPUB file");
  await fails(() => Book.open(new Blob([])), "BookError: This is not an EPUB file");
  await fails(() => open({ "a.txt": "Hello" }), "BookError: This is not an EPUB file");
  await fails(() => open(files(TWO), { flags: 1 }), "BookError: This file needs a password");
  await fails(() => open(files({})), "BookError: This book has no text");
  const whole = await zip(files(TWO));
  await fails(() => Book.open(whole.slice(0, whole.size / 2)), "BookError: This is not an EPUB file");
  await fails(() => Book.open(whole.slice(300)), "BookError: A part of this file is missing");
});
await test("damage anywhere gives a message, or a book", async () => {
  const whole = new Uint8Array(await (await zip(files(TWO, { contents: LINKS }))).arrayBuffer());
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const odd = new Set();
  for (let k = 0; k < 400; k++) {
    const broken = whole.slice();
    for (let j = 0; j < 3; j++) broken[random(broken.length)] = random(256);
    try {
      const book = await Book.open(new Blob([broken]));
      for (let p = 0; p < book.parts.length; p++) await book.read(p);
    } catch (e) {
      if (e.constructor.name !== "BookError") odd.add(`${e.constructor.name}: ${e.message}`);
    }
  }
  same([...odd], [], "other errors");
});

const wrong = results.filter((r) => r.startsWith("WRONG")).length;
window.result = `${results.length - wrong} of ${results.length} right\n\n${results.join("\n")}`;
document.getElementById("out").textContent = window.result;
