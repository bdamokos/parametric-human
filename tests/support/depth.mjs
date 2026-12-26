import { Triangle, Vector3 } from 'three';

// Which corners of each face are on an open edge of a mesh, and which face one.
function rims({ geometry: { attributes: { position }, index: { array: index } } }) {
  const places = new Map(), ids = Array.from({ length: position.count }, (_, i) => {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map(x => Math.round(x * 1e6)).join();
    return places.get(key) ?? places.set(key, i).get(key);
  });
  const edges = new Map(), edge = (k, i) => [ids[index[k + (i + 1) % 3]], ids[index[k + (i + 2) % 3]]].sort((a, b) => a - b).join();
  for (let k = 0; k < index.length; k += 3) for (let i = 0; i < 3; i++) edges.set(edge(k, i), (edges.get(edge(k, i)) ?? 0) + 1);
  const open = new Set([...edges].flatMap(([key, count]) => count === 1 ? key.split(',').map(Number) : []));
  return k => [0, 1, 2].map(i => ({ edge: edges.get(edge(k, i)) === 1, corner: open.has(ids[index[k + i]]) }));
}

// How far the deepest vertex of the meshes is under the skin and clothes near the
// chest, in mm, the share of vertices that are under by more than half of one, and
// where the deepest is.
// The nearest surface tells the side. Past its open edge, as beside a neckline,
// a surface has none, and the next one tells.
export function depth(human, meshes, step = 17) {
  const cell = .012, cells = new Map(), near = human.socket('chest').getWorldPosition(new Vector3()), p = new Vector3(), q = new Vector3(), shares = new Vector3();
  const at = v => Math.floor(v / cell), bodies = human.lod[0].filter(mesh => mesh.visible && /^(Human_skin|Garment_)/.test(mesh.material.name));
  bodies.forEach((body, layer) => {
    const points = Array.from({ length: body.geometry.attributes.position.count }, (_, i) => body.getVertexPosition(i, new Vector3()).applyMatrix4(body.matrixWorld)), index = body.geometry.index.array, rim = rims(body);
    for (let k = 0; k < index.length; k += 3) {
      const face = new Triangle(points[index[k]], points[index[k + 1]], points[index[k + 2]]);
      if (face.a.distanceTo(near) > .35) continue;
      const entry = { layer, face, normal: face.getNormal(new Vector3()), rim: rim(k) }, ends = [Math.min, Math.max].map((most, s) => ['x', 'y', 'z'].map(axis => at(most(face.a[axis], face.b[axis], face.c[axis]) + (s ? .01 : -.01))));
      for (let x = ends[0][0]; x <= ends[1][0]; x++) for (let y = ends[0][1]; y <= ends[1][1]; y++) for (let z = ends[0][2]; z <= ends[1][2]; z++) {
        const key = x + ',' + y + ',' + z;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(entry);
      }
    }
  });
  const result = { deep: 0, share: 0, at: null };
  let count = 0, under = 0;
  for (const mesh of meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i += step) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    const found = bodies.map(() => ({ least: .01, side: 0, past: false }));
    for (const { layer, face, normal, rim } of cells.get([p.x, p.y, p.z].map(at).join()) ?? []) {
      face.closestPointToPoint(p, q);
      const one = found[layer], d = q.distanceTo(p), side = p.clone().sub(q).dot(normal);
      if (d > one.least + 1e-7 || (d > one.least - 1e-7 && Math.abs(side) <= Math.abs(one.side))) continue;
      face.getBarycoord(q, shares);
      one.least = Math.min(one.least, d);
      one.side = side;
      one.past = rim.some(({ edge, corner }, i) => edge && shares.getComponent(i) < 1e-3 || corner && shares.getComponent(i) > .999);
    }
    const nearest = found.filter(({ side, past }) => side > 0 || side < 0 && !past).sort((a, b) => a.least - b.least)[0];
    count++;
    if (!(nearest?.side < 0)) continue;
    if (nearest.least > .0005) under++;
    if (1000 * nearest.least > result.deep) Object.assign(result, { deep: 1000 * nearest.least, at: human.socket('chest').worldToLocal(p.clone()).multiplyScalar(1000).round().toArray().join() });
  }
  result.share = under / count;
  return result;
}
