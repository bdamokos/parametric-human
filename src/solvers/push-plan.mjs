// Plans a walk behind a thing on wheels: speed, steps and the forces in the
// hands. Solved once, then read at any time. Metres, kilograms, newtons,
// seconds, radians. Method and sources: docs/pushing.md.
import { Quaternion, Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { armPlane, clavicleDelta, scapulaDelta, shoulderRhythm, shoulderYield } from '../shared/scapulohumeral.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { planFootsteps, sampleHips } from './footstep-pose.mjs';
import { readGround } from './ground.mjs';
import { rigFor, sides } from './locomotion-rig.mjs';
import { floorGravity, resolveGravity } from './gravity.mjs';
import { centreOfMass, pushPosture, readPusher, rollingForce } from './push-force.mjs';
import { DEEPEST, frameWalk, leanOverGrips } from './push-frame.mjs';
import { rollingRoute, table, trailCasters } from './rolling.mjs';
import { naturalSpeed } from './walker.mjs';

const HZ = 60;
// The arms give way to a push they expect: metres per newton, folding under a
// push and stretching under a pull. Round that they act as a damped spring.
const ARM = { fold: .0013, stretch: .0018, k: 420, damping: .7 };
// People walk a thing round a corner in several steps: radians per second, and
// radians in one step.
const TURN = { rate: .8, step: .36 };

// Arm lengths, half the breadth of the shoulders and their height above the
// hips. Read from the joints themselves, so the current pose does not matter.
export function measureArms(skeleton, rig) {
  const bone = name => skeleton.getBoneByName(name), length = b => b.position.length() * rig.scale;
  const place = b => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(b)].clone().invert()).multiplyScalar(rig.scale);
  const { left } = rig, middle = bone('middle_01_l'), [chest, inner, outer, joint] = [rig.spine[2].b, bone('clavicle_l'), bone('scapula_l'), left.arm.b].map(place);
  // Where collarbone and blade hold the shoulder for an arm along { x, y, z } and
  // newtons that push up on its hand.
  const held = (way, up) => {
    const angles = shoulderRhythm({ ...armPlane(way, 'left'), ...shoulderYield({ up }) });
    return outer.clone().sub(inner).applyQuaternion(new Quaternion().copy(clavicleDelta(angles, 'left'))).add(joint.clone().sub(outer).applyQuaternion(new Quaternion().copy(scapulaDelta(angles, 'left')))).add(inner);
  };
  const hanging = { x: 0, y: -1, z: 0 }, rest = held(hanging, 0), shoulder = rest.clone().sub(chest), shift = (way = hanging, up = 0) => held(way, up).sub(rest);
  // The spine as links from the hips up to the shoulders, seen from the side.
  const joints = [...[rig.pelvis.b, ...rig.spine.map(l => l.b)].map(place), rest], links = joints.slice(1).map((p, i) => [p.y - joints[i].y, p.z - joints[i].z]);
  return { links, shift, half: Math.abs(shoulder.x), upper: length(left.forearm.b), fore: length(left.hand.b), palm: middle ? length(middle) : .08,
    trunk: rig.spine.reduce((sum, { b }) => sum + length(b), Math.hypot(shoulder.y, shoulder.z)) };
}

// How far the pelvis and the chest tip for a lean of the trunk. The pelvis goes
// along by 2.8 of 6.7 degrees, as behind a stroller, and never by much more than 6.
// The back takes the rest, which flattens its hollow. In a crouch the pelvis tucks in.
export const tuck = (lean, crouch) => ({ hips: (6.2 * Math.tanh(lean / (14.5 * degree)) + .2 - 10.5 * crouch) * degree, chest: lean + (1.5 + 5 * crouch) * degree });

// Height and distance ahead of the hips where the shoulders come to be.
export function shouldersAt({ links }, lean, crouch) {
  const { hips, chest } = tuck(lean, crouch);
  let y = 0, z = 0;
  links.forEach(([up, on], i) => { const a = hips + (chest - hips) * i / (links.length - 1), c = Math.cos(a), n = Math.sin(a); y += up * c - on * n; z += up * n + on * c; });
  return { y, z };
}

// Direction of the forearm for an elbow that hangs down, back and a little out,
// unless told otherwise.
export function forearmTo(shoulder, wrist, { upper: a, fore: b }, k, elbow = [.4, -1, -.7]) {
  const axis = wrist.clone().sub(shoulder), d = clamp(axis.length(), Math.abs(a - b) + .001, .999 * (a + b));
  axis.normalize();
  const along = (a * a - b * b + d * d) / (2 * d), pole = new Vector3(elbow[0] * k, elbow[1], elbow[2]);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  return wrist.clone().sub(shoulder).addScaledVector(axis, -along).addScaledVector(pole, -Math.sqrt(Math.max(0, a * a - along * along))).normalize();
}

// An adjustable handle is set for its user, as far as its range allows.
const belowWrist = (shoulder, arms) => shoulder - arms.upper - arms.fore - .045;
function fitHandles(thing, shoulder, arms, height) {
  const { handles } = thing, { range, fit } = handles;
  height ??= !range ? handles.y : clamp(fit === 'wrist' ? belowWrist(shoulder, arms) : shoulder - arms.upper - .04, ...range);
  if (!(height > .5 && height < 1.4)) throw RangeError('Expected a handle height from 0.5 to 1.4 m');
  return height === handles.y ? thing : { ...thing, handles: { ...handles, y: height } };
}

// Gaussian mean over a list whose ends hold still.
export function blur(list, width) {
  const kernel = Array.from({ length: 4 * width + 1 }, (_, i) => Math.exp(-(((i - 2 * width) / width) ** 2))), total = kernel.reduce((a, b) => a + b);
  return list.map((_, i) => kernel.reduce((sum, w, k) => sum + w * list[clamp(i + k - 2 * width, 0, list.length - 1)], 0) / total);
}

// A smooth curve that nowhere falls below the list, and one that never rises
// above it.
export const above = (list, width) => blur(list.map((_, i) => Math.max(...list.slice(Math.max(0, i - 2 * width), i + 2 * width + 1))), width);
export const beneath = (list, width) => above(list.map(v => -v), width).map(v => -v);

const tabulate = (length, step, f) => {
  const n = Math.max(2, Math.ceil(length / step)), d = length / n;
  return { d, list: Array.from({ length: n + 1 }, (_, i) => f(i * d)) };
};

// How the thing stands on the ground at each distance: height of the fixed
// axle's contact, pitch and roll.
function layOnGround(route, thing, ground) {
  const { fixed, casters } = thing.wheels, front = casters ?? { x: fixed.x, z: fixed.z + .5, r: fixed.r }, base = front.z - fixed.z;
  const under = (s, x, z, r) => {
    const p = route.at(s), c = Math.cos(p.yaw), n = Math.sin(p.yaw);
    // The rim meets an edge before the axle is above it.
    let top = -Infinity;
    for (let i = -16; i <= 16; i++) {
      const d = .06 * r * i;
      top = Math.max(top, ground.height(p.x + x * c - (z + d) * n, p.z + x * n + (z + d) * c) + Math.sqrt(r * r - d * d) - r);
    }
    return top;
  };
  const { d, list } = tabulate(route.length, .02, s => {
    if (!ground) return { height: 0, pitch: 0, roll: 0 };
    const [a, b] = [1, -1].map(k => under(s, k * fixed.x, 0, fixed.r)), [e, f] = [1, -1].map(k => under(s, k * front.x, base, front.r));
    return { height: (a + b) / 2, pitch: Math.asin(clamp((e + f - a - b) / 2 / base, -.6, .6)), roll: Math.atan2(a - b, 2 * fixed.x) };
  });
  return Object.fromEntries(['height', 'pitch', 'roll'].map(k => [k, table(list.map(v => v[k]), d)]));
}

// Rise of the centre of mass per metre rolled: the sine of a steady slope, and
// more where a wheel meets an edge.
function rising(route, lie, thing, load) {
  const [, y, z] = centreOfMass(thing, load), up = y - thing.wheels.fixed.r, ahead = z - thing.wheels.fixed.z;
  const height = s => lie.height(s) + up * Math.cos(lie.pitch(s)) + ahead * Math.sin(lie.pitch(s)), e = .06;
  const { d, list } = tabulate(route.length, .02, s => (height(Math.min(route.length, s + e)) - height(Math.max(0, s - e))) / (Math.min(route.length, s + e) - Math.max(0, s - e)));
  return table(list, d);
}

// Where the body stands behind the thing, and the longest step that keeps the
// toes off its axle.
function standBehind({ thing, load, arms, pusher, shoulder, legLength: L, down, frame }) {
  const { handles, solid } = thing, { elbow, inside } = handles;
  // How far the grips of a frame are below the right height.
  const low = frame ? belowWrist(shoulder, arms) - handles.y : 0;
  // From the handle to the wrist that holds it. A hand that reaches down stands steeper.
  const steep = smooth(low / .04), grip = handles.type === 'bar' ? { back: .85 * arms.palm, up: handles.radius + .017 } : { back: (.72 - .12 * steep) * arms.palm, up: (.57 + .1 * steep) * arms.palm + .012 };
  const spanOf = elbow => Math.sqrt(arms.upper ** 2 + arms.fore ** 2 + 2 * arms.upper * arms.fore * Math.cos(elbow * degree)), aside = Math.abs(handles.x + .04 - arms.half),
    // Walking and leaning lower the shoulders a little.
    upright = shoulder - .036 * L - handles.y - grip.up;
  // The trunk already leans a little when the thing rolls along on the level.
  const light = pushPosture(rollingForce(thing, load, 0, 0, down), handles.y, .35, thing, pusher).lean;
  // Between the wheels it follows the height of the grips.
  const fallen = lean => shouldersAt(arms, 0, 0).y - shouldersAt(arms, lean, 0).y, bowed = lean => arms.trunk * Math.sin(lean + 1.5 * degree);
  const span = spanOf(elbow * (1 - .5 * smooth(low / .06)));
  // The shoulders sway from step to step, and the far arm still reaches.
  const sway = aside + .025 * L, level = (d, long = span) => Math.sqrt(Math.max(.001, long * long - d * d - sway ** 2));
  // Walking brings them a little lower still. Hands above them are another matter.
  const over = frame && upright > 0 ? leanOverGrips(light + frame.lean, low, lean => {
    const flat = level(upright - low, spanOf(elbow)) + bowed(light + frame.lean) - bowed(lean);
    return Math.hypot(upright - fallen(lean), sway, Math.max(.03, flat)) - span - .008 * smooth(low / .06);
  }) : light;
  const lean = Math.min(over, DEEPEST), drop = lean === light ? upright : upright - fallen(lean);
  const missing = over === lean && over > light ? 0 : Math.hypot(drop, aside) - .985 * (arms.upper + arms.fore);
  if (missing > 0) throw RangeError(`Expected handles within reach: at ${handles.y.toFixed(2)} m they are ${Math.ceil(missing * 100)} cm too ${drop > 0 ? 'low' : 'high'} for these arms`);
  const rest = grip.back + bowed(lean);
  // The shoulders move with the arms.
  const ahead = (flat, down) => flat + arms.shift({ x: 0, y: -down, z: flat }).z;
  // Hips to handles with nearly straight arms, for a lean of the trunk and a
  // rise of the ground from the thing to the feet.
  const far = (lean, straight, crouch = 0, rise = 0) => {
    const { y, z } = shouldersAt(arms, lean, crouch), length = arms.upper + arms.fore, down = shoulder - arms.trunk + y - handles.y - grip.up + rise;
    const flat = Math.sqrt(Math.max(.001, (straight * length) ** 2 - down * down - (arms.half - handles.x - .03) ** 2));
    return z + ahead(flat, down) + grip.back;
  };
  let reach = ahead(level(drop), drop) + rest;
  // Toes keep behind everything near the ground. Inside a rollator people walk
  // between the wheels.
  let stop = Infinity;
  for (const [a, b] of solid) if (a[1] < .25 && (!inside || a[0] < .11 && b[0] > -.11)) stop = Math.min(stop, a[2]);
  // The leading foot lands this share of a step ahead of the hips.
  const step = .39, room = d => (stop - (inside ? .07 : 0) - handles.z + d - .185 * L / .82) / step, want = .6 * L;
  // Stretch the arms before shortening the steps.
  const longest = far(lean, .945);
  if (room(reach) < want) reach = Math.min(longest, reach + step * (want - room(reach)));
  // Over a bar too low for them, tall people bend forward rather than walk with it at the belly.
  let bent = lean;
  if (!frame && reach < .42 * L) {
    for (let more = 10 * degree; more > .1 * degree; more /= 2) if (far(bent + more, .945) < .42 * L) bent += more;
    reach = Math.max(reach, Math.min(.42 * L, far(bent, .945)));
  }
  const behind = thing.wheels.fixed.z - handles.z + reach;
  // On a slope the handles tip towards the body or away from it, and the body
  // stands lower or higher than they do.
  const sunk = pitch => clamp(level(drop - reach * Math.tan(pitch)) - level(drop), -.12, .12), back = pitch => behind + (handles.y - thing.wheels.fixed.r) * Math.sin(pitch) + sunk(pitch);
  // What nearly straight arms and an upright trunk can still give when the
  // thing pulls, soft at the end.
  const reserve = pitch => clamp(far(bent - lean - degree, .965, .45, -.036 * L - reach * Math.tan(pitch)) - reach - sunk(pitch), .004, .16);
  const give = (F, pitch = 0) => { if (F > 0) return ARM.fold * F; const most = reserve(pitch); return -most * Math.tanh(-ARM.stretch * F / most); };
  return { reach, grip, maxStep: Math.max(.24, room(reach)), press: 1 / step, behind, back, give, ...(frame || bent > lean) && { stoop: bent - light } };
}

// The body keeps a fixed length behind the axle and so walks a little wider in
// a bend. `along` turns the distance it has walked into that of the thing.
function bodyPath(route, lie, stand, tip, apart) {
  // Round a corner the outer foot swings wide, past the end of a wheel, and
  // the more so in short steps.
  const over = tabulate(route.length, .02, s => tip ? 0 : [-.6, -.4, -.2, 0, .2, .4, .6].reduce((sum, d) => sum + lie.pitch(s + d) / 7, 0)), slope = table(over.list, over.d);
  const curves = tabulate(route.length, .02, s => bendAt(route, s)), sharpest = table(curves.list, curves.d);
  // The body comes round after the thing.
  const round = tabulate(route.length, .02, s => smooth(Math.max(sharpest(s), sharpest(s - .5)) / .4)), bend = table(round.list, round.d);
  const back = s => apart(s) + (.02 + .4 * Math.max(0, .36 - stand.maxStep)) * bend(s) + stand.back(slope(s));
  const at = s => { const p = route.at(s), behind = back(s); return { x: p.x + behind * Math.sin(p.yaw), z: p.z - behind * Math.cos(p.yaw), yaw: p.yaw }; };
  const { d, list } = tabulate(route.length, .02, at), walked = [0];
  for (let i = 1; i < list.length; i++) walked.push(walked[i - 1] + Math.hypot(list[i].x - list[i - 1].x, list[i].z - list[i - 1].z));
  const length = walked.at(-1);
  const along = q => {
    let lo = 0, hi = list.length - 1;
    while (hi - lo > 1) { const mid = lo + hi >> 1; if (walked[mid] <= q) lo = mid; else hi = mid; }
    return (lo + clamp((q - walked[lo]) / Math.max(1e-9, walked[hi] - walked[lo]))) * d;
  };
  // Behind the axle a bend carries the body sideways, while it keeps facing
  // the thing: radians between the two.
  const crab = q => { const s = along(q); return Math.atan(back(s) * route.at(s).curvature); };
  const bends = list.some(p => Math.abs(p.yaw - list[0].yaw) > 1e-6), count = bends ? Math.max(2, Math.round(length / .32)) : 1;
  return { at, along, back, bend, sharpest, crab, slope, length, marks: Array.from({ length: count + 1 }, (_, i) => at(along(length * i / count))) };
}

// Sharpest curvature from here to half a metre on, never quite zero.
const bendAt = (route, s) => Math.max(1e-6, ...[-.1, .05, .2, .35, .5].map(d => Math.abs(route.at(clamp(s + d, 0, route.length)).curvature)));

// Speed along the route: the free pace, less in proportion to the push it
// takes, then what start and stop allow. `calm` scales those two.
function speedProfile({ route, resist, mass, free, own, strong, start, pull, slow }, calm) {
  const push = s => (resist(s) + resist(Math.max(0, s - .35)) + resist(Math.max(0, s - .7))) / 3;
  const { d, list: v } = tabulate(route.length, .05, s => Math.min(free, own * clamp(1 - Math.abs(push(s)) / strong, .3, 1), TURN.rate / bendAt(route, s), slow(s)));
  const last = v.length - 1;
  v[0] = Math.min(v[0], .34 * free);
  for (let i = 1; i <= last; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * d * calm.start * clamp((start - resist(i * d)) / mass, .12, 1.4)));
  v[last] = Math.min(v[last], .3 * free);
  for (let i = last - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * d * calm.stop * clamp((pull + resist(i * d)) / mass, .12, 1.2)));
  return table(v, d, { smooth: false });
}

// Distance of the thing that belongs to the hips at every frame.
function followHips(skeleton, walk, route, path, frames) {
  const hips = [];
  let s = 0;
  for (let i = 0; i < frames; i++) {
    if (i / HZ > walk.duration + 1 / HZ) { hips.push(hips.at(-1)); continue; }
    const { position } = sampleHips(skeleton, walk, i / HZ);
    for (let k = 0; k < 4; k++) {
      const b = path.at(s);
      s += (position.x - b.x) * -Math.sin(b.yaw) + (position.z - b.z) * Math.cos(b.yaw);
    }
    hips.push(s);
  }
  return hips;
}

// The hips lead, the arms between hip and grip build up the push, and the
// wheels answer. Returns position, speed and hand force at every frame.
function rollThing({ walk, hips, resist, rest, mass, breakaway, poised, give }) {
  const frames = hips.length, steady = blur(hips, Math.round(.2 * HZ)), gap = 3 / HZ;
  // The push the person expects: smoothed acceleration, plus the resistance.
  const expect = table(blur(steady.map((x, i) => mass * (steady[Math.max(0, i - 3)] + steady[Math.min(frames - 1, i + 3)] - 2 * x) / gap ** 2), Math.round(.1 * HZ)), 1 / HZ);
  // The hips surge with every step. Elbows and shoulders take up over half.
  const near = table(hips.map((x, i) => .4 * x + .6 * steady[i]), 1 / HZ);
  // A heavy thing holds until the first step is on its way, and a light one goes
  // with the hips. Poised on two wheels it does so at once.
  const first = walk.steps[0], heavy = smooth((.5 * mass + breakaway) / 40), release = poised ? .05 : .3 + heavy * (first.lift + .3 * (first.land - first.lift) - .3), over = walk.duration + .25;
  const position = [], force = [], speed = [], c = 2 * ARM.damping * Math.sqrt(ARM.k * mass), sub = 4, dt = 1 / (HZ * sub);
  let at = 0, v = 0;
  for (let i = 0; i < frames; i++) for (let k = 0; k < sub; k++) {
    const t = i / HZ + k * dt, drag = resist(at), moving = smooth((t - release + .5) / .4) * (1 - smooth((t - over + .3) / .5));
    const plan = expect(t) + drag * moving, x = near(t) - at, dx = (near(t + dt) - near(t)) / dt - v;
    const F = plan + ARM.k * (x - give(plan, at)) + c * dx;
    if (!k) { position.push(at); force.push(F); speed.push(v); }
    if (t < release || v < 1e-3 && (t > over || F < drag + breakaway)) { v = 0; continue; }
    v = Math.max(0, v + dt * (F - drag) / mass);
    at += v * dt;
  }
  // Against wheels that hold the push only builds up: people lean in first. On a
  // slope the hands hold what the wheels do not, before and after.
  const go = Math.ceil(release * HZ), after = force.slice(go, go + Math.round(.5 * HZ)), full = after.reduce((a, b) => a + b, 0) / after.length, begin = rest(0, 0);
  for (let i = 0; i < go; i++) force[i] = begin + (full - begin) * smooth((i / HZ - .15) / (release - .15));
  let end = frames;
  while (end > go && speed[end - 1] < 1e-3) end--;
  for (let i = end; i < frames; i++) force[i] += (rest(position[i], force[i]) - force[i]) * smooth((i - end) / HZ / .3);
  return { position, force, speed, peak: Math.max(...force), pull: -Math.min(...force) };
}

// The person, the thing with its handles set for them, and where they stand.
export function takeHold({ skeleton, thing: given, load, pusher: person, handleHeight, gravity, walker, seed }) {
  const rig = rigFor(skeleton), L = rig.legLength, arms = measureArms(skeleton, rig), shoulder = L + arms.trunk + (rig.left.height + rig.right.height) / 2;
  const down = floorGravity(resolveGravity(gravity).vector);
  const thing = fitHandles(readAid(given, 'handles'), shoulder, arms, handleHeight), pusher = readPusher(L, person, down);
  load ??= thing.payload;
  if (!(load >= 0 && load <= 400)) throw RangeError('Expected a load from 0 to 400 kg');
  const frame = thing.handles.inside ? frameWalk({ walker, pusher, legLength: L, seed, down }) : null;
  return { L, arms, thing, pusher, load, frame, stand: standBehind({ thing, load, arms, pusher, shoulder, legLength: L, down, frame }) };
}

export function planPush({
  skeleton, thing: given, load: carried, route: points, turnRadius, speed, ground: surface, pusher: person, hands = 'both',
  seed = 0, variability = 1, walker, handleHeight, gravity,
  // For a kerb, by distance: pitch that the hands hold, the steepest rise that
  // is pushed (what is steeper is lifted), top speed, and extra arm's length.
  tip, carry = Infinity, slow = () => Infinity, apart = () => 0,
}) {
  if (!['both', 'left', 'right'].includes(hands)) throw RangeError('Expected hands both, left or right');
  const field = resolveGravity(gravity).vector, down = floorGravity(field);
  if (down < 1e-5) throw new RangeError('A rolling push requires gravity into the floor');
  const { L, arms, thing, pusher, load, frame, stand } = takeHold({ skeleton, thing: given, load: carried, pusher: person, handleHeight, gravity, walker, seed });
  const mass = thing.mass + load, route = rollingRoute(points, { turnRadius }), lie = layOnGround(route, thing, readGround(surface));
  const path = bodyPath(route, lie, stand, tip, apart);
  const climb = rising(route, lie, thing, load), weight = mass * down;
  const pullAlong = s => { const { yaw } = route.at(s); return mass * (field.z * Math.cos(yaw) - field.x * Math.sin(yaw)); };
  const grade = s => weight * clamp(climb(s), -carry, carry) - pullAlong(s);
  const resist = s => rollingForce(thing, load, 0, route.at(s).curvature, down) + grade(s);

  // Force that keeps it standing, as near as can be to the wanted one.
  const rest = (s, F) => { const hang = grade(s), grip = weight * thing.wheels.rolling; return clamp(F, hang - grip, hang + grip); };

  const one = hands === 'both' ? 1 : .7, own = naturalSpeed(L, undefined, field), free = speed ?? Math.min(Math.min(own, 1.25) * thing.handles.pace, frame?.speed ?? Infinity);
  const limits = { start: .14 * pusher.weight * pusher.strength * one, pull: .10 * pusher.weight * pusher.strength };
  const walkWith = calm => {
    const pace = speedProfile({ route, resist, mass, free, own, slow, strong: 145 * pusher.strength * one, ...limits }, calm);
    const wanted = s => mass * (pace(s + .1) ** 2 - pace(s - .1) ** 2) / .4 + resist(s);
    const walk = planFootsteps({ skeleton, startPos: path.marks[0], startYaw: path.marks[0].yaw, targetPos: path.marks.at(-1), targetYaw: path.marks.at(-1).yaw,
      waypoints: path.marks.slice(1, -1), speed: free, seed, variability: .7 * variability, ground: surface, walker, gravity,
      armSwing: hands === 'both' ? false : { left: hands !== 'left', right: hands !== 'right' },
      load: q => {
        const s = path.along(q), F = wanted(s), share = Math.abs(F) / pusher.weight, v = pace(s), { press } = pushPosture(F, thing.handles.y, stand.reach, thing, pusher);
        // Steps shorten with the pace, and with the push, which takes the hips ahead.
        const step = .78 * L * Math.sqrt(v / own) * (1 - .5 * Math.min(.3, share)) * (1 - .22 * smooth(-F / (.08 * pusher.weight))) - 1.2 * Math.max(0, press - .03);
        // Hips ahead of the feet make room for the toes, arms that fold take some.
        const room = stand.maxStep + (1.2 * press + path.back(s) - stand.behind - (F > 0 ? .9 : .5) * stand.give(F, path.slope(s)) - .045 * path.bend(s)) * stand.press;
        return { pace: Math.max(s < .25 ? .42 : .2, v / free), maxStep: Math.max(.24, Math.min(room, 1.12 * stand.maxStep, step, TURN.step / path.sharpest(s))),
          both: Math.min(.05, .012 + .22 * share), ahead: press, turn: .45, face: .85 * path.crab(q), ...frame && { stiff: frame.stiff } };
      } });
    const hips = followHips(skeleton, walk, route, path, Math.ceil((walk.duration + 1.6) * HZ) + 1);
    return { walk, hips, ...rollThing({ walk, hips, resist, rest, mass, poised: !!tip, give: (F, s) => stand.give(F, path.slope(s)), breakaway: .4 * weight * thing.wheels.rolling }) };
  };
  // Start and stop more gently until the solved forces are comfortable too.
  const calm = { start: .8, stop: .8 }, steepest = Math.max(...tabulate(route.length, route.length / 40, resist).list);
  let trip = walkWith(calm);
  for (let i = 0; i < 4 && (trip.peak > 1.15 * Math.max(limits.start, steepest) || trip.pull > 1.15 * limits.pull); i++) {
    if (trip.peak > 1.1 * limits.start) calm.start = Math.max(.15, calm.start * clamp(limits.start / trip.peak, .45, .95));
    if (trip.pull > 1.1 * limits.pull) calm.stop = Math.max(.15, calm.stop * clamp(limits.pull / trip.pull, .45, .95));
    trip = walkWith(calm);
  }

  // The trunk answers the effort, not each ripple, and leans in before it.
  const last = trip.force.length - 1, effort = blur(trip.force, Math.round(.2 * HZ));
  const early = effort.map((_, i) => effort[Math.min(last, i + Math.round(.13 * HZ * smooth(i / HZ / .5)))] * (tip ? smooth(i / HZ / .8) : 1));
  // Swinging the thing round takes a couple of forces, one in each hand.
  const spin = mass * (thing.size[0] ** 2 + (.8 * thing.size[2]) ** 2) / 12 + mass * (thing.com[2] - thing.wheels.fixed.z) ** 2;
  const turning = blur(trip.position.map((s, i) => trip.speed[i] * route.at(s).curvature), 4);
  const couple = turning.map((w, i) => (spin * (turning[Math.min(last, i + 1)] - turning[Math.max(0, i - 1)]) * HZ / 2) / (2 * thing.handles.x));
  const read = Object.fromEntries(Object.entries({ position: trip.position, speed: trip.speed, force: trip.force, effort: early, couple }).map(([k, list]) => [k, table(list, 1 / HZ)]));
  return { thing, load, mass, pusher, route, hands, holding: hands === 'both' ? sides : [hands], legLength: L, arms, ...stand,
    walk: trip.walk, duration: trip.walk.duration, trails: trailCasters(route, thing), resist, lift: s => weight * Math.max(0, climb(s) - carry), lie, tip, read };
}
