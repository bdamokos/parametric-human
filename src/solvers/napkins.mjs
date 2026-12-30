// One plan per dressed adult. All distances in metres, all times in seconds.
// The pose and every material point are functions of time, including on rewind.
import { Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { handSkin, patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';
import { createHelperDriver } from '../shared/helpers.mjs';
import { sheets } from '../shared/napkin.mjs';
import { sampleBreathing } from './breathing.mjs';
import { handTurn } from './control-grip.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { planHandshape } from './handshapes.mjs';
import { gathered, spread } from './napkin-folds.mjs';
import { faceOf, lapOf, onSheet, palmOf } from './napkin-surface.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { clamp, finite, handSide, smoothstep as ease } from './vectors.mjs';

export const NAPKIN_ACTIONS = Object.freeze(['lap_place', 'mouth_dab', 'mouth_wipe', 'hand_wipe', 'tissue_pull', 'nose_blow', 'nose_wipe', 'eye_dab']);
const v = (...a) => new Vector3(...a), at = b => b.getWorldPosition(v());
const mix = (a, b, t) => a + (b - a) * t;
const rise = (time, a, b) => ease((time - a) / (b - a));
const sign = hand => hand === 'left' ? 1 : -1;
const plus = (base = {}, changes) => ({ ...base, ...Object.fromEntries(Object.entries(changes).map(([k, x]) => [k, (base[k] ?? 0) + x])) });

function armOf(human, hand, frame, offered = false) {
  const { skeleton, root } = human, { turn } = frame, s = sign(hand);
  const skin = handSkin(skeleton, hand);
  if (!skin?.members.every(ids => ids.length)) throw RangeError('Napkins need the skin of both fingers');
  const { model, values } = planHandshape(skeleton, hand, offered ? 'flat' : 'pad_pinch');
  poseSkin(skin, values);
  const point = name => patchPoint(skin, patch(skin, name)).multiplyScalar(root.scale.x);
  const anchor = offered ? point('palm') : point('thumb.pad').lerp(point('index.pad'), .5);
  const end = offered && point('middle.pad'), surface = offered && palmOf(skin, root.scale.x);
  const direction = (x, y, z) => v(s * x, y, z).applyQuaternion(turn);
  const rotation = (f, n) => handTurn(model, direction(...f), direction(...n));
  const low = rotation([-.46, .22, .86], [-1, -.32, 0]);
  const high = rotation([-.65, .76, .12], [-.32, .04, -1]);
  const over = rotation([-.62, -.16, .78], [-.48, -1, -.28]);
  const under = rotation([-.72, .07, .76], [.12, 1, 0]);
  return (goal, { face = 0, palm = 0, loosen = 0, rest = 0, sheet } = {}) => {
    const quaternion = offered ? under : low.clone().slerp(over, palm).slerp(high, face);
    const position = goal.clone().sub(anchor.clone().applyQuaternion(quaternion));
    const bones = ['clavicle', 'scapula', 'upperarm', 'lowerarm', 'hand'].map(name => human.bones[name + '_' + hand[0]]);
    const free = rest && bones.map(b => b.quaternion.clone());
    // A continuous pole avoids switching elbow branches at a wrist limit.
    const elbowPole = position.clone().add(offered ? direction(.25, -.28, -.16)
      : direction(.17 - .074 * face, -.38, -.19 + .075 * face));
    let arm;
    for (let k = 0; k < 4; k++) {
      arm = solveHandChain(skeleton, hand, { position, quaternion, elbowPole, elbowFixed: true }, { spine: false });
      const miss = goal.clone().sub(arm.position).sub(anchor.clone().applyQuaternion(arm.quaternion));
      if (miss.lengthSq() < 1e-10) break;
      position.add(miss);
    }
    const fingers = loosen ? model.measure() : values;
    model.apply(values.map((angle, i) => mix(angle, fingers[i], loosen)));
    if (rest) bones.forEach((b, i) => b.quaternion.slerp(free[i], rest));
    model.hand.updateWorldMatrix(true, true);
    if (rest) {
      // The unladen pose rests on the trousers, below the new layer. Clear
      // the hem on the way back and lower the open hand onto its surface.
      poseSkin(skin, fingers);
      const p = v(), lift = .052 * 4 * rest * (1 - rest);
      for (let pass = 0; pass < 3; pass++) {
        let below = 0;
        for (let i = 0; i < skin.count; i++) below = Math.max(below, sheet(p.fromArray(skin.posed, 3 * i).applyMatrix4(model.hand.matrixWorld)));
        if (!below && (!lift || pass)) break;
        const goal = at(model.hand);
        goal.y += below + .001 + (pass ? 0 : lift);
        arm = solveHandChain(skeleton, hand, { position: goal, quaternion: model.hand.getWorldQuaternion(new Quaternion()),
          elbowPole: at(bones[3]), elbowFixed: true }, { spine: false });
      }
    }
    const world = p => p.clone().divideScalar(root.scale.x).applyMatrix4(model.hand.matrixWorld);
    return { point: world(anchor), ...offered && { end: world(end), keep: surface(arm.position, arm.quaternion) }, pronation: arm.pronation, flex: arm.wristFlex, deviation: arm.wristDeviation, elbow: arm.elbow };
  };
}

function seated(pose, seat, seatY) {
  if (!seat) return pose;
  const hip = { raise: 91, abduct: 6 }, knee = { flex: 95 };
  return { ...pose, seat: true, surfaceY: finite(seatY, 'seatY'),
    joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee, ...pose.joints } };
}

function lay(ctx) {
  const { human, pose, scale, frame, kind, world, helpers } = ctx;
  const paper = kind === 'paper_napkin', lap = lapOf(human, frame.origin, frame.turn, scale, paper);
  const arms = ['left', 'right'].map(hand => armOf(human, hand, frame));
  const settled = spread({ frame, lap, left: frame.origin, right: frame.origin, open: 1, land: 1, release: 1, wave: 0, scale, paper });
  const sheet = onSheet(settled, frame);
  return { duration: 3.6, contact: 2.2, release: 2.55, napkinAt(t) {
    const lift = rise(t, 0, .74), open = rise(t, .42, 1.38), land = rise(t, 1.42, 2.32);
    const release = rise(t, 2.35, 2.66), rest = rise(t, 2.64, 3.6);
    const wave = Math.sin((t - .62) * 9) * rise(t, .6, .96) * (1 - rise(t, 1.19, 1.8));
    const head = plus(pose.joints.head, { pitch: 13 * rise(t, 0, 1.8) * (1 - rest) });
    human.setPose({ ...pose, joints: { ...pose.joints, head } });
    const [left, right] = arms.map((hold, i) => {
      const x = mix(.081 * scale, lap.half, open) + .035 * scale * release;
      const edge = lap.rows[0].at(i ? 0 : -1);
      const y = mix((.31 + lift * .155 + .025 * wave) * scale, edge + .031 * scale, land) + .043 * scale * release;
      const z = mix((.31 + .025 * lift) * scale, lap.near, land);
      return hold(world(i ? -x : x, y, z), { palm: land, loosen: release, rest, sheet });
    });
    helpers();
    const positions = release === 1 ? settled.slice() : spread({ frame, lap, left: left.point, right: right.point, open, land, release, wave, scale, paper });
    return { positions, left, right, held: t < 2.55 };
  } };
}

function expression(pose, side, action, reach, phase) {
  const blow = action === 'nose_blow', eye = action === 'eye_dab';
  const effort = blow ? rise(phase, 0, .19) * (1 - rise(phase, .48, .88)) : 0;
  const inhale = blow ? sampleBreathing(phase, {
    breathPhase: .38 * rise(phase, -.65, -.08) + .55 * rise(phase, 0, .44), breathCue: { sigh: effort },
  }).inflation : 0;
  const blink = eye ? rise(phase, -.1, .02) * (1 - rise(phase, .11, .33)) : .65 * effort;
  const joints = { ...pose.joints };
  joints.head = plus(joints.head, { pitch: 5 * reach + 4 * effort, tilt: side * (eye ? 4 : 1.3) * reach });
  if (blow) {
    joints.spine = plus(joints.spine, { lean: 2.5 * effort - 1.4 * inhale });
    for (const name of ['clavicle_l', 'clavicle_r']) joints[name] = plus(joints[name], { lift: 4 * inhale + 2.5 * effort });
  }
  const morphs = { ...pose.morphs };
  const add = (name, x) => { if (x) morphs[name] = Math.max(x, morphs[name] ?? 0); };
  add('blink', blink);
  add('expr_nostril_flare', .54 * effort);
  add('expr_lid_tighten', .74 * effort);
  add('expr_lip_press', action.startsWith('mouth') ? .46 * reach : .28 * effort);
  return { ...pose, joints, morphs };
}

function againstFace(face, action, s, phase, scale) {
  const { origin, turn } = face.frame(), back = turn.clone().invert();
  const world = (x, y, z) => v(x, y, z).applyQuaternion(turn).add(origin);
  const eye = action === 'eye_dab', nose = action.startsWith('nose');
  const wipe = rise(phase, action === 'nose_blow' ? .64 : .04, action === 'nose_blow' ? 1.09 : .71);
  const x = eye ? s * face.width * 1.21 : nose ? 0 : s * (action === 'mouth_wipe' ? mix(-.02, .02, wipe) : .008) * scale;
  const y = eye ? -.022 * scale : nose ? face.nose - (.006 + wipe * .015) * scale : face.lips;
  const forward = face.skin(x, y), peak = nose ? face.skin(0, face.nose) : 0;
  const target = world(x, y, forward);
  // The pinch rides over the fullest part of the lips it covers, so the
  // thumb stays clear of them at either corner of the mouth.
  let front = forward;
  if (!eye && !nose) for (let i = -8; i <= 8; i++) front = Math.max(front, face.skin(x + i * .003 * scale, y));
  const width = eye ? .014 : nose ? .029 : .031;
  const pressure = rise(phase, -.1, .14) * (1 - rise(phase, nose ? .5 : .18, nose ? .9 : .42));
  // A soft edge rests on the ridge of the lips or nose. Leave the sides
  // free to fall, closing the fold towards the face under pressure.
  const edge = (u, flap) => {
    const tip = Math.max(0, (flap - .7) / .3);
    const flare = .96 + .08 * pressure + .05 * Math.sin(6 * u + 2 * flap);
    const a = x + width * scale * u * flare;
    const rim = (nose ? .008 : eye ? .004 : .006) + .0011 * Math.sin(5 * u + 1);
    const b = y + scale * (rim * tip - (eye ? .012 : nose ? .037 : .022) * u * u + .003 * u * s);
    const skin = face.skin(a, b), wrap = nose ? .016 : .008;
    const bridge = nose ? peak - .48 * Math.hypot(a, b - face.nose) : -Infinity;
    const fall = wrap * u * u * (.8 + .2 * pressure);
    const pleat = .003 * Math.sin(8 * u + 2 * flap) * u + .0035 * tip * (1 - pressure);
    return world(a, b, Math.max(skin, bridge, forward - scale * fall) + scale * (.0025 + pleat));
  };
  const keep = p => {
    const q = p.clone().sub(origin).applyQuaternion(back);
    if (Math.abs(q.x) < .1 && Math.abs(q.y) < .16) {
      const z = face.skin(q.x, q.y);
      if (q.z < z + .0024 * scale) p.copy(world(q.x, q.y, z + .0024 * scale));
    }
  };
  return { target, edge, keep, turn, pressure, proud: front - forward };
}

function oneHand(ctx, action, hand, pull) {
  const { human, pose, frame, world, kind, scale, helpers } = ctx;
  const wipe = action === 'hand_wipe', only = action === 'tissue_pull', s = sign(hand), other = s === 1 ? 'right' : 'left';
  const hold = armOf(human, hand, frame), offer = wipe && armOf(human, other, frame, true);
  const face = !wipe && !only && faceOf(human);
  const box = pull && { position: world(s * .23 * scale, .274 * scale, .424 * scale), quaternion: frame.turn.clone() };
  const start = pull ? 1 : 0, contact = start + 1.08, release = contact + (action === 'nose_blow' ? 1.15 : wipe ? 1.25 : action.endsWith('dab') ? .42 : .8);
  const duration = only ? 1.95 : release + 1.15;
  const across = v(1, 0, 0).applyQuaternion(frame.turn), normal = v(0, 0, 1).applyQuaternion(frame.turn), down = v(0, -1, 0);
  return { duration, contact: only ? 0 : contact, release: only ? start : release, napkinAt(t) {
    const phase = t - contact, take = rise(t, .11, start), away = rise(t, release, duration - .1);
    const reach = only ? 0 : rise(t, start, contact) * (1 - away);
    const fold = only || wipe ? 0 : rise(t, release + .16, duration);
    const sweep = wipe ? .5 - .5 * Math.cos(2 * Math.PI * rise(phase, 0, 1.25)) : 0;
    human.setPose(expression(pose, s, action, reach, phase));
    const home = world(s * .128 * scale, (pose.seat ? .256 : .184) * scale, .293 * scale);
    const from = pull ? box.position.clone().add(v(0, (.058 + take * .164) * scale, 0)) : home.clone();
    if (pull) {
      // Draw the hem clear of the carton before the hand descends.
      const back = only ? rise(t, start, duration) : away;
      from.lerp(home, back);
      from.addScaledVector(normal, -.077 * scale * 4 * back * (1 - back));
      from.y += .079 * scale * 4 * back * (1 - back);
    }
    const held = {}, goal = from.clone();
    let touch, pressedAt;
    if (face) {
      touch = againstFace(face, action, s, phase, scale);
      // The thumb and index press the fold home, clear of the skin behind it.
      const [low, space] = action === 'eye_dab' ? [.025, .036] : action.startsWith('nose') ? [.011, .021] : [.016, action === 'mouth_wipe' ? .0155 : .012];
      pressedAt = touch.target.clone().add(v(s * .012, -low, space).multiplyScalar(scale).setZ(space * scale + touch.proud).applyQuaternion(touch.turn));
      goal.lerp(pressedAt, reach).addScaledVector(normal, .107 * scale * 4 * reach * (1 - reach));
    } else if (wipe) {
      const { keep, ...palm } = offer(world(-s * .053 * scale, (.245 + .025 * reach) * scale, .346 * scale));
      held[other] = palm;
      const target = keep(palm.point.clone().lerp(palm.end, .1 + .83 * sweep).addScaledVector(down, .005));
      const along = palm.end.clone().sub(palm.point).normalize();
      touch = { target, keep, edge: u => target.clone().addScaledVector(along, .022 * u).addScaledVector(normal, -.007) };
      if (!pull) goal.copy(world(s * .145 * scale, .384 * scale, .365 * scale));
      pressedAt = target.clone().add(v(0, .038 * scale, 0));
      goal.lerp(pressedAt, reach);
    }
    const arm = held[hand] = hold(goal, { face: face ? reach : 0, palm: wipe ? rise(reach, 0, .9) : 0 });
    helpers();
    const grip = arm.point;
    // Carry the short fold in the pinch on approach and withdrawal. Let
    // the skin shape it only in the last part of the movement.
    const carry = touch && grip.clone().sub(pressedAt).multiplyScalar(1 - rise(reach, .97, 1));
    const edge = (u, flap) => {
      const loose = grip.clone().addScaledVector(across, .032 * scale * u).addScaledVector(down, -.032 * scale).addScaledVector(normal, -.009 * scale);
      if (wipe) loose.addScaledVector(across, -.01 * scale * u).addScaledVector(normal, -.014 * scale).addScaledVector(down, (.05 + .02 * u * u) * scale);
      if (!touch) return loose;
      const crease = touch.edge(u, flap).add(carry);
      if (face) {
        // Out of contact the short end rises clear of the fingertips, then
        // flops over the thumb.
        loose.copy(grip).addScaledVector(across, .032 * scale * u * flap)
          .addScaledVector(down, -.027 * scale * Math.sin(2.1 * flap) * (1 - .12 * u * u))
          .addScaledVector(normal, scale * flap * flap * (-.02 + .004 * Math.sin(7 * u)));
        const f = Math.min(1, flap / .7);
        const pressed = grip.clone().lerp(crease, f);
        const round = (.013 - .006 * touch.pressure) * (1 - .75 * u * u);
        pressed.addScaledVector(normal, scale * Math.sin(Math.PI * f) * (round + .002 * Math.sin(9 * u)))
          .addScaledVector(down, -(action.startsWith('nose') ? .003 : .009) * scale * Math.sin(Math.PI * f));
        return loose.lerp(pressed, rise(reach, .79, 1));
      }
      return loose.lerp(crease, reach);
    };
    const positions = gathered({ grip, turn: frame.turn, scale, kind, contact: { edge, keep: touch?.keep, face: Boolean(face), reach }, fold, side: s,
      wipe, sway: Math.sin(t * 6) * (1 - reach), box, pull: take, across, normal, down });
    return { ...held, positions, box: box ? { position: box.position.clone(), quaternion: box.quaternion.clone() } : undefined, target: touch?.target, held: true };
  } };
}

export function planNapkin(human, options = {}) {
  adultsOnly(human, 'Napkin actions', [], 18);
  checkObjectOptions(options, ['action', 'hand', 'pose', 'seat', 'seatY', 'kind', 'pull']);
  const { action = 'mouth_dab', hand = 'right', pose: base = {}, seat = base.seat ?? (action === 'lap_place'), seatY = base.surfaceY ?? .45,
    pull = action === 'tissue_pull', kind = pull || /^(nose|eye)/.test(action) ? 'tissue' : 'cloth_napkin' } = options;
  handSide(hand);
  if (!NAPKIN_ACTIONS.includes(action)) throw RangeError('Unknown napkin action ' + action);
  if (!sheets.includes(kind)) throw RangeError('Unknown sheet ' + kind);
  if (typeof seat !== 'boolean' || typeof pull !== 'boolean') throw TypeError('Expected boolean seat and pull');
  if (action === 'lap_place' && (!seat || kind === 'tissue')) throw RangeError('Lap placement needs a seat and a cloth or paper napkin');
  if (pull && kind !== 'tissue' || action === 'tissue_pull' && !pull) throw RangeError('Only a tissue pulls from the box');
  const pose = seated(base, seat, seatY);
  human.setPose(pose);
  human.root.updateMatrixWorld(true);
  const { bones } = human;
  const origin = at(bones.thigh_l).lerp(at(bones.thigh_r), .5), turn = human.root.quaternion.clone();
  const scale = (at(bones.upperarm_r).distanceTo(at(bones.lowerarm_r)) + at(bones.lowerarm_r).distanceTo(at(bones.hand_r))) / .56;
  const world = (x, y, z) => v(x, y, z).applyQuaternion(turn).add(origin);
  const ctx = { human, pose, kind, frame: { origin, turn }, scale, world, helpers: createHelperDriver(human) };
  const motion = action === 'lap_place' ? lay(ctx) : oneHand(ctx, action, hand, pull);
  return { action, hand, kind, duration: motion.duration, contact: motion.contact, release: motion.release,
    napkinAt(seconds) {
      const t = clamp(finite(seconds, 'seconds'), 0, motion.duration);
      const state = motion.napkinAt(t);
      human.root.updateMatrixWorld(true);
      return { kind, action, t, ...state };
    } };
}
