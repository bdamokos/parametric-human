// Opt-in pedestrian micro-incident reactions (heel-clip, trodden toes,
// toe-catch, and wheeled-suitcase heel-clip). Deterministic at any time in any call order.
// Metres, seconds, radians (+Y up, +Z forward, +X left, positive yaw right).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { adultParents, adultsOnly } from '../shared/grown.mjs';
import { restingHand } from '../shared/hand-contact.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { trolleyCase } from '../shared/luggage.mjs';
import { draw } from '../shared/seeded.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { toesUnder } from '../shared/sole-profile.mjs';
import { other, sign } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { face, poseLeg, rigFor, rotation, setWorld, sides, X, Y, Z } from './locomotion-rig.mjs';
import { restShoulders } from './push.mjs';
import { measureArms } from './push-plan.mjs';
import { table } from './rolling.mjs';
import { clamp, DEG, known } from './vectors.mjs';

export const MISSTEP_KINDS = Object.freeze(['heel_clip', 'toe_tread', 'toe_catch', 'suitcase_clip']);
export const MISSTEP_LIMITS = Object.freeze({
  ankleDorsiflexion: 32,
  anklePlantarflexion: 45,
  kneeFlexion: 135,
  hipFlexion: 115,
  wristFlexion: 70,
  wristExtension: 65,
  wristDeviation: 35,
  elbowFlexion: 140,
});

const UP = new Vector3(0, 1, 0);
const SPINE = ['spine_01', 'spine_02', 'spine_03'];
const ROLES = ['clipped', 'trailing'];
const PLAN_OPTIONS = [
  'human', 'skeleton', 'kind', 'side', 'hand', 'role', 'at', 'strength', 'intensity',
  'walk', 'startPos', 'targetPos', 'startYaw', 'targetYaw', 'distance', 'speed', 'walker',
  'mood', 'seed', 'surfaceY', 'suitcase', 'luggage', 'turn', 'lipHeight', 'settleToStance',
];
const ACTOR_OPTIONS = [...PLAN_OPTIONS];

// C2 quintic smoothstep and smooth window primitives.
function s5(value) {
  const u = clamp(value, 0, 1);
  return u * u * u * (10 + u * (6 * u - 15));
}
const rise = (t, a, b) => s5((t - a) / (b - a));
const pulse = (t, a, b, c, d) => rise(t, a, b) * (1 - rise(t, c, d));
const hump = (t, a, b) => (t > a && t < b ? Math.sin(Math.PI * (t - a) / (b - a)) ** 2 : 0);

// C1 compact hinge strictly >= max(0, x) everywhere, 0 for x <= -eps, x for x >= eps.
function smoothExcess(x, eps = 0.006) {
  if (x <= -eps) return 0;
  if (x >= eps) return x;
  const s = x + eps;
  return (s * s) / (4 * eps);
}

// Strict C1 soft upper bound <= b everywhere.
function softCap(value, limit, eps = 0.006) {
  return limit - smoothExcess(limit - value, eps);
}

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function resolveSubject(target) {
  if (Array.isArray(target?.skeleton?.bones)) {
    adultsOnly(target, 'Misstep reactions');
    return { human: target, skeleton: target.skeleton };
  }
  if (Array.isArray(target?.bones) && typeof target?.getBoneByName === 'function') {
    if (target.bones[0]) adultParents(target.bones[0], 'Misstep reactions');
    return { human: null, skeleton: target };
  }
  throw new TypeError('Expected an assembled adult human or Three.js Skeleton');
}

function validateSuitcase(record) {
  if (!record || typeof record !== 'object') throw new TypeError('Expected a luggage record for suitcase_clip');
  const { size, wheels, pull } = record;
  if (!Array.isArray(size) || size.length !== 3 || !size.every(n => Number.isFinite(n) && n > 0)) {
    throw new TypeError('Expected suitcase.size as three positive numbers [w, h, d]');
  }
  if (!wheels || (!wheels.fixed && !wheels.casters)) {
    throw new TypeError('Expected suitcase.wheels with fixed or casters');
  }
  if (!pull || !(Number.isFinite(pull.length) && pull.length > 0) || !(Number.isFinite(pull.radius) && pull.radius > 0)) {
    throw new TypeError('Expected suitcase.pull with positive length and radius');
  }
  return record;
}

function rotateWorld(bone, axis, angle) {
  if (!angle) return;
  const parent = bone.parent.getWorldQuaternion(new Quaternion());
  const world = new Quaternion().setFromAxisAngle(axis, angle).multiply(bone.getWorldQuaternion(new Quaternion()));
  bone.quaternion.copy(parent.invert().multiply(world)).normalize();
  bone.updateWorldMatrix(false, true);
}

function worldPos(bone) {
  return bone.getWorldPosition(new Vector3());
}

// Rest-pose sole height above floor for a given foot pitch and toe bend.
function soleHeight(leg, pitch, toeBend) {
  return ankleOver(leg, pitch, toeBend).height;
}

// Where the ankle is, up and forward, over a sole that rolls on the floor.
function ankleOver(leg, pitch, toeBend) {
  if (leg.sole) return leg.sole(pitch, toeBend);
  const pivot = pitch < 0 ? leg.ball : leg.heel;
  const offset = pivot.clone().sub(pivot.clone().applyQuaternion(rotation(X, -pitch)));
  return { height: leg.height + offset.y, forward: offset.z };
}

// A foot on its ball, with the heel lowered by `share` of its height. The ball stays put.
function heelLowered(leg, foot, share) {
  if (!(share > 0 && foot.pitch < 0)) return foot;
  const pitch = foot.pitch * (1 - share), toeBend = toesUnder(-pitch);
  const from = ankleOver(leg, foot.pitch, foot.toeBend), to = ankleOver(leg, pitch, toeBend);
  const shift = new Vector3(0, to.height - from.height, to.forward - from.forward).applyQuaternion(face(foot.yaw));
  return { ...foot, pitch, toeBend, ankle: foot.ankle.clone().add(shift) };
}

// Smoothly hold a foot offset across its airborne swing from startStep, keep it
// constant while planted on the ground (zero slide), and remove it smoothly
// during returnStep's airborne swing.
function holdAcrossSwings(tWalk, startStep, returnStep) {
  if (!startStep) return 0;
  const a = rise(tWalk, startStep.lift, startStep.land);
  if (!returnStep) return a;
  return a * (1 - rise(tWalk, returnStep.lift, returnStep.land));
}

function swingProgress(tWalk, step) {
  if (!step || tWalk <= step.lift || tWalk >= step.land) return 0;
  return (tWalk - step.lift) / (step.land - step.lift);
}

// How long somebody stands on one leg over sore toes: until this long after the contact.
const treadUntil = strength => 0.62 + 0.33 * strength;

// Speed of the walk's clock `tau` seconds after the contact.
function paceFor(kind, role, strength) {
  const s = clamp(strength, 0.2, 1.15);
  return (tau) => {
    if (role === 'trailing') {
      // They stop, however light the bump. A walk that only slows leaves a foot in the air.
      return 1 - 0.985 * pulse(tau, -0.04, 0.16, 1.35, 1.95);
    }
    if (kind === 'toe_tread') {
      // The pinned foot checks the walk, which then halts with that foot in the air.
      const until = treadUntil(strength);
      return (1 - 0.35 * s * pulse(tau, -0.02, 0.04, 0.10, 0.18)) * (1 - 0.96 * pulse(tau, 0.26, 0.50, until, until + 0.40));
    }
    if (kind === 'suitcase_clip') {
      return 1 - 0.34 * s * pulse(tau, -0.62, -0.14, 0.18, 0.72);
    }
    if (kind === 'toe_catch') {
      return 1
        - 0.34 * s * pulse(tau, -0.03, 0.05, 0.14, 0.26)
        + 0.12 * s * pulse(tau, 0.24, 0.36, 0.52, 0.74);
    }
    return 1 - 0.14 * s * pulse(tau, -0.04, 0.08, 0.28, 0.56);
  };
}

// Walk time that passes between the contact and `until` seconds later.
function walkedAfter(rateOf, until) {
  const n = 60;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += rateOf((i + 0.5) * until / n);
  return sum * until / n;
}

// Build a C2 monotone time-warp map t -> tWalk on [0, duration] and its inverse
// wallTime(tWalk) by integrating a strictly positive smooth speed curve.
function buildTimeWarp(walkDuration, atWalk, kind, role, strength) {
  const hz = 120;
  // Estimate wall-clock duration slightly longer than walkDuration when slowing.
  const extra = role === 'trailing'
    ? 1.55 * strength
    : kind === 'toe_tread'
      ? 0.9 * strength
    : kind === 'suitcase_clip'
      ? 0.34 * strength
      : kind === 'toe_catch'
        ? 0.08 * strength
        : 0.06 * strength;
  const wallApprox = walkDuration + extra;
  const n = Math.max(40, Math.ceil(wallApprox * hz));
  const dt = wallApprox / n;

  // First locate wall-clock `at` so that tWalk(at) == atWalk cleanly.
  const rateOf = paceFor(kind, role, strength);

  // Find `atWall` such that integral_0^{atWall} rate(t - atWall) dt = atWalk.
  let atWall = atWalk;
  for (let iter = 0; iter < 8; iter++) {
    const steps = Math.max(24, Math.ceil(atWall * hz));
    const h = atWall / steps;
    let sum = 0;
    for (let i = 0; i < steps; i++) sum += rateOf((i + 0.5) * h - atWall) * h;
    const err = atWalk - sum;
    if (Math.abs(err) < 1e-6) break;
    atWall += err;
  }

  // Integrate forward until tWalk reaches walkDuration cleanly.
  const tWalkSamples = [0];
  let w = 0;
  let k = 0;
  while (w < walkDuration - 1e-7 && k < n + 400) {
    const t0 = k * dt;
    const r0 = rateOf(t0 - atWall);
    const rm = rateOf(t0 + 0.5 * dt - atWall);
    const r1 = rateOf(t0 + dt - atWall);
    w += (dt / 6) * (r0 + 4 * rm + r1);
    tWalkSamples.push(w);
    k++;
  }
  const endIdx = tWalkSamples.length - 1;
  const prevW = tWalkSamples[endIdx - 1];
  const frac = w > prevW ? clamp((walkDuration - prevW) / (w - prevW), 0, 1) : 1;
  const duration = (endIdx - 1 + frac) * dt;
  // Normalize final table to exact grid spacing over [0, duration] so tWalk(duration) == walkDuration.
  const gridN = Math.max(40, Math.ceil(duration * hz));
  const step = duration / gridN;
  const samples = [0];
  let acc = 0;
  for (let i = 0; i < gridN; i++) {
    const t0 = i * step;
    const inc = (step / 6) * (rateOf(t0 - atWall) + 4 * rateOf(t0 + 0.5 * step - atWall) + rateOf(t0 + step - atWall));
    acc += inc;
    samples.push(acc);
  }
  const scale = walkDuration / acc;
  for (let i = 0; i < samples.length; i++) samples[i] *= scale;
  const warpTable = table(samples, step);
  const timeWarp = (t) => clamp(warpTable(clamp(t, 0, duration)), 0, walkDuration);

  // Inverse lookup wallTime(targetWalk) via binary search (exact to 1e-7 s).
  const wallTime = (targetWalk) => {
    const goal = clamp(targetWalk, 0, walkDuration);
    let lo = 0, hi = duration;
    for (let i = 0; i < 32; i++) {
      const mid = 0.5 * (lo + hi);
      if (timeWarp(mid) < goal) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  };

  return { duration, at: wallTime(atWalk), timeWarp, wallTime, rateOf };
}

// Compute nominal pulling geometry for a wheeled suitcase given the skeleton's
// arm reach and shoulder height.
function measurePullGeometry(skeleton, suitcase) {
  const rig = rigFor(skeleton);
  const arms = measureArms(skeleton, rig);
  const pelvisY = worldPos(rig.pelvis.b).y || (rig.legLength + 0.08);
  const shoulderBone = skeleton.getBoneByName('upperarm_l');
  const shoulderY = shoulderBone ? worldPos(shoulderBone).y : pelvisY + 0.45 * rig.legLength;
  const hipHalf = Math.max(0.08, Math.abs(rig.left.offset.x));
  const armReach = arms.upper + arms.fore + 0.8 * arms.palm;
  const isFixed = Boolean(suitcase.wheels.fixed);
  const [w, h, d] = suitcase.size;
  const pull = suitcase.pull;

  if (isFixed) {
    const r = suitcase.wheels.fixed.r;
    const reach = 0.92 * (arms.upper + arms.fore) + 0.78 * arms.palm;
    const back = 0.22 * reach;
    // Outboard offset keeps the suitcase clear of the leg; the arm slants out to it.
    const steadyAside = hipHalf + 0.09 + w * 0.5;
    const out = steadyAside - (shoulderBone ? Math.abs(worldPos(shoulderBone).x - worldPos(rig.pelvis.b).x) : hipHalf);
    const targetGripY = clamp(shoulderY - Math.sqrt(Math.max(0.04, reach * reach - back * back - out * out)), 0.55, 0.95);
    const along = Math.max(0.25, pull.length - r);
    const tilt = Math.acos(clamp((targetGripY - r) / along, 0.35, 0.92));
    const steadyBehind = back + along * Math.sin(tilt) + 0.05;
    return { isFixed: true, r, w, h, d, along, tilt, steadyAside, steadyBehind, armReach, shoulderY, hipHalf, arms };
  }
  const r = suitcase.wheels.casters.r;
  const steadyAside = hipHalf + 0.12 + w * 0.5;
  const steadyBehind = 0.13;
  return { isFixed: false, r, w, h, d, along: pull.length, tilt: 0, steadyAside, steadyBehind, armReach, shoulderY, hipHalf, arms };
}

// Suitcase local-space shell + wheel bounds (metres) for exact 3D clearance.
function suitcaseBounds(suitcase) {
  const [w, h, d] = suitcase.size;
  const fixed = suitcase.wheels.fixed;
  const casters = suitcase.wheels.casters;
  const low = fixed ? fixed.r * 1.15 : 2 * casters.r + 0.01;
  const high = low + h;
  const middle = fixed ? fixed.z - d / 2 : 0;
  const wheelHalfX = fixed ? fixed.x + 0.032 : casters.x + 0.02;
  const wheelZMax = fixed ? fixed.z + fixed.r : casters.z + casters.r;
  const wheelZMin = fixed ? fixed.z - fixed.r : -casters.z - casters.r - (casters.trail ?? 0);
  return {
    shell: {
      minX: -w / 2, maxX: w / 2,
      minY: low, maxY: high,
      minZ: middle - d / 2, maxZ: middle + d / 2,
    },
    wheels: {
      minX: -wheelHalfX, maxX: wheelHalfX,
      minY: 0, maxY: fixed ? 2 * fixed.r : 2 * casters.r,
      minZ: wheelZMin, maxZ: wheelZMax,
    },
  };
}

// Signed distance from a point in suitcase-local space to an axis-aligned box.
function signedDistBox(p, box) {
  const dx = Math.max(box.minX - p.x, 0, p.x - box.maxX);
  const dy = Math.max(box.minY - p.y, 0, p.y - box.maxY);
  const dz = Math.max(box.minZ - p.z, 0, p.z - box.maxZ);
  const outside = Math.hypot(dx, dy, dz);
  if (outside > 0) return outside;
  return -Math.min(
    p.x - box.minX, box.maxX - p.x,
    p.y - box.minY, box.maxY - p.y,
    p.z - box.minZ, box.maxZ - p.z,
  );
}

// Compute nominal (pre-clearance) suitcase pose in world space at time t.
function rawSuitcasePose(plan, t, pelvisPos, yaw) {
  const { pullGeo, suitcase, hand, strength, role, surfaceY, at } = plan;
  const hk = sign(hand);
  const tau = t - at;
  const s = strength;
  const leftVec = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  const ahead = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));

  let aside = hk * pullGeo.steadyAside;
  let behind = pullGeo.steadyBehind;
  let tilt = pullGeo.tilt;
  let wobbleYaw = 0;
  let wobbleRoll = 0;
  let jolt = 0;

  if (role === 'trailing') {
    // Trailing person pulls suitcase back and swerves it outboard on contact.
    const swerve = pulse(tau, 0.02, 0.32, 1.35, 2.05);
    const pullBack = pulse(tau, 0.0, 0.24, 1.20, 1.95);
    aside += hk * 0.09 * s * swerve;
    behind += 0.16 * s * pullBack;
    wobbleYaw = -hk * 0.18 * s * swerve;
    jolt = pullBack;
  } else {
    // Slowdown/turn brings suitcase nose forward and slightly inward to clip the trailing heel.
    const creep = pulse(tau, -0.68, -0.04, 0.04, 0.42);
    // Impact jolt kicks suitcase back, wobbles yaw/roll, then swerves cleanly outboard.
    const joltPulse = pulse(tau, 0.0, 0.12, 0.28, 0.88);
    const swerveOut = pulse(tau, 0.04, 0.34, 0.92, 1.72);
    const decay = tau > 0 ? Math.exp(-3.2 * tau) * Math.sin(13.5 * tau) : 0;
    const wobbleEnv = rise(tau, 0.0, 0.06) * (1 - rise(tau, 1.25, 1.80));

    aside += -hk * 0.16 * s * creep + hk * 0.08 * s * swerveOut;
    behind += -0.20 * s * creep + 0.12 * s * joltPulse;
    wobbleYaw = hk * 0.28 * s * decay * wobbleEnv - hk * 0.12 * s * swerveOut;
    wobbleRoll = -hk * 0.075 * s * decay * wobbleEnv;
    if (pullGeo.isFixed) {
      tilt += -0.11 * s * hump(tau, 0.0, 0.45) + 0.05 * s * creep;
    } else {
      tilt += 0.06 * s * hump(tau, 0.0, 0.36);
    }
    jolt = joltPulse;
  }

  const x = pelvisPos.x + leftVec.x * aside - ahead.x * behind;
  const z = pelvisPos.z + leftVec.z * aside - ahead.z * behind;
  const bagYaw = yaw + wobbleYaw;

  return { x, z, yaw: bagYaw, tilt, roll: wobbleRoll, wobbleYaw, jolt, surfaceY };
}

function composeSuitcaseTransform(pose, suitcase) {
  const fixed = suitcase.wheels.fixed;
  const qYaw = new Quaternion().setFromAxisAngle(UP, -pose.yaw);
  const qTilt = new Quaternion().setFromAxisAngle(X, pose.tilt);
  const qRoll = new Quaternion().setFromAxisAngle(Z, pose.roll);
  const quaternion = qYaw.multiply(qTilt).multiply(qRoll).normalize();

  // Keep lowest wheel cleanly touching surfaceY even under subtle roll wobble.
  const rollLift = fixed
    ? Math.abs(Math.sin(pose.roll)) * (fixed.x + 0.02)
    : Math.abs(Math.sin(pose.roll)) * suitcase.wheels.casters.x;

  const position = new Vector3();
  if (fixed && Math.abs(pose.tilt) > 1e-6) {
    const axleLocal = new Vector3(0, fixed.r, fixed.z).applyQuaternion(quaternion);
    position.set(pose.x, pose.surfaceY + fixed.r + rollLift, pose.z).sub(axleLocal);
  } else {
    position.set(pose.x, pose.surfaceY + rollLift, pose.z);
  }
  return { position, quaternion };
}

// Pre-integrate deterministic wheel spin & caster steer along the suitcase's
// nominal path so wheels rotate continuously with zero call-order memory.
function buildSuitcaseWheelTable(plan, skeleton) {
  const { duration, suitcase, walk, timeWarp } = plan;
  const hz = 60;
  const n = Math.max(20, Math.ceil(duration * hz));
  const step = duration / n;
  const fixed = suitcase.wheels.fixed;
  const casters = suitcase.wheels.casters;

  const poses = [];
  for (let i = 0; i <= n; i++) {
    const t = i * step;
    const base = evaluateLocomotionPose(skeleton, walk, timeWarp(t));
    poses.push(rawSuitcasePose(plan, t, base.pelvis, base.yaw));
  }

  if (fixed) {
    const leftSpin = [0], rightSpin = [0];
    let lDist = 0, rDist = 0;
    for (let i = 1; i <= n; i++) {
      const a = poses[i - 1], b = poses[i];
      const dYaw = wrapAngle(b.yaw - a.yaw);
      const midYaw = a.yaw + 0.5 * dYaw;
      const forward = -(b.x - a.x) * Math.sin(midYaw) + (b.z - a.z) * Math.cos(midYaw);
      lDist += forward + fixed.x * dYaw;
      rDist += forward - fixed.x * dYaw;
      leftSpin.push(lDist / fixed.r);
      rightSpin.push(rDist / fixed.r);
    }
    const leftT = table(leftSpin, step);
    const rightT = table(rightSpin, step);
    return (t) => {
      const u = clamp(t, 0, duration);
      return {
        fixed_left: { spin: leftT(u), steer: 0 },
        fixed_right: { spin: rightT(u), steer: 0 },
      };
    };
  }

  // 4-caster spinnerCase.
  const ends = [['caster', 1], ['rear', -1]];
  const sideList = [['left', 1], ['right', -1]];
  const spinHist = {};
  const steerHist = {};
  const state = {};
  for (const [eName] of ends) for (const [sName] of sideList) {
    const key = `${eName}_${sName}`;
    spinHist[key] = [0];
    steerHist[key] = [0];
    state[key] = { dist: 0, steer: 0 };
  }
  for (let i = 1; i <= n; i++) {
    const a = poses[i - 1], b = poses[i];
    const dYaw = wrapAngle(b.yaw - a.yaw);
    const midYaw = a.yaw + 0.5 * dYaw;
    const c = Math.cos(midYaw), s = Math.sin(midYaw);
    const dx = (b.x - a.x) * c + (b.z - a.z) * s;
    const dz = -(b.x - a.x) * s + (b.z - a.z) * c;
    for (const [eName, eSign] of ends) for (const [sName, sSign] of sideList) {
      const key = `${eName}_${sName}`;
      const st = state[key];
      const u = dx - dYaw * eSign * casters.z;
      const v = dz + dYaw * sSign * casters.x;
      const sub = Math.max(1, Math.ceil(Math.hypot(u, v) / 0.005));
      for (let m = 0; m < sub; m++) {
        st.dist += (v * Math.cos(st.steer) - u * Math.sin(st.steer)) / sub;
        st.steer -= ((v * Math.sin(st.steer) + u * Math.cos(st.steer)) / casters.trail + dYaw) / sub;
        st.steer = clamp(st.steer, -Math.PI, Math.PI);
      }
      spinHist[key].push(st.dist / casters.r);
      steerHist[key].push(st.steer);
    }
  }
  const tables = Object.fromEntries(
    Object.keys(spinHist).map(key => [key, { spin: table(spinHist[key], step), steer: table(steerHist[key], step) }]),
  );
  return (t) => {
    const u = clamp(t, 0, duration);
    return Object.fromEntries(
      Object.entries(tables).map(([key, { spin, steer }]) => [key, { spin: spin(u), steer: steer(u) }]),
    );
  };
}

// Measure exact signed clearance from both legs (heel, ankle, ball, lower calf,
// mid calf) to the suitcase shell + wheels. Returns { minClearance, worstSide }.
function measureLegSuitcaseClearance(skeleton, suitcase, bounds, position, quaternion) {
  const invQ = quaternion.clone().invert();
  const local = new Vector3();
  let minClearance = Infinity;
  let worstSide = null;

  for (const s of sides) {
    const ch = s[0];
    const foot = worldPos(skeleton.getBoneByName('foot_' + ch));
    const ball = worldPos(skeleton.getBoneByName('ball_' + ch));
    const calf = worldPos(skeleton.getBoneByName('calf_' + ch));
    const dirFoot = ball.clone().sub(foot);
    const lenFoot = dirFoot.length() || 0.14;
    dirFoot.divideScalar(lenFoot);
    const heel = foot.clone().addScaledVector(dirFoot, -0.055);
    const lowCalf = foot.clone().lerp(calf, 0.30);
    const midCalf = foot.clone().lerp(calf, 0.62);
    const highCalf = foot.clone().lerp(calf, 0.88);

    // Conservative anatomical + trouser/shoe clearance radii (metres).
    const samples = [
      [heel, 0.048],
      [foot, 0.052],
      [ball, 0.048],
      [lowCalf, 0.056],
      [midCalf, 0.068],
      [highCalf, 0.072],
    ];
    for (const [pt, radius] of samples) {
      local.copy(pt).sub(position).applyQuaternion(invQ);
      const dShell = signedDistBox(local, bounds.shell) - radius;
      const dWheel = signedDistBox(local, bounds.wheels) - radius;
      const d = Math.min(dShell, dWheel);
      if (d < minClearance) {
        minClearance = d;
        worstSide = s;
      }
    }
  }
  return { minClearance, worstSide };
}

// Smooth C1 push of the suitcase away from legs (outboard + aft) so suitcase
// never penetrates calf, ankle, or heel on any build/stature/stride.
function enforceSuitcaseClearance(skeleton, plan, pose, leftVec, ahead, tau) {
  const { suitcase, bounds, hand } = plan;
  const hk = sign(hand);
  // Allow close grazing kiss right at clip contact (~8 mm), wider margin otherwise.
  const contactProx = pulse(tau, -0.18, -0.03, 0.04, 0.22);
  const desiredGap = 0.024 - 0.016 * contactProx;

  const adjusted = { ...pose };
  let xform = composeSuitcaseTransform(adjusted, suitcase);
  let info = measureLegSuitcaseClearance(skeleton, suitcase, bounds, xform.position, xform.quaternion);

  // Smoothly push outboard + slightly aft if closer than desiredGap.
  const [out, aft] = plan.pullGeo.isFixed ? [0.65, 0.76] : [0.96, 0.28];
  for (let pass = 0; pass < 6; pass++) {
    const deficit = smoothExcess(desiredGap - info.minClearance, 0.008);
    if (deficit <= 1e-6) break;
    // A case behind the walker gives way aft and outboard, one beside them mostly outboard.
    adjusted.x += leftVec.x * (hk * out * deficit) - ahead.x * (aft * deficit);
    adjusted.z += leftVec.z * (hk * out * deficit) - ahead.z * (aft * deficit);
    xform = composeSuitcaseTransform(adjusted, suitcase);
    info = measureLegSuitcaseClearance(skeleton, suitcase, bounds, xform.position, xform.quaternion);
  }
  return { pose: adjusted, ...xform, minClearance: info.minClearance };
}

// Pose the pulling hand on the suitcase handle with smooth wrist compliance
// under impact tug, while ensuring the handle stays inside comfortable arm reach.
function posePullingArm(skeleton, plan, suitcaseState, yaw, tau) {
  const { hand, suitcase, pullGeo, strength } = plan;
  const hk = sign(hand);
  const ch = hand[0];
  const { pull } = suitcase;
  // Reset shoulder girdle BEFORE reading shoulder position so evaluation has zero
  // call-order memory from earlier frames.
  restShoulders(skeleton);
  skeleton.getBoneByName('spine_03').updateWorldMatrix(true, true);
  const shoulderBone = skeleton.getBoneByName('upperarm_' + ch);
  const shoulder = worldPos(shoulderBone);
  const gripLocal = new Vector3(0, pull.length, pull.z);
  const grip = gripLocal.clone().applyQuaternion(suitcaseState.quaternion).add(suitcaseState.position);

  // Smooth pulling-arm tug & wrist compliance pulse on impact.
  const tug = pulse(tau, 0.0, 0.18, 0.30, 0.72) * strength;
  const complianceAngle = 14 * DEG * tug;

  const palmLen = pullGeo.arms.palm;
  const barOut = new Vector3(1, 0, 0).applyQuaternion(suitcaseState.quaternion).normalize();
  // Where the wrist, palm and fingers go for a grip at `at`.
  const hold = (at) => {
    let fingerDir, palmNormal;
    if (pullGeo.isFixed) {
      // Hook hand over tilted handle bar from behind/above, with smooth compliance pitch.
      const toGrip = at.clone().sub(shoulder);
      fingerDir = toGrip.lengthSq() > 1e-6 ? toGrip.normalize() : new Vector3(0, -1, 0);
      palmNormal = barOut.clone().cross(fingerDir).normalize();
      if (palmNormal.y > 0.6) palmNormal.negate();
    } else {
      // Upright spinner handle held from above.
      const turned = v => v.applyAxisAngle(UP, -yaw);
      fingerDir = turned(new Vector3(0.24 * hk, -0.72, 0.65).normalize());
      palmNormal = turned(new Vector3(0, -0.86, -0.50));
      palmNormal.addScaledVector(fingerDir, -palmNormal.dot(fingerDir)).normalize();
    }
    if (complianceAngle) {
      const give = new Quaternion().setFromAxisAngle(barOut, pullGeo.isFixed ? complianceAngle : -complianceAngle);
      fingerDir.applyQuaternion(give).normalize();
      palmNormal.applyQuaternion(give).normalize();
    }
    const wrist = at.clone()
      .addScaledVector(fingerDir, -0.84 * palmLen)
      .addScaledVector(palmNormal, -(pull.radius + 0.017));
    return { wrist, fingerDir, palmNormal };
  };

  // The suitcase rolls after the hand before the arm is straight, so the elbow
  // keeps a slight bend and the hand never leaves the bar. The legs come first.
  let held = hold(grip);
  const longest = 0.975 * (pullGeo.arms.upper + pullGeo.arms.fore);
  for (let pass = 0; pass < 3; pass++) {
    const x = held.wrist.x - shoulder.x, z = held.wrist.z - shoulder.z, y = held.wrist.y - shoulder.y;
    const flat = Math.hypot(x, z);
    const over = smoothExcess(flat - Math.sqrt(Math.max(1e-4, longest * longest - y * y)), 0.02);
    if (over <= 1e-5 || flat <= 1e-5) break;
    const dx = -x / flat * over, dz = -z / flat * over;
    const trial = suitcaseState.position.clone().add(new Vector3(dx, 0, dz));
    const clear = measureLegSuitcaseClearance(skeleton, suitcase, plan.bounds, trial, suitcaseState.quaternion);
    const share = rise(clear.minClearance, 0.004, 0.018);
    if (share <= 1e-6) break;
    suitcaseState.position.x += dx * share;
    suitcaseState.position.z += dz * share;
    suitcaseState.pose.x += dx * share;
    suitcaseState.pose.z += dz * share;
    grip.x += dx * share;
    grip.z += dz * share;
    held = hold(grip);
  }
  const { wrist: wristPos, fingerDir, palmNormal } = held;

  const elbowPole = shoulder.clone().add(
    new Vector3(0.20 * hk, -0.32, -0.42).applyAxisAngle(UP, -yaw),
  );

  const solved = solveHandChain(
    skeleton,
    hand,
    {
      position: wristPos,
      palmNormal,
      fingerDir,
      grasp: { type: 'cylinder', radius: pull.radius },
      elbowPole,
      elbowFixed: true,
      shoulder: { lift: -4 * tug, protract: -6 * tug },
    },
    { spine: false },
  );

  // Settle shoulder girdle smoothly.
  shoulderGirdle(skeleton).drive(ch);
  return { solved, tug, complianceDeg: complianceAngle / DEG };
}

// Compute an apologetic palm-up target for a trailing pedestrian (`role: 'trailing'`).
function poseApologyPalm(skeleton, side, yaw, weight) {
  if (weight <= 1e-6) return;
  const ch = side[0];
  const k = sign(side);
  const armBones = [];
  skeleton.getBoneByName('clavicle_' + ch).traverse(b => { if (b.isBone) armBones.push(b); });
  const before = armBones.map(b => b.quaternion.clone());

  const rig = rigFor(skeleton);
  const shoulder = worldPos(rig[side].arm.b);
  const pelvis = worldPos(rig.pelvis.b);
  const leftVec = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  const ahead = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
  const scale = rig.legLength / 0.82;

  const targetPos = pelvis.clone()
    .addScaledVector(leftVec, k * (0.24 * scale))
    .addScaledVector(ahead, 0.26 * scale)
    .addScaledVector(UP, Math.max(0.28 * scale, shoulder.y - pelvis.y - 0.12 * scale));

  const fingerDir = new Vector3(0.45 * k, 0.24, 0.86).normalize().applyAxisAngle(UP, -yaw);
  const palmNormal = new Vector3(-0.12 * k, 0.92, 0.14).applyAxisAngle(UP, -yaw);
  palmNormal.addScaledVector(fingerDir, -palmNormal.dot(fingerDir)).normalize();
  const elbowPole = shoulder.clone().add(new Vector3(0.22 * k, -0.38, -0.28).applyAxisAngle(UP, -yaw));

  solveHandChain(
    skeleton,
    side,
    { position: targetPos, palmNormal, fingerDir, grasp: { type: 'open_support', amount: 0.75 }, elbowPole, elbowFixed: true },
    { spine: false },
  );

  // Smoothly slerp arm + fingers between walk pose and palm-up pose by `weight`.
  for (let i = 0; i < armBones.length; i++) {
    const after = armBones[i].quaternion.clone();
    armBones[i].quaternion.copy(before[i]).slerp(after, weight);
  }
  skeleton.getBoneByName('spine_03').updateWorldMatrix(false, true);
}

// Compute actual anatomical joint bend angles (degrees) for telemetry & bounds checks.
function measureJointTelemetry(skeleton) {
  const angleAt = (a, b, c) => {
    const pa = worldPos(skeleton.getBoneByName(a));
    const pb = worldPos(skeleton.getBoneByName(b));
    const pc = worldPos(skeleton.getBoneByName(c));
    return pb.clone().sub(pa).angleTo(pc.clone().sub(pb)) / DEG;
  };
  const out = { arms: {}, legs: {} };
  for (const s of sides) {
    const ch = s[0];
    out.arms[s] = {
      elbowFlexion: angleAt('upperarm_' + ch, 'lowerarm_' + ch, 'hand_' + ch),
      wristBend: angleAt('lowerarm_' + ch, 'hand_' + ch, 'middle_01_' + ch),
    };
    out.legs[s] = {
      kneeFlexion: angleAt('thigh_' + ch, 'calf_' + ch, 'foot_' + ch),
      ankleAngle: angleAt('calf_' + ch, 'foot_' + ch, 'ball_' + ch),
    };
  }
  return out;
}

// Reset resting finger curls on free hands so previous frames leave zero memory.
function resetFreeFingers(skeleton, busyHand) {
  for (const s of sides) {
    if (s === busyHand) continue;
    const model = handModel(skeleton, s);
    model.apply(restingHand(model));
  }
}

// Walk time at which an incident of this kind meets the step it belongs to.
function anchorOf(step, kind) {
  if (kind === 'toe_tread') return step.lift - 0.18;    // the toes are still on the floor
  return step.lift + (kind === 'toe_catch' ? 0.34 : 0.04) * (step.land - step.lift);
}

// Choose the incident step index in walk.steps matching `side` and target `at`.
function pickIncidentStep(walk, side, requestedAt, kind) {
  const candidates = [];
  for (let i = 0; i < walk.steps.length; i++) {
    const st = walk.steps[i];
    if (st.side !== side) continue;
    if (st.land - st.lift < 0.08) continue;
    candidates.push(i);
  }
  if (!candidates.length) {
    throw new RangeError('Walk plan has no stride for ' + side + ' foot; provide a longer walk or distance');
  }
  // Prefer interior strides (not first or last) when available.
  const interior = candidates.filter(i => i > 0 && i < walk.steps.length - 1);
  const pool = interior.length ? interior : candidates;

  if (requestedAt !== undefined) {
    let best = pool[0];
    let bestDist = Infinity;
    for (const i of pool) {
      const st = walk.steps[i];
      const d = Math.abs(anchorOf(st, kind) - requestedAt);
      if (d < bestDist) { bestDist = d; best = i; }
    }
    return best;
  }

  // Default: around 35-42% into the walk so there is clear approach AND full recovery.
  const goalTime = walk.duration * 0.38;
  let best = pool[0];
  let bestDist = Infinity;
  for (const i of pool) {
    const st = walk.steps[i];
    const d = Math.abs(anchorOf(st, kind) - goalTime);
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

/**
 * Plan a deterministic, seekable pedestrian micro-incident over a walk:
 * - `'heel_clip'`: mid-stride heel-clip / ankle-scuff reaction
 * - `'toe_tread'`: somebody treads on the toes of the foot that is about to lift
 * - `'toe_catch'`: swing-foot toe scuff on a lip/curb (elevating recovery)
 * - `'suitcase_clip'`: pulling a rolling suitcase whose nose/wheel clips the trailing heel
 *
 * Pass `role: 'trailing'` to plan the companion reaction of a trailing pedestrian
 * (stride arrest, backward weight shift, suitcase swerve, and apologetic palm-up gesture).
 */
export function planMisstep(options = {}) {
  known(options, PLAN_OPTIONS, 'planMisstep');
  const { human, skeleton } = resolveSubject(options.human ?? options.skeleton);

  const kind = options.kind ?? 'heel_clip';
  if (!MISSTEP_KINDS.includes(kind)) {
    throw new RangeError(`Unknown misstep kind "${kind}". Expected one of: ${MISSTEP_KINDS.join(', ')}`);
  }
  const role = options.role ?? 'clipped';
  if (!ROLES.includes(role)) {
    throw new RangeError(`Unknown role "${role}". Expected 'clipped' or 'trailing'`);
  }
  const hand = options.hand ?? 'right';
  if (!sides.includes(hand)) throw new RangeError("Expected `hand` as 'left' or 'right'");
  const side = options.side ?? (kind === 'suitcase_clip' ? hand : 'right');
  if (!sides.includes(side)) throw new RangeError("Expected `side` as 'left' or 'right'");

  const strength = options.strength ?? options.intensity ?? 1;
  if (!(Number.isFinite(strength) && strength > 0 && strength <= 1.2)) {
    throw new RangeError('Expected `strength` above 0 and up to 1.2');
  }
  const surfaceY = options.surfaceY ?? 0;
  if (!Number.isFinite(surfaceY)) throw new TypeError('Expected finite `surfaceY`');

  const lipHeight = options.lipHeight ?? 0.025;
  if (!(Number.isFinite(lipHeight) && lipHeight >= 0.005 && lipHeight <= 0.06)) {
    throw new RangeError('Expected `lipHeight` between 0.005 and 0.06 metres');
  }
  const seed = options.seed ?? 1;
  if (!Number.isFinite(seed)) throw new TypeError('Expected finite `seed`');

  const settleToStance = Boolean(options.settleToStance);
  const suitcase = kind === 'suitcase_clip' ? validateSuitcase(options.suitcase ?? options.luggage ?? trolleyCase) : null;

  // Ensure skeleton is at rest when measuring pull geometry / building default walk.
  if (human) {
    human.setPose({ surfaceY: 0 });
    human.root.updateMatrixWorld(true);
  }
  const rig = rigFor(skeleton);

  let walk = options.walk;
  if (!walk) {
    const startPos = options.startPos ?? { x: 0, z: 0 };
    const startYaw = options.startYaw ?? 0;
    const distance = options.distance ?? (settleToStance ? 3.8 : 6.0);
    if (!(Number.isFinite(distance) && distance >= 2.0)) {
      throw new RangeError('Expected `distance` at least 2.0 metres');
    }
    const turn = options.turn ?? (kind === 'suitcase_clip' && role === 'clipped' ? -0.14 * sign(hand) : 0);
    const aheadX = -Math.sin(startYaw);
    const aheadZ = Math.cos(startYaw);
    const leftX = Math.cos(startYaw);
    const leftZ = Math.sin(startYaw);

    let targetPos = options.targetPos;
    let waypoints;
    if (!targetPos) {
      if (Math.abs(turn) > 1e-3) {
        const midD = distance * 0.48;
        const endYaw = startYaw + turn;
        const mid = { x: startPos.x + aheadX * midD, z: startPos.z + aheadZ * midD };
        const rem = distance - midD;
        targetPos = {
          x: mid.x - Math.sin(endYaw) * rem,
          z: mid.z + Math.cos(endYaw) * rem,
        };
        waypoints = [mid];
      } else {
        targetPos = {
          x: startPos.x + aheadX * distance + leftX * 0,
          z: startPos.z + aheadZ * distance + leftZ * 0,
        };
      }
    }
    const walkOpts = {
      skeleton,
      startPos,
      startYaw,
      targetPos,
      ...(options.targetYaw !== undefined ? { targetYaw: options.targetYaw } : {}),
      ...(waypoints ? { waypoints } : {}),
      ...(options.speed !== undefined ? { speed: options.speed } : {}),
      ...(options.walker !== undefined ? { walker: options.walker } : {}),
      ...(options.mood !== undefined ? { mood: options.mood } : {}),
      seed,
      ...(kind === 'suitcase_clip' ? { armSwing: { [hand]: false } } : {}),
    };
    walk = planFootsteps(walkOpts);
  } else {
    if (!Array.isArray(walk.steps) || !(walk.duration > 0)) {
      throw new TypeError('Expected `walk` to be a valid plan from planFootsteps');
    }
  }

  const clipStepIndex = pickIncidentStep(walk, side, options.at, kind);
  const clipStep = walk.steps[clipStepIndex];
  const otherSide = other(side);
  const findNextStep = (fromIdx, targetSide) => {
    for (let i = fromIdx + 1; i < walk.steps.length; i++) {
      if (walk.steps[i].side === targetSide) return i;
    }
    return -1;
  };
  const otherStepIndex = findNextStep(clipStepIndex, otherSide);
  const returnStepIndex = findNextStep(clipStepIndex, side);
  const otherReturnStepIndex = otherStepIndex >= 0 ? findNextStep(otherStepIndex, otherSide) : -1;

  // Canonical contact time inside walk clock.
  // Whoever walks into somebody stops with both feet on the floor: the walk comes to
  // a halt 0.06 s of its own time after the contact, early in the double support.
  const footfall = walk.steps[clipStepIndex - 1]?.land ?? clipStep.lift - 0.1;
  // Whoever is trodden on halts as the sore foot passes the other one.
  const atWalk = role === 'trailing'
    ? Math.max(0.2, footfall + 0.4 * (clipStep.lift - footfall) - 0.062)
    : kind === 'toe_tread'
      ? Math.max(0.2, clipStep.lift + 0.42 * (clipStep.land - clipStep.lift) - walkedAfter(paceFor(kind, role, strength), 0.5))
      : options.at !== undefined
        ? clamp(options.at, Math.max(0.2, clipStep.lift - 0.05), Math.min(walk.duration - 0.4, clipStep.land - 0.04))
        : anchorOf(clipStep, kind);

  const warp = buildTimeWarp(walk.duration, atWalk, kind, role, strength);
  const at = warp.at;

  // Subtle deterministic variation from seed (no randomness at evaluation time).
  const jitter = (slot) => (draw(seed, slot) - 0.5) * 0.12;
  const variation = {
    lift: 1 + jitter(11),
    lean: 1 + jitter(12),
    arm: 1 + jitter(13),
    glance: 1 + jitter(14),
  };

  const pullGeo = suitcase ? measurePullGeometry(skeleton, suitcase) : null;
  const bounds = suitcase ? suitcaseBounds(suitcase) : null;

  const incidentStart = Math.max(0, at - (kind === 'suitcase_clip' ? 0.65 : 0.06));
  // Whoever trod on the toes makes up the last of the distance one step later.
  const lastStep = kind !== 'toe_tread' ? undefined
    : walk.steps[role === 'trailing' && returnStepIndex >= 0 ? findNextStep(returnStepIndex, side) : returnStepIndex];
  const recoveryEnd = Math.min(warp.duration, Math.max(
    at + (role === 'trailing' ? 2.15 : 2.10),
    lastStep ? warp.wallTime(lastStep.land) : 0,
  ));

  const plan = {
    kind,
    role,
    side,
    hand,
    strength,
    surfaceY,
    lipHeight,
    settleToStance,
    seed,
    walk,
    suitcase,
    pullGeo,
    bounds,
    legLength: rig.legLength,
    at,
    atWalk,
    duration: warp.duration,
    incidentStart,
    incidentEnd: Math.min(warp.duration, at + 1.55),
    recoveryEnd,
    clipStepIndex,
    otherStepIndex,
    returnStepIndex,
    otherReturnStepIndex,
    timeWarp: warp.timeWarp,
    wallTime: warp.wallTime,
    variation,
    phases: {
      contact: at,
      peak: Math.min(warp.duration, at + ({ toe_catch: 0.24, toe_tread: 0.5 }[kind] ?? 0.26)),
      catchLand: warp.wallTime(clipStep.land),
      glancePeak: Math.min(warp.duration, at + 0.72),
      recovered: recoveryEnd,
    },
    wheelTable: null,
  };

  if (suitcase) {
    plan.wheelTable = buildSuitcaseWheelTable(plan, skeleton);
  }

  return plan;
}

// Ground that a foot `behind` by some metres has made up, over the swings of two steps from `index` on.
function caughtUp(plan, tWalk, index, behind) {
  const { steps } = plan.walk;
  const first = steps[index];
  if (!first) return 0;
  const second = steps.slice(index + 1).find(step => step.side === first.side);
  const share = second ? 0.55 : 1;
  return behind * (share * rise(tWalk, first.lift, first.land) + (second ? (1 - share) * rise(tWalk, second.lift, second.land) : 0));
}

// Compute reaction scalars & foot deltas for a given timestamp.
function reactionProfile(plan, t, tWalk) {
  const { kind, role, side, hand, strength, lipHeight, variation, walk } = plan;
  const tau = t - plan.at;
  const s = strength;
  const k = sign(side);
  const hk = sign(hand);

  const clipStep = walk.steps[plan.clipStepIndex];
  const otherStep = plan.otherStepIndex >= 0 ? walk.steps[plan.otherStepIndex] : null;
  const returnStep = plan.returnStepIndex >= 0 ? walk.steps[plan.returnStepIndex] : null;
  const otherReturnStep = plan.otherReturnStepIndex >= 0 ? walk.steps[plan.otherReturnStepIndex] : null;

  const holdSide = holdAcrossSwings(tWalk, clipStep, returnStep);
  const holdOther = holdAcrossSwings(tWalk, otherStep, otherReturnStep);
  const clipU = swingProgress(tWalk, clipStep);

  const zeroFoot = () => ({ dx: 0, dy: 0, dz: 0, dPitch: 0, dYaw: 0, heelDown: 0 });
  const feet = { left: zeroFoot(), right: zeroFoot() };
  const otherSide = other(side);

  let pelvisX = 0, pelvisY = 0, pelvisZ = 0, pelvisYaw = 0;
  let torsoPitch = 0, torsoYaw = 0, torsoRoll = 0;
  let headYaw = 0, headPitch = 0;
  const arms = {
    left: { abduct: 0, forward: 0, elbow: 0, shrug: 0 },
    right: { abduct: 0, forward: 0, elbow: 0, shrug: 0 },
  };
  let palmWeight = 0;
  let apologyHand = other(hand);

  if (role === 'trailing') {
    // Trailing pedestrian: immediate stride arrest, backward weight shift,
    // shoulder/head recoil, and brief apologetic palm-up gesture.
    const recoil = pulse(tau, 0.0, 0.24, 0.65, 1.45) * s;
    const shiftBack = pulse(tau, 0.0, 0.28, 1.25, 1.95) * s;
    palmWeight = pulse(tau, 0.32, 0.68, 1.42, 1.92) * clamp(s, 0.4, 1);
    apologyHand = kind === 'suitcase_clip' ? other(hand) : other(side);

    pelvisZ = -0.065 * shiftBack;
    pelvisY = -0.018 * recoil;
    torsoPitch = -9 * DEG * recoil * variation.lean;
    torsoYaw = (kind === 'suitcase_clip' ? -hk : -k) * 8 * DEG * recoil;
    headPitch = 14 * DEG * pulse(tau, 0.08, 0.32, 0.72, 1.25) * s
      + 9 * DEG * hump(tau, 0.72, 1.32) * s; // look down + apologetic nod
    headYaw = (kind === 'suitcase_clip' ? -hk : -k) * 12 * DEG * recoil;

    for (const aSide of sides) {
      arms[aSide].abduct = 10 * DEG * recoil;
      arms[aSide].elbow = 18 * DEG * recoil;
      arms[aSide].shrug = 8 * DEG * recoil + 4 * DEG * palmWeight;
    }
    // The heel of the foot behind comes down for as long as they stand there.
    feet[side].heelDown = 0.85 * pulse(tau, 0.10, 0.50, 1.00, 1.55) * (1 - rise(tWalk, plan.timeWarp(plan.at + 1.15), clipStep.lift));
    if (kind === 'toe_tread') {
      // The foot that trod on somebody comes straight back off the toes, with the
      // weight on the one behind it. The next steps make up the distance bit by bit.
      feet[otherSide].dy = 0.055 * hump(tau, 0.10, 0.46);
      feet[otherSide].dz = -0.12 * rise(tau, 0.10, 0.46) + caughtUp(plan, tWalk, plan.otherStepIndex, 0.12);
      feet[side].dz = -0.10 * rise(tWalk, clipStep.lift, clipStep.land) + caughtUp(plan, tWalk, plan.returnStepIndex, 0.10);
      pelvisZ = 0.5 * (feet.left.dz + feet.right.dz) - 0.05 * shiftBack;
      pelvisX = k * 0.03 * pulse(tau, 0.02, 0.18, 0.36, 0.70);
    }
    const weight = Math.max(recoil, shiftBack, palmWeight);
    return {
      tau, weight, feet, pelvis: { x: pelvisX, y: pelvisY, z: pelvisZ, yaw: pelvisYaw },
      torso: { pitch: torsoPitch, yaw: torsoYaw, roll: torsoRoll },
      head: { yaw: headYaw, pitch: headPitch },
      arms, palmWeight, apologyHand,
    };
  }

  if (kind === 'heel_clip') {
    // 1. Immediate ankle dorsiflexion catch & quick protective lift on clipped foot.
    const swingBell = clipU > 0 && clipU < 1 ? Math.sin(Math.PI * clipU) ** 2 : 0;
    const earlySnap = clipU > 0 && clipU < 1 ? Math.sin(Math.PI * clipU) ** 1.5 * (1 - 0.35 * clipU) : 0;

    feet[side].dPitch = 20 * DEG * s * earlySnap;
    feet[side].dy = 0.072 * s * variation.lift * swingBell * (1 + 0.30 * (1 - clipU));
    feet[side].dx = k * 0.052 * s * holdSide;
    feet[side].dz = -0.045 * s * holdSide + 0.035 * s * swingBell;

    // 2. Quick protective micro-hop on stance leg strictly while airborne,
    // returning its small forward advance smoothly during its own next swing.
    const hopStart = 0.18, hopEnd = 0.58;
    const hopU = clamp((clipU - hopStart) / (hopEnd - hopStart), 0, 1);
    const hopBell = clipU > hopStart && clipU < hopEnd ? Math.sin(Math.PI * hopU) ** 2 : 0;
    const hopHold = rise(tWalk, clipStep.lift + hopStart * (clipStep.land - clipStep.lift), clipStep.lift + hopEnd * (clipStep.land - clipStep.lift))
      * (otherStep ? 1 - rise(tWalk, otherStep.lift, otherStep.land) : 1);

    feet[otherSide].dy = 0.030 * s * variation.lift * hopBell;
    feet[otherSide].dz = 0.042 * s * hopHold;

    // 3. Pelvis hop pop + catch absorption dip + subtle turn toward heel.
    const catchDip = pulse(tau, 0.24, 0.44, 0.68, 1.12);
    const glance = pulse(tau, 0.16, 0.52, 0.98, 1.52) * variation.glance;
    pelvisY = 0.020 * s * hopBell - 0.028 * s * catchDip;
    pelvisX = k * 0.024 * s * pulse(tau, 0.18, 0.45, 0.72, 1.15);
    pelvisZ = 0.022 * s * pulse(tau, 0.04, 0.25, 0.50, 0.95);
    pelvisYaw = -k * 10 * DEG * s * glance;

    // 4. Torso pitch-check & twist toward clipped heel.
    const check = pulse(tau, 0.03, 0.22, 0.44, 0.94);
    torsoPitch = 12.5 * DEG * s * variation.lean * check;
    torsoYaw = -k * 20 * DEG * s * glance;
    torsoRoll = -k * 4.5 * DEG * s * check;

    // 5. Head glance back over clipped-side shoulder down toward the heel.
    headYaw = -k * 48 * DEG * s * glance;
    headPitch = 25 * DEG * s * glance;

    // 6. Arm counter-swing & protective balance flare.
    const armEnv = pulse(tau, 0.02, 0.32, 0.50, 1.06) * s * variation.arm;
    arms[otherSide].abduct = 24 * DEG * armEnv;
    arms[otherSide].forward = 20 * DEG * armEnv;
    arms[otherSide].elbow = 22 * DEG * armEnv;
    arms[otherSide].shrug = 7 * DEG * armEnv;

    arms[side].abduct = 26 * DEG * armEnv;
    arms[side].forward = -10 * DEG * armEnv;
    arms[side].elbow = 20 * DEG * armEnv;
    arms[side].shrug = 8 * DEG * armEnv;

    const weight = Math.max(swingBell, hopBell, check, glance, armEnv);
    return {
      tau, weight, feet, pelvis: { x: pelvisX, y: pelvisY, z: pelvisZ, yaw: pelvisYaw },
      torso: { pitch: torsoPitch, yaw: torsoYaw, roll: torsoRoll },
      head: { yaw: headYaw, pitch: headPitch },
      arms, palmWeight: 0, apologyHand: null,
    };
  }

  if (kind === 'toe_tread') {
    // 1. The pinned foot is snatched up, held clear of the floor with the toes up,
    // and put down again with a short step. It only ever moves in the air.
    const until = treadUntil(s);
    const inAir = pulse(clipU, 0, 0.14, 0.72, 1);
    const held = pulse(tau, 0.10, 0.44, until, until + 0.42) * inAir;
    feet[side].dy = 0.10 * s * variation.lift * held;
    feet[side].dz = 0.15 * s * held - 0.045 * s * holdSide;
    feet[side].dPitch = 22 * DEG * s * held;

    // 2. The weight goes over the other foot and sways a little on it.
    const balance = pulse(tau, 0.14, 0.50, until, until + 0.45);
    const sway = Math.sin(7.5 * (tau - 0.4)) * pulse(tau, 0.36, 0.62, until - 0.05, until + 0.30);
    pelvisX = -k * (0.034 * s * balance + 0.011 * sway);
    pelvisY = -0.012 * s * balance;
    pelvisZ = -0.03 * s * balance;

    // 3. They wince over the foot and look down at it.
    const wince = pulse(tau, 0.08, 0.38, until - 0.10, until + 0.50);
    torsoPitch = 12 * DEG * s * variation.lean * wince;
    torsoYaw = -k * 7 * DEG * s * wince;
    torsoRoll = k * (3.5 * DEG * s * balance + 2.2 * DEG * sway);
    const look = pulse(tau, 0.14, 0.42, until + 0.10, until + 0.75) * variation.glance;
    headPitch = 32 * DEG * s * look;
    headYaw = -k * 14 * DEG * s * look;

    // 4. Both arms go out for balance.
    const armEnv = pulse(tau, 0.06, 0.44, until, until + 0.60) * s * variation.arm;
    for (const aSide of sides) {
      const outer = aSide === side ? 1 : -1;
      arms[aSide].abduct = (24 - 3 * outer) * DEG * armEnv + outer * 6 * DEG * sway;
      arms[aSide].forward = (aSide === side ? 6 : 14) * DEG * armEnv;
      arms[aSide].elbow = 28 * DEG * armEnv;
      arms[aSide].shrug = 7 * DEG * armEnv;
    }

    const weight = Math.max(held, balance, wince, look, armEnv);
    return {
      tau, weight, feet, pelvis: { x: pelvisX, y: pelvisY, z: pelvisZ, yaw: pelvisYaw },
      torso: { pitch: torsoPitch, yaw: torsoYaw, roll: torsoRoll },
      head: { yaw: headYaw, pitch: headPitch },
      arms, palmWeight: 0, apologyHand: null,
    };
  }

  if (kind === 'toe_catch') {
    // 1. Brief foot stall as toe scuffs lip, then rapid elevating hip/knee lift
    // over the lip + quick wider recovery step.
    const stallHump = hump(tau, -0.02, 0.21);
    const liftHump = hump(tau, 0.01, 0.45);
    const clearDorsi = hump(tau, 0.08, 0.48);

    // Strictly keep foot stall/lift inside clipStep swing so planted foot never moves.
    const inAir = clipU > 0 && clipU < 1 ? Math.sin(Math.PI * clipU) ** 0.5 : 0;
    feet[side].dz = -0.115 * s * stallHump * inAir + 0.065 * s * holdSide;
    feet[side].dy = (0.075 + lipHeight) * s * variation.lift * liftHump * inAir;
    feet[side].dx = k * 0.065 * s * holdSide;
    feet[side].dPitch = (-4 * DEG * hump(tau, -0.02, 0.16) + 20 * DEG * clearDorsi) * s * inAir;

    // Stabilizing stance width on following step (strictly during its own swing).
    feet[otherSide].dx = -k * 0.025 * s * holdOther;

    // 2. Pelvis dips on catch + forward inertia shift.
    const check = pulse(tau, 0.02, 0.20, 0.40, 0.90);
    pelvisY = -0.036 * s * check;
    pelvisZ = 0.035 * s * pulse(tau, 0.02, 0.18, 0.42, 0.85);
    pelvisX = -k * 0.018 * s * check;

    // 3. Forward trunk lean check.
    torsoPitch = 16.5 * DEG * s * variation.lean * check;
    torsoYaw = k * 8 * DEG * s * check;
    torsoRoll = -k * 5 * DEG * s * check;

    // 4. Downward glance at the curb/lip.
    const lookDown = pulse(tau, 0.10, 0.36, 0.72, 1.24) * variation.glance;
    headPitch = 28 * DEG * s * lookDown;
    headYaw = -k * 16 * DEG * s * lookDown;

    // 5. Pronounced contralateral arm flare + ipsilateral counter-balance.
    const armEnv = pulse(tau, 0.01, 0.32, 0.48, 1.04) * s * variation.arm;
    arms[otherSide].abduct = 34 * DEG * armEnv;
    arms[otherSide].forward = 24 * DEG * armEnv;
    arms[otherSide].elbow = 24 * DEG * armEnv;
    arms[otherSide].shrug = 9 * DEG * armEnv;

    arms[side].abduct = 20 * DEG * armEnv;
    arms[side].forward = -12 * DEG * armEnv;
    arms[side].elbow = 18 * DEG * armEnv;
    arms[side].shrug = 6 * DEG * armEnv;

    const weight = Math.max(stallHump, liftHump, check, lookDown, armEnv);
    return {
      tau, weight, feet, pelvis: { x: pelvisX, y: pelvisY, z: pelvisZ, yaw: pelvisYaw },
      torso: { pitch: torsoPitch, yaw: torsoYaw, roll: torsoRoll },
      head: { yaw: headYaw, pitch: headPitch },
      arms, palmWeight: 0, apologyHand: null,
    };
  }

  // kind === 'suitcase_clip' (clipped walker pulling rolling suitcase).
  const swingBell = clipU > 0 && clipU < 1 ? Math.sin(Math.PI * clipU) ** 2 : 0;
  const earlySnap = clipU > 0 && clipU < 1 ? Math.sin(Math.PI * clipU) ** 1.5 * (1 - 0.35 * clipU) : 0;

  // Clipped foot snaps up and side-steps cleanly AWAY from the suitcase (-hk).
  feet[side].dPitch = 18 * DEG * s * earlySnap;
  feet[side].dy = 0.068 * s * variation.lift * swingBell;
  feet[side].dx = -hk * 0.085 * s * holdSide;
  feet[side].dz = 0.035 * s * swingBell;

  // Other foot follows the side-step clear of the bag on its own next swing,
  // then smoothly realigns onto the original line on the subsequent swing.
  feet[otherSide].dx = -hk * 0.105 * s * holdOther;

  const sideShift = pulse(tau, 0.06, 0.36, 1.05, 1.75);
  const check = pulse(tau, 0.03, 0.22, 0.44, 0.92);
  const glance = pulse(tau, 0.14, 0.48, 0.96, 1.52) * variation.glance;

  pelvisX = -hk * 0.095 * s * sideShift;
  pelvisY = -0.024 * s * check;
  pelvisYaw = -hk * 10 * DEG * s * glance;

  torsoPitch = 8.5 * DEG * s * variation.lean * check;
  torsoYaw = -hk * 18 * DEG * s * pulse(tau, 0.02, 0.24, 0.88, 1.52);
  torsoRoll = -hk * 5 * DEG * s * check;

  headYaw = -hk * 48 * DEG * s * glance;
  headPitch = 28 * DEG * s * glance;

  // Free arm flares out for balance; pulling arm is solved directly onto handle.
  const freeSide = other(hand);
  const armEnv = pulse(tau, 0.04, 0.24, 0.48, 1.02) * s * variation.arm;
  arms[freeSide].abduct = 26 * DEG * armEnv;
  arms[freeSide].forward = 14 * DEG * armEnv;
  arms[freeSide].elbow = 22 * DEG * armEnv;
  arms[freeSide].shrug = 7 * DEG * armEnv;

  const weight = Math.max(swingBell, sideShift, check, glance, armEnv);
  return {
    tau, weight, feet, pelvis: { x: pelvisX, y: pelvisY, z: pelvisZ, yaw: pelvisYaw },
    torso: { pitch: torsoPitch, yaw: torsoYaw, roll: torsoRoll },
    head: { yaw: headYaw, pitch: headPitch },
    arms, palmWeight: 0, apologyHand: null,
  };
}

function classifyPhase(plan, t) {
  if (t < plan.incidentStart) return 'approach';
  if (t < plan.phases.peak) return 'contact';
  if (t < plan.phases.catchLand + 0.12) return 'catch';
  if (t < plan.recoveryEnd) return 'recover';
  return 'steady';
}

/**
 * Deterministically evaluate a misstep plan at time `t` (seconds), in any call
 * order. Poses `figureOrSkeleton` in-place and returns kinematics, foot/ground
 * clearance, joint telemetry, and (for `suitcase_clip`) `thing` for `moveAid`.
 * `pose` is what the rest of the figure does meanwhile, as for `setPose`.
 */
export function evaluateMisstep(figureOrSkeleton, plan, t, { pose, ...others } = {}) {
  known(others, [], 'evaluateMisstep');
  if (!Number.isFinite(t)) throw new TypeError('Expected finite time `t` in seconds');
  if (!plan || !plan.walk || !MISSTEP_KINDS.includes(plan.kind)) {
    throw new TypeError('Expected a valid plan from planMisstep');
  }
  const { human, skeleton } = resolveSubject(figureOrSkeleton);
  const time = clamp(t, 0, plan.duration);
  const tWalk = plan.timeWarp(time);
  const rig = rigFor(skeleton);

  // Lift the clothes off the last pose. They lie in the new one once somebody
  // reads them; laying them here as well adds folds from frame to frame.
  human?.setPose({ surfaceY: 0, ...pose });

  // 1. Evaluate clean underlying walk at tWalk (resets all body joints deterministically).
  const base = evaluateLocomotionPose(skeleton, plan.walk, tWalk);
  const busyHand = plan.kind === 'suitcase_clip' ? plan.hand : null;
  resetFreeFingers(skeleton, busyHand);

  // Apply surfaceY offset if non-zero.
  const pelvisBone = rig.pelvis.b;
  if (plan.surfaceY !== 0) {
    const pWorld = worldPos(pelvisBone).addScaledVector(UP, plan.surfaceY);
    pelvisBone.position.copy(pelvisBone.parent.worldToLocal(pWorld));
    pelvisBone.updateWorldMatrix(true, true);
  }

  const yaw = base.yaw;
  const leftVec = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  const ahead = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));

  // 2. Compute smooth reaction deltas.
  const react = reactionProfile(plan, time, tWalk);

  // 3. Apply pelvis translation & yaw delta.
  const pelvisTarget = worldPos(pelvisBone)
    .addScaledVector(leftVec, react.pelvis.x)
    .addScaledVector(ahead, react.pelvis.z)
    .addScaledVector(UP, react.pelvis.y);
  pelvisBone.position.copy(pelvisBone.parent.worldToLocal(pelvisTarget));
  pelvisBone.updateWorldMatrix(true, true);
  if (react.pelvis.yaw) rotateWorld(pelvisBone, UP, -react.pelvis.yaw);

  // 4. Compute exact target feet with strict zero-ground-penetration & anatomical
  // ankle-dorsiflexion bounds.
  const feetOut = {};
  const footTargets = {};
  for (const s of sides) {
    const leg = rig[s];
    const df = react.feet[s];
    const bf = heelLowered(leg, base.feet[s], df.heelDown);
    const targetYaw = bf.yaw + df.dYaw;
    const rawPitch = clamp(
      bf.pitch + df.dPitch,
      -MISSTEP_LIMITS.anklePlantarflexion * DEG,
      MISSTEP_LIMITS.ankleDorsiflexion * DEG,
    );

    const targetAnkle = bf.ankle.clone()
      .addScaledVector(UP, plan.surfaceY)
      .addScaledVector(leftVec, df.dx)
      .addScaledVector(ahead, df.dz)
      .addScaledVector(UP, df.dy);

    // Estimate shin-back angle to prevent exceeding anatomical ankle dorsiflexion
    // when knee is flexed during withdrawal swing.
    const hipW = worldPos(leg.hip.b);
    const hipToAnkle = targetAnkle.clone().sub(hipW);
    const legDist = Math.min(hipToAnkle.length(), 0.992 * (leg.a + leg.b));
    const cosKnee = clamp((legDist * legDist - leg.a * leg.a - leg.b * leg.b) / (2 * leg.a * leg.b), -1, 1);
    const kneeFlexEst = Math.acos(cosKnee);
    // Approximate backward tilt of shin relative to vertical when foot trails hip.
    const alongHip = -hipToAnkle.dot(ahead);
    const shinBack = clamp(Math.atan2(alongHip, Math.max(0.15, -hipToAnkle.y)) + 0.55 * kneeFlexEst, -0.4, 1.1);
    // A trodden foot hangs from a sharply bent knee, so its toes may point further down.
    const lowest = plan.kind === 'toe_tread' ? -18 : -8;
    const maxWorldPitch = Math.max(lowest * DEG, 22 * DEG - 0.72 * Math.max(0, shinBack));
    const pitch = rawPitch > bf.pitch ? softCap(rawPitch, Math.max(bf.pitch, maxWorldPitch), 0.04) : rawPitch;

    const liftAboveBase = Math.max(0, df.dy);
    const toeBend = pitch < 0
      ? bf.toeBend + (toesUnder(-pitch) * (1 - rise(liftAboveBase, 0.01, 0.045)) - bf.toeBend) * clamp(react.weight, 0, 1)
      : bf.toeBend * (1 - clamp(react.weight, 0, 1));

    const minAnkleY = plan.surfaceY + soleHeight(leg, pitch, toeBend);
    // Strictly prevent ground penetration while staying C1 smooth.
    // The toe that catches scrapes over the top of the lip, however high it is.
    const lip = plan.kind === 'toe_catch' && plan.role === 'clipped' && s === plan.side ? plan.lipHeight * pulse(react.tau, -0.12, 0, 0.14, 0.24) : 0;
    const floorLift = smoothExcess(minAnkleY + lip - targetAnkle.y, 0.002);
    if (floorLift > 0) targetAnkle.y += floorLift;

    footTargets[s] = { ankle: targetAnkle, yaw: targetYaw, pitch, toeBend, minAnkleY };
  }

  // 5. Smoothly yield pelvis downward if any leg target approaches full reach so
  // neither knee hyperextends or pulls a planted foot off the ground.
  const legDeltaMag = Math.max(
    Math.abs(react.pelvis.x), Math.abs(react.pelvis.y), Math.abs(react.pelvis.z), Math.abs(react.pelvis.yaw),
    Math.abs(react.feet.left.dx), Math.abs(react.feet.left.dy), Math.abs(react.feet.left.dz),
    Math.abs(react.feet.right.dx), Math.abs(react.feet.right.dy), Math.abs(react.feet.right.dz),
  );
  const reachGuard = rise(legDeltaMag, 0, 0.004);
  let pelvisLower = 0;
  if (reachGuard > 1e-6) {
    for (const s of sides) {
      const leg = rig[s];
      const span = worldPos(leg.hip.b).sub(footTargets[s].ankle);
      const maxLeg = 0.996 * (leg.a + leg.b);
      const horiz2 = span.x * span.x + span.z * span.z;
      const maxVert = Math.sqrt(Math.max(0, maxLeg * maxLeg - horiz2));
      const excess = smoothExcess(span.y - maxVert, 0.004) * reachGuard;
      if (excess > pelvisLower) pelvisLower = excess;
    }
  }
  if (pelvisLower > 0) {
    const lowered = worldPos(pelvisBone).addScaledVector(UP, -pelvisLower);
    pelvisBone.position.copy(pelvisBone.parent.worldToLocal(lowered));
    pelvisBone.updateWorldMatrix(true, true);
  }

  // 6. Pose both legs via two-bone IK.
  for (const s of sides) {
    const leg = rig[s];
    const ft = footTargets[s];
    const hip = worldPos(leg.hip.b);
    const footPose = { hip, ankle: ft.ankle, yaw: ft.yaw, pitch: ft.pitch, toeBend: ft.toeBend };
    poseLeg(leg, footPose, yaw);
    feetOut[s] = {
      ankle: ft.ankle.clone(),
      yaw: ft.yaw,
      pitch: ft.pitch,
      toeBend: ft.toeBend,
      clearance: Math.max(0, ft.ankle.y - ft.minAnkleY),
      planted: ft.ankle.y <= ft.minAnkleY + 0.008 && base.feet[s].planted && react.feet[s].dy <= 0.002,
      kneeFlexion: footPose.kneeFlex / DEG,
    };
  }

  // 7. Pose torso (spine_01..03) and head (neck_01, head).
  const spineBones = SPINE.map(name => skeleton.getBoneByName(name));
  for (const bone of spineBones) {
    if (react.torso.yaw) rotateWorld(bone, UP, -react.torso.yaw / SPINE.length);
    if (react.torso.pitch) rotateWorld(bone, leftVec, react.torso.pitch / SPINE.length);
    if (react.torso.roll) rotateWorld(bone, ahead, react.torso.roll / SPINE.length);
  }

  const neckBone = skeleton.getBoneByName('neck_01');
  const headBone = skeleton.getBoneByName('head');
  if (neckBone && headBone) {
    // Counter-pitch ~40% of torso forward lean so head stays naturally level,
    // then apply deliberate downward/sideways glance (40% neck, 60% head).
    const counterPitch = -0.40 * react.torso.pitch;
    const netHeadPitch = counterPitch + react.head.pitch;
    rotateWorld(neckBone, UP, -0.40 * react.head.yaw);
    rotateWorld(neckBone, leftVec, 0.40 * netHeadPitch);
    rotateWorld(headBone, UP, -0.60 * react.head.yaw);
    rotateWorld(headBone, leftVec, 0.60 * netHeadPitch);
  }

  // 8. Pose free arms for balance flare / counter-swing.
  const chestYaw = base.chestYaw + react.torso.yaw;
  const chestAhead = new Vector3(-Math.sin(chestYaw), 0, Math.cos(chestYaw));
  const chestLeft = new Vector3(Math.cos(chestYaw), 0, Math.sin(chestYaw));
  const girdle = shoulderGirdle(skeleton);

  for (const s of sides) {
    if (s === busyHand) continue;
    const a = react.arms[s];
    if (!(a.abduct || a.forward || a.elbow || a.shrug)) continue;
    const ch = s[0];
    const k = sign(s);
    const clav = skeleton.getBoneByName('clavicle_' + ch);
    const upper = skeleton.getBoneByName('upperarm_' + ch);
    const lower = skeleton.getBoneByName('lowerarm_' + ch);
    if (a.shrug && clav) rotateWorld(clav, chestAhead, k * a.shrug);
    if (a.abduct && upper) rotateWorld(upper, chestAhead, k * a.abduct);
    if (a.forward && upper) rotateWorld(upper, chestLeft, -a.forward);
    if (a.elbow && lower) rotateWorld(lower, chestLeft, -a.elbow);
    girdle.drive(ch);
  }

  pelvisBone.updateWorldMatrix(true, true);

  // Clear free arms around trunk/garments smoothly when reaction is active.
  const clearShare = (!busyHand || plan.role === 'clipped') ? rise(react.weight, 0.02, 0.16) : 0;
  if (clearShare > 1e-6) {
    solveArmClearance(skeleton, {
      left: busyHand === 'left' ? false : clearShare,
      right: busyHand === 'right' ? false : clearShare,
      posed: true,
    });
  }

  // 9. Suitcase kinematics + guaranteed leg clearance + pulling hand IK.
  let thing = null;
  let armPullInfo = null;
  let minSuitcaseClearance = null;

  if (plan.suitcase) {
    const livePelvis = worldPos(pelvisBone);
    const rawPose = rawSuitcasePose(plan, time, livePelvis, yaw);
    const bagState = enforceSuitcaseClearance(skeleton, plan, rawPose, leftVec, ahead, react.tau);
    armPullInfo = posePullingArm(skeleton, plan, bagState, yaw, react.tau);

    // Final clearance re-check after arm reach yield.
    const finalClear = measureLegSuitcaseClearance(
      skeleton,
      plan.suitcase,
      plan.bounds,
      bagState.position,
      bagState.quaternion,
    );
    minSuitcaseClearance = finalClear.minClearance;

    thing = {
      position: bagState.position,
      quaternion: bagState.quaternion,
      yaw: bagState.pose.yaw,
      pitch: -bagState.pose.tilt,
      roll: bagState.pose.roll,
      jolt: bagState.pose.jolt,
      wobbleYaw: bagState.pose.wobbleYaw,
      clearance: finalClear.minClearance,
      wheels: plan.wheelTable(time),
    };
  }

  // 10. Apologetic palm-up gesture for trailing pedestrian (`role: 'trailing'`).
  if (plan.role === 'trailing' && react.palmWeight > 1e-6 && react.apologyHand) {
    poseApologyPalm(skeleton, react.apologyHand, yaw, react.palmWeight);
  }

  pelvisBone.updateWorldMatrix(true, true);

  const telemetry = measureJointTelemetry(skeleton);

  return {
    time,
    incidentTime: react.tau,
    phase: classifyPhase(plan, time),
    reactionWeight: clamp(react.weight, 0, 1),
    feet: {
      left: { ...feetOut.left, ankleAngle: telemetry.legs.left.ankleAngle },
      right: { ...feetOut.right, ankleAngle: telemetry.legs.right.ankleAngle },
    },
    pelvis: {
      position: worldPos(pelvisBone),
      yaw: base.pelvisYaw + react.pelvis.yaw,
      drop: react.pelvis.y - pelvisLower,
    },
    torso: {
      pitch: react.torso.pitch,
      yaw: react.torso.yaw,
      roll: react.torso.roll,
    },
    head: {
      glanceYaw: react.head.yaw,
      glancePitch: react.head.pitch,
    },
    arms: {
      left: {
        ...telemetry.arms.left,
        tug: busyHand === 'left' ? (armPullInfo?.tug ?? 0) : 0,
        wristCompliance: busyHand === 'left' ? (armPullInfo?.complianceDeg ?? 0) : 0,
      },
      right: {
        ...telemetry.arms.right,
        tug: busyHand === 'right' ? (armPullInfo?.tug ?? 0) : 0,
        wristCompliance: busyHand === 'right' ? (armPullInfo?.complianceDeg ?? 0) : 0,
      },
    },
    contact: {
      active: react.tau >= -0.05 && react.tau <= 0.35,
      kind: plan.kind,
      side: plan.side,
      minGroundClearance: Math.min(feetOut.left.clearance, feetOut.right.clearance),
      ...(minSuitcaseClearance !== null ? { minSuitcaseClearance } : {}),
    },
    ...(thing ? { thing } : {}),
  };
}

/**
 * Convenience actor wrapping `planMisstep` and `evaluateMisstep` for an
 * assembled adult figure. Call `sample(seconds)` at any time in any order.
 */
export function createMisstepActor(human, options = {}) {
  known(options, ACTOR_OPTIONS, 'createMisstepActor');
  adultsOnly(human, 'Misstep reactions');
  const plan = planMisstep({ ...options, human });
  let disposed = false;
  return {
    plan,
    duration: plan.duration,
    sample(seconds, { pose } = {}) {
      if (disposed) throw new Error('This misstep actor has been disposed');
      return evaluateMisstep(human, plan, seconds, { pose });
    },
    dispose() {
      disposed = true;
    },
  };
}
