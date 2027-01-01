// Something small that a hand takes from where it is worn, or puts there: the
// pinch that holds it, the way it goes with the hand, and the hand before the
// chest that keeps it. Metres in the space of the joint that wears it.
import { Matrix4, Quaternion } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { handSkin, patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';
import { found, nearest } from '../shared/worn-surface.mjs';
import { at, DEG, facing, handIn, turnOf, vec } from './habit-body.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { planningHandshape } from './handshapes.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { meet, meeting } from './touch-settle.mjs';

// Where each mesh hangs while it is worn, and all that have left their place.
const homes = new WeakMap(), away = new WeakMap();
const placed = mesh => [mesh.position, mesh.quaternion, mesh.scale].map(x => x.clone());
const put = (mesh, [position, quaternion, scale]) => {
  mesh.position.copy(position);
  mesh.quaternion.copy(quaternion);
  mesh.scale.copy(scale);
  mesh.updateMatrixWorld(true);
};
// Everything is worn while a plan measures. The answer puts it back into the hand.
export function wearAll(human) {
  const known = away.get(human), now = [...known ?? []].map(mesh => [mesh, placed(mesh)]), bent = [...bends.get(human) ?? []].map(close => close());
  for (const [mesh] of now) put(mesh, homes.get(mesh));
  return () => { for (const [mesh, place] of now) { put(mesh, place); known.add(mesh); } for (const again of bent) again(); };
}
// Things that bend or fold say how to straighten them. That returns how to go back.
const bends = new WeakMap();
export const straighten = (human, close) => bends.set(human, (bends.get(human) ?? new Set()).add(close));

// Meshes that leave their socket together. `offset` is where the socket is as
// seen from the hand.
export function carried(human, meshes) {
  const [{ parent }] = meshes, m = new Matrix4();
  for (const mesh of meshes) if (!homes.has(mesh)) homes.set(mesh, placed(mesh));
  const known = away.get(human) ?? new Set(), home = meshes.map(mesh => m.compose(...homes.get(mesh)).clone());
  away.set(human, known);
  return {
    meshes, parent,
    wear() { for (const mesh of meshes) if (known.delete(mesh)) put(mesh, homes.get(mesh)); },
    offset: hand => hand.matrixWorld.clone().invert().multiply(parent.matrixWorld),
    hold(hand, offset) {
      const matrix = parent.matrixWorld.clone().invert().multiply(hand.matrixWorld).multiply(offset);
      meshes.forEach((mesh, i) => {
        m.multiplyMatrices(matrix, home[i]).decompose(mesh.position, mesh.quaternion, mesh.scale);
        mesh.updateMatrixWorld(true);
        known.add(mesh);
      });
    },
  };
}

// Points of the meshes in the space of a joint, as they are worn.
export function pointsOf(human, meshes, frame, step = 1) {
  const into = human.bones[frame].matrixWorld.clone().invert(), out = [];
  for (const mesh of meshes) {
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i += step) out.push(vec().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(into));
  }
  return out;
}

// The three fingers beside the pinch stay loosely bent.
const LOOSE = { ...HANDSHAPES.edge_pinch.angles, middle: { mcp: 42, pip: 50, dip: 20, spread: 0 }, ring: { mcp: 46, pip: 54, dip: 22, spread: 0, cup: 3 }, pinky: { mcp: 46, pip: 54, dip: 22, spread: 2, cup: 6 } };
// The angles of a pinch. Both hands are mirror images, so what one has found serves the other.
const pinches = new WeakMap();
function* pinched(skeleton, gap, angles) {
  const key = JSON.stringify([gap, angles]);
  if (!pinches.has(skeleton)) pinches.set(skeleton, new Map());
  const known = pinches.get(skeleton);
  if (!known.has(key)) known.set(key, (yield* planningHandshape(skeleton, 'left', { angles, contacts: [{ a: 'thumb.pad', b: 'index.pad', gap, slide: .5, face: .4 }] })).values);
  return known.get(key).slice();
}
// Thumb and index finger with `gap` metres between their pads.
export const pinchOf = (...given) => finish(pinching(...given));
// The same in short steps.
export function* pinching(human, side, gap, angles = LOOSE) {
  const name = side === 'l' ? 'left' : 'right';
  const values = yield* pinched(human.skeleton, gap, angles), skin = handSkin(human.skeleton, name);
  poseSkin(skin, values);
  const [thumb, index] = ['thumb.pad', 'index.pad'].map(place => patchPoint(skin, patch(skin, place), vec())), across = index.clone().sub(thumb).normalize(), middle = thumb.clone().lerp(index, .5);
  const knuckle = skin.model.digits.index.at(-3).p.clone(), ahead = middle.clone().sub(knuckle);
  return { skin, values, middle, frame: basis(across, ahead) };
}
// x across the pinch from thumb to finger, y the way the fingers point.
export const basis = (across, ahead) => {
  const x = across.clone().normalize(), y = ahead.clone().addScaledVector(x, -ahead.dot(x)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
};

// The arm that brings a hand to a place in the space of a joint, and how far
// that is from an arm at ease: the wrist near straight, the elbow below the shoulder
// and not before the chest.
export function reachFor(human, side, frame, p, q, cost = 0) {
  const { skeleton, bones } = human, size = human.root.scale.x, joints = armOf(human, side), saved = joints.map(bone => bone.quaternion.clone());
  const arm = solveHandChain(skeleton, side, { position: bones[frame].localToWorld(p.clone()), quaternion: turnOf(bones[frame]).multiply(q) }, { spine: false });
  joints.forEach((bone, i) => bone.quaternion.copy(saved[i]));
  bones['clavicle_' + side].updateMatrixWorld(true);
  const inward = arm.shoulder.clone().sub(arm.elbow).applyQuaternion(facing(human, 'spine_03').invert()).x * (side === 'l' ? 1 : -1) / size;
  const over = (x, limit, unit) => Math.max(0, Math.abs(x) - limit) / unit;
  return { arm, cost: cost + (arm.positionError / size / .004) ** 2 + (arm.orientationError / .02) ** 2 + (arm.wristFlex / .6) ** 2 + over(arm.wristFlex, .95, .15) ** 2 + (arm.wristDeviation / .3) ** 2 + .3 * arm.pronation ** 2 + over(arm.pronation, 1.3, .2) ** 2
    + 6 * Math.max(0, (arm.elbow.y - arm.shoulder.y) / size + .06) / .1 + (Math.max(0, inward) / .06) ** 2 };
}

// Move a posed hand out along `way` until it no longer sinks in.
export function freeOf({ skin, values }, parts, { p, q }, way) {
  const spot = p.clone();
  let off = 0, deep = 0;
  poseSkin(skin, values);
  for (let i = 0; i < 8; i++) {
    deep = 0;
    meet(skin, parts, { p: spot, q }, 0, (_part, gap) => { deep = Math.max(deep, -gap); });
    if (deep < .0012) break;
    off += Math.max(.0015, deep);
    spot.copy(p).addScaledVector(way, off);
  }
  return { p: spot, off, deep };
}

// Turn the pinch about the thing until the arm is at ease and the hand is clear
// of skin, clothes and the thing itself. Each of the `ways` tells the direction
// from thumb to finger, `across`, the way the fingers point, `ahead`, both in the
// figure's directions, and what it costs.
const worse = {};
export const takeHold = (...given) => finish(takingHold(...given));
export function* takingHold(human, { side, frame, point, pinch, ways, parts }) {
  const { bones } = human, rest = facing(human, frame);
  const own = turnOf(bones[frame]).invert().multiply(rest), tries = [];
  for (const { across, ahead, cost: base } of ways) {
    yield;
    const q = own.clone().multiply(basis(across, ahead)).multiply(pinch.frame.clone().invert()), p = point.clone().sub(pinch.middle.clone().applyQuaternion(q));
    tries.push({ p, q, ahead: ahead.clone().applyQuaternion(own), ...reachFor(human, side, frame, p, q, base) });
  }
  tries.sort((a, b) => a.cost - b.cost);
  poseSkin(pinch.skin, pinch.values);
  let best = null;
  for (const one of tries.slice(0, 40)) {
    if (best && one.cost > best.whole) break;
    yield;
    // Held nearer to the tips, the fingers reach less far past it.
    for (const back of [0, .003, .006, .009]) {
      const now = { ...one, p: one.p.clone().addScaledVector(one.ahead, -back), deep: 0 };
      let sum = 0;
      const weigh = () => now.whole = one.cost + (back / .006) ** 2 + (Math.max(0, now.deep - .001) / .001) ** 2 + sum / .02;
      // Both only grow. One that is worse than the best already needs no closer look.
      try {
        yield* meeting(pinch.skin, parts, now, 0, (_part, gap) => { now.deep = Math.max(now.deep, -gap); sum -= gap; if (best && now.deep >= .001 && weigh() > best.whole) throw worse; });
      } catch (stop) { if (stop !== worse) throw stop; }
      weigh();
      if (!best || now.whole < best.whole) best = now;
      if (now.deep < .001) break;
    }
  }
  return { hand: { frame, position: best.p.toArray(), quaternion: best.q.toArray(), digits: Array.from(pinch.values), elbow: bones.spine_03.worldToLocal(best.arm.elbow.clone()).toArray() }, deep: best.deep, cost: best.whole, arm: best.arm };
}
export const armOf = ({ skeleton }, side) => skeleton.bones.filter(({ name }) => new RegExp(`^(clavicle|scapula|upperarm|lowerarm|hand).*_${side}$`).test(name));

// A hand before the lower chest, the forearm a little up, turned so that what it
// holds hangs clear of the clothes. `things` are points as seen from the hand.
export function keepBefore(human, { side, things, digits, parts }) {
  const { skeleton, bones } = human, s = side === 'l' ? 1 : -1, chest = facing(human, 'spine_03'), size = human.root.scale.x, shoulder = at(bones['upperarm_' + side]);
  const upper = bones['lowerarm_' + side].position.length() * size, fore = bones['hand_' + side].position.length() * size, saved = armOf(human, side).map(bone => bone.quaternion.clone()), into = bones.spine_03.matrixWorld.clone().invert();
  const way = (up, out) => vec(s * Math.cos(up * DEG) * Math.sin(out * DEG), Math.sin(up * DEG), Math.cos(up * DEG) * Math.cos(out * DEG)).applyQuaternion(chest);
  const elbow = shoulder.clone().addScaledVector(way(-68, 14), upper);
  let best = null;
  for (const rise of [8, 18]) for (const inward of [20, 32, 44]) for (const roll of [-20, 5, 30, 55, 80]) for (const flex of [-20, 0, 20]) {
    const along = way(rise, -inward), position = elbow.clone().addScaledVector(along, fore);
    // The palm faces the middle at a roll of 0 and the floor at 90.
    const palm = vec(0, 1, 0).applyQuaternion(chest).cross(along).normalize().multiplyScalar(-s).applyAxisAngle(along, s * roll * DEG);
    const fingers = along.clone().multiplyScalar(Math.cos(flex * DEG)).addScaledVector(palm, Math.sin(flex * DEG));
    const arm = solveHandChain(skeleton, side, { position, fingerDir: fingers, palmNormal: palm, elbowPole: elbow }, { spine: false });
    armOf(human, side).forEach((bone, i) => bone.quaternion.copy(saved[i]));
    bones['clavicle_' + side].updateMatrixWorld(true);
    // Only a hand that would do goes through the search for clothes in the way.
    let cost = (flex / 25) ** 2 + ((rise - 14) / 14) ** 2 + ((inward - 32) / 20) ** 2 + ((roll - 35) / 45) ** 2 + (arm.positionError / size / .005) ** 2 + (arm.pronation / 1.2) ** 2, near = 0;
    if (best && cost >= best.cost) continue;
    const place = new Matrix4().compose(arm.position, arm.quaternion, vec(size, size, size)).premultiply(into), p = vec();
    for (const thing of things) {
      p.copy(thing).applyMatrix4(place);
      for (const part of parts) if (part.kind !== 'hair' && nearest(part, p.x, p.y, p.z, .09)) near = Math.max(near, .035 - found.gap);
    }
    cost += (near / .012) ** 2;
    if (!best || cost < best.cost) best = { cost, near, roll, flex, rise, inward, spec: { ...handIn(human, 'spine_03', arm.position, arm.quaternion), digits, elbow: bones.spine_03.worldToLocal(arm.elbow.clone()).toArray() } };
  }
  return best;
}
