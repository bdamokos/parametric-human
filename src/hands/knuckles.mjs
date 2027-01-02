// The knuckles of a closed hand. The skin at the back of a bent finger runs
// round the head of the bone behind it. Blended joints cut across that curve,
// so this lays the skin on it, by the angle between the two bones alone.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { placeKey, plain } from '../geometry.mjs';
import { moveSkin } from './move-skin.mjs';

export { moveSkin };

const { atan2, cos, exp, max, min, sin, tan, PI } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Metres that the head of the bone lifts the tight skin of a full bend.
const lift = .0012;

// Metres that a knuckle stands up in an open hand, and that the skin lies lower
// between two of them.
const dome = .0018, dip = .0008;
// The tightest curve that skin takes round a knuckle, in half widths of the knuckle.
const tightest = 1.25;

// Gives the back of the resting hand its row of knuckles. The base has a smooth
// one, and a knuckle shows in every hand that is not full.
export function* raiseKnuckles(mesh, amount = 1) {
  const { geometry, skeleton, bindMatrix } = mesh, { position } = geometry.attributes;
  const points = fittedPositions(mesh), ways = new Map(), light = new Map(), at = i => p.fromArray(points, 3 * i), p = new Vector3();
  for (const side of ['l', 'r']) {
    const near = [], palm = skeleton.bones.findIndex(({ name }) => name === 'hand_' + side);
    if (palm < 0) continue;
    const middle = new Vector3().setFromMatrixPosition(skeleton.boneInverses[palm].clone().multiply(bindMatrix).invert());
    for (let i = 0; i < position.count; i++) if (at(i).distanceToSquared(middle) < .03) near.push({ id: i, at: p.clone() });
    for (const { centre, x, along, pad, half } of knucklesOf(skeleton, bindMatrix, side, [])) for (const { id, at } of near) {
      p.subVectors(at, centre);
      const out = p.dot(x) / half, y = p.dot(along), back = smooth(.15, .6, -p.dot(pad) / half);
      if (!back || Math.abs(out) > 2 || Math.abs(y) > .03) continue;
      const by = amount * back * (dome * exp(-((out / .55) ** 2) - (y / .0085) ** 2) - .5 * dip * exp(-(((Math.abs(out) - 1) / .4) ** 2) - ((y - .002) / .012) ** 2));
      if (Math.abs(by) > 1e-6) ways.set(id, (ways.get(id) ?? new Vector3()).addScaledVector(pad, -by));
      const lit = back * (1 - smooth(1, 2, Math.abs(out))) * (1 - smooth(.02, .03, Math.abs(y)));
      if (lit) light.set(id, max(light.get(id) ?? 0, lit));
    }
    yield;
  }
  yield* moveSkin(mesh, ways, points);
  yield* calmLight(geometry, light, points);
}

// Finer skin than the base still has the light of the base, which breaks along
// its long edges. Lets the light of the points in `shares` go towards that of
// the points beside them, each by its share.
function* calmLight({ index, attributes: { normal } }, shares, points) {
  const corners = plain(index), slots = new Map(), known = new Map(), spots = [];
  // Points in one place are one.
  const spot = i => {
    if (!known.has(i)) {
      const key = placeKey(points, i);
      if (!slots.has(key)) spots.push(slots.set(key, { ids: [], share: 0, beside: new Set(), light: new Vector3(), next: new Vector3() }).get(key));
      const own = slots.get(key);
      own.ids.push(i);
      own.share = max(own.share, shares.get(i) ?? 0);
      own.light.add(at.fromBufferAttribute(normal, i));
      known.set(i, own);
    }
    return known.get(i);
  };
  for (let k = 0; k < corners.length; k += 3) {
    if (!shares.has(corners[k]) && !shares.has(corners[k + 1]) && !shares.has(corners[k + 2])) continue;
    const face = [spot(corners[k]), spot(corners[k + 1]), spot(corners[k + 2])];
    for (const a of face) for (const b of face) if (a !== b) a.beside.add(b);
  }
  yield;
  for (const { light } of spots) light.normalize();
  const calmed = spots.filter(({ share }) => share);
  for (let round = 0; round < 8; round++) {
    for (const { beside, next } of calmed) {
      next.set(0, 0, 0);
      for (const { light } of beside) next.add(light);
    }
    for (const { beside, light, next, share } of calmed) light.lerp(next.divideScalar(beside.size), .5 * share).normalize();
  }
  yield;
  for (const { ids, light } of calmed) for (const i of ids) normal.setXYZ(i, light.x, light.y, light.z);
  normal.needsUpdate = true;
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
    const others = [f - 1, f + 1].filter(o => heads[o]).map(o => heads[o].clone().sub(centre)), beside = others.map(to => to.dot(x)), half = .5 * min(...others.map(to => to.length()));
    // The back of the hand gives way to the finger from further off than the
    // finger does to the hand.
    const length = new Vector3().setFromMatrixPosition(place(next)).distanceTo(centre), front = .58 * length, rear = .85 * length, own = [], around = [];
    for (const { id, at } of points) {
      p.subVectors(at, centre);
      const out = p.dot(x), y = p.dot(along), back = -p.dot(pad);
      const share = (1 - smooth(.25, 1.75, Math.abs(out) / half)) * (y > 0 ? 1 - smooth(.45, 1, y / front) : 1 - smooth(.75, 1, -y / rear)) * smooth(.05, .5, back / half);
      if (share > .002) own.push({ id, out, y, back, share, crown: exp(-((out / (.55 * half)) ** 2)) });
      // The sides fold with it, and take the light of the fold. Deep between two
      // fingers the skin crumples, and keeps the light that the joints give it.
      const web = beside.some(o => o * out > 0) ? .8 * smooth(.2, .8, Math.abs(out) / half) : 0;
      const lit = (1 - smooth(1.3, 1.9, Math.abs(out) / half)) * (1 - smooth(.6, 1, y > 0 ? y / (.85 * length) : -y / (.6 * length))) * smooth(web - 1.4, web - .6, back / half);
      if (lit > .002) around.push({ id, share: lit });
    }
    return { name: fingers[f], bone: k, parent: bones.indexOf(bones[k].parent), centre, x, along, pad, half, front, rear, points: own, around };
  });
}

const from = new Quaternion(), to = new Quaternion(), between = new Quaternion(), turned = new Vector3(), centre = new Vector3(), at = new Vector3(), place = new Vector3(), middle = new Vector3();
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
  // A hand at rest curls up to 41 degrees and needs none of this.
  return smooth(.75, 1.25, knuckle.bend);
}

// Visits every point of a bent knuckle with its place on the curve and how far
// it follows it, its place before the finger bent, and how far it still belongs
// to the hand behind. `frames` holds the way of each bone from the bind pose.
export function bendKnuckle(knuckle, frames, bone, parent, visit) {
  const strength = knuckleStrength(knuckle, frames, bone, parent), { along, pad, x, half, front, rear, bend } = knuckle;
  if (!strength) return;
  const f = 12 * bone, c = knuckle.centre;
  centre.set(...[0, 4, 8].map(r => frames[f + r] * c.x + frames[f + r + 1] * c.y + frames[f + r + 2] * c.z + frames[f + r + 3]));
  middle.copy(pad).applyQuaternion(between.copy(from).slerp(to, .5));
  for (const point of knuckle.points) {
    // The part of the skin that lies on the curve is as long as the curve. Low on
    // the side of a knuckle the skin is close to the hinge and would turn a sharp
    // corner, so there it takes a wider curve further in.
    const wide = max(point.back, tightest * half), inner = wide - point.back, early = inner * tan(.5 * bend);
    const size = Math.abs(point.y), reach = point.y > 0 ? front : rear, arc = min(.5 * wide * bend, .45 * front), t = max(0, min(1, .5 + .5 * point.y / arc)), curved = size <= arc;
    const straight = curved ? 0 : Math.sign(point.y) * (early + (reach - early) * (size - arc) / (reach - arc));
    between.copy(from).slerp(to, t);
    at.copy(along).multiplyScalar(straight).addScaledVector(pad, -point.back - lift * strength * point.crown * sin(PI * t)).addScaledVector(x, point.out);
    place.addVectors(at, c);
    if (curved) at.addScaledVector(pad, -inner);
    at.applyQuaternion(between).add(centre);
    if (curved) at.addScaledVector(middle, inner / cos(.5 * bend));
    visit(point, at, strength * point.share, place, 1 - smooth(-.7 * front, .7 * front, point.y));
  }
}
