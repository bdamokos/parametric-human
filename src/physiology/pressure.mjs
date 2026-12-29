// Short-lived contact prints on the fitted skin. All distances in the profiles
// are millimetres. They go into the ordinary pigment and height layers.
import { Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { finite } from '../math.mjs';
import { chartAt } from '../mouth/chart.mjs';
import { expectOptions } from '../shared/options.mjs';
import { bell, smooth } from '../skin/chart.mjs';
import { noise } from '../skin/noise.mjs';
import { face, frameAt } from '../skin/places.mjs';

const { abs, atan2, hypot, exp, max, cos } = Math;
export const pressureIds = Object.freeze(['sock_cuff', 'waistband', 'shoulder_strap', 'pillow_crease']);

export function readPressure(mark) {
  const { id, strength = .8, minutesSinceRelease = 0, side } = mark;
  const fields = ['id', 'strength', 'minutesSinceRelease'];
  if (id !== 'waistband') fields.push('side');
  expectOptions(mark, fields, 'field of a ' + id);
  if (side !== undefined && side !== 'left' && side !== 'right') throw new RangeError('Expected left or right for the side of ' + id);
  if (finite(strength, 'strength') < 0 || strength > 1) throw new RangeError('Expected strength from 0 to 1');
  if (finite(minutesSinceRelease, 'minutesSinceRelease') < 0) throw new RangeError('Expected nonnegative minutesSinceRelease');
  return { id, strength, minutesSinceRelease, ...side && { side } };
}

// The compressed centre blanches. Circulation returns in seconds while the
// groove relaxes over minutes. The falloff is an art control, not a medical clock.
export function pressureAmounts({ strength, minutesSinceRelease: t }) {
  const time = t / (15 + 30 * strength), left = strength * smooth(1, 0, time);
  return {
    depth: left * exp(-1.3 * time),
    pale: left * exp(-8 * t),
    red: left * (.64 + .36 * (1 - exp(-18 * t))) * exp(-.72 * time),
  };
}

// A narrow pale trough and a pair of softer, flushed shoulders. Small variations
// in the weave keep an elastic edge from reading as a painted line.
function profile(out, skin, amount, weight, groove, rim, depth) {
  const dark = skin.melanin / (1 + skin.melanin);
  const red = weight * amount.red * (rim + .16 * groove);
  out[0] += .15 * dark * red;
  out[1] += (.51 - .17 * dark) * red - weight * amount.pale * groove * (.14 + .66 * skin.blood);
  out[3] += .001 * depth * weight * amount.depth * (.13 * rim - groove);
}

// Follow a whole cross-section, including the back and the UV seam. Restrict
// the layer to cells around this strip of skin rather than the whole trunk.
function band({ joints, points, index, held }, side, waist, seed, skin, amount) {
  const a = joints.get(waist ? 'spine_01' : 'calf_' + side);
  const b = joints.get(waist ? 'spine_02' : 'foot_' + side);
  if (!a || !b) return;
  const centre = a.clone().lerp(b, waist ? .22 : .74);
  const axis = waist ? new Vector3(0, 1, 0) : a.clone().sub(b).normalize();
  const faces = held(waist ? /^(pelvis|spine)/ : new RegExp('^calf.*_' + side + '$'));
  const spots = [], cells = new Set();
  for (const f of faces) for (let k = 0; k < 3; k++) {
    const i = 3 * index.getX(f + k);
    const x = points[i], y = points[i + 1], z = points[i + 2];
    if (abs(y - centre.y) > .046) continue;
    const key = [x, y, z].map(v => Math.round(v * 40)).join();
    if (!cells.has(key)) spots.push([x, y, z, .032]);
    cells.add(key);
  }
  if (!spots.length) return;
  return { spots, paint(p, n, out) {
    const x = p[0] - centre.x, y = p[1] - centre.y, z = p[2] - centre.z;
    if (!waist && p[0] * centre.x < 0) return;
    let d = 1000 * (x * axis.x + y * axis.y + z * axis.z);
    const bend = noise(x * 16, z * 16, seed);
    d += (waist ? 3.6 : 1.8) * bend + (waist ? 42 * z : 0);
    const half = (waist ? 10 : 6) + .65 * noise(x * 22, z * 22, seed + 1);
    if (abs(d) > half + 11) return;
    const edge = abs(d) - half, inside = smooth(2, -2, edge);
    // Knitted ribs run down the leg. An integer repeat closes the cuff
    // across the angle seam. A waistband has a seam along its lower edge.
    const rib = waist ? bell(d, -half + 3.8, .88) : .5 + .5 * cos(49 * atan2(x, z) + .11 * d + 1.2 * bend);
    const tension = .88 + .15 * noise(82 * x, 82 * z, seed + 3) + (d < 0 ? .1 : 0);
    const groove = .67 * tension * bell(edge, -.7, 1.45) + inside * (waist ? .24 + .23 * rib : .16 + .34 * rib);
    const rim = tension * bell(edge, 2, 2.6) + inside * (.12 + .22 * (1 - rib));
    profile(out, skin, amount, .89 + .12 * noise(63 * x, 63 * z, seed + 2), groove, rim, waist ? .88 : .7);
  } };
}

// Across the ridge of the trapezius, with a little outward drift towards the back.
function strap({ joints, points, index, held }, side, seed, skin, amount) {
  const neck = joints.get('neck_01'), arm = joints.get('upperarm_' + side);
  if (!neck || !arm) return;
  const sign = side === 'l' ? 1 : -1, mid = neck.clone().lerp(arm, .64);
  let top = -Infinity;
  const faces = held(/^(clavicle|spine_03|scapula|upperarm)/);
  for (const f of faces) for (let k = 0; k < 3; k++) {
    const i = 3 * index.getX(f + k);
    if (abs(points[i] - mid.x) < .014 && abs(points[i + 2] - mid.z) < .09 && points[i + 1] < neck.y + .055) top = max(top, points[i + 1]);
  }
  if (!Number.isFinite(top)) return;
  return { spots: [[mid.x, top - .028, mid.z, .115]], paint(p, n, out) {
    const z = 1000 * (p[2] - mid.z), drop = 1000 * (top - p[1]);
    const weight = smooth(99, 34, abs(z)) * smooth(-20, -6, drop) * smooth(79, 20, drop) * smooth(-.35, .45, n[1]);
    if (!weight) return;
    const x = 1000 * sign * (p[0] - mid.x) + .12 * z + 1.1 * noise(z / 29, 0, seed);
    const edge = abs(x) - 7;
    profile(out, skin, amount, weight, .49 * smooth(2, -2, edge) + .48 * bell(edge, -1, 1.55),
      bell(edge, 1.8, 2.8) + .21 * smooth(1, -3, edge), .93);
  } };
}

function pillow(surface, side, seed, skin, amount) {
  const sign = side === 'l' ? 1 : -1;
  const point = face(surface)([sign * .205, .425]);
  if (!point) return;
  const { x, y, n } = frameAt(surface, point);
  return { spots: [[...point.toArray(), .075]], paint(p, normal, out) {
    const a = p[0] - point.x, b = p[1] - point.y, c = p[2] - point.z;
    if (hypot(a, b, c) > .073 || normal[0] * n.x + normal[1] * n.y + normal[2] * n.z < 0) return;
    const u = sign * 1000 * (a * x.x + b * x.y + c * x.z), v = 1000 * (a * y.x + b * y.y + c * y.z);
    const d = u - .45 * v - .003 * v * v + 1.9 * noise(v / 15, 2, seed);
    const w = smooth(50, 16, abs(v)) * (.84 + .15 * noise(v / 12, 3, seed));
    const fork = .55 * smooth(23, 3, abs(v + 11)), other = d - 4 + .31 * v + .85 * noise(2, v / 8, seed);
    profile(out, skin, amount, w, bell(d, 0, 1.25) + fork * bell(other, 0, .94),
      .88 * bell(abs(d), 2, 1.47) + fork * bell(abs(other), 1.6, 1.25), .51);
  } };
}

export function paintPressure(surface, mark, seed, skin) {
  const { id, side } = mark, amounts = pressureAmounts(mark);
  if (!amounts.depth) return [];
  const sides = side ? [side[0]] : id === 'waistband' ? [''] : id === 'pillow_crease' ? [seed & 1 ? 'r' : 'l'] : ['l', 'r'];
  return sides.map(s => id === 'pillow_crease' ? pillow(surface, s, seed, skin, amounts)
    : id === 'shoulder_strap' ? strap(surface, s, seed, skin, amounts)
    : band(surface, s, id === 'waistband', seed, skin, amounts)).filter(Boolean);
}

// The bridge, the broad forehead and the chin catch light independently.
// Gloss only: the shader keeps the person's own pore detail and pigmentation.
export function sebum(strength, next, { melanin }) {
  const seed = Math.floor(next() * 1e6), shine = strength * (.32 - .06 * melanin / (1 + melanin));
  return [['forehead', 48, 26], ['nose', 17, 31], ['chin', 23, 14]].map(([on, a, b]) =>
    [{ on, ahead: true }, 1.22 * max(a, b), (x, y, out) => {
      const d = hypot(x / a, y / b);
      out[4] += shine * smooth(1.12, .23, d) * (.9 + .17 * noise(x / 8, y / 7, seed));
    }]);
}

// Cache only the two indices at the opening. The positions themselves follow
// skinning and the lip solver, including a turned head and a dropped jaw.
const openings = new WeakMap();
function lipPair(uv) {
  if (openings.has(uv)) return openings.get(uv);
  const nearest = [Infinity, Infinity], pair = [];
  for (let i = 0; i < uv.count; i++) {
    const sample = chartAt(uv, i);
    if (!sample) continue;
    const [distance, across, up] = sample, side = up < 0 ? 1 : 0;
    const error = hypot(distance - 2, 27 * across);
    if (error < nearest[side]) [nearest[side], pair[side]] = [error, i];
  }
  if (max(...nearest) > 10) throw new RangeError('This figure has no lip opening');
  openings.set(uv, pair);
  return pair;
}

/** Sample after posing. World metres, unit axes and relative emission, no particles. */
export function breathVapor(figure, options = {}) {
  expectOptions(options, ['temperatureC', 'exhale'], 'breath option');
  const { temperatureC, exhale } = options;
  finite(temperatureC, 'temperatureC');
  if (finite(exhale, 'exhale') < 0 || exhale > 1) throw new RangeError('Expected exhale from 0 to 1');
  const emission = exhale * smooth(10, -6, temperatureC);
  if (!emission) return null;
  const skin = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const uv = skin?.geometry.attributes.uv1;
  if (!uv || !figure.mouth) throw new RangeError('Expected a figure with a mouth');
  // SkinnedMesh updates its inverse bind matrix in updateMatrixWorld, even
  // if the renderer hasn't seen a change of parent since the previous pose.
  figure.root.parent?.updateWorldMatrix(true, false);
  figure.root.updateMatrixWorld(true);
  const [upper, lower] = lipPair(uv).map(i => skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld));
  const { bones, skeleton } = figure;
  const head = bones.head.matrixWorld.clone().multiply(skeleton.boneInverses[skeleton.bones.indexOf(bones.head)]);
  return { emission, position: upper.lerp(lower, .5), direction: new Vector3(0, 0, 1).transformDirection(head),
    up: new Vector3(0, 1, 0).transformDirection(head), openingMm: max(0, figure.mouth.opening) };
}
