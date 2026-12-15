// What Python's string methods say about characters. The tables come with the
// model, so the answers don't depend on the browser's version of Unicode.

const SIGMA = 0x3a3;
const LAST = 0x10ffff;

/** The characters that are not in these spans. */
function invert(spans) {
  const out = [];
  let at = 0;
  for (let k = 0; k < spans.length; k += 2) {
    if (spans[k] > at) out.push(at, spans[k] - 1);
    at = spans[k + 1] + 1;
  }
  return at <= LAST ? [...out, at, LAST] : out;
}

/** len(): an emoji counts once, though JavaScript stores it as two units. */
export function size(string) {
  let n = string.length;
  for (let i = 1; i < string.length; i++) {
    if ((string.charCodeAt(i) & 0xfc00) === 0xdc00 && (string.charCodeAt(i - 1) & 0xfc00) === 0xd800) n--;
  }
  return n;
}

/** str.splitlines() */
export function splitLines(string) {
  const lines = string.split(/\r\n|[\n\v\f\r\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export class Characters {
  constructor(tables) {
    this.tables = tables;
    this.lowers = new Map(Object.entries(tables.lower_long));
    const from = [...tables.lower_from];
    const to = [...tables.lower_to];
    from.forEach((c, i) => this.lowers.set(c, to[i]));
    const { alnum } = tables;
    const small = alnum.indexOf(97); // "_" comes just before "a"
    this.classes = {
      w: [...alnum.slice(0, small), 95, 95, ...alnum.slice(small)],
      d: tables.decimal,
      s: tables.space,
    };
  }

  /** Is the code point in the table, a list of [first, last, first, last, ...]? */
  in(name, code) {
    const spans = this.tables[name];
    let a = 0;
    let b = spans.length >> 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (code > spans[2 * m + 1]) a = m + 1;
      else b = m;
    }
    return a < spans.length >> 1 && code >= spans[2 * a];
  }

  isSpace(code) {
    return code === 32 || (code > 8 && !(code > 32 && code < 127) && this.in("space", code));
  }

  /** str.isspace() */
  allSpace(string) {
    for (const c of string) if (!this.isSpace(c.codePointAt(0))) return false;
    return string !== "";
  }

  isDigit(code) {
    return code < 128 ? code > 47 && code < 58 : this.in("digit", code);
  }

  /** str.isdigit() */
  allDigit(string) {
    for (const c of string) if (!this.isDigit(c.codePointAt(0))) return false;
    return string !== "";
  }

  /** str.isupper(): some capital letters, and no small ones */
  isUpper(string) {
    let found = false;
    for (const c of string) {
      const code = c.codePointAt(0);
      if (code < 128) {
        if (code > 96 && code < 123) return false;
        if (code > 64 && code < 91) found = true;
      } else if (this.in("lowercase", code) || this.in("title", code)) return false;
      else if (this.in("upper", code)) found = true;
    }
    return found;
  }

  /** int(), for a string of decimals from any script */
  number(string) {
    let n = 0;
    const spans = this.tables.decimal;
    for (const c of string) {
      const code = c.codePointAt(0);
      let at = 0;
      while (spans[at + 1] < code) at += 2;
      n = 10 * n + ((code - spans[at]) % 10);
    }
    return n;
  }

  /** str.strip() */
  strip(string) {
    let a = 0;
    let b = string.length;
    while (a < b && this.isSpace(string.charCodeAt(a))) a++;
    while (b > a && this.isSpace(string.charCodeAt(b - 1))) b--;
    return string.slice(a, b);
  }

  /** str.split() */
  split(string) {
    const out = [];
    let start = -1;
    for (let i = 0; i <= string.length; i++) {
      if (i === string.length || this.isSpace(string.charCodeAt(i))) {
        if (start >= 0) out.push(string.slice(start, i));
        start = -1;
      } else if (start < 0) start = i;
    }
    return out;
  }

  /**
   * A regular expression as Python reads it: `\w`, `\d` and `\s` cover every
   * script, `.` is anything but a line feed, and `$` also matches before a last
   * line feed. With `anyCase`, plain letters match in either case; "i", "k" and
   * "s" then also match the few odd letters that Python counts with them.
   * @param flags for JavaScript, next to "u"
   */
  pattern(source, { flags = "", anyCase = false } = {}) {
    const odd = { i: "\u{130}\u{131}", k: "\u{212a}", s: "\u{17f}" };
    const bothCases = (c) => {
      const low = c.toLowerCase();
      return low + low.toUpperCase() + (odd[low] ?? "");
    };
    let out = "";
    let inClass = false;
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (c === "\\") {
        const next = source[++i];
        let spans = this.classes[next.toLowerCase()];
        if (!spans) {
          out += c + next;
          continue;
        }
        if (next !== next.toLowerCase()) spans = invert(spans);
        let members = "";
        for (let k = 0; k < spans.length; k += 2) {
          members += `\\u{${spans[k].toString(16)}}-\\u{${spans[k + 1].toString(16)}}`;
        }
        out += inClass ? members : `[${members}]`;
      } else if (inClass) {
        if (c === "]") inClass = false;
        out += anyCase && /[a-z]/i.test(c) ? bothCases(c) : c;
      } else if (c === "[") {
        inClass = true;
        out += c;
      } else if (c === ".") out += "[^\\n]";
      else if (c === "$") out += "(?=\\n?$)";
      else if (anyCase && /[a-z]/i.test(c)) out += `[${bothCases(c)}]`;
      else out += c;
    }
    return new RegExp(out, `u${flags}`);
  }

  /** str.lower() */
  lower(string) {
    if (/^[\0-\x7f]*$/.test(string)) return string.toLowerCase();
    const chars = [...string];
    return chars
      .map((c, i) =>
        c.codePointAt(0) === SIGMA
          ? this.sigma(chars, i)
          : (this.lowers.get(c) ?? c),
      )
      .join("");
  }

  /** A capital sigma has another lower case at the end of a word. */
  sigma(chars, i) {
    const look = (step) => {
      let j = i + step;
      while (j >= 0 && j < chars.length && this.in("skipped", chars[j].codePointAt(0))) j += step;
      return j >= 0 && j < chars.length && this.in("cased", chars[j].codePointAt(0));
    };
    return look(-1) && !look(1) ? "ς" : "σ";
  }

  /** spaCy's word shape: "Hello" is "Xxxxx", "42nd" is "ddxx". */
  shape(chars) {
    if (chars.length >= 100) return "LONG";
    let out = "";
    let last = "";
    let run = 0;
    for (const c of chars) {
      const code = c.codePointAt(0);
      let s = c;
      if (this.in("alpha", code)) s = this.in("upper", code) ? "X" : "x";
      else if (this.in("digit", code)) s = "d";
      if (s === last) run++;
      else {
        run = 0;
        last = s;
      }
      if (run < 4) out += s;
    }
    return out;
  }
}
