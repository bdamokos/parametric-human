// One more identity target for a figure that is still in its bind pose, given as
// a rule for where each point of the skin goes. Joints stay where they are.
import { Float32BufferAttribute } from 'three';
import { contract } from '../contract.mjs';
import { addIdentity, plain, turnedNormals } from '../geometry.mjs';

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
    const [turned] = turnedNormals(mesh, points, [moved], identity, true), had = mesh.morphTargetDictionary?.[name], { position, normal } = mesh.geometry.morphAttributes;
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
