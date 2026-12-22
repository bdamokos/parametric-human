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
