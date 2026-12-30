// Where the samples of a still lie, and how large its pictures may be.
export const MiB = 1024 * 1024;

/** The `index`-th number of the Halton sequence in this base, from 1 on. */
export function halton(index, base) {
  let value = 0, share = 1;
  for (; index > 0; index = Math.floor(index / base)) {
    share /= base;
    value += share * (index % base);
  }
  return value;
}

/** Points that fill a unit disc evenly however many are taken. */
export function discPoint(index) {
  const radius = Math.sqrt((.5 + .7548776662466927 * index) % 1), turn = 2 * Math.PI * ((.5 + .5698402909980532 * index) % 1);
  return [radius * Math.cos(turn), radius * Math.sin(turn)];
}

// One picture with colour (half floats) and depth, and two running means.
const MEAN_BYTES = 8;
export const PIXEL_BYTES = 8 + 4 + 2 * MEAN_BYTES;

/**
 * The sizes a still goes through, coarsest first, within `budget` bytes. It
 * begins at the size of the screen and ends with up to twice as many pixels
 * each way. An empty list means that not even one pixel for each unit of the
 * page fits.
 */
export function stillTiers({ width, height, ratio = 1, budget, fixed = 0, maxSize = 4096 }) {
  const edge = Math.min(maxSize / width, maxSize / height), tiers = [];
  // The mean of one size stays until the next has caught up, so it needs room there.
  let held = 0;
  for (const wish of [ratio, 1.5 * ratio, 2 * ratio]) {
    const most = Math.min(edge, Math.sqrt(Math.max(0, budget - fixed - held) / (width * height * PIXEL_BYTES)));
    if (!tiers.length && !(most >= Math.min(1, ratio))) break;
    const r = Math.floor(100 * Math.min(wish, most)) / 100;
    if (r <= tiers.at(-1)?.ratio) break;
    const w = Math.max(1, Math.floor(width * r)), h = Math.max(1, Math.floor(height * r));
    tiers.push({ width: w, height: h, ratio: r, bytes: w * h * PIXEL_BYTES + fixed + held });
    held = w * h * MEAN_BYTES;
  }
  return tiers;
}

/**
 * The finest shadow map that leaves room for a still at the size of the screen.
 * `lamps` need one each. The size they have now costs nothing more.
 */
export function shadowTier({ now = 2048, lamps = 1, budget, fixed = 0, ...screen }) {
  for (const size of [4096, 3072]) {
    if (size <= now || size > (screen.maxSize ?? 4096) || !lamps) continue;
    const extra = lamps * size * size * 8, tiers = stillTiers({ ...screen, budget, fixed: fixed + extra });
    if (tiers.length && tiers[0].ratio >= Math.floor(100 * (screen.ratio ?? 1)) / 100) return { size, tiers };
  }
  return { size: now, tiers: stillTiers({ ...screen, budget, fixed }) };
}

/** The mean difference of two pictures of bytes, from 0 to 1, without alpha. */
export function pictureChange(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) if (i % 4 < 3) sum += Math.abs(a[i] - b[i]);
  return sum / (.75 * a.length * 255);
}
