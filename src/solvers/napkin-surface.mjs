// Orthographic depth of the visible triangles, seen from above the knees
// or along the face normal. Keep the triangles so even a narrow ridge between
// samples (a seam, the edge of a nostril) participates in contact.
import { Quaternion, Vector3 } from 'three';
import { ACROSS, DOWN, offset } from '../shared/napkin.mjs';
import { clamp } from './vectors.mjs';

const v = (...a) => new Vector3(...a);
const at = b => b.getWorldPosition(v());
const bin = x => Math.floor(x * 100);
const key = (i, j) => i + j * 1024;

function projection() {
  const bins = new Map();
  function add(points, corners) {
    for (let k = 0; k < corners.length; k += 3) {
      const a = points[corners[k]], b = points[corners[k + 1]], c = points[corners[k + 2]];
      if (!a || !b || !c) continue;
      const u = b.clone().sub(a), w = c.clone().sub(a), area = u.x * w.y - u.y * w.x;
      if (Math.abs(area) < 1e-12) continue;
      const triangle = { a, u, w, area };
      for (let i = bin(Math.min(a.x, b.x, c.x)); i <= bin(Math.max(a.x, b.x, c.x)); i++)
        for (let j = bin(Math.min(a.y, b.y, c.y)); j <= bin(Math.max(a.y, b.y, c.y)); j++) {
          const id = key(i, j);
          if (!bins.has(id)) bins.set(id, []);
          bins.get(id).push(triangle);
        }
    }
  }
  function sample(x, y) {
    let high = -Infinity;
    for (const { a, u, w, area } of bins.get(key(bin(x), bin(y))) ?? []) {
      const s = ((x - a.x) * w.y - (y - a.y) * w.x) / area, t = ((y - a.y) * u.x - (x - a.x) * u.y) / area;
      if (s >= 0 && t >= 0 && s + t <= 1) high = Math.max(high, a.z + s * u.z + t * w.z);
    }
    return high;
  }
  return { add, sample };
}

function depth(human, project, joint, accept) {
  const { add, sample } = projection(), use = human.skeleton.bones.map(b => joint.test(b.name));
  for (const mesh of human.lod[0]) {
    const { index, attributes: { skinIndex, skinWeight } } = mesh.geometry;
    if (!index || !skinIndex || mesh.skeleton !== human.skeleton || !accept(mesh.material.name)) continue;
    const points = [], corners = index.array;
    for (let i = 0; i < skinIndex.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) if (use[skinIndex.getComponent(i, k)]) sum += skinWeight.getComponent(i, k);
      if (sum > .1) points[i] = project(mesh.getVertexPosition(i, v()).applyMatrix4(mesh.matrixWorld));
    }
    add(points, corners);
  }
  return sample;
}

// Project the offered palm in its own frame. Unlike a plane through one
// knuckle, this lets the paper slide off the fingertips and fall past the heel.
export function palmOf(skin, scale) {
  const { add, sample } = projection(), { along, normal, radial } = skin.model.palm;
  const project = p => v(p.dot(along), p.dot(radial), p.dot(normal)).multiplyScalar(scale);
  const points = Array.from({ length: skin.count }, (_, i) => project(v().fromArray(skin.posed, 3 * i)));
  add(points, skin.corners);
  // A taut fold bridges the webs. Bound the slope across the palm so that
  // a material point cannot drop into a gap and snap up at the next finger.
  const step = .0025 * scale;
  const low = points.reduce((a, p) => a.min(p), points[0].clone()), high = points.reduce((a, p) => a.max(p), points[0].clone());
  const nx = Math.ceil((high.x - low.x) / step) + 1, ny = Math.ceil((high.y - low.y) / step) + 1;
  const h = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[i + nx * j] = sample(low.x + i * step, low.y + j * step);
  // It sags the more the wider the gap, so nothing spans fingers and thumb.
  const span = new Uint8Array(nx * ny);
  const raise = (k, from) => {
    const height = h[from] - step * Math.min(2.2, .48 + .17 * span[from]);
    if (height > h[k]) { h[k] = height; span[k] = Math.min(255, span[from] + 1); }
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 1; i < nx; i++) raise(i + j * nx, i - 1 + j * nx);
    for (let i = nx - 2; i >= 0; i--) raise(i + j * nx, i + 1 + j * nx);
  }
  for (let k = nx; k < h.length; k++) raise(k, k - nx);
  for (let k = h.length - nx - 1; k >= 0; k--) raise(k, k + nx);
  // Past the edge of the hand nothing holds the sheet up, and it falls away.
  const cover = p => {
    const x = (p.x - low.x) / step, y = (p.y - low.y) / step;
    const a = clamp(x, 0, nx - 1), b = clamp(y, 0, ny - 1);
    const i = Math.min(nx - 2, Math.floor(a)), j = Math.min(ny - 2, Math.floor(b));
    const row = k => h[i + k * nx] * (1 - a + i) + h[i + 1 + k * nx] * (a - i);
    return row(j) * (1 - b + j) + row(j + 1) * (b - j) - 2.2 * step * (Math.abs(x - a) + Math.abs(y - b));
  };
  return (position, quaternion) => {
    const back = quaternion.clone().invert(), up = normal.clone().applyQuaternion(quaternion);
    return p => {
      const q = project(p.clone().sub(position).applyQuaternion(back).divideScalar(scale));
      const height = cover(q) + .0035;
      if (q.z < height) p.addScaledVector(up, height - q.z);
      return p;
    };
  };
}

// The origin between the eyes and the axes of the skull move together during
// the nod. Find the peaks of lips and nose in separate bands round the mouth.
export function faceOf(human) {
  const { bones, skeleton } = human, { eye_l, eye_r, tongue_04, head } = bones;
  const eyes = at(eye_l).lerp(at(eye_r), .5), width = at(eye_l).distanceTo(eyes);
  const local = head.worldToLocal(eyes.clone());
  const bind = new Quaternion();
  skeleton.boneInverses[skeleton.bones.indexOf(head)].clone().invert().decompose(v(), bind, v());
  const turn = () => head.getWorldQuaternion(new Quaternion()).multiply(bind.clone().invert());
  const back = turn().invert(), project = p => p.sub(eyes).applyQuaternion(back);
  const tall = -project(at(tongue_04)).y;
  const skin = depth(human, project, /^(head|jaw|eye_)/, name => name === 'Human_skin');
  function peak(low, high) {
    let y = low;
    for (let h = low; h <= high; h += .0005) if (skin(0, h) > skin(0, y)) y = h;
    if (!Number.isFinite(skin(0, y))) throw RangeError('Napkins need the skin of an adult face');
    return y;
  }
  return { skin, lips: peak(-1.11 * tall, -.89 * tall), nose: peak(-.79 * tall, -.22 * tall), width,
    frame: () => ({ origin: head.localToWorld(local.clone()), turn: turn() }) };
}

export function lapOf(human, origin, turn, scale, paper) {
  const back = turn.clone().invert(), local = p => p.sub(origin).applyQuaternion(back);
  const high = depth(human, p => {
    const { x, y, z } = local(p);
    return v(x, z, y);
  }, /^(thigh|calf|pelvis|spine_01)/, name => name === 'Human_skin' || name.startsWith('Garment_'));
  const knees = ['l', 'r'].map(s => local(at(human.bones['calf_' + s])));
  const knee = Math.min(...knees.map(p => p.z));
  const far = knee + (paper ? .088 : .101) * scale;
  if (knee < .21 * scale) throw RangeError('Lap placement needs a seat with the knees in front');
  // A shirt or the abdomen can project farther than the hip. Begin beyond
  // the last such overhang so the rear hem cannot catch on it on the way down.
  let near = .4 * knee;
  for (let z = near; z < .69 * knee; z += .003 * scale) {
    for (let i = -16; i <= 16; i++) if (high(i * .01 * scale, z) > .166 * scale) {
      near = z + .012 * scale;
      break;
    }
  }
  const half = clamp(Math.max(...knees.map(p => Math.abs(p.x))) + .105 * scale, .216 * scale, .262 * scale);
  // A row under tension bridges the gap between the thighs. Relax the slope
  // over unsupported edges too, with a stiffer bend for a sheet of paper.
  const rows = [], dx = 2 * half / ACROSS;
  for (let j = 0; j <= DOWN; j++) {
    const z = near + (far - near) * j / DOWN, floor = [];
    for (let i = 0; i <= ACROSS; i++) {
      const x = i * dx - half;
      floor.push(Math.max(-.04 * scale, high(x, z)) + .0045 * scale);
    }
    const row = floor.slice();
    for (let i = 1; i <= ACROSS; i++) row[i] = Math.max(row[i], row[i - 1] - dx);
    for (let i = ACROSS - 1; i >= 0; i--) row[i] = Math.max(row[i], row[i + 1] - dx);
    for (let pass = 0; pass < (paper ? 80 : 40); pass++) {
      const copy = row.slice();
      for (let i = 1; i < ACROSS; i++) row[i] = Math.max(floor[i], (copy[i - 1] + copy[i + 1]) / 2 - .00012);
    }
    rows.push(row);
  }
  // Beyond the knees the hem can hang. Carry the weight across the
  // front of each knee and limit the bend at the last supported row.
  const dz = (far - near) / DOWN;
  for (let i = 0; i <= ACROSS; i++) {
    for (let j = 1; j <= DOWN; j++) rows[j][i] = Math.max(rows[j][i], rows[j - 1][i] - 1.45 * dz);
    for (let j = DOWN - 1; j >= 0; j--) rows[j][i] = Math.max(rows[j][i], rows[j + 1][i] - dz);
  }
  for (let pass = 0; pass < 12; pass++) {
    for (let i = 0; i <= ACROSS; i++) {
      const strip = rows.map(row => row[i]);
      for (let j = 1; j < DOWN; j++) rows[j][i] = Math.max(strip[j], (strip[j - 1] + strip[j + 1]) / 2 - .00015);
    }
  }
  return { near, far, half, high, rows };
}

// Height of the rendered triangles at a fingertip, including the raised hem.
export function onSheet(positions, frame) {
  const back = frame.turn.clone().invert();
  const local = p => p.sub(frame.origin).applyQuaternion(back);
  const a = local(v().fromArray(positions)), b = local(v().fromArray(positions, offset(ACROSS, DOWN)));
  return p => {
    const q = local(p);
    const x = clamp(ACROSS * (q.x - a.x) / (b.x - a.x), 0, ACROSS);
    const z = clamp(DOWN * (q.z - a.z) / (b.z - a.z), 0, DOWN);
    const i = Math.min(ACROSS - 1, Math.floor(x)), j = Math.min(DOWN - 1, Math.floor(z)), u = x - i, w = z - j;
    const h = (di, dj) => positions[offset(i + di, j + dj) + 1];
    return (1 - Math.max(u, w)) * h(0, 0) + Math.min(u, w) * h(1, 1)
      + Math.abs(u - w) * (u > w ? h(1, 0) : h(0, 1)) - frame.origin.y - q.y;
  };
}
