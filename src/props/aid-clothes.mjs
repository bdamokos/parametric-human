// MIT code · CC0 1.0 procedural geometry. What a rider wears gives way to the
// seat of a pushchair: the back of a jacket stays in front of the backrest and
// its hem bunches on the seat. Metres.
import { Float32BufferAttribute, MathUtils, Matrix4, Vector3 } from 'three';
import { addIdentity } from '../geometry.mjs';

const ACROSS = 12, ALONG = 90, SOFT = .004, NAME = 'against_seat', settled = new WeakMap();
const free = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky|head|jaw|eye|tongue|lid)/;

// The cloth of the seat as a grid of points with the way out of it.
function gridOf({ above, w }) {
  const rows = Array.from({ length: ACROSS + 1 }, (_, i) => Array.from({ length: ALONG + 1 }, (_, j) => {
    const u = 2 * i / ACROSS - 1, t = j / ALONG, p = above(u, t, 0);
    return { p, n: above(u, t, .01).sub(p).normalize() };
  }));
  // How far a point lies in front of the cloth, and which way that is. Nothing
  // beside, above or below the seat.
  return (p, n) => {
    const across = (1 - p.x / w) * ACROSS / 2;
    if (across < 0 || across > ACROSS) return Infinity;
    const row = rows[Math.round(across)];
    let near = Infinity, at = 0;
    for (let j = 0; j <= ALONG; j++) {
      const q = row[j].p, d = (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
      if (d < near) { near = d; at = j; }
    }
    if (!at || at === ALONG) return Infinity;
    n.copy(row[at].n);
    return (p.x - row[at].p.x) * n.x + (p.y - row[at].p.y) * n.y + (p.z - row[at].p.z) * n.z;
  };
}

// Cloth that would lie behind the seat lies on it, the inner layer above the outer one.
const kept = out => {
  const low = .002 + .004 * Math.exp(Math.min(0, out) / .03);
  return low + SOFT * Math.log1p(Math.exp(Math.min(40, (out - low) / SOFT)));
};

/** Lays the clothes of a rider, as both are now, on the seat of a chair. They
 * keep that shape while they move with the rider. Returns what takes it back. */
export function layOnSeat(chair, seat, rider) {
  settled.get(rider)?.();
  rider.root.updateMatrixWorld(true);
  chair.updateWorldMatrix(true, true);
  const into = chair.matrixWorld.clone().invert(), depth = gridOf(seat), undo = [];
  const p = new Vector3(), n = new Vector3(), d = new Vector3(), skin = new Matrix4(), sum = new Matrix4(), part = new Matrix4();
  for (const mesh of new Set(rider.lod.flat())) {
    if (!mesh.isSkinnedMesh || !/^Garment_/.test(mesh.material.name)) continue;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton, loose = bones.map(bone => free.test(bone.name));
    const move = new Float32Array(3 * position.count), to = mesh.matrixWorld.clone().multiply(mesh.bindMatrixInverse), carried = bones.map((bone, i) => part.multiplyMatrices(bone.matrixWorld, boneInverses[i]).clone());
    let any = false;
    for (let i = 0; i < position.count; i++) {
      let arms = 0;
      for (let j = 0; j < 4; j++) if (loose[skinIndex.getComponent(i, j)]) arms += skinWeight.getComponent(i, j);
      if (arms > .3) continue;
      const out = depth(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(into), n);
      if (out > .03 || out < -.2) continue;
      sum.elements.fill(0);
      for (let j = 0; j < 4; j++) {
        const share = skinWeight.getComponent(i, j), { elements } = carried[skinIndex.getComponent(i, j)];
        for (let k = 0; k < 16; k++) sum.elements[k] += share * elements[k];
      }
      // From the pose back to the shape that the bones carry.
      skin.multiplyMatrices(to, sum).multiply(mesh.bindMatrix).premultiply(into).setPosition(0, 0, 0);
      d.copy(n).multiplyScalar(kept(out) - out).applyMatrix4(skin.invert()).toArray(move, 3 * i);
      any = true;
    }
    if (!any) continue;
    const { geometry, morphTargetDictionary, morphTargetInfluences } = mesh;
    let release;
    addIdentity(mesh, NAME, new Float32BufferAttribute(move, 3), new Float32BufferAttribute(new Float32Array(move.length), 3), free => { release = free; });
    mesh.morphTargetInfluences[mesh.morphTargetDictionary[NAME]] = 1;
    undo.push(() => {
      const now = mesh.morphTargetInfluences.slice(0, -1);
      release();
      Object.assign(mesh, { geometry, morphTargetDictionary, morphTargetInfluences: morphTargetInfluences && now });
    });
  }
  const back = () => { settled.delete(rider); for (const step of undo.splice(0)) step(); };
  settled.set(rider, back);
  return back;
}
