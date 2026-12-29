// Swing for whatever hangs loose on a figure: earrings, charms, tags. Pose or
// move the figure first, by any means, then call update(dt) once a frame.
import { isAdult } from '../shared/grown.mjs';
import { hangingOf, settleHanging } from '../shared/hung.mjs';
import { createHangingSolver } from '../shared/hanging.mjs';

export { settleHanging };

// `extra` are more pendulums for the same clock, as shared/hanging.mjs
// describes them, such as a tag on something that the figure carries.
export function createHangingMotion(figure, { extra = [], gravity = figure?.gravity } = {}) {
  if (!isAdult(figure)) throw new RangeError('Hanging motion is for adult figures');
  const record = hangingOf(figure), solver = record?.solver, more = extra.length ? createHangingSolver({ gravity }) : null;
  if (record?.moving) throw new Error('This figure already has a hanging motion');
  for (const body of extra) more.add(body);
  const prior = solver?.gravity;
  if (gravity !== undefined) solver?.setGravity(gravity);
  const all = [solver, more].filter(Boolean), token = {};
  if (record) record.moving = token;
  const pose = () => {
    if (record && record.moving !== token) throw new Error('This hanging motion was disposed');
    figure.root.updateWorldMatrix(true, false);
    figure.root.updateMatrixWorld(true);
  };
  const motion = {
    update(dt) {
      if (!(dt >= 0)) throw new RangeError('Expected a time step in seconds');
      pose();
      for (const one of all) one.update(dt);
    },
    settle() { pose(); for (const one of all) one.settle(); },
    reset() { pose(); for (const one of all) one.reset(); },
    // The state at `time` for a film that starts anywhere. `poseAt(t)` poses the
    // figure, and the swing builds up over `warmUp` seconds before.
    seek(time, poseAt, { warmUp = 1.5, step = 1 / 60 } = {}) {
      const count = Math.max(1, Math.ceil(warmUp / step));
      for (let i = 0; i <= count; i++) {
        poseAt(time - (count - i) * step);
        if (i) motion.update(step); else motion.reset();
      }
    },
    dispose() {
      if (!record || record.moving !== token) return;
      record.moving = null;
      if (gravity !== undefined) solver.setGravity(prior);
      settleHanging(figure);
    },
  };
  motion.reset();
  return motion;
}
