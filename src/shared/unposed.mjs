import { Vector3 } from 'three';

const move = new Vector3(), moved = new Vector3();

/** The corner `i` of a mesh with its shapes, before the skeleton moves it. `Mesh.prototype.getVertexPosition` gives
 * a skinned mesh that point in three.js 187, and the posed one since 188. */
export function unposed(mesh, i, target) {
  const { geometry: { attributes, morphAttributes, morphTargetsRelative }, morphTargetInfluences: shares } = mesh, shapes = morphAttributes.position;
  target.fromBufferAttribute(attributes.position, i);
  if (!shapes || !shares) return target;
  moved.set(0, 0, 0);
  for (let k = 0; k < shapes.length; k++) if (shares[k] !== 0) {
    move.fromBufferAttribute(shapes[k], i);
    moved.addScaledVector(morphTargetsRelative ? move : move.sub(target), shares[k]);
  }
  return target.add(moved);
}
