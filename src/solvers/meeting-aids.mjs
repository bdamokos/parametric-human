// People of a plan who ride in a chair, push a pram or sit in what somebody
// else pushes. They keep to the same tracks as everybody else.
import { Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { fitAid } from './aid-fit.mjs';
import { bendTrunk, holdAlong } from './aided.mjs';
import { clamp, degree } from './footstep-plan.mjs';
import { solveFingerGrasp, solveHandChain, solveTwoHandTargets } from './hand-ik.mjs';
import { rigFor } from './locomotion-rig.mjs';
import { outlineGap, placeBars, pushedThing, riderOutline, withThings } from './outline.mjs';
import { leanOver, READY, rimReach, rimTargets } from './propel.mjs';
import { handleTargets, restShoulders } from './push.mjs';
import { measureArms, takeHold } from './push-plan.mjs';
import { carryRider, evaluateRide, fitRider, planRide } from './ride.mjs';
import { planStrokes } from './rim-strokes.mjs';
import { table } from './rolling.mjs';
import { outlineAt, TICK, trackAt } from './track.mjs';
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

/**
 * What a person takes on by pulling a case behind one `hand`: it leans towards
 * them as far as its handle and their arm ask for.
 */
export function pulling(human, outline, aid, { hand = 'right' } = {}) {
  const arms = measureArms(human.skeleton, rigFor(human.skeleton)), { arm } = outline, { size: [w, h], wheels: { fixed }, pull } = aid, k = hand === 'left' ? 1 : -1;
  // The arm hangs back a little, not quite straight. The grip lies in the palm.
  const reach = .96 * (arms.upper + arms.fore) + .8 * arms.palm, back = .24 * reach, shoulder = human.bones.upperarm_l.getWorldPosition(new Vector3()).y;
  const rise = shoulder - Math.sqrt(reach * reach - back * back) - fixed.r, along = pull.length - fixed.r, tilt = Math.acos(clamp(rise / along, .2, .96)), c = Math.cos(tilt), s = Math.sin(tilt);
  const hitch = [k * (arm.x + .06), arm.z - back], corner = [[0, 0], [0, h], [-aid.size[2], 0], [-aid.size[2], h]].map(([z, y]) => [z * c + y * s, fixed.r + y * c - z * s]);
  const box = [[-w / 2, 0, Math.min(-fixed.r, ...corner.map(p => p[0]))], [w / 2, Math.max(...corner.map(p => p[1])), Math.max(...corner.map(p => p[0]))]];
  const rods = [[-.08, .3, 0], [.08, fixed.r + rise + .03, along * s + .02]];
  return { aid, tilt, hand, outline: withThings(outline, { boxes: [box, rods], trail: along * s, hitch }) };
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

// The seconds at which the hands leave the rims: where the chair stands for a
// while, and where somebody or a wall is too close for elbows that push.
function glidesOf(track, people, { from, until }) {
  const { outline } = track.person, close = [];
  let rests = 0;
  for (let k = Math.ceil(from / TICK); k <= until / TICK; k++) {
    const { x, z, yaw } = trackAt(track, k * TICK), next = trackAt(track, (k + 8) * TICK) ?? { x, z };
    // They notice soon that the line stands, and are back in time.
    rests = Math.hypot(next.x - x, next.z - z) < .01 ? rests + 1 : 0;
    const own = placeBars(outline.elbows, x, z, yaw);
    if (rests > 14 || track.meets?.some(({ time, most }) => most < .45 && Math.abs(time - k * TICK) < .8) || people.some(other => {
      const at = other !== track && outlineAt(other, k);
      return at && Math.hypot(at.x - x, at.z - z) < 2.2 && outlineGap(own, at, .1) < .05;
    })) close.push(k * TICK);
  }
  // Hands that come out for a moment only stay in.
  return close.reduce((list, t) => {
    if (t - list.at(-1)?.[1] < 1.5) list.at(-1)[1] = t + .75;
    else list.push([t - .75, t + .75]);
    return list;
  }, []);
}

// Between two targets for a hand, over the wheel and the armrest.
const reachOver = (a, b, w) => ({ position: a.position.clone().lerp(b.position, w).add(new Vector3(0, .1 * Math.sin(Math.PI * w) ** 2, 0)), palmNormal: a.palmNormal.clone().lerp(b.palmNormal, w).normalize(),
  fingerDir: a.fingerDir.clone().lerp(b.fingerDir, w).normalize(), elbowPole: a.elbowPole.clone().lerp(b.elbowPole, w), grasp: b.grasp });

// Fingers on their way from one grasp to another.
function loosen(human, side, from, to, w) {
  const fingers = [];
  human.bones['hand_' + side[0]].traverse(bone => { if (bone.isBone) fingers.push(bone); });
  solveFingerGrasp(human.skeleton, side, from);
  const held = fingers.map(bone => bone.quaternion.clone());
  solveFingerGrasp(human.skeleton, side, to);
  fingers.forEach((bone, i) => bone.quaternion.slerp(held[i], 1 - w));
  fingers[0].updateWorldMatrix(false, true);
}

/**
 * Draw `human` as somebody who sits in what the person of `track` rides or
 * pushes. In a chair of their own with handrims, they drive it. Where one of
 * `people`, all tracks of the plan, comes close, they roll on with their hands
 * in the lap.
 */
export function createRiderActor(human, track, { seed = track.person.seed ?? 0, life, people = [], ...ride } = {}) {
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
  const strokes = planStrokes({ chair: aid, reach: { ...reach.limits(READY, READY), drop: reach.drop }, from: way.from, until: way.until, glides: glidesOf(track, people, way), spin: t => {
    const { wheels } = thingAt(track, t);
    return { left: wheels.fixed_left.spin, right: wheels.fixed_right.spin };
  } });
  return Object.assign(t => {
    const thing = thingAt(track, t), { busy, push } = strokes.effort(t), u = clamp(t - way.from, 0, way.duration);
    const lean = busy * (READY - reach.rest) / degree + 5 * push, yaw = clamp((way.yaw(u + .55) - way.yaw(u)) / degree, -55, 55), pose = leanOver(fit, lean, yaw), state = strokes.sample(t), away = strokes.lap(t);
    let rims;
    carryRider(human, fit, life ? life.sample(t, { pose, stance: false }).pose : pose, thing, posed => {
      rims = rimTargets(aid, arms, state)(posed);
      return away ? Object.fromEntries(Object.entries(rims).map(([side, rim]) => [side, reachOver(rim, fit.rests[side].lap, away)])) : rims;
    });
    if (away > 0 && away < 1) for (const side of ['left', 'right']) loosen(human, side, rims[side].grasp, fit.rests[side].lap.grasp, away);
    return { thing };
  }, { beats: strokes.beats });
}

// Both hands of somebody who walks or stands on the handles of their thing, or
// one hand on the grip of what they pull.
export function holdOn(human, track, t) {
  const thing = thingAt(track, t), { skeleton } = human, rig = rigFor(skeleton), { aid, hand } = track.person;
  if (aid.pull) {
    restShoulders(skeleton);
    const k = hand === 'left' ? 1 : -1, world = (x, y, z) => new Vector3(x, y, z).applyQuaternion(thing.quaternion), shoulder = human.bones['upperarm_' + hand[0]].getWorldPosition(new Vector3());
    const grip = world(0, aid.pull.length, aid.pull.z).add(thing.position), { palm } = measureArms(skeleton, rig);
    // The fingers come down over the bar and hook round it from the front.
    const dir = grip.clone().sub(shoulder).normalize(), out = new Vector3(1, 0, 0).applyQuaternion(thing.quaternion), normal = out.clone().cross(dir).normalize();
    const position = grip.clone().addScaledVector(dir, -.86 * palm).addScaledVector(normal, -(aid.pull.radius + .017));
    const elbowPole = shoulder.clone().add(world(.2 * k, -.3, -.4));
    return { thing, hands: { [hand]: solveHandChain(skeleton, hand, { position, palmNormal: normal, fingerDir: dir, grasp: { type: 'cylinder', radius: aid.pull.radius }, elbowPole }, { spine: false }) } };
  }
  bendTrunk(rig, thing.yaw, LEAN);
  restShoulders(skeleton);
  const { left, right } = handleTargets(rig, { thing: track.person.aid, holding: ['left', 'right'], arms: measureArms(skeleton, rig) }, thing);
  return { thing, hands: solveTwoHandTargets(skeleton, left, right, { spine: false }) };
}
