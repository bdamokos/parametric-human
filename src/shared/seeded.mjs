// Random numbers with an address: a seed and a channel make a key, and every
// slot of a key has its own number, in any order.

// Integer hashing and + − × ÷ only: the same bits in every engine.
export function keyOf(seed, channel = 0) {
  let key = 2166136261;
  for (const c of String(seed)) key = Math.imul(key ^ c.codePointAt(0), 16777619);
  return Math.imul(key ^ Math.imul(channel + 1, 0x85ebca77), 0x9e3779b1);
}
// Uniform in 0–1, addressed by slot.
export function draw(key, slot, octave = 0) {
  let a = key ^ Math.imul(slot, 0x9e3779b1) ^ Math.imul(octave + 1, 0xc2b2ae35);
  a = Math.imul(a ^ a >>> 16, 0x7feb352d);
  a = Math.imul(a ^ a >>> 15, 0x846ca68b);
  return ((a ^ a >>> 16) >>> 0) / 4294967296;
}

// Mulberry32: the same seed gives the same numbers on every machine.
export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = state + 0x6d2b79f5 | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// Mix two whole numbers into a seed of their own.
export function mixSeed(a, b) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15 | 0, 0xc2b2ae35);
  h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d);
  h = Math.imul(h ^ h >>> 12, 0x297a2d39);
  return (h ^ h >>> 15) >>> 0;
}
