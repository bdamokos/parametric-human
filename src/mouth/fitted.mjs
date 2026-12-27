import { BufferAttribute } from 'three';
import { ownPoints } from '../geometry.mjs';

// Bind-space positions with the fixed identity weights applied.
export function fitted(mesh, names) {
  const { position } = mesh.geometry.attributes, out = Float64Array.from(position.array);
  for (const name of names) {
    const index = mesh.morphTargetDictionary?.[name], w = mesh.morphTargetInfluences?.[index];
    if (!w) continue;
    const delta = mesh.geometry.morphAttributes.position[index].array;
    for (let i = 0; i < out.length; i++) out[i] += w * delta[i];
  }
  return out;
}

// Where the teeth and gums of a figure would stand in an even row, by mesh, for
// those that were moved. The soft tongue keeps the form it has there: it is too
// coarse to follow a single tooth, and sinks a little into one that leans in.
export const evenRow = new WeakMap();

// Points and normals of its own for the mesh of one figure, until `back` is called.
export function ownMesh(mesh, back) {
  const { geometry } = mesh;
  ownPoints(mesh, back);
  back(() => { mesh.geometry = geometry; });
}

// Write fitted points back as points of the base, which its identity targets then move.
export function write(mesh, points, before) {
  const { position } = mesh.geometry.attributes;
  for (let i = 0; i < points.length; i++) position.array[i] += points[i] - before[i];
  position.needsUpdate = true;
}

export function ownColour(mesh) {
  const { color } = mesh.geometry.attributes, copy = new BufferAttribute(new Float32Array(color.count * 3), 3);
  for (let i = 0; i < color.count; i++) for (let k = 0; k < 3; k++) copy.setComponent(i, k, color.getComponent(i, k));
  return mesh.geometry.attributes.color = copy;
}
