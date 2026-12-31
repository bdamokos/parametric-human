// A sleeve gives way under a hand that lies on it. Both are charted round the
// line from the shoulder to the elbow: how far out the sleeve reaches and how
// near the hand comes, at each place along the arm and round it.
import { Vector3 } from 'three';
import { createBodyEnvelope, thickness } from './body-envelope.mjs';
import { skinner } from './posed-points.mjs';

const { min, max, hypot, floor, PI } = Math;
const clamp = (x, low, high) => min(high, max(low, x)), step = (x, low, high) => { const u = clamp((x - low) / (high - low), 0, 1); return u * u * (3 - 2 * u); };
// Cells along the arm and round it, about 4 mm wide on a sleeve.
const ROWS = 84, SECTORS = 96;
// Metres between the hand and the sleeve below it, how steeply the cloth rises
// beside it, and how much of its room above the arm it can give.
const GAP = .0012, SLOPE = .55, GIVE = .85;
const upper = /^upperarm/, digits = /^(hand|thumb|index|middle|ring|pinky)_/;

const at = (skeleton, name, out) => out.setFromMatrixPosition(skeleton.getBoneByName(name).matrixWorld);
// The frame of an upper arm, turned so that `towards` is straight out.
function frameOf(skeleton, s, towards) {
  const from = at(skeleton, 'upperarm_' + s, new Vector3()), y = at(skeleton, 'lowerarm_' + s, new Vector3()).sub(from), long = y.length();
  y.divideScalar(long);
  const x = towards.clone().sub(from);
  x.addScaledVector(y, -x.dot(y)).normalize();
  return { from, x, y, z: x.clone().cross(y), long };
}
function chart({ from, x, y, z, long }, points, out = new Float64Array(points.length)) {
  for (let i = 0; i < points.length; i += 3) {
    const a = points[i] - from.x, b = points[i + 1] - from.y, c = points[i + 2] - from.z;
    const u = a * x.x + b * x.y + c * x.z, w = a * z.x + b * z.y + c * z.z;
    out[i] = (a * y.x + b * y.y + c * y.z) / long;
    out[i + 1] = Math.atan2(w, u);
    out[i + 2] = hypot(u, w);
  }
  return out;
}
const row = t => t * (ROWS - 1), sector = a => (a / (2 * PI) + .5) * SECTORS;
// Fill the cells below each triangle with the furthest or the nearest it comes.
function draw(places, faces, table, nearest) {
  for (let k = 0; k < faces.length; k += 3) {
    const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
    const t0 = row(places[a]), t1 = row(places[b]), t2 = row(places[c]), s0 = sector(places[a + 1]);
    // Straight on over the back, where the sectors begin again.
    const near = i => { const s = sector(places[i + 1]); return s - SECTORS * Math.round((s - s0) / SECTORS); }, s1 = near(b), s2 = near(c);
    const low = max(0, Math.ceil(min(t0, t1, t2))), high = min(ROWS - 1, floor(max(t0, t1, t2)));
    if (low > high) continue;
    const area = (t1 - t0) * (s2 - s0) - (t2 - t0) * (s1 - s0);
    if (Math.abs(area) < 1e-9) continue;
    const left = Math.ceil(min(s0, s1, s2)), right = floor(max(s0, s1, s2));
    for (let i = low; i <= high; i++) for (let j = left; j <= right; j++) {
      const v = ((i - t0) * (s2 - s0) - (t2 - t0) * (j - s0)) / area, w = ((t1 - t0) * (j - s0) - (i - t0) * (s1 - s0)) / area;
      if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) continue;
      const r = places[a + 2] + v * (places[b + 2] - places[a + 2]) + w * (places[c + 2] - places[a + 2]), cell = i * SECTORS + (j % SECTORS + SECTORS) % SECTORS;
      if (nearest ? r < table[cell] : r > table[cell]) table[cell] = r;
    }
  }
}
function read(table, t, a) {
  const u = clamp(row(t), 0, ROWS - 1.001), w = sector(a), i = floor(u), j = floor(w), p = u - i, q = w - j, m = (j % SECTORS + SECTORS) % SECTORS, n = (m + 1) % SECTORS;
  return (1 - p) * ((1 - q) * table[i * SECTORS + m] + q * table[i * SECTORS + n]) + p * ((1 - q) * table[(i + 1) * SECTORS + m] + q * table[(i + 1) * SECTORS + n]);
}

// The part of a mesh that hangs on some bones: its vertices and triangles.
function piece(mesh, name) {
  const { skeleton, geometry: { index, attributes: { skinIndex, skinWeight } } } = mesh, on = skeleton.bones.map(b => name.test(b.name)), ids = [], place = new Map();
  const share = (i, j) => on[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0;
  for (let i = 0; i < skinIndex.count; i++) if (share(i, 0) + share(i, 1) + share(i, 2) + share(i, 3) > .5) {
    place.set(i, ids.length);
    ids.push(i);
  }
  if (!ids.length) return null;
  const faces = [], { array } = index;
  for (let k = 0; k < index.count; k += 3) if (place.has(array[k]) && place.has(array[k + 1]) && place.has(array[k + 2])) faces.push(place.get(array[k]), place.get(array[k + 1]), place.get(array[k + 2]));
  return faces.length ? { mesh, ids, faces: Uint32Array.from(faces), ...skinner(mesh, ids) } : null;
}

// The sleeves and the hands of a figure at both levels.
export function heldSleeves(figure) {
  const { skeleton } = figure, parts = [new Map(), new Map()], moved = [[], []], p = new Vector3(), q = new Vector3();
  let radii = null;
  const part = (level, key, make) => { const own = parts[level]; if (!own.has(key)) own.set(key, make()); return own.get(key); };
  const sleeve = (level, s) => part(level, 'sleeve_' + s, () => figure.lod[level].filter(mesh => mesh.isSkinnedMesh && mesh.material.name.startsWith('Garment_'))
    .map(mesh => piece(mesh, new RegExp('^upperarm_' + s))).filter(Boolean));
  const hand = (level, s) => part(level, 'hand_' + s, () => figure.lod[level].filter(mesh => mesh.isSkinnedMesh && mesh.material.name === 'Human_skin')
    .map(mesh => piece(mesh, new RegExp('^(hand|thumb|index|middle|ring|pinky)_(.*_)?' + s + '(_|$)'))).filter(Boolean));
  // How far out the bare arm goes, along it.
  const bare = (s, t) => thickness((radii ??= createBodyEnvelope(skeleton).radii)[s].skin.upper, t);
  const chartSleeve = (level, s, frame) => {
    const outer = new Float64Array(ROWS * SECTORS), cloth = sleeve(level, s).map(piece => ({ piece, places: chart(frame, piece.pose()) }));
    for (const { piece, places } of cloth) draw(places, piece.faces, outer, false);
    return { outer, cloth };
  };

  function press(level, s) {
    const o = s === 'l' ? 'r' : 'l';
    if (!skeleton.getBoneByName('middle_01_' + s) || !sleeve(level, o).length || !hand(level, s).length) return;
    // Hands seldom come near the other arm.
    at(skeleton, 'hand_' + s, p).lerp(at(skeleton, 'middle_01_' + s, q), .6);
    const frame = frameOf(skeleton, o, p), along = q.copy(p).sub(frame.from).dot(frame.y);
    if (along < -.1 || along > frame.long + .1 || q.addScaledVector(frame.y, -along).length() > .2) return;
    const under = new Float64Array(ROWS * SECTORS).fill(Infinity);
    for (const part of hand(level, s)) draw(chart(frame, part.pose()), part.faces, under, true);
    const { outer, cloth } = chartSleeve(level, o, frame), need = new Float64Array(ROWS * SECTORS), room = new Float64Array(ROWS);
    for (let i = 0; i < ROWS; i++) room[i] = bare(o, i / (ROWS - 1));
    let most = 0;
    for (let i = 0; i < ROWS; i++) for (let j = 0; j < SECTORS; j++) {
      const c = i * SECTORS + j, d = outer[c] - under[c] + GAP;
      if (!(d > 0) || !outer[c]) continue;
      need[c] = min(d, GIVE * max(0, outer[c] - room[i])) * step(i / (ROWS - 1), .02, .12) * step(1 - i / (ROWS - 1), .01, .1);
      most = max(most, need[c]);
    }
    if (most < 1e-4) return;
    const dent = spread(need, frame.long / (ROWS - 1), 2 * PI * .055 / SECTORS), out = new Vector3();
    for (const { piece, places } of cloth) {
      const { mesh, ids } = piece, shift = new Float64Array(3 * ids.length);
      let any = false;
      for (let i = 0; i < ids.length; i++) {
        const t = places[3 * i], a = places[3 * i + 1], r = places[3 * i + 2];
        if (t < 0 || t > 1) continue;
        const d = read(dent, t, a);
        if (d < 1e-5) continue;
        const inner = bare(o, t), far = max(read(outer, t, a), inner + .004), share = clamp((r - inner) / (far - inner), 0, 1.15);
        out.copy(frame.x).multiplyScalar(Math.cos(a)).addScaledVector(frame.z, Math.sin(a)).multiplyScalar(-d * share);
        if (!share) continue;
        out.toArray(shift, 3 * i);
        any = true;
      }
      if (any) moved[level].push(move(mesh, piece, shift));
    }
  }

  return {
    // Press the sleeves in where a hand lies on them.
    hang(level) { for (const s of ['l', 'r']) press(level, s); },
    release(level) { for (const undo of moved[level].splice(0).reverse()) undo(); },
    // For a point near an arm in the present pose: how far it is along it, how far
    // out it lies and how far out the skin and the sleeve go there. Round the arm
    // it is charted from `towards`.
    outline(level, side, towards) {
      const s = side[0], frame = frameOf(skeleton, s, towards), { outer } = chartSleeve(level, s, frame), place = new Float64Array(3);
      return point => {
        chart(frame, point.toArray(), place);
        const [t, a, r] = place;
        const skin = bare(s, t);
        return { along: t, out: r, skin, sleeve: max(read(outer, t, a), skin) };
      };
    },
  };
}

// Cloth comes up beside what presses it in, at a slope.
function spread(need, tall, wide) {
  const dent = Float64Array.from(need), slant = hypot(tall, wide);
  const pass = (i, j, di, dj, far) => {
    const k = i + di;
    if (k < 0 || k >= ROWS) return;
    const c = i * SECTORS + j, d = dent[k * SECTORS + (j + dj + SECTORS) % SECTORS] - SLOPE * far;
    if (d > dent[c]) dent[c] = d;
  };
  for (let twice = 0; twice < 2; twice++) {
    for (let i = 0; i < ROWS; i++) for (let j = 0; j < SECTORS; j++) { pass(i, j, -1, 0, tall); pass(i, j, 0, -1, wide); pass(i, j, -1, -1, slant); pass(i, j, -1, 1, slant); }
    for (let i = ROWS - 1; i >= 0; i--) for (let j = SECTORS - 1; j >= 0; j--) { pass(i, j, 1, 0, tall); pass(i, j, 0, 1, wide); pass(i, j, 1, 1, slant); pass(i, j, 1, -1, slant); }
  }
  const soft = new Float64Array(dent.length);
  for (let i = 0; i < ROWS; i++) for (let j = 0; j < SECTORS; j++) {
    let sum = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) sum += (2 - Math.abs(a)) * (2 - Math.abs(b)) * dent[clamp(i + a, 0, ROWS - 1) * SECTORS + (j + b + SECTORS) % SECTORS];
    soft[i * SECTORS + j] = max(sum / 16, need[i * SECTORS + j]);
  }
  return soft;
}

// Take vertices of a mesh along by shifts in the world, and turn their normals
// with the cloth. Returns the way back.
function move(mesh, { ids, faces, back }, shift) {
  const { position, normal } = mesh.geometry.attributes, before = new Float32Array(3 * ids.length), lit = new Float32Array(3 * ids.length);
  ids.forEach((id, i) => { for (let c = 0; c < 3; c++) { before[3 * i + c] = position.array[3 * id + c]; lit[3 * i + c] = normal.array[3 * id + c]; } });
  const after = Float32Array.from(before), was = weld(before), v = new Vector3();
  for (let i = 0; i < ids.length; i++) if (shift[3 * i] || shift[3 * i + 1] || shift[3 * i + 2]) {
    back(i, v.fromArray(shift, 3 * i));
    after[3 * i] += v.x; after[3 * i + 1] += v.y; after[3 * i + 2] += v.z;
  }
  const from = lean(before, faces, was), to = lean(after, faces, was);
  ids.forEach((id, i) => {
    const k = 3 * i, j = 3 * was[i], x = lit[k] + to[j] - from[j], y = lit[k + 1] + to[j + 1] - from[j + 1], z = lit[k + 2] + to[j + 2] - from[j + 2], l = hypot(x, y, z) || 1;
    position.setXYZ(id, after[k], after[k + 1], after[k + 2]);
    if (x !== lit[k] || y !== lit[k + 1] || z !== lit[k + 2]) normal.setXYZ(id, x / l, y / l, z / l);
  });
  position.needsUpdate = normal.needsUpdate = true;
  return () => {
    ids.forEach((id, i) => { position.setXYZ(id, before[3 * i], before[3 * i + 1], before[3 * i + 2]); normal.setXYZ(id, lit[3 * i], lit[3 * i + 1], lit[3 * i + 2]); });
    position.needsUpdate = normal.needsUpdate = true;
  };
}
// Vertices that share a place, by the first of them.
function weld(points) {
  const seen = new Map();
  return Uint32Array.from({ length: points.length / 3 }, (_, i) => {
    const key = [0, 1, 2].map(c => Math.round(1e5 * points[3 * i + c])).join();
    if (!seen.has(key)) seen.set(key, i);
    return seen.get(key);
  });
}
function lean(points, faces, first) {
  const out = new Float32Array(points.length), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let k = 0; k < faces.length; k += 3) {
    const [i, j, l] = [faces[k], faces[k + 1], faces[k + 2]];
    a.fromArray(points, 3 * i); b.fromArray(points, 3 * j).sub(a); c.fromArray(points, 3 * l).sub(a); b.cross(c);
    for (const v of [i, j, l]) { const o = 3 * first[v]; out[o] += b.x; out[o + 1] += b.y; out[o + 2] += b.z; }
  }
  for (let i = 0; i < out.length; i += 3) { const l = hypot(out[i], out[i + 1], out[i + 2]) || 1; out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; }
  return out;
}
