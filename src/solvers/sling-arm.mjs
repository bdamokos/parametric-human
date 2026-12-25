// The arm of somebody who wears a sling: the upper arm hangs a little forward
// at the side, the elbow is bent by about 90 degrees with the hand slightly
// higher, and the forearm lies across the front of the clothes with the thumb up.
import { Vector3 } from 'three';
import { createBodyEnvelope, thickness } from '../shared/body-envelope.mjs';
import { handModel, namedAngles } from '../shared/hand-model.mjs';
import { restingHand } from '../shared/hand-contact.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { createArmReader } from './standing-hands.mjs';

const v = (...a) => new Vector3(...a), RAD = Math.PI / 180, UP = v(0, 1, 0);
const over = x => (x > 0 ? x * x : 0), range = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);
const place = object => object.getWorldPosition(v());
const limb = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/;
// Room between the clothes and the sleeve for two layers of cloth, in metres.
const ROOM = .009, CELL = .012;

// Where the forearm is against the front of the clothes, in cells along it and
// up. The smallest distance between the two is what the arm has to spare.
function measure(figure, s, { elbow, knuckle, front }) {
  const axis = knuckle.clone().sub(elbow), length = axis.length();
  axis.normalize();
  const up = UP.clone().addScaledVector(axis, -axis.y).normalize(), out = up.clone().cross(axis);
  if (out.dot(front) < 0) out.negate();
  const trunk = new Map(), arm = new Map(), p = v();
  for (const mesh of figure.lod[0]) if (mesh.isSkinnedMesh && /^(Human_skin$|Garment_)/.test(mesh.material.name)) {
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry, bones = mesh.skeleton.bones.map(({ name }) => (limb.test(name) ? name.at(-1) : ''));
    const used = new Uint8Array(position.count);
    for (const i of index.array) used[i] = 1;
    for (let i = 0; i < position.count; i++) if (used[i]) {
      let own = 0, other = 0;
      for (let j = 0; j < 4; j++) {
        const side = bones[skinIndex.getComponent(i, j)];
        if (side === s) own += skinWeight.getComponent(i, j); else if (side) other += skinWeight.getComponent(i, j);
      }
      if (other > .5) continue;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(elbow);
      const x = p.dot(axis), y = p.dot(up), z = p.dot(out);
      if (x < -.01 || x > length || Math.abs(y) > .075 || Math.abs(z) > .16) continue;
      const cell = Math.round(x / CELL) * 64 + Math.round(y / CELL) + 32, [map, k] = own > .5 ? [arm, -1] : [trunk, 1];
      map.set(cell, Math.max(map.get(cell) ?? -Infinity, k * z));
    }
  }
  let gap = Infinity;
  for (const [cell, z] of arm) if (trunk.has(cell)) gap = Math.min(gap, -z - trunk.get(cell));
  return gap;
}

// Returns the pose with the arm in it, for setPose. `side` is the arm in the
// sling and `height` how much higher the wrist is than the elbow, in metres.
// `pose` is what the rest of the body does. The figure is posed on the way.
export function slingArm(figure, { side = 'left', height = .035 } = {}, pose = {}) {
  if (!['left', 'right', 'l', 'r'].includes(side)) throw new RangeError('Expected side left or right');
  if (!Number.isFinite(height) || height < 0 || height > .1) throw new RangeError('Expected height from 0 to 0.1 metres');
  const s = side[0], sign = s === 'l' ? 1 : -1, { skeleton, bones } = figure, read = createArmReader(skeleton);
  const { ['clavicle_' + s]: _, ['wrist_' + s]: __, ...joints } = pose.joints ?? {};
  const start = { ...pose, joints: { ...joints, ['shoulder_' + s]: { raise: 12, abduct: 14 }, ['elbow_' + s]: { flex: 12 } } };
  // The fingers hang curled over the edge of the sling.
  const name = s === 'l' ? 'left' : 'right', model = handModel(skeleton, s), curled = namedAngles(model, restingHand(model).map((x, i) => (['mcp', 'pip', 'dip'].includes(model.angles[i].control) ? 1.25 * x : x)));
  let room = ROOM, best = null, result;
  for (let pass = 0; pass < 4; pass++) {
    figure.setPose(start);
    figure.root.updateMatrixWorld(true);
    const at = Object.fromEntries(['upperarm_', 'lowerarm_', 'hand_', 'middle_01_'].map(name => [name, place(bones[name + s])]));
    const upper = at.upperarm_.distanceTo(at.lowerarm_), lower = at.lowerarm_.distanceTo(at.hand_), palm = at.hand_.distanceTo(at.middle_01_), k = (upper + lower) / .52;
    const across = place(bones.upperarm_l).sub(place(bones.upperarm_r)).setY(0).normalize(), front = across.clone().cross(UP), outward = across.multiplyScalar(sign);
    const body = createBodyEnvelope(skeleton), outline = body.read([], 1, { legs: false }), radii = body.radii[s], n = v(), rise = Math.asin(Math.min(.5, height / lower));
    // The arm for an upper arm that leans ahead and out, and a forearm turned
    // from straight across towards straight ahead, all in degrees.
    const build = ([ahead, out, turn]) => {
      const elbow = at.upperarm_.clone().addScaledVector(v().addScaledVector(UP, -1).addScaledVector(front, Math.tan(ahead * RAD)).addScaledVector(outward, Math.tan(out * RAD)).normalize(), upper);
      const dir = v().addScaledVector(outward, -Math.cos(turn * RAD)).addScaledVector(front, Math.sin(turn * RAD)).multiplyScalar(Math.cos(rise)).addScaledVector(UP, Math.sin(rise));
      return { elbow, dir, wrist: elbow.clone().addScaledVector(dir, lower) };
    };
    const cost = x => {
      const { elbow, dir } = build(x), [ahead, out, turn] = x;
      let sum = ((ahead - 8) / 10) ** 2 + ((out - 5) / 7) ** 2 + 1.5 * (turn / 25) ** 2 + 40 * (over(-ahead / 10) + over(-out / 10));
      for (let i = 0; i <= 8; i++) {
        const far = (lower + palm) * i / 8, t = Math.min(1, far / lower), r = far > lower ? .024 * k : thickness(radii.lower, t);
        sum += over((r + room * k - body.distance(outline, n.copy(elbow).addScaledVector(dir, far), v())) / (.004 * k));
      }
      // The upper arm may press lightly against the side.
      for (const t of [.6, .8, .95]) sum += .3 * over((thickness(radii.upper, t) - .004 * k - body.distance(outline, n.copy(at.upperarm_).lerp(elbow, t), v())) / (.006 * k));
      return sum;
    };
    let x = best, now = best ? cost(best) : Infinity;
    if (!best) for (const a of range(0, 40, 8)) for (const b of range(0, 24, 8)) for (const c of range(0, 64, 8)) {
      const next = cost([a, b, c]);
      if (next < now) [x, now] = [[a, b, c], next];
    }
    for (let step = 4; step > .2;) {
      let better = false;
      for (let i = 0; i < 3; i++) for (const by of [step, -step]) {
        const near = x.with(i, x[i] + by), next = cost(near);
        if (next < now) [x, now, better] = [near, next, true];
      }
      if (!better) step /= 2;
    }
    best = x;
    const { elbow, dir, wrist } = build(x), inward = v().crossVectors(UP, dir).normalize();
    if (inward.dot(front) > 0) inward.negate();
    solveHandChain(skeleton, s, { position: wrist, fingerDir: dir, palmNormal: inward, elbowPole: elbow, elbowFixed: true }, { spine: false });
    figure.root.updateMatrixWorld(true);
    result = { ...pose, joints: { ...pose.joints, ...read(s) }, fingers: { ...pose.fingers, [name]: pose.fingers?.[name] ?? curled } };
    // Clothes and flesh have moved with the arm. Look at what is really there.
    figure.setPose(result);
    figure.root.updateMatrixWorld(true);
    const gap = measure(figure, s, { elbow: place(bones['lowerarm_' + s]), knuckle: place(bones['middle_01_' + s]), front });
    result.gap = gap; result.x = x;
    if (!Number.isFinite(gap) || Math.abs(gap - ROOM * k) < .002) break;
    room += Math.max(-.03, Math.min(.03, ROOM - gap / k));
  }
  return result;
}
