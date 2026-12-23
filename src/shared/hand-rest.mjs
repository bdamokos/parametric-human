// A hand that rests on the figure's own thigh: the arm that carries it there,
// and the palm and every finger down on the clothes as they are worn.
// World metres and radians.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { DIGITS, handModel, pointDigits } from './hand-model.mjs';
import { patchGap, thighSurface } from './seat-contact.mjs';
import { shoulderGirdle } from './shoulder-girdle.mjs';

const degree = Math.PI / 180, X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), down = new Vector3(0, -1, 0);
const rotation = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
// Joint to skin on top of a thigh, as a share of the leg's length.
const flesh = .105;

// A link is a joint `b` with the rotation `q` it has while the limb hangs
// straight down. Turn it to a frame in the world.
export function setWorld({ b, q }, frame) {
  b.quaternion.copy(b.parent.getWorldQuaternion(new Quaternion()).invert()).multiply(frame).multiply(q).normalize();
}

function palmFrame(link, direction, normal) {
  const basis = (a, b) => new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(a, b, a.clone().cross(b)));
  return basis(direction, normal).multiply(basis(down, link.normal).invert());
}

// Where elbow and wrist go for a hand at `target`. The elbow points back and,
// by a share of `spread`, out to its side.
export function bendTo({ shoulder, across, dir, a, b, free, spread = .55 }, target, release = 0) {
  const axis = target.clone().sub(shoulder);
  const d = clamp(axis.length(), Math.abs(a - b) + 1e-6, a + b - 1e-6);
  axis.normalize();
  const along = (a * a + d * d - b * b) / (2 * d);
  // Interpolate the elbow hinge, not the projected elbow. The latter
  // vanishes when the hand passes directly under the shoulder.
  const hinge = across.clone().multiplyScalar(dir).lerp(X.clone().applyQuaternion(free), release);
  const back = hinge.cross(axis).normalize();
  const outward = back.clone().addScaledVector(axis.clone().cross(back), spread * dir * (1 - release)).normalize();
  const elbow = shoulder.clone().addScaledVector(axis, along)
    .addScaledVector(outward, Math.sqrt(Math.max(0, a * a - along * along)));
  return { elbow, wrist: shoulder.clone().addScaledVector(axis, d) };
}

// Aim each segment from its free-swing rotation. The forearm shares
// pronation with the hand instead of putting the full twist at the wrist.
export function reachRest(chain, target, palm, release = 0) {
  const { skeleton, side, arm, shoulder, free, forearm } = chain, { elbow, wrist } = bendTo(chain, target, release);
  const aim = (frame, from, to) => new Quaternion().setFromUnitVectors(
    down.clone().applyQuaternion(frame), to.clone().sub(from).normalize()).multiply(frame);
  setWorld(arm.arm, aim(free, shoulder, elbow));
  shoulderGirdle(skeleton).drive(side);
  const lower = aim(forearm, elbow, wrist);
  setWorld(arm.forearm, lower.slerp(aim(palm, elbow, wrist), .72 * (1 - release)));
  setWorld(arm.hand, palm);
  arm.hand.b.updateWorldMatrix(true, true);
  return wrist;
}

// How far the fingers fan out on a support, in radians towards the little
// finger, so that each lies beside the next.
const fan = [0, -.055, -.015, .08, .14];

// The palm and distal pads do not lie in a plane. Start with a relaxed
// arch, then close each ray independently until the first skin contact.
// The middle segment acts as a stop on a convex thigh. Where the root of a
// digit lands first, it stays there and the outer two joints close on.
function drapeFingers({ skeleton, side, dir, arm: { hand } }, surface, rail, correct, length) {
  const angles = (rail ? [17, 3, 1, 3, 6] : [37, 18, 8, 11, 16]).map(v => v * degree);
  const limits = DIGITS.map((_, i) => [-.18, i ? 1.05 : 1.26]);
  const top = limits.map(([, high]) => high), rests = DIGITS.map(() => Infinity);
  const keys = DIGITS.map(d => [1, 2, 3].map(j => d + '_0' + j + '_' + side[0]));
  const model = handModel(skeleton, side), own = hand.q.clone().invert();
  const palm = { dir: down.clone().applyQuaternion(own), normal: hand.normal.clone().applyQuaternion(own) };
  const tips = DIGITS.map(() => 0);
  let palmGap;
  const close = () => {
    pointDigits(model, palm, angles.flatMap((angle, i) => [0, 1, 2].map(j => {
      const flex = (j ? angle : Math.min(angle, rests[i])) + (i ? [0, 16, 24][j] : [-4, 8, 18][j]) * degree + (j === 2 ? tips[i] : 0);
      const spread = dir * (i ? fan[i] : -[.56, .28, .08][j]);
      return [Math.sin(spread) * Math.cos(flex), -Math.sin(flex), Math.cos(spread) * Math.cos(flex)];
    })));
    hand.b.updateWorldMatrix(false, true);
  };
  for (let k = 0; k < 12; k++) {
    close();
    // Closing a finger also moves the skin around its knuckle. Re-seat
    // the palm before narrowing the final angular bounds.
    palmGap = correct();
    let done = true;
    for (let i = 0; i < DIGITS.length; i++) {
      const [root, ...outer] = keys[i].map(key => patchGap(skeleton, key, surface));
      let gap = Math.min(...outer);
      if (rests[i] === Infinity) {
        if (root < .001 && gap > .001) {
          rests[i] = angles[i] + Math.min(0, root) / (.05 * length);
          limits[i][1] = top[i];
        } else gap = Math.min(root, gap);
      }
      if (Math.abs(gap) < .00004 || !Number.isFinite(gap)) continue;
      limits[i][gap > 0 ? 0 : 1] = angles[i];
      const [lo, hi] = limits[i];
      // The gap divided by finger length estimates a small correction
      // in radians. Fall back to bisection when it would overshoot.
      const estimate = angles[i] + gap / (.095 * length);
      angles[i] = lo < estimate && estimate < hi ? estimate : (lo + hi) / 2;
      done = false;
    }
    if (done) break;
  }
  // Where the middle segment stopped a finger, its end joint closes on.
  for (let k = 0; k < 8; k++) {
    const gaps = keys.map(key => patchGap(skeleton, key[2], surface));
    if (gaps.every((gap, i) => !Number.isFinite(gap) || Math.abs(gap) < .00005 || gap < 0 && !tips[i])) break;
    gaps.forEach((gap, i) => {
      if (Number.isFinite(gap)) tips[i] = Math.min(.8, Math.max(0, tips[i] + gap / (.025 * length)));
    });
    close();
  }
  return palmGap;
}

// Along the thigh a hand lies a little across, so the fingers close over the
// inner side, and rolls to the outside.
function palmOn({ arm, across, dir }, { tangent, normal }, rail) {
  const palm = palmFrame(arm.hand, tangent, normal.clone().negate());
  return rail ? palm : palm.premultiply(rotation(normal, -dir * .2)).premultiply(rotation(across, dir * .177)).premultiply(rotation(tangent, -dir * .1));
}

// Lay the palm on `surface`, a height function, along `tangent` near `target`
// and close the fingers on it. A rail has no slope and takes a flat palm.
export function layHand(chain, { surface, target, tangent, normal, rail = false, length }) {
  const { skeleton, side } = chain;
  // Keep the intended support on the rail as the rising shoulder moves beyond
  // it. The arm is clamped only in the final reach.
  let position;
  const height = rail ? p => surface(p) - (position ? position.y - target.y : 0) : surface;
  const depth = height(target);
  target.addScaledVector(normal, .027 * length - (Number.isFinite(depth) ? depth : -flesh * length));
  const palm = palmOn(chain, { tangent, normal }, rail);
  position = reachRest(chain, target, palm);
  const correct = () => {
    let gap = patchGap(skeleton, side[0], height);
    for (let i = 0; i < 4 && Number.isFinite(gap) && Math.abs(gap) > .00001; i++) {
      target.addScaledVector(normal, -gap);
      position = reachRest(chain, target, palm);
      gap = patchGap(skeleton, side[0], height);
    }
    return gap;
  };
  const gap = drapeFingers(chain, height, rail, correct, length);
  return { position, target, palm, gap };
}

// The spot on the thigh between two joints, the wrist just past its middle.
function thighSpot({ length }, { hip, knee, along = .58 }) {
  const tangent = knee.clone().sub(hip).normalize(), normal = Y.clone().projectOnPlane(tangent).normalize();
  return { tangent, normal, target: hip.clone().lerp(knee, along), length };
}

// Lay the hand on whatever covers the thigh, or only about there.
export function layOnThigh(chain, thigh) {
  const spot = thighSpot(chain, thigh);
  return layHand(chain, { surface: thighSurface(chain.skeleton, spot.target, spot.normal, spot.length), ...spot });
}
// How far the lowest point of the hand is above it.
export function gapOverThigh(chain, thigh) {
  const { target, normal, length } = thighSpot(chain, thigh), surface = thighSurface(chain.skeleton, target, normal, length), s = chain.side[0];
  const keys = [s, ...DIGITS.flatMap(d => [1, 2, 3].map(j => d + '_0' + j + '_' + s))];
  return { gap: Math.min(...keys.map(key => patchGap(chain.skeleton, key, surface))), normal };
}
export function aboveThigh(chain, thigh) {
  const spot = thighSpot(chain, thigh);
  return { target: spot.target.addScaledVector(spot.normal, (.027 + flesh) * spot.length), palm: palmOn(chain, spot) };
}
