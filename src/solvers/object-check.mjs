import { Quaternion, Vector3 } from 'three';
import { handSkin } from '../shared/hand-contact.mjs';
import { DIGITS } from '../shared/hand-model.mjs';
import { partDistance } from './part-distance.mjs';

// Check the finished pose. At a wrist limit the arm can reach the right
// point yet rotate the thumb clear of the handle. A freely carried object
// rotates with the wrist, so measure against the actual part in that frame.
function contactReader(human, { side, spec, load, rail, loose }) {
  const { mesh, sources, members } = handSkin(human.skeleton, side);
  const parts = [{ part: spec.part, load }];
  if (rail) parts.push({ part: rail, load: [0] });
  const checks = parts.map(({ part, load }) => ({ part, load, distance: partDistance([part]) }));
  const p = new Vector3(), origin = new Vector3(), inverse = new Quaternion(), xyz = [];
  return (frame, held) => {
    const changing = frame.hands[side].open;
    // On the narrow cap only the index lets go during the transfer.
    if (changing && !(loose && held && frame.hands[side].transfer)) return;
    const { orientationError } = frame.arms[side];
    for (const { part, load, distance } of checks) {
      const pose = part.fixed ? frame.fixed : frame.moving;
      origin.fromArray(pose.position);
      inverse.fromArray(pose.rotation).invert();
      for (const d of changing ? [0] : load) {
        let gap = Infinity;
        for (const i of members[d]) {
          mesh.getVertexPosition(sources[i], p).applyMatrix4(mesh.matrixWorld).sub(origin).applyQuaternion(inverse);
          gap = Math.min(gap, distance(p.toArray(xyz)).gap);
        }
        if (!(Math.abs(gap) <= .003)) {
          const fault = gap < 0 ? 'enters' : 'misses';
          return { side, reason: `The ${DIGITS[d]} ${fault} ${part.id} by ${Math.abs(1000 * gap).toFixed(1)} mm` +
            ` (wrist error ${orientationError.toFixed(1)}°). Change the grip height or angle.` };
        }
      }
    }
  };
}

// Cover the reach and withdrawal as well as the loaded stroke. Subdivide
// fast intervals so an elbow cannot cross the body between two slow poses.
export function checkObjectMotion(human, { sample, fits, duration, contact, release }) {
  const readers = fits.map(fit => contactReader(human, fit));
  const times = [0];
  function span(from, to, count) {
    if (to <= from) return;
    for (let i = 1; i < count; i++) times.push(from + (to - from) * i / count);
    times.push(to);
  }
  span(0, contact, 7);
  span(contact, release, 20);
  span(release, duration, 6);
  function probe(t) {
    const frame = sample(t);
    human.root.updateMatrixWorld(true);
    for (const read of readers) {
      const error = read(frame, t >= contact && t <= release);
      if (error) return { error };
    }
    return { t, arms: frame.arms };
  }
  function check(a, b, depth = 0) {
    const dt = b.t - a.t;
    let refine = false;
    for (const side of ['left', 'right']) {
      const arm = a.arms[side];
      if (!arm) continue;
      const step = arm.elbow.distanceTo(b.arms[side].elbow), speed = step / dt;
      if (!(speed <= 3)) return { side, reason: `The elbow moves at ${speed.toFixed(1)} m/s. Move the handle nearer.` };
      if (step > .12 || speed > 1.2) refine = true;
    }
    if (refine && depth < 3 && dt > .05) {
      const mid = probe((a.t + b.t) / 2);
      return mid.error || check(a, mid, depth + 1) || check(mid, b, depth + 1);
    }
  }
  let previous;
  for (const t of times) {
    const next = probe(t);
    const error = next.error || previous && check(previous, next);
    if (error) return error;
    previous = next;
  }
}
