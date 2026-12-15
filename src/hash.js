// The two hash functions that turn a word into rows of the model. 64-bit numbers
// are kept as two unsigned 32-bit halves.

const encoder = new TextEncoder();

// The result of the last mul64, add64 or mix64: high and low half.
let hi = 0;
let lo = 0;

/** (ah:al) * (bh:bl), modulo 2^64. */
function mul64(ah, al, bh, bl) {
  const a0 = al & 0xffff;
  const a1 = al >>> 16;
  const b0 = bl & 0xffff;
  const b1 = bl >>> 16;
  const low = a0 * b0;
  const mid = a1 * b0 + (low >>> 16); // at most 2^32 - 2^16: exact
  const mid2 = a0 * b1 + (mid & 0xffff);
  lo = (((mid2 & 0xffff) << 16) | (low & 0xffff)) >>> 0;
  const carry = a1 * b1 + Math.floor(mid / 65536) + Math.floor(mid2 / 65536);
  hi = (carry + Math.imul(ah, bl) + Math.imul(al, bh)) >>> 0;
}

const M_HI = 0xc6a4a793;
const M_LO = 0x5bd1e995;

/** MurmurHash64A with seed 1: the number spaCy gives a string. [high, low] */
export function hashString(string) {
  const data = encoder.encode(string);
  const n = data.length;
  mul64(0, n, M_HI, M_LO);
  let hh = hi;
  let hl = (lo ^ 1) >>> 0;
  const whole = n & ~7;
  for (let i = 0; i < whole; i += 8) {
    const kl = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24);
    const kh = data[i + 4] | (data[i + 5] << 8) | (data[i + 6] << 16) | (data[i + 7] << 24);
    mul64(kh >>> 0, kl >>> 0, M_HI, M_LO);
    mul64(hi, (lo ^ (hi >>> 15)) >>> 0, M_HI, M_LO); // k ^= k >> 47
    mul64((hh ^ hi) >>> 0, (hl ^ lo) >>> 0, M_HI, M_LO);
    hh = hi;
    hl = lo;
  }
  if (n & 7) {
    for (let i = n - 1; i >= whole; i--) {
      const k = i - whole;
      if (k >= 4) hh = (hh ^ (data[i] << (8 * (k - 4)))) >>> 0;
      else hl = (hl ^ (data[i] << (8 * k))) >>> 0;
    }
    mul64(hh, hl, M_HI, M_LO);
    hh = hi;
    hl = lo;
  }
  mul64(hh, (hl ^ (hh >>> 15)) >>> 0, M_HI, M_LO);
  return [hi, (lo ^ (hi >>> 15)) >>> 0];
}

function add64(ah, al, bh, bl) {
  const low = al + bl;
  hi = (ah + bh + (low > 0xffffffff ? 1 : 0)) >>> 0;
  lo = low >>> 0;
}

/** The last step of MurmurHash3. A shift by 33 only moves the high half. */
function mix64(ah, al) {
  mul64(ah, (al ^ (ah >>> 1)) >>> 0, 0xff51afd7, 0xed558ccd);
  mul64(hi, (lo ^ (hi >>> 1)) >>> 0, 0xc4ceb9fe, 0x1a85ec53);
  lo = (lo ^ (hi >>> 1)) >>> 0;
}

/** MurmurHash3 (x64, 128 bits) of one 64-bit number: four rows of a table. */
export function pickRows(idHi, idLo, seed, tableSize, out, at) {
  mul64(idHi, idLo, 0x87c37b91, 0x114253d5);
  const turned = ((hi << 31) | (lo >>> 1)) >>> 0; // rotate left by 31
  mul64(turned, ((lo << 31) | (hi >>> 1)) >>> 0, 0x4cf5ad43, 0x2745937f);
  const start = (seed ^ 8) >>> 0;
  add64(hi, (lo ^ start) >>> 0, 0, start);
  const ah = hi;
  const al = lo;
  add64(ah, al, 0, start);
  const bh = hi;
  const bl = lo;
  mix64(ah, al);
  const ch = hi;
  const cl = lo;
  mix64(bh, bl);
  const dh = hi;
  const dl = lo;
  add64(ch, cl, dh, dl);
  out[at] = lo % tableSize;
  out[at + 1] = hi % tableSize;
  add64(hi, lo, dh, dl);
  out[at + 2] = lo % tableSize;
  out[at + 3] = hi % tableSize;
}
