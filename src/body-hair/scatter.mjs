// Hairs on a skin mesh. Each one stands on a triangle of the resting body and
// takes the joints of that spot, so it moves with the skin by itself.
import { Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { bodyChart } from './chart.mjs';

const { abs, exp, floor, hypot, max, min, PI, round, sin, sqrt } = Math;
/** Repeatable numbers from 0 to 1. */
export const random = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

/** Smooth noise about 0 on points in space, mostly within -1 to 1, with bumps of about `size` metres. */
export function noise(next, size) {
  const waves = Array.from({ length: 6 }, () => {
    const up = 2 * next() - 1, turn = 2 * PI * next(), out = sqrt(1 - up * up), rate = PI / size * (.7 + .8 * next());
    return [out * Math.cos(turn) * rate, up * rate, out * sin(turn) * rate, 2 * PI * next()];
  });
  return ({ x, y, z }) => waves.reduce((sum, [a, b, c, d]) => sum + sin(a * x + b * y + c * z + d), 0) / 2.2;
}

/** The skin at rest: points and normals of every vertex, with the shape of the figure in them. */
export function restingSkin(mesh) {
  const { geometry } = mesh, points = fittedPositions(mesh), normals = new Float32Array(points.length), index = (geometry.userData.fullIndex ?? geometry.index).array;
  for (let k = 0; k < index.length; k += 3) {
    const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2];
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2], vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      normals[i] += x;
      normals[i + 1] += y;
      normals[i + 2] += z;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const size = hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    for (let j = 0; j < 3; j++) normals[i + j] /= size;
  }
  return { points, normals };
}

// How close cloth lies over each vertex, from 0 to 1. Hair lies flat under it.
function clothOver(garments, points, normals, needed) {
  const over = new Float32Array(points.length / 3), size = .014, cells = new Map(), key = (x, y, z) => x + 4096 * (y + 4096 * z);
  for (const mesh of garments) {
    const p = fittedPositions(mesh);
    for (let i = 0; i < p.length; i += 3) {
      const id = key(floor(p[i] / size) + 2048, floor(p[i + 1] / size) + 2048, floor(p[i + 2] / size) + 2048);
      if (!cells.has(id)) cells.set(id, []);
      cells.get(id).push(p[i], p[i + 1], p[i + 2]);
    }
  }
  if (cells.size) for (let v = 0; v < over.length; v++) {
    if (!needed[v]) continue;
    const [x, y, z] = [points[3 * v], points[3 * v + 1], points[3 * v + 2]], [a, b, c] = [x, y, z].map(value => floor(value / size) + 2048);
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
      const cell = cells.get(key(a + i, b + j, c + k));
      if (cell) for (let q = 0; q < cell.length; q += 3) {
        const dx = cell[q] - x, dy = cell[q + 1] - y, dz = cell[q + 2] - z, high = dx * normals[3 * v] + dy * normals[3 * v + 1] + dz * normals[3 * v + 2];
        if (high < -.002 || dx * dx + dy * dy + dz * dz - high * high > 1.2e-4) continue;
        over[v] = max(over[v], 1 - max(0, high - .006) / .008);
      }
    }
  }
  return over;
}

/** What is known of each hair, one array to a property. Lengths in metres, directions on the resting body. */
const COLUMNS = { root: 3, normal: 3, flow: 3, lift: 1, bend: 1, length: 1, width: 1, tone: 1, white: 1, curl: 1, phase: 1, taper: 1, key: 1, joints: 4, weights: 4, corners: 3, share: 3 };

/**
 * Scatter hairs over what shows of a skin mesh. `kinds` lists
 * `{ grow, coarse }`. `grow(spot)` returns nothing on bare skin, or
 * `{ density, length, width, flow, lift, curl, tone, white, taper }`: hairs per square
 * centimetre, millimetres, a direction, and shares from 0 to 1. `most` is the greatest
 * number of hairs: beyond that they get fewer and wider.
 */
export function* scatter(mesh, skeleton, kinds, { seed = 0, most = 120000, garments = [], exclude } = {}) {
  const { points, normals } = restingSkin(mesh), { geometry } = mesh, { position, skinIndex, skinWeight } = geometry.attributes, index = geometry.index.array, count = points.length / 3;
  const chart = bodyChart(skeleton, points, normals, geometry.attributes), next = random(seed ^ 0x2b0d7), size = skinIndex.itemSize;
  const p = new Vector3(), n = new Vector3(), flow = new Vector3(), side = new Vector3(), bones = [], amounts = [];
  const at = i => {
    bones.length = amounts.length = 0;
    for (let j = 0; j < size; j++) {
      bones.push(skinIndex.getComponent(i, j));
      amounts.push(skinWeight.getComponent(i, j));
    }
    const spot = chart(p.fromArray(points, 3 * i), n.fromArray(normals, 3 * i), bones, amounts);
    spot.base.fromBufferAttribute(position, i);
    return spot;
  };
  yield;
  const shown = new Uint8Array(count), swirl = noise(next, .05), eddy = noise(next, .014);
  for (const i of index) shown[i] = 1;
  const densities = kinds.map(() => new Float32Array(count));
  for (let i = 0; i < count; i++) {
    if (!(i % 4096)) yield;
    if (!shown[i] || exclude?.(i)) continue;
    const spot = at(i);
    kinds.forEach(({ grow }, k) => { densities[k][i] = grow(spot)?.density ?? 0; });
  }
  const bearing = shown.map((_, i) => +densities.some(list => list[i] > 0)), over = clothOver(garments, points, normals, bearing);
  yield;
  // The expected number decides how many of them stay.
  const areas = new Float32Array(index.length / 3), expected = kinds.map(() => 0);
  for (let f = 0; f < areas.length; f++) {
    const [a, b, c] = [3 * index[3 * f], 3 * index[3 * f + 1], 3 * index[3 * f + 2]];
    if (!bearing[a / 3] && !bearing[b / 3] && !bearing[c / 3]) continue;
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2], vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    areas[f] = 5e3 * hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    kinds.forEach((_, k) => { expected[k] += areas[f] * (densities[k][a / 3] + densities[k][b / 3] + densities[k][c / 3]) / 3; });
  }
  // Chance adds a few hairs to the number expected, and `most` holds.
  most *= .98;
  // Coarse hair comes first and takes up to two thirds of the room.
  const wanted = expected.reduce((sum, n, k) => sum + (kinds[k].coarse ? n : 0), 0), coarse = min(1, .68 * most / (wanted || 1)), rest = expected.reduce((sum, n) => sum + n, 0) - wanted;
  const fine = min(1, (most - wanted * coarse) / (rest || 1));
  const hairs = { count: 0, coarse: 0 }, rows = [], mix = new Map();
  for (const [k, { grow, coarse: first }] of kinds.entries()) {
    const kept = first ? coarse : fine, own = densities[k], wider = min(1.6, kept ** -.5);
    for (let f = 0; f < areas.length; f++) {
      if (!(f % 8192)) yield;
      const t = [index[3 * f], index[3 * f + 1], index[3 * f + 2]], high = 1.12 * max(own[t[0]], own[t[1]], own[t[2]]);
      if (!high || !areas[f]) continue;
      const number = areas[f] * high * kept;
      for (let m = floor(number) + (next() < number % 1 ? 1 : 0); m > 0; m--) {
        let v = next(), w = next();
        if (v + w > 1) [v, w] = [1 - v, 1 - w];
        const share = [1 - v - w, v, w];
        if (exclude?.(t[0], t[1], t[2], ...share)) continue;
        p.set(0, 0, 0);
        n.set(0, 0, 0);
        mix.clear();
        let cloth = 0;
        for (let c = 0; c < 3; c++) {
          const i = t[c];
          p.addScaledVector(side.fromArray(points, 3 * i), share[c]);
          n.addScaledVector(side.fromArray(normals, 3 * i), share[c]);
          cloth += share[c] * over[i];
          for (let j = 0; j < size; j++) {
            const amount = share[c] * skinWeight.getComponent(i, j), bone = skinIndex.getComponent(i, j);
            if (amount) mix.set(bone, (mix.get(bone) ?? 0) + amount);
          }
        }
        n.normalize();
        const spot = chart(p, n, [...mix.keys()], [...mix.values()]);
        spot.base.set(0, 0, 0);
        for (let c = 0; c < 3; c++) spot.base.addScaledVector(side.fromBufferAttribute(position, t[c]), share[c]);
        const hair = grow(spot);
        if (!hair || next() * high > hair.density) continue;
        // Hairs wander off the common way, neighbours together and each a little by itself.
        flow.copy(hair.flow).addScaledVector(n, -hair.flow.dot(n)).normalize();
        side.crossVectors(n, flow);
        const stray = .34 * swirl(p) + .26 * eddy(p) + .55 * (next() + next() + next() - 1.5) * (hair.stray ?? 1);
        flow.multiplyScalar(Math.cos(stray)).addScaledVector(side, sin(stray));
        const four = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = four.reduce((all, [, weight]) => all + weight, 0);
        while (four.length < 4) four.push([0, 0]);
        const lift = (hair.lift ?? .3) * (.55 + .9 * next()), length = .001 * hair.length;
        rows.push({
          root: p.toArray(), normal: n.toArray(), flow: flow.toArray(), lift: min(1, lift * (1 - .92 * cloth)), bend: .7 * (next() + next() - 1) * min(1, 200 * length), length: length * (1 - .35 * cloth), width: .001 * hair.width * wider,
          tone: (hair.tone ?? 1) * (.78 + .44 * next()), white: hair.white ?? 0, curl: hair.curl ?? 0, phase: next(), taper: hair.taper ?? 1,
          key: first ? next() : 1 + 3 * next(), joints: four.map(([bone]) => bone), weights: four.map(([, weight]) => weight / sum), corners: t, share,
        });
      }
    }
  }
  yield;
  // The first ones of the list are a fair sample of all, for a figure further away.
  rows.sort((a, b) => a.key - b.key);
  hairs.count = rows.length;
  hairs.coarse = rows.reduce((sum, { key }) => sum + (key < 1), 0);
  for (const [name, width] of Object.entries(COLUMNS)) {
    const column = hairs[name] = name === 'joints' ? new Uint16Array(4 * rows.length) : name === 'corners' ? new Uint32Array(3 * rows.length) : new Float32Array(width * rows.length);
    if (width === 1) rows.forEach((row, i) => { column[i] = row[name]; });
    else rows.forEach((row, i) => column.set(row[name], width * i));
  }
  hairs.points = points;
  return hairs;
}

/** How far a hair rises, bows and curls: metres along the skin, off it and to the side, `s` from root to tip. The shader has the same curve. */
export function curve(s, length, lift, bend, curl, phase, out) {
  const tight = max(0, 2 * curl - 1), turns = curl * (.72 + .28 * tight) * min(2.6, 130 * length), size = length * curl * (.2 + .12 * tight) / (1 + turns), turn = 2 * PI * (phase + turns * s), start = 2 * PI * phase, grown = min(1, 4 * s);
  out[0] = length * s * (1 - .3 * lift) * (1 - .3 * curl - .3 * tight) + size * (sin(turn) - sin(start)) * (.5 + .5 * tight) * grown;
  out[1] = length * lift * s * (1 - .55 * s) + size * (1 - Math.cos(turn - start)) * .5 * grown;
  out[2] = length * bend * s * s + (bend < 0 ? -size : size) * (Math.cos(turn) - Math.cos(start)) * grown;
  return out;
}

/** The hairs as curves for an exporter, bound to the resting body. */
export function curves(hairs, { from = 0, to = hairs.count, steps = 6 } = {}) {
  const count = to - from, points = new Float32Array(3 * count * (steps + 1)), radius = new Float32Array(count * (steps + 1)), at = [0, 0, 0];
  let k = 0;
  for (let i = from; i < to; i++) {
    const { root, normal, flow, lift, bend, length, width, curl, phase, taper } = hairs, j = 3 * i;
    const sx = normal[j + 1] * flow[j + 2] - normal[j + 2] * flow[j + 1], sy = normal[j + 2] * flow[j] - normal[j] * flow[j + 2], sz = normal[j] * flow[j + 1] - normal[j + 1] * flow[j];
    for (let step = 0; step <= steps; step++, k++) {
      const s = step / steps;
      curve(s, length[i], lift[i], bend[i], curl[i], phase[i], at);
      at[1] -= .0002 * (1 - min(1, 4 * s));
      points[3 * k] = root[j] + flow[j] * at[0] + normal[j] * at[1] + sx * at[2];
      points[3 * k + 1] = root[j + 1] + flow[j + 1] * at[0] + normal[j + 1] * at[1] + sy * at[2];
      points[3 * k + 2] = root[j + 2] + flow[j + 2] * at[0] + normal[j + 2] * at[1] + sz * at[2];
      radius[k] = .5 * width[i] * (1 - .88 * taper[i] * s ** 4);
    }
  }
  return { space: 'bind', points, counts: new Uint32Array(count).fill(steps + 1), radius };
}
