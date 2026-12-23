// Keep the skin over bending joints round. The skin of a hand has a point
// between any two of the base. When a joint bends, blended weights leave such a
// point on the chord of the bend, and the outline of a knuckle turns into
// corners. This puts them back on the curve that the skin on both sides
// describes, and lets the flesh give way where fingers press on each other or
// on the palm. It goes by the joints alone, whoever turned them, and looks when
// the scene brings its matrices up to date before it is drawn.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { handFlesh } from '../shared/hand-flesh.mjs';
import { bendKnuckle, knucklesOf } from './knuckles.mjs';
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

// Picks the edges of the skin over the knuckles that are still long enough to
// show as corners when a hand closes.
export function knuckleEdges({ bindMatrix, skeleton: { bones, boneInverses } }) {
  const at = name => new Vector3().setFromMatrixPosition(place(name)), place = name => {
    const k = bones.findIndex(bone => bone.name === name);
    return k < 0 ? new Matrix4() : boneInverses[k].clone().multiply(bindMatrix).invert();
  };
  const joints = ['l', 'r'].flatMap(side => ['index', 'middle', 'ring', 'pinky'].flatMap(name => {
    const [first, second, third] = [1, 2, 3].map(k => at(`${name}_0${k}_${side}`)), pad = new Vector3().setFromMatrixColumn(place(`${name}_01_${side}`), 2).normalize();
    return [{ centre: first, reach: .5 * first.distanceTo(second), pad, side: .25 }, { centre: second, reach: .5 * second.distanceTo(third), pad, side: .5 }];
  })).filter(({ reach }) => reach > 0);
  const p = new Vector3(), q = new Vector3(), middle = new Vector3();
  return ({ position }) => (a, b) => {
    p.fromBufferAttribute(position, a);
    q.fromBufferAttribute(position, b);
    const length = p.distanceTo(q);
    if (length < .0026 || length > .02) return false;
    middle.addVectors(p, q).multiplyScalar(.5);
    return joints.some(({ centre, reach, pad, side }) => middle.distanceTo(centre) < reach && p.subVectors(middle, centre).dot(pad) < side * reach);
  };
}

export function roundHands(figure, mesh) {
  const { geometry } = mesh, { sourceEdges = [], sourceVertexCount = geometry.attributes.position.count, fullPosition } = geometry.userData;
  const whole = fullPosition !== geometry.attributes.position && fullPosition;
  const { position, normal, skinIndex, skinWeight } = geometry.attributes, { skeleton } = figure;
  const hands = ['l', 'r'].filter(side => figure.bones['hand_' + side]).map(side => build(side));

  function build(side) {
    const arm = figure.bones['lowerarm_' + side], below = bone => { while (bone && bone !== arm) bone = bone.parent; return !!bone; };
    const ownBones = new Set(skeleton.bones.flatMap(({ name }, i) => new RegExp('^(?:hand|(?:thumb|index|middle|ring|pinky)_\\w+)_' + side + '$').test(name) ? [i] : []));
    const slots = new Map(), slot = bone => slots.get(bone) ?? slots.set(bone, slots.size).get(bone);
    const points = new Map(), list = [], edges = [];
    const weigh = i => Array.from({ length: skinIndex.itemSize }, (_, k) => [skinIndex.getComponent(i, k), skinWeight.getComponent(i, k)]).filter(([, w]) => w > 0);
    function point(i) {
      if (!points.has(i)) {
        points.set(i, list.length);
        list.push({ at: morphed(i), n: new Vector3().fromBufferAttribute(normal, i), weights: weigh(i).map(([bone, w]) => [slot(bone), w]) });
      }
      return points.get(i);
    }
    sourceEdges.forEach(([a, b], k) => {
      const one = weigh(a), two = weigh(b);
      if (![...one, ...two].some(([bone]) => ownBones.has(bone)) || ![...one, ...two].every(([bone]) => below(skeleton.bones[bone]))) return;
      const share = new Map(one);
      for (const [bone, w] of two) share.set(bone, (share.get(bone) ?? 0) - w);
      if ([...share.values()].reduce((sum, w) => sum + Math.abs(w), 0) < .1) return;
      const id = sourceVertexCount + k, p = morphed(a), q = morphed(b);
      if (p.distanceTo(q) < shortest) return;
      // Leave alone what was shaped by other hands, such as the folds of a nail.
      const n = new Vector3().fromBufferAttribute(normal, a), away = new Vector3().fromBufferAttribute(normal, b);
      const sag = Math.max(-.001, Math.min(.001, q.clone().sub(p).dot(away.clone().sub(n)) / 8));
      if (p.lerp(q, .5).addScaledVector(n.add(away).normalize(), sag).distanceTo(morphed(id)) > 1.5e-4) return;
      edges.push({ id, a: point(a), b: point(b), weights: weigh(id).map(([bone, w]) => [slot(bone), w]), at: morphed(id), own: new Vector3().fromBufferAttribute(position, id),
        whole: whole && new Vector3().fromBufferAttribute(whole, id) });
    });
    // An edge between two halves of another starts from points already put right.
    for (const edge of edges) edge.next = points.get(edge.id) ?? -1;
    const near = [];
    for (let i = 0; i < position.count; i++) if (weigh(i).some(([bone, w]) => w > .2 && ownBones.has(bone))) near.push({ id: i, at: morphed(i) });
    const soft = fleshed(side), rounded = new Set(edges.map(edge => edge.id)), layered = new Set([...rounded, ...soft?.ids ?? []]);
    const knuckles = knucklesOf(skeleton, mesh.bindMatrix, side, near), bent = new Map();
    for (const knuckle of knuckles) {
      for (const key of ['bone', 'parent']) knuckle[key] = slot(knuckle[key]);
      for (const { id } of knuckle.points) if (!bent.has(id)) bent.set(id, { weights: weigh(id).map(([bone, w]) => [slot(bone), w]), at: morphed(id), own: new Vector3().fromBufferAttribute(position, id),
        whole: whole && new Vector3().fromBufferAttribute(whole, id), alone: !layered.has(id) });
    }
    if (soft) soft.rounded = rounded;
    const all = [...new Set([...layered, ...bent.keys()])], shade = shading(all, i => {
      const own = weigh(i).filter(([bone]) => below(skeleton.bones[bone])), sum = own.reduce((total, [, w]) => total + w, 0) || 1;
      return own.map(([bone, w]) => [slot(bone), w / sum]);
    });
    const bones = [...slots.keys()], count = list.length;
    return { arm, soft, bones, knuckles, bent, edges, list, posed: new Float64Array(3 * count), turned: new Float64Array(3 * count),
      frames: new Float64Array(12 * bones.length), before: new Float64Array(12 * bones.length).fill(NaN),
      ranges: ranges(all), shade };
  }

  // Light falls on the skin as the layers leave it, not as the joints alone
  // would turn it. Points on both sides of a seam of the texture count as one.
  function shading(ids, weigh) {
    const own = new Map(), spot = new Map(), points = [], fans = [], faces = [], { index } = geometry;
    const point = i => {
      if (own.has(i)) return own.get(i);
      const key = [position.getX(i), position.getY(i), position.getZ(i)].map(v => Math.round(1e6 * v)).join();
      if (!spot.has(key)) {
        spot.set(key, points.length);
        points.push({ id: i, all: [], at: morphed(i), own: new Vector3().fromBufferAttribute(position, i), weights: weigh(i) });
        fans.push([]);
      }
      const k = spot.get(key);
      own.set(i, k);
      points[k].all.push({ id: i, n: new Vector3().fromBufferAttribute(normal, i) });
      return k;
    };
    const moving = new Set(ids);
    for (let f = 0; f < index.count; f += 3) {
      const corners = [0, 1, 2].map(k => index.getX(f + k));
      if (!corners.some(i => moving.has(i))) continue;
      const face = corners.map(point);
      for (const k of face) fans[k].push(faces.length);
      faces.push(face);
    }
    return { points, fans, faces, posed: new Float64Array(3 * points.length), stamp: new Uint32Array(points.length), pass: 0, lit: new Set() };
  }

  // Every drawn point that gives with the flesh: the points of the contact
  // skin, then those between them.
  function fleshed(side) {
    const flesh = handFlesh(skeleton, side);
    if (!flesh) return null;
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
    return { flesh, ids, parts, from, bare, turn, given: new Float64Array(3 * ids.length) };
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

  const m = new Matrix4(), local = new Matrix4(), M = new Float64Array(12);
  function blend(frames, weights) {
    M.fill(0);
    for (const [bone, w] of weights) for (let k = 0; k < 12; k++) M[k] += w * frames[12 * bone + k];
    return M;
  }

  // Turns a way in the space of the forearm back through that blend.
  const way = [0, 0, 0];
  function back(x, y, z) {
    const c0 = M[5] * M[10] - M[6] * M[9], c1 = M[6] * M[8] - M[4] * M[10], c2 = M[4] * M[9] - M[5] * M[8], det = M[0] * c0 + M[1] * c1 + M[2] * c2;
    if (Math.abs(det) < .05) return false;
    way[0] = (c0 * x + (M[2] * M[9] - M[1] * M[10]) * y + (M[1] * M[6] - M[2] * M[5]) * z) / det;
    way[1] = (c1 * x + (M[0] * M[10] - M[2] * M[8]) * y + (M[2] * M[4] - M[0] * M[6]) * z) / det;
    way[2] = (c2 * x + (M[1] * M[8] - M[0] * M[9]) * y + (M[0] * M[5] - M[1] * M[4]) * z) / det;
    return true;
  }

  function update(hand, drawn) {
    const { arm, bones, edges, list, posed, turned, frames, before } = hand;
    // From the bind pose to the space of the forearm.
    bones.forEach((index, b) => {
      m.copy(skeleton.boneInverses[index]);
      for (let bone = skeleton.bones[index]; bone !== arm; bone = bone.parent) m.premultiply(local.compose(bone.position, bone.quaternion, bone.scale));
      const e = m.elements;
      for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) frames[12 * b + 4 * row + column] = e[4 * column + row];
    });
    const giving = hand.soft?.flesh.update();
    let moved = hand.drawn !== drawn || !!giving;
    hand.drawn = drawn;
    for (let k = 0; k < frames.length && !moved; k++) moved = !(Math.abs(frames[k] - before[k]) < 1e-5);
    if (!moved) return;
    before.set(frames);
    for (let i = 0; i < list.length; i++) {
      const { at, n, weights } = list[i];
      blend(frames, weights);
      let l = 0;
      for (let row = 0; row < 3; row++) {
        const r = 4 * row, turn = M[r] * n.x + M[r + 1] * n.y + M[r + 2] * n.z;
        posed[3 * i + row] = M[r] * at.x + M[r + 1] * at.y + M[r + 2] * at.z + M[r + 3];
        turned[3 * i + row] = turn;
        l += turn * turn;
      }
      l = Math.sqrt(l) || 1;
      for (let row = 0; row < 3; row++) turned[3 * i + row] /= l;
    }
    const { array } = drawn;
    for (const { id, a, b, next, weights, at, own, whole: bare } of edges) {
      const i = 3 * a, j = 3 * b;
      let sag = 0, nx = turned[i] + turned[j], ny = turned[i + 1] + turned[j + 1], nz = turned[i + 2] + turned[j + 2];
      for (let k = 0; k < 3; k++) sag += (posed[j + k] - posed[i + k]) * (turned[j + k] - turned[i + k]);
      sag = Math.max(-into, Math.min(out, sag / 8)) / (Math.hypot(nx, ny, nz) || 1);
      const x = .5 * (posed[i] + posed[j]) + sag * nx, y = .5 * (posed[i + 1] + posed[j + 1]) + sag * ny, z = .5 * (posed[i + 2] + posed[j + 2]) + sag * nz;
      if (next >= 0) {
        posed[3 * next] = x;
        posed[3 * next + 1] = y;
        posed[3 * next + 2] = z;
      }
      // Back through the point's own blend of joints.
      blend(frames, weights);
      const px = x - M[3], py = y - M[7], pz = z - M[11];
      if (!back(x - M[3], y - M[7], z - M[11])) {
        own.toArray(array, 3 * id);
        continue;
      }
      array[3 * id] = own.x - at.x + way[0];
      array[3 * id + 1] = own.y - at.y + way[1];
      array[3 * id + 2] = own.z - at.z + way[2];
      // The body without its clothes keeps the same hand.
      if (bare) whole.setXYZ(id, bare.x + array[3 * id] - own.x, bare.y + array[3 * id + 1] - own.y, bare.z + array[3 * id + 2] - own.z);
    }
    if (hand.soft) give(hand.soft, giving, drawn);
    curve(hand, drawn);
    upload(drawn, hand.ranges);
    light(hand, drawn);
  }
  // Turns the normals of the points that a layer moved.
  function light({ shade, frames, ranges }, { array }) {
    const { normal: lights } = mesh.geometry.attributes, { points, fans, faces, posed, stamp, lit } = shade, pass = ++shade.pass, before = [...lit];
    if (lights.count !== position.count) return;
    const pose = k => {
      if (stamp[k] === pass) return 3 * k;
      stamp[k] = pass;
      const { id, at, own, weights } = points[k], x = at.x + array[3 * id] - own.x, y = at.y + array[3 * id + 1] - own.y, z = at.z + array[3 * id + 2] - own.z;
      blend(frames, weights);
      for (let row = 0; row < 3; row++) posed[3 * k + row] = M[4 * row] * x + M[4 * row + 1] * y + M[4 * row + 2] * z + M[4 * row + 3];
      return 3 * k;
    };
    lit.clear();
    points.forEach(({ id, own, all, weights }, k) => {
      const share = most * smooth(some, more, Math.hypot(array[3 * id] - own.x, array[3 * id + 1] - own.y, array[3 * id + 2] - own.z));
      if (!share) return;
      let x = 0, y = 0, z = 0;
      for (const f of fans[k]) {
        const [a, b, c] = faces[f].map(pose);
        const ux = posed[b] - posed[a], uy = posed[b + 1] - posed[a + 1], uz = posed[b + 2] - posed[a + 2], vx = posed[c] - posed[a], vy = posed[c + 1] - posed[a + 1], vz = posed[c + 2] - posed[a + 2];
        x += uy * vz - uz * vy;
        y += uz * vx - ux * vz;
        z += ux * vy - uy * vx;
      }
      blend(frames, weights);
      d.set(M[0] * x + M[4] * y + M[8] * z, M[1] * x + M[5] * y + M[9] * z, M[2] * x + M[6] * y + M[10] * z);
      if (!(d.lengthSq() > 0)) return;
      d.normalize();
      lit.add(k);
      for (const { id: i, n } of all) {
        const turned = n.clone().lerp(d, share).normalize();
        lights.setXYZ(i, turned.x, turned.y, turned.z);
      }
    });
    for (const k of before) if (!lit.has(k)) for (const { id, n } of points[k].all) lights.setXYZ(id, n.x, n.y, n.z);
    if (lit.size || before.length) upload(lights, ranges);
  }
  // Lays the skin of bent knuckles on the bone below.
  function curve({ knuckles, bent, frames }, { array }) {
    const set = (id, { own, whole: bare }, x, y, z) => {
      array[3 * id] = x;
      array[3 * id + 1] = y;
      array[3 * id + 2] = z;
      if (bare) whole.setXYZ(id, bare.x + x - own.x, bare.y + y - own.y, bare.z + z - own.z);
    };
    for (const [id, point] of bent) if (point.alone) set(id, point, point.own.x, point.own.y, point.own.z);
    for (const knuckle of knuckles) bendKnuckle(knuckle, frames, knuckle.bone, knuckle.parent, (id, to, share) => {
      const point = bent.get(id), { at, own } = point;
      blend(frames, point.weights);
      const x = at.x + array[3 * id] - own.x, y = at.y + array[3 * id + 1] - own.y, z = at.z + array[3 * id + 2] - own.z;
      const px = share * (to.x - M[0] * x - M[1] * y - M[2] * z - M[3]), py = share * (to.y - M[4] * x - M[5] * y - M[6] * z - M[7]), pz = share * (to.z - M[8] * x - M[9] * y - M[10] * z - M[11]);
      if (!back(px, py, pz)) return;
      set(id, point, array[3 * id] + way[0], array[3 * id + 1] + way[1], array[3 * id + 2] + way[2]);
    });
  }
  // Adds the way of the flesh to the round skin.
  const d = new Vector3();
  function give({ ids, parts, from, bare, turn, given, rounded }, latest, { array }) {
    if (latest) parts.forEach((part, k) => {
      if (typeof part === 'number') d.fromArray(latest, 3 * part).applyMatrix3(turn).toArray(given, 3 * k);
      else for (let j = 0; j < 3; j++) given[3 * k + j] = .5 * ((part[0] < 0 ? 0 : given[3 * part[0] + j]) + (part[1] < 0 ? 0 : given[3 * part[1] + j]));
    });
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k], x = given[3 * k], y = given[3 * k + 1], z = given[3 * k + 2];
      if (rounded.has(id)) {
        array[3 * id] += x;
        array[3 * id + 1] += y;
        array[3 * id + 2] += z;
        if (whole) whole.setXYZ(id, whole.getX(id) + x, whole.getY(id) + y, whole.getZ(id) + z);
      } else {
        array[3 * id] = from[3 * k] + x;
        array[3 * id + 1] = from[3 * k + 1] + y;
        array[3 * id + 2] = from[3 * k + 2] + z;
        if (whole) whole.setXYZ(id, bare[3 * k] + x, bare[3 * k + 1] + y, bare[3 * k + 2] + z);
      }
    }
  }
  geometry.userData.rounded = new Set(hands.flatMap(({ edges }) => edges.map(edge => edge.id)));
  const { updateMatrixWorld } = mesh;
  mesh.updateMatrixWorld = function (force) {
    updateMatrixWorld.call(this, force);
    // Dents and other layers draw the same points through a geometry of their own.
    const drawn = mesh.geometry.attributes.position;
    if (drawn.count === position.count) for (const hand of hands) update(hand, drawn);
  };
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
