// Contact measured on the drawn triangles, apart from anything the runtime uses.
import { Box3, Ray, Triangle, Vector3 } from 'three';

const CELL = .004;
const triangle = new Triangle(), near = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), cross = new Vector3();

export function surface(mesh, keep = () => true) {
  const { position } = mesh.geometry.attributes, { index } = mesh.geometry, faces = [];
  const points = Array.from({ length: position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  for (let k = 0; k < index.count; k += 3) {
    const ids = [0, 1, 2].map(j => index.getX(k + j));
    if (!ids.every(keep)) continue;
    faces.push(ids.map(i => points[i]));
  }
  let grid;
  return { points, faces, get grid() { return grid ??= gridOf(faces); } };
}

// The faces in each cell they touch, made when a distance is first asked for.
function gridOf(faces) {
  const grid = new Map();
  for (const face of faces) {
    const [low, high] = [Math.min, Math.max].map(pick => ['x', 'y', 'z'].map(axis => Math.floor(pick(...face.map(p => p[axis])) / CELL)));
    for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
      const key = [x, y, z].join();
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(face);
    }
  }
  return grid;
}

// Millimetres to the closest triangle, or Infinity beyond one cell.
export function distance(point, { grid }) {
  const [x, y, z] = point.toArray().map(v => Math.floor(v / CELL));
  let best = Infinity;
  for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
    for (const face of grid.get([x + i, y + j, z + k].join()) ?? []) {
      triangle.set(...face).closestPointToPoint(point, near);
      best = Math.min(best, near.distanceTo(point) * 1000);
    }
  }
  return best;
}

// Generalized winding number, which holds up for crowns that are open at the root.
export function inside(point, { faces }) {
  let sum = 0;
  for (const face of faces) {
    a.subVectors(face[0], point);
    b.subVectors(face[1], point);
    c.subVectors(face[2], point);
    const [la, lb, lc] = [a.length(), b.length(), c.length()];
    sum += Math.atan2(a.dot(cross.crossVectors(b, c)), la * lb * lc + a.dot(b) * lc + b.dot(c) * la + c.dot(a) * lb);
  }
  return sum / (2 * Math.PI) > .5;
}

// Deepest point of a list inside a closed surface, in mm.
export function depth(points, solid) {
  let worst = 0;
  for (const point of points) {
    const d = distance(point, solid);
    if (d < Infinity && d > worst && inside(point, solid)) worst = d;
  }
  return worst;
}

export const named = (human, name) => human.lod.flat().find(mesh => mesh.name === name);
export const body = (human, level = 0) => human.lod[level].find(mesh => mesh.material.name === 'Human_skin');

// Vertices of the skin by their distance in mm from the line between the lips.
export function band(human, low, high, lower, level = 0) {
  const mesh = body(human, level), { uv1 } = mesh.geometry.attributes, out = [];
  for (let i = 0; i < uv1.count; i++) {
    const u = 4 * uv1.getX(i) - 2, v = 2 - 4 * uv1.getY(i), d = 60 * (Math.hypot(u, v) - 1);
    if (d < low || d > high || (lower !== undefined && lower !== v < 0)) continue;
    out.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  }
  return out;
}

// The rims of both lips in mm, in columns from corner to corner: a function that reads them from the pose.
export function rims(human, columns = 24) {
  const mesh = body(human), { uv1 } = mesh.geometry.attributes, ids = [];
  for (let i = 0; i < uv1.count; i++) {
    const u = 4 * uv1.getX(i) - 2, v = 2 - 4 * uv1.getY(i), r = Math.hypot(u, v);
    if (Math.abs(60 * (r - 1)) < 5) ids.push({ i, upper: v > 0, column: Math.round((u / r + 1) * columns / 2) });
  }
  return () => {
    human.root.updateMatrixWorld(true);
    const points = ids.map(({ i }) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).multiplyScalar(1000));
    const lines = Array.from({ length: columns + 1 }, () => ({ x: [], top: Infinity, low: -Infinity }));
    ids.forEach(({ upper, column }, k) => {
      const line = lines[column], { x, y } = points[k];
      line.x.push(x);
      if (upper) line.top = Math.min(line.top, y);
      else line.low = Math.max(line.low, y);
    });
    const open = lines.map(({ x, top, low }) => ({ x: x.reduce((sum, v) => sum + v, 0) / x.length, gap: Math.max(0, top - low) }));
    return { points, open, upper: ids.map(id => id.upper), column: ids.map(id => id.column) };
  };
}

// Names of the surfaces that show around the mouth from three sides, by more
// than half a square millimetre up close or one from further away.
export function seen(human, level) {
  const areas = [-35, 0, 35].map(yaw => shown(human, level, yaw)), least = level ? 1 : .5;
  return [...new Set(areas.flatMap(area => Object.keys(area).filter(name => area[name] >= least)))];
}

// Square millimetres of each surface that show around the mouth, `yaw` degrees from the front.
export function shown(human, level = 0, yaw = 0) {
  const skin = body(human, level), area = {};
  const seam = band(human, -1.2, 1.2, undefined, level).map(p => p.y), low = Math.min(...seam) - .012, high = Math.max(...seam) + .012;
  const parts = human.lod[level].filter(m => /_(body|teeth|gums|tongue|throat|mouth|braces_\w+)$/.test(m.name)).map(mesh => ({ mesh, faces: surface(mesh).faces }));
  const cells = new Map(), c = Math.cos(yaw * Math.PI / 180), s = Math.sin(yaw * Math.PI / 180);
  for (const { mesh, faces } of parts) for (const face of faces) {
    if (face.every(p => p.y < low) || face.every(p => p.y > high) || face[0].z < 0) continue;
    const [a, b, d] = face.map(p => [(c * p.x - s * p.z) * 2500, p.y * 2500, s * p.x + c * p.z]);
    const area = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    for (let y = Math.ceil(Math.max(low * 2500, Math.min(a[1], b[1], d[1]))); y <= Math.min(high * 2500, Math.max(a[1], b[1], d[1])); y++) {
      for (let x = Math.ceil(Math.min(a[0], b[0], d[0])); x <= Math.max(a[0], b[0], d[0]); x++) {
        const u = ((x - a[0]) * (d[1] - a[1]) - (y - a[1]) * (d[0] - a[0])) / area, v = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = a[2] + u * (b[2] - a[2]) + v * (d[2] - a[2]), key = x * 65536 + y, top = cells.get(key);
        if (!top || z > top.z) cells.set(key, { z, name: mesh === skin ? 'skin' : mesh.name });
      }
    }
  }
  for (const { name } of cells.values()) area[name] = (area[name] ?? 0) + .16;
  return area;
}

// Millimetres by which the lining, the gums or the teeth stand in front of the
// skin around the lips, from `start` mm beyond the line between them.
export function through(human, start = 5) {
  const mesh = body(human), { uv1, normal } = mesh.geometry.attributes, { points, faces } = surface(mesh), d = [];
  for (let i = 0; i < uv1.count; i++) d.push(60 * (Math.hypot(4 * uv1.getX(i) - 2, 2 - 4 * uv1.getY(i)) - 1));
  const id = new Map(points.map((p, i) => [p, i])), ray = new Ray(), covers = [];
  covers.push(...faces.filter(face => face.every(p => d[id.get(p)] < -2)));
  for (const name of ['LOD0_gums', 'LOD0_teeth', 'LOD0_braces_metal', 'LOD0_braces_plain']) if (named(human, name)) covers.push(...surface(named(human, name)).faces);
  const boxes = covers.map(face => new Box3().setFromPoints(face));
  let worst = 0;
  points.forEach((p, i) => {
    if (d[i] < start || d[i] > 40) return;
    // Straight out of the face, which curves back around the mouth.
    ray.set(p, new Vector3(normal.getX(i), 0, Math.max(.3, normal.getZ(i))).normalize());
    covers.forEach((face, k) => {
      if (boxes[k].distanceToPoint(p) < .008 && ray.intersectsBox(boxes[k]) && ray.intersectTriangle(...face, false, near)) {
        worst = Math.max(worst, near.distanceTo(p) * 1000);
      }
    });
  });
  return worst;
}
