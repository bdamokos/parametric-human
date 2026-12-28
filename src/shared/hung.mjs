// What hangs loose on each figure, for the parts that add to it, the assembly
// and the motion.
import { createHangingSolver } from './hanging.mjs';

const records = new WeakMap();
export const hangingOf = figure => records.get(figure);
export function hangingFor(figure) {
  if (!records.has(figure)) records.set(figure, { solver: createHangingSolver({ posed: true, gravity: figure.gravity }), moving: null });
  return records.get(figure);
}

// Bring everything to rest in the pose of this moment, also after the figure
// was laid down or turned through its root.
export function settleHanging(figure) {
  const record = records.get(figure);
  if (!record?.solver.bodies) return;
  figure.root.updateWorldMatrix(true, false);
  figure.root.updateMatrixWorld(true);
  record.solver.settle();
}

// For the assembly, after each pose. A motion that runs keeps its swing.
export function restHanging(figure) {
  if (!records.get(figure)?.moving) settleHanging(figure);
}
