// The lowest points of posed skin without skinning every vertex. Vertices sit
// in small clusters. A skinned point is a weighted mean of its joints' rigid
// copies, so the lowest corner of the cluster's box under any of its joints
// bounds every vertex inside. Clusters that can't reach the current minimum
// are skipped, and the rest are measured exactly.
import { Box3, Matrix4 } from 'three';

const size = 48, layouts = new WeakMap(), measured = new WeakMap(), indices = new WeakMap(), local = new WeakMap();

// Tell the search that a rewrite touched only these vertices. As long as every
// new version of the positions came this way, the other clusters keep their boxes.
export function markMoved(position, vertices, before) {
  const known = local.get(position);
  if (known ? known.version === before && known.vertices === vertices : before === 0) local.set(position, { vertices, version: position.version });
  else local.delete(position);
}

// Vertices that belong to a triangle, remembered until the index changes.
function usedVertices(index, count) {
  const known = indices.get(index);
  if (known?.version === index.version && known.array === index.array) return known.used;
  const used = new Uint8Array(count);
  for (const i of index.array) used[i] = 1;
  indices.set(index, { version: index.version, array: index.array, used });
  return used;
}

function spread(v) {
  v = (v | v << 16) & 0x030000ff;
  v = (v | v << 8) & 0x0300f00f;
  v = (v | v << 4) & 0x030c30c3;
  return (v | v << 2) & 0x09249249;
}

function layout(geometry) {
  const { position, skinIndex, skinWeight } = geometry.attributes, n = position.count;
  const lead = new Uint16Array(n), code = new Float64Array(n);
  const { min, max } = new Box3().setFromBufferAttribute(position), span = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) || 1;
  const cell = v => Math.min(1023, Math.max(0, Math.floor(1023 * v / span)));
  for (let i = 0; i < n; i++) {
    let most = -1;
    for (let j = 0; j < 4; j++) if (skinWeight.getComponent(i, j) > most) {
      most = skinWeight.getComponent(i, j);
      lead[i] = skinIndex.getComponent(i, j);
    }
    code[i] = lead[i] * 2 ** 30 + (spread(cell(position.getX(i) - min.x)) | spread(cell(position.getY(i) - min.y)) << 1 | spread(cell(position.getZ(i) - min.z)) << 2);
  }
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => code[a] - code[b]);
  const starts = [];
  for (let i = 0; i < n; i++) if (!starts.length || i - starts.at(-1) >= size || lead[order[i]] !== lead[order[i - 1]]) starts.push(i);
  const clusters = starts.map((from, k) => {
    const to = starts[k + 1] ?? n, joints = new Set();
    for (let i = from; i < to; i++) for (let j = 0; j < 4; j++) {
      if (skinWeight.getComponent(order[i], j) > 0) joints.add(skinIndex.getComponent(order[i], j));
    }
    return { from, to, joints: [...joints] };
  });
  // The furthest each morph target can carry a vertex of the cluster.
  const morphs = (geometry.morphAttributes.position ?? []).map(target => Float32Array.from(clusters, ({ from, to }) => {
    let most = 0;
    for (let i = from; i < to; i++) {
      const v = order[i], away = k => target.getComponent(v, k) - (geometry.morphTargetsRelative ? 0 : position.getComponent(v, k));
      most = Math.max(most, away(0) ** 2 + away(1) ** 2 + away(2) ** 2);
    }
    return Math.sqrt(most) * 1.0001;
  }));
  return { skinIndex, order, clusters, morphs };
}

function fitBoxes(geometry, { order, clusters }, used) {
  const { position } = geometry.attributes;
  let entry = measured.get(geometry);
  if (entry?.boxes.length !== 6 * clusters.length) measured.set(geometry, entry = { boxes: new Float32Array(6 * clusters.length) });
  const { boxes } = entry, moved = local.get(position);
  const near = moved?.version === position.version && entry.array === position.array && entry.used === used ? nearby(entry, moved.vertices, order, clusters) : null;
  // Cloth solvers rewrite positions, and may restore them without a new
  // version. Once a mesh has changed, measure its boxes on every call.
  if (entry.array === position.array && !position.version && entry.version === 0 && entry.used === used) return boxes;
  // Straight from the array where it holds plain numbers: this is done over and over.
  const { array } = position, plain = !position.isInterleavedBufferAttribute && !position.normalized;
  clusters.forEach(({ from, to }, c) => {
    if (near && !near[c]) return;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = from; i < to; i++) {
      const v = order[i];
      if (used && !used[v]) continue;
      const x = plain ? array[3 * v] : position.getX(v), y = plain ? array[3 * v + 1] : position.getY(v), z = plain ? array[3 * v + 2] : position.getZ(v);
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const b = 6 * c;
    boxes[b] = (x0 + x1) / 2; boxes[b + 1] = (y0 + y1) / 2; boxes[b + 2] = (z0 + z1) / 2; boxes[b + 3] = (x1 - x0) / 2; boxes[b + 4] = (y1 - y0) / 2; boxes[b + 5] = (z1 - z0) / 2;
  });
  Object.assign(entry, { array: position.array, version: position.version, used });
  return boxes;
}

// Flags for the clusters that hold any of these vertices.
function nearby(entry, vertices, order, clusters) {
  if (entry.vertices !== vertices) {
    const set = new Set(vertices);
    entry.vertices = vertices;
    entry.near = Uint8Array.from(clusters, ({ from, to }) => order.subarray(from, to).some(v => set.has(v)));
  }
  return entry.near;
}

const bind = new Matrix4(), joint = new Matrix4();

// Calls visit(vertex) for every used vertex of a skinned mesh that could lie
// below limit() in world space, lowest clusters first. visit may lower limit.
// With `only`, a list of flags per joint, clusters without such a joint are out. `whole` is the index
// of a mesh with the faces that its clothes hide.
export function visitLowest(mesh, limit, visit, only, whole = mesh.geometry.index) {
  const { geometry, skeleton, morphTargetInfluences = [] } = mesh, { position, skinIndex } = geometry.attributes;
  const used = whole ? usedVertices(whole, position.count) : null;
  if (!mesh.isSkinnedMesh || mesh.bindMode !== 'attached') {
    for (let i = 0; i < position.count; i++) if (!used || used[i]) visit(i);
    return;
  }
  let plan = layouts.get(position);
  if (plan?.skinIndex !== skinIndex) layouts.set(position, plan = layout(geometry));
  const { order, clusters, morphs } = plan, boxes = fitBoxes(geometry, plan, used);
  bind.copy(mesh.bindMatrix);
  // Row 1 of each joint's matrix gives the height of a point.
  const rows = skeleton.bones.map((bone, j) => {
    const { elements: e } = joint.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[j]).multiply(bind);
    return [e[1], e[5], e[9], e[13], Math.hypot(e[1], e[5], e[9])];
  });
  const queue = [];
  clusters.forEach(({ joints }, c) => {
    const b = 6 * c;
    if (!(boxes[b + 3] >= 0) || only && !joints.some(j => only[j])) return;
    let reach = 0, low = Infinity;
    for (let m = 0; m < morphs.length; m++) if (morphTargetInfluences[m]) reach += Math.abs(morphTargetInfluences[m]) * morphs[m][c];
    for (const j of joints) {
      const [x, y, z, w, scale] = rows[j];
      low = Math.min(low, x * boxes[b] + y * boxes[b + 1] + z * boxes[b + 2] + w
        - Math.abs(x) * boxes[b + 3] - Math.abs(y) * boxes[b + 4] - Math.abs(z) * boxes[b + 5] - scale * reach);
    }
    queue.push([low - 1e-6, c]);
  });
  queue.sort((a, b) => a[0] - b[0]);
  for (const [low, c] of queue) {
    if (low >= limit()) break;
    for (let i = clusters[c].from; i < clusters[c].to; i++) if (!used || used[order[i]]) visit(order[i]);
  }
}
