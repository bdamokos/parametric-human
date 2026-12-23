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
// Radians that a joint may turn before the skin over it is worked out again.
// That moves no point by more than a few hundredths of a millimetre.
const still = .003;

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
    const weights = i => weigh(i).map(([bone, w]) => [slot(bone), w]);
    function point(i) {
      if (!points.has(i)) {
        points.set(i, list.length);
        list.push({ at: morphed(i), n: new Vector3().fromBufferAttribute(normal, i), weights: weights(i) });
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
      edges.push({ id, a: point(a), b: point(b), weights: weights(id), at: morphed(id), own: new Vector3().fromBufferAttribute(position, id),
        whole: whole && new Vector3().fromBufferAttribute(whole, id) });
    });
    const bones = [...slots.keys()], count = list.length, soft = fleshed(side), rounded = new Set(edges.map(edge => edge.id));
    if (soft) soft.rounded = rounded;
    // Side by side in plain arrays, because every new pose goes through all of them.
    const flat = key => Float64Array.from(edges.flatMap(edge => (edge[key] ? edge[key].toArray() : [])));
    return { arm, palm: figure.bones['hand_' + side], soft, bones, posed: new Float64Array(3 * count), turned: new Float64Array(3 * count),
      points: { at: Float64Array.from(list.flatMap(({ at }) => at.toArray())), n: Float64Array.from(list.flatMap(({ n }) => n.toArray())), ...shares(list) },
      edges: { id: Uint32Array.from(edges, ({ id }) => id), a: Uint32Array.from(edges, ({ a }) => 3 * a), b: Uint32Array.from(edges, ({ b }) => 3 * b), at: flat('at'), own: flat('own'), whole: whole && flat('whole'), ...shares(edges) },
      frames: new Float64Array(12 * bones.length).fill(NaN), turning: new Uint8Array(bones.length), stirred: new Uint8Array(count), round: new Float64Array(3 * edges.length),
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
  function update(hand, drawn) {
    const { arm, palm, bones, edges, points, posed, turned, frames, turning, stirred, round } = hand;
    // From the bind pose to the space of the palm. A wrist that turns doesn't
    // change the fingers, so only what bends is worked out again.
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
    const giving = hand.soft?.flesh.update();
    if (!bent && !giving && hand.drawn === drawn) return;
    hand.drawn = drawn;
    if (bent) for (let i = 0, o = 0, { at, n } = points; o < at.length; i++, o += 3) {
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
    const { array } = drawn, { id, a, b, at, own, whole: bare } = edges;
    if (bent) for (let e = 0, o = 0; e < id.length; e++, o += 3) {
      const i = a[e], j = b[e];
      if (!stirred[i / 3] && !stirred[j / 3] && !turns(edges, e, turning)) continue;
      let sag = 0, nx = turned[i] + turned[j], ny = turned[i + 1] + turned[j + 1], nz = turned[i + 2] + turned[j + 2];
      for (let k = 0; k < 3; k++) sag += (posed[j + k] - posed[i + k]) * (turned[j + k] - turned[i + k]);
      sag = Math.max(-into, Math.min(out, sag / 8)) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      const x = .5 * (posed[i] + posed[j]) + sag * nx, y = .5 * (posed[i + 1] + posed[j + 1]) + sag * ny, z = .5 * (posed[i + 2] + posed[j + 2]) + sag * nz;
      // Back through the point's own blend of joints.
      blend(frames, edges, e);
      const px = x - M[3], py = y - M[7], pz = z - M[11];
      const c0 = M[5] * M[10] - M[6] * M[9], c1 = M[6] * M[8] - M[4] * M[10], c2 = M[4] * M[9] - M[5] * M[8], det = M[0] * c0 + M[1] * c1 + M[2] * c2;
      if (Math.abs(det) < .05) {
        round.fill(0, o, o + 3);
        continue;
      }
      round[o] = (c0 * px + (M[2] * M[9] - M[1] * M[10]) * py + (M[1] * M[6] - M[2] * M[5]) * pz) / det - at[o];
      round[o + 1] = (c1 * px + (M[0] * M[10] - M[2] * M[8]) * py + (M[2] * M[4] - M[0] * M[6]) * pz) / det - at[o + 1];
      round[o + 2] = (c2 * px + (M[1] * M[8] - M[0] * M[9]) * py + (M[0] * M[5] - M[1] * M[4]) * pz) / det - at[o + 2];
    }
    for (let e = 0, o = 0; e < id.length; e++, o += 3) for (let k = 0, to = 3 * id[e]; k < 3; k++) {
      array[to + k] = own[o + k] + round[o + k];
      // The body without its clothes keeps the same hand.
      if (bare) whole.array[to + k] = bare[o + k] + round[o + k];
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
  geometry.userData.rounded = new Set(hands.flatMap(({ edges }) => [...edges.id]));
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
