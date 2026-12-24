// Fit clothing to an assembled body and let it deform with the same weights.
import { BufferAttribute, BufferGeometry, MathUtils, Matrix4, SkinnedMesh, Triangle, Uint16BufferAttribute, Vector3 } from 'three';
import { withHardware } from './wardrobe/textiles.mjs';
import { attachMesh } from './attach.mjs';
import { releaseShared, shareGeometry } from './geometry.mjs';

// The whole body surface, also after hideCovered has left part of it out.
const fullIndex = geometry => geometry.userData.fullIndex ?? geometry.index;

// The numbers of an attribute, one after the other.
const plain = attribute => !attribute.normalized && !attribute.isInterleavedBufferAttribute ? attribute.array
  : Float64Array.from({ length: attribute.itemSize * attribute.count }, (_, k) => attribute.getComponent(Math.floor(k / attribute.itemSize), k % attribute.itemSize));

// Bind-space positions with the current morph weights applied, without skinning.
export function fittedPositions({ geometry, morphTargetInfluences = [] }) {
  const bound = plain(geometry.userData.fullPosition ?? geometry.attributes.position), out = Float32Array.from(bound);
  (geometry.morphAttributes.position ?? []).forEach((target, m) => {
    const weight = morphTargetInfluences[m];
    if (!weight) return;
    const goal = plain(target);
    if (geometry.morphTargetsRelative) for (let k = 0; k < goal.length; k++) out[k] += weight * goal[k];
    else for (let k = 0; k < goal.length; k++) out[k] += weight * (goal[k] - bound[k]);
  });
  return out;
}

function triangleGrid(points, index, size) {
  const cells = new Map(), key = (x, y, z) => x + ',' + y + ',' + z;
  const cell = v => Math.floor(v / size);
  const triangles = [];
  for (let k = 0; k < index.length; k += 3) {
    const ids = [index[k], index[k + 1], index[k + 2]];
    const triangle = new Triangle(...ids.map(i => new Vector3().fromArray(points, 3 * i)));
    if (triangle.getArea() < 1e-12) continue;
    const at = triangles.push({ ids, triangle }) - 1;
    const bounds = ['x', 'y', 'z'].map(axis => {
      const values = [triangle.a[axis], triangle.b[axis], triangle.c[axis]];
      return [cell(Math.min(...values)), cell(Math.max(...values))];
    });
    for (let x = bounds[0][0]; x <= bounds[0][1]; x++)
      for (let y = bounds[1][0]; y <= bounds[1][1]; y++)
        for (let z = bounds[2][0]; z <= bounds[2][1]; z++) {
          const id = key(x, y, z);
          if (cells.has(id)) cells.get(id).push(at);
          else cells.set(id, [at]);
        }
  }
  const closest = new Vector3();
  return function nearest(p, maxDistance) {
    const [cx, cy, cz] = [cell(p.x), cell(p.y), cell(p.z)];
    let best = null, distance = Infinity;
    for (let ring = 0; (ring - 1) * size <= Math.min(distance, maxDistance); ring++) {
      for (let x = -ring; x <= ring; x++) for (let y = -ring; y <= ring; y++) for (let z = -ring; z <= ring; z++) {
        if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== ring) continue;
        for (const at of cells.get(key(cx + x, cy + y, cz + z)) ?? []) {
          triangles[at].triangle.closestPointToPoint(p, closest);
          const d = closest.distanceTo(p);
          if (d < distance) [distance, best] = [d, { ...triangles[at], point: closest.clone() }];
        }
      }
    }
    return distance <= maxDistance ? best : null;
  };
}

// The four strongest joints of a weighted mix of vertices, as [joint, weight].
export function skinBlender({ skinIndex, skinWeight }) {
  return parts => {
    const sum = [];
    for (const [vertex, share] of parts) for (let j = 0; j < 4; j++) {
      const w = skinWeight.getComponent(vertex, j) * share, joint = skinIndex.getComponent(vertex, j);
      if (!(w > 0)) continue;
      const known = sum.find(entry => entry[0] === joint);
      if (known) known[1] += w; else sum.push([joint, w]);
    }
    if (sum.length > 1) sum.sort((a, b) => b[1] - a[1]);
    if (sum.length > 4) sum.length = 4;
    let total = 0;
    for (const entry of sum) total += entry[1];
    for (const entry of sum) entry[1] /= total;
    return sum;
  };
}

// Interpolated skin weights of the nearest point on the fitted body, as
// [joint, weight] pairs, or null further away than `maxDistance`. `normal` is
// set to the way the body faces there.
export function nearestSkin(bodyMesh, maxDistance = .15) {
  const body = bodyMesh.geometry;
  const index = fullIndex(body)?.array ?? Uint32Array.from({ length: body.attributes.position.count }, (_, i) => i);
  const nearest = triangleGrid(fittedPositions(bodyMesh), index, .025);
  const share = new Vector3(), blendSkin = skinBlender(body.attributes);
  return (p, normal) => {
    const hit = nearest(p, maxDistance);
    if (!hit) return null;
    if (normal) hit.triangle.getNormal(normal);
    hit.triangle.getBarycoord(hit.point, share);
    return blendSkin(hit.ids.map((vertex, corner) => [vertex, share.getComponent(corner)]));
  };
}

// Copy interpolated skin weights from the nearest point on the fitted body.
// `outward` receives the way the body faces there, three numbers per vertex.
export function transferSkin(geometry, bodyMesh, { maxDistance = .15, outward } = {}) {
  const nearest = nearestSkin(bodyMesh, maxDistance), { position } = geometry.attributes;
  const joints = new Uint16Array(position.count * 4), weights = new Float32Array(position.count * 4);
  const p = new Vector3(), normal = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const skin = nearest(p.fromBufferAttribute(position, i), outward && normal);
    if (!skin) throw new RangeError('Garment vertex ' + i + ' is more than ' + maxDistance + ' m from the body');
    if (outward) normal.toArray(outward, 3 * i);
    skin.forEach(([joint, w], j) => {
      joints[4 * i + j] = joint;
      weights[4 * i + j] = w;
    });
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  return geometry;
}

// Fabric bridges creases such as the armpit, so it bends over a wider band than
// skin. Averages the weights of neighbours, except near the hems, where the
// garment has to stay with the visible skin. inset is the distance to the hem.
function evenSkin(joints, weights, triangles, inset, count, passes) {
  // One column for each joint in use, in their order.
  const used = [...new Set(joints)].sort((a, b) => a - b), width = used.length, column = new Map(used.map((joint, j) => [joint, j]));
  let now = new Float32Array(count * width);
  joints.forEach((joint, k) => { now[(k >> 2) * width + column.get(joint)] += weights[k]; });
  const around = Array.from({ length: count }, () => new Set());
  for (let k = 0; k < triangles.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = triangles[k + j], b = triangles[k + (j + 1) % 3];
    around[a].add(b);
    around[b].add(a);
  }
  const near = around.map(set => [...set]), shares = near.map((list, i) => .5 * MathUtils.smoothstep(inset[i], .035, .06) / list.length);
  for (let pass = 0; pass < passes; pass++) {
    const next = now.slice();
    for (let i = 0; i < count; i++) {
      const share = shares[i], own = i * width;
      if (!share) continue;
      for (const n of near[i]) for (let j = 0, other = n * width; j < width; j++) next[own + j] += share * (now[other + j] - now[own + j]);
    }
    now = next;
  }
  for (let i = 0; i < count; i++) {
    const row = [];
    for (let j = 0; j < width; j++) if (now[i * width + j] > 0) row.push([used[j], now[i * width + j]]);
    row.sort((a, b) => b[1] - a[1]);
    const total = row.slice(0, 4).reduce((sum, [, w]) => sum + w, 0);
    for (let j = 0; j < 4; j++) {
      joints[4 * i + j] = row[j]?.[0] ?? 0;
      weights[4 * i + j] = (row[j]?.[1] ?? 0) / total;
    }
  }
  return around;
}

// Ease away from the body between seams. Relax along the original normals
// to bridge hollows while limiting shrinkage on convex areas. Lock cut edges.
function relaxFabric(geometry, around, inset, ease) {
  const { position, normal } = geometry.attributes;
  const offset = new Vector3(), n = new Vector3(), scale = inset.map(d => MathUtils.smoothstep(d, .004, .05));
  const points = scale.map((factor, i) => new Vector3().fromBufferAttribute(position, i)
    .addScaledVector(offset.fromBufferAttribute(normal, i), factor * ease));
  const shift = new Float32Array(scale.length);
  for (let pass = 0; pass < 10; pass++) {
    for (let i = 0; i < points.length; i++) {
      if (!scale[i]) continue;
      offset.setScalar(0);
      for (const j of around[i]) offset.add(points[j]);
      offset.divideScalar(around[i].size).sub(points[i]);
      n.fromBufferAttribute(normal, i);
      const gap = offset.dot(n), limit = ease * scale[i] * .6;
      const inward = offset.fromBufferAttribute(position, i).sub(points[i]).dot(n);
      shift[i] = Math.max(.54 * gap * scale[i], inward + limit);
    }
    for (let i = 0; i < points.length; i++) points[i].addScaledVector(offset.fromBufferAttribute(normal, i), shift[i]);
  }
  points.forEach((v, i) => position.setXYZ(i, v.x, v.y, v.z));
  geometry.computeVertexNormals();
}

// Cut a close-fitting garment from the fitted body surface. cover(point, vertex)
// returns how far inside the garment a vertex lies, in metres. Triangles are
// trimmed where it reaches zero, so hems are clean at any level of detail.
export function cutGarment(bodyMesh, cover, { thickness = .005, ease = 0 } = {}) {
  const body = bodyMesh.geometry, points = fittedPositions(bodyMesh);
  let index = fullIndex(body);
  if (body.attributes.uv) {
    // UV islands split the same skin vertex in glTF. Sew the pattern on
    // its geometric neighbours so a texture boundary cannot tear cloth.
    const first = new Map(), ids = Array.from({ length: points.length / 3 }, (_, i) => {
      const key = points[3 * i] + ',' + points[3 * i + 1] + ',' + points[3 * i + 2];
      if (!first.has(key)) first.set(key, i);
      return first.get(key);
    });
    index = new BufferAttribute(index.array.map(i => ids[i]), 1);
  }
  const surface = new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3)).setIndex(index);
  surface.computeVertexNormals();
  const normals = surface.attributes.normal, p = new Vector3(), n = new Vector3();
  const depth = Float64Array.from({ length: points.length / 3 }, (_, i) => cover(p.fromArray(points, 3 * i), i));
  const blendSkin = skinBlender(body.attributes), made = new Map(), position = [], joints = [], weights = [], inset = [], triangles = [];
  // A garment vertex on the body edge a-b, where t is the share of b.
  function vertex(a, b = a, t = 0) {
    const key = a + '_' + b;
    if (made.has(key)) return made.get(key);
    p.fromArray(points, 3 * a).lerp(new Vector3().fromArray(points, 3 * b), t);
    n.fromBufferAttribute(normals, a).lerp(new Vector3().fromBufferAttribute(normals, b), t).normalize();
    position.push(...p.addScaledVector(n, thickness).toArray());
    const skin = blendSkin([[a, 1 - t], [b, t]]);
    for (let j = 0; j < 4; j++) {
      joints.push(skin[j]?.[0] ?? 0);
      weights.push(skin[j]?.[1] ?? 0);
    }
    inset.push(a === b ? depth[a] : 0);
    made.set(key, made.size);
    return made.size - 1;
  }
  for (let k = 0; k < index.count; k += 3) {
    const ids = [0, 1, 2].map(j => index.getX(k + j)), ring = [];
    ids.forEach((a, j) => {
      const b = ids[(j + 1) % 3];
      if (depth[a] > 0) ring.push(vertex(a));
      // Name an edge the same way from both sides, so that neighbours share the vertex.
      const [low, high] = a < b ? [a, b] : [b, a];
      if (depth[a] > 0 !== depth[b] > 0) ring.push(vertex(low, high, depth[low] / (depth[low] - depth[high])));
    });
    for (let j = 2; j < ring.length; j++) triangles.push(ring[0], ring[j - 1], ring[j]);
  }
  if (!triangles.length) throw new RangeError('The garment covers no part of the body');
  const around = evenSkin(joints, weights, triangles, inset, made.size, 16);
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(weights), 4));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  if (ease) relaxFabric(geometry, around, inset, ease);
  return { geometry, depth, inset };
}

// Pull a posed point back through the same linear blend used by the
// vertex shader. Make one writer per pose. Skip near-singular blends.
export function posedWriter(mesh) {
  const { skeleton, geometry } = mesh;
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const blends = skeleton.bones.map((bone, i) => new Matrix4()
    .multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[i])
    .premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix));
  const transform = new Matrix4(), start = new Vector3(), delta = new Vector3();
  return (i, p, limit) => {
    transform.elements.fill(0);
    for (let j = 0; j < 4; j++) {
      const weight = skinWeight.getComponent(i, j);
      if (!weight) continue;
      const m = blends[skinIndex.getComponent(i, j)].elements;
      for (let k = 0; k < 16; k++) transform.elements[k] += m[k] * weight;
    }
    if (Math.abs(transform.determinant()) < .02) return;
    start.fromBufferAttribute(position, i);
    delta.copy(p).applyMatrix4(transform.invert()).sub(start).clampLength(0, limit);
    start.add(delta);
    position.setXYZ(i, start.x, start.y, start.z);
  };
}

export function bindGarment(figure, geometry, material, { lod = [0, 1] } = {}) {
  if (!geometry.attributes.skinIndex || !geometry.attributes.skinWeight) throw new Error('Call transferSkin first');
  const mesh = new SkinnedMesh(geometry, withHardware(geometry, material));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return attachMesh(figure, mesh, { lod });
}

// Leave out the body triangles that lie completely under clothing. `covered`
// is a flag per vertex or a function of the vertex index. `tuck` says how far
// covered corners of the triangles that stay go inwards, `beneath` which
// uncovered ones do too.
export function hideCovered(bodyMesh, covered, { tuck, beneath } = {}) {
  const source = bodyMesh.geometry, test = typeof covered === 'function' ? covered : i => covered[i];
  if (!source.index) throw new Error('Expected an indexed body mesh');
  const visible = [];
  for (let k = 0; k < source.index.count; k += 3) {
    const ids = [0, 1, 2].map(j => source.index.getX(k + j));
    if (!ids.every(test)) visible.push(...ids);
  }
  const geometry = shareGeometry(source);
  geometry.setIndex(visible);
  geometry.userData.fullIndex = fullIndex(source);
  // Long triangles can cross a hem. Keep the exposed end, but draw the
  // covered end inwards so it cannot lift through the fabric on flexion.
  // Subsequent garments still fit the original, untucked surface.
  const { position, normal } = source.attributes;
  geometry.userData.fullPosition = source.userData.fullPosition ?? position;
  if (tuck) {
    const inset = position.clone(), p = new Vector3(), n = new Vector3();
    for (const i of new Set(visible)) {
      if (!test(i) && !beneath?.(i)) continue;
      p.fromBufferAttribute(position, i).addScaledVector(n.fromBufferAttribute(normal, i), -tuck(i));
      inset.setXYZ(i, p.x, p.y, p.z);
    }
    geometry.setAttribute('position', inset);
  }
  bodyMesh.geometry = geometry;
  return uncover(bodyMesh, geometry, source);
}

// On its own, or it would hold on to all that `covered` was worked out from.
const uncover = (bodyMesh, geometry, source) => () => {
  if (bodyMesh.geometry === geometry) bodyMesh.geometry = source;
  releaseShared(geometry, source);
};
