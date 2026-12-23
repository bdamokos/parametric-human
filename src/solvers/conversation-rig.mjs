import { Quaternion, Vector3 } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { sampleConversation } from './conversation.mjs';
import { conversationEase, lastAt } from './conversation-timing.mjs';

const sides = ['l', 'r'];
const DEG = Math.PI / 180, Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const starts = {
  thumb: ['thumb', 'index', 'middle', 'ring', 'pinky'],
  index: ['index', 'middle', 'ring', 'pinky', 'thumb'],
  pinky: ['pinky', 'ring', 'middle', 'index', 'thumb'],
};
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
    const length = shoulder.distanceTo(elbow) + elbow.distanceTo(worldPoint(bones['hand_' + side]));
    return [side, { shoulder: shoulder.toArray(), length }];
  }));
  const eye = worldPoint(bones.eye_l).lerp(worldPoint(bones.eye_r), .5).toArray();
  const pose = figure.state?.pose;
  const seated = Boolean(pose?.seat || pose?.base === 'floor_sit');
  return { eye, arms, forward: forward.toArray(), left: left.toArray(), seated };
}

function shapeBetween(a, b, weightOf) {
  return Object.fromEntries(Object.keys(a).map(digit => {
    const weight = weightOf(digit);
    return [digit, Object.fromEntries(Object.keys(a[digit]).map(control =>
      [control, lerp(a[digit][control], b[digit][control] ?? 0, weight)]))];
  }));
}

function handShape(g, countFrom) {
  if (g.kind === 'beat' || g.kind === 'present' || g.style === 'open') {
    const opening = g.kind === 'beat' ? .22 + .40 * g.extension : .54 + .23 * g.extension;
    if (g.kind === 'beat' && g.compact) {
      return { type: 'angles', angles: shapeBetween(HANDSHAPES.relaxed.angles, HANDSHAPES.fist.angles, () => .20 + .29 * g.extension) };
    }
    return { type: 'angles', angles: shapeBetween(HANDSHAPES.relaxed.angles, HANDSHAPES.open.angles, () => opening) };
  }
  const closed = HANDSHAPES.fist.angles, open = HANDSHAPES.flat.angles;
  if (!g.count) return { type: 'angles', angles: shapeBetween(closed, open, digit => digit === 'index' ? 1 : 0) };
  const { from, to, weight } = g.count, digits = starts[countFrom];
  return { type: 'angles', angles: shapeBetween(closed, open, digit => {
    const i = digits.indexOf(digit);
    return lerp(Number(i < from), Number(i < to), weight);
  }) };
}

function wrist(g, person, rig) {
  const { hand, extension, size } = g, side = hand === 'l' ? 1 : -1;
  const { length, shoulder } = rig.arms[hand];
  const forward = vector(rig.forward), outward = vector(rig.left).multiplyScalar(side);
  const origin = vector(shoulder);
  const reach = origin.clone(), down = -.49 + .19 * g.height;
  const power = clamp(.65 * size, 0, .85);
  reach.addScaledVector(outward, length * (.04 + g.sweep * .17));
  reach.addScaledVector(forward, length * (.38 + power * .24));
  reach.y += length * down;

  let fingerDir, palmNormal;
  if (g.kind === 'point') {
    const target = vector(g.target), ray = target.clone().sub(origin);
    if (ray.lengthSq() < 1e-8) ray.copy(forward);
    const stop = origin.clone().addScaledVector(ray.clone().normalize(), Math.min(ray.length() * .83, length * (.87 + .07 * power)));
    // Transport the arm during preparation. The accented stroke is the
    // short final extension, even for a target on the far side of the body.
    reach.lerp(stop, .83 + .17 * extension);
    fingerDir = target.sub(reach);
    if (fingerDir.lengthSq() < 1e-8) fingerDir.copy(forward);
    fingerDir.normalize();
    // Transport the palm with the pointing axis so changing elevation
    // doesn't switch between two wrist orientations.
    palmNormal = outward.clone().multiplyScalar(-.55).addScaledVector(Y, g.style === 'open' ? .88 : -.88);
    palmNormal.applyQuaternion(new Quaternion().setFromUnitVectors(forward, fingerDir));
  } else if (g.kind === 'count') {
    reach.y += length * (.075 + .20 * extension + .045 * (g.count?.beat ?? 0));
    reach.addScaledVector(forward, -.06 * length);
    fingerDir = Y.clone().addScaledVector(outward, .24 + g.swivel * .27).addScaledVector(forward, .18);
    palmNormal = forward;
  } else if (g.kind === 'present') {
    reach.y += length * .09 * extension;
    reach.addScaledVector(outward, length * (.16 + .14 * power) * extension);
    reach.addScaledVector(forward, length * .14 * extension);
    palmNormal = Y.clone().addScaledVector(outward, .22);
    fingerDir = forward.clone().addScaledVector(outward, .45 + .40 * g.sweep);
  } else {
    // Lift to prepare, then move down and out on the accented vowel.
    reach.y += length * power * (.18 - .32 * extension);
    reach.addScaledVector(forward, length * power * .21 * extension);
    reach.addScaledVector(outward, length * power * g.sweep * .34 * extension);
    fingerDir = forward.clone().addScaledVector(outward, .15 + g.sweep * .45);
    fingerDir.y = .14 - .44 * extension;
    palmNormal = outward.clone().negate().addScaledVector(Y, .22 + g.swivel * .80);
  }
  if (rig.seated && g.kind !== 'point') {
    // Transport the wrist above the lap before turning an upturned or
    // sideways palm. Rotate it back while the wrist is still above the lap.
    reach.y += length * (.16 - .09 * extension);
    const turn = conversationEase((g.active - .31) / .62);
    if (turn < 1) {
      const palmDown = Y.clone().negate();
      const rotation = new Quaternion().setFromUnitVectors(palmDown, palmNormal.normalize());
      palmNormal.copy(palmDown).applyQuaternion(new Quaternion().slerp(rotation, turn));
      fingerDir.lerp(forward.clone().addScaledVector(outward, .24), 1 - turn);
    }
  }
  return {
    position: reach.toArray(), palmNormal: palmNormal.normalize().toArray(), fingerDir: fingerDir.normalize().toArray(),
    grasp: handShape(g, person.countFrom), swivelBias: .35 * g.swivel,
  };
}

function aimAt(look, eye, eyes) {
  if (look.target) return look.target;
  const target = eyes[look.person];
  if (!target || !look.aside) return target;
  const ray = vector(target).sub(vector(eye)).applyAxisAngle(Y, look.aside * DEG);
  ray.y -= ray.length() * Math.tan(look.down * DEG);
  return ray.add(vector(eye)).toArray();
}

function bodyFrame(person, t, rig, { head, brows, lids, face, breath, gesture, trunk }) {
  const joints = { head }, morphs = { ...brows, ...lids };
  for (const [key, weight] of Object.entries(face)) morphs[key] = Math.max(morphs[key] ?? 0, weight);
  let { lean, twist, side } = trunk, shrug = 0;
  lean -= 1.35 * breath;
  if (breath) morphs.expr_nostril_flare = .11 * breath;

  if (gesture && gesture.kind !== 'point') {
    const { active, extension, size, kind, hand } = gesture;
    const sign = hand === 'l' ? 1 : -1, stroke = size * extension;
    if (kind === 'shrug') {
      shrug = (2 * active + 7 * extension) * size;
      head.tilt += 4.2 * stroke;
      head.pitch -= 3 * stroke;
      morphs.expr_brow_raise = Math.max(morphs.expr_brow_raise, .43 * stroke);
    } else {
      lean += 3.3 * stroke - .9 * active;
      twist += 6.8 * sign * stroke;
      side -= sign * (1.25 * active + 1.9 * stroke);
    }
  }

  // This window begins before the wrist's claim takes the arm.
  const next = person.gestures[lastAt(person.gestures, t) + 1];
  const point = [gesture, next].find(g => g?.kind === 'point' && t >= g.bodyFrom && t <= g.to);
  if (rig && point) {
    const delta = vector(point.target).sub(vector(rig.eye));
    const yaw = Math.atan2(delta.dot(vector(rig.left)), delta.dot(vector(rig.forward))) / DEG;
    const gain = conversationEase((t - point.bodyFrom) / (point.apex - point.bodyFrom)) *
      (1 - conversationEase((t - point.release) / (point.to - point.release)));
    twist += clamp(yaw * .29, -23, 23) * gain;
    lean += 2.3 * gain;
  }
  joints.spine = { lean, twist, side };
  joints.clavicle_l = { lift: 1.6 * breath + shrug * .91, protract: shrug * .15 };
  joints.clavicle_r = { lift: 1.6 * breath + shrug, protract: shrug * .18 };
  return { joints, morphs };
}

/**
 * Add a participant's tracks to an existing mixer. Pass the returned layer
 * frames to idle.sample or mixer.mix. Keep held props in the same mixer.
 */
export function claimConversation(mixer, plan, id, { rig, eyes = {}, priority = 1, name = 'conversation' } = {}) {
  if (!Object.hasOwn(plan.participants, id)) throw new RangeError('Unknown participant ' + id);
  const person = plan.participants[id];
  const sample = t => sampleConversation(plan, id, t);
  const body = name + ':body', hands = name + ':hands', gaze = name + ':look';
  const layers = {
    [body]: t => bodyFrame(person, t, rig, sample(t)),
    [hands]: t => {
      const { gesture } = sample(t);
      if (!gesture?.hand || !rig) return {};
      const targets = { ['hand_' + gesture.hand]: wrist(gesture, person, rig) };
      if (gesture.support) {
        const { hand, size } = gesture.support;
        const support = { ...gesture, hand, size, extension: gesture.extension * .57,
          sweep: gesture.sweep * -.56, height: gesture.height - .85 };
        targets['hand_' + hand] = wrist(support, person, rig);
      }
      return { hands: targets };
    },
  };
  mixer.layer(body, { mode: 'add', priority: priority + .5 });
  const faceChannels = new Set(person.responses.flatMap(response => Object.keys(response.face)));
  mixer.claim(body, { channels: ['head', 'spine', 'clavicle_l', 'clavicle_r', 'expr_brow_raise', 'expr_brow_furrow',
    'expr_inner_brow_raise', 'expr_nostril_flare', 'expr_upper_lid_raise', 'expr_lid_tighten', ...faceChannels],
    at: plan.from, until: plan.to, fadeIn: 0, fadeOut: 0 });
  mixer.layer(hands, { priority });
  if (rig) for (const g of person.gestures) if (g.hand) {
    mixer.claim(hands, { channels: ['hand_' + g.hand], at: g.from, until: g.release,
      fadeIn: g.stroke - g.from, fadeOut: g.to - g.release });
    if (g.support) {
      const lag = .075;
      mixer.claim(hands, { channels: ['hand_' + g.support.hand], at: g.from + lag, until: g.release,
        fadeIn: g.stroke - g.from + lag, fadeOut: .80 * (g.to - g.release) });
    }
  }

  const targets = Object.fromEntries(Object.values(plan.participants).map(p => [p.id, p.eye]));
  Object.assign(targets, eyes);
  const eye = rig?.eye ?? person.eye, frames = [];
  if (eye) for (const look of person.looks) {
    const target = aimAt(look, eye, targets);
    if (!target) continue;
    const frame = gaze + ':' + frames.length;
    frames.push({ frame, look });
    layers[frame] = { gaze: { target, headShare: look.aside ? .34 : .83 } };
  }
  mixer.layer(gaze, { priority, frames: frames.map(({ frame }) => frame) });
  for (const { frame, look } of frames) {
    const first = look.from, width = look.to - first;
    const options = { frame, until: look.to, priority: priority + look.priority * .085 };
    mixer.claim(gaze, { ...options, channels: ['gaze'], at: first, fadeIn: Math.min(.09, width * .5), fadeOut: .13 });
    mixer.claim(gaze, { ...options, channels: ['head'], at: first + Math.min(.055, width * .2),
      fadeIn: Math.min(.24, width * .7), fadeOut: .26 });
  }
  return layers;
}
