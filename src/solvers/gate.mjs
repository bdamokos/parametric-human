// A card, phone or watch held to the reader of a ticket gate on the way through.
// The walk goes on underneath. The hand leaves its swing, rests on the reader
// while the body passes, and falls back into the swing.
import { CatmullRomCurve3, MathUtils, Quaternion, Vector3 } from 'three';

import { isAdult } from '../shared/grown.mjs';
import { createMotionComposer } from './composer.mjs';
import { planFootsteps, sampleHips } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { contactSkin, devicePoints, meshPoints, support, transformPoints } from './kiosk-contact.mjs';
import { kioskGrip } from './kiosk-grip.mjs';
import { ease } from './motion-regions.mjs';
import { rigFor } from './locomotion-rig.mjs';
import { handModel } from '../shared/hand-model.mjs';

const { clamp, degToRad } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z), at = bone => bone.getWorldPosition(v());
const X = v(1, 0, 0), Y = v(0, 1, 0), Z = v(0, 0, 1), NONE = v(0, 0, 0);
const turn = (axis, degrees) => new Quaternion().setFromAxisAngle(axis, degToRad(degrees));
// The device lies this far above the reader, in metres.
const GAP = .001;
// Seconds: the hand on its way there and back, the reader's answer, a wing swinging.
const THERE = .72, BACK = .68, ANSWER = .16, SWING = .38;
const FOREARM = .04, OFF = .0004, OUTER = 100;
const OPTIONS = ['props', 'hand', 'yaw', 'position', 'before', 'after', 'speed', 'hold', 'pause', 'gaze', 'walker', 'mood', 'seed'];

function finite(value, name, least, most) {
  if (!Number.isFinite(value)) throw TypeError('Expected a finite gate ' + name);
  if (value < least || value > most) throw RangeError(`Expected gate ${name} from ${least} to ${most}`);
  return value;
}

// Ways to lay the device on the reader, in a frame with +Z into the reader and
// +Y up along its face: how far the near end is lifted, where it points, which face.
function presentations(mode) {
  const faces = mode === 'card' ? [0, 180] : mode === 'phone' ? [180] : [0];
  const pitches = mode === 'watch' ? [0, 8, -8, 16, -16] : mode === 'phone' ? [8, 18, 30, 42, 55] : [6, 12, 20, 30, 42];
  return pitches.flatMap(pitch => [0, 15, -15, 30, -30, 45, -45, 65, -65, 85, -85].flatMap(heading => faces.map(face =>
    ({ pitch, turn: turn(Z, heading).multiply(turn(X, pitch)).multiply(turn(Y, face)) }))));
}

// Trunk turned, bent and leaning in degrees and hips moved in metres, the least first.
const EFFORTS = [{ turn: 5, bend: 5 }, { turn: 14, bend: 8, side: 2, shift: .02 }, { turn: 26, bend: 11, side: 5, shift: .045 }, { turn: 40, bend: 15, side: 9, shift: .08 }];
// What a wrist and a forearm feel of a position. They stop at about 70, 25 and 85 degrees.
const strain = ({ wristFlex, wristDeviation, pronation, elbowFlex }) => .25 * (wristFlex / 1.2) ** 2 + .4 * (wristDeviation / .4) ** 2 + .3 * (pronation / 1.2) ** 4 + .3 * Math.max(0, .5 - elbowFlex);

// How deep a point is inside a box, in metres.
const inside = ([low, high], p, room) => Math.max(0, Math.min(...['x', 'y', 'z'].flatMap((axis, i) => [p[axis] - low[i] + room, high[i] - p[axis] + room])));

/**
 * Walk through a gate and tap on the way. Lengths are metres, times seconds,
 * `yaw` radians about +Y. `position` is the origin of the gate on the floor.
 * With a `pause` the person stops beside the reader for the tap.
 */
export function createGateTap(human, options = {}) {
  for (const key in options) if (!OPTIONS.includes(key)) throw TypeError(`Unknown gate option "${key}". Expected one of: ` + OPTIONS.join(', '));
  const { props, yaw = 0, position = [0, 0, 0], before = 2.8, after = 2.8, speed, hold = .3, pause = 0, gaze = 1, walker, mood, seed = 0 } = options;
  if (!props?.reader?.root?.isObject3D) throw TypeError('Expected gate props from createGateProps');
  if (props.disposed) throw Error('Gate props have been disposed');
  if (!isAdult(human) || typeof human.setPose !== 'function') throw TypeError('A gate tap requires an assembled adult');
  if (human.disposed) throw Error('The adult figure has been disposed');
  const { mode, side } = props, { hand = side } = options;
  if (!['left', 'right'].includes(hand)) throw RangeError('Expected left or right hand');
  finite(yaw, 'yaw', -OUTER, OUTER);
  finite(before, 'before', 1.4, 30);
  finite(after, 'after', 1.4, 30);
  finite(hold, 'hold', .1, .5);
  finite(pause, 'pause', 0, 10);
  finite(gaze, 'gaze', 0, 1);
  const origin = v(...position);
  if (!Number.isFinite(origin.lengthSq())) throw TypeError('Expected a finite gate position');

  const { skeleton } = human, facing = new Quaternion().setFromAxisAngle(Y, yaw), toGate = facing.clone().invert();
  const world = (x, y, z) => v(x, y, z).applyQuaternion(facing).add(origin), local = p => p.clone().sub(origin).applyQuaternion(toGate);
  props.root.position.copy(origin);
  props.root.quaternion.copy(facing);
  const reader = world(...props.position), normal = v(...props.normal).applyQuaternion(facing), into = normal.clone().negate();

  human.setPose({});
  const model = handModel(skeleton, hand[0]), wrist = model.hand, scale = wrist.getWorldScale(v()).x, skin = contactSkin(human, hand[0]);
  const grip = kioskGrip(props, model, scale, skin.hand(), model.measure()), device = grip.root, geometry = meshPoints(device);
  wrist.add(device);
  device.position.copy(grip.position);
  device.quaternion.copy(grip.quaternion);
  device.scale.setScalar(1 / scale);

  // The walk, a little slower beside the reader. Its lengths follow the arm.
  const rig = rigFor(skeleton), arm = (rig[hand].forearm.b.position.length() + rig[hand].hand.b.position.length()) * rig.scale;
  const ahead = (pause ? .52 : .84) * arm, floor = z => { const { x, z: along } = world(0, 0, z); return { x, z: along }; };
  const slow = s => ({ pace: 1 - .2 * Math.exp(-(((s - before) / .7) ** 2)) });
  const k = hand === 'left' ? 1 : -1, toReader = Math.sign(props.position[0]);
  const common = { skeleton, startYaw: -yaw, targetYaw: -yaw, walker, mood, ...speed !== undefined && { speed } };
  for (const key in common) if (common[key] === undefined) delete common[key];
  const first = planFootsteps({ ...common, seed, startPos: floor(-before), targetPos: floor(pause ? -ahead : after), ...!pause && { load: slow } });
  const second = pause ? planFootsteps({ ...common, seed: seed + 1, startPos: floor(-ahead), targetPos: floor(after), leftFoot: first.feet.left, rightFoot: first.feet.right }) : null;
  const locomotion = second ? [{ plan: first, rest: pause + hold }, second] : first;
  // When the hips come by a place of the lane.
  function passing(plan, z) {
    const where = t => local(sampleHips(skeleton, plan, t).position).z;
    let lo = 0, hi = plan.duration;
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (where(mid) < z) lo = mid; else hi = mid; }
    return hi;
  }
  const touch = pause ? first.duration + .12 : passing(first, -ahead), leave = touch + hold + pause;
  const reach = { start: touch - THERE, end: leave + BACK };
  const duration = second ? first.duration + pause + hold + .28 + second.duration : first.duration;
  if (reach.start < 0) throw RangeError('Start further before the gate: the hand needs ' + THERE + ' s to reach the reader');

  const span = { start: reach.start, end: reach.end, fadeIn: THERE, fadeOut: BACK };
  const helping = effort => [
    { channel: 'torso', ...span, goal: { yaw: k * degToRad(effort.turn), pitch: degToRad(effort.bend), roll: toReader * degToRad(effort.side ?? 0) } },
    ...effort.shift ? [{ channel: 'lowerBody', ...span, goal: { lateral: toReader * effort.shift } }] : [],
    ...gaze ? [{ channel: 'gaze', start: touch - 1.15, end: touch + .3, fadeIn: .4, fadeOut: .38, weight: gaze, goal: { target: reader, headWeight: .72 } }] : [],
  ];

  // Lay the device on the reader. What it takes to hold it there is known without
  // the arm: the hand and the device are one rigid thing. Then see which of these
  // ways the arm finds easy, all the time that the body goes by.
  const frame = facing.clone().multiply(turn(X, 90 - props.tilt));
  model.apply(grip.values);
  human.root.updateMatrixWorld(true);
  const own = wrist.getWorldQuaternion(new Quaternion()).invert(), from = at(wrist).negate().applyQuaternion(own);
  const handShape = transformPoints(skin.hand(), own, from), deviceShape = transformPoints(devicePoints(device, geometry), own, from);
  // The antenna of a phone is near its top.
  const middle = v(0, mode === 'phone' ? .045 : 0, 0).applyQuaternion(grip.quaternion).addScaledVector(grip.position, scale), target = reader.clone().addScaledVector(normal, GAP);
  const ways = presentations(mode).flatMap(way => {
    const quaternion = frame.clone().multiply(way.turn).multiply(grip.quaternion.clone().invert());
    const low = support(transformPoints(deviceShape, quaternion, NONE), into, null).depth;
    const buried = support(transformPoints(handShape, quaternion, NONE), into, null).depth - low;
    if (buried > 0) return [];
    const centre = middle.clone().applyQuaternion(quaternion), goal = target.clone().sub(centre.projectOnPlane(normal)).addScaledVector(into, -low);
    return [{ ...way, quaternion, goal, cost: way.pitch * .004 }];
  });
  if (!ways.length) throw RangeError(`This ${mode} cannot lie on the reader without the hand in the way`);
  const { solids } = props, moments = pause ? [touch] : [0, .25, .5, .75, 1].map(u => touch + u * hold);
  const chain = [rig[hand].arm.b.parent.parent, rig[hand].arm.b, rig[hand].forearm.b, rig[hand].hand.b];
  function easiest(effort) {
    const posture = createMotionComposer(human, { locomotion, tasks: helping(effort) }), hips = () => at(rig.pelvis.b);
    let tried = ways.map(way => ({ ...way, off: 0, elbows: [] }));
    for (const moment of moments) {
      posture.pose(moment);
      const centre = hips(), saved = chain.map(b => b.quaternion.clone());
      for (const way of tried) {
        const pose = solveHandChain(skeleton, hand, { position: way.goal, quaternion: way.quaternion }, { spine: false });
        const elbow = local(pose.elbow), end = local(pose.position);
        let hit = 0;
        for (const u of [0, .25, .5, .75, .9]) for (const solid of solids) hit = Math.max(hit, inside(solid, elbow.clone().lerp(end, u), FOREARM * scale));
        way.elbows.push(pose.elbow.clone().sub(centre).applyQuaternion(toGate));
        way.off = Math.max(way.off, pose.positionError + .1 * pose.orientationError);
        way.cost += 40 * pose.positionError + 20 * pose.orientationError + strain(pose) + 30 * hit;
      }
      chain.forEach((b, i) => b.quaternion.copy(saved[i]));
      tried = tried.sort((a, b) => (a.off > OFF) - (b.off > OFF) || a.cost - b.cost).slice(0, 24);
    }
    return tried[0];
  }
  // Whoever cannot reach it from an upright walk turns and leans over.
  let effort, best;
  for (effort of EFFORTS) if ((best = easiest(effort)).off < OFF) break;
  if (best.off >= OFF) throw RangeError(`The ${hand} hand cannot lay this ${mode} on the reader of the ${side} side. Try the other hand or a height nearer the elbow`);

  const lift = time => .11 * scale * Math.max(1 - ease((time - touch + .34) / .34), ease((time - leave) / .4));
  // Where the elbow was easiest, seen from the hips, which carry it past the reader.
  const elbows = best.elbows.length > 1 ? new CatmullRomCurve3(best.elbows, false, 'chordal') : null;
  const elbowAt = time => (elbows ? elbows.getPoint(clamp((time - touch) / hold, 0, 1)) : best.elbows[0].clone()).applyQuaternion(facing).add(at(rig.pelvis.b));
  const motion = createMotionComposer(human, { locomotion, tasks: [...helping(effort),
    { channel: hand + 'Hand', ...span, contact: true, goal: ({ time }) => ({ position: best.goal.clone().addScaledVector(normal, lift(time)), quaternion: best.quaternion, elbowPole: elbowAt(time) }) }] });

  const opens = touch + ANSWER, clear = second ? first.duration + pause + hold + .28 + passing(second, props.wings + .55) : passing(first, props.wings + .55);
  let disposed = false;
  function sample(seconds) {
    if (disposed || props.disposed) throw Error('Gate tap has been disposed');
    if (human.disposed) throw Error('The adult figure has been disposed');
    if (!Number.isFinite(seconds)) throw TypeError('Expected finite gate sample time');
    const time = clamp(seconds, 0, duration), pose = motion.pose(time), solved = pose.hands[hand];
    model.apply(grip.values);
    human.root.updateMatrixWorld(true);
    const { depth, point } = support(devicePoints(device, geometry), into, reader), gap = reader.dot(into) - depth;
    const contact = time >= touch && time <= leave && Math.abs(gap - GAP) < .0005;
    const open = ease((time - opens) / SWING) * (1 - ease((time - clear) / SWING)), active = time >= opens && time <= clear;
    props.update(open, active);
    return { time, phase: time <= reach.start || time >= reach.end ? 'walk' : time < touch ? 'approach' : time <= leave ? 'contact' : 'withdraw',
      contact, unreachable: time >= touch && time <= leave && !contact, gap, point, reader: reader.clone(), normal: normal.clone(), open, active, hand: solved, walking: pose.walking };
  }
  return { sample, duration, hand, device, gate: props.root, props: [props.root], 
    events: { reach: reach.start, touch, leave, swing: reach.end, open: opens + SWING, pass: clear },
    dispose() {
      if (disposed) return;
      disposed = true;
      props.dispose();
    } };
}
