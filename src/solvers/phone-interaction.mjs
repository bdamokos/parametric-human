// Device-space gestures. +X is the reader's right, +Z comes out of the glass.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { solveHandChain, solveFingerGrasp } from './hand-ik.mjs';
import { PHONE_HOLDS, planPhoneHold } from './phone-hold.mjs';
import { reachThumb } from './thumb-reach.mjs';
import { fitDigits } from '../shared/hand-contact.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { longNails, nailEnd, nailGap } from '../shared/nail-reach.mjs';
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
    const root = /^(?:hand|index_01(?:_half|_pad)?)_([lr])$/.exec(name), rest = /^pinky_02(?:_half|_pad)?_([lr])$/.exec(name);
    if (!root && !rest && !/^(thumb|index|middle|ring|pinky)_03_/.test(name)) continue;
    const key = root ? 'root_' + root[1] : rest ? 'rest_' + rest[1] : name;
    if (!byBone.has(key)) byBone.set(key, []);
    byBone.get(key).push(i);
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
  // Every point of the skin round the `root` of an index finger, or of the
  // middle link of a little finger, on which a phone can `rest`.
  support.each = (part, suffix, visit) => {
    const p = V();
    for (const i of byBone.get(part + suffix) ?? []) visit(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
  };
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
      v: 0.61 + (direction === 'up' ? 1 : -1) * (0.115 - 0.21 * swipe),
      lift: 0.009 * Math.sin(Math.PI * smoothstep(stroke, 0.52, 1)) ** 2,
    };
    roll += 0.034 * signOf(hand) * (swipe - 0.5);
  } else if (typing) {
    for (const side of both ? [hand, other(hand)] : [hand]) {
      const beat = t * (both ? 2.45 : 3.25) + (side === hand ? 0 : 0.5);
      const k = Math.floor(beat),
        f = frac(beat);
      const key = i => 0.5 + signOf(side) * (both ? 0.2 + 0.075 * Math.sin(i * 2.4) : 0.1 + 0.09 * Math.sin(i * 2.4));
      const row = i => 0.73 + 0.045 * Math.cos(i * 3.7);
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

// Which hold suits the phone, and the angles a thumb likes over the glass. The
// hold is solved once for each hand and phone, and the thumb moves on its own.
function phoneHold(ctx, side) {
  const { figure, holds, half, high, depth, both, landscape, active, phone } = ctx;
  const scale = figure.root.scale.x, size = palmLength(figure, '_' + side[0]);
  // Long nails round the far edge would stand up in front of the glass.
  const round = 2 * half <= 0.95 * size && !['middle', 'ring'].some(digit => longNails(figure.skeleton, digit, side[0]).length);
  const name = both ? 'pair' : round ? 'wrap' : 'along';
  const key = [side, name, scale, landscape && active].join();
  if (!holds.has(key)) {
    const thumb = PHONE_HOLDS[name].thumb.map(MathUtils.degToRad);
    // The camera plate and lenses, seen from this side of the phone as it is held.
    const s = signOf(side),
      quarter = landscape ? signOf(active) : 0;
    const raised = phone.raised.map(([x, y, w, h, rise]) => ({
      center: quarter ? [-s * quarter * y, quarter * x, -depth] : [s * x, y, -depth],
      half: quarter ? [h / 2, w / 2, rise] : [w / 2, h / 2, rise],
    }));
    holds.set(key, {
      ...planPhoneHold(figure.skeleton, side, { half: [half, high, depth], raised, scale, hold: PHONE_HOLDS[name] }),
      thumb,
    });
  }
  return holds.get(key);
}

function cradle(ctx, side, goal) {
  const { figure, axis, centre, half, depth, support } = ctx;
  const { skeleton } = figure,
    s = signOf(side),
    suffix = '_' + side[0];
  const hold = phoneHold(ctx, side);
  const out = ([x, y, z]) => axis(s * x, y, z);
  const place = (x, y, z) =>
    centre
      .clone()
      .addScaledVector(axis(s, 0, 0), x)
      .addScaledVector(axis(0, 1, 0), y)
      .addScaledVector(axis(0, 0, 1), z);
  const folded = ctx.guard;
  const target = goal?.point ?? place(half - 0.018 + folded * 0.036, -0.008, depth + 0.001 + folded * 0.01);
  const arm = solveHandChain(
    skeleton,
    side,
    { position: place(...hold.wrist), fingerDir: out(hold.dir), palmNormal: out(hold.palm) },
    { spine: false }
  );
  hold.model.apply(hold.values);
  const reach = (target, tap) =>
    reachThumb(hold.model, {
      target,
      normal: axis(0, 0, 1),
      home: hold.thumb,
      support: (normal, rise) => support('thumb_03' + suffix, normal, rise),
      tap,
    });
  // A pad behind a long nail only gets to the glass with the thumb laid flat.
  // Where that is out of reach the thumb taps with its nail, at every key.
  let tap = 'pad';
  const nail = longNails(skeleton, 'thumb', side[0]);
  if (nail.length) {
    const key = [side, ctx.both, ctx.typing, goal?.area.length, 'tap'].join();
    if (!ctx.holds.has(key)) ctx.holds.set(key, (goal?.area ?? [target]).some(point => {
      const missed = reach(point).distanceTo(point);
      return missed > 0.0005 || nailGap(nail, figure.bones['thumb_03' + suffix], point, axis(0, 0, 1)).gap < 0;
    }) ? 'nail' : 'pad');
    tap = ctx.holds.get(key);
  }
  return { arm, pad: reach(target, tap), tap };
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

// The same with long nails: the finger lies down until its nail is clear, and
// the others lift off the glass.
const LYING = {
  index: { mcp: -14, pip: 4, dip: -2, spread: 4 },
  middle: { mcp: -6, pip: 58, dip: 30, spread: 2 },
  ring: { mcp: 2, pip: 66, dip: 32, spread: -3 },
  pinky: { mcp: 8, pip: 70, dip: 32, spread: -9 },
};

function pointFinger(ctx, side, goal) {
  const { figure, axis, support, holds } = ctx;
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
  const nail = longNails(skeleton, 'index', side[0]), key = side + ' index';
  const upright = anglesOf(model, POINTING), lying = anglesOf(model, { ...POINTING, ...LYING });
  let arm, pad;
  if (nail.length && !holds.has(key)) {
    // The pose of the hand over the glass is the same at every key.
    let low = 0, high = 1;
    for (let i = 0; i < 10; i++) {
      const share = i ? 0.5 * (low + high) : 1;
      arm = solveHandChain(skeleton, side, { position, fingerDir: dir, palmNormal: palm }, { spine: false });
      model.apply(upright.map((value, k) => MathUtils.lerp(value, lying[k], share)));
      const { gap } = nailGap(nail, model.digits.index.at(-1).bone, support('index_03' + suffix, goal.normal), goal.normal);
      if (gap > 0.0005) high = share;
      else if (!i) break;
      else low = share;
    }
    holds.set(key, fitDigits(model, 'pointing', upright.map((value, k) => MathUtils.lerp(value, lying[k], high))));
  }
  const values = holds.get(key) ?? upright;
  let tap = 'pad';
  for (let i = 0; i < 6; i++) {
    arm = solveHandChain(skeleton, side, { position, fingerDir: dir, palmNormal: palm }, { spine: false });
    model.apply(values);
    pad = support('index_03' + suffix, goal.normal);
    // A nail that is still lower taps in its place.
    if (nail.length) {
      const end = nailEnd(nail, model.digits.index.at(-1).bone, goal.normal.clone().negate());
      if (end.dot(goal.normal) < pad.dot(goal.normal)) [pad, tap] = [end, 'nail'];
    }
    if (pad.distanceTo(goal.point) < 0.00001) break;
    position.add(goal.point).sub(pad);
  }
  return { arm, pad, tap };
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
// Keep the centre of the viewfinder clear. The root of the index finger lies
// beside the end of the phone, as far out as the hand is thick.
function cameraGrip(ctx, side, goal) {
  let grip, clear = 0;
  for (let round = 0; round < 3; round++) {
    grip = holdCamera(ctx, side, goal, clear);
    const { centre, axis, half, phone, support } = ctx, out = axis(signOf(side), 0, 0), up = axis(0, 1, 0), near = axis(0, 0, 1);
    let sunk = 0;
    support.each('root', '_' + side[0], p => {
      p.sub(centre);
      if (Math.abs(p.dot(up)) < phone.width / 2 && Math.abs(p.dot(near)) < phone.depth / 2 + 0.0004) sunk = Math.max(sunk, half - p.dot(out));
    });
    if (sunk <= 0) break;
    clear += sunk + 0.0001;
  }
  return grip;
}

function holdCamera(ctx, side, goal, clear) {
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
    ? local(half + 0.0226 + clear, phone.width / 2 - 0.002, -0.0118)
    : local(half + 0.0207 + clear, phone.width / 2 + 0.0005, s < 0 ? -0.0009 : -0.0024);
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
    ? local(half - 0.017 + clear, -0.015, ctx.depth + 0.001)
    : local(half - (brace ? 0.023 : 0.016) + clear, -phone.width / 2 - 0.0003, -0.0015);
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
  let pad, sunk = 0;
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
      support.each('rest', suffix, p => {
        p.sub(centre);
        if (Math.abs(p.dot(axis(0, 0, 1))) < phone.depth / 2 + 0.0004) sunk = Math.max(sunk, phone.width / 2 + 0.0001 - p.dot(down));
      });
      const adjust = clamp((pinky.sub(centre).dot(down) - phone.width / 2 - 0.0006 - sunk) / 0.05, -0.3, 0.3);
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
    // A thumb presses the part of a key that lies closest to where it works
    // with ease. A pointing finger goes for the middle.
    const ease = 0.5 + signOf(side) * (both ? 0.2 : 0.14), part = 0.38;
    const aim = ({ u, v, width, height }) => pointing ? { u, v } : {
      u: u + clamp(ease - u, -part * width, part * width),
      v: v + clamp(0.75 - v, -part * height, part * height),
    };
    const from = aim(key(index)),
      to = aim(key(index + stride));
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
  const { seed, standing } = defaults, life = createIdleLife({ seed, standing, way: 0 });
  const support = pads(figure);
  const holds = new Map();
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
          ...!standing && { shoulder_l: { abduct: 11 }, shoulder_r: { abduct: 11 }, elbow_l: { flex: 11 }, elbow_r: { flex: 11 } },
          spine: { lean: camera ? 2 : 5 },
          ...base.joints,
        },
      },
      stance: Boolean(standing),
    });
    let rotation, centre, q;
    const axis = (...xyz) => unit(...xyz).applyQuaternion(rotation);
    const world = p => p.clone().applyQuaternion(q).add(centre);
    // The phone is held before the chest. The head turns to it once the body
    // has taken up its pose.
    const lookAtPhone = () => {
      const reach = (bones.hand_r.position.length() + bones.lowerarm_r.position.length()) * root.scale.x;
      rotation = root
        .getWorldQuaternion(new Quaternion())
        .multiply(turn(X, camera ? 0.09 : 0.59 - 0.14 * Math.sin((Math.PI * plan.openAngle) / 180)))
        .multiply(turn(Y, Math.PI))
        .multiply(turn(Z, roll));
      centre = at(bones.neck_01).addScaledVector(
        V(
          both || pointing ? 0 : -signOf(holder) * 0.115,
          plan.filming ? -0.02 : camera ? 0.155 : -0.28,
          camera ? 0.815 : (options.distance ?? 0.755)
        ).applyQuaternion(root.getWorldQuaternion(new Quaternion())),
        reach
      );
      // The hand that holds it is alive. A second hand steadies it.
      const hold = sampleHandTremor(t, { seed: defaults.seed, side: holder, load: 0.2, support: both || pointing ? 0.4 : 0 });
      centre.add(V(...hold.position).applyQuaternion(root.getWorldQuaternion(new Quaternion())));
      q = rotation.clone().multiply(turn(Z, landscape ? (signOf(active) * Math.PI) / 2 : 0));
      return world(phone.screenPoint(0.5, 0.5 + 0.25 * (1 - plan.openAngle / 180)));
    };
    pose.gaze = { target: lookAtPhone, headShare: 0.69 };
    figure.setPose(pose);
    const goals = {};
    for (const [side, tap] of Object.entries(plan.taps)) {
      const normal = (cameraButton ? X : Z).clone().applyQuaternion(q);
      let local = cameraButton ? phone.cameraButton : phone.screenPoint(tap.u, tap.v);
      if (phone.keypad.length && plan.typing) {
        // One thumb crosses between the middle and the far column of the upper
        // three rows, two thumbs each keep to their own column.
        const key = k => 3 * (((k % 3) + 3) % 3) + 1 + (both ? signOf(side) : k % 2 ? -signOf(side) : 0);
        const k = Math.floor(tap.beat);
        local = phone.keypad[key(k)].clone().lerp(phone.keypad[key(k + 1)], tap.slide);
      } else if (phone.keypad.length && (camera || options.mode === 'scroll')) {
        local = landscape ? phone.keypad[4] : phone.select;
        if (!camera) tap.lift = 0.006 * Math.sin(Math.PI * t * 1.62) ** 2;
      }
      const target = world(local);
      // The part of the screen that this thumb works in.
      const s = signOf(side), [near, far, low, high] = plan.typing ? [both ? 0.06 : -0.04, both ? 0.32 : 0.24, 0.66, 0.8] : [0.04, 0.2, 0.4, 0.74];
      const area = phone.keypad.length || !plan.typing && options.mode !== 'scroll' ? [target] : [near, far].flatMap(u => [low, high].map(v => world(phone.screenPoint(0.5 + s * u, v))));
      goals[side] = { ...tap, area, target, normal, point: target.clone().addScaledVector(normal, tap.lift) };
    }
    const ctx = {
      ...plan,
      phone,
      centre,
      axis,
      figure,
      support,
      holds,
      half: (landscape ? phone.height : phone.width) / 2,
      high: (landscape ? phone.width : phone.height) / 2,
      depth: phone.depth / 2,
      rise: raisedBack(phone, centre, q),
    };
    const hands = {},
      contacts = {};
    for (const side of both || pointing ? [holder, other(holder)] : [holder]) {
      const goal = goals[side],
        index = pointing && side === active;
      const solve = (cameraButton || plan.filming) && landscape ? cameraGrip : index ? pointFinger : cradle;
      const { arm, pad, tap = 'pad' } = solve(ctx, side, goal);
      hands[side] = arm;
      if (!goal) continue;
      const { area, ...asked } = goal;
      contacts[side] = { ...asked, pad, tap, digit: index ? 'index' : 'thumb', error: pad.distanceTo(goal.point) };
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
