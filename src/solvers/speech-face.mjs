// What brows and lids do while somebody talks. Brows rise with the words that carry
// a phrase, brows and lids sit a little differently in every phrase, and most blinks
// fall where a phrase ends. Seconds; sources: docs/speech.md.
import { blink } from './portrait-attention.mjs';
import { draw, keyOf } from './seeded.mjs';

const { max, min, sqrt } = Math;
const ease = x => {
  const u = min(1, max(0, x));
  return u * u * u * (10 + u * (6 * u - 15));
};

const RISE = { ahead: .06, up: .28, hold: .08, down: .42 };  // Brows set off before the stressed vowel.
const LASTS = RISE.up + RISE.hold + RISE.down;
const OFTEN = { main: .55, first: .2, other: .12 };          // How many of these stresses a typical speaker marks with the brows.
const SIZE = .42, INNER = .8, WIDE = .6;                     // Lift of the arch, and the share of it that inner ends and upper lids take.
const APART = .5, BLINKS = 1, LONG = 1.3;                    // Least time between two brow moves, two blinks, and before a blink within a phrase.
const STANCE = { ahead: .2, takes: .5, brows: .3, lids: .25 }; // How far brows and lower lids go from phrase to phrase at most, and how fast.
const SQUEEZE = .2;                                          // Lower lids rise with lips spread wide.

// Timed moves of brows and lids for `beats` and `phrases` of a plan. `brows` is
// how much this speaker moves the brows, next to a typical one.
export function planFace({ beats, phrases }, brows, seed) {
  const raises = { from: [], size: [] }, stance = { from: [], brows: [], lids: [] }, blinks = [];
  const [often, size, lids, when, high, tight] = [40, 41, 42, 43, 44, 45].map(channel => keyOf(seed, channel));
  // Every chance that passes makes the next one likelier, or some faces would rest for whole sentences.
  const grown = missed => .7 + .8 * missed;
  let calm = 0, awake = 0;
  beats.forEach(({ t, strength, phrase }, i) => {
    if (strength < .7) return;
    const share = strength === 1 ? OFTEN.main : beats[i - 1]?.phrase !== phrase ? OFTEN.first : OFTEN.other, from = t - RISE.ahead;
    if (from - (raises.from.at(-1) ?? -Infinity) < APART) return;
    if (draw(often, i) >= share * sqrt(brows) * (strength === 1 ? grown(calm) : 1)) {
      if (strength === 1) calm++;
      return;
    }
    calm = 0;
    raises.from.push(from);
    raises.size.push(SIZE * brows * (.75 + .5 * draw(size, i)) * (strength === 1 ? 1 : .65));
  });
  const close = (t, share, slot) => {
    if (t - (blinks.at(-1) ?? -Infinity) < BLINKS) return;
    if (draw(lids, slot) >= share * grown(awake)) {
      awake++;
      return;
    }
    awake = 0;
    blinks.push(t);
  };
  const settle = (t, up, narrow) => {
    stance.from.push(t);
    stance.brows.push(up);
    stance.lids.push(narrow);
  };
  phrases.forEach(({ start, end }, i) => {
    settle(start - STANCE.ahead, STANCE.brows * brows * draw(high, i), STANCE.lids * draw(tight, i));
    // In a long phrase the eyes close before the word that counts, and open with it.
    const main = beats.find(beat => beat.phrase === i && beat.strength === 1);
    if (main && main.t - start > LONG) close(main.t - .3, .32, 2 * i);
    close(end - .05 + .15 * draw(when, i), .36, 2 * i + 1);
  });
  if (phrases.length) settle(phrases.at(-1).end, 0, 0);
  return { raises, stance, blinks };
}

// First entry of a rising list that began less than `span` before t.
function since(list, t, span) {
  let low = 0, high = list.length;
  while (low < high) {
    const mid = low + high >> 1;
    if (list[mid] > t - span) high = mid;
    else low = mid + 1;
  }
  return low;
}

export function sampleFace({ raises: { from, size }, stance, blinks }, spread, t) {
  let k = since(stance.from, t, STANCE.takes), up = stance.brows[k - 1] ?? 0, narrow = stance.lids[k - 1] ?? 0, lift = 0, shut = 0;
  for (; stance.from[k] < t; k++) {
    const on = ease((t - stance.from[k]) / STANCE.takes);
    up += on * (stance.brows[k] - (stance.brows[k - 1] ?? 0));
    narrow += on * (stance.lids[k] - (stance.lids[k - 1] ?? 0));
  }
  for (let i = since(from, t, LASTS); from[i] < t; i++) {
    const age = t - from[i];
    lift = max(lift, size[i] * ease(age / RISE.up) * (1 - ease((age - RISE.up - RISE.hold) / RISE.down)));
  }
  for (let i = since(blinks, t, .4); blinks[i] < t; i++) shut = max(shut, blink(t - blinks[i]));
  lift = min(1, lift + up * (1 - .5 * lift));
  return { expr_brow_raise: lift, expr_inner_brow_raise: INNER * lift, expr_upper_lid_raise: WIDE * lift * (1 - shut), expr_lid_tighten: min(1, SQUEEZE * spread + narrow * (1 - lift)), blink: shut };
}
