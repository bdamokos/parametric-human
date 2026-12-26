// The slow chemistry of blood in and on the skin: how a bruise changes colour
// over days, and how a graze or a cut crusts over and heals.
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
const RATE = [.14, .9, .25];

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

// Absorption per channel at 610, 550 and 465 nm, as in skin/tone.mjs. Blood deep in the skin
// loses red and gives back blue. Biliverdin takes red and violet, bilirubin blue alone.
const FRESH = [.1, 1, .72], DEEP = [.62, 1.05, .46], GREEN = [1.3, .3, 1.35], YELLOW = [0, .42, 2.1], BROWN = [.3, .6, .95];

/** What a bruise absorbs per channel. `amount` is how much blood leaked, `deep` from 0 to 1 how far down. */
export function bruiseAbsorption(days, { amount = 1, deep = .6, pace = 1 } = {}) {
  const { haemoglobin, oxygen, biliverdin, bilirubin, iron } = bruisePigments(days, pace), red = haemoglobin * oxygen, blue = haemoglobin * (1 - oxygen);
  return FRESH.map((x, k) => amount * (red * (x + deep * .35 * DEEP[k]) + blue * (deep * DEEP[k] + (1 - deep) * (.5 * x + .5 * DEEP[k])) + biliverdin * GREEN[k] + bilirubin * YELLOW[k] + iron * BROWN[k]));
}

/**
 * The surface of a graze or a cut by day: `wet` while it oozes, `crust` while a scab lies on it,
 * `shrink` how far that has drawn back from the edge, `pink` new skin and `dark` the mark that
 * stays for a while where skin has much melanin (Guo and DiPietro 2010, J Dent Res 89:219).
 */
export function woundStage(days) {
  if (!(days >= 0)) throw new RangeError('Expected nonnegative days');
  return { wet: 1 - smooth(.02, .5, days), crust: smooth(.08, .9, days) * (1 - smooth(9, 12, days)), shrink: smooth(.5, 12, days), pink: smooth(2, 8, days) * (1 - .75 * smooth(11, 30, days)) * (1 - smooth(30, 60, days)), sore: 1 - smooth(1, 7, days), dark: smooth(6, 16, days) };
}
