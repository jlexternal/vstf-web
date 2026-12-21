// The whole of vstf: text in, what the reading page shows out.

import { Cascade, MAX_LINE_CHARS } from "./cascade.js";
import { CASCADED, Documents } from "./document.js";
import { Pipeline } from "./pipeline.js";

export class Vstf {
  /** @param {ArrayBuffer} buffer the model file */
  constructor(buffer) {
    this.pipeline = new Pipeline(buffer);
    this.documents = new Documents(this.pipeline.characters);
    this.cascade = new Cascade(this.pipeline);
  }

  /**
   * What the local server of vstf returns for the same request, without its
   * comparison of two versions of the layout.
   *
   * @param request {text, width: the longest line in characters, from 20 to 200,
   *   mode: "auto", "article" or "transcript"}
   * @returns {mode, blocks}. Every block has a `kind`:
   *   "p", "li", "quote": marker, sentences
   *   "ref", an entry of a reference list: marker, text
   *   "h": level, text
   *   "img": src, alt, caption
   *   "table": header, rows, align, caption
   *   and, in the turns of a transcript, also turn, speaker and time.
   *   `sentences` is a list of sentences, a sentence a list of lines, a line
   *   {level, runs}, and a run [its text, ...its cues]. A line with links also has
   *   `hrefs`: the address of each run, or "". A heading or "ref" with links also has
   *   `parts`, a list of [text, address or ""], and a table `linked`, a list of
   *   {row, column, parts} in which the header counts as a row.
   */
  read(request) {
    const { mode, blocks } = this.open(request);
    return { mode, blocks: [...blocks] };
  }

  /** The same, one block at a time: {mode, count, blocks}, where `blocks` works
   * out each of the `count` blocks when it is asked for. */
  open({ text = "", width = MAX_LINE_CHARS, mode = "auto" }) {
    const chosen = this.documents.chooseMode(text, mode);
    if (!Number.isFinite(width)) throw new RangeError(`not a width: ${width}`);
    const limit = Math.max(20, Math.min(Math.trunc(width), 200));
    const found = this.documents.read(text, chosen);
    return { mode: chosen, count: found.length, blocks: this.finish(found, limit) };
  }

  *finish(found, limit) {
    const { links } = this.documents;
    for (const block of found) {
      const { kind, turn, speaker, time } = block;
      const who = turn ? { turn, speaker, time } : {};
      if (CASCADED.has(kind)) {
        const sentences = this.cascade.read(block.text, limit);
        if (block.links?.length) links.put(sentences, block.text, block.links);
        yield { kind, marker: block.marker, sentences, ...who };
      } else if (kind === "h") {
        const parts = block.links?.length ? { parts: links.cut(block.text, block.links)[0] } : {};
        yield { kind, level: block.level, text: block.text, ...parts, ...who };
      } else if (kind === "ref") {
        const parts = block.links?.length ? { parts: links.cut(block.text, block.links)[0] } : {};
        yield { kind, marker: block.marker, text: block.text, ...parts };
      } else if (kind === "table") {
        const { header, rows } = block.table;
        const all = header.length ? [header, ...rows] : rows;
        const linked = (block.cellLinks ?? []).map(({ row, column, links: here }) => ({
          row, column, parts: links.cut(all[row][column], here)[0],
        }));
        yield { kind, ...block.table, ...(linked.length ? { linked } : {}), ...who };
      } else yield { kind, src: block.src, alt: block.alt, caption: block.caption, ...who };
    }
  }
}
