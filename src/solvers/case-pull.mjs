// Somebody pulls a case on two wheels over the ground as it is. The case follows
// the hand like a trailer. Each wheel rides on what lies under it, so on rough
// ground the case rocks from one wheel to the other and swings the grip about,
// and the arm and the trunk hold against it. Method and sources: docs/luggage.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { isAdult } from '../shared/grown.mjs';
import { trolleyCase } from '../shared/luggage.mjs';
import { expectNumbers } from '../shared/options.mjs';
import { dimensions, fitHand, hold } from './activity-pose.mjs';
import { createMotionComposer } from './composer.mjs';
import { clamp, other, sign } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps, sampleHips } from './footstep-pose.mjs';
import { readGround } from './ground.mjs';
import { face, rotation, sides, X, Z } from './locomotion-rig.mjs';
import { ease } from './motion-regions.mjs';
import { blur } from './push-plan.mjs';
import { table } from './rolling.mjs';

const G = 9.81, HZ = 120, SUB = 8;
// Small hard wheels in N/m and N·s/m, and what they take to roll, as a share of
// the weight on them.
const WHEEL = { stiff: 60000, damping: 380, rolling: .03 };
// How firmly the hand holds the grip to its place at the side, in N/m and N·s/m.
const HAND = { stiff: 120, damping: 10 };
// Further than this no wheel of a case climbs by itself, in metres.
const EDGE = .05;
// Radians of roll at which whoever pulls looks round.
const LOOK = .13;

/**
 * `record` is a case with two fixed wheels and a pull handle, `mass` its kilograms
 * when packed. The other options are those of `planFootsteps`, with the `ground`.
 */
export function createCasePull(human, { hand = 'right', record = trolleyCase, mass = 9, ...route } = {}) {
  if (!isAdult(human) || typeof human.setPose !== 'function') throw TypeError('Pulling a case requires an assembled adult');
  const { size: [w, h, d], wheels: { fixed } = {}, pull } = record;
  if (!fixed || !pull) throw TypeError('Expected a case with two fixed wheels and a pull handle');
  if (!sides.includes(hand)) throw RangeError('Expected left or right hand');
  expectNumbers({ mass }, 'case');
  if (!(mass >= 1 && mass <= 32)) throw RangeError('Expected a case of 1 to 32 kg');
  const { skeleton } = human, { startPos = { x: 0, z: 0 }, startYaw = 0 } = route, k = sign(hand);
  human.setPose({});
  human.root.updateMatrixWorld(true);
  const walk = planFootsteps({ targetPos: { x: startPos.x - 5 * Math.sin(startYaw), z: startPos.z + 5 * Math.cos(startYaw) }, ...route, skeleton, armSwing: { [hand]: false } });
  const { duration } = walk, ground = readGround(route.ground), floor = (x, z) => ground?.height(x, z) ?? 0;
  const body = dimensions(skeleton), { rig, arm, span } = body, fit = fitHand(rig, hand, pull.radius);

  // The arm hangs well back and a little out, not quite straight, and the case leans as far as that asks for.
  const joint = rig[hand].arm.b.getWorldPosition(new Vector3()), hips = sampleHips(skeleton, walk, 0).position;
  const reach = .92 * arm + .07, shoulder = joint.y - human.root.getWorldPosition(new Vector3()).y - .02, along = pull.length - fixed.r;
  const tiltAt = rise => Math.acos(clamp((rise - fixed.r) / along, .25, .97)), hangs = (...away) => shoulder - Math.sqrt(reach ** 2 - Math.hypot(...away) ** 2);
  // Behind a tall person the case stands steeper, and nearer to the heel that
  // comes up behind. It rolls further out to the side, and the hand less far back.
  const aside = .165 + .06 * ease((.56 - tiltAt(hangs(.4 * reach))) / .3), grip = hangs(.4 * reach, aside), slant = tiltAt(grip), out = span + aside;
  const back = Math.sqrt(clamp(reach ** 2 - aside ** 2 - (shoulder - fixed.r - along * Math.cos(slant)) ** 2, 0, (.4 * reach) ** 2));

  // The way of the hand without the sway of the hips.
  const n = Math.ceil(duration * HZ), hz = n / duration, way = Array.from({ length: n + 1 }, (_, i) => sampleHips(skeleton, walk, i / hz));
  const smooth = (read, width) => blur(way.map(read), width), xs = smooth(p => p.position.x, 18), zs = smooth(p => p.position.z, 6), yaws = smooth(p => p.yaw, 12);
  const under = blur(xs.map((x, i) => floor(x, zs[i])), 24);
  const hitch = i => [xs[i] + k * out * Math.cos(yaws[i]) + back * Math.sin(yaws[i]), zs[i] + k * out * Math.sin(yaws[i]) - back * Math.cos(yaws[i])];
  const rides = simulate();
  const read = Object.fromEntries(Object.entries(rides).map(([key, list]) => [key, table(list, 1 / hz)]));

  // Heave and roll of the case on its wheels, and its trailing, on a fixed clock.
  function simulate() {
    const share = .32 / along, load = mass * (1 - share * .9), high = .56 * h, b = fixed.x, dt = 1 / (hz * SUB);
    const inertia = mass * ((w * w + h * h * .3) / 12 + high * high * .55), lift = along * Math.cos(slant), rest = load * G / 2 / WHEEL.stiff;
    // The rim meets an edge before the axle is above it.
    const rim = (x, z, c, s) => {
      let top = -Infinity;
      for (let i = -4; i <= 4; i++) { const at = fixed.r * i / 4.2; top = Math.max(top, floor(x - s * at, z + c * at) + Math.sqrt(fixed.r ** 2 - at * at) - fixed.r); }
      return top;
    };
    const out = { x: [], z: [], yaw: [], rise: [], roll: [], tilt: [], travel: [], pull: [], side: [], left: [], right: [] };
    const [hx, hz0] = hitch(0), trail = along * Math.sin(slant);
    let ax = hx + trail * Math.sin(yaws[0]), az = hz0 - trail * Math.cos(yaws[0]), yaw = yaws[0], travel = 0;
    const lay = () => { const c = Math.cos(yaw), s = Math.sin(yaw); return [rim(ax + b * c, az + b * s, c, s), rim(ax - b * c, az - b * s, c, s)]; };
    let [gl, gr] = lay(), y = (gl + gr) / 2 - rest, vy = 0, roll = (gl - gr) / (2 * b), spin = 0, before = 0;
    for (let i = 0; i <= n; i++) {
      const [px, pz] = hitch(i), tilt = tiltAt(grip + under[i] - (gl + gr) / 2), length = along * Math.sin(tilt), aside = -roll * lift;
      // The axle cannot slide sideways, so it comes after the grip like a trailer.
      const c = Math.cos(yaws[i]), s = Math.sin(yaws[i]), gx = px + aside * c - ax, gz = pz + aside * s - az, far = Math.hypot(gx, gz);
      const go = far - length, dx = gx / far * go, dz = gz / far * go;
      ax += dx; az += dz; yaw += Math.atan2(Math.sin(Math.atan2(-gx, gz) - yaw), Math.cos(Math.atan2(-gx, gz) - yaw));
      travel += dx * -Math.sin(yaw) + dz * Math.cos(yaw);
      const [nl, nr] = lay(), from = [gl, gr], speed = go * hz;
      if (Math.max(Math.abs(nl - gl), Math.abs(nr - gr)) > EDGE) throw RangeError(`An edge of more than ${EDGE * 100} cm at ${(i / hz).toFixed(1)} s stops the case: lift it over`);
      let across = 0, press = 0, loads = [0, 0];
      for (let j = 0; j < SUB; j++) {
        const u = (j + .5) / SUB, wheel = (at, i) => {
          const g = from[i] + (at[i] - from[i]) * u, up = (at[i] - from[i]) * hz, x = i ? -b : b;
          return Math.max(0, WHEEL.stiff * (g - y - roll * x) + WHEEL.damping * (up - vy - spin * x));
        };
        const l = wheel([nl, nr], 0), r = wheel([nl, nr], 1), held = -HAND.stiff * roll * lift - HAND.damping * spin * lift;
        vy += dt * ((l + r - load * G) / (load + .5)); y += dt * vy;
        spin += dt * (((l - r) * b + load * G * high * Math.sin(roll) + held * lift) / inertia); roll += dt * spin;
        across += held / SUB; press += (l + r) / SUB; loads = [loads[0] + l / SUB, loads[1] + r / SUB];
      }
      [gl, gr] = [nl, nr];
      out.x.push(ax); out.z.push(az); out.yaw.push(yaw); out.rise.push(y + rest); out.roll.push(roll); out.tilt.push(tilt); out.travel.push(travel);
      out.pull.push(mass * (speed - before) * hz * (i ? 1 : 0) + WHEEL.rolling * press + load * vy * (speed > .05 ? Math.sign(vy) * vy / speed : 0)); before = speed;
      out.side.push(-across); out.left.push(loads[0]); out.right.push(loads[1]);
    }
    out.pull = blur(out.pull, 5);
    // What the trunk answers, a little later and calmer than the hand.
    const calm = blur(out.roll, 12), late = Math.round(.12 * hz);
    out.lean = calm.map((_, i) => calm[Math.max(0, i - late)] * lift);
    out.rock = blur(out.roll.map(Math.abs), 30);
    return out;
  }

  /** The case at a second, for `moveAid`, and the forces in its handle in newtons. */
  function thingAt(time) {
    const roll = read.roll(time), yaw = read.yaw(time), quaternion = face(yaw).multiply(rotation(Z, roll)).multiply(rotation(X, read.tilt(time)));
    const axle = new Vector3(read.x(time), read.rise(time) + fixed.r, read.z(time)), spin = read.travel(time) / fixed.r;
    return { position: axle.clone().sub(new Vector3(0, fixed.r, 0).applyQuaternion(quaternion)), quaternion, yaw, roll, tilt: read.tilt(time), wheels: { fixed_left: { spin }, fixed_right: { spin } },
      loads: { left: read.left(time), right: read.right(time) }, grip: new Vector3(0, along, pull.z).applyQuaternion(quaternion).add(axle) };
  }
  function haul({ time, walking }) {
    const thing = thingAt(time), joint = rig[hand].arm.b.getWorldPosition(new Vector3()), facing = face(walking.yaw);
    const bar = X.clone().applyQuaternion(thing.quaternion), way = thing.grip.clone().sub(joint).projectOnPlane(bar).normalize(), up = way.clone().cross(bar);
    const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(bar, up, way));
    const pole = joint.clone().add(new Vector3(.2 * k, -.3, -.4).applyQuaternion(facing));
    const force = new Vector3(read.side(time), 0, -read.pull(time)).applyQuaternion(face(thing.yaw));
    const held = hold(rig, hand, fit, thing.grip, turn, pole, force);
    return { ...held, thing, force };
  }

  const tasks = [
    { channel: hand + 'Hand', solve: haul },
    // The shoulder that pulls stays back, the back bends and stretches more from step
    // to step, and the trunk leans away from where the case swings the grip.
    { channel: 'torso', goal: ({ time, walking: { feet, yaw } }) => {
      const stride = Math.abs(feet[hand].ankle.clone().sub(feet[other(hand)].ankle).dot(Z.clone().applyQuaternion(face(yaw)))) / rig.legLength;
      const moving = ease(time / .8) * (1 - ease((time - duration + .8) / .8));
      return { yaw: -k * .12 * moving, pitch: moving * (.02 + .0022 * clamp(read.pull(time), 0, 20) + .06 * Math.min(stride, .9)), roll: clamp(-1.1 * read.lean(time), -.12, .12) };
    } },
  ];
  // A look over the shoulder at a case that nearly tips.
  const tips = rides.roll.findIndex((angle, i) => Math.abs(angle) > LOOK && i / hz > 1) / hz;
  if (tips > 0 && tips < duration - 1.4) tasks.push({ channel: 'gaze', start: tips + .15, end: tips + 1.35, fadeIn: .35, fadeOut: .45, goal: ({ walking: { yaw, pelvis } }) => ({ headWeight: .75,
    target: pelvis.clone().add(new Vector3(1.9 * k, -.35, -.5).applyQuaternion(face(yaw))) }) });
  const composer = createMotionComposer(human, { tasks, body: time => evaluateLocomotionPose(skeleton, walk, time) });

  function sample(seconds) {
    if (human.disposed) throw Error('The adult figure has been disposed');
    if (!Number.isFinite(seconds)) throw TypeError('Expected finite case pull time');
    const time = clamp(seconds, 0, duration), { solved, walking } = composer.pose(time), { thing, force, ...arm } = solved[hand];
    return { time, thing, force, arm, rock: read.rock(time), feet: walking.feet, pelvis: walking.pelvis, yaw: walking.yaw };
  }
  return { sample, duration, hand, record, walk, thingAt, looks: tips > 0 ? tips : null };
}
