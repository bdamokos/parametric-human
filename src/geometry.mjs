import { releaseShared, shareGeometry } from './shared/own-geometry.mjs';

export { releaseShared, shareGeometry };

// How many targets a mesh has from its base. Those of one figure alone follow them.
const given = new WeakMap();
export const baseTargets = mesh => given.get(mesh) ?? mesh.geometry.morphAttributes.position?.length ?? 0;

// Give one figure's mesh an identity target of its own. The template keeps its
// geometry, and `own` takes the function that frees the copy.
export function addIdentity(mesh, name, move, tilt, own) {
  const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source);
  const { position = [], normal = [] } = source.morphAttributes, k = position.length;
  if (!given.has(mesh)) given.set(mesh, k);
  geometry.morphAttributes = { position: [...position, move] };
  if (normal.length === k) geometry.morphAttributes.normal = [...normal, tilt];
  geometry.morphTargetsRelative = true;
  mesh.morphTargetDictionary = { ...mesh.morphTargetDictionary, [name]: k };
  mesh.morphTargetInfluences = [...mesh.morphTargetInfluences ?? [], 0];
  own(() => releaseShared(geometry, source));
}

// Give one figure's mesh points of its own to move, and leave the template's.
export function ownPoints(mesh, own) {
  const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source), { position, normal } = source.attributes, { fullPosition } = source.userData;
  Object.assign(geometry.attributes, { position: position.clone(), normal: normal.clone() });
  if (fullPosition) geometry.userData.fullPosition = fullPosition === position ? geometry.attributes.position : fullPosition.clone();
  own(() => releaseShared(geometry, source));
}

// The numbers of an attribute, one after the other, for loops over all of them.
export const plain = attribute => !attribute.normalized && !attribute.isInterleavedBufferAttribute ? attribute.array
  : Float64Array.from({ length: attribute.itemSize * attribute.count }, (_, k) => attribute.getComponent(Math.floor(k / attribute.itemSize), k % attribute.itemSize));

// How the normals of a mesh turn when its points move, read from its triangles.
export function turnedNormals({ geometry, morphTargetDictionary }, points, moved, identity) {
  const { attributes: { normal } } = geometry, index = geometry.index ?? { count: normal.count, getX: i => i }, count = points.length / 3, own = new Int32Array(count), known = new Map(), touched = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const key = Math.round(1e6 * points[3 * i]) + ',' + Math.round(1e6 * points[3 * i + 1]) + ',' + Math.round(1e6 * points[3 * i + 2]);
    if (!known.has(key)) known.set(key, i);
    own[i] = known.get(key);
  }
  const before = new Float64Array(3 * count), after = new Float64Array(3 * count), out = new Float32Array(3 * count);
  for (let f = 0; f < index.count; f += 3) {
    const t = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    if (!t.some(i => moved[3 * i] || moved[3 * i + 1] || moved[3 * i + 2])) continue;
    for (const [sum, by] of [[before, 0], [after, 1]]) {
      const [a, b, c] = t.map(i => [0, 1, 2].map(k => points[3 * i + k] + by * moved[3 * i + k]));
      const p = [0, 1, 2].map(k => b[k] - a[k]), q = [0, 1, 2].map(k => c[k] - a[k]), n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
      for (const i of t) for (let k = 0; k < 3; k++) sum[3 * own[i] + k] += n[k];
    }
    for (const i of t) touched[own[i]] = 1;
  }
  const targets = Object.entries(morphTargetDictionary ?? {}).filter(([name]) => identity[name]).map(([name, k]) => [geometry.morphAttributes.normal?.[k], identity[name]]);
  for (let i = 0; i < count; i++) {
    const o = 3 * own[i];
    if (!touched[own[i]]) continue;
    const a = Math.hypot(before[o], before[o + 1], before[o + 2]), b = Math.hypot(after[o], after[o + 1], after[o + 2]);
    if (!a || !b) continue;
    const had = [0, 1, 2].map(k => targets.reduce((sum, [t, w]) => sum + (t ? w * t.getComponent(i, k) : 0), normal.getComponent(i, k))), long = Math.hypot(...had), to = had.map((v, k) => v + long * (after[o + k] / b - before[o + k] / a)), size = Math.hypot(...to) || 1;
    for (let k = 0; k < 3; k++) out[3 * i + k] = to[k] * long / size - had[k];
  }
  return out;
}

// Give a mesh more targets while it is in use, without a new geometry for those who
// hold on to this one. Only one that `source` still owns is copied first.
export function attachTargets(mesh, targets, source, own) {
  if (mesh.geometry === source) {
    const copy = mesh.geometry = shareGeometry(source);
    own(() => releaseShared(copy, source));
  }
  const { geometry } = mesh, { position = [], normal = [] } = geometry.morphAttributes, names = mesh.morphTargetDictionary ??= {}, last = targets.at(-1);
  if (position[names[last.name]] === last.move) return;
  if (!given.has(mesh)) given.set(mesh, position.length);
  const from = names[targets[0].name] ?? position.length, influences = mesh.morphTargetInfluences ??= [];
  // Several meshes and a later version of this geometry may share the lists.
  const next = { ...geometry.morphAttributes, position: [...position.slice(0, from), ...targets.map(({ move }) => move)] };
  if (normal.length === position.length) next.normal = [...normal.slice(0, from), ...targets.map(({ tilt }) => tilt)];
  targets.forEach(({ name }, k) => {
    names[name] = from + k;
    influences[from + k] ??= 0;
  });
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes = next;
}
