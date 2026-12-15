// Marks the few words that change how a sentence reads, so the page can colour
// them: connectors, negations, names, numbers and dates, short quotations, and
// asides in brackets. Follows cues.py of vstf.
//
// A word can carry several marks (a name inside an aside), because the reader
// turns each kind on or off separately. The marks of a word are the bits of one
// number, in the order of KINDS.

// In drawing order: when several apply, the page lets the later one win.
export const KINDS = ["number", "name", "connector", "quote", "aside", "negation"];
const [NUMBER, NAME, CONNECTOR, QUOTE, ASIDE, NEGATION] = KINDS.map((_, k) => 1 << k);
export const AROUND = ASIDE | QUOTE; // the kinds that cover whole stretches

const set = (words) => new Set(words.split(/\s+/));
const NEGATIONS = set("no not n't n’t never none nobody nothing nowhere neither nor without");
// Adverbs that join a sentence to the one before it.
const LINKING_ADVERBS = set(
  "however therefore thus hence consequently accordingly moreover furthermore " +
    "additionally nevertheless nonetheless otherwise instead meanwhile conversely " +
    "similarly likewise",
);
// Joining words that say little about how the parts relate.
const PLAIN_JOINERS = set("that to for how why both either");
const CALENDAR = set(
  "january february march april may june july august september october november " +
    "december monday tuesday wednesday thursday friday saturday sunday",
);
const QUOTE_PAIRS = new Map([["“", "”"], ['"', '"'], ["«", "»"]]);
const BRACKET_PAIRS = new Map([["(", ")"], ["[", "]"]]);
const MAX_QUOTE_WORDS = 8;
const MAX_ASIDE_WORDS = 60; // longer than this, a bracket was probably never closed
const CLAUSE_HEADS = new Set(["VERB", "AUX"]);

/** @returns for each word the kinds of cue it carries, as bits */
export function mark({ tokens, sentences }, characters) {
  const found = new Uint8Array(tokens.length);
  for (const { start, end, root } of sentences) {
    const sent = tokens.slice(start, end);
    const shouting = characters.isUpper(sent.map((t) => t.text).join(" "));
    for (const t of sent) {
      const kind = wordKind(t, root, characters);
      if (!(kind === NAME && shouting)) found[t.i] |= kind;
    }
  }

  for (const t of tokens) {
    // marks shared with the word beside them
    const before = found[t.i - 1] ?? 0;
    const after = found[t.i + 1] ?? 0;
    const joined = !t.space;
    if (after & NEGATION && joined && t.isAlpha) {
      found[t.i] |= NEGATION; // "didn't" and "cannot" are one word on the page
    } else if ((t.isCurrency && joined && after & NUMBER) || (t.text === "%" && before & NUMBER)) {
      found[t.i] |= NUMBER;
    } else if (t.tag === "POS" && before & NAME) {
      found[t.i] |= NAME;
    }
  }

  for (const [pairs, kind, limit] of [
    [BRACKET_PAIRS, ASIDE, MAX_ASIDE_WORDS],
    [QUOTE_PAIRS, QUOTE, MAX_QUOTE_WORDS],
  ]) {
    for (const [a, b] of findPairs(tokens, pairs)) {
      let inside = 0;
      for (let i = a + 1; i < b; i++) if (!tokens[i].isPunct) inside++;
      if (inside >= 1 && inside <= limit) for (let i = a; i <= b; i++) found[i] |= kind;
    }
  }
  return found;
}

function wordKind(t, root, characters) {
  const word = t.lower;
  if (t.dep === "neg" || NEGATIONS.has(word)) return NEGATION;
  if (isConnector(t, root)) return CONNECTOR;
  const proper = t.pos === "PROPN";
  if (t.hasDigit) {
    // "COVID-19" is a name; "14", "10th" and "2019" are numbers.
    const letters = [...word].some((c) => characters.in("alpha", c.codePointAt(0)));
    return proper && letters ? NAME : NUMBER;
  }
  if (proper && CALENDAR.has(word)) return NUMBER;
  if (proper && t.capital) return NAME;
  return 0;
}

function isConnector(t, root) {
  const word = t.lower;
  if (PLAIN_JOINERS.has(word)) return false;
  if (LINKING_ADVERBS.has(word)) return t.pos === "ADV" || t.pos === "SCONJ";
  if (t.dep === "cc" || t.pos === "CCONJ") {
    // "and" and "or" count when they join clauses, not "salt and pepper".
    return !["and", "or", "&"].includes(word) || CLAUSE_HEADS.has(t.head.pos);
  }
  if (t.dep === "mark") return true;
  // "When the rain stopped, ..." but not the question "When did it stop?"
  return t.pos === "SCONJ" && t.dep === "advmod" && t.head !== root;
}

/** Matched pairs, nested ones included, as [opening, closing]. */
function findPairs(tokens, pairs) {
  const out = [];
  const open = [];
  for (const t of tokens) {
    // A straight quote looks the same at both ends; spacing tells them apart.
    const last = tokens[t.i - 1];
    const startsWord = !t.space && (!last || last.space || last.isLeft);
    const other = pairs.get(t.text);
    if (other !== undefined && (other !== t.text || startsWord)) {
      open.push(t.i);
    } else if (open.length && t.text[0] === pairs.get(tokens[open.at(-1)].text)) {
      out.push([open.pop(), t.i]);
    }
  }
  return out;
}
