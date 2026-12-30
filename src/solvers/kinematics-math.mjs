// Shared kinematics math for articulated IK solvers: minimum-jerk easing,
// swing-twist anatomical ROM clamping, bind-calibrated skeleton models,
// capsule self-collision geometry, site-frame reading, and zero-allocation
// hierarchical nullspace damped least-squares (DLS).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createHelperDriver } from '../shared/helpers.mjs';
import { turnFolds } from '../shared/hinge-fold.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { bodyCapsules } from './body-capsules.mjs';

const DEG = Math.PI / 180;
const { abs, atan2, cos, hypot, max, min, sin, sqrt } = Math;

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const DOWN = new Vector3(0, -1, 0);

const _v0 = new Vector3();
const _v1 = new Vector3();
const _v2 = new Vector3();
const _v3 = new Vector3();
const _q0 = new Quaternion();
const _q1 = new Quaternion();
const _q2 = new Quaternion();
const _q3 = new Quaternion();
const _m0 = new Matrix4();
const _m1 = new Matrix4();

export const clamp01 = x => (x <= 0 ? 0 : x >= 1 ? 1 : x);
export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Expected finite ${name}`);
  }
  return value;
}

/**
 * Quintic minimum-jerk easing curve on [0, 1]: 10t^3 - 15t^4 + 6t^5.
 * Zero velocity and zero acceleration at both endpoints.
 */
export function minJerk(t) {
  finite(t, 't');
  const u = clamp01(t);
  return u * u * u * (10 + u * (-15 + 6 * u));
}

/** First derivative of minJerk(t) with respect to t on [0, 1]. */
export function minJerkDerivative(t) {
  finite(t, 't');
  if (t <= 0 || t >= 1) return 0;
  const om = 1 - t;
  return 30 * t * t * om * om;
}

/** Second derivative of minJerk(t) with respect to t on [0, 1]. */
export function minJerkSecondDerivative(t) {
  finite(t, 't');
  if (t <= 0 || t >= 1) return 0;
  return 60 * t * (1 - t) * (1 - 2 * t);
}

/**
 * Decompose unit quaternion `q` into swing * twist about unit `axis`,
 * where `twist` rotates purely around `axis` and `swing` has zero twist component.
 * Returns `{ swing, twist, twistAngle }` with canonical w >= 0 hemispheres.
 */
export function swingTwistDecompose(q, axis, outSwing = new Quaternion(), outTwist = new Quaternion()) {
  const ax = axis.x, ay = axis.y, az = axis.z;
  const alen = hypot(ax, ay, az);
  if (!(alen > 1e-12)) throw new RangeError('Expected a nonzero twist axis');
  const ux = ax / alen, uy = ay / alen, uz = az / alen;

  // Canonicalize hemisphere of q so w >= 0.
  let qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const qlen = hypot(qx, qy, qz, qw);
  if (!(qlen > 1e-12)) {
    outSwing.identity();
    outTwist.identity();
    return { swing: outSwing, twist: outTwist, twistAngle: 0 };
  }
  const inv = (qw < 0 ? -1 : 1) / qlen;
  qx *= inv; qy *= inv; qz *= inv; qw *= inv;

  const proj = qx * ux + qy * uy + qz * uz;
  let tx = ux * proj, ty = uy * proj, tz = uz * proj, tw = qw;
  const tlen = hypot(tx, ty, tz, tw);
  if (tlen > 1e-12) {
    const tinv = (tw < 0 ? -1 : 1) / tlen;
    tx *= tinv; ty *= tinv; tz *= tinv; tw *= tinv;
  } else {
    tx = 0; ty = 0; tz = 0; tw = 1;
  }
  outTwist.set(tx, ty, tz, tw);

  // swing = q * twist^{-1}
  outSwing.set(
    qx * tw - qw * tx - qy * tz + qz * ty,
    qy * tw - qw * ty - qz * tx + qx * tz,
    qz * tw - qw * tz - qx * ty + qy * tx,
    qw * tw + qx * tx + qy * ty + qz * tz,
  ).normalize();
  if (outSwing.w < 0) outSwing.set(-outSwing.x, -outSwing.y, -outSwing.z, -outSwing.w);

  const sinHalf = tx * ux + ty * uy + tz * uz;
  const twistAngle = 2 * atan2(sinHalf, tw);
  return { swing: outSwing, twist: outTwist, twistAngle };
}

/**
 * Clamp a rotation quaternion `q` in anatomical space (u = +X flexion/pitch,
 * axis = +Y axial twist, w = +Z abduction/lateral bend) against elliptical
 * swing-cone and twist limits:
 *   { swingU: [minRad, maxRad], swingW: [minRad, maxRad], twist: [minRad, maxRad] }
 * Smooth, deterministic, finite, and free of Euler gimbal flips.
 */
export function clampSwingTwist(q, limits, out = new Quaternion()) {
  const { swingU = [-Math.PI, Math.PI], swingW = [-Math.PI, Math.PI], twist: twistLim = [-Math.PI, Math.PI] } = limits;
  const { swing, twistAngle } = swingTwistDecompose(q, Y, _q0, _q1);

  const clampedTwist = clamp(twistAngle, twistLim[0], twistLim[1]);
  const halfT = 0.5 * clampedTwist;
  _q1.set(0, sin(halfT), 0, cos(halfT));

  // Extract swing rotation vector s in the XZ plane (orthogonal to Y).
  const sinHalf = hypot(swing.x, swing.y, swing.z);
  let sx = 0, sz = 0;
  if (sinHalf > 1e-12) {
    const angle = 2 * atan2(sinHalf, swing.w);
    const scale = angle / sinHalf;
    sx = swing.x * scale;
    sz = swing.z * scale;
  }

  // Elliptical cone projection per quadrant.
  const limX = sx >= 0 ? swingU[1] : -swingU[0];
  const limZ = sz >= 0 ? swingW[1] : -swingW[0];
  if (limX <= 1e-9) sx = 0;
  if (limZ <= 1e-9) sz = 0;
  if (limX > 1e-9 && limZ > 1e-9) {
    const r = hypot(sx / limX, sz / limZ);
    if (r > 1) {
      sx /= r;
      sz /= r;
    }
  } else if (limX > 1e-9) {
    sx = clamp(sx, swingU[0], swingU[1]);
  } else if (limZ > 1e-9) {
    sz = clamp(sz, swingW[0], swingW[1]);
  }

  const mag = hypot(sx, sz);
  if (mag > 1e-12) {
    const halfS = 0.5 * mag;
    const k = sin(halfS) / mag;
    _q0.set(sx * k, 0, sz * k, cos(halfS));
  } else {
    _q0.identity();
  }

  out.multiplyQuaternions(_q0, _q1).normalize();
  if (out.w < 0) out.set(-out.x, -out.y, -out.z, -out.w);
  return out;
}

// Anatomical swing-twist limits in radians per bone (character-aligned bind frame:
// +X = sagittal pitch/flexion, +Y = axial twist, +Z = coronal lean/abduction).
// Left/right coronal and twist asymmetries are mirrored automatically for *_r.
const BASE_LIMITS = {
  spine_01: { swingU: [-32 * DEG, 45 * DEG], swingW: [-24 * DEG, 24 * DEG], twist: [-28 * DEG, 28 * DEG] },
  spine_02: { swingU: [-30 * DEG, 45 * DEG], swingW: [-24 * DEG, 24 * DEG], twist: [-30 * DEG, 30 * DEG] },
  spine_03: { swingU: [-28 * DEG, 42 * DEG], swingW: [-22 * DEG, 22 * DEG], twist: [-32 * DEG, 32 * DEG] },
  neck_01:  { swingU: [-42 * DEG, 48 * DEG], swingW: [-32 * DEG, 32 * DEG], twist: [-48 * DEG, 48 * DEG] },
  head:     { swingU: [-38 * DEG, 42 * DEG], swingW: [-28 * DEG, 28 * DEG], twist: [-42 * DEG, 42 * DEG] },
  clavicle: { swingU: [-18 * DEG, 22 * DEG], swingW: [-14 * DEG, 32 * DEG], twist: [-16 * DEG, 16 * DEG] },
  upperarm: { swingU: [-175 * DEG, 72 * DEG], swingW: [-52 * DEG, 172 * DEG], twist: [-95 * DEG, 105 * DEG] },
  lowerarm: { swingU: [-152 * DEG, 6 * DEG], swingW: [-8 * DEG, 8 * DEG], twist: [-95 * DEG, 95 * DEG] },
  hand:     { swingU: [-75 * DEG, 75 * DEG], swingW: [-35 * DEG, 42 * DEG], twist: [-20 * DEG, 20 * DEG] },
  thigh:    { swingU: [-140 * DEG, 42 * DEG], swingW: [-38 * DEG, 78 * DEG], twist: [-58 * DEG, 58 * DEG] },
  calf:     { swingU: [-4 * DEG, 154 * DEG], swingW: [-6 * DEG, 6 * DEG], twist: [-16 * DEG, 16 * DEG] },
  foot:     { swingU: [-52 * DEG, 62 * DEG], swingW: [-34 * DEG, 34 * DEG], twist: [-28 * DEG, 28 * DEG] },
  ball:     { swingU: [-65 * DEG, 38 * DEG], swingW: [-10 * DEG, 10 * DEG], twist: [-8 * DEG, 8 * DEG] },
};

function mirrorLimit(lim) {
  return {
    swingU: [lim.swingU[0], lim.swingU[1]],
    swingW: [-lim.swingW[1], -lim.swingW[0]],
    twist: [-lim.twist[1], -lim.twist[0]],
  };
}

export const ANATOMICAL_LIMITS = Object.freeze(Object.fromEntries([
  ['spine_01', Object.freeze(BASE_LIMITS.spine_01)],
  ['spine_02', Object.freeze(BASE_LIMITS.spine_02)],
  ['spine_03', Object.freeze(BASE_LIMITS.spine_03)],
  ['neck_01', Object.freeze(BASE_LIMITS.neck_01)],
  ['head', Object.freeze(BASE_LIMITS.head)],
  ...['clavicle', 'upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot', 'ball'].flatMap(name => [
    [name + '_l', Object.freeze(BASE_LIMITS[name])],
    [name + '_r', Object.freeze(mirrorLimit(BASE_LIMITS[name]))],
  ]),
]));

// Articulated chain order from root outward.
export const ARTICULATED_BONES = Object.freeze([
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l',
  'thigh_r', 'calf_r', 'foot_r', 'ball_r',
]);

// Weighting per bone so the DLS solver naturally distributes motion across
// realistic joints (pelvis/spine/hips/shoulders move more willingly than wrists/clavicles).
const DEFAULT_STIFFNESS = {
  pelvis: 1.0,
  spine_01: 0.7, spine_02: 0.75, spine_03: 0.75,
  neck_01: 0.7, head: 0.8,
  clavicle_l: 0.35, clavicle_r: 0.35,
  upperarm_l: 1.0, upperarm_r: 1.0,
  lowerarm_l: 1.0, lowerarm_r: 1.0,
  hand_l: 0.75, hand_r: 0.75,
  thigh_l: 1.0, thigh_r: 1.0,
  calf_l: 1.0, calf_r: 1.0,
  foot_l: 0.85, foot_r: 0.85,
  ball_l: 0.4, ball_r: 0.4,
};

// Anatomical per-axis DOF mobility [flex/pitch (X), twist (Y), abduct/varus (Z)].
// Hinge joints (elbows, knees) zero out varus/valgus in the Jacobian itself so
// DLS routes lateral alignment through shoulder/hip instead of fighting ROM clamps.
const DEFAULT_AXIS_WEIGHTS = {
  lowerarm_l: [1.0, 0.75, 0.0],
  lowerarm_r: [1.0, 0.75, 0.0],
  calf_l: [1.0, 0.12, 0.0],
  calf_r: [1.0, 0.12, 0.0],
  hand_l: [0.9, 0.2, 0.65],
  hand_r: [0.9, 0.2, 0.65],
  ball_l: [1.0, 0.05, 0.05],
  ball_r: [1.0, 0.05, 0.05],
};

// Non-adjacent capsule pairs that must not penetrate during wide motion.
const COLLISION_EXCLUDED = new Set([
  'pelvis|waist', 'waist|chest', 'chest|neck', 'neck|head', 'pelvis|chest', 'chest|head', 'waist|head',
  'chest|shoulder', 'shoulder|upper_arm', 'upper_arm|forearm', 'forearm|hand',
  'pelvis|thigh', 'waist|thigh', 'thigh|shin', 'shin|foot',
]);

function capsulePairExcluded(a, b) {
  if (a.bone === b.bone) return true;
  if (a.part.startsWith('thumb_') || a.part.startsWith('index_') || a.part.startsWith('middle_') || a.part.startsWith('ring_') || a.part.startsWith('pinky_')) return true;
  if (b.part.startsWith('thumb_') || b.part.startsWith('index_') || b.part.startsWith('middle_') || b.part.startsWith('ring_') || b.part.startsWith('pinky_')) return true;
  if (a.side === b.side) {
    if (COLLISION_EXCLUDED.has(`${a.part}|${b.part}`) || COLLISION_EXCLUDED.has(`${b.part}|${a.part}`)) return true;
  }
  if ((a.side === null || b.side === null) && (COLLISION_EXCLUDED.has(`${a.part}|${b.part}`) || COLLISION_EXCLUDED.has(`${b.part}|${a.part}`))) return true;
  // Adjacent shoulders/neck/chest and hips/pelvis touch naturally at bind.
  if ((a.part === 'shoulder' && b.part === 'neck') || (b.part === 'shoulder' && a.part === 'neck')) return true;
  if ((a.part === 'shoulder' && b.part === 'head') || (b.part === 'shoulder' && a.part === 'head')) return true;
  if ((a.part === 'shoulder' && b.part === 'shoulder') || (a.part === 'upper_arm' && b.part === 'chest') || (b.part === 'upper_arm' && a.part === 'chest')) return true;
  if (a.part === 'thigh' && b.part === 'thigh') return true;
  return false;
}

const modelCache = new WeakMap();

/**
 * Bind-calibrated articulated skeleton model for IK solvers.
 * Computes bind-pose anatomical frames, ancestor lookup, helper drivers,
 * and local-space body capsules once per figure.
 */
export function createSkeletonModel(human) {
  if (!human?.skeleton || !human?.bones) throw new TypeError('Expected an assembled figure with skeleton and bones');
  if (modelCache.has(human)) return modelCache.get(human);

  const { skeleton, bones } = human;
  const boneIndex = new Map(skeleton.bones.map((b, i) => [b.name, i]));
  const bindP = new Map();
  const bindQ = new Map();
  const bindLocalQ = new Map();

  for (let i = 0; i < skeleton.bones.length; i++) {
    const b = skeleton.bones[i];
    _m0.copy(skeleton.boneInverses[i]).invert();
    const p = new Vector3(), q = new Quaternion(), s = new Vector3();
    _m0.decompose(p, q, s);
    bindP.set(b.name, p);
    bindQ.set(b.name, q.normalize());
  }

  for (const b of skeleton.bones) {
    const pq = b.parent && bindQ.has(b.parent.name) ? bindQ.get(b.parent.name) : _q0.identity();
    const localQ = pq.clone().invert().multiply(bindQ.get(b.name)).normalize();
    bindLocalQ.set(b.name, localQ);
  }

  // Straighten limb bind rotations to DOWN (matching pose-bridge.mjs) so anatomical
  // zero (0, 0, 0) corresponds to hanging arms and straight legs on every rig,
  // regardless of MPFB A-pose abduction or slight rest knee/elbow bend.
  const straightQ = new Map();
  for (const [name, q] of bindQ) straightQ.set(name, q.clone());
  const limbChild = {
    upperarm_l: 'lowerarm_l', lowerarm_l: 'hand_l', hand_l: 'middle_01_l',
    upperarm_r: 'lowerarm_r', lowerarm_r: 'hand_r', hand_r: 'middle_01_r',
    thigh_l: 'calf_l', calf_l: 'foot_l',
    thigh_r: 'calf_r', calf_r: 'foot_r',
  };
  for (const [name, childName] of Object.entries(limbChild)) {
    if (!bindP.has(name) || !bindP.has(childName)) continue;
    const axis = bindP.get(childName).clone().sub(bindP.get(name));
    if (axis.lengthSq() > 1e-10) {
      axis.normalize();
      straightQ.get(name).premultiply(new Quaternion().setFromUnitVectors(axis, DOWN)).normalize();
    }
  }

  // Character-aligned anatomical frame for swing-twist ROM clamping:
  // For each bone b with parent p, let P = straightQ[p], S = P^{-1} * straightQ[b].
  // Then q_local = P^{-1} * Q_anat * P * S, matching pose-bridge.mjs exact conventions.
  const joints = [];
  const jointByName = new Map();
  for (const name of ARTICULATED_BONES) {
    const bone = bones[name];
    if (!bone || !straightQ.has(name)) continue;
    const parentStraightQ = bone.parent && straightQ.has(bone.parent.name)
      ? straightQ.get(bone.parent.name).clone()
      : new Quaternion();
    const restQ = parentStraightQ.clone().invert().multiply(straightQ.get(name)).normalize();
    const restInv = restQ.clone().invert();
    const qToAnat = parentStraightQ;
    const qFromAnat = parentStraightQ.clone().invert();
    const entry = {
      name,
      bone,
      restQ,
      restInv,
      qToAnat,
      qFromAnat,
      limits: ANATOMICAL_LIMITS[name] ?? null,
      stiffness: DEFAULT_STIFFNESS[name] ?? 0.8,
      axisWeights: DEFAULT_AXIS_WEIGHTS[name] ?? [1, 1, 1],
      isPelvis: name === 'pelvis',
      ancestors: new Set(),
    };
    let cur = bone;
    while (cur) {
      entry.ancestors.add(cur.name);
      cur = cur.parent;
    }
    joints.push(entry);
    jointByName.set(name, entry);
  }

  // Local-space body capsules (reusing bodyCapsules when skin exists, or bone segments otherwise).
  const capsules = extractLocalCapsules(human, bones, bindP);
  const capsulePairs = [];
  for (let i = 0; i < capsules.length; i++) {
    for (let j = i + 1; j < capsules.length; j++) {
      if (!capsulePairExcluded(capsules[i], capsules[j])) {
        capsulePairs.push([i, j]);
      }
    }
  }

  // Helper bone driver for natural knee/hip/shoulder/elbow flesh deformation.
  const driveHelpers = createHelperDriver(human);
  const lowerArms = ['lowerarm_l', 'lowerarm_r'].map(n => bones[n]).filter(Boolean);

  // Hand models for palm site frames.
  const hands = {
    left: handModel(skeleton, 'left'),
    right: handModel(skeleton, 'right'),
  };

  // Precomputed bind-space site offsets (in metres in bone local space).
  const headP = bindP.get('head');
  const neckP = bindP.get('neck_01');
  const headScale = headP && neckP ? max(0.08, headP.distanceTo(neckP) * 1.1) : 0.11;

  const model = {
    human,
    skeleton,
    bones,
    boneIndex,
    bindP,
    bindQ,
    bindLocalQ,
    joints,
    jointByName,
    capsules,
    capsulePairs,
    hands,
    headScale,
    syncHelpers() {
      for (const arm of lowerArms) turnFolds(skeleton, arm);
      driveHelpers();
      human.root.updateMatrixWorld(true);
    },
    clampJoint(entry, customLimits) {
      const lim = customLimits?.[entry.name] ?? entry.limits;
      if (!lim) return;
      // qAnat = qToAnat * (q_local * restInv) * qFromAnat
      _q2.multiplyQuaternions(entry.bone.quaternion, entry.restInv);
      _q3.multiplyQuaternions(entry.qToAnat, _q2).multiply(entry.qFromAnat).normalize();
      clampSwingTwist(_q3, lim, _q2);
      // q_local = qFromAnat * qClamped * qToAnat * restQ
      entry.bone.quaternion.multiplyQuaternions(entry.qFromAnat, _q2).multiply(entry.qToAnat).multiply(entry.restQ).normalize();
    },
  };
  modelCache.set(human, model);
  return model;
}

function extractLocalCapsules(human, bones, bindP) {
  const list = [];
  let raw = null;
  try {
    raw = bodyCapsules(human);
  } catch {
    raw = null;
  }
  const partToBone = (part, side) => {
    const s = side === 'left' ? '_l' : side === 'right' ? '_r' : '';
    switch (part) {
      case 'pelvis': return 'pelvis';
      case 'waist': return 'spine_01';
      case 'chest': return 'spine_03';
      case 'neck': return 'neck_01';
      case 'head': return 'head';
      case 'shoulder': return 'clavicle' + s;
      case 'upper_arm': return 'upperarm' + s;
      case 'forearm': return 'lowerarm' + s;
      case 'hand': return 'hand' + s;
      case 'thigh': return 'thigh' + s;
      case 'shin': return 'calf' + s;
      case 'foot': return 'foot' + s;
      default: return null;
    }
  };
  if (raw && raw.length) {
    human.root.updateMatrixWorld(true);
    // Bound trunk capsule radii against skeletal shoulder/hip half-width so
    // outer vertex-span capsules (e.g. tall ribcage meshes or synthetic rigs)
    // do not inflate into the hanging arms beside the torso.
    const shL = bindP.get('upperarm_l'), shR = bindP.get('upperarm_r');
    const hipL = bindP.get('thigh_l'), hipR = bindP.get('thigh_r');
    const halfShoulder = shL && shR ? 0.5 * shL.distanceTo(shR) : 0.17;
    const halfHip = hipL && hipR ? 0.5 * hipL.distanceTo(hipR) : 0.095;
    const trunkMaxRadius = {
      chest: 0.76 * halfShoulder,
      waist: 0.72 * halfShoulder,
      pelvis: Math.max(0.70 * halfShoulder, 1.25 * halfHip),
    };
    for (const c of raw) {
      const boneName = partToBone(c.part, c.side);
      const bone = boneName && bones[boneName];
      if (!bone) continue;
      _m0.copy(bone.matrixWorld).invert();
      const scale = bone.matrixWorld.getMaxScaleOnAxis() || 1;
      const a = new Vector3(c.a[0], c.a[1], c.a[2]).applyMatrix4(_m0);
      const b = new Vector3(c.b[0], c.b[1], c.b[2]).applyMatrix4(_m0);
      const cappedRadius = trunkMaxRadius[c.part] !== undefined
        ? min(c.radius, trunkMaxRadius[c.part] * scale)
        : c.radius;
      const ancestors = new Set();
      let cur = bone;
      while (cur) { ancestors.add(cur.name); cur = cur.parent; }
      list.push({
        part: c.part,
        side: c.side,
        boneName,
        bone,
        ancestors,
        localA: a,
        localB: b,
        localRadius: cappedRadius / scale,
        worldA: new Vector3(),
        worldB: new Vector3(),
        worldRadius: cappedRadius,
      });
    }
    return list;
  }
  // Fallback capsules from bind bone segments when no skin mesh is attached.
  const segments = [
    ['pelvis', null, 'pelvis', 'spine_01', 0.11],
    ['chest', null, 'spine_02', 'neck_01', 0.12],
    ['head', null, 'head', null, 0.085],
    ...[['left', '_l'], ['right', '_r']].flatMap(([side, s]) => [
      ['upper_arm', side, 'upperarm' + s, 'lowerarm' + s, 0.045],
      ['forearm', side, 'lowerarm' + s, 'hand' + s, 0.036],
      ['hand', side, 'hand' + s, 'middle_01' + s, 0.028],
      ['thigh', side, 'thigh' + s, 'calf' + s, 0.072],
      ['shin', side, 'calf' + s, 'foot' + s, 0.048],
      ['foot', side, 'foot' + s, 'ball' + s, 0.035],
    ]),
  ];
  human.root.updateMatrixWorld(true);
  for (const [part, side, fromName, toName, radius] of segments) {
    const bone = bones[fromName];
    if (!bone) continue;
    const pA = bindP.get(fromName);
    const pB = toName && bindP.get(toName) ? bindP.get(toName) : pA.clone().add(new Vector3(0, 0.1, 0));
    _m0.copy(human.skeleton.boneInverses[human.skeleton.bones.indexOf(bone)]);
    const localA = pA.clone().applyMatrix4(_m0);
    const localB = pB.clone().applyMatrix4(_m0);
    const ancestors = new Set();
    let cur = bone;
    while (cur) { ancestors.add(cur.name); cur = cur.parent; }
    list.push({
      part, side, boneName: fromName, bone, ancestors,
      localA, localB, localRadius: radius,
      worldA: new Vector3(), worldB: new Vector3(), worldRadius: radius,
    });
  }
  return list;
}

/** Update world-space endpoints of all capsules in-place (zero allocations). */
export function updateWorldCapsules(capsules) {
  for (let i = 0; i < capsules.length; i++) {
    const c = capsules[i];
    c.worldA.copy(c.localA).applyMatrix4(c.bone.matrixWorld);
    c.worldB.copy(c.localB).applyMatrix4(c.bone.matrixWorld);
    c.worldRadius = c.localRadius * (c.bone.matrixWorld.getMaxScaleOnAxis() || 1);
  }
}

/**
 * Closest points between segments A(p0, p1) and B(q0, q1) (Ericson §5.1.9).
 * Writes closest points into outA, outB and returns squared distance.
 */
export function segmentSegmentClosest(p0, p1, q0, q1, outA, outB) {
  const d1x = p1.x - p0.x, d1y = p1.y - p0.y, d1z = p1.z - p0.z;
  const d2x = q1.x - q0.x, d2y = q1.y - q0.y, d2z = q1.z - q0.z;
  const rx = p0.x - q0.x, ry = p0.y - q0.y, rz = p0.z - q0.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) {
    outA.copy(p0);
    outB.copy(q0);
    return rx * rx + ry * ry + rz * rz;
  }
  if (a <= 1e-12) {
    t = clamp01(f / e);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-12) {
      s = clamp01(-c / a);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom > 1e-12 ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    }
  }
  outA.set(p0.x + d1x * s, p0.y + d1y * s, p0.z + d1z * s);
  outB.set(q0.x + d2x * t, q0.y + d2y * t, q0.z + d2z * t);
  const dx = outA.x - outB.x, dy = outA.y - outB.y, dz = outA.z - outB.z;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * In-place lower-triangular Cholesky factorization L of symmetric n×n matrix A
 * (with tiny diagonal ridge for numerical robustness).
 */
export function choleskyFactor(A, L, n) {
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    for (let j = 0; j <= i; j++) {
      const rowJ = j * n;
      let sum = A[rowI + j];
      for (let k = 0; k < j; k++) sum -= L[rowI + k] * L[rowJ + k];
      if (i === j) {
        L[rowI + j] = sqrt(max(1e-12, sum));
      } else {
        L[rowI + j] = sum / L[rowJ + j];
      }
    }
    for (let j = i + 1; j < n; j++) L[rowI + j] = 0;
  }
}

/** Solve (L L^T) x = b in-place using pre-factorized lower triangular L (n×n). */
export function choleskySolveVec(L, b, x, n) {
  for (let i = 0; i < n; i++) {
    const row = i * n;
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= L[row + k] * x[k];
    x[i] = sum / L[row + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i];
    for (let k = i + 1; k < n; k++) sum -= L[k * n + i] * x[k];
    x[i] = sum / L[i * n + i];
  }
}

/**
 * Pre-allocated workspace for hierarchical nullspace damped least-squares (DLS).
 * Zero allocations during iterations.
 */
export function createDLSWorkspace(numDofs, maxRowsPerLevel = 48) {
  return {
    M: numDofs,
    maxRows: maxRowsPerLevel,
    N: new Float64Array(numDofs * numDofs),
    dq: new Float64Array(numDofs),
    J: new Float64Array(maxRowsPerLevel * numDofs),
    JN: new Float64Array(maxRowsPerLevel * numDofs),
    err: new Float64Array(maxRowsPerLevel),
    rhs: new Float64Array(maxRowsPerLevel),
    A: new Float64Array(maxRowsPerLevel * maxRowsPerLevel),
    L: new Float64Array(maxRowsPerLevel * maxRowsPerLevel),
    y: new Float64Array(maxRowsPerLevel),
    colB: new Float64Array(maxRowsPerLevel),
    colX: new Float64Array(maxRowsPerLevel),
    AiJN: new Float64Array(maxRowsPerLevel * numDofs),
    postureErr: new Float64Array(numDofs),
    reset() {
      this.dq.fill(0);
      this.N.fill(0);
      for (let i = 0; i < this.M; i++) this.N[i * this.M + i] = 1;
    },
    /**
     * Solve one priority level with `rows` active rows in `this.J` and `this.err`,
     * update `this.dq`, and optionally project `this.N` into the remaining nullspace.
     */
    solveLevel(rows, damping, updateNullspace = true) {
      if (rows <= 0) return;
      const M = this.M;
      const { J, JN, err, rhs, A, L, y, N, dq, colB, colX, AiJN } = this;
      const lam2 = damping * damping;

      // 1. JN = J * N, and rhs = err - J * dq
      for (let r = 0; r < rows; r++) {
        const rM = r * M;
        let jdq = 0;
        for (let c = 0; c < M; c++) jdq += J[rM + c] * dq[c];
        rhs[r] = err[r] - jdq;
        for (let c = 0; c < M; c++) {
          let sum = 0;
          for (let k = 0; k < M; k++) sum += J[rM + k] * N[k * M + c];
          JN[rM + c] = sum;
        }
      }

      // 2. A = JN * JN^T + lam^2 * I
      for (let i = 0; i < rows; i++) {
        const iM = i * M, iR = i * rows;
        for (let j = 0; j <= i; j++) {
          const jM = j * M;
          let sum = 0;
          for (let k = 0; k < M; k++) sum += JN[iM + k] * JN[jM + k];
          if (i === j) sum += lam2;
          A[iR + j] = sum;
          A[j * rows + i] = sum;
        }
      }

      // 3. Factor A = L L^T and solve A y = rhs
      choleskyFactor(A, L, rows);
      choleskySolveVec(L, rhs, y, rows);

      // 4. dq += JN^T * y
      for (let c = 0; c < M; c++) {
        let sum = 0;
        for (let r = 0; r < rows; r++) sum += JN[r * M + c] * y[r];
        dq[c] += sum;
      }

      if (!updateNullspace) return;

      // 5. Tight-ridge nullspace projector so lower-priority tasks and posture
      // regularization cannot leak through N and drag higher-priority constraints.
      const lamN2 = min(lam2, 1e-6);
      for (let i = 0; i < rows; i++) {
        A[i * rows + i] += lamN2 - lam2;
      }
      choleskyFactor(A, L, rows);
      for (let c = 0; c < M; c++) {
        for (let r = 0; r < rows; r++) colB[r] = JN[r * M + c];
        choleskySolveVec(L, colB, colX, rows);
        for (let r = 0; r < rows; r++) AiJN[r * M + c] = colX[r];
      }
      for (let i = 0; i < M; i++) {
        const iM = i * M;
        for (let j = 0; j <= i; j++) {
          let delta = 0;
          for (let r = 0; r < rows; r++) delta += JN[r * M + i] * AiJN[r * M + j];
          const val = N[iM + j] - delta;
          N[iM + j] = val;
          N[j * M + i] = val;
        }
      }
    },
    /** Apply nullspace posture pull: dq += gain * (N * postureErr). */
    applyNullspacePosture(gain) {
      if (!(gain > 0)) return;
      const M = this.M;
      const { N, postureErr, dq } = this;
      for (let i = 0; i < M; i++) {
        const iM = i * M;
        let sum = 0;
        for (let j = 0; j < M; j++) sum += N[iM + j] * postureErr[j];
        dq[i] += gain * sum;
      }
    },
  };
}

/**
 * Shortest-arc orientation error vector omega = log(qTarget * qCurrent^{-1}) in world space.
 * Rotating qCurrent by exp(0.5 * omega) produces qTarget.
 */
export function quatLogError(qCurrent, qTarget, out = new Vector3()) {
  // delta = qTarget * qCurrent^{-1}
  _q0.copy(qCurrent).invert().premultiply(qTarget).normalize();
  if (_q0.w < 0) _q0.set(-_q0.x, -_q0.y, -_q0.z, -_q0.w);
  const sinHalf = hypot(_q0.x, _q0.y, _q0.z);
  if (sinHalf < 1e-12) return out.set(0, 0, 0);
  const angle = 2 * atan2(sinHalf, _q0.w);
  const scale = angle / sinHalf;
  return out.set(_q0.x * scale, _q0.y * scale, _q0.z * scale);
}

/**
 * Apply a world-space incremental rotation vector `omega` (radians) to `bone.quaternion`
 * via parent-local exponential map, keeping `bone.quaternion` unit-length and finite.
 */
export function updateJointWorldFrames(joints, pivots, axes) {
  for (let j = 0; j < joints.length; j++) {
    const entry = joints[j];
    entry.bone.getWorldPosition(pivots[j]);
    if (entry.bone.parent) {
      entry.bone.parent.getWorldQuaternion(_q0).multiply(entry.qFromAnat).normalize();
    } else {
      _q0.copy(entry.qFromAnat);
    }
    const base = j * 3;
    const [wx, wy, wz] = entry.axisWeights;
    const s = entry.stiffness;
    axes[base].copy(X).applyQuaternion(_q0).multiplyScalar(s * wx);
    axes[base + 1].copy(Y).applyQuaternion(_q0).multiplyScalar(s * wy);
    axes[base + 2].copy(Z).applyQuaternion(_q0).multiplyScalar(s * wz);
  }
}

export function applyWorldAngularStep(bone, wx, wy, wz, maxAngle = 0.25) {
  let mag = hypot(wx, wy, wz);
  if (!(mag > 1e-12)) return;
  let sx = wx, sy = wy, sz = wz;
  if (mag > maxAngle) {
    const k = maxAngle / mag;
    sx *= k; sy *= k; sz *= k;
    mag = maxAngle;
  }
  // Convert world angular increment to parent-local space.
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_q0).invert();
  } else {
    _q0.identity();
  }
  _v0.set(sx, sy, sz).applyQuaternion(_q0);
  const half = 0.5 * mag;
  const k = sin(half) / mag;
  _q1.set(_v0.x * k, _v0.y * k, _v0.z * k, cos(half));
  bone.quaternion.premultiply(_q1).normalize();
}

/**
 * Resolve a named anatomical site on a figure to `{ bone, localOffset, localQuat, boneName }`.
 * Character bind conventions: +X figure-left, +Y up, +Z forward.
 */
export function resolveAnatomicalSite(model, siteName) {
  const { bones, bindQ, hands, headScale, human } = model;
  const boneNameMap = {
    pelvis: 'pelvis',
    waist: 'spine_01',
    back: 'spine_02',
    chest: 'spine_03',
    neck: 'neck_01',
    head: 'head',
    forehead: 'head',
    chin: 'jaw',
    cheek_l: 'head',
    cheek_r: 'head',
    mouth: 'head',
    mouth_aperture: 'head',
    shoulder_l: 'upperarm_l',
    shoulder_r: 'upperarm_r',
    elbow_l: 'lowerarm_l',
    elbow_r: 'lowerarm_r',
    hand_l: 'hand_l',
    hand_r: 'hand_r',
    palm_l: 'hand_l',
    palm_r: 'hand_r',
    fingertip_l: 'index_03_l',
    fingertip_r: 'index_03_r',
    knee_l: 'calf_l',
    knee_r: 'calf_r',
    foot_l: 'foot_l',
    foot_r: 'foot_r',
    sole_l: 'ball_l',
    sole_r: 'ball_r',
    ball_l: 'ball_l',
    ball_r: 'ball_r',
  };

  const resolvedName = boneNameMap[siteName] ?? siteName;
  let bone = bones[resolvedName];
  if (!bone && siteName === 'chin') bone = bones.head;
  if (!bone && (siteName === 'fingertip_l' || siteName === 'fingertip_r')) {
    bone = bones['hand_' + siteName.at(-1)];
  }
  if (!bone) throw new RangeError(`Unknown site "${siteName}" on figure`);

  const qBindInv = (bindQ.get(bone.name) ?? new Quaternion()).clone().invert();
  const charToLocal = v => v.clone().applyQuaternion(qBindInv);
  // Local rotation aligning site canonical frame (+X left, +Y up, +Z outward) with character space.
  let localOffset = new Vector3();
  let localQuat = qBindInv.clone();

  if (siteName === 'forehead') {
    localOffset = charToLocal(new Vector3(0, 0.72 * headScale, 0.85 * headScale));
  } else if (siteName === 'cheek_l' || siteName === 'cheek_r') {
    const sign = siteName === 'cheek_l' ? 1 : -1;
    localOffset = charToLocal(new Vector3(sign * 0.56 * headScale, 0.14 * headScale, 0.62 * headScale));
    // Outward +Z points laterally out of the cheek.
    const outward = new Vector3(sign * 0.82, 0, 0.57).normalize();
    const left = new Vector3().crossVectors(Y, outward).normalize();
    const up = new Vector3().crossVectors(outward, left).normalize();
    _m1.makeBasis(left, up, outward);
    localQuat = qBindInv.clone().multiply(new Quaternion().setFromRotationMatrix(_m1));
  } else if (siteName === 'chin') {
    localOffset = charToLocal(new Vector3(0, -0.35 * headScale, 0.62 * headScale));
  } else if (siteName === 'mouth' || siteName === 'mouth_aperture') {
    const info = human.meta?.mouth;
    if (info?.origin?.position && model.bindP.has('head')) {
      const origin = new Vector3().fromArray(info.origin.position);
      const delta = origin.sub(model.bindP.get('head'));
      localOffset = charToLocal(delta);
      const tilt = info.tilt ?? 0;
      const qMouth = new Quaternion().setFromAxisAngle(X, -tilt);
      localQuat = qBindInv.clone().multiply(qMouth);
    } else {
      localOffset = charToLocal(new Vector3(0, 0.02 * headScale, 0.82 * headScale));
    }
  } else if (siteName === 'back') {
    localOffset = charToLocal(new Vector3(0, 0.02, -0.10));
    const qBack = new Quaternion().setFromAxisAngle(Y, Math.PI);
    localQuat = qBindInv.clone().multiply(qBack);
  } else if (siteName === 'chest') {
    localOffset = charToLocal(new Vector3(0, 0.02, 0.11));
  } else if (siteName === 'shoulder_l' || siteName === 'shoulder_r') {
    const sign = siteName === 'shoulder_l' ? 1 : -1;
    localOffset = charToLocal(new Vector3(sign * 0.03, 0.055, 0));
  } else if (siteName === 'palm_l' || siteName === 'palm_r') {
    const side = siteName === 'palm_l' ? 'left' : 'right';
    const hm = hands[side];
    if (hm?.palm) {
      const len = hm.bind?.middle_01?.p ? hm.bind.middle_01.p.length() * 0.55 : 0.045;
      localOffset = hm.palm.along.clone().multiplyScalar(len);
      const along = hm.palm.along.clone().normalize();
      const normal = hm.palm.normal.clone().normalize();
      const sideAx = new Vector3().crossVectors(along, normal).normalize();
      _m1.makeBasis(sideAx, along, normal);
      localQuat = new Quaternion().setFromRotationMatrix(_m1);
    }
  }

  const ancestors = new Set();
  let cur = bone;
  while (cur) { ancestors.add(cur.name); cur = cur.parent; }

  return { siteName, boneName: bone.name, bone, localOffset, localQuat, ancestors };
}

export function evalSiteWorld(site, outPos = new Vector3(), outQuat = new Quaternion(), extraOffset = null, extraQuat = null) {
  site.bone.updateWorldMatrix(true, false);
  outPos.copy(site.localOffset);
  if (extraOffset) {
    _v1.copy(extraOffset).applyQuaternion(site.localQuat);
    outPos.add(_v1);
  }
  outPos.applyMatrix4(site.bone.matrixWorld);
  site.bone.getWorldQuaternion(outQuat).multiply(site.localQuat);
  if (extraQuat) outQuat.multiply(extraQuat);
  outQuat.normalize();
  return { position: outPos, quaternion: outQuat };
}

export function toVector3(value, name) {
  if (value?.isVector3) {
    if (!Number.isFinite(value.lengthSq())) throw new TypeError(`Expected finite ${name}`);
    return value.clone();
  }
  if (Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)) {
    return new Vector3(value[0], value[1], value[2]);
  }
  throw new TypeError(`Expected ${name} as a Vector3 or [x, y, z] of finite numbers`);
}

export function toQuaternion(value, name) {
  if (value?.isQuaternion) {
    if (!Number.isFinite(value.lengthSq()) || !(value.lengthSq() > 0)) {
      throw new TypeError(`Expected nonzero finite quaternion for ${name}`);
    }
    return value.clone().normalize();
  }
  if (Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)) {
    const q = new Quaternion(value[0], value[1], value[2], value[3]);
    if (!(q.lengthSq() > 0)) throw new TypeError(`Expected nonzero quaternion for ${name}`);
    return q.normalize();
  }
  throw new TypeError(`Expected ${name} as a Quaternion or [x, y, z, w]`);
}
