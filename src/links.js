// Links: taken out of the text before anything reads it, and put back at the end.
// Follows links.py of vstf.
//
//     See [the report](https://example.com/report) for more.
//
// Nothing in between knows about them, so a link never changes how a sentence is
// parsed or laid out. A link, {start, end, href}, is remembered by its place in the
// text, counted in characters that are not spaces: spaces and line breaks change on
// the way to the finished lines, but the other characters and their order don't.

import { splitLines } from "./characters.js";

export class Links {
  constructor(characters) {
    this.characters = characters;
    // [label](address). The label may hold brackets ("[[1]](...)"), and the address
    // one pair of round ones.
    this.link = characters.pattern(
      String.raw`(?<!!)\[((?:[^\[\]]|\[[^\[\]]*\])+)\]\(((?:https?:|mailto:|\/|#)(?:[^\s()]|\([^\s()]*\))*)\)`,
      { flags: "g" },
    );
    this.quoteMark = characters.pattern(String.raw`^\s*>`);
  }

  squeeze(text) {
    return this.characters.split(text).join("");
  }

  /** The text without its links, and where they were. */
  takeOut(text) {
    const links = [];
    const lines = [];
    const flat = [];
    let size = 0;
    for (const raw of splitLines(text)) {
      const spans = [];
      let line = "";
      let end = 0;
      for (const m of raw.matchAll(this.link)) {
        line += raw.slice(end, m.index);
        // "/about" and "#top" lead nowhere here.
        if (/^(?:https?:|mailto:)/.test(m[2])) spans.push([line.length, m[1], m[2]]);
        line += m[1];
        end = m.index + m[0].length;
      }
      line += raw.slice(end);
      lines.push(line);
      // The mark of a quotation can stand in the middle of its text.
      const mark = this.quoteMark.exec(line)?.[0].length ?? 0;
      for (const [at, label, href] of spans) {
        const start = size + this.squeeze(line.slice(mark, at)).length;
        const { length } = this.squeeze(label);
        if (length) links.push({ start, end: start + length, href });
      }
      flat.push(this.squeeze(line.slice(mark)));
      size += flat.at(-1).length;
    }
    return new Source(this, lines.join("\n"), links, flat.join(""));
  }

  /** The links of `text`, in the lines made of it. They are in the same place, or a
   * little earlier if some of the text was lost on the way. */
  follow(links, text, shown) {
    text = this.squeeze(text);
    shown = this.squeeze(shown);
    const out = [];
    let at = 0;
    for (const { start, end, href } of links) {
      const label = text.slice(start, end);
      const found = shown.lastIndexOf(label, start);
      if (found < at) continue;
      at = found + label.length;
      out.push({ start: found, end: at, href });
    }
    return out;
  }

  /** The text in parts, [text, address or ""], and the place after it. `at` is the
   * place where it starts. */
  cut(text, links, at = 0) {
    const parts = [];
    let next = 0;
    for (const c of text) {
      const space = this.characters.isSpace(c.codePointAt(0));
      while (next < links.length && links[next].end <= at) next++;
      const link = links[next];
      // A space belongs to a link only between two of its words.
      const href = link && link.start + Number(space) <= at ? link.href : "";
      if (parts.length && parts.at(-1)[1] === href) parts.at(-1)[0] += c;
      else parts.push([c, href]);
      if (!space) at += c.length;
    }
    return [parts, at];
  }

  /** Cuts the runs of finished lines where a link of `text` starts or ends, and gives
   * those lines `hrefs`. */
  put(sentences, text, links) {
    const lines = sentences.flat();
    links = this.follow(links, text, lines.flatMap((ln) => ln.runs.map((r) => r[0])).join(""));
    let at = 0;
    for (const line of lines) {
      const runs = [];
      const hrefs = [];
      for (const [run, ...cues] of line.runs) {
        const [parts, end] = this.cut(run, links, at);
        at = end;
        for (const [part, href] of parts) {
          runs.push([part, ...cues]);
          hrefs.push(href);
        }
      }
      if (hrefs.some(Boolean)) Object.assign(line, { runs, hrefs });
    }
  }
}

class Source {
  constructor(owner, text, links, flat) {
    this.owner = owner;
    this.text = text;
    this.links = links;
    this.flat = flat;
    this.at = 0; // how far within() has come
    this.next = 0; // the first link that ends after that
  }

  /** The links of the next piece of the text. Ask for the pieces in order; what lies
   * between them (markers, names of speakers) is skipped. */
  within(text) {
    const piece = this.links.length ? this.owner.squeeze(text) : "";
    const at = piece ? this.flat.indexOf(piece, this.at) : -1;
    if (at < 0) return [];
    const end = (this.at = at + piece.length);
    while (this.next < this.links.length && this.links[this.next].end <= at) this.next++;
    const out = [];
    for (let k = this.next; k < this.links.length && this.links[k].start < end; k++) {
      const { start, end: stop, href } = this.links[k];
      out.push({ start: Math.max(start, at) - at, end: Math.min(stop, end) - at, href });
    }
    return out;
  }
}
