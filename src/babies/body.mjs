// What the pram, the arms and the carrier share: points on the clothes of a
// figure, the frame of its chest, joint angles from directions, and a baby put
// down against somebody without going into them. Metres and world space.
import { Euler, MathUtils, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { finite } from '../math.mjs';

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
// body as it was bound. `keep(kind, side, material)` says which.
export function cloudOf({ skeleton }, size, keep) {
  const { bones, boneInverses } = skeleton, points = [], taken = new Set(), kinds = bones.map(b => kindOf(b.name)), p = V();
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (mesh.skeleton !== skeleton || !/^(Human_skin|Garment_)/.test(mesh.material.name)) continue;
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry, used = index && new Set(index.array);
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
      Mesh.prototype.getVertexPosition.call(mesh, i, p).applyMatrix4(mesh.bindMatrix);
      const cube = kind + name.at(-1) + p.toArray().map(x => Math.floor(x / size)).join();
      if (taken.has(cube)) continue;
      taken.add(cube);
      points.push({ kind, links: links.map(([bone, w]) => ({ bone: bones[bone], w, rest: p.clone().applyMatrix4(boneInverses[bone]) })) });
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

// The frame that the chest carries: x to the left, y up and z ahead of it.
export function chestFrame({ skeleton, bones: { spine_03: bone } }) {
  matrix.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[skeleton.bones.indexOf(bone)]);
  const quaternion = new Quaternion(), scale = V();
  matrix.decompose(V(), quaternion, scale);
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
