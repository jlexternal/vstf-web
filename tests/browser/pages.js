// Puts the same texts into this page and into the page of the Python version (see
// tools/page_server.py), and compares what the two draw: the elements, and the place
// of every line. Also what they make of pasted web pages. Settings go in the address,
// such as ?colors=1&size=24.

const $ = (id) => document.getElementById(id);
const frames = ["python", "ours"].map($);
const pause = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (test, what) => {
  const end = performance.now() + 60000;
  while (!test()) {
    if (performance.now() > end) throw new Error("too slow: " + what);
    await pause(10);
  }
};
const json = async (path) => (await fetch(path)).json();

async function cascade(frame, text, { width, mode }) {
  const d = frame.contentDocument;
  const el = (id) => d.getElementById(id);
  // The settings of the two are not equally high, so one may need a scroll bar, which
  // takes some of the width, where the other doesn't.
  d.documentElement.style.overflowY = "scroll";
  if (el("editor").hidden) el("toggle").click();
  el("width").value = width;
  el("mode").value = mode;
  el("text").value = text;
  el("toggle").click();
  const busy = () => el("status").querySelector("progress") || el("status").textContent === "Parsing…";
  await until(() => (!el("reader").hidden && !busy()) || el("status").classList.contains("error"), text);
  const reader = el("reader");
  await pause(40); // until the names in a transcript know the height of the header
  const copy = reader.cloneNode(true);
  // An image that can't load takes up more or less space until the browser gives up.
  for (const img of reader.querySelectorAll("img")) img.style.display = "none";
  // Marks of the comparison in the Python version.
  for (const e of copy.querySelectorAll(".changed, .unchanged")) e.classList.remove("changed", "unchanged");
  for (const e of copy.querySelectorAll('[class=""]')) e.removeAttribute("class");
  const top = reader.getBoundingClientRect();
  return {
    html: copy.innerHTML,
    places: [...reader.querySelectorAll(".line, h1, h2, h3, th, td, .who, .when")].map((l) => {
      const r = l.getBoundingClientRect();
      return [r.left - top.left, r.top - top.top, r.width, r.height].map((v) => v.toFixed(2)).join(" ");
    }),
    status: el("status").textContent,
    auto: el("mode").options[0].textContent,
  };
}

function paste(frame, html) {
  const { document: d, DataTransfer: Data, ClipboardEvent: Paste } = frame.contentWindow;
  const text = d.getElementById("text");
  if (d.getElementById("editor").hidden) d.getElementById("toggle").click();
  text.value = "";
  const data = new Data();
  data.setData("text/html", html);
  text.dispatchEvent(new Paste("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  return text.value;
}

const PASTED = [
  "<h2>A heading</h2><p>Some <b>bold</b> text,<br>and more.</p><ul><li>one<li>two</ul><ol start=3><li>three<li>four</ol>",
  "<blockquote><p>They said so.</p></blockquote><p>10<sup>5</sup> people, the 4<sup>th</sup> time, x<sup>−2</sup></p>",
  '<figure><img src="https://example.org/a (1).png" alt="A [small] boat"><figcaption>A "boat"</figcaption></figure>',
  '<img data-src="//example.org/b.jpg" src="data:,"><img alt="none" src="blob:x"><img srcset="https://e.org/1.png 1x, https://e.org/2.png 2x">',
  "<table><caption>Prices</caption><tr><th>Fruit<th>Price<tr><td>Pear|apple<td>3<tr><td colspan=2>Sold out</table>",
  "<table><tr><td rowspan=2>a<td>1<tr><td>2</table><table role=presentation><tr><td>x<td>y</table>",
  "<p>plain</p><script>no()</" + "script><nav><p>menu</p></nav><p></p>",
  'plain <a href="https://e.org/a (1)|b">a link</a>, and <a href="mailto:a@b.org"> mail </a>',
  '<p>Wow!<a href="https://e.org">x</a> <a href="/rel">rel</a> <a href="#top">top</a> <a href="javascript:no()">js</a></p>',
  '<p>It ended.<sup><a href="https://e.org/#1">[1]</a></sup> Then<sup><a href="https://e.org/#2">2</a></sup> a <a href="https://e.org/h">half ] bracket</a></p>',
  '<a href="https://e.org/card"><h3>Title</h3><p>Some text<br>more</p></a> after <a href="https://e.org/pic"><img src="https://e.org/p.png" alt="p"></a>',
  '<table><tr><th>A<th>B<tr><td><a href="https://e.org/1?x=1|2">one</a>!<a href="https://e.org/2">two</a><td>5<sup><a href="https://e.org/n">3</a></sup></table>',
  "just <i>text</i>",
];

async function main() {
  localStorage.clear(); // the two share it, as they come from one address
  const settings = { view: "new", ...Object.fromEntries(new URLSearchParams(location.search)) };
  for (const [k, v] of Object.entries(settings)) localStorage.setItem("vstf." + k, v);
  frames[0].src = "/python/";
  frames[1].src = "/index.html";
  await until(() => frames.every((f) => f.contentDocument?.getElementById("toggle") && f.contentDocument.readyState === "complete"), "start");
  const result = { pages: 0, lines: 0, pasted: 0, different: [] };
  const { sets } = await json("/tests/key/manifest.json");
  for (const name of Object.keys(sets).filter((k) => k !== "forced")) {
    const { units } = await json(`/tests/key/lines/${name}.json`);
    for (const { file, item, width, mode = "auto" } of units) {
      if (width < 24) continue; // the slider starts there
      const content = await (await fetch(`/tests/texts/${file}`)).text();
      const text = item === undefined ? content : JSON.parse(content)[item];
      if (!text.trim()) continue;
      const [a, b] = [await cascade(frames[0], text, { width, mode }), await cascade(frames[1], text, { width, mode })];
      result.pages += 1;
      result.lines += a.places.length;
      for (const k of Object.keys(a)) {
        const [x, y] = [String(a[k]), String(b[k])];
        if (x === y) continue;
        let at = 0;
        while (x[at] === y[at]) at += 1;
        const part = (t) => t.slice(Math.max(0, at - 60), at + 120);
        result.different.push({ file, item, width, mode, what: k, python: part(x), ours: part(y) });
      }
      $("out").textContent = `${result.pages} pages, ${result.different.length} different`;
    }
  }
  for (const html of PASTED) {
    const [a, b] = frames.map((f) => paste(f, html));
    result.pasted += 1;
    if (a !== b) result.different.push({ html, python: a, ours: b });
    if (!a && html !== PASTED.at(-1)) result.different.push({ html, problem: "nothing was pasted" });
  }
  return result;
}

main().then(
  (result) => { window.result = result; $("out").textContent = JSON.stringify(result, null, 1); },
  (e) => { window.result = { error: String(e) }; $("out").textContent = "Failed: " + e.stack; },
);
