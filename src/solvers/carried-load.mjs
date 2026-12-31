// How a load changes a walk: one table for packs, bags, cases and boxes. The
// steps, the turn and tilt of pelvis and chest, the shoulders and the swing of
// each arm all come from it, so that every load follows the same rules and
// several add up. Shares of body mass, metres, degrees. Sources and measured
// values: docs/carrying.md.
import { expectOptions } from '../shared/options.mjs';
import { shoulderYield } from '../shared/scapulohumeral.mjs';
import { SPINE } from './walking-mood.mjs';

const degree = Math.PI / 180, sides = ['left', 'right'];
// A share of 1 kg/kg stands for the weight of this many kilograms in the hand.
const PERSON = 70, NEWTON = 9.81;

// Each row is for a share of 1. `turn` and `chest` are the decay of the turn of
// pelvis and thorax, `hold` that of the drop of the pelvis towards the load over
// the other leg and `level` that over both legs. `list` is how far the trunk
// leans away from the load and `rock` how much more it does so over the far leg
// and less over the near one. `hike` lifts the hip next to it, `shift` moves the
// hips away from it, as a share of a leg, and `bend` is for the knee that leaves
// the floor. `swing`, `lift` and `round` are for the arm that has the load beside it.
const LOADS = {
  backpack: { behind: .22, above: .3, turn: 1.6, chest: 1.6, level: 1.2, lift: 8, round: 22 },
  shoulder: { turn: 1.7, chest: 1.2, hold: 2.5, list: 8, rock: 2, shift: .1, swing: 5, lift: 34, round: 8, out: 14, width: .2 },
  crossbody: { turn: 1.9, chest: 1.2, hold: 1.5, list: 3, rock: 1, shift: .05, swing: 3, out: 12, width: .2 },
  hand: { turn: .6, chest: .8, hold: 5.8, list: 8.6, rock: 4, shift: .16, swing: 7, straight: 12, width: .45, pull: 1 },
  // One in each hand. The trunk hardly rocks any more, while the pelvis turns further.
  pair: { turn: -.9, chest: .3, level: 1.2, steady: 1, swing: 9, straight: 12, width: .45, pull: 1 },
  box: { behind: -.18, above: .1, turn: .7, chest: .3, level: 1, steady: .9, width: .45 },
  // A child astride the hip, on the shelf of a pelvis that is up and out on that
  // side, or in a carrier on the chest or the back.
  hip: { behind: -.06, above: .15, turn: 2, chest: 1, hold: 2, list: 32, hike: 22, shift: -.05, swing: 9, bend: 20 },
  front: { behind: -.22, above: .25, turn: .8, chest: .8, steady: .5, swing: 2, bend: 25 },
  back: { behind: .16, above: .3, turn: 1.2, chest: 1.2, level: .8, swing: 1, lift: 6, round: 12 },
};
/** What can be carried: the names for `as`. */
export const CARRIED = Object.freeze(Object.keys(LOADS).filter(name => name !== 'pair'));
const SIDED = ['shoulder', 'crossbody', 'hand', 'hip'], MOST = .5;

function read(load) {
  expectOptions(load, ['as', 'share', 'side', 'behind', 'above'], 'load option');
  const { as, share, side = 'right', behind, above } = load;
  if (!CARRIED.includes(as)) throw new RangeError(`Unknown load ${as}. Expected ${CARRIED.join(', ')}`);
  if (!(share >= 0 && share <= MOST)) throw new RangeError(`Expected the share of body mass from 0 to ${MOST}`);
  if (!sides.includes(side)) throw new RangeError('Expected left or right for the side of a load');
  return { as, share, side: SIDED.includes(as) ? side : null, behind, above };
}

// Weight in both hands counts as a pair as far as the lighter hand has it.
function paired(loads) {
  const held = side => loads.filter(({ as, side: own }) => as === 'hand' && own === side).reduce((sum, { share }) => sum + share, 0);
  const [left, right] = sides.map(held), both = 2 * Math.min(left, right);
  if (!both) return loads;
  const more = Math.abs(left - right);
  return [...loads.filter(({ as }) => as !== 'hand'), { as: 'pair', share: both, side: null }, ...more ? [{ as: 'hand', share: more, side: left > right ? 'left' : 'right' }] : []];
}

/**
 * The walk under one load or several, for the `carrying` of `planFootsteps`:
 * `carriedLoad({ as: 'hand', share: .15, side: 'left' })`. `share` is the weight
 * as a share of body weight. With `always`, whoever carries it also stands with
 * it, from the first moment of the plan to the last.
 */
export function carriedLoad(loads, { always = false } = {}) {
  const own = paired([loads].flat().map(read)), total = own.reduce((sum, { share }) => sum + share, 0);
  if (total > 1) throw new RangeError('Expected no more than the weight of the body');
  const arm = () => ({ swing: 1, back: 0, out: 0, straight: 0, lift: 0, protract: 0 });
  const gait = {
    always, pace: 1 - .19 * total * total, width: 1,
    scale: { stepLength: 1 - .22 * total * total, pelvis: 1, thorax: 1 }, add: { transfer: .05 * total, preSwing: 0 },
    drop: { left: 1, right: 1 }, list: 0, rock: 0, steady: 1, hitch: 0, shift: 0, left: arm(), right: arm(),
  };
  for (const { as, share, side } of own) {
    const { turn, chest, level = 0, hold = 0, list = 0, rock = 0, steady = 0, shift = 0, swing = 0, out = 0, straight = 0, lift = 0, round = 0, width = 0, pull = 0, hike = 0, bend = 0 } = LOADS[as];
    const less = decay => Math.exp(-decay * share), away = side === 'left' ? 1 : -1;
    // Two hands hold half of the weight each.
    const down = pull && shoulderYield({ up: -PERSON * NEWTON * share * (side ? 1 : .5) }).lift;
    gait.scale.pelvis *= less(turn);
    gait.scale.thorax *= less(chest);
    gait.width *= 1 - width * share;
    gait.steady *= less(steady);
    gait.add.preSwing += bend * share;
    gait.rock += rock * share * degree * SPINE;
    for (const which of sides) {
      gait.drop[which] *= less(level) * (which === side ? less(hold) : 1);
      if (side && which !== side) continue;
      const arm = gait[which];
      arm.swing *= less(swing);
      arm.out += out * share * degree;
      arm.straight = 1 - (1 - arm.straight) * less(straight);
      arm.lift += lift * share + down;
      arm.protract += round * share;
    }
    if (!side) continue;
    gait.list += away * list * share * degree * SPINE;
    gait.hitch += away * hike * share * degree;
    gait.shift -= away * shift * share;
  }
  // A strap across the trunk or on it leaves the lean to the weight behind it.
  const weights = [loads].flat().map(({ as, share, behind = LOADS[as].behind ?? 0, above = LOADS[as].above ?? 0 }) => ({ share, behind, above }));
  return { loads: weights, gait };
}
