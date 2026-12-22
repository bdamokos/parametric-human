// A person who walks with a stick, with crutches or with a pickup walker, at any
// time of a plan. Metres, newtons, seconds, radians.
// Method and sources: docs/walking-aids.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { fitAid, readArms, shortOf, standAid, standFrame } from './aid-fit.mjs';
import { planSupports, sampleSupports, frameOf, tipOf } from './aid-steps.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps, sampleHips } from './footstep-pose.mjs';
import { readGround } from './ground.mjs';
import { solveHandChain, solveTwoHandTargets } from './hand-ik.mjs';
import { X, Z, face, poseLeg, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';
import { readPusher } from './push-force.mjs';
import { relaxCollars } from './push.mjs';
import { blur, shouldersAt, tuck } from './push-plan.mjs';
import { rollingRoute, table } from './rolling.mjs';
import { naturalSpeed } from './walker.mjs';

export { fitAid } from './aid-fit.mjs';

const HZ = 60;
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
  pattern ??= aid.support.patterns[0];
  if (!aid.support.patterns.includes(pattern)) throw RangeError('Expected one of the patterns ' + aid.support.patterns.join(', '));
  const weak = { side: 'left', strength: .6, ...weaker };
  if (!sides.includes(weak.side) || !(weak.strength > 0 && weak.strength <= 1)) throw RangeError('Expected weaker { side, strength } with a share from 0 to 1');
  if ((aid.support.hands === 2) !== (pattern === 'step-to')) throw RangeError(pattern === 'step-to' ? 'A step-to gait needs a frame for both hands' : 'A frame for both hands goes with a step-to gait');
  if (bearing !== undefined && !(bearing >= 0 && bearing <= 1)) throw RangeError('Expected a bearing from 0 to 1');
  if (!(pace >= .5 && pace <= 1.6)) throw RangeError('Expected a pace from 0.5 to 1.6');
  hand ??= other(weak.side);
  if (!sides.includes(hand)) throw RangeError('Expected hand left or right');
  const rig = rigFor(skeleton), arms = readArms(skeleton, rig), route = rollingRoute(points, { turnRadius }), ground = surface && readGround(surface), height = (x, z) => ground ? ground.height(x, z) : 0;
  if (ground) for (let s = 0; s < route.length; s += .01) {
    const a = route.at(s), b = route.at(s + .01);
    if (Math.abs(height(a.x, a.z) - height(b.x, b.z)) > .02) throw RangeError(`Expected ground without steps: there is one ${s.toFixed(1)} m along the route, and nobody climbs with ${aid.label.toLowerCase()} yet`);
  }
  const base = { aid, pattern, weaker: weak, arms, route, height, weight: readPusher(rig.legLength, person).weight };
  if (aid.support.hands === 1 && (pattern === 'with-weaker-leg' || pattern === 'two-point')) {
    const holding = pattern === 'two-point' ? sides : [hand], own = naturalSpeed(rig.legLength), help = holding.length === 2 ? .7 : .5;
    const v = (speed ?? own * (holding.length === 2 ? .62 : .72)) * pace, n = Math.max(1, Math.ceil(route.length / .45)), marks = Array.from({ length: n + 1 }, (_, i) => route.at(i * route.length / n));
    // What the arm carries, the weaker leg is spared.
    const relieved = { ...weak, strength: weak.strength + (1 - weak.strength) * help };
    const walk = planFootsteps({ skeleton, startPos: marks[0], startYaw: marks[0].yaw, targetPos: marks.at(-1), targetYaw: marks.at(-1).yaw, waypoints: marks.slice(1, -1), speed: v, seed, variability: .8 * variability, ground: surface,
      walker: { weaker: relieved }, armSwing: { left: !holding.includes('left'), right: !holding.includes('right') } });
    const tips = Object.fromEntries(holding.map(side => [side, tipsAlong(walk, side, aid, arms, height)]));
    const upright = (holding.length === 2 ? 4.5 : 1.5) * degree, lean = stoopAlong(skeleton, { walk, tips, aid, arms, holding }, upright);
    return { ...base, walk, tips, holding, upright, lean, help: help * (1 - weak.strength), duration: walk.duration, legLength: rig.legLength };
  }
  const supports = planSupports({ rig, arms, aid, pattern, weaker: weak, bearing: bearing ?? (aid.support.hands === 1 && pattern === 'three-point' ? .3 : weak.strength), route, pace: pace * (speed ? clamp(speed / .5, .6, 1.5) : 1), height, sloping: !!ground });
  return { ...base, supports, holding: sides, duration: supports.duration, legLength: rig.legLength };
}

// The tip goes with the foot on the other side: it lands with it, a little
// ahead, and leaves the floor with it.
function tipsAlong(walk, side, aid, arms, height) {
  const partner = other(side), k = sign(side), out = arms.half + aid.support.beside.out;
  const beside = (foot, half, ahead) => {
    const c = Math.cos(foot.yaw), n = Math.sin(foot.yaw), x = k * (out + half);
    // Downhill the tip lands closer, within reach of an upright trunk.
    ahead -= 1.4 * Math.max(0, height(foot.position.x, foot.position.z) - height(foot.position.x - .2 * n, foot.position.z + .2 * c)) / .2;
    const p = new Vector3(foot.position.x + x * c - ahead * n, 0, foot.position.z + x * n + ahead * c);
    return p.setY(height(p.x, p.z));
  };
  const half = walk.stanceWidth / 2, list = [], first = walk.steps.find(s => s.side === partner)?.from ?? walk.feet[partner];
  let from = beside(first, half, aid.support.beside.ahead);
  walk.steps.forEach((step, i) => {
    if (step.side !== partner) return;
    const last = !walk.steps.slice(i + 1).some(s => s.side === partner), to = beside(step.to, last ? half : walk.stepWidth / 2, aid.support.beside.ahead * (last ? 1 : .75));
    // Tiny shifts of the foot leave the tip where it is.
    if (to.distanceTo(from) < .05 && !last) return;
    list.push({ from, to, lift: step.lift - .1, land: step.land - .015 });
    from = to;
  });
  return t => {
    let i = list.length - 1;
    while (i > 0 && list[i].lift > t) i--;
    const m = list[i];
    if (!m || t <= m.lift) return { tip: (m ? m.from : from).clone(), planted: true, on: m ? smooth((m.lift - t) / .15) : 1 };
    if (t >= m.land) return { tip: m.to.clone(), planted: true, on: smooth((t - m.land) / .15) * (list[i + 1] ? smooth((list[i + 1].lift - t) / .15) : 1) };
    const u = (t - m.lift) / (m.land - m.lift), far = clamp(m.from.distanceTo(m.to) / .6), tip = m.from.clone().lerp(m.to, u * u * (3 - 2 * u));
    tip.y += (.01 + .035 * far) * Math.sin(Math.PI * u) ** 1.5;
    return { tip, planted: false, on: 0 };
  };
}

// Bend the trunk further by `lean` forwards and `side` towards the left. The
// head stays level.
function bendTrunk(rig, yaw, lean, side = 0) {
  const { spine, neck, head } = rig, across = face(yaw), extra = share => across.clone().multiply(rotation(X, lean * share)).multiply(rotation(Z, -side * share)).multiply(across.clone().invert());
  const before = [...spine, neck, head].map(l => l && turned(l.b).multiply(l.q.clone().invert()));
  spine.forEach((link, i) => setWorld(link, extra((i + 1) / spine.length).multiply(before[i])));
  if (neck && head) { setWorld(neck, extra(.55).multiply(before[3])); setWorld(head, extra(.18).multiply(before[4])); }
}

function poseSupports(rig, body, gaze) {
  const { pelvis, orient, yaw, pelvisYaw, lean, feet } = body, b = rig.pelvis.b;
  b.position.copy(pelvis).applyMatrix4(new Matrix4().copy(b.parent.matrixWorld).invert());
  setWorld(rig.pelvis, orient);
  for (const side of sides) poseLeg(rig[side], feet[side], yaw);
  // The shoulders turn back against the hips.
  const chest = face(yaw - .5 * (pelvisYaw - yaw)).multiply(rotation(X, tuck(lean, 0).chest));
  rig.spine.forEach((link, i) => setWorld(link, orient.clone().slerp(chest, (i + 1) / rig.spine.length)));
  if (rig.neck && rig.head) {
    const ahead = face(gaze).multiply(rotation(X, 9 * degree + .25 * lean));
    setWorld(rig.neck, chest.clone().slerp(ahead, .4));
    setWorld(rig.head, ahead);
  }
  b.updateWorldMatrix(true, true);
}

// How far the trunk goes down so that every hand reaches its aid, along the
// whole walk. A tip that falls behind the body asks for nothing.
function stoopAlong(skeleton, { walk, tips, aid, arms, holding }, base) {
  const n = Math.ceil(walk.duration * HZ) + 1, usual = { y: 0, z: 0 };
  const list = Array.from({ length: n }, (_, i) => {
    const t = i / HZ, { position, yaw } = sampleHips(skeleton, walk, t, true), turn = face(yaw), on = new Vector3(0, 0, 1).applyQuaternion(turn), marks = holding.map(side => tips[side](t).tip);
    const spare = marks.map(tip => .12 * (1 - smooth(tip.clone().sub(position).dot(on) / .15)));
    const short = lean => {
      Object.assign(usual, shouldersAt(arms, lean, 0));
      return Math.max(...holding.map((side, j) => shortOf(aid, side, arms, new Vector3(sign(side) * arms.half, usual.y, usual.z).applyQuaternion(turn).add(position), marks[j], yaw) - spare[j]));
    };
    if (short(base) <= 0) return base;
    let low = base, high = 22 * degree;
    if (short(high) < 0) for (let k = 0; k < 14; k++) { const mid = (low + high) / 2; if (short(mid) > 0) low = mid; else high = mid; }
    return high;
  });
  return table(blur(list, 10), 1 / HZ);
}

export function evaluateAided(human, plan, t) {
  if (!Number.isFinite(t)) throw TypeError('Expected time in seconds');
  const { skeleton } = human, { aid, arms, holding, walk, supports, weight } = plan, rig = rigFor(skeleton), time = clamp(t, 0, plan.duration);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  let body, marks, frame, lean, force;
  if (walk) {
    body = evaluateLocomotionPose(skeleton, walk, time);
    marks = Object.fromEntries(holding.map(side => [side, plan.tips[side](time)]));
    relaxCollars(skeleton);
    lean = plan.lean(time);
    // With one short stick the trunk goes over to its side as well.
    bendTrunk(rig, body.yaw, lean, holding.length === 1 ? .3 * sign(holding[0]) * (lean - plan.upright) : 0);
    // A stick takes most in the middle of the step that it helps with.
    force = Object.fromEntries(holding.map(side => {
      const { on } = marks[side], { swing } = body.feet[side], alone = .35 + .65 * (swing === null ? 0 : smooth(Math.min(swing, 1 - swing) / .15));
      return [side, weight * on * alone * clamp(.42 * plan.help + (holding.length === 2 ? .10 : .02), 0, .35)];
    }));
  } else {
    body = sampleSupports(supports, rig, time);
    ({ lean } = body);
    poseSupports(rig, body, supports.route.at(body.s + .55).yaw);
    relaxCollars(skeleton);
    if (supports.frame) frame = frameOf(supports, time);
    else marks = Object.fromEntries(sides.map(side => [side, tipOf(supports, side, time)]));
    force = Object.fromEntries(sides.map(side => [side, weight * (supports.share[supports.frame ? 'frame' : side + 'Tip'](time)) / (supports.frame ? 2 : 1)]));
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  const yaw = body.yaw, aids = {}, targets = {}, shoulders = Object.fromEntries(holding.map(side => [side, at(rig[side].arm.b)]));
  // Shoulders come up under the weight on the hands, and for a handle that is
  // too high.
  const lift = side => (4 * clamp(force[side] / (.45 * weight)) + clamp(.45 * (aid.support.bend - 34), 0, 14)) * degree;
  for (const side of holding) shoulders[side].y += arms.collar * Math.sin(lift(side));
  const aim = (side, { wrist, dir, normal }) => {
    const back = new Vector3((aid.support.cuff ? .3 : aid.support.pad ? .55 : .32) * sign(side), -.45, -.5).applyQuaternion(face(yaw));
    targets[side] = { position: wrist, fingerDir: dir, palmNormal: normal, grasp: { type: 'cylinder', radius: aid.support.grip.radius }, elbowPole: shoulders[side].clone().add(back), shrug: lift(side) };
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
  return { ...body, time: t, lean, hands, aids, force };
}

