// Constrained keyframe-to-keyframe transition IK across an articulated skeleton.
// Interpolates poseA -> poseB along a minimum-jerk profile while maintaining
// world/surface contact pins (feet, knees, hands, pelvis, back), swing-twist
// anatomical ROM limits, and capsule self-collision clearance through
// hierarchical nullspace damped least-squares (DLS).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { checkObjectOptions } from './object-options.mjs';
import {
  ANATOMICAL_LIMITS,
  applyWorldAngularStep,
  clamp01,
  clampSwingTwist,
  createDLSWorkspace,
  createSkeletonModel,
  evalSiteWorld,
  finite,
  minJerk,
  minJerkDerivative,
  minJerkSecondDerivative,
  quatLogError,
  resolveAnatomicalSite,
  segmentSegmentClosest,
  swingTwistDecompose,
  toQuaternion,
  toVector3,
  updateJointWorldFrames,
  updateWorldCapsules,
} from './kinematics-math.mjs';

export { minJerk, minJerkDerivative, minJerkSecondDerivative, swingTwistDecompose, clampSwingTwist };
export const TRANSITION_JOINT_LIMITS = ANATOMICAL_LIMITS;
export const TRANSITION_PIN_SITES = Object.freeze([
  'foot_l', 'foot_r', 'ball_l', 'ball_r', 'knee_l', 'knee_r',
  'hand_l', 'hand_r', 'palm_l', 'palm_r', 'pelvis', 'back',
]);

const _v0 = new Vector3();
const _v1 = new Vector3();
const _v2 = new Vector3();
const _pA = new Vector3();
const _pB = new Vector3();
const _q0 = new Quaternion();
const _q1 = new Quaternion();
const _q2 = new Quaternion();
const _m0 = new Matrix4();

function captureSnapshot(human) {
  human.root.updateMatrixWorld(true);
  const { skeleton, root, bones } = human;
  const quaternions = new Float64Array(skeleton.bones.length * 4);
  for (let i = 0; i < skeleton.bones.length; i++) {
    const q = skeleton.bones[i].quaternion;
    quaternions[4 * i] = q.x;
    quaternions[4 * i + 1] = q.y;
    quaternions[4 * i + 2] = q.z;
    quaternions[4 * i + 3] = q.w;
  }
  const pelvisPos = bones.pelvis.position.clone();
  const rootPos = root.position.clone();
  const rootQuat = root.quaternion.clone();
  const morphs = [];
  const meshes = human.lod ? [...new Set(human.lod.flat())] : [];
  for (const mesh of meshes) {
    if (mesh.morphTargetInfluences?.length) {
      morphs.push({ mesh, values: Float64Array.from(mesh.morphTargetInfluences) });
    }
  }
  return { _isSnapshot: true, quaternions, pelvisPos, rootPos, rootQuat, morphs };
}

function applySnapshot(human, snap) {
  const { skeleton, root, bones } = human;
  root.position.copy(snap.rootPos);
  root.quaternion.copy(snap.rootQuat);
  bones.pelvis.position.copy(snap.pelvisPos);
  for (let i = 0; i < skeleton.bones.length; i++) {
    const b = skeleton.bones[i];
    b.quaternion.set(
      snap.quaternions[4 * i],
      snap.quaternions[4 * i + 1],
      snap.quaternions[4 * i + 2],
      snap.quaternions[4 * i + 3],
    );
  }
  for (const { mesh, values } of snap.morphs) {
    for (let i = 0; i < values.length; i++) mesh.morphTargetInfluences[i] = values[i];
  }
  root.updateMatrixWorld(true);
}

function resolveSnapshot(human, pose) {
  if (!pose) throw new TypeError('Expected a pose entry or captured snapshot');
  if (pose._isSnapshot) return pose;
  if (typeof human.setPose !== 'function') {
    throw new TypeError('Expected a captured snapshot or a figure with setPose()');
  }
  human.setPose(pose);
  return captureSnapshot(human);
}

function pinWeightAt(pin, u) {
  const { start, end, fadeIn, fadeOut, weight } = pin;
  if (u < start || u > end) return 0;
  let w = weight;
  if (fadeIn > 0 && u < start + fadeIn) w *= minJerk((u - start) / fadeIn);
  if (fadeOut > 0 && u > end - fadeOut) w *= minJerk((end - u) / fadeOut);
  return w;
}

function compilePins(model, pins, snapA, snapB) {
  if (!pins?.length) return [];
  const { human } = model;
  const saved = captureSnapshot(human);
  const compiled = [];
  for (let idx = 0; idx < pins.length; idx++) {
    const raw = pins[idx];
    if (!raw || typeof raw !== 'object') throw new TypeError('Expected each pin to be an object');
    checkObjectOptions(raw, [
      'id', 'site', 'target', 'orientation', 'surface', 'anchor',
      'start', 'end', 'fadeIn', 'fadeOut', 'weight', 'orientationWeight', 'priority',
    ]);
    const siteName = raw.site;
    if (typeof siteName !== 'string' || !siteName) throw new TypeError('Expected pin.site as a non-empty string');
    const site = resolveAnatomicalSite(model, siteName);
    const start = finite(raw.start ?? 0, 'pin.start');
    const end = finite(raw.end ?? 1, 'pin.end');
    if (start < 0 || end > 1 || !(start <= end)) throw new RangeError('Expected 0 <= pin.start <= pin.end <= 1');
    const fadeIn = finite(raw.fadeIn ?? 0, 'pin.fadeIn');
    const fadeOut = finite(raw.fadeOut ?? 0, 'pin.fadeOut');
    if (fadeIn < 0 || fadeOut < 0) throw new RangeError('Expected nonnegative pin fadeIn/fadeOut');
    const weight = finite(raw.weight ?? 1, 'pin.weight');
    if (!(weight >= 0 && weight <= 1)) throw new RangeError('Expected pin.weight in [0, 1]');
    const orientationWeight = finite(raw.orientationWeight ?? (raw.orientation ? 0.6 : 0), 'pin.orientationWeight');
    if (orientationWeight < 0) throw new RangeError('Expected nonnegative pin.orientationWeight');
    const priority = raw.priority ?? 0;
    if (!Number.isInteger(priority) || priority < 0) throw new RangeError('Expected pin.priority as a nonnegative integer');

    let targetPos = raw.target ? toVector3(raw.target, 'pin.target') : null;
    let targetQuat = raw.orientation && raw.orientation !== true ? toQuaternion(raw.orientation, 'pin.orientation') : null;
    let surface = null;
    if (raw.surface) {
      const s = raw.surface;
      const normal = s.normal ? toVector3(s.normal, 'pin.surface.normal').normalize() : new Vector3(0, 1, 0);
      const point = s.point ? toVector3(s.point, 'pin.surface.point') : new Vector3(0, finite(s.y ?? 0, 'pin.surface.y'), 0);
      surface = { point, normal, unilateral: Boolean(s.unilateral) };
    }

    if (!targetPos && !surface) {
      const anchor = raw.anchor ?? (start === 0 ? 'from' : end === 1 ? 'to' : 'from');
      applySnapshot(human, anchor === 'to' ? snapB : snapA);
      const pos = new Vector3(), quat = new Quaternion();
      evalSiteWorld(site, pos, quat);
      targetPos = pos;
      if (raw.orientation === true) targetQuat = quat;
    } else if (raw.orientation === true) {
      const anchor = raw.anchor ?? (start === 0 ? 'from' : 'to');
      applySnapshot(human, anchor === 'to' ? snapB : snapA);
      const quat = new Quaternion();
      evalSiteWorld(site, _v0, quat);
      targetQuat = quat;
    }

    compiled.push({
      id: raw.id ?? `${siteName}_${idx}`,
      siteName,
      site,
      targetPos,
      targetQuat,
      surface,
      start,
      end,
      fadeIn,
      fadeOut,
      weight,
      orientationWeight,
      priority,
      worldPos: new Vector3(),
      worldQuat: new Quaternion(),
    });
  }
  applySnapshot(human, saved);
  return compiled;
}

/**
 * Create a constrained keyframe-to-keyframe transition IK solver for an articulated figure.
 *
 * Options:
 *   from, to            - Pose entries or snapshots (optional if calling plan() later)
 *   pins                - Contact pin descriptors [{ site, target, surface, start, end, fadeIn, fadeOut, weight, priority }]
 *   duration            - Duration in seconds (default 1, so sample(t) takes t in [0, 1])
 *   avoidSelfCollision  - Enforce body-capsule self-collision avoidance (default true)
 *   clearance           - Minimum capsule clearance in metres (default 0.004)
 *   limits              - Enforce swing-twist anatomical ROM limits (default true), or custom limits map
 *   iterations          - DLS outer iterations per solve (default 14)
 *   damping             - DLS damping lambda (default 0.08)
 *   nullspaceGain       - Nullspace reference-pose tracking gain (default 0.35)
 *   allowPelvisMove     - Allow pelvis translation/rotation DOFs (default true)
 */
export function createTransitionSolver(human, options = {}) {
  checkObjectOptions(options, [
    'from', 'to', 'pins', 'duration', 'avoidSelfCollision', 'clearance',
    'limits', 'iterations', 'damping', 'nullspaceGain', 'allowPelvisMove',
  ]);
  const model = createSkeletonModel(human);
  const duration = finite(options.duration ?? 1, 'duration');
  if (!(duration > 0)) throw new RangeError('Expected positive duration');
  const avoidSelfCollision = options.avoidSelfCollision ?? true;
  const clearance = finite(options.clearance ?? 0.004, 'clearance');
  if (clearance < 0) throw new RangeError('Expected nonnegative clearance');
  const enforceLimits = options.limits !== false;
  const customLimits = typeof options.limits === 'object' && options.limits !== null ? options.limits : null;
  const iterations = options.iterations ?? 18;
  if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError('Expected iterations as a positive integer');
  const damping = finite(options.damping ?? 0.05, 'damping');
  if (!(damping > 0)) throw new RangeError('Expected positive damping');
  const nullspaceGain = finite(options.nullspaceGain ?? 0.35, 'nullspaceGain');
  if (nullspaceGain < 0 || nullspaceGain > 1) throw new RangeError('Expected nullspaceGain in [0, 1]');
  const allowPelvisMove = options.allowPelvisMove ?? true;

  // DOF layout: optional 3 pelvis translation DOFs + 3 angular DOFs per articulated joint.
  const activeJoints = allowPelvisMove ? model.joints : model.joints.filter(j => !j.isPelvis);
  const transOffset = allowPelvisMove ? 0 : -1;
  const rotStart = allowPelvisMove ? 3 : 0;
  const numDofs = rotStart + activeJoints.length * 3;

  // Pre-allocate all solver buffers (zero allocation in sample()).
  const ws = createDLSWorkspace(numDofs, 64);
  const refQuats = activeJoints.map(() => new Quaternion());
  const refPelvisWorld = new Vector3();
  const jointPivots = activeJoints.map(() => new Vector3());
  const jointAxes = Array.from({ length: activeJoints.length * 3 }, () => new Vector3());
  const curPelvisWorld = new Vector3();
  const pelvisInvMat = new Matrix4();

  let snapA = null;
  let snapB = null;
  let compiledPins = [];
  let activeDuration = duration;

  function setPlan(fromPose, toPose, planOpts = {}) {
    checkObjectOptions(planOpts, ['pins', 'duration']);
    const saved = captureSnapshot(human);
    snapA = resolveSnapshot(human, fromPose);
    snapB = resolveSnapshot(human, toPose);
    if (planOpts.duration !== undefined) {
      activeDuration = finite(planOpts.duration, 'duration');
      if (!(activeDuration > 0)) throw new RangeError('Expected positive duration');
    }
    compiledPins = compilePins(model, planOpts.pins ?? options.pins ?? [], snapA, snapB);
    applySnapshot(human, saved);
    return api;
  }

  // Write the pure minJerk-interpolated reference pose onto the skeleton (stateless).
  function interpolateReference(pull) {
    const { skeleton, root, bones } = human;
    root.position.lerpVectors(snapA.rootPos, snapB.rootPos, pull);
    root.quaternion.slerpQuaternions(snapA.rootQuat, snapB.rootQuat, pull).normalize();
    bones.pelvis.position.lerpVectors(snapA.pelvisPos, snapB.pelvisPos, pull);

    const qa = snapA.quaternions, qb = snapB.quaternions;
    for (let i = 0; i < skeleton.bones.length; i++) {
      const k = 4 * i;
      _q0.set(qa[k], qa[k + 1], qa[k + 2], qa[k + 3]);
      _q1.set(qb[k], qb[k + 1], qb[k + 2], qb[k + 3]);
      skeleton.bones[i].quaternion.slerpQuaternions(_q0, _q1, pull).normalize();
    }
    for (let i = 0; i < snapA.morphs.length; i++) {
      const a = snapA.morphs[i], b = snapB.morphs[i];
      if (!b || a.mesh !== b.mesh) continue;
      const infl = a.mesh.morphTargetInfluences;
      for (let m = 0; m < a.values.length; m++) {
        infl[m] = a.values[m] + pull * (b.values[m] - a.values[m]);
      }
    }
    root.updateMatrixWorld(true);

    // Record reference pose in world/local space for nullspace regularization.
    bones.pelvis.getWorldPosition(refPelvisWorld);
    for (let j = 0; j < activeJoints.length; j++) {
      refQuats[j].copy(activeJoints[j].bone.quaternion);
    }
  }

  function writePositionRows(rowIdx, site, ex, ey, ez, scaleW) {
    const M = ws.M, J = ws.J, err = ws.err;
    for (let axis = 0; axis < 3; axis++) {
      const r = rowIdx + axis;
      const rM = r * M;
      for (let c = 0; c < M; c++) J[rM + c] = 0;
    }
    if (allowPelvisMove && site.ancestors.has('pelvis')) {
      J[rowIdx * M + transOffset] = scaleW;
      J[(rowIdx + 1) * M + transOffset + 1] = scaleW;
      J[(rowIdx + 2) * M + transOffset + 2] = scaleW;
    }
    const sx = site.worldPos.x, sy = site.worldPos.y, sz = site.worldPos.z;
    for (let j = 0; j < activeJoints.length; j++) {
      const entry = activeJoints[j];
      if (!site.ancestors.has(entry.name)) continue;
      const col = rotStart + 3 * j;
      const piv = jointPivots[j];
      const rx = sx - piv.x, ry = sy - piv.y, rz = sz - piv.z;
      for (let k = 0; k < 3; k++) {
        const ax = jointAxes[3 * j + k];
        // ax × r
        J[rowIdx * M + col + k] = scaleW * (ax.y * rz - ax.z * ry);
        J[(rowIdx + 1) * M + col + k] = scaleW * (ax.z * rx - ax.x * rz);
        J[(rowIdx + 2) * M + col + k] = scaleW * (ax.x * ry - ax.y * rx);
      }
    }
    err[rowIdx] = scaleW * ex;
    err[rowIdx + 1] = scaleW * ey;
    err[rowIdx + 2] = scaleW * ez;
    return rowIdx + 3;
  }

  function writeScalarAxisRow(rowIdx, site, nx, ny, nz, errVal, scaleW) {
    const M = ws.M, J = ws.J, rM = rowIdx * M;
    for (let c = 0; c < M; c++) J[rM + c] = 0;
    if (allowPelvisMove && site.ancestors.has('pelvis')) {
      J[rM + transOffset] = scaleW * nx;
      J[rM + transOffset + 1] = scaleW * ny;
      J[rM + transOffset + 2] = scaleW * nz;
    }
    const sx = site.worldPos.x, sy = site.worldPos.y, sz = site.worldPos.z;
    for (let j = 0; j < activeJoints.length; j++) {
      const entry = activeJoints[j];
      if (!site.ancestors.has(entry.name)) continue;
      const col = rotStart + 3 * j;
      const piv = jointPivots[j];
      const rx = sx - piv.x, ry = sy - piv.y, rz = sz - piv.z;
      const cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx;
      for (let k = 0; k < 3; k++) {
        const ax = jointAxes[3 * j + k];
        J[rM + col + k] = scaleW * (ax.x * cx + ax.y * cy + ax.z * cz);
      }
    }
    ws.err[rowIdx] = scaleW * errVal;
    return rowIdx + 1;
  }

  function writeOrientationRows(rowIdx, site, wx, wy, wz, scaleW) {
    const M = ws.M, J = ws.J, err = ws.err;
    for (let axis = 0; axis < 3; axis++) {
      const rM = (rowIdx + axis) * M;
      for (let c = 0; c < M; c++) J[rM + c] = 0;
    }
    for (let j = 0; j < activeJoints.length; j++) {
      const entry = activeJoints[j];
      if (!site.ancestors.has(entry.name)) continue;
      const col = rotStart + 3 * j;
      for (let k = 0; k < 3; k++) {
        const ax = jointAxes[3 * j + k];
        J[rowIdx * M + col + k] = scaleW * ax.x;
        J[(rowIdx + 1) * M + col + k] = scaleW * ax.y;
        J[(rowIdx + 2) * M + col + k] = scaleW * ax.z;
      }
    }
    err[rowIdx] = scaleW * wx;
    err[rowIdx + 1] = scaleW * wy;
    err[rowIdx + 2] = scaleW * wz;
    return rowIdx + 3;
  }

  function writeCollisionRow(rowIdx, capA, capB, pA, pB, nx, ny, nz, pen, weight = 1) {
    const M = ws.M, J = ws.J, rM = rowIdx * M;
    for (let c = 0; c < M; c++) J[rM + c] = 0;
    for (let j = 0; j < activeJoints.length; j++) {
      const entry = activeJoints[j];
      const inA = capA.ancestors.has(entry.name);
      const inB = capB.ancestors.has(entry.name);
      if (inA === inB) continue; // rigid relative to each other for this joint
      const col = rotStart + 3 * j;
      const piv = jointPivots[j];
      if (inA) {
        const rx = pA.x - piv.x, ry = pA.y - piv.y, rz = pA.z - piv.z;
        const cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx;
        for (let k = 0; k < 3; k++) {
          const ax = jointAxes[3 * j + k];
          J[rM + col + k] += weight * (ax.x * cx + ax.y * cy + ax.z * cz);
        }
      }
      if (inB) {
        const rx = pB.x - piv.x, ry = pB.y - piv.y, rz = pB.z - piv.z;
        const cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx;
        for (let k = 0; k < 3; k++) {
          const ax = jointAxes[3 * j + k];
          J[rM + col + k] -= weight * (ax.x * cx + ax.y * cy + ax.z * cz);
        }
      }
    }
    ws.err[rowIdx] = weight * pen;
    return rowIdx + 1;
  }

  // Distinct pin priority levels sorted ascending.
  function sample(t) {
    finite(t, 't');
    if (!snapA || !snapB) throw new Error('Call plan(from, to) or pass from and to in createTransitionSolver options');
    const u = clamp01(t / activeDuration);
    const pull = minJerk(u);

    // 1. Deterministic stateless initialization from minJerk(u).
    interpolateReference(pull);

    // Precompute active pin weights for this u.
    let anyActivePin = false;
    let maxPriority = -1;
    const pinWeights = compiledPins.map(pin => {
      const w = pinWeightAt(pin, u);
      if (w > 1e-6) {
        anyActivePin = true;
        if (pin.priority > maxPriority) maxPriority = pin.priority;
      }
      return w;
    });

    // Enforce initial ROM limits if enabled.
    if (enforceLimits) {
      for (let j = 0; j < activeJoints.length; j++) model.clampJoint(activeJoints[j], customLimits);
      human.root.updateMatrixWorld(true);
    }

    // Check whether any work is needed (active pins or capsule collisions).
    let usedIterations = 0;
    const capsules = model.capsules;
    const pairs = model.capsulePairs;
    const needSolve = anyActivePin || (avoidSelfCollision && pairs.length > 0);

    if (needSolve) {
      for (let iter = 0; iter < iterations; iter++) {
        usedIterations = iter + 1;
        ws.reset();

        // Update joint pivots and anatomical axes in world space.
        updateJointWorldFrames(activeJoints, jointPivots, jointAxes);

        let maxResidual = 0;

        // Priority tiers for active pins.
        for (let prio = 0; prio <= maxPriority; prio++) {
          let rows = 0;
          for (let i = 0; i < compiledPins.length; i++) {
            const w = pinWeights[i];
            if (!(w > 1e-6)) continue;
            const pin = compiledPins[i];
            if (pin.priority !== prio) continue;
            evalSiteWorld(pin.site, pin.worldPos, pin.worldQuat);

            if (pin.targetPos && rows + 3 <= ws.maxRows) {
              const ex = pin.targetPos.x - pin.worldPos.x;
              const ey = pin.targetPos.y - pin.worldPos.y;
              const ez = pin.targetPos.z - pin.worldPos.z;
              const dist = Math.hypot(ex, ey, ez);
              if (dist * w > maxResidual) maxResidual = dist * w;
              rows = writePositionRows(rows, { ...pin.site, worldPos: pin.worldPos }, ex, ey, ez, w);
            }
            if (pin.surface && rows + 1 <= ws.maxRows) {
              const s = pin.surface;
              const signed = (pin.worldPos.x - s.point.x) * s.normal.x
                + (pin.worldPos.y - s.point.y) * s.normal.y
                + (pin.worldPos.z - s.point.z) * s.normal.z;
              if (!s.unilateral || signed < 0) {
                const errVal = -signed;
                if (Math.abs(errVal) * w > maxResidual) maxResidual = Math.abs(errVal) * w;
                rows = writeScalarAxisRow(rows, { ...pin.site, worldPos: pin.worldPos }, s.normal.x, s.normal.y, s.normal.z, errVal, w);
              }
            }
            if (pin.targetQuat && pin.orientationWeight > 0 && rows + 3 <= ws.maxRows) {
              quatLogError(pin.worldQuat, pin.targetQuat, _v0);
              const ow = w * pin.orientationWeight * 0.25;
              const ang = _v0.length();
              if (ang * ow > maxResidual) maxResidual = ang * ow;
              rows = writeOrientationRows(rows, pin.site, _v0.x, _v0.y, _v0.z, ow);
            }
          }
          if (rows > 0) ws.solveLevel(rows, damping, true);
        }

        // Capsule self-collision avoidance level (smooth barrier in nullspace of pins
        // so entering/leaving clearance never introduces a discontinuous projector jump).
        if (avoidSelfCollision && pairs.length > 0) {
          updateWorldCapsules(capsules);
          let colRows = 0;
          const ramp = Math.max(0.012, clearance * 2);
          for (let p = 0; p < pairs.length && colRows < ws.maxRows; p++) {
            const capA = capsules[pairs[p][0]];
            const capB = capsules[pairs[p][1]];
            const minSep = capA.worldRadius + capB.worldRadius + clearance;
            const d2 = segmentSegmentClosest(capA.worldA, capA.worldB, capB.worldA, capB.worldB, _pA, _pB);
            if (d2 >= minSep * minSep) continue;
            const d = Math.sqrt(d2);
            const pen = minSep - d;
            const colW = minJerk(clamp01(pen / ramp));
            if (pen * colW > maxResidual) maxResidual = pen * colW;
            if (d > 1e-8) {
              _v0.subVectors(_pA, _pB).divideScalar(d);
            } else {
              _v0.subVectors(capA.worldA, capB.worldA);
              if (_v0.lengthSq() > 1e-10) _v0.normalize();
              else _v0.set(1, 0, 0);
            }
            colRows = writeCollisionRow(colRows, capA, capB, _pA, _pB, _v0.x, _v0.y, _v0.z, pen * 0.85, colW);
          }
          if (colRows > 0) ws.solveLevel(colRows, damping * 1.4, false);
        }

        // Nullspace posture regularization back toward minJerk reference pose.
        if (nullspaceGain > 0 && maxResidual > 1e-6) {
          ws.postureErr.fill(0);
          if (allowPelvisMove) {
            human.bones.pelvis.getWorldPosition(curPelvisWorld);
            ws.postureErr[transOffset] = refPelvisWorld.x - curPelvisWorld.x;
            ws.postureErr[transOffset + 1] = refPelvisWorld.y - curPelvisWorld.y;
            ws.postureErr[transOffset + 2] = refPelvisWorld.z - curPelvisWorld.z;
          }
          for (let j = 0; j < activeJoints.length; j++) {
            const bone = activeJoints[j].bone;
            // Convert local error to world angular error for consistent DOF coordinates.
            quatLogError(bone.quaternion, refQuats[j], _v0);
            if (bone.parent) {
              bone.parent.getWorldQuaternion(_q0);
              _v0.applyQuaternion(_q0);
            }
            const col = rotStart + 3 * j;
            for (let k = 0; k < 3; k++) {
              const ax = jointAxes[3 * j + k];
              const len2 = ax.lengthSq();
              ws.postureErr[col + k] = len2 > 1e-10 ? _v0.dot(ax) / len2 : 0;
            }
          }
          ws.applyNullspacePosture(nullspaceGain);
        }

        if (maxResidual < 2e-4) break;

        // Apply solved DOF increments.
        const dq = ws.dq;
        if (allowPelvisMove) {
          const pelvis = human.bones.pelvis;
          let dx = dq[transOffset], dy = dq[transOffset + 1], dz = dq[transOffset + 2];
          const stepLen = Math.hypot(dx, dy, dz);
          if (stepLen > 0.12) {
            const s = 0.12 / stepLen;
            dx *= s; dy *= s; dz *= s;
          }
          if (stepLen > 1e-12) {
            if (pelvis.parent) {
              pelvisInvMat.copy(pelvis.parent.matrixWorld).invert();
              _v0.set(dx, dy, dz).transformDirection(pelvisInvMat);
              const invScale = pelvisInvMat.getMaxScaleOnAxis() || 1;
              pelvis.position.addScaledVector(_v0, stepLen * invScale);
            } else {
              pelvis.position.x += dx;
              pelvis.position.y += dy;
              pelvis.position.z += dz;
            }
          }
        }
        for (let j = 0; j < activeJoints.length; j++) {
          const col = rotStart + 3 * j;
          const entry = activeJoints[j];
          let wx = 0, wy = 0, wz = 0;
          for (let k = 0; k < 3; k++) {
            const qk = dq[col + k];
            const ax = jointAxes[3 * j + k];
            wx += qk * ax.x;
            wy += qk * ax.y;
            wz += qk * ax.z;
          }
          applyWorldAngularStep(entry.bone, wx, wy, wz, 0.28);
          if (enforceLimits) model.clampJoint(entry, customLimits);
        }
        human.root.updateMatrixWorld(true);
      }
    }

    // Sync elbow folds, leg half-helpers, and shoulder girdle helpers.
    model.syncHelpers();

    // Measure final diagnostics.
    let maxPinError = 0;
    const pinReport = compiledPins.map((pin, i) => {
      evalSiteWorld(pin.site, pin.worldPos, pin.worldQuat);
      const activeWeight = pinWeights[i];
      let positionError = 0;
      let surfaceError = 0;
      let orientationError = 0;
      if (pin.targetPos) positionError = pin.worldPos.distanceTo(pin.targetPos);
      if (pin.surface) {
        const s = pin.surface;
        const signed = (pin.worldPos.x - s.point.x) * s.normal.x
          + (pin.worldPos.y - s.point.y) * s.normal.y
          + (pin.worldPos.z - s.point.z) * s.normal.z;
        surfaceError = s.unilateral ? Math.max(0, -signed) : Math.abs(signed);
      }
      if (pin.targetQuat) orientationError = pin.worldQuat.angleTo(pin.targetQuat);
      if (activeWeight > 0.5) {
        maxPinError = Math.max(maxPinError, positionError, surfaceError);
      }
      return {
        id: pin.id,
        site: pin.siteName,
        weight: activeWeight,
        positionError,
        surfaceError,
        orientationError,
        position: pin.worldPos.clone(),
      };
    });

    let maxPenetration = 0;
    const collisions = [];
    if (avoidSelfCollision && pairs.length > 0) {
      updateWorldCapsules(capsules);
      for (let p = 0; p < pairs.length; p++) {
        const capA = capsules[pairs[p][0]];
        const capB = capsules[pairs[p][1]];
        const minSep = capA.worldRadius + capB.worldRadius;
        const d2 = segmentSegmentClosest(capA.worldA, capA.worldB, capB.worldA, capB.worldB, _pA, _pB);
        if (d2 < minSep * minSep) {
          const pen = minSep - Math.sqrt(d2);
          if (pen > maxPenetration) maxPenetration = pen;
          collisions.push({ a: capA.boneName, b: capB.boneName, penetration: pen });
        }
      }
    }

    return {
      t,
      u,
      pull,
      velocity: minJerkDerivative(u) / activeDuration,
      acceleration: minJerkSecondDerivative(u) / (activeDuration * activeDuration),
      pins: pinReport,
      collisions,
      maxPinError,
      maxPenetration,
      iterations: usedIterations,
    };
  }

  const api = {
    get duration() { return activeDuration; },
    capture: () => captureSnapshot(human),
    plan: setPlan,
    sample,
    evaluate: sample,
  };

  if (options.from && options.to) {
    setPlan(options.from, options.to, { pins: options.pins });
  }
  return api;
}
