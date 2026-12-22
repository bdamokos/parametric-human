// Contact measured on the drawn triangles, apart from anything the runtime uses.
import { Triangle, Vector3 } from 'three';

const CELL = .004;
const triangle = new Triangle(), near = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), cross = new Vector3();

export function surface(mesh, keep = () => true) {
  const { position } = mesh.geometry.attributes, { index } = mesh.geometry, faces = [], grid = new Map();
  const points = Array.from({ length: position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  for (let k = 0; k < index.count; k += 3) {
    const ids = [0, 1, 2].map(j => index.getX(k + j));
    if (!ids.every(keep)) continue;
    const face = ids.map(i => points[i]);
    faces.push(face);
    const [low, high] = [Math.min, Math.max].map(pick => ['x', 'y', 'z'].map(axis => Math.floor(pick(...face.map(p => p[axis])) / CELL)));
    for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
      const key = [x, y, z].join();
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(face);
    }
  }
  return { points, faces, grid };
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
