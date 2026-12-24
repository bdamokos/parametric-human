// The tongue. Its four joints follow a curve through named postures. A posture
// is a place in the mouth, not an angle, so its contact survives any opening of
// the jaw and any face. Where the tongue meets teeth, palate or floor it
// flattens against them.
import { BufferAttribute, Matrix4, Vector3 } from 'three';
import { releaseShared, shareGeometry } from '../geometry.mjs';
import { smooth } from './lips.mjs';

const { abs, max, min, hypot } = Math;
const YIELD = 2.6, SLIDE = 1.2; // mm
const UP = ['alveolar', 'sibilant', 'postalveolar', 'retroflex', 'click'];
const CHAIN = ['tongue_01', 'tongue_02', 'tongue_03', 'tongue_04'];

// Joints from the root to the tip as [backwards from the upper incisors, up from
// their edge] in mm. `touch` places the back of the tongue at one or more
// points of the curve that far below the roof of the mouth. A `free` posture
// rides on the jaw by that share, or by one for each joint, the others are held to
// the skull. A tip with no work of its own rests behind the lower teeth.
// Articulation places follow Ladefoged and Johnson, A Course in Phonetics.
export const postures = {
  dental: { path: [[60, -9], [42, -1], [25, -1.6], [8, -4.6], [-5, -3.4]], touch: [4, 1.8, 1.5] },
  alveolar: { path: [[61, -9], [45, -2], [29, -2], [15, -1], [8, 5.6]], touch: [4, 0] },
  sibilant: { path: [[61, -9], [46, .5], [30.5, 4.6], [16.8, 8.4], [9.6, 5]], touch: [3, 1.1] },
  postalveolar: { path: [[62, -8.5], [47.5, 1.5], [32.5, 8], [20.5, 10.6], [12.6, 6.4]], touch: [3, 1.6] },
  palatal: { path: [[60, -8], [45, 4.4], [29.5, 9.6], [17.4, 2.6], [9.8, -5.4]], touch: [2, 2], free: [0, 0, 0, .4, 1] },
  velar: { path: [[63, -5], [47, 8], [31.5, 3], [18.6, -2.6], [10.4, -5.6]], touch: [1, 0], free: [0, 0, 0, .6, 1] },
  retroflex: { path: [[62, -9], [47.5, -1.5], [32, -1.6], [19.4, 4.2], [22.4, 14.4]], touch: [4, 0] },
  click: { path: [[63, -5], [47, 8], [32, 3], [18, 2], [10.8, 9]], touch: [[1, 0], [4, 0]] },
  click_dental: { path: [[63, -5], [47, 8], [31, 4], [15, 0], [3, .5]], touch: [1, -1.2] },
  low: { path: [[63, -12], [48.5, -9], [32.5, -8.2], [18.5, -6], [10, -6.8]], free: 1 },
  back: { path: [[65, -6], [51.5, 4.4], [35, .4], [20.4, -4.6], [12, -6]], free: [.6, .6, .6, .8, 1] },
  out: { path: [[54, -8], [33, -1.6], [11, -1.4], [-8, -3.4], [-18.5, -8.6]], free: .25 },
};

// Joints and mesh stay together through a rigid move: turn the rest direction
// of a segment to its new one and carry its start.
function carry(target, from, p, q) {
  const angle = Math.atan2(q[1], q[0]) - Math.atan2(from.dir[1], from.dir[0]);
  const c = Math.cos(angle), s = Math.sin(angle), [y, z] = from.at;
  return target.set(1, 0, 0, 0, 0, c, -s, p[0] - c * y + s * z, 0, s, c, p[1] - s * y - c * z, 0, 0, 0, 1);
}

export function createTongue({ figure, info, rests, posed, toMouth, frame, maps, fitted }) {
  const { skeleton, lod } = figure, { above } = info;
  const joint = CHAIN.map(name => new Vector3().setFromMatrixPosition(rests[name]).applyMatrix4(toMouth));
  const line = [...joint, info.tip.clone().applyMatrix4(toMouth)].map(p => [p.y, p.z]);
  const segments = CHAIN.map((_, k) => ({ at: line[k], dir: [line[k + 1][0] - line[k][0], line[k + 1][1] - line[k][1]] }));
  const full = segments.reduce((sum, { dir }) => sum + hypot(...dir), 0);
  const roof = a => maps.upper.edge.at(0, a);
  const shapes = Object.fromEntries(Object.entries(postures).map(([name, { path, touch, free = 0 }]) => {
    const own = path.map(p => p.slice());
    for (const [k, gap, a = own[k][0]] of touch ? [touch].flat(+Array.isArray(touch[0])) : []) {
      const height = roof(a);
      if (height === height) own[k][1] = height - above[k] - gap;
      else own[k][1] = -above[k] - gap;
    }
    return [name, { path: own, free: own.map((_, k) => free[k] ?? free) }];
  }));

  const cleanup = [], meshes = [];
  for (const mesh of new Set(lod.flat())) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes, ids = [];
    if (!mesh.isSkinnedMesh || !['Human_tongue', 'Human_mouth'].includes(mesh.material.name)) continue;
    // The jaw carries the underside.
    const slots = [...CHAIN, 'jaw'].map(name => skeleton.bones.findIndex(b => b.name === name));
    const weights = [];
    for (let i = 0; i < skinIndex.count; i++) {
      const own = [0, 0, 0, 0, 0];
      for (let j = 0; j < 4; j++) {
        const k = slots.indexOf(skinIndex.getComponent(i, j));
        if (k >= 0) own[k] += skinWeight.getComponent(i, j);
      }
      if (own[0] + own[1] + own[2] + own[3] > .02) {
        ids.push(i);
        weights.push(...own);
      }
    }
    // The chart runs around the tongue and along it, so it tells where the floor of
    // the mouth is drawn up when the tip rises.
    const { uv } = mesh.geometry.attributes, drawn = Float32Array.from(ids, i => mesh.material.name === 'Human_tongue'
      ? smooth(.2, -.7, Math.sin(2 * Math.PI * uv.getX(i))) * smooth(.95, .8, 1.14 * (1 - uv.getY(i)) - .13) : 0);
    const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source), positions = fitted(mesh);
    const base = source.attributes.position.array, position = new BufferAttribute(base.slice(), 3);
    geometry.setAttribute('position', position);
    cleanup.push(() => {
      mesh.geometry = source;
      releaseShared(geometry, source);
    });
    const rest = new Float64Array(3 * ids.length), p = new Vector3();
    ids.forEach((i, v) => p.fromArray(positions, 3 * i).applyMatrix4(toMouth).toArray(rest, 3 * v));
    meshes.push({ ids, drawn, weights: Float32Array.from(weights), rest, base, position });
  }

  const moves = CHAIN.map(() => new Matrix4()), linear = frame.elements;
  // Half the inside of the upper and lower row at each depth.
  const walls = Object.fromEntries(['upper', 'lower'].map(jaw => {
    const list = [];
    for (let a = 0; a <= 56; a++) {
      const middle = maps[jaw].edge.at(0, max(a, 8));
      let x = 0;
      // The wall starts where the roof or floor has come most of the way.
      while (x < 32 && !(abs(maps[jaw].edge.at(x, a)) < min(3, .3 * abs(middle)))) x += .5;
      // The crowns bulge inwards below their edges.
      list.push(max(0, x - (jaw === 'lower' ? 3.4 : 1.2)));
    }
    return [jaw, list];
  }));

  const ridges = { upper: maps.upper.edge.widened(2, 3.5), lower: maps.lower.edge.widened(4, 3.5) };

  function solve(asked, jaw) {
    const e = jaw.elements, c = e[5], s = e[6], ty = e[13], tz = e[14];
    const onJaw = ([a, h]) => [c * a - s * h + ty, s * a + c * h + tz];
    const own = (a, h) => [c * (a - ty) + s * (h - tz), -s * (a - ty) + c * (h - tz)];
    let total = 0;
    for (const name in asked) {
      if (!shapes[name]) throw new RangeError('Unknown tongue posture ' + name);
      const w = asked[name];
      if (!(w >= 0 && w <= 1)) throw new RangeError('Expected tongue.' + name + ' from 0 to 1');
      total += w;
    }
    // A tongue with nothing to do sinks behind the lower teeth of a wide mouth.
    const sunk = smooth(.05, .2, Math.atan2(abs(s), c)) * max(0, 1 - total);
    const posture = sunk ? { ...asked, low: (asked.low ?? 0) + sunk } : asked;
    total += sunk;
    const share = total > 1 ? 1 / total : 1, points = line.map(p => onJaw(p).map(v => v * max(0, 1 - total)));
    for (const name in posture) {
      const w = posture[name] * share, { path, free } = shapes[name];
      if (w) path.forEach((p, k) => {
        const q = onJaw(p);
        points[k][0] += w * (p[0] + free[k] * (q[0] - p[0]));
        points[k][1] += w * (p[1] + free[k] * (q[1] - p[1]));
      });
    }
    // The root hangs on the jaw, whatever the front of the tongue does.
    const root = onJaw(line[0]);
    points[0] = points[0].map((v, i) => .35 * v + .65 * root[i]);
    // The tongue keeps its length within what the muscle can give.
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1], b = points[k], rest = hypot(...segments[k - 1].dir);
      const dy = b[0] - a[0], dz = b[1] - a[1], length = hypot(dy, dz) || 1;
      const limit = min(1.75 * rest, max(.7 * rest, length));
      if (k > 1 && limit !== length) points[k] = [a[0] + dy * limit / length, a[1] + dz * limit / length];
    }
    // The free tip does not stretch. Bring its joint along, so that it arrives.
    const [q3, q4] = points.slice(3), reach = hypot(...segments[3].dir) / (hypot(q4[0] - q3[0], q4[1] - q3[1]) || 1);
    points[3] = q3.map((v, i) => q4[i] + (v - q4[i]) * reach);
    // A longer tongue is a narrower one.
    const long = points.slice(1).reduce((sum, p, k) => sum + hypot(p[0] - points[k][0], p[1] - points[k][1]), 0);
    const narrow = min(1.06, max(.8, (full / long) ** .7));
    for (let k = 0; k < CHAIN.length; k++) {
      const p = points[k], q = points[k + 1];
      carry(moves[k], segments[k], p, [q[0] - p[0], q[1] - p[1]]);
      // From the frame of the mouth to bind space.
      posed[CHAIN[k]].multiplyMatrices(frame, moves[k]).multiply(toMouth);
    }
    const lifted = min(1, UP.reduce((sum, name) => sum + (posture[name] ?? 0), 0) * share);
    let contact = 0;
    for (const item of meshes) {
      const { ids, drawn, weights, rest, base, position } = item, { array } = position;
      let changed = false;
      for (let v = 0; v < ids.length; v++) {
        let ay = 0, az = 0, by = 0, bz = 0, y = 0, z = 0, sum = 0;
        const wide = rest[3 * v], x = wide * narrow, ry = rest[3 * v + 1], rz = rest[3 * v + 2];
        for (let k = 0; k < 5; k++) {
          const w = weights[5 * v + k];
          if (!w) continue;
          const m = (moves[k] ?? jaw).elements;
          ay += w * m[5]; az += w * m[9]; by += w * m[6]; bz += w * m[10];
          y += w * (m[5] * ry + m[9] * rz + m[13]);
          z += w * (m[6] * ry + m[10] * rz + m[14]);
          sum += w;
        }
        y /= sum; z /= sum;
        const y0 = y, z0 = z, held = lifted * drawn[v];
        if (held) {
          y += held * (e[5] * ry + e[9] * rz + e[13] - y);
          z += held * (e[6] * ry + e[10] * rz + e[14] - z);
        }
        // Up to the side it gives way to a row of teeth, or it is squeezed flat
        // where only the tips of the teeth reach it.
        let nx = x, ny = y, nz = z;
        const side = x < 0 ? -1 : 1, room = wall(walls.upper, y);
        const roof = ridges.upper.at(x, y);
        // Between the two it slides over, so that slow speech stays smooth.
        const aside = smooth(3, 6, y) * smooth(room - 3, room, abs(x)) * smooth(YIELD - SLIDE, YIELD + SLIDE, z - roof);
        nz = min(z, roof - .05 || z);
        if (aside) {
          const free = side * min(abs(x), room), beside = maps.upper.edge.at(free, y);
          nx += aside * (free - x);
          nz += aside * (min(z, beside - .05 || z) - nz);
        }
        const [oy, oz] = own(y, nz), low = wall(walls.lower, oy);
        let bed = oy < 52 ? ridges.lower.at(nx, oy) : NaN;
        const inwards = smooth(3, 6, oy) * smooth(low - 4.5, low - 2, abs(nx)) * smooth(YIELD - SLIDE / 2, YIELD + SLIDE / 2, bed - oz);
        if (inwards) {
          const free = side * min(abs(nx), low), floor = maps.lower.edge.at(free, oy);
          nx += inwards * (free - nx);
          bed += inwards * (max(floor, -9) - bed) || 0;
        }
        // The floor of the mouth is as soft as the tongue.
        const rise = (bed + .05 - oz) * smooth(-9, -5, bed);
        if (rise > 0) {
          ny -= s * rise;
          nz += c * rise;
        }
        const i = 3 * ids[v];
        let dx = nx - wide, dy = 0, dz = 0;
        if (ny !== y0 || nz !== z0) {
          // Undo the skinning of the correction.
          const det = ay * bz - az * by, ey = ny - y0, ez = nz - z0;
          if (abs(det) > .05) {
            dy = (bz * ey - az * ez) / det * sum;
            dz = (ay * ez - by * ey) / det * sum;
          }
          if (ny !== y || nz !== z) contact++;
        }
        for (let q = 0; q < 3; q++) {
          const value = Math.fround(base[i + q] + linear[q] * dx + linear[4 + q] * dy + linear[8 + q] * dz);
          if (array[i + q] !== value) {
            array[i + q] = value;
            changed = true;
          }
        }
      }
      if (changed) position.needsUpdate = true;
    }
    return { points, contact };
  }
  return { solve, meshes, dispose: () => cleanup.reverse().forEach(f => f()) };
}

function wall(list, a) {
  const q = min(list.length - 1.001, max(0, a)), i = q | 0;
  return list[i] + (q - i) * (list[i + 1] - list[i]);
}
