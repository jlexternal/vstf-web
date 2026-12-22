// Documents: text with headings, lists, quotes, images and tables, in a light
// Markdown. Follows document.py of vstf.
//
// The reading page turns a pasted web page into this form, so it can be edited as
// plain text:
//
//     # Heading
//     A paragraph, over one or more lines.
//
//     ![alt text](https://example.com/picture.jpg "Caption")
//     - a list item
//     1. a numbered item
//     > a quotation
//     | a | table |
//     |---|-------|
//     | 1 | 2     |
//
//     Text with a note.[^1]
//     [^1]: What the note says.
//
// Only the text of paragraphs, list items and quotations is cascaded. The entries
// of a reference list are no sentences, and stay whole: what stands under a heading
// like "References", up to the next heading of that level. Links,
// [label](address), and the marks of notes are set aside first and put back at the end
// (see links.js). Notes stay whole too, where they stand.
// Other formatting inside the text, such as emphasis, is not kept.
//
// A transcript is first split into turns (see transcript.js); each turn is then
// read in the same way, and its blocks carry the speaker.

import { splitLines } from "./characters.js";
import { Links } from "./links.js";
import { Tables } from "./table.js";
import { Transcripts } from "./transcript.js";

export const CASCADED = new Set(["p", "li", "quote"]);
// Headings of a reference list, without the number they may have.
const REFERENCES = new Set([
  "references", "references cited", "cited references", "reference list", "list of references",
  "bibliography", "selected bibliography", "works cited", "literature cited",
]);
const MODES = ["auto", "article", "transcript"];

export class Documents {
  constructor(characters) {
    this.characters = characters;
    this.links = new Links(characters);
    this.tables = new Tables(characters);
    this.transcripts = new Transcripts(characters);
    const p = (source, options) => characters.pattern(source, options);
    this.heading = p(String.raw`^(#{1,6})\s+(.+?)\s*#*$`);
    this.image = p(String.raw`^!\[([^\]]*)\]\(\s*(\S+?)(?:\s+"([^"]*)")?\s*\)$`);
    this.item = p(String.raw`^\s*([\-*•]|\d{1,3}[.)])\s+(.*)$`);
    this.quote = p(String.raw`^>\s?(.*)$`);
    this.number = p(String.raw`^[0-9]{1,2}\.?\s+`);
    this.web = p(String.raw`^(?:https?:\/\/|book:|data:image\/)`, { anyCase: true }); // data: for equations, see page.js
  }

  /** "article" or "transcript". */
  chooseMode(text, mode = "auto") {
    if (!MODES.includes(mode)) throw new RangeError(`unknown mode: ${mode}`);
    if (mode === "auto") {
      return this.transcripts.is(this.links.takeOut(text, true).text) ? "transcript" : "article";
    }
    return mode;
  }

  /**
   * @returns blocks, each {kind, ...}: "p", "li", "quote", "ref" and "note" have `text`
   *   (and "li" its marker, "•" or "3."; a "note" its label as the marker, and its id
   *   as `note`), "h" has `level` and `text`, "img" has `src` (empty
   *   if it was not http(s)), `alt` and `caption`, "table" has `table`. In a
   *   transcript, each also has `turn` (from 1; 0 before the first), `speaker`,
   *   and `time` (when the turn starts, if the transcript says). With links in the
   *   text, or marks of notes, text blocks and "h" have `links` and `marks`, and "table"
   *   has `cellLinks`: {row, column, links, marks}, where the header counts as a row.
   */
  read(text, mode = "article") {
    mode = this.chooseMode(text, mode);
    const article = mode === "article";
    const source = this.links.takeOut(text, !article);
    const { labels } = source;
    const blocks = article ? this.blocks(source.text, labels)
      : [...this.turns(source.text), ...this.blocks(source.notesText, labels).map((b) => ({ ...b, turn: 0 }))];
    if (article) this.findReferences(blocks);
    if (source.links.length || source.marks.length) this.putLinks(blocks, source);
    return blocks;
  }

  findReferences(blocks) {
    let within = 0; // the level of the heading of the reference list
    for (const block of blocks) {
      if (block.kind === "h") {
        const name = block.text.replace(this.number, "").replace(/:+$/, "").toLowerCase();
        if (REFERENCES.has(name)) within = block.level;
        else if (block.level <= within) within = 0;
      } else if (within && (block.kind === "p" || block.kind === "li")) block.kind = "ref";
    }
  }

  putLinks(blocks, source) {
    for (const block of blocks) {
      if (block.kind !== "table") {
        if (block.kind !== "img") Object.assign(block, source.within(block.text));
        continue;
      }
      const { header, rows } = block.table;
      block.cellLinks = [];
      [...(header.length ? [header] : []), ...rows].forEach((cells, row) =>
        cells.forEach((cell, column) => {
          const { links, marks } = source.within(cell);
          if (links.length || marks.length) block.cellLinks.push({ row, column, links, marks });
        }),
      );
    }
  }

  turns(text) {
    const out = [];
    let turn = 0;
    for (const { speaker, time, text: said } of this.transcripts.split(text)) {
      if (speaker || time) turn++;
      for (const block of this.blocks(said)) out.push({ ...block, turn, speaker, time });
    }
    return out;
  }

  /** @param notes the labels of the notes, by id */
  blocks(text, notes = new Map()) {
    const strip = (s) => this.characters.strip(s);
    const blocks = [];
    let open = null; // a text block that further lines continue
    const begin = (block) => {
      blocks.push(block);
      open = CASCADED.has(block.kind) || block.kind === "note" ? block : null;
    };

    const lines = splitLines(text);
    for (let at = 0; at < lines.length; ) {
      const found = this.tables.read(lines, at);
      if (found) {
        begin({ kind: "table", table: found[0] });
        at = found[1];
        continue;
      }
      const raw = lines[at++];
      const line = strip(raw);
      let m;
      if (!line) {
        open = null;
      } else if ((m = this.links.note.exec(raw)) && notes.has(m[1])) {
        begin({ kind: "note", note: m[1], marker: notes.get(m[1]), text: strip(raw.slice(m[0].length)) });
      } else if ((m = this.image.exec(line))) {
        const src = this.web.test(m[2]) ? m[2] : "";
        begin({ kind: "img", src, alt: m[1], caption: m[3] ?? "" });
      } else if ((m = this.heading.exec(line))) {
        begin({ kind: "h", level: m[1].length, text: m[2] });
      } else if ((m = this.item.exec(raw))) {
        const marker = "-*•".includes(m[1]) ? "•" : `${m[1].slice(0, -1)}.`;
        begin({ kind: "li", marker, text: strip(m[2]) });
      } else if ((m = this.quote.exec(line))) {
        if (open?.kind === "quote") open.text += ` ${strip(m[1])}`;
        else begin({ kind: "quote", marker: "", text: strip(m[1]) });
      } else if (open && !(open.kind === "note" && this.links.note.test(raw))) {
        open.text += ` ${line}`;
      } else {
        begin({ kind: "p", marker: "", text: line });
      }
    }
    return blocks.filter((b) => b.kind === "img" || b.kind === "table" || strip(b.text));
  }
}
