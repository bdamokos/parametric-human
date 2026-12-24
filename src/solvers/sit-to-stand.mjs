// Seekable chair transfers. Time in seconds, positions in world metres.
// The foot midpoint and heading are shared by both ends of the motion.
import { Matrix4, Vector3 } from 'three';
import { pregnancyAmounts } from '../pregnancy/amounts.mjs';
import { pregnancyOf } from '../pregnancy/shape.mjs';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { drapes } from '../shared/cloth.mjs';
import { armChain, carryShoulder, freeHand, freeWrist, heldFingers, letGo, nearRail, nearThigh, relaxFingers, restHand, roundThigh } from '../shared/lap-hands.mjs';
import { incomplete } from '../shared/pose-grid.mjs';
import { clothedBody, seatBottom } from '../shared/seat-contact.mjs';
import { clamp, degree, sign, smooth } from './footstep-plan.mjs';
import { X, Y, Z, sides, rotation, face, rigFor, setWorld, carryArm, poseLeg } from './locomotion-rig.mjs';

const at = b => b.getWorldPosition(new Vector3());
const down = new Vector3(0, -1, 0);
const ramp = (t, a, b) => smooth((t - a) / (b - a));
const mix = (a, b, u) => a + (b - a) * u;
const seatOff = .33, transferEnd = .47, upright = .86;

export function planSitToStand({ skeleton, direction = 'rise', assistance = 'unassisted',
  position = {}, yaw = 0, duration, seatHeight, armrestHeight, armrestWidth }) {
  const rig = rigFor(skeleton), L = rig.legLength;
  const { x = 0, y = 0, z = 0 } = position;
  if (!['unassisted', 'thigh_push', 'armrest_push'].includes(assistance)) throw RangeError('Invalid assistance mode');
  if (!['rise', 'sit'].includes(direction)) throw RangeError('Expected direction rise or sit');
  const weeks = pregnancyOf(skeleton), carried = pregnancyAmounts(weeks);
  // Slower with a belly, the feet a little further apart.
  duration ??= 1.8 * Math.sqrt(L / .82) * (carried?.sitting.durationScale ?? 1);
  seatHeight ??= .53 * L;
  armrestHeight ??= .265 * L;
  armrestWidth ??= .64 * L;
  if (![x, y, z, yaw, duration, seatHeight, armrestHeight, armrestWidth].every(Number.isFinite)
      || duration <= 0 || seatHeight < .38 * L || seatHeight > .72 * L || armrestHeight <= 0 || armrestWidth <= 0)
    throw RangeError('Invalid chair dimensions, placement or duration');
  const origin = new Vector3(x, y, z), facing = face(yaw);
  const point = (x, y, z) => new Vector3(x, y, z).applyQuaternion(facing).add(origin);
  const seat = point(0, seatHeight, -.41 * L);
  const armrests = {}, ankles = {};
  for (const side of sides) {
    armrests[side] = point(sign(side) * armrestWidth / 2, seatHeight + armrestHeight, -.195 * L);
    ankles[side] = point(rig[side].offset.x + sign(side) * .5 * (carried?.gait.stanceWidthAdd ?? 0), rig[side].height, 0);
  }
  return { origin, yaw, duration, direction, assistance, seat, armrests, ankles, legLength: L, ...weeks && { pregnancy: weeks } };
}

function timing(t, pregnancy) {
  const phase = t < seatOff ? 'flexion_momentum' : t < transferEnd ? 'momentum_transfer'
    : t < upright ? 'extension' : 'stabilization';
  const rise = ramp(t, seatOff, upright);
  // Shins keep advancing after seat-off. The hips then extend while
  // the ankles return towards neutral, settling with a small recoil.
  const shin = 8 + 14 * ramp(t, .11, transferEnd) - 17.5 * ramp(t, transferEnd, upright)
    + .8 * ramp(t, upright, 1);
  // The trunk comes less far forward, so that the belly clears the thighs.
  const lean = (6 + 37 * ramp(t, 0, .39) - 44 * ramp(t, .39, upright) + ramp(t, upright, 1))
    * (pregnancyAmounts(pregnancy)?.sitting.trunkLeanScale ?? 1);
  return { t, phase, rise, shin: shin * degree, lean: lean * degree };
}

function lowerBody(skeleton, rig, plan, motion) {
  const { yaw, ankles, seat, origin, legLength: L } = plan;
  const facing = face(yaw), forward = Z.clone().applyQuaternion(facing);
  const a = (rig.left.a + rig.right.a) / 2, b = L - a;
  const pelvis = rig.pelvis.b, inverse = new Matrix4().copy(pelvis.parent.matrixWorld).invert();
  const center = new Vector3(), feet = {};

  function frame({ shin, lean, rise }) {
    const orientation = facing.clone().multiply(rotation(X, .56 * lean - .09 * (1 - rise)));
    const offset = rig.left.offset.clone().lerp(rig.right.offset, .5).applyQuaternion(orientation);
    const kneeY = (ankles.left.y + ankles.right.y) / 2 + b * Math.cos(shin);
    const chest = facing.clone().multiply(rotation(X, 1.08 * lean));
    setWorld(rig.pelvis, orientation);
    rig.spine.forEach((link, i) => setWorld(link, orientation.clone().slerp(chest, (i + 1) / rig.spine.length)));
    if (rig.neck) setWorld(rig.neck, facing.clone().multiply(rotation(X, .62 * lean)));
    if (rig.head) setWorld(rig.head, facing.clone().multiply(rotation(X, .28 * lean)));
    function place(hipY) {
      const dz = Math.sqrt(Math.max(0, a * a - (hipY - kneeY) ** 2));
      center.copy(origin).addScaledVector(forward, b * Math.sin(shin) - dz).setY(hipY).sub(offset);
      pelvis.position.copy(center).applyMatrix4(inverse);
      for (const side of sides) {
        const leg = rig[side];
        const hip = leg.offset.clone().applyQuaternion(orientation).add(center);
        feet[side] = { hip, ankle: ankles[side].clone(), yaw, pitch: 0, toeBend: 0, planted: true, patch: 'flat' };
        poseLeg(leg, feet[side], yaw);
      }
      pelvis.updateWorldMatrix(true, true);
    }
    return { place, kneeY };
  }

  // After seat-off, interpolate from the loaded configuration. Continuing
  // to sample the chair edge as the hips move forward would make the
  // ascent depend on which trouser vertex happens to cross it.
  let height = seat.y + .11 * L;
  if (motion.rise < 1) {
    const { place } = frame(motion.rise ? timing(seatOff, plan.pregnancy) : motion);
    for (let i = 0; i < 10; i++) {
      place(height);
      // The first two steps come close enough for the trousers to fold.
      if (i < 2) drapes.get(skeleton)?.sit();
      const low = seatBottom(skeleton, seat, forward, L);
      if (!Number.isFinite(low) || Math.abs(low - seat.y) < .00001) break;
      height += seat.y - low;
    }
  }
  if (motion.rise > 0) {
    const { place, kneeY } = frame(motion);
    const seated = Math.acos(clamp((height - kneeY) / a, -.95, .95));
    place(kneeY + a * Math.cos(mix(seated, 5.6 * degree, motion.rise)));
  }
  return { center, feet, forward, facing };
}

// Solve the two support poses before blending them. Rays cast from a
// travelling wrist can miss the edge of a thigh and snap to the other leg.
function supportHand(skeleton, rig, side, plan, motion, body, clothes) {
  const { t } = motion;
  const { assistance, legLength: L } = plan;
  const arm = rig[side], dir = sign(side);
  if (!arm.hand.normal) throw new Error('Palm contact requires index, middle and pinky joints');
  const rest = assistance === 'armrest_push' ? ramp(t, .045, .235) : 0;
  // A descending trunk needs less counterbalance. Bring the hands in
  // before the hips touch down, then let the elbows fold as the lap rises.
  const settling = plan.direction === 'sit' && assistance === 'unassisted';
  const release = settling ? ramp(t, .025, .695)
    : assistance === 'unassisted' ? ramp(t, .055, .38) : ramp(t, .46, .71);
  const excursion = settling ? .32 : assistance === 'unassisted' ? .67 : .24;
  const sweep = settling ? ramp(t, .18, .52) * (1 - ramp(t, .53, .88))
    : ramp(t, .06, .36) * (1 - ramp(t, .42, .88));
  const chain = armChain(skeleton, side, body, sweep, excursion), { across, forearm } = chain;
  // A hand on a support holds the arm back, so the shoulder joins the swing
  // as the hand lets go.
  const near = nearThigh(chain, body.feet[side], L);
  carryShoulder(chain, rest ? near.lerp(nearRail(chain, plan.armrests[side], L), rest) : near, release);
  if (release === 1) {
    setWorld(arm.forearm, forearm);
    setWorld(arm.hand, freeHand(chain));
    relaxFingers(skeleton, side);
    return { position: at(arm.hand.b), contact: null, gap: null, release };
  }

  const support = rail => {
    const hand = restHand(skeleton, side, chain, clothes, { feet: body.feet, length: L, rail: rail && plan.armrests[side], settled: 1 - ramp(t, 0, .25) });
    if (rail && release) hand.position = hand.target;
    return hand;
  };
  const start = support(rest === 1);
  if (!release && (rest === 0 || rest === 1))
    return { position: start.position, contact: start.contact, gap: start.gap };

  if (rest > 0 && rest < 1) {
    const blend = heldFingers(skeleton, side), end = support(true);
    start.position.lerp(end.position, rest);
    start.palm.slerp(end.palm, rest);
    start.swing = mix(start.swing, end.swing, rest);
    blend(rest);
  }
  const target = freeWrist(chain);
  if (settling) {
    // Soft lower bound at lap height. A dangling wrist can otherwise
    // dip below the knee while the torso is still leaning forwards.
    const delta = target.y - start.position.y;
    target.y += ramp(1 - release, 0, .14) * .5 * (Math.hypot(delta, .045 * L) - delta);
  }
  // The hand comes up first and travels then, so the fingers stay out of a coat on the lap.
  const early = (Math.hypot(Math.sqrt(release), .05) - .05) / (Math.hypot(1, .05) - .05);
  const thigh = assistance === 'thigh_push', height = settling ? .029 * (1 - (2 * release - 1) ** 4) : (thigh ? .10 : .16) * Math.sin(Math.PI * early);
  const away = thigh ? roundThigh(start, chain) : Y.clone().addScaledVector(across, .4).normalize();
  const lift = (thigh ? away : Y).clone().multiplyScalar(L * height).addScaledVector(Y, L * .08 * Math.sin(Math.PI * rest));
  // Turn the palm and drape the fingers ahead of wrist contact.
  const position = letGo(skeleton, side, chain, clothes, start, { release, target, away, lift,
    turned: settling ? release ** 3 : release, palm: settling && rotation(across, -dir * .18 * Math.sin(Math.PI * release)) });
  return { position, contact: null, gap: null, release };
}

export function evaluateSitToStandPose(skeleton, plan, seconds) {
  if (!Number.isFinite(seconds)) throw TypeError('Expected time in seconds');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  const time = clamp(seconds, 0, plan.duration);
  const u = time / plan.duration;
  const motion = timing(plan.direction === 'rise' ? u : 1 - u, plan.pregnancy);
  const body = lowerBody(skeleton, rig, plan, motion);
  // The hands meet the clothes as they lie at this moment, round hanging arms.
  // Where the arms were before has no say in it.
  for (const side of sides) {
    const { free, forearm } = armChain(skeleton, side, body);
    carryArm(skeleton, side, rig[side].arm, free);
    setWorld(rig[side].forearm, forearm);
    rig[side].arm.b.updateWorldMatrix(true, true);
  }
  const worn = drapes.get(skeleton), level = worn?.lay(), hands = {};
  // Whoever looks for missing folds comes again once the lap has them.
  const clothes = incomplete() ? null : clothedBody(skeleton, level);
  for (const side of sides) hands[side] = clothes ? supportHand(skeleton, rig, side, plan, motion, body, clothes) : { position: at(rig[side].hand.b), contact: null, gap: null };
  // A released arm clears the clothes and ends at its rest pose. The hands
  // leave the lap upwards, so contact at the sides eases in once they are past.
  const free = side => ramp(hands[side].release ?? 0, .55, 1);
  if (clothes) solveArmClearance(skeleton, { left: free('left'), right: free('right') });
  for (const side of sides) {
    if (hands[side].release) hands[side].position = at(rig[side].hand.b);
    delete hands[side].release;
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  worn?.sleeves();
  return { time, phase: motion.phase, seated: motion.t <= seatOff, pelvis: body.center,
    feet: body.feet, hands, trunkLean: motion.lean, ankleDorsiflexion: motion.shin };
}
