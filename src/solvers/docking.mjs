// Generic multi-body relative 6-DoF site-frame docking solver.
// Aligns named anatomical or prop site frames between two or more figures or
// between figures and everyday props/fixtures (cup, flute/violin, stethoscope,
// dance frame hold, forehead/shoulder lean) with hierarchical priority weights,
// softness/compliance, anatomical ROM respect, optional contact-distance offset,
// and capsule separation clearance.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { checkObjectOptions } from './object-options.mjs';
import {
  applyWorldAngularStep,
  createDLSWorkspace,
  createSkeletonModel,
  evalSiteWorld,
  finite,
  quatLogError,
  resolveAnatomicalSite,
  segmentSegmentClosest,
  toQuaternion,
  toVector3,
  updateJointWorldFrames,
  updateWorldCapsules,
} from './kinematics-math.mjs';

export const DOCKING_SITES = Object.freeze([
  'pelvis', 'waist', 'back', 'chest', 'neck', 'head',
  'forehead', 'chin', 'cheek_l', 'cheek_r', 'mouth', 'mouth_aperture',
  'shoulder_l', 'shoulder_r', 'elbow_l', 'elbow_r',
  'hand_l', 'hand_r', 'palm_l', 'palm_r', 'fingertip_l', 'fingertip_r',
  'knee_l', 'knee_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r', 'sole_l', 'sole_r',
]);

const _v0 = new Vector3();
const _v1 = new Vector3();
const _v2 = new Vector3();
const _pA = new Vector3();
const _pB = new Vector3();
const _q0 = new Quaternion();
const _q1 = new Quaternion();
const _m0 = new Matrix4();

const isFigure = obj => Boolean(obj && obj.skeleton && obj.bones && obj.root);
const isObject3D = obj => Boolean(obj && obj.isObject3D);

/** Compose a world site frame from position and quaternion into `{ position, quaternion, x, y, z, matrix }`. */
export function composeSiteFrame(position, quaternion = new Quaternion()) {
  const pos = toVector3(position, 'position');
  const quat = toQuaternion(quaternion, 'quaternion');
  const x = new Vector3(1, 0, 0).applyQuaternion(quat).normalize();
  const y = new Vector3(0, 1, 0).applyQuaternion(quat).normalize();
  const z = new Vector3(0, 0, 1).applyQuaternion(quat).normalize();
  const matrix = new Matrix4().compose(pos, quat, new Vector3(1, 1, 1));
  return { position: pos, quaternion: quat, x, y, z, matrix };
}

/**
 * Read a world-space 6-DoF site frame on a figure, Object3D prop, or plain transform.
 * Supports anatomical site names from DOCKING_SITES, any bone name, prop `userData.sites[name]`,
 * and optional local `{ offset, rotation }` overrides.
 */
export function readSiteFrame(body, site = null, extra = {}) {
  const extraOffset = extra.offset ? toVector3(extra.offset, 'offset') : null;
  const extraQuat = extra.rotation ? toQuaternion(extra.rotation, 'rotation') : null;

  if (isFigure(body)) {
    const model = createSkeletonModel(body);
    const resolved = resolveAnatomicalSite(model, site ?? 'pelvis');
    const pos = new Vector3(), quat = new Quaternion();
    evalSiteWorld(resolved, pos, quat, extraOffset, extraQuat);
    return composeSiteFrame(pos, quat);
  }
  if (isObject3D(body)) {
    body.updateMatrixWorld(true);
    const named = site && body.userData?.sites?.[site];
    const localPos = named?.position ? toVector3(named.position, 'site.position') : new Vector3();
    const localQuat = named?.quaternion ? toQuaternion(named.quaternion, 'site.quaternion') : new Quaternion();
    if (extraOffset) localPos.add(extraOffset.clone().applyQuaternion(localQuat));
    if (extraQuat) localQuat.multiply(extraQuat).normalize();
    const pos = localPos.applyMatrix4(body.matrixWorld);
    const quat = body.getWorldQuaternion(new Quaternion()).multiply(localQuat).normalize();
    return composeSiteFrame(pos, quat);
  }
  if (body && typeof body === 'object' && body.position) {
    const basePos = toVector3(body.position, 'body.position');
    const baseQuat = body.quaternion ? toQuaternion(body.quaternion, 'body.quaternion') : new Quaternion();
    if (extraOffset) basePos.add(extraOffset.clone().applyQuaternion(baseQuat));
    if (extraQuat) baseQuat.multiply(extraQuat).normalize();
    return composeSiteFrame(basePos, baseQuat);
  }
  throw new TypeError('Expected body as an assembled figure, Three.js Object3D, or { position, quaternion }');
}

/**
 * Measure the relative position, orientation, and offset distance error between
 * two world site frames `sourceFrame` and `targetFrame`.
 */
export function relativeSiteError(sourceFrame, targetFrame, options = {}) {
  const relRot = options.relativeRotation ? toQuaternion(options.relativeRotation, 'relativeRotation') : null;
  const desiredQuat = relRot ? targetFrame.quaternion.clone().multiply(relRot).normalize() : targetFrame.quaternion.clone();
  const desiredPos = targetFrame.position.clone();

  if (options.distanceOffset !== undefined) {
    if (typeof options.distanceOffset === 'number') {
      finite(options.distanceOffset, 'distanceOffset');
      const axis = options.offsetAxis ? toVector3(options.offsetAxis, 'offsetAxis').normalize() : new Vector3(0, 0, 1);
      desiredPos.addScaledVector(axis.applyQuaternion(targetFrame.quaternion), options.distanceOffset);
    } else {
      const localOff = toVector3(options.distanceOffset, 'distanceOffset');
      desiredPos.add(localOff.applyQuaternion(targetFrame.quaternion));
    }
  }

  const posDelta = desiredPos.clone().sub(sourceFrame.position);
  const rotErr = quatLogError(sourceFrame.quaternion, desiredQuat, new Vector3());
  return {
    desiredPosition: desiredPos,
    desiredQuaternion: desiredQuat,
    positionDelta: posDelta,
    positionError: posDelta.length(),
    orientationVector: rotErr,
    orientationError: rotErr.length(),
  };
}

function normalizeBodies(bodies) {
  if (!bodies || typeof bodies !== 'object') throw new TypeError('Expected bodies map or array');
  const entries = Array.isArray(bodies)
    ? bodies.map((entry, idx) => [String(idx), entry])
    : Object.entries(bodies);

  const map = new Map();
  for (const [id, raw] of entries) {
    if (isFigure(raw)) {
      map.set(id, { id, kind: 'figure', figure: raw, rootMode: 'fixed', mobility: 1, fixed: false });
    } else if (isObject3D(raw)) {
      map.set(id, { id, kind: 'object', object: raw, mobility: 0, fixed: true });
    } else if (raw && typeof raw === 'object' && (raw.figure || raw.object || raw.position)) {
      if (raw.figure && isFigure(raw.figure)) {
        const rootMode = raw.rootMode ?? 'fixed';
        if (!['fixed', 'grounded', 'free'].includes(rootMode)) {
          throw new RangeError(`Expected rootMode "fixed", "grounded", or "free" for body "${id}"`);
        }
        const mobility = finite(raw.mobility ?? (raw.fixed ? 0 : 1), `${id}.mobility`);
        if (mobility < 0) throw new RangeError(`Expected nonnegative mobility for body "${id}"`);
        map.set(id, { id, kind: 'figure', figure: raw.figure, rootMode, mobility, fixed: Boolean(raw.fixed || mobility === 0) });
      } else if (raw.object && isObject3D(raw.object)) {
        const mobility = finite(raw.mobility ?? (raw.fixed === false ? 1 : 0), `${id}.mobility`);
        if (mobility < 0) throw new RangeError(`Expected nonnegative mobility for body "${id}"`);
        map.set(id, { id, kind: 'object', object: raw.object, mobility, fixed: raw.fixed ?? (mobility === 0) });
      } else if (raw.position) {
        map.set(id, { id, kind: 'static', transform: composeSiteFrame(raw.position, raw.quaternion), mobility: 0, fixed: true });
      } else {
        throw new TypeError(`Invalid body descriptor for "${id}"`);
      }
    } else {
      throw new TypeError(`Invalid body "${id}"`);
    }
  }
  return map;
}

function resolveEndpoint(bodyMap, end, label) {
  if (!end || typeof end !== 'object') throw new TypeError(`Expected ${label} endpoint object`);
  const extraOffset = end.offset ? toVector3(end.offset, `${label}.offset`) : null;
  const extraQuat = end.rotation ? toQuaternion(end.rotation, `${label}.rotation`) : null;

  if (end.body === 'world' || (!end.body && end.position)) {
    const frame = composeSiteFrame(end.position, end.quaternion ?? new Quaternion());
    return { kind: 'world', bodyId: 'world', frame, extraOffset, extraQuat, worldPos: frame.position.clone(), worldQuat: frame.quaternion.clone() };
  }
  const body = bodyMap.get(String(end.body));
  if (!body) throw new RangeError(`Unknown body "${end.body}" in ${label}`);
  if (body.kind === 'figure') {
    const model = createSkeletonModel(body.figure);
    const site = resolveAnatomicalSite(model, end.site ?? 'pelvis');
    return { kind: 'figure', bodyId: body.id, body, model, site, extraOffset, extraQuat, worldPos: new Vector3(), worldQuat: new Quaternion() };
  }
  if (body.kind === 'object') {
    const named = end.site && body.object.userData?.sites?.[end.site];
    const localPos = named?.position ? toVector3(named.position, 'site.position') : new Vector3();
    const localQuat = named?.quaternion ? toQuaternion(named.quaternion, 'site.quaternion') : new Quaternion();
    if (extraOffset) localPos.add(extraOffset.clone().applyQuaternion(localQuat));
    if (extraQuat) localQuat.multiply(extraQuat).normalize();
    return { kind: 'object', bodyId: body.id, body, localPos, localQuat, worldPos: new Vector3(), worldQuat: new Quaternion() };
  }
  const frame = readSiteFrame(body.transform, end.site, { offset: extraOffset, rotation: extraQuat });
  return { kind: 'static', bodyId: body.id, body, frame, worldPos: frame.position.clone(), worldQuat: frame.quaternion.clone() };
}

function evalEndpoint(ep) {
  if (ep.kind === 'figure') {
    evalSiteWorld(ep.site, ep.worldPos, ep.worldQuat, ep.extraOffset, ep.extraQuat);
  } else if (ep.kind === 'object') {
    ep.body.object.updateMatrixWorld(true);
    ep.worldPos.copy(ep.localPos).applyMatrix4(ep.body.object.matrixWorld);
    ep.body.object.getWorldQuaternion(ep.worldQuat).multiply(ep.localQuat).normalize();
  } else {
    ep.worldPos.copy(ep.frame.position);
    ep.worldQuat.copy(ep.frame.quaternion);
  }
}

/**
 * Solve multi-body relative site-frame docking constraints in a single call.
 *
 * bodies: map `{ a: figureA, b: { figure: figureB, rootMode: 'grounded' }, cup: propMesh }`
 * constraints: array of
 *   {
 *     id?, source: { body, site, offset?, rotation? }, target: { body, site, offset?, rotation? } | { position, quaternion? },
 *     positionWeight?, orientationWeight?, weight?, priority?, compliance?,
 *     distanceOffset?, offsetAxis?, relativeRotation?, alignAxis?, movable?
 *   }
 * options:
 *   iterations (default 18), damping (default 0.08), limits (default true),
 *   nullspaceGain (default 0.2), separateBodies (default true), clearance (default 0.006)
 */
export function solveDocking(bodies, constraints, options = {}) {
  checkObjectOptions(options, [
    'iterations', 'damping', 'limits', 'nullspaceGain', 'separateBodies', 'clearance', 'tolerance',
  ]);
  if (!Array.isArray(constraints) || !constraints.length) {
    throw new TypeError('Expected constraints as a non-empty array');
  }
  const iterations = options.iterations ?? 20;
  if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError('Expected positive integer iterations');
  const baseDamping = finite(options.damping ?? 0.05, 'damping');
  if (!(baseDamping > 0)) throw new RangeError('Expected positive damping');
  const enforceLimits = options.limits !== false;
  const customLimits = typeof options.limits === 'object' && options.limits !== null ? options.limits : null;
  const nullspaceGain = finite(options.nullspaceGain ?? 0.18, 'nullspaceGain');
  const separateBodies = options.separateBodies ?? true;
  const clearance = finite(options.clearance ?? 0.006, 'clearance');
  const tolerance = finite(options.tolerance ?? 1e-3, 'tolerance');

  const bodyMap = normalizeBodies(bodies);

  // Build unified DOF table across all movable figures and movable objects.
  const figureActors = [];
  const actorByBodyId = new Map();
  let dofCursor = 0;

  for (const body of bodyMap.values()) {
    if (body.kind === 'figure') {
      const model = createSkeletonModel(body.figure);
      body.figure.root.updateMatrixWorld(true);
      const allowRoot = !body.fixed && body.rootMode !== 'fixed';
      const joints = body.fixed ? [] : (allowRoot ? model.joints : model.joints.filter(j => !j.isPelvis));
      const transOffset = allowRoot ? dofCursor : -1;
      if (allowRoot) dofCursor += 3;
      const rotStart = dofCursor;
      dofCursor += joints.length * 3;

      // Capture reference pose for nullspace regularization and grounded feet pins.
      const refPelvis = body.figure.bones.pelvis.getWorldPosition(new Vector3());
      const refQuats = joints.map(j => j.bone.quaternion.clone());
      const groundPins = [];
      if (!body.fixed && body.rootMode === 'grounded') {
        for (const siteName of ['foot_l', 'foot_r']) {
          if (!body.figure.bones[siteName]) continue;
          const site = resolveAnatomicalSite(model, siteName);
          const pos = new Vector3(), quat = new Quaternion();
          evalSiteWorld(site, pos, quat);
          groundPins.push({ site, targetPos: pos, targetQuat: quat, worldPos: new Vector3(), worldQuat: new Quaternion() });
        }
      }

      const actor = {
        kind: 'figure',
        body,
        model,
        allowRoot,
        transOffset,
        rotStart,
        joints,
        jointScale: joints.map(j => {
          // Keep pelvis, legs, and spine calmer than limbs so grounded figures reach with
          // arms/head instead of leaning their whole body over from the ankles.
          if (j.isPelvis) return body.rootMode === 'grounded' ? 0.06 : 0.7;
          if (j.name.startsWith('spine_')) return 0.10;
          if (j.name.startsWith('thigh_') || j.name.startsWith('calf_') || j.name.startsWith('foot_')) {
            return body.rootMode === 'grounded' ? 0.16 : 0.9;
          }
          return 1.0;
        }),
        rootTransScale: body.rootMode === 'grounded' ? 0.14 : 1.0,
        pivots: joints.map(() => new Vector3()),
        axes: Array.from({ length: joints.length * 3 }, () => new Vector3()),
        refPelvis,
        refQuats,
        groundPins,
      };
      figureActors.push(actor);
      actorByBodyId.set(body.id, actor);
    } else if (body.kind === 'object' && !body.fixed) {
      const actor = {
        kind: 'object',
        body,
        transOffset: dofCursor,
        rotStart: dofCursor + 3,
      };
      dofCursor += 6;
      actorByBodyId.set(body.id, actor);
    }
  }

  // Compile constraints.
  const compiled = constraints.map((raw, idx) => {
    if (!raw || typeof raw !== 'object') throw new TypeError('Expected each constraint to be an object');
    checkObjectOptions(raw, [
      'id', 'source', 'target', 'positionWeight', 'orientationWeight', 'weight',
      'priority', 'compliance', 'softness', 'distanceOffset', 'offsetAxis',
      'relativeRotation', 'alignAxis', 'movable',
    ]);
    const source = resolveEndpoint(bodyMap, raw.source, 'constraint.source');
    const target = resolveEndpoint(bodyMap, raw.target, 'constraint.target');
    const weight = finite(raw.weight ?? 1, 'constraint.weight');
    if (weight < 0 || weight > 1) throw new RangeError('Expected constraint.weight in [0, 1]');
    const positionWeight = finite(raw.positionWeight ?? 1, 'constraint.positionWeight');
    const orientationWeight = finite(raw.orientationWeight ?? 1, 'constraint.orientationWeight');
    if (positionWeight < 0 || orientationWeight < 0) throw new RangeError('Expected nonnegative positionWeight/orientationWeight');
    const priority = raw.priority ?? 0;
    if (!Number.isInteger(priority) || priority < 0) throw new RangeError('Expected constraint.priority as nonnegative integer');
    const compliance = finite(raw.compliance ?? raw.softness ?? 0, 'constraint.compliance');
    if (compliance < 0) throw new RangeError('Expected nonnegative compliance/softness');
    const relRot = raw.relativeRotation ? toQuaternion(raw.relativeRotation, 'relativeRotation') : null;
    const alignAxis = raw.alignAxis ? toVector3(raw.alignAxis, 'alignAxis').normalize() : null;
    const offsetAxis = raw.offsetAxis ? toVector3(raw.offsetAxis, 'offsetAxis').normalize() : new Vector3(0, 0, 1);
    let distanceOffsetVec = null;
    let distanceOffsetScalar = null;
    if (raw.distanceOffset !== undefined) {
      if (typeof raw.distanceOffset === 'number') {
        distanceOffsetScalar = finite(raw.distanceOffset, 'distanceOffset');
      } else {
        distanceOffsetVec = toVector3(raw.distanceOffset, 'distanceOffset');
      }
    }
    const movable = raw.movable ?? 'both';
    if (!['source', 'target', 'both'].includes(movable)) {
      throw new RangeError('Expected movable to be "source", "target", or "both"');
    }

    return {
      id: raw.id ?? `dock_${idx}`,
      source,
      target,
      weight,
      positionWeight,
      orientationWeight,
      priority,
      compliance,
      relRot,
      alignAxis,
      offsetAxis,
      distanceOffsetScalar,
      distanceOffsetVec,
      movable,
    };
  });

  if (dofCursor === 0) {
    // Nothing movable: just evaluate residuals.
    return buildReport(compiled, figureActors, bodyMap, 0, tolerance);
  }

  const maxRows = Math.max(48, compiled.length * 6 + figureActors.length * 16);
  const ws = createDLSWorkspace(dofCursor, maxRows);
  const maxPriority = compiled.reduce((m, c) => Math.max(m, c.priority), 0);
  const hasGroundPins = figureActors.some(a => a.groundPins.length > 0);

  function addEndpointPositionJacobian(rowIdx, ep, sign, scaleW) {
    const actor = actorByBodyId.get(ep.bodyId);
    if (!actor || actor.body.fixed) return;
    const wMob = scaleW * actor.body.mobility * sign;
    if (!wMob) return;
    const M = ws.M, J = ws.J;
    if (actor.kind === 'figure') {
      if (actor.allowRoot && ep.site.ancestors.has('pelvis')) {
        const wt = wMob * actor.rootTransScale;
        J[rowIdx * M + actor.transOffset] += wt;
        J[(rowIdx + 1) * M + actor.transOffset + 1] += wt;
        J[(rowIdx + 2) * M + actor.transOffset + 2] += wt;
      }
      const sx = ep.worldPos.x, sy = ep.worldPos.y, sz = ep.worldPos.z;
      for (let j = 0; j < actor.joints.length; j++) {
        const entry = actor.joints[j];
        if (!ep.site.ancestors.has(entry.name)) continue;
        const col = actor.rotStart + 3 * j;
        const piv = actor.pivots[j];
        const rx = sx - piv.x, ry = sy - piv.y, rz = sz - piv.z;
        const wj = wMob * actor.jointScale[j];
        for (let k = 0; k < 3; k++) {
          const ax = actor.axes[3 * j + k];
          J[rowIdx * M + col + k] += wj * (ax.y * rz - ax.z * ry);
          J[(rowIdx + 1) * M + col + k] += wj * (ax.z * rx - ax.x * rz);
          J[(rowIdx + 2) * M + col + k] += wj * (ax.x * ry - ax.y * rx);
        }
      }
    } else if (actor.kind === 'object') {
      J[rowIdx * M + actor.transOffset] += wMob;
      J[(rowIdx + 1) * M + actor.transOffset + 1] += wMob;
      J[(rowIdx + 2) * M + actor.transOffset + 2] += wMob;
      actor.body.object.getWorldPosition(_v2);
      const rx = ep.worldPos.x - _v2.x, ry = ep.worldPos.y - _v2.y, rz = ep.worldPos.z - _v2.z;
      const col = actor.rotStart;
      const r0 = rowIdx * M + col, r1 = (rowIdx + 1) * M + col, r2 = (rowIdx + 2) * M + col;
      J[r0 + 1] += wMob * rz;
      J[r0 + 2] -= wMob * ry;
      J[r1] -= wMob * rz;
      J[r1 + 2] += wMob * rx;
      J[r2] += wMob * ry;
      J[r2 + 1] -= wMob * rx;
    }
  }

  function addEndpointOrientationJacobian(rowIdx, ep, sign, scaleW) {
    const actor = actorByBodyId.get(ep.bodyId);
    if (!actor || actor.body.fixed) return;
    const wMob = scaleW * actor.body.mobility * sign;
    if (!wMob) return;
    const M = ws.M, J = ws.J;
    if (actor.kind === 'figure') {
      // Hand/foot orientation belongs to limb joints, not pelvis/spine lean.
      const isLimbEnd = /^(hand|palm|fingertip|foot|sole|ball)_/.test(ep.site.siteName);
      for (let j = 0; j < actor.joints.length; j++) {
        const entry = actor.joints[j];
        if (!ep.site.ancestors.has(entry.name)) continue;
        if (isLimbEnd && (entry.isPelvis || entry.name.startsWith('spine_'))) continue;
        const col = actor.rotStart + 3 * j;
        const wj = wMob * actor.jointScale[j];
        for (let k = 0; k < 3; k++) {
          const ax = actor.axes[3 * j + k];
          J[rowIdx * M + col + k] += wj * ax.x;
          J[(rowIdx + 1) * M + col + k] += wj * ax.y;
          J[(rowIdx + 2) * M + col + k] += wj * ax.z;
        }
      }
    } else if (actor.kind === 'object') {
      const col = actor.rotStart;
      J[rowIdx * M + col] += wMob;
      J[(rowIdx + 1) * M + col + 1] += wMob;
      J[(rowIdx + 2) * M + col + 2] += wMob;
    }
  }

  let usedIterations = 0;
  for (let iter = 0; iter < iterations; iter++) {
    usedIterations = iter + 1;
    ws.reset();

    for (const actor of figureActors) {
      updateJointWorldFrames(actor.joints, actor.pivots, actor.axes);
    }

    let maxErr = 0;

    // Grounded feet pins (position + flat-sole orientation) at highest priority
    // so grounded figures stay planted without tipping from the ankles.
    if (hasGroundPins) {
      let gRows = 0;
      const M = ws.M;
      for (const actor of figureActors) {
        for (const pin of actor.groundPins) {
          evalSiteWorld(pin.site, pin.worldPos, pin.worldQuat);
          const ep = { bodyId: actor.body.id, site: pin.site, worldPos: pin.worldPos };
          for (let a = 0; a < 3; a++) {
            const rM = (gRows + a) * M;
            for (let c = 0; c < M; c++) ws.J[rM + c] = 0;
          }
          addEndpointPositionJacobian(gRows, ep, 1, 1);
          ws.err[gRows] = pin.targetPos.x - pin.worldPos.x;
          ws.err[gRows + 1] = pin.targetPos.y - pin.worldPos.y;
          ws.err[gRows + 2] = pin.targetPos.z - pin.worldPos.z;
          gRows += 3;
          if (gRows + 3 <= ws.maxRows) {
            quatLogError(pin.worldQuat, pin.targetQuat, _v0);
            for (let a = 0; a < 3; a++) {
              const rM = (gRows + a) * M;
              for (let c = 0; c < M; c++) ws.J[rM + c] = 0;
            }
            addEndpointOrientationJacobian(gRows, ep, 1, 0.25);
            ws.err[gRows] = 0.25 * _v0.x;
            ws.err[gRows + 1] = 0.25 * _v0.y;
            ws.err[gRows + 2] = 0.25 * _v0.z;
            gRows += 3;
          }
        }
      }
      if (gRows > 0) ws.solveLevel(gRows, baseDamping * 0.7, true);
    }

    // Solve docking constraint priority tiers in order.
    for (let prio = 0; prio <= maxPriority; prio++) {
      let rows = 0;
      let maxCompliance = 0;
      const M = ws.M;

      for (let i = 0; i < compiled.length; i++) {
        const c = compiled[i];
        if (c.priority !== prio || !(c.weight > 1e-6)) continue;
        evalEndpoint(c.source);
        evalEndpoint(c.target);

        const desiredPos = _v0.copy(c.target.worldPos);
        if (c.distanceOffsetScalar !== null) {
          _v1.copy(c.offsetAxis).applyQuaternion(c.target.worldQuat);
          desiredPos.addScaledVector(_v1, c.distanceOffsetScalar);
        } else if (c.distanceOffsetVec !== null) {
          _v1.copy(c.distanceOffsetVec).applyQuaternion(c.target.worldQuat);
          desiredPos.add(_v1);
        }

        const desiredQuat = _q0.copy(c.target.worldQuat);
        if (c.relRot) desiredQuat.multiply(c.relRot).normalize();

        const moveSrc = c.movable === 'source' || c.movable === 'both';
        const moveTgt = c.movable === 'target' || c.movable === 'both';
        const complianceScale = 1 / (1 + c.compliance * 4);
        if (c.compliance > maxCompliance) maxCompliance = c.compliance;

        if (c.positionWeight > 0 && rows + 3 <= ws.maxRows) {
          const pw = c.weight * c.positionWeight * complianceScale;
          const ex = desiredPos.x - c.source.worldPos.x;
          const ey = desiredPos.y - c.source.worldPos.y;
          const ez = desiredPos.z - c.source.worldPos.z;
          const dist = Math.hypot(ex, ey, ez);
          if (dist * c.weight > maxErr) maxErr = dist * c.weight;
          for (let a = 0; a < 3; a++) {
            const rM = (rows + a) * M;
            for (let col = 0; col < M; col++) ws.J[rM + col] = 0;
          }
          if (moveSrc) addEndpointPositionJacobian(rows, c.source, 1, pw);
          if (moveTgt) addEndpointPositionJacobian(rows, c.target, -1, pw);
          ws.err[rows] = pw * ex;
          ws.err[rows + 1] = pw * ey;
          ws.err[rows + 2] = pw * ez;
          rows += 3;
        }

        if (c.orientationWeight > 0 && rows + 3 <= ws.maxRows) {
          // Characteristic lever-arm scale (~0.14 m/rad) balances radians against metres
          // so orientation errors do not overpower position when a joint nears its ROM limit.
          const ow = c.weight * c.orientationWeight * 0.14 * complianceScale;
          if (c.alignAxis) {
            // Axis-only alignment (2-DoF cone alignment without roll lock).
            _v1.copy(c.alignAxis).applyQuaternion(c.source.worldQuat).normalize();
            _v2.copy(c.alignAxis).applyQuaternion(desiredQuat).normalize();
            const dot = Math.max(-1, Math.min(1, _v1.dot(_v2)));
            const angle = Math.acos(dot);
            _v0.crossVectors(_v1, _v2);
            const clen = _v0.length();
            if (clen > 1e-8) _v0.multiplyScalar(angle / clen);
            else if (dot < 0) _v0.set(Math.PI, 0, 0);
            else _v0.set(0, 0, 0);
          } else {
            quatLogError(c.source.worldQuat, desiredQuat, _v0);
          }
          const ang = _v0.length();
          if (ang > 0.75) _v0.multiplyScalar(0.75 / ang);
          if (ang * 0.14 * c.weight > maxErr) maxErr = ang * 0.14 * c.weight;
          for (let a = 0; a < 3; a++) {
            const rM = (rows + a) * M;
            for (let col = 0; col < M; col++) ws.J[rM + col] = 0;
          }
          if (moveSrc) addEndpointOrientationJacobian(rows, c.source, 1, ow);
          if (moveTgt) addEndpointOrientationJacobian(rows, c.target, -1, ow);
          ws.err[rows] = ow * _v0.x;
          ws.err[rows + 1] = ow * _v0.y;
          ws.err[rows + 2] = ow * _v0.z;
          rows += 3;
        }
      }

      if (rows > 0) {
        ws.solveLevel(rows, baseDamping, true);
      }
    }

    // Multi-body trunk capsule separation guard (keeps two figures from penetrating).
    if (separateBodies && figureActors.length >= 2) {
      let sepRows = 0;
      const M = ws.M;
      for (const actor of figureActors) updateWorldCapsules(actor.model.capsules);
      for (let a = 0; a < figureActors.length; a++) {
        for (let b = a + 1; b < figureActors.length; b++) {
          const actA = figureActors[a], actB = figureActors[b];
          for (const capA of actA.model.capsules) {
            if (!['pelvis', 'waist', 'chest', 'head'].includes(capA.part)) continue;
            for (const capB of actB.model.capsules) {
              if (!['pelvis', 'waist', 'chest', 'head'].includes(capB.part) || sepRows >= ws.maxRows) continue;
              const minSep = capA.worldRadius + capB.worldRadius + clearance;
              const d2 = segmentSegmentClosest(capA.worldA, capA.worldB, capB.worldA, capB.worldB, _pA, _pB);
              if (d2 >= minSep * minSep) continue;
              const d = Math.sqrt(d2);
              const pen = minSep - d;
              if (d > 1e-8) _v0.subVectors(_pA, _pB).divideScalar(d);
              else _v0.set(0, 0, 1);
              const rM = sepRows * M;
              for (let col = 0; col < M; col++) ws.J[rM + col] = 0;
              // Push along normal using available DOFs of both trunks.
              for (const [act, cap, pPt, sgn] of [[actA, capA, _pA, 1], [actB, capB, _pB, -1]]) {
                if (act.body.fixed) continue;
                const wm = act.body.mobility * sgn;
                if (act.allowRoot && cap.ancestors.has('pelvis')) {
                  ws.J[rM + act.transOffset] += wm * _v0.x;
                  ws.J[rM + act.transOffset + 1] += wm * _v0.y;
                  ws.J[rM + act.transOffset + 2] += wm * _v0.z;
                }
                for (let j = 0; j < act.joints.length; j++) {
                  const entry = act.joints[j];
                  if (!cap.ancestors.has(entry.name)) continue;
                  const col = act.rotStart + 3 * j;
                  const piv = act.pivots[j];
                  const rx = pPt.x - piv.x, ry = pPt.y - piv.y, rz = pPt.z - piv.z;
                  const cx = ry * _v0.z - rz * _v0.y, cy = rz * _v0.x - rx * _v0.z, cz = rx * _v0.y - ry * _v0.x;
                  for (let k = 0; k < 3; k++) {
                    const ax = act.axes[3 * j + k];
                    ws.J[rM + col + k] += wm * (ax.x * cx + ax.y * cy + ax.z * cz);
                  }
                }
              }
              ws.err[sepRows] = pen * 0.8;
              sepRows++;
            }
          }
        }
      }
      if (sepRows > 0) ws.solveLevel(sepRows, baseDamping * 1.2, true);
    }

    // Nullspace regularization toward starting posture.
    if (nullspaceGain > 0 && maxErr > 1e-6) {
      ws.postureErr.fill(0);
      for (const actor of figureActors) {
        if (actor.body.fixed) continue;
        if (actor.allowRoot) {
          actor.body.figure.bones.pelvis.getWorldPosition(_v0);
          ws.postureErr[actor.transOffset] = actor.refPelvis.x - _v0.x;
          ws.postureErr[actor.transOffset + 1] = actor.refPelvis.y - _v0.y;
          ws.postureErr[actor.transOffset + 2] = actor.refPelvis.z - _v0.z;
        }
        for (let j = 0; j < actor.joints.length; j++) {
          const bone = actor.joints[j].bone;
          quatLogError(bone.quaternion, actor.refQuats[j], _v0);
          if (bone.parent) {
            bone.parent.getWorldQuaternion(_q1);
            _v0.applyQuaternion(_q1);
          }
          const col = actor.rotStart + 3 * j;
          const invScale = 1 / Math.max(0.05, actor.jointScale[j]);
          for (let k = 0; k < 3; k++) {
            const ax = actor.axes[3 * j + k];
            const len2 = ax.lengthSq();
            ws.postureErr[col + k] = len2 > 1e-10 ? (_v0.dot(ax) / len2) * invScale : 0;
          }
        }
      }
      ws.applyNullspacePosture(nullspaceGain);
    }

    if (maxErr < tolerance * 0.25) break;

    // Apply increments to all movable actors.
    const dq = ws.dq;
    for (const actor of actorByBodyId.values()) {
      if (actor.body.fixed) continue;
      const mob = actor.body.mobility;
      if (actor.kind === 'figure') {
        if (actor.allowRoot) {
          const pelvis = actor.body.figure.bones.pelvis;
          const wt = mob * actor.rootTransScale;
          let dx = dq[actor.transOffset] * wt, dy = dq[actor.transOffset + 1] * wt, dz = dq[actor.transOffset + 2] * wt;
          const len = Math.hypot(dx, dy, dz);
          if (len > 0.12) { const s = 0.12 / len; dx *= s; dy *= s; dz *= s; }
          if (len > 1e-12) {
            if (pelvis.parent) {
              _m0.copy(pelvis.parent.matrixWorld).invert();
              _v0.set(dx, dy, dz).transformDirection(_m0);
              pelvis.position.addScaledVector(_v0, len * (_m0.getMaxScaleOnAxis() || 1));
            } else {
              pelvis.position.x += dx; pelvis.position.y += dy; pelvis.position.z += dz;
            }
          }
        }
        for (let j = 0; j < actor.joints.length; j++) {
          const entry = actor.joints[j];
          const col = actor.rotStart + 3 * j;
          const wj = mob * actor.jointScale[j];
          let wx = 0, wy = 0, wz = 0;
          for (let k = 0; k < 3; k++) {
            const qk = dq[col + k] * wj;
            const ax = actor.axes[3 * j + k];
            wx += qk * ax.x;
            wy += qk * ax.y;
            wz += qk * ax.z;
          }
          applyWorldAngularStep(entry.bone, wx, wy, wz, 0.28);
          if (enforceLimits) actor.model.clampJoint(entry, customLimits);
        }
        actor.body.figure.root.updateMatrixWorld(true);
      } else if (actor.kind === 'object') {
        const obj = actor.body.object;
        let dx = dq[actor.transOffset] * mob, dy = dq[actor.transOffset + 1] * mob, dz = dq[actor.transOffset + 2] * mob;
        const len = Math.hypot(dx, dy, dz);
        if (len > 0.15) { const s = 0.15 / len; dx *= s; dy *= s; dz *= s; }
        if (len > 1e-12) {
          if (obj.parent) {
            _m0.copy(obj.parent.matrixWorld).invert();
            _v0.set(dx, dy, dz).transformDirection(_m0);
            obj.position.addScaledVector(_v0, len * (_m0.getMaxScaleOnAxis() || 1));
          } else {
            obj.position.x += dx; obj.position.y += dy; obj.position.z += dz;
          }
        }
        applyWorldAngularStep(obj, dq[actor.rotStart] * mob, dq[actor.rotStart + 1] * mob, dq[actor.rotStart + 2] * mob, 0.3);
        obj.updateMatrixWorld(true);
      }
    }
  }

  for (const actor of figureActors) actor.model.syncHelpers();

  return buildReport(compiled, figureActors, bodyMap, usedIterations, tolerance);
}

function buildReport(compiled, figureActors, bodyMap, iterations, tolerance) {
  let maxPositionError = 0;
  let maxOrientationError = 0;
  const results = compiled.map(c => {
    evalEndpoint(c.source);
    evalEndpoint(c.target);
    const srcFrame = composeSiteFrame(c.source.worldPos, c.source.worldQuat);
    const tgtFrame = composeSiteFrame(c.target.worldPos, c.target.worldQuat);
    const err = relativeSiteError(srcFrame, tgtFrame, {
      relativeRotation: c.relRot,
      distanceOffset: c.distanceOffsetScalar !== null ? c.distanceOffsetScalar : (c.distanceOffsetVec ?? undefined),
      offsetAxis: c.offsetAxis,
    });
    let orientationError = err.orientationError;
    if (c.alignAxis) {
      const a1 = c.alignAxis.clone().applyQuaternion(srcFrame.quaternion).normalize();
      const a2 = c.alignAxis.clone().applyQuaternion(err.desiredQuaternion).normalize();
      orientationError = Math.acos(Math.max(-1, Math.min(1, a1.dot(a2))));
    }
    if (c.weight > 0) {
      if (c.positionWeight > 0) maxPositionError = Math.max(maxPositionError, err.positionError);
      if (c.orientationWeight > 0) maxOrientationError = Math.max(maxOrientationError, orientationError);
    }
    return {
      id: c.id,
      positionError: err.positionError,
      orientationError,
      sourceFrame: srcFrame,
      targetFrame: tgtFrame,
    };
  });

  return {
    converged: maxPositionError <= tolerance && maxOrientationError <= Math.max(0.05, tolerance * 20),
    iterations,
    maxPositionError,
    maxOrientationError,
    constraints: results,
  };
}

/**
 * Create a reusable multi-body docking solver with persistent default options.
 */
export function createDockingSolver(defaultOptions = {}) {
  checkObjectOptions(defaultOptions, [
    'iterations', 'damping', 'limits', 'nullspaceGain', 'separateBodies', 'clearance', 'tolerance',
  ]);
  return {
    readSite: readSiteFrame,
    relativeError: relativeSiteError,
    solve(bodies, constraints, overrides = {}) {
      return solveDocking(bodies, constraints, { ...defaultOptions, ...overrides });
    },
  };
}
