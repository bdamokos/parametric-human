// Picks the edges of the skin round knees and elbows that are too long for a
// surface that bends. The base has 15 to 45 mm there, which shows as corners in
// the outline of a bent leg. An edge may be longer the further it is from the
// joint, and where the skin is flat.
import { Matrix4, Vector3 } from 'three';

// Shares of the distance to the next joint down the limb, some 400 and 250 mm.
// Beyond `reach` nothing is divided, within `core` everything over `fine`.
const joints = {
  calf: { next: 'foot', core: .15, reach: .37, fine: .030, coarse: .070 },
  lowerarm: { next: 'hand', core: .16, reach: .38, fine: .038, coarse: .085 },
};
// An edge whose ends lean this far apart, in radians, is worth half the length.
const ROUND = .5;

export function jointEdges({ bindMatrix, skeleton: { bones, boneInverses } }) {
  const at = name => {
    const k = bones.findIndex(bone => bone.name === name);
    return k < 0 ? null : new Vector3().setFromMatrixPosition(new Matrix4().multiplyMatrices(boneInverses[k], bindMatrix).invert());
  };
  const places = Object.entries(joints).flatMap(([name, { next, core, reach, fine, coarse }]) => ['l', 'r'].flatMap(side => {
    const centre = at(`${name}_${side}`), end = at(`${next}_${side}`), size = centre && end ? centre.distanceTo(end) : 0;
    return size ? [{ centre, core: core * size, reach: reach * size, fine: fine * size, coarse: coarse * size }] : [];
  }));
  const p = new Vector3(), q = new Vector3(), m = new Vector3(), n = new Vector3();
  return ({ position, normal }) => (a, b) => {
    m.addVectors(p.fromBufferAttribute(position, a), q.fromBufferAttribute(position, b)).multiplyScalar(.5);
    for (const { centre, core, reach, fine, coarse } of places) {
      const far = m.distanceTo(centre);
      if (far >= reach) continue;
      const lean = n.fromBufferAttribute(normal, a).angleTo(m.fromBufferAttribute(normal, b));
      const length = p.distanceTo(q), out = Math.max(0, (far - core) / (reach - core));
      return length > (fine + (coarse - fine) * out) * (1.5 - Math.min(1, lean / ROUND));
    }
    return false;
  };
}
