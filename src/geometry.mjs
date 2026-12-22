import { releaseShared, shareGeometry } from './shared/own-geometry.mjs';

export { releaseShared, shareGeometry };

// Give one figure's mesh an identity target of its own. The template keeps its
// geometry, and `own` takes the function that frees the copy.
export function addIdentity(mesh, name, move, tilt, own) {
  const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source);
  const { position = [], normal = [] } = source.morphAttributes, k = position.length;
  geometry.morphAttributes = { position: [...position, move] };
  if (normal.length === k) geometry.morphAttributes.normal = [...normal, tilt];
  geometry.morphTargetsRelative = true;
  mesh.morphTargetDictionary = { ...mesh.morphTargetDictionary, [name]: k };
  mesh.morphTargetInfluences = [...mesh.morphTargetInfluences ?? [], 0];
  own(() => releaseShared(geometry, source));
}
