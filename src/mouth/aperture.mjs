// Standardized SFW mouth, jaw and lip aperture frame for everyday eating,
// drinking (straw, cup, spoon), speech, wind-instrument embouchure (flute,
// trumpet), and dental/medical exams.
//
// Reads and drives standard expression morphs and mouth/jaw posture cleanly on
// adults and clothed minors alike without touching adult-only skin layers.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { nearLips } from '../shared/lip-edge.mjs';
import { chartAt, HALVES } from './chart.mjs';
import { SEAL } from './lips.mjs';

const { abs, clamp: _unused, max, min, PI, sqrt } = Math;
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const clamp01 = x => clamp(x, 0, 1);

const MAX_JAW_RAD = 0.48; // ~27.5 degrees natural wide opening (avoids chin collapse)
const MAX_OPENING_M = 0.036; // ~36 mm natural inter-lip clearance at full jaw opening
const SIDE_LIMIT_MM = 6;

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Expected finite ${name}`);
  }
  return value;
}

/** Everyday SFW mouth/lip/cheek presets for common activities. */
export const APERTURE_PRESETS = Object.freeze({
  rest: Object.freeze({
    radius: 0,
    seal: 1,
    rounding: 0,
    cheekDistension: 0,
    jawAngle: 0,
  }),
  sip_straw: Object.freeze({
    radius: 0.0032,
    seal: 0.78,
    rounding: 0.95,
    cheekDistension: -0.22,
    tongue: { back: 0.35 },
  }),
  sip_cup: Object.freeze({
    radius: 0.0055,
    seal: 0.35,
    rounding: 0.3,
    cheekDistension: 0,
    tongue: { low: 0.25 },
  }),
  spoon: Object.freeze({
    radius: 0.010,
    seal: 0.1,
    rounding: 0.25,
    cheekDistension: 0,
    tongue: { low: 0.5 },
  }),
  bite: Object.freeze({
    radius: 0.014,
    seal: 0,
    rounding: 0.1,
    cheekDistension: 0,
    tongue: { low: 0.6 },
  }),
  speech_open: Object.freeze({
    radius: 0.011,
    seal: 0,
    rounding: 0.15,
    cheekDistension: 0,
    tongue: { low: 0.7 },
  }),
  speech_round: Object.freeze({
    radius: 0.0055,
    seal: 0,
    rounding: 0.88,
    cheekDistension: 0,
    tongue: { back: 0.75 },
  }),
  flute: Object.freeze({
    radius: 0.0034,
    seal: 0.62,
    rounding: 0.42,
    spread: 0.28,
    cheekDistension: 0.06,
    tongue: { palatal: 0.3 },
  }),
  trumpet: Object.freeze({
    radius: 0.0026,
    seal: 0.85,
    rounding: 0.65,
    press: 0.45,
    cheekDistension: 0.22,
    tongue: { alveolar: 0.2 },
  }),
  dental_exam: Object.freeze({
    radius: 0.0155,
    seal: 0,
    rounding: 0.08,
    spread: 0.16,
    cheekDistension: 0,
    tongue: { low: 0.75 },
  }),
});

function skinMeshOf(figure) {
  const lod0 = figure.lod?.[0] ?? [];
  return lod0.find(m => m.material?.name === contract.asset.materials.skin) ?? null;
}

function readMorph(figure, name) {
  const skin = skinMeshOf(figure);
  if (!skin?.morphTargetDictionary || !skin.morphTargetInfluences) return 0;
  const idx = skin.morphTargetDictionary[name];
  return idx !== undefined ? (skin.morphTargetInfluences[idx] ?? 0) : 0;
}

function buildBasisFrame(origin, left, up, outward) {
  const z = outward.clone().normalize();
  const x = left.clone().addScaledVector(z, -left.dot(z));
  if (x.lengthSq() < 1e-10) x.set(1, 0, 0);
  else x.normalize();
  const y = new Vector3().crossVectors(z, x).normalize();
  const matrix = new Matrix4().makeBasis(x, y, z).setPosition(origin);
  const quaternion = new Quaternion().setFromRotationMatrix(matrix).normalize();
  return {
    origin: origin.clone(),
    left: x,
    up: y,
    outward: z,
    entry: z.clone().negate(),
    quaternion,
    matrix,
  };
}

function mouthBindOriginInHead(figure) {
  const { bones, meta, skeleton } = figure;
  const head = bones?.head;
  if (!head) throw new TypeError('Expected a figure with a head bone');
  const headIdx = skeleton?.bones?.indexOf(head) ?? -1;
  const headBindInv = headIdx >= 0 ? skeleton.boneInverses[headIdx].clone() : new Matrix4();
  const info = meta?.mouth;
  if (info?.origin?.position) {
    const p = new Vector3().fromArray(info.origin.position);
    const skin = skinMeshOf(figure);
    if (skin?.morphTargetDictionary && info.origin.offsets) {
      for (const [name, offset] of Object.entries(info.origin.offsets)) {
        const w = skin.morphTargetInfluences[skin.morphTargetDictionary[name]] ?? 0;
        if (w) p.addScaledVector(new Vector3().fromArray(offset), w);
      }
    }
    const localOrigin = p.applyMatrix4(headBindInv);
    const tilt = info.tilt ?? 0;
    // Bind axes: +X figure-left, +Y up, +Z outward (forward), tilted by info.tilt.
    const c = Math.cos(tilt), s = Math.sin(tilt);
    const rotBind = new Matrix4().makeBasis(
      new Vector3(1, 0, 0),
      new Vector3(0, c, s),
      new Vector3(0, -s, c),
    );
    const headRotInv = new Matrix4().extractRotation(headBindInv);
    const localRot = headRotInv.multiply(rotBind);
    return {
      origin: localOrigin,
      left: new Vector3(1, 0, 0).applyMatrix4(localRot).normalize(),
      up: new Vector3(0, 1, 0).applyMatrix4(localRot).normalize(),
      outward: new Vector3(0, 0, 1).applyMatrix4(localRot).normalize(),
      scale: info.scale ?? 0.001,
    };
  }
  // Fallback for synthetic figures without meta.mouth.
  const jaw = bones.jaw;
  const jawPos = jaw ? jaw.position.clone() : new Vector3(0, 0.02, 0.08);
  const localOrigin = jawPos.clone().add(new Vector3(0, -0.015, 0.055));
  return {
    origin: localOrigin,
    left: new Vector3(1, 0, 0),
    up: new Vector3(0, 1, 0),
    outward: new Vector3(0, 0, 1),
    scale: 0.001,
  };
}

function measureLipSeam(figure, headFrameWorld) {
  const skin = skinMeshOf(figure);
  const uv1 = skin?.geometry?.attributes?.uv1;
  if (!skin || !uv1) return null;

  const ids = nearLips(skin, 4.5);
  if (ids.length < 8) return null;

  const toFrame = headFrameWorld.matrix.clone().invert();
  const scale = headFrameWorld.matrix.getMaxScaleOnAxis() || 1;
  const p = new Vector3();

  let upperY = 0, upperZ = 0, upperN = 0;
  let lowerY = 0, lowerZ = 0, lowerN = 0;
  let minX = Infinity, maxX = -Infinity;
  const leftCorner = new Vector3(), rightCorner = new Vector3();

  for (let k = 0; k < ids.length; k++) {
    const i = ids[k];
    const c = chartAt(uv1, i);
    if (!c || abs(c[0]) > 3.5) continue;
    skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).applyMatrix4(toFrame);
    // p is in mouth-aperture frame units (metres if scale === 1).
    const px = p.x * scale, py = p.y * scale, pz = p.z * scale;
    if (px > maxX) { maxX = px; leftCorner.set(px, py, pz); }
    if (px < minX) { minX = px; rightCorner.set(px, py, pz); }
    if (abs(c[1]) < 0.35) {
      if (c[2] >= 0) { upperY += py; upperZ += pz; upperN++; }
      else { lowerY += py; lowerZ += pz; lowerN++; }
    }
  }

  if (!upperN || !lowerN || !(maxX > minX)) return null;
  const uY = upperY / upperN, uZ = upperZ / upperN;
  const lY = lowerY / lowerN, lZ = lowerZ / lowerN;
  const midX = 0.5 * (maxX + minX);
  const midY = 0.5 * (uY + lY);
  const midZ = 0.5 * (uZ + lZ);

  const worldPt = (x, y, z) => new Vector3(x / scale, y / scale, z / scale).applyMatrix4(headFrameWorld.matrix);
  return {
    centerWorld: worldPt(midX, midY, midZ),
    upperWorld: worldPt(midX, uY, uZ),
    lowerWorld: worldPt(midX, lY, lZ),
    leftCornerWorld: worldPt(leftCorner.x, leftCorner.y, leftCorner.z),
    rightCornerWorld: worldPt(rightCorner.x, rightCorner.y, rightCorner.z),
    verticalGap: max(0, uY - lY),
    width: max(0, maxX - minX),
  };
}

/**
 * Measure the standardized mouth, jaw, and lip aperture frame on a posed figure
 * in both world and head-local coordinates (metres, +Y up, +Z outward, entry = -outward).
 * Works cleanly on adults and clothed minors without modifying any skin layers.
 */
export function measureMouthAperture(figure) {
  if (!figure?.bones?.head || !figure?.root) {
    throw new TypeError('Expected an assembled figure with root and head bone');
  }
  figure.root.updateMatrixWorld(true);
  const { head, jaw } = figure.bones;
  const headMat = head.matrixWorld;
  const headInv = headMat.clone().invert();
  const baseLocal = mouthBindOriginInHead(figure);

  // Build world frame from head bone transform.
  const worldOrigin = baseLocal.origin.clone().applyMatrix4(headMat);
  const worldLeft = baseLocal.left.clone().transformDirection(headMat).normalize();
  const worldUp = baseLocal.up.clone().transformDirection(headMat).normalize();
  const worldOutward = baseLocal.outward.clone().transformDirection(headMat).normalize();
  const initialWorld = buildBasisFrame(worldOrigin, worldLeft, worldUp, worldOutward);

  // Refine lip-center and aperture geometry from live posed skin vertices when available.
  const seam = measureLipSeam(figure, initialWorld);
  const originWorld = seam ? seam.centerWorld : worldOrigin;
  const frame = buildBasisFrame(originWorld, worldLeft, worldUp, worldOutward);

  const localOrigin = frame.origin.clone().applyMatrix4(headInv);
  const localLeft = frame.left.clone().transformDirection(headInv).normalize();
  const localUp = frame.up.clone().transformDirection(headInv).normalize();
  const localOutward = frame.outward.clone().transformDirection(headInv).normalize();
  const localFrame = buildBasisFrame(localOrigin, localLeft, localUp, localOutward);

  // Jaw angle in radians: prefer runtime mouth driver state, fall back to morphs / jaw bone.
  const jawOpenMorph = readMorph(figure, 'jaw_open');
  const jawDropMorph = readMorph(figure, 'expr_jaw_drop');
  const sealMorph = readMorph(figure, SEAL);
  const puckerMorph = readMorph(figure, 'expr_lip_pucker');
  const funnelMorph = readMorph(figure, 'expr_lip_funnel');
  const stretchMorph = readMorph(figure, 'expr_lip_stretch');
  const puffLeft = readMorph(figure, 'expr_cheek_puff_l');
  const puffRight = readMorph(figure, 'expr_cheek_puff_r');
  const suck = readMorph(figure, 'expr_cheek_suck');

  const jawAngle = Number.isFinite(figure.mouth?.jaw)
    ? abs(figure.mouth.jaw)
    : clamp((jawOpenMorph * 0.42 + jawDropMorph * 0.32), 0, MAX_JAW_RAD);

  const seal = Number.isFinite(figure.mouth?.seal) ? clamp01(figure.mouth.seal) : clamp01(sealMorph);

  // Clear aperture height & width in metres.
  const runtimeOpenM = Number.isFinite(figure.mouth?.opening)
    ? max(0, figure.mouth.opening * baseLocal.scale * (headMat.getMaxScaleOnAxis() || 1))
    : null;
  const morphEstimateH = max(0, (jawOpenMorph * 0.036 + jawDropMorph * 0.026 + readMorph(figure, 'expr_lip_part') * 0.008) * (1 - 0.92 * seal));
  const height = runtimeOpenM !== null
    ? runtimeOpenM
    : seam
      ? max(seam.verticalGap, morphEstimateH * 0.5)
      : morphEstimateH;

  const baseWidth = seam ? seam.width : 0.048 * (headMat.getMaxScaleOnAxis() || 1);
  // Pucker/funnel narrows the effective clear oral opening horizontally.
  const roundingFactor = clamp01(0.65 * puckerMorph + 0.4 * funnelMorph - 0.25 * stretchMorph);
  const width = height <= 1e-4
    ? 0
    : max(height * 0.65, baseWidth * (1 - 0.58 * roundingFactor));

  const area = 0.25 * PI * height * width;
  const radius = 0.5 * min(height, width);
  const equivalentRadius = sqrt(area / PI);

  const halfH = 0.5 * height;
  const halfW = 0.5 * (seam ? seam.width : baseWidth);
  const upperLip = seam ? seam.upperWorld : frame.origin.clone().addScaledVector(frame.up, halfH);
  const lowerLip = seam ? seam.lowerWorld : frame.origin.clone().addScaledVector(frame.up, -halfH);
  const leftCorner = seam ? seam.leftCornerWorld : frame.origin.clone().addScaledVector(frame.left, halfW);
  const rightCorner = seam ? seam.rightCornerWorld : frame.origin.clone().addScaledVector(frame.left, -halfW);

  const stage = figure.meta?.stage ?? 'adult';
  return {
    frame,
    localFrame,
    opening: {
      height,
      width,
      radius,
      equivalentRadius,
      area,
      jawAngle,
      upperLip,
      lowerLip,
      leftCorner,
      rightCorner,
    },
    seal,
    cheek: {
      puffLeft,
      puffRight,
      suck,
      distension: 0.5 * (puffLeft + puffRight) - suck,
    },
    jawBone: jaw ?? null,
    stage,
    minorSafe: true,
  };
}

/**
 * Pure pose-entry builder for everyday SFW mouth, lip, jaw, and cheek aperture control.
 * Returns `{ morphs, mouth, tongue }` ready for `figure.setPose(...)`.
 */
export function aperturePose(request = {}) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new TypeError('Expected an aperture request object');
  }
  const preset = request.preset !== undefined ? APERTURE_PRESETS[request.preset] : null;
  if (request.preset !== undefined && !preset) {
    throw new RangeError(`Unknown aperture preset "${request.preset}". Expected ${Object.keys(APERTURE_PRESETS).join(', ')}`);
  }
  const cfg = { ...preset, ...request };

  const seal = clamp01(finite(cfg.seal ?? 0, 'seal'));
  const rounding = clamp01(finite(cfg.rounding ?? 0, 'rounding'));
  const spread = clamp01(finite(cfg.spread ?? 0, 'spread'));
  const press = clamp01(finite(cfg.press ?? 0, 'press'));
  const side = finite(cfg.side ?? 0, 'side');
  const swallow = finite(cfg.swallow ?? 0, 'swallow');
  if (abs(side) > SIDE_LIMIT_MM) throw new RangeError(`Expected side in [-${SIDE_LIMIT_MM}, ${SIDE_LIMIT_MM}] mm`);
  if (swallow < 0 || swallow > 1) throw new RangeError('Expected swallow in [0, 1]');

  // Determine desired vertical opening in metres (from height, radius, or jawAngle).
  let targetHeight = 0;
  if (cfg.height !== undefined) {
    targetHeight = clamp(finite(cfg.height, 'height'), 0, MAX_OPENING_M);
  } else if (cfg.radius !== undefined) {
    const r = finite(cfg.radius, 'radius');
    if (r < 0) throw new RangeError('Expected nonnegative radius');
    targetHeight = clamp(2 * r, 0, MAX_OPENING_M);
  } else if (cfg.jawAngle !== undefined) {
    const a = clamp(finite(cfg.jawAngle, 'jawAngle'), 0, MAX_JAW_RAD);
    targetHeight = (a / MAX_JAW_RAD) * MAX_OPENING_M;
  }

  // Map target vertical clearance cleanly onto jaw_open without double-stacking
  // expr_jaw_drop or pulling the lower lip off the chin on wide openings.
  const openFrac = clamp01(targetHeight / MAX_OPENING_M);
  const jawOpen = clamp01(openFrac * 0.92 + (targetHeight > 0.001 ? 0.04 * seal : 0));
  const jawDrop = clamp01(max(0, openFrac - 0.75) * 0.35);
  const lipPart = targetHeight > 0.001 ? clamp01(openFrac * 0.9 * (1 - 0.85 * seal)) : 0;
  const lowerDepress = clamp01(max(0, openFrac - 0.65) * 0.22 * (1 - rounding));

  const morphs = {
    jaw_open: jawOpen,
    expr_jaw_drop: jawDrop,
    expr_lip_part: lipPart,
    [SEAL]: targetHeight <= 1e-4 ? seal : seal * 0.52,
    expr_lip_pucker: clamp01(rounding * (1 - 0.35 * openFrac)),
    expr_lip_funnel: clamp01(rounding * (0.28 + 0.52 * openFrac)),
    expr_lip_stretch: spread,
    expr_lip_press: targetHeight <= 0.006 ? press : press * 0.3,
    expr_lower_lip_depress: lowerDepress,
  };

  // Cheek distension hook: positive = puff (air/bolus), negative = suck (straw).
  const cd = cfg.cheekDistension ?? 0;
  if (typeof cd === 'number') {
    const d = clamp(finite(cd, 'cheekDistension'), -1, 1);
    morphs.expr_cheek_puff_l = d > 0 ? d : 0;
    morphs.expr_cheek_puff_r = d > 0 ? d : 0;
    morphs.expr_cheek_suck = d < 0 ? -d : 0;
  } else if (cd && typeof cd === 'object') {
    const left = clamp(finite(cd.left ?? 0, 'cheekDistension.left'), -1, 1);
    const right = clamp(finite(cd.right ?? 0, 'cheekDistension.right'), -1, 1);
    morphs.expr_cheek_puff_l = left > 0 ? left : 0;
    morphs.expr_cheek_puff_r = right > 0 ? right : 0;
    morphs.expr_cheek_suck = max(left < 0 ? -left : 0, right < 0 ? -right : 0);
  } else {
    throw new TypeError('Expected cheekDistension as a number or { left, right }');
  }

  const out = { morphs };
  if (side !== 0 || swallow !== 0) out.mouth = { side, swallow };
  if (cfg.tongue && typeof cfg.tongue === 'object') out.tongue = { ...cfg.tongue };
  return out;
}

function filterKnownMorphs(figure, morphs) {
  const allowed = figure.meta?.targets?.expression;
  if (!allowed) return morphs;
  const known = new Set([...allowed, ...HALVES]);
  const filtered = {};
  for (const [k, v] of Object.entries(morphs)) {
    if (known.has(k)) filtered[k] = v;
  }
  return filtered;
}

/**
 * Drive a posed figure's mouth/jaw/lip aperture to match `request` (preset, radius/height,
 * jawAngle, seal, rounding, cheekDistension) and return the measured aperture frame.
 * Runs a fast closed-loop refinement pass on real figures when `radius` or `height` is given.
 */
export function driveMouthAperture(figure, request = {}, options = {}) {
  if (!figure?.setPose) throw new TypeError('Expected an assembled figure with setPose()');
  const basePose = options.pose ?? {};
  const entry = aperturePose(request);
  const preset = request.preset !== undefined ? APERTURE_PRESETS[request.preset] : null;
  const targetHeight = request.height !== undefined
    ? clamp(finite(request.height, 'height'), 0, MAX_OPENING_M)
    : request.radius !== undefined
      ? clamp(2 * finite(request.radius, 'radius'), 0, MAX_OPENING_M)
      : preset?.radius !== undefined
        ? clamp(2 * preset.radius, 0, MAX_OPENING_M)
        : null;

  const applyWithMorphs = morphs => {
    const safeMorphs = filterKnownMorphs(figure, { ...(basePose.morphs ?? {}), ...morphs });
    const poseEntry = {
      ...basePose,
      morphs: safeMorphs,
      ...(entry.mouth || basePose.mouth ? { mouth: { ...(basePose.mouth ?? {}), ...(entry.mouth ?? {}) } } : {}),
      ...(entry.tongue || basePose.tongue ? { tongue: { ...(basePose.tongue ?? {}), ...(entry.tongue ?? {}) } } : {}),
    };
    figure.setPose(poseEntry);
  };

  applyWithMorphs(entry.morphs);
  let measured = measureMouthAperture(figure);

  // Closed-loop height calibration when a positive target aperture is requested
  // and the figure has the live mouth contact driver.
  if (targetHeight !== null && targetHeight > 1e-4 && figure.mouth && (options.calibrate ?? true)) {
    let gain = 1;
    for (let iter = 0; iter < 3; iter++) {
      const err = targetHeight - measured.opening.height;
      if (abs(err) <= 0.0012) break;
      const delta = err / MAX_OPENING_M;
      gain = clamp(gain + delta * 1.15, 0.2, 1.45);
      const tuned = {
        ...entry.morphs,
        jaw_open: clamp01(min(0.95, entry.morphs.jaw_open * gain + max(0, delta * 0.35))),
        expr_jaw_drop: clamp01(min(0.2, entry.morphs.expr_jaw_drop * gain)),
        [SEAL]: targetHeight > 0.002 ? clamp01(entry.morphs[SEAL] * (err > 0 ? 0.72 : 1.05)) : entry.morphs[SEAL],
      };
      applyWithMorphs(tuned);
      measured = measureMouthAperture(figure);
    }
  }

  return measured;
}

/**
 * Convenience stateful controller for measuring, driving, and exposing the mouth
 * aperture as a docking-compatible site frame.
 */
export function createMouthAperture(figure, options = {}) {
  if (!figure?.bones?.head) throw new TypeError('Expected an assembled figure');
  return {
    measure: () => measureMouthAperture(figure),
    pose: request => aperturePose(request),
    drive: (request, driveOpts) => driveMouthAperture(figure, request, { ...options, ...driveOpts }),
    siteFrame: () => {
      const m = measureMouthAperture(figure);
      return {
        position: m.frame.origin.clone(),
        quaternion: m.frame.quaternion.clone(),
        entry: m.frame.entry.clone(),
        outward: m.frame.outward.clone(),
        radius: m.opening.radius,
        height: m.opening.height,
        width: m.opening.width,
      };
    },
  };
}
