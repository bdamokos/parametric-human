// Two fingers on the brake lever of a bicycle, while the rest of the fist stays on
// the grip: they stretch, come round the blade and pull it. The fist turns on the
// grip as the trunk comes up, so the fingers are fitted for both ends of that turn.
import { Vector3 } from 'three';
import { brakeLever } from '../shared/bicycle.mjs';
import { handSkin } from '../shared/hand-contact.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { closeHand, rod } from './control-grip.mjs';
import { clamp } from './footstep-plan.mjs';
import { X } from './locomotion-rig.mjs';

const ease = u => { const x = clamp(u); return x * x * x * (10 + x * (6 * x - 15)); };
const REACH = { index: { mcp: 4, pip: 14, dip: 8 }, middle: { mcp: 6, pip: 16, dip: 9 } }, ROUND = [[30, 42], [14, 48], [0, 55], [-12, 60]].map(([mcp, pip]) => ({ index: { mcp, pip, dip: 22 }, middle: { mcp: mcp + 4, pip: pip + 4, dip: 24 } }));
// How far the lever is pulled when the bicycle slows down.
const PULLED = .8;

// `fit` is the fist on its grip and `turns` how far it is turned about the bar, in
// radians. Returns the hand and the lever for `share` 0 (a fist) to 1 (braking) and
// `between` 0 to 1 from the first turn to the second. Without skin the fist stays shut.
export function fitBrake(rig, side, fit, turns) {
  const { skeleton } = rig.pelvis, skin = handSkin(skeleton, side), { scale } = rig;
  if (!skin?.members.every(ids => ids.length)) return { at: share => ({ values: fit.values, lever: PULLED * ease(share) }) };
  const { model } = skin, still = { position: fit.position, turn: fit.turn, scale, hold: 0, loose: ['index', 'middle'] }, stretched = anglesOf(model, REACH, fit.values);
  const round = turns.map(turn => {
    let tries = ROUND.map(shape => anglesOf(model, shape, fit.values));
    return [0, .5, 1].map(part => {
      const { a, b, radius: thick } = brakeLever(side, PULLED * part), local = p => p.clone().applyAxisAngle(X, -turn), blade = rod(local(a), local(b), thick);
      const closed = tries.map(values => closeHand(skin, { ...still, values, solids: [blade], steps: 40, touches: ['index.pad', 'middle.pad'].map(patch => ({ patch, solid: blade, weight: .3, face: .05 })) })).reduce((x, y) => y.cost < x.cost ? y : x);
      // The next one goes on from here.
      tries = [closed.values];
      return closed;
    });
  });
  const mixed = (a, b, t) => t <= 0 ? a : t >= 1 ? b : a.map((v, i) => v + (b[i] - v) * t);
  return { round, at(share, between = 0) {
    if (share <= 0) return { values: fit.values, lever: 0 };
    const pull = ease((share - .7) / .3), n = pull < .5 ? 0 : 1, on = round.map(list => mixed(list[n].values, list[n + 1].values, 2 * pull - n));
    // The knuckles lift first and the fingers stretch above the lever, or they would
    // come up through it. Then down at the knuckles, and last the tips round the blade.
    const held = mixed(on[0], on[1], between), knuckles = [ease(share / .25), ease((share - .36) / .24)], tips = [ease((share - .12) / .25), ease((share - .46) / .24)];
    return { values: held.map((v, i) => { const [out, down] = /pip|dip/.test(model.angles[i].control) ? tips : knuckles, way = fit.values[i] + (stretched[i] - fit.values[i]) * out; return way + (v - way) * down; }), lever: PULLED * pull };
  } };
}
