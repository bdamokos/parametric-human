// Garments that a page has bound itself follow the flesh of the knees below them.
// Cloth that lies on the skin goes all the way with it, loose cloth hangs from the joints.
import { Float32BufferAttribute, MathUtils, Vector3 } from 'three';
import { fittedPositions, guests } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { shareGeometry } from './own-geometry.mjs';

// How far over the skin cloth goes along with it in full, and from where on not at all.
const CLOSE = [.02, .05];

export function kneeCloth(figure) {
  const worn = new Map(), point = new Vector3(), way = new Vector3(), light = new Vector3();
  function fit(mesh, legs) {
    const source = mesh.geometry, { position, normal } = source.attributes, at = fittedPositions(mesh), stitches = [];
    for (let i = 0; i < position.count; i++) {
      const leg = legs[point.fromArray(at, 3 * i).x < 0 ? 1 : 0], hit = Math.abs(point.y - leg.origin.y) < .27 && leg.nearest(point);
      const share = hit ? 1 - MathUtils.smoothstep(hit.point.distanceTo(point), ...CLOSE) : 0;
      if (share) stitches.push({ i, leg, ids: [...hit.ids], weights: hit.triangle.getBarycoord(hit.point, new Vector3()).multiplyScalar(share).toArray() });
    }
    const own = { stitches, geometry: source };
    if (!stitches.length) return own;
    // The geometry of the page can be on other figures too.
    const geometry = own.geometry = mesh.geometry = shareGeometry(source);
    own.points = plain(position);
    geometry.attributes.position = new Float32BufferAttribute(own.points, 3);
    if (normal) geometry.attributes.normal = new Float32BufferAttribute(own.light = plain(normal), 3);
    source.addEventListener('dispose', () => geometry.dispose());
    return own;
  }
  // `moved` says that the legs have a new shape, or only garments that came since are fitted.
  return (legs, moved) => {
    for (const mesh of new Set(figure.lod.flat())) {
      if (!guests.has(mesh) || mesh.skeleton !== figure.skeleton) continue;
      let own = worn.get(mesh);
      if (own?.geometry === mesh.geometry && !moved) continue;
      if (own?.geometry !== mesh.geometry) worn.set(mesh, own = fit(mesh, legs));
      const { position, normal } = own.geometry.attributes;
      for (const { i, leg, ids, weights } of own.stitches) {
        way.fromArray(own.points, 3 * i);
        if (own.light) light.fromArray(own.light, 3 * i);
        ids.forEach((k, c) => {
          way.addScaledVector(leg.points[k].move, weights[c]);
          light.addScaledVector(point.fromArray(leg.lean, 3 * k), weights[c]);
        });
        position.setXYZ(i, way.x, way.y, way.z);
        if (own.light) normal.setXYZ(i, ...light.normalize());
      }
      if (own.stitches.length) {
        position.needsUpdate = true;
        if (own.light) normal.needsUpdate = true;
      }
    }
  };
}
