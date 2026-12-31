import assert from 'node:assert/strict';
import { forearmTwists } from '../../src/shared/forearm-twist.mjs';

// Catches a sleeve or a wrist left on the forearm's own joint, which would stay still while the palm turns.
export function sleevesTurn(figure) {
  const { bones } = figure.skeleton, carried = {};
  for (const { geometry: { attributes: { skinIndex, skinWeight } } } of figure.lod.flat().filter(mesh => mesh.isSkinnedMesh)) {
    for (let i = 0; i < skinIndex.count; i++) for (let j = 0; j < 4; j++) {
      const { name } = bones[skinIndex.getComponent(i, j)];
      carried[name] = (carried[name] ?? 0) + skinWeight.getComponent(i, j);
    }
  }
  for (const side of ['l', 'r']) {
    assert.ok(!carried['lowerarm_' + side], 'skin or cloth on lowerarm_' + side);
    for (const name of forearmTwists(side)) assert.ok(carried[name] > 0, 'nothing on ' + name);
  }
}
