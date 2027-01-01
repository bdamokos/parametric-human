// A hand that holds a limb of its own body, or rests on it: round the ankle in a
// quad stretch, over the toes, on a thigh, and flat on a wall. The limb is measured
// as it is dressed. The hand is fitted to it once, skin on cloth, and goes with the
// limb from then on. World metres.
import { Quaternion, Vector3 } from 'three';
import { handSkin, relax } from '../shared/hand-contact.mjs';
import { contactSurfaces } from '../shared/cloth.mjs';
import { closeHand, handTurn } from './control-grip.mjs';
import { clamp, degree } from './footstep-plan.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { preparedWrap } from './handshapes.mjs';

const RINGS = .010, SECTORS = 36, TAU = 2 * Math.PI;
const frameOf = bone => { const q = bone.getWorldQuaternion(new Quaternion()).normalize(); return { p: bone.getWorldPosition(new Vector3()), q }; };

// The worn surface round a line from `a` to `b` in the world, as a radius over the
// way along it and the angle round it. `bones` are those whose skin and cloth
// belong to the limb, and `to` is the bone that carries it. With `ends` it stops
// where the skin and cloth do, like a shoe from side to side.
export function limbSurface(skeleton, { a, b, bones, to, from = 0, till = 1, most = .13, ends = false }) {
  const { p: origin, q } = frameOf(to), back = q.clone().invert(), start = a.clone().sub(origin).applyQuaternion(back), way = b.clone().sub(a).applyQuaternion(back), length = way.length();
  way.normalize();
  const u = new Vector3(0, 0, 1).projectOnPlane(way).normalize(), v = way.clone().cross(u), rows = Math.ceil((till - from) * length / RINGS) + 1, table = new Float64Array(rows * SECTORS);
  const own = new Set(bones.map(bone => skeleton.bones.indexOf(bone))), point = new Vector3();
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (mesh.skeleton !== skeleton || !/^(Garment_|Human_skin)/.test(mesh.material.name)) continue;
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let share = 0;
      for (let k = 0; k < 4; k++) if (own.has(skinIndex.getComponent(i, k))) share += skinWeight.getComponent(i, k);
      if (share < .5) continue;
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).sub(origin).applyQuaternion(back).sub(start);
      const along = point.dot(way), row = Math.round((along / length - from) * length / RINGS);
      if (row < 0 || row >= rows) continue;
      const x = point.dot(u), y = point.dot(v), r = Math.hypot(x, y), sector = (Math.round(Math.atan2(y, x) / TAU * SECTORS) + SECTORS) % SECTORS;
      if (r < most) table[row * SECTORS + sector] = Math.max(table[row * SECTORS + sector], r);
    }
  }
  const filled = Array.from({ length: rows }, (_, i) => i).filter(i => table.subarray(i * SECTORS, (i + 1) * SECTORS).filter(Boolean).length > 5), low = ends ? from * length + filled[0] * RINGS : -Infinity, high = ends ? from * length + filled.at(-1) * RINGS : Infinity;
  // Gaps between the points take the middle of their neighbours, and cloth is smoothed over.
  for (let round = 0; round < 12; round++) {
    const was = table.slice();
    for (let i = 0; i < rows; i++) for (let j = 0; j < SECTORS; j++) {
      const near = [[i, j - 1], [i, j + 1], [i - 1, j], [i + 1, j]].filter(([r]) => r >= 0 && r < rows).map(([r, s]) => was[r * SECTORS + (s + SECTORS) % SECTORS]).filter(Boolean), k = i * SECTORS + j;
      if (!near.length) continue;
      const mean = near.reduce((x, y) => x + y) / near.length;
      if (!was[k]) table[k] = mean; else if (round > 9) table[k] = Math.max(.5 * was[k] + .5 * mean, was[k] - .004);
    }
  }
  const last = rows - 1.001, first = from * length / RINGS, widest = table.reduce((x, y) => Math.max(x, y));
  const read = (along, angle) => {
    let i = along / RINGS - first, j = angle / TAU * SECTORS;
    i = i < 0 ? 0 : i > last ? last : i;
    if (j < 0) j += SECTORS; else if (j >= SECTORS) j -= SECTORS;
    const row = Math.floor(i), j0 = Math.floor(j), s = i - row, t = j - j0, a = row * SECTORS + (j0 === SECTORS ? 0 : j0), b = j0 >= SECTORS - 1 ? a - j0 % SECTORS : a + 1;
    return (1 - s) * ((1 - t) * table[a] + t * table[b]) + s * ((1 - t) * table[a + SECTORS] + t * table[b + SECTORS]);
  };
  const out = new Vector3(), side = new Vector3();
  // Signed distance and normal, in the frame of the bone.
  const solid = (p, normal) => {
    out.copy(p).sub(start);
    const along = out.dot(way), x = out.dot(u), y = out.dot(v), r = Math.sqrt(x * x + y * y) || 1e-6;
    const past = Math.max(low - along, along - high);
    if (past > -.004 && past > r - read(along, Math.atan2(y, x))) { normal.copy(way).multiplyScalar(along > high - .004 ? 1 : -1); return past; }
    out.copy(u).multiplyScalar(x / r).addScaledVector(v, y / r);
    // Far from the limb the way out is enough.
    if (r > widest + .012) { normal.copy(out); return r - widest; }
    const angle = Math.atan2(y, x), edge = read(along, angle);
    if (r > edge + .012) { normal.copy(out); return r - edge; }
    side.copy(u).multiplyScalar(-y / r).addScaledVector(v, x / r);
    normal.copy(out).addScaledVector(side, -(read(along, angle + .09) - read(along, angle - .09)) / (.18 * Math.max(edge, .02))).addScaledVector(way, -(read(along + .008, angle) - read(along - .008, angle)) / .016);
    const steep = normal.length();
    normal.divideScalar(steep);
    return (r - edge) / steep;
  };
  // A place on the surface, and the directions there, in the frame of the bone.
  const spot = (share, angle) => {
    const along = share * length, radial = u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(v, Math.sin(angle));
    return { point: start.clone().addScaledVector(way, along).addScaledVector(radial, read(along, angle)), radial, round: way.clone().cross(radial), way: way.clone() };
  };
  return { solid, spot, bone: to };
}
export function flatSurface(origin, normal) {
  const line = normal.clone().normalize();
  return { solid: (p, out) => { out.copy(line); return p.clone().sub(origin).dot(line); } };
}

const PADS = ['index.pad', 'middle.pad', 'ring.pad', 'pinky.pad'];
export const WRAP = [['palm', .4], ...PADS.map(p => [p, .3]), ['thumb.pad', .2]];
export const REST = [['palm@.32,.42', .4], ['palm@.45,-.65', .4], ...PADS.map(p => [p, .2]), ['thumb.pad', .05]];

// Tries the hand at each of `tries`, { point, out, fingers } in the frame of the
// limb, and keeps the one that the arm holds with the straightest wrist. Then the
// skin of the hand closes on the surface.
export function fitHold(body, side, surface, tries, { wish, around, touches = WRAP, hold = { shift: .012, turn: .1 }, lift = .22, away = .6 }) {
  const { skeleton } = body.human, { model } = body.hands[side], scale = body.rig.scale, size = model.bind.middle_01.p.length() * scale, { p, q } = surface.bone ? frameOf(surface.bone) : { p: new Vector3(), q: new Quaternion() };
  // Every try starts from the same shoulder.
  const chain = skeleton.bones.filter(b => new RegExp('^(clavicle|scapula|upperarm|lowerarm|hand).*_' + side[0] + '$').test(b.name)), still = chain.map(b => b.quaternion.clone()), again = () => { chain.forEach((b, i) => b.quaternion.copy(still[i])); chain[0].updateWorldMatrix(true, true); };
  if (around) wish = preparedWrap(model, around / scale) ?? wish;
  // Most tries are out of the question. A plain arm of two bones, with its elbow
  // anywhere on its circle, tells which, and the arm itself tries the best of the rest.
  const joint = name => skeleton.getBoneByName(name + '_' + side[0]).getWorldPosition(new Vector3()), shoulder = joint('upperarm'), upper = shoulder.distanceTo(joint('lowerarm')), fore = joint('lowerarm').distanceTo(joint('hand'));
  // An elbow folds to about 140°, so a place can be too near as well.
  const nearest = Math.sqrt(upper ** 2 + fore ** 2 + 2 * upper * fore * Math.cos(140 * degree));
  const placed = tries.map(({ point, out, fingers, cost = 0 }) => {
    const line = fingers.clone().projectOnPlane(out).normalize(), position = point.clone().addScaledVector(out, lift * size).addScaledVector(line, -away * size);
    return { point, out, fingers: line, position, cost, rough: cost + roughly(position.clone().applyQuaternion(q).add(p), line.clone().applyQuaternion(q), out.clone().applyQuaternion(q)) };
  }).sort((a, b) => a.rough - b.rough).slice(0, 14);
  function roughly(wrist, line, out) {
    const way = wrist.clone().sub(shoulder), far = way.length(), d = clamp(far, Math.abs(upper - fore) + .01, upper + fore - .001), along = (d * d + upper ** 2 - fore ** 2) / (2 * d), wide = Math.sqrt(Math.max(0, upper ** 2 - along ** 2));
    way.normalize();
    const u = new Vector3(0, 1, 0).projectOnPlane(way).normalize(), v = way.clone().cross(u), across = out.clone().cross(line), elbow = new Vector3();
    let least = Infinity;
    for (let i = 0; i < 16; i++) {
      elbow.copy(shoulder).addScaledVector(way, along).addScaledVector(u, wide * Math.cos(TAU * i / 16)).addScaledVector(v, wide * Math.sin(TAU * i / 16));
      const bone = wrist.clone().sub(elbow).normalize(), flex = Math.atan2(bone.dot(out), bone.dot(line)), aside = Math.asin(clamp(bone.dot(across), -1, 1));
      least = Math.min(least, flex ** 2 + 1.5 * aside ** 2);
    }
    return least + 400 * Math.max(0, far - upper - fore, nearest - far);
  }
  const ranked = placed.map(({ cost: extra, position, ...place }) => {
    const turn = handTurn(model, place.fingers, place.out.clone().negate());
    again();
    const solved = solveHandChain(skeleton, side, { position: position.clone().applyQuaternion(q).add(p), quaternion: q.clone().multiply(turn) }, { spine: false });
    return { cost: extra + 400 * solved.positionError + 5 * solved.orientationError + solved.wristFlex ** 2 + 1.5 * solved.wristDeviation ** 2, position, turn, place, pole: solved.elbow?.clone() };
  }).sort((a, b) => a.cost - b.cost);
  const skin = handSkin(skeleton, side), whole = skin?.members.every(ids => ids.length), list = touches.map(([patch, weight]) => ({ patch, solid: surface.solid, weight, face: .1 })), rest = { scale, solids: [surface.solid], hold };
  const back = q.clone().invert(), forearm = skeleton.getBoneByName('lowerarm_' + side[0]);
  // The skin of the hand closes on the limb from one of the tries, and the arm takes it there.
  const settle = ({ position, turn, place, cost, pole }) => {
    let fit = { position, turn, values: wish }, held;
    const elbow = new Vector3(), reach = () => {
      again();
      held = solveHandChain(skeleton, side, { position: fit.position.clone().applyQuaternion(q).add(p), quaternion: q.clone().multiply(fit.turn), elbowPole: pole }, { spine: false });
      chain[0].updateWorldMatrix(true, true);
      forearm.getWorldPosition(elbow).sub(p).applyQuaternion(back);
    };
    if (whole) {
      // The fingers come round from an open hand.
      const open = body.hands[side].shapes.open;
      fit.values = open;
      for (const [share, steps] of [[.25, 8], [.5, 8], [.75, 8], [1, 50]]) fit = closeHand(skin, { ...rest, ...share < 1 && { hold: { shift: .004, turn: .03 } }, ...fit, wish: Array.from(wish, (v, i) => open[i] + (v - open[i]) * share), touches: share === 1 ? list : list.filter(t => t.patch.startsWith('palm')), steps });
      const apart = relax(skin, fit.values.slice(), fit.values, [], { steps: 6 });
      fit = closeHand(skin, { ...rest, hold: { shift: .003, turn: .03 }, ...fit, values: apart, wish: apart, touches: list, steps: 20 });
    }
    reach();
    // Where the shoulder, elbow or wrist stop short, the hand stays and the fingers
    // close once more from what the arm can do.
    if (whole && (held.orientationError > .5 * degree || held.positionError > .001)) {
      const now = frameOf(model.hand), position = now.p.sub(p).applyQuaternion(back), turn = back.clone().multiply(now.q);
      fit = closeHand(skin, { ...rest, ...fit, position, turn, wish: fit.values, touches: list, hold: { shift: .002, turn: .01 }, steps: 24 });
      reach();
    }
    // How far the palm and the fingertips stay off.
    const off = Math.max(0, ...(fit.contacts ?? []).filter(({ patch }) => patch !== 'thumb.pad').map(({ gap }) => gap));
    return { fit, held, elbow, place, off, cost: cost + 100 * off + 400 * held.positionError };
  };
  // A hand that is stuck on a fold of cloth goes on to the next place.
  let best = null, count = 0;
  for (const one of ranked) {
    if (best && one.place.point.distanceTo(best.place.point) < .015 && one.place.fingers.dot(best.place.fingers) > .97) continue;
    const now = settle(one);
    if (!(now.cost >= best?.cost)) best = now;
    if (best.off < .007 && best.held.positionError < .003 || ++count > 3) break;
  }
  const { fit, held, elbow } = best;
  again();
  const { along, normal } = model.palm, middle = along.clone().multiplyScalar(.6 * model.bind.middle_01.p.length());
  // Where the hand goes with the limb as it is now, `clear` metres off the surface.
  const goal = (weight, clear = 0) => {
    const { p, q } = surface.bone ? frameOf(surface.bone) : { p: new Vector3(), q: new Quaternion() }, hand = q.clone().multiply(fit.turn), position = fit.position.clone().applyQuaternion(q).add(p);
    position.addScaledVector(normal.clone().applyQuaternion(hand), -clear);
    return { position, palm: normal.clone().applyQuaternion(hand), fingers: along.clone().applyQuaternion(hand), spot: middle, at: middle.clone().multiplyScalar(scale).applyQuaternion(hand).add(position), pole: elbow.clone().applyQuaternion(q).add(p), weight };
  };
  return { goal, place: best.place, values: fit.values, contacts: fit.contacts ?? [], off: best.off, deep: fit.deep ?? 0, arm: { reach: held.positionError, off: held.orientationError / degree, flex: held.wristFlex / degree, aside: held.wristDeviation / degree, elbow: held.elbowFlex / degree }, cost: best.cost };
}
