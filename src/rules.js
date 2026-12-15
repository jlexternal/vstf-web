// spaCy's attribute ruler: rules such as "a word tagged IN whose relation is
// `mark` is a SCONJ". All rules look at the words as the tagger and parser left
// them; where several rules set the same thing, the last one wins.

const fits = (value, wanted) => {
  if (typeof wanted !== "object") return value === wanted;
  if (wanted.IN) return wanted.IN.includes(value);
  return !wanted.NOT_IN.includes(value);
};

/** @param words one {TAG, LOWER, DEP, IS_SPACE} per word
 *  @returns one {TAG, POS, DEP} per word */
export function applyRules(rules, words) {
  const out = words.map(({ TAG, DEP }) => ({ TAG, POS: "", DEP }));
  for (const { patterns, index, set } of rules) {
    for (const pattern of patterns) {
      for (let i = 0; i + pattern.length <= words.length; i++) {
        if (pattern.every((p, k) => fitsWord(words[i + k], p))) {
          Object.assign(out[i + index], set);
        }
      }
    }
  }
  return out;
}

function fitsWord(word, pattern) {
  for (const key in pattern) if (!fits(word[key], pattern[key])) return false;
  return true;
}
