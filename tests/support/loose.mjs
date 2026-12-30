// Pieces of a mesh that hang in the air.
import { Box3, Vector3 } from 'three';

// The connected piece containing a vertex, independent of the pose.
export function pieceOf(mesh) {
  const { array } = mesh.geometry.index;
  const links = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => i);
  for (let k = 0; k < array.length; k++) links[find(links, array[k])] = find(links, array[k - k % 3]);
  return i => find(links, i);
}

// Faces that share corners make a piece: a list of faces, each of three points.
export function pieces(mesh) {
  const { array } = mesh.geometry.index, points = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  const piece = pieceOf(mesh), all = new Map();
  for (let k = 0; k < array.length; k += 3) {
    const own = piece(array[k]);
    if (!all.has(own)) all.set(own, []);
    all.get(own).push([0, 1, 2].map(j => points[array[k + j]]));
  }
  return [...all.values()];
}

function find(links, i) {
  while (links[i] !== i) i = links[i] = links[links[i]];
  return i;
}

// Two pieces hold each other where they come within `reach` of each other, and
// the `held` meshes hold the first. Returns a point of each piece left over.
export function loosePieces(held, hair, reach) {
  const cells = new Map(), links = [0, ...hair.map((_, i) => i + 1)], box = new Box3(), bounds = new Box3(), seen = new Set();
  const key = (x, y, z) => (x * 1024 + y) * 1024 + z;
  function put(p, own) {
    // Samples of the same piece crowd: a quarter of the reach apart is enough.
    const spot = [p.x, p.y, p.z].reduce((sum, value) => 2048 * sum + Math.round(4 * value / reach) + 1024, own);
    if (seen.has(spot)) return;
    seen.add(spot);
    const [x, y, z] = [p.x, p.y, p.z].map(value => Math.floor(value / reach) + 512);
    for (let n = 0; n < 27; n++) for (const [q, other] of cells.get(key(x + n % 3 - 1, y + Math.floor(n / 3) % 3 - 1, z + Math.floor(n / 9) - 1)) ?? []) {
      if (find(links, other) !== find(links, own) && p.distanceTo(q) < reach) links[find(links, other)] = find(links, own);
    }
    if (!own) return;
    if (!cells.has(key(x, y, z))) cells.set(key(x, y, z), []);
    cells.get(key(x, y, z)).push([p, own]);
  }
  function fill([a, b, c], own) {
    const parts = Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / reach);
    for (let i = 0; i <= parts; i++) for (let j = 0; j <= parts - i; j++) {
      put(a.clone().multiplyScalar(1 - (i + j) / parts).addScaledVector(b, i / parts).addScaledVector(c, j / parts), own);
    }
  }
  hair.forEach((faces, i) => {
    for (const face of faces) {
      for (const p of face) box.expandByPoint(p);
      fill(face, i + 1);
    }
  });
  box.expandByScalar(reach);
  for (const faces of held) for (const face of faces) if (box.intersectsBox(bounds.setFromPoints(face))) fill(face, 0);
  return hair.filter((_, i) => find(links, i + 1) !== find(links, 0)).map(faces => faces[0][0]);
}
