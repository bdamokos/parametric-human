// What the pram, the arms and the carrier share: points on the clothes of a
// figure, the frame of its chest, joint angles from directions, and a baby put
// down against somebody without going into them. Metres and world space.
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { finite } from '../math.mjs';
import { unposed } from '../shared/own-geometry.mjs';

export const V = (x, y, z) => new Vector3(x, y, z);
export const at = bone => V().setFromMatrixPosition(bone.matrixWorld);
export const deg = MathUtils.DEG2RAD;
export const letter = { left: 'l', right: 'r' };
const matrix = new Matrix4();

export const kindOf = name => /^(thumb|index|middle|ring|pinky)_/.exec(name)?.[1] ?? (/^hand_/.test(name) ? 'hand' : /^(clavicle|scapula|upperarm|lowerarm)/.test(name) ? 'arm'
  : /^(neck|head|jaw|eye|tongue)/.test(name) ? 'head' : /^(thigh|calf|foot|ball)/.test(name) ? 'leg' : 'trunk');

export function checkFigure(figure, baby) {
  if (!figure?.skeleton?.bones || !figure.root || !figure.bones?.spine_03) throw new TypeError(baby ? 'Expected a figure from `assembleBaby`' : 'Expected a figure from `assembleHuman`');
  if ((figure.meta?.kind === 'baby') !== baby) throw new TypeError(baby ? 'Expected a baby from `assembleBaby`' : 'Expected an adult, not a baby');
}

// Points on the surface of a figure, one in every cube of `size` metres of the
// body as it was bound. `keep(kind, side, material)` says which. With `ways`
// each of them knows its way out of the surface too.
export function cloudOf({ skeleton }, size, keep, ways = false) {
  const { bones, boneInverses } = skeleton, points = [], taken = new Set(), kinds = bones.map(b => kindOf(b.name)), p = V();
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (mesh.skeleton !== skeleton || !/^(Human_skin|Garment_)/.test(mesh.material.name)) continue;
    const { index, attributes: { position, normal, skinIndex, skinWeight } } = mesh.geometry, used = index && new Set(index.array);
    for (let i = 0; i < position.count; i++) {
      if (used && !used.has(i)) continue;
      const links = [];
      let most = 0, main = 0;
      for (let j = 0; j < 4; j++) {
        const bone = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
        if (w > 0) links.push([bone, w]);
        if (w > most) [most, main] = [w, bone];
      }
      const kind = kinds[main], { name } = bones[main];
      if (!most || !keep(kind, name.at(-1), mesh.material.name)) continue;
      unposed(mesh, i, p).applyMatrix4(mesh.bindMatrix);
      const cube = kind + name.at(-1) + p.toArray().map(x => Math.floor(x / size)).join();
      // A hem has cloth with its other side out right behind it, so both count.
      const out = ways && V().fromBufferAttribute(normal, i).transformDirection(mesh.bindMatrix), place = ways ? cube + out.toArray().map(x => x > 0) : cube;
      if (taken.has(place)) continue;
      taken.add(place);
      points.push({ kind, side: name.at(-1), links: links.map(([bone, w]) => ({ bone: bones[bone], w, rest: p.clone().applyMatrix4(boneInverses[bone]), ...ways && { way: out.clone().transformDirection(boneInverses[bone]) } })) });
    }
  }
  return points;
}

// Where such points are now.
const part = V();
export function posed(points) {
  return points.map(({ links }) => {
    const p = V(0, 0, 0);
    for (const { bone, w, rest } of links) p.addScaledVector(part.copy(rest).applyMatrix4(bone.matrixWorld), w);
    return p;
  });
}

// The distance of a point from a surface that is given as a list of places
// { p, way }, about `size` apart, with the way out at each. Further away than
// `reach` the rough distance `far(p)` is near enough. Nothing is inside an
// `open` sheet but what lies right behind it.
export function near(list, far, size = .007, open = false, reach = .024) {
  const cells = new Map(), d = V(), key = (x, y, z) => (x * 73856093 ^ y * 19349663 ^ z * 83492791) >>> 0, cell = x => Math.floor(x / reach);
  for (const q of list) {
    const k = key(cell(q.p.x), cell(q.p.y), cell(q.p.z));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(q);
  }
  return p => {
    const x = cell(p.x), y = cell(p.y), z = cell(p.z);
    let least = reach * reach, found = null;
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const q of cells.get(key(x + i, y + j, z + k)) ?? []) {
      const r = q.p.distanceToSquared(p);
      if (r < least) [least, found] = [r, q];
    }
    if (!found) { const rough = far(p); return rough < -reach ? rough : Math.max(reach, rough); }
    const high = d.subVectors(p, found.p).dot(found.way);
    // Beside the nearest place the surface goes on, so its height counts there.
    return least - high * high < size * size ? high : (open ? 1 : Math.sign(high)) * Math.sqrt(least);
  };
}

// The distance from the clothes and the skin of a figure as it is posed now.
// The outline of a body rounds off folds, cuffs and the gap between two legs in
// a blanket, and hands feel all of those.
export const feel = (figure, far, size = .007, reach = .024) => near(surfaceOf(figure, size, () => true), far, size, false, reach);

// Places on the clothes and the skin of a figure now: { p, way, kind, links },
// with the way out at each.
export function surfaceOf(figure, size, keep) {
  const cloud = cloudOf(figure, size, keep, true);
  return posed(cloud).map((p, i) => {
    const way = V(0, 0, 0), { kind, links } = cloud[i];
    for (const { bone, w, way: rest } of links) way.addScaledVector(part.copy(rest).transformDirection(bone.matrixWorld), w);
    return { p, way: way.normalize(), kind, links };
  });
}

// The frame that the chest carries: x to the left, y up and z ahead of it. A
// `seat` elsewhere names the `bone` that carries it, and how many degrees to the
// left of the front its z axis points.
export function chestFrame({ skeleton, bones }, { bone: name = 'spine_03', turn = 0 } = {}) {
  const bone = bones[name];
  matrix.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[skeleton.bones.indexOf(bone)]);
  const quaternion = new Quaternion(), scale = V();
  matrix.decompose(V(), quaternion, scale);
  if (turn) quaternion.multiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), turn * deg));
  return { position: at(bone), quaternion: quaternion.normalize(), scale: scale.x };
}
export const into = ({ position, quaternion }, p) => p.clone().sub(position).applyQuaternion(quaternion.clone().invert());
export const outOf = ({ position, quaternion }, p) => p.clone().applyQuaternion(quaternion).add(position);

// Controls of a hip and a knee, or of a shoulder and an elbow, that point the
// limb along `upper` and bend its lower part towards `lower`. Both are
// directions of the left side: x outwards, y up and z ahead.
export function limb(upper, lower, knee) {
  const y = V(...upper).normalize().negate(), way = V(...lower).normalize(), flex = way.angleTo(y.clone().negate());
  const z = way.addScaledVector(y, -way.dot(y)).normalize();
  // A knee bends its shin backwards, an elbow the forearm ahead.
  if (knee) z.negate();
  const turn = new Euler().setFromRotationMatrix(new Matrix4().makeBasis(V().crossVectors(y, z), y, z), 'ZXY');
  return [{ raise: -turn.x / deg, abduct: turn.z / deg, twist: turn.y / deg }, { flex: flex / deg }];
}

// The loose fist of a baby whose hands rest.
const digit = flex => ({ mcp: flex, pip: 1.25 * flex, dip: .6 * flex, spread: 0 });
export const looseFists = Object.fromEntries(['left', 'right'].map((side, i) => [side, { thumb: { abduct: 4, flex: 12, roll: 18, mcp: 16, ip: 22 }, index: digit(38 + 4 * i), middle: digit(46 + 3 * i), ring: digit(50), pinky: digit(52 - 3 * i) }]));

// Arms that a blanket holds along the body, with the hands well inside it.
export const tucked = { shoulder: { raise: 4, abduct: -7 }, elbow: { flex: 12 } };

// Joints of both sides from those of one. `vary` changes the angles of a side.
export function bothSides(joints, vary = () => 1) {
  return Object.fromEntries(['l', 'r'].flatMap(s => Object.entries(joints).map(([name, controls]) =>
    [name + '_' + s, Object.fromEntries(Object.entries(controls).map(([k, value]) => [k, value * vary(s, name, k)]))])));
}

// Slow noise from -1 to 1 that never repeats, the same at the same time.
export function drift(t, seed, channel, rate = .11) {
  const phase = k => { const x = Math.sin((channel + 1) * 91.7 + k * 47.3 + seed * 17.9) * 43758.5453; return 2 * Math.PI * (x - Math.floor(x)); };
  return (Math.sin(2 * Math.PI * rate * t + phase(0)) + .6 * Math.sin(2 * Math.PI * rate * 1.93 * t + phase(1)) + .35 * Math.sin(2 * Math.PI * rate * 3.71 * t + phase(2))) / 1.95;
}

// From -1 to 1. Babies breathe about 34 times a minute, and 28 asleep.
export const infantBreath = (t, seed, asleep) => {
  const p = (t * (asleep ? 28 : 34) / 60 + .37 * seed) % 1, u = (p + 1) % 1;
  return u < .42 ? -Math.cos(Math.PI * u / .42) : Math.cos(Math.PI * (u - .42) / .58);
};

// Adds degrees to the joints of a pose.
export function nudge(joints, more) {
  const out = { ...joints };
  for (const [name, controls] of Object.entries(more)) {
    out[name] = { ...out[name] };
    for (const [k, value] of Object.entries(controls)) out[name][k] = (out[name][k] ?? 0) + value;
  }
  return out;
}

// Puts a posed figure down with its pelvis at `position`, turned by `quaternion`.
export function putDown(figure, entry, position, quaternion) {
  const { root, bones: { pelvis } } = figure;
  figure.setPose(entry);
  root.position.sub(at(pelvis)).applyQuaternion(quaternion).add(position);
  root.quaternion.premultiply(quaternion);
  root.updateMatrixWorld(true);
}

// The pose of a figure with every joint, to go back to after a look ahead.
export function keepPose({ root, skeleton }) {
  const kept = [root, ...skeleton.bones].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
  return () => {
    for (const [o, p, q, s] of kept) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); }
    root.updateMatrixWorld(true);
  };
}

// How far points can come in from `far` along -`out` until one of them is
// `margin` from the body: [distance along `out`, index of the point].
export function snug(body, read, points, out, margin, far = .6) {
  const p = V(), n = V();
  let s = far, first = 0;
  for (let pass = 0; pass < 60; pass++) {
    let least = Infinity;
    for (let i = 0; i < points.length; i++) {
      const gap = body.distance(read, p.copy(points[i]).addScaledVector(out, s), n);
      if (gap < least) [least, first] = [gap, i];
    }
    const step = least - margin;
    // A step never goes past the surface.
    s -= step > 0 ? .85 * step : step - 2e-4;
    if (Math.abs(step) < 4e-4) break;
    if (s < -.6) break;
  }
  return [s, first];
}

// The nearest points of a list to a body: { gap, index } of each, nearest first.
export function gaps(body, read, points) {
  const n = V();
  return points.map((p, index) => ({ gap: body.distance(read, p, n), index })).sort((a, b) => a.gap - b.gap);
}

// A smooth way out for whatever lacks room: about `lack` where it is more than
// a millimetre or two, and nothing where there is room.
export const easeOut = lack => .0012 * Math.log1p(Math.exp(MathUtils.clamp(lack / .0012, -40, 40)));

export const checkTime = t => finite(t, 'time');
export function checkSeed(seed) {
  if (!Number.isFinite(seed)) throw new TypeError('Expected seed as a number');
  return seed;
}
