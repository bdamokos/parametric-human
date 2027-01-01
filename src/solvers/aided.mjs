// A person who walks with a stick, with crutches or with a pickup walker, at any
// time of a plan. Metres, newtons, seconds, radians.
// Method and sources: docs/walking-aids.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { fitAid, readArms, shortOf, standAid, standFrame } from './aid-fit.mjs';
import { hipsOf, onTread, outOf, settleTip, shoeOf } from './aid-room.mjs';
import { COUNTER, planSupports, sampleSupports, sideways, frameOf, tipOf } from './aid-steps.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { readGround } from './ground.mjs';
import { solveHandChain, solveTwoHandTargets } from './hand-ik.mjs';
import { X, Z, face, poseLeg, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';
import { readPusher } from './push-force.mjs';
import { restShoulders } from './push.mjs';
import { above, blur, shouldersAt, tuck } from './push-plan.mjs';
import { rollingRoute, table } from './rolling.mjs';
import { naturalSpeed } from './walker.mjs';

export { fitAid } from './aid-fit.mjs';

const HZ = 30;
const sign = side => side === 'left' ? 1 : -1;
const other = side => side === 'left' ? 'right' : 'left';
const at = b => b.getWorldPosition(new Vector3());
const turned = b => b.getWorldQuaternion(new Quaternion());

// `aid` is a name or the result of `fitAid`. `weaker` is the leg that the aid
// spares: { side, strength }, strength as a share of the other leg. `bearing` is
// the share of a normal load that it may take in a three-point gait: 0 keeps it
// off the floor.
export function planAided({ human, aid: given = 'stick', pattern, weaker = {}, bearing, hand, route: points, turnRadius = .7, ground: surface, speed, pace = 1, person, seed = 0, variability = 1 }) {
  const { skeleton } = human, aid = typeof given === 'string' || !given.support?.length ? fitAid(human, given) : given;
  const asked = pattern;
  pattern ??= aid.support.patterns[0];
  if (!aid.support.patterns.includes(pattern)) throw RangeError('Expected one of the patterns ' + aid.support.patterns.join(', '));
  const weak = { side: 'left', strength: .6, ...weaker };
  if (!sides.includes(weak.side) || !(weak.strength > 0 && weak.strength <= 1)) throw RangeError('Expected weaker { side, strength } with a share from 0 to 1');
  if ((aid.support.hands === 2) !== (pattern === 'step-to')) throw RangeError(pattern === 'step-to' ? 'A step-to gait needs a frame for both hands' : 'A frame for both hands goes with a step-to gait');
  if (bearing !== undefined && !(bearing >= 0 && bearing <= 1)) throw RangeError('Expected a bearing from 0 to 1');
  if (!(pace >= .5 && pace <= 1.6)) throw RangeError('Expected a pace from 0.5 to 1.6');
  const single = hand;
  hand ??= other(weak.side);
  if (!sides.includes(hand)) throw RangeError('Expected hand left or right');
  const rig = rigFor(skeleton), arms = readArms(skeleton, rig), route = rollingRoute(points, { turnRadius }), ground = surface && readGround(surface), height = (x, z) => ground ? ground.height(x, z) : 0;
  let stepped = false;
  if (ground) for (let s = 0; s < route.length; s += .01) {
    const a = route.at(s), b = route.at(s + .01);
    if (Math.abs(height(a.x, a.z) - height(b.x, b.z)) <= .02) continue;
    if (aid.support.hands === 2) throw RangeError(`Expected ground without steps: there is one ${s.toFixed(1)} m along the route, and ${aid.label.toLowerCase()} does not go up or down steps. Take them with a stick or crutches`);
    stepped = true;
  }
  const crutches = stepped && pattern !== 'with-weaker-leg';
  if (crutches) {
    if (asked && asked !== 'three-point') throw RangeError(`Expected the pattern three-point on steps, with bearing: 0 for a leg that stays off the floor, and not ${asked}`);
    pattern = 'three-point';
  }
  const base = { aid, pattern, weaker: weak, arms, route, height, weight: readPusher(rig.legLength, person).weight };
  if (crutches) return { ...climb({ skeleton, rig, route, ground: surface, weak, bearing: bearing ?? .3, holding: single ? [single] : sides, speed, pace, seed, variability, aid, arms, height, weight: base.weight }), ...base };
  if (aid.support.hands === 1 && (pattern === 'with-weaker-leg' || pattern === 'two-point')) {
    const holding = pattern === 'two-point' ? sides : [hand], own = naturalSpeed(rig.legLength), help = holding.length === 2 ? .7 : .5, most = clamp(.42 * help * (1 - weak.strength) + (holding.length === 2 ? .10 : .02), 0, .35);
    const v = (speed ?? own * (holding.length === 2 ? .62 : .72)) * pace, n = Math.max(1, Math.ceil(route.length / .45)), marks = Array.from({ length: n + 1 }, (_, i) => route.at(i * route.length / n));
    // What the arm carries, the weaker leg is spared.
    const relieved = { ...weak, strength: weak.strength + (1 - weak.strength) * help };
    const walk = planFootsteps({ skeleton, startPos: marks[0], startYaw: marks[0].yaw, targetPos: marks.at(-1), targetYaw: marks.at(-1).yaw, waypoints: marks.slice(1, -1), speed: v, seed, variability: .8 * variability, ground: surface,
      walker: { weaker: relieved }, ...stepped && { stairs: 'step-to' }, armSwing: { left: !holding.includes('left'), right: !holding.includes('right') } });
    // Between two crutches the trunk hardly turns.
    if (holding.length === 2) for (const knot of walk.knots) knot.gait = { ...knot.gait, pelvis: .42 * knot.gait.pelvis, thorax: .36 * knot.gait.thorax };
    return { ...holdAlong({ skeleton, aid, walk, holding, most, height, stepped, arms, weight: base.weight }), ...base };
  }
  const supports = planSupports({ rig, arms, aid, pattern, weaker: weak, weight: base.weight, bearing: bearing ?? (aid.support.hands === 1 && pattern === 'three-point' ? .3 : weak.strength), route, pace: pace * (speed ? clamp(speed / .5, .6, 1.5) : 1), height, sloping: !!ground });
  return { ...base, supports, holding: sides, duration: supports.duration, legLength: rig.legLength };
}

// Up and down steps with crutches. Both feet, or the one that bears, come on to
// every step, and the crutches go with the weaker leg: after the stronger one
// going up, and first going down. `holding` one side leaves the other hand for a
// rail.
function climb({ skeleton, rig, route, ground, weak, bearing, holding, speed, pace, seed, variability, aid, arms, height, weight }) {
  const n = Math.max(1, Math.ceil(route.length / .45)), marks = Array.from({ length: n + 1 }, (_, i) => route.at(i * route.length / n));
  const walk = planFootsteps({ skeleton, startPos: marks[0], startYaw: marks[0].yaw, targetPos: marks.at(-1), targetYaw: marks.at(-1).yaw, waypoints: marks.slice(1, -1), speed: (speed ?? .5 * naturalSpeed(rig.legLength)) * pace, seed, variability: .8 * variability, ground,
    walker: { weaker: { side: weak.side, strength: .75 } }, stairs: 'step-to', armSwing: false });
  for (const knot of walk.knots) knot.gait = { ...knot.gait, pelvis: .42 * knot.gait.pelvis, thorax: .36 * knot.gait.thorax };
  return { ...holdAlong({ skeleton, aid, walk, holding, partner: weak.side, knees: .08, most: (1 - bearing) / 2, height, stepped: true, held: bearing === 0, arms, weight }), bearing };
}

// A leg that stays off the floor hangs behind the body, and on the way down a
// stair it is held out in front: 1. It folds up as far as the steps under it need.
function hangAlong({ rig, walk, side, trace, dip, height }) {
  const leg = rig[side], long = rig.legLength / .85, front = blur(blur(trace.map((_, i) => {
    const near = walk.steps.filter(({ lift, land }) => lift < i / HZ + 1.2 && land > i / HZ - .9);
    return near.some(({ from, to }) => to.rest.height < from.rest.height - .02) ? 1 : 0;
  }), 9), 9);
  const fold = trace.map(({ hung, yaw }, i) => {
    const s = Math.sin(yaw), c = Math.cos(yaw);
    // Heel, ball and tip of the shoe.
    const free = fold => { const { x, y, z, pitch } = hangs(leg, side, front[i], fold); return [[-.07, .1], [.13, .1], [.23, .1]].every(([on, under]) => {
      const ahead = z + long * (on * Math.cos(pitch) + under * Math.sin(pitch)), low = hung.y - dip(i / HZ) + y + long * (on * Math.sin(pitch) - under * Math.cos(pitch)), px = hung.x + x * c + ahead * s, pz = hung.z - x * s + ahead * c;
      return low - .035 > Math.max(height(px, pz), height(px + .03 * s, pz + .03 * c), height(px - .03 * s, pz - .03 * c));
    }); };
    let f = 0; while (f < 1 && !free(f)) f += .05;
    return f;
  });
  return [table(front, 1 / HZ), table(above(fold, 5), 1 / HZ)];
}
// From the hip to the ankle.
function hangs(leg, side, front, fold) {
  const thigh = (20 + 36 * front + 28 * fold) * degree, shin = (-52 + 57 * front - (38 - 30 * front) * fold) * degree;
  return { x: sign(side) * .012, y: -leg.a * Math.cos(thigh) - leg.b * Math.cos(shin), z: leg.a * Math.sin(thigh) + leg.b * Math.sin(shin), pitch: Math.min(0, shin) * .7 * (1 - front) };
}

function hangLeg(rig, side, { yaw }, [front, fold]) {
  const leg = rig[side], hip = at(leg.hip.b), { x, y, z, pitch } = hangs(leg, side, front, fold), ankle = new Vector3(x, y, z).applyQuaternion(face(yaw)).add(hip);
  const foot = { side, yaw: yaw - sign(side) * 5 * degree, pitch, toeBend: 0, ankle, hip, planted: false, swing: null, held: true };
  poseLeg(leg, foot, yaw);
  return foot;
}

// What the hands, the trunk and the tips do along a walk that is planned
// already. `most` is the share of the weight that the hands take. `from` is where
// the tips stand before the first step, { left, right }.
export function holdAlong({ skeleton, aid, walk, holding, partner, knees = .03, most = .1, height = () => 0, stepped = false, held = false, from = {}, arms = readArms(skeleton), weight = readPusher(rigFor(skeleton).legLength).weight }) {
  const rig = rigFor(skeleton), upright = (holding.length === 2 ? 4.5 : 1.5) * degree, trace = follow(skeleton, rig, aid, arms, walk, holding, upright, most * weight, held && partner);
  const tips = Object.fromEntries(holding.map(side => [side, tipsAlong({ walk, side, partner: partner ?? other(side), aid, arms, height, stepped, trace, knees, sole: !!partner, start: from[side] })])), { lean, bow, dip } = stoopAlong({ trace, tips, aid, arms, holding, upright, knees });
  return { aid, arms, walk, tips, holding, upright, lean, bow, dip, most, ...held && { hang: hangAlong({ rig, walk, side: partner, trace, dip, height }) }, duration: walk.duration, legLength: rig.legLength, weight };
}

// Where shoulders and shoes are along the walk, HZ times a second. The figure
// takes each pose for a moment and gets its own back.
function follow(skeleton, rig, aid, arms, walk, holding, lean, load, held) {
  const before = skeleton.bones.map(b => [b.position.clone(), b.quaternion.clone()]), still = { ...walk, armSwing: false }, force = new Vector3(0, load, 0);
  const list = Array.from({ length: Math.max(1, Math.ceil(walk.duration * HZ)) + 1 }, (_, i) => {
    const { yaw, feet, pelvis } = evaluateLocomotionPose(skeleton, still, i / HZ);
    restShoulders(skeleton, Object.fromEntries(holding.map(side => [side, { force }])));
    bendTrunk(rig, yaw, lean);
    rig.pelvis.b.updateWorldMatrix(true, true);
    const shoulders = Object.fromEntries(holding.map(side => [side, at(rig[side].arm.b)]));
    return { yaw, hung: held && feet[held].hip.clone(), shoulders, shoes: Object.fromEntries(sides.map(side => [side, [hipsOf(arms, aid, pelvis, yaw), shoeOf(rig, side, aid, feet[side])]])) };
  });
  skeleton.bones.forEach((b, i) => { b.position.copy(before[i][0]); b.quaternion.copy(before[i][1]); });
  rig.pelvis.b.updateWorldMatrix(true, true);
  return list;
}

// What a lean of the trunk beyond `from` adds to the place of the shoulders.
function leaning(arms, from) {
  const a = shouldersAt(arms, from, 0);
  return (shoulder, lean, yaw, side, bow = 0) => { const b = shouldersAt(arms, lean, 0); return new Vector3(bow * arms.trunk, b.y - a.y - sign(side) * bow * arms.half, b.z - a.z).applyQuaternion(face(yaw)).add(shoulder); };
}

// The tip goes with the foot on the other side: it lands with it, a little
// ahead, and leaves the floor with it. It stands where the arm reaches it all
// that time, and beside the own shoes. Where nothing else carries, `sole`, it
// waits for the foot in the air.
function tipsAlong({ walk, side, partner, aid, arms, height, stepped, trace, start, knees, sole }) {
  const k = sign(side), out = arms.half + aid.support.beside.out, same = partner === side ? -1 : 1;
  const beside = (foot, half, ahead) => {
    const c = Math.cos(foot.yaw), n = Math.sin(foot.yaw), x = k * (out + same * half);
    // Downhill the tip lands closer, within reach of an upright trunk.
    if (!stepped) ahead -= 1.4 * Math.max(0, height(foot.position.x, foot.position.z) - height(foot.position.x - .2 * n, foot.position.z + .2 * c)) / .2;
    return { x: foot.position.x + x * c - ahead * n, z: foot.position.z + x * n + ahead * c };
  };
  const half = walk.stanceWidth / 2, list = [], first = walk.steps.find(s => s.side === partner)?.from ?? walk.feet[partner];
  let from = beside(first, half, aid.support.beside.ahead);
  walk.steps.forEach((step, i) => {
    if (step.side !== partner) return;
    const last = !walk.steps.slice(i + 1).some(s => s.side === partner), to = beside(step.to, last ? half : walk.stepWidth / 2, aid.support.beside.ahead * (last ? 1 : .75));
    // Tiny shifts of the foot leave the tip where it is.
    if (Math.hypot(to.x - from.x, to.z - from.z) < .05 && !last) return;
    // Down a stair the stick goes first.
    const down = step.to.rest && step.to.rest.height < step.from.rest.height - .02 ? .12 : 0;
    list.push({ from, to, foot: step.to, lift: step.lift - .1 - down, land: step.land - .015 - down });
    from = to;
  });
  const moment = t => trace[clamp(Math.round(t * HZ), 0, trace.length - 1)], give = new Vector3(0, knees / 2, 0), short = (shoulder, tip) => shortOf(aid, side, arms, shoulder.at, tip, shoulder.yaw);
  // At 1 m/s a body moves on by 3 cm from one entry to the next.
  const between = t => { const i = Math.min(Math.floor(t * HZ), trace.length - 2), a = trace[i], b = trace[i + 1]; return { yaw: a.yaw, shoulders: { [side]: a.shoulders[side].clone().lerp(b.shoulders[side], clamp(t * HZ - i)) } }; };
  const settle = (usual, begin, end, foot) => {
    const during = trace.slice(Math.ceil(begin * HZ), Math.floor(end * HZ) + 1);
    // The hips may sink a little into the knees.
    const reach = [between(begin), ...during, between(end)].map(({ shoulders, yaw }) => ({ at: shoulders[side].clone().sub(give), yaw })), { x, z } = settleTip(usual, k, { reach, shoes: during.flatMap(m => m.shoes[side]), height, short });
    return foot?.rest && stepped ? onTread({ x, z }, foot, height) : new Vector3(x, height(x, z), z);
  };
  const stands = [list[0]?.from, ...list.map(m => m.to)].map((usual, i) => {
    if (!i && start) return start.clone();
    const begin = list[i - 1]?.land ?? 0, next = list[i], foot = i ? list[i - 1].foot : first, tip = settle(usual ?? from, begin, next?.lift ?? walk.duration, foot);
    if (!next) return tip;
    // In a tight corner it leaves the floor before the arm gets too short.
    const last = next.lift, far = t => { const { shoulders, yaw } = moment(t); return short({ at: shoulders[side].clone().sub(give), yaw }, tip) > .004; };
    const soonest = Math.max(last - (i ? .3 : .5), ...sole ? walk.steps.filter(s => s.side !== partner && s.lift < last).map(s => s.land + .15) : []);
    while (next.lift - 1 / HZ > soonest && far(next.lift)) next.lift -= 1 / HZ;
    return next.lift < last ? settle(usual, begin, next.lift, foot) : tip;
  });
  const swing = (m, u) => {
    const rise = m.to.y - m.from.y, p = m.from.clone(), on = stepped && Math.abs(rise) > .02;
    // Up a step it rises first and travels after, and down one it goes over the edge first.
    p.lerp(m.to, on ? smooth(rise > 0 ? (u - .25) / .75 : u / .75) : u * u * (3 - 2 * u)).addScaledVector(m.aside, Math.sin(Math.PI * u) ** 2);
    if (on) p.y = m.from.y + rise * smooth(rise > 0 ? u / .45 : (u - .55) / .45);
    return p;
  };
  list.forEach((m, i) => {
    Object.assign(m, { from: stands[i], to: stands[i + 1], aside: new Vector3() });
    // Round the own foot, which stands in between.
    let round = 0;
    for (let u = .1; u < .95; u += .1) { const p = swing(m, u); for (const shoe of moment(m.lift + u * (m.land - m.lift)).shoes[side]) round = Math.max(round, outOf(shoe, k, p.x, p.z).by / Math.sin(Math.PI * u) ** 2); }
    const { yaw } = moment((m.lift + m.land) / 2);
    m.aside.set(k * Math.cos(yaw), 0, k * Math.sin(yaw)).multiplyScalar(Math.min(round, .22));
  });
  return t => {
    let i = list.length - 1;
    while (i > 0 && list[i].lift > t) i--;
    const m = list[i];
    if (!m || t <= m.lift) return { tip: stands[Math.max(i, 0)].clone(), planted: true, on: m ? smooth((m.lift - t) / .15) : 1 };
    if (t >= m.land) return { tip: m.to.clone(), planted: true, on: smooth((t - m.land) / .15) * (list[i + 1] ? smooth((list[i + 1].lift - t) / .15) : 1) };
    const u = (t - m.lift) / (m.land - m.lift), far = clamp(m.from.distanceTo(m.to) / .6), tip = swing(m, u);
    // On a cross slope the floor between two places is not on the line.
    tip.y = (stepped ? tip.y : Math.max(tip.y, height(tip.x, tip.z))) + (.01 + .035 * far) * Math.sin(Math.PI * u) ** 1.5;
    return { tip, planted: false, on: 0 };
  };
}

// Lower the hips over feet that stay where they are.
function sink(rig, { pelvis, feet, yaw }, by) {
  const { b } = rig.pelvis;
  pelvis.y -= by;
  b.position.copy(pelvis).applyMatrix4(new Matrix4().copy(b.parent.matrixWorld).invert());
  b.updateWorldMatrix(true, true);
  for (const side of sides) { feet[side].hip.y -= by; poseLeg(rig[side], feet[side], yaw); }
}

// Bend the trunk further by `lean` forwards and `side` towards the left. The
// head stays level.
export function bendTrunk(rig, yaw, lean, side = 0) {
  const { spine, neck, head } = rig, across = face(yaw), extra = share => across.clone().multiply(rotation(X, lean * share)).multiply(rotation(Z, -side * share)).multiply(across.clone().invert());
  const before = [...spine, neck, head].map(l => l && turned(l.b).multiply(l.q.clone().invert()));
  spine.forEach((link, i) => setWorld(link, extra((i + 1) / spine.length).multiply(before[i])));
  if (neck && head) { setWorld(neck, extra(.55).multiply(before[3])); setWorld(head, extra(.18).multiply(before[4])); }
}

function poseSupports(rig, body, gaze) {
  const { pelvis, orient, yaw, pelvisYaw, lean, bow, feet } = body, b = rig.pelvis.b;
  b.position.copy(pelvis).applyMatrix4(new Matrix4().copy(b.parent.matrixWorld).invert());
  setWorld(rig.pelvis, orient);
  for (const side of sides) poseLeg(rig[side], feet[side], yaw);
  // The shoulders turn back against the hips.
  const chest = face(yaw - COUNTER * (pelvisYaw - yaw)).multiply(rotation(Z, -bow)).multiply(rotation(X, tuck(lean, 0).chest));
  rig.spine.forEach((link, i) => setWorld(link, orient.clone().slerp(chest, (i + 1) / rig.spine.length)));
  if (rig.neck && rig.head) {
    const ahead = face(gaze).multiply(rotation(X, 9 * degree + .25 * lean));
    setWorld(rig.neck, chest.clone().slerp(ahead, .4));
    setWorld(rig.head, ahead);
  }
  b.updateWorldMatrix(true, true);
}

// How far the trunk bows to the side of the hand that lacks more, how far the
// hips sink into the knees, and how far the trunk goes down after that, so that
// every hand reaches its aid along the whole walk. An aid in the air behind the
// body asks for nothing.
function stoopAlong({ trace, tips, aid, arms, holding, upright, knees }) {
  const bend = leaning(arms, upright), marks = trace.map((_, i) => Object.fromEntries(holding.map(side => [side, tips[side](i / HZ)])));
  const short = ({ shoulders, yaw }, i, side, lean, bow) => shortOf(aid, side, arms, bend(shoulders[side], lean, yaw, side, bow), marks[i][side].tip, yaw) + .001 - (marks[i][side].planted ? 0 : .12);
  const bow = blur(trace.map((m, i) => { const [left, right] = sides.map(side => holding.includes(side) ? Math.max(0, short(m, i, side, upright, 0)) : 0); return sideways(left - right, arms); }), 4);
  const dip = above(trace.map((m, i) => clamp(Math.max(...holding.map(side => short(m, i, side, upright, bow[i]))), 0, knees)), 4);
  const more = trace.map((m, i) => {
    const lacks = lean => Math.max(...holding.map(side => short(m, i, side, lean, bow[i]))) - dip[i];
    let low = upright, high = 22 * degree;
    // It does not help to reach a tip behind the body.
    if (lacks(low) < .001 || lacks(high) >= lacks(low)) return 0;
    if (lacks(high) < 0) for (let k = 0; k < 14; k++) { const mid = (low + high) / 2; if (lacks(mid) > 0) low = mid; else high = mid; }
    return high - upright;
  });
  return { bow: table(bow, 1 / HZ), dip: table(dip, 1 / HZ), lean: table(above(more, 3).map(v => upright + v), 1 / HZ) };
}

// The feet share what the hands leave them, by how long each has been down or
// still will be.
const downFor = (steps, side, t, ramp) => steps.reduce((on, step) => step.side !== side ? on : Math.min(on, t < step.lift ? smooth((step.lift - t) / ramp) : smooth((t - step.land) / ramp)), 1);
function loadFeet(steps, t, weight) {
  const [left, right] = sides.map(side => downFor(steps, side, t, .12) + 1e-4);
  return { left: weight * left / (left + right), right: weight * right / (left + right) };
}

// With crutches on stairs: while the stronger leg is in the air, the weaker one
// takes its `bearing` and the hands the rest. Without a second crutch half of
// that is for the hand on the rail.
function loadClimb({ walk, weaker, bearing, holding, most, weight }, marks, t) {
  const up = 1 - downFor(walk.steps, other(weaker.side), t, .25), hand = weight * most * (.2 + .8 * up);
  const force = Object.fromEntries(holding.map(side => [side, hand * marks[side].on])), weak = weight * bearing * (.5 + .5 * up) * downFor(walk.steps, weaker.side, t, .12);
  const rail = holding.length === 1 ? hand : undefined, taken = Object.values(force).reduce((a, b) => a + b, weak + (rail ?? 0));
  return { force, rail, load: { [weaker.side]: weak, [other(weaker.side)]: Math.max(0, weight - taken) } };
}

export function evaluateAided(human, plan, t) {
  if (!Number.isFinite(t)) throw TypeError('Expected time in seconds');
  const { skeleton } = human, { aid, arms, holding, walk, supports, weight } = plan, rig = rigFor(skeleton), time = clamp(t, 0, plan.duration);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  let body, marks, frame, lean, force, load, rail;
  if (walk) {
    body = evaluateLocomotionPose(skeleton, walk, time);
    marks = Object.fromEntries(holding.map(side => [side, plan.tips[side](time)]));
    sink(rig, body, plan.dip(time));
    if (plan.hang) body.feet[plan.weaker.side] = hangLeg(rig, plan.weaker.side, body, plan.hang.map(f => f(time)));
    lean = plan.lean(time);
    bendTrunk(rig, body.yaw, lean, plan.bow(time));
    // A stick takes most in the middle of the step that it helps with.
    force = Object.fromEntries(holding.map(side => {
      const { on } = marks[side], { swing } = body.feet[side], alone = .35 + .65 * (swing === null ? 0 : smooth(Math.min(swing, 1 - swing) / .15));
      return [side, weight * on * alone * plan.most];
    }));
    load = loadFeet(walk.steps, time, weight - Object.values(force).reduce((a, b) => a + b));
    if (plan.bearing !== undefined) ({ force, load, rail } = loadClimb(plan, marks, time));
  } else {
    body = sampleSupports(supports, rig, time);
    ({ lean } = body);
    poseSupports(rig, body, supports.route.at(body.s + .55).yaw);
    if (supports.frame) frame = frameOf(supports, time);
    else marks = Object.fromEntries(sides.map(side => [side, tipOf(supports, side, time)]));
    force = Object.fromEntries(sides.map(side => [side, weight * (supports.share[supports.frame ? 'frame' : side + 'Tip'](time)) / (supports.frame ? 2 : 1)]));
    load = Object.fromEntries(sides.map(side => [side, weight * supports.share[side + 'Foot'](time)]));
  }
  return { ...body, time: t, lean, ...holdAids(skeleton, rig, plan, body.yaw, force, { frame, marks }), force, load, ...rail !== undefined && { rail } };
}

// Somebody who stands after such a walk, as posed: the aid stays where it is,
// and the hand on it.
export function standAided(human, plan, yaw) {
  const { skeleton } = human, { holding, weight, most, duration } = plan, rig = rigFor(skeleton), marks = Object.fromEntries(holding.map(side => [side, plan.tips[side](duration)]));
  bendTrunk(rig, yaw, plan.lean(duration), plan.bow(duration));
  return holdAids(skeleton, rig, plan, yaw, Object.fromEntries(holding.map(side => [side, weight * .35 * most])), { marks });
}

// Both hands, or one, on aids that stand at `marks` or on a `frame`.
function holdAids(skeleton, rig, { aid, arms, holding, weight }, yaw, force, { frame, marks }) {
  rig.pelvis.b.updateWorldMatrix(true, true);
  // Shoulders come up under the weight on the hands, and for a handle that is
  // too high.
  const shoulder = { lift: clamp(.45 * (aid.support.bend - 34), 0, 14) }, push = Object.fromEntries(holding.map(side => [side, new Vector3(0, force[side], 0)]));
  restShoulders(skeleton, Object.fromEntries(holding.map(side => [side, { ...shoulder, force: push[side] }])));
  const aids = {}, targets = {}, shoulders = Object.fromEntries(holding.map(side => [side, at(rig[side].arm.b)]));
  const aim = (side, { wrist, dir, normal, elbow }) => {
    // A cuff says where the elbow is.
    const back = new Vector3((aid.support.pad ? .55 : .32) * sign(side), -.45, -.5).applyQuaternion(face(yaw));
    targets[side] = { position: wrist, fingerDir: dir, palmNormal: normal, grasp: { type: 'cylinder', radius: aid.support.grip.radius }, elbowPole: elbow ?? shoulders[side].clone().add(back), shoulder, force: push[side] };
  };
  if (frame) {
    aids.frame = { position: frame.position, quaternion: frame.quaternion, planted: frame.planted, gap: 0 };
    const hands = standFrame(aid, arms, { ...frame, shoulders });
    for (const side of sides) aim(side, hands[side]);
  } else for (const side of holding) {
    const { tip, planted } = marks[side], stood = standAid(aid, side, arms, { shoulder: shoulders[side], tip, yaw });
    aids[side] = { position: stood.position, quaternion: stood.quaternion, planted, gap: planted ? stood.gap : 0 };
    aim(side, stood);
  }
  const options = { spine: false, forearmRadius: .062 * (arms.upper + arms.fore) };
  const hands = holding.length === 2 ? solveTwoHandTargets(skeleton, targets.left, targets.right, options) : { [holding[0]]: solveHandChain(skeleton, holding[0], targets[holding[0]], options) };
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { hands, aids };
}
