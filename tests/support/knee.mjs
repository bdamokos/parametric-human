// Independent measurements on the rendered skin. Distances are in mm.
import { Vector3 } from 'three';
import { unposed } from '../../src/shared/own-geometry.mjs';

const { abs, max, min } = Math;
const dot = new Vector3();

// A single stitch can be drawn in even while the silhouette clears the
// kneecap. Measure how far each stitch lies inside the plane of its
// neighbours, using the area-weighted normal of the adjoining faces.
export function capDents(panel, centre, front) {
  const { position } = panel.geometry.attributes, faces = panel.geometry.index.array;
  const points = [], ring = new Map(), normal = new Vector3(), edge = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const p = panel.getVertexPosition(i, new Vector3()).applyMatrix4(panel.matrixWorld).sub(centre);
    points.push(p);
    // Include both shoulders of the cap in the forward arc.
    if (p.lengthSq() < .13 ** 2 && p.dot(front) > .52 * p.length()) ring.set(i, { sum: new Vector3(), adjacent: new Set() });
  }
  for (let k = 0; k < faces.length; k += 3) {
    const a = faces[k], b = faces[k + 1], c = faces[k + 2];
    if (!ring.has(a) && !ring.has(b) && !ring.has(c)) continue;
    normal.subVectors(points[b], points[a]).cross(edge.subVectors(points[c], points[a]));
    for (const i of [a, b, c]) {
      const stitch = ring.get(i);
      if (!stitch) continue;
      stitch.sum.add(normal);
      stitch.adjacent.add(a).add(b).add(c);
    }
  }
  let deepest = 0;
  for (const [i, { sum, adjacent }] of ring) {
    adjacent.delete(i);
    edge.setScalar(0);
    for (const j of adjacent) edge.add(points[j]);
    edge.divideScalar(adjacent.size).sub(points[i]);
    deepest = max(deepest, edge.dot(sum.normalize()));
  }
  return { count: ring.size, depth: deepest * 1000 };
}

// The material between two cuts on a straight limb, carried through
// the pose. Clip triangles at both stations and close the two rings.
function band(faces, rest, side) {
  const inside = [], caps = [[], []];
  for (const f of faces) {
    let polygon = f.map(i => ({ i, d: side * rest[i].y }));
    for (const [k, cut] of [50, 150].entries()) {
      const clipped = [];
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j], b = polygon[(j + 1) % polygon.length];
        const keep = p => k ? p.d <= cut : p.d >= cut;
        if (keep(a)) clipped.push(a);
        if (keep(a) !== keep(b)) clipped.push({ a, b, d: cut, t: (cut - a.d) / (b.d - a.d) });
      }
      polygon = clipped;
    }
    for (let j = 2; j < polygon.length; j++) inside.push([polygon[0], polygon[j - 1], polygon[j]]);
    for (let j = 0; j < polygon.length; j++) {
      const a = polygon[j], b = polygon[(j + 1) % polygon.length];
      if (a.d === b.d && (a.d === 50 || a.d === 150)) caps[+(a.d === 150)].push([b, a]);
    }
  }
  return points => {
    const at = p => p.i === undefined ? new Vector3().lerpVectors(at(p.a), at(p.b), p.t) : points[p.i];
    const six = (a, b, c) => dot.crossVectors(a, b).dot(c);
    let sum = 0;
    for (const [a, b, c] of inside) sum += six(at(a), at(b), at(c));
    for (const ring of caps) {
      const centre = new Vector3();
      for (const [a] of ring) centre.add(at(a));
      centre.divideScalar(ring.length);
      for (const [a, b] of ring) sum += six(at(a), at(b), centre);
    }
    return abs(sum) / 6000;
  };
}

// A probe normal to the bisector, over the core of the two pads. Record
// the underside of the thigh and the top of the calf, even if they cross.
function probe(faces, rest, points) {
  const cells = new Map();
  for (const [i, j, k] of faces) {
    const a = points[i], b = points[j], c = points[k];
    const thigh = rest[i].y + rest[j].y + rest[k].y > 0;
    if (max(a.y, b.y, c.y) < 72 || max(rest[i].z, rest[j].z, rest[k].z) > 0) continue;
    const px = b.x - a.x, py = b.y - a.y, qx = c.x - a.x, qy = c.y - a.y;
    const det = px * qy - py * qx;
    if (thigh ? det >= 0 : det <= 0) continue;
    const start = x => Math.ceil(x / 2) * 2;
    for (let y = max(72, start(min(a.y, b.y, c.y))); y <= min(208, max(a.y, b.y, c.y)); y += 2) {
      for (let x = max(-56, start(min(a.x, b.x, c.x))); x <= min(56, max(a.x, b.x, c.x)); x += 2) {
        const u = ((x - a.x) * qy - (y - a.y) * qx) / det;
        const v = ((y - a.y) * px - (x - a.x) * py) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const key = y * 1000 + x, z = a.z + u * (b.z - a.z) + v * (c.z - a.z);
        const pair = cells.get(key) ?? { x, y, top: -Infinity, bottom: Infinity };
        if (thigh) pair.bottom = min(pair.bottom, z);
        else pair.top = max(pair.top, z);
        cells.set(key, pair);
      }
    }
  }
  return cells;
}

export function leftKnee(human, level = 0) {
  const mesh = human.lod[level].find(m => m.material.name === 'Human_skin');
  const { geometry: { index, attributes: { position, skinIndex, skinWeight } }, skeleton } = mesh;
  const joint = name => human.bones[name + '_l'].getWorldPosition(new Vector3());
  const knee = joint('calf'), ids = [], faces = [], rest = [], local = [], map = new Map();
  const leg = skeleton.bones.map(b => /^(thigh|calf|foot).*_l$/.test(b.name));
  for (let i = 0; i < position.count; i++) {
    if (![0, 1, 2, 3].some(k => skinWeight.getComponent(i, k) && leg[skinIndex.getComponent(i, k)])) continue;
    const p = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(knee).multiplyScalar(1000);
    if (p.x + knee.x * 1000 <= 0 || abs(p.y) > 340 || abs(p.z) > 160) continue;
    map.set(i, ids.length);
    ids.push(i);
    rest.push(p);
    local.push(unposed(mesh, i, new Vector3()));
  }
  for (let k = 0; k < index.count; k += 3) {
    const f = [0, 1, 2].map(j => map.get(index.getX(k + j)));
    if (!f.includes(undefined)) faces.push(f);
  }
  const bands = [band(faces, rest, 1), band(faces, rest, -1)], volumes = bands.map(b => b(rest));
  function sample() {
    const centre = joint('calf'), up = joint('thigh').sub(centre).normalize(), down = joint('foot').sub(centre).normalize();
    const y = up.clone().add(down).normalize(), z = up.clone().sub(down).normalize(), x = y.clone().cross(z);
    const turn = p => (p.applyMatrix4(mesh.matrixWorld).sub(centre).multiplyScalar(1000), new Vector3(x.dot(p), y.dot(p), z.dot(p)));
    const raw = ids.map((id, i) => turn(mesh.applyBoneTransform(id, local[i].clone())));
    const points = ids.map(id => turn(mesh.getVertexPosition(id, new Vector3())));
    return { points, raw, offsets: points.map((p, i) => p.clone().sub(raw[i])), sin: up.dot(y), cos: up.dot(z) };
  }
  function measure({ points, raw, offsets, sin, cos }) {
    const cells = probe(faces, rest, points), original = probe(faces, rest, raw);
    const gaps = [];
    let depth = Infinity, front = 0, spread = 0, core = 0, curve = 0;
    const rows = new Map(), root = new Map();
    // Flesh may fill the fold up to here at each place across it. Where it rounds the root, a probe meets one side alone.
    for (const { x, y, top, bottom } of cells.values()) if (Number.isFinite(top + bottom)) root.set(x, min(root.get(x) ?? Infinity, y));
    for (const [key, { top, bottom, x, y }] of original) if (top - bottom > 6) {
      core++;
      if (y < root.get(x)) continue;
      const pair = cells.get(key);
      gaps.push(pair ? pair.bottom - pair.top : Infinity);
      if (!pair || !Number.isFinite(pair.top + pair.bottom) || abs(x) > 36) continue;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push([x, (pair.top + pair.bottom) / 2]);
    }
    // Remove the slope. A tilted plane still has zero curvature.
    for (const row of rows.values()) {
      row.sort((a, b) => a[0] - b[0]);
      const [x0, h0] = row[0], [x1, h1] = row.at(-1);
      if (x1 - x0 < 10) continue;
      for (const [x, h] of row) curve = max(curve, abs(h - h0 - (h1 - h0) * (x - x0) / (x1 - x0)));
    }
    for (const [i, { x, y, z }] of rest.entries()) {
      // Nearer the joint the skin slides into the fold.
      if (y >= 100 && y <= 150 && z < -.6 * Math.hypot(x, z)) depth = min(depth, (points[i].y * cos - points[i].z * sin) / -z);
      if (abs(y) > 135 && z > .7 * Math.hypot(x, z)) front = max(front, offsets[i].length());
      if (abs(y) < 180 && z < 0) spread = max(spread, offsets[i].x * Math.sign(x));
    }
    // The gap that nine tenths of the contact stay under. Its rim rolls open.
    const gap = gaps.sort((a, b) => a - b)[Math.floor(.9 * gaps.length)] ?? 0;
    const [thigh, calf] = bands.map((b, i) => b(points) / volumes[i]);
    return { thigh, calf, gap, core, curve, depth, front, spread };
  }
  return { sample, measure, rest, faces };
}
