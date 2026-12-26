// Clothes that reach the floor lie on it. What of a trouser hem or a coat would
// hang below comes up on to the floor, pressed as thin as cloth is, in the order
// in which it hung. The cut comes back before the next pose.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { motionStates, wornLevels } from '../shared/cloth.mjs';
import { visitLowest } from '../shared/lowest.mjs';

// The height within which cloth lies on the floor, in metres.
const THICK = .006;
const p = new Vector3(), blend = new Matrix4(), joint = new Matrix4(), turn = new Matrix3();

// The skin matrix of a vertex, without its place.
function skinOf(mesh, id) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton, sum = blend.elements.fill(0);
  for (let j = 0; j < 4; j++) {
    const w = skinWeight.getComponent(id, j), i = skinIndex.getComponent(id, j);
    if (!w) continue;
    joint.multiplyMatrices(bones[i].matrixWorld, boneInverses[i]);
    for (let e = 0; e < 16; e++) sum[e] += w * joint.elements[e];
  }
  return turn.setFromMatrix4(blend.multiply(mesh.bindMatrix));
}

export function createFloorCloth(human, floorY, skip = () => false) {
  const state = motionStates.get(human), worn = wornLevels.get(human.skeleton);
  let kept = [];
  function undo() {
    if (!kept.length) return;
    worn.quietly(() => {
      for (const { position, ids, from } of kept) {
        ids.forEach((id, n) => { for (let a = 0; a < 3; a++) position.array[3 * id + a] = from[3 * n + a]; });
        position.needsUpdate = true;
      }
    });
    kept = [];
  }
  // The sleeves are up, the arms in place: now what is left goes to the floor.
  function lay(level = state?.level() ?? 0) {
    undo();
    if (state) state.floor = own;
    worn.quietly(() => {
      for (const mesh of human.lod[level]) {
        if (!mesh.isSkinnedMesh || mesh.bindMode !== 'attached' || !/^Garment_(?!feet)/.test(mesh.material.name) || skip(mesh)) continue;
        const { position } = mesh.geometry.attributes, low = [];
        visitLowest(mesh, () => floorY + THICK, id => {
          mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
          if (p.y < floorY + THICK) low.push(id, p.y);
        });
        if (!low.length) continue;
        const ids = [], from = [];
        for (let n = 0; n < low.length; n += 2) {
          const id = low[n], deep = floorY + THICK - low[n + 1];
          ids.push(id);
          for (let a = 0; a < 3; a++) from.push(position.array[3 * id + a]);
          // Never quite on it, and nothing changes its order.
          const up = deep - THICK * deep / (deep + THICK);
          p.set(0, up, 0).applyMatrix3(skinOf(mesh, id).invert());
          for (let a = 0; a < 3; a++) position.array[3 * id + a] += p.getComponent(a);
        }
        position.needsUpdate = true;
        kept.push({ position, ids, from });
      }
    });
  }
  const own = { lay, undo, dispose() { undo(); if (state?.floor === own) state.floor = null; } };
  return own;
}
