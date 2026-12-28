import { Matrix4, Quaternion, Vector3 } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { looseCurl } from '../shared/finger-coupling.mjs';
import { expectOptions } from '../shared/options.mjs';
import { chestTurn, pointingPlace, sampleHand } from './conversation-gesture.mjs';
import { looseArm, measureLap, restFrame } from './conversation-hands.mjs';
import { sampleConversation } from './conversation.mjs';
import { conversationEase, lastAt } from './conversation-timing.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { sampleEyeLife } from './portrait-attention.mjs';

const sides = ['l', 'r'];
const DEG = Math.PI / 180, Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const digits = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const lerp = (a, b, weight) => a + weight * (b - a);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const vector = values => new Vector3().fromArray(values);
const worldPoint = object => object.getWorldPosition(new Vector3());

/** Measure a figure after posing it on the support where it will talk. */
export function measureConversationRig(figure) {
  const { bones, root } = figure;
  const forward = Z.clone().applyQuaternion(root.getWorldQuaternion(new Quaternion()));
  forward.y = 0;
  if (forward.lengthSq() < 1e-8) forward.copy(Z);
  forward.normalize();
  const left = Y.clone().cross(forward);
  const arms = Object.fromEntries(sides.map(side => {
    const shoulder = worldPoint(bones['upperarm_' + side]), elbow = worldPoint(bones['lowerarm_' + side]);
    const upper = shoulder.distanceTo(elbow);
    return [side, { shoulder: shoulder.toArray(), length: upper + elbow.distanceTo(worldPoint(bones['hand_' + side])), upper }];
  }));
  const eye = worldPoint(bones.eye_l).lerp(worldPoint(bones.eye_r), .5).toArray();
  const pose = figure.state?.pose;
  const seated = Boolean(pose?.seat || pose?.base === 'floor_sit');
  // Hands move with the chest, so their goals are stored in its frame.
  const inverse = bone => bone?.matrixWorld.clone().invert().toArray(), chest = inverse(bones.spine_03);
  const rig = { eye, arms, forward: forward.toArray(), left: left.toArray(), seated, chest };
  // Hands that lie together go along with the belly.
  if (!seated && bones.spine_02) Object.assign(rig, { scale: arms.l.length / .54, fold: { hip: worldPoint(bones.pelvis).toArray(), belly: inverse(bones.spine_02) } });
  const lap = measureLap(figure);
  return lap ? { ...rig, lap } : rig;
}

const { relaxed, fist, open, flat, spread, tip_pinch: pinched } = Object.fromEntries(Object.entries(HANDSHAPES).map(([name, { angles }]) => [name, angles]));
const controls = Object.fromEntries(digits.map(digit => [digit, [...new Set([relaxed, fist, open, flat, spread, pinched].flatMap(shape => Object.keys(shape[digit])))]]));

// Finger angles from the reach of each digit, the spread and the pinch. A finger
// that does nothing of its own follows the wrist, which bends to the palm here.
function handShape(pose) {
  const wide = pose[11], pinch = pose[12], angles = {}, curl = looseCurl(-pose[4]);
  digits.forEach((digit, i) => {
    const reach = pose[6 + i], out = angles[digit] = {}, held = i < 2 ? pinch : .35 * pinch;
    for (const key of controls[digit]) {
      const at = shape => shape[digit][key] ?? 0;
      let value = reach < 0 ? lerp(at(relaxed), at(fist), Math.min(1, -reach)) : lerp(at(relaxed), at(open), Math.min(1, reach));
      if (reach > 1) value = lerp(value, at(flat), Math.min(1, (reach - 1) / .3));
      if (wide > 0) value = lerp(value, at(spread), wide * Math.max(0, Math.min(1, reach)));
      if (i && curl[key]) value += curl[key] * Math.max(0, 1 - Math.abs(reach));
      out[key] = held > 0 ? lerp(value, at(pinched), Math.min(1, held)) : value;
    }
  });
  return { type: 'angles', angles };
}

// Turn a pose in arm lengths into a wrist, a palm and fingers in the world.
function wristOf(pose, side, rig, t, seed) {
  const { length, shoulder, upper = .53 * length } = rig.arms[side], [out, height, ahead, turned, bent, bend] = pose;
  // A hand in the air is never quite still.
  const stir = k => sampleMotorNoise(t, { seed, channel: (side === 'l' ? 210 : 220) + k, slowest: .16, fastest: 1.3 }).value;
  const roll = turned + 3 * stir(2), flex = bent + 2.5 * stir(3);
  const forward = vector(rig.forward), outward = vector(rig.left).multiplyScalar(side === 'l' ? 1 : -1);
  // Seated hands stay clear of the lap.
  const up = rig.seated && height < -.5 ? -.5 - .08 * (1 - Math.exp((height + .5) / .08)) : height;
  const origin = vector(shoulder), arm = outward.clone().multiplyScalar(out).addScaledVector(Y, up).addScaledVector(forward, ahead);
  arm.addScaledVector(outward, .012 * stir(0)).addScaledVector(Y, .015 * stir(1)).multiplyScalar(length);
  const reach = clamp(arm.length(), .2 * length, .985 * length);
  arm.setLength(reach);
  // Where the elbow hangs: below the line to the wrist, a little out and back.
  const lower = length - upper, along = clamp((upper * upper + reach * reach - lower * lower) / (2 * reach), -upper, upper);
  const axis = arm.clone().normalize(), pole = Y.clone().negate().addScaledVector(outward, .4).addScaledVector(forward, -.3);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  const forearm = arm.clone().addScaledVector(axis, -along).addScaledVector(pole, -Math.sqrt(Math.max(0, upper * upper - along * along))).normalize();
  // Turn the hand as a whole with the forearm, then about it, then at the wrist.
  const carry = new Quaternion().setFromUnitVectors(forward, forearm);
  const inner = outward.clone().negate().applyQuaternion(carry), over = Y.clone().applyQuaternion(carry);
  const c = Math.cos(roll * DEG), s = Math.sin(roll * DEG);
  const palm = inner.clone().multiplyScalar(c).addScaledVector(over, s), thumb = over.multiplyScalar(c).addScaledVector(inner, -s);
  const fingers = forearm.clone().multiplyScalar(Math.cos(flex * DEG)).addScaledVector(palm, Math.sin(flex * DEG)).addScaledVector(thumb, Math.sin(bend * DEG));
  return { position: origin.add(arm), palmNormal: palm.multiplyScalar(Math.cos(flex * DEG)).addScaledVector(forearm, -Math.sin(flex * DEG)), fingerDir: fingers.normalize() };
}

// The hand that points stays on its target while the trunk moves.
function pointAt(g, side, rig, t) {
  const { length, shoulder } = rig.arms[side], forward = vector(rig.forward), outward = vector(rig.left).multiplyScalar(side === 'l' ? 1 : -1);
  const inWorld = ([out, up, ahead]) => outward.clone().multiplyScalar(out).addScaledVector(Y, up).addScaledVector(forward, ahead);
  const ray = vector(g.target).sub(vector(shoulder)).divideScalar(length);
  const { place, way } = pointingPlace([ray.dot(outward), ray.y, ray.dot(forward)], conversationEase((t - g.stroke) / (g.apex - g.stroke)), rig.seated);
  const position = inWorld(place).multiplyScalar(length).add(vector(shoulder)), arm = inWorld(way), fingerDir = vector(g.target).sub(position);
  // With the palm down the index finger lies on the inner side of the wrist.
  if (g.style !== 'open') fingerDir.addScaledVector(new Vector3().crossVectors(Y, fingerDir).normalize(), side === 'l' ? .07 * length : -.07 * length);
  fingerDir.normalize();
  // A wrist bends only so far.
  const bent = arm.angleTo(fingerDir);
  if (bent > 1) fingerDir.copy(arm.applyQuaternion(new Quaternion().slerp(new Quaternion().setFromUnitVectors(arm, fingerDir), 1 / bent)));
  const palmNormal = outward.multiplyScalar(-.55).addScaledVector(Y, g.style === 'open' ? .88 : -.88)
    .applyQuaternion(new Quaternion().setFromUnitVectors(forward, fingerDir));
  return { position: position.toArray(), palmNormal: palmNormal.toArray(), fingerDir: fingerDir.toArray() };
}

// How far a hand points, 0 to 1. A hand that comes from rest or goes back to
// rest points all the way, and its claim fades instead. In the plan the wrist
// already goes to where it has to point, as far as the plan knows that. The
// share makes up for the rest, at about 1 m/s.
function pointingShares(person, side, rig) {
  const own = person.gestures.filter(g => g.hand === side || g.support?.hand === side);
  return own.flatMap((g, i) => {
    if (g.kind !== 'point') return [];
    const span = person.hands[side].find(({ from, to }) => g.apex >= from && g.apex <= to);
    const before = own[i - 1], after = own[i + 1], fresh = !before || before.apex < span.from, last = !after || after.apex > span.to;
    const off = t => wristOf(sampleHand(span, t), side, rig, t, person.id).position.distanceTo(vector(pointAt(g, side, rig, t).position));
    const needs = (from, to, t) => clamp(1.9 * off(t), .4 * (to - from), to - from);
    return [{ g, from: fresh ? span.from : g.stroke - needs(g.from, g.stroke, g.stroke), up: fresh ? null : g.stroke,
      down: last ? null : g.release, to: last ? span.to : g.release + needs(g.release, after.stroke, g.release) }];
  });
}

// The eyes jump from one eye of the other person to the other and to the mouth.
function fixate(target, eye, t, seed) {
  const { yaw, pitch } = sampleEyeLife(t, { seed }).eyes, ray = vector(target).sub(vector(eye)).applyAxisAngle(Y, 2 * yaw * DEG);
  ray.y -= ray.length() * Math.tan((3 * pitch + .6) * DEG);
  return ray.add(vector(eye)).toArray();
}

function aimAt(look, eye, eyes, rig) {
  if (look.target) return look.target;
  const target = look.ahead ? rig && vector(rig.eye).addScaledVector(vector(rig.forward), 2.4).toArray() : eyes[look.person];
  if (!target || !look.aside) return target;
  const ray = vector(target).sub(vector(eye)).applyAxisAngle(Y, look.aside * DEG);
  ray.y -= ray.length() * Math.tan(look.down * DEG);
  return ray.add(vector(eye)).toArray();
}

// Seconds in which the chest at least turns back from a target.
const TURN_BACK = .72;

function bodyFrame(points, t, rig, { head: { ...head }, brows, lids, lips, face, breath, trunk, shrug }) {
  const joints = { head }, morphs = { ...brows, ...lids, ...lips };
  for (const [key, weight] of Object.entries(face)) morphs[key] = Math.max(morphs[key] ?? 0, weight);
  let { lean, twist, side } = trunk;
  lean -= 1.35 * breath;
  if (breath) morphs.expr_nostril_flare = .11 * breath;
  if (shrug) {
    head.tilt += 4.2 * shrug;
    head.pitch -= 3 * shrug;
    morphs.expr_brow_raise = Math.max(morphs.expr_brow_raise, .43 * shrug);
  }

  // The chest turns to a target before the wrist's claim takes the arm, and back
  // from it while the next gesture or the turn to the next target begins.
  if (rig) for (const point of points) {
    const back = Math.max(point.to, point.release + TURN_BACK);
    if (t < point.bodyFrom || t >= back) continue;
    const delta = vector(point.target).sub(vector(rig.eye));
    const yaw = Math.atan2(delta.dot(vector(rig.left)), delta.dot(vector(rig.forward))) / DEG;
    const gain = conversationEase((t - point.bodyFrom) / (point.apex - point.bodyFrom)) *
      (1 - conversationEase((t - point.release) / (back - point.release)));
    twist += chestTurn(yaw) * gain;
    lean += 2.3 * gain;
  }
  joints.spine = { lean, twist, side };
  joints.clavicle_l = { lift: 1.6 * breath + 8.2 * shrug, protract: 1.3 * shrug };
  joints.clavicle_r = { lift: 1.6 * breath + 9 * shrug, protract: 1.6 * shrug };
  return { joints, morphs };
}

// The changes of rest that can be seen as planned. One that something else would
// uncover does not take place.
function openRests(person, spans) {
  const covers = (side, t) => spans[side].some(({ up, down }) => t >= up - 1e-6 && t <= down + 1e-6);
  let now = person.rest;
  return [now, ...person.rests.filter(rest => {
    const takes = sides.every(side => rest.over === now.over && rest[side] === now[side] && !rest.over || covers(side, rest.at));
    if (takes) now = rest;
    return takes;
  })];
}

// The parts of a hand's stay in the air that something else leaves free. The
// hand is back before a quiet stretch starts and leaves after it ends.
function openSpans(spans, side, quiet) {
  let out = spans.map(({ from, up, down, to }) => ({ from, up, down, to }));
  for (const { from, to, hands = sides } of quiet) {
    if (!(Number.isFinite(from) && to >= from) || !hands.every(hand => sides.includes(hand))) throw new RangeError('Expected quiet stretches as { from, to, hands }');
    if (!hands.includes(side)) continue;
    out = out.flatMap(span => span.to <= from || span.from >= to ? [span] : [
      { ...span, down: Math.min(span.down, from - .75), to: Math.min(span.to, from) },
      { ...span, from: Math.max(span.from, to), up: Math.max(span.up, to + .75) },
    ].filter(part => part.down > part.up));
  }
  return out;
}

/**
 * Add a participant's tracks to an existing mixer. Pass the returned layer
 * frames to idle.sample or mixer.mix. Keep held props in the same mixer.
 * `quiet: [{ from, to, hands: ['l', 'r'] }]` keeps gestures out of a stretch.
 */
export function claimConversation(mixer, plan, id, options = {}) {
  expectOptions(options, ['rig', 'eyes', 'priority', 'name', 'quiet'], 'option for the layers of a conversation');
  const { rig, eyes = {}, priority = 1, name = 'conversation', quiet = [] } = options;
  if (!Object.hasOwn(plan.participants, id)) throw new RangeError('Unknown participant ' + id);
  const person = plan.participants[id];
  // Several layers read the same moment.
  let moment, latest;
  const sample = t => t === moment ? latest : (latest = sampleConversation(plan, id, moment = t));
  const body = name + ':body', hands = name + ':hands', gaze = name + ':look', blink = name + ':blink';
  const points = person.gestures.filter(({ kind }) => kind === 'point');
  const pointing = Object.fromEntries(sides.map(side => [side, rig?.arms[side] ? pointingShares(person, side, rig) : []]));

  function target(side, t) {
    const now = person.hands[side], n = lastAt(now, t);
    if (n < 0) return null;
    const pose = sample(t).hands[side]?.pose ?? sampleHand(now[n], t), { position, palmNormal, fingerDir } = wristOf(pose, side, rig, t, id);
    // Whoever walks about brings the rig along, so read it anew.
    const chest = rig.chest && new Matrix4().fromArray(rig.chest);
    const aim = { grasp: handShape(pose) };
    if (chest) Object.assign(aim, { frame: 'spine_03', position: position.applyMatrix4(chest).toArray(),
      palmNormal: palmNormal.transformDirection(chest).toArray(), fingerDir: fingerDir.transformDirection(chest).toArray() });
    else Object.assign(aim, { position: position.toArray(), palmNormal: palmNormal.toArray(), fingerDir: fingerDir.toArray() });
    // Two targets in a row overlap: the next one blends in over what is left of the last.
    return pointing[side].reduce((below, { g, from, up, down, to }) => {
      if (t < from || t >= to) return below;
      const share = (up === null ? 1 : conversationEase((t - from) / (up - from))) * (down === null ? 1 : 1 - conversationEase((t - down) / (to - down)));
      const goal = { ...pointAt(g, side, rig, t), grasp: aim.grasp };
      return share === 1 ? goal : share ? { ...goal, share, over: { ...below, weight: 1 } } : below;
    }, aim);
  }

  const layers = {
    [body]: t => bodyFrame(points, t, rig, sample(t)),
    [blink]: t => ({ morphs: { blink: sample(t).blink } }),
    [hands]: t => {
      if (!rig) return {};
      const targets = {};
      for (const side of sides) {
        const goal = rig.arms[side] && target(side, t);
        if (goal) targets['hand_' + side] = goal;
      }
      return { hands: targets };
    },
  };
  mixer.layer(body, { mode: 'add', priority: priority + .5 });
  const faceChannels = new Set(person.responses.flatMap(response => Object.keys(response.face)));
  mixer.claim(body, { channels: ['head', 'spine', 'clavicle_l', 'clavicle_r', 'expr_brow_raise', 'expr_brow_furrow',
    'expr_inner_brow_raise', 'expr_nostril_flare', 'expr_upper_lid_raise', 'expr_lid_tighten', 'expr_lip_part', ...faceChannels],
    at: plan.from, until: plan.to, fadeIn: 0, fadeOut: 1.4 });
  mixer.layer(blink, { priority });
  mixer.claim(blink, { channels: ['blink'], at: plan.from, until: plan.to });
  mixer.layer(hands, { priority });
  const spans = Object.fromEntries(sides.map(side => [side, openSpans(person.hands[side], side, quiet)]));
  if (rig) for (const side of sides) for (const { from, up, down, to } of spans[side]) {
    mixer.claim(hands, { channels: ['hand_' + side], at: from, until: down, fadeIn: up - from, fadeOut: to - down });
  }

  // Under the gestures the hands rest: on the lap, together, or loose at the side.
  const free = sides.filter(side => !person.occupied.includes(side));
  if (rig?.lap || rig?.fold) {
    const rests = openRests(person, spans), resting = name + ':rest';
    const frames = rests.map((rest, i) => (rig.lap || rest.over) && resting + ':' + i);
    mixer.layer(resting, { priority: priority - .5, frames: frames.filter(Boolean) });
    rests.forEach((rest, i) => {
      const frame = frames[i], first = !i, last = i === rests.length - 1;
      if (!frame) return;
      layers[frame] = t => restFrame(rig, rest, t, id);
      // A hand on the lap changes its place only in the air, so it lies in the
      // first one from the start and stays in the last.
      mixer.claim(resting, { frame, channels: free.map(side => 'hand_' + side), at: first ? plan.from - 2 : rest.at,
        until: !last ? rests[i + 1].at : rig.lap ? undefined : plan.to + 2, fadeIn: first && !rig.lap ? .8 : 0, fadeOut: last && !rig.lap ? 1.4 : 0 });
    });
    if (rig.fold) {
      const loose = name + ':loose';
      layers[loose] = t => ({ joints: Object.assign({}, ...free.map(side => looseArm(side, person, t))) });
      mixer.layer(loose, { mode: 'add', priority: priority - .5 });
      mixer.claim(loose, { channels: free.map(side => 'arm_' + side), at: plan.from - 2, until: plan.to, fadeIn: .8, fadeOut: 1.4 });
    }
  }

  const targets = Object.fromEntries(Object.values(plan.participants).map(p => [p.id, p.eye]));
  Object.assign(targets, eyes);
  const eye = rig?.eye ?? person.eye, frames = [];
  if (eye) for (const look of person.looks) {
    const target = aimAt(look, eye, targets, rig);
    if (!target) continue;
    const frame = gaze + ':' + frames.length;
    frames.push({ frame, look });
    const headShare = look.aside ? .45 : .83;
    layers[frame] = look.target ? { gaze: { target, headShare } } : t => ({ gaze: { target: fixate(target, eye, t, id), headTarget: target, headShare } });
  }
  mixer.layer(gaze, { priority, frames: frames.map(({ frame }) => frame) });
  for (const { frame, look } of frames) {
    const first = look.from, width = look.to - first;
    const options = { frame, until: look.to, priority: priority + look.priority * .085 };
    mixer.claim(gaze, { ...options, channels: ['gaze'], at: first, fadeIn: Math.min(.09, width * .5), fadeOut: .1 });
    mixer.claim(gaze, { ...options, channels: ['head'], at: first + Math.min(.055, width * .2),
      fadeIn: Math.min(.42, width * .7), fadeOut: .46 });
  }
  return layers;
}
