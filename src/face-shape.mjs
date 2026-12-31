// Face shape: a longer nose, a wider jaw, fuller lips, one brow higher than the
// other. Smooth fields around the landmarks of the bind pose move the skin, so
// brows, lashes and lids go along at every level of detail. The result acts as
// one more identity target. The eyeballs keep their size and stay in their lids,
// and the row of teeth is as wide as its mouth.
import { Float32BufferAttribute, MathUtils, Vector3 } from 'three';
import { sides, unevenFace } from './asymmetry.mjs';
import { contract } from './contract.mjs';
import { adultForm } from './families.mjs';
import { amounts, featureFields, hump, shapeBrows } from './face-features.mjs';
import { addIdentity, plain } from './geometry.mjs';
import { innerFold } from './inner-fold.mjs';
import { finite } from './math.mjs';
import { chartAt } from './mouth/chart.mjs';
import { lidLine } from './optics/lidline.mjs';
import { upperLid } from './upper-lid.mjs';

export const FACE = 'face';
const mm = .001, rad = Math.PI / 180, { traits, range, eyes: shapes } = contract.face;
const plainLids = { lid_crease: 0, lid_hood: 0, inner_fold: 0, eye_opening: 0, eye_width: 0 };
const interior = /_(teeth|tongue|throat|gums|mouth)$/, globes = contract.asset.materials.eyes;

// { nose_width: .5 } checked, or null for the face of the base. `eyes` names a
// shape or several with their strengths, which add up; traits beside it win.
export function readFace(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected face as an object of traits');
  const { eyes, ...single } = value;
  for (const [name, v] of Object.entries(single)) {
    if (!traits.includes(name)) throw new RangeError('Unknown face trait ' + name);
    if (finite(v, name) < range[0] || v > range[1]) throw new RangeError('Expected ' + name + ' from ' + range[0] + ' to ' + range[1]);
  }
  const all = eyes === undefined ? single : { ...readEyes(eyes), ...single };
  return Object.values(all).some(Boolean) ? all : null;
}
function readEyes(value) {
  const sum = {}, wanted = typeof value === 'string' ? { [value]: 1 } : value;
  if (wanted === null || typeof wanted !== 'object' || Array.isArray(wanted)) throw new TypeError('Expected eyes as a name or an object of strengths');
  for (const [name, strength] of Object.entries(wanted)) {
    if (!Object.hasOwn(shapes, name)) throw new RangeError('Unknown shape of the eyes ' + name);
    if (finite(strength, name) < 0 || strength > 1) throw new RangeError('Expected ' + name + ' from 0 to 1');
    for (const [trait, v] of Object.entries(shapes[name])) sum[trait] = (sum[trait] ?? 0) + strength * v;
  }
  return Object.fromEntries(Object.entries(sum).map(([trait, v]) => [trait, MathUtils.clamp(v, ...range)]));
}

// The front of a lower lip is nearly flat, so which point stands foremost is chance. This is the
// one closest to the middle of the front, however densely the points lie.
function fullest(points) {
  const line = points.toSorted((a, b) => a[1] - b[1]), front = Math.max(...points.map(p => p[2])) - .6 * mm;
  let sum = 0, y = 0;
  for (let i = 0; i < line.length; i++) {
    const weight = Math.max(0, line[i][2] - front) * ((line[i + 1] ?? line[i])[1] - (line[i - 1] ?? line[i])[1]);
    sum += weight;
    y += weight * line[i][1];
  }
  const far = p => p[2] < front ? Infinity : Math.abs(p[1] - y / sum) + .3 * Math.abs(p[0]);
  return line.reduce((best, p) => best && far(best) <= far(p) ? best : p, null);
}

// Heights and depths of the profile, read from the middle of the face. The
// lips meet where the skin outside ends and their lining begins.
function landmarksOf(points, eye, chart) {
  const middle = points.filter(([x, y]) => Math.abs(x) < 1.5 * mm && y > eye.y - .16 && y < eye.y + .02);
  const peak = (low, high, sign = 1, deep = -Infinity) => middle.reduce((best, p) =>
    p[1] > low && p[1] < high && p[2] > deep && (!best || sign * p[2] > sign * best[2]) ? p : best, null);
  const tip = peak(eye.y - .06, eye.y - .025);
  const base = tip && peak(tip[1] - .02, tip[1] - .006, -1, tip[2] - .03), root = tip && peak(tip[1] + .025, tip[1] + .05, -1, tip[2] - .03);
  const upper = base && peak(base[1] - .016, base[1] - .005), lower = base && fullest(middle.filter(p => p[1] > base[1] - .033 && p[1] < base[1] - .021));
  const inside = p => chart && (chartAt(chart, points.indexOf(p))?.[0] ?? 0) < -.1;
  const parting = lower && middle.reduce((best, p) => p[1] > lower[1] && p[1] < upper[1] && p[2] > upper[2] - 10 * mm && !inside(p) && !(best?.[2] <= p[2]) ? p : best, null);
  const skin = lower && middle.filter(p => p[1] < lower[1] && p[2] > lower[2] - 26 * mm), chin = skin?.reduce((low, p) => p[1] < low[1] ? p : low, lower);
  if (!root || !parting || chin[1] > lower[1] - .015) throw new Error('This base has no face to shape');
  return { tip, base, root, upper, lower, parting, chin };
}
// Which vertices they are, so that a face shaped twice keeps its landmarks.
const verticesOf = (points, landmarks) => Object.fromEntries(Object.entries(landmarks).map(([name, p]) => [name, points.indexOf(p)]));

// The skull above the ears and behind them, in millimetres. Its width is taken
// over the ears, its length from the forehead to the back, and fullness rounds
// or squares the corners between, for the tape around it. The ears stay. A trait
// of one changes its measure by this many metres.
export const SKULLS = { skull_width: .016, skull_length: .026, skull_fullness: .02 };
function vault(width, length, fullness, x, y, z) {
  const { smoothstep } = MathUtils, aside = smoothstep(y, 4, 42) * smoothstep(-z, 25, 85), behind = Math.max(0, -z - 108) / 70;
  const across = x / 76, along = Math.min(0, z + 85) / 95, round = across * across + along * along;
  // A quarter of the way round, from the ears to the back.
  const corner = round && 1000 * SKULLS.skull_fullness * fullness * 2 / Math.PI * (2 * across * along) ** 2 / round * Math.min(1, 1 / round) * smoothstep(y, -55, 5);
  return [500 * SKULLS.skull_width * width * across * aside + corner * across, -1000 * SKULLS.skull_length * length * behind ** 1.5 / (.4 + .6 * behind) * smoothstep(y, -75, -30) + corner * along];
}

// The rims of the left eye's lids, the lobe of the ear, the side of the skull
// above it and the corner of the mouth.
function featuresOf({ mesh, points, chart, landmark }, meta, eye, form) {
  const line = meta.eyes && lidLine(mesh, new Vector3(...meta.eyes.l), meta.eyes.radius, 1);
  if (!line || !meta.landmarks?.ear_l) throw new Error('This base has no lids and ears to shape');
  const rim = rows => rows.map(row => [0, 1, 2].map(axis => 1000 * (row.reduce((sum, [i, w]) => sum + w * points[i][axis], 0) - eye.getComponent(axis))));
  const side = points.filter(([x, y, z]) => y > eye.y + .013 && y < eye.y + .022 && z < eye.z - .05 && z > eye.z - .11);
  const seam = points.filter((p, i) => Math.abs(chartAt(chart, i)?.[0] ?? 9) < 1.3);
  return {
    lids: { upper: rim(line.upper), lower: rim(line.lower) },
    form,
    ear: { lobe: landmark('ear_l').toArray(), skull: Math.max(...side.map(p => p[0])), corner: Math.max(...seam.map(p => p[0])) },
  };
}

// The displacement of a point, and of a point on the eyeball, in metres.
export function fields(value, uneven, marks, eye) {
  const { tip, base, root, lower, parting, chin } = marks, features = featureFields(value, marks, eye), more = [0, 0, 0];
  const v = amounts(value), u = amounts(uneven, sides);
  const bell = (d, size) => Math.exp(-.5 * (d / size) ** 2);
  // Largest at `at`, and none on the midline.
  const aside = (x, at) => x / at * Math.exp(.5 * (1 - (x / at) ** 2));
  const near = (size, x, y, z, cy, cz, cx = 0) => hump((x - cx) * 1000 / size[0], (y - cy) * 1000 / size[1], (z - cz) * 1000 / size[2]);
  const around = (x, y, z) => 1 - MathUtils.smoothstep(Math.hypot(Math.abs(x) - eye.x, y - eye.y, z - eye.z), .017, .032);
  const globe = x => Math.sign(x) * 2.4 * mm * v.eye_distance;
  // A narrow mouth has a narrow row of teeth behind it. It narrows less than a
  // wide one widens, as the teeth need their room in a smile.
  const broad = (v.mouth_width < 0 ? 2.4 : 4.2) * v.mouth_width;
  // Eyes sit level only on average. The lids go with their eyeball.
  const level = x => Math.sign(x) * mm * u.eye;
  const tilt = rad * v.eye_tilt * (4 + (marks.form ?? adultForm).eyeEnds.tilt * v.eye_tilt ** 2);
  const arch = (x, z) => mm * broad * aside(x, .025) * bell((z - parting[2]) * 1000 + 4, 18);
  const sunk = mm * (features?.sunk ?? 0), jut = mm * (features?.jut ?? 0);
  return { globe, level, sunk, jut, arch, move(x, y, z, out) {
    // Close to the midline `toward` and `off` are round, so that no edge runs down the middle.
    const side = Math.sign(x), wide = Math.abs(x), toward = x / Math.hypot(x, .004), off = Math.hypot(x, .008);
    let dx = 0, dy = 0, dz = 0, k;

    dx += 3.1 * v.nose_width * aside(x, .017) * near([1e3, 9, 17], 0, y, z, base[1] + .006, tip[2] - .014);
    k = near([15, 12, 18], x, y, z, base[1] + .005, tip[2] - .008);
    dy -= 4.4 * v.nose_length * k;
    dx += 1.3 * v.nose_side * k;
    dz += 3.6 * v.nose_bridge * near([7.5, 10, 20], x, y, z, (tip[1] + root[1]) / 2 + .004, (tip[2] + root[2]) / 2);
    k = near([12, 9, 15], x, y, z, tip[1], tip[2]);
    dz += 3.6 * v.nose_projection * k;
    dy += 2.6 * v.nose_tilt * k;

    dx += 6.5 * v.jaw_width * aside(x, .05) * near([1e3, 17, 34], 0, y, z, parting[1] - .012, tip[2] - .085);
    dx += 3.8 * v.chin_width * aside(x, .019) * near([1e3, 11, 24], 0, y, z, chin[1] + .01, lower[2] - .008);
    k = near([32, 14, 34], x, y, z, chin[1] + .002, lower[2] - .015);
    dy -= 9 * v.chin_height * k;
    dx += 2 * v.chin_side * k;
    // The fold under the lower lip stays in front of the gums.
    dz += 5 * v.chin_projection * near([21, 12, 28], x, y, z, chin[1] + .012, lower[2] - .008) * MathUtils.smoothstep(parting[1] - y, .010, .030);

    k = near([17, 12, 30], wide, y, z, eye.y - .029, eye.z - .012, .05);
    dx += 3 * v.cheekbones * k * toward;
    dz += 1.7 * v.cheekbones * k;
    // Cheeks fill or hollow beside the mouth. Its corners stay on the teeth, and
    // a hollow stays off the molars, which a smile pulls it against.
    k = near([14, 14, 26], wide, y, z, parting[1] + .010, parting[2] - .026, .042) * MathUtils.smoothstep(wide, v.cheeks < 0 ? .030 : .024, .042);
    dx += (v.cheeks < 0 ? 2.6 : 3.4) * v.cheeks * k * side;
    dz += (v.cheeks < 0 ? 1.7 : 2.3) * v.cheeks * k;

    k = near([19, 9, 11], x, y, z, parting[1], parting[2] + .004);
    dy += (v.lips < 0 ? 580 : 300) * (y - parting[1]) * v.lips * k;
    // Full lips roll smoothly with a soft two-lobe lower lip instead of a forward shelf.
    const below = MathUtils.smoothstep(parting[1] - y, 0, .004);
    const lobes = 1 + below * (.14 * bell(wide * 1000 - 7, 5) - .16 * bell(wide * 1000, 4.5));
    dz += (v.lips < 0 ? .4 : .95 * bell(x * 1000, 14) * lobes) * v.lips * k;
    k = near([1e3, 9, 18], 0, y, z, parting[1], parting[2] - .004);
    dx += broad * aside(x, .025) * k;
    dy += .9 * v.mouth_tilt * aside(x, .025) * k;

    k = near([24, 6.5, 28], off, y, z, eye.y + .021, eye.z + .01, .026);
    dz += 2.4 * v.brow_ridge * k;
    dy += (2.8 * v.brow_height + 1.1 * v.brow_tilt * toward) * k;

    const [broader, longer] = vault(v.skull_width, v.skull_length, v.skull_fullness, x * 1000, (y - eye.y) * 1000, (z - eye.z) * 1000);
    dx += broader;
    dz += longer;

    // What only one side has. The jaw tilts below the mouth, so the teeth stay straight.
    if (uneven) {
      k = near([13, 20, 26], wide, y, z, eye.y - .025, eye.z - .1, .078);
      dy += toward * u.ear * k;
      dx += u.flare * k;
      dx += u.nostril * near([5, 6, 12], wide, y, z, base[1] + .006, tip[2] - .014, .015);
      dy += toward * u.wing * near([7, 7, 14], wide, y, z, base[1] + .005, tip[2] - .012, .014);
      k = near([18, 16, 30], wide, y, z, eye.y - .034, eye.z - .018, .05);
      dx += .8 * u.cheek * k;
      // One half of the face sits a little behind the other.
      dz += u.front * aside(x, .045) * near([1e3, 34, 34], 0, y, z, eye.y - .04, eye.z - .01) * (1 - .8 * around(x, y, z));
      dx += u.jaw * near([26, 20, 40], wide, y, z, parting[1] - .022, eye.z - .045, .055);
      dy += u.cant * aside(x, .035) * bell((z - parting[2]) * 1000 + 20, 40) * MathUtils.smoothstep(parting[1] - y, .012, .032) * (1 - MathUtils.smoothstep(parting[1] - y, .055, .09));
      dy += toward * u.brow * near([24, 6.5, 28], off, y, z, eye.y + .021, eye.z + .01, .026);
      dy += toward * u.fold * near([13, 3.5, 14], wide, y, z, eye.y + .012, eye.z + .006, eye.x);
    }

    // The eye moves as one piece, and its lids turn about the eyeball.
    const e = around(x, y, z), turn = side * tilt * e, a = x - side * eye.x, b = y - eye.y;
    dx = dx * mm + globe(x) * e - turn * b;
    dy = dy * mm + level(x) * e + turn * a;
    if (!features) return out.set(dx, dy, dz * mm);
    features.add(1000 * x, 1000 * y, 1000 * z, more.fill(0));
    return out.set(dx + more[0] * mm, dy + more[1] * mm, (dz + more[2]) * mm);
  } };
}

// Add the face to a figure that is still in its bind pose and hasn't been
// rebound. Returns the metadata with one more identity target, whose weight is
// one, or null for the face of the base.
export function* applyFace(parts, meta, identity, value, asymmetry, own) {
  const wanted = value && readFace(value), uneven = asymmetry?.face ? unevenFace(asymmetry) : null;
  if (value?.eyes !== undefined && !(parts.form ?? adultForm).lidsFolded) throw new RangeError('Named shapes of the eyes are for adult figures');
  if (!wanted && !uneven) return null;
  return yield* applyShape(parts, meta, identity, FACE, (landmarks, eye, skin) => {
    if (!wanted) return fields({}, uneven, landmarks, eye);
    const marks = { ...landmarks, ...featuresOf(skin, meta, eye, parts.form ?? adultForm) }, full = fields(wanted, uneven, marks, eye);
    const folds = foldsOf(marks.form, wanted), lidFolds = [], folded = folds ? foldLids(skin.points, skin.mesh.geometry, marks.lids, eye, folds, full.move, lidFolds) : undefined;
    // A coarse lid closes by its shape alone, so it keeps the outline of the base.
    return {
      ...full, coarse: fields({ ...wanted, ...plainLids }, uneven, marks, eye).move,
      lay: points => shapeBrows(wanted, points, skin.points, skin.mesh.geometry.index, eye, undefined, folded),
      ...folds && { folded, extra: { lidFolds } },
    };
  }, own);
}

// How far the skin of adult lids makes folds of its own, or null.
function foldsOf({ lidsFolded }, { inner_fold = 0, lid_crease = 0, lid_hood = 0 }) {
  const folds = { inner: Math.max(0, inner_fold), low: Math.max(0, -lid_crease), hood: Math.max(0, lid_hood) };
  return lidsFolded && (folds.inner || folds.low || folds.hood) ? folds : null;
}

// How far the lashes of a lid without a crease lean down, in radians.
const LEAN = .35;

// The skin with the folds of both upper lids, before the smooth field `move`. `folds` gets for each
// lid how it closes: the way back of the skin of the inner fold and what the fold hides of the
// margins, the skin of the upper lid with its neighbours, and how far its lashes lean down.
function foldLids(points, { attributes: { normal }, index }, rims, eye, { inner, low, hood }, move, folds) {
  const out = points.slice(), faces = plain(index);
  for (const side of [1, -1]) {
    const at = i => [side * out[i][0] - eye.x, out[i][1] - eye.y, out[i][2] - eye.z].map(v => v / mm), turned = side > 0 ? faces : faces.map((v, k) => faces[k + (k % 3 === 1 ? 1 : k % 3 === 2 ? -1 : 0)]);
    const shift = moves => { for (const [i, a, b, c] of moves) out[i] = [out[i][0] + side * a * mm, out[i][1] + b * mm, out[i][2] + c * mm]; };
    const front = i => normal.getZ(i), upper = low || hood ? upperLid(at, front, turned, rims, { low, hood }) : { moves: [], sheet: [] };
    shift(upper.moves);
    const { skin, hidden } = inner ? innerFold(at, front, turned, rims, inner) : { skin: [], hidden: null };
    const placed = () => skin.map(({ copies: [i] }) => move(...out[i], new Vector3()).add(new Vector3(...out[i]))), flat = placed();
    shift(skin.flatMap(({ copies, move }) => copies.map(i => [i, ...move])));
    const laid = placed();
    folds.push({ corner: skin.map(({ move, ...rest }, k) => ({ ...rest, back: flat[k].sub(laid[k]).toArray() })), upper: upper.sheet, hidden, lean: LEAN * low });
  }
  return out;
}

// How much the normals turn where only part of a skin moves, from its faces.
function bendOf(before, after, geometry) {
  const faces = plain(geometry.index), out = new Map(), ends = after.flatMap((p, i) => p === before[i] ? [] : [i]), key = i => before[i].map(v => Math.round(1e6 * v)).join();
  const sums = new Map(ends.map(i => [key(i), [0, 0, 0, 0, 0, 0]])), near = new Set(ends);
  const add = (points, ids, to) => {
    const [p, q, r] = ids.map(i => points[i]), u = q.map((v, k) => v - p[k]), w = r.map((v, k) => v - p[k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (const i of ids) sums.get(key(i))?.forEach((_, k, sum) => { if (k >= to && k < to + 3) sum[k] += n[k - to]; });
  };
  for (let k = 0; k < faces.length; k += 3) {
    const ids = [faces[k], faces[k + 1], faces[k + 2]];
    if (!ids.some(i => near.has(i))) continue;
    add(before, ids, 0);
    add(after, ids, 3);
  }
  for (const i of ends) {
    const sum = sums.get(key(i)), long = [0, 3].map(o => Math.hypot(sum[o], sum[o + 1], sum[o + 2]) || 1);
    out.set(i, new Vector3(...[0, 1, 2].map(k => sum[k + 3] / long[1] - sum[k] / long[0])));
  }
  return out;
}

// Move a head by smooth fields as the identity target `name`. `build` gets the
// landmarks of the face, the left eye and the skin and returns `move`, the displacement of
// the skin. The rest is optional: `coarse` for LOD1, `globe`, `level` and `sunk` for an
// eyeball sideways, up and forwards, `arch` and `jut` for the inside of the mouth, `lining`
// for the share that skin takes this many millimetres behind the lips, `lay`, which
// gives the points of the brows a new place first, `folded`, the points of the first
// skin with folds that the fields then move, and `extra` for the metadata.
export function* applyShape({ root, bones, meshes, form = adultForm }, meta, identity, name, build, own) {
  root.updateMatrixWorld(true);
  const shift = (offsets, name) => Object.entries(offsets).reduce((sum, [target, list]) =>
    identity[target] && list[name] ? sum.addScaledVector(new Vector3().fromArray(list[name]), identity[target]) : sum, new Vector3());
  const place = name => {
    if (!bones[name]) throw new Error('This base has no face to shape');
    return new Vector3().setFromMatrixPosition(bones[name].matrixWorld).add(shift(meta.jointOffsets, name));
  };
  // The fields are drawn for an adult's face. A smaller one is measured by the distance between the eyes.
  const eye = place('eye_l'), size = form.faceScaled ? eye.x / .0315 : 1;
  eye.divideScalar(size);
  const low = eye.y - .19, back = eye.z - .21;
  const shaped = [];
  for (const mesh of meshes) {
    const { geometry } = mesh, at = Float64Array.from(plain(geometry.attributes.position)), points = [];
    const active = Object.entries(mesh.morphTargetDictionary ?? {}).filter(([name]) => identity[name]).map(([name, k]) => [k, identity[name]]);
    for (const [k, w] of active) {
      const by = plain(geometry.morphAttributes.position[k]);
      for (let i = 0; i < at.length; i++) at[i] += w * by[i];
    }
    for (let i = 0; i < at.length; i += 3) points.push([at[i] / size, at[i + 1] / size, at[i + 2] / size]);
    shaped.push({ mesh, points, active, globe: mesh.material.name === globes, inner: interior.test(mesh.name) || interior.test(mesh.parent?.name ?? '') });
    yield;
  }
  const skin = shaped.find(({ mesh }) => mesh.material.name === contract.asset.materials.skin);
  const { uv1 } = skin.mesh.geometry.attributes, faceVertices = meta.faceVertices ?? verticesOf(skin.points, landmarksOf(skin.points, eye, uv1));
  const known = Object.fromEntries(Object.entries(faceVertices).map(([name, i]) => [name, skin.points[i]]));
  const landmark = id => Object.entries(meta.landmarks[id].offsets).reduce((p, [target, by]) => identity[target] ? p.addScaledVector(new Vector3(...by), identity[target]) : p, new Vector3(...meta.landmarks[id].position)).divideScalar(size);
  yield;
  const shape = build(known, eye, { ...skin, chart: uv1, landmark });
  const { globe = () => 0, level = () => 0, arch = () => 0, lining, sunk = 0, jut = 0, move, coarse = move, lay, folded, extra } = shape;

  const d = new Vector3(), n = new Vector3(), step = .0001, along = new Vector3(), across = new Vector3(), ahead = new Vector3(), b = new Vector3(), b0 = new Vector3(), turned = new Vector3();
  for (const { mesh, points, active, globe: rigid, inner } of shaped) {
    const field = /^LOD1_/.test(mesh.name) || /^LOD1_/.test(mesh.parent?.name ?? '') ? coarse : move;
    const { normal } = mesh.geometry.attributes, count = points.length, moved = new Float32Array(3 * count), tilt = new Float32Array(3 * count);
    const { uv1 } = mesh.geometry.attributes, behind = i => uv1 ? -(chartAt(uv1, i)?.[0] ?? 0) : 0;
    const folds = folded && mesh === skin.mesh, laid = folds ? folded : lay && /_brows$/.test(mesh.name) ? lay(points) : points, bend = folds ? bendOf(points, laid, mesh.geometry) : null;
    for (const [i, [x, y, z]] of laid.entries()) {
      if (i % 2000 === 1999) yield;
      if (rigid) moved.set([size * globe(x), size * level(x), size * sunk], 3 * i);
      if (inner) moved.set([size * arch(x, z), 0, size * jut], 3 * i);
      if (rigid || inner || y < low || z < back) continue;
      const share = lining ? lining(Math.max(0, behind(i) / size)) : 1;
      d.copy(field(x, y, z, b)).multiplyScalar(share);
      if (laid !== points) d.set(d.x + x - points[i][0], d.y + y - points[i][1], d.z + z - points[i][2]);
      moved.set([size * d.x, size * d.y, size * d.z], 3 * i);
      if (!normal || d.lengthSq() < 1e-12) continue;
      n.fromBufferAttribute(normal, i);
      for (const [k, w] of active) {
        const t = mesh.geometry.morphAttributes.normal?.[k];
        if (t) n.set(n.x + w * t.getX(i), n.y + w * t.getY(i), n.z + w * t.getZ(i));
      }
      const long = n.length(), was = b0.copy(n);
      if (bend?.has(i)) n.addScaledVector(bend.get(i), long).setLength(long);
      // Two directions along the skin follow the field. The normal stays square
      // to both of them, also where the skin folds.
      if (Math.abs(n.y) < .7 * long) along.set(n.z, 0, -n.x).normalize();
      else along.set(0, -n.z, n.y).normalize();
      across.crossVectors(n, along).divideScalar(long);
      along.add(field(x + step * along.x, y + step * along.y, z + step * along.z, ahead).sub(b).multiplyScalar(share / step));
      across.add(field(x + step * across.x, y + step * across.y, z + step * across.z, ahead).sub(b).multiplyScalar(share / step));
      turned.crossVectors(along, across);
      turned.setLength(long).sub(was).toArray(tilt, 3 * i);
    }
    addIdentity(mesh, name, new Float32BufferAttribute(moved, 3), new Float32BufferAttribute(tilt, 3), own);
  }

  const landmarks = Object.fromEntries(Object.entries(meta.landmarks ?? {}).map(([id, landmark]) => {
    const at = Object.entries(landmark.offsets).reduce((p, [target, offset]) => identity[target] ? p.addScaledVector(new Vector3().fromArray(offset), identity[target]) : p, new Vector3().fromArray(landmark.position)).divideScalar(size);
    return [id, { ...landmark, offsets: { ...landmark.offsets, [name]: move(at.x, at.y, at.z, new Vector3()).multiplyScalar(size).toArray() } }];
  }));
  return {
    ...meta, ...extra, landmarks, faceVertices,
    targets: { ...meta.targets, identity: [...meta.targets.identity, name] },
    jointOffsets: { ...meta.jointOffsets, [name]: { eye_l: [globe(1), level(1), sunk].map(v => size * v), eye_r: [globe(-1), level(-1), sunk].map(v => size * v) } },
    statureOffsets: { ...meta.statureOffsets, [name]: 0 },
  };
}
