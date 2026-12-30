// Forces between a person and a thing on wheels. No Three.js. Metres,
// kilograms, newtons, seconds, radians. Sources: docs/pushing.md.
import { EARTH_GRAVITY, floorGravity, resolveGravity } from './gravity.mjs';
import { readAid } from '../shared/aids.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';

export const gravity = EARTH_GRAVITY;
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

// Suzuki et al. (2015): push against walking speed of five attendants with a
// wheelchair of 35 to 96 kg on slopes up to 6.9°. Newtons = a - b × (m/s).
export const attendantPush = Object.freeze([[144, 153], [152, 158], [122, 135], [103, 80], [164, 150]].map(Object.freeze));
// Slowest steady walk of the heaviest trials.
const SLOW = .35;
// A brisk start from rest, in m/s².
const SET_OFF = .5;
// Beyond this share of the weight the shoes start to slip on the ground.
const GRIP = { dry: .6, wet: .35 };

// Share of the balance that the trunk supplies by leaning. The hips moving
// ahead of the feet give the rest. `UPRIGHT` is the share between two handles.
const TRUNK = .62, UPRIGHT = .12;
// Head, arms and trunk: share of the body mass (Winter 2009), and the height
// of its centre above the hips as a share of the leg length.
const HAT = { mass: .678, height: .38 };

// Centre of mass in the frame of the thing. A passenger's is a little above
// and behind the middle of the seat.
export function centreOfMass({ mass, com, contacts }, load) {
  const seat = contacts?.seat, p = load && seat ? [seat[0], seat[1] + .2, seat[2] - .04] : com;
  return com.map((v, i) => (mass * v + load * p[i]) / (mass + load));
}

// Without a mass: a body mass index of 23.5 at the height of these legs.
export function readPusher(legLength, person = {}, down = EARTH_GRAVITY) {
  expectOptions(person, ['mass', 'strength'], 'part of a person');
  expectNumbers(person, 'a person');
  const { mass = 23.5 * (legLength / .488) ** 2, strength = 1 } = person;
  if (!(mass > 20 && mass < 300) || !(strength > 0 && strength <= 3)) throw RangeError('Invalid pusher mass or strength');
  return { mass, strength, weight: mass * down, legLength };
}

// Weight on the handles: the hands and forearms rest there. That fades as the
// push grows, and strong pushes lift a little.
export function restingWeight(push, thing, pusher) {
  if (!pusher.weight) return 0;
  return pusher.weight * (thing.handles.lean + .06 * clamp(1 - Math.max(0, push) / (.16 * pusher.weight)));
}

// Quasi-static balance in the direction of travel. The hand force at height h
// turns the body back about its feet, so its weight has to move ahead of them.
export function pushPosture(push, height, reach, thing, pusher) {
  if (!pusher.weight) return { lean: 0, press: 0 };
  const pushed = push * height / pusher.weight, rested = restingWeight(push, thing, pusher) * reach / pusher.weight;
  // Between the wheels people step in under the weight and stay upright.
  const trunk = TRUNK * pushed + (thing.handles.inside ? UPRIGHT : TRUNK) * rested, ahead = pushed + rested;
  // Holding back, people sit into it: straight arms, the feet well ahead.
  return { lean: Math.asin(clamp(trunk / (HAT.mass * HAT.height * pusher.legLength), -.17, .56)),
    press: clamp((ahead - trunk) * (ahead < 0 ? 1.6 : 1), -.025, .1) };
}

// Push that keeps the thing rolling on a slope, and in a bend of the given
// curvature, where the casters scrub.
export function rollingForce(thing, load, slope = 0, curvature = 0, down = EARTH_GRAVITY) {
  const weight = (thing.mass + load) * down;
  return weight * (thing.wheels.rolling * Math.cos(slope) * (1 + .5 * Math.min(1.5, Math.abs(curvature))) + Math.sin(slope));
}

// Can this person push this thing up this slope? Forces are modelled, and the
// strength they are compared with was measured. Margins are shares: 0 is the
// limit and negative is beyond it.
export function assessPush({ thing: given, load, slope = 0, legLength = .82, pusher: person, hands = 'both', gravity, yaw = 0 }) {
  const { vector, earth } = resolveGravity(gravity), down = floorGravity(vector);
  const thing = readAid(given, 'handles'), pusher = readPusher(legLength, person, down), angle = slope * Math.PI / 180;
  const forward = -vector.x * Math.sin(yaw) + vector.z * Math.cos(yaw);
  const across = vector.x * Math.cos(yaw) + vector.z * Math.sin(yaw);
  if (!(Math.abs(slope) <= 20)) throw RangeError('Expected a slope from -20 to 20 degrees');
  load ??= thing.payload;
  const forceAt = theta => {
    if (earth) return rollingForce(thing, load, theta);
    const normal = Math.max(0, down * Math.cos(theta) + forward * Math.sin(theta));
    return (thing.mass + load) * (thing.wheels.rolling * normal + down * Math.sin(theta) - forward * Math.cos(theta));
  };
  const force = forceAt(angle), need = Math.abs(force), scale = pusher.strength * (hands === 'both' ? 1 : .6);
  const able = attendantPush.map(([a, b]) => scale * (a - b * SLOW)), mean = able.reduce((a, b) => a + b) / able.length;
  // The shoes hold the push and the slope of the body's own weight.
  const demand = earth ? need + pusher.weight * Math.sin(Math.abs(angle))
    : Math.hypot(force + pusher.mass * (down * Math.sin(angle) - forward * Math.cos(angle)), across * pusher.mass);
  const contact = (earth ? pusher.weight * Math.cos(angle) : pusher.mass * (down * Math.cos(angle) + forward * Math.sin(angle)))
    - restingWeight(force, thing, pusher);
  const friction = earth || contact > 1e-8 ? demand / contact : demand ? Infinity : 0;
  const steepest = (() => {
    let lo = 0, hi = 20 * Math.PI / 180;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (Math.abs(forceAt(mid)) < mean) lo = mid; else hi = mid; }
    return lo * 180 / Math.PI;
  })();
  const margins = { push: 1 - need / mean, friction: 1 - friction / GRIP.dry, frictionWet: 1 - friction / GRIP.wet };
  const { lean } = pushPosture(force, thing.handles.y, .4, thing, pusher);
  return { force, start: force + SET_OFF * (thing.mass + load) * (down ? 1 : 0), lean: lean * 180 / Math.PI, friction, steepest,
    // How the five measured attendants compare with this demand.
    measured: { lowest: Math.min(...able), mean, highest: Math.max(...able), able: able.filter(a => a >= need).length, of: able.length },
    margins, limit: Object.entries(margins).filter(([k]) => k !== 'frictionWet').sort((a, b) => a[1] - b[1])[0][0] };
}
