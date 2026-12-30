// Catching a ball: the eyes follow it, the hands are there before it, and they
// go back with it, which spreads the impact. Sources: docs/terrain-athletic.md.
import { Quaternion, Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { REST, armKeys, createBody, holdBall, mix, track } from './athletic-body.mjs';
import { launch } from './athletic-throw.mjs';
import { EARTH_GRAVITY } from '../shared/gravity.mjs';
import { finite, known, positive } from './vectors.mjs';

const vector = (p, name) => new Vector3(...['x', 'y', 'z'].map(key => finite(p?.[key], name + '.' + key)));
const v = (x, y, z) => new Vector3(x, y, z);

// `from` is where the ball leaves the other person's hand, at `start` seconds,
// `at` where it is met, both in world metres. `speed` is that of the ball as it leaves.
export function createCatch(human, options = {}) {
  known(options, ['hands', 'from', 'at', 'speed', 'start', 'radius', 'position', 'yaw', 'terrain'], 'A catch');
  const { hands = 'two', start = .5, position, yaw = 0, terrain } = options, two = hands === 'two';
  if (!['two', 'left', 'right'].includes(hands)) throw new RangeError("Expected hands 'two', 'left' or 'right'");
  const radius = options.radius ?? (two ? .105 : .036);
  if (!(two ? radius >= .03 && radius <= .16 : radius >= .02 && radius <= .06)) throw new RangeError('Expected a ball radius from ' + (two ? '0.03 to 0.16' : '0.02 to 0.06') + ' m');
  if (!(finite(start, 'start') >= .25)) throw new RangeError('Expected the ball to leave at 0.25 s or later');
  const body = createBody(human, { position, yaw, terrain }), { L, g } = body, main = two ? 'left' : hands, k = main === 'left' ? 1 : -1;
  const at = options.at ? vector(options.at, 'at') : two ? body.local(0, 1.45, .62) : body.local(.3 * k, 1.58, .46);
  const from = options.from ? vector(options.from, 'from') : body.local(0, 1.6, 6.5), speed = positive(options.speed ?? (two ? 8 : 9) * Math.sqrt(Math.max(1, g / EARTH_GRAVITY)), 'speed');
  const shot = launch(at.clone().sub(from), speed, g);
  if (!shot) throw new RangeError('A ball at ' + speed + ' m/s does not get there');
  if (shot.flight < .3) throw new RangeError('The ball arrives after ' + shot.flight.toFixed(2) + ' s. Nobody reacts in less than 0.3 s');
  const arrival = start + shot.flight, coming = shot.velocity.clone().add(v(0, -g * shot.flight, 0)), pace = coming.length(), along = coming.clone().normalize();

  // Where things are for the figure itself.
  const inverse = body.facing.clone().invert(), own = p => p.clone().sub(body.origin).applyQuaternion(inverse).divideScalar(L), world = p => p.applyQuaternion(body.facing).normalize();
  const met = own(at), aside = clamp(met.x, -1, 1), low = smooth((1.18 - met.y) / .3), wide = two ? 0 : clamp((met.x * k - .12) / .5);
  if (Math.hypot(met.x, met.z) > 1 || met.y < .35 || met.y > 2.1 || met.z < .15) throw new RangeError('Expected `at` within reach in front of the body');
  const used = two ? ['left', 'right'] : [main];
  const spots = Object.fromEntries(used.map(side => [side, holdBall(body, side, radius, { far: two ? 1.02 : .96 })]));

  // After the impact the ball goes on with the hands, at a quarter of its speed at most, and comes to rest.
  const ramp = .11, give = Math.min(clamp(.032 * pace, .08, .24), Math.max(.06, (met.z * L - radius - .24 - .13 * low) / Math.max(.3, -own(along.clone().add(body.origin)).z * L))),
    kept = Math.min(.25 * pace, 1.6 * give / ramp), T = 3 * give / kept, before = .5 * kept * ramp;
  const held = body.local(two ? 0 : .17 * k, two ? 1.24 : 1.2, two ? .34 + radius / L : .4), taken = at.clone().addScaledVector(along, give), carry = arrival + T;
  const lift = t => { const s = clamp((t - carry + .06) / .62); return s * s * s * (10 + s * (6 * s - 15)); };
  const rideAt = t => {
    if (t >= arrival) { const s = clamp((t - arrival) / T); return at.clone().addScaledVector(along, give * (1 - (1 - s) ** 3)).lerp(held, lift(t)); }
    // They begin to go back a tenth of a second before the ball is there.
    const s = clamp((t - arrival + ramp) / ramp);
    return at.clone().addScaledVector(along, kept * ramp * s * s * s * (1 - s / 2) - before);
  };
  const ballAtTime = t => {
    if (t >= arrival) return rideAt(t);
    const s = Math.max(0, t - start);
    return from.clone().addScaledVector(shot.velocity, s).add(v(0, -.5 * g * s * s, 0));
  };
  // Which way each palm faces, for a ball that arrives high or low, and at rest.
  const side = (hand, t) => {
    const m = hand === 'left' ? 1 : -1, s = lift(t), ease = smooth((t - arrival + .05) / (T + .05)), palm = v(), fingers = v();
    if (two) {
      palm.set(-m * .78, .12, .6).lerp(v(-m * .62, .62, .4), low).lerp(v(-m, .3, .1), s);
      fingers.set(m * .12, 1 - .45 * ease, .4 + .4 * ease).lerp(v(m * .05, -.5, 1), low).lerp(v(-m * .2, .12, 1), s);
    } else {
      palm.set(-m * .12, .05, 1).lerp(v(-m * .12, .55, .85), low).lerp(v(-m * .55, .85, .1), s);
      fingers.set(m * (.1 + .75 * wide), 1, .12).lerp(v(m * (.1 + .4 * wide), -1, .5), low).lerp(v(-m * .3, .05, 1), s);
    }
    return { palm: world(palm), fingers: world(fingers) };
  };

  const see = start + .12, there = arrival - ramp - .05, rise = Math.max(see + .16, there), end = carry + 1.05, duration = end + .2;
  const crouch = .045 + .15 * low, lean = 7 + 25 * low, turn = -aside * (two ? 24 : 16) + (two ? 0 : -k * 6);
  const curves = Object.fromEntries(Object.entries({
    mass: [[0, [0, .07]], [see, [0, .1]], [rise, [.13 * aside, .13]], [arrival, [.14 * aside, .12]], [carry + .06, [.12 * aside + (two ? 0 : .04 * k), .03]], [end, [0, .06]]],
    dip: [[0, .045], [see, .05], [rise, crouch], [arrival, crouch], [carry + .05, crouch + .045], [end, .012]],
    pelvis: [[0, [0, 7, 0]], [see, [0, 8, 0]], [rise, [.4 * turn, .7 * lean, 2 * aside]], [arrival, [.4 * turn, .7 * lean, 2 * aside]], [carry, [.4 * turn - (two ? 0 : 5 * k), .6 * lean, 2 * aside]], [end, [0, 2, 0]]],
    chest: [[0, [0, 10, 0]], [see, [0, 11, 0]], [rise, [turn, lean + 3, 3 * aside]], [arrival, [turn, lean + 3, 3 * aside]], [carry, [turn - (two ? 0 : 11 * k), lean - 3, 3 * aside]], [end, [0, 3, 0]]],
  }).map(([name, keys]) => [name, track(keys)]));
  // Ready: elbows bent, hands apart at the height of the waist.
  const ready = { upper: [.28, -1, .12], fore: [-.02, .02, 1], roll: 0, wrist: -8 }, out = { upper: [.34, -.75, .62], fore: [.02, .55, 1], wrist: -12 }, bent = { upper: [.22, -1, .16], fore: [-.3, .1, 1], roll: 10 };
  const near = armKeys([[0, ready], [see, ready], [rise, out], [carry, out], [end, bent]]);
  const spare = two ? near : armKeys([[0, ready], [see, ready], [rise, { upper: [.5, -.9, .1], fore: [.22, -.15, 1] }], [carry + .1, { upper: [.45, -.95, .02], fore: [.25, -.35, .9] }], [end, REST]]);

  function frameAt(t) {
    const weight = smooth((t - see) / (rise - see)), close = smooth((t - arrival + .035) / .075), spread = smooth((t - see) / .2);
    const ride = rideAt(t), ball = ballAtTime(t), eye = own(ball).sub(own(body.local(0, 1.85, .05)));
    const about = clamp(-Math.atan2(eye.x, Math.max(.2, eye.z)) / degree, -40, 40) * .6, down = clamp(-Math.atan2(eye.y, Math.hypot(eye.x, eye.z)) / degree, -30, 42) * .5, after = smooth((t - carry - .3) / .6);
    const frame = { mass: curves.mass(t), dip: curves.dip(t), pelvis: curves.pelvis(t), chest: curves.chest(t), head: [about * (1 - after), mix(down, 4, after), 0],
      feet: { left: { place: body.placeOf('left', { from: { x: .17, z: .05, out: 12 } }) }, right: { place: body.placeOf('right', { from: { x: -.17, z: 0, out: 13 } }) } }, arms: {}, goals: {}, fingers: {} };
    for (const hand of ['left', 'right']) {
      const active = used.includes(hand);
      frame.arms[hand] = (active ? near : spare)(t);
      if (!active) { frame.fingers[hand] = { rest: 1 - .5 * spread, open: .5 * spread }; continue; }
      const ways = side(hand, t);
      frame.goals[hand] = () => ({ ...body.wristFor(hand, spots[hand], ride, ways.palm, ways.fingers), weight });
      frame.fingers[hand] = { rest: (1 - spread) * (1 - close), open: spread * (1 - close), hold: close };
    }
    return { frame, ball };
  }
  let disposed = false;
  const axis = new Vector3(1, 0, 0).applyQuaternion(body.facing);
  const catcher = { duration, start, arrival, flight: shot.flight, from, at, speed, velocity: shot.velocity, radius, hands, dispose() { disposed = true; }, sample(seconds) {
    if (disposed || human.disposed) throw new Error('The catch is disposed');
    const t = clamp(finite(seconds, 'seconds'), 0, duration), { frame, ball } = frameAt(t), state = body.pose(frame), caught = t >= arrival;
    body.finish({ target: ball.clone().lerp(from, smooth((t - carry - .5) / .4)).toArray(), weight: 1 });
    return { ...state, time: t, caught, ball: { position: ball, radius, quaternion: new Quaternion().setFromAxisAngle(axis, 7 * (Math.min(t, arrival) - arrival)) } };
  } };
  const { arms } = catcher.sample(arrival), short = Math.max(...used.map(hand => arms[hand].positionError));
  if (short > .03) throw new RangeError('The ball passes ' + short.toFixed(2) + ' m out of reach. Move `at` closer to the body');
  return catcher;
}
