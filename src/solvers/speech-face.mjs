// What brows and lids do while somebody talks. Brows rise with the words that carry
// a phrase, and most blinks fall where a phrase ends. Seconds; sources: docs/speech.md.
import { draw, keyOf } from './seeded.mjs';

const { max, min, sqrt } = Math;
const ease = x => {
  const u = min(1, max(0, x));
  return u * u * u * (10 + u * (6 * u - 15));
};

const RISE = { ahead: .06, up: .28, hold: .08, down: .42 };  // Brows set off before the stressed vowel.
const OFTEN = { main: .7, first: .35, other: .2 };           // How many of these stresses a typical speaker marks with the brows.
const SIZE = .3, INNER = .8, LID = .3;                       // Lift of the arch, and the share of it that inner ends and upper lids take.
const APART = .5, BLINKS = 1, LONG = 1.3;                    // Least time between two brow moves, two blinks, and before a blink within a phrase.
const SQUEEZE = .2;                                          // Lower lids rise with lips spread wide.

// Timed moves of brows and lids for `beats` and `phrases` of a plan. `brows` is
// how much this speaker moves the brows, next to a typical one.
export function planFace({ beats, phrases }, brows, seed) {
  const raises = { from: [], size: [] }, blinks = [], often = keyOf(seed, 40), size = keyOf(seed, 41), lids = keyOf(seed, 42), when = keyOf(seed, 43);
  beats.forEach(({ t, strength, phrase }, i) => {
    if (strength < .7) return;
    const share = strength === 1 ? OFTEN.main : beats[i - 1]?.phrase !== phrase ? OFTEN.first : OFTEN.other, from = t - RISE.ahead;
    if (draw(often, i) >= share * sqrt(brows) || from - (raises.from.at(-1) ?? -Infinity) < APART) return;
    raises.from.push(from);
    raises.size.push(brows * (.75 + .5 * draw(size, i)) * (strength === 1 ? 1 : .65));
  });
  const blink = (t, share, slot) => {
    if (draw(lids, slot) < share && t - (blinks.at(-1) ?? -Infinity) >= BLINKS) blinks.push(t);
  };
  phrases.forEach(({ start, end }, i) => {
    // In a long phrase the eyes close before the word that counts, and open with it.
    const main = beats.find(beat => beat.phrase === i && beat.strength === 1);
    if (main && main.t - start > LONG) blink(main.t - .3, .5, 2 * i);
    blink(end - .05 + .15 * draw(when, i), .8, 2 * i + 1);
  });
  return { raises, blinks };
}

// Lids close quickly and open half as fast.
export const blinkShape = age => ease(age / .1) * (1 - ease((age - .12) / .22));

export function sampleFace({ raises: { from, size }, blinks }, spread, t) {
  let lift = 0, blink = 0;
  for (let i = 0; i < from.length; i++) {
    const age = t - from[i];
    if (age > 0 && age < 1) lift = max(lift, size[i] * ease(age / RISE.up) * (1 - ease((age - RISE.up - RISE.hold) / RISE.down)));
  }
  for (const at of blinks) if (t > at && t < at + .4) blink = max(blink, blinkShape(t - at));
  lift = min(1, SIZE * lift);
  return { expr_brow_raise: lift, expr_inner_brow_raise: INNER * lift, expr_upper_lid_raise: LID * lift * (1 - blink), expr_lid_tighten: SQUEEZE * spread, blink };
}
