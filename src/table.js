// Tables: kept as rows and columns, never cascaded. Follows table.py of vstf.
//
// Two forms are read, a Markdown table and lines of tab-separated cells (what a
// spreadsheet or a browser puts on the clipboard as plain text):
//
//     | Country | Deaths    |
//     |---------|----------:|
//     | India   | 5 million |
//     Table: an optional caption, on the line right below

const NO_VALUE = new Set(["", "-", "–", "—", "n/a", "N/A"]);

export class Tables {
  constructor(characters) {
    this.characters = characters;
    const p = (source, options) => characters.pattern(source, options);
    this.rule = p(String.raw`^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$`);
    this.caption = p(String.raw`^\s*Table:\s*(.+)$`);
    this.image = p(String.raw`!\[([^\]]*)\]\([^)]*\)`, { flags: "g" });
    this.marker = p(String.raw`^(?:[\-*•]|\d{1,3}[.)])$`);
    this.number = p(
      String.raw`^[(+\-−–~<>]?\s?[\$€£¥₹]?\s?\d[\d,.\s]*(?:%|[KMB]n?|million|billion|thousand)?\)?$`,
      { anyCase: true },
    );
  }

  /** The table that starts at line `at`, and the line after it; or null.
   *  @returns [{header, rows, align, caption}, end]: header is empty if the table
   *   has no header row, align has "left", "right" or "center" per column */
  read(lines, at) {
    const found = this.markdown(lines, at) ?? this.tabs(lines, at);
    if (!found) return null;
    const [table, end] = found;
    const caption = end < lines.length && this.caption.exec(lines[end]);
    if (!caption) return found;
    table.caption = this.characters.strip(caption[1]);
    return [table, end + 1];
  }

  markdown(lines, at) {
    if (at + 1 >= lines.length || !lines[at].includes("|") || !lines[at + 1].includes("|")) {
      return null;
    }
    const header = this.cells(lines[at]);
    if (!this.rule.test(lines[at + 1])) return null;
    const rule = this.cells(lines[at + 1]);
    if (rule.length !== header.length) return null;
    let end = at + 2;
    const rows = [];
    while (end < lines.length && /(?<!\\)\|/.test(lines[end])) rows.push(this.cells(lines[end++]));
    const align = rule.map((c) =>
      c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : c.startsWith(":") ? "left" : "",
    );
    return [this.build(header, rows, align), end];
  }

  cells(line) {
    let inner = this.characters.strip(line);
    if (inner.startsWith("|")) inner = inner.slice(1);
    if (inner.endsWith("|") && !inner.endsWith("\\|")) inner = inner.slice(0, -1);
    return inner.split(/(?<!\\)\|/).map((c) => this.clean(c.replaceAll("\\|", "|")));
  }

  tabs(lines, at) {
    let end = at;
    while (end < lines.length && lines[end].includes("\t") && this.characters.strip(lines[end])) end++;
    const rows = lines.slice(at, end).map((ln) => ln.split("\t").map((c) => this.clean(c)));
    if (rows.length < 2 || rows.some((r) => r.length !== rows[0].length)) return null;
    // Not tables: paragraphs indented with a tab, and lists with a tab after the
    // marker.
    const full = rows.filter((r) => r.filter(Boolean).length >= 2).length;
    if (full * 2 < rows.length) return null;
    if (rows.every((r) => this.marker.test(r[0]))) return null;
    if (rows[0].some((c) => this.number.test(c))) return [this.build([], rows, []), end];
    return [this.build(rows[0], rows.slice(1), []), end];
  }

  clean(cell) {
    return this.characters.split(cell.replace(this.image, "$1")).join(" ");
  }

  build(header, rows, align) {
    const width = Math.max(header.length, ...rows.map((r) => r.length));
    const pad = (r) => [...r, ...Array(width - r.length).fill("")];
    const full = rows.map(pad);
    const sides = pad(align).map((side, k) => {
      if (side) return side;
      const values = full.map((r) => r[k]).filter((v) => !NO_VALUE.has(v));
      return values.length && values.every((v) => this.number.test(v)) ? "right" : "left";
    });
    return { header: header.some(Boolean) ? pad(header) : [], rows: full, align: sides, caption: "" };
  }
}
