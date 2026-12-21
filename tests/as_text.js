// A finished page as plain text, like `to_text` in render.py of vstf.

import { size } from "../src/characters.js";

export function asText({ blocks }, indent = 3) {
  let turn = 0;
  let speaker = "";
  const out = blocks.map((b) => {
    const name = b.speaker !== undefined && b.speaker !== speaker ? b.speaker : "";
    const opener = (b.turn ?? 0) !== turn ? [name, b.time].filter(Boolean).join("  ") : "";
    turn = b.turn ?? 0;
    speaker = b.speaker ?? "";
    return (opener ? `[${opener}]\n` : "") + blockText(b, indent);
  });
  return `${out.join("\n\n\n")}\n`;
}

function blockText(b, indent) {
  if (b.kind === "h") return `${"#".repeat(b.level)} ${b.text}`;
  if (b.kind === "img") return `[image: ${b.caption || b.alt || b.src || "image"}]`;
  if (b.kind === "table") return tableText(b);
  if (b.kind === "ref") return `${b.marker} ${b.text}`.trim();
  if (b.kind === "li") {
    return linesText(b.sentences, indent, " ".repeat(b.marker.length + 1), `${b.marker} `);
  }
  return linesText(b.sentences, indent, b.kind === "quote" ? "> " : "");
}

function linesText(sentences, indent, prefix, first = prefix) {
  return sentences
    .map((lines, s) =>
      lines
        .map(({ level, runs }, k) => {
          const text = runs.map((run) => run[0]).join("");
          return (s || k ? prefix : first) + " ".repeat(indent * level) + text;
        })
        .join("\n"),
    )
    .join(`\n${prefix.trimEnd()}\n`);
}

function tableText({ header, rows, align, caption }) {
  const all = header.length ? [header, ...rows] : rows;
  const widths = align.map((_, k) => Math.max(...all.map((r) => size(r[k]))));
  const pad = (cell, k) => {
    const space = widths[k] - size(cell);
    const before = { left: 0, right: space, center: space >> 1 }[align[k]];
    return " ".repeat(before) + cell + " ".repeat(space - before);
  };
  const out = all.map((r) => r.map(pad).join("  ").trimEnd());
  if (header.length) out.splice(1, 0, widths.map((w) => "-".repeat(w)).join("  "));
  return [...(caption ? [caption, ""] : []), ...out].join("\n");
}
