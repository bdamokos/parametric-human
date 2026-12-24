import { BufferGeometry } from 'three';

// A per-figure geometry that shares its buffers with a template.
export function shareGeometry(source) {
  const geometry = new BufferGeometry();
  geometry.name = source.name;
  geometry.index = source.index;
  geometry.attributes = { ...source.attributes };
  geometry.morphAttributes = source.morphAttributes;
  geometry.morphTargetsRelative = source.morphTargetsRelative;
  geometry.userData = { ...source.userData };
  return geometry;
}

// Disposing a geometry frees every buffer it lists. Detach those that the
// template still owns first.
export function releaseShared(geometry, source) {
  if (geometry.index === source.index) geometry.index = null;
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (attribute === source.attributes[name]) delete geometry.attributes[name];
  }
  geometry.morphAttributes = {};
  geometry.dispose();
}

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
