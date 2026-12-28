// Hold the wall of a round cap or lid with the pads of the fingers. The shape
// of the hand comes first and the wrist follows from the pads, so the room
// under the palm is whatever this hand needs. Seating the palm first leaves
// long fingers to hook under the rim.
import { Quaternion, Vector3 } from 'three';
import { DIGITS } from '../shared/hand-model.mjs';
import { patch, patchNormal, patchPoint, poseSkin, relax } from '../shared/hand-contact.mjs';
import { DEG } from './vectors.mjs';

const place = d => DIGITS[d] + '.pulp.pad';

// Where the pads are now, in metres from the centre of the part.
function padsOn({ skin, scale }, held, { wrist, turn }, centre) {
  return held.map(d => {
    const at = patchPoint(skin, patch(skin, place(d))).applyQuaternion(turn).multiplyScalar(scale).add(wrist).sub(centre);
    return { at, facing: patchNormal(skin, patch(skin, place(d))).applyQuaternion(turn) };
  });
}

// Move and tilt the hand as a whole until its pads come closest to lying flat
// on the wall at the given height, and its palm to `over` above the centre
// when the palm lies on the part. Turning about the axis changes nothing.
function seat(ctx, held, frame, centre, radius, height, level, over) {
  const pads = padsOn(ctx, held, frame, centre), n = 5, out = new Vector3(), p = new Vector3(), q = new Vector3();
  const palm = ctx.skin.model.palm.normal.clone().applyQuaternion(frame.turn);
  const pivot = new Vector3(), shift = new Vector3(), tip = new Quaternion(), about = new Vector3();
  for (const { at } of pads) pivot.addScaledVector(at, 1 / pads.length);
  let low = null;
  if (over !== undefined) for (const i of ctx.skin.members[DIGITS.length]) {
    p.fromArray(ctx.skin.posed, 3 * i).applyQuaternion(frame.turn).multiplyScalar(ctx.scale).add(frame.wrist).sub(centre);
    if (Math.hypot(p.x, p.z) < radius && (!low || p.y < low.y)) low = p.clone();
  }
  const place = x => {
    about.set(x[3], 0, x[4]);
    const angle = about.length();
    tip.setFromAxisAngle(angle ? about.divideScalar(angle) : about.set(1, 0, 0), angle);
    shift.set(x[0], x[1], x[2]).multiplyScalar(.01);
  };
  const misses = x => {
    place(x);
    q.copy(palm).applyQuaternion(tip);
    const slant = [q.x * level, q.z * level];
    if (low) slant.push((p.copy(low).sub(pivot).applyQuaternion(tip).add(pivot).add(shift).y - over) / .00035);
    return slant.concat(pads.flatMap(({ at, facing }, i) => {
      p.copy(at).sub(pivot).applyQuaternion(tip).add(pivot).add(shift);
      q.copy(facing).applyQuaternion(tip);
      out.copy(p).setY(0);
      const r = out.length();
      out.divideScalar(r || 1);
      // The thumb is alone on its side and counts for as much as the others.
      const w = held[i] ? 1 : Math.sqrt(held.length - 1);
      return [(r - radius) / .001, (p.y - height) / .0015, ...q.add(out).multiplyScalar(1 / (18 * DEG)).toArray()].map(v => v * w);
    }));
  };
  const x = Array(n).fill(0);
  for (let pass = 0; pass < 12; pass++) {
    const now = misses(x), J = x.map((v, k) => {
      const near = x.slice();
      near[k] += .001;
      return misses(near).map((m, i) => (m - now[i]) / .001);
    });
    const A = J.map((a, i) => J.map((b, j) => a.reduce((sum, v, k) => sum + v * b[k], i === j ? 1e-3 : 0)));
    const step = J.map(a => -a.reduce((sum, v, k) => sum + v * now[k], 0));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const f = A[j][i] / A[i][i];
      for (let k = i; k < n; k++) A[j][k] -= f * A[i][k];
      step[j] -= f * step[i];
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let k = i + 1; k < n; k++) step[i] -= A[i][k] * step[k];
      step[i] /= A[i][i];
    }
    const size = Math.min(1, .5 / Math.max(...step.map(Math.abs), 1e-9));
    for (let i = 0; i < n; i++) x[i] += size * step[i];
    if (Math.max(...step.map(Math.abs)) < 1e-4) break;
  }
  place(x);
  frame.wrist.sub(centre).sub(pivot).applyQuaternion(tip).add(pivot).add(shift).add(centre);
  frame.turn.premultiply(tip);
}

// Close the pads in `held` on the wall of `part` from a first guess of the
// frame. `distance` returns the outside of everything that is in the way for
// the present frame. `palm` is the room between the palm and the top, `opposed`
// the angle round the axis from the fingers to the thumb.
export function closePads(ctx, frame, { part, held, height, wish, distance, level = 0, palm, opposed = 180 }) {
  // The thumb must come round with its pad, not bend in from its side.
  const { find, angles } = ctx.skin.model, stiff = angles.map(a => a === find['thumb.roll'] || a === find['thumb.mcp'] ? .5 : 1);
  const { skin, scale } = ctx, { values, wrist, turn } = frame, centre = new Vector3().fromArray(part.center ?? [0, 0, 0]);
  const toHand = new Quaternion(), out = new Vector3(), over = palm === undefined ? undefined : part.height / 2 + palm;
  // The fingers come down round a lid with some room and close on it at last.
  // Skin that rubs down its wall catches on the edge.
  const lid = palm !== undefined, passes = lid ? 5 : 4;
  poseSkin(skin, values);
  for (let pass = 0; pass < passes; pass++) {
    const seating = lid && pass < passes - 2;
    const radius = part.radius + (seating ? .002 : 0);
    seat(ctx, held, frame, centre, radius, height, level, over);
    toHand.copy(turn).invert();
    const pads = padsOn(ctx, held, frame, centre), across = new Vector3();
    pads.forEach(({ at }, i) => { if (held[i]) across.add(out.copy(at).setY(0).normalize()); });
    across.normalize();
    const spots = pads.map(({ at, facing }, i) => {
      // Each finger stays on its side, drawn to where its pad would lie flat.
      // The thumb goes opposite, or as far round as `opposed` says.
      const pinky = lid && DIGITS[held[i]] === 'pinky';
      if (held[i]) out.copy(at).setY(0).normalize().addScaledVector(facing, pinky ? -.3 : lid ? -.1 : -.6).setY(0).normalize();
      else out.copy(across).applyAxisAngle(new Vector3(0, 1, 0), -skin.model.sign * opposed * DEG);
      const point = centre.clone().addScaledVector(out, lid ? radius : radius - .0008);
      point.y += height;
      return { place: place(held[i]), slide: lid ? .2 : .35, face: pinky ? 12 : lid ? 4 : 1, normal: out.clone().applyQuaternion(toHand),
        point: point.sub(wrist).applyQuaternion(toHand).divideScalar(scale) };
    });
    frame.spots = spots;
    const last = pass === passes - 1;
    relax(skin, values, wish, [], { steps: last ? 24 : lid && !pass ? 20 : 8, loose: 1.6, stiff, stride: .08,
      object: { distance: distance(), spots, held: lid && !seating ? held : undefined } });
  }
}
