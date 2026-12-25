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
// the middle of either lid later. Seconds from one drop to the next, and where
// in that time each begins.
const COURSE = [{ from: 0, period: 5.3, phase: .22 }, { from: .3, period: 6.1, phase: .72 }, { from: .14, period: 6.9, phase: .5 }, { from: .46, period: 7.7, phase: .3 }];
const TRAVEL = .62; // share of the time a drop is on its way

/**
 * The four tracks, `lengths` metres long: left and right from the inner corner, then left
 * and right from the lid. `reach` is how far each has come, `width` its share of the
 * full width. A drop of radius `size` runs at `at`, and one of `end` hangs where the track ends.
 */
export function planTracks({ tracks, time }, lengths) {
  return COURSE.map(({ from, period, phase }, k) => {
    const amount = max(0, min(1, (tracks - from) / .5)), length = lengths[k];
    if (!amount || !length) return { reach: 0, width: 0, at: 0, size: 0, end: 0 };
    const reach = length * (.16 + .84 * amount ** 1.2), turn = time / period + phase, now = turn - Math.floor(turn), way = min(1, now / TRAVEL);
    // A drop sticks, gathers and slips on, three times on its way.
    const at = reach * (way - .85 * sin(6 * PI * way) / (6 * PI));
    // It swells at the lid and ends in the drop that hangs below, which slowly drains again.
    const size = .00125 * (.75 + .25 * amount) * smooth(0, .12, way) * (1 - smooth(.9, 1, way)), late = max(0, now - .9 * TRAVEL) / (1 - .9 * TRAVEL);
    return { reach, width: .55 + .45 * amount, at, size, end: .00095 * (.8 + .2 * amount) + .0005 * smooth(0, .12, late) * (1 - smooth(.3, 1, late)) };
  });
}
