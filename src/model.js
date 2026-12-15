// Reads the model file that tools/export_model.py writes.

const KINDS = {
  f4: { size: 4, read: (buffer, at, n) => new Float32Array(buffer, at, n) },
  u8: { size: 8, read: (buffer, at, n) => new Uint32Array(buffer, at, 2 * n) },
  f2: { size: 2, read: (buffer, at, n) => widen(new Uint16Array(buffer, at, n)) },
};

/** Half-precision numbers as float32. Every one of them fits exactly. */
function widen(half) {
  const out = new Float32Array(half.length);
  for (let i = 0; i < half.length; i++) {
    const h = half[i];
    const sign = h & 0x8000 ? -1 : 1;
    const power = (h >> 10) & 31;
    const rest = h & 1023;
    out[i] =
      power === 0
        ? sign * rest * 2 ** -24
        : power === 31
          ? rest ? NaN : sign * Infinity
          : sign * (1024 + rest) * 2 ** (power - 25);
  }
  return out;
}

/**
 * @param {ArrayBuffer} buffer the whole file
 * @returns the JSON part, with `arrays` as {name: {data, shape}}. 64-bit numbers
 *   come as pairs of 32-bit ones, the low half first.
 */
export function readModel(buffer) {
  const bytes = new Uint8Array(buffer);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== "VSTF") {
    throw new Error("This is not a vstf model file");
  }
  const size = new DataView(buffer).getUint32(4, true);
  const model = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + size)));
  const arrays = {};
  for (const [name, kind, shape, at] of model.arrays) {
    const count = shape.reduce((a, b) => a * b, 1);
    if (8 + size + at + count * KINDS[kind].size > buffer.byteLength) {
      throw new Error("The model file is cut short");
    }
    arrays[name] = { data: KINDS[kind].read(buffer, 8 + size + at, count), shape };
  }
  return { ...model, arrays };
}
