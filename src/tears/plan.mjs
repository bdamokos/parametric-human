// How crying shows at one moment, from the `tears` entry of a pose. Everything
// is a function of that entry alone, so a timeline can jump to any second.
import { finite } from '../math.mjs';

const { max, min, PI, sin } = Math;
const smooth = (low, high, x) => {
  const t = max(0, min(1, (x - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
const shares = ['level', 'pool', 'tracks', 'redness'];

/**
 * Complete the `tears` entry. Crying builds up in an order: the eyes redden and
 * fill first, and from a level of about 0.4 the lids run over. Each part can be
 * set apart from `level`. `time` in seconds moves the drops.
 */
export function readTears(given = {}) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected tears as an object');
  for (const [name, value] of Object.entries(given)) {
    if (!shares.includes(name) && name !== 'time') throw new RangeError('Unknown field tears.' + name + ', not one of ' + [...shares, 'time'].join(', '));
    if (value === undefined) continue;
    finite(value, 'tears.' + name);
    if (name !== 'time' && (value < 0 || value > 1)) throw new RangeError('Expected tears.' + name + ' from 0 to 1');
  }
  const { level = 0, time = 0 } = given;
  return { level, pool: given.pool ?? smooth(0, .6, level), tracks: given.tracks ?? max(0, (level - .38) / .62), redness: given.redness ?? smooth(0, .75, level), time };
}

/** Whether anything of it shows. */
export const dry = ({ pool, tracks, redness }) => !(pool || tracks || redness);

// The left eye runs over at its inner corner first, then the right one, and
// the middle of either lid later. Seconds from one drop to the next, where in that
// time each begins, how much of its way down the face it ever comes, and how
// large its drops are beside the largest and how far they trail out behind.
const COURSE = [{ from: 0, period: 5.3, phase: .3, far: .97, drop: 1, long: 2.6 }, { from: .3, period: 6.1, phase: .06, far: .86, drop: .74, long: 1.5 }, { from: .1, period: 6.9, phase: .155, far: .74, drop: .9, long: 3.4 }, { from: .46, period: 7.7, phase: .04, far: .6, drop: .8, long: 2 }];
// Shares of the time that a drop hangs at the lid, and after which it has arrived.
const HANG = .32, THERE = .84, LID = .0042;

/**
 * The four tracks, `lengths` metres long: left and right from the inner corner, then left
 * and right from the lid. `reach` is how far each has come, `width` its share of the
 * full width. A drop of radius `size` runs at `at`, and one of `end` hangs where the track
 * ends. Behind a drop its thickness runs out over `long` times its radius.
 */
export function planTracks({ tracks, time }, lengths) {
  return COURSE.map(({ from, period, phase, far, drop, long }, k) => {
    const amount = max(0, min(1, (tracks - from) / .5)), length = lengths[k];
    if (!amount || !length) return { reach: 0, width: 0, at: 0, size: 0, end: 0, long };
    const reach = length * far * (.2 + .8 * amount ** 1.2), turn = time / period + phase, now = turn - Math.floor(turn), way = max(0, min(1, (now - HANG) / (THERE - HANG)));
    // It fills at the lid until it is too heavy. On its way it sticks, gathers and slips on, three times.
    const at = LID + (reach - LID) * (way - .85 * sin(6 * PI * way) / (6 * PI));
    // It ends in the drop that hangs below, which slowly drains again.
    const size = .0021 * drop * (.85 + .15 * amount) * smooth(0, .22, now) * (1 - smooth(.9, 1, way)), late = max(0, now - .95 * THERE) / (1 - .95 * THERE);
    return { reach, width: .55 + .45 * amount, at, size, end: .0018 * drop * (.75 + .25 * amount) + .0004 * smooth(0, .3, late) * (1 - smooth(.3, 1, late)), long };
  });
}
