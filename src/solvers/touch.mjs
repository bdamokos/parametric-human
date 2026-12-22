// Bring a hand to a place on the body, on clothes or on the other hand.
// createTouch measures what is worn there and plans the contact once. The plan
// is a pure function of time that adds `hands` to a pose.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { anglesOf } from '../shared/hand-model.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { locate, readPlace } from '../shared/touch-places.mjs';
import { createSurfaceReader, found, leave, nearest } from '../shared/worn-surface.mjs';
import { fitted, handSkin, patch, patchNormal, patchPoint, poseSkin, relax } from './hand-contact.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { clearanceOf, settle, sink } from './touch-settle.mjs';
import { GRIPS } from './touch-grips.mjs';
import { spread, timing } from './touch-timing.mjs';

const DEG = Math.PI / 180;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const list = x => x?.isVector3 || x?.isQuaternion ? x.toArray() : x;
const armJoints = ['clavicle', 'upperarm', 'lowerarm', 'hand'];
// Skin and sleeves that travel with a hand never stand in its own way.
const own = Object.fromEntries(['l', 'r'].map(side => [side, new Set(['upperarm', 'upperarm_half', 'lowerarm', 'hand', 'socket_wrist', 'ring_metacarpal', 'pinky_metacarpal',
  ...['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap(d => ['01', '02', '03', '01_half', '02_half'].map(n => d + '_' + n))].map(name => name + '_' + side))]));
const sideOf = side => {
  if (['l', 'left'].includes(side)) return 'l';
  if (['r', 'right'].includes(side)) return 'r';
  throw new RangeError('Expected the left or right hand');
};
// How far from the skin a garment still counts as worn over it.
const thick = bone => bone === 'head' ? .02 : bone === 'neck_01' ? .05 : .09;
const digitOf = /^(palm|(?:thumb|index|middle|ring|pinky)\.)/;

export function createTouch(figure) {
  const { skeleton, bones } = figure, reader = createSurfaceReader(figure);
  const body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const skins = { l: handSkin(skeleton, 'left'), r: handSkin(skeleton, 'right') };
  if (!skins.l || !skins.r) throw new Error('Touch needs an assembled figure with both hands');
  const bind = name => skeleton.boneInverses[skeleton.bones.indexOf(bones[name])]?.clone().invert();
  const joint = name => {
    if (bones[name]) return v().setFromMatrixPosition(bind(name));
    const mark = figure.meta.landmarks?.[name];
    return mark ? v(...mark.position) : null;
  };
  const triangles = () => (body.geometry.userData.fullIndex ?? body.geometry.index).array;
  const places = new Map();
  let rest;

  // The place on the bare skin: a triangle, found once per figure. A point is
  // given in metres on the figure in its bind pose.
  function anchor(place, side) {
    if (place?.isVector3 || Array.isArray(place)) return at(v(...list(place)));
    if (typeof place === 'object') return place;
    const name = place + side;
    if (!places.has(name)) {
      if (digitOf.test(place)) {
        const other = side === 'l' ? 'r' : 'l', { ids, weight } = patch(skins[other], place);
        places.set(name, { name: place, bone: 'hand_' + other, ids: ids.map(i => skins[other].sources[i]), weight, limb: true });
      } else {
        const spot = readPlace(place, side);
        rest ??= fitted(body);
        places.set(name, { ...spot, ...locate(spot, { points: rest, index: triangles(), joint, meta: figure.meta }) });
      }
    }
    return places.get(name);
  }
  function at(point) {
    rest ??= fitted(body);
    const into = new Matrix4(), index = triangles(), a = v(), b = v(), c = v(), e = v(), g = v(), n = v(), q = v();
    let best = null;
    for (let k = 0; k < index.length; k += 3) {
      a.fromArray(rest, 3 * index[k]);
      if (a.distanceToSquared(point) > .0025) continue;
      e.fromArray(rest, 3 * index[k + 1]).sub(a);
      g.fromArray(rest, 3 * index[k + 2]).sub(a);
      n.crossVectors(e, g);
      const dd = n.lengthSq();
      q.copy(point).sub(a);
      const w = b.crossVectors(e, q).dot(n) / dd, u = c.crossVectors(q, g).dot(n) / dd;
      const inside = [1 - u - w, u, w].map(x => Math.max(0, x)), sum = inside[0] + inside[1] + inside[2];
      const weight = inside.map(x => x / sum), far = a.addScaledVector(e, weight[1]).addScaledVector(g, weight[2]).distanceToSquared(point);
      if (!best || far < best.far) best = { far, ids: [index[k], index[k + 1], index[k + 2]], weight };
    }
    if (!best) throw new RangeError('No skin within 5 cm of the point');
    // The joint that carries most of it.
    const { skinIndex, skinWeight } = body.geometry.attributes, shares = new Map();
    best.ids.forEach((i, corner) => { for (let k = 0; k < 4; k++) shares.set(skinIndex.getComponent(i, k), (shares.get(skinIndex.getComponent(i, k)) ?? 0) + best.weight[corner] * skinWeight.getComponent(i, k)); });
    const bone = skeleton.bones[[...shares].sort((a, b) => b[1] - a[1])[0][0]].name;
    return { name: 'point', bone, ids: best.ids, weight: best.weight, into };
  }

  // Average normal of the faces around a point, for a finger-sized area.
  function smoothNormal(points, faces, p, fallback, radius = .011, keep) {
    const sum = v(), a = v(), b = v(), c = v();
    for (let k = 0; k < faces.length; k += 3) {
      if (keep && !keep[k / 3]) continue;
      a.fromArray(points, 3 * faces[k]);
      if (Math.abs(a.x - p.x) > .03 || Math.abs(a.y - p.y) > .03 || Math.abs(a.z - p.z) > .03) continue;
      b.fromArray(points, 3 * faces[k + 1]);
      c.fromArray(points, 3 * faces[k + 2]);
      const d = (a.x + b.x + c.x - 3 * p.x) ** 2 + (a.y + b.y + c.y - 3 * p.y) ** 2 + (a.z + b.z + c.z - 3 * p.z) ** 2;
      if (d > 9 * radius * radius) continue;
      b.sub(a).cross(c.sub(a));
      if (b.dot(fallback) > 0) sum.add(b);
    }
    return sum.lengthSq() > 0 ? sum.normalize() : fallback.clone();
  }

  // Figure directions in the space of a joint: x to the figure's left, y up.
  const upright = bone => {
    const q = new Quaternion();
    bind(bone).decompose(v(), q, v());
    return q.invert();
  };
  const carries = part => part.kind === 'skin' || part.kind === 'cloth';
  const spot = ({ point, normal, part, face, weight }, extra) => ({ ...extra, point, normal: smoothNormal(part.points, part.faces, point, normal, .011, part.keep), kind: part.kind,
    follow: { mesh: part.mesh, ids: Array.from(part.faces.subarray(3 * face, 3 * face + 3)), weight } });

  // What a hand meets at a place in the pose of the moment, in the space of the
  // joint that carries the place.
  function resolve(target, side, radius = .24) {
    if (target.air) {
      const point = v(...target.point), normal = v(...target.normal).normalize();
      return { parts: reader.around(target.bone, point, radius, own[side]), point, normal, kind: 'air', lift: 0, bone: target.bone, follow: null };
    }
    const into = reader.space(target.bone), points = reader.points(body, into);
    const p = v(), a = v(), b = v(), c = v();
    target.ids.forEach((i, k) => p.addScaledVector(a.fromArray(points, 3 * i), target.weight[k]));
    a.fromArray(points, 3 * target.ids[0]);
    const flat = b.fromArray(points, 3 * target.ids[1]).sub(a).cross(c.fromArray(points, 3 * target.ids[2]).sub(a)).normalize().clone();
    const out = smoothNormal(points, triangles(), p, flat), parts = reader.around(target.bone, p, radius, own[side]);
    const cover = leave(parts, p, out, thick(target.bone), carries), hair = leave(parts, p, out, .05, part => part.kind === 'hair')?.t ?? 0;
    const base = { parts, bone: target.bone, lift: Math.min(.35 * Math.max(0, hair - (cover?.t ?? 0)), .007) };
    return cover ? spot(cover, base) : { ...base, point: p, normal: out, kind: 'skin', follow: { mesh: body, ids: target.ids, weight: target.weight } };
  }

  // Along the surface from a place: metres outwards from the hand's own side
  // and up. On a level surface up means forward.
  function basis(at, side) {
    const q = upright(at.bone), up = v(0, 1, 0).applyQuaternion(q), out = v(side === 'l' ? 1 : -1, 0, 0).applyQuaternion(q);
    if (Math.abs(up.dot(at.normal)) > .8) up.set(0, 0, 1).applyQuaternion(q);
    up.addScaledVector(at.normal, -up.dot(at.normal)).normalize();
    const across = up.clone().cross(at.normal);
    return { up, across: across.dot(out) < 0 ? across.negate() : across };
  }
  function along(at, [x, y], { up, across }) {
    if (!x && !y) return at;
    const point = at.point.clone().addScaledVector(across, x).addScaledVector(up, y);
    if (at.kind === 'air') return { ...at, point };
    const hit = leave(at.parts, point.addScaledVector(at.normal, -.025), at.normal, .06, carries);
    return hit ? spot(hit, at) : at;
  }

  // Glasses or a hearing device may sit on the place. Look for the closest
  // free spot that a fingertip fits.
  function clear(at, room) {
    const hard = at.parts.filter(part => part.kind === 'hard');
    const free = p => hard.every(part => !nearest(part, p.x, p.y, p.z, room) || found.gap >= room) && !leave(hard, p, at.normal, .03);
    const tip = p => p.clone().addScaledVector(at.normal, .5 * room);
    if (!hard.length || at.kind === 'air' || free(tip(at.point))) return { ...at, moved: 0 };
    const u = v(Math.abs(at.normal.y) < .9 ? 0 : 1, Math.abs(at.normal.y) < .9 ? 1 : 0, 0).cross(at.normal).normalize(), w = at.normal.clone().cross(u);
    for (let r = .004; r <= .04; r += .004) for (let k = 0; k < 16; k++) {
      const angle = k * Math.PI / 8, from = at.point.clone().addScaledVector(u, r * Math.cos(angle)).addScaledVector(w, r * Math.sin(angle)).addScaledVector(at.normal, -.02);
      const hit = leave(at.parts, from, at.normal, .05, carries);
      if (hit && free(tip(hit.point))) return { ...spot(hit, at), moved: hit.point.distanceTo(at.point) };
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

  // Try the wrist in orientations around the wished one and keep the most
  // comfortable. The arm solver knows the joint limits and the trunk.
  function comfortable(side, grip, at, values) {
    const skin = skins[side], { model } = skin, saved = limb(side).map(bone => bone.quaternion.clone());
    poseSkin(skin, values);
    const hold = patch(skin, grip.patch), point = patchPoint(skin, hold, v()), face = patchNormal(skin, hold, v());
    const frame = (along, out) => {
      const y = out.clone().normalize(), x = along.clone().addScaledVector(y, -along.dot(y)).normalize();
      return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
    };
    const s = side === 'l' ? 1 : -1, hand = frame(grip.axis(model), face).invert();
    const wished = v(s * grip.along[0], grip.along[1], grip.along[2]).applyQuaternion(upright(at.bone));
    wished.addScaledVector(at.normal, -wished.dot(at.normal));
    if (wished.lengthSq() < 1e-6) wished.set(1, 0, 0).addScaledVector(at.normal, -at.normal.x);
    wished.normalize();
    // roll turns the hand on the spot, lean and tilt rock it over the contact.
    const attempt = turn => {
      const [roll, lean, tilt] = turn, line = wished.clone().applyAxisAngle(at.normal, roll * DEG), across = at.normal.clone().cross(line);
      const q = frame(line, at.normal.clone().negate()).premultiply(new Quaternion().setFromAxisAngle(across, lean * DEG)).premultiply(new Quaternion().setFromAxisAngle(line, tilt * DEG)).multiply(hand);
      const p = at.point.clone().addScaledVector(at.normal, at.lift).sub(point.clone().applyQuaternion(q));
      const arm = solveHandChain(skeleton, side, toWorld(at.bone, p, q), { spine: false });
      const cost = 4000 * arm.positionError + 60 * arm.orientationError + 2 * arm.wristFlex ** 2 + 5 * arm.wristDeviation ** 2 + .5 * arm.pronation ** 2
        + .5 * arm.shoulderRoll ** 2 + 12 * Math.max(0, Math.abs(arm.wristFlex) - .7) ** 2 + (roll / 32) ** 2 + (lean / 14) ** 2 + (tilt / 14) ** 2 + 40 * Math.max(0, arm.elbow.y - arm.shoulder.y + .05);
      return { cost, p, q, arm, turn };
    };
    let best = [-60, -25, 0, 25, 60].map(roll => attempt([roll, 0, 0])).reduce((a, b) => b.cost < a.cost ? b : a);
    for (const step of [14, 7]) for (let again = true; again;) {
      again = false;
      for (const k of [0, 1, 2]) for (const sign of [-1, 1]) {
        const turn = best.turn.slice();
        turn[k] += sign * step * (k ? 1 : 1.5);
        if (k && Math.abs(turn[k]) > 28) continue;
        const next = attempt(turn);
        if (next.cost < best.cost - .01) { best = next; again = true; break; }
      }
    }
    limb(side).forEach((bone, i) => bone.quaternion.copy(saved[i]));
    bones['clavicle_' + side].updateMatrixWorld(true);
    return best;
  }

  // The hand's shape before it meets anything, with its own digits apart.
  const shapes = new Map();
  function shapeOf(side, { angles }) {
    const skin = skins[side], known = shapes.get(angles) ?? {};
    if (!known[side]) {
      const wish = anglesOf(skin.model, angles, anglesOf(skin.model, HANDSHAPES.relaxed.angles));
      relax(skin, known[side] = Float64Array.from(wish), wish);
      shapes.set(angles, known);
    }
    return known[side];
  }

  // One contact with what is worn. `start` is a solved contact close by.
  function contact(side, at, grip, start) {
    const skin = skins[side], shape = shapeOf(side, grip), first = start?.first ?? comfortable(side, grip, at, shape);
    const from = start ?? first, press = grip.press ?? .001;
    const wish = { values: shape, p: from.p.clone(), q: from.q.clone() };
    if (start) {
      const turn = new Quaternion().setFromUnitVectors(start.at.normal, at.normal);
      wish.p.sub(start.at.point).applyQuaternion(turn).add(at.point);
      wish.q.premultiply(turn);
    }
    const allow = (_i, part) => part.kind === 'hard' ? .0002 : press;
    // Come down from above, so that everything starts outside.
    let state = { values: Float64Array.from(start?.values ?? shape), p: wish.p.clone().addScaledVector(at.normal, start ? .004 : .022), q: wish.q.clone() };
    for (const height of start ? [0] : [.012, 0]) {
      const goals = [{ patch: grip.patch, point: at.point, normal: at.normal, gap: at.lift - press + height, slide: grip.slide ?? .5, face: grip.face ?? .3 }];
      state = settle(skin, at.parts, state, { ...wish, p: wish.p.clone().addScaledVector(at.normal, height) }, at.kind === 'air' ? [] : goals,
        { lie: height ? [] : grip.lie ?? [], allow, loose: grip.loose ?? 1, steps: height ? 5 : 16 });
    }
    return { ...state, side, at, first, grip, shape };
  }

  // Follow the drawn surface: a cheek lifts in a smile, a chest in a breath.
  const anchors = new WeakMap();
  const followed = ({ mesh, ids, weight }, bone) => reader.pointAt(mesh, ids, weight, reader.space(bone), v());

  // Pose data of a solved hand.
  function data({ p, q, values, at }) {
    const spec = { frame: at.bone, position: p.toArray(), quaternion: q.toArray(), digits: Array.from(values), weight: 1 };
    if (at.follow) spec.follow = { mesh: figure.lod[0].indexOf(at.follow.mesh), ids: at.follow.ids, weight: at.follow.weight, point: followed(at.follow, at.bone).toArray() };
    return spec;
  }

  let last = {};
  // Called by setPose once body, head and clothes are in place.
  figure.reach = (hands, fresh) => {
    if (fresh) last = {};
    let moved = false;
    const order = ['l', 'r'].sort((a, b) => (hands['hand_' + a]?.frame === 'hand_' + b) - (hands['hand_' + b]?.frame === 'hand_' + a));
    for (const s of order) {
      const goal = hands['hand_' + s];
      if (!goal?.digits || !(goal.weight > 0)) continue;
      const joints = limb(s), before = last[s];
      const base = joints.map((bone, i) => before?.out[i].equals(bone.quaternion) ? before.base[i] : bone.quaternion.clone());
      const w = Math.min(1, goal.weight), p = v().fromArray(goal.position);
      if (goal.follow) {
        const now = followed({ ...goal.follow, mesh: figure.lod[0][goal.follow.mesh] }, goal.frame).sub(v().fromArray(goal.follow.point));
        p.add(now.clampLength(0, .03));
      }
      const target = toWorld(goal.frame, p, new Quaternion().fromArray(goal.quaternion));
      let arm = solveHandChain(skeleton, s, target, { spine: false });
      skins[s].model.apply(goal.digits);
      if (w < 1) joints.forEach((bone, i) => bone.quaternion.copy(base[i].clone().slerp(bone.quaternion, w)));
      bones['clavicle_' + s].updateMatrixWorld(true);
      if (goal.swing) {
        // Swing out around the body on the way.
        const position = v().setFromMatrixPosition(bones['hand_' + s].matrixWorld), quaternion = bones['hand_' + s].getWorldQuaternion(new Quaternion());
        const chest = bones.spine_03.getWorldQuaternion(new Quaternion()).multiply(upright('spine_03'));
        position.add(v(...goal.swing).multiplyScalar(figure.root.scale.x).applyQuaternion(chest));
        arm = solveHandChain(skeleton, s, { position, quaternion }, { spine: false });
        bones['clavicle_' + s].updateMatrixWorld(true);
      }
      last[s] = { base, out: joints.map(bone => bone.quaternion.clone()), arm };
      moved = true;
    }
    return moved;
  };

  function read({ hand = 'right', place, using = 'fingers', offset, ...options }) {
    const side = sideOf(hand), grip = { ...(typeof using === 'string' ? GRIPS[using] : using), ...options };
    if (!grip.patch) throw new RangeError('Unknown way to touch ' + using);
    return { side, grip, target: anchor(place, side), offset };
  }

  // Pose the figure, solve, pose it again with the raised arm, because clothes
  // move with the arm. Three rounds settle it.
  function solve(touch, pose, rounds = 3) {
    const { side, grip, target, offset } = touch, name = 'hand_' + side;
    let solved = null, entry = pose;
    for (let round = 0; round < rounds; round++) {
      figure.setPose(entry);
      let at = resolve(target, side);
      if (offset) at = along(at, offset, basis(at, side));
      solved = contact(side, clear(at, grip.room ?? .008), grip, solved);
      entry = { ...pose, hands: { ...pose.hands, [name]: data(solved) } };
    }
    figure.setPose(entry);
    return { ...solved, name, spec: entry.hands[name], pose: entry, arm: last[side]?.arm };
  }

  // One touch held still.
  const hold = (touch, { pose = {}, rounds } = {}) => solve(read(touch), pose, rounds);

  // Touches in time. Each one: { hand, place, using, start, reach, hold, leave,
  // path, cycles, period }. `pose` is the pose underneath, or a function of time.
  function plan(touches, { pose = {}, rounds } = {}) {
    const under = typeof pose === 'function' ? pose : () => pose, tracks = [];
    for (const touch of [touches].flat()) {
      const { path, start, reach, hold, leave: away, cycles, period, loop, ...what } = touch, asked = read(what);
      const time = timing({ path, start, reach, hold, leave: away, cycles, period, loop });
      const pose = tracks.reduce((entry, track) => track.pose(time.contact, entry), under(time.contact));
      const middle = solve(asked, pose, rounds), { side, grip } = asked, name = 'hand_' + side;
      let keys = [middle.spec];
      const solved = [middle];
      if (path) {
        const frame = basis(middle.at, side);
        let from = middle;
        keys = spread(path, loop).map(([x, y]) => {
          from = contact(side, along(middle.at, [x, y], frame), grip, from);
          solved.push(from);
          const spec = data(from);
          return { ...spec, follow: middle.spec.follow };
        });
      }
      const up = middle.at.normal.toArray(), open = Array.from(middle.shape);
      const track = { ...time, name, keys, up, open, lift: grip.approach ?? .045, swing: 0, solved, touch };
      track.at = t => time.sample(track, t);
      track.pose = (t, entry) => {
        const spec = track.at(t);
        return spec ? { ...entry, hands: { ...entry.hands, [name]: spec } } : entry;
      };
      if (time.reach) steer(track, side, middle, t => tracks.reduce((entry, other) => other.pose(t, entry), under(t)));
      tracks.push(track);
    }
    const duration = Math.max(...tracks.map(track => track.end));
    return { duration, tracks, pose: (t, entry = under(t)) => tracks.reduce((entry, track) => track.pose(t, entry), entry) };
  }

  // Find how far the hand has to swing out so that it passes the body.
  function steer(track, side, { at }, under) {
    const skin = skins[side], { start, contact: end } = track, count = 6;
    for (let pass = 0; pass < 3; pass++) {
      let need = 0;
      for (let k = 1; k <= count; k++) {
        const t = start + (end - start) * k / (count + 1);
        figure.setPose(track.pose(t, under(t)));
        const into = reader.space('spine_03').multiply(bones['hand_' + side].matrixWorld), p = v(), q = new Quaternion();
        into.decompose(p, q, v());
        const parts = reader.around('spine_03', p, .16, own[side]);
        poseSkin(skin, skin.model.measure());
        const { depth } = sink(skin, parts, { p, q });
        const w = track.at(t).weight, share = 4 * w * (1 - w);
        if (depth > .002) need = Math.max(need, (depth + .01) / Math.max(.25, share));
      }
      if (!need) break;
      track.swing += Math.min(need, .12);
    }
  }

  // Measure a posed contact on the meshes as drawn: the hand where the skeleton
  // has it, against everything worn.
  function measure(hand, place) {
    const side = sideOf(hand), skin = skins[side], now = resolve(anchor(place, side), side);
    const p = v(), q = new Quaternion();
    reader.space(now.bone).multiply(bones['hand_' + side].matrixWorld).decompose(p, q, v());
    poseSkin(skin, skin.model.measure());
    return { sink: sink(skin, now.parts, { p, q }), clearance: name => clearanceOf(skin, now.parts, { p, q }, name), at: { p, q }, now, skin };
  }

  return { hold, plan, resolve, anchor, measure, figure };
}
