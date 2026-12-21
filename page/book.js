// The book on the page: the button that opens one, and the list of its chapters. The
// book and the chapter are kept in this browser until the book is closed.
//
// The local version of vstf has the same file, as src/vstf/static/book.js.

import { Book, BookError } from "./epub.js";

const $ = (id) => document.getElementById(id);

let book = null;
let ready = Promise.resolve(); // when a kept book has been opened again

/** An address that shows an image of the open book, or "". */
export async function bookImage(src) {
  await ready;
  return book ? book.image(src) : "";
}

// --- The kept book. Private windows and full disks may refuse it: then the book is
// there until the page is closed. ---

function keeping(mode, work) {
  return new Promise((done, failed) => {
    const opening = indexedDB.open("vstf-book", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("book");
    opening.onerror = () => failed(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const change = db.transaction("book", mode);
      const asked = work(change.objectStore("book"));
      change.oncomplete = () => { db.close(); done(asked.result); };
      change.onerror = change.onabort = () => { db.close(); failed(change.error); };
    };
  });
}
const keep = (blob) => keeping("readwrite", (s) => s.put(blob, "file")).catch(() => {});
const kept = () => keeping("readonly", (s) => s.get("file")).catch(() => null);
const forget = () => keeping("readwrite", (s) => s.delete("file")).catch(() => {});

/** Connects the controls.
 *
 * @param text the field with the text
 * @param store settings that are kept, with get and set
 * @param toDoc makes Markdown of a web page
 * @param run cascades what is in the field
 * @param edit shows the field
 * @param say shows a message, and whether it is an error */
export function setUpBook({ text, store, toDoc, run, edit, say }) {
  const chapters = $("chapter"), more = $("book-more"), file = $("book-file");
  let now = 0; // the chapter on the page
  let next = null;
  let shown = null; // its text, as it came from the book
  let asked = 0;

  const save = (key, value) => {
    try { store.set(key, value); } catch { /* no room: forgotten */ }
  };
  const put = (value) => {
    text.value = value;
    save("text", value);
  };

  function draw() {
    $("book").hidden = !book;
    more.hidden = !book || next === null;
    if (!book) return;
    $("book-title").textContent = $("book-title").title = book.title;
    chapters.value = now;
    $("book-back").disabled = book.before(now) === null;
    $("book-next").disabled = next === null;
    if (next !== null) more.firstElementChild.textContent = `Next: ${book.parts[next].title}`;
  }

  function list() {
    chapters.replaceChildren(...book.parts.map(({ title, level }, k) => {
      const name = title.length > 90 ? title.slice(0, 88).trimEnd() + "…" : title;
      return new Option("\u2003".repeat(level) + name, k);
    }));
  }

  const inWords = (e) => (e instanceof BookError ? e.message : `Something went wrong (${e.message})`) + ".";

  /** Chapter k as text; also notes what follows it. */
  async function chapter(k) {
    const part = await book.read(k);
    return { md: toDoc(part.html, true) || "# " + book.parts[k].title, next: part.next };
  }

  async function go(k) {
    const id = ++asked;
    try {
      const part = await chapter(k);
      if (id !== asked) return;
      now = k;
      ({ next } = part);
      shown = part.md;
      save("chapter", k);
      put(shown);
      draw();
      run();
    } catch (e) {
      if (id !== asked) return;
      draw(); // the list goes back to the chapter that is there
      say("Could not read this chapter: " + inWords(e), true);
    }
  }

  async function open(chosen) {
    say("Opening the book…");
    let opened, blob;
    try {
      blob = new Blob([await chosen.arrayBuffer()]); // the file itself may move
      opened = await Book.open(blob);
    } catch (e) {
      say("Could not open this book: " + inWords(e), true);
      return;
    }
    if (book) book.close();
    else save("beforeBook", text.value);
    book = opened;
    ready = Promise.resolve();
    next = null;
    list();
    save("book", "1");
    keep(blob);
    say("");
    await go(0);
  }

  async function close() {
    asked++;
    const same = text.value === shown;
    book.close();
    book = shown = next = null;
    save("book", "0");
    forget();
    draw();
    if (same) { // back to what was there before the book
      put(store.get("beforeBook", ""));
      edit();
    }
    save("beforeBook", "");
  }

  /** The book of the last visit. The text is still in the field. */
  async function again() {
    const blob = await kept();
    if (!blob) return;
    let found;
    try { found = await Book.open(blob); } catch { return; }
    if (book || asked) return; // somebody was faster
    book = found;
    list();
    now = Math.min(Number(store.get("chapter", 0)) || 0, book.parts.length - 1);
    draw();
    try {
      const part = await chapter(now);
      if (asked) return;
      ({ next } = part);
      shown = part.md;
      draw();
    } catch { /* the list still works */ }
  }

  $("open-book").addEventListener("click", () => file.click());
  file.addEventListener("change", () => {
    const [chosen] = file.files;
    file.value = ""; // so that the same book can be chosen again
    if (chosen) open(chosen);
  });
  chapters.addEventListener("change", () => go(Number(chapters.value)));
  $("book-back").addEventListener("click", () => go(book.before(now)));
  $("book-next").addEventListener("click", () => go(next));
  more.firstElementChild.addEventListener("click", () => go(next));
  $("book-close").addEventListener("click", close);
  $("open-book").disabled = false;
  if (store.get("book", "0") === "1") ready = again();
}
