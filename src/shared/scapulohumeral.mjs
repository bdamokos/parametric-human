// Shoulder girdle: where the collarbone and the shoulder blade stand for a given
// arm. No imports, angles in degrees unless a name says otherwise.
//
// Two joints carry the arm. The sternoclavicular joint turns the collarbone and
// with it the acromioclavicular joint at its outer end, where the blade turns.
// The upper arm hangs on the blade. All angles describe a bone relative to the
// ribcage, as Ludewig et al. (2009) report them.
//
// Sources, all described in docs/shoulder.md: bone pins up to 120° (Ludewig et al.
// 2009, J Bone Joint Surg Am 91:378), a regression over the whole reach
// including the space behind the body (Gonçalves, Instituto Superior Técnico),
// and reach surveys for the voluntary share.

const RAD = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Relaxed standing, arm at the side. Ludewig et al. 2009, Table I.
export const SHOULDER_REST = Object.freeze({
  clavicle: Object.freeze({ retraction: 19.2, elevation: 5.9, roll: 0 }),
  scapula: Object.freeze({ internal: 41.1, upward: 5.4, tilt: -13.5 }),
});

// The same angles with the arm raised to 120°, averaged over three planes.
export const SHOULDER_RAISED = Object.freeze({
  elevation: 120,
  clavicle: Object.freeze({ retraction: 39, elevation: 17, roll: 31 }),
  scapula: Object.freeze({ internal: 35, upward: 50, tilt: 8 }),
});

// What a person adds to reach further, and the furthest each joint goes in
// total. With both, overhead and forward reach match the survey in
// docs/shoulder.md.
export const SHOULDER_STRETCH = Object.freeze({ lift: 17, protract: 28 });
const LIMITS = Object.freeze({ elevation: [-3, 48], retraction: [-20, 52], internal: [18, 72], upward: [-8, 72], tilt: [-32, 30] });

// Zero up to `a`, a parabola to `b`, then a straight line, so a joint starts
// moving without a kick. Past `c` the slope falls to `end` of itself by 180°.
function follow(x, a, b, c = 180, end = 1) {
  const line = x <= a ? 0 : x < b ? (x - a) ** 2 / (2 * (b - a)) : x - (a + b) / 2;
  const over = Math.max(0, x - c);
  return line - (1 - end) * over * over / (2 * (180 - c || 1));
}
const share = (x, a, b, end) => follow(x, a, b, SHOULDER_RAISED.elevation, end) / follow(SHOULDER_RAISED.elevation, a, b);

// Stop softly at a limit: unchanged inside, at most `room` closer to the edge outside.
function within(x, [low, high], room = 6) {
  if (x > high - room) return high - room * Math.exp((high - room - x) / room);
  if (x < low + room) return low + room * Math.exp((x - low - room) / room);
  return x;
}

// Girdle angles for one arm.
//   elevation  angle between the upper arm and straight down, 0 to 180
//   plane      0 raises the arm to the side, 90 to the front, 180 across the
//              chest, -90 straight back
//   level      0 to 1, how far from the vertical the arm is. Near the vertical
//              the plane means nothing and the scapular plane stands in for it.
//   roll       rotation of the upper arm about its own axis from the middle of
//              its range, outward positive
//   lift, protract  voluntary, in degrees at the collarbone
//   dominant   the arm the person prefers. Its blade sits a little lower.
export function shoulderRhythm({ elevation, plane = 40, level = 1, roll = 0, lift = 0, protract = 0, dominant = false }) {
  if (![elevation, plane, level, roll, lift, protract].every(Number.isFinite)) throw new TypeError('Expected finite shoulder angles');
  const e = clamp(elevation, 0, 180), raised = smooth(e, 0, 60) * level;
  // -1 to the side, 0 in the scapular plane, 1 to the front. Behind the body and across the chest have their own terms.
  const side = plane < 40 ? Math.max(-1, (plane - 40) / 40) : Math.min(1, (plane - 40) / 50);
  const behind = smooth(-plane, 0, 60) * raised * (1 - smooth(e, 80, 165)), across = smooth(plane, 90, 150) * raised;
  const middle = Math.sin(Math.PI * clamp((e - 10) / 150, 0, 1)) ** 2 * level;
  const high = smooth(e, 40, 90) * level;
  const from = SHOULDER_REST, to = SHOULDER_RAISED;
  const blade = share(e, 0, 20, .25), collar = share(e, 5, 50, .5);
  const out = clamp(roll, -90, 90) * raised;

  const clavicle = {
    retraction: from.clavicle.retraction + (to.clavicle.retraction - from.clavicle.retraction) * share(e, 0, 40, .6)
      - 7.5 * side * middle - 13 * across + .1 * out - protract + .25 * lift,
    elevation: from.clavicle.elevation + (to.clavicle.elevation - from.clavicle.elevation) * share(e, 0, 30, .9)
      - 2 * side * high - 4 * behind + 9 * smooth(e, 125, 178) + lift,
    roll: to.clavicle.roll * collar * (1 - .5 * behind),
  };
  const scapula = {
    internal: from.scapula.internal + (to.scapula.internal - from.scapula.internal) * share(e, 0, 40, .5)
      + 7.2 * side * raised + 8 * across - 4 * behind - .1 * out + .85 * protract,
    upward: from.scapula.upward + (to.scapula.upward - from.scapula.upward) * blade * (1 - .4 * behind)
      - (side < 0 ? 3 : 0) * side * high + .06 * out + .35 * lift - (dominant ? 3 * (1 - raised) : 0),
    tilt: from.scapula.tilt + (to.scapula.tilt - from.scapula.tilt) * blade * (1 - .6 * behind)
      - 5 * behind + .05 * out - .25 * lift,
  };
  clavicle.retraction = within(clavicle.retraction, LIMITS.retraction);
  clavicle.elevation = within(clavicle.elevation, LIMITS.elevation, 3);
  scapula.internal = within(scapula.internal, LIMITS.internal);
  scapula.upward = within(scapula.upward, LIMITS.upward);
  scapula.tilt = within(scapula.tilt, LIMITS.tilt);
  return { clavicle, scapula };
}

// How the collarbone gives under a force on the hand, in newtons and in the
// chest's own axes. A strap overhead or a table under the hands pushes the
// arm up into the shoulder, a suitcase pulls it down until the ligaments hold.
export function shoulderYield({ up = 0, ahead = 0 } = {}) {
  if (![up, ahead].every(Number.isFinite)) throw new TypeError('Expected a finite force on the hand');
  return {
    lift: up > 0 ? 15 * Math.tanh(up / 260) : 5.5 * Math.tanh(up / 90),
    protract: ahead > 0 ? 14 * Math.tanh(ahead / 160) : 7 * Math.tanh(ahead / 160),
  };
}

// Elevation and plane of a direction in the chest's axes: x to the body's own
// left, y up, z ahead.
export function armPlane({ x, y, z }, side) {
  const sign = signOf(side), length = Math.hypot(x, y, z);
  if (!(length > 1e-9) || !Number.isFinite(length)) throw new TypeError('Expected a nonzero upper-arm direction');
  const flat = Math.hypot(x, z) / length;
  // An arm straight back and one straight across meet at ±180°. Both are
  // behind or inside the chest there.
  const level = smooth(flat, 0, .35);
  let plane = flat > 1e-9 ? Math.atan2(z, sign * x) / RAD : 40;
  if (plane < -120) plane += 360;
  return { elevation: Math.acos(clamp(-y / length, -1, 1)) / RAD, plane: 40 + (plane - 40) * level, level };
}

/* ------------------------------------------------------------- rotations */

function signOf(side) {
  if (side === 'l' || side === 'left') return 1;
  if (side === 'r' || side === 'right') return -1;
  throw new RangeError('Expected left or right shoulder');
}
const about = (axis, degrees) => {
  const s = Math.sin(degrees * RAD / 2);
  return { x: axis === 'x' ? s : 0, y: axis === 'y' ? s : 0, z: axis === 'z' ? s : 0, w: Math.cos(degrees * RAD / 2) };
};
const multiply = (a, b) => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
const inverse = q => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
const mirror = (q, sign) => sign > 0 ? q : { x: q.x, y: -q.y, z: -q.z, w: q.w };

const clavicleFrame = a => multiply(about('y', a.retraction), multiply(about('z', a.elevation), about('x', -a.roll)));
const scapulaFrame = a => multiply(about('y', -a.internal), multiply(about('z', a.upward), about('x', -a.tilt)));

// Turn from the relaxed bone to the given angles, in the chest's axes:
//   rotation in the chest = delta × resting rotation in the chest
// The collarbone's own roll moves neither of its ends. A skinned collarbone
// leaves it out, because the skin does not roll with the bone.
export function clavicleDelta({ clavicle }, side, { roll = false } = {}) {
  const angles = roll ? clavicle : { ...clavicle, roll: 0 };
  return mirror(multiply(clavicleFrame(angles), inverse(clavicleFrame(SHOULDER_REST.clavicle))), signOf(side));
}
export function scapulaDelta({ scapula }, side) {
  return mirror(multiply(scapulaFrame(scapula), inverse(scapulaFrame(SHOULDER_REST.scapula))), signOf(side));
}
