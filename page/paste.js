// Pasting a web page: keeps its structure as light Markdown in the editor, in the
// format that src/document.js reads: "# heading", "![alt](src \"caption\")",
// "- item", "1. item", "> quote", "[link](address)", notes as "[^1]" with a line
// "[^1]: text", and Markdown tables (see src/table.js).

import { markNotes } from "./notes.js";

const STRUCTURE = "p,h1,h2,h3,h4,h5,h6,li,img,figure,blockquote,table";
const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "BUTTON", "NAV", "FORM"]);
const LINKS = "a[href^='http:' i],a[href^='https:' i],a[href^='mailto:' i]";
const BLOCKS = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "ASIDE",
  "UL", "OL", "DL", "DT", "DD", "PRE", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "HR", "FIGCAPTION"]);

// Text for screen readers only, which a copy brings along: "Reference Kenney" in
// "(Kenney, 2011)". The page shows it nowhere, or on a single pixel. A formula may
// have no other text than this, and keeps it.
// Styles are read from "data-style", because the security rule of a page may forbid
// styles in the text of an element, and then the browser drops them (see quiet).
const sheet = new CSSStyleSheet();
function styleOf(el) {
  const css = el.getAttribute("data-style");
  if (!css) return {};
  sheet.replaceSync(`x{${css}}`);
  return sheet.cssRules[0]?.style ?? {};
}
const quiet = (html) => html.replace(/<[a-z][^<>]*>/gi, (tag) => tag.replace(/(\s)style(\s*=)/gi, "$1data-style$2"));
const UNSEEN = /^(sr-only|visually-?hidden|show-for-sr|screen-reader-(text|only))$/i;
function unseen(el) {
  if (el.querySelector("math")) return false;
  if ([...el.classList].some((c) => UNSEEN.test(c))) return true;
  const { display, position, clip, clipPath, width, height, left } = styleOf(el);
  if (display === "none") return true;
  if (position !== "absolute" && position !== "fixed") return false;
  const sides = (clip || "").match(/-?[\d.]+/g) ?? [];
  return (sides.length === 4 && new Set(sides.map(Number)).size === 1)
    || /^inset\((50|100)%/.test(clipPath || "")
    || (/^[01]px$/.test(width) && /^[01]px$/.test(height))
    || parseFloat(left) <= -999;
}

// Quotations that a page marks by a name of its own instead of <blockquote>.
const QUOTED = /^(disp|display|block)[-_]?quote$/i;
const isQuote = (el) => el.tagName === "BLOCKQUOTE"
  || (BLOCKS.has(el.tagName) && [...el.classList].some((c) => QUOTED.test(c)));

// Is there a gap on the page between this link and the text in front of it that
// the copy doesn't have? Pages set buttons and lists of links apart by style alone:
// "evolutionary economics" + "Silicon Valley", "PAJ Publications." + "Google Scholar".
function gapBefore(a, text, last) {
  const label = a.textContent.trim();
  if (!text || /\s$/.test(text) || /^\s/.test(a.textContent)) return false;
  if (last && last.href !== a.getAttribute("href")
    && /[\p{L}\p{N}]$/u.test(last.label) && /^[\p{L}\p{N}]/u.test(label)) return true;
  const before = last ? last.label : text;
  return /^\p{Lu}\p{Ll}/u.test(label) && (/[.!?)\d]$/.test(before) || /\/\S*$/.test(before));
}

function imageSrc(img) {
  let src = img.getAttribute("src") || "";
  if (!/^(https?:)?\/\//i.test(src)) src = img.getAttribute("data-src") || src;
  const set = img.getAttribute("srcset") || img.closest("picture")?.querySelector("source")?.getAttribute("srcset");
  if (!/^(https?:)?\/\//i.test(src) && set) src = set.split(/,\s+/).pop().trim().split(/\s+/)[0];
  if (src.startsWith("//")) src = "https:" + src;
  return /^(https?:\/\/|book:)/i.test(src) ? src : ""; // "book:" is an image of a book, see epub.js
}

function imageLine(img, caption) {
  const alt = (img.getAttribute("alt") || "").replace(/[\[\]\s]+/g, " ").trim();
  const src = imageSrc(img).replace(/\s/g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  const cap = caption ? ` "${caption.replace(/"/g, "'")}"` : "";
  return `![${alt}](${src || "about:blank"}${cap})`;
}

// Where a link leads, or "" if that means nothing outside its own page.
function address(a) {
  if (!a?.matches(LINKS)) return "";
  let href;
  try { href = new URL(a.getAttribute("href")).href; } catch { return ""; }
  return href.replace(/[\s()|]/g, (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"));
}

// [label](address). `before` is the text in front of it: after a "!", it would
// read as an image. Nor can a label hold half a pair of brackets.
function linked(label, href, before = "") {
  const words = label.trim();
  if (!href || !words || before.endsWith("!") || /[\[\]]/.test(words.replace(/\[[^\[\]]*\]/g, ""))) return label;
  const at = label.indexOf(words);
  return label.slice(0, at) + `[${words}](${href})` + label.slice(at + words.length);
}

// Raised numbers as characters, so that 10<sup>5</sup> doesn't become 105.
// Others ("10<sup>th</sup>", "[1]") read the same flat, and stay as they are.
const RAISED = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸",
  "9": "⁹", "+": "⁺", "-": "⁻", "−": "⁻", "–": "⁻", "(": "⁽", ")": "⁾", "n": "ⁿ", "x": "ˣ" };
function raised(sup) {
  const t = sup.textContent.replace(/\s+/g, "");
  return t && [...t].every((c) => c in RAISED) ? [...t].map((c) => RAISED[c]).join("") : "";
}

// Text of a cell, with a space wherever the page shows a new line.
function cellText(node, links = false) {
  if (node.nodeType === Node.TEXT_NODE) return node.data;
  if (node.nodeType !== Node.ELEMENT_NODE || SKIP.has(node.tagName.toUpperCase())) return "";
  if (node.tagName === "BR") return " ";
  if (node.tagName === "IMG") return " " + (node.getAttribute("alt") || "") + " ";
  if (node.tagName === "SUP" && raised(node)) return linked(raised(node), links && address(node.querySelector("a")));
  let inner = "";
  for (const k of node.childNodes) {
    const t = cellText(k, links);
    inner += k.tagName === "A" && links ? linked(t, address(k), inner) : t;
  }
  return BLOCKS.has(node.tagName) || node.tagName === "LI" ? ` ${inner} ` : inner;
}

// A table as Markdown lines, or null if it only lays out the page: such a
// table holds other tables, headings or long text, and is read as text.
const LONG_CELL = 600;
function tableLines(table) {
  if (table.querySelector("table,h1,h2,h3,h4,h5,h6,blockquote,figure")) return null;
  if (/^(presentation|none)$/.test(table.getAttribute("role") || "")) return null;
  const grid = [...table.rows].map(() => []), isHead = grid.map(() => []), shown = grid.map(() => []);
  [...table.rows].forEach((tr, y) => {
    let x = 0;
    for (const cell of tr.cells) {
      while (grid[y][x] !== undefined) x += 1;
      const down = Math.min(cell.rowSpan || grid.length, grid.length - y);
      const across = Math.min(cell.colSpan, 100);
      const [value, withLinks] = [false, true].map((l) => cellText(cell, l).replace(/\s+/g, " ").trim());
      // A merged cell: its text once, then blanks.
      for (let i = 0; i < down; i++) for (let j = 0; j < across; j++) {
        grid[y + i][x + j] = i || j ? "" : value;
        shown[y + i][x + j] = i || j ? "" : withLinks;
        isHead[y + i][x + j] = cell.tagName === "TH";
      }
      x += across;
    }
  });
  const width = Math.max(0, ...grid.map((r) => r.length));
  const full = (r) => Array.from({ length: width }, (_, k) => r[k] ?? "");
  let rows = grid.map((r, y) => ({ cells: full(r), shown: full(shown[y]), head: isHead[y] }));
  rows = rows.filter((r) => r.cells.some(Boolean));
  if (rows.length < 2 || width < 2) return null;
  if (rows.some((r) => r.cells.some((c) => c.length > LONG_CELL))) return null;
  const first = rows[0];
  const marked = table.tHead || first.cells.every((c, k) => !c || first.head[k]);
  // Spreadsheets don't mark a header: take the first row unless it holds numbers.
  const anyHead = rows.some((r) => r.head.some(Boolean));
  const hasHeader = marked || (!anyHead && !first.cells.some((c) => /^[-+(]?\s?[$€£¥₹]?\s?\d[\d,.\s]*%?\)?$/.test(c)));
  const line = (cells) => "| " + cells.map((c) => c.replace(/\|/g, "\\|")).join(" | ") + " |";
  const out = [line(hasHeader ? first.shown : first.cells.map(() => "")), "|" + " --- |".repeat(width)];
  for (const r of hasHeader ? rows.slice(1) : rows) out.push(line(r.shown));
  const caption = table.caption && cellText(table.caption).replace(/\s+/g, " ").trim();
  if (caption) out.push("Table: " + caption);
  return out;
}

/** The Markdown of a pasted page, or null if it has no structure to keep. With
 * `always`, also of a page that has none. */
export function htmlToDoc(html, always = false) {
  const doc = new DOMParser().parseFromString(quiet(html), "text/html");
  markNotes(doc.body, unseen);
  const hidden = [...doc.body.querySelectorAll("*")].filter(unseen);
  for (const el of hidden) el.remove();
  const powers = [...doc.body.querySelectorAll("sup")].some(raised);
  if (!always && !hidden.length && !powers && !doc.body.querySelector(STRUCTURE + "," + LINKS)) return null;
  const out = [];
  let buf = "";
  let link = null; // the one being read: its address, and where it starts in buf
  let last = null; // the one before: its address and words, and where it ends in buf
  const tidy = (t) => t.replace(/\s+/g, " ").trim();
  const closeLink = () => {
    const before = buf.slice(0, link.from);
    buf = before + linked(buf.slice(link.from), link.href, before);
  };
  const flush = (ctx) => {
    if (link) { closeLink(); link.from = 0; } // it goes on in the next paragraph
    const t = tidy(buf);
    buf = "";
    if (!t) return;
    if (ctx.kind === "note") out.push(`[^${ctx.id}]: ${t}`);
    else if (ctx.kind === "h") out.push("#".repeat(ctx.level) + " " + t);
    else if (ctx.kind === "li") out.push(ctx.marker + " " + t);
    else if (ctx.kind === "quote") out.push("> " + t);
    else out.push(t);
  };
  const walk = (node, ctx) => {
    if (node.nodeType === Node.TEXT_NODE) { buf += node.data; return; }
    if (node.nodeType !== Node.ELEMENT_NODE || SKIP.has(node.tagName)) return;
    const tag = node.tagName;
    const children = (c) => { for (const k of node.childNodes) walk(k, c); };
    if (tag === "IMG") { flush(ctx); out.push(imageLine(node, "")); return; }
    if (tag === "BR") { flush(ctx); return; }
    if (tag === "SUP" && raised(node)) {
      buf += linked(raised(node), !link && address(node.querySelector("a")), buf);
      return;
    }
    if (tag === "A" && !link) {
      if (gapBefore(node, buf, last?.end === buf.length ? last : null)) buf += " ";
      link = { href: address(node), from: buf.length };
      children(ctx);
      closeLink();
      link = null;
      last = { href: node.getAttribute("href"), label: node.textContent.trim(), end: buf.length };
      return;
    }
    if (tag === "TABLE") {
      const lines = tableLines(node);
      if (lines) { flush(ctx); out.push(lines.join("\n")); return; }
    }
    if (tag === "FIGURE" && !node.querySelector("table")) {
      const imgs = node.querySelectorAll("img");
      if (imgs.length) {
        flush(ctx);
        const cap = tidy(node.querySelector("figcaption")?.textContent || "");
        imgs.forEach((img, i) => out.push(imageLine(img, i === imgs.length - 1 ? cap : "")));
        return;
      }
    }
    const h = /^H([1-6])$/.exec(tag);
    let inner = ctx;
    if (node.dataset.note) inner = { kind: "note", id: node.dataset.note };
    else if (h) inner = { kind: "h", level: Number(h[1]) };
    else if (tag === "LI") {
      const list = node.parentElement;
      const n = list?.tagName === "OL" ? [...list.children].indexOf(node) + Number(list.getAttribute("start") || 1) : 0;
      inner = { kind: "li", marker: n ? n + "." : "-" };
    } else if (isQuote(node)) inner = { kind: "quote" };
    else if (!BLOCKS.has(tag) && tag !== "FIGURE") { children(ctx); return; }
    flush(ctx);
    children(inner);
    flush(inner);
  };
  walk(doc.body, { kind: "p" });
  flush({ kind: "p" });
  return out.join("\n\n");
}
