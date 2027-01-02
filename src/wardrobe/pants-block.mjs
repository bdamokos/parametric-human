import { MathUtils, Quaternion, Vector3 } from 'three';
import { sitterOf } from '../body-fat/sitting.mjs';
import { drapeOver } from '../body-fat/apron.mjs';
import { cutting, clothedPositions, skinBlender } from '../garment.mjs';
import { DOWN, worldPoint } from '../math.mjs';
import { isFitted, readCut, shaping } from './cut.mjs';
import { strongest } from '../shared/strongest.mjs';
import { armTest, has, waist } from './patterns.mjs';
import { kneesOf, thighTops, uprightSeat } from './pants-seat.mjs';

const { abs, max, min, atan2, PI } = Math;
const { clamp, lerp, smoothstep } = MathUtils;

// Hem to ankle joint. A clean fall just meets the instep. Anything
// longer has to fold on it, while the back drops down the counter.
const lengths = { none: -.012, half: -.032, single: -.0512 };
// A longer hem slants further from the counter to the vamp. Cut the
// opening deeper towards the front so that it can reach.
const slants = { none: 0, half: .001, single: .004 };

// How far each leg reaches back at a depth below the belt, from the hip joint. With `way` one, how far forward,
// without what the cloth of a belly stands off in front of it.
function reachOfLegs(points, arm, belt, hip, way = -1, drape) {
  const step = .012, rows = [[], []];
  for (let i = 0; i < points.length / 3; i++) {
    const row = rows[points[3 * i] < 0 ? 1 : 0], r = Math.round((belt - points[3 * i + 1]) / step);
    if (r < 0 || r > 70 || arm(i)) continue;
    const far = way * (points[3 * i + 2] - hip.z) - (drape ? drape(points[3 * i], points[3 * i + 1] - hip.y) : 0);
    for (const k of [r - 1, r, r + 1]) row[k] = max(row[k] ?? 0, far);
  }
  return (side, d) => {
    const at = d / step, r = Math.floor(at), row = rows[side];
    return way * lerp(row[r] ?? 0, row[r + 1] ?? row[r] ?? 0, at - r);
  };
}

// Measure in the neutral stance. The base has splayed thighs and shins.
// Leaving either angle in the draft makes the hem tilt when the leg stands.
export function trouserBlock(figure, body, spec, share, { break: cut, ...options } = {}) {
  readCut(options);
  const shape = shaping({ options });
  const jogger = spec.style === 'jogger', denim = spec.style === 'denim';
  const long = !spec.shorts && !jogger;
  // A plain hem falls over a boot. An elastic one stops above the collar.
  const belt = waist(figure), boots = jogger && share < .89;
  if (cut !== undefined && !(long && cut in lengths)) {
    throw new RangeError("Expected break 'none', 'half' or 'single' on long, non-elastic trousers");
  }
  const shaft = has(figure.recipe, 'hiking_boot', 'work_boot') ? .080 : has(figure.recipe, 'chelsea_boot', 'high_top') ? .068 : 0;
  const stack = long && (shaft || has(figure.recipe, 'court_sneaker', 'runner', 'shoes', 'derby',
    'penny_loafer', 'block_heel', 'oxford_shoes', 'evening_pump')) && (cut ?? (denim || spec.style === 'seated' ? 'single' : 'half'));
  // A pump pitches the instep forward and down, away from the hem.
  const raise = has(figure.recipe, 'evening_pump') ? .014 : 0;
  const aboveAnkle = jogger ? .046 : stack ? lengths[stack] - raise : spec.style === 'seated' ? -.019 : .012;
  const tapered = spec.pressed || spec.tapered || denim;
  function leg(side, sign) {
    const point = name => worldPoint(figure.bones[name + '_' + side]);
    const hip = point('thigh'), knee = point('calf'), ankle = point('foot');
    const thigh = hip.distanceTo(knee), shin = knee.distanceTo(ankle);
    const align = (a, b) => new Quaternion().setFromUnitVectors(DOWN, b.clone().sub(a).normalize());
    return { side, sign, hip, knee, ankle, thigh, shin, width: spec.cuff,
      upper: align(hip, knee), lower: align(knee, ankle),
      length: spec.shorts ? thigh * share : boots ? shin * share : shin - aboveAnkle };
  }
  const left = leg('l', 1), right = leg('r', -1);
  const { hip, knee, thigh, length } = left;
  const points = clothedPositions(body), arm = armTest(figure, body), drape = drapeOver(figure.root);
  const rise = belt - hip.y, fork = rise + (spec.pressed ? .117 : .106);
  const cap = rise + thigh, hem = (spec.shorts ? rise : cap) + length;
  let width = 0, front = -Infinity, back = Infinity, calf = 0;
  let inside = Infinity, outside = -Infinity, heel = 0;
  const upper = left.upper.clone().invert(), lower = left.lower.clone().invert();
  const p = new Vector3();
  for (let i = 0; i < points.length / 3; i++) {
    p.fromArray(points, 3 * i);
    // Measure the same band above the ankle as the shoe last. Allow for
    // the padded quarters and the cloth folded back inside the opening.
    if ((tapered || shape) && p.y > left.ankle.y + .003 && p.y < left.ankle.y + .050) {
      const x = abs(p.x) - left.ankle.x;
      inside = min(inside, x);
      outside = max(outside, x);
      heel = max(heel, left.ankle.z - p.z);
    }
    if (p.y > belt - .045 || p.y < knee.y - .22 || arm(i)) continue;
    // The cutter lays the drape of a belly over the front of the plain leg.
    if (p.y < hip.y && p.z > hip.z) p.z -= drape(p.x, p.y - hip.y);
    p.x = abs(p.x);
    if (p.y < knee.y) {
      p.sub(knee).applyQuaternion(lower);
      calf = max(calf, abs(p.x));
    } else {
      if (p.y < hip.y) p.sub(hip).applyQuaternion(upper).add(hip);
      const d = belt - p.y;
      if (d < fork + .045) width = max(width, p.x);
      if (d < fork) back = min(back, p.z);
      if (d > rise && d < fork + .08) front = max(front, p.z);
    }
  }
  const ease = (spec.ease ?? .014) - (shape > 0 ? .004 : 0);
  // Leave the sides of the seat free for the hanging hands. Add the
  // remaining circumference at the pleats and along the back rise.
  width = min(width + ease, worldPoint(figure.bones.upperarm_l).x + .051);
  const usual = spec.shorts ? .5 * width : max(spec.knee, min(hip.x - .009, calf + .009 + .18 * (width - .20)));
  // A straight leg keeps the width that the thigh gives it. A fitted one
  // follows the calf.
  const kneeWidth = shape < 0 ? max(usual, min(hip.x - .005, lerp(usual, .5 * width, .55)))
    : shape > 0 && !spec.shorts ? max(calf + .011, usual - .012) : usual;
  const hemline = spec.shorts ? .5 * width : tapered ? max(spec.opening, shaft, .5 * (outside - inside) + .022)
    : max(spec.opening, shaft, boots ? .078 : jogger ? .058 : .069);
  const opening = spec.shorts || jogger || !shape ? hemline : shape < 0 ? max(hemline, kneeWidth - .003)
    : min(hemline, max(kneeWidth - .006, shaft, .5 * (outside - inside) + .022));
  const offset = tapered && outside > inside ? .5 * (outside + inside) : 0;
  const slant = stack ? slants[stack] : 0, skin = (body.geometry.userData.fullIndex ?? body.geometry.index).array;
  const oval = stack ? .015 : 0;
  const depth = slant + (tapered ? max(opening + .011, heel + .019) : opening + .009);
  const advance = slant + (tapered ? clamp(max(opening + .011, heel + .019) - heel - .019, 0, .009) : 0);
  const palette = uprightSeat(figure);
  return { drape, sitter: sitterOf(figure), fitted: isFitted({ figure, options }), shape, belt, rise, fork, cap, hem, width, kneeWidth, opening, boots, stack, shorts: spec.shorts,
    band: spec.riseAt && spec.waist, release: spec.riseAt && .116,
    tapered, offset, depth, advance, oval, contact: aboveAnkle - .012,
    hike: spec.shorts ? .041 : 0, under: reachOfLegs(points, arm, belt, hip), over: reachOfLegs(points, arm, belt, hip, 1, drape),
    tops: thighTops(points, skin, arm, [left, right], drape), palette, knees: spec.shorts ? null : kneesOf(figure, body, points, skin, arm, [left, right], palette),
    taut: [], front: front + ease, back: back - ease, coat: has(figure.recipe, 'blazer', 'peacoat', 'field_jacket', 'dinner_jacket'), legs: [left, right] };
}

// A tucked shirt and the seated trousers share the very same seam.
// Lift both from the ordinary waist so their joint weights still match.
export const seatedRise = z => .049 - .066 * smoothstep(z, -.100, .118);

// Just the upper edge is cut on skin. Preserve each original corner and
// joint mix so the edge still meets a shirt after the trunk bends. The skin of
// belly and thigh meets within a finger's breadth, though, and a band would step
// up there when the wearer sits. A `steady` one shares their pull out.
export function* waistEdge(figure, body, belt, steady, riseAt, tucked) {
  const arm = armTest(figure, body);
  const { geometry, inset } = yield* cutting(body,
    (p, i) => arm(i) ? -1 : min(belt + (riseAt ? riseAt(p.z) : 0) - p.y, p.y - belt + .10), { thickness: .008 });
  const { position } = geometry.attributes, mix = skinBlender(geometry.attributes);
  const edge = [];
  inset.forEach((v, i) => {
    if (v || position.getY(i) < belt - .05) return;
    edge.push({ p: new Vector3().fromBufferAttribute(position, i), i });
  });
  const hold = tucked && [[figure.skeleton.bones.indexOf(figure.bones.spine_01), 1]];
  const width = max(...edge.map(({ p }) => abs(p.x)));
  const front = max(...edge.map(({ p }) => p.z)), back = min(...edge.map(({ p }) => p.z));
  const centre = .5 * (front + back);
  for (const v of edge) {
    v.a = atan2(v.p.x / width, (v.p.z - centre) / (front - centre));
    v.parts = [[v.i, 1]];
  }
  if (steady) for (const v of edge) {
    v.parts = edge.map(({ a, i }) => [i, Math.exp(-((Math.asin(Math.sin((a - v.a) / 2)) / .15) ** 2))]).filter(([, w]) => w > .01);
    const sum = v.parts.reduce((total, [, w]) => total + w, 0);
    for (const part of v.parts) part[1] /= sum;
  }
  for (const v of edge) v.skin = hold || mix(v.parts);
  edge.sort((a, b) => a.a - b.a);
  geometry.dispose();
  function sample(a) {
    const k = edge.findIndex(v => v.a > a), j = k < 0 ? 0 : k;
    const b = edge[j], c = edge.at(j - 1);
    const t = (a - c.a + (a < c.a ? 2 * PI : 0)) / (b.a - c.a + (j ? 0 : 2 * PI));
    return { p: c.p.clone().lerp(b.p, t), skin: hold || mix([...c.parts.map(([i, w]) => [i, w * (1 - t)]), ...b.parts.map(([i, w]) => [i, w * t])]) };
  }
  return { edge, width, front, back, sample };
}

// Behind the knee the cloth goes over from thigh to calf at an even rate. Both
// ends are rounded, or the leg would have a corner halfway down the shin.
const round = .3;
function chord(b) {
  const near = min(b, 1 - b), v = near < round ? near * near / (2 * round * (1 - round)) : (near - round / 2) / (1 - round);
  return b < .5 ? v : 1 - v;
}

// A broad blend across the inside of a bend lets cloth span the hollow.
// The helper joint holds the outside of the kneecap at the half angle.
// Across the fly and seat both thighs carry a share of the centre seam. The upper seat
// stays with the pelvis, or a stride would draw a dark hollow beside the seam.
export function rigBlock(figure, fit) {
  const { legs, belt, cap, fork } = fit;
  const joint = key => figure.skeleton.bones.indexOf(figure.bones[key]);
  const pelvis = joint('pelvis');
  const indices = legs.map(({ side }) => [joint('thigh_' + side), joint('calf_' + side), joint('calf_half_' + side)]);
  const q = new Vector3();
  return (leg, x, d, z, anchor) => {
    const { hip, knee, lower, sign } = leg;
    const p = new Vector3(sign * x, belt - d, z);
    const delta = z - hip.z, weight = smoothstep(d, fit.band ?? .027, fit.release ?? .087);
    if (anchor) p.lerp(anchor.p, 1 - weight);
    const rear = smoothstep(-delta, -.076, .075);
    const seat = smoothstep(-delta, .03, .09);
    const hipWeight = smoothstep(d, .035 + .06 * seat, lerp(fork + .081, fork + .034, rear));
    const s = d - cap, span = .091 + .165 * rear;
    const bend = clamp(.5 + .5 * s / span, 0, 1);
    const shin = fit.shorts ? 0 : lerp(smoothstep(bend, 0, 1), chord(bend), .90 * rear);
    const spread = lerp(smoothstep(x, 0, .079 + .03 * seat), 1, smoothstep(d, fork + .039, fork + .137));
    const side = .5 * (1 + sign * spread);
    const weights = new Map();
    function add(i, w) { if (w > 0) weights.set(i, (weights.get(i) ?? 0) + w); }
    for (const [i, w] of anchor?.skin ?? []) add(i, w * (1 - weight));
    add(pelvis, weight * (1 - hipWeight));
    if (hipWeight) {
      const straight = p.clone();
      for (let j = 0; j < 2; j++) {
        const part = hipWeight * (j ? 1 - side : side);
        if (!part) continue;
        const axis = legs[j], [thigh, calf, half] = indices[j];
        const support = half < 0 ? 0 : 2 * shin * (1 - shin) * (.96 - .95 * rear);
        add(thigh, weight * part * (1 - shin - support / 2));
        add(calf, weight * part * (shin - support / 2));
        add(half, weight * part * support);
        q.copy(straight).sub(axis.hip).applyQuaternion(axis.upper).add(axis.hip).sub(straight);
        p.addScaledVector(q, part * (1 - shin));
      }
      if (shin) {
        q.set(sign * x - hip.x, -s, delta).applyQuaternion(lower).add(knee).sub(straight);
        p.addScaledVector(q, shin);
      }
    }
    return { p, skin: strongest(weights) };
  };
}
