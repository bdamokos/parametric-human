// Keep the skin over bending joints round. The skin of a hand has a point
// between any two of the base. When a joint bends, blended weights leave such a
// point on the chord of the bend, and the outline of a knuckle turns into
// corners. This puts them back on the curve that the skin on both sides
// describes. It goes by the joints alone, whoever turned them, and looks when
// the scene brings its matrices up to date before it is drawn.
import { Matrix4, Vector3 } from 'three';
import { plain } from '../geometry.mjs';
import { upload } from '../shared/upload.mjs';

// Metres that a point may stand out over a bend, and lie deeper in a fold.
const out = .0025, into = .0004;
// Shorter edges make no corner that shows.
const shortest = .0022;

export function* roundHands(figure, mesh) {
  const { geometry } = mesh, { sourceEdges, sourceVertexCount, fullPosition: whole } = geometry.userData;
  if (!sourceEdges) return;
  const { position, normal, skinIndex, skinWeight } = geometry.attributes, { skeleton } = figure, joints = plain(skinIndex), shares = plain(skinWeight), size = skinIndex.itemSize;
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
    const weigh = i => Array.from({ length: size }, (_, k) => [joints[size * i + k], shares[size * i + k]]).filter(([, w]) => w > 0);
    const held = (i, bones) => {
      for (let k = size * i; k < size * i + size; k++) if (shares[k] > 0 && bones[joints[k]]) return true;
      return false;
    };
    function point(i) {
      if (!points.has(i)) {
        points.set(i, list.length);
        list.push({ at: morphed(i), n: new Vector3().fromBufferAttribute(normal, i), weights: weigh(i).map(([bone, w]) => [slot(bone), w]) });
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
      edges.push({ id, a: point(a), b: point(b), weights: weigh(id).map(([bone, w]) => [slot(bone), w]), at: morphed(id), own: new Vector3().fromBufferAttribute(position, id),
        whole: whole && new Vector3().fromBufferAttribute(whole, id) });
    };
    for (let k = 0; k < sourceEdges.length; k++) {
      if (k % 2048 === 2047) yield;
      take(sourceEdges[k], k);
    }
    yield;
    const bones = [...slots.keys()], count = list.length;
    return { arm, bones, edges, list, posed: new Float64Array(3 * count), turned: new Float64Array(3 * count),
      frames: new Float64Array(12 * bones.length), before: new Float64Array(12 * bones.length).fill(NaN),
      ranges: ranges(edges.map(edge => edge.id)) };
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
    let moved = hand.drawn !== drawn;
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
      if (Math.abs(det) < .05) continue;
      array[3 * id] = own.x - at.x + (c0 * px + (M[2] * M[9] - M[1] * M[10]) * py + (M[1] * M[6] - M[2] * M[5]) * pz) / det;
      array[3 * id + 1] = own.y - at.y + (c1 * px + (M[0] * M[10] - M[2] * M[8]) * py + (M[2] * M[4] - M[0] * M[6]) * pz) / det;
      array[3 * id + 2] = own.z - at.z + (c2 * px + (M[1] * M[8] - M[0] * M[9]) * py + (M[0] * M[5] - M[1] * M[4]) * pz) / det;
      // The body without its clothes keeps the same hand.
      if (bare) whole.setXYZ(id, bare.x + array[3 * id] - own.x, bare.y + array[3 * id + 1] - own.y, bare.z + array[3 * id + 2] - own.z);
    }
    upload(drawn, hand.ranges);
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
