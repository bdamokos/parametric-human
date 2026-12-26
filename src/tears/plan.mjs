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

// No two streams are alike. One runs down a cheek with a drop on its way, a shorter one on the
// other cheek ends in a drop at rest, and two are no more than a short glint under the lid. `from` is the share of `tracks` at which each comes, `far` how much of its
// way it takes, `whole` how little its film breaks up, `start` the metres below the lid.
const STREAMS = [
  { from: 0, far: .92, wide: 1, whole: 1, start: 0 },
  { from: .24, far: .36, wide: .85, whole: .95, start: 0 },
  { from: .44, far: .2, wide: 1.2, whole: .6, start: .003 },
  { from: .1, far: .13, wide: 1.6, whole: .6, start: 0 },
];
// Which stream each track is: left and right from the inner corner, left and right from the lid.
const SHARES = [[1, 3, 2, 0], [2, 3, 0, 1], [3, 2, 1, 0], [0, 3, 2, 1]];
// Seconds from one drop to the next, and the shares of them that it hangs at the lid and after which it has arrived.
const PERIOD = 6.1, PHASE = .2, HANG = .3, THERE = .86, LID = .0042;

/**
 * The four tracks, `lengths` metres long: left and right from the inner corner, then left
 * and right from the lid. `seed` deals out the streams. `reach` is how far each has come and
 * `width` its share of the full width. A drop of radius `size` runs at `at`, and one of `end`
 * rests where the track ends.
 */
export function planTracks({ tracks, time }, lengths, seed = 1) {
  return SHARES[seed % SHARES.length].map((stream, k) => {
    const { from, far, wide, whole, start } = STREAMS[stream], amount = max(0, min(1, (tracks - from) / .5)), length = lengths[k];
    if (!amount || !length) return { reach: 0, width: 0, at: 0, size: 0, end: 0, whole, start };
    const reach = length * far * (.25 + .75 * amount ** 1.2), track = { reach, width: wide * (.55 + .45 * amount), at: 0, size: 0, end: 0, whole, start };
    if (stream === 1) track.end = .00112 * smooth(0, .4, amount);
    if (stream) return track;
    const turn = time / PERIOD + PHASE + .37 * (seed - 1), now = turn - Math.floor(turn), way = max(0, min(1, (now - HANG) / (THERE - HANG)));
    // It fills at the lid until it is too heavy. On its way it sticks, gathers and slips on, three times.
    track.at = min(LID, .5 * reach) + max(.5 * reach, reach - LID) * (way - .85 * sin(6 * PI * way) / (6 * PI));
    // Where it stops it spreads and dries.
    track.size = .00142 * (.85 + .15 * amount) * smooth(0, .22, now) * (1 - smooth(THERE, 1, now));
    return track;
  });
}
