// Keep the skin over bending joints round. The skin of a hand has a point
// between any two of the base. When a joint bends, blended weights leave such a
// point on the chord of the bend, and the outline of a knuckle turns into
// corners. This puts them back on the curve that the skin on both sides
// describes, and lets the flesh give way where fingers press on each other or
// on the palm. It goes by the joints alone, whoever turned them, and looks when
// the scene brings its matrices up to date before it is drawn.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { plain as flat } from '../geometry.mjs';
import { measureDrawn, measureHand } from '../shared/hand-contact.mjs';
import { handFlesh } from '../shared/hand-flesh.mjs';
import { bendKnuckle, knuckleStrength, knucklesOf } from './knuckles.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { upload } from '../shared/upload.mjs';

// Metres that a point may stand out over a bend, and lie deeper in a fold.
const out = .0025, into = .0004;
// Metres that a layer moves a point before the light follows its new shape, and
// how far it does.
const some = .0002, more = .0014, most = .85;
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Shorter edges make no corner that shows.
const shortest = .0022;
// Radians that a joint may turn before the skin over it is worked out again.
// That moves no point by more than about a hundredth of a millimetre. A figure
// far away can do with more: set `userData.stillness` of its skin. With Infinity
// the hands rest until it is set back.
const fine = .001;
// Marks a drawn point that the flesh moves itself, not by the two beside it.
const DRAWN = -2;

// Picks the edges of the skin round the joints that are still long enough to
// show as corners when a hand closes.
export function knuckleEdges({ bindMatrix, skeleton: { bones, boneInverses } }) {
  const at = name => new Vector3().setFromMatrixPosition(place(name)), place = name => {
    const k = bones.findIndex(bone => bone.name === name);
    return k < 0 ? new Matrix4() : boneInverses[k].clone().multiply(bindMatrix).invert();
  };
  const joints = ['l', 'r'].flatMap(side => ['index', 'middle', 'ring', 'pinky'].flatMap(name => {
    const [first, second, third] = [1, 2, 3].map(k => at(`${name}_0${k}_${side}`)), pad = new Vector3().setFromMatrixColumn(place(`${name}_01_${side}`), 2).normalize();
    return [{ centre: first, reach: .62 * first.distanceTo(second), pad, side: .25 }, { centre: second, reach: .5 * second.distanceTo(third), pad, side: .5 }];
  }).concat([1, 2].map(k => ({ centre: at(`thumb_0${k}_${side}`), reach: .6 * at(`thumb_0${k}_${side}`).distanceTo(at(`thumb_0${k + 1}_${side}`)) })))).filter(({ reach }) => reach > 0);
  const p = new Vector3(), q = new Vector3(), middle = new Vector3();
  return ({ position }) => (a, b) => {
    p.fromBufferAttribute(position, a);
    q.fromBufferAttribute(position, b);
    const length = p.distanceTo(q);
    if (length < .0026 || length > .02) return false;
    middle.addVectors(p, q).multiplyScalar(.5);
    // The knuckles draw the outline of a fist, and need the finest points.
    return joints.some(({ centre, reach, pad, side }) => middle.distanceTo(centre) < reach && (length > .0036 || pad && p.subVectors(middle, centre).dot(pad) < side * reach));
  };
}

// Returns a generator function that shapes the hands for the joints as they
// stand, in short steps. The scene does so by itself once `awake()`.
export function* roundHands(figure, mesh, awake = () => true) {
  const { geometry } = mesh, { sourceEdges = [], sourceVertexCount = geometry.attributes.position.count, fullPosition } = geometry.userData;
  const whole = fullPosition !== geometry.attributes.position && fullPosition;
  const { position, normal, skinIndex, skinWeight } = geometry.attributes, { skeleton } = figure, joints = flat(skinIndex), parts = flat(skinWeight), size = skinIndex.itemSize;
  // The points as they come, and how far flesh and knuckles have moved each.
  const first = position.array.slice(), plain = whole && whole.array.slice(), drift = new Float32Array(position.count);
  const hands = [];
  for (const side of ['l', 'r']) if (figure.bones['hand_' + side]) {
    hands.push(yield* build(side));
    yield;
  }

  function* build(side) {
    const arm = figure.bones['lowerarm_' + side], below = bone => { while (bone && bone !== arm) bone = bone.parent; return !!bone; };
    const ofHand = new RegExp('^(?:hand|(?:thumb|index|middle|ring|pinky)_\\w+)_' + side + '$'), ownBones = skeleton.bones.map(({ name }) => ofHand.test(name)), away = skeleton.bones.map(bone => !below(bone));
    const slots = new Map(), slot = bone => slots.get(bone) ?? slots.set(bone, slots.size).get(bone);
    const points = new Map(), list = [], edges = [];
    const weigh = i => Array.from({ length: size }, (_, k) => [joints[size * i + k], parts[size * i + k]]).filter(([, w]) => w > 0);
    const held = (i, bones, least = 0) => {
      for (let k = size * i; k < size * i + size; k++) if (parts[k] > least && bones[joints[k]]) return true;
      return false;
    };
    const weights = i => {
      const own = weigh(i).filter(([bone]) => !away[bone]), sum = own.reduce((total, [, w]) => total + w, 0) || 1;
      return own.map(([bone, w]) => [slot(bone), w / sum]);
    };
    function point(i) {
      if (!points.has(i)) {
        points.set(i, list.length);
        list.push({ at: morphed(i), n: new Vector3().fromBufferAttribute(normal, i), weights: weights(i) });
      }
      return points.get(i);
    }
    const take = ([a, b], k) => {
      if (!held(a, ownBones) && !held(b, ownBones) || held(a, away) || held(b, away)) return;
      const one = weigh(a), two = weigh(b), share = new Map(one);
      for (const [bone, w] of two) share.set(bone, (share.get(bone) ?? 0) - w);
      if ([...share.values()].reduce((sum, w) => sum + Math.abs(w), 0) < .1) return;
      const id = sourceVertexCount + k, p = morphed(a), q = morphed(b);
      if (p.distanceTo(q) < shortest) return;
      // Leave alone what was shaped by other hands, such as the folds of a nail.
      const n = new Vector3().fromBufferAttribute(normal, a), next = new Vector3().fromBufferAttribute(normal, b);
      const sag = Math.max(-.001, Math.min(.001, q.clone().sub(p).dot(next.clone().sub(n)) / 8));
      if (p.lerp(q, .5).addScaledVector(n.add(next).normalize(), sag).distanceTo(morphed(id)) > 1.5e-4) return;
      edges.push({ id, a: point(a), b: point(b), weights: weights(id), at: morphed(id), own: new Vector3().fromBufferAttribute(position, id),
        whole: whole && new Vector3().fromBufferAttribute(whole, id) });
    };
    for (let k = 0; k < sourceEdges.length; k++) {
      if (k % 2048 === 2047) yield;
      take(sourceEdges[k], k);
    }
    yield;
    // An edge between two halves of another starts from points already put right.
    const next = Int32Array.from(edges, ({ id }) => 3 * (points.get(id) ?? -1));
    const near = [];
    for (let i = 0; i < position.count; i++) if (held(i, ownBones, .2)) near.push({ id: i, at: morphed(i) });
    const soft = yield* fleshed(side), rounded = new Set(edges.map(edge => edge.id)), layered = new Set([...rounded, ...soft?.ids ?? []]);
    if (soft) soft.rounded = Uint8Array.from(soft.ids, id => +rounded.has(id));
    yield;
    const knuckles = knucklesOf(skeleton, mesh.bindMatrix, side, near), over = [...new Set(knuckles.flatMap(knuckle => knuckle.points.map(({ id }) => id)))];
    const place = new Map(over.map((id, i) => [id, i])), tops = over.map(id => ({ id, weights: weights(id), at: morphed(id), alone: !layered.has(id) }));
    for (const knuckle of knuckles) {
      for (const key of ['bone', 'parent']) knuckle[key] = slot(knuckle[key]);
      for (const point of knuckle.points) point.top = place.get(point.id);
    }
    const all = [...new Set([...layered, ...over])], shade = yield* shading(all, weights);
    yield;
    const bones = [...slots.keys()], count = list.length;
    // Side by side in plain arrays, because every new pose goes through all of them.
    const spread = key => Float64Array.from(edges.flatMap(edge => (edge[key] ? edge[key].toArray() : [])));
    return { arm, palm: figure.bones['hand_' + side], soft, bones, posed: new Float64Array(3 * count), turned: new Float64Array(3 * count),
      points: { at: Float64Array.from(list.flatMap(({ at }) => at.toArray())), n: Float64Array.from(list.flatMap(({ n }) => n.toArray())), ...shares(list) },
      edges: { id: Uint32Array.from(edges, ({ id }) => id), a: Uint32Array.from(edges, ({ a }) => 3 * a), b: Uint32Array.from(edges, ({ b }) => 3 * b), next, at: spread('at'), own: spread('own'), whole: whole && spread('whole'), ...shares(edges) },
      frames: new Float64Array(12 * bones.length).fill(NaN), turning: new Uint8Array(bones.length), stirred: new Uint8Array(count), fresh: new Uint8Array(edges.length), round: new Float64Array(3 * edges.length),
      ranges: ranges(all), shade, knuckles, tops: { list: tops, ...shares(tops) } };
  }

  // Light falls on the skin as the layers leave it, not as the joints alone
  // would turn it. Points on both sides of a seam of the texture count as one.
  function* shading(ids, weights) {
    const own = new Map(), spot = new Map(), points = [], fans = [], faces = [], { index } = geometry;
    const point = i => {
      if (own.has(i)) return own.get(i);
      const key = [position.getX(i), position.getY(i), position.getZ(i)].map(v => Math.round(1e6 * v)).join();
      if (!spot.has(key)) {
        spot.set(key, points.length);
        points.push({ id: i, all: [], at: morphed(i), weights: weights(i) });
        fans.push([]);
      }
      const k = spot.get(key);
      own.set(i, k);
      points[k].all.push({ id: i, n: new Vector3().fromBufferAttribute(normal, i) });
      return k;
    };
    const moving = new Set(ids);
    for (let f = 0; f < index.count; f += 3) {
      if (f % 24576 === 24573) yield;
      const corners = [0, 1, 2].map(k => index.getX(f + k));
      if (!corners.some(i => moving.has(i))) continue;
      const face = corners.map(point);
      for (const k of face) fans[k].push(faces.length);
      faces.push(face);
    }
    yield;
    const room = () => [new Float64Array(3 * points.length), new Uint32Array(points.length)], beside = fans.map((fan, k) => [...new Set(fan.flatMap(f => faces[f]))].filter(j => j !== k));
    return { points, ids: Uint32Array.from(points, ({ id }) => id), weights: shares(points), fans, faces, beside, now: room(), then: room(), posed: new Float64Array(3 * points.length), plain: new Float64Array(3 * points.length), stamp: new Uint32Array(points.length), pass: 0, lit: new Set() };
  }

  // Every drawn point that gives with the flesh: the points of the contact
  // skin, then those between them.
  function* fleshed(side) {
    // Solvers keep the skin of the hand at rest, so take it before it moves.
    yield* measureHand(skeleton, side);
    yield* measureDrawn(skeleton, side);
    const flesh = handFlesh(skeleton, side);
    if (!flesh) return null;
    yield;
    const { ids: own, model } = flesh.skin, slot = new Map(), ids = [], parts = [], from = [], bare = [];
    const add = (id, part) => {
      slot.set(id, ids.length);
      ids.push(id);
      parts.push(part);
      from.push(position.getX(id), position.getY(id), position.getZ(id));
      if (whole) bare.push(whole.getX(id), whole.getY(id), whole.getZ(id));
    };
    for (let i = 0; i < sourceVertexCount; i++) if (own[i] >= 0) add(i, own[i]);
    sourceEdges.forEach(([a, b], k) => {
      const id = sourceVertexCount + k;
      if (slot.has(a) || slot.has(b)) add(id, own[id] >= 0 ? own[id] : [slot.get(a) ?? -1, slot.get(b) ?? -1]);
    });
    const turn = new Matrix3().setFromMatrix4(model.toHand.clone().multiply(mesh.bindMatrix).invert());
    const [one, two] = [0, 1].map(j => Int32Array.from(parts, part => typeof part === 'number' ? j ? DRAWN : part : part[j]));
    return { flesh, ids: Uint32Array.from(ids), one, two, from: Float64Array.from(from), bare: Float64Array.from(bare), turn, given: new Float64Array(3 * ids.length) };
  }

  // Where the shape of the body puts a point before any joint moves.
  function morphed(i) {
    const p = new Vector3().fromBufferAttribute(position, i), { position: targets = [] } = geometry.morphAttributes;
    targets.forEach((target, m) => {
      const w = mesh.morphTargetInfluences?.[m];
      if (w) p.set(p.x + w * target.getX(i), p.y + w * target.getY(i), p.z + w * target.getZ(i));
    });
    return p;
  }

  // The joints that move each point, as places in `frames`, with their shares.
  // Those of point `i` start at `first[i]`.
  function shares(points) {
    const first = new Uint32Array(points.length + 1), all = points.flatMap(({ weights }) => weights);
    points.forEach(({ weights }, i) => { first[i + 1] = first[i] + weights.length; });
    return { first, frame: Uint32Array.from(all, ([bone]) => 12 * bone), share: Float64Array.from(all, ([, w]) => w) };
  }

  const m = new Matrix4(), back = new Matrix4(), local = new Matrix4(), M = new Float64Array(12);
  function blend(frames, { first, frame, share }, i) {
    M.fill(0);
    for (let s = first[i]; s < first[i + 1]; s++) for (let k = 0, f = frame[s], w = share[s]; k < 12; k++) M[k] += w * frames[f + k];
  }

  // Turns a way through the blend of joints in `M` back to the bind pose.
  const way = [0, 0, 0];
  function unbend(x, y, z) {
    const c0 = M[5] * M[10] - M[6] * M[9], c1 = M[6] * M[8] - M[4] * M[10], c2 = M[4] * M[9] - M[5] * M[8], det = M[0] * c0 + M[1] * c1 + M[2] * c2;
    if (Math.abs(det) < .05) return false;
    way[0] = (c0 * x + (M[2] * M[9] - M[1] * M[10]) * y + (M[1] * M[6] - M[2] * M[5]) * z) / det;
    way[1] = (c1 * x + (M[0] * M[10] - M[2] * M[8]) * y + (M[2] * M[4] - M[0] * M[6]) * z) / det;
    way[2] = (c2 * x + (M[1] * M[8] - M[0] * M[9]) * y + (M[0] * M[5] - M[1] * M[4]) * z) / det;
    return true;
  }

  // Whether a joint has turned that moves point `i`.
  const turns = ({ first, frame }, i, turning) => {
    for (let s = first[i]; s < first[i + 1]; s++) if (turning[frame[s] / 12]) return true;
    return false;
  };

  // The way from a joint to the forearm.
  const upTo = (arm, bone, to) => {
    for (; bone !== arm; bone = bone.parent) to.premultiply(local.compose(bone.position, bone.quaternion, bone.scale));
    return to;
  };
  // Puts the points between two others back on the curve of the skin. The loops
  // over all points stand in plain functions, which run faster than a generator.
  function curveEdges(hand) {
    const { edges, points, posed, turned, frames, turning, stirred, round, fresh } = hand, { a, b, next, at: rest } = edges, { at, n } = points;
    for (let i = 0, o = 0; o < at.length; i++, o += 3) {
      stirred[i] = +turns(points, i, turning);
      if (!stirred[i]) continue;
      blend(frames, points, i);
      let l = 0;
      for (let row = 0; row < 3; row++) {
        const r = 4 * row, turn = M[r] * n[o] + M[r + 1] * n[o + 1] + M[r + 2] * n[o + 2];
        posed[o + row] = M[r] * at[o] + M[r + 1] * at[o + 1] + M[r + 2] * at[o + 2] + M[r + 3];
        turned[o + row] = turn;
        l += turn * turn;
      }
      l = Math.sqrt(l) || 1;
      for (let row = 0; row < 3; row++) turned[o + row] /= l;
    }
    for (let e = 0, o = 0; e < a.length; e++, o += 3) {
      const i = a[e], j = b[e];
      fresh[e] = 0;
      if (!stirred[i / 3] && !stirred[j / 3] && !turns(edges, e, turning)) continue;
      fresh[e] = 1;
      const nx = turned[i] + turned[j], ny = turned[i + 1] + turned[j + 1], nz = turned[i + 2] + turned[j + 2];
      let sag = (posed[j] - posed[i]) * (turned[j] - turned[i]) + (posed[j + 1] - posed[i + 1]) * (turned[j + 1] - turned[i + 1]) + (posed[j + 2] - posed[i + 2]) * (turned[j + 2] - turned[i + 2]);
      sag = Math.max(-into, Math.min(out, sag / 8)) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      const x = .5 * (posed[i] + posed[j]) + sag * nx, y = .5 * (posed[i + 1] + posed[j + 1]) + sag * ny, z = .5 * (posed[i + 2] + posed[j + 2]) + sag * nz, to = next[e];
      if (to >= 0) {
        posed[to] = x;
        posed[to + 1] = y;
        posed[to + 2] = z;
        stirred[to / 3] = 1;
      }
      // Back through the point's own blend of joints.
      blend(frames, edges, e);
      const open = unbend(x - M[3], y - M[7], z - M[11]), wx = way[0] - rest[o], wy = way[1] - rest[o + 1], wz = way[2] - rest[o + 2];
      // At rest a point stays where it was made, to the last digit.
      const moved = open && Math.abs(wx) + Math.abs(wy) + Math.abs(wz) >= 1e-6;
      round[o] = moved ? wx : 0;
      round[o + 1] = moved ? wy : 0;
      round[o + 2] = moved ? wz : 0;
    }
  }

  // Writes the points of all edges, or of those that `curveEdges` moved.
  function write({ edges: { id, own, whole: bare }, round, fresh }, { array }, all) {
    const body = bare && whole.array;
    for (let e = 0, o = 0; e < id.length; e++, o += 3) {
      if (!all && !fresh[e]) continue;
      const to = 3 * id[e], x = round[o], y = round[o + 1], z = round[o + 2];
      array[to] = own[o] + x;
      array[to + 1] = own[o + 1] + y;
      array[to + 2] = own[o + 2] + z;
      // The body without its clothes keeps the same hand.
      if (!bare) continue;
      body[to] = bare[o] + x;
      body[to + 1] = bare[o + 1] + y;
      body[to + 2] = bare[o + 2] + z;
    }
  }

  function* updating(hand, drawn) {
    const { arm, palm, bones, frames, turning } = hand;
    // From the bind pose to the space of the palm. A wrist that turns doesn't
    // change the fingers, so only what bends is worked out again.
    const still = mesh.userData.stillness ?? fine;
    let bent = false;
    back.copy(upTo(arm, palm, back.identity())).invert();
    bones.forEach((index, b) => {
      const e = upTo(arm, skeleton.bones[index], m.copy(skeleton.boneInverses[index])).premultiply(back).elements, o = 12 * b;
      turning[b] = 0;
      for (let k = 0; k < 12 && !turning[b]; k++) if (!(Math.abs(frames[o + k] - e[4 * (k % 4) + (k >> 2)]) < still)) turning[b] = 1;
      if (!turning[b]) return;
      bent = true;
      for (let k = 0; k < 12; k++) frames[o + k] = e[4 * (k % 4) + (k >> 2)];
    });
    const giving = hand.soft && (yield* hand.soft.flesh.updating(.5 * still));
    if (!bent && !giving && hand.drawn === drawn) return;
    // An open hand that nothing presses has round edges and nothing else, so
    // only those that bent need to be written.
    const layered = !!hand.soft?.flesh.pressing() || hand.knuckles.some(knuckle => knuckleStrength(knuckle, frames, knuckle.bone, knuckle.parent) > 0);
    const all = layered || hand.layered || hand.drawn !== drawn;
    hand.layered = layered;
    hand.drawn = drawn;
    if (bent) curveEdges(hand);
    if (all || bent) write(hand, drawn, all);
    if (all) {
      if (hand.soft) give(hand.soft, giving, drawn);
      curve(hand, drawn);
    }
    upload(drawn, hand.ranges);
    yield;
    if (all) light(hand, drawn);
  }

  // Lays the skin of bent knuckles on the bone below.
  function curve({ knuckles, tops, frames }, { array }) {
    const { list } = tops;
    const set = (id, x, y, z) => {
      array[3 * id] = x;
      array[3 * id + 1] = y;
      array[3 * id + 2] = z;
    };
    for (const { id, alone } of list) if (alone) {
      set(id, first[3 * id], first[3 * id + 1], first[3 * id + 2]);
      drift[id] = 0;
    }
    for (const knuckle of knuckles) bendKnuckle(knuckle, frames, knuckle.bone, knuckle.parent, ({ id, top }, to, share) => {
      const { at } = list[top], o = 3 * id;
      blend(frames, tops, top);
      const x = at.x + array[o] - first[o], y = at.y + array[o + 1] - first[o + 1], z = at.z + array[o + 2] - first[o + 2];
      if (!unbend(share * (to.x - M[0] * x - M[1] * y - M[2] * z - M[3]), share * (to.y - M[4] * x - M[5] * y - M[6] * z - M[7]), share * (to.z - M[8] * x - M[9] * y - M[10] * z - M[11]))) return;
      set(id, array[o] + way[0], array[o + 1] + way[1], array[o + 2] + way[2]);
      drift[id] += Math.abs(way[0]) + Math.abs(way[1]) + Math.abs(way[2]);
    });
    if (whole) for (const { id } of list) for (let k = 3 * id; k < 3 * id + 3; k++) whole.array[k] = plain[k] + array[k] - first[k];
  }

  // Turns the normals of the points that flesh or a knuckle moved, by as much as
  // the triangles round them have turned. Where the skin has gone far, the
  // normals of the bent joints say little and the triangles count alone.
  function light({ shade, frames, ranges }, { array }) {
    const { normal: lights } = mesh.geometry.attributes, { points, ids, weights, fans, faces, posed, plain: still, stamp, lit } = shade, pass = ++shade.pass, before = [...lit];
    if (lights.count !== position.count) return;
    const pose = k => {
      if (stamp[k] === pass) return 3 * k;
      stamp[k] = pass;
      const { id, at } = points[k], o = 3 * id, x = at.x + array[o] - first[o], y = at.y + array[o + 1] - first[o + 1], z = at.z + array[o + 2] - first[o + 2];
      blend(frames, weights, k);
      for (let row = 0; row < 3; row++) {
        posed[3 * k + row] = M[4 * row] * x + M[4 * row + 1] * y + M[4 * row + 2] * z + M[4 * row + 3];
        still[3 * k + row] = M[4 * row] * at.x + M[4 * row + 1] * at.y + M[4 * row + 2] * at.z + M[4 * row + 3];
      }
      return 3 * k;
    };
    // The way the skin faces at a point, by the triangles round it, and by those
    // of the points beside it: skin bends evenly where its triangles don't.
    const plainly = (k, from, facings, seen) => {
      if (seen[k] === pass) return 3 * k;
      seen[k] = pass;
      let x = 0, y = 0, z = 0;
      for (const f of fans[k]) {
        const a = pose(faces[f][0]), b = pose(faces[f][1]), c = pose(faces[f][2]);
        const ux = from[b] - from[a], uy = from[b + 1] - from[a + 1], uz = from[b + 2] - from[a + 2], vx = from[c] - from[a], vy = from[c + 1] - from[a + 1], vz = from[c + 2] - from[a + 2];
        x += uy * vz - uz * vy;
        y += uz * vx - ux * vz;
        z += ux * vy - uy * vx;
      }
      const l = Math.sqrt(x * x + y * y + z * z) || 1;
      facings[3 * k] = x / l;
      facings[3 * k + 1] = y / l;
      facings[3 * k + 2] = z / l;
      return 3 * k;
    };
    const facing = (k, from, to) => {
      const [facings, seen] = from === posed ? shade.now : shade.then, o = plainly(k, from, facings, seen), list = shade.beside[k];
      let x = 2 * facings[o], y = 2 * facings[o + 1], z = 2 * facings[o + 2];
      for (const j of list) {
        const p = plainly(j, from, facings, seen);
        x += facings[p];
        y += facings[p + 1];
        z += facings[p + 2];
      }
      blend(frames, weights, k);
      if (!unbend(x, y, z)) return false;
      to.fromArray(way);
      return to.lengthSq() > 0 && !!to.normalize();
    };
    lit.clear();
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k];
      if (drift[id] <= some) continue;
      const { all } = points[k], share = most * smooth(some, more, drift[id]);
      if (!facing(k, posed, d) || !facing(k, still, was)) continue;
      const far = smooth(more, 4 * more, drift[id]);
      lit.add(k);
      for (const { id: i, n } of all) {
        const x = n.x + share * (d.x - was.x + far * (was.x - n.x)), y = n.y + share * (d.y - was.y + far * (was.y - n.y)), z = n.z + share * (d.z - was.z + far * (was.z - n.z)), l = Math.sqrt(x * x + y * y + z * z) || 1;
        lights.setXYZ(i, x / l, y / l, z / l);
      }
    }
    for (const k of before) if (!lit.has(k)) for (const { id, n } of points[k].all) lights.setXYZ(id, n.x, n.y, n.z);
    if (lit.size || before.length) upload(lights, ranges);
  }

  // Adds the way of the flesh to the round skin.
  const d = new Vector3(), was = new Vector3();
  function give({ ids, one, two, from, bare, turn: { elements: e }, given, rounded }, latest, { array }) {
    if (latest) for (let k = 0, o = 0; k < one.length; k++, o += 3) {
      const a = 3 * one[k], b = 3 * two[k];
      if (two[k] === DRAWN) {
        const x = latest[a], y = latest[a + 1], z = latest[a + 2];
        for (let j = 0; j < 3; j++) given[o + j] = e[j] * x + e[3 + j] * y + e[6 + j] * z;
      } else for (let j = 0; j < 3; j++) given[o + j] = .5 * ((a < 0 ? 0 : given[a + j]) + (b < 0 ? 0 : given[b + j]));
    }
    const body = whole && whole.array;
    for (let k = 0, o = 0; k < ids.length; k++, o += 3) {
      const id = ids[k], to = 3 * id;
      drift[id] = Math.abs(given[o]) + Math.abs(given[o + 1]) + Math.abs(given[o + 2]);
      for (let j = 0; j < 3; j++) {
        const by = given[o + j];
        array[to + j] = (rounded[k] ? array[to + j] : from[o + j]) + by;
        if (whole) body[to + j] = (rounded[k] ? body[to + j] : bare[o + j]) + by;
      }
    }
  }
  geometry.userData.rounded = new Set(hands.flatMap(({ edges }) => [...edges.id]));
  const { updateMatrixWorld } = mesh;
  function* follow() {
    // Dents and other layers draw the same points through a geometry of their own.
    const drawn = mesh.geometry.attributes.position;
    if (drawn.count === position.count) for (const hand of hands) yield* updating(hand, drawn);
  }
  mesh.updateMatrixWorld = function (force) {
    updateMatrixWorld.call(this, force);
    if (awake()) finish(follow());
  };
  return follow;
}

// The array ranges that hold the given points, joined across small gaps.
function ranges(ids) {
  const list = [];
  for (const id of ids.toSorted((a, b) => a - b)) {
    const last = list.at(-1);
    if (last && id - last[1] < 64) last[1] = id;
    else list.push([id, id]);
  }
  return list.map(([from, to]) => [3 * from, 3 * (to - from + 1)]);
}
