// One more identity target for a figure that is still in its bind pose, given as
// a rule for where each point of the skin goes. Joints stay where they are.
import { Float32BufferAttribute } from 'three';
import { contract } from '../contract.mjs';
import { addIdentity, plain } from '../geometry.mjs';

const { hypot, round } = Math;

/** The meshes of the skin among those of a figure, and the finest of them. */
export function skinMeshes(meshes) {
  const all = meshes.filter(mesh => mesh.material.name === contract.asset.materials.skin);
  return { all, finest: all.find(mesh => /^LOD0_/.test(mesh.name) || /^LOD0_/.test(mesh.parent?.name ?? '')) ?? all[0] };
}

/** The points of a mesh as the identity so far leaves them, in its bind pose. */
export function pointsNow({ geometry, morphTargetDictionary }, identity) {
  const out = Float64Array.from(plain(geometry.attributes.position));
  for (const [name, k] of Object.entries(morphTargetDictionary ?? {})) {
    if (!identity[name]) continue;
    const by = plain(geometry.morphAttributes.position[k]);
    for (let i = 0; i < out.length; i++) out[i] += identity[name] * by[i];
  }
  return out;
}

/** The place of a joint in the bind pose, with what the identity so far has moved it by. */
export function jointPlaces(bones, meta, identity) {
  const e = name => bones[name].matrixWorld.elements;
  return name => {
    const p = [e(name)[12], e(name)[13], e(name)[14]];
    for (const [target, offsets] of Object.entries(meta.jointOffsets)) if (identity[target] && offsets[name]) for (let k = 0; k < 3; k++) p[k] += identity[target] * offsets[name][k];
    return p;
  };
}

/**
 * Add the target `name`. `movers(mesh, points)` returns the rule for one mesh,
 * `(i, x, y, z, out)`, which writes how far vertex `i` goes in metres into `out`.
 * Points that lie in one place must get the same answer. Normals follow the
 * triangles. With `rest: false` the target is one that a pose drives and starts at zero.
 * A target that a mesh already has gets the movement on top of its own.
 * Returns the metadata for a figure that has the target.
 */
export function* addShape(meshes, meta, identity, name, movers, own, { rest = true } = {}) {
  const out = [0, 0, 0];
  for (const mesh of skinMeshes(meshes).all) {
    const points = pointsNow(mesh, identity), count = points.length / 3, moved = new Float32Array(3 * count), move = movers(mesh, points);
    for (let i = 0; i < count; i++) {
      if (i % 4000 === 3999) yield;
      out.fill(0);
      move(i, points[3 * i], points[3 * i + 1], points[3 * i + 2], out);
      moved.set(out, 3 * i);
    }
    yield;
    const turned = turnedNormals(mesh, points, moved, identity), had = mesh.morphTargetDictionary?.[name], { position, normal } = mesh.geometry.morphAttributes;
    if (had === undefined) addIdentity(mesh, name, new Float32BufferAttribute(moved, 3), new Float32BufferAttribute(turned, 3), own);
    else for (const [target, by] of [[position[had], moved], [normal?.[had], turned]]) if (target) for (let i = 0; i < by.length; i++) target.array[i] += by[i];
    yield;
  }
  return !rest || meta.targets.identity.includes(name) ? meta : { ...meta,
    targets: { ...meta.targets, identity: [...meta.targets.identity, name] },
    jointOffsets: { ...meta.jointOffsets, [name]: {} },
    statureOffsets: { ...meta.statureOffsets, [name]: 0 },
  };
}

// How the normals of a mesh turn when its points move, read from its triangles.
function turnedNormals({ geometry, morphTargetDictionary }, points, moved, identity) {
  const { index, attributes: { normal } } = geometry, count = points.length / 3, own = new Int32Array(count), known = new Map(), touched = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const key = [0, 1, 2].map(k => round(1e6 * points[3 * i + k])).join();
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
    const a = hypot(before[o], before[o + 1], before[o + 2]), b = hypot(after[o], after[o + 1], after[o + 2]);
    if (!a || !b) continue;
    const had = [0, 1, 2].map(k => targets.reduce((sum, [t, w]) => sum + (t ? w * t.getComponent(i, k) : 0), normal.getComponent(i, k))), long = hypot(...had);
    const to = had.map((v, k) => v + long * (after[o + k] / b - before[o + k] / a)), size = hypot(...to) || 1;
    for (let k = 0; k < 3; k++) out[3 * i + k] = to[k] * long / size - had[k];
  }
  return out;
}
