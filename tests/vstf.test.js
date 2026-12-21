// The tests that the Python version of vstf has for its layout, tables, list markers
// and transcripts, with the same texts and the same expectations.
//
// Left out, because they test things that are not here: the standalone HTML page,
// bold word starts, and the comparison of two versions.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { Vstf } from "../src/vstf.js";
import { asText } from "./as_text.js";
import { modelBuffer } from "./key.js";

const vstf = new Vstf(modelBuffer());
const { documents, cascade } = vstf;
const textOf = (line) => line.runs.map((run) => run[0]).join("");

/** Paragraphs, each a list of sentences of lines {text, level, runs}. */
const paragraphs = (text, width) =>
  text
    .split(/\n\n+/)
    .map((p) =>
      cascade.read(p, width).map((lines) => lines.map((ln) => ({ ...ln, text: textOf(ln) }))),
    );
const linesOf = (text, width) => paragraphs(text, width).flat(2);
const layout = (text) =>
  paragraphs(text).flatMap((p) => p.map((lines) => lines.map((ln) => [ln.level, ln.text])));
const find = (lines, start) => {
  const line = lines.find((ln) => ln.text.startsWith(start));
  assert.ok(line, `no line starts with "${start}"`);
  return line;
};

const SAMPLES = [
  "The students who had finished their homework went to the library " +
    "to read books about ancient history.",
  "When the rain finally stopped, the children ran outside and played " +
    "in the puddles that had formed along the street.",
  "The report, which was published last year by researchers at the university, " +
    "argues that reading comprehension improves when text is formatted " +
    "according to its grammatical structure.",
  'She said, "We will leave (if it rains) before noon."',
  "Stop.",
];

describe("lines", () => {
  test("keeps every word in order", () => {
    for (const text of SAMPLES) {
      const joined = linesOf(text).map((ln) => ln.text).join(" ");
      assert.deepEqual(joined.split(/\s+/), text.split(/\s+/));
    }
  });

  test("no empty or punctuation-only lines", () => {
    for (const text of SAMPLES) {
      for (const ln of linesOf(text)) assert.match(ln.text, /[\p{L}\p{N}]/u);
    }
  });

  test("modifiers indent under their head", () => {
    const lines = linesOf(SAMPLES[2]);
    assert.equal(find(lines, "The report").level, 0);
    assert.ok(find(lines, "which was published").level > 0);
    assert.ok(find(lines, "at the university").level > find(lines, "by researchers").level);
    assert.equal(find(lines, "argues").level, 0);
  });

  test("a fronted clause indents under the main clause", () => {
    const lines = linesOf(SAMPLES[1]);
    assert.equal(find(lines, "When the rain").level, 1);
    assert.equal(find(lines, "the children").level, 0);
  });

  test("coordination starts with the conjunction at the same level", () => {
    const lines = linesOf(SAMPLES[1]);
    assert.equal(find(lines, "and played").level, find(lines, "the children").level);
  });

  test("long lines are split", () => {
    const text =
      "The committee carefully considered every single objection that the " +
      "neighbourhood association had raised.";
    const wide = linesOf(text, 200);
    const narrow = linesOf(text, 30);
    const longest = (lines) => Math.max(...lines.map((ln) => ln.text.length));
    assert.ok(narrow.length > wide.length);
    assert.ok(longest(narrow) < longest(wide));
  });

  test("paragraphs and sentences", () => {
    const result = paragraphs("One sentence here. And another one.\n\nA second paragraph.");
    assert.deepEqual(result.map((p) => p.length), [2, 1]);
  });

  test("as text", () => {
    assert.ok(asText(vstf.read({ text: `${SAMPLES[0]} <b>` })).startsWith("The students"));
  });

  test("a resumed clause keeps its indent", () => {
    const lines = linesOf(
      "The committee did not approve the plan, because Maria Lopez " +
        "(who had read it twice) found 14 errors.",
    );
    assert.equal(find(lines, "found 14").level, find(lines, "because Maria").level);
  });

  test("a clause is not joined to a lone verb", () => {
    assert.deepEqual(layout("Nobody in the room objected, although three members never replied."), [
      [
        [0, "Nobody in the room objected,"],
        [1, "although three members never replied."],
      ],
    ]);
  });

  test("a verb returns to its subject", () => {
    const [lines] = layout("The old house at the end of the street collapsed.");
    assert.deepEqual(lines[0], [0, "The old house"]);
    assert.deepEqual(lines.at(-1), [0, "collapsed."]);
  });

  test("no line starts inside a word", () => {
    for (const [text, word] of [
      ["His focus wasn't on state action but on individual action.", "wasn't"],
      ["They can’t on any account leave the old building.", "can’t"],
      ["This is gonna destroy the economy of the whole country.", "gonna"],
      ["So let's get to work on the house by the river.", "let's"],
    ]) {
      for (const width of [48, 20]) {
        const lines = linesOf(text, width).map((ln) => ln.text);
        assert.ok(lines.some((ln) => ln.split(" ").includes(word)), lines.join(" / "));
      }
    }
  });

  test("a hyphenated word starts its phrase", () => {
    for (const word of ["re-extending", "pre-extending", "re–extending", "cross-checking"]) {
      const lines = linesOf(`We kept ${word} the set of rules.`).map((ln) => ln.text);
      assert.deepEqual(lines, ["We kept", `${word} the set`, "of rules."]);
    }
    const lines = linesOf("They bought a state-of-the-art engine for the old boat.");
    assert.ok(lines[0].text.includes("state-of-the-art"), lines[0].text);
  });

  test("a long dash still parts two phrases", () => {
    const lines = linesOf("He left the house—and the garden was empty again.").map((ln) => ln.text);
    assert.equal(lines[1], "and the garden was empty again.");
  });

  test("not still goes with what follows", () => {
    const lines = linesOf("He was not on the list of guests.").map((ln) => ln.text);
    assert.deepEqual(lines.slice(0, 2), ["He was", "not on the list"]);
  });

  test("names stay on one line", () => {
    for (const name of [
      "Future of Humanity Institute",
      "University of Oxford",
      "Centers for Disease Control and Prevention",
      "Department of Health and Human Services",
      "Massachusetts Institute of Technology",
      "University of Texas at Austin",
    ]) {
      const lines = linesOf(`She worked with staff at the ${name} for many years.`);
      assert.ok(lines.some((ln) => ln.text.includes(name)), name);
    }
  });

  test('other phrases with "of" still break', () => {
    for (const [text, start] of [
      ["The people of France elected a new president.", "of France"],
      ["A group of Americans visited the museum.", "of Americans"],
      ["They met near the town of Geneva yesterday.", "of Geneva"],
    ]) {
      assert.ok(find(linesOf(text), start).level > 0, text);
    }
  });
});

describe("documents", () => {
  const DOC = `# Why formatting matters

The report argues that reading improves
when text follows its structure.

![A reader](https://example.com/a.jpg "Readers in the study")
![tracker](javascript:alert(1))
- First point about short lines.
2) Second point,
continued here.
> Quoted text
> on two lines.
`;

  test("blocks", () => {
    const blocks = documents.read(DOC);
    assert.deepEqual(
      blocks.map((b) => b.kind),
      ["h", "p", "img", "img", "li", "li", "quote"],
    );
    const [h, p, img, bad, li1, li2, quote] = blocks;
    assert.deepEqual([h.level, h.text], [1, "Why formatting matters"]);
    assert.ok(p.text.endsWith("when text follows its structure."));
    assert.deepEqual(
      [img.src, img.alt, img.caption],
      ["https://example.com/a.jpg", "A reader", "Readers in the study"],
    );
    assert.equal(bad.src, ""); // only http(s) images are kept
    assert.deepEqual([li1.marker, li2.marker], ["•", "2."]);
    assert.equal(li2.text, "Second point, continued here.");
    assert.equal(quote.text, "Quoted text on two lines.");
  });

  test("only text blocks are cascaded", () => {
    for (const b of vstf.read({ text: DOC }).blocks) {
      assert.equal(Boolean(b.sentences?.length), ["p", "li", "quote"].includes(b.kind));
    }
    assert.ok(asText(vstf.read({ text: DOC })).includes("[image: Readers in the study]"));
  });
});

describe("links", () => {
  const shown = (parts) => parts.filter((part) => part[1]);
  const { links } = documents;

  test("taken out and found again", () => {
    const source = links.takeOut("> See [the  report](https://a.org/x_(y)), [p. 2](#two).");
    assert.equal(source.text, "> See the  report, p. 2.");
    const text = "See the report, p. 2.";
    assert.deepEqual(links.cut(text, source.within(text).links)[0], [
      ["See ", ""], ["the report", "https://a.org/x_(y)"], [", p. 2.", ""],
    ]);
  });

  test("lost text moves the link", () => {
    const source = links.takeOut("One (a) two 😀 [three](https://a.org) four");
    const lines = "One two 😀 three four";
    const found = links.follow(source.within(source.text).links, source.text, lines);
    assert.deepEqual(shown(links.cut(lines, found)[0]), [["three", "https://a.org"]]);
  });

  test("the layout is the same without links", () => {
    const text = "He wasn't sure that the campaign by the health workers had ended it.";
    const marked = text.replace("n't sure that the campaign by the", "[$&](https://a.org)");
    const [a] = vstf.read({ text }).blocks;
    const [b] = vstf.read({ text: marked }).blocks;
    const plain = ({ sentences }) =>
      sentences.map((s) => s.map((ln) => [ln.level, ln.runs.map((r) => r[0]).join("")]));
    assert.deepEqual(plain(a), plain(b));
    assert.ok(b.sentences.flat().filter((ln) => ln.hrefs).length > 1);
    assert.ok(a.sentences.flat().every((ln) => !ln.hrefs));
  });

  test("speakers with links", () => {
    const text = "[Ana](https://a.org): Hi, [look](https://b.org).\nBo: No.\nAna: Yes.\nBo: Fine.";
    const blocks = documents.read(text, "auto");
    assert.deepEqual(blocks.map((b) => b.speaker), ["Ana", "Bo", "Ana", "Bo"]);
    assert.deepEqual(blocks.flatMap((b) => b.links.map((k) => k.href)), ["https://b.org"]);
  });
});

describe("word colours", () => {
  /** The marked stretches, by kind. */
  const cues = (text) => {
    const out = {};
    for (const { runs } of linesOf(text)) {
      for (const [words, ...kinds] of runs) for (const k of kinds) (out[k] ??= []).push(words);
    }
    return out;
  };

  test("connectors join clauses, not nouns", () => {
    const marked = cues(
      "When it rained, we ate salt and pepper. However, I know that he left " +
        "because he was tired and wanted sleep.",
    );
    assert.deepEqual(marked.connector, ["When", "However", "because", "and"]);
    assert.ok(!("connector" in cues("When did it stop?")));
  });

  test("negations cover the whole word", () => {
    const marked = cues("They didn't pay, and we cannot appeal without them.");
    assert.deepEqual(marked.negation, ["didn't", "cannot", "without"]);
  });

  test("names, numbers and dates", () => {
    const marked = cues("Maria Lopez paid $1,200 in June 2019, or 15% more.");
    assert.deepEqual(marked.name, ["Maria Lopez"]);
    assert.deepEqual(marked.number, ["$1,200", "June 2019", "15%"]);
  });

  test("asides and short quotations", () => {
    const marked = cues('The plan (which did not work) was "a useful draft" (or so.');
    assert.deepEqual(marked.aside, ["(which did", "not", "work)"]); // the unclosed bracket is left alone
    assert.deepEqual(marked.negation, ["not"]);
    assert.deepEqual(marked.quote, ['"a useful draft"']);
    const long = "She said “we will all leave the house before noon on that day” again.";
    assert.ok(!("quote" in cues(long)));
  });
});

describe("list markers", () => {
  const takeOut = (text) => cascade.markers.takeOut(text);
  const found = (text) => takeOut(text)[1].map((m) => m.text);

  test("takes out a run", () => {
    const [clean, markers] = takeOut("It is a) cheap and b) fast.");
    assert.equal(clean, "It is cheap and fast.");
    assert.deepEqual(
      markers.map((m) => clean.slice(m.at).split(" ")[0]),
      ["cheap", "fast."],
    );
    assert.deepEqual(markers.map((m) => m.first), [true, false]);
  });

  test("styles", () => {
    for (const [text, expected] of [
      ["It is (1) cheap and (2) fast.", ["(1)", "(2)"]],
      ["It is (i) cheap, (ii) fast, (iii) new.", ["(i)", "(ii)", "(iii)"]],
      ["1) Do a) this, b) that. 2) Stop.", ["1)", "a)", "b)", "2)"]],
      ["b) The second option is to buy.", ["b)"]],
    ]) {
      assert.deepEqual(found(text), expected, text);
    }
  });

  test("lookalikes are left alone", () => {
    for (const text of [
      "See the table (appendix a) and the rest b) below.",
      "(In case a) we leave, (in case b) we stay.",
      "Step 1) Open the door. Step 2) Close it.",
      "Send one (1) copy and two (2) signed forms.",
      "Both (a) and (b) apply here.",
      "He turned 5) maybe.",
      "The function f(a) calls g(b) twice.",
    ]) {
      assert.deepEqual(takeOut(text), [text, []]);
    }
  });

  test("a run inside a bracket", () => {
    assert.deepEqual(found("(We left as a) it rained. b) it blew!)"), ["a)", "b)"]);
  });

  test("a marker stays with its item", () => {
    const [first, second] = layout(
      '(We say "in some cases" because a) there is some overlap in these ' +
        "principles, so counting each would include some double counting. " +
        "b) donors may not reach a full impact boost in all cases.)",
    );
    assert.deepEqual(first[0], [0, "(We say"]);
    assert.deepEqual(first[2], [1, "because a) there is some overlap"]);
    assert.ok(second[0][1].startsWith("b) donors may not reach"));
  });

  test("items after a colon are level under it", () => {
    assert.deepEqual(layout("You need three things: a) rent, b) food, and c) a warm coat."), [
      [
        [0, "You need three things:"],
        [1, "a) rent,"],
        [1, "b) food,"],
        [1, "and c) a warm coat."],
      ],
    ]);
  });

  test("whole sentences after a colon", () => {
    assert.deepEqual(
      layout("Two remain: (a) The model is slow. (b) The model is wrong. Wait."),
      [
        [
          [0, "Two remain:"],
          [1, "(a) The model is slow."],
        ],
        [[1, "(b) The model is wrong."]],
        [[0, "Wait."]],
      ],
    );
  });

  test("items inside a sentence are level", () => {
    const [lines] = layout(
      "The committee asked whether (1) the money had been spent, (2) the work " +
        "had been finished, and (3) the results had been published.",
    );
    assert.deepEqual(lines.map(([level]) => level), [0, 1, 1, 1]);
  });

  test("no word is lost", () => {
    for (const text of [
      "You need: a) rent b) food c) a coat.",
      "1) a) Go home. b) Stay. 2) Wait.",
      "They are: (a) bracketed strings, and (b) 2-dimensional trees.",
      '"1) Go," she said, "2) come back."',
    ]) {
      assert.equal(linesOf(text).map((ln) => ln.text).join(" "), text);
    }
  });
});

describe("tables", () => {
  const MARKDOWN = [
    "Deaths by place:",
    "| Country | Deaths | Note |",
    "|---|---|:-:|",
    "| India | 5,000,000 | [map](https://example.com) |",
    "| Egypt \\| Nile |  | <b>",
    "Table: Deaths by country",
    "The last case was in 1977.",
  ].join("\n");
  const only = (text) => {
    const blocks = documents.read(text);
    assert.deepEqual(blocks.map((b) => b.kind), ["table"]);
    return blocks[0].table;
  };

  test("Markdown", () => {
    const [before, { table }, after] = documents.read(MARKDOWN);
    assert.deepEqual([before.kind, after.kind], ["p", "p"]);
    assert.deepEqual(table, {
      header: ["Country", "Deaths", "Note"],
      rows: [
        ["India", "5,000,000", "map"],
        ["Egypt | Nile", "", "<b>"],
      ],
      align: ["left", "right", "center"],
      caption: "Deaths by country",
    });
  });

  test("tabs keep empty cells", () => {
    const t = only("Country\tDeaths\tYear\nIndia\t5\t1974\nEgypt\t\t1950");
    assert.deepEqual(t.header, ["Country", "Deaths", "Year"]);
    assert.deepEqual(t.rows[1], ["Egypt", "", "1950"]);
  });

  test("a first row of numbers is not a header", () => {
    const t = only("India\t5\nEgypt\t3");
    assert.deepEqual(t.header, []);
    assert.equal(t.rows.length, 2);
  });

  test("uneven rows lose nothing", () => {
    const t = only("| a | b |\n|---|---|\n| 1 |\n| 2 | 3 | 4 |");
    assert.deepEqual(t.rows, [
      ["1", "", ""],
      ["2", "3", "4"],
    ]);
    assert.deepEqual(t.header, ["a", "b", ""]);
  });

  test("lookalikes stay text", () => {
    for (const text of [
      "\tAn indented paragraph.\n\tAnother one.",
      "1.\tFirst\n2.\tSecond",
      "A line with a | pipe in it.\nAnd one more line.",
      "One\tsingle line with a tab.",
    ]) {
      assert.ok(documents.read(text).every((b) => b.kind !== "table"), text);
    }
  });

  test("as text and in the output", () => {
    const page = vstf.read({ text: MARKDOWN });
    assert.ok(asText(page).includes("India         5,000,000"));
    assert.deepEqual([page.blocks[1].kind, page.blocks[1].rows.length], ["table", 2]);
  });

  test("a numbered list has one dot", () => {
    assert.deepEqual(documents.read("1. One\n2) Two").map((b) => b.marker), ["1.", "2."]);
  });
});

describe("transcripts", () => {
  const turns = (text) =>
    documents.transcripts.split(text).map((t) => [t.speaker, t.time, t.text]);

  test("name and colon", () => {
    assert.deepEqual(
      turns("ANA SILVA: How?\nDr. Lee (CEO): Slowly.\n\nVery slowly.\n\nANA SILVA: Ah."),
      [
        ["ANA SILVA", "", "How?"],
        ["Dr. Lee (CEO)", "", "Slowly.\n\nVery slowly."],
        ["ANA SILVA", "", "Ah."],
      ],
    );
  });

  test("times", () => {
    for (const text of [
      "Ana Silva  0:03\nHow?\n\nJun Lee  1:02:15\nSlowly.",
      "[00:03] Ana Silva: How?\n[01:02:15] Jun Lee: Slowly.",
      "Ana Silva (0:03): How?\nJun Lee (1:02:15): Slowly.",
      "Ana Silva\n(00:00:03)\nHow?\n\nJun Lee\n(01:02:15)\nSlowly.",
    ]) {
      assert.deepEqual(
        turns(text),
        [
          ["Ana Silva", "0:03", "How?"],
          ["Jun Lee", "1:02:15", "Slowly."],
        ],
        text,
      );
    }
  });

  test("subtitles are joined into sentences", () => {
    const text =
      "WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\n<v Ana Silva>So how did it</v>\n\n" +
      "2\n00:00:04.000 --> 00:00:06.000\n<v Ana Silva>start?</v>\n\n" +
      "3\n00:00:07.000 --> 00:00:09.000\n<v Jun Lee>Slowly.</v>";
    assert.deepEqual(turns(text), [
      ["Ana Silva", "0:01", "So how did it\nstart?"],
      ["Jun Lee", "0:07", "Slowly."],
    ]);
  });

  test("a known speaker inside a line", () => {
    const got = turns("ANA: One. JUN: Two. ANA: Three.\nJUN: Four.");
    assert.deepEqual(got.map(([s]) => s), ["ANA", "JUN", "ANA", "JUN"]);
  });

  test("text before the first label has no speaker", () => {
    assert.equal(turns("Interview, 4 May\n\nANA: Hi.")[0][0], "");
  });

  test("other colons are not speakers", () => {
    const got = turns("ANA: Hi.\n\nNote: the tape stops here at 10:30.\n\nANA: Back.");
    assert.deepEqual(got.map(([s]) => s), ["ANA", "ANA"]);
  });

  test("auto", () => {
    for (const [text, expected] of [
      ["ANA: One.\nJUN: Two.\nANA: Three.\nJUN: Four.", true],
      ["Q: What?\nA: This.\nQ: Why?\nA: Because.", true],
      ["Cell: the unit of life.\n\nAtom: the unit of matter.", false],
      ["Update: it works.\n\nUpdate: it fails.\n\nNote: a.\n\nNote: b.", false],
      ["Two things matter: the price and the date. He said: go.", false],
    ]) {
      assert.equal(documents.transcripts.is(text), expected, text);
    }
  });

  test("the reader's choice wins over auto", () => {
    const text = "ANA: One.\nJUN: Two.\nANA: Three.\nJUN: Four.";
    assert.equal(documents.chooseMode(text), "transcript");
    assert.equal(documents.chooseMode(text, "article"), "article");
    assert.equal(documents.read(text)[0].speaker, undefined);
    assert.throws(() => documents.chooseMode(text, "poem"), RangeError);
  });

  test("labels are not cascaded", () => {
    const page = vstf.read({
      text: "ANA: Dogs bark.\nJUN (0:40): Cats sleep.\n\nThey do.",
      mode: "transcript",
    });
    assert.deepEqual(page.blocks.map((b) => b.speaker), ["ANA", "JUN", "JUN"]);
    assert.deepEqual(page.blocks.map((b) => b.turn), [1, 2, 2]);
    assert.equal(
      asText(page),
      "[ANA]\nDogs bark.\n\n\n[JUN  0:40]\nCats sleep.\n\n\nThey do.\n",
    );
  });
});
