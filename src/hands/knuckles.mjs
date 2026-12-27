// The knuckles of a closed hand. The skin at the back of a bent finger runs
// round the head of the bone behind it. Blended joints cut across that curve,
// so this lays the skin on it, by the angle between the two bones alone.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { plain } from '../geometry.mjs';

const { atan2, exp, max, min, sin, PI } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Metres that the head of the bone lifts the tight skin of a full bend.
const lift = .0012;

// Metres that a knuckle stands up in an open hand, and that the skin lies lower
// between two of them.
const dome = .0018, dip = .0014;

// Gives the back of the resting hand its row of knuckles. The base has a smooth
// one, and a knuckle shows in every hand that is not full.
export function* raiseKnuckles(mesh, amount = 1) {
  const { geometry, skeleton, bindMatrix } = mesh, { position } = geometry.attributes;
  const points = fittedPositions(mesh), ways = new Map(), at = i => new Vector3().fromArray(points, 3 * i), p = new Vector3();
  for (const side of ['l', 'r']) {
    const near = [], palm = skeleton.bones.findIndex(({ name }) => name === 'hand_' + side);
    if (palm < 0) continue;
    const middle = new Vector3().setFromMatrixPosition(skeleton.boneInverses[palm].clone().multiply(bindMatrix).invert());
    for (let i = 0; i < position.count; i++) if (at(i).distanceToSquared(middle) < .03) near.push({ id: i, at: at(i) });
    for (const { centre, x, along, pad, half } of knucklesOf(skeleton, bindMatrix, side, near)) for (const { id, at } of near) {
      p.subVectors(at, centre);
      const out = p.dot(x) / half, y = p.dot(along), back = smooth(.15, .6, -p.dot(pad) / half);
      if (!back || Math.abs(out) > 2 || Math.abs(y) > .03) continue;
      const by = amount * back * (dome * exp(-((out / .55) ** 2) - (y / .0085) ** 2) - .5 * dip * exp(-(((Math.abs(out) - 1) / .4) ** 2) - ((y - .002) / .012) ** 2));
      if (Math.abs(by) > 1e-6) ways.set(id, (ways.get(id) ?? new Vector3()).addScaledVector(pad, -by));
    }
    yield;
  }
  yield* moveSkin(mesh, ways, points);
}

// Moves points of the skin by `ways`, from their number to a vector in metres,
// and lets the light turn with them. `known` tells solvers to leave the change out.
export function* moveSkin({ geometry }, ways, points, known = true) {
  const { index, userData, attributes: { position, normal } } = geometry, full = userData.fullPosition;
  const faces = [], corners = plain(index), moved = new Uint8Array(position.count);
  for (const i of ways.keys()) moved[i] = 1;
  for (let k = 0; k < corners.length; k += 3) if (moved[corners[k]] || moved[corners[k + 1]] || moved[corners[k + 2]]) faces.push([corners[k], corners[k + 1], corners[k + 2]]);
  yield;
  // The light turns with the triangles.
  const facing = () => {
    const sums = new Map(), place = i => [0, 1, 2].map(k => Math.round(1e6 * points[3 * i + k])).join(), corner = [new Vector3(), new Vector3(), new Vector3()];
    for (const i of ways.keys()) sums.set(place(i), new Vector3());
    for (const f of faces) {
      f.forEach((i, j) => corner[j].fromBufferAttribute(position, i));
      const face = corner[1].sub(corner[0]).cross(corner[2].sub(corner[0]));
      for (const i of f) sums.get(place(i))?.add(face);
    }
    return i => sums.get(place(i)).clone().normalize();
  };
  const before = facing();
  yield;
  const n = new Vector3(), reshaped = known && (userData.reshaped ??= new Map());
  for (const [i, way] of ways) {
    for (const attribute of full && full !== position ? [position, full] : [position]) attribute.setXYZ(i, attribute.getX(i) + way.x, attribute.getY(i) + way.y, attribute.getZ(i) + way.z);
    if (!reshaped) continue;
    const [x = 0, y = 0, z = 0] = reshaped.get(i) ?? [];
    reshaped.set(i, [x + way.x, y + way.y, z + way.z]);
  }
  yield;
  const after = facing();
  yield;
  for (const i of ways.keys()) {
    n.fromBufferAttribute(normal, i).add(after(i)).sub(before(i)).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  position.needsUpdate = normal.needsUpdate = true;
}

// `points` are the drawn points of one hand as { id, at }, in the bind pose.
// Returns the knuckles with the points round each, or none for a hand without
// four fingers.
export function knucklesOf({ bones, boneInverses }, bindMatrix, side, points) {
  const find = name => bones.findIndex(bone => bone.name === name + '_' + side), place = k => boneInverses[k].clone().multiply(bindMatrix).invert();
  const fingers = ['index', 'middle', 'ring', 'pinky'], hinges = fingers.map(name => [find(name + '_01'), find(name + '_02')]);
  if (hinges.flat().some(k => k < 0)) return [];
  const heads = hinges.map(([k]) => new Vector3().setFromMatrixPosition(place(k))), p = new Vector3();
  return hinges.map(([k, next], f) => {
    const m = place(k), centre = heads[f], x = new Vector3(), along = new Vector3(), pad = new Vector3();
    m.extractBasis(x, along, pad);
    for (const axis of [x, along, pad]) axis.normalize();
    const half = .5 * min(...[f - 1, f + 1].filter(o => heads[o]).map(o => heads[o].distanceTo(centre)));
    const reach = .58 * new Vector3().setFromMatrixPosition(place(next)).distanceTo(centre), own = [];
    for (const { id, at } of points) {
      p.subVectors(at, centre);
      const out = p.dot(x), y = p.dot(along), back = -p.dot(pad);
      const share = (1 - smooth(.25, 1.75, Math.abs(out) / half)) * (1 - smooth(.45, 1, Math.abs(y) / reach)) * smooth(.05, .5, back / half);
      if (share > .002) own.push({ id, out, y, back, share, crown: exp(-((out / (.55 * half)) ** 2)) });
    }
    return { bone: k, parent: bones.indexOf(bones[k].parent), centre, x, along, pad, half, reach, points: own };
  });
}

const from = new Quaternion(), to = new Quaternion(), between = new Quaternion(), turned = new Vector3(), centre = new Vector3(), at = new Vector3();
const m = new Matrix4();
const read = (frames, slot, q) => {
  const f = 12 * slot;
  m.set(frames[f], frames[f + 1], frames[f + 2], 0, frames[f + 4], frames[f + 5], frames[f + 6], 0, frames[f + 8], frames[f + 9], frames[f + 10], 0, 0, 0, 0, 1);
  return q.setFromRotationMatrix(m);
};

// How much of its curve a knuckle shows: none in an open or a hanging hand.
export function knuckleStrength(knuckle, frames, bone, parent) {
  const { along, pad } = knuckle;
  read(frames, parent, from);
  read(frames, bone, to);
  turned.copy(along).applyQuaternion(to).applyQuaternion(between.copy(from).invert());
  knuckle.bend = atan2(turned.dot(pad), turned.dot(along));
  return smooth(.6, 1.25, knuckle.bend);
}

// Visits every point of a bent knuckle with its place on the curve and how far
// it follows it. `frames` holds the way of each bone from the bind pose.
export function bendKnuckle(knuckle, frames, bone, parent, visit) {
  const strength = knuckleStrength(knuckle, frames, bone, parent), { along, pad, x, reach, bend } = knuckle;
  if (!strength) return;
  const f = 12 * bone, c = knuckle.centre;
  centre.set(...[0, 4, 8].map(r => frames[f + r] * c.x + frames[f + r + 1] * c.y + frames[f + r + 2] * c.z + frames[f + r + 3]));
  for (const point of knuckle.points) {
    // The part of the skin that lies on the curve is as long as the curve.
    const size = Math.abs(point.y), arc = min(.5 * point.back * bend, .45 * reach), t = max(0, min(1, .5 + .5 * point.y / arc));
    const straight = size <= arc ? 0 : Math.sign(point.y) * reach * (size - arc) / (reach - arc);
    between.copy(from).slerp(to, t);
    const back = point.back + lift * strength * point.crown * sin(PI * t);
    at.copy(along).multiplyScalar(straight).addScaledVector(pad, -back).addScaledVector(x, point.out).applyQuaternion(between).add(centre);
    visit(point, at, strength * point.share);
  }
}
