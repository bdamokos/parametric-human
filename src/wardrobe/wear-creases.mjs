// Persistent worn-in memory creases for garments: elbow crooks, behind-knee
// honeycombs, hip-flex lap whiskers, and waistband/cuff gathers. Weighted by
// fabric crease retention so linen and cotton hold crisp memory while heavy
// knits stay soft. Strictly deterministic and outward-biased so skin never clips.
import { MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { armTest } from './patterns.mjs';
import { sleeveData } from './sleeve-pattern.mjs';

const { abs, atan2, cos, exp, hypot, max, min, PI, sin } = Math;
const { clamp, smoothstep } = MathUtils;

const bell = x => exp(-x * x);

// Material crease-memory profile: how strongly persistent wear creases set into
// each weave, how crisp their ridges are, and how much micro-shadowing they hold.
const profiles = {
  linen:    { memory: 1.00, crisp: .86, tone: 1.00 },
  poplin:   { memory: .94,  crisp: .78, tone: .85 },
  oxford:   { memory: .92,  crisp: .74, tone: .82 },
  cotton:   { memory: .86,  crisp: .70, tone: .78 },
  twill:    { memory: .76,  crisp: .68, tone: .78 },
  denim:    { memory: .72,  crisp: .72, tone: .86 },
  canvas:   { memory: .68,  crisp: .64, tone: .74 },
  leather:  { memory: .62,  crisp: .76, tone: .80 },
  crepe:    { memory: .58,  crisp: .56, tone: .65 },
  satin:    { memory: .56,  crisp: .54, tone: .62 },
  nylon:    { memory: .50,  crisp: .58, tone: .58 },
  hopsack:  { memory: .44,  crisp: .46, tone: .52 },
  wool:     { memory: .42,  crisp: .45, tone: .50 },
  pique:    { memory: .40,  crisp: .40, tone: .45 },
  tweed:    { memory: .38,  crisp: .42, tone: .46 },
  melton:   { memory: .30,  crisp: .34, tone: .38 },
  rib:      { memory: .28,  crisp: .30, tone: .34 },
  knit:     { memory: .26,  crisp: .28, tone: .32 },
  fleece:   { memory: .24,  crisp: .26, tone: .30 },
  cashmere: { memory: .22,  crisp: .24, tone: .28 },
};

export function creasingOf(weave) {
  return profiles[weave] ?? profiles.cotton;
}

export function readWear(options) {
  if (options.wear === undefined) return 0;
  const { wear } = options;
  if (typeof wear !== 'number' || !Number.isFinite(wear) || wear < 0 || wear > 1) {
    throw new RangeError('Expected wear from 0 to 1');
  }
  return wear;
}

// Deterministic hash from weave and slot so garments never mirror identically
// while staying 100% repeatable in any order.
function seedOf(weave = 'cotton', slot = 'top') {
  let h = 2166136261;
  for (const ch of `${weave}:${slot}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return (h % 997) / 997;
}

// One localized anisotropic Gaussian crease ridge and shallow return valley.
// Outward-biased (valley is 0.22 of ridge) so geometry never dents through skin.
function creasePair(u, v, span, width, slope, bow, amp) {
  const a = u / span;
  if (abs(a) > 2.2) return [0, 0];
  const q = (v - a * (slope + a * bow)) / width;
  if (abs(q) > 3.5) return [0, 0];
  const env = bell(a), ridge = bell(q), trough = bell((q - 1.12) / .84);
  return [amp * env * (ridge - .22 * trough), amp * env * (.38 * ridge - .82 * trough)];
}

// Crumple all over: short creases in three directions that fade in and out, as
// cloth keeps them after a day of sitting and leaning. It is a field in space,
// so it runs on across seams. Returns the lift (0 to about 1.3) and its shade.
const directions = [
  { k: [.32, .92, .24], length: .068, offset: .4, mask: [11, 19, 14] },
  { k: [-.55, .74, -.39], length: .083, offset: 2.1, mask: [-17, 12, 21] },
  { k: [.78, .28, -.56], length: .097, offset: 4.4, mask: [15, -21, 9] },
];
// Under a collar and its points the cloth lies flat, or it would come through.
const collarRoom = (p, neck) => smoothstep(p.distanceTo(neck), .12, .18);
// Half a ridge is 10 to 15 mm wide, as fine as the net of a bodice can carry.
const crest = x => bell(sin(x) / .48);
function crumple(x, y, z, phase) {
  const bend = .7 * sin(23 * x + 17 * y - 13 * z + 9 * phase) + .5 * sin(37 * y - 19 * x + 29 * z);
  let lift = 0, shade = 0;
  for (const { k, length, offset, mask } of directions) {
    const run = smoothstep(sin(mask[0] * x + mask[1] * y + mask[2] * z + offset + 11 * phase), -.15, .75);
    if (!run) continue;
    const at = PI / length * (k[0] * x + k[1] * y + k[2] * z) + bend + offset + 7 * phase;
    const ridge = run * crest(at);
    lift += ridge;
    shade += .55 * ridge - .6 * run * crest(at - .85);
  }
  return [lift, shade];
}

// Elbow crook memory folds: staggered oblique chevrons across the inner bend,
// asymmetric left vs. right, fading out cleanly over the bony point of the elbow.
function elbowCrease(left, t, q, phase, crisp) {
  // q = PI/2 is inner elbow crook (front of arm), -PI/2 is outer elbow tip.
  const inner = smoothstep(sin(q), -.25, .65);
  if (!inner) return [0, 0];
  const w = 1 - .25 * crisp;
  const arc = atan2(cos(q), sin(q)); // 0 at centre of inner crook
  const bands = left ? [
    [-.022, .82, .012 * w, .013, -.005, .95],
    [.004,  .90, .011 * w, -.016, .004, 1.05],
    [.030,  .78, .013 * w, .011,  .006, .82],
    [-.048, .66, .014 * w, -.009, -.004, .62],
    [.056,  .62, .014 * w, .014,  -.003, .55],
  ] : [
    [-.016, .86, .011 * w, -.015, .004, 1.02],
    [.012,  .84, .012 * w, .014, -.005, .96],
    [.038,  .72, .013 * w, -.012, .005, .74],
    [-.042, .68, .013 * w, .011,  .003, .66],
    [.062,  .58, .015 * w, -.008, -.004, .48],
  ];
  let lift = 0, shade = 0;
  for (const [centre, span, width, slope, bow, amp] of bands) {
    const shift = .005 * sin(phase * 6.28 + centre * 41);
    const [l, s] = creasePair(arc + (left ? .08 : -.11), t - centre - shift, span, width, slope, bow, amp);
    lift += l;
    shade += s;
  }
  return [inner * lift, inner * shade];
}

// Soft cuff gathers just above a long-sleeve wrist opening.
function cuffCrease(left, d, q, phase, crisp) {
  if (d < .014 || d > .115) return [0, 0];
  const fade = smoothstep(d, .014, .034) * (1 - smoothstep(d, .072, .115));
  if (!fade) return [0, 0];
  const w = 1 - .20 * crisp;
  const arc = atan2(sin(q + (left ? .4 : -.5)), cos(q + (left ? .4 : -.5)));
  const [l1, s1] = creasePair(arc, d - .040 - .004 * sin(phase * 5), 1.35, .011 * w, left ? .008 : -.009, .003, .72);
  const [l2, s2] = creasePair(arc - (left ? 1.1 : -1.2), d - .068, 1.15, .013 * w, left ? -.007 : .008, -.002, .56);
  return [fade * (l1 + l2), fade * (s1 + s2)];
}

// Waistband / lower-torso gathers and subtle lived-in drape asymmetry.
function torsoCrease(x, h, z, frontZ, width, tucked, phase, crisp) {
  if (h < .024 || h > .27) return [0, 0];
  const w = 1 - .22 * crisp;
  const nx = x / max(.12, width);
  const waistFade = smoothstep(h, .024, .054) * (1 - smoothstep(h, .12, .22));
  const midFade = smoothstep(h, .06, .11) * (1 - smoothstep(h, .19, .27));
  const frontMask = smoothstep(z - frontZ, -.06, .04);
  const backMask = smoothstep(frontZ - z, .02, .10);
  // Leave the placket centre and armhole flanks undisturbed.
  const placket = smoothstep(abs(x), .018, .044);
  const gatherBoost = tucked ? 1.25 : .92;
  let lift = 0, shade = 0;

  if (waistFade) {
    // Asymmetric lower-waist creases radiating from sides toward front/back.
    const [l1, s1] = creasePair(nx - .42, h - .052 - .006 * sin(phase * 4), .55, .015 * w, .018, -.006, .88 * gatherBoost);
    const [l2, s2] = creasePair(nx + .38, h - .068 + .005 * cos(phase * 5), .58, .016 * w, -.016, .005, .82 * gatherBoost);
    const [l3, s3] = creasePair(nx - .14, h - .094, .48, .017 * w, .012, .004, .64 * gatherBoost);
    lift += waistFade * (frontMask * placket * (l1 + l2 + l3) + backMask * .72 * (l1 + l2));
    shade += waistFade * (frontMask * placket * (s1 + s2 + s3) + backMask * .72 * (s1 + s2));
  }
  if (midFade) {
    // Gentle oblique torso-flex crease across lower ribs (lived-in drape).
    const [l4, s4] = creasePair(nx + .26, h - .148, .65, .020 * w, .015, -.005, .52);
    const [l5, s5] = creasePair(nx - .34, h - .168, .60, .020 * w, -.014, .004, .46);
    lift += midFade * frontMask * placket * (l4 + l5);
    shade += midFade * frontMask * placket * (s4 + s5);
  }
  return [lift, shade];
}

// Apply persistent wear creases to a tailored upper garment (bodice + sleeves).
// Runs after `tailor` so vertex colors exist, and before `bindGarment` / `fit()`.
export function wearUpper(ctx, geometry, { inset, belt, long, rolled, weave, tucked, slot }) {
  const wear = readWear(ctx.options);
  if (!wear) return;
  const { memory, crisp, tone } = creasingOf(weave);
  const strength = wear * memory;
  if (strength < 1e-4) return;

  const { position, normal, color } = geometry.attributes;
  const arm = armTest(ctx.figure, { geometry });
  const arms = long ? sleeveData(ctx.figure, ctx.spec) : [];
  const frames = arms.map(a => {
    const along = new Vector3(), across = new Vector3(), front = new Vector3();
    a.frame(1, along, across, front);
    return { ...a, along, across, front };
  });
  const phase = seedOf(weave, slot);
  const frontZ = ctx.shoulder.z, width = ctx.shoulder.x, { neck } = ctx;
  const p = new Vector3(), n = new Vector3(), rel = new Vector3();
  const maxLift = .0064 * strength, all = .72 * memory, shadeAmp = .27 * wear * tone;
  let moved = false;

  for (let i = 0; i < position.count; i++) {
    // Fade cleanly to zero at cut seams, collars, and hems.
    const edge = inset ? smoothstep(inset[i], .008, .028) : 1;
    if (!edge) continue;
    p.fromBufferAttribute(position, i);
    let lift = 0, shade = 0;

    if (arm(i) && frames.length) {
      const side = frames[p.x >= 0 ? 0 : 1];
      rel.subVectors(p, side.elbow);
      const t = rel.dot(side.axis);
      const x = rel.dot(side.across), z = rel.dot(side.front);
      const q = atan2(z, x);
      const left = side.sign > 0;
      // Elbow crook creases (skip if sleeve is rolled up near elbow).
      if (!rolled || side.cuff > .09) {
        const elbowMask = smoothstep(t, -.10, -.04) * (1 - smoothstep(t, .04, min(.11, side.cuff - .02)));
        if (elbowMask) {
          const [el, es] = elbowCrease(left, t, q, phase, crisp);
          lift += elbowMask * el;
          shade += elbowMask * es;
        }
      }
      // Cuff gathers when sleeves are worn down.
      if (!rolled) {
        const [cl, cs] = cuffCrease(left, side.cuff - t, q, phase, crisp);
        lift += cl;
        shade += cs;
      }
    } else {
      const [tl, ts] = torsoCrease(p.x, p.y - belt, p.z, frontZ, width, tucked, phase, crisp);
      lift += tl;
      shade += ts;
    }

    const [cl, cs] = crumple(p.x, p.y, p.z, phase);
    const free = all * collarRoom(p, neck);
    lift += free * cl;
    shade += free * cs;
    if (abs(lift) < 1e-5 && abs(shade) < 1e-5) continue;
    moved = true;
    const shift = clamp(edge * maxLift * lift, -.0005, .0085);
    n.fromBufferAttribute(normal, i);
    position.setXYZ(i, p.x + n.x * shift, p.y + n.y * shift, p.z + n.z * shift);
    if (color) {
      const mul = clamp(1 + edge * shadeAmp * shade, .76, 1.1);
      color.setXYZ(i, min(1, color.getX(i) * mul), min(1, color.getY(i) * mul), min(1, color.getZ(i) * mul));
    }
  }
  if (moved) {
    geometry.computeVertexNormals();
    position.needsUpdate = true;
    if (color) color.needsUpdate = true;
  }
}

// The part of a top below the waist carries the same crumple on, down to the
// hem. Returns how far a stitch comes out and the tone of its colour.
export function wearTail({ wear, spec, shoulder }, { x, y, z }, d, gap) {
  const { memory, tone } = creasingOf(spec.weave);
  const edge = smoothstep(d, .002, .016) * smoothstep(gap, .012, .034);
  if (!edge) return { lift: 0, light: 1 };
  const [lift, shade] = crumple(x, y, z, seedOf(spec.weave, spec.slot ?? 'top'));
  const front = smoothstep(z - shoulder.z, -.02, .05), placket = 1 - .7 * front * (1 - smoothstep(abs(x), .02, .05));
  return {
    lift: clamp(edge * placket * .0046 * wear * memory ** 2 * lift, 0, .0060),
    light: clamp(1 + edge * placket * .157 * wear * memory * tone * shade, .8, 1.1),
  };
}

// What is sewn on (placket, pocket, buttons, stitches) goes along with the cloth
// beneath it. The points of the cloth come first in both arrays.
function carry(fresh, rest, cloth) {
  const size = .014, cells = new Map(), at = v => Math.floor(v / size) + 512, key = (x, y, z) => x + 1024 * y + 1048576 * z;
  const home = i => [at(fresh[3 * i]), at(fresh[3 * i + 1]), at(fresh[3 * i + 2])];
  for (let i = 0; i < cloth; i++) {
    const k = key(...home(i));
    if (cells.has(k)) cells.get(k).push(i);
    else cells.set(k, [i]);
  }
  for (let i = cloth; i < rest.length / 3; i++) {
    const [x, y, z] = home(i), move = [0, 0, 0];
    let sum = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const j of cells.get(key(x + a, y + b, z + c)) ?? []) {
      const far = hypot(fresh[3 * j] - fresh[3 * i], fresh[3 * j + 1] - fresh[3 * i + 1], fresh[3 * j + 2] - fresh[3 * i + 2]), share = max(0, 1 - far / size) ** 2 / (far + .001);
      sum += share;
      for (let k = 0; k < 3; k++) move[k] += share * (rest[3 * j + k] - fresh[3 * j + k]);
    }
    if (sum) for (let k = 0; k < 3; k++) rest[3 * i + k] = fresh[3 * i + k] + move[k] / sum;
  }
}

// Apply persistent wear creases to a sewn garment (e.g. default oxford_shirt)
// directly on cloned `rest` positions, normals, and vertex colors before motion
// steps build, never mutating the shared base GLB arrays.
export function wearSewn(figure, garment, wear, weave, colors) {
  if (!wear) return;
  const { memory, crisp, tone } = creasingOf(weave);
  const strength = wear * memory;
  if (strength < 1e-4) return;

  const fresh = garment.rest;
  garment.rest = garment.rest.slice();
  garment.restNormal = garment.restNormal.slice();
  const { rest, restNormal, index, seam, inset, cloth, long } = garment;
  const belt = worldPoint(figure.bones.spine_01).y + .012;
  const shoulder = worldPoint(figure.bones.upperarm_l), neck = worldPoint(figure.bones.neck_01);
  const arms = long ? sleeveData(figure, { long: true, sleeve: .95 }) : [];
  const frames = arms.map(a => {
    const along = new Vector3(), across = new Vector3(), front = new Vector3();
    a.frame(1, along, across, front);
    return { ...a, along, across, front };
  });
  const phase = seedOf(weave, 'top');
  const p = new Vector3(), rel = new Vector3();
  const maxLift = .0064 * strength, all = .72 * memory, shadeAmp = .27 * wear * tone;
  const moved = new Uint8Array(cloth);

  for (let i = 0; i < cloth; i++) {
    // inset[3*i] = neck, inset[3*i+1] = cuff, inset[3*i+2] = hem
    const edge = smoothstep(min(inset[3 * i], inset[3 * i + 1], inset[3 * i + 2]), .010, .030);
    if (!edge) continue;
    p.set(rest[3 * i], rest[3 * i + 1], rest[3 * i + 2]);
    let lift = 0, shade = 0;

    if (seam[i] > 200 && frames.length) {
      const side = frames[p.x >= 0 ? 0 : 1];
      rel.subVectors(p, side.elbow);
      const t = rel.dot(side.axis);
      const x = rel.dot(side.across), z = rel.dot(side.front);
      const q = atan2(z, x), left = side.sign > 0;
      const elbowMask = smoothstep(t, -.10, -.04) * (1 - smoothstep(t, .04, .11));
      if (elbowMask) {
        const [el, es] = elbowCrease(left, t, q, phase, crisp);
        lift += elbowMask * el;
        shade += elbowMask * es;
      }
      const [cl, cs] = cuffCrease(left, side.cuff - t, q, phase, crisp);
      lift += cl;
      shade += cs;
    } else if (seam[i] < -150) {
      const [tl, ts] = torsoCrease(p.x, p.y - belt, p.z, shoulder.z, shoulder.x, false, phase, crisp);
      lift += tl;
      shade += ts;
    }

    const [cl, cs] = crumple(p.x, p.y, p.z, phase);
    const free = all * collarRoom(p, neck);
    lift += free * cl;
    shade += free * cs;
    if (abs(lift) < 1e-5 && abs(shade) < 1e-5) continue;
    moved[i] = 1;
    const shift = clamp(edge * maxLift * lift, -.0005, .0085);
    rest[3 * i] += restNormal[3 * i] * shift;
    rest[3 * i + 1] += restNormal[3 * i + 1] * shift;
    rest[3 * i + 2] += restNormal[3 * i + 2] * shift;
    const mul = clamp(1 + edge * shadeAmp * shade, .76, 1.1);
    colors[3 * i] = min(1, colors[3 * i] * mul);
    colors[3 * i + 1] = min(1, colors[3 * i + 1] * mul);
    colors[3 * i + 2] = min(1, colors[3 * i + 2] * mul);
  }

  carry(fresh, rest, cloth);

  // Recompute smooth vertex normals on moved cloth vertices so crease ridges catch light.
  const sums = new Float32Array(3 * cloth);
  for (let k = 0; k < index.length; k += 3) {
    const a = index[k], b = index[k + 1], c = index[k + 2];
    if (a >= cloth || b >= cloth || c >= cloth) continue;
    if (!moved[a] && !moved[b] && !moved[c]) continue;
    const ax = rest[3 * a], ay = rest[3 * a + 1], az = rest[3 * a + 2];
    const ux = rest[3 * b] - ax, uy = rest[3 * b + 1] - ay, uz = rest[3 * b + 2] - az;
    const vx = rest[3 * c] - ax, vy = rest[3 * c + 1] - ay, vz = rest[3 * c + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const id of [a, b, c]) if (moved[id]) {
      sums[3 * id] += nx; sums[3 * id + 1] += ny; sums[3 * id + 2] += nz;
    }
  }
  for (let i = 0; i < cloth; i++) {
    if (!moved[i]) continue;
    const l = hypot(sums[3 * i], sums[3 * i + 1], sums[3 * i + 2]);
    if (l > 1e-8) {
      restNormal[3 * i] = sums[3 * i] / l;
      restNormal[3 * i + 1] = sums[3 * i + 1] / l;
      restNormal[3 * i + 2] = sums[3 * i + 2] / l;
    }
  }
}

// Persistent trouser wear creases evaluated per vertex in `pants-cut.mjs`:
// behind-knee honeycombs, front hip-flex/lap whiskers, and waistband/cuff gathers.
// Returns `{ fullness, light }` deltas (outward-biased, never dents into legs).
export function wearTrouserPoint(spec, fit, wear, left, t, d, s, h, drop, x, z) {
  if (!wear) return null;
  const { memory, crisp, tone } = creasingOf(spec.weave);
  const strength = wear * memory;
  if (strength < 1e-4) return null;

  const w = 1 - .22 * crisp;
  const fork = fit.fork, cuff = spec.cuff;
  const waistFade = smoothstep(drop, .006, .036);
  const hemFade = smoothstep(h, cuff + .004, cuff + .026);
  if (!waistFade || !hemFade) return null;

  let lift = 0, shade = 0;

  // 1. Hip-flex / lap whiskers radiating outward from the front fork.
  const hipDist = d - fork;
  if (hipDist > -.09 && hipDist < .12) {
    const front = smoothstep(cos(t * PI / 2), -.15, .55);
    if (front) {
      const hipBands = left ? [
        [.05,  .56, -.032, -.026, -.010, .013 * w, .92],
        [.22,  .50, -.002, -.020, .006,  .014 * w, 1.00],
        [-.14, .46, .034,  -.028, .008,  .015 * w, .84],
        [.32,  .42, .064,  -.016, -.006, .016 * w, .66],
      ] : [
        [-.02, .58, -.024, .024,  .008,  .013 * w, .96],
        [.18,  .48, .008,  -.018, -.006, .014 * w, .90],
        [-.18, .44, .042,  .022,  -.008, .015 * w, .80],
        [.26,  .40, .072,  -.022, .005,  .016 * w, .62],
      ];
      for (const [tc, span, hc, slope, bow, width, amp] of hipBands) {
        let arc = t - tc;
        if (arc < -2) arc += 4;
        if (arc > 2) arc -= 4;
        const [l, sh] = creasePair(arc, hipDist - hc, span, width, slope, bow, amp);
        lift += front * l;
        shade += front * sh;
      }
    }
  }

  // 2. Behind-knee honeycombs (long trousers only, strictly in the popliteal hollow).
  if (!spec.shorts && abs(s) < .12) {
    const back = smoothstep(abs(t > 2 ? t - 4 : t), .65, 1.28);
    if (back) {
      const kneeBands = left ? [
        [1.82, .68, -.036, .018,  .005, .012 * w, 1.05],
        [2.08, .72, -.004, -.020, -.006, .011 * w, 1.12],
        [1.92, .62, .028,  .016,  -.005, .012 * w, .92],
        [2.18, .50, .058,  -.014, .004,  .014 * w, .68],
      ] : [
        [2.12, .70, -.028, -.020, -.005, .012 * w, 1.08],
        [1.88, .68, .006,  .019,  .006,  .011 * w, 1.04],
        [2.16, .58, .036,  -.016, .004,  .013 * w, .88],
        [1.76, .48, .062,  .015,  -.005, .014 * w, .64],
      ];
      for (const [tc, span, sc, slope, bow, width, amp] of kneeBands) {
        let arc = t - tc;
        if (arc < -2) arc += 4;
        if (arc > 2) arc -= 4;
        const [l, sh] = creasePair(arc, s - sc, span, width, slope, bow, amp);
        lift += back * l;
        shade += back * sh;
      }
    }
  }

  // 3. Waistband gathers (subtle horizontal puckers below the waistband seam).
  if (drop > .006 && drop < .068) {
    const bandFade = smoothstep(drop, .006, .020) * (1 - smoothstep(drop, .042, .068));
    const [wl, ws] = creasePair(sin(2.5 * t + (left ? .4 : -.6)), drop - .028, .85, .012 * w, .006, -.002, .48);
    lift += bandFade * wl;
    shade += bandFade * ws;
  }

  // 4. Lower-leg ankle-cuff memory gathers (long trousers only).
  const aboveCuff = h - cuff;
  if (!spec.shorts && aboveCuff > .012 && aboveCuff < .12) {
    const cuffFade = smoothstep(aboveCuff, .012, .032) * (1 - smoothstep(aboveCuff, .078, .12));
    const [al, as] = creasePair(t - (left ? .12 : -.18), aboveCuff - .048, .82, .015 * w, left ? .014 : -.015, -.004, .65);
    lift += cuffFade * al;
    shade += cuffFade * as;
  }

  // 5. Crumple, deepest where a seated leg folds.
  const seat = .55 + .45 * max(bell(hipDist / .17), spec.shorts ? 0 : bell(s / .15));
  const [cl, cs] = crumple(left ? x : -x, d, z, seedOf(spec.weave, 'bottom'));
  lift += .42 * memory * seat * cl;
  shade += .42 * memory * seat * cs;

  const mask = waistFade * hemFade;
  return {
    fullness: clamp(mask * .0064 * strength * lift, -.0004, .0085),
    light: clamp(1 + mask * .16 * wear * tone * shade, .78, 1.1),
  };
}

// Persistent lap/hip-flex and waistband wear creases on skirts and dress skirts.
export function wearSkirt(figure, geometry, fit, pattern, wear) {
  if (!wear) return;
  const { memory, crisp, tone } = creasingOf(pattern.weave);
  const strength = wear * memory;
  if (strength < 1e-4) return;

  const { position, normal, color } = geometry.attributes;
  const { belt, hip, rise, length, yoke } = fit;
  const phase = seedOf(pattern.weave, 'skirt');
  const w = 1 - .22 * crisp;
  const maxLift = .0064 * strength, all = .42 * memory, shadeAmp = .16 * wear * tone;
  const p = new Vector3(), n = new Vector3();
  let moved = false;

  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const d = belt - p.y;
    if (d < pattern.band + .008 || d > length - .03) continue;
    const a = atan2(p.x, p.z - hip.z);
    const front = smoothstep(cos(a), -.1, .55);
    const back = smoothstep(-cos(a), .1, .65);
    let lift = 0, shade = 0;

    // Lap / hip-flex creases across the front upper thigh.
    const lapFade = smoothstep(d, max(pattern.band + .01, yoke - .04), yoke + .03) * (1 - smoothstep(d, rise + .14, rise + .28));
    if (lapFade && front) {
      const lapDist = d - rise;
      const [l1, s1] = creasePair(a - .18, lapDist + .018 - .005 * sin(phase * 6), .72, .016 * w, .018, -.005, .95);
      const [l2, s2] = creasePair(a + .24, lapDist - .022 + .004 * cos(phase * 5), .68, .017 * w, -.016, .004, .88);
      const [l3, s3] = creasePair(a - .06, lapDist - .062, .62, .018 * w, .014, .004, .72);
      lift += lapFade * front * (l1 + l2 + l3);
      shade += lapFade * front * (s1 + s2 + s3);
    }

    // Subtle seat/back creases on the upper back.
    const seatFade = smoothstep(d, rise - .04, rise + .04) * (1 - smoothstep(d, rise + .12, rise + .24));
    if (seatFade && back) {
      const bArc = atan2(p.x, -(p.z - hip.z));
      const [bl, bs] = creasePair(bArc + .15, d - rise - .04, .75, .018 * w, -.012, .004, .65);
      lift += seatFade * back * bl;
      shade += seatFade * back * bs;
    }

    // Soft waistband gathers below the band seam. A robe is cut in one and has none.
    const bandFade = pattern.cut !== 'robe' && smoothstep(d, pattern.band + .008, pattern.band + .024) * (1 - smoothstep(d, pattern.band + .052, pattern.band + .088));
    if (bandFade) {
      const [gl, gs] = creasePair(sin(3 * a + phase * 4), d - pattern.band - .034, .9, .013 * w, .005, -.002, .45);
      lift += bandFade * gl;
      shade += bandFade * gs;
    }

    const free = smoothstep(d, pattern.band + .008, pattern.band + .04) * (1 - smoothstep(d, length - .09, length - .03));
    const [cl, cs] = crumple(p.x, p.y, p.z, phase);
    lift += all * free * cl;
    shade += all * free * cs;
    if (abs(lift) < 1e-5 && abs(shade) < 1e-5) continue;
    moved = true;
    const shift = clamp(maxLift * lift, -.0005, .0085);
    n.fromBufferAttribute(normal, i);
    position.setXYZ(i, p.x + n.x * shift, p.y + n.y * shift, p.z + n.z * shift);
    if (color) {
      const mul = clamp(1 + shadeAmp * shade, .78, 1.1);
      color.setXYZ(i, min(1, color.getX(i) * mul), min(1, color.getY(i) * mul), min(1, color.getZ(i) * mul));
    }
  }
  if (moved) {
    geometry.computeVertexNormals();
    position.needsUpdate = true;
    if (color) color.needsUpdate = true;
  }
}
