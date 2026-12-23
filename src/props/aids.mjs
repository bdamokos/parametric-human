// MIT code · CC0 1.0 procedural geometry. Light models of the aids, for first
// use and for crowds.
import { Quaternion, Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { addGrain } from './aid-grain.mjs';
import { loadTyres } from './aid-tyres.mjs';
import { wearAid } from './aid-wear.mjs';
import { createWalkingAid } from './aids-walking.mjs';
import { createWheeledAid } from './aids-wheeled.mjs';
import { DETAIL } from './parts.mjs';

export { aids, readAid } from '../shared/aids.mjs';
export { wearAid };

const builders = { stick: createWalkingAid, crutches: createWalkingAid, axillary_crutches: createWalkingAid, walker: createWalkingAid,
  rollator: createWheeledAid, pram: createWheeledAid, pushchair: createWheeledAid, wheelchair: createWheeledAid, power_chair: createWheeledAid, scooter: createWheeledAid };

// `aid` is a name or a record: `plan.aid` or `plan.thing` has the size that a
// plan found for its person. `side` is the hand that holds a stick or a crutch.
// From the `preview` level up the model shows some `wear`, by `seed`.
export function createAid(aid, { side = 'left', level = 'live', colors = {}, wear, seed } = {}) {
  const record = readAid(aid), detail = DETAIL[level], build = builders[record.model];
  if (!detail) throw RangeError('Unknown level ' + level);
  if (!build) throw RangeError(record.label + ' has no light model');
  const root = build(record, { side, detail, colors });
  root.userData.rigid = !detail.close;
  const grain = detail.close ? addGrain(root.userData.materials) : [];
  if (detail.close) wearAid(root, { wear, seed });
  root.userData.dispose = () => {
    root.traverse(o => o.geometry?.dispose());
    for (const o of [...grain, ...root.userData.worn ?? []]) o.dispose();
    Object.values(root.userData.materials).forEach(m => m.dispose());
  };
  return root;
}

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), turn = new Quaternion(), resting = new WeakMap();
// Turns a named part about its own axis, from the way it rests in the model.
function turnPart(root, name, axis, angle) {
  const part = root.getObjectByName(name);
  if (!part) return;
  if (!resting.has(part)) resting.set(part, part.quaternion.clone());
  part.quaternion.copy(resting.get(part)).multiply(turn.setFromAxisAngle(axis, angle));
}

// Puts a model where a solver says, `aids.left` or `thing`, and turns its parts:
// the wheels, and the brake levers by `squeeze` from 0 to 1. Works for any
// object whose parts have the names in docs/aids.md.
export function moveAid(root, { position, quaternion, wheels = {}, squeeze }) {
  root.position.copy(position);
  root.quaternion.copy(quaternion);
  for (const [name, { spin, steer }] of Object.entries(wheels)) {
    turnPart(root, name, X, spin);
    if (steer !== undefined) turnPart(root, name + '_fork', Y, -steer);
  }
  if (!root.userData.rigid) loadTyres(root);
  if (squeeze !== undefined) for (const side of ['left', 'right']) turnPart(root, 'brake_' + side, X, .13 * squeeze);
}
