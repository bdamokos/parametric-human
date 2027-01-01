import { BufferAttribute } from 'three';
import { plain } from '../geometry.mjs';
import { shareGeometry } from './own-geometry.mjs';

const copies = new WeakSet();

/**
 * The geometry of a garment that a page has bound itself can be on other figures too. Whatever
 * shapes it on this one asks here for the copy it may change. All of them get the same. Its targets
 * are moves, as in the library: three.js takes whole shapes too, but a mesh cannot have some of each.
 */
export function guestGeometry(mesh) {
  const source = mesh.geometry;
  if (copies.has(source)) return source;
  const geometry = mesh.geometry = shareGeometry(source);
  copies.add(geometry);
  if (!source.morphTargetsRelative) {
    geometry.morphAttributes = Object.fromEntries(Object.entries(source.morphAttributes).map(([name, shapes]) => {
      const from = source.attributes[name] && plain(source.attributes[name]);
      return [name, from ? shapes.map(to => new BufferAttribute(Float32Array.from(plain(to), (v, k) => v - from[k]), to.itemSize)) : shapes];
    }));
    geometry.morphTargetsRelative = true;
  }
  source.addEventListener('dispose', () => geometry.dispose());
  return geometry;
}
