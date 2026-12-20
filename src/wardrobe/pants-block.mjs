import { MathUtils, Quaternion, Vector3 } from 'three';
import { cutGarment, fittedPositions, skinBlender } from '../garment.mjs';
import { DOWN, worldPoint } from '../math.mjs';
import { armTest, has, waist } from './patterns.mjs';

const { abs, max, min, atan2, PI } = Math;
const { clamp, lerp, smoothstep } = MathUtils;

// Measure in the neutral stance. The base has splayed thighs and shins.
// Leaving either angle in the draft makes the hem tilt when the leg stands.
export function trouserBlock(figure, body, spec, share) {
  const belt = waist(figure), boots = !spec.shorts && share < .89;
  const dressShoe = spec.pressed && has(figure.recipe, 'oxford_shoes', 'derby');
  // Open Derby quarters stand proud of the vamp at either side.
  // Keep the side turn clear while the back rests against the heel.
  const openLacing = dressShoe && has(figure.recipe, 'derby');
  const laces = !spec.shorts && !boots && has(figure.recipe, 'court_sneaker', 'runner', 'shoes');
  const vamp = spec.elastic || spec.shorts || boots ? 0
    : dressShoe ? .025 : laces ? .016 : has(figure.recipe, 'derby', 'penny_loafer', 'block_heel', 'oxford_shoes') ? .011 : 0;
  const jogger = spec.style === 'jogger';
  const aboveAnkle = dressShoe ? .006 : jogger ? .046 : laces ? .013 : .012;
  const tapered = !boots && (spec.pressed || spec.style === 'denim');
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
  const points = fittedPositions(body), arm = armTest(figure, body);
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
    if (tapered && p.y > left.ankle.y + .003 && p.y < left.ankle.y + .050) {
      const x = abs(p.x) - left.ankle.x;
      inside = min(inside, x);
      outside = max(outside, x);
      heel = max(heel, left.ankle.z - p.z);
    }
    if (p.y > belt - .045 || p.y < knee.y - .22 || arm(i)) continue;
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
  const ease = spec.ease ?? .014;
  // Leave the sides of the seat free for the hanging hands. Add the
  // remaining circumference at the pleats and along the back rise.
  width = min(width + ease, worldPoint(figure.bones.upperarm_l).x + .051);
  const kneeWidth = spec.shorts ? .5 * width : max(spec.knee, min(hip.x - .009, calf + .009 + .18 * (width - .20)));
  const opening = spec.shorts ? .5 * width : tapered ? max(spec.opening, .5 * (outside - inside) + .022)
    : max(spec.opening, boots ? .078 : jogger ? .058 : .069);
  const offset = tapered && outside > inside ? .5 * (outside + inside) : 0;
  const depth = tapered ? max(opening + .011, heel + .019) : opening + .009;
  const advance = tapered ? clamp(depth - heel - .019, 0, .009) : 0;
  // A single sloping cut from the counter to the lacing. A local lift
  // just over the tongue would leave two pointed corners at the sides.
  const followsShoe = dressShoe || (laces && tapered);
  const slope = openLacing ? .0168 : .016;
  // The full-length cut seats on the vamp even in a static pose.
  // Reserve the entire 55 mm tongue travel here so the optional
  // motion solver only adds the slower pull from the bent knee.
  const contact = followsShoe ? .055 : boots ? 0 : vamp + aboveAnkle - .012;
  return { belt, rise, fork, cap, hem, width, kneeWidth, opening, boots, followsShoe, vamp, contact, shorts: spec.shorts,
    tapered, offset, depth, advance, slope,
    hike: spec.shorts ? .041 : 0,
    front: front + ease, back: back - ease, legs: [left, right] };
}

// Just the upper edge is cut on skin. Preserve each original corner and
// joint mix so the edge still meets a shirt after the trunk bends.
export function waistEdge(figure, body, belt) {
  const arm = armTest(figure, body);
  const { geometry, inset } = cutGarment(body,
    (p, i) => arm(i) ? -1 : min(belt - p.y, p.y - belt + .10), { thickness: .008 });
  const { position } = geometry.attributes, mix = skinBlender(geometry.attributes);
  const edge = [];
  inset.forEach((v, i) => {
    if (v || position.getY(i) < belt - .05) return;
    edge.push({ p: new Vector3().fromBufferAttribute(position, i), i });
  });
  const width = max(...edge.map(({ p }) => abs(p.x)));
  const front = max(...edge.map(({ p }) => p.z)), back = min(...edge.map(({ p }) => p.z));
  const centre = .5 * (front + back);
  for (const v of edge) {
    v.a = atan2(v.p.x / width, (v.p.z - centre) / (front - centre));
    v.skin = mix([[v.i, 1]]);
  }
  edge.sort((a, b) => a.a - b.a);
  geometry.dispose();
  function sample(a) {
    const k = edge.findIndex(v => v.a > a), j = k < 0 ? 0 : k;
    const b = edge[j], c = edge.at(j - 1);
    const t = (a - c.a + (a < c.a ? 2 * PI : 0)) / (b.a - c.a + (j ? 0 : 2 * PI));
    return { p: c.p.clone().lerp(b.p, t), skin: mix([[c.i, 1 - t], [b.i, t]]) };
  }
  return { edge, width, front, back, sample };
}

// A broad blend across the inside of a bend lets cloth span the hollow.
// The helper joint holds the outside of the kneecap at the half angle.
// Across the fly and seat both thighs carry a share of the centre seam.
export function rigBlock(figure, fit) {
  const { legs, belt, cap, fork } = fit;
  const joint = key => figure.skeleton.bones.indexOf(figure.bones[key]);
  const pelvis = joint('pelvis');
  const indices = legs.map(({ side }) => [joint('thigh_' + side), joint('calf_' + side), joint('calf_half_' + side)]);
  const feet = fit.followsShoe && legs.map(({ side }) => joint('foot_' + side));
  const q = new Vector3();
  return (leg, x, d, z, anchor) => {
    const { hip, knee, lower, sign } = leg;
    const p = new Vector3(sign * x, belt - d, z);
    const delta = z - hip.z, weight = smoothstep(d, .027, .087);
    if (anchor) p.lerp(anchor.p, 1 - weight);
    const rear = smoothstep(-delta, -.076, .075);
    const hipWeight = smoothstep(d, .035, lerp(fork + .081, fork + .034, rear));
    const s = d - cap, span = .091 + .129 * rear;
    const bend = clamp(.5 + .5 * s / span, 0, 1);
    const shin = fit.shorts ? 0 : lerp(smoothstep(bend, 0, 1), bend, .90 * rear);
    const spread = lerp(smoothstep(x, 0, .079), 1, smoothstep(d, fork + .039, fork + .137));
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
        // The extra length at the back wraps the shoe counter.
        // Let it tip with the heel, leaving the front break free.
        const heel = feet ? smoothstep(d, fit.hem - .151, fit.hem - .028) * smoothstep(-delta, .015, .062) : 0;
        add(thigh, weight * part * (1 - shin - support / 2));
        add(calf, weight * part * (shin - support / 2 - heel));
        if (heel) add(feet[j], weight * part * heel);
        add(half, weight * part * support);
        q.copy(straight).sub(axis.hip).applyQuaternion(axis.upper).add(axis.hip).sub(straight);
        p.addScaledVector(q, part * (1 - shin));
      }
      if (shin) {
        q.set(sign * x - hip.x, -s, delta).applyQuaternion(lower).add(knee).sub(straight);
        p.addScaledVector(q, shin);
      }
    }
    const skin = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = skin.reduce((sum, [, w]) => sum + w, 0);
    for (const pair of skin) pair[1] /= total;
    return { p, skin };
  };
}
