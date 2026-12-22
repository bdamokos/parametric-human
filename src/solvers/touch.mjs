// Ask a hand to touch a place on the body, on clothes or on the other hand.
// createTouch measures what is worn there and plans the contact; the result is
// plain pose data for setPose, a function of time.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { locate, readPlace } from '../shared/touch-places.mjs';
import { createSurfaceReader, leave, nearest, found } from '../shared/worn-surface.mjs';
import { handSkin, patch, patchNormal, patchPoint, poseSkin } from './hand-contact.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { clearanceOf, meet, settle, sink } from './touch-settle.mjs';
import { GRIPS } from './touch-grips.mjs';

const DEG = Math.PI / 180;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const armJoints = ['clavicle', 'upperarm', 'lowerarm', 'hand'];
const own = side => new Set(['upperarm', 'upperarm_half', 'lowerarm', 'hand', 'ring_metacarpal', 'pinky_metacarpal',
  ...['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap(d => ['01', '02', '03', '01_half', '02_half'].map(n => d + '_' + n))].map(name => name + '_' + side)
  .concat('socket_wrist_' + side));
const sideOf = side => {
  if (['l', 'left'].includes(side)) return 'l';
  if (['r', 'right'].includes(side)) return 'r';
  throw new RangeError('Expected the left or right hand');
};

export function createTouch(figure) {
  const { skeleton, bones } = figure, reader = createSurfaceReader(figure);
  const body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const skins = { l: handSkin(skeleton, 'left'), r: handSkin(skeleton, 'right') };
  if (!skins.l || !skins.r) throw new Error('Touch needs an assembled figure with both hands');
  const joint = name => {
    const i = skeleton.bones.findIndex(bone => bone.name === name);
    if (i < 0) {
      const mark = figure.meta.landmarks?.[name];
      return mark ? v(...mark.position) : null;
    }
    return v().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
  };
  const full = () => (body.geometry.userData.fullIndex ?? body.geometry.index).array;
  const places = new Map();
  let rest;

  // The place on the bare skin: a triangle, found once per figure.
  function anchor(name, side) {
    const place = readPlace(name, side);
    if (!places.has(place.name)) {
      rest ??= { points: fittedPositions(body), index: full(), joint, meta: figure.meta };
      places.set(place.name, { ...place, ...locate(place, rest) });
    }
    return places.get(place.name);
  }

  // Average normal of the faces around a point, for a finger-sized area.
  function smoothNormal(points, faces, at, fallback, radius = .011, keep) {
    const sum = v(), a = v(), b = v(), c = v();
    for (let k = 0; k < faces.length; k += 3) {
      if (keep && !keep[k / 3]) continue;
      a.fromArray(points, 3 * faces[k]);
      if (Math.abs(a.x - at.x) > .03 || Math.abs(a.y - at.y) > .03 || Math.abs(a.z - at.z) > .03) continue;
      b.fromArray(points, 3 * faces[k + 1]);
      c.fromArray(points, 3 * faces[k + 2]);
      const d = (a.x + b.x + c.x - 3 * at.x) ** 2 + (a.y + b.y + c.y - 3 * at.y) ** 2 + (a.z + b.z + c.z - 3 * at.z) ** 2;
      if (d > 9 * radius * radius) continue;
      b.sub(a).cross(c.sub(a));
      if (b.dot(fallback) > 0) sum.add(b);
    }
    return sum.lengthSq() > 0 ? sum.normalize() : fallback.clone();
  }

  // What a hand meets at a place in the pose of the moment, in the space of the
  // joint that carries the place.
  function resolve(target, side, radius = .24) {
    const into = reader.space(target.bone), points = reader.points(body, into), index = full();
    const p = v(), a = v(), b = v();
    target.ids.forEach((i, k) => p.addScaledVector(a.fromArray(points, 3 * i), target.weight[k]));
    const flat = a.fromArray(points, 3 * target.ids[1]).sub(b.fromArray(points, 3 * target.ids[0])).cross(v().fromArray(points, 3 * target.ids[2]).sub(b)).normalize().clone();
    const out = smoothNormal(points, index, p, flat), parts = reader.around(target.bone, p, radius, own(side));
    const carries = part => part.kind === 'skin' || part.kind === 'cloth';
    const cover = leave(parts, p, out, .09, carries), bare = p.clone();
    let hair = leave(parts, p, out, .05, part => part.kind === 'hair')?.t ?? 0;
    const place = cover ? { point: cover.point, normal: smoothNormal(cover.part.points, cover.part.faces, cover.point, cover.normal, .011, cover.part.keep), kind: cover.part.kind }
      : { point: p.clone(), normal: out, kind: 'skin' };
    hair = Math.max(0, hair - (cover?.t ?? 0));
    return { parts, bare, out, ...place, lift: Math.min(.35 * hair, .007), bone: target.bone };
  }

  // Glasses or a hearing device may sit on the place. Look for the closest
  // free spot that a fingertip fits.
  function clear(at, room) {
    const hard = at.parts.filter(part => part.kind === 'hard');
    const free = p => hard.every(part => !nearest(part, p.x, p.y, p.z, room) || found.gap >= room) && !leave(hard, p, at.normal, .03);
    const tip = p => p.clone().addScaledVector(at.normal, .5 * room);
    if (!hard.length || free(tip(at.point))) return { ...at, moved: 0 };
    const u = v(Math.abs(at.normal.y) < .9 ? 0 : 1, Math.abs(at.normal.y) < .9 ? 1 : 0, 0).cross(at.normal).normalize(), w = at.normal.clone().cross(u);
    for (let r = .004; r <= .04; r += .004) for (let k = 0; k < 16; k++) {
      const angle = k * Math.PI / 8, from = at.point.clone().addScaledVector(u, r * Math.cos(angle)).addScaledVector(w, r * Math.sin(angle)).addScaledVector(at.normal, -.02);
      const hit = leave(at.parts, from, at.normal, .05, part => part.kind === 'skin' || part.kind === 'cloth');
      if (!hit || !free(tip(hit.point))) continue;
      return { ...at, point: hit.point, normal: smoothNormal(hit.part.points, hit.part.faces, hit.point, hit.normal, .011, hit.part.keep), kind: hit.part.kind, moved: hit.point.distanceTo(at.point) };
    }
    return { ...at, moved: 0, blocked: true };
  }

  const m = new Matrix4(), scale = v();
  const limb = side => armJoints.map(name => bones[name + '_' + side]).concat(bones['upperarm_half_' + side] ?? [], skins[side].model.hinges.map(h => h.bone));
  function toWorld(bone, p, q) {
    m.copy(bones[bone].matrixWorld);
    const position = p.clone().applyMatrix4(m), quaternion = new Quaternion();
    m.decompose(v(), quaternion, scale);
    return { position, quaternion: quaternion.multiply(q) };
  }

  // Try the wrist in a fan of orientations around the wished one and keep the
  // most comfortable. The arm solver knows the joint limits and the trunk.
  function comfortable(side, grip, at, values) {
    const skin = skins[side], { model } = skin, saved = limb(side).map(bone => bone.quaternion.clone());
    poseSkin(skin, values);
    const own = patch(skin, grip.patch), point = patchPoint(skin, own, v()), face = patchNormal(skin, own, v());
    const line = grip.axis(model), s = side === 'l' ? 1 : -1;
    const frame = (along, out) => {
      const y = out.clone().normalize(), x = along.clone().addScaledVector(y, -along.dot(y)).normalize();
      return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
    };
    const hand = frame(line, face).invert(), wished = v(s * (grip.along[0] ?? 0), grip.along[1], grip.along[2]);
    // `along` is given in the figure's own directions.
    wished.applyQuaternion(upright(at.bone).invert());
    let best = null;
    for (const lean of grip.lean ?? [0, -14, 14]) for (const roll of grip.fan ?? [0, -15, 15, -30, 30, -50, 50, -75, 75]) {
      const out = at.normal.clone().negate(), side1 = wished.clone().addScaledVector(out, -wished.dot(out));
      if (side1.lengthSq() < 1e-6) side1.set(1, 0, 0).addScaledVector(out, -out.x);
      side1.normalize().applyAxisAngle(at.normal, roll * DEG);
      out.applyAxisAngle(at.normal.clone().cross(side1), lean * DEG);
      const q = frame(side1, out).multiply(hand), p = at.point.clone().addScaledVector(at.normal, at.lift).sub(point.clone().applyQuaternion(q));
      const arm = solveHandChain(skeleton, side, toWorld(at.bone, p, q), { spine: false });
      const cost = 40 * arm.positionError / .01 + 60 * arm.orientationError + 2 * arm.wristFlex ** 2 + 5 * arm.wristDeviation ** 2 + .5 * arm.pronation ** 2
        + .5 * arm.shoulderRoll ** 2 + (roll / 45) ** 2 + (lean / 20) ** 2 + 4 * Math.max(0, arm.elbow.y - arm.shoulder.y + .05) / .1;
      if (!best || cost < best.cost) best = { cost, p, q, roll, lean, arm };
    }
    limb(side).forEach((bone, i) => bone.quaternion.copy(saved[i]));
    bones['clavicle_' + side].updateMatrixWorld(true);
    return best;
  }
  function upright(bone) {
    const i = skeleton.bones.indexOf(bones[bone]), q = new Quaternion();
    skeleton.boneInverses[i].clone().invert().decompose(v(), q, v());
    // Rotation of the joint in the bind pose: figure directions to joint space.
    return q;
  }

  function wishOf(side, grip) {
    const { model } = skins[side];
    return anglesOf(model, grip.angles, anglesOf(model, HANDSHAPES.relaxed.angles));
  }

  // One contact in the pose of the moment. Returns the hand in the space of the
  // joint that carries the place.
  function contact(side, target, grip, start) {
    const skin = skins[side], at = clear(resolve(target, side), grip.room ?? .008), wishValues = wishOf(side, grip);
    const pressure = grip.press ?? .001, first = start ?? comfortable(side, grip, at, wishValues);
    const goals = [{ patch: grip.patch, point: at.point, normal: at.normal, gap: at.lift - pressure, weight: 1, slide: grip.slide ?? .5, face: grip.face ?? .3 }];
    const lie = (grip.lie ?? []).map(entry => ({ ...entry }));
    const allow = (_i, part) => part.kind === 'hard' ? .0002 : pressure;
    const wish = { values: wishValues, p: first.p.clone(), q: first.q.clone() };
    // Come down from above, so that everything starts outside.
    let state = { values: Float64Array.from(start?.values ?? wishValues), p: first.p.clone().addScaledVector(at.normal, start ? .004 : .03), q: first.q.clone() };
    const heights = start ? [0] : [.02, .01, .003, 0];
    for (const height of heights) {
      const lifted = { ...wish, p: wish.p.clone().addScaledVector(at.normal, height) };
      state = settle(skin, at.parts, state, lifted, goals.map(goal => ({ ...goal, gap: goal.gap + height })), { lie: height < .005 ? lie : [], allow, loose: grip.loose ?? 1, steps: height ? 8 : 24 });
    }
    return { ...state, side, at, first, target, grip };
  }

  // Pose data of a solved hand.
  const spec = ({ p, q, values, at }, weight = 1) => ({ frame: at.bone, position: p.toArray(), quaternion: q.toArray(), digits: Array.from(values), weight });

  let last = {};
  figure.reach = (hands, fresh) => {
    if (fresh) last = {};
    let moved = false;
    for (const s of ['l', 'r']) {
      const goal = hands['hand_' + s];
      if (!goal?.digits || !(goal.weight > 0)) continue;
      const joints = limb(s), before = last[s];
      const base = joints.map((bone, i) => before?.out[i].equals(bone.quaternion) ? before.base[i] : bone.quaternion.clone());
      if (before && base.every((q, i) => q === before.base[i])) continue;
      const w = Math.min(1, goal.weight);
      const target = toWorld(goal.frame, v().fromArray(goal.position), new Quaternion().fromArray(goal.quaternion));
      const arm = solveHandChain(skeleton, s, target, { spine: false, ...(goal.capsules && { capsules: goal.capsules }) });
      skins[s].model.apply(goal.digits);
      if (w < 1) joints.forEach((bone, i) => bone.quaternion.copy(base[i].clone().slerp(bone.quaternion, w)));
      bones['clavicle_' + s].updateMatrixWorld(true);
      last[s] = { base, out: joints.map(bone => bone.quaternion.clone()), arm };
      moved = true;
    }
    return moved;
  };

  // Pose the figure, solve, pose it again with the raised arm, because clothes
  // move with the arm. Two or three rounds settle it.
  function hold({ hand = 'right', place, using = 'fingers', ...options }, { pose = {}, rounds = 3 } = {}) {
    const side = sideOf(hand), grip = { ...(typeof using === 'string' ? GRIPS[using] : using), ...options };
    if (!grip.patch) throw new RangeError('Unknown way to touch ' + using);
    const target = anchor(place, side);
    let solved = null;
    for (let round = 0; round < rounds; round++) {
      figure.setPose(solved ? { ...pose, hands: { ...pose.hands, ['hand_' + side]: spec(solved) } } : pose);
      const next = contact(side, target, grip, solved);
      // The arm may not reach what the hand alone would like.
      solved = next;
    }
    const entry = { ...pose, hands: { ...pose.hands, ['hand_' + side]: spec(solved) } };
    figure.setPose(entry);
    return { ...solved, pose: entry, arm: last[side]?.arm };
  }

  // Measure a posed contact on the meshes as drawn: the hand where the skeleton
  // has it, against everything worn.
  function measure(side, target) {
    const s = sideOf(side), skin = skins[s], at = typeof target === 'string' ? anchor(target, s) : target, now = resolve(at, s);
    const into = reader.space(now.bone), world = into.clone().multiply(bones['hand_' + s].matrixWorld), p = v(), q = new Quaternion();
    world.decompose(p, q, v());
    poseSkin(skin, skin.model.measure());
    return { sink: sink(skin, now.parts, { p, q }), clearance: name => clearanceOf(skin, now.parts, { p, q }, name), at: { p, q }, now, skin };
  }

  return { hold, contact, resolve, anchor, measure, spec, meet, figure };
}
