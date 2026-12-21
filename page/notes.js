// Notes: finds them in a web page or a book, and shows them at their marks.
//
// The local version of vstf has the same file, as src/vstf/static/notes.js.

// --- In the page that somebody pasted, or a chapter of a book ---
//
// A page has no word for a note that everybody uses. What they share is a link with a
// short label, "1" or "[a]" or "*", that leads to a paragraph further down.

const LONGEST = 5000; // in characters; what is longer is a part of the text
const typeOf = (el) => `${el.getAttribute("epub:type") ?? ""} ${el.getAttribute("role") ?? ""}`;
const plain = (s) => s.normalize("NFKC").replace(/[\ufe0e\ufe0f]/g, "").trim();

const LABEL = /^[[({\s]*(\d{1,4}|[*∗†‡§¶#]{1,4}|[a-z]|[ivxlc]{1,6})[\])}.,\s]*$/i;
const ARROW = /^[[(\s]*([↩↑←↵⏎⬆▲^«‹]+|(jump |go )?(back|up|return)\b.{0,30})[\])\s]*$/i;
const REF_CLASS = /^((foot|end)?-?note-?(ref|reference|anchor|call|link)s?|fn-?ref|super(script)?|sup)\d*$/i;
const NOTE_CLASS = /^((foot|end|side)-?note|fn|note)\d*$/i;
const has = (el, test) => [...el.classList].some((c) => test.test(c));
const isNote = (el) => /\b(footnote|endnote|rearnote|note)\b/.test(typeOf(el));

const labelOf = (a) => LABEL.exec(plain(a.textContent))?.[1] ?? "";
const isBack = (a) => /\b(doc-backlink|backlink|referrer)\b/.test(typeOf(a)) || ARROW.test(plain(a.textContent));
// The page itself says that this is the mark of a note.
const isNamed = (a) => /\b(doc-)?noteref\b/.test(typeOf(a)) || a.getAttribute("rel") === "footnote";
const isRaised = (a) => Boolean(a.closest("sup") ?? a.querySelector("sup"))
  || [a, a.parentElement, a.firstElementChild].some((el) => el && has(el, REF_CLASS))
  || /vertical-align:\s*(super|top|text-top)/i.test((a.getAttribute("data-style") ?? "")
    + (a.parentElement?.getAttribute("data-style") ?? ""));

const placeOf = (a) => {
  const href = a.getAttribute("href") ?? "", at = href.indexOf("#");
  if (at < 0) return "";
  try { return decodeURIComponent(href.slice(at + 1)); } catch { return href.slice(at + 1); }
};
const targetOf = (a) => {
  const place = placeOf(a), doc = a.ownerDocument;
  return place ? doc.getElementById(place) ?? doc.getElementsByName(place)[0] ?? null : null;
};

/** Could this link be the mark of a note? "named" and "raised" ones look like it by
 * themselves; "plain" ones are just a short link. "" if not. */
export function kindOfMark(a) {
  if (!placeOf(a) || isBack(a) || a.closest("figcaption,caption,nav,button")) return "";
  if (isNamed(a)) return "named";
  if (!labelOf(a)) return "";
  return isRaised(a) || /^\[.*\]$/.test(plain(a.textContent)) ? "raised" : "plain";
}

// Is there anything in `whole`, outside of `part`, that something else may point at?
const holdsMore = (whole, part) =>
  [...whole.querySelectorAll("[id],[name],a[href*='#']")].some((el) => !part.contains(el) && !el.contains(part));

/** The elements that make up the note at `target`, or null if that is no note. */
function elementsOf(target) {
  let el = target.closest("li,dd,dt,aside,p,tr,blockquote");
  const named = target.closest("aside,li,div,section,p,dd");
  if (named && (isNote(named) || (has(named, NOTE_CLASS) && !holdsMore(named, target)))) el = named;
  else if (!el || (el !== target && target.matches("div,section"))) el = target.closest("div,section");
  if (!el) return null;
  // A note of several paragraphs, with the mark in the first.
  for (let up = el.parentElement; up?.matches("li,dd,aside,div,section,blockquote"); up = up.parentElement) {
    const first = [...up.childNodes].find((n) => n.nodeType !== 8 && n.textContent.trim());
    if (first !== el || up.textContent.length > LONGEST || holdsMore(up, el)) break;
    el = up;
  }
  const els = [el];
  if (el.tagName === "DT") {
    for (let n = el.nextElementSibling; n?.tagName === "DD"; n = n.nextElementSibling) els.push(n);
  }
  if (el.tagName === "P") { // the paragraphs up to the next note, but not what follows the last
    const more = [];
    let n = el.nextElementSibling;
    while (n?.tagName === "P" && !n.id && !n.querySelector("[id],[name],a[href*='#']")) {
      more.push(n);
      n = n.nextElementSibling;
    }
    if (n?.tagName === "P") els.push(...more);
  }
  return els;
}

/** The elements of the note that link `a` leads to, or null. */
export function noteAt(a, target) {
  const kind = kindOfMark(a);
  if (!kind || !target || target.closest("figure,math")) return null;
  const els = elementsOf(target);
  if (!els) return null;
  const size = els.reduce((n, el) => n + el.textContent.trim().length, 0);
  if (!size || size > LONGEST || els.some((el) => el.contains(a) || el.querySelector("h1,h2,h3,h4,h5,h6")
    || el.matches("table,body"))) return null;
  if (kind !== "plain") return els;
  // A short link alone may be a page of an index, or a chapter. A note repeats its
  // number, or leads back.
  const label = labelOf(a).toLowerCase(), own = plain(els[0].textContent).toLowerCase();
  const from = [a, a.parentElement, a.querySelector("[id]")].map((el) => el?.id || el?.getAttribute("name")).filter(Boolean);
  const repeats = own.replace(/^[[(\s]+/, "").startsWith(label) && !/^[a-z0-9]/.test(own.replace(/^[[(\s]+/, "").slice(label.length));
  return repeats || els.some((el) => [...el.querySelectorAll("a")].some((b) => from.includes(placeOf(b)))) ? els : null;
}

// Takes `node` out, and the brackets that stood around it alone: "[" 1 "]".
function takeOut(node, instead = "") {
  const before = node.previousSibling, after = node.nextSibling;
  if (before?.nodeType === 3 && after?.nodeType === 3 && /[[(]\s*$/.test(before.data) && /^\s*[\])]/.test(after.data)) {
    before.data = before.data.replace(/\s*[[(]\s*$/, "");
    after.data = after.data.replace(/^\s*[\])]/, "");
  }
  const text = node.ownerDocument.createTextNode(instead);
  node.replaceWith(text);
  return text;
}

const APART = "address,article,aside,blockquote,dd,div,dl,dt,figure,figcaption,footer,h1,h2,h3,h4,h5,h6,header," +
  "hr,li,main,ol,p,pre,section,table,tbody,td,tfoot,th,thead,tr,ul";

// What a note says, in one paragraph: without the way back, and without its own number.
function textOf(els, label, unseen) {
  const doc = els[0].ownerDocument;
  const p = doc.createElement("p");
  for (const el of els) {
    const copy = el.cloneNode(true);
    copy.removeAttribute("id");
    p.append(" ", copy, " ");
  }
  for (const el of p.querySelectorAll("script,style,.mw-cite-backlink")) el.remove();
  for (const el of [...p.querySelectorAll("*")].slice(els.length)) if (p.contains(el) && unseen(el)) el.remove();
  let numbered = els[0].tagName === "LI" && els[0].parentElement?.tagName === "OL"
    || els[0].hasAttribute("data-numbered");
  for (const a of p.querySelectorAll("a")) {
    const same = labelOf(a).toLowerCase() === label.toLowerCase();
    const back = targetOf(a);
    const earlier = back && els[0].compareDocumentPosition(back) & Node.DOCUMENT_POSITION_PRECEDING;
    const gone = isBack(a) || (labelOf(a) && placeOf(a) && (same || earlier));
    if (!gone) continue;
    if (same) numbered = true;
    takeOut(a);
  }
  // The number, in an element of its own or in front of the text.
  const walk = doc.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  let first = null;
  while (walk.nextNode()) if (/[^\s.,:^)\]]/.test(walk.currentNode.data)) { first = walk.currentNode; break; }
  if (first) {
    const m = LABEL.exec(plain(first.data));
    const escaped = label.replace(/[.*+?^${}()|[\]\\#]/g, "\\$&");
    if (!numbered && m && m[1].toLowerCase() === label.toLowerCase() && p.textContent.trim() !== first.data.trim()) first.data = "";
    else {
      const marked = new RegExp(`^\\s*(\\[${escaped}\\]|\\(${escaped}\\)|${escaped}[.):\\]])[.:]?\\s+`, "i");
      const spaced = new RegExp(`^\\s*${escaped}\\s+`, "i");
      first.data = first.data.replace(marked, "");
      if (!numbered && !/^\s*$/.test(first.data)) first.data = first.data.replace(spaced, "");
    }
  }
  for (const img of p.querySelectorAll("img")) img.replaceWith(` ${img.getAttribute("alt") ?? ""} `);
  for (const br of p.querySelectorAll("br")) br.replaceWith(" ");
  for (const el of p.querySelectorAll(APART)) el.replaceWith(" ", ...el.childNodes, " ");
  p.normalize();
  const start = p.firstChild;
  if (start?.nodeType === 3) start.data = start.data.replace(/^[\s.,:)\]^]+/, "");
  return p;
}

// --- Notes without links ---
//
// Many books only print a raised number, and at their end a numbered list for each
// chapter, under its title. Then the order of the numbers and the titles have to do.

const HEADS = "h1,h2,h3,h4,h5,h6";
const NOTES_TITLE = /^\W*((end|foot|source|chapter)[\s-]?)?(notes?|references|citations|sources|works cited|bibliography)\b/i;
// "10" or "m" in front of a small raised number makes it a power, but not "1966".
const POWER = /(?<!\b(?:1[0-9]|20)\d)(\d|(^|[\s(\d])(?:[a-z]|[cdkm]m|km|ft|in|mi|mc))$/i;

/** The raised numbers in `body` that count up, as [{el, n, run}]. A `run` goes from one
 * number 1 to the next. */
export function plainMarks(body) {
  const number = (el) => (/^\s*[[(]?\d{1,4}[\])]?\s*$/.test(plain(el.textContent)) && !el.closest(`a,figcaption,caption,${HEADS}`)
    && !el.querySelector("a") ? Number(plain(el.textContent).replace(/\D/g, "")) : 0);
  const sups = [...body.querySelectorAll("sup")].filter(number);
  // Some of them may only look raised: those have a class of the others.
  const classes = new Set(sups.flatMap((el) => [...el.classList]));
  const out = [];
  let next = 0, run = 0, before = null;
  for (const el of body.querySelectorAll("sup,span,small")) {
    const raised = el.tagName === "SUP" || has(el, REF_CLASS) || [...el.classList].some((c) => classes.has(c));
    const n = raised && !before?.contains(el) ? number(el) : 0;
    if (!n || (n < 4 && POWER.test(el.previousSibling?.textContent.slice(-6) ?? ""))) continue;
    // One number may be missing.
    if (next && n !== next && n !== 1 && !(n === next + 1 && n > 4)) continue;
    if (n === 1) run++;
    out.push({ el, n, run });
    next = n + 1;
    before = el;
  }
  return out;
}

/** The numbered lists in `body`, as [{titles, first, last, items}]. `items` has the
 * elements of each number, and `titles` what stands above the list. */
export function numberedLists(body) {
  const out = [];
  let list = null, last = 0, heads = [], line = "", loose = [];
  const add = (n, el, kind) => {
    if (list && n === last + 1 && list.kind === kind && !heads.length) {
      list.items.get(last).push(...loose);
    } else if (n === 1 || heads.length) {
      list = { titles: [heads.join(" "), ...heads, line].filter(Boolean), first: n, kind, items: new Map() };
      out.push(list);
      heads = [];
    } else return false;
    list.items.set(n, [el]);
    list.last = last = n;
    loose = [];
    return true;
  };
  for (const el of body.querySelectorAll(`${HEADS},p,li,div`)) {
    if (el.tagName === "DIV" && el.querySelector(`${HEADS},p,li,div`)) continue;
    const text = plain(el.textContent).replace(/\s+/g, " ");
    if (!text || el.parentElement.closest("li")) continue;
    if (el.matches(HEADS)) { heads.push(text); line = ""; continue; }
    if (el.tagName === "LI") {
      const ol = el.parentElement;
      if (ol?.tagName !== "OL") continue;
      const own = Number(el.getAttribute("value")), at = [...ol.children].indexOf(el);
      const n = own || (at === 0 ? Number(ol.getAttribute("start")) || 1 : last + 1);
      add(n, el, "li");
      continue;
    }
    const n = Number(/^[[(]?(\d{1,4})([\])]|[.:]|\s)/.exec(text)?.[1] ?? (/^\s*\d+\s*$/.test(el.querySelector("sup")?.textContent ?? "")
      && text.startsWith(plain(el.querySelector("sup").textContent)) ? el.querySelector("sup").textContent : 0));
    if (n && add(n, el, "p")) continue;
    if (el.tagName === "P") loose.push(el);
    line = text.length <= 150 ? text : "";
  }
  return out.filter((l) => l.items.size);
}

const COUNT = ("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen " +
  "sixteen seventeen eighteen nineteen twenty").split(" ");
const ROMAN = { i: 1, v: 5, x: 10, l: 50 };
const wordsOf = (title) => (plain(title).toLowerCase().replace(/['’]/g, "")
  .replace(/^\W*((end)?notes?\s+(to|for|on)\s+)?(the\s+)?(chapter\s+)?/, "").match(/[\p{L}\p{N}]+/gu) ?? [])
  .map((w, k) => {
    if (k > 0) return w;
    if (COUNT.includes(w)) return String(COUNT.indexOf(w) + 1);
    if (!/^(?=.)(xl|x{0,3})(ix|iv|v?i{0,3})$/.test(w)) return w;
    const digits = [...w].map((c) => ROMAN[c]);
    return String(digits.reduce((sum, d, j) => sum + (d < digits[j + 1] ? -d : d), 0));
  });

/** How well two titles agree: 3 the same, 2 one starts with the other, 1 one is in the
 * other, 0 not at all. */
export function agree(a, b) {
  let [long, short] = [wordsOf(a), wordsOf(b)];
  if (long.length < short.length) [long, short] = [short, long];
  if (!short.length) return 0;
  const at = long.findIndex((_, k) => short.every((w, j) => long[k + j] === w));
  if (at < 0) return 0;
  if (long.length === short.length) return 3;
  if (at === 0) return 2;
  return short.length > 1 ? 1 : 0;
}

/** Makes a link of each mark to its note, in the same document. */
export function tie(marks, list, name) {
  for (const { el, n } of marks) {
    const note = list.items.get(n)?.[0];
    if (!note) continue;
    note.id ||= `${name}-${n}`;
    const a = el.ownerDocument.createElement("a");
    a.setAttribute("href", `#${encodeURIComponent(note.id)}`);
    a.setAttribute("epub:type", "noteref");
    a.textContent = String(n);
    el.replaceChildren(a);
  }
}

/** The marks that belong to a list further down in the same page, as [marks, list]. */
export function pairsWithin(body) {
  const marks = plainMarks(body);
  if (!marks.length) return [];
  const lists = numberedLists(body), out = [];
  const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const runs = [];
  for (const m of marks) if (runs.at(-1)?.[0].run === m.run) runs.at(-1).push(m); else runs.push([m]);
  runs.forEach((run, k) => {
    const next = runs[k + 1]?.[0].el;
    const list = lists.find((l) => {
      const [first] = l.items.get(l.first);
      if (!follows(run.at(-1).el, first) || (next && !follows(first, next))) return false;
      const all = run.at(-1).n === l.last && run[0].n === l.first;
      return l.titles.some((t) => NOTES_TITLE.test(t)) ? run.at(-1).n <= l.last && run[0].n >= l.first : all && l.last > 2;
    });
    if (list) out.push([run, list]);
  });
  return out;
}

/** Writes the marks in `body` as "[^1]", and turns each note into one paragraph with
 * the attribute data-note="1", where it stood. `unseen` tells what a page hides. */
export function markNotes(body, unseen = () => false) {
  pairsWithin(body).forEach(([marks, list], k) => tie(marks, list, `plain-note-${k}`));
  const found = new Map(); // of a link: the first element of its note
  const notes = new Map(); // of that element: all its elements, and the number
  for (const a of body.querySelectorAll("a[href*='#']")) {
    const target = targetOf(a);
    const els = target && body.contains(target) ? noteAt(a, target) : null;
    if (!els) continue;
    // A note comes after its mark. Its own number may be a link back that looks the same.
    if (!(a.compareDocumentPosition(els[0]) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    found.set(a, els[0]);
    const note = notes.get(els[0]);
    if (note) note.targets.add(target);
    else notes.set(els[0], { els, targets: new Set([target]) });
  }
  // Several notes in one element can't be told apart, and stay as they are.
  for (const [a, el] of found) {
    const { els, targets } = notes.get(el);
    const mixed = targets.size > 1 || [...notes.keys()].some((other) => other !== el && els.some((e) => e.contains(other)));
    if (mixed) found.delete(a);
  }
  if (!found.size) return;

  const used = new Set();
  for (const [a, el] of found) {
    const note = notes.get(el);
    if (note.id) continue;
    note.label = labelOf(a) || (plain(a.textContent).length <= 4 && plain(a.textContent).replace(/[\s[\]^~]/g, "")) || "";
    if (!note.label) for (let n = 1; !note.label; n++) if (!used.has(String(n))) note.label = String(n);
    note.id = note.label;
    for (let n = 2; used.has(note.id); n++) note.id = `${note.label}~${n}`;
    used.add(note.id);
  }

  const done = new Set();
  for (const [a, el] of found) {
    if (done.has(a)) continue;
    const mark = (link) => { done.add(link); return `[^${notes.get(found.get(link)).id}]`; };
    if (!labelOf(a) && plain(a.textContent).length > 4) { a.after(mark(a)); continue; } // a link on words
    // All that is raised together goes together, with the commas in it.
    let whole = a;
    for (let up = a.parentElement; up && up !== body && up.matches("sup,span,small,b,i,em,strong"); up = up.parentElement) {
      const links = [...up.querySelectorAll("a")];
      const rest = links.reduce((t, link) => t.replace(link.textContent, ""), up.textContent);
      if (!links.every((link) => found.has(link)) || /[^\s,;–-]/.test(rest.replace(/[[\]()]/g, ""))) break;
      whole = up;
    }
    const links = whole === a ? [a] : [...whole.querySelectorAll("a")];
    const text = takeOut(whole, links.map(mark).join(""));
    const next = text.nextSibling;
    if (next?.nodeName === "SUP" && /^[\s,;]+$/.test(next.textContent)) next.remove();
  }

  for (const el of new Set(found.values())) {
    const { els, id, label } = notes.get(el);
    const p = textOf(els, label, unseen);
    p.dataset.note = id;
    if (el.tagName === "TR") el.closest("table").before(p);
    else el.before(p);
    for (const e of els) e.remove();
  }
}

// --- On the page ---

/** The mark of a note in the finished text. */
export function markEl(label, id) {
  const sup = document.createElement("sup"), a = document.createElement("a");
  sup.className = "mark";
  a.href = "#note";
  a.setAttribute("role", "doc-noteref");
  a.setAttribute("aria-label", `Note ${label}`);
  a.dataset.mark = id;
  a.textContent = label;
  sup.append(a);
  return sup;
}

/** A note where it stands. `fill` writes its text. */
export function noteEl(label, id, fill) {
  const p = document.createElement("p"), sup = document.createElement("sup"), said = document.createElement("span");
  p.className = "ref unchanged";
  p.dataset.note = id;
  sup.textContent = label;
  fill(said);
  p.append(sup, " ", said);
  return p;
}

const LEAVE_MS = 250; // time to get from the mark to the note, to scroll it or follow a link

/** Shows a note when the pointer or the focus is on its mark, or on a tap. */
export function setUpNotes(reader) {
  const box = document.createElement("div");
  box.id = "note";
  box.setAttribute("role", "tooltip");
  box.hidden = true;
  document.body.append(box);
  let mark = null; // the one whose note is shown
  let kept = false; // by a click, until there is one elsewhere
  let leaving = 0;

  const hide = () => {
    clearTimeout(leaving);
    mark?.removeAttribute("aria-describedby");
    mark = null;
    kept = false;
    box.hidden = true;
  };
  const leave = () => {
    clearTimeout(leaving);
    if (!kept) leaving = setTimeout(hide, LEAVE_MS);
  };
  const show = (a) => {
    clearTimeout(leaving);
    if (a === mark) return;
    hide();
    mark = a;
    const said = reader.querySelector(`[data-note="${CSS.escape(a.dataset.mark)}"] > span`);
    box.replaceChildren(...(said ? said.cloneNode(true).childNodes : ["This note comes when the whole text is ready."]));
    box.hidden = false;
    box.scrollTop = 0;
    a.setAttribute("aria-describedby", "note");
    // Under the mark, or over it if there is more room; never outside the window.
    const at = a.getBoundingClientRect(), gap = 8;
    const under = innerHeight - at.bottom - 2 * gap;
    const over = at.top - (document.querySelector("header")?.offsetHeight ?? 0) - 2 * gap;
    box.style.maxHeight = "";
    const wanted = box.offsetHeight;
    const below = wanted <= under || under >= over;
    box.style.maxHeight = `${Math.min(wanted, Math.max(below ? under : over, 60))}px`;
    box.style.top = `${below ? at.bottom + gap : at.top - gap - box.offsetHeight}px`;
    box.style.left = `${Math.max(gap, Math.min(at.left - 24, document.documentElement.clientWidth - box.offsetWidth - gap))}px`;
  };

  const markAt = (e) => e.target.closest?.("a[data-mark]");
  for (const place of [reader, box]) {
    place.addEventListener("pointerover", (e) => {
      if (e.pointerType === "touch") return;
      if (place === box) clearTimeout(leaving);
      else if (markAt(e) && !(kept && mark)) show(markAt(e));
    });
    place.addEventListener("pointerout", (e) => {
      if (e.pointerType !== "touch" && mark && (place === box ? !box.contains(e.relatedTarget) : markAt(e))) leave();
    });
  }
  reader.addEventListener("focusin", (e) => { if (markAt(e)?.matches(":focus-visible")) show(markAt(e)); });
  reader.addEventListener("focusout", (e) => { if (markAt(e)) leave(); });
  document.addEventListener("click", (e) => {
    const a = markAt(e);
    if (a) {
      e.preventDefault();
      if (a === mark && kept) { hide(); return; }
      show(a);
      kept = true;
    } else if (!box.contains(e.target)) hide();
  });
  // Escape closes the note, and only then goes back to the editor.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !mark) return;
    e.stopImmediatePropagation();
    hide();
  }, true);
  window.addEventListener("scroll", hide, { passive: true });
  window.addEventListener("resize", hide);
  new MutationObserver(() => { if (mark && (reader.hidden || !mark.isConnected)) hide(); })
    .observe(reader, { childList: true, attributes: true, attributeFilter: ["hidden"] });
}
