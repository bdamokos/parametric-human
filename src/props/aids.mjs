// MIT code · CC0 1.0 procedural geometry. Light models of the aids, for first
// use and for crowds.
import { Quaternion, Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { layOnSeat } from './aid-clothes.mjs';
import { addGrain } from './aid-grain.mjs';
import { wearHarness } from './aid-harness.mjs';
import { loadTyres } from './aid-tyres.mjs';
import { wearAid } from './aid-wear.mjs';
import { fitRisers } from './aids-seated.mjs';
import { createWalkingAid } from './aids-walking.mjs';
import { createWheeledAid, seatShell } from './aids-wheeled.mjs';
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
  root.userData.aid = record;
  root.userData.level = level;
  const grain = detail.close ? addGrain(root.userData.materials) : [];
  if (detail.close) wearAid(root, { wear, seed });
  root.userData.dispose = () => {
    root.traverse(o => o.geometry?.dispose());
    for (const o of [...grain, ...root.userData.worn ?? []]) o.dispose();
    Object.values(root.userData.materials).forEach(m => m.dispose());
  };
  return root;
}

const laid = new WeakMap();
// Straps a seated rider into a pushchair, over the clothes and as both are now:
// call it after the first `evaluateRide`. The harness then follows the rider by
// itself, and what the rider wears gives way to the seat. Without a rider it lies
// on the seat again.
export function strapIn(pushchair, rider) {
  const { aid, level, materials } = pushchair.userData, before = pushchair.getObjectByName('harness_worn'), lying = pushchair.getObjectByName('harness');
  if (aid?.model !== 'pushchair') throw RangeError((aid?.label ?? 'This model') + ' has no harness. Expected a pushchair from `createAid`');
  if (before) { before.traverse(o => { o.geometry?.dispose(); o.skeleton?.dispose(); }); before.removeFromParent(); }
  if (lying) lying.visible = !rider;
  laid.get(pushchair)?.();
  laid.delete(pushchair);
  if (!rider) return pushchair;
  const detail = DETAIL[level], { above, w, long } = seatShell(aid, Boolean(detail.close));
  laid.set(pushchair, layOnSeat(pushchair, { above, w }, rider));
  wearHarness(pushchair, { on: above, w, long }, rider, detail, materials);
  return pushchair;
}

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), turn = new Quaternion(), line = new Vector3(), hub = new Vector3(), resting = new WeakMap(), places = new WeakMap();
// Turns a named part about its own axis, from the way it rests in the model.
function turnPart(root, name, axis, angle) {
  const part = root.getObjectByName(name);
  if (!part) return;
  if (!resting.has(part)) resting.set(part, part.quaternion.clone());
  part.quaternion.copy(resting.get(part)).multiply(turn.setFromAxisAngle(axis, angle));
}

function raise(part, by) {
  if (!places.has(part)) places.set(part, part.position.y);
  part.position.y = places.get(part) + by;
}

// Moves a sprung wheel up by `lift`: its arm swings about the hinge until the
// hub is there. Without an arm the fork slides.
function liftWheel(root, name, lift) {
  const wheel = root.getObjectByName(name), arm = root.getObjectByName(name + '_arm');
  if (!wheel) return;
  if (!arm) {
    const part = root.getObjectByName(name + '_fork') ?? wheel;
    raise(part, lift);
    return;
  }
  turnPart(root, name + '_arm', X, 0);
  wheel.updateWorldMatrix(true, false);
  arm.worldToLocal(hub.setFromMatrixPosition(wheel.matrixWorld));
  const above = Math.asin(Math.max(-1, Math.min(1, (hub.y + lift) / Math.hypot(hub.y, hub.z)))), from = Math.atan2(hub.y, Math.abs(hub.z));
  turnPart(root, name + '_arm', X, (hub.z > 0 ? 1 : -1) * (from - above));
}

// Puts a model where a solver says, `aids.left` or `thing`, and turns its parts:
// the wheels, which `lift` where they are sprung, the brake levers by `squeeze`
// from 0 to 1, and in `parts` any other by an { axis, angle }. `armrests` says how
// far both stand above their height in the record. Works for any object whose
// parts have the names in docs/aids.md.
export function moveAid(root, { position, quaternion, wheels = {}, parts = {}, squeeze, armrests, risers }) {
  root.position.copy(position);
  root.quaternion.copy(quaternion);
  for (const [name, { spin, steer, lift }] of Object.entries(wheels)) {
    turnPart(root, name, X, spin);
    if (steer !== undefined) turnPart(root, name + '_fork', Y, -steer);
    if (lift !== undefined) liftWheel(root, name, lift);
  }
  for (const [name, { axis, angle }] of Object.entries(parts)) turnPart(root, name, line.fromArray(axis), angle);
  fitRisers(root, risers, resting);
  if (!root.userData.rigid) loadTyres(root, wheels);
  if (squeeze !== undefined) for (const side of ['left', 'right']) turnPart(root, 'brake_' + side, X, .13 * squeeze);
  if (armrests !== undefined) for (const side of ['left', 'right']) { const part = root.getObjectByName('armrest_' + side); if (part) raise(part, armrests); }
}
