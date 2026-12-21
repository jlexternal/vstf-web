// Turns a parsed text into cascaded (visual-syntactic) lines. Follows cascade.py
// of vstf, function by function, so that a later change there is easy to repeat.
//
// 1. Break each sentence before every phrase that is its own constituent
//    (prepositional phrases, relative and adverbial clauses, complements,
//    coordinated predicates), and break again where that phrase ends, so the
//    words after it return to a line of their own. A long subject is separated
//    from its predicate.
// 2. Tidy up: move punctuation to the right line, and join one-word lines to a
//    neighbour ("went" + "to the library").
// 3. Indent each line under the line that holds its head word: one step deeper
//    for a phrase that modifies or completes it, level with it for a coordinated
//    item ("and played ..."), and at the same level for words that resume a
//    phrase after an interruption. Clauses and items of a series stand level with
//    each other, even where the parser hangs one on the next ("The wind dropped; the
//    boats ...").
// 4. Cut lines that are still too long between two phrases. What completes a word
//    on the first line goes under it; anything else stays level.
// 5. Line up what the words themselves show to be parallel, also where the parser
//    hung it elsewhere: "of wind ..., and of rain", "not as a loss but as a gain",
//    the items of a list.
//
// Citations, short quotations and words like "rather than" are never divided (see
// units.js).
//
// List markers inside a sentence ("a)", "(ii)") are taken out before it is parsed
// and put back in front of their item (see markers.js). Items that follow a colon
// are parsed one by one and stand one step under the words that introduce them.

import { size } from "./characters.js";
import { AROUND, KINDS, mark } from "./cues.js";
import { Markers } from "./markers.js";
import { Words, link } from "./tokens.js";
import { CLOSING, Units, closing } from "./units.js";

const set = (words) => new Set(words.split(/\s+/));

// Relations that open a phrase of its own, indented under its head.
const INDENTING = set(
  "prep agent dative relcl acl advcl ccomp xcomp csubj appos parataxis pcomp",
);
// Relations that open a phrase level with its head (parallel structure).
const PARALLEL = set("conj");
const SUBJECTS = set("nsubj nsubjpass csubj csubjpass expl");
// Whole clauses, which keep their own line even after a one-word line.
const CLAUSES = set("advcl relcl csubj parataxis");
// Asides that a comma sets off from their noun ("Sleep, which ...").
const INTERRUPTING = set("relcl acl appos advcl");
// Where a too-long line may be split, when no structural break is left.
const SECONDARY = set(
  "dobj attr oprd acomp npadvmod advmod nsubj nsubjpass cc conj prep dative appos",
);
// What may complete a word on the line above, when a long line is cut.
const COMPLETING = set("dobj attr oprd acomp npadvmod advmod prep dative appos");
const VERBAL = set("VERB AUX");
const NOMINAL = set("NOUN PROPN PRON");
const ARTICLES = set("the a an");
const DETERMINERS = set("the a an his her its their");
const LIST_ITEMS = set("conj appos dep npadvmod dobj attr nsubj ROOT");
const OBJECTS = set("dobj attr oprd");
const FINITE = set("VBZ VBD VBP");
const LINKING = set("TO IN WRB WP"); // tags
const OPENERS = set("det poss nummod amod");
// Verbs whose neighbour clause is what was said or thought, not an equal one: "The
// plan failed, he said."
const REPORTING = set(
  "say tell think believe know write add note argue claim explain report suggest ask " +
    "reply answer insist announce admit agree guess suppose hope fear feel hear warn " +
    "promise shout whisper declare state recall conclude predict find show mean see " +
    "seem appear wonder",
);
// Their forms that the endings below do not explain.
const IRREGULAR = set(
  "said told thought knew known wrote written replied admitted admitting felt heard " +
    "found shown meant saw seen",
);
const ENDINGS = [["s", ""], ["ies", "y"], ["es", "e"], ["es", ""], ["ed", "e"], ["ed", ""], ["ing", "e"], ["ing", ""]];
// Verbs that spaCy takes as they stand, so that "found" is not a form of "find".
const UNINFLECTED = set("JJ VB VBP");
const PAUSES = new Set([":", ";", "–", "—", "--"]);
const JOINERS = set("and or but nor yet both either neither");
const HYPHENS = new Set(["-", "\u2010", "\u2011"]);
// Beginnings that are no word of their own: "re–extending" is one word, even with
// the longer dash that otherwise parts two.
const PREFIXES = set(
  "anti co de e ex inter mid mis multi non over post pre pro re semi sub un under",
);

const MIN_PHRASE_WORDS = 2; // a phrase shorter than this stays inline
const MIN_CONJ_WORDS = 3; // coordinated nouns like "salt and pepper" stay inline
const MIN_SUBJECT_WORDS = 4; // shorter subjects stay on the predicate's line
export const MAX_LINE_CHARS = 48; // longer lines are split again

// A line in the making is {toks, opener, under, beside}. `opener` is the word whose
// phrase the line opens, if any. The other two are set on the rest of a line that
// was cut for length: the word it goes under, or the word whose line it stays level
// with.
const segment = (toks, opener = null, place = {}) => ({
  toks,
  opener,
  under: null,
  beside: null,
  ...place,
});

export class Cascade {
  constructor(pipeline) {
    this.pipeline = pipeline;
    this.characters = pipeline.characters;
    this.markers = new Markers(this.characters);
    this.words = new Words(this.characters);
    this.units = new Units(this.characters, this.words);
  }

  /**
   * @returns the sentences of the text; a sentence is a list of lines, a line is
   *   {level, runs}, and a run is a stretch of words with the same cues: [its
   *   text, ...its cues]
   */
  read(text, width = MAX_LINE_CHARS) {
    const { doc, markers, listed, whole } = this.prepare(text);
    const linked = link(this.pipeline.parse(doc), this.words);
    const cues = mark(linked, this.characters);
    for (const [i, marker] of markers) linked.tokens[i].marker = marker;
    for (const [i, first] of whole) linked.tokens[i].unit = first;
    const out = [];
    for (const sentence of linked.sentences) {
      const { start, end } = sentence;
      const first = linked.tokens[start];
      const joins = listed.get(start);
      const item = linked.tokens[end]?.marker;
      if (joins && end - start === 1 && JOINERS.has(first.lower) && item) {
        // The parser left "and" on its own: keep it with its item.
        linked.tokens[end].marker = { ...item, text: `${first.text} ${item.text}` };
        listed.set(end, true);
        continue;
      }
      const lines = this.sentence(linked.tokens, sentence, cues, width);
      if (joins !== undefined) for (const line of lines) line.level++;
      if (joins && out.length) out.at(-1).push(...lines);
      else out.push(lines);
    }
    return out;
  }

  /** The text as words, without its list markers; not parsed yet.
   *
   * `markers` holds each marker by the word it stands before. `listed` holds the
   * first word of each item of a list that follows a colon, and whether the item
   * carries on the sentence before it. `whole` is explained in units.js. */
  prepare(text) {
    const [clean, found] = this.markers.takeOut(this.characters.split(text).join(" "));
    const doc = this.pipeline.read(clean);
    const at = new Map();
    let from = 0;
    doc.words.forEach((word, i) => {
      at.set(from, i);
      from += word.length + (doc.spaces[i] ? 1 : 0);
    });
    const markers = new Map();
    for (const m of found) if (at.has(m.at)) markers.set(at.get(m.at), m);
    const listed = new Map();
    const afterColon = new Set(); // runs that a colon introduced
    for (const [i, marker] of markers) {
      if (i === 0) continue;
      const before = doc.words[i - 1];
      if (before === "." || before === "!" || before === "?") {
        doc.starts[i] = 1;
        if (afterColon.has(marker.run)) listed.set(i, false);
      } else if ((marker.first && before === ":") || afterColon.has(marker.run)) {
        const start = JOINERS.has(this.words.get(before).lower) ? i - 1 : i;
        doc.starts[start] = 1;
        listed.set(start, true);
        afterColon.add(marker.run);
      }
    }
    this.units.forbidStarts(doc);
    return { doc, markers, listed, whole: this.units.whole(doc) };
  }

  sentence(doc, sentence, cues, width) {
    let segs = breakUp(doc, sentence);
    segs = fixPunctuation(segs);
    segs = moveJoiners(segs);
    segs = mergeLoneWords(segs);
    moveStarts(segs);
    alignItems(segs);
    segs = segs.flatMap((seg) => this.cutLong(seg, width));
    const levels = lineUp(segs, sentence);
    return segs.map((seg, k) => ({ level: levels[k], runs: findRuns(seg.toks, cues) }));
  }

  /** Cut a line that is too long, where one phrase ends and another starts.
   *
   * If there is no such place, the line may run over by a quarter before it is
   * cut inside a phrase. */
  cutLong(seg, width) {
    const { toks } = seg;
    const total = this.length(toks);
    if (total <= width || wordCount(toks) < 4) return [seg];
    const at = new Map(toks.map((t, i) => [t, i])); // each word's place in the line
    const before = [0]; // how many words there are before each place
    for (const t of toks) before.push(before.at(-1) + (t.counts ? 1 : 0));
    const words = before.at(-1);
    const names = toks.filter(inName).map((t) => [t.i, nameEnd(t)]);
    let best = null;
    let rough = null;
    for (let k = 1; k < toks.length; k++) {
      const next = toks[k];
      if (next.isPunct && !isOpening(next)) continue;
      if (insideWord(next) || next.unit !== null || isOpening(toks[k - 1])) continue;
      const first = toks.slice(0, k);
      if (before[k] < 2 || words - before[k] < 2 || isJoiner(lastWord(first))) continue;
      const distance = Math.abs(this.length(first) - total / 2);
      if (
        (rough === null || distance < rough.distance) &&
        (toks[k - 1].text === "," ||
          toks.some((t, i) => i >= k && SECONDARY.has(t.dep) && t.leftEdge === next.i))
      ) {
        rough = { distance, k };
      }
      // Words of the first part that depend on a word of the rest.
      const tops = first.filter((t) => at.get(t.head) >= k && !t.isPunct);
      if (names.some(([from, to]) => from <= next.i && next.i <= to)) continue;
      if (tops.some((t) => cutsPhrase(t, next, (w) => at.get(w) < k))) continue;
      const afterComma = [",", ";", ":", "—", "–"].includes(toks[k - 1].text);
      const lead = toks.find((t, i) => i >= k && !isOpening(t)) ?? next;
      const opener = phraseAt(lead, at, k);
      const followsSubject = tops.some((t) => SUBJECTS.has(t.dep));
      if (!(afterComma || opener || followsSubject || isJoiner(next))) continue;
      let score = distance * (afterComma ? 0.5 : 1);
      // rather not part a subject from its verb
      if (followsSubject && !(afterComma || opener)) score *= 2;
      if (best === null || score < best.score) best = { score, k, opener };
    }
    if (best === null) {
      if (rough === null || total <= width * 1.25) return [seg];
      best = { k: rough.k, opener: null };
    }
    const { k, opener } = best;
    // What completes a word on the first line goes under it ("It fed" + "more
    // than forty families ..."); anything else just carries the line on.
    const place = opener ? { under: opener.head } : { beside: toks[0] };
    return [
      ...this.cutLong({ ...seg, toks: toks.slice(0, k) }, width),
      ...this.cutLong(segment(toks.slice(k), null, place), width),
    ];
  }

  /** How long the line is on the page. */
  length(toks) {
    let text = "";
    for (const t of toks) {
      text += (t.marker ? `${t.marker.text} ` : "") + t.text + (t.space ? " " : "");
    }
    return size(this.characters.strip(text));
  }
}

/** How many words there are, without punctuation. */
function wordCount(toks) {
  let n = 0;
  for (const t of toks) if (t.counts) n++;
  return n;
}

/** The middle of "step by step" or "day after day". */
function isPair({ doc, i }) {
  return i > 0 && i < doc.length - 1 && doc[i - 1].lower === doc[i + 1].lower;
}

/** The "of" in "University of Oxford", but not in "the people of France": a name
 * has a proper noun on both sides. */
function inName(t) {
  if (t.dep !== "prep" || !t.children.some((c) => c.dep === "pobj" && isName(c))) return false;
  if (t.lower === "of" || t.lower === "for") return t.head.i === t.i - 1 && isName(t.head);
  return t.lower === "at" && namesCampus(t);
}

/** The "at" in "University of Texas at Austin". Go by the words, because the
 * parser often ties "at Austin" to the verb. */
function namesCampus({ doc, i }) {
  return (
    i >= 3 &&
    doc[i - 3].text === "University" &&
    doc[i - 2].lower === "of" &&
    isName(doc[i - 1]) &&
    i + 1 < doc.length &&
    isName(doc[i + 1])
  );
}

/** Is this the rest of a written word, as "n't" in "wasn't", "not" in "cannot"
 * or "extending" in "re-extending"? No line starts there. */
function insideWord(t) {
  if (isHyphen(t)) return true;
  const before = t.doc[t.i - 1];
  if (!before || before.space) return false;
  if (t.startsInWord) return before.endsInWord || isHyphen(before);
  return before.endsInWord && t.isEnding;
}

/** A hyphen with a word attached on both sides. A longer dash parts what is
 * around it, except after a beginning like "re". */
function isHyphen({ doc, i, text, space }) {
  if (!HYPHENS.has(text) && text !== "–") return false;
  const before = doc[i - 1];
  const after = doc[i + 1];
  if (!before || !after || space || before.space) return false;
  if (!before.endsInWord || !after.startsInWord) return false;
  return HYPHENS.has(text) || PREFIXES.has(before.lower);
}

/** Where the written word around this one starts. */
function wordStart(t) {
  while (insideWord(t)) t = t.doc[t.i - 1];
  return t.i;
}

/** Where the name around this "of" ends, with any "... and Prevention". */
function nameEnd(link) {
  let last = link.children.find((c) => c.dep === "pobj");
  for (;;) {
    const more = last.conjuncts.find((c) => c.i > last.i);
    if (!more || !isName(more)) return last.i;
    last = more;
  }
}

function isName(t) {
  return t.pos === "PROPN" && t.capital;
}

function opensPhrase(t) {
  if (t.dep === "prep" && (isPair(t) || inName(t))) return false;
  if (INDENTING.has(t.dep)) return t.phraseSize >= MIN_PHRASE_WORDS;
  if (PARALLEL.has(t.dep) && beforeNoun(t)) return false;
  if (PARALLEL.has(t.dep)) return VERBAL.has(t.pos) || t.phraseSize >= MIN_CONJ_WORDS;
  return false;
}

/** One of several adjectives with their noun still to come: "wet" in "of cold, wet,
 * and windy days". */
function beforeNoun(t) {
  let first = t;
  while (first.dep === "conj" && first.head !== first) first = first.head;
  return first.dep === "amod" && first.head.i > t.i;
}

/** A line as stretches of words that carry the same cues. */
function findRuns(toks, cues) {
  const parts = []; // [cues, text]
  const words = [];
  for (const t of toks) {
    const kinds = cues[t.i];
    if (t.marker) {
      // plain, unless it stands inside an aside
      words.push([kinds & (cues[t.i - 1] ?? 0) & AROUND, t.marker.text, " "]);
    }
    words.push([kinds, t.text, t.space ? " " : ""]);
  }
  let gap = ""; // a space belongs to a run only when both sides carry its cues
  for (const [kinds, text, space] of words) {
    const last = parts.at(-1);
    if (last && last[0] === kinds) last[1] += gap + text;
    else if (gap && last && !kinds) parts.push([kinds, gap + text]);
    else if (gap && last && !last[0]) {
      last[1] += gap;
      parts.push([kinds, text]);
    } else if (gap && last) parts.push([0, gap], [kinds, text]);
    else parts.push([kinds, text]);
    gap = space;
  }
  return parts
    .filter(([, text]) => text)
    .map(([kinds, text]) => [text, ...KINDS.filter((_, k) => kinds & (1 << k))]);
}

function breakUp(doc, { start, end, root }) {
  const sent = doc.slice(start, end);
  const breaks = new Map([[start, null]]); // first word of a line -> its opener

  const addBreak = (i, opener) => {
    if (i < start || i >= end) return;
    const known = breaks.get(i) ?? null;
    if (opener === null) {
      if (!breaks.has(i)) breaks.set(i, null);
    } else if (known === null || !known.isAncestor(opener)) {
      // Two phrases can start on one word; the line is the outer one's.
      breaks.set(i, opener);
    }
  };

  for (const child of root.lefts) {
    if (SUBJECTS.has(child.dep) && child.phraseSize >= MIN_SUBJECT_WORDS) {
      addBreak(child.rightEdge + 1, null);
    }
  }

  for (const t of sent) {
    if (t.dep === "prep" && isPair(t)) {
      // "Day after day," opens the sentence on a line of its own.
      if (t.i + 2 < end && doc[t.i + 2].text === ",") addBreak(t.i + 2, null);
      continue;
    }
    if (t.dep === "punct" || !opensPhrase(t)) continue;
    let left = t.leftEdge;
    if (t.dep === "pcomp" && t.tag === "VBG" && left === t.head.i + 1) {
      // "in mending the roof": a preposition stays with its phrase.
      addBreak(t.rightEdge + 1, null);
      continue;
    }
    if (PARALLEL.has(t.dep)) {
      // spaCy hangs "and" on the first conjunct; start the line with it.
      let j = left - 1;
      while (j > start && doc[j].isPunct) j--;
      if (j >= start && (doc[j].dep === "cc" || doc[j].dep === "preconj")) left = j;
    }
    addBreak(left, t);
    addBreak(t.rightEdge + 1, null);
  }

  for (const t of sent) {
    if (!inName(t)) continue; // a phrase may end inside a name it was misread into
    const last = nameEnd(t);
    for (let i = t.i; i <= last; i++) breaks.delete(i);
  }

  for (const t of sent) if (t.text === ":" && hasItems(t, end)) addBreak(t.i + 1, null);

  const orBreak = (i) => breaks.has(i) || breaks.set(i, null);
  for (const t of sent) {
    if (!t.marker || t.i === start) continue;
    const before = doc[t.i - 1];
    if (JOINERS.has(before.lower) && !t.marker.first) orBreak(before.i);
    else if (before.isPunct || !t.marker.first) orBreak(t.i);
    else if (
      (before.lower === "either" || before.lower === "both") &&
      before.i > start &&
      !VERBAL.has(doc[before.i - 1].pos) // "must either (1) cause"
    ) {
      orBreak(before.i);
    }
  }

  for (const i of [...breaks.keys()].sort((a, b) => a - b)) {
    if (i === start || !insideWord(doc[i])) continue;
    const opener = breaks.get(i);
    breaks.delete(i);
    const first = wordStart(doc[i]);
    const hyphen = isHyphen(doc[i]) || isHyphen(doc[i - 1]);
    if (opener === null || !hyphen || first < start) continue;
    // The phrase of "extending" starts with the "re" in front of it, unless that
    // part belongs to the line above ("state-of-the-art").
    const inPart = ({ head }) => first <= head.i && head.i < i;
    if (!inPart(opener) && !doc.slice(start, first).some(inPart)) addBreak(first, opener);
  }

  for (const i of [...breaks.keys()].sort((a, b) => a - b)) {
    const first = doc[i].unit;
    if (i === start || first === null) continue;
    const opener = breaks.get(i);
    breaks.delete(i);
    if (!CLOSING.has(doc[first].text)) {
      if (first > start && opener !== null) orBreak(first); // "rather" + "than in the field"
    } else if (i === first + 1) {
      addBreak(first, opener); // the bracket or quote goes with the phrase
    } else if (doc[i].isPunct && !isOpening(doc[i])) {
      let after = i;
      while (after < end && doc[after].unit === first) after++;
      addBreak(after, null);
    }
  }

  const cuts = [...breaks.keys()].sort((a, b) => a - b);
  return cuts
    .map((a, k) => segment(doc.slice(a, cuts[k + 1] ?? end), breaks.get(a)))
    .filter((seg) => seg.toks.length);
}

/** Do items with semicolons between them follow this colon? */
function hasItems({ doc, i }, end) {
  for (let k = i + 1; k < end; k++) {
    if (doc[k].text === ":" || doc[k].text === ";") return doc[k].text === ";";
  }
  return false;
}

/** Brackets and opening quotes; a straight quote opens when it is attached to the
 * word after it and not to the word before. */
function isOpening(t) {
  if (!t.isLeft) return false;
  if (!t.isRight) return true;
  return (t.i === 0 || t.doc[t.i - 1].space) && !t.space;
}

/** Closing punctuation goes up a line; opening brackets and quotes go down. */
function fixPunctuation(segs) {
  const out = [];
  for (const seg of segs) {
    let toks = [...seg.toks];
    if (out.length) {
      const above = out.at(-1).toks;
      while (toks.length && toks[0].isPunct && !isOpening(toks[0])) above.push(toks.shift());
      while (above.length > 1 && isOpening(above.at(-1))) toks.unshift(above.pop());
    }
    if (!toks.length) continue;
    let { opener } = seg;
    if (out.length && !wordCount(out.at(-1).toks)) {
      // Only a bracket or quote so far: it starts this line instead.
      const stranded = out.pop();
      toks = [...stranded.toks, ...toks];
      opener ??= stranded.opener;
    }
    out.push(segment(toks, opener));
  }
  return out;
}

/** "but" or "not" at the end of a line belongs with what follows it. */
function moveJoiners(segs) {
  for (let k = 0; k + 1 < segs.length; k++) {
    const { toks } = segs[k];
    const last = lastWord(toks);
    if (isJoiner(last) || (last.dep === "neg" && !insideWord(last))) {
      segs[k + 1].toks.unshift(...toks.splice(toks.indexOf(last)));
    }
  }
  return segs.filter((seg) => seg.toks.length);
}

/** A word or two after a colon, semicolon or dash, set off by a comma, open what
 * follows: "in three steps:" + "first, warming the milk". */
function moveStarts(segs) {
  for (let s = 0; s + 1 < segs.length; s++) {
    const { toks } = segs[s];
    const after = segs[s + 1].toks;
    if (toks.at(-1).text !== "," || after[0].marker) continue;
    let at = toks.length - 2;
    while (at > 0 && !PAUSES.has(toks[at].text)) at--;
    if (at < 1 || wordCount(toks.slice(0, at)) < 2) continue;
    const count = wordCount(toks.slice(at));
    if (count < 1 || count > 2 || toks.slice(at + 1).some((t) => t.marker)) continue;
    after.unshift(...toks.splice(at + 1));
  }
}

/** The list marker this line starts with, also after "and". */
function opensItem({ toks }) {
  return (toks.length > 1 && JOINERS.has(toks[0].lower) ? toks[1] : toks[0]).marker;
}

/** The items of a list stand level with its first one. */
function alignItems(segs) {
  const firsts = new Map();
  for (const seg of segs) {
    const item = opensItem(seg);
    if (item && firsts.has(item.run)) seg.beside = firsts.get(item.run);
    for (const t of seg.toks) {
      if (t.marker && !firsts.has(t.marker.run)) firsts.set(t.marker.run, t);
    }
  }
}

/** The highest word of the line: the first whose head lies outside it. */
function mainWord(toks) {
  const inside = new Set(toks);
  return toks.find((t) => (t.head === t || !inside.has(t.head)) && !t.isPunct) ?? toks[0];
}

const owner = (seg) => seg.opener ?? mainWord(seg.toks);

/** A clause with its own subject or joining word, unlike "to attain". */
function isClause(t) {
  return CLAUSES.has(t.dep) && t.children.some((c) => SUBJECTS.has(c.dep) || c.dep === "mark");
}

/** Does this verb follow a phrase inside its subject, on a line below the
 * subject's own? Joined to that phrase, it would pull the subject out of line. */
function returnsToSubject(verb, above) {
  return (
    VERBAL.has(verb.pos) &&
    above.opener !== null &&
    verb.children.some(
      (c) => SUBJECTS.has(c.dep) && c.i < above.toks[0].i && c.isAncestor(above.opener),
    )
  );
}

/** A one-word line joins the next line when that line depends on it ("went" + "to
 * the library") or it is the subject; otherwise it joins the line before ("who had
 * finished their homework" + "early"). A verb followed by a whole clause joins its
 * subject instead ("Nobody in the room" + "objected"), or stays alone. So does a
 * noun that a comma separates from its aside. */
function mergeLoneWords(segs) {
  for (;;) {
    const out = mergeOnce(segs);
    if (out.length === segs.length) return out;
    segs = out;
  }
}

function mergeOnce(segs) {
  const out = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const next = segs[i + 1];
    // An item keeps its own line, however short.
    const item = opensItem(seg) || (next && opensItem(next));
    if (!item && next && isPairWord(seg)) {
      out.push(segment([...seg.toks, ...next.toks]));
      i++;
      continue;
    }
    if (item || wordCount(seg.toks) !== 1) {
      out.push(seg);
      continue;
    }
    const word = mainWord(seg.toks);
    const above = out.at(-1);
    const nextOwner = next && owner(next);
    const leads = next && nextOwner.head === word;
    if (leads && VERBAL.has(word.pos) && isClause(nextOwner)) {
      const subject = above && owner(above);
      const last = above?.toks.at(-1);
      if (
        subject &&
        subject.head === word &&
        SUBJECTS.has(subject.dep) &&
        last.i === seg.toks[0].i - 1 &&
        !last.isPunct
      ) {
        above.toks.push(...seg.toks);
      } else {
        out.push(seg);
      }
    } else if (
      leads &&
      seg.toks.at(-1).text === "," &&
      NOMINAL.has(word.pos) &&
      INTERRUPTING.has(nextOwner.dep)
    ) {
      // "Sleep," + "which scientists once thought was passive,"
      if (above && seg.opener === null && !above.toks.at(-1).isPunct) above.toks.push(...seg.toks);
      else out.push(seg);
    } else if (next && (leads || SUBJECTS.has(word.dep) || !above)) {
      out.push(segment([...seg.toks, ...next.toks], seg.opener));
      i++;
    } else if (above && !returnsToSubject(word, above) && seg.opener === null) {
      above.toks.push(...seg.toks);
    } else {
      out.push(seg); // also "The old house" + "at the end of the street" + "collapsed."
    }
  }
  return out;
}

/** Only "rather than" or the like: it goes with what follows it. */
function isPairWord({ toks: [first, ...rest] }) {
  return (
    rest.length > 0 &&
    rest.every((t) => t.unit === first.i) &&
    ["rather", "as", "but", "not"].includes(first.lower)
  );
}

function findLevels(segs, root) {
  const lineOf = new Map();
  segs.forEach((seg, k) => seg.toks.forEach((t) => lineOf.set(t, k)));
  const known = new Map();

  const level = (k) => {
    if (!known.has(k)) {
      known.set(k, 0); // guards against cycles from parser oddities
      known.set(k, find(segs[k], k));
    }
    return known.get(k);
  };
  const find = (seg, k) => {
    if (seg.under) return level(lineOf.get(seg.under)) + 1;
    if (seg.beside) return level(lineOf.get(seg.beside));
    let word = owner(seg);
    // It starts with "rather" of "rather than in fact".
    while (word.head !== word && lineOf.get(word.head) === k) word = word.head;
    const headLine = lineOf.get(word.head);
    if (word === root || headLine === undefined || headLine === k) return 0;
    // Also when the line resumes its phrase after an interruption: "because Maria
    // (who had read it)" + "found 14 errors".
    const deeper =
      (INDENTING.has(word.dep) &&
        opensPhrase(word) &&
        !isEqual(word) &&
        !isClosedOff(word) &&
        !repeats(segs[headLine].toks, seg.toks)) ||
      isLateObject(word, seg, headLine, k);
    return level(headLine) + (deeper ? 1 : 0);
  };
  return segs.map((_, k) => level(k));
}

/** A clause that a colon or semicolon parts from its head after it: "I like it, but
 * one thing is missing: the chart has no units". A comma is different: "The plan
 * had failed, he told reporters". */
function isClosedOff({ doc, dep, i, head }) {
  if (dep !== "ccomp" || i > head.i) return false;
  const last = doc[head.lefts.findLast((c) => c.dep === "ccomp").rightEdge];
  return [last, doc[last.i + 1]].some((t) => t.text === ":" || t.text === ";");
}

/** An object on a line of its own, after an aside: "found" + "in the old mill" + "a
 * kind of home". */
function isLateObject(word, { toks }, headLine, k) {
  return (
    OBJECTS.has(word.dep) &&
    headLine < k &&
    !PAUSES.has(word.doc[toks[0].i - 1].text) &&
    !toks.some((t) => VERBAL.has(t.pos) && !word.isAncestor(t))
  );
}

/** The level of each line, after putting parallel lines level. */
function lineUp(segs, { root, end }) {
  let levels = findLevels(segs, root);
  for (const find of [findListed, findTwin]) {
    for (let k = 1; k < segs.length; k++) {
      if (segs[k].under || segs[k].beside) continue;
      const found = find(segs, levels, k, end);
      if (!found) continue;
      const [where, deeper] = found;
      if (levels[k] === levels[where] + deeper) continue;
      segs[k][deeper ? "under" : "beside"] = segs[where].toks[0];
      levels = findLevels(segs, root);
    }
  }
  return levels;
}

/** How a line starts: its joiner, whether "not" follows, and the next two words:
 * "and not in which" gives "and", true, "in", "which". */
function startWords({ toks }) {
  let words = toks.filter((t) => !t.isPunct);
  let joiner = "";
  let negated = false;
  const lead = words[0]?.lower;
  if (
    ["and", "or", "but", "nor"].includes(lead) ||
    ((lead === "rather" || lead === "as") &&
      words[Math.min(1, words.length - 1)].unit === words[0].i)
  ) {
    joiner = lead;
    words = words.slice(1);
    while (words.length && words[0].unit !== null) words = words.slice(1);
  }
  if (words[0]?.lower === "not") {
    negated = true;
    words = words.slice(1);
    while (["only", "merely", "just", "simply"].includes(words[0]?.lower)) words = words.slice(1);
  }
  return { joiner, negated, first: words[0]?.lower ?? "", second: words[1]?.lower ?? "" };
}

/** The lines above line k that it could be level with, the nearest first: those with
 * nothing further left in between. */
function inView(levels, k) {
  const out = [];
  let low = Infinity;
  for (let p = k - 1; p >= 0; p--) {
    if (levels[p] > low) continue;
    out.push(p);
    low = levels[p];
  }
  return out;
}

/** The line that this one is parallel to, going by how both start: "and of rain" to
 * "of wind", "but as a gain" to "not as a loss". */
function findTwin(segs, levels, k) {
  const { toks } = segs[k];
  const { joiner, first, second } = startWords(segs[k]);
  const word = toks.find((t) => t.lower === first);
  if (!joiner || !word) return null;
  const view = inView(levels, k);
  const starts = new Map(view.map((p) => [p, startWords(segs[p])]));
  if (joiner === "but") {
    const nots = view.filter((p) => starts.get(p).negated);
    const same = nots.find((p) => starts.get(p).first === first);
    if (same !== undefined) return [same, 0];
    if (nots.length && !owner(segs[k]).children.some((c) => SUBJECTS.has(c.dep))) {
      return [nots[0], 0];
    }
  }
  if (toks[1].isPunct) return null; // "and, by extension,"
  if (joiner === "and" && !VERBAL.has(owner(segs[k]).pos)) {
    for (const p of view) {
      if (starts.get(p).first === "between") return [p, 0]; // "between the old" + "and the new"
      if (segs[p].toks.some((t) => t.lower === "and")) break;
    }
  }
  if (word.tag === "VB" && FINITE.has(word.head.tag)) {
    // "to take the risk," + "and follow it": not level with a finite verb.
    const to = view.find((p) => starts.get(p).first === "to");
    return to === undefined ? null : [to, 0];
  }
  if (word.pos !== "ADP" && word.pos !== "SCONJ" && !LINKING.has(word.tag)) return null;
  let same = view.filter((p) => starts.get(p).first === first);
  if (["which", "whom", "whose", "what", "how"].includes(second)) {
    const closer = same.filter((p) => starts.get(p).second === second);
    if (closer.length) same = closer;
  }
  if (!same.length || same.some((p) => levels[p] === levels[k])) return null;
  // A comma before "and" reaches back further: "of songs about ships of war, and of
  // rain".
  return [segs[k - 1].toks.at(-1).isPunct ? same.at(-1) : same[0], 0];
}

/** Does a bracket open in the middle of this line, and not close? */
function leavesOpen({ toks }) {
  const at = toks.findLastIndex((t) => t.text === "(" || t.text === "[");
  return at > 0 && !toks.slice(at).some((t) => t.text === ")" || t.text === "]");
}

/** Could this line be an item of a list of things? */
function isItem(seg) {
  const { pos, dep } = owner(seg);
  const opening = seg.toks[0].text;
  const thing = pos === "NOUN" || pos === "PROPN" || opening === "‘" || opening === "“";
  return thing && LIST_ITEMS.has(dep);
}

/** The list this line is in: the first item, or the line that announces it.
 *
 * Items after a colon that have semicolons between them go under the line with the
 * colon. Others, each ending in a comma, stay level with the first. */
function findListed(segs, levels, k, end) {
  if (!isItem(segs[k])) return null;
  const last = (p) => segs[p].toks.at(-1);
  if (last(k - 1).text === ":" || last(k - 1).text === ";") {
    for (let p = k - 1; p >= 0; p--) {
      if (last(p).text === ":") return hasItems(last(p), end) ? [p, 1] : null;
    }
    return null;
  }
  // "the old mill," + "the bridge" + "of stone," + "the ferry"
  const { joiner, first: word } = startWords(segs[k]);
  const { tag } = segs[k].toks[0];
  if (
    DETERMINERS.has(word) &&
    (tag === "DT" || tag === "PRP$" || joiner === "and" || joiner === "or")
  ) {
    const alike = [];
    for (let p = 1; p < segs.length; p++) {
      if (![",", "–", "—"].includes(last(p - 1).text)) continue;
      if (startWords(segs[p]).first === word && isItem(segs[p])) alike.push(p);
    }
    if (alike.length >= 3) return alike.indexOf(k) > 0 ? [alike[0], 0] : null;
  }
  // A run of lines that each hold one item, with "and" before the last.
  let from = k;
  while (from > 0 && last(from - 1).text === ",") {
    if (leavesOpen(segs[from - 1])) return null; // "bread (e.g.," + "a loaf of rye)"
    from--;
    if (!isItem(segs[from])) break;
  }
  // "It has rounded corners," + "low walls,"
  if (from < k && VERBAL.has(owner(segs[from]).pos)) from++;
  let to = k;
  while (to + 1 < segs.length && last(to).text === "," && isItem(segs[to + 1])) to++;
  const joins = (p) => startWords(segs[p]).joiner !== "";
  let joined = false;
  for (let p = from + 1; p <= to; p++) {
    if (!joins(p)) continue;
    if (p < k && !joiner) return null; // "by Ann Reed," + "and Tom Hale," + "the mayor"
    joined = true;
  }
  const items = to - from + 1;
  if (from === k || items < 3 || !(joined || items > 4)) return null;
  return [from, 0];
}

/** Does this phrase stand beside its head rather than under it?
 *
 * The parser hangs every clause or item of a series on another one, even when only
 * punctuation joins them: "The wind dropped; the boats came home." Those are
 * level with each other. */
function isEqual(t) {
  const { head } = t;
  if (t.dep === "prep" && (head.lower === "from" || head.lower === "to")) {
    // "from York to Leeds to Hull"
    return head.dep === "prep" && ["to", "into", "through", "until"].includes(t.lower);
  }
  const between = markBetween(t);
  if (t.dep === "ccomp" || t.dep === "parataxis") {
    const children = t.children;
    if (
      !VERBAL.has(head.pos) ||
      !children.some((c) => SUBJECTS.has(c.dep)) ||
      children.some((c) => c.dep === "mark") ||
      isReporting(head) ||
      isQuoted(t)
    ) {
      return false;
    }
    return [";", ":", "—", "–", "--"].includes(between) || (between === "," && t.i < head.i);
  }
  if (t.dep === "appos") {
    if (between === ";") return true;
    // "any boat, any sail, any rope", unlike "Paris, the capital"
    const first = t.doc[t.leftEdge];
    const other = head.lefts.find((c) => OPENERS.has(c.dep));
    return (
      other !== undefined &&
      OPENERS.has(first.dep) &&
      first.lower === other.lower &&
      !ARTICLES.has(first.lower)
    );
  }
  return false;
}

/** Is the base form of this verb in REPORTING? This gives the same answer as the
 * lemmatizer of spaCy, whose tables are not in the model file. */
export function isReporting({ lower, pos, tag }) {
  if (pos === "AUX" || UNINFLECTED.has(tag)) return REPORTING.has(lower);
  if (lower === "seed" || lower === "guess") return false; // spaCy: to seed, to gues
  return (
    REPORTING.has(lower) ||
    IRREGULAR.has(lower) ||
    ENDINGS.some(([a, b]) => lower.endsWith(a) && REPORTING.has(lower.slice(0, -a.length) + b))
  );
}

/** Do both lines open alike: "not tall enough," + "not heavy"? */
function repeats(above, line) {
  const a = above[0];
  const b = line[0];
  return a.lower === b.lower && a.dep === "neg" && b.dep === "neg" && above.at(-1).isPunct;
}

/** The punctuation between a phrase and the side its head is on. */
function markBetween(t) {
  const { doc } = t;
  if (t.i < t.head.i) {
    const near = (i) => doc[Math.min(i, doc.length - 1)];
    const edge = doc[t.rightEdge];
    const after = edge.isPunct ? edge : near(edge.i + 1);
    const end = after.text === "(" ? closing(doc.map((w) => w.text), after.i) : null;
    return (end === null ? after : near(end + 1)).text; // "... (often); it is"
  }
  return t.leftEdge > 0 ? doc[t.leftEdge - 1].text : "";
}

function isQuoted({ doc, leftEdge: i }) {
  return doc[i].isQuote || (i > 0 && doc[i - 1].isQuote);
}

/** Would this word be parted from the one it belongs to ("the" + "oldest
 * houses"), if the line is cut before `next`? A subject, or an opening set off by a
 * comma, may be. */
function cutsPhrase(t, next, isBefore) {
  if (SUBJECTS.has(t.dep)) return t.rightEdge >= next.i; // the subject isn't finished yet
  const comma = t.doc[t.rightEdge + 1];
  const setOff = comma !== undefined && isBefore(comma) && comma.text === ",";
  return !(setOff && VERBAL.has(t.head.pos));
}

/** The phrase that starts at `t`, at place k of a line, and completes a word before
 * it. `at` gives the place of each word in the line. */
function phraseAt(t, at, k) {
  let top = t;
  while (top.head !== top && at.get(top.head) >= k) top = top.head;
  const start = top.leftEdge;
  const starts = start === t.i || (start === t.i - 1 && !(at.get(t.doc[start]) < k));
  const completes =
    at.get(top.head) < k &&
    starts &&
    COMPLETING.has(top.dep) &&
    (top.phraseSize >= 2 || top.dep === "dobj" || top.dep === "attr");
  return completes ? top : null;
}

function lastWord(toks) {
  return toks.findLast((t) => !t.isPunct) ?? toks.at(-1);
}

function isJoiner(t) {
  return JOINERS.has(t.lower) && (t.dep === "cc" || t.dep === "preconj");
}
