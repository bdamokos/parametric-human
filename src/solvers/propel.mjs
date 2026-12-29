// A person drives their own wheelchair by the handrims, at any time of a plan.
// The strokes come from push-cycle.mjs. The force they take sets the trunk, and
// both hands are solved onto the rims. Metres, newtons, seconds, radians.
// Method and sources: docs/wheelchair.md.
import { Quaternion, Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { readGround } from './ground.mjs';
import { X, Z, face, rigFor, rotation } from './locomotion-rig.mjs';
import { PUSH_DEFAULTS, pushCycle, recoveryOut } from './push-cycle.mjs';
import { floorGravity, resolveGravity } from './gravity.mjs';
import { readPusher } from './push-force.mjs';
import { blur, forearmTo, measureArms } from './push-plan.mjs';
import { carryRider, fitRider } from './ride.mjs';
import { table } from './rolling.mjs';

const HZ = 60;
const sides = [['left', 'L', 1], ['right', 'R', -1]];
// Elbows of a driver point back and out, with the trunk this far ahead, and turn
// with it.
const ELBOW = [.6, -.55, -.9], AHEAD = 11 * degree;
// Half the width of an armrest, and the forearm with its sleeve at the elbow and
// at the wrist.
const ARMREST = .029, FOREARM = [.062, .046];
// Head, arms and trunk of a seated person: share of the body mass, and height
// of its centre and of the shoulders above the hips.
const HAT = { mass: .678, height: .31, shoulder: .5 };
// Trunk between two pushes on the level, in radians from upright: the second for
// short arms that need it. How much further it goes for each radian of a slope,
// and how far it dips in a push at least. The dip begins this many seconds before
// the hands take hold.
const READY = [11 * degree, 18 * degree], STEEPER = 4.6, DIP = 13 * degree, LEAD = .06;
// Seconds by which the chest follows the hips.
const LATER = .09;
// Seconds to settle into the first uphill stroke, starting as the hands reach.
const RAMP_START = .9;
// Faster level strokes rely on the arms more than on the dip of the trunk.
const LEVEL_DIP = .70;
// Power that a rider can keep up on a ramp, in watts.
const POWER = 50;
// Share of the arm that a hand on the rim may use.
const REACH = .985;
// Degrees that the neck gives back of the steady lean at most, and the share that
// it gives back of the dips.
const NECK = 38, NOD = .15;
// Bend of the joints of an open finger, in degrees, and the thumb on the rim.
const OPEN = [14, 24, 14], THUMB = [[.75, -.25, .6], [.85, -.1, .52], [.9, 0, .43]];
// Most that the wrist bends sideways on the rim.
const WRIST = 28 * degree;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const at = b => b.getWorldPosition(new Vector3());
// Lean of the trunk from upright, along the way that `yaw` faces.
function leanOf(bones, yaw = 0) {
  const up = at(bones.upperarm_l).add(at(bones.upperarm_r)).sub(at(bones.thigh_l)).sub(at(bones.thigh_r));
  return Math.atan2(up.z * Math.cos(yaw) - up.x * Math.sin(yaw), up.y);
}

// What these arms reach on the rims. The way back passes below the rim as far
// as nearly straight arms allow.
export function rimReach(human, fit, chair, arms) {
  const { rims, wheels: { fixed } } = chair;
  human.setPose(fit.pose);
  const { bones } = human, hip = at(bones.thigh_l).lerp(at(bones.thigh_r), .5), shoulder = at(bones.upperarm_l), arm = arms.upper + arms.fore;
  const span = Math.hypot(shoulder.y - hip.y, shoulder.z - hip.z), rest = Math.atan2(shoulder.z - hip.z, shoulder.y - hip.y);
  // Share of the arm that a hand takes, for a trunk at `lean` from upright.
  const share = (angle, lean, lift = 0, out = 0) => {
    const from = new Vector3(shoulder.x, hip.y + span * Math.cos(lean), hip.z + span * Math.sin(lean)), r = rims.r + lift;
    const point = [rims.x + out, fixed.r + r * Math.cos(angle), fixed.z + r * Math.sin(angle)];
    return rimHand(chair, { point, angle, lift, out, grip: lift ? 0 : 1 }, 'left', from, lean, arms).wrist.distanceTo(from) / arm;
  };
  // The trunk goes as far ahead as a good stroke needs. Arms that then fall short
  // of the shortest useful one would push against the air.
  const missing = (lean, front = 31) => (Math.max(...[4, 12, front].map(a => share(a * degree, lean))) - REACH) * arm;
  const leans = Array.from({ length: 15 }, (_, i) => READY[0] + (READY[1] - READY[0]) * i / 14);
  const ready = leans.find(lean => missing(lean) <= 0) ?? leans.findLast(lean => missing(lean, 27) <= 0);
  if (ready === undefined) throw RangeError(`Expected rims within reach: from this seat the hands stay ${Math.ceil(Math.min(...leans.map(lean => missing(lean, 27))) * 100)} cm short of them`);
  // Contact from the furthest back to the furthest ahead that these arms allow,
  // with the trunk as it is at the catch and at the release. A few degrees are
  // left for the rim that carries the hand along as it lets go.
  const limits = (begin, end, most = REACH) => {
    let front = 16, back = 10;
    while (front < 55 && share((front + 11) * degree, end) < most) front++;
    while (back > -25 && share((back - 4) * degree, begin) < most) back--;
    return { back: back * degree, front: front * degree };
  };
  // Halfway back the hand is lowest, near the middle of its way along the rim,
  // and the trunk still leans from the push.
  const { back, front } = limits(ready, ready), shares = [.2, .35, .5, .65, .8], deepest = drop => Math.max(...shares.map(t => {
    const w = (4 * t * (1 - t)) ** 3, u = smooth(t);
    return share(front + (back - front) * u, ready + 7 * degree, -drop * w, recoveryOut(t, PUSH_DEFAULTS.outboard));
  }));
  let drop = PUSH_DEFAULTS.drop;
  while (drop > .02 && deepest(drop) > .996) drop -= .002;
  return { rest, ready, drop, limits,
    // Elbow bend with the hand on top of the rim. A chair that fits has 60 to 80°.
    elbow: Math.PI - Math.acos(clamp((arms.upper ** 2 + arms.fore ** 2 - (share(0, rest) * arm) ** 2) / (2 * arms.upper * arms.fore), -1, 1)) };
}

// The hands push the body back, so the trunk goes forward against them.
const against = (force, pusher) => Math.asin(clamp(.58 * force * HAT.shoulder / (pusher.weight * HAT.mass * HAT.height), 0, .5));
const leanFor = ({ ready }, slope) => slope > 0 ? ready + STEEPER * slope : ready * (1 - smooth(-slope / (4 * degree)));

// Lean against a steady stroke on a slope, and the dip that the trunk adds where
// that is little.
const strokeLean = (mass, drag, pusher) => against(mass * (drag * 1.6 + .5), pusher);
const dipOf = push => Math.max(0, DIP - push);
// Share of the dip at time u of a cycle: down from just before the catch until
// shortly before the release, and up while the hands go back.
function dipAt(pushes, u) {
  const i = pushes.findLastIndex(p => u >= p.start - LEAD);
  if (i < 0) return 0;
  const { start, duration } = pushes[i], low = start + .8 * duration, next = Math.min(low + .6, (pushes[i + 1]?.start ?? Infinity) - LEAD);
  return u < low ? smooth((u - start + LEAD) / (low - start + LEAD)) : 1 - smooth((u - low) / (next - low));
}

// What the strokes have to be on this leg: a ramp takes a slower pace, a short
// way back of the hands along the rim, and no coasting. In a turn on the spot
// one hand pushes and the other pulls, from an upright trunk.
function strokes({ chair, slope, drag, mass, speed, pusher, recovery, reach, turn, options }) {
  const up = slope > 2 * degree;
  const pace = Math.min(speed, POWER * pusher.strength / Math.max(1, mass * drag)), lean = leanFor(reach, slope), push = strokeLean(mass, drag, pusher), dip = dipOf(push);
  const both = turn && reach.limits(0, 0), way = reach.limits(lean + .1 * dip + .25 * push, lean + .72 * dip + .4 * push);
  return { limits: turn ? { ...both, back: Math.min(both.back, -2 * degree) } : up ? { ...way, front: Math.min(way.front, 48 * degree) } : way, drop: reach.drop, speed: pace, coastDecel: Math.max(.08, drag), style: recovery ?? (up ? 'arc' : 'semicircular'),
    ...turn && { outboard: .03 }, ...up && { recovery: clamp(.44 * pace / Math.max(1e-6, drag), .28, .5), maxGlide: .3 },
    ...!turn && slope === 0 && { brakeDecel: 3.2 }, hold: slope !== 0, ...options };
}

// Down a ramp nobody strokes: the rims run through the hands, which brake.
function descend(chair, segment, slope, speed, limits) {
  const length = segment.signedLength, a = .5, pace = Math.min(speed, Math.sqrt(a * length * .9)), ramp = pace / a, roll = (length - pace * ramp) / pace;
  const settle = .5, duration = roll + 2 * ramp + 2 * settle, hold = Math.min(18 * degree, limits.front);
  const { geometry } = pushCycle(chair, { signedLength: 1, dyaw: 0 });
  // Distance under a trapezoid of speed with soft corners.
  const travel = t => { const e = x => ramp * (x ** 3 - x ** 4 / 2), u = clamp(t / ramp, 0, 1), w = clamp((t - ramp - roll) / ramp, 0, 1);
    return pace * (e(u) + clamp(t - ramp, 0, roll) + ramp * w - e(w)); };
  const rate = t => pace * (smooth(t / ramp) - smooth((t - ramp - roll) / ramp));
  return { duration, geometry, phases: [{ kind: 'slide', start: 0, duration }], pushes: 0, cadence: null, peakSpeed: pace,
    sample(u) {
      const time = clamp(u, 0, 1) * duration, t = clamp(time - settle, 0, duration - 2 * settle), away = smooth(time / settle) * smooth((duration - time) / settle);
      const angle = hold * away, s = travel(t), r = geometry.rimRadius;
      const hand = side => ({ angle, lift: 0, out: 0, contact: !away, sliding: away > 0, grip: .35 + .3 * away, phase: away ? 'slide' : 'rest', angularVelocity: 0, wheelAngle: s / geometry.wheelRadius, direction: 1,
        point: [(side === 'L' ? 1 : -1) * geometry.rimX, geometry.hubY + r * Math.cos(angle), geometry.hubZ + r * Math.sin(angle)] });
      return { u, time, progress: s / length, speed: rate(t), phase: 'slide', L: hand('L'), R: hand('R') };
    } };
}

// The kingpins of the casters run along with the frame, and the wheels swing
// until they roll the way the kingpins move.
function swingCasters({ wheels: { casters, fixed } }, forward, right, begin) {
  if (!casters) return null;
  const { x, z, trail } = casters, arm = z - fixed.z, path = Math.abs(forward) + Math.abs(right) * Math.hypot(arm, x), n = Math.max(2, Math.ceil(path / .003)), out = {};
  const [v, w] = [forward / n, right / n];
  for (const [side, , k] of sides) {
    let { angle, rolled } = begin[side];
    const steer = [], roll = [];
    for (let i = 0; i <= n; i++) {
      steer.push(angle); roll.push(rolled);
      const vx = -w * arm, vz = v + w * k * x, f = a => (-vz * Math.sin(a) - vx * Math.cos(a)) / trail - w;
      const half = angle + f(angle) / 2;
      rolled += vz * Math.cos(half) - vx * Math.sin(half);
      angle = clamp(angle + f(half), -Math.PI, Math.PI);
    }
    out[side] = { steer: table(steer, 1 / n), roll: table(roll, 1 / n), end: { angle: steer[n], rolled: roll[n] } };
  }
  return out;
}

export function planPropel({ rider: human, chair: given = 'wheelchair', route, startYaw, ground: surface, speed, recovery, person, load = 0, stroke = {}, back, risers, seed = 1, gravity = human?.gravity }) {
  const chair = readAid(given, 'rims', 'seat');
  const field = resolveGravity(gravity).vector, down = floorGravity(field);
  if (down < 1e-5) throw new RangeError('Wheel propulsion requires gravity into the floor');
  const along = yaw => field.z * Math.cos(yaw) - field.x * Math.sin(yaw);
  if (speed !== undefined && !(speed >= .2 && speed <= 2.5)) throw RangeError('Expected a speed from 0.2 to 2.5 m/s');
  const points = (route ?? []).map(p => Array.isArray(p) ? { x: p[0], z: p.at(-1) } : p);
  if (points.length < 2 || !points.every(p => Number.isFinite(p.x) && Number.isFinite(p.z))) throw TypeError('Expected at least two finite route points');
  const rig = rigFor(human.skeleton), arms = measureArms(human.skeleton, rig), pusher = readPusher(rig.legLength, person, down), mass = chair.mass + pusher.mass + load;
  const fit = fitRider(human, chair, { hands: 'free', slouch: 1.2, back, risers: risers ?? chair === readAid('wheelchair') }), reach = rimReach(human, fit, chair, arms);
  const ground = surface && readGround(surface), height = (x, z) => ground ? ground.height(x, z) : 0;
  const pieces = [];
  let time = 0, yaw = startYaw, next = null, spin = { left: 0, right: 0 }, casters = { left: { angle: 0, rolled: 0 }, right: { angle: 0, rolled: 0 } };
  const legs = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]], length = Math.hypot(b.x - a.x, b.z - a.z);
    if (!(length > .03)) throw RangeError('Expected route points at least 3 cm apart');
    const heading = Math.atan2(a.x - b.x, b.z - a.z), turn = yaw === undefined ? 0 : wrap(heading - yaw);
    yaw ??= heading;
    if (Math.abs(turn) > .5 * degree) legs.push({ kind: 'pivot', from: { ...a, yaw }, forward: 0, right: turn, slope: 0 });
    yaw = heading;
    const slope = Math.atan2(height(b.x, b.z) - height(a.x, a.z), length);
    legs.push({ kind: 'straight', from: { ...a, yaw }, forward: length, right: 0, slope: Math.abs(slope) < .02 ? 0 : slope });
  }
  const dragOf = ({ slope, from }) => down * (chair.wheels.rolling * Math.cos(slope) + Math.sin(slope)) - along(from.yaw) * Math.cos(slope);
  // From the last to the first, as the hands go from one stretch straight to
  // where the next one begins.
  for (let i = legs.length - 1; i >= 0; i--) {
    const { kind, forward, right, slope } = legs[i], segment = { kind, signedLength: forward, dyaw: -right }, runs = leg => leg.kind !== 'pivot' && (field.x || field.z ? dragOf(leg) < 0 : leg.slope < -chair.wheels.rolling);
    const cruise = speed ?? (slope ? .9 : 1.07);
    legs[i].cycle = runs(legs[i]) ? descend(chair, segment, slope, Math.min(cruise, 1), reach.limits(leanFor(reach, slope), leanFor(reach, slope)))
      : pushCycle(chair, segment, strokes({ chair, slope, drag: dragOf(legs[i]), mass, speed: cruise, pusher, recovery, reach, turn: kind === 'pivot', options: { seed: seed === null ? null : `${seed} ${i}`, follows: i > 0 && !runs(legs[i - 1]), leads: next, ...stroke } }));
    next = legs[i].cycle.begins ?? null;
  }
  for (const { kind, from, forward, right, slope, cycle } of legs) {
    const swing = swingCasters(chair, forward, right, casters), last = cycle.sample(1);
    pieces.push({ kind, start: time, end: time += cycle.duration, cycle, from, forward, right, slope, spin, swing,
      dip: kind === 'pivot' || cycle.phases[0]?.kind === 'slide' ? 0 : dipOf(strokeLean(mass, dragOf({ slope, from }), pusher)), pushes: cycle.phases.filter(p => p.kind === 'push') });
    spin = { left: spin.left + last.L.wheelAngle, right: spin.right + last.R.wheelAngle };
    if (swing) casters = { left: swing.left.end, right: swing.right.end };
  }
  // On a slope the hands go back one after the other, and the trunk with the
  // second. It takes a moment longer to come upright.
  const last = pieces.at(-1), ending = ({ cycle }) => cycle.phases.findLast(p => p.kind === 'return'), rises = piece => { const back = ending(piece); return back ? piece.start + back.start + (piece.slope ? .75 : 0) * back.duration : piece.end - .9; }, upright = rises(last);
  if (ending(last) && last.slope) time += .3;
  // It is upright before a turn too.
  const seated = pieces.map((piece, i) => piece.kind === 'pivot' ? piece.start : pieces[i + 1]?.kind === 'pivot' ? Math.min(rises(piece), piece.end - .7) : Infinity);
  const plan = { human, chair, thing: chair, pieces, duration: time, fit, arms, reach, mass, pusher, ground, height };
  // Force at the tyres that the hands supply, and the lean that goes with it.
  const n = Math.ceil(time * HZ) + 1, force = [], lean = [], steady = [];
  for (let i = 0; i < n; i++) {
    const t = i / HZ, { piece } = moment(plan, t), e = .5 / HZ, [a, b] = [-e, e].map(d => moment(plan, clamp(t + d, piece.start, piece.end)).state.speed);
    const { state } = moment(plan, t), held = [state.L, state.R].some(h => h.contact || h.sliding), way = piece.kind === 'pivot' ? 1 : Math.sign(piece.forward);
    const drag = state.speed > 1e-3 ? piece.kind === 'pivot' ? .4 : way * down * chair.wheels.rolling : 0;
    force.push(held ? mass * ((b - a) * HZ * way + drag + (piece.kind === 'pivot' ? 0 : down * Math.sin(piece.slope) - along(piece.from.yaw) * Math.cos(piece.slope))) : 0);
  }
  const uphillStart = pieces[0].slope > 2 * degree;
  const active = blur(force.map((_, i) => (uphillStart || i > .42 * HZ) && i < upright * HZ ? 1 : 0), 20), posture = blur(force.map((_, i) => { const { piece } = moment(plan, i / HZ); return i / HZ >= seated[pieces.indexOf(piece)] ? 0 : leanFor(reach, piece.slope); }), 20);
  // The trunk goes along with the hands against the force, dips with every push,
  // and is back when they take hold again. A chair that brakes leaves it behind for a moment.
  const sway = blur(force.map((_, i) => {
    const { piece, state } = moment(plan, i / HZ);
    const held = force[Math.max(0, i - 4)], angle = (state.L.angle + state.R.angle) / 2;
    return piece.kind === 'pivot' ? .3 * against(held, pusher) : against(state.phase === 'brake' ? Math.max(held, -.35 * held) : held, pusher) + .02 * clamp(angle, -.4, 1);
  }), 8);
  for (let i = 0; i < n; i++) {
    const t = i / HZ, { piece } = moment(plan, t);
    const engaged = active[i] * (uphillStart ? smooth(t / RAMP_START) : 1);
    const dip = piece.kind === 'straight' && !piece.slope ? LEVEL_DIP : 1;
    steady.push(engaged * (posture[i] - reach.rest));
    lean.push(steady[i] + engaged * dip * (sway[i] + piece.dip * dipAt(piece.pushes, t - piece.start)));
  }
  plan.lean = table(lean, 1 / HZ);
  plan.steady = table(steady, 1 / HZ);
  plan.force = table(force, 1 / HZ, { smooth: false });
  return plan;
}

function moment({ pieces }, t) {
  let i = 0;
  while (i < pieces.length - 1 && t >= pieces[i].end) i++;
  const piece = pieces[i], { cycle } = piece;
  return { piece, state: cycle.sample(clamp((t - piece.start) / cycle.duration, 0, 1)) };
}

// The chair alone at time t, in the form of `samplePushedThing`.
export function samplePropelled(plan, t) {
  const { chair, height } = plan, { piece, state } = moment(plan, t), { from, forward, right, spin, swing } = piece, { fixed, casters } = chair.wheels;
  const share = state.progress, yaw = from.yaw + share * right, axle = { x: from.x - Math.sin(from.yaw) * forward * share, z: from.z + Math.cos(from.yaw) * forward * share };
  const under = (x, z) => height(axle.x + x * Math.cos(yaw) - z * Math.sin(yaw), axle.z + x * Math.sin(yaw) + z * Math.cos(yaw));
  const [l, r] = [under(fixed.x, 0), under(-fixed.x, 0)], arm = casters ? casters.z - fixed.z : 1, front = casters ? (under(casters.x, arm) + under(-casters.x, arm)) / 2 : (l + r) / 2;
  const pitch = Math.atan2(front - (l + r) / 2, arm), roll = Math.atan2(l - r, 2 * fixed.x);
  const quaternion = face(yaw).multiply(rotation(X, -pitch)).multiply(rotation(Z, roll)), wheels = {};
  const position = new Vector3(axle.x, (l + r) / 2 + fixed.r, axle.z).sub(new Vector3(0, fixed.r, fixed.z).applyQuaternion(quaternion));
  for (const [side, S] of sides) {
    wheels['fixed_' + side] = { spin: spin[side] + state[S].wheelAngle, steer: 0 };
    if (casters) wheels['caster_' + side] = { spin: swing[side].roll(share) / casters.r, steer: swing[side].steer(share) };
  }
  return { position, quaternion, yaw, pitch, roll, speed: piece.kind === 'pivot' ? 0 : state.speed * Math.sign(forward), wheels, ...plan.fit.risers && { risers: plan.fit.risers } };
}

// Way that the elbow points for a hand at `wrist`: further out where the forearm
// would lie in the armrest.
function elbowOut({ seat: { arms: rest } }, shoulder, lean, wrist, arms, k) {
  const [x, y, z] = ELBOW, c = Math.cos(lean - AHEAD), n = Math.sin(lean - AHEAD), way = [x, y * c - z * n, y * n + z * c];
  if (rest) for (let i = 0; i < 6; i++) {
    const arm = forearmTo(shoulder, wrist, arms, k, way), up = clamp((rest.y - wrist.y) / Math.max(.05, -arm.y * arms.fore)), beside = k * (wrist.x - up * arms.fore * arm.x);
    const short = rest.x + ARMREST + FOREARM[1] + (FOREARM[0] - FOREARM[1]) * up - beside, along = smooth((rest.z + .05 - wrist.z + up * arms.fore * arm.z) / .05);
    way[0] += 10 * along * .01 * Math.log1p(Math.exp(clamp(short / .01, -30, 30)));
  }
  return way;
}

// Hand on a rim, in the frame of the chair. The rim lies across the palm: the
// fingers fall outside it and the thumb runs along its top.
function rimHand(chair, { point, angle, lift, out: aside, grip }, side, shoulder, lean, arms) {
  const { rims } = chair, k = side === 'left' ? 1 : -1, out = new Vector3(0, Math.cos(angle), Math.sin(angle)), along = new Vector3(0, -out.z, out.y), beside = new Vector3(k, 0, 0);
  const held = new Vector3(...point), free = smooth((.5 - grip) / .5) * smooth(Math.hypot(lift, aside) / .02);
  let wrist = held.clone().addScaledVector(out, .06), dir, normal, turned, elbow;
  for (let i = 0; i < 3; i++) {
    elbow = elbowOut(chair, shoulder, lean, wrist, arms, k);
    const arm = forearmTo(shoulder, wrist, arms, k, elbow), dip = clamp(Math.atan2(arm.dot(beside), -arm.dot(out)), 12 * degree, 55 * degree);
    dir = out.clone().multiplyScalar(-Math.cos(dip)).addScaledVector(beside, Math.sin(dip));
    // The wrist takes part of the angle to the forearm by bending sideways, and
    // the hand turns along the rim for the rest.
    const askew = Math.atan2(arm.dot(along), arm.dot(dir));
    turned = askew - WRIST * Math.tanh(.45 * askew / WRIST);
    dir.multiplyScalar(Math.cos(turned)).addScaledVector(along, Math.sin(turned));
    // Off the rim it hangs from the forearm.
    dir.lerp(arm, free).normalize();
    normal = out.clone().multiplyScalar(-Math.sin(dip)).addScaledVector(beside, -Math.cos(dip));
    normal.addScaledVector(dir, -normal.dot(dir)).normalize();
    // The wrist target changes the elbow that set the palm angle. Ease the
    // intermediate corrections, then put the final palm on the contact point.
    const target = held.clone().addScaledVector(dir, -.86 * arms.palm).addScaledVector(normal, -(rims.tube + .021));
    wrist.lerp(target, i < 2 ? .6 : 1);
  }
  return { wrist, dir, normal, turned, elbow };
}

// Fingers that hook round the rim and a thumb that lies along its top, clear of
// the tyre, as directions in the palm. Letting go, they open. Where the rim
// crosses the palm aslant, a finger that it meets further out bends later.
function rimGrasp(side, grip, turned) {
  const inward = side === 'left' ? -1 : 1, closed = smooth(grip), directions = THUMB.map(([x, y, z]) => [inward * x, y, z]), slant = Math.tan(clamp(turned, -.9, .9));
  // Knuckles, beside that of the middle finger and short of it.
  for (const [beside, short] of [[.022, .002], [0, 0], [-.02, .006], [-.038, .018]]) {
    const out = beside * slant + short, later = smooth(out / .02), last = smooth((out - .013) / .02), shut = [42 - 36 * later, 58 + 22 * later - 55 * last, 28 + 30 * last];
    let bend = 0;
    shut.forEach((most, i) => { bend += (OPEN[i] + (most - OPEN[i]) * closed) * degree; directions.push([0, -Math.sin(bend), Math.cos(bend)]); });
  }
  return { type: 'opposed', directions };
}

// The seated pose entry at time t, before the chair carries it along.
export function propelPose(plan, t) {
  const { fit, duration } = plan, [lean, steady, chest] = [[plan.lean, t], [plan.steady, t], [plan.lean, t - LATER]].map(([f, at]) => f(clamp(at, 0, duration)) / degree);
  const turn = u => moment(plan, clamp(u, 0, duration)), heading = u => { const { piece, state } = turn(u); return piece.from.yaw + state.progress * piece.right; };
  return leanOver(fit, lean, clamp((heading(t + .55) - heading(t)) / degree, -55, 55), reachOf(turn(t).state), steady, chest);
}

// How far one shoulder goes ahead with its hand, in degrees.
export const reachOf = ({ L, R }) => .4 * (L.angle - R.angle) / 2 / degree;

// `lean` of the trunk against the seat, of which `steady` without the dips of the
// strokes, `yaw` of the way ahead and `reach` of the left shoulder, in degrees.
// `chest` is the lean that the upper body has got to.
export function leanOver(fit, lean, yaw, reach, steady = lean, chest = lean) {
  const j = fit.pose.joints, more = (a = {}, b) => ({ ...a, ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, (a[k] ?? 0) + v])) });
  // The trunk goes forward from the hips, with a rounder back on top. The neck
  // keeps the gaze up only so far: at full lean the head comes down with it, and
  // it nods with every push.
  // In a turn one shoulder goes ahead with its hand, and the head stays.
  const hips = .8 * lean, back = 1.05 * chest, up = NECK * Math.tanh(.75 * steady / NECK) + NOD * (chest - steady);
  return { ...fit.pose, joints: { ...j, spine: more(j.spine, { lean: back, twist: -.3 * yaw - reach }), pelvis: more(j.pelvis, { lean: hips }),
    head: more(j.head, { pitch: -.85 * j.spine.lean - up, yaw: -.75 * yaw + reach }) } };
}

// The open hand can shorten its loop if it runs out of arm. Shorten in the
// wheel's plane so the fingers keep their clearance from the sidewall.
function shortenRecovery(wrist, shoulder, arms, { lift, out }) {
  const way = wrist.clone().sub(shoulder), reach = .997 * (arms.upper + arms.fore);
  const length = Math.hypot(way.y, way.z), long = Math.sqrt(Math.max(0, reach ** 2 - way.x ** 2)), ease = .012;
  const past = length - long + ease;
  if (!length || past <= 0) return;
  const limited = ease * clamp(past / (2 * ease)) ** 2 + Math.max(0, past - 2 * ease);
  const part = smooth(Math.hypot(lift, out) / .008) * limited / length;
  wrist.y -= part * way.y;
  wrist.z -= part * way.z;
}

// Targets for both hands on the rims, in the frame of the chair, for a rider
// who sits as posed.
export const rimTargets = (chair, arms, state) => ({ bones }) => Object.fromEntries(sides.map(([side, S, k]) => {
  const shoulder = at(bones['upperarm_' + side[0]]), hand = rimHand(chair, state[S], side, shoulder, leanOf(bones), arms);
  if (state[S].phase === 'recovery') shortenRecovery(hand.wrist, shoulder, arms, state[S]);
  return [side, { position: hand.wrist, palmNormal: hand.normal, fingerDir: hand.dir, grasp: rimGrasp(side, state[S].grip, hand.turned),
    elbowPole: shoulder.clone().add(new Vector3(hand.elbow[0] * k, hand.elbow[1], hand.elbow[2]).multiplyScalar(.5)) }];
}));

// Poses the rider on the chair. `life` is an idle life to breathe and blink with.
export function evaluatePropel(human, plan, t, { life } = {}) {
  if (!Number.isFinite(t)) throw TypeError('Expected time in seconds');
  const clock = clamp(t, 0, plan.duration), { chair, arms } = plan, { piece, state } = moment(plan, clock), thing = samplePropelled(plan, clock);
  const entry = propelPose(plan, clock), hands = carryRider(human, plan.fit, life ? life.sample(t, { pose: entry, stance: false }).pose : entry, thing, rimTargets(chair, arms, state));
  // Newtons round the rim in each hand, forwards positive.
  const held = plan.force(clock), rim = held * chair.wheels.fixed.r / chair.rims.r, on = [state.L, state.R].map(h => h.contact || h.sliding ? 1 : 0), way = piece.kind === 'pivot' ? Math.sign(piece.right) : 0;
  const [left, right] = on.map((hand, i) => rim * hand / Math.max(1, on[0] + on[1]) * (way ? i ? -way : way : 1));
  return { time: clock, thing, hands, phase: state.L.phase, lean: leanOf(human.bones, thing.yaw), force: { push: held, left, right } };
}
