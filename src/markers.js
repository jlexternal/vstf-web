// Finds list markers inside a paragraph: "a)", "(b)", "2)", "(iii)". Follows
// markers.py of vstf.
//
// The parser takes them for words ("because a)" reads like "because rain"), which
// spoils the lines around them. So the text is parsed without them, and each one
// is put back in front of the word it stood before.
//
// Many things only look like a marker: "(see appendix a)", "Step 1)", "two (2)
// copies". One counts as a marker when it belongs to a run that begins at the
// beginning ("a) ... b) ..."), or when it opens the paragraph.

const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];
// "Step 1)" and "two (2) copies": the marker belongs to the word before it.
const LABELS = new Set(
  (
    "appendix article case chapter class clause equation eq example exhibit figure " +
    "fig group item option panel paragraph part phase plan question rule section " +
    "stage step table type version one two three four five six seven eight nine ten " +
    "eleven twelve"
  ).split(" "),
);
// "(a) and (b) apply": a mention of the items, not the items themselves.
const MENTIONS = new Set(["and", "or", "is", "are", "was", "were", "above", "below"]);

export class Markers {
  constructor(characters) {
    this.characters = characters;
    this.candidate = characters.pattern(
      // at the start of a word, and something follows it
      String.raw`(?:(?<=\s)|(?<=[“"‘'\[(])|^)(\(?)([A-Za-z]|[ivx]{2,5}|\d{1,2})\)\s+(?=[^\s,.;:)\]])`,
      { flags: "g" },
    );
    this.wordBefore = characters.pattern(String.raw`([^\W_]+)\s$`);
    this.wordAfter = characters.pattern(String.raw`[^\W_]+`, { flags: "y" });
  }

  /**
   * @returns [the text without its list markers, the markers]; each marker is
   *   {text: "a)", at: where the word after it starts in the new text, run: which
   *   run it belongs to, first: does it open its run?}
   */
  takeOut(text) {
    let out = "";
    const markers = [];
    let end = 0;
    const seen = new Set();
    for (const { m, run } of this.inRuns(text)) {
      out += text.slice(end, m.index);
      end = m.index + m[0].length;
      const here = this.characters.strip(m[0]);
      const last = markers.at(-1);
      if (last && last.at === out.length) {
        last.text += ` ${here}`; // "1) a) ..."
      } else {
        markers.push({ text: here, at: out.length, run, first: !seen.has(run) });
        seen.add(run);
      }
    }
    return [out + text.slice(end), markers];
  }

  inRuns(text) {
    const { lower } = this.characters;
    const lowerOf = lower.bind(this.characters);
    const runs = []; // {style, items: its markers so far}
    for (const m of text.matchAll(this.candidate)) {
      const before = this.wordBefore.exec(text.slice(0, m.index));
      this.wordAfter.lastIndex = m.index + m[0].length;
      const after = this.wordAfter.exec(text);
      if (before && LABELS.has(lowerOf(before[1]))) continue;
      if (after && MENTIONS.has(lowerOf(after[0]))) continue;
      const readings = this.readings(m);
      const run = runs.findLast(({ style, items }) =>
        readings.some((r) => r.style === style && r.n === items.length + this.start(style, items[0])),
      );
      if (run) {
        run.items.push(m);
        continue;
      }
      // A new run, from its first item, or from any at the very start.
      const first = readings.findLast(({ n }) => n === 0 || m.index === 0);
      if (first) runs.push({ style: first.style, items: [m] });
    }
    const kept = runs
      .flatMap(({ items }, run) =>
        items.length > 1 || items[0].index === 0 ? items.map((m) => ({ m, run })) : [],
      )
      .sort((a, b) => a.m.index - b.m.index);
    return kept.filter(({ m }) => m[1] || !closes(text, m, kept));
  }

  /** What the marker may stand for: {style, n: its position}. "i" can be a letter
   * or a Roman numeral; the numeral comes last and is tried first. */
  readings(m) {
    const [, bracket, word] = m;
    if (this.characters.allDigit(word)) {
      return [{ style: `${bracket}number`, n: this.characters.number(word) - 1 }];
    }
    const low = word.toLowerCase();
    const letterCase = low === word ? "small" : "capital";
    const out = [];
    if (word.length === 1) {
      out.push({ style: `${bracket}letter ${letterCase}`, n: low.charCodeAt(0) - 97 });
    }
    if (ROMAN.includes(low)) {
      out.push({ style: `${bracket}roman ${letterCase}`, n: ROMAN.indexOf(low) });
    }
    return out;
  }

  start(style, m) {
    return this.readings(m).find((r) => r.style === style).n;
  }
}

/** Does "a)" close a bracket, as in "(in case a) we leave"? It does if the
 * bracket open before it would otherwise never be closed. */
function closes(text, m, markers) {
  const skip = new Set();
  for (const { m: k } of markers) {
    skip.add(k.index + k[1].length + k[2].length);
    if (k[1]) skip.add(k.index);
  }
  const open = [];
  let inside;
  for (let i = 0; i < text.length; i++) {
    if (i === m.index) inside = open.at(-1);
    if (skip.has(i)) continue;
    if (text[i] === "(") open.push(i);
    else if (text[i] === ")") open.pop();
  }
  return inside !== undefined && open.includes(inside);
}
