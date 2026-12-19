// Scapulohumeral rhythm from bone-pin measurements. No imports, radians.
//
// Input: where the upper arm points, relative to the ribcage. Output: how far
// the clavicle and scapula have turned from the relaxed arm, and what is left
// for the glenohumeral joint. Helpers turn that into plain quaternions.
//
// Sources: Ludewig et al. 2009, J Bone Joint Surg Am 91:378 (12 adults, pins in
// clavicle, scapula and humerus, reported up to 120°), checked against McClure
// et al. 2001, J Shoulder Elbow Surg 10:269. See docs/solvers.md for what is measured
// and what is an animation setting.

const rad = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Change over a raise to 120°, in degrees, averaged over planes.
// `ratio` is the glenohumeral : scapular slope in each elevation plane.
export const BONE_PIN = Object.freeze({
  measuredTo: 120,
  clavicle: Object.freeze({ elevation: 6, retraction: 16, posteriorRoll: 31 }),
  scapula: Object.freeze({ posteriorTilt: 21, internalRotation: -2 }),
  ratio: Object.freeze({ abduction: 2.1, scapularPlane: 2.2, flexion: 2.4 }),
  scapularPlane: 40, // degrees in front of the coronal plane
});

// Zero up to `a`, a parabola to `b`, then a straight line. Both the value and
// the slope are continuous, so joints start moving without a visible kick.
const ease = (x, a, b) => x <= a ? 0 : x < b ? (x - a) ** 2 / (2 * (b - a)) : x - (a + b) / 2;

// Share of the 120° excursion. Nothing was reported above 120°, so continue at
// a falling rate and stop about a fifth higher at 180°.
function excursion(degrees, a, b) {
  const full = ease(120, a, b), over = Math.max(0, degrees - 120);
  return ease(Math.min(degrees, 120), a, b) / full + Math.min(over, 60) * (1 - Math.min(over, 60) / 120) / full;
}

// Value between abduction, scapular plane and flexion.
const acrossPlanes = (plane, { abduction, scapularPlane, flexion }) => plane < BONE_PIN.scapularPlane
  ? mix(abduction, scapularPlane, plane / BONE_PIN.scapularPlane)
  : mix(scapularPlane, flexion, (plane - BONE_PIN.scapularPlane) / (90 - BONE_PIN.scapularPlane));

// elevation: angle of the humerus from hanging down, 0…π.
// plane:     0 raises the arm out to the side, π/2 raises it to the front.
// forward:   how far the hand reaches ahead, −1…1 of arm length.
// across:    how far the hand crosses to the other side, 0…1 of arm length.
export function scapulohumeralRhythm({ elevation, plane = BONE_PIN.scapularPlane * rad, forward = 0, across = 0 }) {
  if (![elevation, plane, forward, across].every(Number.isFinite)) throw new TypeError('Expected finite shoulder angles');
  const e = clamp(elevation, 0, Math.PI) / rad, side = clamp(plane / rad, 0, 90);
  const { clavicle: c, scapula: s, ratio } = BONE_PIN;
  // The collar waits for 30°. The scapula settles first, easing in from rest
  // and running at the measured ratio from 30° upward.
  const collar = excursion(e, 30, 50), blade = excursion(e, 0, 30);
  const upwardRotation = ease(e, 0, 30) / (1 + acrossPlanes(side, ratio));
  // Flexion retracts less than abduction, by up to 15° in mid-range.
  const planeRetraction = acrossPlanes(side, { abduction: 7.5, scapularPlane: 0, flexion: -7.5 })
    * Math.sin(Math.PI * clamp((e - 30) / 120, 0, 1)) ** 2;
  const planeRotation = acrossPlanes(side, { abduction: -7.5, scapularPlane: 0, flexion: 7 }) * smooth(e, 0, 60);
  // Reaching ahead or across slides the blade around the ribs. The pins did
  // not test this. The limits are animation settings.
  const protraction = 18 * Math.tanh(1.1 * clamp(forward, 0, 1) ** 1.5 + .9 * smooth(across, 0, .8) * smooth(forward, 0, .4))
    - 12 * smooth(-forward, 0, .8);
  return {
    clavicle: {
      lift: c.elevation * collar * rad,
      retraction: (c.retraction * collar + planeRetraction - protraction) * rad,
      posteriorRoll: c.posteriorRoll * collar * rad,
    },
    scapula: {
      upwardRotation: upwardRotation * rad,
      posteriorTilt: s.posteriorTilt * blade * rad,
      internalRotation: (s.internalRotation * blade + planeRotation + .6 * protraction) * rad,
    },
    glenohumeral: (e - upwardRotation) * rad,
  };
}

// Same, from vectors in body axes: x to the body's own left, y up, z ahead.
// `direction` is shoulder → elbow. `reach` is shoulder → wrist ÷ arm length.
export function rhythmFromDirection(direction, side, reach = direction) {
  const sign = signOf(side), l = Math.hypot(direction.x, direction.y, direction.z);
  if (!(l > 1e-9) || !Number.isFinite(l)) throw new TypeError('Expected a nonzero upper-arm direction');
  const out = sign * direction.x / l, front = direction.z / l, level = Math.hypot(out, front);
  // Straight up or down has no plane, and neither does an arm through the
  // chest. Settle on the scapular plane there instead of jumping.
  let plane = BONE_PIN.scapularPlane * rad;
  if (level > 1e-9) {
    const f = front / level, raised = out >= 0 ? Math.asin(clamp(f, 0, 1)) : Math.PI / 2 * smooth(f, 0, .3);
    plane = mix(plane, raised, smooth(level, 0, .3));
  }
  return scapulohumeralRhythm({ elevation: Math.acos(clamp(-direction.y / l, -1, 1)), plane,
    forward: reach.z, across: Math.max(0, -sign * reach.x) });
}

/* ------------------------------------------------------------- rotations */

function signOf(side) {
  if (side === 'l' || side === 'left') return 1;
  if (side === 'r' || side === 'right') return -1;
  throw new RangeError('Expected left or right shoulder');
}
function turn({ x, y, z }, angle) {
  const l = Math.hypot(x, y, z), s = Math.sin(angle / 2) / l;
  return { x: x * s, y: y * s, z: z * s, w: Math.cos(angle / 2) };
}
const multiply = (a, b) => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

// World rotation to apply on top of the resting clavicle:
//   worldQuaternion = delta × restWorldQuaternion
// `axes` are the chest's world x (left), y (up), z (ahead). `along` is the
// resting clavicle's world direction, from the sternum outward. Same order and
// signs as the collar in hand-ik.mjs, so lift and −retraction are a
// drop-in for its `lift` and `glide`. The result can go into Quaternion.copy().
export function clavicleDelta(rhythm, side, axes, along) {
  const sign = signOf(side), { lift, retraction, posteriorRoll } = rhythm.clavicle;
  return multiply(turn(axes.y, sign * retraction), multiply(turn(axes.z, sign * lift), turn(along, -sign * posteriorRoll)));
}

// World rotation for a scapula helper bone or corrective shape, relative to the
// resting blade and the chest. Do not stack it on the clavicle's own rotation.
export function scapulaDelta(rhythm, side, axes) {
  const sign = signOf(side), { upwardRotation, posteriorTilt, internalRotation } = rhythm.scapula;
  return multiply(turn(axes.y, -sign * internalRotation), multiply(turn(axes.z, sign * upwardRotation), turn(axes.x, -posteriorTilt)));
}
