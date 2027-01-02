// Bring a hand to a place on the body, on clothes or on the other hand.
// createTouch measures what is worn there and plans the contact once. The plan
// is a pure function of time that adds `hands` to a pose.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { DIGITS, anglesOf } from '../shared/hand-model.mjs';
import { HANDSHAPES, preparedHandshape } from '../shared/hand-library.mjs';
import { finish as finished, poseInSteps } from '../shared/pose-grid.mjs';
import { pregnancyOf } from '../shared/pregnancy.mjs';
import { locate, PLACES, readPlace } from '../shared/touch-places.mjs';
import { createSurfaceReader, found, leave, nearest } from '../shared/worn-surface.mjs';
import { fittedPoints, handSkin, patch, patchNormal, patchPoint, poseSkin, relax } from '../shared/hand-contact.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { meetHand } from './touch-nod.mjs';
import { behind, clearanceOf, contactPatch, meeting, pierced, settling, sink, turnTo } from './touch-settle.mjs';
import { createDents, denting, heldBy } from './touch-dent.mjs';
import { GRIPS } from './touch-grips.mjs';
import { evenly, LINGER, spread, STEPS, timing } from './touch-timing.mjs';

const DEG = Math.PI / 180;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const list = x => x?.isVector3 || x?.isQuaternion ? x.toArray() : x;
const armJoint = /^(?:clavicle|scapula|(?:upper|lower)arm(?:_half|_twist_\d+)?|hand)_([lr])$/;
// Skin and sleeves that travel with a hand never stand in its own way.
const own = Object.fromEntries(['l', 'r'].map(side => {
  const name = new RegExp(`^(?:upperarm|lowerarm|hand|thumb|index|middle|ring|pinky|socket_wrist)(?:_\\w+)?_${side}$`);
  return [side, { has: joint => name.test(joint) }];
}));
const partOf = name => /^(?:clavicle|scapula|upperarm)/.test(name) ? 'shoulder' : name.startsWith('lowerarm') ? 'forearm' : name.startsWith('hand') ? 'wrist' : 'fingers';
const limbs = { has: joint => own.l.has(joint) || own.r.has(joint) };
const sideOf = side => {
  if (['l', 'left'].includes(side)) return 'l';
  if (['r', 'right'].includes(side)) return 'r';
  throw new RangeError('Expected the left or right hand');
};
// How far from the skin a garment still counts as worn over it.
// On top of the head a hat has room under it.
const thick = (bone, up) => bone === 'head' ? up > .5 ? .06 : .012 : bone === 'neck_01' ? .05 : .09;
const digitOf = /^(palm|(?:thumb|index|middle|ring|pinky)\.)/;

// Head and trunk come to meet the hand. Degrees: the head bows by `pitch` and
// tilts towards the side of the hand, the trunk leans forward and twists away
// from it, the eyes glance down. `rest` is how much further the head sinks once
// the hand bears it.
const across = { pitch: 4, lean: 2, twist: 1.5, eyes: 9 };
const nods = {
  under_chin: { pitch: 4, tilt: 4, rest: 3, lean: 2, eyes: 6 }, jaw: { pitch: 2, tilt: 5, rest: 2, lean: 1, eyes: 5 }, cheek: { pitch: 2, tilt: 5, rest: 2, lean: 1, eyes: 5 },
  temple: { pitch: 5, tilt: 5, lean: 1, eyes: 7 }, ear: { pitch: 2, tilt: 6, eyes: 4 }, eye: { pitch: 6, tilt: 2, lean: 1 }, brow: { pitch: 5, tilt: 2, lean: 1, eyes: 6 },
  glasses: { pitch: 6, lean: 1, eyes: 0 }, forehead: { pitch: 7, lean: 1, eyes: 6 }, nose_bridge: { pitch: 6, lean: 1, eyes: 5 }, nose: { pitch: 4, eyes: 5 }, lips: { pitch: 4, eyes: 5 }, chin: { pitch: 4, lean: 1, eyes: 5 },
  crown: { pitch: 6, lean: 1, eyes: 5 }, nape: { pitch: 9, lean: 2, eyes: 6 }, throat: { pitch: -4, eyes: 5 },
  // Clear the collar. Two hands at it add up.
  collar: { pitch: -3, tilt: 1, lean: -.5, eyes: 6 }, collarbone: { ...across, pitch: 2 }, sternum: across, heart: { ...across, pitch: 5 }, chest: across,
  ribs: { ...across, pitch: 3 }, belly: { pitch: 6, lean: 2, eyes: 10 }, hip: { pitch: 4, eyes: 8 },
  shoulder: across, upperarm: { ...across, pitch: 3 }, biceps: across, elbow: { ...across, pitch: 6 }, forearm: { ...across, pitch: 6 }, wrist: { pitch: 7, lean: 2, eyes: 10 }, palm: { pitch: 6, lean: 2.5, eyes: 10 },
};

// What a touch and its course may ask for.
const FIELDS = ['hand', 'place', 'using', 'offset', 'along', 'palm', 'turn', 'press', 'nod'];
const TIMES = ['path', 'cycles', 'period', 'loop', 'start', 'reach', 'hold', 'leave'];
const numbers = (list, count) => Array.isArray(list) && list.length === count && list.every(Number.isFinite);
function onlyKnown(options, names) {
  if (options === null || typeof options !== 'object') throw new RangeError('Expected a touch, such as { place: \'chin\' }');
  const name = Object.keys(options).find(name => !names.includes(name));
  if (name) throw new RangeError(`Unknown option ${name}. Expected one of ${names.join(', ')}`);
}

// The course of a touch in numbers that make sense, before the long search starts.
function readTimes({ path, start = 0, reach = 0, hold = 0, leave = 0, cycles = 1, period = 1, loop }) {
  if (!Number.isFinite(start)) throw new RangeError('Expected `start` in seconds');
  for (const [name, seconds] of Object.entries({ reach, hold, leave })) if (!(seconds >= 0 && seconds < Infinity)) throw new RangeError(`Expected \`${name}\` in seconds, zero or more`);
  for (const [name, x] of Object.entries({ cycles, period })) if (!(x > 0 && x < Infinity)) throw new RangeError(`Expected \`${name}\` above zero`);
  if (path !== undefined && !(Array.isArray(path) && path.length && path.every(spot => numbers(spot, 2)))) throw new RangeError('Expected `path` as a list of [across, up] in metres');
  if (loop && !path) throw new RangeError('A loop needs a `path`');
}

const made = new WeakMap();
export function createTouch(figure) {
  // One solver per figure, however many parts of a scene ask for it.
  const known = made.get(figure);
  if (known) return known;
  const { skeleton, bones } = figure, reader = createSurfaceReader(figure);
  const body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const skins = { l: handSkin(skeleton, 'left'), r: handSkin(skeleton, 'right') };
  if (!skins.l || !skins.r) throw new Error('Touch needs an assembled figure with both hands');
  const dents = createDents(figure);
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
    if (place?.isVector3 || Array.isArray(place)) {
      if (!numbers(list(place), 3)) throw new RangeError('Expected a point as [x, y, z] in metres');
      return at(v(...list(place)));
    }
    if (place?.frame) return readHand(place);
    if (place?.before) return { ...place, name: 'front', air: anchor(place.before, side), bone: anchor(place.before, side).bone };
    const name = place + side;
    if (!places.has(name)) {
      if (digitOf.test(place)) {
        const other = side === 'l' ? 'r' : 'l', { ids, weight } = patch(skins[other], place);
        places.set(name, { name: place, bone: 'hand_' + other, ids: ids.map(i => skins[other].sources[i]), weight, limb: true });
      } else {
        const spot = readPlace(place, side);
        rest ??= fittedPoints(body);
        places.set(name, { ...spot, ...locate(spot, { points: rest, index: triangles(), joint, meta: figure.meta }) });
      }
    }
    return places.get(name);
  }
  // A hand that is solved already, such as a grip on a thing: where the wrist is
  // in the space of a joint, and the angles of its digits. Without `hair`, something
  // else moves the hair out of its way. With `alone` nothing at all gives way, and the
  // hand goes round the clothes as they lie now.
  function readHand({ frame, position, quaternion, digits, elbow, fixed, way = [0, 0, 1], hair = true, alone = false, ...others }) {
    onlyKnown(others, []);
    if (!bones[frame]) throw new RangeError(`Unknown joint ${frame}`);
    if (![[position, 3], [quaternion, 4], [digits, skins.l.model.angles.length], [way, 3]].every(([x, n]) => numbers(x && Array.from(list(x)), n))) throw new RangeError('Expected a hand as { frame, position, quaternion, digits }');
    return { name: 'hand', bone: frame, hand: { p: v(...list(position)), q: new Quaternion(...list(quaternion)), values: Float64Array.from(digits), elbow, fixed, way: v(...list(way)).normalize(), hair, alone } };
  }
  // The skin nearest to a point of the bind pose, if there is any within 5 cm.
  function skinAt(point) {
    rest ??= fittedPoints(body);
    const index = triangles(), a = v(), b = v(), c = v(), e = v(), g = v(), n = v(), q = v();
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
    return best;
  }
  function at(point) {
    const best = skinAt(point);
    if (!best) throw new RangeError('No skin within 5 cm of the point');
    // The joint that carries most of it.
    const { skinIndex, skinWeight } = body.geometry.attributes, shares = new Map();
    best.ids.forEach((i, corner) => { for (let k = 0; k < 4; k++) shares.set(skinIndex.getComponent(i, k), (shares.get(skinIndex.getComponent(i, k)) ?? 0) + best.weight[corner] * skinWeight.getComponent(i, k)); });
    const bone = skeleton.bones[[...shares].sort((a, b) => b[1] - a[1])[0][0]].name;
    return { name: 'point', bone, ids: best.ids, weight: best.weight };
  }

  // Average normal of the faces around a point, for a finger-sized area.
  function smoothNormal(points, faces, p, fallback, radius, keep) {
    const sum = v(), a = v(), b = v(), c = v(), box = radius + .02;
    for (let k = 0; k < faces.length; k += 3) {
      if (keep && !keep[k / 3]) continue;
      a.fromArray(points, 3 * faces[k]);
      if (Math.abs(a.x - p.x) > box || Math.abs(a.y - p.y) > box || Math.abs(a.z - p.z) > box) continue;
      b.fromArray(points, 3 * faces[k + 1]);
      c.fromArray(points, 3 * faces[k + 2]);
      const d = (a.x + b.x + c.x - 3 * p.x) ** 2 + (a.y + b.y + c.y - 3 * p.y) ** 2 + (a.z + b.z + c.z - 3 * p.z) ** 2;
      if (d > 9 * radius * radius) continue;
      b.sub(a).cross(c.sub(a));
      if (b.dot(fallback) > 0) sum.add(b);
    }
    return sum.lengthSq() > 0 ? sum.normalize() : fallback.clone();
  }

  // Directions in the space of a joint: x to the figure's left, y up, z ahead.
  // On an arm they are those of the chest at that moment.
  const upright = bone => {
    const arm = /_[lr]$/.test(bone) && !/^(?:thigh|calf|foot)/.test(bone), q = new Quaternion();
    bind(arm ? 'spine_03' : bone).decompose(v(), q, v());
    q.invert();
    if (!arm) return q;
    return bones[bone].getWorldQuaternion(new Quaternion()).invert().multiply(bones.spine_03.getWorldQuaternion(new Quaternion())).multiply(q);
  };
  const carries = part => part.kind === 'skin' || part.kind === 'cloth';
  const spot = ({ point, normal, part }, extra) => ({ ...extra, point, normal: smoothNormal(part.points, part.faces, point, normal, extra.wide, part.keep), kind: part.kind });

  // What a hand meets at a place in the pose of the moment, in the space of the
  // joint that carries the place. `known` are the surfaces there, read before.
  const resolve = (...given) => finished(resolving(...given));
  function* resolving(target, side, { wide = .011 } = {}, radius = .24, known = null) {
    // A place in the air is measured from what is worn behind it.
    if (target.air) {
      const { distance = .12, at: [x, y] = [0, 0], facing } = target, turn = upright(target.bone), behind = yield* resolving(target.air, side, {}, .06);
      const ahead = v(0, 0, 1).applyQuaternion(turn), point = behind.point.clone().addScaledVector(ahead, distance).add(v((side === 'l' ? 1 : -1) * x, y, 0).applyQuaternion(turn));
      const normal = facing ? v(...facing).normalize().applyQuaternion(turn) : ahead;
      return { parts: yield* reader.reading(target.bone, point, radius, own[side]), point, normal, kind: 'air', lift: 0, bone: target.bone, follow: null };
    }
    const points = known?.find(part => part.mesh === body)?.points ?? reader.points(body, reader.space(target.bone));
    const p = v(), a = v(), b = v(), c = v();
    target.ids.forEach((i, k) => p.addScaledVector(a.fromArray(points, 3 * i), target.weight[k]));
    a.fromArray(points, 3 * target.ids[0]);
    const flat = b.fromArray(points, 3 * target.ids[1]).sub(a).cross(c.fromArray(points, 3 * target.ids[2]).sub(a)).normalize().clone();
    const out = smoothNormal(points, triangles(), p, flat, wide), parts = known ?? (yield* reader.reading(target.bone, p, radius, own[side]));
    parts.closed = /^hand_/.test(target.bone);
    if (target.worn) {
      // The bar over the nose, halfway up.
      const up = basis({ bone: target.bone, normal: out }, side).up, hard = parts.filter(part => part.kind === 'hard'), hits = [];
      for (let y = -.016; y <= .02; y += .001) {
        const hit = leave(hard, p.clone().addScaledVector(up, y).addScaledVector(out, .001), out, .04);
        if (hit) hits.push(hit);
      }
      if (!hits.length) throw new RangeError('The figure wears no glasses');
      const { point, part: { mesh } } = hits[hits.length >> 1], ids = [figure.recipe?.accessories ?? []].flat().map(item => `Accessory_${item.id ?? item}_`);
      return { parts, wide, bone: target.bone, follow: null, lift: 0, point, normal: out, kind: 'hard', held: { mesh, name: ids.filter(name => mesh.material.name.startsWith(name)).sort((a, b) => b.length - a.length)[0] ?? mesh.material.name } };
    }
    const cover = leave(parts, p, out, thick(target.bone, out.dot(v(0, 1, 0).applyQuaternion(upright(target.bone)))), carries), hair = leave(parts, p, out, .05, part => part.kind === 'hair')?.t ?? 0;
    const base = { parts, wide, bone: target.bone, follow: /_[lr]$/.test(target.bone) ? null : target, lift: Math.min(.35 * Math.max(0, hair - (cover?.t ?? 0)), .007) };
    return cover ? spot(cover, base) : { ...base, point: p, normal: out, kind: 'skin' };
  }

  // Along the surface from a place: metres outwards from the hand's own side
  // and up. On a level surface up means forward. On an arm, however it is
  // raised, up runs towards the shoulder and the other way to its front.
  function basis(at, side) {
    const [, part, own] = /^(upper|lower)arm_.*([lr])$/.exec(at.bone) ?? [], up = v(0, 1, 0), out = v(side === 'l' ? 1 : -1, 0, 0), ahead = v(0, 0, 1);
    let q;
    if (part) {
      bind(at.bone).decompose(v(), q = new Quaternion(), v());
      q.invert();
      up.copy(joint(at.bone)).sub(joint(part === 'upper' ? 'lowerarm_' + own : 'hand_' + own)).normalize();
      if (Math.abs(ahead.clone().applyQuaternion(q).dot(at.normal)) < .8) out.copy(ahead);
    } else q = upright(at.bone);
    for (const way of [up, out, ahead]) way.applyQuaternion(q);
    if (Math.abs(up.dot(at.normal)) > .8) up.copy(ahead);
    up.addScaledVector(at.normal, -up.dot(at.normal)).normalize();
    const across = up.clone().cross(at.normal);
    return { up, across: across.dot(out) < 0 ? across.negate() : across };
  }
  function along(at, [x, y], { up, across }) {
    if (!x && !y) return at;
    const way = v().addScaledVector(across, x).addScaledVector(up, y);
    if (at.kind === 'air' || at.held) return { ...at, point: way.add(at.point) };
    // In short steps, because a body is round.
    const steps = Math.ceil(way.length() / .025), step = v();
    let here = at;
    for (let i = 0; i < steps; i++) {
      step.copy(way).addScaledVector(here.normal, -way.dot(here.normal)).setLength(way.length() / steps);
      const hit = leave(at.parts, step.add(here.point).addScaledVector(here.normal, -.025), here.normal, .06, carries);
      if (!hit) break;
      here = spot(hit, at);
    }
    return here;
  }

  // Glasses or a hearing device may sit on the place. Look for the closest
  // free spot that a fingertip fits, above rather than below or beside.
  function clear(at, room) {
    const hard = at.parts.filter(part => part.kind === 'hard');
    const free = p => hard.every(part => !nearest(part, p.x, p.y, p.z, room) || found.gap >= room) && !leave(hard, p, at.normal, .03);
    const tip = p => p.clone().addScaledVector(at.normal, .5 * room);
    if (!hard.length || at.kind === 'air' || at.held || free(tip(at.point))) return at;
    const { up, across } = basis(at, 'l'), spots = [];
    for (let r = .004; r <= .04; r += .004) for (let k = 0; k < 16; k++) spots.push({ r, angle: k * Math.PI / 8 });
    const cost = ({ r, angle }) => r * (1.6 - .6 * Math.cos(angle));
    for (const { r, angle } of spots.sort((a, b) => cost(a) - cost(b))) {
      const from = at.point.clone().addScaledVector(up, r * Math.cos(angle)).addScaledVector(across, r * Math.sin(angle)).addScaledVector(at.normal, -.02);
      const hit = leave(at.parts, from, at.normal, .05, carries);
      if (hit && free(tip(hit.point))) return spot(hit, at);
    }
    return { ...at, blocked: true };
  }

  const m = new Matrix4(), scale = v();
  // Every joint of an arm that a pose turns, from the collarbone to the digits.
  const arms = Object.fromEntries(['l', 'r'].map(side => [side, [...skeleton.bones.filter(({ name }) => armJoint.exec(name)?.[1] === side), ...skins[side].model.hinges.map(h => h.bone)]]));
  const limb = side => arms[side];
  function toWorld(bone, p, q) {
    m.copy(bones[bone].matrixWorld);
    const position = p.clone().applyMatrix4(m), quaternion = new Quaternion();
    m.decompose(v(), quaternion, scale);
    return { position, quaternion: quaternion.multiply(q) };
  }

  // A place on its way from one joint to another, by the share of each.
  function ridden([first, ...others]) {
    const at = toWorld(first.frame, v(...first.position), new Quaternion(...first.quaternion));
    let sum = first.weight;
    for (const { frame, position, quaternion, weight } of others) {
      const next = toWorld(frame, v(...position), new Quaternion(...quaternion));
      sum += weight;
      at.position.lerp(next.position, weight / sum);
      at.quaternion.slerp(next.quaternion, weight / sum);
    }
    return at;
  }

  // The other forearm and hand, for an arm that crosses `over` them. `room`
  // leaves space for a thick sleeve, in metres.
  function crossing(side, over, room = 0) {
    if (!over) return [];
    const other = side === 'l' ? 'r' : 'l';
    const [elbow, end, knuckle] = ['lowerarm_', 'hand_', 'middle_02_'].map(name => v().setFromMatrixPosition(bones[name + other].matrixWorld)), length = elbow.distanceTo(end);
    return [{ name: 'forearm_' + other, a: elbow.clone().lerp(end, .15), end: elbow.clone().lerp(end, .9), radius: .16 * length + room * figure.root.scale.x },
      { name: 'hand_' + other, a: end, end: knuckle, radius: .1 * length + room * figure.root.scale.x }].filter(({ name }) => over.includes(name.slice(0, -2)));
  }
  // The trunk as it is dressed, for the forearm to pass: upright rounded bars
  // just under the cloth, in the space of the chest. The arm solver has its own
  // bars for a bare trunk.
  function trunk() {
    const into = reader.space('spine_03'), chest = upright('spine_03'), at = name => v().setFromMatrixPosition(bones[name].matrixWorld).applyMatrix4(into);
    const heights = [at('spine_01'), at('spine_02'), at('spine_03').lerp(at('neck_01'), .15), at('spine_03').lerp(at('neck_01'), .55)];
    const parts = reader.around('spine_03', heights[2], .36, limbs), radius = .055, bars = [];
    for (const azimuth of [-62, -32, 0, 32, 62]) {
      const d = v(Math.sin(azimuth * DEG), 0, Math.cos(azimuth * DEG)).applyQuaternion(chest);
      const line = heights.map(o => { const hit = leave(parts, o, d, .3, carries); return hit && o.clone().addScaledVector(d, Math.max(.02, hit.t - radius - .012)); }).filter(Boolean);
      for (let i = 1; i < line.length; i++) bars.push([...line[i - 1].toArray(), ...line[i].toArray(), radius]);
    }
    return bars;
  }
  const inWorld = (bars, to = bones.spine_03.matrixWorld) => bars.map(b => ({ name: 'trunk', a: v(b[0], b[1], b[2]).applyMatrix4(to), end: v(b[3], b[4], b[5]).applyMatrix4(to), radius: b[6] * figure.root.scale.x }));
  // Pass trunk and forearm if there is a way. Where there is none, press into
  // them, first a little and then as far as it takes to reach the place.
  // `pressed` starts there and `elbow` is where it bends, seen from the chest, so that a
  // planned arm does not change its mind on the way.
  function bend(side, target, bars, pressed = 0, elbow) {
    let arm = null;
    for (const [i, give] of [0, .025, .05, 1].entries()) {
      if (i < pressed) continue;
      const capsules = bars.map(bar => ({ ...bar, radius: bar.radius - give })).filter(bar => bar.radius > 0);
      arm = { ...solveHandChain(skeleton, side, { ...target, elbowPole: elbow && v(...elbow).applyMatrix4(bones.spine_03.matrixWorld), elbowFixed: Boolean(elbow && target.fixed) }, { spine: false, capsules }), pressed: i };
      if (arm.positionError < .002 || !capsules.length) break;
    }
    return arm;
  }

  // Try the wrist in orientations around the wished one and keep the most
  // comfortable. The arm solver knows the joint limits and the trunk.
  function comfortable(side, grip, at, values, over, bars, room) {
    const skin = skins[side], { model } = skin, saved = limb(side).map(bone => bone.quaternion.clone());
    poseSkin(skin, values);
    const hold = contactPatch(skin, grip.patch), point = patchPoint(skin, hold, v()), face = patchNormal(skin, hold, v());
    const frame = (along, out) => {
      const y = out.clone().normalize(), x = along.clone().addScaledVector(y, -along.dot(y)).normalize();
      return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
    };
    // `palm` fixes the way the hand itself faces, for a sign or a letter.
    const s = side === 'l' ? 1 : -1, capsules = [...crossing(side, over, room), ...inWorld(bars)], set = grip.palm, chest = upright(at.bone);
    const hand = (set ? frame(model.palm.along, model.palm.normal) : frame(grip.axis(model), face)).invert(), towards = ([x, y, z]) => v(s * x, y, z).applyQuaternion(chest);
    // Hand on hand, the fingers point the same way.
    const other = grip.match && /^hand_/.test(at.bone) && skins[at.bone.at(-1)].model.palm.along, firm = grip.firm ?? 1;
    const wished = other ? other.clone() : towards(grip.along), into = set ? towards(set).normalize() : at.normal.clone().negate();
    if (!set) wished.addScaledVector(at.normal, -wished.dot(at.normal));
    if (wished.lengthSq() < 1e-6) wished.set(1, 0, 0).addScaledVector(at.normal, -at.normal.x);
    wished.normalize();
    // Fingers that lie on a temple or a cheek stay off the eyes.
    const eyes = at.bone === 'head' ? ['eye_l', 'eye_r'].map(name => v().setFromMatrixPosition(bones[name].matrixWorld).applyMatrix4(reader.space('head'))).filter(eye => eye.distanceTo(at.point) > .034) : [];
    const tips = eyes.length ? ['index', 'middle', 'ring', 'pinky', 'thumb'].map(digit => patchPoint(skin, patch(skin, digit + '.tip'), v())) : [];
    // roll turns the hand on the spot, lean and tilt rock it over the contact.
    const attempt = turn => {
      const [roll, lean, tilt] = turn, axis = into.clone().negate(), line = wished.clone().applyAxisAngle(axis, roll * DEG), across = axis.cross(line).normalize();
      const q = frame(line, into).premultiply(new Quaternion().setFromAxisAngle(across, lean * DEG)).premultiply(new Quaternion().setFromAxisAngle(line, tilt * DEG)).multiply(hand);
      const p = at.point.clone().addScaledVector(at.normal, at.lift).sub(point.clone().applyQuaternion(q));
      const arm = bend(side, toWorld(at.bone, p, q), capsules);
      const cost = 4000 * arm.positionError + 60 * arm.orientationError + 2 * arm.wristFlex ** 2 + 5 * arm.wristDeviation ** 2 + .5 * arm.pronation ** 2
        + .5 * arm.shoulderRoll ** 2 + 40 * Math.max(0, Math.abs(arm.wristFlex) - .7) ** 2 + 150 * Math.max(0, arm.wristDeviation - .26, -arm.wristDeviation - .5) ** 2
        + 60 * Math.max(0, Math.abs(arm.pronation) - 1.35) ** 2 + firm * ((roll / 32) ** 2 + (lean / 14) ** 2 + (tilt / 14) ** 2) + 3 * arm.pressed ** 2 + 40 * Math.max(0, arm.elbow.y - arm.shoulder.y + .05)
        + eyes.reduce((sum, eye) => sum + tips.reduce((sum, tip) => sum + 6e4 * Math.max(0, .034 - tip.clone().applyQuaternion(q).add(p).distanceTo(eye)) ** 2, 0), 0);
      return { cost, p, q, arm, turn };
    };
    const most = grip.turn ?? (set ? 8 : grip.face >= .5 ? 28 : 49), free = grip.turn === undefined && !set;
    let best = (free ? [-120, -60, -25, 0, 25, 60, 120] : [0]).flatMap(roll => free && most > 28 ? [[roll, 0, 0], [roll, 28, 0]] : [[roll, 0, 0]]).map(attempt).reduce((a, b) => b.cost < a.cost ? b : a);
    if (most > 0) for (const step of free ? [14, 7] : [most / 2, most / 4]) for (let again = true; again;) {
      again = false;
      for (const k of [0, 1, 2]) for (const sign of [-1, 1]) {
        const turn = best.turn.slice();
        turn[k] += sign * step * (k ? 1 : 1.5);
        if ((k || !free) && Math.abs(turn[k]) > most) continue;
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
  function shapeOf(side, { angles, from }) {
    const skin = skins[side], known = shapes.get(angles) ?? {};
    if (!known[side]) {
      const wish = anglesOf(skin.model, angles, anglesOf(skin.model, HANDSHAPES.relaxed.angles));
      // A fist opens from a closed one, in which every digit has its place.
      relax(skin, known[side] = preparedHandshape(skin.model, from)?.values ?? Float64Array.from(wish), wish, [], { steps: from ? 60 : 10 });
      shapes.set(angles, known);
    }
    return known[side];
  }

  const pressOf = grip => Math.max(grip.press ?? .001, grip.give ?? 0);
  // How deep a hand may press. A loose cuff gives way when two hands meet.
  const mostOf = (at, grip) => part => part.kind === 'hard' ? .0002 : part.kind === 'strap' ? .012 : part.kind === 'cloth' && /^hand_/.test(at.bone) ? .008 : pressOf(grip);

  // How far out of the other hand a hand has to go for its palm to lie on it. The digits give way.
  function* clearing(skin, { normal, parts }, { p, q, values }, press) {
    const inside = function* (far) {
      let deep = false;
      yield* meeting(skin, parts, { p: p.clone().addScaledVector(normal, far), q }, 0, (_part, gap, _n, _p, [[i]]) => { deep ||= gap < -press && skin.region[i] === DIGITS.length; });
      return deep;
    };
    poseSkin(skin, values);
    parts.out = normal;
    let far = .06;
    while (far > 0 && !(yield* inside(far - .002))) far -= .002;
    return far;
  }

  // Two hands that meet are mirror images of each other, here with the patch on the place.
  function mirrored(skin, values, { palm }, at, grip) {
    const frame = ({ along, normal }, way) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(along, normal.clone().multiplyScalar(way), along.clone().cross(normal).multiplyScalar(way)));
    const q = frame(palm, -1).multiply(frame(skin.model.palm, 1).invert());
    poseSkin(skin, values);
    return { q, p: at.point.clone().sub(patchPoint(skin, contactPatch(skin, grip.patch), v()).applyQuaternion(q)) };
  }

  // One contact with what is worn. `start` is a solved contact close by.
  // It stays close to `home`, by default the comfortable pose at the place.
  const contact = (...given) => finished(contacting(...given));
  function* contacting(side, at, grip, { start, home, over, bars = [], room } = {}) {
    const skin = skins[side], shape = shapeOf(side, grip), other = grip.match && /^hand_/.test(at.bone) && skins[at.bone.at(-1)].model;
    // Only what faces the way a palm does meets a palm, not the back of a finger.
    const mate = other && at.normal.dot(other.palm.normal) > .3 && other, mirror = mate && !grip.palm && grip.turn === undefined;
    if (mate) at = { ...at, normal: mate.palm.normal.clone() };
    const first = start?.first ?? { ...comfortable(side, grip, at, shape, over, bars, room), at };
    // A patch may have a spot of its own to lie on, as when two tips meet two others.
    const spot = name => resolve(anchor(name, side), side, grip), beside = mate && at.point.clone().sub(spot(grip.patch).point);
    const lie = (grip.lie ?? []).map(item => {
      if (!item.on && !mate) return item;
      const there = spot(item.on ?? item.patch);
      return { ...item, at: mate ? { ...there, point: there.point.clone().add(beside) } : there };
    });
    // The elbow stays where it is in the comfortable pose, as seen from the chest.
    first.elbow ??= first.arm.elbow.clone().applyMatrix4(reader.space('spine_03')).toArray();
    // Carry a solved hand over to the new spot, turned as the skin turns there,
    // unless `palm` says which way it faces.
    const carry = from => {
      const turn = new Quaternion();
      if (!grip.palm) turn.setFromUnitVectors(from.at.normal, at.normal);
      return { p: from.p.clone().sub(from.at.point).applyQuaternion(turn).add(at.point), q: turn.multiply(from.q) };
    };
    const press = at.kind === 'hard' ? 0 : pressOf(grip), wish = { values: shape, ...carry(home ?? first) }, from = carry(start ?? first);
    const most = mostOf(at, grip), allow = (_i, part) => most(part);
    // Two palms meet round their hollows. A palm that aims for the bottom of the
    // other one starts inside it, comes out anywhere and pushes the thumbs away.
    if (mirror && !home) Object.assign(wish, mirrored(skin, shape, mate, at, grip));
    if (mirror && !start) Object.assign(from, mirrored(skin, shape, mate, at, grip));
    const apart = home?.apart ?? (mate ? yield* clearing(skin, at, wish, press) : 0), lift = at.lift + (mate ? apart : -press);
    if (!home) wish.p.addScaledVector(at.normal, apart);
    if (!start) from.p.addScaledVector(at.normal, apart);
    // Come down from above, from where everything is outside.
    const values = Float64Array.from(start?.values ?? shape), above = (height, way) => ({ p: from.p.clone().addScaledVector(way, height), q: from.q.clone() });
    poseSkin(skin, values);
    // Straight off the surface, or from the front where that way is blocked.
    let top = start ? .004 : .02, way = start?.way ?? first.way, least = Infinity;
    // In front of the ends of a scarf, not behind them.
    const free = (height, way) => {
      const spot = above(height, way), lid = behind(skin, at.parts, spot, way);
      return sink(skin, at.parts, spot).depth + (lid && .02 + .02 * lid);
    };
    if (!way) {
      const turn = upright(at.bone), ahead = v(0, 0, 1).applyQuaternion(turn), ways = grip.way ? [v((side === 'l' ? 1 : -1) * grip.way[0], grip.way[1], grip.way[2]).normalize().applyQuaternion(turn)] : [at.normal, at.normal.clone().add(ahead).normalize(), at.normal.clone().addScaledVector(ahead, 3).normalize()];
      for (const [i, tried] of ways.entries()) for (let height = .02; height < .08 && least > .001; height += .01) {
        yield;
        at.parts.out = tried;
        const depth = free(height, tried);
        if (depth < least - .001 * i) { least = depth; top = height; way = tried; }
      }
      first.way = way;
    } else for (let height = top; height < .08 && least > .001; height += .01) {
      yield;
      at.parts.out = way;
      const depth = free(height, way);
      if (depth < least - 1e-4) { least = depth; top = height; }
    }
    at.parts.out = way;
    let state = { values, ...above(top, way) };
    for (const height of [...top > .03 ? [.6 * top] : [], ...start && top < .01 ? [] : [.01], 0]) {
      const goals = [{ patch: grip.patch, point: at.point.clone().addScaledVector(way, height), normal: at.normal, gap: lift, slide: grip.slide ?? .5, face: grip.face ?? (grip.palm ? 0 : .3) }];
      state = yield* settling(skin, at.parts, state, { ...wish, p: wish.p.clone().addScaledVector(way, height) }, at.kind === 'air' ? [] : goals,
        { lie: height ? [] : lie, allow, loose: grip.loose ?? 1, steps: height ? 5 : 16, ...(grip.palm && { wrist: { shift: .012, turn: Math.max(1.5, .5 * (grip.turn ?? 8)) } }) });
    }
    // Where the wrist cannot follow, settle again around what it can do.
    const within = [];
    for (let pass = 0; pass < 6; pass++) {
      const got = attainable(side, at.bone, state, wish.q, first, [...crossing(side, over, room), ...inWorld(bars)]);
      if (!got) break;
      // An elbow that bends no further keeps the wrist away. The hand has to make up for it.
      const short = got.p.clone().sub(state.p);
      if (short.length() > 5e-4) within.push({ least: got.p.dot(short.normalize()), normal: short });
      const turn = turnTo(got.q, state.q, v());
      if (turn.length() > .004) within.push({ axis: turn.normalize(), q: got.q });
      state = yield* settling(skin, at.parts, { ...state, p: state.p.clone().addScaledVector(way, .004) }, { ...wish, ...got }, at.kind === 'air' ? [] : [{ patch: grip.patch, point: at.point, normal: at.normal, gap: lift, slide: .5 * (grip.slide ?? .5), face: 0 }],
        { lie, within, allow, loose: 1.5 * (grip.loose ?? 1), steps: 16, wrist: { shift: .02, turn: 1 } });
    }
    return { ...state, side, at, first, home: wish, apart, way, grip, shape, dent: at.kind === 'air' ? [] : yield* denting(figure.lod[0], skin, at.parts, state, most) };
  }

  // A solved hand as a contact of its own. Skin, cloth and hair make room for it.
  function* given(side, { bone, hand: { p, q, values, elbow, fixed, way, hair, alone } }, grip) {
    const skin = skins[side], parts = alone ? [] : reader.around(bone, p, .24, own[side]), state = { p, q, values };
    parts.out = way;
    poseSkin(skin, values);
    return { ...state, depth: 0, side, at: { parts, bone, point: p, normal: way, kind: 'air', given: true, alone, lift: 0, follow: null }, first: { elbow, fixed }, way, grip, dent: yield* denting(figure.lod[0], skin, hair ? parts : Object.assign(parts.filter(({ kind }) => kind !== 'hair'), { out: way }), state, () => .004) };
  }

  // The nearest the arm gets to a hand pose, when that is not the pose itself.
  // At the end of the wrist's range the elbow would fly up to make room. Turn
  // the hand back towards the comfortable pose instead.
  function attainable(side, bone, { p, q }, easy, { arm: { swivel }, elbow }, bars) {
    const saved = limb(side).map(joint => joint.quaternion.clone());
    let arm, share = 0;
    for (; share <= 1; share += .25) {
      arm = bend(side, toWorld(bone, p, q.clone().slerp(easy, share)), bars, 0, elbow);
      if (Math.cos(arm.swivel - swivel) > .8) break;
    }
    limb(side).forEach((joint, i) => joint.quaternion.copy(saved[i]));
    bones['clavicle_' + side].updateMatrixWorld(true);
    if (!share && arm.orientationError < .012 && arm.positionError < .001) return null;
    const turn = bones[bone].getWorldQuaternion(new Quaternion()).invert().multiply(arm.quaternion);
    return { p: arm.position.clone().applyMatrix4(reader.space(bone)), q: turn };
  }

  // Follow the skin under the place: a cheek lifts in a smile, a chest in a
  // breath. Clothes and arms are still moving at that time, so they don't count.
  // A finer level adds points halfway along the edges. Name a place by the points
  // that every level has.
  const everyLevel = ({ ids, weight }) => {
    const { sourceVertexCount = Infinity, sourceEdges } = body.geometry.userData, shares = new Map();
    const add = (i, share) => i < sourceVertexCount ? shares.set(i, (shares.get(i) ?? 0) + share) : sourceEdges[i - sourceVertexCount].forEach(end => add(end, share / 2));
    ids.forEach((i, k) => add(i, weight[k]));
    return { ids: [...shares.keys()], weight: [...shares.values()] };
  };
  const followed = ({ ids, weight }, bone) => reader.pointAt(body, ids, weight, reader.space(bone), v(), /_[lr]$/);

  // Pose data of a solved hand.
  function data({ p, q, values, at, dent, first }) {
    const spec = { frame: at.bone, position: p.toArray(), quaternion: q.toArray(), digits: Array.from(values), weight: 1, dent, elbow: first.elbow, ...(first.fixed && { fixed: true }) };
    const place = at.follow && everyLevel(at.follow), skin = place && followed(place, at.bone);
    if (skin) spec.follow = { ...place, point: skin.toArray() };
    return spec;
  }

  // Move and turn a hand. Shoulder, elbow and wrist stay in the plane they are
  // in, so a small move bends the arm a little.
  function shift(side, by, spin) {
    const [upper, lower, hand] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => bones[name + side]), facing = hand.getWorldQuaternion(new Quaternion()).premultiply(spin);
    const [shoulder, elbow, wrist] = [upper, lower, hand].map(bone => v().setFromMatrixPosition(bone.matrixWorld)), goal = wrist.clone().add(by);
    const turn = (bone, by) => {
      bone.quaternion.copy(bone.parent.getWorldQuaternion(new Quaternion()).invert().multiply(by).multiply(bone.getWorldQuaternion(new Quaternion())));
      bone.updateMatrixWorld(true);
    };
    const a = elbow.distanceTo(shoulder), b = wrist.distanceTo(elbow), now = wrist.distanceTo(shoulder);
    const far = Math.max(Math.min(1.02 * Math.abs(a - b), now), Math.min(Math.max(.995 * (a + b), now), goal.distanceTo(shoulder)));
    const flexed = d => Math.acos(Math.max(-1, Math.min(1, (d * d - a * a - b * b) / (2 * a * b)))), hinge = elbow.clone().sub(shoulder).cross(v().subVectors(wrist, elbow));
    if (hinge.length() > 1e-6 * a * b) turn(lower, new Quaternion().setFromAxisAngle(hinge.normalize(), flexed(far) - flexed(now)));
    wrist.setFromMatrixPosition(hand.matrixWorld);
    turn(upper, new Quaternion().setFromUnitVectors(wrist.sub(shoulder).normalize(), goal.sub(shoulder).normalize()));
    turn(hand, facing.multiply(hand.getWorldQuaternion(new Quaternion()).invert()));
  }

  // The joints of an arm from the collarbone to the wrist, as they stand.
  const armOf = s => limb(s).filter(bone => armJoint.test(bone.name));
  const joints = hand => armOf(sideOf(hand)).map(bone => bone.quaternion.toArray());
  function lead(s, goal, target, base) {
    armOf(s).forEach((bone, i) => bone.quaternion.fromArray(goal.joints[i]));
    armOf(s)[0].updateMatrixWorld(true);
    const w = Math.min(1, goal.weight);
    // Go to where the other hand will be, not after it on its way there.
    if (goal.still && w < 1) {
      const rest = toWorld('spine_03', v(...goal.still.position), new Quaternion(...goal.still.quaternion));
      target.position.lerp(rest.position, 1 - w);
      target.quaternion.slerp(rest.quaternion, 1 - w);
    }
    const hand = bones['hand_' + s], by = target.position.sub(v().setFromMatrixPosition(hand.matrixWorld)), now = hand.getWorldQuaternion(new Quaternion());
    shift(s, by, new Quaternion().slerp(target.quaternion.multiply(now.invert()), goal.turned ?? 1));
    skins[s].model.apply(goal.digits);
    if (w < 1) limb(s).forEach((bone, i) => bone.quaternion.copy(base[i].clone().slerp(bone.quaternion, w)));
    armOf(s)[0].updateMatrixWorld(true);
    return null;
  }

  // Bring one hand to its place, or part of the way from where the joints are.
  // `under` is what the hand did before, when one touch takes over from another.
  function bring(s, goal, base) {
    if (goal.under?.digits && goal.weight < 1) {
      bring(s, goal.under, base);
      base = limb(s).map(bone => bone.quaternion.clone());
    }
    const w = Math.min(1, goal.weight), p = v().fromArray(goal.position);
    if (goal.follow) {
      // A hand that is leaving the place may be held in the frame of another joint.
      const { frame = goal.frame, point, share = 1 } = goal.follow, now = followed(goal.follow, frame).sub(v().fromArray(point)).clampLength(0, .03);
      if (frame !== goal.frame) now.applyQuaternion(bones[frame].getWorldQuaternion(new Quaternion())).applyQuaternion(bones[goal.frame].getWorldQuaternion(new Quaternion()).invert());
      p.addScaledVector(now, share);
    }
    const target = goal.rides ? ridden(goal.rides) : toWorld(goal.frame, p, new Quaternion().fromArray(goal.quaternion));
    // A movement that brings its own joints only needs the hand put in place.
    if (goal.joints) return lead(s, goal, target, base);
    // Bend the arm as it rests on the place and move it from there, on the way
    // and in a stroke. A new solution in every frame would let the elbow jump.
    const rest = goal.still && toWorld('spine_03', v(...goal.still.position), new Quaternion(...goal.still.quaternion));
    const capsules = [...rest && goal.bars ? inWorld(goal.bars) : crossing(s, goal.over, goal.room), ...inWorld(goal.trunk ?? [])];
    const arm = bend(s, { ...rest || target, fixed: goal.fixed }, capsules, goal.pressed, goal.elbow);
    skins[s].model.apply(goal.digits);
    // Shoulder, wrist and fingers go at their own pace, forearm and hand as one.
    if (w < 1) limb(s).forEach((bone, i) => bone.quaternion.copy(base[i].clone().slerp(bone.quaternion, Math.min(1, w * (goal.shares?.[partOf(bone.name)] ?? 1)))));
    bones['clavicle_' + s].updateMatrixWorld(true);
    if (rest) {
      const by = target.position.sub(rest.position).multiplyScalar(w), spin = target.quaternion.multiply(rest.quaternion.invert());
      // Swing out around the body.
      if (goal.swing) by.add(v(...goal.swing).multiplyScalar(figure.root.scale.x).applyQuaternion(bones.spine_03.getWorldQuaternion(new Quaternion()).multiply(upright('spine_03'))));
      shift(s, by, new Quaternion().slerp(spin, w));
    }
    return arm;
  }

  let last = {};
  // Called by setPose once body, head and clothes are in place.
  figure.reach = (hands, fresh) => {
    if (fresh) last = {};
    let moved = false;
    // A hand that rests on the other one or crosses over it comes second.
    const after = (a, b) => hands['hand_' + a]?.frame === 'hand_' + b || hands['hand_' + a]?.over ? 1 : 0;
    const order = ['l', 'r'].sort((a, b) => after(a, b) - after(b, a));
    for (const s of order) {
      const goal = hands['hand_' + s];
      if (!goal?.digits || !(goal.weight > 0)) continue;
      const joints = limb(s), before = last[s];
      const base = joints.map((bone, i) => before?.out[i].equals(bone.quaternion) ? before.base[i] : bone.quaternion.clone());
      const arm = bring(s, goal, base);
      last[s] = { base, out: joints.map(bone => bone.quaternion.clone()), arm };
      moved = true;
    }
    return moved;
  };

  function read(touch) {
    onlyKnown(touch, FIELDS);
    // A hand lies flat on a round belly, on its own side of it.
    const round = touch.place === 'belly' && pregnancyOf(skeleton) >= 20;
    const { hand = 'right', place, using = round ? 'palm' : 'fingers', offset: aside, ...options } = touch;
    if (aside !== undefined && !numbers(aside, 2)) throw new RangeError('Expected `offset` as [across, up] in metres');
    const side = sideOf(hand), way = typeof using === 'string' ? GRIPS[using] : using, known = PLACES[typeof place === 'string' && place.replace(/_[lr]$/, '')] ?? {};
    const { along = known.along, offset: from } = way?.patch === 'palm' && (round ? { offset: [.055, -.01] } : known.palm) || {}, { give } = known, offset = from ? from.map((x, k) => x + (aside?.[k] ?? 0)) : aside;
    const grip = { ...way, ...(along && { along }), ...(give && { give }), ...options };
    if (!grip.patch) throw new RangeError(`Unknown way to touch ${using}. Expected one of ${Object.keys(GRIPS).join(', ')}`);
    return { side, grip, target: anchor(place, side), offset, nod: options.nod === undefined ? nods[typeof place === 'string' && place.replace(/_[lr]$/, '')] : options.nod };
  }

  // The other hand under the sleeve of an arm that crosses it, in the space of a joint.
  function underSleeve(side, bone) {
    const hand = side === 'l' ? 'r' : 'l', skin = skins[hand], p = v(), q = new Quaternion();
    reader.space(bone).multiply(bones['hand_' + hand].matrixWorld).decompose(p, q, v());
    poseSkin(skin, skin.model.measure());
    return { skin, at: { p, q }, parts: reader.around(bone, p, .16, { has: joint => !own[side].has(joint) }).filter(part => part.kind === 'cloth') };
  }

  // A hand pose as seen from the chest.
  function still({ frame, position, quaternion }) {
    const p = v(), q = new Quaternion();
    m.compose(v(...position), new Quaternion(...quaternion), v(1, 1, 1)).premultiply(bones[frame].matrixWorld).premultiply(reader.space('spine_03')).decompose(p, q, v());
    return { position: p.toArray(), quaternion: q.toArray() };
  }

  // Whether the arm gets there and the hand rests on the place. On its way over
  // an edge a stroke may lift off a little more.
  function reaches({ grip, at, side, p, q, values, depth, apart }, arm, off = .004) {
    if (arm.positionError > .003 || arm.orientationError > .03 || at.blocked) return false;
    if (at.kind === 'air') return true;
    poseSkin(skins[side], values);
    if (pierced(skins[side], at.parts, { p, q })) return false;
    // Lying on the thigh is not touching the knee: the place has to be under the palm.
    const aside = patchPoint(skins[side], patch(skins[side], grip.patch), v()).applyQuaternion(q).add(p).sub(at.point), height = aside.dot(at.normal);
    if (aside.addScaledVector(at.normal, -height).length() > (grip.patch === 'palm' ? .055 : .04)) return false;
    // The hollow of a palm stays clear of a round shoulder while its rim rests.
    const gaps = [grip, ...grip.lie ?? []].map(({ patch }) => (clearanceOf(skins[side], at.parts, { p, q }, patch)?.gap ?? 1) - at.lift);
    if (apart) gaps[0] = height - at.lift - apart;
    return gaps[0] < (grip.patch === 'palm' ? .02 : .012) && (depth > 1e-5 || Math.min(...gaps) < off);
  }

  // How far the hand on show is deeper than it may be, against the clothes as
  // they lie with the arm raised.
  function* excess(side, grip, { at: { kind }, way, values }, place) {
    if (kind === 'air') return 0;
    const at = yield* place(), skin = skins[side], most = mostOf(at, grip), p = v(), q = new Quaternion();
    at.parts.out = way;
    reader.space(at.bone).multiply(bones['hand_' + side].matrixWorld).decompose(p, q, v());
    poseSkin(skin, values);
    let deepest = 0;
    yield* meeting(skin, at.parts, { p, q }, 0, (part, gap) => { deepest = Math.max(deepest, -gap - most(part)); });
    return deepest;
  }

  // Pose the figure, solve, pose it again with the raised arm, because clothes
  // move with the arm. Three rounds settle it.
  function* solving({ side, grip, target, offset, nod }, under, { rounds = 3, over = false, before = null, from = null, whole = true } = {}) {
    const name = 'hand_' + side, pose = meetHand(under, nod, side);
    const place = function* () { const at = yield* resolving(target, side, grip); return offset ? along(at, offset, basis(at, side)) : at; };
    // Without a break where the figure may be posed anew in between.
    const steps = whole ? function* (work) { return finished(work); } : work => work;
    const alone = target.hand?.alone, stand = standBy(alone, whole);
    if (alone) rounds = 1;
    let solved = from, bars = alone ? [] : null, sunk = 0, room = before?.spec.room ?? 0, entry = before ? { ...pose, hands: { ...pose.hands, [name]: before.spec } } : pose;
    // A collar can go on moving with the arm. Look again until the hand fits.
    for (let round = 0; round < rounds || (sunk = yield* steps(excess(side, grip, solved, place))) > .002 && round < rounds + 3; round++) {
      yield;
      yield* stand(entry);
      bars ??= trunk();
      solved = target.hand ? yield* steps(given(side, target, grip)) : yield* steps(contacting(side, clear(yield* steps(place()), grip.room ?? .008), grip, { start: solved, over, bars, room }));
      entry = { ...pose, hands: { ...pose.hands, [name]: { ...data(solved), trunk: bars, ...(over && { over, room }) } } };
      if (round >= rounds - 1) yield* stand(entry);
    }
    if (over) {
      // Raise the elbow until its sleeve only rests on the hand below.
      for (let pass = 0; pass < 4 && room < .03; pass++) {
        const { skin, at, parts } = underSleeve(side, 'spine_03'), { depth } = sink(skin, parts, at);
        if (depth < .002) break;
        entry.hands[name].room = room += depth;
        yield* standBy(false, whole)(entry);
      }
      const { skin, at, parts } = underSleeve(side, target.bone);
      solved.dent = entry.hands[name].dent = [...solved.dent, ...yield* steps(denting(figure.lod[0], skin, parts, at, () => .006))];
    }
    // The arm to cross, as seen from the chest.
    if (over) entry.hands[name].bars = crossing(side, over, room).map(({ a, end, radius }) => [...[a, end].flatMap(p => p.applyMatrix4(reader.space('spine_03')).toArray()), radius / figure.root.scale.x]);
    return finish(solved, name, entry, sunk);
  }

  // What a solved hand knows once the figure stands in its pose.
  function finish(solved, name, entry, sunk = 0) {
    const { arm } = last[solved.side], spec = entry.hands[name];
    if (arm.pressed) spec.pressed = arm.pressed;
    spec.still = still(spec);
    return { ...solved, name, spec, joints: joints(solved.side), pose: entry, arm, reached: sunk <= .002 && reaches(solved, arm) };
  }

  // The pose on show, without the touches that are in it.
  function bare() {
    const { hands = {}, ...pose } = figure.state?.pose ?? {}, held = Object.entries(hands).filter(([, hand]) => !hand.digits);
    return held.length ? { ...pose, hands: Object.fromEntries(held) } : pose;
  }

  // One touch held still.
  const hold = (touch, options = {}) => stroke([touch], options)[0];

  // Touches of one hand in a row, each held still, on a surface that stays as it
  // is. Every one sets out from the one before.
  const stroke = (touches, options) => dents.without(() => finished(strokes(touches, options)));
  // The same in steps. The figure is as it was after each, and may be posed anew.
  function* stroking(touches, options) {
    const work = strokes(touches, options);
    for (;;) {
      const step = dents.without(() => work.next());
      if (step.done) return step.value;
      yield;
    }
  }
  function* strokes(touches, options = {}) {
    onlyKnown(options, ['pose', 'rounds']);
    const { pose = bare(), rounds } = options, [first, ...rest] = touches.map(read), solved = [yield* solving(first, pose, { rounds })];
    if (rest.length) solved[0].at.parts = kept(solved[0].at.parts);
    for (const next of rest) {
      const from = solved.at(-1), { side, grip, target, offset } = next;
      if (side !== first.side || target.hand || from.at.given || target.bone !== from.at.bone) solved.push(yield* solving(next, pose, { rounds }));
      else {
        const stands = figure.state;
        yield;
        if (figure.state !== stands) figure.setPose(from.pose);
        const { trunk: bars, room } = from.spec, alike = ['patch', 'palm', 'along'].every(key => String(from.grip[key]) === String(grip[key]));
        let at = resolve(target, side, grip, undefined, from.at.parts);
        if (offset) at = along(at, offset, basis(at, side));
        const now = contact(side, clear(at, grip.room ?? .008), grip, { ...(alike && { start: from }), bars, room }), entry = { ...from.pose, hands: { ...from.pose.hands, [from.name]: { ...data(now), trunk: bars } } };
        figure.setPose(entry);
        solved.push(finish(now, from.name, entry));
      }
    }
    for (const { spec, dent } of solved) spec.dent = [{ parts: dent, share: 1 }];
    return solved;
  }
  // Surfaces that keep their points when the reader reads on.
  const kept = parts => Object.assign(parts.map(part => ({ ...part, points: part.points.slice() })), { closed: parts.closed });

  // Touches in time. Each one: { hand, place, using, start, reach, hold, leave,
  // path, cycles, period }. `pose` is the pose underneath, or a function of time.
  const plan = (...given) => finished(planning(...given));
  // The same in short steps, which leave the figure in any pose.
  const planning = (touches, options) => dents.within(course(touches, options));
  function* course(touches, options = {}) {
    onlyKnown(options, ['pose', 'rounds']);
    const { pose = bare(), rounds } = options;
    const under = typeof pose === 'function' ? pose : () => pose, tracks = [];
    const wanted = [touches].flat();
    if (!wanted.length) throw new RangeError('Expected at least one touch');
    for (const touch of wanted) {
      onlyKnown(touch, [...FIELDS, ...TIMES]);
      readTimes(touch);
    }
    const asked = wanted.map(touch => {
      const { path, start, reach, hold, leave: away, cycles, period, loop, ...what } = touch;
      return { ...read(what), touch, path, loop, time: timing({ path, start, reach, hold, leave: away, cycles, period, loop }) };
    });
    if (asked.some(({ target, path, offset }) => target.hand && (path || offset))) throw new RangeError('A solved hand stays where it is. Leave out `path` and `offset`');
    const other = { l: 'r', r: 'l' }, meets = ({ side, time }, one) => side !== one.side && time.start <= one.time.contact && time.end > one.time.contact;
    const onHand = ({ side, target }) => ['hand_', 'lowerarm_'].some(name => target.bone === name + other[side]);
    // Arms fold when both hands go to the far side. The first one lies below.
    const far = ({ side, target }) => /_[lr]$/.test(target.name) && target.name.at(-1) !== side;
    const folds = (one, two) => meets(one, two) && far(one) && far(two) && !onHand(one) && !onHand(two);
    asked.forEach((one, i) => asked.slice(i + 1).forEach(two => {
      if (!folds(one, two)) return;
      const wait = one.time.start + .3 * two.time.reach - two.time.start;
      if (wait > 0) two.time = timing({ ...two.touch, start: two.time.start + wait });
    }));
    // The hand below stays until the one on it has gone. Folded arms open together.
    const inTime = [...asked].sort((a, b) => a.time.start - b.time.start);
    for (const one of inTime) for (const two of inTime) {
      if (one === two || !meets(one, two) || !(onHand(two) || folds(one, two) && asked.indexOf(two) > asked.indexOf(one))) continue;
      const late = two.time.release - one.time.release;
      if (late > 0) one.time = timing({ ...one.touch, start: one.time.start, hold: one.time.hold + late });
    }
    // Two arms move each other's clothes. Crossed arms also make room for each
    // other. A few sweeps settle both.
    const pairs = asked.flatMap(one => asked.filter(two => one !== two && meets(one, two)).map(two => [one, two]));
    const sweeps = pairs.some(([one, two]) => folds(one, two) || two.target.bone === 'lowerarm_' + one.side) ? 3 : pairs.some(([, two]) => !onHand(two)) && !pairs.some(([, two]) => onHand(two)) ? 2 : 1;
    const played = () => tracks.filter(Boolean).sort((a, b) => a.start - b.start);
    const others = i => t => played().reduce((entry, track) => track === tracks[i] ? entry : track.pose(t, entry), under(t));
    // The hand that lies on this one comes later and finds its place anew.
    const below = i => t => played().reduce((entry, track) => track === tracks[i] || onHand(asked[tracks.indexOf(track)]) ? entry : track.pose(t, entry), under(t));
    for (let sweep = 0; sweep < sweeps; sweep++) for (const [i, one] of asked.entries()) {
      yield;
      const { side, grip, target, time, path, loop } = one, partner = asked.findIndex(two => meets(two, one));
      if (target.bone === 'upperarm_' + other[side] && asked[partner]?.target.bone === 'upperarm_' + side) throw new RangeError('Two hands cannot lie on each other\'s arms. Put the first one on the ribs');
      const onArm = target.bone === 'lowerarm_' + other[side], over = partner >= 0 && (onArm ? ['hand'] : partner < i && folds(one, asked[partner]) && ['forearm', 'hand']);
      // Look at the moment when both have arrived.
      const both = partner < 0 ? time.contact : Math.min(time.release, Math.max(time.contact, asked[partner].time.contact));
      const last = tracks[i]?.solved[0], look = from => solving(one, below(i)(both), { rounds: sweep === 2 && over ? 1 : sweep ? 2 : rounds, over, before: last, from, whole: false });
      let middle = yield* look();
      // A hand that got stuck on its way down goes on from where it lay.
      if (last?.reached && !middle.reached) middle = yield* look(last);
      let keys = [middle.spec];
      if (path && sweep === sweeps - 1) {
        const frame = basis(middle.at, side);
        let from = middle, spot = [0, 0];
        // Where wrist or body stop the hand, the stroke stays that much shorter.
        const go = function* (offset) {
          for (const to of [offset, offset.map((x, k) => (x + spot[k]) / 2)]) {
            const next = yield* contacting(side, along(middle.at, to, frame), grip, { start: from, home: middle, bars: middle.spec.trunk, over: middle.spec.over, room: middle.spec.room });
            if (next.p.distanceTo(next.home.p) > .025 || next.q.angleTo(next.home.q) > .35 || !reaches(next, middle.arm, .005)) continue;
            [from, spot] = [next, to];
            break;
          }
          return from;
        };
        // Cloth between the fingers and glasses go with the hand, a little away
        // from the body. Everything else stays, and the hand slides over it.
        const taken = middle.at.kind === 'air' ? [] : middle.at.held || grip.holds && middle.at.kind === 'cloth' ? heldBy(figure.lod[0], middle.at) : null;
        if (taken) keys = spread(path).map(([x, y]) => {
          const by = v().addScaledVector(frame.across, x).addScaledVector(frame.up, y).addScaledVector(middle.at.normal, (middle.at.held ? .6 : taken.length && .3) * Math.hypot(x, y)), way = by.toArray();
          return { ...middle.spec, position: v(...middle.spec.position).add(by).toArray(), dent: [...middle.dent, ...by.length() ? taken.map(part => ({ ...part, by: way })) : []] };
        });
        else {
          for (const offset of spread([[0, 0], path[0]]).slice(1)) yield* go(offset);
          keys = [];
          for (const offset of spread(path, loop)) {
            const { p, q, values, dent } = yield* go(offset);
            keys.push({ ...middle.spec, position: p.toArray(), quaternion: q.toArray(), digits: Array.from(values), dent });
          }
        }
        // Round again without a step.
        if (loop) keys[keys.length - 1] = keys[0];
      }
      const track = { ...time, name: 'hand_' + side, ...evenly(keys), up: middle.way.toArray(), lift: grip.approach ?? .045, solved: [middle], reached: middle.reached, touch: one.touch };
      track.at = t => time.sample(track, t);
      track.pose = (t, entry) => {
        const spec = track.at(t), before = entry.hands?.[track.name];
        // The next touch of this hand sets out from the one before.
        if (spec?.weight < 1 && before) spec.under = before;
        const met = meetHand(entry, one.nod, side, time.body(t));
        return spec ? { ...met, hands: { ...met.hands, [track.name]: spec } } : met;
      };
      tracks[i] = track;
    }
    // First the hand that carries the other one.
    const order = tracks.map((_, i) => i).sort((a, b) => onHand(asked[a]) - onHand(asked[b]));
    let due = new Set(order);
    for (let sweep = 0; sweep < 2; sweep++) for (const i of order) {
      if (!due.delete(i)) continue;
      const { side } = asked[i], rides = asked.some((two, k) => k !== i && meets(two, asked[i]) && onHand(two)), before = JSON.stringify(tracks[i].detour);
      yield* steer(tracks[i], side, others(i), rides ? limbs : own[side], onHand(asked[i]));
      // A new way for one hand asks the others to look again.
      if (JSON.stringify(tracks[i].detour) !== (before ?? '[null,null]')) for (const k of order) if (k !== i) due.add(k);
    }
    const duration = Math.max(...tracks.map(track => track.end)) + LINGER;
    const playing = played();
    return { duration, tracks, pose: (t, entry = under(t)) => playing.reduce((entry, track) => track.pose(t, entry), entry) };
  }

  // Halfway between hanging and raised, an arm that turns in all its joints at
  // once swings far out in front and across the chest. Bring the hand up closer
  // to the straight line, as an elbow does that bends first, and come to the
  // side of the head from the side. On the way back the elbow drops first and
  // the hand falls close to the body.
  // Between the steps of one that isn't `whole`, nobody else may touch the figure.
  const standBy = (alone, whole) => function* (entry) { return alone ? figure.poseJoints(entry) : whole ? figure.setPose(entry) : yield* poseInSteps(figure, entry); }, standFor = ({ solved: [{ at }] }) => standBy(at.alone);
  function* closer(track, side, under, leaving) {
    if (leaving ? track.end === track.release : track.contact === track.start) return null;
    const s = side === 'l' ? 1 : -1, facing = () => bones.spine_03.getWorldQuaternion(new Quaternion()).multiply(upright('spine_03')).invert();
    const course = [];
    for (let k = 0; k < STEPS + 2; k++) {
      yield;
      const t = track.moment(leaving, k / (STEPS + 1));
      yield* standFor(track)(track.pose(t, under(t)));
      const at = bones['middle_01_' + side].getWorldPosition(v()).sub(bones.spine_03.getWorldPosition(v())).applyQuaternion(facing()).divideScalar(figure.root.scale.x);
      course.push({ across: s * at.x, ahead: at.z, share: track.at(t)?.weight ?? 0 });
    }
    const [from, to] = [course[0], course.at(-1)], most = f => Math.max(0, ...course.map(f)), line = (key, share) => from[key] + share * (to[key] - from[key]);
    const aside = s * v(...track.up).applyQuaternion(bones[track.keys[0].frame].getWorldQuaternion(new Quaternion())).applyQuaternion(facing()).x;
    const out = .8 * most(({ across, share }) => line('across', share) - across - .03) + .1 * Math.max(0, aside), back = .8 * most(({ ahead, share }) => ahead - line('ahead', share) - (leaving ? .15 : .2)) + (leaving ? .03 : 0);
    return Math.max(out, back) > .01 ? course.slice(1, -1).map(({ share }) => [s * out, 0, -back].map(x => x * (4 * share * (1 - share)) ** 1.5)) : null;
  }

  // Whether a hand is within a few millimetres of anything, by every sixth of its points.
  function beside(skin, parts, { p, q }) {
    const at = v();
    for (let i = 0; i < skin.count; i += 6) {
      at.fromArray(skin.posed, 3 * i).applyQuaternion(q).add(p);
      for (const part of parts) if (part.kind !== 'hair' && nearest(part, at.x, at.y, at.z, .006)) return true;
    }
    return false;
  }

  // The surfaces round a hand on its way, seen from the chest. They are read anew once it
  // has left the place they are for or a joint near it has moved. Until something is `close`
  // the clothes may hang as they last did, and then too while no joint has moved much. They
  // follow the bones all the same, so arms and head have more leeway.
  function sameAround(side, skip) {
    const joints = skeleton.bones.filter(({ name }) => !skip.has(name) || name === 'upperarm_' + side), free = joints.map(({ name }) => /^(hand|thumb|index|middle|ring|pinky|eye|tongue)_/.test(name) ? 9 : /arm|head/.test(name) || skip.has(name) ? 4 : 1), known = [];
    let laid = null;
    const like = (a, b, turned, by) => a.every((x, k) => Math.abs(x - b[k]) < (k < 12 ? turned : by));
    return function* (p, entry, close) {
      const into = reader.space('spine_03'), now = joints.map(({ matrixWorld }) => m.multiplyMatrices(into, matrixWorld).elements.slice());
      const suits = cloth => cloth && now.every((a, j) => free[j] > 4 || like(a, cloth[j], .24 * free[j], .036 * free[j])), hangs = !close || suits(laid);
      const alike = known.find(({ centre, seen, cloth }) => (!close || suits(cloth)) && centre.distanceTo(p) < .06 && now.every((a, j) => skip.has(joints[j].name) || Math.hypot(a[12] - p.x, a[13] - p.y, a[14] - p.z) > .45 || like(a, seen[j], .01, .0015)));
      if (alike) return alike.parts;
      if (!hangs) {
        yield* poseInSteps(figure, entry);
        laid = now;
      }
      const parts = kept(yield* reader.reading('spine_03', p, .22, skip));
      known.push({ centre: p.clone(), seen: now, cloth: laid, parts });
      return parts;
    };
  }

  // Find the way round the body, the clothes and the other hand, out and back.
  // Wherever the hand would sink in, push that part of its way outwards.
  function* steer(track, side, under, skip, rider) {
    const n = v(), p = v(), q = new Quaternion(), other = side === 'l' ? 'r' : 'l', stand = standFor(track), { alone } = track.solved[0].at, looks = alone ? [false, true] : [true], around = alone ? sameAround(side, skip) : p => reader.reading('spine_03', p, .16, skip);
    const rest = rider && { has: joint => !own[side].has(joint) };
    if (!track.detour) track.detour = [yield* closer(track, side, under, 0), yield* closer(track, side, under, 1)];
    const way = track.detour;
    for (const [phase, seconds] of [track.contact - track.start, track.end - track.release].entries()) {
      if (!seconds) continue;
      const nodes = Array.from({ length: STEPS }, (_, k) => v(...way[phase]?.[k] ?? [])), seen = new Map();
      // Look at the nodes first, samples 1, 3, 5 and so on, then in between.
      const samples = 2 * STEPS + 1, every = Array.from({ length: samples }, (_, j) => j);
      let check = new Set(every.filter(j => j % 2)), between = false, moved = !!way[phase];
      for (let pass = 0; pass < 7; pass++) {
        if (!check.size) {
          if (between) break;
          between = true;
          check = new Set(every.filter(j => j % 2 === 0));
        }
        const next = new Set();
        way[phase] = moved ? nodes.map(node => node.toArray()) : null;
        for (const j of check) {
          yield;
          const t = track.moment(phase, (j + 1) / (samples + 1));
          const entry = track.pose(t, under(t));
          yield* stand(entry);
          yield;
          const chest = upright('spine_03'), back = chest.clone().invert(), out = v();
          let depth = 0;
          for (const close of looks) {
            depth = 0;
            n.set(0, 0, 0);
            // This hand against everything else, and the hand it rests on
            // against this arm.
            for (const hand of rider ? [side, other] : [side]) {
              const skin = skins[hand], sense = hand === side ? 1 : -1;
              reader.space('spine_03').multiply(bones['hand_' + hand].matrixWorld).decompose(p, q, v());
              const parts = yield* sense > 0 ? around(p, entry, close) : reader.reading('spine_03', p, .16, rest);
              const ahead = p.clone().applyQuaternion(back).setY(0).normalize().applyQuaternion(chest);
              if (sense > 0) out.copy(parts.out = ahead);
              poseSkin(skin, skin.model.measure());
              if (!close) {
                depth += beside(skin, parts, { p, q });
                continue;
              }
              yield* meeting(skin, parts, { p, q }, 0, (part, gap, normal) => {
                depth = Math.max(depth, -gap);
                n.addScaledVector(normal, -sense * gap);
              });
            }
            if (!depth) break;
          }
          // Fingers of two hands face every way. The hands themselves pass side by side.
          if (!rider && depth > .003) {
            const [mine, theirs] = [side, other].map(s => bones['middle_01_' + s].getWorldPosition(v()).applyMatrix4(reader.space('spine_03')));
            if (mine.distanceTo(theirs) < .22) n.normalize().add(mine.sub(theirs).normalize());
          }
          // Give up where a push does not help, such as inside a sleeve's hem.
          if (depth < .003 || !n.lengthSq() || depth > .8 * (seen.get(j) ?? Infinity)) continue;
          seen.set(j, depth);
          n.normalize().addScaledVector(out, .3).normalize().applyQuaternion(back);
          const k = (j - 1) / 2, near = Number.isInteger(k) ? [[k - 1, .5], [k, 1], [k + 1, .5]] : [[Math.floor(k), .8], [Math.ceil(k), .8]];
          for (const [i, share] of near) if (nodes[i]) {
            nodes[i].addScaledVector(n, share * (depth + .01)).clampLength(0, .25);
            for (const around of between ? [2 * i, 2 * i + 1, 2 * i + 2] : [2 * i + 1]) next.add(around);
          }
          moved = true;
        }
        check = next;
      }
      way[phase] = moved ? nodes.map(node => node.toArray()) : null;
    }
  }

  // Measure a posed contact on the meshes as drawn: the hand where the skeleton
  // has it, against everything worn. `known` is the `now` of an earlier look at a
  // place that has stayed as it was.
  function measure(hand, place, out, known) {
    const side = sideOf(hand), skin = skins[side], seen = known ?? resolve(anchor(place, side), side), now = known ? seen : { ...seen, parts: kept(seen.parts) };
    const p = v(), q = new Quaternion();
    now.parts.out = out ?? now.normal;
    reader.space(now.bone).multiply(bones['hand_' + side].matrixWorld).decompose(p, q, v());
    poseSkin(skin, skin.model.measure());
    return { sink: sink(skin, now.parts, { p, q }), clearance: name => clearanceOf(skin, now.parts, { p, q }, name), at: { p, q }, arm: last[side]?.arm, now, skin };
  }

  const touch = { hold, stroke, stroking, plan, planning, resolve, resolving, anchor, measure, joints, bare, skinAt, figure };
  made.set(figure, touch);
  return touch;
}
