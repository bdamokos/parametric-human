import { Float32BufferAttribute, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { baseGeometry, mountGeometry, releaseShared, shareGeometry, unmountGeometry } from '../shared/own-geometry.mjs';
import { upload } from '../shared/upload.mjs';
import { extendGeometry, refine } from './contact-indent-refine.mjs';

export function sample(mesh, fields = []) {
  mesh.updateWorldMatrix(true, false);
  mesh.updateMatrixWorld(true);
  const { geometry } = mesh, count = geometry.attributes.position.count;
  const active = fields.filter(field => field.depth !== 0);
  // Covered skin still supports the cloth. Only rendered cloth faces can split.
  const faces = active.length ? geometry.index : geometry.userData.fullIndex ?? geometry.index;
  const index = faces?.array ?? Uint32Array.from({ length: count }, (_, i) => i);
  const before = new Float64Array(3 * count), point = new Vector3();
  for (let i = 0; i < count; i++) mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).toArray(before, 3 * i);
  const surface = active.length ? refine(geometry, before, index, active) : { before, index };
  return { mesh, ...surface, points: surface.before.slice(), shadow: new Float32Array(surface.before.length / 3) };
}

function copy(source, old) {
  const size = source.count * source.itemSize;
  const target = old && old !== source && old.array instanceof Float32Array && old.array.length === size
    ? old : new Float32BufferAttribute(new Float32Array(size), source.itemSize);
  if (source.array instanceof Float32Array && !source.normalized && !source.isInterleavedBufferAttribute) {
    target.array.set(source.array);
  } else {
    for (let i = 0; i < source.count; i++) {
      for (let k = 0; k < source.itemSize; k++) target.array[i * source.itemSize + k] = source.getComponent(i, k);
    }
  }
  upload(target);
  return target;
}

function changes(before, after, index) {
  const moved = new Uint8Array(before.length / 3), around = moved.slice();
  for (let i = 0, k = 0; i < before.length; i += 3, k++) {
    moved[k] = Math.abs(before[i] - after[i]) + Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2]) > 1e-10;
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    if (moved[a] || moved[b] || moved[c]) around[a] = around[b] = around[c] = 1;
  }
  return { moved, around };
}

function normals(points, index, around) {
  const sums = new Float64Array(points.length), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let f = 0; f < index.length; f += 3) {
    const i = index[f], j = index[f + 1], k = index[f + 2];
    if (!around[i] && !around[j] && !around[k]) continue;
    a.fromArray(points, 3 * i);
    b.fromArray(points, 3 * j).sub(a).cross(c.fromArray(points, 3 * k).sub(a));
    for (let corner = f; corner < f + 3; corner++) {
      const o = 3 * index[corner];
      sums[o] += b.x;
      sums[o + 1] += b.y;
      sums[o + 2] += b.z;
    }
  }
  return sums;
}

function skinning(mesh, { skinIndex, skinWeight }) {
  const matrix = new Matrix3();
  if (!mesh.isSkinnedMesh) return () => matrix;
  const { skeleton, bindMatrix, bindMatrixInverse } = mesh, temp = new Matrix4();
  const bones = skeleton.bones.map((bone, i) => new Matrix3().setFromMatrix4(
    temp.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[i]).premultiply(bindMatrixInverse).multiply(bindMatrix),
  ).elements);
  return i => {
    const e = matrix.elements;
    e.fill(0);
    for (let j = 0; j < 4; j++) {
      const weight = skinWeight.getComponent(i, j);
      if (!weight) continue;
      const bone = bones[skinIndex.getComponent(i, j)];
      for (let k = 0; k < 9; k++) e[k] += bone[k] * weight;
    }
    return matrix;
  };
}

function baseInfluence(geometry, weights, channel) {
  if (geometry.morphTargetsRelative || !geometry.morphAttributes[channel]?.length) return 1;
  return 1 - weights.reduce((sum, w) => sum + w, 0);
}

function prepare(geometry, source, painted, previous) {
  const { attributes } = source, own = previous?.geometry.attributes;
  const position = copy(attributes.position, own?.position), normal = copy(attributes.normal, own?.normal);
  geometry.attributes = { ...attributes, position, normal };
  // Retain a color buffer once this material uses it so its GPU allocation is reused.
  const colorBuffer = attributes.color && (painted || previous?.colorBuffer)
    ? copy(attributes.color, previous?.colorBuffer) : undefined;
  if (colorBuffer) geometry.attributes.color = colorBuffer;
  geometry.setIndex(source.index);
  geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
  geometry.groups = source.groups.slice();
  geometry.userData = { ...source.userData };
  geometry.morphAttributes = source.morphAttributes;
  geometry.morphTargetsRelative = source.morphTargetsRelative;
  return colorBuffer;
}

// Preserve the contact's change as its source moves. New vertices take the
// same interpolated source position and normal as they did when refined.
function followSource(geometry, source, edges) {
  const nested = baseGeometry(source) !== source;
  const channels = ['position', 'normal', 'color'].filter(name =>
    source.attributes[name] && geometry.attributes[name] !== source.attributes[name]);
  const layers = channels.map(name => {
    const target = geometry.attributes[name], size = target.itemSize;
    let delta, rest;
    function read() {
      const current = source.attributes[name];
      rest ??= new Float32Array(target.count * size);
      for (let i = 0; i < current.count; i++) {
        for (let k = 0; k < size; k++) rest[i * size + k] = current.getComponent(i, k);
      }
      for (let e = 0, i = current.count; e < edges.length; e += 2, i++) {
        for (let k = 0; k < size; k++) rest[i * size + k] = .5 * (rest[edges[e] * size + k] + rest[edges[e + 1] * size + k]);
      }
    }
    if (nested) {
      read();
      delta = Float32Array.from(rest, (value, n) => target.getComponent(Math.floor(n / size), n % size) - value);
    }
    return active => {
      read();
      for (let i = 0; i < target.count; i++) for (let k = 0; k < size; k++) {
        const n = i * size + k;
        target.setComponent(i, k, rest[n] + (active ? delta?.[n] ?? 0 : 0));
      }
      upload(target);
    };
  });
  return active => { for (const lay of layers) lay(active); };
}

export function paint({ mesh, before, points, index, shadow, refinement }, previous) {
  const source = mesh.geometry, base = source.attributes;
  const { moved, around } = changes(before, points, index);
  if (!around.some(Boolean)) return null;
  const painted = base.color && base.color.itemSize >= 3 && shadow.some(Boolean)
    && [mesh.material].flat().every(material => material.vertexColors);
  const reuse = previous?.source === source && !previous.refined && !refinement;
  const geometry = reuse ? previous.geometry : shareGeometry(source);
  try {
    let colorBuffer;
    if (refinement) extendGeometry(geometry, refinement);
    else colorBuffer = prepare(geometry, source, painted, reuse ? previous : null);
    const { attributes, morphAttributes } = geometry, { position, normal, color } = attributes;
    // Sample the extended weights and morphs without installing a half-painted mesh.
    const extended = refinement && Object.create(mesh, { geometry: { value: geometry } });
    const from = normals(before, index, around), to = normals(points, index, around);
    const inverseWorld = new Matrix3().setFromMatrix4(mesh.matrixWorld.clone().invert());
    const normalWorld = new Matrix3().getNormalMatrix(mesh.matrixWorld), inverseNormalWorld = normalWorld.clone().invert();
    const matrixAt = skinning(mesh, attributes), inverse = new Matrix3();
    const weights = mesh.morphTargetInfluences ?? [];
    const posBase = baseInfluence(source, weights, 'position'), normBase = baseInfluence(source, weights, 'normal');
    if (Math.abs(posBase) < 1e-8 || Math.abs(normBase) < 1e-8) throw new RangeError('Contact cannot change a fully replaced morph target');
    const original = new Vector3(), delta = new Vector3(), a = new Vector3(), b = new Vector3();
    const turn = new Quaternion(), posed = new Vector3(), rotated = new Vector3();
    for (let i = 0, k = 0; i < position.count; i++, k += 3) {
      const added = i >= base.position.count;
      if (!around[i] && !added) continue;
      const matrix = matrixAt(i);
      if (Math.abs(matrix.determinant()) < 1e-8) throw new RangeError('Contact cannot invert a collapsed skin blend');
      inverse.copy(matrix).invert();
      if (moved[i] || added) {
        // Skinning an interpolated bind position generally misses the original
        // posed triangle, even on transition edges outside the displacement.
        if (added) extended.getVertexPosition(i, original).applyMatrix4(mesh.matrixWorld);
        else original.fromArray(before, k);
        delta.fromArray(points, k).sub(original);
        delta.applyMatrix3(inverseWorld).applyMatrix3(inverse).multiplyScalar(1 / posBase);
        original.fromBufferAttribute(position, i).add(delta);
        position.setXYZ(i, original.x, original.y, original.z);
        if (painted && shadow[i]) {
          const light = 1 - shadow[i];
          color.setXYZ(i, light * color.getX(i), light * color.getY(i), light * color.getZ(i));
        }
      }
      a.fromArray(from, k);
      b.fromArray(to, k);
      if (!a.lengthSq() || !b.lengthSq()) continue;
      // Carry the original shading with the change in posed triangle normals.
      // This keeps authored normals and their splits across UV and material seams.
      turn.setFromUnitVectors(a.normalize(), b.normalize());
      original.fromBufferAttribute(normal, i);
      posed.copy(original).multiplyScalar(normBase);
      (morphAttributes.normal ?? []).forEach((attribute, n) => {
        if (weights[n]) posed.addScaledVector(delta.fromBufferAttribute(attribute, i), weights[n]);
      });
      posed.applyMatrix3(matrix).applyMatrix3(normalWorld);
      rotated.copy(posed).applyQuaternion(turn).sub(posed);
      original.add(rotated.applyMatrix3(inverseNormalWorld).applyMatrix3(inverse).multiplyScalar(1 / normBase));
      normal.setXYZ(i, original.x, original.y, original.z);
    }
    geometry.boundingBox = geometry.boundingSphere = null;
    if (previous && !reuse) releaseShared(previous.geometry, previous.source);
    return { mesh, source, geometry, colorBuffer, refined: !!refinement,
      refresh: followSource(geometry, source, refinement?.edges ?? []) };
  } catch (error) {
    if (geometry !== previous?.geometry) releaseShared(geometry, source);
    throw error;
  }
}

// Each source of pressure owns a removable layer. Prepare all its meshes
// before mounting any, and restore the old bounds when the pressure lifts.
export function impressions() {
  const cache = new Map(), active = [];

  function clear() {
    for (const { mesh, geometry, box, sphere, culling } of active.splice(0)) {
      unmountGeometry(geometry);
      mesh.frustumCulled = culling;
      if (mesh.isSkinnedMesh) {
        mesh.boundingBox = box;
        mesh.boundingSphere = sphere;
      }
    }
  }

  return {
    clear,
    apply(surfaces) {
      const ready = [];
      for (const surface of surfaces) {
        const { mesh } = surface;
        const previous = cache.get(mesh);
        if (previous && previous.source !== mesh.geometry) {
          releaseShared(previous.geometry, previous.source);
          cache.delete(mesh);
        }
        const posing = paint(surface, cache.get(mesh));
        if (posing) {
          cache.set(mesh, posing);
          ready.push(posing);
        }
      }
      for (const posing of ready) {
        const { mesh, geometry, source, refresh } = posing;
        active.push({ ...posing, box: mesh.boundingBox, sphere: mesh.boundingSphere, culling: mesh.frustumCulled });
        mountGeometry(mesh, geometry, source, refresh);
        mesh.frustumCulled = false;
        if (mesh.isSkinnedMesh) mesh.boundingBox = mesh.boundingSphere = null;
      }
    },
    dispose() {
      clear();
      for (const { source, geometry } of cache.values()) releaseShared(geometry, source);
      cache.clear();
    },
  };
}
