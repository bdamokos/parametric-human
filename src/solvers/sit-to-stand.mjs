// Seekable chair transfers. Time in seconds, positions in world metres.
// The foot midpoint and heading are shared by both ends of the motion.
import { Matrix4, Vector3 } from 'three';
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
// Standing up: the hips leave the seat at `off`. Sitting down: they land at `on`.
const off = .33, on = .58;

export function planSitToStand({ skeleton, direction = 'rise', assistance = 'unassisted',
  position = {}, yaw = 0, duration, lean = 41, seatHeight, armrestHeight, armrestWidth, armrestFront }) {
  const rig = rigFor(skeleton), L = rig.legLength;
  const { x = 0, y = 0, z = 0 } = position;
  if (!['unassisted', 'thigh_push', 'armrest_push'].includes(assistance)) throw RangeError('Invalid assistance mode');
  if (!['rise', 'sit'].includes(direction)) throw RangeError('Expected direction rise or sit');
  duration ??= (direction === 'rise' ? 2 : 2.3) * Math.sqrt(L / .82);
  seatHeight ??= .53 * L;
  armrestHeight ??= .265 * L;
  armrestWidth ??= .64 * L;
  // Hands hold the front end of an armrest, the middle joints of the fingers just past the edge.
  const grip = armrestFront === undefined ? undefined : .064 * L, ahead = armrestFront === undefined ? .215 * L : armrestFront - grip;
  if (![x, y, z, yaw, duration, lean, ahead, seatHeight, armrestHeight, armrestWidth].every(Number.isFinite)
      || duration <= 0 || seatHeight < .38 * L || seatHeight > .72 * L || armrestHeight <= 0 || armrestWidth <= 0 || Math.abs(ahead) > .5 * L || lean < 25 || lean > 60)
    throw RangeError('Invalid chair dimensions, placement, lean or duration');
  const origin = new Vector3(x, y, z), facing = face(yaw);
  const point = (x, y, z) => new Vector3(x, y, z).applyQuaternion(facing).add(origin);
  const seat = point(0, seatHeight, -.41 * L);
  const armrests = {}, ankles = {};
  for (const side of sides) {
    armrests[side] = point(sign(side) * armrestWidth / 2, seatHeight + armrestHeight, ahead - .41 * L);
    ankles[side] = point(rig[side].offset.x, rig[side].height, 0);
  }
  return { origin, yaw, duration, direction, assistance, lean, seat, armrests, grip, ankles, legLength: L };
}

// A step of one foot on the floor, forward by a share from 0 to 1.
const step = (t, from, to, a, b) => ({ ahead: mix(from, to, ramp(t, a, b)), lift: Math.sin(Math.PI * clamp((t - a) / (b - a))) ** 2 });
// Rises quickly to 1 and fades slowly.
const give = (t, a, top, b) => ramp(t, a, top) * (1 - ramp(t, top, b));
// The way down, from 0 to 1: it quickens until the last few centimetres and
// is caught within the last .08 s.
function fall(x) {
  if (x <= 0 || x >= 1) return x > 0 ? 1 : 0;
  const w = .07, m = 1.2, low = 1 - m * w / 2;
  if (x > 1 - w) return 1 - m / (2 * w) * (1 - x) ** 2;
  const u = x / (1 - w);
  return low * u * u * (3 - 2 * u) - m * (1 - w) * u * u * (1 - u);
}

// Standing up and sitting down are two movements. They share no more than the
// two poses at their ends. `lean` and `shin` are in degrees here, `rise` goes
// from 0 on the seat to 1 upright, `sway` is to the left, in leg lengths.
const moves = {
  // The feet come back under the knees, the trunk swings forward and takes the
  // hips along. Knees and hips open together, the trunk is upright last.
  rise: (t, lean) => ({
    phase: t < off ? 'flexion_momentum' : t < .5 ? 'momentum_transfer' : t < .9 ? 'extension' : 'stabilization',
    seated: t <= off, rise: ramp(t, off, .82),
    shin: 8 + 13 * ramp(t, .16, .5) - 16.5 * ramp(t, .5, .86) + .8 * ramp(t, .86, 1),
    lean: 6 + (lean - 6) * ramp(t, .05, .38) - (lean + 1) * ramp(t, .4, .94) + ramp(t, .94, 1),
    nod: 0, sway: .016 * give(t, .62, .8, 1),
    left: step(t, 1, 0, .02, .15), right: step(t, 1, 0, .1, .23),
  }),
  // The hips go back and down with the trunk as a counterweight, land, and the
  // trunk gives under the landing. Then it comes up, the hips slide back and
  // the feet find their place.
  sit: (t, lean) => ({
    phase: t < .08 ? 'stabilization' : t < .45 ? 'extension' : t < on ? 'momentum_transfer' : 'flexion_momentum',
    seated: t >= on, rise: 1 - fall((t - .04) / (on - .04)),
    shin: 5.3 + 11.7 * ramp(t, .02, .4) - 5 * ramp(t, .4, on) - 4 * ramp(t, .7, .9),
    lean: (lean - 3) * ramp(t, 0, .5) + 4.5 * give(t, on - .01, on + .05, on + .24) - (lean - 9) * ramp(t, on + .06, .93),
    nod: 5 * give(t, on, on + .06, on + .24), sway: -.012 * give(t, .68, .78, .92),
    left: step(t, 0, 1, .82, .94), right: step(t, 0, 1, .72, .84),
  }),
};
// What the hands do: `rest` goes from the thigh to the armrest and `release`
// from the support to the free arm, which swings by `sweep`.
const holds = {
  rise: (t, assistance) => ({ settled: 1 - ramp(t, 0, .25), rest: assistance === 'armrest_push' ? ramp(t, .045, .24) : 0,
    release: assistance === 'unassisted' ? ramp(t, .37, .68) : ramp(t, .48, .75),
    sweep: ramp(t, .1, .42) * (1 - ramp(t, .48, .92)), excursion: .24 }),
  sit: (t, assistance) => ({ settled: ramp(t, .78, 1), rest: assistance === 'armrest_push' ? 1 - ramp(t, .74, .93) : 0,
    release: 1 - (assistance === 'unassisted' ? ramp(t, .2, on) : assistance === 'thigh_push' ? ramp(t, .14, .48) : ramp(t, .1, .42)),
    sweep: ramp(t, .06, .4) * (1 - ramp(t, .42, .8)), excursion: .24 }),
};
function timing({ direction, assistance, lean: most }, t) {
  const { shin, lean, nod, ...rest } = moves[direction](t, most);
  // The hands of a person are never quite together.
  const hands = { left: holds[direction](clamp(t + .008), assistance), right: holds[direction](clamp(t - .008), assistance) };
  return { ...rest, shin: shin * degree, lean: lean * degree, nod: nod * degree, hands };
}

function lowerBody(skeleton, rig, plan, motion) {
  const { yaw, ankles, seat, origin, legLength: L } = plan;
  const facing = face(yaw), forward = Z.clone().applyQuaternion(facing), across = X.clone().applyQuaternion(facing);
  const a = (rig.left.a + rig.right.a) / 2, b = L - a;
  const pelvis = rig.pelvis.b, inverse = new Matrix4().copy(pelvis.parent.matrixWorld).invert();
  const center = new Vector3(), feet = {};

  function frame({ shin, lean, nod, rise }) {
    const orientation = facing.clone().multiply(rotation(X, .56 * lean - .09 * (1 - rise)));
    const offset = rig.left.offset.clone().lerp(rig.right.offset, .5).applyQuaternion(orientation);
    const kneeY = (ankles.left.y + ankles.right.y) / 2 + b * Math.cos(shin);
    const chest = facing.clone().multiply(rotation(X, 1.08 * lean));
    setWorld(rig.pelvis, orientation);
    rig.spine.forEach((link, i) => setWorld(link, orientation.clone().slerp(chest, (i + 1) / rig.spine.length)));
    if (rig.neck) setWorld(rig.neck, facing.clone().multiply(rotation(X, .62 * lean)));
    if (rig.head) setWorld(rig.head, facing.clone().multiply(rotation(X, .28 * lean + nod)));
    function place(hipY) {
      const dz = Math.sqrt(Math.max(0, a * a - (hipY - kneeY) ** 2));
      center.copy(origin).addScaledVector(forward, b * Math.sin(shin) - dz).addScaledVector(across, motion.sway * L).setY(hipY).sub(offset);
      pelvis.position.copy(center).applyMatrix4(inverse);
      for (const side of sides) {
        const leg = rig[side];
        const hip = leg.offset.clone().applyQuaternion(orientation).add(center);
        const { ahead, lift } = motion[side], ankle = ankles[side].clone().addScaledVector(forward, .12 * L * ahead).addScaledVector(Y, .016 * L * lift);
        feet[side] = { hip, ankle, yaw, pitch: 0, toeBend: 0, planted: !lift, patch: 'flat' };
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
    const { place } = frame(motion.rise ? timing(plan, plan.direction === 'rise' ? off : on) : motion);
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
  const { rest, release, settled, sweep, excursion } = motion.hands[side];
  const { assistance, legLength: L } = plan;
  const arm = rig[side], dir = sign(side);
  if (!arm.hand.normal) throw new Error('Palm contact requires index, middle and pinky joints');
  // Hands that come to the lap on their own land there softly.
  const settling = plan.direction === 'sit' && assistance === 'unassisted';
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

  // Over hands on the thighs the elbows go out as the trunk comes down.
  const out = .42 * ramp(motion.lean, 8 * degree, 32 * degree);
  const support = rail => {
    const hand = restHand(skeleton, side, chain, clothes, { feet: body.feet, length: L, rail: rail && plan.armrests[side], front: rail ? plan.grip : undefined, out: rail ? 0 : out, settled });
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
  // From the lap it leaves upwards, from an armrest round the outside of a coat.
  const away = thigh ? roundThigh(start, chain) : Y.clone().addScaledVector(across, mix(.4, 2.5, rest)).normalize();
  const lift = (thigh ? away : Y).clone().multiplyScalar(L * height).addScaledVector(Y, L * .08 * Math.sin(Math.PI * rest));
  // Turn the palm and drape the fingers ahead of wrist contact.
  const position = letGo(skeleton, side, chain, clothes, start, { release, under: Math.max(release, rest * (1 - rest)), target, away, lift,
    turned: settling ? release ** 3 : release, palm: settling && rotation(across, -dir * .18 * Math.sin(Math.PI * release)) });
  return { position, contact: null, gap: null, release };
}

export function evaluateSitToStandPose(skeleton, plan, seconds) {
  if (!Number.isFinite(seconds)) throw TypeError('Expected time in seconds');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  const time = clamp(seconds, 0, plan.duration);
  const motion = timing(plan, time / plan.duration);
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
  return { time, phase: motion.phase, seated: motion.seated, pelvis: body.center,
    feet: body.feet, hands, trunkLean: motion.lean, ankleDorsiflexion: motion.shin };
}
