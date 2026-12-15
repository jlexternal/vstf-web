// spaCy's parser (arc_eager.pyx, _state.pxd, nonproj.pyx). It reads the words from
// left to right with a stack, and at each step takes the best move that is allowed:
//
//   S  shift: put the next word on the stack
//   D  reduce: take the top word off the stack, or put it back if it has no head
//   L  left arc: the next word is the head of the top word
//   R  right arc: the top word is the head of the next word
//   B  break: the word after the next one starts a sentence

class State {
  /** @param starts per word: 1 starts a sentence, -1 must not, 0 not known */
  constructor(starts) {
    this.starts = Int8Array.from(starts);
    this.length = starts.length;
    this.stack = [];
    this.returned = []; // words put back from the stack, the next one last
    this.next = 0; // the first word that was never on the stack
    this.unshiftable = new Uint8Array(this.length);
    this.heads = new Int32Array(this.length).fill(-1);
    this.labels = new Array(this.length).fill("");
    this.left = new Map(); // head -> its children to the left, newest last
    this.right = new Map();
  }

  /** The word at depth i of the stack, or -1. */
  S(i) {
    return this.stack[this.stack.length - 1 - i] ?? -1;
  }

  /** The word at place i of what is still to be read, or -1. */
  B(i) {
    const back = this.returned.length;
    if (i < back) return this.returned[back - 1 - i];
    const word = this.next + i - back;
    return word < this.length ? word : -1;
  }

  get unread() {
    return this.length - this.next + this.returned.length;
  }

  get done() {
    return this.stack.length === 0 && this.unread === 0;
  }

  isStart(word) {
    return word >= 0 && this.starts[word] === 1;
  }

  /** The eight words that the network looks at. */
  positions(out) {
    const b0 = this.B(0);
    const s0 = this.S(0);
    out[0] = b0;
    out[1] = this.B(1);
    out[2] = s0;
    out[3] = this.S(1);
    out[4] = this.S(2);
    out[5] = this.left.get(b0)?.at(-1) ?? -1;
    out[6] = this.left.get(s0)?.at(-1) ?? -1;
    out[7] = this.right.get(s0)?.at(-1) ?? -1;
  }

  allowed(kind) {
    const depth = this.stack.length;
    const { unread } = this;
    const b0 = this.B(0);
    switch (kind) {
      case "S":
        return depth === 0 || (unread >= 2 && !this.isStart(b0) && !this.unshiftable[b0]);
      case "D":
        return depth > 0 && (unread === 0 || depth > 1 || this.starts[b0] !== -1);
      case "L":
      case "R":
        return depth > 0 && unread > 0 && !this.isStart(b0);
      case "B": {
        const b1 = this.B(1);
        return unread >= 2 && b1 === b0 + 1 && this.starts[b1] === 0;
      }
    }
  }

  move(kind, label) {
    const s0 = this.S(0);
    const b0 = this.B(0);
    switch (kind) {
      case "S":
        this.push();
        break;
      case "D":
        this.stack.pop();
        if (this.heads[s0] < 0 && this.stack.length > 0) {
          this.unshiftable[s0] = 1;
          this.returned.push(s0);
        }
        break;
      case "L":
        this.attach(this.left, b0, s0, label);
        this.unshiftable[b0] = 0;
        this.stack.pop();
        break;
      case "R":
        this.attach(this.right, s0, b0, label);
        this.push();
        break;
      case "B":
        this.starts[this.B(1)] = 1;
    }
  }

  push() {
    this.stack.push(this.returned.length ? this.returned.pop() : this.next++);
  }

  attach(children, head, child, label) {
    const old = this.heads[child];
    if (old >= 0) {
      // Only a left arc replaces a head, and then the child is the newest one to
      // the right of its old head.
      const list = (old > child ? this.left : this.right).get(old);
      if (list.at(-1) === child) list.pop();
    }
    if (!children.has(head)) children.set(head, []);
    children.get(head).push(child);
    this.heads[child] = head;
    this.labels[child] = label;
  }
}

/** Turns "L-nsubj" into ["L", "nsubj"]. */
export function splitMove(name) {
  const at = name.indexOf("-");
  return at < 0 ? [name, ""] : [name.slice(0, at), name.slice(at + 1)];
}

/**
 * @param moves pairs [kind, label], in the order of the scores
 * @param scorer gives the scores for eight words
 * @param seen called with each move and its scores, for the tests
 */
export function parse(starts, moves, scorer, seen) {
  const state = new State(starts);
  const positions = new Int32Array(8);
  const ok = {};
  while (!state.done) {
    state.positions(positions);
    const scores = scorer(positions);
    for (const kind of "SDLRB") ok[kind] = state.allowed(kind);
    let best = -1;
    for (let i = 0; i < moves.length; i++) {
      if (ok[moves[i][0]] && (best < 0 || scores[i] > scores[best])) best = i;
    }
    seen?.(best, scores);
    state.move(...moves[best]);
  }
  return finish(state);
}

function finish({ heads, labels, length }) {
  const tree = { heads, deps: labels, left: null, right: null, starts: null };
  for (let i = 0; i < length; i++) {
    if (heads[i] < 0) {
      heads[i] = i;
      labels[i] = "ROOT";
    }
  }
  return setEdges(tree);
}

/** For each word the first and last word of its phrase, and where sentences
 * start (set_children_from_heads in spaCy). */
function setEdges(tree) {
  const { heads } = tree;
  const n = heads.length;
  const left = Int32Array.from(heads, (_, i) => i);
  const right = Int32Array.from(heads, (_, i) => i);
  const widen = (i) => {
    const h = heads[i];
    if (left[i] < left[h]) left[h] = left[i];
    if (right[i] > right[h]) right[h] = right[i];
  };
  // Once is enough unless arcs cross; spaCy gives up after twelve rounds.
  for (let round = 0; round < 12; round++) {
    for (let i = 0; i < n; i++) widen(i);
    for (let i = n - 1; i >= 0; i--) widen(i);
    if (headsInside(heads, left)) break;
  }
  const starts = new Int8Array(n).fill(-1);
  for (let i = 0; i < n; i++) if (heads[i] === i) starts[left[i]] = 1;
  return Object.assign(tree, { left, right, starts });
}

/** Is every head in the same sentence as its word? The bounds are spaCy's own,
 * including its leaving out the very last word. */
function headsInside(heads, left) {
  const n = heads.length;
  const starts = new Set();
  for (let i = 0; i < n; i++) if (heads[i] === i) starts.add(left[i]);
  let from = 0;
  for (let i = 0; i < n; i++) {
    if (!(i > 0 && starts.has(i)) && i !== n - 1) continue;
    for (let j = from; j < i; j++) {
      if (heads[j] < from || heads[j] >= i + 1) return false;
    }
    from = i;
  }
  return true;
}

/** A label such as "prep||dobj" marks a phrase that crosses others: its head is
 * not the word it was attached to but the nearest "dobj" below that word. */
export function uncross(tree, isSpace) {
  const { heads, deps, left, right } = tree;
  const children = function* (i) {
    for (let j = left[i]; j < i; j++) if (heads[j] === i) yield j;
    for (let j = i + 1; j <= right[i]; j++) if (heads[j] === i) yield j;
  };
  const find = (word, label) => {
    let queue = [heads[word]];
    while (queue.length) {
      const below = [];
      for (const q of queue) {
        for (const child of children(q)) {
          if (isSpace(child) || child === word) continue;
          if (deps[child] === label) return child;
          below.push(child);
        }
      }
      queue = below;
    }
    return heads[word];
  };
  let changed = false;
  for (let i = 0; i < heads.length; i++) {
    if (!deps[i].includes("||")) continue;
    const [label, headLabel] = deps[i].split("||");
    heads[i] = find(i, headLabel);
    deps[i] = label;
    changed = true;
  }
  return changed ? setEdges(tree) : tree;
}
