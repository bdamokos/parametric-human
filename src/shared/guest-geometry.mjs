import { shareGeometry } from './own-geometry.mjs';

const copies = new WeakSet();

/**
 * The geometry of a garment that a page has bound itself can be on other figures too. Whatever
 * shapes it on this one asks here for the copy it may change. All of them get the same.
 */
export function guestGeometry(mesh) {
  const source = mesh.geometry;
  if (copies.has(source)) return source;
  const geometry = mesh.geometry = shareGeometry(source);
  copies.add(geometry);
  source.addEventListener('dispose', () => geometry.dispose());
  return geometry;
}
