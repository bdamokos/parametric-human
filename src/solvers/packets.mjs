// The material points held by the fingers and teeth prescribe the motion.
// Fit opposing pads once, then solve both arms from the posed trunk each time.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { handSkin, patch, patchNormal, patchPoint, poseSkin, relax } from '../shared/hand-contact.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { lid, packets, wrapper } from '../shared/packet.mjs';
import { expectPoseNames, reflexOf } from '../shared/pose-names.mjs';
import { sampleBreathing } from './breathing.mjs';
import { solveTwoHandTargets } from './hand-ik.mjs';
import { planHandshape } from './handshapes.mjs';
import { fitHandle } from './object-grasp.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { sampleEyeLife } from './portrait-attention.mjs';
import { lipReader } from './rim.mjs';
import { clamp, finite, handSide, smoothstep as ease } from './vectors.mjs';

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const rotate = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
const point = bone => bone.getWorldPosition(new Vector3());
const sides = ['left', 'right'];
const signOf = side => side === 'right' ? -1 : 1;

function pinch(human, side) {
  const skin = handSkin(human.skeleton, side);
  if (!skin) throw TypeError('Opening a packet requires fitted hands');
  const { model, values: initial } = planHandshape(human.skeleton, side, 'pad_pinch');
  // Curl the free fingertips back from the crimp, the little finger most.
  const values = anglesOf(model, {
    middle: { mcp: 29, pip: 54, dip: 28 },
    ring: { mcp: 29, pip: 58, dip: 34 },
    pinky: { mcp: 27, pip: 65, dip: 36 },
  }, initial);
  const scale = model.hand.getWorldScale(new Vector3()).x;
  const a = 'thumb.pulp.pad', b = 'index.pulp.pad';
  relax(skin, values, values.slice(), [{ a, b, gap: .001 / scale, slide: .4, face: 1 }],
    { steps: 20, loose: 2, stride: .055 });
  poseSkin(skin, values);
  const thumb = patch(skin, a), finger = patch(skin, b);
  const mid = patchPoint(skin, thumb).lerp(patchPoint(skin, finger), .5);
  const z = patchNormal(skin, thumb).sub(patchNormal(skin, finger)).normalize();
  const x = mid.clone().addScaledVector(z, -mid.dot(z)).normalize().multiplyScalar(-model.sign);
  const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, z.clone().cross(x), z)).invert();
  const open = anglesOf(model, { thumb: { ip: 0, mcp: 2, flex: 0 }, index: { mcp: 40, pip: 30, dip: 10 } }, values);
  return { model, values, open, turn, wrist: mid.applyQuaternion(turn).multiplyScalar(-scale) };
}

function tub(human, side) {
  const { half: radius, height } = packets.tray_lid;
  const part = { id: 'cup', type: 'cylinder', fixed: true, radius, height };
  return fitHandle(human, side, { style: 'wrap', part, yaw: .52, opposed: true, steady: true }, [part]);
}

// All cues use absolute seconds, including the failed tug and the settling
// oscillation. The first lobe of recoil starts with zero velocity.
function timing(method, difficulty, retry) {
  const teeth = method === 'teeth', cover = method === 'peel_lid';
  const reset = retry ? .58 + .4 * difficulty : 0;
  const start = retry ? reset + .52 : 0;
  const bite = teeth ? start + 1.05 : 0;
  const pull = teeth ? bite + .19 : start + .3;
  const pop = pull + .28 + .54 * difficulty;
  const release = pop + .18;
  const duration = pop + (teeth ? 1.55 : cover ? 1.46 : 1.12);
  return {
    duration, pop, ...(teeth && { bite, release }), ...(retry && { reset }),
    at(t) {
      const ramp = (a, span) => ease((t - a) / span);
      const tug = retry ? ramp(.14, reset - .2) * (1 - ramp(reset, .25)) : 0;
      const strain = tug * .92 + ramp(pull, pop - pull) * (1 - ramp(pop, .16));
      const effort = strain * (.54 + .46 * difficulty);
      const age = Math.max(0, t - pop);
      const kick = (1 - Math.cos(30 * age)) * Math.exp(-7 * age) * (.44 + .65 * difficulty);
      const opening = ramp(pop, cover ? .87 : teeth ? .27 : .32);
      const lower = ramp(pop + (cover ? .8 : .3), teeth ? 1.1 : .65);
      const lift = teeth ? ramp(start, 1.05) * (1 - ramp(release, .95)) : 0;
      const fold = teeth ? ramp(start - .04, .81) * (1 - ramp(release + .16, .86)) : 0;
      const clamp = teeth ? ramp(bite, .16) * (1 - ramp(release, .11)) : 0;
      const gape = teeth ? ramp(bite - .29, .22) * (1 - ramp(release, .21)) : 0;
      const adjust = retry ? ramp(reset + .11, .38) : 1;
      return { t, strain, effort, kick, opening, lower, lift, fold, clamp, gape, adjust,
        raise: ramp(.01, .46) * (1 - lower), regrip: teeth ? 4 * adjust * (1 - adjust) : 0 };
    },
  };
}

function posture(base, sign, m) {
  const { t, effort, lift, clamp, gape, kick, lower } = m;
  const breath = sampleBreathing(t, { breathDepth: 1 - .8 * effort });
  const life = sampleEyeLife(t, { seed: 'packet' });
  const torque = sign * lift * (effort + .65 * kick);
  const joints = { ...base.joints };
  function add(name, angles) {
    const own = joints[name] = { ...joints[name] };
    for (const [k, d] of Object.entries(angles)) own[k] = (own[k] ?? 0) + d;
  }
  add('spine', { lean: 3 + 4 * lift - 2 * effort - 150 * breath.lift, twist: sign * (2 * effort - 2 * kick) });
  add('neck', { pitch: 6 - 4 * lift, yaw: -3 * torque });
  add('head', { pitch: 15 + 3 * lower - 13 * lift - 3 * kick, yaw: sign * 4 * lift - 9 * torque, tilt: -5 * torque });
  for (const name of ['clavicle_l', 'clavicle_r']) add(name, { lift: 3 * effort + 310 * breath.lift });
  const force = { thumb: 2 + 9 * effort, index: 2 + 9 * effort };
  return { ...base, joints, fingerForce: { left: force, right: force },
    eyes: { pitch: 19 + 3 * lift + life.eyes.pitch, yaw: sign * (3 + 5 * m.regrip - 4 * lift) + life.eyes.yaw },
    morphs: { ...base.morphs, blink: Math.max(base.morphs?.blink ?? 0, life.blink, .34 * lift * kick),
      expr_brow_furrow: .1 + .55 * effort, expr_lid_tighten: .42 * effort + .22 * lift, expr_neck_strain: .28 * effort,
      // Only a corner of thin film passes between the incisors.
      jaw_open: .13 * (gape - clamp) + .028 * clamp, expr_lip_part: .12 * gape,
      expr_lip_funnel: .04 * (gape - clamp), expr_lip_pucker: .022 * (gape - clamp),
      expr_lip_press: .25 * effort * (1 - gape), expr_jaw_clench: .46 * clamp } };
}

// Grip points at the edges of the film. On the way to the teeth the working
// hand clears the edge, drops below the notch and takes the body instead.
function grips(state, m) {
  const { type, method, sign } = state, { half } = packets[type];
  if (method === 'peel_lid') return [lid(state)(half + .026), new Vector3()];
  const at = wrapper(state);
  if (method === 'peel') return [at(half - .009, .008, 1), at(-half + .009, .008, -1)];
  const teeth = method === 'teeth';
  const depth = teeth ? .010 + m.adjust * .067 : .010;
  const work = at(half - .012, depth, 0, depth < .026);
  work.x += sign * .034 * m.regrip;
  const support = at(-half + .012, teeth ? .066 : .041, 0);
  return [work, support];
}

export function planPacketOpening(human, options = {}) {
  adultsOnly(human, 'Opening a packet', [], 18);
  checkObjectOptions(options, ['packet', 'method', 'difficulty', 'tryHandsFirst', 'hand', 'pose', 'seat']);
  const { packet: type = 'chips_bag', difficulty = .4, tryHandsFirst = false, hand = 'right', seat, pose = {} } = options;
  if (!Object.hasOwn(packets, type)) throw RangeError('Unknown packet ' + type);
  if (finite(difficulty, 'difficulty') < 0 || difficulty > 1) throw RangeError('Expected difficulty in [0, 1]');
  if (typeof tryHandsFirst !== 'boolean') throw TypeError('Expected boolean tryHandsFirst');
  const sign = signOf(handSide(hand)), cover = type === 'tray_lid';
  const method = options.method ?? (!cover && tryHandsFirst && difficulty >= .75 ? 'teeth' : packets[type].method);
  if (cover ? method !== 'peel_lid' : !['peel', 'tear', 'teeth'].includes(method))
    throw RangeError('Invalid opening method for ' + type);
  const teeth = method === 'teeth', clock = timing(method, difficulty, teeth ? tryHandsFirst : difficulty > .65);
  const base = structuredClone(pose);
  expectPoseNames(base);
  if (reflexOf(pose) !== undefined) base.reflex = reflexOf(pose);
  if (seat !== undefined) {
    base.seat = true;
    base.surfaceY = finite(seat, 'seat');
    const hip = { raise: 91, abduct: 6 }, knee = { flex: 95 };
    base.joints = { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee, ...base.joints };
  }
  // Reserve the arms before applying the trunk, including on a lap.
  base.joints = { ...base.joints, shoulder_l: {}, shoulder_r: {} };
  delete base.handRest;
  delete base.gaze;
  human.setPose(base);
  const yaw = rotate(Y, base.root?.yaw ?? 0);
  const { upperarm_l, upperarm_r, lowerarm_r, hand_r } = human.bones;
  const centre = point(upperarm_l).lerp(point(upperarm_r), .5);
  const reach = point(upperarm_r).distanceTo(point(lowerarm_r)) + point(lowerarm_r).distanceTo(point(hand_r));
  const read = teeth && lipReader(human);
  const fits = {};
  for (const side of sides) fits[side] = (cover && side !== hand ? tub : pinch)(human, side);

  function sample(seconds) {
    const m = clock.at(clamp(finite(seconds, 'seconds'), 0, clock.duration));
    const { strain, kick, opening, lower, lift, fold, raise, regrip } = m;
    const pose = posture(base, sign, m);
    human.setPose(pose);
    const state = { type, method, sign, strain, opening, kick, fold, lift };
    const position = new Vector3(sign * (.01 - .024 * opening), -.14 + .058 * raise - .025 * lower + .012 * kick,
      reach * .76 + .018 * strain - .021 * lower).applyQuaternion(yaw).add(centre);
    const turn = yaw.clone().multiply(rotate(X, cover ? 0 : -.40 - .11 * raise - .38 * fold + .15 * lower));
    if (teeth) {
      const { upper, lower, inward } = read();
      // Slope of the lip line in the frame of the posed head, allowing
      // for the bend of the last centimetre of foil.
      const angle = Math.asin(clamp(inward.y, -1, 1)) - Math.PI / 2 + .23;
      turn.slerp(yaw.clone().multiply(rotate(X, angle)), lift);
      const bite = upper.lerp(lower, .5).addScaledVector(inward, .0105);
      const tip = wrapper(state)(packets[type].half, 0, 0, true).applyQuaternion(turn);
      position.lerp(bite.clone().sub(tip), lift);
      state.corner = tip.add(position).toArray();
      state.clamp = m.clamp;
    }
    state.position = position.toArray();
    state.rotation = turn.toArray();
    state.contacts = {};
    const anchors = grips(state, m), targets = {};
    for (const side of sides) {
      const active = side === hand, s = signOf(side), fit = fits[side];
      const at = anchors[active ? 0 : 1].applyQuaternion(turn).add(position);
      const rotation = turn.clone();
      if (!cover || active) {
        if (cover) rotation.multiply(rotate(X, -.7));
        const rear = method === 'peel' && !active;
        const yaw = rear ? .12 * s : cover ? -.06 * s : -sign * strain * .09;
        rotation.multiply(rotate(Y, yaw)).multiply(rotate(Z, s * (rear ? .16 : -.16)));
      }
      state.contacts[side] = { point: at.toArray(), held: !active || regrip === 0 };
      const elbowPole = new Vector3(s * (.25 + .068 * strain), -.40, .01).applyQuaternion(yaw).add(centre);
      targets[side] = { position: fit.wrist.clone().applyQuaternion(rotation).add(at),
        quaternion: rotation.multiply(fit.turn), elbowPole, elbowFixed: true };
    }
    const arms = solveTwoHandTargets(human.skeleton, targets.left, targets.right, { spine: false });
    for (const side of sides) {
      const { model, values } = fits[side];
      const spread = side === hand ? regrip : 0;
      model.apply(spread ? values.map((x, i) => x + spread * (fits[side].open[i] - x)) : values);
      model.hand.updateWorldMatrix(false, true);
    }
    return { pose, arms, packet: state };
  }
  const { at, ...events } = clock;
  return { ...events, packet: type, method, hand, sample };
}
