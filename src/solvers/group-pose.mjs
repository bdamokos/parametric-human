// Pose a figure as one of the people of a group, at any second in any order.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { planArmMotion, prepareArmMotion } from './arm-motion.mjs';
import { claimConversation, measureConversationRig } from './conversation-rig.mjs';
import { handSpans, sampleConversation } from './conversation.mjs';
import { shifted } from './group-attention.mjs';
import { createLaughter, laughing } from './group-laugh.mjs';
import { createTableHands } from './group-table.mjs';
import { createMeetingActor } from './meeting-pose.mjs';
import { sampleMotorNoise, sampleStance } from './motor-variability.mjs';
import { createPocketHands } from './pocket-hands.mjs';
import { restlessnessOf, sampleWays, settled } from './standing.mjs';
import { trackAt, walkAt, whileThere } from './track.mjs';
import { DEG, smoothstep } from './vectors.mjs';

const { abs, cos, hypot, max, min, sin, tan } = Math;
const up = new Vector3(0, 1, 0), spine = ['spine_01', 'spine_02', 'spine_03'], neck = { neck_01: .45, head: .55 };

// Turn a bone and all it carries about an axis of the world, in degrees.
const parent = new Quaternion(), own = new Quaternion(), by = new Quaternion();
function turn(bone, axis, angle) {
  if (!bone || abs(angle) < 1e-4) return;
  bone.parent.getWorldQuaternion(parent);
  bone.getWorldQuaternion(own).premultiply(by.setFromAxisAngle(axis, angle * DEG));
  bone.quaternion.copy(parent.invert()).multiply(own).normalize();
  bone.updateWorldMatrix(false, true);
}

// Moves in which the arms swing. Through a small step the hands go on.
const far = ({ moves, walks }) => moves.filter(({ at }) => walks.some(({ start, plan }) => start === at && plan.armSwing !== false));

// The gestures and nods of somebody in a conversation, wherever they stand by
// then. The group decides where they look, and hands wait while they walk.
function talk(human, group, i, { plan, id }) {
  const track = group.people[i];
  human.setPose({ surfaceY: 0 });
  // Between gestures hands do what the way to stand has them do.
  const { fold, ...rest } = measureConversationRig(human), rig = structuredClone(rest), person = plan.participants[id];
  if (!person) throw RangeError(`Unknown participant "${id}". There are ${Object.keys(plan.participants).join(', ')}.`);
  // Hands on wheels, a handle or a stick stay there, and the others wait while they walk.
  const { outline, support: stick } = track.person, held = ['l', 'r'].filter(side => outline.rides || outline.grips || stick?.hand[0] === side);
  const quiet = far(track).map(({ at, until }) => ({ from: at - .3, to: until }));
  if (held.length) quiet.push({ from: -1e6, to: 1e6, hands: held });
  const spans = quiet.reduce((list, { from, to, hands = ['l', 'r'] }) => list.flatMap(span => !hands.includes(span.hand) || span.to <= from || span.from >= to ? [span]
    : [{ ...span, to: from }, { ...span, from: to }].filter(part => part.to > part.from)), handSpans(plan, id));
  const mine = { ...plan, participants: { ...plan.participants, [id]: { ...person, looks: [], responses: person.responses.filter(({ from }) => heeds(group, i, from)) } } };
  const place = ({ x, z, yaw }) => {
    const c = cos(yaw), s = sin(yaw), round = ([a, b, d]) => [a * c - d * s, b, a * s + d * c], to = p => { const [a, b, d] = round(p); return [a + x, b, d + z]; };
    Object.assign(rig, { eye: to(rest.eye), forward: round(rest.forward), left: round(rest.left) });
    if (rest.chest) rig.chest = new Matrix4().fromArray(rest.chest).multiply(new Matrix4().makeRotationY(-yaw).setPosition(x, 0, z).invert()).toArray();
    for (const side in rest.arms) rig.arms[side].shoulder = to(rest.arms[side].shoulder);
  };
  // How far a gesture has an arm of theirs.
  const arm = (side, t) => spans.reduce((most, { hand, from, to }) => hand === side[0] ? max(most, min(smoothstep((t - from + .7) / .7), 1 - smoothstep((t - to) / .8))) : most, 0);
  return { place, arm, spans, claims: mixer => claimConversation(mixer, mine, id, { rig, quiet }), lean: t => sampleConversation(mine, id, t).balance };
}

// From behind the back or out of a pocket there is no straight way into a
// gesture. Such hands come down first, and wait there for the next one.
function takenOut(standing, spans) {
  const away = t => ['behind', 'pocket', 'hooked'].includes(sampleWays(standing, t)?.use), list = [];
  for (const { from, to } of [...spans].sort((a, b) => a.from - b.from)) {
    const last = list.at(-1);
    if (last && from < last.until + 5) last.until = max(last.until, to);
    else list.push({ at: from, until: to });
  }
  return list.filter(({ at, until }) => {
    for (let t = at - 1.6; t < until + 1.6; t += .5) if (away(t)) return true;
    return false;
  });
}

// Hands that lie on the hips stay there while the shoulders turn above them,
// and a pocket lays its hand anew. Call it before the turn, and what it returns
// after.
const onChest = ['crossed', 'strap'], place = bone => bone.getWorldPosition(new Vector3());
function holdHands(human, handUse) {
  if (!handUse || onChest.includes(handUse.use)) return null;
  if (['pocket', 'hooked'].includes(handUse.use)) return () => createPocketHands(human).apply();
  const { bones } = human;
  const held = Object.entries(handUse.share).filter(([, share]) => share > 0).map(([side, share]) => {
    const [upper, lower, hand] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => bones[name + side[0]]);
    return { upper, lower, hand, share, elbow: place(lower), at: place(hand), way: hand.getWorldQuaternion(new Quaternion()) };
  });
  return () => {
    for (const { upper, lower, hand, share, elbow, at, way } of held) {
      const shoulder = place(upper), bend = place(lower), now = place(hand), goal = now.clone().lerp(at, share), a = bend.distanceTo(shoulder), b = now.distanceTo(bend);
      const line = goal.clone().sub(shoulder), d = Math.min(line.length(), .999 * (a + b)), along = (d * d + a * a - b * b) / (2 * d);
      line.normalize();
      const out = bend.clone().lerp(elbow, share).sub(shoulder).projectOnPlane(line).normalize(), joint = shoulder.clone().addScaledVector(line, along).addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along)));
      swing(upper, bend.sub(shoulder), joint.clone().sub(shoulder));
      swing(lower, place(hand).sub(place(lower)), shoulder.addScaledVector(line, d).sub(joint));
      hand.getWorldQuaternion(own).slerp(way, share);
      hand.quaternion.copy(hand.parent.getWorldQuaternion(parent).invert()).multiply(own).normalize();
      hand.updateWorldMatrix(false, true);
    }
  };
}
const axis = new Vector3();
function swing(bone, from, to) {
  axis.crossVectors(from, to);
  const l = axis.length();
  if (l > 1e-9) turn(bone, axis.divideScalar(l), Math.atan2(l, from.dot(to)) / DEG);
}

// Between two people the hands of each stay on their own half, however close
// they stand. From the last few centimetres on they are held back more and more.
const HAND = .17, SOFT = .05;
const beyond = x => x < -SOFT ? 0 : x > SOFT ? x : (x + SOFT) ** 2 / (4 * SOFT);
function ownHalf({ bones }, people, i, t, { x, z }, hands) {
  const near = people.flatMap((track, j) => {
    const other = j !== i && trackAt(track, t), dx = other && other.x - x, dz = other && other.z - z, d = hypot(dx, dz);
    return other && d < 1.6 ? [{ nx: dx / d, nz: dz / d, half: d / 2 }] : [];
  });
  const kept = goal => {
    if (!goal.position) return goal;
    const { position, fingerDir, frame, over } = goal, joint = frame && bones[frame].matrixWorld;
    const at = new Vector3(...position), tip = new Vector3(...fingerDir ?? [0, 0, 0]);
    if (joint) (at.applyMatrix4(joint), tip.transformDirection(joint));
    for (const { nx, nz, half } of near) {
      const out = nx * (at.x - x) + nz * (at.z - z), back = beyond(out + HAND * max(0, nx * tip.x + nz * tip.z) - half);
      at.x -= nx * back;
      at.z -= nz * back;
    }
    if (joint) at.applyMatrix4(new Matrix4().copy(joint).invert());
    return { ...goal, position: at.toArray(), ...over && { over: kept(over) } };
  };
  return Object.fromEntries(Object.entries(hands).map(([side, goal]) => [side, kept(goal)]));
}

// The arms while they are away from rest. Stays that follow each other closely
// are one reach. `pose(t)` places all but the arms, and `targets()` are
// the wrists of whatever moment was placed last.
function reaches({ skeleton }, spans, pose, targets) {
  const list = [];
  for (const { from, to } of [...spans].sort((a, b) => a.from - b.from)) {
    const last = list.at(-1);
    if (last && from < last.to + .4) last.to = Math.max(last.to, to + .1);
    else list.push({ from: from - .1, to: to + .1 });
  }
  const options = ({ from, to }) => [skeleton, targets, { from, to, spine: false, pose }];
  return {
    // Planning moves the figure, so call it before the figure is placed.
    at(t) {
      const reach = list.find(({ from, to }) => from <= t && t <= to);
      return reach && (reach.plan ??= planArmMotion(...options(reach)));
    },
    async prepare(how) {
      for (const reach of list) {
        const [figure, wrists, when] = options(reach);
        reach.plan ??= await prepareArmMotion(figure, wrists, { ...how, ...when });
        if (!reach.plan) return;
      }
    },
  };
}

// Whoever talks aside nods to the other of the two, not to the one who speaks to all.
const heeds = ({ asides, turns }, i, t) => !asides.some(({ at, until, who }) => who.includes(i) && at <= t && t < until) || turns.some(({ aside, addressee, until }) => aside && addressee === i && abs(t - until) < .4);
const busy = ({ moves }, from, to) => moves.some(({ at, until }) => at - .7 < to && from < until + .3);

// A short show of the palm beside the shoulder, answering a look. A person
// on the move or holding something can still answer with just the head.
function wave(mixer, track, cues, rests, spans) {
  const { outline, support, bag } = track.person;
  if (outline.grips || outline.rides || support || bag) return {};
  const waves = cues.filter(({ kind, at }) => ['hello', 'goodbye'].includes(kind) && !busy(track, at - .7, at + 1.2)
    && !rests.some(r => r.at < at + 2 && r.until > at - 1.5)
    && !spans.some(r => r.from < at + 2 && r.to > at - 1.5));
  if (!waves.length) return {};
  mixer.layer('wave', { priority: 1 });
  for (const { at } of waves) mixer.claim('wave', { channels: ['arm_r'], at: at - .55, fadeIn: .68, until: at + .5, fadeOut: .78 });
  return { wave: t => {
    const { at } = waves.findLast(q => q.at - .55 <= t);
    const beat = smoothstep((t - at) / .31) - smoothstep((t - at - .31) / .36);
    return { joints: { shoulder_r: { raise: 40, abduct: 22, twist: -8 }, elbow_r: { flex: 118 + 4 * beat }, wrist_r: { flex: -18, twist: -83, abduct: 7 - 17 * beat } } };
  } };
}

// The weight on the other leg for as long as each shift lasts.
function otherLeg(track, shifts, { seed = track.person.seed ?? 0, standing, habit = standing?.habit ?? 0 }) {
  const own = { seed, restlessness: track.person.restlessness ?? restlessnessOf(standing), habit };
  const list = shifts.filter(({ at, until }) => !busy(track, at, at + 3) && !busy(track, until, until + 3)).map(shift => {
    const stance = sampleStance(shift.at, own).load, load = standing ? settled(stance) : stance;
    return { ...shift, load: -(Math.sign(load) || 1) * .75 - load };
  });
  return t => list.reduce((sum, shift) => sum + shift.load * shifted(shift, t), 0);
}

// Whoever talks and listens sways more than somebody who is told to stand
// still: this many metres more on average, slowly.
const WANDER = .011;
const wander = (t, seed) => {
  const drift = channel => WANDER * sampleMotorNoise(t, { seed, channel, slowest: .1, fastest: .5 }).value;
  return { x: drift(140), z: drift(141) };
};

// A smile starts at eye contact, leads the nod and lingers as the hand drops.
function greeting(state, responses, t) {
  const cue = responses.findLast(c => c.kind !== 'listen' && t > c.at - .45 && t < c.until + .7);
  if (!cue || state?.face?.expressions || state?.pose?.morphs?.smile != null) return state;
  const amount = smoothstep((t - cue.at + .45) / .64) * (1 - smoothstep((t - cue.until + .25) / .95));
  const smile = (cue.kind === 'hello' ? .42 : .29) * amount;
  return { ...state, face: { ...state?.face, expressions: { smile } } };
}

// In company hands rarely just hang: they stay with whatever they do for tens of
// seconds. The leg that carries is the one whose foot points ahead.
function atEase(standing, { toes }) {
  if (!standing) return standing;
  const busy = standing.ways?.filter(Boolean) ?? [], leg = toes && Math.sign(toes.right - toes.left);
  return { ...standing, ...busy.length && { ways: busy.length > 1 ? busy : [...busy, ...busy] }, ...leg && { habit: leg * max(.35, abs(standing.habit)) } };
}

/**
 * Draw `human` as person `i` of a plan from `planGroup`. Trunk, head and eyes
 * follow the talk, while they stand and through every small step. The options
 * are those of `createMeetingActor`. Pass `standing` from `planStanding` for a
 * way to stand of their own, and `conversation: { plan, id }` for the gestures
 * and nods of one participant of `planConversation`. What `draw(t, state)`
 * returns also says who `speaks` and whom they look at. The arms of a gesture
 * are planned when it is first drawn, or before that with `await draw.prepare()`,
 * which works between frames like `prepareArmMotion`.
 */
export function createGroupActor(human, plan, i, { conversation, standing, ...rest } = {}) {
  const track = plan.people[i], options = { ...rest, standing: atEase(standing, track.person) }, said = conversation && talk(human, plan, i, conversation);
  // A conversation brings small postures of its own.
  const calm = said ? .5 : 1, load = otherLeg(track, plan.shifts[i], options), seed = track.person.seed ?? 0, lean = t => {
    const { x, z } = wander(t, seed), own = said?.lean(t) ?? { x: 0, z: 0 };
    return { x: calm * x + own.x, z: calm * z + own.z, load: load(t) };
  };
  // Hands come down in good time before a step, and go back without a hurry.
  const claims = mixer => {
    mixer.layer('down', { priority: -1 });
    if (options.standing) {
      for (const { at, until } of [...far(track), ...takenOut(options.standing, said?.spans ?? [])]) {
        mixer.claim('down', { channels: ['arms', 'hands'], at: at - 1.6, fadeIn: 1.5, until, fadeOut: 1.5 });
      }
    }
    return { down: {}, ...said?.claims(mixer), ...wave(mixer, track, plan.responses[i], plan.rests[i], said?.spans ?? []) };
  };
  const draw = createMeetingActor(human, track, { people: plan.people, claims, lean, ...options }), { bones } = human, laid = plan.rests[i]?.length ? createTableHands(human, plan.rests[i]) : null;
  const laughs = createLaughter(plan.laughs[i], seed), { outline } = track.person, middle = new Vector3(), side = new Vector3(), ahead = new Vector3();
  // Everything but the arms of a gesture, and where its wrists go.
  let wrists = {};
  const stand = (seconds, state) => {
    const t = whileThere(track, seconds), at = trackAt(track, t);
    said?.place(at);
    const laugh = laughs(t), expression = laughing(greeting(state, plan.responses[i], t), laugh);
    const frame = draw(t, { ...expression, carry: true }), { turned } = at, swings = frame.walking && walkAt(track, t).plan.armSwing !== false;
    const keep = () => {
      if (frame.pose?.hands) frame.pose = { ...frame.pose, hands: (wrists = ownHalf(human, plan.people, i, t, at, frame.pose.hands)) };
      else wrists = {};
      return { at, frame };
    };
    if (!turned) return keep();
    const { head, trunk, free, ahead: way, lean, tilt, bow } = turned, { yaw } = at;
    // Hands on wheels keep the shoulders where they are.
    const held = outline.rides || track.person.support || outline.grips, round = held ? 0 : trunk, bent = held ? 0 : calm * lean + bow + (laugh?.bend ?? 0);
    const hold = round || bent ? holdHands(human, frame.handUse) : null;
    // They lean to where the shoulders face.
    side.set(cos(yaw - round * DEG), 0, sin(yaw - round * DEG));
    for (const name of spine) {
      turn(bones[name], up, round / spine.length);
      turn(bones[name], side, bent / spine.length);
    }
    hold?.();
    // What the walk has the face do gives way to whoever is looked at.
    // A conversation has already supplied the listener's own nod.
    const listening = said && turned.nod && plan.responses[i].some(r => r.kind === 'listen' && t >= r.at && t < r.until);
    const face = head[0] - round + (frame.walking ? free * (way - yaw) / DEG : 0);
    side.set(cos(yaw - head[0] * DEG), 0, sin(yaw - head[0] * DEG));
    ahead.set(-side.z, 0, side.x);
    for (const [name, share] of Object.entries(neck)) {
      turn(bones[name], up, share * face);
      turn(bones[name], side, share * (head[1] - (listening ? turned.nod : 0) - bent + (laugh ? laugh.bend + laugh.nod : 0)));
      turn(bones[name], ahead, -share * calm * tilt);
    }
    if (round && swings) solveArmClearance(human.skeleton, { swing: 1 });
    return keep();
  };
  const arms = said?.spans.length ? reaches(human, said.spans, stand, () => wrists) : null;
  function drawAt(seconds, state) {
    const t = whileThere(track, seconds), reach = arms?.at(t), { at, frame } = stand(t, state);
    reach?.solve(t);
    const { turned, yaw } = at;
    if (!turned) return frame;
    const { free, eyes: look, looksAt } = turned;
    laid?.(t, side => Math.max(frame.handUse?.share[side] ?? 0, said?.arm(side, t) ?? 0));
    if (human.look && free > 0) {
      const there = looksAt !== null && trackAt(plan.people[looksAt], t);
      bones.eye_l.getWorldPosition(middle).add(bones.eye_r.getWorldPosition(new Vector3())).multiplyScalar(.5);
      const far = there ? hypot(there.x - middle.x, there.z - middle.z) : 2, angle = yaw - look[0] * DEG;
      const target = new Vector3(middle.x - far * sin(angle), middle.y - far * tan(look[1] * DEG), middle.z + far * cos(angle));
      frame.gaze = human.look({ eyes: frame.pose?.eyes, gaze: { target, weight: free, headWeight: 0 } }).gaze;
      human.updateOptics?.(human.state?.pose ?? frame.pose ?? {}, frame.gaze);
    }
    return { ...frame, ...turned, speaks: plan.turns.some(({ speaker, at, until }) => speaker === i && at <= t && t < until) };
  }
  return Object.assign(drawAt, { prepare: async options => arms?.prepare(options) });
}
