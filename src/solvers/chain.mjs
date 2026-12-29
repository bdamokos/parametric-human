// Whole-body solvers in a row: walk, sit down, stand up, walk on. A link is a
// solver with a duration that poses the figure at any second of its own. What
// the planner needs to know about its two ends it reads off the posed bones:
// where the feet are, where the hips are and how long the soles stay put.
// Seconds, world metres, radians. A positive yaw turns right.
import { Quaternion, Vector3 } from 'three';
import { createHelperDriver } from '../shared/helpers.mjs';
import { settleHands } from './chain-claims.mjs';
import { createMotionComposer } from './composer.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { Z, face, rigFor, setWorld, sides } from './locomotion-rig.mjs';
import { planManipulation } from './manipulation.mjs';
import { ease } from './motion-regions.mjs';
import { evaluateSitToStandPose, planSitToStand } from './sit-to-stand.mjs';

export class ChainError extends RangeError { name = 'ChainError'; }

// The steps that an earlier round of planning found a reach to need.
const STEPS = Symbol('steps');
// The share of its length that an arm reaches without the trunk, and the
// share at which a hand works with ease.
const REACH = .97, EASY = .8;
// What a hand carries comes before any task for that hand.
const FIRST = 1e9;

const down = new Vector3(0, -1, 0);
const at = bone => bone.getWorldPosition(new Vector3());
const turn = bone => bone.getWorldQuaternion(new Quaternion());
const frameOf = link => turn(link.b).multiply(link.q.clone().invert());
const yawOf = quaternion => {
  const ahead = Z.clone().applyQuaternion(quaternion);
  return Math.atan2(-ahead.x, ahead.z);
};
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const mm = metres => (1000 * metres).toFixed(0) + ' mm';

// Both soles count as the same plant within these.
const SAME = { place: .005, facing: Math.PI / 180 };
// A sole that has come to rest stays within this, and hips that have all but
// arrived are this near. The fastest that a seam moves the hips and turns a
// joint, in m/s and rad/s: the quintic weight peaks at 1.875 times its mean.
const STILL = .001, NEAR = .03, FASTEST = { hips: .35, joint: 3.5 }, PEAK = 1.875;

// Where the body is, read from the bones as they are posed now.
function measure(skeleton) {
  const rig = rigFor(skeleton), feet = {};
  for (const side of sides) {
    const { foot, toe } = rig[side];
    feet[side] = { ankle: at(foot.b), ball: at(toe.b), foot: turn(foot.b), toe: turn(toe.b), yaw: yawOf(frameOf(foot)) };
  }
  return { feet, pelvis: at(rig.pelvis.b), yaw: yawOf(frameOf(rig.pelvis)), wrists: sides.map(side => at(rig[side].hand.b)) };
}

// Everything below the hips as it is posed, and the hips in the world: two
// solvers may place the figure by different bones above them.
function capture(skeleton, under) {
  const rig = rigFor(skeleton), pelvis = rig.pelvis.b;
  const held = { ...measure(skeleton), position: at(pelvis), quaternion: turn(pelvis),
    turns: under.map(bone => bone.quaternion.clone()), places: under.map(bone => bone.position.clone()) };
  // Pose the figure like this again.
  held.restore = () => crossFade(skeleton, under, held, held, 0);
  return held;
}

// Thigh and shank turn the shortest way on to a knee that keeps its side, and
// the foot takes the given place in the world.
function pinLeg(leg, { ankle, foot, toe }) {
  const hip = at(leg.hip.b), axis = ankle.clone().sub(hip);
  const d = Math.min(axis.length(), .99999 * (leg.a + leg.b));
  axis.normalize();
  const along = (d * d + leg.a ** 2 - leg.b ** 2) / (2 * d), across = Math.sqrt(Math.max(0, leg.a ** 2 - along ** 2));
  const pole = at(leg.knee.b).sub(hip).projectOnPlane(axis);
  if (pole.lengthSq() < 1e-10) pole.copy(Z).applyQuaternion(foot).projectOnPlane(axis);
  const knee = hip.clone().addScaledVector(axis, along).addScaledVector(pole.normalize(), across);
  const aim = (link, way) => {
    const frame = frameOf(link);
    setWorld(link, new Quaternion().setFromUnitVectors(down.clone().applyQuaternion(frame), way.normalize()).multiply(frame));
  };
  aim(leg.hip, knee.clone().sub(hip));
  aim(leg.knee, ankle.clone().sub(at(leg.knee.b)));
  setWorld(leg.foot, foot.clone().multiply(leg.foot.q.clone().invert()));
  setWorld(leg.toe, toe.clone().multiply(leg.toe.q.clone().invert()));
}

// Between two poses of the same plants: the hips go the straight way in the
// world, every joint below them turns the short way, and both legs are solved
// again on their soles, which therefore stay where they are.
function crossFade(skeleton, under, a, b, share) {
  const rig = rigFor(skeleton), pelvis = rig.pelvis.b;
  under.forEach((bone, i) => {
    bone.quaternion.copy(a.turns[i]).slerp(b.turns[i], share);
    bone.position.copy(a.places[i]).lerp(b.places[i], share);
  });
  const position = a.position.clone().lerp(b.position, share);
  const legs = sides.map(side => ({ leg: rig[side], foot: {
    ankle: a.feet[side].ankle.clone().lerp(b.feet[side].ankle, share),
    foot: a.feet[side].foot.clone().slerp(b.feet[side].foot, share),
    toe: a.feet[side].toe.clone().slerp(b.feet[side].toe, share),
  } }));
  const place = () => {
    pelvis.position.copy(pelvis.parent.worldToLocal(position.clone()));
    pelvis.quaternion.copy(turn(pelvis.parent).invert().multiply(a.quaternion.clone().slerp(b.quaternion, share)));
    pelvis.updateWorldMatrix(true, true);
  };
  place();
  // Hips on their way stay within reach of both soles.
  let lower = 0;
  for (const { leg, foot } of legs) {
    const hip = at(leg.hip.b), dx = hip.x - foot.ankle.x, dz = hip.z - foot.ankle.z, most = .9999 * (leg.a + leg.b);
    lower = Math.max(lower, hip.y - foot.ankle.y - Math.sqrt(Math.max(0, most * most - dx * dx - dz * dz)));
  }
  if (lower > 0) {
    position.y -= lower;
    place();
  }
  for (const { leg, foot } of legs) pinLeg(leg, foot);
  pelvis.updateWorldMatrix(true, true);
  return { yaw: a.yaw + share * wrap(b.yaw - a.yaw), pelvis: position };
}

const apart = (a, b) => Math.max(...sides.map(side => Math.max(a.feet[side].ankle.distanceTo(b.feet[side].ankle), a.feet[side].ball.distanceTo(b.feet[side].ball))));

// The floor under an ankle, as the walk planner counts its feet.
function plantsOf(skeleton, { feet }) {
  const rig = rigFor(skeleton);
  return Object.fromEntries(sides.map(side => {
    const { ankle, yaw } = feet[side];
    return [side, { position: { x: ankle.x, y: ankle.y - rig[side].height, z: ankle.z }, yaw }];
  }));
}

// Whether the body stands where a solver wants to begin.
function standsOn(skeleton, stance, { position, yaw, width }) {
  const { left, right } = plantsOf(skeleton, stance);
  const off = Math.hypot((left.position.x + right.position.x) / 2 - position.x, (left.position.z + right.position.z) / 2 - position.z);
  const wide = Math.hypot(left.position.x - right.position.x, left.position.z - right.position.z);
  return stance.support === 'feet' && off < SAME.place && (width === undefined || Math.abs(wide - width) < SAME.place)
    && (yaw === undefined || [left, right].every(foot => Math.abs(wrap(foot.yaw - yaw)) < SAME.facing));
}

// What a solver must be for a place in the row. `prepare(human, options)`
// returns `wants`, the plants it has to begin on if it cannot begin anywhere,
// `feet: true` if it needs the body on its feet, and `link(from, next)`, which
// plans it from the stance the body is in. `next` is what the following solver wants.
// A link also names the hands it `uses` for its own work and what a hand `holds`
// when it ends, with the place of that object in the frames it returns. A link has a `duration`, a
// `pose(seconds, entry)` that poses the whole figure and returns its frame,
// and the `support` it ends on: 'feet' or a seat.
const adapters = {
  walk(human, { to, yaw, ...options }) {
    const { skeleton } = human;
    delete options.for;
    return { feet: true, link(from, next) {
      const goal = to ?? next?.position;
      if (!goal) throw new ChainError('A walk needs `to`, or a next solver that says where it begins');
      const feet = plantsOf(skeleton, from);
      const route = planFootsteps({
        skeleton, ...options, startPos: { x: (feet.left.position.x + feet.right.position.x) / 2, z: (feet.left.position.z + feet.right.position.z) / 2 },
        startYaw: from.yaw, leftFoot: feet.left, rightFoot: feet.right, targetPos: { x: goal.x, z: goal.z },
        ...(yaw ?? (to ? undefined : next?.yaw)) !== undefined && { targetYaw: yaw ?? next.yaw },
        ...!to && next?.width && { stanceWidth: next.width },
        // A hand that carries does not swing.
        ...sides.some(side => from.hands?.[side]) && { armSwing: { ...options.armSwing, ...Object.fromEntries(sides.filter(side => from.hands[side]).map(side => [side, false])) } },
      });
      return { plan: route, duration: route.duration, support: 'feet',
        pose: seconds => evaluateLocomotionPose(skeleton, route, seconds) };
    } };
  },
  sit(human, options) {
    return transfer(human, { ...options, direction: 'sit' });
  },
  rise(human, options) {
    return transfer(human, { ...options, direction: 'rise' });
  },
  // Stay as the last solver left the body, on its feet or on its seat.
  stay(human, { for: seconds = 1 }) {
    if (!(seconds > 0)) throw new RangeError('Expected the seconds to stay');
    return { link: from => ({ duration: seconds, support: from.support, pose: () => ({ yaw: from.restore().yaw }) }) };
  },
  // Take an object from where it stands and bring it before the body. The
  // hand has it from then on.
  take(human, { object, position, hand = 'right', id = 'object', carry = [.17, -.14, .3] }) {
    const { bones } = human, sign = hand === 'left' ? 1 : -1;
    if (!object || !position) throw new TypeError('Expected the `object` to take and its `position`');
    return { link(from) {
      if (from.hands?.[hand]) throw new ChainError('The ' + hand + ' hand cannot take "' + id + '": it holds "' + from.hands[hand].holds + '"');
      // The hand solver works on a figure that faces along Z, so the take is
      // planned there and turned to where the body faces.
      const seat = from.support?.seat, hip = { raise: 91, abduct: 6 }, knee = { flex: 95 }, turned = face(from.yaw), back = turned.clone().invert();
      const pose = { ...seat ? { seat: true, surfaceY: seat.top, joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } } : { surfaceY: from.floor ?? 0 },
        root: { x: 0, z: 0 } };
      // The hips stay where the last solver left them.
      human.setPose(pose);
      const hips = from.position.clone().applyQuaternion(back).sub(at(bones.pelvis));
      pose.root = { x: hips.x, z: hips.z };
      pose.surfaceY += hips.y;
      human.setPose(pose);
      const start = new Vector3(...position).applyQuaternion(back), thing = structuredClone(object);
      const goal = new Vector3(sign * carry[0], carry[1], carry[2]).add(at(bones.spine_03));
      thing.motion = { type: 'path', poses: [{ offset: goal.sub(start).toArray() }] };
      let plan;
      try {
        plan = planManipulation(human, thing, { hand, position: start.toArray(), pose });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        throw new ChainError('Cannot take "' + id + '": ' + error.message, { cause: error });
      }
      // The hand works until the object is there, so nothing else begins before.
      return { plan, object: thing, duration: plan.release, support: from.support, keepFeet: true, still: { end: 0 }, holds: { [hand]: id }, uses: { [hand]: id },
        pose(seconds) {
          const frame = plan.sample(seconds), { root } = human;
          root.position.applyQuaternion(turned);
          root.quaternion.premultiply(turned);
          root.updateMatrixWorld(true);
          const moving = { ...frame.moving, position: new Vector3(...frame.moving.position).applyQuaternion(turned).toArray(),
            rotation: turned.clone().multiply(new Quaternion(...frame.moving.rotation)).toArray() };
          return { ...frame, moving, yaw: from.yaw, objects: { [id]: moving } };
        } };
    } };
  },
};

// Both ways on to and off a chair. Somebody who sits carries the chair along
// in the stance, so that getting up needs no word about it.
function transfer(human, { direction, ...given }) {
  const { skeleton } = human;
  const planFor = chair => planSitToStand({ skeleton, ...chair, direction });
  const link = from => {
    const { top, ...sat } = from.support?.seat ?? {}, chair = direction === 'rise' ? { ...sat, ...given } : given;
    if (direction === 'rise' && !from.support?.seat) throw new ChainError('Nobody can get up who does not sit: put a `sit` before this `rise`');
    const plan = planFor(chair), full = sides.find(side => from.hands?.[side]);
    // Hands that push on thighs or armrests are not free to carry.
    const pushes = plan.assistance !== 'unassisted';
    if (pushes && full) throw new ChainError('To ' + (direction === 'rise' ? 'get up' : 'sit down') + ' with ' + plan.assistance + ' takes both hands, and the ' + full + ' one holds "' + from.hands[full].holds + '"');
    return { plan, duration: plan.duration, ...pushes && { uses: { left: plan.assistance, right: plan.assistance } }, support: direction === 'sit' ? { seat: { ...chair, top: plan.seat.y } } : 'feet',
      pose: seconds => evaluateSitToStandPose(skeleton, plan, seconds) };
  };
  if (direction === 'rise') return { link };
  const { ankles, yaw } = planFor(given), middle = ankles.left.clone().add(ankles.right).multiplyScalar(.5);
  return { link, feet: true, wants: { position: { x: middle.x, z: middle.z }, yaw, width: ankles.left.distanceTo(ankles.right) } };
}

function prepare(human, stage, index) {
  if (typeof stage?.link === 'function') return { name: stage.id ?? 'link ' + (index + 1), wants: stage.wants, feet: stage.feet, link: stage.link };
  const kinds = Object.keys(adapters).filter(kind => stage?.[kind] !== undefined);
  if (kinds.length !== 1) throw new TypeError('Expected one of ' + Object.keys(adapters).join(', ') + ' or a `link` function in step ' + (index + 1) + ' of the chain');
  return { name: stage.id ?? kinds[0], kind: kinds[0], ...adapters[kinds[0]](human, stage[kinds[0]] === true ? {} : stage[kinds[0]]) };
}

/**
 * Plan whole-body solvers one after the other. `stages` name them in order:
 * `{ walk: { to: { x, z }, yaw } }`, `{ sit: { position, yaw, seatHeight } }`,
 * `{ rise: {} }`, or `{ link: from => ({ duration, pose, support }) }` for any
 * other one. `tasks` are composer tasks on the timeline of the whole chain,
 * or of the solver named by `during`. A task with `hand` ('left', 'right',
 * 'either', or both in the order to try them) gets that hand to itself or is
 * refused: `wait` is how many seconds later it may begin, `must` makes a
 * refusal an error. `report` tells what became of each task.
 * `pose(seconds)` poses the figure at any time, in any order.
 */
export function planChain(human, stages, { tasks = [], base, [STEPS]: steps = {} } = {}) {
  if (!Array.isArray(stages) || !stages.length) throw new TypeError('Expected the solvers of the chain in order');
  const { skeleton } = human, rig = rigFor(skeleton), pelvis = rig.pelvis.b, drive = createHelperDriver(human);
  const under = skeleton.bones.filter(bone => { for (let b = bone.parent; b; b = b.parent) if (b === pelvis) return true; return false; });
  const entry = () => typeof base === 'function' ? base({ human }) ?? {} : base ?? {};
  const pose = (link, seconds) => {
    const state = entry();
    human.setPose(state);
    const frame = link.pose(Math.min(link.duration, Math.max(0, seconds)), state);
    // A solver that has no use for the legs leaves the feet where it found them.
    if (link.keepFeet) {
      for (const side of sides) pinLeg(rig[side], link.from.feet[side]);
      pelvis.updateWorldMatrix(true, true);
    }
    return frame;
  };
  const stanceAt = (link, seconds) => { pose(link, seconds); return capture(skeleton, under); };

  // How long the soles keep the plants of this end and the hips and hands
  // are all but there, up to `most` seconds. A seam may run in that time.
  function stillness(link, end, most) {
    const edge = end ? link.duration : 0, way = end ? -1 : 1, rest = link[end ? 'end' : 'begin'];
    const holds = span => {
      const now = stanceAt(link, edge + way * span);
      return apart(now, rest) < STILL && now.position.distanceTo(rest.position) < NEAR
        && now.wrists.every((wrist, i) => wrist.clone().sub(now.position).distanceTo(rest.wrists[i].clone().sub(rest.position)) < 2 * NEAR);
    };
    if (holds(most)) return most;
    let low = 0, high = most;
    for (let i = 0; i < 7; i++) {
      const middle = (low + high) / 2;
      if (holds(middle)) low = middle; else high = middle;
    }
    return low;
  }

  // The chain begins where the figure stands, on the floor of its pose.
  const first = entry();
  human.setPose(first);
  const digits = Object.fromEntries(sides.map(side => [side, skeleton.bones.filter(bone => new RegExp('^(thumb|index|middle|ring|pinky)_.*_' + side[0] + '$').test(bone.name))]));
  let stance = { ...capture(skeleton, under), support: 'feet', hands: {}, floor: first.surfaceY ?? 0 };
  for (const side of sides) stance.feet[side].ankle.y = (first.surfaceY ?? 0) + rig[side].height;
  const prepared = stages.map((stage, i) => prepare(human, stage, i)), links = [], seams = [];
  const add = ({ name, kind, link: plan }, next, more) => {
    const link = { name, kind, ...more, ...plan(stance, next), from: stance };
    if (!(link.duration > 0) || typeof link.pose !== 'function') throw new TypeError(name + ' gave no link with a duration and a pose');
    link.begin = stanceAt(link, 0);
    link.rest = pose(link, 0)?.objects;
    const last = pose(link, link.duration), hands = { ...stance.hands };
    // What a hand has at the end of a solver it keeps: where the object lies
    // in it, how the fingers are bent, and where the wrist is from the shoulder.
    for (const side of sides) if (link.holds?.[side]) {
      const id = link.holds[side], thing = last?.objects?.[id], wrist = rig[side].hand.b;
      if (!thing) throw new TypeError(name + ' holds "' + id + '" and does not say where it is');
      const turned = turn(wrist), back = turned.clone().invert(), heading = face(yawOf(frameOf(rig.pelvis))).invert();
      hands[side] = { holds: id, since: links.length,
        offset: new Vector3(...thing.position).sub(at(wrist)).applyQuaternion(back), turn: back.clone().multiply(new Quaternion(...thing.rotation)),
        fingers: digits[side].map(bone => bone.quaternion.clone()),
        reach: at(wrist).sub(at(rig[side].arm.b)).applyQuaternion(heading), facing: heading.multiply(turned) };
    }
    link.end = { ...capture(skeleton, under), support: link.support, hands, floor: stance.floor };
    const before = links.at(-1), gap = before ? apart(stance, link.begin) : 0;
    // The next rung is a step that the planner puts in by itself.
    if (gap > SAME.place) throw new ChainError(name + ' begins with a foot ' + mm(gap) + ' from where the body stands');
    for (const side of sides) if (before && Math.abs(wrap(stance.feet[side].yaw - link.begin.feet[side].yaw)) > SAME.facing)
      throw new ChainError(name + ' begins with the ' + side + ' foot turned away from where it stands');
    const most = Math.min(1.5, .45 * link.duration), { begin = most, end = most } = link.still ?? {};
    link.still = { begin: Math.min(begin, stillness(link, false, most)), end: Math.min(end, stillness(link, true, most)) };
    if (!before) link.start = 0;
    else {
      // The seam begins as soon as the last solver has its feet down and its
      // hips home, and the next one may begin before the seam is over.
      const from = before.duration - before.still.end, a = stanceAt(before, from), b = link.begin;
      const turned = Math.max(a.quaternion.angleTo(b.quaternion), ...a.turns.map((q, j) => q.angleTo(b.turns[j])));
      const length = Math.max(.3, PEAK * a.position.distanceTo(b.position) / FASTEST.hips, PEAK * turned / FASTEST.joint);
      const start = before.start + from;
      link.start = start + length - Math.min(link.still.begin, length / 2);
      seams.push({ from: links.length - 1, to: links.length, start, end: start + length });
    }
    links.push(link);
    stance = link.end;
  };
  prepared.forEach((step, i) => {
    // What the caller left out the planner puts in: getting up before the
    // feet are needed, and the steps to where a solver has to begin.
    if (step.feet && stance.support?.seat) add({ name: 'rise', kind: 'rise', ...adapters.rise(human, {}) }, undefined, { inserted: true });
    if (steps[i]) add({ name: 'step', kind: 'walk', ...adapters.walk(human, steps[i]) }, undefined, { inserted: true, for: steps[i].for });
    if (step.wants && !standsOn(skeleton, stance, step.wants)) {
      const walk = adapters.walk(human, {}), way = walk.link(stance, step.wants);
      // The walk planner has no step for feet that are in place but too wide or too narrow.
      if (way.duration > 0) add({ name: 'walk', kind: 'walk', link: () => way }, step.wants, { inserted: true });
    }
    add(step, prepared[i + 1]?.wants, { stage: i });
  });
  const duration = links.at(-1).start + links.at(-1).duration;

  function body(seconds) {
    const i = Math.max(0, seams.findLastIndex(seam => seam.start <= seconds)), seam = i < seams.length && seams[i];
    let result;
    if (seam && seconds > seam.start && seconds < seam.end) {
      const from = links[seam.from], to = links[seam.to];
      const a = stanceAt(from, seconds - from.start), frame = pose(to, seconds - to.start), b = capture(skeleton, under);
      result = { ...crossFade(skeleton, under, a, b, ease((seconds - seam.start) / (seam.end - seam.start))), link: seam.to, seam: i, frame };
    } else {
      const index = seam && seconds >= seam.end ? seam.to : seam ? seam.from : 0, link = links[index];
      const frame = pose(link, seconds - link.start);
      result = { yaw: frame?.yaw ?? yawOf(frameOf(rig.pelvis)), pelvis: at(pelvis), link: index, frame };
    }
    drive();
    return result;
  }

  // A hand carries from the moment its solver ends: the wrist keeps its place
  // from the shoulder and its facing along the way, so a cup stays upright.
  const carries = [], things = {}, taken = [];
  links.forEach((link, i) => {
    for (const [hand, by] of Object.entries(link.uses ?? {})) taken.push({ hand, from: link.start, to: link.start + link.duration, by });
    for (const [id, rest] of Object.entries(link.rest ?? {})) things[id] ??= { rest, link: i };
    for (const side of sides) {
      const grip = link.end.hands[side];
      if (grip?.since !== i) continue;
      const from = link.start + link.duration;
      things[grip.holds].carried = { side, from };
      taken.push({ hand: side, from, by: grip.holds });
      // It carries in full from the first moment, or the object would show where it was taken.
      carries.push({ side, grip, from, task: { channel: side + 'Hand', start: from - 1e-3, fadeIn: 1e-3, contact: true, priority: FIRST,
        goal({ walking }) {
          const heading = face(walking.yaw), position = grip.reach.clone().applyQuaternion(heading).add(at(rig[side].arm.b)), quaternion = heading.multiply(grip.facing);
          return { position, quaternion, transform: {
            position: grip.offset.clone().applyQuaternion(quaternion).add(position).toArray(), rotation: quaternion.clone().multiply(grip.turn).toArray() } };
        } } });
    }
  });

  // A task counts its seconds from the beginning of the chain, or of the
  // solver it names with `during`: its place in `stages` or its `id`.
  const timed = tasks.map((task, index) => {
    const { during, start = 0, end, duration: length, hand, wait, must, id = 'task ' + (index + 1), ...rest } = task;
    const link = during === undefined ? null : links.find(link => !link.inserted && (link.stage === during || link.name === during));
    if (during !== undefined && !link) throw new TypeError('"' + id + '" names no solver of the chain with `during`');
    const zero = link?.start ?? 0, from = zero + start;
    const to = end !== undefined ? zero + end : length !== undefined ? from + length : link ? link.start + link.duration : undefined;
    const side = hand ?? { leftHand: 'left', rightHand: 'right' }[rest.channel];
    // A hand task without an end has its hand for the rest of the chain.
    return { id, hand: side, wait, must, start: from, end: side ? to ?? Infinity : to, priority: rest.priority, rest };
  });
  // A hand that must get to a fixed place has to reach it from where the body
  // is then. Leaning after it would take the weight off the feet, so somebody
  // who stands takes a step, and somebody who sits or walks does without.
  const arm = side => { const { arm, forearm, hand } = rig[side]; return at(arm.b).distanceTo(at(forearm.b)) + at(forearm.b).distanceTo(at(hand.b)); };
  const report = timed.map(({ id, hand, start, end }) => hand ? null : { id, outcome: 'as asked', start, end });
  const short = [], stepped = Object.values(steps).map(step => step.for);
  for (const task of timed) {
    if (!task.hand || !task.rest.reach) continue;
    const goal = new Vector3(...task.rest.reach), wanted = task.hand === 'either' ? ['right', 'left'] : [task.hand].flat();
    const { link: index } = body((task.start + task.end) / 2), link = links[index], length = arm(wanted[0]);
    const far = side => at(rig[side].arm.b).distanceTo(goal) - REACH * length;
    const near = wanted.filter(side => far(side) <= 0);
    if (near.length) { task.hand = near.length === wanted.length ? task.hand : near; continue; }
    const side = wanted[0], shoulder = at(rig[side].arm.b), excess = far(side), feet = plantsOf(skeleton, link.end);
    const middle = new Vector3((feet.left.position.x + feet.right.position.x) / 2, 0, (feet.left.position.z + feet.right.position.z) / 2);
    const way = goal.clone().setY(0).sub(middle), level = Math.sqrt(Math.max(.15 ** 2, (EASY * length) ** 2 - (goal.y - shoulder.y) ** 2));
    const can = link.kind === 'stay' && link.support === 'feet' && !stepped.includes(task.id) && way.length() > 1e-3 && Math.abs(goal.y - shoulder.y) < REACH * length;
    if (can) {
      // Stand so that the shoulder of this hand is an easy reach from the place.
      const yaw = Math.atan2(-way.x, way.z), aside = shoulder.clone().sub(link.end.position).setY(0).applyQuaternion(face(link.end.yaw).invert()).x;
      const to = goal.clone().setY(0).addScaledVector(way.normalize(), -level).addScaledVector(new Vector3(1, 0, 0).applyQuaternion(face(yaw)), -aside);
      return planChain(human, stages, { tasks, base, [STEPS]: { ...steps, [link.stage]: { to: { x: to.x, z: to.z }, yaw, for: task.id } } });
    }
    const where = link.support?.seat ? 'from the seat' : link.kind === 'stay' ? 'from where the figure stands' : 'during the ' + link.name;
    short.push({ task, reason: 'the ' + side + ' hand is ' + (100 * excess).toFixed(0) + ' cm short of it ' + where });
  }
  const { placed, refused } = settleHands(timed.filter(task => task.hand && !short.some(lost => lost.task === task)), taken);
  refused.push(...short);
  const layered = [];
  for (const task of timed) if (!task.hand) layered.push({ ...task.rest, start: task.start, ...task.end !== undefined && { end: task.end } });
  for (const { task, hand, start, end, delay, outcome } of placed) {
    const { goal = task.rest.reach && { position: new Vector3(...task.rest.reach) }, channel, ...rest } = task.rest;
    report[timed.indexOf(task)] = { id: task.id, outcome: stepped.includes(task.id) ? 'a step' : outcome, hand, start, end, ...delay && { delay } };
    layered.push({ ...rest, channel: hand + 'Hand', start, end, goal: typeof goal === 'function' ? frame => goal(frame, hand) : goal });
  }
  for (const { task, reason } of refused) {
    if (task.must) throw new ChainError('"' + task.id + '" cannot be done: ' + reason);
    report[timed.indexOf(task)] = { id: task.id, outcome: 'refused', reason };
  }

  const composer = createMotionComposer(human, { body, base, tasks: [...layered, ...carries.map(carry => carry.task)] });
  function chainPose(seconds) {
    const frame = composer.pose(seconds), objects = {};
    for (const { side, grip, from } of carries) if (seconds >= from) {
      digits[side].forEach((bone, i) => bone.quaternion.copy(grip.fingers[i]));
      rig[side].hand.b.updateWorldMatrix(false, true);
    }
    for (const [id, { rest, link, carried }] of Object.entries(things)) {
      const held = carried && seconds >= carried.from && frame.hands[carried.side]?.transform;
      objects[id] = held || (frame.walking.link === link && frame.walking.frame?.objects?.[id]) || (seconds < links[link].start + links[link].duration ? rest : links[link].end.objects?.[id] ?? rest);
    }
    drive();
    return { ...frame, link: frame.walking.link, objects };
  }
  return { duration, links, seams, report, pose: chainPose };
}
