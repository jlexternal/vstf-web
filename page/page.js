// The reading page: its settings, and the way from the text to the finished lines.
// The work itself is done in worker.js.

import { Drawing, countWords } from "./blocks.js";
import { setUpBook } from "./book.js";
import { setUpNotes } from "./notes.js";
import { htmlToDoc } from "./paste.js";
import { store } from "./store.js";
import { timer } from "./timer.js";

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const text = $("text"), reader = $("reader"), editor = $("editor"), status = $("status");

// --- What is on the page now ---

let blocks = null; // the finished blocks so far
let drawing = null;
let timedText = null; // the text that the last reading time belongs to

/** The line under the text: a message, perhaps with a bar or a button. */
function say(message, { error = false, done, total, retry } = {}) {
  status.className = error ? "status error" : "status";
  status.textContent = message;
  if (total) {
    const bar = document.createElement("progress");
    bar.max = total;
    bar.value = done;
    bar.setAttribute("aria-label", "Progress");
    status.append(bar);
  }
  if (retry) {
    const button = document.createElement("button");
    button.textContent = "Try again";
    button.addEventListener("click", retry);
    status.append(button);
  }
}

// --- The worker ---

let worker = null;
let model = "loading"; // or "ready", "failed"
let asked = 0; // the number of the last request
let waiting = false; // for the first or the next blocks of that request

const megabytes = (n) => (n / 1e6).toFixed(1);

function startWorker() {
  worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => receive[data.type](data);
  // Its files are missing, or the browser can't read them.
  worker.onerror = (e) => {
    e.preventDefault();
    worker.terminate();
    worker = null;
    fail("The background program of this page could not start. If trying again doesn't help, " +
      "the browser may be too old: Safari needs version 16.4 or later.");
  };
  load();
}
function load() {
  model = "loading";
  say("");
  worker.postMessage({ type: "load" });
}
function fail(message) {
  model = "failed";
  // The text waits: it goes on when the model is there.
  say(message, { error: true, retry: () => {
    if (waiting) run(); else if (worker) load(); else startWorker();
  } });
}

const receive = {
  loading({ done, total }) {
    say(`Downloading the grammar model, ${megabytes(done)} of ${megabytes(total)} MB. ` +
      "It is kept for the next visit.", { done, total });
  },
  ready() {
    model = "ready";
    say(waiting ? "Parsing…" : "");
  },
  failed: ({ reason }) => fail(`Could not get the grammar model: ${reason}.`),
  blocks(part) {
    if (part.id !== asked || !waiting) return;
    const first = !blocks;
    if (first) {
      blocks = []; // the old page stays in view until here
      drawing = new Drawing(reader);
    }
    for (const b of part.blocks) blocks.push(b);
    drawing.add(part.blocks);
    if (first) show("reader");
    waiting = part.done < part.count;
    if (waiting) {
      say(`${part.done.toLocaleString()} of ${part.count.toLocaleString()} paragraphs`,
        { done: part.done, total: part.count });
      return;
    }
    timer.setWords(countWords(blocks));
    showMode(part.mode);
  },
  error({ id, reason }) {
    if (id !== asked) return;
    waiting = false;
    say("Could not lay out the text: " + reason, { error: true });
  },
};

function run() {
  if (!text.value.trim()) { say("Nothing to lay out yet."); return; }
  if (!worker) startWorker();
  waiting = true;
  blocks = drawing = null;
  if (text.value !== timedText) timer.forgetResult();
  timedText = text.value;
  timer.setWords(null);
  if (model === "failed") load();
  if (model === "ready") say("Parsing…");
  worker.postMessage({ type: "read", id: ++asked, text: text.value,
    width: Number($("width").value), mode: $("mode").value });
}

function show(which) {
  const reading = which === "reader";
  reader.hidden = !reading;
  editor.hidden = $("about").hidden = reading;
  $("toggle").textContent = reading ? "Edit" : "Lay out";
  syncTimer();
  if (reading) window.scrollTo(0, 0);
  else {
    if (waiting) {
      waiting = false;
      worker?.postMessage({ type: "stop" });
    }
    if (model === "ready") say("");
    text.focus();
  }
}

// Say what Auto decided, and what to do when a transcript has no speakers.
function showMode(used) {
  const mode = $("mode");
  mode.options[0].textContent = mode.value === "auto" ? `Auto (${used})` : "Auto";
  const lost = mode.value === "transcript" && !blocks.some((b) => b.speaker);
  say(lost ? "No speakers found. Start each turn with “Name: …”, or with the name and time on a line of their own (“Name 0:12”)." : "");
}

// --- Settings ---

// On a phone, shorter lines and smaller indents, so that few lines have to wrap.
const narrow = matchMedia("(max-width: 40rem)").matches;
const controls = {
  width: { def: narrow ? 36 : 48, apply: () => {} },
  step: { def: narrow ? 1 : 1.6, apply: (v) => root.style.setProperty("--step", v + "em") },
  size: { def: 19, apply: (v) => root.style.setProperty("--size", v + "px") },
};

for (const [name, c] of Object.entries(controls)) {
  const input = $(name), out = $(name + "-out");
  input.value = store.get(name, c.def);
  const sync = () => { out.textContent = input.value; c.apply(input.value); };
  sync();
  input.addEventListener("input", () => { sync(); store.set(name, input.value); });
}
// Line width changes where long lines split, so it needs a new parse.
let widthTimer;
$("width").addEventListener("input", () => {
  clearTimeout(widthTimer);
  widthTimer = setTimeout(() => { if (!reader.hidden) run(); }, 250);
});

/** A choice from a list that is kept across visits. */
function choice(id, apply) {
  const select = $(id);
  select.value = store.get(id, "auto");
  if (!select.value) select.value = "auto";
  select.addEventListener("change", () => { store.set(id, select.value); apply(select.value); });
}
choice("theme", (v) => {
  if (v === "auto") delete root.dataset.theme;
  else root.dataset.theme = v;
});
choice("mode", () => { if (!reader.hidden) run(); });

/** A switch that is kept across visits. `def` is how it stands on the first one. */
function toggle(id, apply, def = "0") {
  const box = $(id);
  box.checked = store.get(id, def) === "1";
  apply(box.checked);
  box.addEventListener("change", () => { store.set(id, box.checked ? "1" : "0"); apply(box.checked); });
}
toggle("guides", (on) => reader.classList.toggle("guides", on));

function syncTimer() {
  if ($("timer").checked && !reader.hidden) timer.start(); else timer.stop();
}
toggle("timer", () => {
  syncTimer();
  if (!reader.hidden) window.scrollTo(0, 0);
});

// Word colours: one switch for all, then one per kind (see src/cues.js). The
// names of the switches are drawn in their colour, so they double as a key.
const CUES = {
  connector: ["Connectors", "because, although, however"],
  negation: ["Negations", "not, never, without"],
  name: ["Names", "people, places, organisations"],
  number: ["Numbers", "figures and dates"],
  quote: ["Quotes", "quotations of up to eight words"],
  aside: ["Asides", "anything in brackets"],
};
const cuesOff = new Set(store.get("cuesOff", "").split(" ").filter(Boolean));
const syncColors = () => {
  const on = $("colors").checked;
  $("cue-options").hidden = !on;
  reader.dataset.cues = on ? Object.keys(CUES).filter((k) => !cuesOff.has(k)).join(" ") : "";
};
for (const [kind, [name, hint]] of Object.entries(CUES)) {
  const label = document.createElement("label"), box = document.createElement("input");
  const word = document.createElement("span");
  box.type = "checkbox";
  box.id = "cue-" + kind;
  box.checked = !cuesOff.has(kind);
  box.addEventListener("change", () => {
    if (box.checked) cuesOff.delete(kind); else cuesOff.add(kind);
    store.set("cuesOff", [...cuesOff].join(" "));
    syncColors();
  });
  word.textContent = name;
  word.style.setProperty("--swatch", `var(--c-${kind})`);
  label.title = hint;
  label.append(box, word);
  $("cue-options").append(label);
}
toggle("colors", syncColors, "1");

// The settings fold away, so they don't cover the text in a narrow window. On a
// phone they start folded.
function syncSettings(open) {
  $("controls").hidden = !open;
  $("settings").textContent = open ? "Hide settings" : "Settings";
  $("settings").setAttribute("aria-expanded", open);
}
syncSettings(store.get("settings", narrow ? "0" : "1") === "1");
$("settings").addEventListener("click", () => {
  const open = $("controls").hidden;
  syncSettings(open);
  store.set("settings", open ? "1" : "0");
});
new ResizeObserver(() => root.style.setProperty(
  "--header-h", document.querySelector("header").offsetHeight + "px")).observe(document.querySelector("header"));

// --- The text ---

// On a slow connection, somebody may have pasted a text before this script came.
if (text.value) store.set("text", text.value);
else text.value = store.get("text", "");
text.addEventListener("input", () => store.set("text", text.value));
text.addEventListener("paste", (e) => {
  const html = e.clipboardData?.getData("text/html");
  const md = html && htmlToDoc(html);
  if (!md) return; // plain text: let the browser paste it
  e.preventDefault();
  text.setRangeText(md, text.selectionStart, text.selectionEnd, "end");
  store.set("text", text.value);
});

$("toggle").addEventListener("click", () => (reader.hidden ? run() : show("editor")));
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && reader.hidden) run();
  if (e.key === "Escape" && !reader.hidden) show("editor");
});

// --- A text handed over by another page of this site ---
// The blog's "Open this post in the full tool" link puts a post in localStorage, as
// vstf.handoff = {text, title, back, at}, then comes here. It is read once, and not
// kept as the text of this page: the text somebody was working on comes back on the
// next visit.

function takeHandoff() {
  let handed;
  try {
    handed = JSON.parse(localStorage.getItem("vstf.handoff"));
    localStorage.removeItem("vstf.handoff");
  } catch {
    return null;
  }
  if (!handed || typeof handed.text !== "string" || !handed.text.trim()) return null;
  if (!(Date.now() - handed.at < 5 * 60 * 1000)) return null; // a stale one, left behind
  try {
    const back = new URL(handed.back, location.href);
    handed.back = back.origin === location.origin ? back.href : null;
  } catch {
    handed.back = null;
  }
  return handed;
}

const handed = takeHandoff();
if (handed) {
  text.value = handed.text;
  if (handed.back) {
    const a = document.createElement("a");
    a.id = "back";
    a.href = handed.back;
    a.textContent = "← Back to " + (handed.title ? "“" + handed.title + "”" : "the post");
    document.querySelector("header h1").after(a);
  }
}

$("toggle").disabled = false;
setUpNotes(reader);
setUpBook({ text, store, toDoc: htmlToDoc, run, edit: () => show("editor"),
  say: (message, error) => say(message, { error }) });
startWorker();
if (handed) run();
