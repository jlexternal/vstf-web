# vstf-web

A reading page that lays out English sentences by their grammar: each phrase gets a
line, indented under the word it belongs to.

    We examined
        whether the layout
            of a sentence

It runs entirely in the browser, in plain JavaScript without libraries. To find the
grammar it uses the trained model `en_core_web_sm` 3.8.0 of
[spaCy](https://spacy.io), rewritten so that it gives exactly the same words, tags,
parse and sentences as spaCy itself. The layout rules come from vstf, a program in
Python that is not published.

## Trying it

    python3 -m http.server 8770 --bind 127.0.0.1

Then open http://localhost:8770 and paste a text or a web page. It needs a recent
browser: Safari 16.4, Chrome 111 or Firefox 114, or later. Opening `index.html` as a
file doesn't work.

"Open book" reads an EPUB file, chapter by chapter, unless it is copy-protected.

Point at the number of a footnote, or tap it, to read the note.

## Your text

- The text is not sent anywhere. The page's security rule (at the top of `index.html`)
  lets it reach only its own site, and the images of an article.
- Those images come from the sites they are on, which see that somebody loads them.
- The text and the settings stay in the browser's storage until you replace them, so
  that they are there on the next visit. Other pages at the same address (for GitHub
  Pages: all pages of the same account) can read that storage.
- A book is opened in the browser too, and kept in its storage until "Close book".
- The model file (6.9 MB) is downloaded once and kept in the browser's storage.

## What to expect

The model was trained mostly on news, talk and web text, and is right about 90% of the
time when it says which word belongs to which. So some lines will break in the wrong
place. It knows only English.

## Using it from a program

    import { Vstf } from "./src/vstf.js";

    const vstf = new Vstf(buffer); // the model file, as an ArrayBuffer
    const { mode, blocks } = vstf.read({ text, width: 48, mode: "auto" });

This returns what the local server of vstf returns, except that a text block has
`sentences` where the server has `rows` with two versions to compare. A sentence is
a list of lines, a line is `{level, runs}`, and a run is its text followed by its
cues: `["not", "negation"]`. A line with links also has `hrefs`, the address of each
run. See `src/vstf.js` for the other kinds of block.

## Checking it against spaCy

`tests/texts` holds texts that are either written for this purpose or long in the
public domain. `tests/key` holds what spaCy makes of them at every stage, and the
finished pages of the Python version of vstf (commit 7381dbe).

To repeat the check, with [uv](https://docs.astral.sh/uv/) and Node 22 or later:

    cd tools
    uv run python export_model.py        # the file in model/
    uv run python export_model.py --half # the same in half precision, in build/
    uv run python answer_key.py          # what spaCy and vstf make of the texts
    cd ..
    npm test                             # every stage against spaCy
    cd tools
    uv run python heldout.py             # many more texts, found on a Mac
    uv run python heldout_pages.py       # vstf's finished pages for them
    cd ..
    node tests/agreement.js f32          # how often the two agree
    node tests/agreement.js f16          # the same in half precision
    node tests/near_ties.js              # why half precision differs
    node tests/pages.js                  # how often finished pages agree

`answer_key.py`, `heldout_pages.py` and `page_server.py` need the Python version of
vstf, so without it only a part can be repeated. Give its `src` folder to
`answer_key.py` with `--reference`. The same texts can be checked in a browser worker
(`python3 -m http.server 8770 --bind 127.0.0.1`, then open `/tests/browser/`) and
in Safari's engine (see `tests/safari-engine.js`). To compare the page itself with the
Python version's, run `uv run python page_server.py` in `tools` and open
http://localhost:8771/tests/browser/pages.html. The tests for reading books and notes run in a
browser only: `/tests/browser/epub.html`.

## Results

Measured on an Apple M1 Max. Each text goes from plain text to parse.

| | Full precision | Half precision |
|---|---|---|
| Model file (with gzip) | 6.9 MB (6.2 MB) | 3.6 MB (3.1 MB) |
| Answer key: 407 texts, 28,490 words | no difference | 12 texts differ |
| Held-out: 14,405 texts, 490,073 words | no difference | 160 texts differ |

The page uses the full-precision file, because it matches spaCy exactly.

Half precision never splits words differently. Each of its 172 changed texts
starts with a choice between two scores that are less than 0.006 apart at full
precision, where a usual choice has a gap of about 6.

Full precision is not bit for bit the same as spaCy: scores differ by up to
0.000023, so a closer tie than any met so far could still come out differently.

Finished pages, compared with the Python version at full precision: no difference
in the 243 pages of the answer key, nor in 26,085 held-out texts with 638,808
lines. About a sixth of those lines come from real files; the rest from random
documents and strings.

The page draws the same as that of the Python version, in Chrome 158 and in Safari's
engine: no difference in 225 texts with 5,734 lines, headings and cells, nor in 8
pasted web pages. After links were added this was repeated in Chrome only: no
difference in 225 texts with 5,796 lines, nor in 13 pasted web pages. Narrow screens are different on purpose: there the settings start
folded, lines and indents start shorter, and what doesn't fit on a line hangs far in.

Speed on ordinary prose, in words per second, warmed up: Node 24 about 4,450,
Safari's engine 5,200. The layout takes about 2% of the time. (A Node for Intel
processors reaches only half of this on this Mac.)

An article of 20,657 words, on a first visit and with the model already there: the
first lines after 0.15 seconds and the last after 6.5 in Chrome, and 0.17 and 5.3 in
Safari in the iPhone simulator, which is as fast as the Mac. Both keep drawing about
60 times a second meanwhile. A real phone and Firefox have not been tried.

## How it works

| File | What it does |
|------|--------------|
| `src/tokenizer.js` | splits text into words |
| `src/features.js`, `src/hash.js` | turn each word into rows of the model |
| `src/network.js` | word vectors, and scores for tags and parser moves |
| `src/parser.js` | builds the tree and finds the sentences |
| `src/rules.js` | spaCy's tag rules, which run last |
| `src/characters.js` | Python's idea of letters, digits, lower case and patterns |
| `src/pipeline.js` | all of these, from text to parse |
| `src/tokens.js` | the parse as linked words |
| `src/cascade.js` | breaks, indents and cuts the lines |
| `src/cues.js` | finds the words to colour |
| `src/units.js` | finds what stays on one line, and where no sentence can start |
| `src/markers.js` | takes out list markers such as "a)" before the parse |
| `src/document.js`, `src/table.js` | headings, lists, quotes, images and tables |
| `src/links.js` | takes out links before the parse, and puts them back on the lines |
| `src/transcript.js` | who speaks, and when |
| `page/epub.js`, `page/book.js` | read a book, and show the list of its chapters |
| `page/notes.js` | finds the notes of a page or a book, and shows them at their marks |
| `src/vstf.js` | everything, from text to finished page |
| `page/page.js` | the page: settings, text, messages |
| `page/worker.js` | does the work in the background, and sends finished paragraphs |
| `page/model.js` | downloads, checks and stores the model file |
| `page/blocks.js` | draws the finished paragraphs |
| `page/paste.js` | keeps the structure of a pasted web page |
| `page/timer.js` | the reading timer |

The files from `cascade.js` to `transcript.js` follow the Python files of the same
names, function by function. A change to one has to be made in the other too; then run
`answer_key.py` and `npm test` again.

## Licences

The code is under the MIT licence (`LICENSE`). The model, spaCy, Thinc and the Unicode
tables have their own, in `NOTICES.txt`.
