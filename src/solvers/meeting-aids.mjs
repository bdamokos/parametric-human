// People of a plan who ride in a chair, push a pram or sit in what somebody
// else pushes. They keep to the same tracks as everybody else.
import { Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { fitAid } from './aid-fit.mjs';
import { bendTrunk, holdAlong } from './aided.mjs';
import { clamp, degree } from './footstep-plan.mjs';
import { solveTwoHandTargets } from './hand-ik.mjs';
import { rigFor } from './locomotion-rig.mjs';
import { pushedThing, riderOutline, withThings } from './outline.mjs';
import { leanOver, READY, rimReach, rimTargets } from './propel.mjs';
import { handleTargets, relaxCollars } from './push.mjs';
import { measureArms, takeHold } from './push-plan.mjs';
import { carryRider, evaluateRide, fitRider, planRide } from './ride.mjs';
import { planStrokes } from './rim-strokes.mjs';
import { table } from './rolling.mjs';
import { thingAt } from './track-wheels.mjs';
import { naturalSpeed } from './walker.mjs';

const HZ = 30;
// Lean of the trunk behind a light thing, and how much closer than a steady push
// asks for they walk, so that the arms keep a bend at every sway.
const LEAN = 5.5 * degree, GIVE = .04;

/**
 * What a person takes on by pushing `aid`: a wider outline, both hands on the
 * handles, and steps that stay behind the wheels. `rider` puts somebody in it.
 */
export function pushing(human, outline, aid, { rider = false, load } = {}) {
  const { thing, stand } = takeHold({ skeleton: human.skeleton, thing: aid, load: load ?? (rider ? 70 : undefined) }), ahead = stand.reach - GIVE - thing.handles.z;
  return { aid: thing, ahead, maxStep: stand.maxStep, outline: withThings(outline, pushedThing(thing, ahead, { rider })), speed: 1.2 * thing.handles.pace };
}

/**
 * What a person takes on by walking with a stick in one `hand`: room beside
 * them, and a slower walk that spares the `weaker` leg on the other side.
 */
export function leaning(human, outline, aid, { hand = 'right', strength = .7 } = {}) {
  const fitted = fitAid(human, aid), { support } = fitted, k = hand === 'left' ? 1 : -1, x = k * (outline.arm.x + support.beside.out + .02), help = .5;
  const weaker = { side: hand === 'left' ? 'right' : 'left', strength: strength + (1 - strength) * help };
  const box = [[Math.min(x, x - .06 * k), 0, -.3], [Math.max(x, x - .06 * k), support.length, support.beside.ahead + .22]];
  return { support: { aid: fitted, hand, most: clamp(.42 * help * (1 - strength) + .02, 0, .35) }, walker: { weaker }, speed: .72 * naturalSpeed(rigFor(human.skeleton).legLength), outline: withThings(outline, { boxes: [box] }) };
}

// What the stick does along every walk of a track.
export function supportsOf(human, { walks, person: { support } }) {
  let from;
  return walks.map(({ plan }) => {
    const held = holdAlong({ skeleton: human.skeleton, aid: support.aid, walk: plan, holding: [support.hand], most: support.most, from });
    from = { [support.hand]: held.tips[support.hand](held.duration).tip };
    return held;
  });
}

/** Who somebody in a chair of their own is for a planner. */
export function describeRider(human, aid = 'wheelchair', person = {}) {
  const record = readAid(aid, 'seat'), fit = fitRider(human, record), top = human.bones.head.getWorldPosition(new Vector3()).y + .2;
  human.setPose(fit.pose);
  // Arms that are too short for the rims are better known now.
  if (record.rims) rimReach(human, fit, record, measureArms(human.skeleton, rigFor(human.skeleton)));
  return { outline: riderOutline(record, { height: Math.max(top, 1.2) }), aid: record, speed: record.rims ? 1.05 : 1.2, ...person };
}

// The way of the thing as a smooth list, for all that sways with it.
function motionOf(track, end) {
  const from = Math.max(0, track.from), until = Math.max(from + .1, Math.min(end, track.until)), n = Math.ceil((until - from) * HZ), speed = [], yaw = [];
  for (let i = 0; i <= n; i++) {
    const thing = thingAt(track, Math.min(until, from + i / HZ));
    speed.push(thing.speed);
    yaw.push(thing.yaw);
  }
  const [v, a] = [speed, yaw].map(list => table(list, 1 / HZ)), e = .06;
  return { from, until, duration: until - from, yaw: a, motion: t => ({ along: (v(t + e) - v(t - e)) / (2 * e), across: v(t) * (a(t + e) - a(t - e)) / (2 * e) }) };
}

// The last second at which anything still moves.
const ending = track => Math.max(0, ...track.walks.map(({ start, plan, late }) => start === -Infinity ? 0 : start + plan.duration + (late?.(Infinity) ?? 0))) + 60;

/**
 * Draw `human` as somebody who sits in what the person of `track` rides or
 * pushes. In a chair of their own with handrims, they drive it.
 */
export function createRiderActor(human, track, { seed = track.person.seed ?? 0, life, ...ride } = {}) {
  const { aid, outline } = track.person, drives = outline.rides && aid.rims, fit = fitRider(human, aid, { ...drives && { hands: 'free', slouch: 1.2 }, ...ride });
  const way = motionOf(track, ending(track));
  if (!drives) {
    const plan = planRide({ motion: way.motion, duration: way.duration, route: way.yaw, seed });
    return t => {
      const thing = thingAt(track, t);
      evaluateRide(human, fit, plan, clamp(t - way.from, 0, way.duration), { thing, life });
      return { thing };
    };
  }
  const arms = measureArms(human.skeleton, rigFor(human.skeleton)), reach = rimReach(human, fit, aid, arms);
  const strokes = planStrokes({ chair: aid, reach: { ...reach.limits(READY, READY), drop: reach.drop }, from: way.from, until: way.until, spin: t => {
    const { wheels } = thingAt(track, t);
    return { left: wheels.fixed_left.spin, right: wheels.fixed_right.spin };
  } });
  return t => {
    const thing = thingAt(track, t), { busy, push } = strokes.effort(t), u = clamp(t - way.from, 0, way.duration);
    const lean = busy * (READY - reach.rest) / degree + 5 * push, yaw = clamp((way.yaw(u + .55) - way.yaw(u)) / degree, -55, 55), pose = leanOver(fit, lean, yaw), state = strokes.sample(t);
    carryRider(human, fit, life ? life.sample(t, { pose, stance: false }).pose : pose, thing, rimTargets(aid, arms, state));
    return { thing };
  };
}

// Both hands of somebody who walks or stands on the handles of their thing.
export function holdOn(human, track, t) {
  const thing = thingAt(track, t), { skeleton } = human, rig = rigFor(skeleton);
  relaxCollars(skeleton);
  bendTrunk(rig, thing.yaw, LEAN);
  const { left, right } = handleTargets(rig, { thing: track.person.aid, holding: ['left', 'right'], arms: measureArms(skeleton, rig) }, thing);
  return { thing, hands: solveTwoHandTargets(skeleton, left, right, { spine: false }) };
}
