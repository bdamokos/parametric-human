// A card, phone or watch held to the reader of a ticket gate on the way through.
// The walk goes on underneath. The hand leaves its swing, rests on the reader
// while the body passes, and falls back into the swing.
import { CatmullRomCurve3, Line3, MathUtils, Quaternion, Vector3 } from 'three';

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
const GAP = .001, touching = gap => gap > -.0002 && gap < .0025;
// Seconds: getting the device ready before the body and on to the reader, taking it
// aside and letting the arm swing again, the reader's answer, a wing swinging.
const THERE = .56, AHEAD = .3, ASIDE = .26, BACK = .6, ANSWER = .16, SWING = .38;
const HOLDS = [.3, .2, .12], FOREARM = .04, OFF = .0004, OUTER = 100;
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
  const pitches = mode === 'watch' ? [0, 10, -10] : mode === 'phone' ? [8, 18, 30, 42, 55, 68] : [6, 12, 20, 30, 42];
  // A wrist that cannot turn a watch right over lays its edge on the reader.
  const rolls = mode === 'watch' ? [0, 18, -18, 36, -36] : [0];
  return pitches.flatMap(pitch => rolls.flatMap(roll => [0, 15, -15, 30, -30, 45, -45, 65, -65, 85, -85].flatMap(heading => faces.map(face =>
    ({ pitch: Math.abs(pitch) + .5 * Math.abs(roll), turn: turn(Z, heading).multiply(turn(X, pitch)).multiply(turn(Y, face + roll)) })))));
}

// Trunk turned, bent and leaning in degrees and hips moved in metres, the least first. The
// last two are for tall people, who bend down to a low reader and come nearer.
const EFFORTS = [{ turn: 5, bend: 5 }, { turn: 14, bend: 8, side: 2, shift: .02 }, { turn: 26, bend: 11, side: 5, shift: .045 }, { turn: 40, bend: 15, side: 9, shift: .08 }, 
  { turn: 4, bend: 17, side: 13, shift: .08, near: true }, { turn: 46, bend: 17, side: 13, shift: .08, near: true }];
// An arm may brush a cabinet by this much, in metres, before it is held in front of the body.
const BRUSH = .015;
// Radians that the hand may turn on the reader while the body goes by.
const SPINS = [0, .5, -.5, 1, -1];
// What a wrist and a forearm feel of a position. They stop at about 70, 25 and 85 degrees.
const strain = ({ wristFlex, wristDeviation, pronation, elbowFlex }) => .25 * (wristFlex / 1.2) ** 2 + .4 * (wristDeviation / .4) ** 2 + .3 * (pronation / 1.2) ** 4 + .3 * Math.max(0, .5 - elbowFlex);

const offOf = ({ positionError, orientationError }) => positionError + .1 * orientationError;

// How deep a point is inside a box, in metres.
const inside = ([low, high], p, room) => Math.max(0, Math.min(...['x', 'y', 'z'].flatMap((axis, i) => [p[axis] - low[i] + room, high[i] - p[axis] + room])));

// The upper arm, the forearm and the hand as rods as thick as what they wear.
function limbOf(human, side) {
  const s = side[0], { bones } = human, p = v(0, 0, 0), kinds = [/^upperarm_/, /^lowerarm_/, /^(hand|index|middle|ring|pinky)_/];
  const rods = [['upperarm_', 'lowerarm_'], ['lowerarm_', 'hand_'], ['hand_', 'middle_03_']].map(([a, b]) => ({ a: bones[a + s], b: bones[b + s], far: [] }));
  for (const mesh of human.lod[0]) if (mesh.visible && mesh.isSkinnedMesh) {
    const { position, skinIndex } = mesh.geometry.attributes, kind = mesh.skeleton.bones.map(({ name }) => name.endsWith('_' + s) ? kinds.findIndex(k => k.test(name)) : -1);
    for (let i = 0; i < position.count; i += 7) {
      const rod = rods[kind[skinIndex.getX(i)]];
      if (rod) rod.far.push(new Line3(at(rod.a), at(rod.b)).closestPointToPoint(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld), true, v(0, 0, 0)).distanceTo(p));
    }
  }
  return rods.map(({ a, b, far }) => ({ a, b, room: far.sort((x, y) => x - y)[Math.floor(.8 * far.length)] ?? 0 }));
}

/**
 * Walk through a gate and tap on the way. Lengths are metres, times seconds,
 * `yaw` radians about +Y. `position` is the origin of the gate on the floor.
 * With a `pause` the person stops beside the reader for the tap.
 */
export function createGateTap(human, options = {}) {
  for (const key in options) if (!OPTIONS.includes(key)) throw TypeError(`Unknown gate option "${key}". Expected one of: ` + OPTIONS.join(', '));
  const { props, yaw = 0, position = [0, 0, 0], before = 2.8, after = 2.8, speed, hold: asked, pause = 0, gaze = 1, walker, mood, seed = 0 } = options;
  if (!props?.reader?.root?.isObject3D) throw TypeError('Expected gate props from createGateProps');
  if (props.disposed) throw Error('Gate props have been disposed');
  if (!isAdult(human) || typeof human.setPose !== 'function') throw TypeError('A gate tap requires an assembled adult');
  if (human.disposed) throw Error('The adult figure has been disposed');
  const { mode, side } = props, { hand = side } = options;
  if (!['left', 'right'].includes(hand)) throw RangeError('Expected left or right hand');
  finite(yaw, 'yaw', -OUTER, OUTER);
  finite(before, 'before', 1.4, 30);
  finite(after, 'after', 1.4, 30);
  if (asked !== undefined) finite(asked, 'hold', .1, .5);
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
  const free = hand === 'left' ? 'right' : 'left', limbs = { [hand]: limbOf(human, hand), [free]: limbOf(human, free) };
  // How far the belly is before the hips.
  const front = Math.max(...human.lod[0].filter(mesh => mesh.visible && mesh.isSkinnedMesh).flatMap(mesh => {
    const { position, skinIndex } = mesh.geometry.attributes, trunk = mesh.skeleton.bones.map(({ name }) => /^(pelvis|spine_0[12])$/.test(name)), p = v(0, 0, 0), list = [0];
    for (let i = 0; i < position.count; i += 7) if (trunk[skinIndex.getX(i)]) list.push(human.root.worldToLocal(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld)).z - human.root.worldToLocal(at(human.bones.pelvis)).z);
    return Math.max(...list);
  }));
  const model = handModel(skeleton, hand[0]), wrist = model.hand, hanging = facing.clone().multiply(human.root.getWorldQuaternion(new Quaternion()).invert()).multiply(wrist.getWorldQuaternion(new Quaternion())), scale = wrist.getWorldScale(v()).x, skin = contactSkin(human, hand[0]);
  const grip = kioskGrip(props, model, scale, skin.hand(), model.measure()), device = grip.root, geometry = meshPoints(device);
  wrist.add(device);
  device.position.copy(grip.position);
  device.quaternion.copy(grip.quaternion);
  device.scale.setScalar(1 / scale);

  const rig = rigFor(skeleton), arm = (rig[hand].forearm.b.position.length() + rig[hand].hand.b.position.length()) * rig.scale;
  // The walk, a little slower beside the reader.
  const floor = z => { const { x, z: along } = world(0, 0, z); return { x, z: along }; };
  const slow = s => ({ pace: 1 - .2 * Math.exp(-(((s - before) / .7) ** 2)) });
  const k = hand === 'left' ? 1 : -1, toReader = Math.sign(props.position[0]);
  const common = { skeleton, startYaw: -yaw, targetYaw: -yaw, walker, mood, ...speed !== undefined && { speed } };
  for (const key in common) if (common[key] === undefined) delete common[key];
  // When the hips come by a place of the lane.
  const passed = new Map();
  function passing(plan, z) {
    if (!passed.has(plan)) passed.set(plan, new Map());
    const known = passed.get(plan), where = t => local(sampleHips(skeleton, plan, t).position).z;
    if (known.has(z)) return known.get(z);
    let lo = 0, hi = plan.duration;
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (where(mid) < z) lo = mid; else hi = mid; }
    known.set(z, hi);
    return hi;
  }
  const through = pause ? null : planFootsteps({ ...common, seed, startPos: floor(-before), targetPos: floor(after), load: slow });
  // The hand comes to the reader when the hips are `ahead` arms before it.
  // The free arm keeps to the body between the cabinets, more so when it is on the side of the reader.
  // The other one does as well once it has let go of the reader.
  const between = (enter, exit, leave) => ({ time }) => {
    const out = 1 - ease((time - exit) / .5);
    return { armTuck: { [free]: (hand === side ? .6 : 1.3) * ease((time - enter) / .5) * out, [hand]: .6 * ease((time - leave) / .5) * out } };
  };
  function pass(ahead, hold) {
    if (through) {
      const touch = passing(through, -ahead * arm);
      return { locomotion: through, hold, touch, leave: touch + hold, duration: through.duration, inside: [passing(through, -.75), passing(through, 1.7)], tuck: between(passing(through, -.75), passing(through, 1.5), touch + hold), clear: passing(through, props.wings + .55) };
    }
    const stop = floor(-ahead * arm), first = planFootsteps({ ...common, seed, startPos: floor(-before), targetPos: stop });
    const second = planFootsteps({ ...common, seed: seed + 1, startPos: stop, targetPos: floor(after), leftFoot: first.feet.left, rightFoot: first.feet.right });
    const touch = first.duration + .12, onward = first.duration + pause + hold + .28;
    return { locomotion: [{ plan: first, rest: pause + hold }, second], hold, touch, leave: touch + pause + hold, duration: onward + second.duration, inside: [passing(first, -.75), onward + passing(second, 1.7)], tuck: between(passing(first, -.75), onward + passing(second, 1.5), touch + pause + hold), clear: onward + passing(second, props.wings + .55) };
  }
  const spanOf = ({ touch, leave }) => ({ start: touch - THERE - AHEAD, end: leave + ASIDE + BACK, fadeIn: THERE, fadeOut: BACK });
  const helping = (effort, course) => [
    { channel: 'torso', ...spanOf(course), goal: { yaw: k * degToRad(effort.turn), pitch: degToRad(effort.bend), roll: -toReader * degToRad(effort.side ?? 0) } },
    ...effort.shift ? [{ channel: 'lowerBody', ...spanOf(course), goal: { lateral: toReader * effort.shift } }] : [],
    ...gaze ? [{ channel: 'gaze', start: course.touch - 1.15, end: course.touch + .3, fadeIn: .4, fadeOut: .38, weight: gaze, goal: { target: reader, headWeight: .72 } }] : [],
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
    return [{ ...way, quaternion, goal, cost: way.pitch * .012 }];
  });
  if (!ways.length) throw RangeError(`This ${mode} cannot lie on the reader without the hand in the way`);
  const { solids } = props;
  const chain = [rig[hand].arm.b.parent.parent, rig[hand].arm.b.parent, rig[hand].arm.b, rig[hand].forearm.b, rig[hand].hand.b];
  // The hand turns on the reader about the middle of the device as the body goes by.
  function laid({ goal, quaternion, spin }, u) {
    const by = new Quaternion().setFromAxisAngle(normal, spin * (u - .5));
    return { position: goal.clone().sub(target).applyQuaternion(by).add(target), quaternion: by.multiply(quaternion) };
  }
  function easiest(effort, course) {
    const { locomotion, touch, hold } = course, shares = pause ? [.5] : [.5, 0, 1, .25, .75];
    const posture = createMotionComposer(human, { locomotion, corridor: course.tuck, tasks: helping(effort, course) }), hips = () => at(rig.pelvis.b);
    let tried = ways.map(way => ({ ...way, spin: 0, off: 0, elbows: [] }));
    for (const [i, u] of shares.entries()) {
      posture.pose(touch + u * hold, { bones: true });
      if (i === 1) tried = tried.flatMap(way => SPINS.map(spin => ({ ...way, spin, cost: way.cost + .2 * Math.abs(spin), elbows: [...way.elbows] })));
      const centre = hips(), joint = at(rig[hand].arm.b), saved = chain.map(b => b.quaternion.clone());
      for (const way of tried) {
        const target = laid(way, u);
        // Far out of reach, which needs no elbow to tell.
        if (target.position.distanceTo(joint) > arm + .06 * scale) {
          way.off = 1;
          continue;
        }
        let pose = solveHandChain(skeleton, hand, target, { spine: false });
        // Again as the movement will ask for it, with the elbow kept where it was easy.
        if (offOf(pose) < OFF) pose = solveHandChain(skeleton, hand, { ...target, elbowPole: pose.elbow, elbowFixed: true }, { spine: false });
        const elbow = local(pose.elbow), end = local(pose.position);
        let hit = 0;
        for (const u of [0, .25, .5, .75, .9]) for (const solid of solids) hit = Math.max(hit, inside(solid, elbow.clone().lerp(end, u), FOREARM * scale));
        if (way.elbows.length) way.cost += 6 * Math.max(0, Math.min(...way.elbows.map(old => old.at.distanceTo(pose.elbow))) - .1);
        way.elbows.push({ time: u, at: pose.elbow.clone(), elbow: pose.elbow.clone().sub(centre).applyQuaternion(toGate) });
        way.off = Math.max(way.off, offOf(pose));
        way.cost += 40 * pose.positionError + 20 * pose.orientationError + strain(pose) + 30 * hit;
      }
      chain.forEach((b, i) => b.quaternion.copy(saved[i]));
      tried = tried.sort((a, b) => (a.off > OFF) - (b.off > OFF) || a.cost - b.cost).slice(0, 24);
      if (tried[0].off > OFF) break;
    }
    return tried.filter(way => way.off < OFF).slice(0, 5).map(way => ({ ...way, effort, course, cost: way.cost / shares.length + effort.turn * .012,
      elbows: way.elbows.sort((a, b) => a.time - b.time).map(({ elbow }) => elbow) }));
  }
  // Whoever cannot reach it from an upright walk turns and leans over.
  function gapNow() {
    model.apply(grip.values);
    human.root.updateMatrixWorld(true);
    const { depth, point } = support(devicePoints(device, geometry), into, reader);
    return { gap: reader.dot(into) - depth, point };
  }
  let found;
  // A quick tap is easier than a long one while the body goes by.
  search: for (const hold of asked ? [asked] : HOLDS) for (const effort of EFFORTS) {
    const courses = (pause ? [1.02, .84, .66] : mode === 'watch' ? [1.25, 1.08, .9, .72, .54, .36] : effort.near ? [.9, .72, .54] : [1.25, 1.08, .9]).map(ahead => pass(ahead, hold));
    for (const way of courses.flatMap(course => easiest(effort, course)).sort((a, b) => a.cost - b.cost).slice(0, 8)) if (found = tap(way)) break search;
  }
  if (!found) throw RangeError(`The ${hand} hand cannot lay this ${mode} on the reader of the ${side} side. Try the other hand or a height nearer the elbow`);
  const { motion, course: { touch, leave, duration, clear }, span } = found;
  if (span.start < 0) throw RangeError('Start further before the gate: the hand sets out ' + (touch - span.start).toFixed(1) + ' s before it reaches the reader');

  // The movement for one way to lay the device, or nothing if the arm loses it on the way.
  function tap(best, care = {}) {
    const { course, effort } = best, { locomotion, touch, leave, hold, inside: [enter, exit] } = course, span = spanOf(course);
    // The hand with the device comes up before the cabinets and stays up until the way is wide again.
    if (care[hand]) Object.assign(span, { start: Math.min(span.start, Math.max(0, enter - .5)), end: Math.min(course.duration, Math.max(span.end, exit + BACK)) });
    // Seen from the hips, which carry them past the reader: the elbow at its easiest,
    // and where the hand has the device ready before and brings it back to after. There
    // it is inside the lane and above the cabinets, so it never cuts through a corner.
    const elbows = best.elbows.length > 1 ? new CatmullRomCurve3(best.elbows, false, 'chordal') : null;
    // Half turned from how it hangs, so that neither half of the way is close to a half turn.
    const halfway = hanging.clone().slerp(best.quaternion, .5);
    const spun = time => pause ? .5 : clamp((time - touch) / hold, 0, 1);
    const elbowAt = time => elbows ? elbows.getPoint(spun(time)) : best.elbows[0].clone();
    const joint = () => at(rig[hand].arm.b), beside = toReader * Math.min(props.lane / 2 - .11, .22);
    const ready = hips => v(beside, props.position[1] + .07 - local(hips).y, .33 * arm / .5);
    const bent = hips => local(joint()).sub(local(hips)).add(v(k * .05, -.27, -.03).multiplyScalar(arm / .5));
    const goal = ({ time }) => {
      const hips = at(rig.pelvis.b), on = ease((time - touch + AHEAD + .1) / (AHEAD + .1)) * (1 - ease((time - leave) / (ASIDE + .12)));
      const { position: there, quaternion } = laid(best, spun(time)), position = ready(hips).applyQuaternion(facing).add(hips).lerp(there, on).addScaledVector(normal, .05 * Math.sin(Math.PI * on));
      return { position, quaternion: halfway.clone().slerp(quaternion, on), elbowPole: bent(hips).lerp(elbowAt(time), on).applyQuaternion(facing).add(hips) };
    };
    // The other forearm lies across the belly.
    const folded = () => {
      const hips = at(rig.pelvis.b), s = free === 'left' ? 1 : -1, size = arm / .5;
      return { position: v(s * .1, -.04 * size, front + .06).applyQuaternion(facing).add(hips), fingerDir: v(-s * .75, .12, .65).applyQuaternion(facing).normalize(), palmNormal: v(-s * .6, -.3, -.75).applyQuaternion(facing).normalize(),
        elbowPole: v(s * .2, .12 * size, -.12).applyQuaternion(facing).add(hips) };
    };
    const motion = createMotionComposer(human, { locomotion, corridor: course.tuck, tasks: [...helping(effort, course),
      ...care[free] ? [{ channel: free + 'Hand', start: Math.max(0, enter - .7), end: Math.min(course.duration, exit + BACK), fadeIn: .7, fadeOut: BACK, goal: folded }] : [], { channel: hand + 'Hand', ...span, contact: true, goal }] });
    for (const u of [0, .12, .35, .6, .88, 1]) {
      motion.pose(touch + u * (leave - touch), { bones: true });
      if (!touching(gapNow().gap)) return null;
    }
    if (care[hand] || care[free]) return { motion, course, span };
    const tight = crowded(motion, enter, exit);
    return tight[hand] || tight[free] ? tap(best, tight) ?? { motion, course, span } : { motion, course, span };
  }
  // Which arms go into a cabinet on the way.
  function crowded(motion, from, to) {
    const tight = {};
    for (let time = from; time <= to; time += .1) {
      motion.pose(time, { bones: true });
      for (const side in limbs) for (const { a, b, room } of tight[side] ? [] : limbs[side]) {
        const start = local(at(a)), end = local(at(b));
        for (const u of [.2, .5, .8, 1]) for (const solid of solids) if (inside(solid, start.clone().lerp(end, u), room) > BRUSH) tight[side] = true;
      }
    }
    return tight;
  }

  const opens = touch + ANSWER;
  let disposed = false;
  function sample(seconds) {
    if (disposed || props.disposed) throw Error('Gate tap has been disposed');
    if (human.disposed) throw Error('The adult figure has been disposed');
    if (!Number.isFinite(seconds)) throw TypeError('Expected finite gate sample time');
    const time = clamp(seconds, 0, duration), pose = motion.pose(time), solved = pose.hands[hand];
    const { gap, point } = gapNow(), contact = time >= touch && time <= leave && touching(gap);
    const open = ease((time - opens) / SWING) * (1 - ease((time - clear) / SWING)), active = time >= opens && time <= clear;
    props.update(open, active);
    return { time, phase: time <= span.start || time >= span.end ? 'walk' : time < touch ? 'approach' : time <= leave ? 'contact' : 'withdraw',
      contact, unreachable: time >= touch && time <= leave && !contact, gap, point, reader: reader.clone(), normal: normal.clone(), open, active, hand: solved, walking: pose.walking };
  }
  return { sample, duration, hand, device, gate: props.root, props: [props.root], walk: through,
    events: { reach: span.start, touch, leave, swing: span.end, open: opens + SWING, pass: clear },
    dispose() {
      if (disposed) return;
      disposed = true;
      props.dispose();
    } };
}
