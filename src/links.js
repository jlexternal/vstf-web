// Links and notes: taken out of the text before anything reads it, and put back at
// the end. Follows links.py of vstf.
//
//     See [the report](https://example.com/report) for more.[^1]
//
//     [^1]: It came out in 2019.
//
// Nothing in between knows about them, so a link never changes how a sentence is
// parsed or laid out. A link, {start, end, href}, is remembered by its place in the
// text, counted in characters that are not spaces: spaces and line breaks change on
// the way to the finished lines, but the other characters and their order don't.
//
// A note is a mark in the text and, on a line of its own, what it says. The mark goes
// out altogether, since the parser would take "fell.¹ The" for one word. A mark, {at,
// note: its id, label: what the reader sees}, is remembered by the place it stood at.
// A mark without a note, or a note without a mark, is left as it is.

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
    // A mark, [^id], and the start of the line that explains it, [^id]: ...
    this.mark = characters.pattern(String.raw`\[\^([^\]\[\s^]+)\]`, { flags: "g" });
    this.note = characters.pattern(String.raw`^\s{0,3}\[\^([^\]\[\s^]+)\]:\s+(?=\S)`);
    // Spaces that a mark leaves behind.
    this.spare = characters.pattern(String.raw` +(\0+)(?=[\s.,;:!?)]|$)`, { flags: "g" });
  }

  squeeze(text) {
    return this.characters.split(text).join("");
  }

  /** How many characters, without spaces and hidden marks. */
  size(text) {
    return this.squeeze(text.replaceAll("\0", "")).length;
  }

  /** The notes that have both a mark and a text: their labels, by id. The label is the
   * id, without what tells two notes with the same number apart ("1~2"). An id that is
   * a name, as people write them by hand, shows as a number. */
  findNotes(lines) {
    const heads = lines.map((line) => this.note.exec(line));
    const found = new Set(heads.filter(Boolean).map((m) => m[1]));
    const labels = new Map();
    if (!found.size) return labels;
    const marked = new Set();
    lines.forEach((line, k) => {
      for (const m of line.slice(heads[k]?.[0].length ?? 0).matchAll(this.mark)) marked.add(m[1]);
    });
    for (const id of found) {
      if (!marked.has(id)) continue;
      const label = id.replace(/~[0-9]+$/, "");
      labels.set(id, [...label].length <= 4 ? label : String(labels.size + 1));
    }
    return labels;
  }

  /** The text without its links and marks, and where they were. With `notesLast`, the
   * lines with notes move to the end, into `notesText`: in a transcript they would
   * look like somebody speaking. */
  takeOut(text, notesLast = false) {
    const links = [];
    const marks = [];
    let raws = splitLines(text);
    const labels = this.findNotes(raws);
    const headOf = (line) => { // the "[^1]: " in front of a note
      const m = this.note.exec(line);
      return m && labels.has(m[1]) ? m[0] : "";
    };
    let said = raws.length;
    if (labels.size && notesLast) {
      const others = raws.filter((r) => !headOf(r));
      said = others.length;
      raws = [...others, ...raws.filter(headOf)];
    }
    const lines = [];
    const flat = [];
    let size = 0;
    for (let raw of raws) {
      let head = "";
      const ids = [];
      if (labels.size) {
        head = headOf(raw);
        // Each mark becomes a NUL.
        raw = raw.slice(head.length).replaceAll("\0", "\ufffd")
          .replace(this.mark, (whole, id) => (labels.has(id) ? (ids.push(id), "\0") : whole))
          .replace(this.spare, "$1");
        flat.push(this.squeeze(head));
        size += flat.at(-1).length;
      }
      const spans = [];
      let line = "";
      let end = 0;
      for (const m of raw.matchAll(this.link)) {
        if (m[2].includes("\0")) continue;
        line += raw.slice(end, m.index);
        // "/about" and "#top" lead nowhere here.
        if (/^(?:https?:|mailto:)/.test(m[2])) spans.push([line.length, m[1], m[2]]);
        line += m[1];
        end = m.index + m[0].length;
      }
      line += raw.slice(end);
      // The mark of a quotation can stand in the middle of its text.
      let mark = this.quoteMark.exec(line)?.[0].length ?? 0;
      for (const [at, label, href] of spans) {
        const start = size + this.size(line.slice(mark, at));
        const length = this.size(label);
        if (length) links.push({ start, end: start + length, href });
      }
      if (ids.length) {
        let at = -1;
        for (const note of ids) {
          at = line.indexOf("\0", at + 1);
          const before = this.size(line.slice(mark, at));
          // leads: nothing stands in front of it on its line.
          marks.push({ at: size + before, note, label: labels.get(note), leads: !before });
        }
        line = line.replaceAll("\0", "");
        mark = this.quoteMark.exec(line)?.[0].length ?? 0;
      }
      lines.push(head + line);
      flat.push(this.squeeze(line.slice(mark)));
      size += flat.at(-1).length;
    }
    return new Source(this, {
      text: lines.slice(0, said).join("\n"),
      notesText: lines.slice(said).join("\n"),
      labels, links, marks, flat: flat.join(""),
    });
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

  /** The marks of `text`, in the lines made of it: behind the same characters. */
  settle(marks, text, shown) {
    text = this.squeeze(text);
    shown = this.squeeze(shown);
    if (text === shown) return marks;
    let least = 0;
    return marks.map(({ at, note, label }) => {
      let found = Math.min(at, shown.length);
      for (const size of [8, 4, 2, 1]) { // the more of them are still there, the better
        const before = text.slice(Math.max(0, at - size), at);
        const start = shown.lastIndexOf(before, at - before.length);
        if (start < 0) continue;
        found = start + before.length;
        break;
      }
      least = Math.max(found, least);
      return { at: least, note, label };
    });
  }

  /** The text in parts, [text, address or ""], and the place after it. `at` is the
   * place where it starts. A mark is a part too, [label, "note:id"]. It follows the
   * character in front of it at once, so it stays at the end of a line. */
  cut(text, links, at = 0, marks = []) {
    const parts = [];
    const put = (place) => {
      for (const { at: there, note, label } of marks) if (there === place) parts.push([label, `note:${note}`]);
    };
    let next = 0;
    for (const c of text) {
      const space = this.characters.isSpace(c.codePointAt(0));
      if (at === 0 && !space) put(0);
      while (next < links.length && links[next].end <= at) next++;
      const link = links[next];
      // A space belongs to a link only between two of its words.
      const href = link && link.start + Number(space) <= at ? link.href : "";
      if (parts.length && parts.at(-1)[1] === href) parts.at(-1)[0] += c;
      else parts.push([c, href]);
      if (space) continue;
      at += c.length;
      if (marks.length) put(at);
    }
    return [parts, at];
  }

  /** Cuts the runs of finished lines where a link of `text` starts or ends, puts its
   * marks among them, and gives those lines `hrefs`. */
  put(sentences, text, links, marks = []) {
    const lines = sentences.flat();
    const shown = lines.flatMap((ln) => ln.runs.map((r) => r[0])).join("");
    links = this.follow(links, text, shown);
    marks = this.settle(marks, text, shown);
    let at = 0;
    for (const line of lines) {
      const runs = [];
      const hrefs = [];
      for (const [run, ...cues] of line.runs) {
        const [parts, end] = this.cut(run, links, at, marks);
        at = end;
        for (const [part, href] of parts) {
          runs.push(href.startsWith("note:") ? [part] : [part, ...cues]);
          hrefs.push(href);
        }
      }
      if (hrefs.some(Boolean)) Object.assign(line, { runs, hrefs });
    }
  }
}

class Source {
  constructor(owner, found) {
    this.owner = owner;
    Object.assign(this, found); // text, notesText, labels of the notes, links, marks, flat
    this.at = 0; // how far within() has come
    this.next = 0; // the first link that ends after that
    this.nextMark = 0; // the first mark that no piece has had
  }

  /** The links and marks of the next piece of the text. Ask for the pieces in order; what lies
   * between them (markers, names of speakers) is skipped. */
  within(text) {
    const links = [];
    const marks = [];
    const piece = this.links.length || this.marks.length ? this.owner.squeeze(text) : "";
    const at = piece ? this.flat.indexOf(piece, this.at) : -1;
    if (at < 0) return { links, marks };
    const end = (this.at = at + piece.length);
    while (this.next < this.links.length && this.links[this.next].end <= at) this.next++;
    for (let k = this.next; k < this.links.length && this.links[k].start < end; k++) {
      const { start, end: stop, href } = this.links[k];
      links.push({ start: Math.max(start, at) - at, end: Math.min(stop, end) - at, href });
    }
    for (; this.nextMark < this.marks.length; this.nextMark++) {
      const { at: place, note, label, leads } = this.marks[this.nextMark];
      // Between two pieces, a mark belongs to the first, unless it leads.
      if (place > end || (place === end && leads)) break;
      if (place >= at) marks.push({ at: place - at, note, label });
    }
    return { links, marks };
  }
}
