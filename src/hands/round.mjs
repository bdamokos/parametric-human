// Keep the skin over bending joints round. The skin of a hand has a point
// between any two of the base. When a joint bends, blended weights leave such a
// point on the chord of the bend, and the outline of a knuckle turns into
// corners. This puts them back on the curve that the skin on both sides
// describes, and lets the flesh give way where fingers press on each other or
// on the palm. It goes by the joints alone, whoever turned them, and looks when
// the scene brings its matrices up to date before it is drawn.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { handFlesh } from '../shared/hand-flesh.mjs';
import { upload } from '../shared/upload.mjs';

// Metres that a point may stand out over a bend, and lie deeper in a fold.
const out = .0025, into = .0004;
// Shorter edges make no corner that shows.
const shortest = .0022;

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
    const bones = [...slots.keys()], count = list.length, soft = fleshed(side), rounded = new Set(edges.map(edge => edge.id));
    if (soft) soft.rounded = rounded;
    return { arm, soft, bones, edges, list, posed: new Float64Array(3 * count), turned: new Float64Array(3 * count),
      frames: new Float64Array(12 * bones.length), before: new Float64Array(12 * bones.length).fill(NaN),
      ranges: ranges([...rounded, ...soft?.ids ?? []]) };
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
    for (const { id, a, b, weights, at, own, whole: bare } of edges) {
      const i = 3 * a, j = 3 * b;
      let sag = 0, nx = turned[i] + turned[j], ny = turned[i + 1] + turned[j + 1], nz = turned[i + 2] + turned[j + 2];
      for (let k = 0; k < 3; k++) sag += (posed[j + k] - posed[i + k]) * (turned[j + k] - turned[i + k]);
      sag = Math.max(-into, Math.min(out, sag / 8)) / (Math.hypot(nx, ny, nz) || 1);
      const x = .5 * (posed[i] + posed[j]) + sag * nx, y = .5 * (posed[i + 1] + posed[j + 1]) + sag * ny, z = .5 * (posed[i + 2] + posed[j + 2]) + sag * nz;
      // Back through the point's own blend of joints.
      blend(frames, weights);
      const px = x - M[3], py = y - M[7], pz = z - M[11];
      const c0 = M[5] * M[10] - M[6] * M[9], c1 = M[6] * M[8] - M[4] * M[10], c2 = M[4] * M[9] - M[5] * M[8], det = M[0] * c0 + M[1] * c1 + M[2] * c2;
      if (Math.abs(det) < .05) {
        own.toArray(array, 3 * id);
        continue;
      }
      array[3 * id] = own.x - at.x + (c0 * px + (M[2] * M[9] - M[1] * M[10]) * py + (M[1] * M[6] - M[2] * M[5]) * pz) / det;
      array[3 * id + 1] = own.y - at.y + (c1 * px + (M[0] * M[10] - M[2] * M[8]) * py + (M[2] * M[4] - M[0] * M[6]) * pz) / det;
      array[3 * id + 2] = own.z - at.z + (c2 * px + (M[1] * M[8] - M[0] * M[9]) * py + (M[0] * M[5] - M[1] * M[4]) * pz) / det;
      // The body without its clothes keeps the same hand.
      if (bare) whole.setXYZ(id, bare.x + array[3 * id] - own.x, bare.y + array[3 * id + 1] - own.y, bare.z + array[3 * id + 2] - own.z);
    }
    if (hand.soft) give(hand.soft, giving, drawn);
    upload(drawn, hand.ranges);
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
