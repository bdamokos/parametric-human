// An earbud in, out or pressed home. Thumb and index finger take it by the stem,
// or by the rim where it has none. It comes straight out of the ear with a small
// turn, and goes in the same way.
import { Quaternion } from 'three';
import { poseInSteps } from '../shared/pose-grid.mjs';
import { DEG, ease, vec } from './habit-body.mjs';
import { carried, pinching, pointsOf, takingHold } from './habit-carry.mjs';
import { planningTake } from './habit-take.mjs';

// Metres out of the ear and degrees about the way in, chosen so that the tip is
// clear of the ear before the hand sinks.
const PULL = .024, TURN = 16;
// The head leans away from the hand to open the side of the neck.
const NOD = { pitch: 2, tilt: -4, eyes: 4 };

export function earbudIn(human, side) {
  const all = human.socket('ear_' + side).children.filter(mesh => mesh.isMesh && /^Accessory_earbuds_/.test(mesh.material.name));
  if (!all.length) throw new RangeError(`No earbud in the ${side === 'l' ? 'left' : 'right'} ear`);
  return all;
}

function* gripOf(scene, hand, start) {
  const { human, touch, under } = scene, side = hand[0], s = side === 'l' ? 1 : -1;
  yield* poseInSteps(human, under(start));
  yield;
  const thing = carried(human, earbudIn(human, side)), shown = thing.meshes.filter(mesh => human.lod[0].includes(mesh));
  thing.wear();
  const worn = pointsOf(human, shown, 'head'), ends = (key, list) => [Math.min, Math.max].map(f => f(...list.map(p => p[key])));
  const [low, high] = ends('y', worn), far = Math.max(...worn.map(p => s * p.x)), stem = high - low > .024;
  // The foot of the stem, or the dome a little in from its face where it is wider
  // than its outline further out.
  const y = stem ? low + .12 * (high - low) : (low + high) / 2, slice = worn.filter(p => Math.abs(p.y - y) < .003 && (stem || s * p.x > far - .006)), [back, front] = ends('z', slice), [inner, outer] = ends('x', slice);
  const point = vec(stem ? (inner + outer) / 2 : s * (far - .003), y, (back + front) / 2), { parts } = yield* touch.resolving(touch.anchor('ear', side), side);
  const ways = [];
  // Across an upright stem, or anywhere round a rim.
  const most = stem ? 24 : 84;
  for (let tilt = -most; tilt <= most; tilt += 12) for (let turn = -20; turn <= 80; turn += 10) {
    const across = vec(0, Math.sin(tilt * DEG), -Math.cos(tilt * DEG)), ahead = vec(-s, 0, 0).applyAxisAngle(across, s * turn * DEG);
    ways.push({ across, ahead, cost: (tilt / (stem ? 30 : 60)) ** 2 + ((turn - 25) / 40) ** 2 });
  }
  const taken = yield* takingHold(human, { side, frame: 'head', point, pinch: yield* pinching(human, side, front - back + (stem ? .0006 : .0016)), ways, parts });
  const axis = vec(1, 0, 0), centre = vec(s * far, (stem ? high : y) - .009 * stem, (back + front) / 2);
  const path = (share, turned = share) => {
    const turn = new Quaternion().setFromAxisAngle(axis, -TURN * DEG * turned);
    return { turn, shift: centre.clone().sub(centre.clone().applyQuaternion(turn)).add(vec(s * PULL * share, 0, 0)) };
  };
  return { thing, shown, taken, path, way: [s * .85, -.25, .4] };
}

export function* planningEarbud(scene, { off, hand, start, reach = .8, hold = true, leave = .8 }) {
  return yield* planningTake(scene, { off, hand, start, reach, hold, leave, slide: .4, carry: .75, nod: NOD, ...yield* gripOf(scene, hand, start) });
}

// Pressed in and turned to and fro where it sits.
export function* planningAdjust(scene, { hand, start, reach = .7, hold = .8, leave = .7 }) {
  if (hold === true) throw new RangeError('Expected `hold` in seconds');
  const { human, touch, under } = scene, { thing, taken, path, way } = yield* gripOf(scene, hand, start), name = 'hand_' + hand[0], contact = start + reach, release = contact + hold;
  const plan = yield* touch.planning({ hand, start, reach, hold, leave, place: { ...taken.hand, way }, using: { patch: 'index.tip', approach: .02 }, nod: NOD }, { pose: under }), key = plan.tracks[0].keys[0];
  const wrist = vec(key.position), palm = new Quaternion(...key.quaternion);
  const wiggle = t => { const share = (t - contact) / hold; return share > 0 && share < 1 ? Math.sin(2 * Math.PI * share) * Math.sin(Math.PI * share) * ease(share, 0, .2) * (1 - ease(share, .8, 1)) : 0; };
  const press = t => ease(t, contact, contact + .3 * hold) * (1 - ease(t, release - .3 * hold, release));
  yield* poseInSteps(human, plan.pose(contact));
  const offset = thing.offset(human.bones[name]), held = t => t > contact && t < release;
  return {
    ...plan, held,
    pose(t, entry = under(t)) {
      const met = plan.pose(t, entry);
      if (!held(t)) return met;
      const { turn, shift } = path(-.04 * press(t), .7 * wiggle(t)), { dent, ...firm } = met.hands[name];
      return { ...met, hands: { ...met.hands, [name]: { ...firm, dent, position: wrist.clone().applyQuaternion(turn).add(shift).toArray(), quaternion: turn.multiply(palm).toArray() } } };
    },
    carry(t) { held(t) ? thing.hold(human.bones[name], offset) : thing.wear(); },
    marks: { contact, release, taken },
  };
}
