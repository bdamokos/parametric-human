// Device-space gestures. +X is the reader's right, +Z comes out of the glass.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { solveHandChain, solveFingerGrasp } from './hand-ik.mjs';
import { reachThumb } from './thumb-reach.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { createIdleLife } from './idle-life.mjs';
import { sampleHandTremor, sampleMotorNoise } from './motor-variability.mjs';

const V = (...xyz) => new Vector3(...xyz);
const at = joint => joint.getWorldPosition(V());
const X = V(1, 0, 0),
  Y = V(0, 1, 0),
  Z = V(0, 0, 1);
const turn = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
const { clamp, smoothstep } = MathUtils;
const signOf = side => (side === 'right' ? 1 : -1);
const other = side => (side === 'right' ? 'left' : 'right');
const fingers = ['index', 'middle', 'ring', 'pinky'];
const unit = (...xyz) => V(...xyz).normalize();
const frac = x => x - Math.floor(x);
const modes = ['idle', 'read', 'open', 'scroll', 'type', 'tap', 'photo', 'film', 'qr_scan'];
const methods = ['one_hand_thumb', 'two_hand_thumb', 'one_finger_index'];

// Contact is the distal skin support point, not the last joint. Cache indices
// only. Morph targets and joint transforms can change between samples.
const skinCache = new WeakMap();
function pads(figure) {
  const mesh = figure.lod[0].find(o => o.material.name === 'Human_skin');
  if (skinCache.has(mesh)) return skinCache.get(mesh);
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const byBone = new Map();
  for (let i = 0; i < skinIndex.count; i++) {
    let j = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, j)) j = k;
    const name = mesh.skeleton.bones[skinIndex.getComponent(i, j)].name;
    if (!/^(thumb|index|middle|ring|pinky)_03_/.test(name)) continue;
    if (!byBone.has(name)) byBone.set(name, []);
    byBone.get(name).push(i);
  }
  // `rise(p)` tells how far the surface stands out along the normal at a point.
  function support(name, normal, rise) {
    const p = V(),
      best = V();
    let distance = Infinity;
    for (const i of byBone.get(name) ?? []) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      const d = p.dot(normal) - (rise ? rise(p) : 0);
      if (d < distance) {
        distance = d;
        best.copy(p);
      }
    }
    if (!Number.isFinite(distance)) throw RangeError('Missing distal skin for ' + name);
    return best;
  }
  skinCache.set(mesh, support);
  return support;
}

// Express a set of world-space phalanx directions in the hand-IK palm frame.
function shape(arm, directions) {
  const { fingerDir: d, palmNormal: n } = arm;
  const across = d.clone().cross(n);
  return { type: 'opposed', directions: directions.map(p => [p.dot(across), -p.dot(n), p.dot(d)]) };
}

export function samplePhoneGesture(
  t,
  {
    mode = 'read',
    hand = 'right',
    text,
    method = text == null ? 'one_hand_thumb' : 'one_finger_index',
    u = 0.5,
    v = 0.5,
    orientation = mode === 'film' ? 'landscape' : 'portrait',
    cameraButton = false,
    direction = 'up',
  } = {}
) {
  if (
    !Number.isFinite(t) ||
    !modes.includes(mode) ||
    !methods.includes(method) ||
    !['left', 'right'].includes(hand) ||
    !['portrait', 'landscape'].includes(orientation) ||
    !['up', 'down'].includes(direction)
  )
    throw RangeError('Invalid phone gesture');
  const opening = mode === 'open';
  const openAngle = opening ? 180 * smoothstep(t, 0.12, 0.72) : 180;
  const filming = mode === 'film';
  const camera = mode === 'photo' || mode === 'qr_scan' || filming;
  if (cameraButton && (!camera || filming)) throw RangeError('Side shutter requires photo or qr_scan');
  const landscape = orientation === 'landscape';
  if (mode === 'tap' && ![u, v].every(x => Number.isFinite(x) && x >= 0 && x <= 1))
    throw RangeError('Expected normalized u, v');
  const typing = mode === 'type',
    both = typing && method === 'two_hand_thumb';
  const pointing = cameraButton || mode === 'tap' || (typing && method === 'one_finger_index');
  if (landscape && (typing || opening || mode === 'scroll')) throw RangeError('Use portrait for this gesture');
  const active = cameraButton ? 'right' : hand;
  const holder = pointing ? other(active) : active;
  const stroke = frac(t * 0.81),
    swipe = smoothstep(stroke, 0.08, 0.51) - smoothstep(stroke, 0.6, 0.98);
  const taps = {};
  let roll = 0.009 * sampleMotorNoise(t, { seed: 'phone', slowest: 0.1, fastest: 1.6 }).value;
  if (mode === 'scroll') {
    taps[hand] = {
      // The pad swings about the root of the thumb.
      u: 0.5 + signOf(hand) * (0.06 + 0.13 * (direction === 'up' ? swipe : 1 - swipe)),
      v: 0.61 + (direction === 'up' ? 1 : -1) * (0.115 - 0.23 * swipe),
      lift: 0.009 * Math.sin(Math.PI * smoothstep(stroke, 0.52, 1)) ** 2,
    };
    roll += 0.034 * signOf(hand) * (swipe - 0.5);
  } else if (typing) {
    for (const side of both ? [hand, other(hand)] : [hand]) {
      const beat = t * (both ? 2.45 : 3.25) + (side === hand ? 0 : 0.5);
      const k = Math.floor(beat),
        f = frac(beat);
      const key = i => 0.5 + signOf(side) * ((both ? 0.2 : 0.1) + 0.11 * Math.sin(i * 2.4));
      const row = i => 0.74 + 0.055 * Math.cos(i * 3.7);
      const slide = smoothstep(f, 0.16, 0.86);
      taps[side] = {
        beat,
        slide,
        u: MathUtils.lerp(key(k), key(k + 1), slide),
        v: MathUtils.lerp(row(k), row(k + 1), slide),
        lift: 0.009 * Math.sin(Math.PI * f) ** 2,
      };
    }
  } else if ((camera && !filming) || mode === 'tap') {
    taps[active] = {
      u: 0.5,
      v: 0.85,
      ...(mode === 'tap' ? { u, v } : {}),
      lift: (cameraButton ? 0.003 : 0.012) * smoothstep(1 - Math.cos(t * 4), 0, 0.9),
    };
  }
  return {
    taps,
    openAngle,
    guard: opening ? 1 - smoothstep(t, 0.72, 0.98) : 0,
    opening,
    typing,
    camera,
    cameraButton,
    filming,
    active,
    both,
    pointing,
    holder,
    landscape,
    roll,
  };
}

// The two proximal links meet on a circle. Project an outward pole onto its
// plane to preserve the same elbow of the thumb throughout a stroke.
function opposition(base, end, pole, a, b) {
  const line = end.clone().sub(base);
  const d = clamp(line.length(), Math.abs(a - b) + 1e-6, a + b - 1e-6);
  line.normalize();
  const along = (a * a - b * b + d * d) / (2 * d);
  const perp = pole.clone().addScaledVector(line, -line.dot(pole)).normalize();
  const joint = line
    .clone()
    .multiplyScalar(along)
    .addScaledVector(perp, Math.sqrt(Math.max(0, a * a - along * along)));
  return [joint.clone().normalize(), line.multiplyScalar(d).sub(joint).normalize()];
}

// How far the back of the phone stands out at a point: over the camera plate,
// the lenses and a slope around them, so that a finger slides over the edge.
function raisedBack(phone, centre, q) {
  const inverse = q.clone().invert(), p = V(), slope = 0.007;
  return point => {
    p.copy(point).sub(centre).applyQuaternion(inverse);
    let top = 0;
    for (const [x, y, w, h, rise] of phone.raised) {
      const out = Math.max(Math.abs(p.x - x) - w / 2, Math.abs(p.y - y) - h / 2);
      top = Math.max(top, rise * (1 - smoothstep(out, 0.0005, slope)));
    }
    return top;
  };
}

// Rotate the whole chain about its knuckle so the pad clears the rear glass.
// Applying the same correction to each link preserves its curl.
function fitBack(ctx, side, links, names, clearance) {
  const { figure, axis, centre, depth, support, rise } = ctx;
  const suffix = '_' + side[0],
    s = signOf(side);
  const back = axis(0, 0, -1),
    outward = axis(s, 0, 0),
    hinge = axis(0, s, 0);
  for (const [k, name] of names.entries()) {
    const pad = support(name + '_03' + suffix, back, rise);
    const lever = at(figure.bones[name + '_01' + suffix])
      .sub(pad)
      .dot(outward);
    const gap = pad.clone().sub(centre).dot(back) - rise(pad) - depth - clearance;
    const adjust = clamp(gap / Math.max(0.03, lever), -0.35, 0.35);
    for (let j = 0; j < 3; j++) links[3 * k + j].applyAxisAngle(hinge, adjust);
  }
}

// The unit of the grips: from the wrist to the web of the middle finger.
const palmLength = ({ bones, root }, suffix) =>
  0.754 * (bones['middle_01' + suffix].position.length() + bones['middle_02' + suffix].position.length()) * root.scale.x;

// Two hands around a phone. Directions are [outward, up, towards the reader].
// `knuckles` places the root of the middle finger, in palm lengths from the
// near edge of the back. `follow` is how far the hand moves along with the
// thumb. `links` give the depth of the three phalanges and `thumb` its easiest
// angles: abduct, flex, roll, mcp, ip.
// The first hand carries the phone on its fingers, with the edge against the
// root of the index finger. The second closes over the fingers of the first.
const CRADLES = {
  carrying: {
    dir: [-0.254, 0.832, -0.493],
    palm: [-0.984, 0.083, 0.157],
    knuckles: [0.269, 0.019, -0.278],
    follow: 0.34,
    rise: 0.588,
    links: [-0.689, -0.319, 0.659],
    clearance: 0.0007,
    thumb: [10.0, 13.4, 20.4, 20.3, 19.9],
  },
  over: {
    dir: [0.048, 0.816, -0.577],
    palm: [-0.958, 0.247, 0.148],
    knuckles: [0.169, -0.506, -0.344],
    follow: 0.4,
    rise: 1.039,
    links: [-0.866, -0.477, 1.44],
    clearance: 0.022,
    thumb: [9.6, 35.6, 19.5, 20.1, 18.3],
  },
};

// How much lower each finger points than the index. In a narrower fan, fingers
// thicker than the space between their knuckles would share it.
const FAN = [0, 0.3, 0.59, 0.82];

// The reach of a comfortably bent thumb, from its root to the pad, against the
// length of its first two bones.
const EASY = [1.19, 1.3];

function cradle(ctx, side, goal) {
  const { figure, axis, centre, half, depth, support, both } = ctx;
  const { skeleton, bones } = figure,
    s = signOf(side),
    suffix = '_' + side[0];
  const size = palmLength(figure, suffix);
  const hold = both && side !== ctx.active ? CRADLES.over : CRADLES.carrying;
  const out = ([x, y, z]) => axis(s * x, y, z);
  const dir = out(hold.dir),
    palm = out(hold.palm),
    [aside, along, behind] = hold.knuckles;
  const folded = ctx.guard;
  const up = goal ? goal.point.clone().sub(centre).dot(axis(0, 1, 0)) : -0.03;
  const position = centre
    .clone()
    .addScaledVector(axis(s, 0, 0), half + aside * size + folded * 0.005)
    .addScaledVector(axis(0, 1, 0), hold.follow * up + along * size - (both && side === ctx.active ? 0.014 : 0))
    .addScaledVector(axis(0, 0, 1), -depth + behind * size)
    .addScaledVector(dir, -size);
  const target =
    goal?.point ??
    centre
      .clone()
      .addScaledVector(axis(s, 0, 0), half - 0.018 + folded * 0.036)
      .addScaledVector(axis(0, 1, 0), -0.008)
      .addScaledVector(axis(0, 0, 1), depth + 0.001 + folded * 0.01);
  const reach = () => solveHandChain(skeleton, side, { position, fingerDir: dir, palmNormal: palm }, { spine: false });
  let arm = reach();
  // Shift the grip across the back when the point lies outside the thumb's
  // easy range, as people do for the far corner of a large phone.
  const joint = name => at(bones[name + suffix]);
  const span =
    joint('thumb_01').distanceTo(joint('thumb_02')) + joint('thumb_02').distanceTo(joint('thumb_03'));
  const away = target.clone().sub(joint('thumb_01')),
    height = away.dot(axis(0, 0, 1));
  const across = away.clone().addScaledVector(axis(0, 0, 1), -height),
    distance = across.length();
  const easy = clamp(away.length(), EASY[0] * span, EASY[1] * span);
  const shift = distance - Math.sqrt(easy * easy - height * height);
  if (Math.abs(shift) > 1e-9) {
    position.addScaledVector(across, shift / distance);
    // Further in, the palm drops back to stay behind the phone.
    const inward = Math.max(0, (-shift / distance) * across.dot(axis(s, 0, 0)));
    position.addScaledVector(axis(0, 0, 1), -0.45 * inward);
    arm = reach();
  }
  const links = [];
  for (let k = 0; k < 4; k++) for (const z of hold.links) links.push(axis(-s, hold.rise - FAN[k], z));
  for (let i = 0; i < 5; i++) {
    solveFingerGrasp(skeleton, side, shape(arm, [dir, dir, dir, ...links]));
    fitBack(ctx, side, links, fingers, hold.clearance + (ctx.landscape ? 0.004 : 0));
  }
  const pad = reachThumb(handModel(skeleton, side), {
    target,
    normal: axis(0, 0, 1),
    home: hold.thumb.map(MathUtils.degToRad),
    support: normal => support('thumb_03' + suffix, normal),
  });
  return { arm, pad };
}

// A hand that types with one finger: the index finger reaches out, the others
// stay folded and the thumb lies beside them. In degrees.
const POINTING = {
  thumb: { abduct: 6, flex: 12, roll: 18, mcp: 10, ip: 18 },
  index: { mcp: 28, pip: 26, dip: 12, spread: 4 },
  middle: { mcp: 60, pip: 74, dip: 42, spread: 2 },
  ring: { mcp: 66, pip: 79, dip: 44, spread: -3 },
  pinky: { mcp: 69, pip: 79, dip: 44, spread: -9 },
};

function pointFinger(ctx, side, goal) {
  const { figure, axis, support } = ctx;
  const s = signOf(side),
    { skeleton } = figure,
    suffix = '_' + side[0];
  const length = palmLength(figure, suffix),
    model = handModel(skeleton, side);
  const dir = axis(-s * 0.88, 0.23, -0.53),
    palm = axis(s * 0.22, -0.76, -0.62);
  const position = goal.point
    .clone()
    .addScaledVector(dir, -1.6 * length)
    .addScaledVector(axis(0, 1, 0), 0.017);
  let arm, pad;
  for (let i = 0; i < 6; i++) {
    arm = solveHandChain(skeleton, side, { position, fingerDir: dir, palmNormal: palm }, { spine: false });
    model.apply(anglesOf(model, POINTING));
    pad = support('index_03' + suffix, goal.normal);
    if (pad.distanceTo(goal.point) < 0.00001) break;
    position.add(goal.point).sub(pad);
  }
  return { arm, pad };
}

// A shared hinge prevents the nail from rolling as individual links swing.
// Local +Y follows the phalanx and -Z faces out of the nail. Allow some
// opposition at the thumb base while keeping the two outer links aligned.
function alignFinger(chain, hinge, directions, digit) {
  const basis = new Matrix4();
  let parent = chain[0].parent.getWorldQuaternion(new Quaternion());
  for (const [k, bone] of chain.entries()) {
    const y = directions[3 * digit + k];
    const z = hinge.clone().cross(y).normalize();
    const x = y.clone().cross(z);
    const world = new Quaternion().setFromRotationMatrix(basis.makeBasis(x, y, z));
    if (digit === 0 && k === 0) world.slerp(bone.getWorldQuaternion(new Quaternion()), 0.2);
    bone.quaternion.copy(parent.invert().multiply(world));
    parent = world;
  }
  chain[0].updateMatrixWorld(true);
}

// During filming the little finger carries the lower rail and the thumb
// rests beside the controls. With two hands the thumbs oppose the indices.
// Keep the centre of the viewfinder clear.
function cameraGrip(ctx, side, goal) {
  const { figure, axis, centre, support, half, phone, filming } = ctx;
  const brace = side === 'left' && !filming;
  const { skeleton, bones } = figure,
    s = signOf(side),
    suffix = '_' + side[0];
  const joint = name => at(bones[name + suffix]);
  const size = palmLength(figure, suffix);
  const dir = filming ? axis(-s * 0.65, 0.57, -0.62) : brace ? axis(0.245, 0.94, -0.1) : axis(-0.32, 0.9, -0.28),
    palm = filming ? axis(-s * 0.7, -0.06, 0.81) : brace ? axis(0.54, -0.22, -0.85) : axis(-0.8, -0.28, 0.53);
  const local = (x, y, z) =>
    centre
      .clone()
      .addScaledVector(axis(s, 0, 0), x)
      .addScaledVector(axis(0, 1, 0), y)
      .addScaledVector(axis(0, 0, 1), z);
  const knuckle = filming
    ? local(half + 0.0226, phone.width / 2 - 0.002, -0.0118)
    : local(half + 0.0207, phone.width / 2 + 0.0005, s < 0 ? -0.0009 : -0.0024);
  const position = knuckle.clone().addScaledVector(dir, -size);
  let arm;
  for (let i = 0; i < 3; i++) {
    arm = solveHandChain(skeleton, side, { position, fingerDir: dir, palmNormal: palm }, { spine: false });
    position.add(knuckle).sub(joint('index_01'));
  }
  const up = axis(0, 1, 0),
    down = up.clone().negate();
  const top = goal?.point ?? local(half - (filming ? 0.035 : 0.0375), phone.width / 2 + 0.0004, 0);
  const thumbTarget = filming
    ? local(half - 0.017, -0.015, ctx.depth + 0.001)
    : local(half - (brace ? 0.023 : 0.016), -phone.width / 2 - 0.0003, -0.0015);
  const index = joint('index_01'),
    thumb = joint('thumb_01');
  const ia = index.distanceTo(joint('index_02')),
    ib = joint('index_02').distanceTo(joint('index_03'));
  const ta = thumb.distanceTo(joint('thumb_02')),
    tb = joint('thumb_02').distanceTo(joint('thumb_03'));
  const fingertip = axis(-s, -0.29, 0),
    thumbtip = filming ? axis(-s * 0.91, 0.06, -0.55) : axis(-s, 0.2, -0.03);
  const chains = (brace ? ['thumb', 'index'] : ['thumb', ...fingers]).map(digit =>
    [1, 2, 3].map(i => bones[digit + '_0' + i + suffix])
  );
  const hinges = [
    filming ? axis(-0.4, -s, 0) : axis(0, -s * 0.34, -s),
    axis(0, 0, s),
    ...[0.04, 0.17, 0.4].map(y => axis(-y, s, 0)),
  ];
  const dip = top.clone().addScaledVector(fingertip, -0.019);
  const ip = thumbTarget.clone().addScaledVector(thumbtip, -0.014);
  const rearFingers = fingers.slice(1, filming ? 3 : 4);
  const wrap = [];
  for (let k = 0; k < 3; k++) {
    // Fold the three free fingers outside the camera end of the chassis.
    if (filming && k === 2) wrap.push(axis(-s * 0.8, -0.81, 0.32), axis(-s, -0.44, 0.67), axis(-s, 0.065, 0.45));
    else if (brace)
      wrap.push(
        axis(0.81 - k * 0.11, 0.83 - k * 0.14, -0.28),
        axis(0.85 - k * 0.07, 0.16 - k * 0.12, -0.92),
        axis(0.46, -0.58 - k * 0.06, -0.93)
      );
    else {
      const spread = filming ? 0.127 - k * 0.105 : k === 2 ? -0.6 : -0.04 - k * 0.14;
      wrap.push(axis(-s, spread, 0.05), axis(-s, spread + 0.13, 0.34), axis(-s, spread + 0.18, 0.41));
    }
  }
  let pad;
  for (let i = 0; i < 5; i++) {
    const directions = [
      ...opposition(thumb, ip, filming ? axis(s, -0.18, 1) : axis(s, -1, 0.3), ta, tb),
      thumbtip,
      ...opposition(index, dip, up, ia, ib),
      fingertip,
      ...wrap,
    ];
    solveFingerGrasp(skeleton, side, shape(arm, directions));
    for (const [digit, chain] of chains.entries()) alignFinger(chain, hinges[digit], directions, digit);
    // The trigger must hit its exact landmark. Other pads can slide along the rail.
    pad = support('index_03' + suffix, up);
    if (goal) dip.add(top).sub(pad);
    else dip.addScaledVector(up, top.clone().sub(pad).dot(up));
    if (!brace) fitBack(ctx, side, wrap, rearFingers, 0.00065);
    if (filming) {
      // Correct the bearing and height together so the last joint follows
      // the corner without folding the nail back toward the palm.
      const pinky = support('pinky_03' + suffix, down);
      const adjust = clamp((pinky.sub(centre).dot(down) - phone.width / 2 - 0.0006) / 0.05, -0.3, 0.3);
      const yaw = clamp(
        (-0.0095 -
          joint('pinky_03')
            .sub(centre)
            .dot(axis(0, 0, 1))) /
          0.028,
        -0.2,
        0.2
      );
      for (const link of wrap.slice(6)) link.applyAxisAngle(axis(0, 0, -s), adjust).applyAxisAngle(axis(0, s, 0), yaw);
    }
    if (filming) ip.add(thumbTarget).sub(support('thumb_03' + suffix, axis(0, 0, 1)));
    else
      ip.addScaledVector(
        down,
        thumbTarget
          .clone()
          .sub(support('thumb_03' + suffix, down))
          .dot(down)
      );
  }
  return { arm, pad };
}

// Only choose a new key during the lifted part of a keystroke. A second
// thumb follows the intervening beats of the same sequence.
function keyboardTargets(plan, keys, text) {
  const { active, both, pointing, taps } = plan;
  const sequence =
    text ?? (pointing ? 'Hello' : both ? (active === 'right' ? 'Hey ' : 'Wish') : active === 'right' ? 'Hi' : 'We');
  if (typeof sequence !== 'string' || !/^[a-z ]+$/i.test(sequence))
    throw RangeError('Expected letters A-Z and spaces for keyboard motion');
  const stride = both ? 2 : 1;
  for (const [side, tap] of Object.entries(taps)) {
    const index = stride * Math.floor(tap.beat) - (side === active ? 0 : 1);
    const key = i =>
      keys.find(k => k.label === sequence[((i % sequence.length) + sequence.length) % sequence.length].toLowerCase());
    const from = key(index),
      to = key(index + stride);
    tap.u = MathUtils.lerp(from.u, to.u, tap.slide);
    tap.v = MathUtils.lerp(from.v, to.v, tap.slide);
  }
  // The key changes as the descending pad first reaches the glass. Include
  // that same letter in the draft during the leading edge of each press.
  const phase = stride * taps[active].beat;
  const beat = Object.values(taps).some(tap => tap.lift <= 0.0005) ? Math.round(phase) : Math.floor(phase);
  return sequence.slice(0, 1 + (((beat % sequence.length) + sequence.length) % sequence.length));
}

export function createPhoneInteraction(figure, phone, defaults = {}) {
  const life = createIdleLife({ seed: defaults.seed });
  const support = pads(figure);
  let time = 0;
  function sample(t, overrides = {}) {
    const options = { ...defaults, ...overrides };
    const plan = samplePhoneGesture(t, options);
    const { camera, cameraButton, active, both, holder, landscape, pointing, roll } = plan;
    if (cameraButton && !phone.cameraButton) throw RangeError('Phone has no side shutter');
    if (plan.opening && phone.id !== 'flip_smartphone') throw RangeError('Opening requires a clamshell');
    const view = { ...options.view };
    if (phone.screen && !phone.keypad.length) {
      if (plan.typing) {
        view.app = 'messages';
        view.draft = keyboardTargets(plan, phone.screen.keys, options.text);
      } else if (camera) {
        view.app = 'camera';
        view.scan = options.mode === 'qr_scan';
        view.orientation = landscape ? 'landscape' : 'portrait';
        view.hand = active;
        view.recording = plan.filming;
        view.shutter = !plan.filming && plan.taps[active].lift < 0.00025;
      } else if (options.mode === 'scroll') {
        view.app ??= 'short_video';
        const beat = 0.81 * t;
        view.scroll = (options.direction === 'down' ? -1 : 1) * (Math.floor(beat) + smoothstep(frac(beat), 0.08, 0.73));
      }
    }
    phone.setOpenAngle(plan.openAngle);
    const { root, bones } = figure;
    const base = options.pose ?? {};
    const { pose } = life.sample(t, {
      pose: {
        ...base,
        gaze: [0, 0, 0],
        joints: {
          shoulder_l: { abduct: 11 },
          shoulder_r: { abduct: 11 },
          elbow_l: { flex: 11 },
          elbow_r: { flex: 11 },
          spine: { lean: camera ? 2 : 5 },
          ...base.joints,
        },
      },
      stance: false,
    });
    figure.setPose(pose);
    const reach = (bones.hand_r.position.length() + bones.lowerarm_r.position.length()) * root.scale.x;
    const rotation = root
      .getWorldQuaternion(new Quaternion())
      .multiply(turn(X, camera ? 0.09 : 0.59 - 0.14 * Math.sin((Math.PI * plan.openAngle) / 180)))
      .multiply(turn(Y, Math.PI))
      .multiply(turn(Z, roll));
    const axis = (...xyz) => unit(...xyz).applyQuaternion(rotation);
    const centre = at(bones.neck_01).addScaledVector(
      V(
        both || pointing ? 0 : -signOf(holder) * 0.115,
        plan.filming ? -0.02 : camera ? 0.155 : -0.28,
        camera ? 0.815 : (options.distance ?? 0.755)
      ).applyQuaternion(root.getWorldQuaternion(new Quaternion())),
      reach
    );
    // The hand that holds it is alive. A second hand steadies it.
    const hold = sampleHandTremor(t, { seed: defaults.seed, side: holder[0], load: 0.2, support: both || pointing ? 0.4 : 0 });
    centre.add(V(...hold.position).applyQuaternion(root.getWorldQuaternion(new Quaternion())));
    const q = rotation.clone().multiply(turn(Z, landscape ? (signOf(active) * Math.PI) / 2 : 0));
    const world = p => p.clone().applyQuaternion(q).add(centre);
    const goals = {};
    for (const [side, tap] of Object.entries(plan.taps)) {
      const normal = (cameraButton ? X : Z).clone().applyQuaternion(q);
      let local = cameraButton ? phone.cameraButton : phone.screenPoint(tap.u, tap.v);
      if (phone.keypad.length && plan.typing) {
        const key = k => 3 * (((k % 4) + 4) % 4) + 1 + (both || k % 2 ? signOf(side) : 0);
        const k = Math.floor(tap.beat);
        local = phone.keypad[key(k)].clone().lerp(phone.keypad[key(k + 1)], tap.slide);
      } else if (phone.keypad.length && (camera || options.mode === 'scroll')) {
        local = landscape ? phone.keypad[4] : phone.select;
        if (!camera) tap.lift = 0.006 * Math.sin(Math.PI * t * 1.62) ** 2;
      }
      const target = world(local);
      goals[side] = { ...tap, target, normal, point: target.clone().addScaledVector(normal, tap.lift) };
    }
    pose.gaze = { target: world(phone.screenPoint(0.5, 0.5 + 0.25 * (1 - plan.openAngle / 180))), headShare: 0.69 };
    figure.setPose(pose);
    const ctx = {
      ...plan,
      phone,
      centre,
      axis,
      figure,
      support,
      half: (landscape ? phone.height : phone.width) / 2,
      depth: phone.depth / 2,
      rise: raisedBack(phone, centre, q),
    };
    const hands = {},
      contacts = {};
    for (const side of both || pointing ? [holder, other(holder)] : [holder]) {
      const goal = goals[side],
        index = pointing && side === active;
      const solve = (cameraButton || plan.filming) && landscape ? cameraGrip : index ? pointFinger : cradle;
      const { arm, pad } = solve(ctx, side, goal);
      hands[side] = arm;
      if (goal) contacts[side] = { ...goal, pad, digit: index ? 'index' : 'thumb', error: pad.distanceTo(goal.point) };
    }
    if (!both && !pointing && options.freeHand !== 'busy') solveFingerGrasp(figure.skeleton, other(holder), 'relaxed');
    const device = phone.root;
    const wrist = bones['hand_' + holder[0]];
    if (device.parent !== wrist) wrist.add(device);
    device.position.copy(wrist.worldToLocal(centre.clone()));
    device.quaternion.copy(wrist.getWorldQuaternion(new Quaternion()).invert().multiply(q));
    device.scale.setScalar(1 / wrist.getWorldScale(V()).x);
    root.updateMatrixWorld(true);
    time = t;
    const display = phone.screen?.sample(t, { ...view, contacts });
    return { t, pose, hands, contacts, centre, display };
  }
  function step(dt, options) {
    if (!Number.isFinite(dt) || dt < 0) throw RangeError('Expected nonnegative seconds');
    return sample(time + dt, options);
  }
  return { sample, step };
}
