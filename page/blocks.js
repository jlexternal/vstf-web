// Draws the finished blocks (see src/vstf.js for their form).

import { bookImage } from "./book.js";
import { markEl, noteEl } from "./notes.js";
import { store } from "./store.js";

// A link opens in a new tab, so the text stays where it is.
function linkEl(href) {
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noreferrer";
  return a;
}
// Text that comes as parts, [text, address or ""].
function fillParts(el, parts) {
  for (const [t, href] of parts) {
    if (!href) { el.append(t); continue; }
    if (href.startsWith("note:")) { el.append(markEl(t, href.slice(5))); continue; }
    const a = linkEl(href);
    a.append(t);
    el.append(a);
  }
}

// A line comes as runs, [text, ...cues], and `hrefs` has the address of each run if
// the line has links.
function fillLine(line, runs, hrefs = []) {
  let el = line, open = "";
  for (const [k, [t, ...cues]] of runs.entries()) {
    const href = hrefs[k] ?? "";
    if (href.startsWith("note:")) {
      line.append(markEl(t, href.slice(5)));
      open = "";
      el = line;
      continue;
    }
    if (href !== open) { // one link for all its runs
      open = href;
      el = href ? linkEl(href) : line;
      if (href) line.append(el);
    }
    if (!cues.length) { el.append(t); continue; }
    const span = document.createElement("span");
    // "quote" is already the class of a quoted paragraph.
    span.className = "cue " + cues.map((c) => (c === "quote" ? "quote-mark" : c)).join(" ");
    span.append(t);
    el.append(span);
  }
}

function linesEl(sentences) {
  const wrap = document.createElement("div");
  for (const lines of sentences) {
    const s = document.createElement("div");
    s.className = "sentence";
    for (const { runs, hrefs, level } of lines) {
      const l = document.createElement("div");
      l.className = "line";
      l.style.setProperty("--level", level);
      fillLine(l, runs, hrefs);
      s.append(l);
    }
    wrap.append(s);
  }
  return wrap;
}

function tableEl({ header, rows, align, caption, linked = [] }) {
  const box = document.createElement("div"), table = document.createElement("table");
  box.className = "table";
  box.tabIndex = 0; // so a wide table can be scrolled from the keyboard
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", caption || "Table");
  if (caption) table.createCaption().textContent = caption;
  const parts = new Map(linked.map((c) => [c.row + " " + c.column, c.parts]));
  let row = 0; // the header counts as one
  const add = (part, cells, tag) => {
    const tr = part.insertRow();
    cells.forEach((text, k) => {
      const cell = document.createElement(tag);
      if (tag === "th") cell.scope = "col";
      fillParts(cell, parts.get(row + " " + k) ?? [[text, ""]]);
      cell.style.textAlign = align[k];
      tr.append(cell);
    });
    row += 1;
  };
  if (header.length) add(table.createTHead(), header, "th");
  const body = table.createTBody();
  for (const cells of rows) add(body, cells, "td");
  box.append(table);
  return box;
}

// Images the reader chose to invert, by address, kept across visits.
const inverted = new Set(store.list("inverted"));

function invertOnClick(img, src) {
  const show = () => img.classList.toggle("inverted", inverted.has(src));
  show();
  img.addEventListener("click", () => {
    if (inverted.has(src)) inverted.delete(src); else inverted.add(src);
    store.set("inverted", JSON.stringify([...inverted].slice(-500)));
    show();
  });
}

function missing(alt) {
  const p = document.createElement("p");
  p.className = "missing";
  p.textContent = "[image" + (alt ? ": " + alt : "") + "]";
  return p;
}

function blockEl(b) {
  if (b.kind === "h") {
    const h = document.createElement("h" + Math.min(6, Math.max(1, b.level)));
    fillParts(h, b.parts ?? [[b.text, ""]]);
    return h;
  }
  if (b.kind === "img") {
    const f = document.createElement("figure");
    const ofBook = b.src.startsWith("book:");
    if (ofBook || /^(?:https?:\/\/|data:image\/)/i.test(b.src)) {
      const img = document.createElement("img");
      if (ofBook) bookImage(b.src).then((url) => (url ? (img.src = url) : img.replaceWith(missing(b.alt))));
      else img.src = b.src;
      img.alt = b.alt;
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer"; // some sites refuse images linked from elsewhere
      img.title = "Click to invert colours";
      invertOnClick(img, b.src);
      f.append(img);
    } else {
      f.append(missing(b.alt));
    }
    if (b.caption || b.alt) {
      const c = document.createElement("figcaption");
      c.textContent = b.caption || b.alt;
      f.append(c);
    }
    return f;
  }
  if (b.kind === "table") return tableEl(b);
  if (b.kind === "ref") {
    const p = document.createElement("p");
    p.className = "ref";
    if (b.marker) p.append(b.marker + " ");
    fillParts(p, b.parts ?? [[b.text, ""]]);
    return p;
  }
  if (b.kind === "note") return noteEl(b.marker, b.note, (el) => fillParts(el, b.parts ?? [[b.text, ""]]));
  const d = document.createElement("div");
  d.className = "block " + b.kind;
  if (b.kind === "li") {
    const m = document.createElement("span");
    m.textContent = b.marker;
    d.append(m);
  }
  d.append(linesEl(b.sentences));
  return d;
}

const HUES = [250, 45, 155, 325, 95, 200, 15, 285];

/** Adds blocks to an element, as they come. In a transcript, a speaker's blocks
 * stand together under the name, also when the same person goes on in a new turn.
 * Colours go by first appearance. */
export class Drawing {
  constructor(into) {
    this.into = into;
    this.hues = new Map();
    this.box = null; // of the current speaker
    this.turn = 0;
    this.speaker = null;
    into.replaceChildren();
  }

  add(blocks) {
    const out = document.createDocumentFragment();
    for (const b of blocks) {
      const el = blockEl(b);
      if (!b.turn) { out.append(el); continue; }
      const { box } = this;
      if (!box || b.speaker !== this.speaker || (b.turn !== this.turn && b.speaker === "New speaker")) {
        this.box = this.turnEl(b);
        out.append(this.box);
      } else if (b.turn !== this.turn && b.time) {
        const again = document.createElement("div");
        again.className = "when";
        again.textContent = b.time;
        box.append(again);
      }
      this.turn = b.turn;
      this.speaker = b.speaker;
      this.box.append(el);
    }
    this.into.append(out);
  }

  turnEl({ speaker, time }) {
    const box = document.createElement("section"), when = document.createElement("span");
    box.className = "said" + (speaker ? "" : " nobody");
    when.className = "when";
    when.textContent = time;
    if (speaker) {
      if (!this.hues.has(speaker)) this.hues.set(speaker, HUES[this.hues.size % HUES.length]);
      box.style.setProperty("--hue", this.hues.get(speaker));
      const who = document.createElement("div");
      who.className = "who";
      who.append(speaker);
      if (time) who.append(when);
      box.append(who);
    } else if (time) box.append(when);
    return box;
  }
}

/** Running text only: no names, times, tables, captions or references. */
export function countWords(blocks) {
  const words = (t) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  let n = 0;
  for (const b of blocks) {
    if (b.kind === "h") n += words(b.text);
    for (const lines of b.sentences ?? [])
      for (const l of lines) n += words(l.runs.map((r) => r[0]).join(""));
  }
  return n;
}
