import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { X, Y, Z, rotation, setWorld, sides } from '../shared/limb-rig.mjs';
import { toesUnder } from '../shared/sole-profile.mjs';
import { unit } from './open-last.mjs';

const { lerp, smoothstep } = MathUtils;
export const openShoes = Object.freeze(Object.fromEntries(Object.entries({
  sandal:    { soleHeight: .014, heelHeight: .007, push: .075, lag: .12, slide: .003, grip: .34 },
  slipper:   { soleHeight: .020, heelHeight: .003, push: .17, lag: .22, slide: .004, grip: .76 },
  flip_flop: { soleHeight: .016, heelHeight: .001, push: .22, lag: .285, slide: .007, grip: .27 },
  mule:      { soleHeight: .018, heelHeight: .038, push: .16, lag: .22, slide: .004, grip: .92 },
  mary_jane: { soleHeight: .015, heelHeight: .028, push: .041, lag: .058, slide: .001, grip: .84 },
  slingback: { soleHeight: .013, heelHeight: .049, push: .060, lag: .103, slide: .004, grip: .86 },
}).map(([name, value]) => [name, Object.freeze(value)])));

export const pitch = angle => rotation(X, angle);
const worldAt = b => b.getWorldPosition(new Vector3());
const frameOf = link => link.b.getWorldQuaternion(new Quaternion()).multiply(link.q.clone().invert());
const down = new Vector3(0, -1, 0);

// Gait values are sampled from the same absolute walk frame as the foot.
// The gap persists through toe-off and closes before landing.
export function coupling(pattern, foot, fasten, independent = 1) {
  if (!foot) return { tip: 0, slide: 0 };
  const push = pattern.push * smoothstep(-(foot.pitch ?? 0), .03, .61);
  const u = unit(foot.swing ?? 0);
  // Over the edge of a step a heel hangs down no further than there is room.
  const lag = Math.min(pattern.lag, (foot.clearance ?? Infinity) / .2) * Math.sin(Math.PI * u) ** 2 * (1.45 - .7 * u);
  const release = independent * (1 + .49 * (1 - fasten));
  // On the way down stairs the ball of the foot lands first, with the heel up as in push-off.
  return { tip: release * (push * (1 - u + smoothstep(u, .7, 1)) + lag), slide: release * pattern.slide * Math.sin(Math.PI * u) ** 2 };
}

export function profile(last, { soleHeight, heelHeight }) {
  const { joint, heelContact, ball } = last;
  const span = Math.max(.075 * last.scale, ball - heelContact);
  const seat = z => soleHeight + heelHeight * unit((ball - z) / span);
  const heel = last.points.filter(p => p.z < last.length * .22 && p.y < .039 * last.scale);
  let lo = 0, hi = 1.08;
  if (heelHeight) for (let i = 0; i < 20; i++) {
    const angle = (lo + hi) / 2, c = Math.cos(angle), s = Math.sin(angle);
    let gap = Infinity;
    for (const p of heel) {
      const y = joint.y + (p.y - joint.y) * c - (p.z - joint.z) * s;
      const z = joint.z + (p.y - joint.y) * s + (p.z - joint.z) * c;
      gap = Math.min(gap, y + soleHeight - seat(z));
    }
    if (gap < 0) lo = angle;
    else hi = angle;
  }
  const angle = heelHeight ? (lo + hi) / 2 : 0;
  return { angle, seat };
}

// Reuse the live limb lengths and contract bone frames. Route both knees
// around their original bending plane while the pelvis takes up the height.
// A straight leg follows the foot. One that is `bent` keeps the plane of its
// knee and turns no further than it has to.
function aimLeg(leg, target, hip, heading, { bent, ...was }) {
  const span = target.ankle.clone().sub(hip), d = Math.max(1e-6, span.length());
  const axis = span.divideScalar(d), pole = Z.clone().applyQuaternion(heading).projectOnPlane(axis).normalize();
  if (bent) pole.lerp(was.knee.clone().sub(was.hip).projectOnPlane(axis).normalize(), bent).normalize();
  const along = (d * d + leg.a ** 2 - leg.b ** 2) / (2 * d);
  const knee = hip.clone().addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, leg.a ** 2 - along ** 2)));
  const aim = (link, from, to, old) => {
    const way = to.clone().sub(from).normalize(), direction = way.clone().applyQuaternion(heading.clone().invert());
    const frame = heading.clone().multiply(new Quaternion().setFromUnitVectors(down, direction));
    if (bent) frame.slerp(new Quaternion().setFromUnitVectors(down.clone().applyQuaternion(old), way).multiply(old), bent);
    setWorld(link, frame);
  };
  aim(leg.hip, hip, knee, was.thigh);
  aim(leg.knee, knee, target.ankle, was.shin);
  setWorld(leg.foot, target.foot);
  setWorld(leg.toe, target.toe);
  return knee;
}

export function baseline(rig) {
  const pelvis = rig.pelvis.b, from = worldAt(pelvis), turn = frameOf(rig.pelvis);
  const legs = {};
  for (const side of sides) {
    const leg = rig[side], foot = frameOf(leg.foot);
    const ahead = Z.clone().applyQuaternion(foot);
    const yaw = Math.atan2(ahead.x, ahead.z);
    const heading = rotation(Y, yaw);
    legs[side] = { hip: worldAt(leg.hip.b), knee: worldAt(leg.knee.b), thigh: frameOf(leg.hip), shin: frameOf(leg.knee), bent: 0, ankle: worldAt(leg.foot.b), foot, toe: frameOf(leg.toe), heading };
  }
  return { pelvis, from, turn, legs };
}

export function solveLegs(rig, base, targets, weightShift) {
  const { from, pelvis, posture, still = 0 } = base;
  // Fade out the original stance as the knee or seat takes the load.
  // Retain insole corrections, but don't lift the hips with the rear step.
  const { stance = targets, standing = 1 - still } = posture ?? {};
  const [left, right] = sides.map(side => targets[side].ankle.y - base.legs[side].ankle.y - (targets[side].stepRise ?? 0));
  const balance = from.clone().add(weightShift);
  const weight = stance.left.support / Math.max(1e-6, stance.left.support + stance.right.support);
  balance.y += standing * lerp(right, left, stance.left.support || stance.right.support ? weight : .5);
  const hipAxis = base.legs.left.hip.clone().sub(base.legs.right.hip);
  const roll = standing * MathUtils.clamp((left - right) * Math.min(stance.left.support, stance.right.support) / hipAxis.length() * .30, -.15, .15);
  const q = rotation(hipAxis.clone().cross(Y).normalize(), roll);
  const shifts = {};
  let ceiling = Infinity;
  for (const side of sides) {
    const { ankle } = targets[side], leg = rig[side];
    const shift = shifts[side] = base.legs[side].hip.clone().sub(from).applyQuaternion(q);
    const dx = balance.x + shift.x - ankle.x, dz = balance.z + shift.z - ankle.z;
    ceiling = Math.min(ceiling, ankle.y - shift.y + Math.sqrt(Math.max(1e-6, (leg.a + leg.b - .0015) ** 2 - dx * dx - dz * dz)));
  }
  balance.y = Math.min(balance.y, ceiling);
  const inverse = new Matrix4().copy(pelvis.parent.matrixWorld).invert();
  q.multiply(base.turn);
  // A seated or kneeling transfer can also rest on the posed surface of
  // the body. Refit that contact when the ankle moves within the shoe.
  for (let pass = 0; ; pass++) {
    pelvis.position.copy(balance).applyMatrix4(inverse);
    setWorld(rig.pelvis, q);
    for (const side of sides) {
      const target = targets[side], hip = shifts[side].clone().add(balance);
      target.knee = aimLeg(rig[side], target, hip, target.heading, base.legs[side]);
    }
    pelvis.updateWorldMatrix(true, true);
    if (!posture?.adjust) break;
    const change = Math.min(ceiling - balance.y, posture.adjust(pass));
    if (pass === 4 || !Number.isFinite(change) || Math.abs(change) < .00004 * rig.scale) break;
    balance.y += change;
  }
}

export function seated(last, bed, origin, q, tip, slide, support, flex = 0) {
  const { angle, seat } = bed, sole = seat(last.ball);
  // Counter-rotate the toes at their own joint. The ankle follows the high
  // heel, while the ball stays fixed in the insole as the heel pulls away.
  const bent = angle + tip;
  const foot = q.clone().multiply(pitch(bent));
  const toe = foot.clone().multiply(pitch(-bent - flex));
  const anchor = last.joint.clone();
  anchor.y += sole;
  anchor.z += slide;
  const ankle = last.ankle.clone().sub(last.joint).applyQuaternion(pitch(bent)).add(anchor).applyQuaternion(q).add(origin);
  return { ankle, foot, toe, heading: headingOf(q), support, plantarflexion: bent, mtp: bent + flex };
}

export function headingOf(q) {
  const ahead = Z.clone().applyQuaternion(q);
  return rotation(Y, Math.atan2(ahead.x, ahead.z));
}

export function entering(last, bed, origin, q, { back, lift, angle, support }) {
  const target = seated(last, bed, origin, q, angle, -back, support);
  target.ankle.addScaledVector(Y, lift);
  const give = toesUnder(angle) * .85;
  target.toe.multiply(pitch(angle - give));
  target.mtp -= angle - give;
  return target;
}

// Local shoe-space poses for a step from behind the shoe into the vamp.
// Each segment has zero relative speed at its two ends.
const stages = [
  [0,    'approach',    1.08, 0,    0,    0],
  [.09,  'lift',       1.07,  .35,  .03,  .08],
  [.19,  'lift',        .74,  .37,  .04,  .12],
  [.40,  'point',       .51,  .12,  .42,  .11],
  [.67,  'thread',      .07,  .016, .26,  .02],
  [.82,  'lower-heel',  0,    0,    0,    1],
  [1,    'seated',      0,    0,    0,    1],
];
export function stepIn(u, length, style) {
  const i = Math.max(1, stages.findIndex(row => row[0] >= u));
  const a = stages[i - 1], b = stages[i], t = smoothstep(u, a[0], b[0]);
  const value = k => lerp(a[k], b[k], t);
  const thong = style === 'flip_flop';
  const back = thong ? length * 1.08 * (1 - smoothstep(u, .22, .58)) : value(2) * length;
  const lift = thong ? .38 * length * smoothstep(u, 0, .23) * (1 - smoothstep(u, .65, .82)) : value(3) * length;
  const angle = thong ? .10 * smoothstep(u, .25, .48) * (1 - smoothstep(u, .62, .82)) : value(4);
  // Lift across the heel counter, then clear the low side of the throat
  // before the foot settles into the insole.
  const counter = style === 'mary_jane' ? .105 * smoothstep(u, .025, .13) * (1 - smoothstep(u, .29, .43)) : 0;
  const closed = style === 'mule' || style === 'mary_jane' || style === 'slingback';
  const rim = closed ? .060 * smoothstep(u, .43, .535) * (1 - smoothstep(u, .59, .70)) : 0;
  return { back, lift: lift + length * (counter + rim), angle, support: value(5), phase: b[1] };
}
