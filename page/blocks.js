// Draws the finished blocks (see src/vstf.js for their form).

import { store } from "./store.js";

// Bold the first part of each word. Same rule as fixation() in render.py.
const WORD = /\p{L}+(?:['’]\p{L}+)*/gu;
function fixation(n, share) {
  if (n <= 1) return n;
  return Math.min(n - 1, Math.max(1, Math.floor(n * share + 0.5)));
}
// A line comes as runs, [text, ...cues]. Words are found across the whole
// line, because a run can end inside one ("did" + "n't").
function fillLine(el, runs, share) {
  const starts = []; // [from, to] of each bold word start
  if (share) {
    for (const m of runs.map((r) => r[0]).join("").matchAll(WORD))
      starts.push([m.index, m.index + fixation(m[0].length, share)]);
  }
  let at = 0, next = 0;
  for (const [t, ...cues] of runs) {
    const end = at + t.length;
    let into = el;
    if (cues.length) {
      into = document.createElement("span");
      // "quote" is already the class of a quoted paragraph.
      into.className = "cue " + cues.map((c) => (c === "quote" ? "quote-mark" : c)).join(" ");
      el.append(into);
    }
    let from = at;
    while (next < starts.length && starts[next][0] < end) {
      const [a, b] = [Math.max(starts[next][0], at), Math.min(starts[next][1], end)];
      if (a < b) {
        into.append(t.slice(from - at, a - at));
        const strong = document.createElement("b");
        strong.textContent = t.slice(a - at, b - at);
        into.append(strong);
        from = b;
      }
      if (starts[next][1] > end) break; // the rest is in the next run
      next += 1;
    }
    into.append(t.slice(from - at));
    at = end;
  }
}

function linesEl(sentences, share) {
  const wrap = document.createElement("div");
  for (const lines of sentences) {
    const s = document.createElement("div");
    s.className = "sentence";
    for (const { runs, level } of lines) {
      const l = document.createElement("div");
      l.className = "line";
      l.style.setProperty("--level", level);
      fillLine(l, runs, share);
      s.append(l);
    }
    wrap.append(s);
  }
  return wrap;
}

function tableEl({ header, rows, align, caption }) {
  const box = document.createElement("div"), table = document.createElement("table");
  box.className = "table";
  box.tabIndex = 0; // so a wide table can be scrolled from the keyboard
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", caption || "Table");
  if (caption) table.createCaption().textContent = caption;
  const add = (part, cells, tag) => {
    const tr = part.insertRow();
    cells.forEach((text, k) => {
      const cell = document.createElement(tag);
      if (tag === "th") cell.scope = "col";
      cell.textContent = text;
      cell.style.textAlign = align[k];
      tr.append(cell);
    });
  };
  if (header.length) add(table.createTHead(), header, "th");
  const body = table.createTBody();
  for (const row of rows) add(body, row, "td");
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

function blockEl(b, share) {
  if (b.kind === "h") {
    const h = document.createElement("h" + Math.min(6, Math.max(1, b.level)));
    h.textContent = b.text;
    return h;
  }
  if (b.kind === "img") {
    const f = document.createElement("figure");
    if (/^https?:\/\//i.test(b.src)) {
      const img = document.createElement("img");
      img.src = b.src;
      img.alt = b.alt;
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer"; // some sites refuse images linked from elsewhere
      img.title = "Click to invert colours";
      invertOnClick(img, b.src);
      f.append(img);
    } else {
      const m = document.createElement("p");
      m.className = "missing";
      m.textContent = "[image" + (b.alt ? ": " + b.alt : "") + "]";
      f.append(m);
    }
    if (b.caption || b.alt) {
      const c = document.createElement("figcaption");
      c.textContent = b.caption || b.alt;
      f.append(c);
    }
    return f;
  }
  if (b.kind === "table") return tableEl(b);
  const d = document.createElement("div");
  d.className = "block " + b.kind;
  if (b.kind === "li") {
    const m = document.createElement("span");
    m.textContent = b.marker;
    d.append(m);
  }
  d.append(linesEl(b.sentences, share));
  return d;
}

const HUES = [250, 45, 155, 325, 95, 200, 15, 285];

/** Adds blocks to an element, as they come. In a transcript, a speaker's blocks
 * stand together under the name, also when the same person goes on in a new turn.
 * Colours go by first appearance. */
export class Drawing {
  /** @param share how much of each word is bold, or 0 */
  constructor(into, share) {
    this.into = into;
    this.share = share;
    this.hues = new Map();
    this.box = null; // of the current speaker
    this.turn = 0;
    this.speaker = null;
    into.replaceChildren();
  }

  add(blocks) {
    const out = document.createDocumentFragment();
    for (const b of blocks) {
      const el = blockEl(b, this.share);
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

/** Running text only: no names, times, tables or captions. */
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
