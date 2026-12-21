// Splits a transcript into turns: who speaks, when, and what they say. Follows
// transcript.py of vstf.
//
// The labels come out of the text, so the parser reads "I think it works" and not
// "JUN: I think it works". These forms are read:
//
//     Ana Silva: I think it works.          [00:12] Ana: I think it works.
//     Ana Silva (0:12): I think it works.   >> ANA: I think it works.
//
//     Ana Silva  0:12                       Ana Silva
//     I think it works.                     (00:00:12)
//                                           I think it works.
//
// and subtitle files (WebVTT and SRT), whose short cues are joined up again.

import { size, splitLines } from "./characters.js";

const TIME = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?`;
const STAMP = String.raw`[\[(]?${TIME}(?:\s*[\-–—]\s*${TIME})?[\])]?`;
const NAME =
  String.raw`[^\W_][\w.'’&\/\-]*(?:\s+[\w.'’&\/#\-]+){0,4}` +
  String.raw`(?:\s*[\[(][^\[\]()\d][^\[\]()]*[\])])?`;
const PARTICLES = new Set(
  "de da del della den der di du el la le of ten the van von y bin al".split(" "),
);
// Words that end in a colon at the start of a line without naming a speaker.
const NOT_NAMES = new Set([
  "agenda", "also", "attendees", "caution", "conclusion", "date", "duration", "edit",
  "editor's note", "example", "fact", "figure", "from", "hint", "host(s)", "however",
  "important", "key", "links", "location", "note", "notes", "participants", "present",
  "ps", "p.s", "recorded", "source", "sources", "subject", "summary", "table", "time",
  "tip", "title", "to", "topic", "topics", "update", "warning",
]);
const INTRODUCTION = 5; // paragraphs that may stand before the first speaker
const UNNAMED = "New speaker"; // ">>" in subtitles marks a change, not a name

export class Transcripts {
  constructor(characters) {
    this.characters = characters;
    const p = (source, options) => characters.pattern(source, options);
    this.time = p(TIME);
    this.cue = p(String.raw`^(${TIME})\s*-->\s*${TIME}`);
    this.voice = p(String.raw`^<v(?:\.[\w.]+)?\s+([^>]+)>\s*(.*)$`);
    this.tag = p(String.raw`<\/?[a-z][^>]*>|<\d[\d:.]*>`, { flags: "g" });
    this.onlyStamp = p(`^${STAMP}$`);
    this.leadingStamp = p(String.raw`^(${STAMP})\s+(.*)$`);
    this.label = p(String.raw`^(${NAME})\s*(${STAMP})?\s*:(?:\s+(.*))?$`);
    this.nameAndStamp = p(String.raw`^(${NAME})[\s,·\|–—\-]+(${STAMP})$`);
    this.generic = p(String.raw`^(?:speaker|voice|caller|guest|participant)\s*#?\w{1,2}$`, {
      anyCase: true,
    });
    this.wholeName = p(String.raw`^${NAME}(?![^])`);
    this.bullet = p(String.raw`^[\-•*]\s+(?=\S)`);
    this.bulletOrArrows = p(String.raw`^(?:[\-•*]|>>)\s+(?=\S)`);
    this.initials = p(String.raw`(?<!\w)(?:Jr|Sr|[A-Z])\.$`);
    this.bracketed = p(String.raw`[\[(].*$`);
  }

  /** Every turn in order, as {speaker, time, text}. Text before the first label
   * has no speaker. */
  split(text) {
    const { strip } = this.characters;
    const trim = strip.bind(this.characters);
    const lines = splitLines(text).map(trim);
    const captions = lines.some((ln) => this.cue.test(ln));
    const names = this.names(lines);
    const inner = this.innerPattern(names);
    const turns = [];
    let buffer = [];
    let speaker = "";
    let time = "";

    const close = () => {
      const said = trim(buffer.join("\n"));
      if (said) turns.push({ speaker, time, text: said });
      buffer = [];
    };
    const start = (name, at = "") => {
      if (captions && name === speaker && name !== UNNAMED) return; // each cue repeats the name
      close();
      speaker = name;
      time = at;
    };

    let cueTime = "";
    let fresh = false; // a label has just been read, with no words after it yet
    for (let k = 0; k < lines.length; k++) {
      let line = lines[k];
      if (captions) {
        const cue = this.cue.exec(line);
        if (cue) {
          cueTime = this.clock(cue[1]);
          if (!buffer.length && !time) time = cueTime;
          continue;
        }
        if (line === "WEBVTT" || /^(?:WEBVTT |NOTE|Kind:)/.test(line)) continue;
        if (this.characters.allDigit(line) && this.cue.test(following(lines, k))) continue;
        if (!line) continue; // a cue ends, but the sentence may go on
        const voice = this.voice.exec(line);
        if (voice) {
          start(trim(voice[1]), cueTime);
          line = voice[2];
        }
        line = trim(line.replace(this.tag, ""));
      }
      if (!line) {
        if (!fresh) buffer.push("");
        continue;
      }
      let bare = line.replace(this.bullet, "");
      if (bare.startsWith(">>")) {
        bare = bare.replace(/^[> ]+/, "");
        if (!this.labelled(bare, names)) {
          start(UNNAMED, cueTime);
          line = bare;
        }
      }
      if (this.onlyStamp.test(bare)) {
        if ((fresh || !buffer.length) && !time) time = this.clock(bare);
        continue;
      }
      let at = "";
      const stamped = this.leadingStamp.exec(bare);
      if (stamped) {
        at = this.clock(stamped[1]);
        const rest = stamped[2];
        if (this.labelled(rest, names)) {
          bare = rest;
        } else {
          // A time inside a turn opens a paragraph of the same speaker.
          if (!captions && !buffer.at(-1)) {
            if (fresh) {
              time ||= at;
            } else {
              close();
              time = at;
            }
          }
          line = bare = rest;
        }
      }
      const found = this.labelled(bare, names);
      if (found) {
        const [name, stamp, said] = found;
        start(name, stamp || at || cueTime);
        fresh = !said;
        line = said;
      } else if (fresh && line) {
        fresh = false;
      }
      for (const [part, name] of inner(line)) {
        if (name) start(name, cueTime);
        if (part) {
          buffer.push(part);
          fresh = false;
        }
      }
    }
    close();
    return turns;
  }

  /** Is this text a transcript? Only when it is plain: subtitles, lines with
   * nothing but a time, or at least two speakers who each speak twice and who say
   * most of the text. A glossary ("Term: meaning") repeats nobody.
   *
   * An article or a chapter may quote such a talk. What follows the quotation has
   * no label of its own, so after a longer beginning without speakers each turn
   * counts only for its first paragraphs. */
  is(text) {
    const lines = splitLines(text).map((ln) => this.characters.strip(ln));
    if (lines.some((ln) => this.cue.test(ln))) return true;
    if (lines.filter((ln) => this.onlyStamp.test(ln)).length >= 5) return true;
    const turns = this.split(text);
    const count = new Map();
    for (const { speaker } of turns) if (speaker && speaker !== UNNAMED) add(count, speaker);
    if ([...count.values()].filter((n) => n >= 2).length < 2) return false;
    const paragraphs = turns.map((t) => t.text.split(/\n{2,}/).filter(Boolean));
    const first = turns.findIndex((t) => t.speaker);
    const before = paragraphs.slice(0, first).flat().length;
    const most = before > INTRODUCTION ? INTRODUCTION : Infinity;
    let said = 0;
    let total = 0;
    turns.forEach(({ speaker }, k) => paragraphs[k].forEach((words, j) => {
      total += size(words);
      if (speaker && j < most) said += size(words);
    }));
    return said > total / 2;
  }

  /** The labels used in this text, judged over the whole of it. */
  names(lines) {
    const labelled = new Map();
    const sure = new Set();
    const alone = new Map();
    lines.forEach((raw, k) => {
      let line = raw.replace(this.bulletOrArrows, "");
      const stamped = this.leadingStamp.exec(line);
      if (stamped) line = stamped[2];
      let m;
      if ((m = this.nameAndStamp.exec(line))) {
        if (this.nameLike(m[1])) sure.add(m[1]);
      } else if ((m = this.label.exec(line))) {
        const name = m[1];
        if (NOT_NAMES.has(this.characters.lower(name)) || this.characters.allDigit(name)) return;
        add(labelled, name);
        const short = this.characters.split(name).length <= 4;
        if (this.nameLike(name) && (stamped || m[2] || short)) sure.add(name);
      } else if (this.nameLike(line) && k + 1 < lines.length) {
        add(alone, line);
        if (this.onlyStamp.test(following(lines, k))) sure.add(line);
      }
    });
    // A lower-case label ("jun: hi") or a bare name needs to come back.
    for (const [n, c] of labelled) {
      if (c >= 2 && this.characters.split(n).length <= 2) sure.add(n);
    }
    for (const [n, c] of alone) if (c >= 2) sure.add(n);
    return sure;
  }

  /** Capitalised words, as in "Ana de la Cruz", "DR. LEE (CEO)" or "Q". */
  nameLike(text) {
    const c = this.characters;
    if (!this.wholeName.test(text)) return false;
    const low = c.lower(text);
    if (NOT_NAMES.has(low)) return false;
    if (this.generic.test(text) || low === "q" || low === "a") return true;
    if (/[.!?]$/.test(text) && !this.initials.test(text)) return false;
    const words = c.split(text.replace(this.bracketed, ""));
    const capital = (w) => c.isUpper(firstOf(w));
    return (
      capital(words[0]) &&
      words.every((w) => capital(w) || c.allDigit(firstOf(w)) || PARTICLES.has(c.lower(w)))
    );
  }

  /** [name, time, what follows] if this line opens a turn. */
  labelled(line, names) {
    if (names.has(line) && !line.endsWith(":")) return [line, "", ""];
    let m = this.nameAndStamp.exec(line);
    if (m && names.has(m[1])) return [m[1], this.clock(m[2]), ""];
    m = this.label.exec(line);
    if (m && names.has(m[1])) return [m[1], this.clock(m[2] ?? ""), m[3] ?? ""];
    return null;
  }

  /** Splits "Hi there. ANA: Hello." where a known speaker cuts in, into pairs
   * [text, speaker who starts it; empty for the first part]. */
  innerPattern(names) {
    if (!names.size) return (line) => [[line, ""]];
    const known = [...names]
      .sort((a, b) => b.length - a.length)
      .map((n) => n.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
    const cut = this.characters.pattern(
      String.raw`(?<=[.!?…"”)\]—–\-])\s+(${known.join("|")}):\s+`,
    );
    return (line) => {
      const parts = line.split(cut);
      const out = [[parts[0], ""]];
      for (let k = 1; k < parts.length; k += 2) out.push([parts[k + 1], parts[k]]);
      return out;
    };
  }

  /** "[00:01:05.200]" as "1:05", and "01:02:03" as "1:02:03". */
  clock(stamp) {
    const m = this.time.exec(stamp);
    if (!m) return "";
    let parts = m[0].split(/[.,]/)[0].split(":").map((x) => this.characters.number(x));
    if (parts.length === 3 && parts[0] === 0) parts = parts.slice(1);
    return parts.map((n, k) => (k ? String(n).padStart(2, "0") : String(n))).join(":");
  }
}

const add = (count, key) => count.set(key, (count.get(key) ?? 0) + 1);
const firstOf = (string) => String.fromCodePoint(string.codePointAt(0));

/** The next line after line k with something on it. */
const following = (lines, k) => {
  for (let i = k + 1; i < lines.length; i++) if (lines[i]) return lines[i];
  return "";
};
