// Reading timer: from the moment the start line passes the middle of the reading
// area until the end line does. It stands still while the page is in the
// background, and scrolling back to the top starts over.

const $ = (id) => document.getElementById(id);
const TOO_FAST = 1200; // words a minute: scrolled through, not read

const clockText = (ms) => {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600);
  const two = (v) => String(v).padStart(2, "0");
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};
const wordsText = (n) => `${n.toLocaleString()} word${n === 1 ? "" : "s"}`;

let state = "off"; // or "ready", "running", "done"
let words = null; // null until the whole text is there
let began = 0, away = 0, ticking = 0;

function set(next, at = performance.now()) {
  clearInterval(ticking);
  state = next;
  const clock = $("clock"), running = state === "running";
  if (state === "ready") {
    $("result").textContent = "";
    $("result-detail").textContent = "Scroll past this line to stop the timer.";
  }
  if (running) {
    began = at;
    away = document.hidden ? at : 0;
    const tick = () => { clock.textContent = clockText((away || performance.now()) - began); };
    tick();
    ticking = setInterval(tick, 250);
  }
  if (state === "done") {
    const ms = at - began, speed = Math.round(words / (ms / 60000));
    const read = speed <= TOO_FAST;
    $("result").textContent = read ? `${speed} words per minute` : "Too fast to measure";
    $("result-detail").textContent = `${wordsText(words)} in ${clockText(ms)}. Scroll back to the top to start again.`;
    clock.textContent = read ? `${speed} wpm` : "";
    if (read) $("gate-last").textContent = `Last reading: ${speed} words per minute`;
  }
  clock.classList.toggle("on", running);
  clock.hidden = !running && state !== "done";
}

export const timer = {
  /** Show the start line, and wait for the reader to pass it. */
  start() {
    $("gate-start").hidden = false;
    $("gate-end").hidden = words === null;
    set("ready");
  },
  stop() {
    $("gate-start").hidden = $("gate-end").hidden = true;
    set("off");
  },
  /** How many words the text has, or null while it is still being worked out. The
   * reader can start before that: the end line comes with the number. */
  setWords(n) {
    words = n;
    $("gate-words").textContent = n === null ? "Still counting the words…" : wordsText(n);
    $("gate-end").hidden = state === "off" || n === null;
  },
  forgetResult() {
    $("gate-last").textContent = "";
  },
};

window.addEventListener("scroll", () => {
  if (state === "off") return;
  const now = performance.now();
  const middle = (document.querySelector("header").offsetHeight + window.innerHeight) / 2;
  const passed = (id) => $(id).getBoundingClientRect().top < middle;
  if (!passed("start-line")) { if (state !== "ready") set("ready"); return; }
  if (state === "ready") set("running", now);
  if (state === "running" && words !== null && passed("end-line")) set("done", now);
}, { passive: true });

document.addEventListener("visibilitychange", () => {
  if (state !== "running") return;
  const now = performance.now();
  if (document.hidden) away = now;
  else if (away) { began += now - away; away = 0; }
});
