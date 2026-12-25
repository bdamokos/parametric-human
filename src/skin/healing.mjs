// The slow chemistry of blood in and on the skin: how a bruise changes colour
// over days, and how a graze or a cut crusts over and heals. The skin has
// three pigments to paint with, so every colour is taken apart into those.
import { BLOOD, veinTint } from './tone.mjs';

const { exp, max, min } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Shares per day that turn into the next: haemoglobin, biliverdin, bilirubin.
// The enzyme that makes biliverdin takes a day to come up, the one that uses it
// is quick, so green is brief and lies between blue and yellow. No yellow shows
// before 18 hours (Langlois and Gresham 1991, Forensic Sci Int 50:227; Randeberg
// et al. 2006, Lasers Surg Med 38:277; Stam et al. 2010, Med Biol Eng Comput 48:849).
const RATE = [.34, 1.1, .3];

/**
 * What the blood of a bruise has become after some days, as shares of the blood
 * that leaked: `haemoglobin` with its `oxygen` from 1 down to 0, `biliverdin`,
 * `bilirubin` and the brown `iron` that stays. `pace` above 1 is thin blood near the edge, which clears sooner.
 */
export function bruisePigments(days, pace = 1) {
  if (!(days >= 0)) throw new RangeError('Expected nonnegative days');
  // Exact steps of a chain of three.
  const t = pace * max(0, days - .5 * (1 - exp(-days / .5))), [a, b, c] = RATE, ea = exp(-a * t), eb = exp(-b * t), ec = exp(-c * t);
  return {
    haemoglobin: ea, oxygen: exp(-days / .55),
    biliverdin: a / (b - a) * (ea - eb),
    bilirubin: a * b * (ea / ((b - a) * (c - a)) + eb / ((a - b) * (c - b)) + ec / ((a - c) * (b - c))),
    iron: .12 * (1 - ea) * exp(-days / 14),
  };
}

// Absorption per channel at 610, 550 and 465 nm, as in tone.mjs. Blood deep in the skin
// loses red and gives back blue. Biliverdin takes red and violet, bilirubin blue alone.
const FRESH = [.1, 1, .72], DEEP = [.74, .92, .5], GREEN = [.95, .3, .85], YELLOW = [.06, .34, 1.55], BROWN = [.3, .6, .95];

/** What a bruise absorbs per channel. `amount` is how much blood leaked, `deep` from 0 to 1 how far down. */
export function bruiseAbsorption(days, { amount = 1, deep = .6, pace = 1 } = {}) {
  const { haemoglobin, oxygen, biliverdin, bilirubin, iron } = bruisePigments(days, pace), red = haemoglobin * oxygen, blue = haemoglobin * (1 - oxygen);
  return FRESH.map((x, k) => amount * (red * (x + deep * .35 * DEEP[k]) + blue * (deep * DEEP[k] + (1 - deep) * (.5 * x + .5 * DEEP[k])) + biliverdin * GREEN[k] + bilirubin * YELLOW[k] + iron * BROWN[k]));
}

/**
 * The melanin, blood and vein that together absorb `want` per channel on somebody's skin.
 * Melanin lies above a bruise and hides part of it: least on fair skin, and
 * of the yellow stage most of all.
 */
export function asPigments(want, { melanin, filter }) {
  const tint = veinTint(melanin), m = filter, b = BLOOD, det = (x, y, z) => x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
  const seen = [.06, .1, .26].map((k, i) => want[i] * exp(-k * melanin)), whole = det(m, b, tint);
  let vein = det(m, b, seen) / whole;
  vein = max(0, min(2, vein));
  // Two pigments carry what a vein cannot.
  const rest = seen.map((x, i) => x - vein * tint[i]), mm = m[0] ** 2 + m[1] ** 2 + m[2] ** 2, bb = b[0] ** 2 + b[1] ** 2 + b[2] ** 2, mb = m[0] * b[0] + m[1] * b[1] + m[2] * b[2], ym = m[0] * rest[0] + m[1] * rest[1] + m[2] * rest[2], yb = b[0] * rest[0] + b[1] * rest[1] + b[2] * rest[2], d = mm * bb - mb * mb;
  return { melanin: (ym * bb - yb * mb) / d, blood: (yb * mm - ym * mb) / d, vein };
}

/**
 * The surface of a graze or a cut by day: `wet` while it oozes, `crust` while a scab lies on it,
 * `shrink` how far that has drawn back from the edge, `pink` new skin and `dark` the mark that
 * stays for a while where skin has much melanin (Guo and DiPietro 2010, J Dent Res 89:219).
 */
export function woundStage(days) {
  if (!(days >= 0)) throw new RangeError('Expected nonnegative days');
  return { wet: 1 - smooth(.02, .5, days), crust: smooth(.08, .9, days) * (1 - smooth(10, 14, days)), shrink: smooth(3, 13, days), pink: smooth(2, 8, days) * (1 - smooth(16, 60, days)), sore: 1 - smooth(1, 7, days), dark: smooth(6, 16, days) };
}
