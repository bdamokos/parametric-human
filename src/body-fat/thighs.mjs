// The fold between the lower belly and the thigh, and how near the inner thighs come
// to each other. Both follow the build: a lean body keeps a gap below the crotch, on a
// soft one the thighs touch. It is written into the points of the figure, since
// nothing of it changes once the figure is made.
import { Float32BufferAttribute, MathUtils, Quaternion, Vector3 } from 'three';
import { CLOTHED } from '../garment.mjs';
import { plain, turnedNormals } from '../geometry.mjs';
import { DOWN } from '../math.mjs';
import { ownMesh } from '../mouth/fitted.mjs';
import { jointPlaces, pointsNow, skinMeshes } from '../shared/body-shape.mjs';
import { landmarksOf } from './landmarks.mjs';
import { Y, Z, before, bell, chain } from './steps.mjs';

const { abs, ceil, exp, floor, log, max, min } = Math, { clamp, lerp, smoothstep } = MathUtils;
// Heights below the crotch, in metres of a body with size one.
const ROW = .005, ABOVE = 6, ROWS = 76;
// Where cloth is cut on open legs, from full to not at all, in metres below the crotch.
const OPEN = [.015, .06];
// How near to the middle a thigh may come in the bind pose, in metres.
const HAIR = .00002;
// How far into a thigh its inner side carries the flesh along.
const REACH = .12;

/** From -1 for a thin body over 0 for the base to 1 for one that is soft all over. */
export const softness = ({ weight = 0, body_fat_soft: soft = 0, curvy = 0, muscle = 0 }, distribution = 0) =>
  clamp(.62 * weight + .45 * soft + .2 * curvy - .15 * max(0, muscle) - .25 * distribution, -1, 1);

/** The narrowest place between the upper thighs of somebody who stands, in metres of a body with size one. */
export const gapOf = (soft, male) => {
  const [lean, usual, touching] = male ? [.040, .018, .55] : [.036, .011, .4];
  return soft < 0 ? lerp(usual, lean, -soft) : usual * max(0, 1 - soft / touching);
};

// Obese men put their feet .16 m apart and others .08 m (Spyropoulos et al. 1991).
/** How much further apart the feet of a walker with such thighs go, in metres. */
export const stepRoom = soft => .06 * smoothstep(soft, .1, .6);

// The groin from the inner thigh up to the hip bone, seen from the front.
const LOW = .03, HIGH = .125, line = u => 1.2 * (u - LOW);
function groinSteps(soft, apron, { crotch }) {
  const wide = lerp(.024, .032, max(0, soft)), depth = lerp(.0045, .0075, max(0, soft)) * (1 - .3 * max(0, -soft)) * (1 - apron), base = crotch + .008;
  const along = u => smoothstep(u, .012, .045) * (1 - smoothstep(u, .085, HIGH + .02)), off = (u, v) => (v - base - line(u)) / 1.56;
  return [
    // The middle goes on down from the belly, instead of falling back behind the thighs.
    [Z, (u, v, w) => .019 * bell(v, crotch + .012, .05, .09) * bell(u, 0, .062) * before(w)],
    // The skin gathers towards the fold first, so that the mesh has points on it.
    [Y, (u, v, w) => { const d = off(u, v); return -.3 * d * bell(d, 0, .04) * along(u) * before(w); }],
    [Z, (u, v, w) => (-depth * bell(off(u, v), 0, wide) + .35 * depth * (bell(off(u, v), -.045, .035) + max(0, soft) * bell(off(u, v), .045, .035))) * along(u) * before(w)],
  ];
}

/** Where the points of a mesh stand once the legs hang straight, as `[across, height]` of each, with the arms left out. */
export function standing({ geometry: { attributes: { skinIndex, skinWeight } }, skeleton: { bones } }, points, place) {
  const turns = { l: 1, r: 1 }, count = points.length / 3, out = new Float64Array(2 * count).fill(NaN), p = new Vector3(), q = new Vector3(), whole = new Quaternion();
  for (const side in turns) {
    const [hip, knee] = ['thigh_', 'calf_'].map(name => new Vector3(...place(name + side)));
    whole.setFromUnitVectors(knee.sub(hip).normalize(), DOWN);
    turns[side] = { hip, whole: whole.clone(), half: new Quaternion().slerp(whole, .5) };
  }
  const kinds = bones.map(({ name }) => /^thigh_half_/.test(name) ? turns[name.at(-1)] && { ...turns[name.at(-1)], turn: turns[name.at(-1)].half }
    : /^(thigh|calf)_/.test(name) ? { ...turns[name.at(-1)], turn: turns[name.at(-1)].whole } : /^(pelvis|spine)/.test(name) ? 0 : null);
  for (let i = 0; i < count; i++) {
    let x = 0, y = 0, sum = 0;
    for (let k = 0; k < 4; k++) {
      const by = skinWeight.getComponent(i, k), kind = kinds[skinIndex.getComponent(i, k)];
      if (!by || kind === null) continue;
      p.fromArray(points, 3 * i);
      if (kind) p.sub(q.copy(kind.hip)).applyQuaternion(kind.turn).add(q);
      x += by * p.x;
      y += by * p.y;
      sum += by;
    }
    if (sum > .5) [out[2 * i], out[2 * i + 1]] = [x / sum, y / sum];
  }
  return out;
}

// The smaller of two values, with the corner between them rounded over `round`.
const least = (a, b, round) => -round * log(exp(-a / round) + exp(-b / round));

/** How far the inner side of a thigh goes towards the middle at each height below the crotch. */
function closing(stand, index, { crotch, hip, size }, gap) {
  const inner = new Float64Array(ROWS).fill(Infinity), row = y => ((hip[1] - y) / size + crotch) / ROW + ABOVE;
  for (let e = 0; e < index.length; e++) {
    const a = 2 * index[e], b = 2 * index[e % 3 === 2 ? e - 2 : e + 1], from = row(stand[a + 1]), to = row(stand[b + 1]);
    if (!(from < to)) continue;
    for (let k = max(0, ceil(from)); k <= min(ROWS - 1, floor(to)); k++) inner[k] = min(inner[k], abs(lerp(stand[a], stand[b], (k - from) / (to - from))) / size);
  }
  const even = new Float64Array(ROWS), by = new Float64Array(ROWS);
  for (let k = 0; k < ROWS; k++) {
    let sum = 0, all = 0;
    for (let j = max(ABOVE, k - 8); j <= min(ROWS - 1, k + 8); j++) if (inner[j] < .15) {
      const share = bell(j - k, 0, 9);
      sum += share * inner[j];
      all += share;
    }
    even[k] = all ? sum / all : 0;
  }
  for (let k = ABOVE; k < ROWS; k++) {
    const d = (k - ABOVE) * ROW, open = gap / 2 + .32 * .02 * log(1 + exp((d - lerp(.10, .055, smoothstep(gap, 0, .03))) / .02));
    // Narrow at the top, and from there down as near as the build brings them. Soft thighs press a little, so that no light falls between them.
    const want = max(-.002, least(even[k], open, .003)) * lerp(.3, 1, smoothstep(d, 0, .035)) - .0005 * (1 - smoothstep(gap, 0, .003)) * (1 - smoothstep(d, .03, .07));
    if (inner[k] < .15) by[k] = (inner[k] - want) * (1 - smoothstep(d, .2, .3));
  }
  return { inner, by, row };
}

/** Shape the groin and the inner thighs of a figure in its bind pose, on points of its own. */
export function* shapeThighs({ root, bones, meshes }, meta, identity, { bodyFat }, own) {
  // A stand-in made of simple limbs, without a mouth, has no groin either.
  if (!meta.mouth) return;
  root.updateMatrixWorld(true);
  const place = jointPlaces(bones, meta, identity), { all, finest } = skinMeshes(meshes), start = pointsNow(finest, identity), marks = landmarksOf(finest, start, place, meta.family);
  yield;
  const { size, crotch, male } = marks, soft = softness(identity, bodyFat?.distribution), steps = groinSteps(soft, bodyFat?.belly_fold ?? 0, marks), out = [0, 0, 0], lain = [0, 0, 0];
  // Cloth lies across the fold, and spans most of the hollow between the belly and the thighs by itself.
  const groin = chain(steps, marks), [[axis, middle], gather] = steps, across = chain([[axis, (u, v, w) => .4 * middle(u, v, w)], gather], marks);
  const shaped = from => {
    const by = new Float32Array(from.length), to = Float64Array.from(from), way = new Float32Array(from.length);
    for (let i = 0; i < from.length; i += 3) {
      groin(from[i], from[i + 1], from[i + 2], out);
      across(from[i], from[i + 1], from[i + 2], lain);
      for (let k = 0; k < 3; k++) {
        to[i + k] += by[i + k] = out[k];
        way[i + k] = lain[k] - out[k];
      }
    }
    return { by, to, way };
  };
  let close;
  for (const mesh of [finest, ...all.filter(mesh => mesh !== finest)]) {
    const from = mesh === finest ? start : pointsNow(mesh, identity), { by, to, way } = shaped(from), stand = standing(mesh, to, place);
    yield;
    close ??= closing(stand, plain(mesh.geometry.userData.fullIndex ?? mesh.geometry.index), marks, gapOf(soft, male));
    for (let i = 0; i < stand.length / 2; i++) {
      const at = close.row(stand[2 * i + 1]);
      if (!(at > ABOVE - 4 && at < ROWS - 1)) continue;
      const k = max(ABOVE + 1, floor(at)), t = clamp(at - k, 0, 1), inner = lerp(close.inner[k], close.inner[k + 1], t), move = lerp(close.by[k], close.by[k + 1], t) * smoothstep(at, ABOVE - 4, ABOVE + 1);
      const u = abs(stand[2 * i]) / size, share = u < inner ? u / inner : 1 - smoothstep(u, inner, inner + REACH);
      if (!Number.isFinite(share)) continue;
      // No point of one thigh goes over into the other.
      const side = Math.sign(stand[2 * i]), x = side * to[3 * i], inwards = side * (max(x - size * move * share, min(x, HAIR * size)) - x);
      by[3 * i] += inwards;
      // Cloth has no room to turn round so narrow a fork. Its legs close by themselves there (`closeFork`).
      way[3 * i] -= inwards * (1 - smoothstep((at - ABOVE) * ROW, ...OPEN));
    }
    yield;
    const [tilt] = turnedNormals(mesh, from, [by], identity);
    ownMesh(mesh, own);
    const { position, normal, [CLOTHED]: known } = mesh.geometry.attributes, { fullPosition } = mesh.geometry.userData;
    if (known) plain(known).forEach((v, k) => { way[k] += v; });
    mesh.geometry.setAttribute(CLOTHED, new Float32BufferAttribute(way, 3));
    for (let i = 0; i < position.count; i++) if (by[3 * i] || by[3 * i + 1] || by[3 * i + 2] || tilt[3 * i] || tilt[3 * i + 1] || tilt[3 * i + 2]) {
      position.setXYZ(i, position.getX(i) + by[3 * i], position.getY(i) + by[3 * i + 1], position.getZ(i) + by[3 * i + 2]);
      if (fullPosition && fullPosition !== position) fullPosition.setXYZ(i, fullPosition.getX(i) + by[3 * i], fullPosition.getY(i) + by[3 * i + 1], fullPosition.getZ(i) + by[3 * i + 2]);
      normal.setXYZ(i, normal.getX(i) + tilt[3 * i], normal.getY(i) + tilt[3 * i + 1], normal.getZ(i) + tilt[3 * i + 2]);
    }
    yield;
  }
}
