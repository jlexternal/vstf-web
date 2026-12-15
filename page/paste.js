// Pasting a web page: keeps its structure as light Markdown in the editor, in the
// format that src/document.js reads: "# heading", "![alt](src \"caption\")",
// "- item", "1. item", "> quote", and Markdown tables (see src/table.js).

const STRUCTURE = "p,h1,h2,h3,h4,h5,h6,li,img,figure,blockquote,table";
const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "BUTTON", "NAV", "FORM"]);
const BLOCKS = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "ASIDE",
  "UL", "OL", "DL", "DT", "DD", "PRE", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "HR", "FIGCAPTION"]);

function imageSrc(img) {
  let src = img.getAttribute("src") || "";
  if (!/^(https?:)?\/\//i.test(src)) src = img.getAttribute("data-src") || src;
  const set = img.getAttribute("srcset") || img.closest("picture")?.querySelector("source")?.getAttribute("srcset");
  if (!/^(https?:)?\/\//i.test(src) && set) src = set.split(/,\s+/).pop().trim().split(/\s+/)[0];
  if (src.startsWith("//")) src = "https:" + src;
  return /^https?:\/\//i.test(src) ? src : "";
}

function imageLine(img, caption) {
  const alt = (img.getAttribute("alt") || "").replace(/[\[\]\s]+/g, " ").trim();
  const src = imageSrc(img).replace(/\s/g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  const cap = caption ? ` "${caption.replace(/"/g, "'")}"` : "";
  return `![${alt}](${src || "about:blank"}${cap})`;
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
function cellText(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.data;
  if (node.nodeType !== Node.ELEMENT_NODE || SKIP.has(node.tagName.toUpperCase())) return "";
  if (node.tagName === "BR") return " ";
  if (node.tagName === "IMG") return " " + (node.getAttribute("alt") || "") + " ";
  if (node.tagName === "SUP" && raised(node)) return raised(node);
  const inner = [...node.childNodes].map(cellText).join("");
  return BLOCKS.has(node.tagName) || node.tagName === "LI" ? ` ${inner} ` : inner;
}

// A table as Markdown lines, or null if it only lays out the page: such a
// table holds other tables, headings or long text, and is read as text.
const LONG_CELL = 600;
function tableLines(table) {
  if (table.querySelector("table,h1,h2,h3,h4,h5,h6,blockquote,figure")) return null;
  if (/^(presentation|none)$/.test(table.getAttribute("role") || "")) return null;
  const grid = [...table.rows].map(() => []), isHead = grid.map(() => []);
  [...table.rows].forEach((tr, y) => {
    let x = 0;
    for (const cell of tr.cells) {
      while (grid[y][x] !== undefined) x += 1;
      const down = Math.min(cell.rowSpan || grid.length, grid.length - y);
      const across = Math.min(cell.colSpan, 100);
      const value = cellText(cell).replace(/\s+/g, " ").trim();
      // A merged cell: its text once, then blanks.
      for (let i = 0; i < down; i++) for (let j = 0; j < across; j++) {
        grid[y + i][x + j] = i || j ? "" : value;
        isHead[y + i][x + j] = cell.tagName === "TH";
      }
      x += across;
    }
  });
  const width = Math.max(0, ...grid.map((r) => r.length));
  let rows = grid.map((r, y) => ({ cells: Array.from({ length: width }, (_, k) => r[k] ?? ""), head: isHead[y] }));
  rows = rows.filter((r) => r.cells.some(Boolean));
  if (rows.length < 2 || width < 2) return null;
  if (rows.some((r) => r.cells.some((c) => c.length > LONG_CELL))) return null;
  const first = rows[0];
  const marked = table.tHead || first.cells.every((c, k) => !c || first.head[k]);
  // Spreadsheets don't mark a header: take the first row unless it holds numbers.
  const anyHead = rows.some((r) => r.head.some(Boolean));
  const hasHeader = marked || (!anyHead && !first.cells.some((c) => /^[-+(]?\s?[$€£¥₹]?\s?\d[\d,.\s]*%?\)?$/.test(c)));
  const line = (cells) => "| " + cells.map((c) => c.replace(/\|/g, "\\|")).join(" | ") + " |";
  const out = [line(hasHeader ? first.cells : first.cells.map(() => "")), "|" + " --- |".repeat(width)];
  for (const r of hasHeader ? rows.slice(1) : rows) out.push(line(r.cells));
  const caption = table.caption && cellText(table.caption).replace(/\s+/g, " ").trim();
  if (caption) out.push("Table: " + caption);
  return out;
}

/** The Markdown of a pasted page, or null if it has no structure to keep. */
export function htmlToDoc(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const powers = [...doc.body.querySelectorAll("sup")].some(raised);
  if (!powers && !doc.body.querySelector(STRUCTURE)) return null;
  const out = [];
  let buf = "";
  const tidy = (t) => t.replace(/\s+/g, " ").trim();
  const flush = (ctx) => {
    const t = tidy(buf);
    buf = "";
    if (!t) return;
    if (ctx.kind === "h") out.push("#".repeat(ctx.level) + " " + t);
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
    if (tag === "SUP" && raised(node)) { buf += raised(node); return; }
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
    if (h) inner = { kind: "h", level: Number(h[1]) };
    else if (tag === "LI") {
      const list = node.parentElement;
      const n = list?.tagName === "OL" ? [...list.children].indexOf(node) + Number(list.getAttribute("start") || 1) : 0;
      inner = { kind: "li", marker: n ? n + "." : "-" };
    } else if (tag === "BLOCKQUOTE") inner = { kind: "quote" };
    else if (!BLOCKS.has(tag) && tag !== "FIGURE") { children(ctx); return; }
    flush(ctx);
    children(inner);
    flush(inner);
  };
  walk(doc.body, { kind: "p" });
  flush({ kind: "p" });
  return out.join("\n\n");
}
