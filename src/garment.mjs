// Fit clothing to an assembled body and let it deform with the same weights.
import { BufferAttribute, BufferGeometry, MathUtils, Matrix4, SkinnedMesh, Triangle, Uint16BufferAttribute, Vector3 } from 'three';
import { attachMesh, withHardware } from './attach.mjs';
import { triangleCells } from './shared/closest.mjs';
import { plain, releaseShared, shareGeometry } from './geometry.mjs';
import { unposed } from './shared/own-geometry.mjs';
import { finish } from './shared/pose-grid.mjs';

// The whole body surface, also after hideCovered has left part of it out.
const fullIndex = geometry => geometry.userData.fullIndex ?? geometry.index;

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

/** The attribute with the way from loose skin to the outline cloth is cut on. It goes once the clothes are made. */
export const CLOTHED = 'clothed';

// What a garment is cut on: the fitted skin, but smooth over whatever hangs.
export function clothedPositions(mesh) {
  const out = fittedPositions(mesh), way = mesh.geometry.attributes[CLOTHED];
  if (way) plain(way).forEach((v, k) => { out[k] += v; });
  return out;
}

// Whoever asks for the skin of the same body again while a figure is put together
// gets the same search. It is let go right after.
const recent = new Map();
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
export function triangleGrid(body, points, index, size) {
  const known = recent.get(body);
  if (known && same(known.points, points) && same(known.index, index)) return known.nearest;
  const list = [], corners = [], a = new Vector3(), b = new Vector3(), c = new Vector3(), triangle = new Triangle(a, b, c);
  for (let k = 0; k < index.length; k += 3) {
    a.fromArray(points, 3 * index[k]);
    b.fromArray(points, 3 * index[k + 1]);
    c.fromArray(points, 3 * index[k + 2]);
    if (triangle.getArea() < 1e-12) continue;
    list.push(k);
    corners.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
  const flat = Float64Array.from(corners), cells = triangleCells(flat, size), limit = { least: Infinity }, point = new Vector3();
  let best = -1, p;
  const visit = (n, spot) => {
    const x = spot[0] - p.x, y = spot[1] - p.y, z = spot[2] - p.z, d = Math.sqrt(x * x + y * y + z * z);
    if (!(d < limit.least)) return;
    limit.least = d;
    best = n;
    point.fromArray(spot);
  };
  // The triangle and the point on it stay as they are until the next question.
  const hit = { ids: [0, 0, 0], triangle, point };
  function nearest(from, maxDistance) {
    p = from;
    best = -1;
    limit.least = Infinity;
    cells.begin();
    for (let ring = 0; (ring - 1) * size <= Math.min(limit.least, maxDistance); ring++) cells.ring(p.x, p.y, p.z, ring, limit, visit);
    if (!(limit.least <= maxDistance)) return null;
    for (let k = 0; k < 3; k++) hit.ids[k] = index[list[best] + k];
    a.fromArray(flat, 9 * best);
    b.fromArray(flat, 9 * best + 3);
    c.fromArray(flat, 9 * best + 6);
    return hit;
  }
  if (!recent.size) queueMicrotask(() => recent.clear());
  recent.set(body, { points, index, nearest });
  return nearest;
}

// The four strongest joints of a weighted mix of vertices, as [joint, weight].
export function skinBlender({ skinIndex, skinWeight }) {
  const joints = plain(skinIndex), weights = plain(skinWeight), size = skinIndex.itemSize, own = [], held = [];
  return parts => {
    let count = 0;
    for (let i = 0; i < parts.length; i++) {
      const [vertex, share] = parts[i];
      for (let k = size * vertex; k < size * vertex + 4; k++) {
        const w = weights[k] * share, joint = joints[k];
        if (!(w > 0)) continue;
        let j = 0;
        while (j < count && own[j] !== joint) j++;
        if (j === count) held[count++] = 0;
        own[j] = joint;
        held[j] += w;
      }
    }
    // The strongest first, equal ones as they came.
    for (let i = 1; i < count; i++) {
      const joint = own[i], w = held[i];
      let j = i;
      for (; j && held[j - 1] < w; j--) {
        own[j] = own[j - 1];
        held[j] = held[j - 1];
      }
      own[j] = joint;
      held[j] = w;
    }
    const sum = [];
    let total = 0;
    count = Math.min(count, 4);
    for (let j = 0; j < count; j++) total += held[j];
    for (let j = 0; j < count; j++) sum.push([own[j], held[j] / total]);
    return sum;
  };
}

// Interpolated skin weights of the nearest point on the fitted body, as
// [joint, weight] pairs, or null further away than `maxDistance`. `normal` is
// set to the way the body faces there.
export function nearestSkin(bodyMesh, maxDistance = .15) {
  const body = bodyMesh.geometry;
  const index = fullIndex(body)?.array ?? Uint32Array.from({ length: body.attributes.position.count }, (_, i) => i);
  const nearest = triangleGrid(body, fittedPositions(bodyMesh), index, .025);
  const share = new Vector3(), blendSkin = skinBlender(body.attributes), parts = [[0, 0], [0, 0], [0, 0]];
  return (p, normal) => {
    const hit = nearest(p, maxDistance);
    if (!hit) return null;
    if (normal) hit.triangle.getNormal(normal);
    hit.triangle.getBarycoord(hit.point, share);
    for (let corner = 0; corner < 3; corner++) {
      parts[corner][0] = hit.ids[corner];
      parts[corner][1] = share.getComponent(corner);
    }
    return blendSkin(parts);
  };
}

// Copy interpolated skin weights from the nearest point on the fitted body.
// `outward` receives the way the body faces there, three numbers per vertex.
export const transferSkin = (...given) => finish(transferring(...given));
export function* transferring(geometry, bodyMesh, { maxDistance = .15, outward } = {}) {
  const nearest = nearestSkin(bodyMesh, maxDistance), { position } = geometry.attributes;
  const joints = new Uint16Array(position.count * 4), weights = new Float32Array(position.count * 4);
  const p = new Vector3(), normal = new Vector3();
  for (let i = 0; i < position.count; i++) {
    if (!(i % 512)) yield;
    const skin = nearest(p.fromBufferAttribute(position, i), outward && normal);
    if (!skin) throw new RangeError('Garment vertex ' + i + ' is more than ' + maxDistance + ' m from the body');
    if (outward) normal.toArray(outward, 3 * i);
    for (let j = 0; j < skin.length; j++) [joints[4 * i + j], weights[4 * i + j]] = skin[j];
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  return geometry;
}

// Fabric bridges creases such as the armpit, so it bends over a wider band than
// skin. Averages the weights of neighbours, except near the hems, where the
// garment has to stay with the visible skin. inset is the distance to the hem.
function* evenSkin(joints, weights, triangles, inset, count, passes) {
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
  yield;
  const near = around.map(set => [...set]), shares = near.map((list, i) => .5 * MathUtils.smoothstep(inset[i], .035, .06) / list.length);
  for (let pass = 0; pass < passes; pass++) {
    if (pass % 4 === 0) yield;
    const next = now.slice();
    for (let i = 0; i < count; i++) {
      const share = shares[i], own = i * width;
      if (!share) continue;
      for (const n of near[i]) for (let j = 0, other = n * width; j < width; j++) next[own + j] += share * (now[other + j] - now[own + j]);
    }
    now = next;
  }
  yield;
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
function* relaxFabric(geometry, around, inset, ease, allowance) {
  const { position, normal } = geometry.attributes;
  const offset = new Vector3(), n = new Vector3(), scale = inset.map((d, i) => MathUtils.smoothstep(d, .004, .05) * (allowance?.[i] ?? 1));
  const points = scale.map((factor, i) => new Vector3().fromBufferAttribute(position, i)
    .addScaledVector(offset.fromBufferAttribute(normal, i), factor * ease));
  const shift = new Float32Array(scale.length);
  for (let pass = 0; pass < 10; pass++) {
    if (pass % 3 === 0) yield;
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
export const cutGarment = (...given) => finish(cutting(...given));
export function* cutting(bodyMesh, cover, { thickness = .005, ease = 0, room } = {}) {
  const body = bodyMesh.geometry, points = clothedPositions(bodyMesh);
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
  yield;
  const depth = Float64Array.from({ length: points.length / 3 }, (_, i) => cover(p.fromArray(points, 3 * i), i));
  const blendSkin = skinBlender(body.attributes), made = new Map(), position = [], joints = [], weights = [], inset = [], triangles = [];
  const allowance = room && [];
  // A garment vertex on the body edge a-b, where t is the share of b.
  function vertex(a, b = a, t = 0) {
    const key = a + '_' + b;
    if (made.has(key)) return made.get(key);
    p.fromArray(points, 3 * a).lerp(new Vector3().fromArray(points, 3 * b), t);
    n.fromBufferAttribute(normals, a).lerp(new Vector3().fromBufferAttribute(normals, b), t).normalize();
    const skin = blendSkin([[a, 1 - t], [b, t]]);
    const scale = room?.(p, skin) ?? 1;
    allowance?.push(scale);
    position.push(...p.addScaledVector(n, thickness * scale).toArray());
    for (let j = 0; j < 4; j++) {
      joints.push(skin[j]?.[0] ?? 0);
      weights.push(skin[j]?.[1] ?? 0);
    }
    inset.push(a === b ? depth[a] : 0);
    made.set(key, made.size);
    return made.size - 1;
  }
  for (let k = 0; k < index.count; k += 3) {
    if (!(k % 24576)) yield;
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
  yield;
  const around = yield* evenSkin(joints, weights, triangles, inset, made.size, 16);
  yield;
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(weights), 4));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  if (ease) yield* relaxFabric(geometry, around, inset, ease, allowance);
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
    // The shapes the mesh has now come on top of what is stored.
    delta.copy(p).applyMatrix4(transform.invert()).sub(unposed(mesh, i, start)).clampLength(0, limit);
    start.fromBufferAttribute(position, i).add(delta);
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

// What a page binds itself. The library fits its own garments to a bent knee where it makes them.
export const guests = new WeakSet();
export function bindGuest(...args) {
  const mesh = bindGarment(...args);
  guests.add(mesh);
  return mesh;
}

// Leave out the body triangles that lie completely under clothing. `covered`
// is a flag per vertex or a function of the vertex index. `tuck` says how far
// covered corners of the triangles that stay go inwards, `beneath` which
// uncovered ones do too. `line` moves such a corner on to where the skin ends,
// where one can look in under the cloth and would see the teeth of the mesh.
export function hideCovered(bodyMesh, covered, { tuck, beneath, line } = {}) {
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
      line?.(i, p);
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

// What a page cuts belongs on the resting body. The shape of a raised arm is part of the pose
// and comes on top later, so it is off while the skin is read.
const atRest = (work, body) => (...given) => {
  const { morphTargetDictionary: names, morphTargetInfluences: now } = given[body], held = now?.slice();
  for (const name in names) if (name.startsWith('raised_')) now[names[name]] = 0;
  try { return work(...given); } finally { held?.forEach((share, m) => { now[m] = share; }); }
};
export const fittedAtRest = /* @__PURE__ */ atRest(fittedPositions, 0), cutAtRest = /* @__PURE__ */ atRest(cutGarment, 0), skinAtRest = /* @__PURE__ */ atRest(transferSkin, 1);
