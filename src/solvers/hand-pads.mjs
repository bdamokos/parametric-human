import { Vector3 } from 'three';
import { coverOf } from '../shared/own-geometry.mjs';

// Contact is the distal skin support point, not the last joint. Cache indices
// only. Morph targets and joint transforms can change between samples.
const skinCache = new WeakMap();
export function pads(figure) {
  const mesh = figure.lod[0].find(o => o.material.name === 'Human_skin');
  if (skinCache.has(mesh)) return skinCache.get(mesh);
  const { skinIndex, skinWeight } = coverOf(mesh.geometry);
  const byBone = new Map();
  for (let i = 0; i < skinIndex.count; i++) {
    let j = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, j)) j = k;
    const name = mesh.skeleton.bones[skinIndex.getComponent(i, j)].name;
    const root = /^(?:hand|index_01(?:_half|_pad)?)_([lr])$/.exec(name), rest = /^pinky_02(?:_half|_pad)?_([lr])$/.exec(name);
    if (!root && !rest && !/^(thumb|index|middle|ring|pinky)_03_/.test(name)) continue;
    const key = root ? 'root_' + root[1] : rest ? 'rest_' + rest[1] : name;
    if (!byBone.has(key)) byBone.set(key, []);
    byBone.get(key).push(i);
  }
  // `rise(p)` tells how far the surface stands out along the normal at a point.
  function support(name, normal, rise) {
    const p = new Vector3(),
      best = new Vector3();
    let distance = Infinity;
    for (const i of byBone.get(name) ?? []) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      const d = p.dot(normal) - (rise ? rise(p) : 0);
      if (d < distance) {
        distance = d;
        best.copy(p);
      }
    }
    if (!Number.isFinite(distance)) throw RangeError('Missing distal skin for ' + name);
    return best;
  }
  // Every point of the skin round the `root` of an index finger, or of the
  // middle link of a little finger, on which a phone can `rest`.
  support.each = (part, suffix, visit) => {
    const p = new Vector3();
    for (const i of byBone.get(part + suffix) ?? []) visit(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
  };
  skinCache.set(mesh, support);
  return support;
}
