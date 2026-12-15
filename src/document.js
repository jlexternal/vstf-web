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
// Only the text of paragraphs, list items and quotations is cascaded. Inline
// formatting (links, emphasis) is not kept.
//
// A transcript is first split into turns (see transcript.js); each turn is then
// read in the same way, and its blocks carry the speaker.

import { splitLines } from "./characters.js";
import { Tables } from "./table.js";
import { Transcripts } from "./transcript.js";

export const CASCADED = new Set(["p", "li", "quote"]);
const MODES = ["auto", "article", "transcript"];

export class Documents {
  constructor(characters) {
    this.characters = characters;
    this.tables = new Tables(characters);
    this.transcripts = new Transcripts(characters);
    const p = (source, options) => characters.pattern(source, options);
    this.heading = p(String.raw`^(#{1,6})\s+(.+?)\s*#*$`);
    this.image = p(String.raw`^!\[([^\]]*)\]\(\s*(\S+?)(?:\s+"([^"]*)")?\s*\)$`);
    this.item = p(String.raw`^\s*([\-*•]|\d{1,3}[.)])\s+(.*)$`);
    this.quote = p(String.raw`^>\s?(.*)$`);
    // [label](address), where the address may hold one pair of brackets.
    this.link = p(
      String.raw`(?<!!)\[([^\[\]]+)\]\((?:https?:|mailto:|\/|#)(?:[^\s()]|\([^\s()]*\))*\)`,
      { flags: "g" },
    );
    this.web = p(String.raw`^https?:\/\/`, { anyCase: true });
  }

  /** "article" or "transcript". */
  chooseMode(text, mode = "auto") {
    if (!MODES.includes(mode)) throw new RangeError(`unknown mode: ${mode}`);
    if (mode === "auto") return this.transcripts.is(text) ? "transcript" : "article";
    return mode;
  }

  /**
   * @returns blocks, each {kind, ...}: "p", "li" and "quote" have `text` (and "li"
   *   its marker, "•" or "3."), "h" has `level` and `text`, "img" has `src` (empty
   *   if it was not http(s)), `alt` and `caption`, "table" has `table`. In a
   *   transcript, each also has `turn` (from 1; 0 before the first), `speaker`,
   *   and `time` (when the turn starts, if the transcript says).
   */
  read(text, mode = "article") {
    if (this.chooseMode(text, mode) === "article") return this.blocks(text);
    const out = [];
    let turn = 0;
    for (const { speaker, time, text: said } of this.transcripts.split(text)) {
      if (speaker || time) turn++;
      for (const block of this.blocks(said)) out.push({ ...block, turn, speaker, time });
    }
    return out;
  }

  blocks(text) {
    const strip = (s) => this.characters.strip(s);
    const blocks = [];
    let open = null; // a text block that further lines continue
    const begin = (block) => {
      blocks.push(block);
      open = CASCADED.has(block.kind) ? block : null;
    };

    const lines = splitLines(text).map((raw) => raw.replace(this.link, "$1"));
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
      } else if (open) {
        open.text += ` ${line}`;
      } else {
        begin({ kind: "p", marker: "", text: line });
      }
    }
    return blocks.filter((b) => b.kind === "img" || b.kind === "table" || strip(b.text));
  }
}
