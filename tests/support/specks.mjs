// What one sees of the clothes beneath a layer. The figure is drawn from one
// side in orthographic view, and patches of what lies beneath that are framed on
// all sides by a layer count as holes in it.
import { FrontSide, Vector3 } from 'three';

const part = ({ material: { name } }) => /^Accessory_(\w+?)_[a-z]+$/.exec(name)?.[1];

// Corners in view: across, up and towards the viewer, in metres.
function drawn(meshes, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw), p = new Vector3();
  return meshes.map(mesh => {
    const { index, attributes: { position }, drawRange } = mesh.geometry, at = new Float32Array(3 * position.count);
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      at.set([c * p.x - s * p.z, p.y, s * p.x + c * p.z], 3 * i);
    }
    return { at, index, one: mesh.material.side === FrontSide, count: Math.min(index.count, drawRange.count) };
  });
}

// `layers` are the IDs of parts that must not let anything show through.
// Returns { layer, beneath, cells, at } per hole, with `at` across and up.
export function specks(human, layers, { yaw = 0, lod = 0, cell = .003, most = 80 } = {}) {
  const meshes = human.lod[lod].filter(m => m.isMesh && m.material.name && !/^Hair_|lash|tear|waterline/.test(m.material.name) && !m.material.transparent);
  const wide = 400, high = 700, depth = new Float32Array(wide * high).fill(-9), owner = new Int16Array(wide * high).fill(-1);
  drawn(meshes, yaw).forEach(({ at, index, one, count }, id) => {
    for (let k = 0; k < count; k += 3) {
      const [a, b, d] = [0, 1, 2].map(j => 3 * index.getX(k + j)), ax = at[a] / cell + wide / 2 + .37, ay = at[a + 1] / cell + .41, bx = at[b] / cell + wide / 2 + .37, by = at[b + 1] / cell + .41, cx = at[d] / cell + wide / 2 + .37, cy = at[d + 1] / cell + .41;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (!area || one && area < 0) continue;
      for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy))); y <= Math.min(high - 1, Math.max(ay, by, cy)); y++) for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= Math.min(wide - 1, Math.max(ax, bx, cx)); x++) {
        const s = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area, t = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
        if (s < 0 || t < 0 || s + t > 1) continue;
        const z = at[a + 2] + s * (at[b + 2] - at[a + 2]) + t * (at[d + 2] - at[a + 2]), i = y * wide + x;
        if (z > depth[i]) { depth[i] = z; owner[i] = id; }
      }
    }
  });
  const inner = meshes.map(m => /^Garment_|^Human_skin/.test(m.material.name)), covers = meshes.map(m => layers.includes(part(m))), seen = new Uint8Array(wide * high), found = [];
  for (let start = 0; start < owner.length; start++) {
    if (seen[start] || owner[start] < 0 || !inner[owner[start]]) continue;
    const patch = [start], round = new Set();
    let open = false, near = true;
    seen[start] = 1;
    for (let k = 0; k < patch.length; k++) for (const step of [1, -1, wide, -wide]) {
      const i = patch[k] + step, id = owner[i] ?? -1;
      if (id < 0) open = true;
      else if (inner[id]) { if (!seen[i]) { seen[i] = 1; patch.push(i); } } else {
        round.add(id);
        // A real opening lies deeper than cloth that comes through.
        if (!covers[id]) open = true;
        else if (depth[i] - depth[patch[k]] > .012) near = false;
      }
    }
    if (open || !near || patch.length > most) continue;
    found.push({ layer: meshes[[...round][0]].material.name, beneath: meshes[owner[start]].material.name, cells: patch.length, at: [((start % wide - wide / 2) * cell).toFixed(3), (Math.floor(start / wide) * cell).toFixed(3)] });
  }
  return found;
}
