// Final world-space triangles, including every morph and skin deformation.
import { Box3, Ray, Triangle, Vector3 } from 'three';

const pointsOf = mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
  mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));

// With `passing`, each face and its box are only good during the visit.
export function eachFace(mesh, visit, passing, points = pointsOf(mesh)) {
  const { index } = mesh.geometry;
  let ids = [], face = [], box = new Box3();
  for (let k = 0; k < index.count; k += 3) {
    if (!passing) ids = [], face = [], box = new Box3();
    for (let j = 0; j < 3; j++) face[j] = points[ids[j] = index.getX(k + j)];
    if (visit(face, box.setFromPoints(face), ids) === true) return true;
  }
  return false;
}

function eachCell({ min, max }, visit) {
  const cell = v => Math.floor(v / .015);
  for (let x = cell(min.x); x <= cell(max.x); x++)
    for (let y = cell(min.y); y <= cell(max.y); y++)
      for (let z = cell(min.z); z <= cell(max.z); z++)
        if (visit((x * 512 + y) * 512 + z) === true) return true;
  return false;
}

// A small triangle of skin can pass right through the middle of a large
// triangle of fabric. Check the edges of both faces, after pruning distant pairs.
// With `within`, faces outside that box are left out.
export function crossingTest(meshesA, includeA, within) {
  const cells = new Map(), ray = new Ray(), point = new Vector3(), side = new Vector3(), normal = new Vector3();
  // Nearly all neighbours lie on one side of each other.
  function apart([a, b, c], face) {
    normal.subVectors(b, a).cross(side.subVectors(c, a));
    const [p, q, r] = face.map(corner => side.subVectors(corner, a).dot(normal));
    return p > 1e-15 && q > 1e-15 && r > 1e-15 || p < -1e-15 && q < -1e-15 && r < -1e-15;
  }
  function crosses(edges, face) {
    return edges.some((start, i) => {
      const end = edges[(i + 1) % 3];
      ray.origin.copy(start);
      ray.direction.subVectors(end, start).normalize();
      return ray.intersectTriangle(...face, false, point) && start.distanceToSquared(point) <= start.distanceToSquared(end);
    });
  }
  for (const meshA of meshesA) {
    eachFace(meshA, (face, bounds, ids) => {
      if (within && !within.intersectsBox(bounds) || includeA && !includeA(meshA, ids, face)) return;
      const triangle = { meshA, face: [...face], bounds: bounds.clone(), ids: [...ids] };
      eachCell(bounds, key => {
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(triangle);
      });
    }, true);
  }
  return (meshesB, includeB, placed) => {
    for (const meshB of meshesB) {
      let hit;
      eachFace(meshB, (b, box, indices) => {
        if (includeB && !includeB(meshB, indices, b)) return;
        return eachCell(box, key => {
          for (const { meshA, face: a, bounds, ids } of cells.get(key) ?? []) {
            if (!box.intersectsBox(bounds)) continue;
            // A glTF UV seam can duplicate a vertex. Shared corners are
            // adjacent faces even when they have separate texture indices.
            if (meshA === meshB && (indices.some(i => ids.includes(i)) ||
                b.some(p => a.some(q => p.equals(q))))) continue;
            if (!apart(a, b) && !apart(b, a) && (crosses(a, b) || crosses(b, a))) {
              // A failed assertion prints every field that it can list, as deep as it goes. With
              // whole meshes among them it takes all memory and ends without a word.
              hit = Object.defineProperties({ point: point.clone(), of: [meshA, meshB].map(mesh => mesh.material.name) }, { meshA: { value: meshA }, meshB: { value: meshB } });
              return true;
            }
          }
        });
      }, true, placed?.get(meshB));
      if (hit) return hit;
    }
    return null;
  };
}

export function firstCrossing(meshesA, meshesB, { includeA, includeB } = {}) {
  const placed = new Map(meshesB.map(mesh => [mesh, pointsOf(mesh)])), within = new Box3();
  for (const points of placed.values()) for (const point of points) within.expandByPoint(point);
  return crossingTest(meshesA, includeA, within)(meshesB, includeB, placed);
}

// Every place where a mesh of one group passes through one of the other, with
// how far the shorter end of the crossing edge comes out on the far side.
export function crossings(meshesA, meshesB, { includeA, includeB } = {}) {
  const cells = new Map(), ray = new Ray(), normal = new Vector3(), found = [];
  for (const mesh of meshesA) eachFace(mesh, (face, bounds, indices) => {
    if (includeA && !includeA(mesh, indices, face)) return false;
    eachCell(bounds, key => {
      if (!cells.has(key)) cells.set(key, new Set());
      cells.get(key).add(face);
      face.bounds = bounds;
    });
    return false;
  });
  for (const mesh of meshesB) eachFace(mesh, (b, box, indices) => {
    if (includeB && !includeB(mesh, indices, b)) return false;
    const near = new Set();
    eachCell(box, key => { for (const face of cells.get(key) ?? []) if (box.intersectsBox(face.bounds)) near.add(face); });
    for (const a of near) for (const [edges, face] of [[a, b], [b, a]]) for (let i = 0; i < 3; i++) {
      const start = edges[i], end = edges[(i + 1) % 3], point = new Vector3();
      ray.origin.copy(start);
      ray.direction.subVectors(end, start).normalize();
      if (!ray.intersectTriangle(...face, false, point) || start.distanceToSquared(point) > start.distanceToSquared(end)) continue;
      Triangle.getNormal(...face, normal);
      const past = p => Math.abs((p.x - point.x) * normal.x + (p.y - point.y) * normal.y + (p.z - point.z) * normal.z);
      found.push({ point, depth: Math.min(past(start), past(end)), faces: [a, b] });
    }
  });
  return found;
}

// Where skin comes through a garment and can be seen there, from any side and from a
// little below the horizon to well above it. The apron of a kilt lies over another one,
// and the seam of a wide sleeve over the armhole: a crossing under them shows nowhere.
export function bareSkin(skin, cloth, includeA, shown = [...skin, ...cloth]) {
  const faces = new Set(crossings(skin, cloth, { includeA }).map(({ faces }) => faces[0]));
  if (!faces.size) return [];
  const layers = [], ray = new Ray(), normal = new Vector3(), hit = new Vector3(), bare = [];
  for (const mesh of shown) eachFace(mesh, (face, box) => { layers.push({ face, box }); });
  const covered = ({ face, box }) => ray.intersectsBox(box) && ray.intersectTriangle(...face, false, hit);
  const views = [-10, 10, 35].flatMap(up => Array.from({ length: 16 }, (_, n) => new Vector3().setFromSphericalCoords(1, (90 - up) * Math.PI / 180, n * Math.PI / 8)));
  const samples = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [.5, .5, 0], [0, .5, .5], [.5, 0, .5], [1 / 3, 1 / 3, 1 / 3]];
  for (const face of faces) {
    Triangle.getNormal(...face, normal);
    // What covers it is mostly close by.
    const around = new Box3().setFromPoints(face).expandByScalar(.1), close = layers.filter(({ box }) => box.intersectsBox(around));
    for (const [u, v, w] of samples) {
      ray.origin.set(0, 0, 0).addScaledVector(face[0], u).addScaledVector(face[1], v).addScaledVector(face[2], w).addScaledVector(normal, 1e-5);
      if (views.some(view => view.dot(normal) > .1 && (ray.direction.copy(view), !close.some(covered) && !layers.some(covered)))) bare.push(ray.origin.clone());
    }
  }
  return bare;
}
