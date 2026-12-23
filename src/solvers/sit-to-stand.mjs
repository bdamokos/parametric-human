// Seekable chair transfers. Time in seconds, positions in world metres.
// The foot midpoint and heading are shared by both ends of the motion.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { handModel, syncHelpers } from '../shared/hand-model.mjs';
import { hang, solveArmClearance } from '../shared/arm-clearance.mjs';
import { clamp, degree, sign, smooth } from './footstep-plan.mjs';
import { X, Y, Z, sides, rotation, face, rigFor, setWorld, carryArm, poseLeg } from './locomotion-rig.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { solveFingerGrasp } from './hand-ik.mjs';
import { seatBottom, thighSurface, patchGap } from './seat-contact.mjs';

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
  duration ??= 1.8 * Math.sqrt(L / .82);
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
    ankles[side] = point(rig[side].offset.x, rig[side].height, 0);
  }
  return { origin, yaw, duration, direction, assistance, seat, armrests, ankles, legLength: L };
}

function timing(t) {
  const phase = t < seatOff ? 'flexion_momentum' : t < transferEnd ? 'momentum_transfer'
    : t < upright ? 'extension' : 'stabilization';
  const rise = ramp(t, seatOff, upright);
  // Shins keep advancing after seat-off. The hips then extend while
  // the ankles return towards neutral, settling with a small recoil.
  const shin = 8 + 14 * ramp(t, .11, transferEnd) - 17.5 * ramp(t, transferEnd, upright)
    + .8 * ramp(t, upright, 1);
  const lean = 6 + 37 * ramp(t, 0, .39) - 44 * ramp(t, .39, upright) + ramp(t, upright, 1);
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
    const { place } = frame(motion.rise ? timing(seatOff) : motion);
    for (let i = 0; i < 10; i++) {
      place(height);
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

function palmFrame(link, direction, normal) {
  const basis = (a, b) => new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(a, b, a.clone().cross(b)));
  return basis(direction, normal).multiply(basis(down, link.normal).invert());
}

// Aim each segment from its free-swing rotation. The forearm shares
// pronation with the hand instead of putting the full twist at the wrist.
function reach({ skeleton, side, arm, shoulder, across, dir, a, b, free, forearm }, target, palm, release) {
  const axis = target.clone().sub(shoulder);
  const d = clamp(axis.length(), Math.abs(a - b) + 1e-6, a + b - 1e-6);
  axis.normalize();
  const along = (a * a + d * d - b * b) / (2 * d);
  // Interpolate the elbow hinge, not the projected elbow. The latter
  // vanishes when the hand passes directly under the shoulder.
  const hinge = across.clone().multiplyScalar(dir).lerp(X.clone().applyQuaternion(free), release);
  const back = hinge.cross(axis).normalize();
  const outward = back.clone().addScaledVector(axis.clone().cross(back), .55 * dir * (1 - release)).normalize();
  const elbow = shoulder.clone().addScaledVector(axis, along)
    .addScaledVector(outward, Math.sqrt(Math.max(0, a * a - along * along)));
  const wrist = shoulder.clone().addScaledVector(axis, d);
  const aim = (frame, from, to) => new Quaternion().setFromUnitVectors(
    down.clone().applyQuaternion(frame), to.clone().sub(from).normalize()).multiply(frame);
  setWorld(arm.arm, aim(free, shoulder, elbow));
  shoulderGirdle(skeleton).drive(side);
  const lower = aim(forearm, elbow, wrist);
  setWorld(arm.forearm, lower.slerp(aim(palm, elbow, wrist), .72 * (1 - release)));
  setWorld(arm.hand, palm);
  arm.hand.b.updateWorldMatrix(true, true);
  return wrist;
}

const digits = ['thumb', 'index', 'middle', 'ring', 'pinky'];
// How far the fingers fan out on a support, in radians towards the little
// finger, so that each lies beside the next. On the way from one hold to
// another they open further, in degrees, because they bend at different rates.
const fan = [0, -.055, -.015, .08, .14], parting = [0, 1.5, 1.5, -3, -4.5];

// The palm and distal pads do not lie in a plane. Start with a relaxed
// arch, then close each ray independently until the first skin contact.
// The middle segment acts as a stop on a convex thigh. Where the root of a
// digit lands first, it stays there and the outer two joints close on.
function drapeFingers(skeleton, side, surface, rail, correct, length) {
  const angles = (rail ? [17, 3, 1, 3, 6] : [37, 18, 8, 11, 16]).map(v => v * degree);
  const limits = digits.map((_, i) => [-.18, i ? 1.05 : 1.26]);
  const top = limits.map(([, high]) => high), rests = digits.map(() => Infinity);
  const keys = digits.map(d => [1, 2, 3].map(j => d + '_0' + j + '_' + side[0]));
  const dir = sign(side), tips = digits.map(() => 0);
  let palmGap;
  const close = () => solveFingerGrasp(skeleton, side, { type: 'opposed', directions: angles.flatMap((angle, i) => [0, 1, 2].map(j => {
    const flex = (j ? angle : Math.min(angle, rests[i])) + (i ? [0, 16, 24][j] : [-4, 8, 18][j]) * degree + (j === 2 ? tips[i] : 0);
    const spread = dir * (i ? fan[i] : -[.56, .28, .08][j]);
    return [Math.sin(spread) * Math.cos(flex), -Math.sin(flex), Math.cos(spread) * Math.cos(flex)];
  })) });
  for (let k = 0; k < 12; k++) {
    close();
    // Closing a finger also moves the skin around its knuckle. Re-seat
    // the palm before narrowing the final angular bounds.
    palmGap = correct();
    let done = true;
    for (let i = 0; i < digits.length; i++) {
      const [root, ...outer] = keys[i].map(key => patchGap(skeleton, key, surface));
      let gap = Math.min(...outer);
      if (rests[i] === Infinity) {
        if (root < .001 && gap > .001) {
          rests[i] = angles[i] + Math.min(0, root) / (.05 * length);
          limits[i][1] = top[i];
        } else gap = Math.min(root, gap);
      }
      if (Math.abs(gap) < .00004 || !Number.isFinite(gap)) continue;
      limits[i][gap > 0 ? 0 : 1] = angles[i];
      const [lo, hi] = limits[i];
      // The gap divided by finger length estimates a small correction
      // in radians. Fall back to bisection when it would overshoot.
      const estimate = angles[i] + gap / (.095 * length);
      angles[i] = lo < estimate && estimate < hi ? estimate : (lo + hi) / 2;
      done = false;
    }
    if (done) break;
  }
  // Where the middle segment stopped a finger, its end joint closes on.
  for (let k = 0; k < 8; k++) {
    const gaps = keys.map(key => patchGap(skeleton, key[2], surface));
    if (gaps.every((gap, i) => !Number.isFinite(gap) || Math.abs(gap) < .00005 || gap < 0 && !tips[i])) break;
    gaps.forEach((gap, i) => {
      if (Number.isFinite(gap)) tips[i] = Math.min(.8, Math.max(0, tips[i] + gap / (.025 * length)));
    });
    close();
  }
  return palmGap;
}

// Solve the two support poses before blending them. Rays cast from a
// travelling wrist can miss the edge of a thigh and snap to the other leg.
function supportHand(skeleton, rig, side, plan, motion, body) {
  const { t } = motion;
  const { assistance, legLength: L } = plan;
  const { feet, facing, forward } = body;
  const arm = rig[side], { hip, knee } = feet[side], dir = sign(side);
  if (!arm.hand.normal) throw new Error('Palm contact requires index, middle and pinky joints');
  const a = rig.scale * arm.forearm.b.position.length(), b = rig.scale * arm.hand.b.position.length();
  const across = X.clone().applyQuaternion(facing).multiplyScalar(dir);
  const rest = assistance === 'armrest_push' ? ramp(t, .045, .235) : 0;
  // A descending trunk needs less counterbalance. Bring the hands in
  // before the hips touch down, then let the elbows fold as the lap rises.
  const settling = plan.direction === 'sit' && assistance === 'unassisted';
  const release = settling ? ramp(t, .025, .695)
    : assistance === 'unassisted' ? ramp(t, .055, .38) : ramp(t, .46, .71);
  const excursion = settling ? .32 : assistance === 'unassisted' ? .67 : .24;
  const sweep = settling ? ramp(t, .18, .52) * (1 - ramp(t, .53, .88))
    : ramp(t, .06, .36) * (1 - ramp(t, .42, .88));
  const swung = share => facing.clone().multiply(rotation(Z, dir * (hang.abduct + .1 * share)))
    .multiply(rotation(X, hang.back - excursion * share)).multiply(rotation(Y, -dir * hang.roll));
  const free = swung(sweep);
  // A hand on a support holds the arm back, so the shoulder joins the swing
  // as the hand lets go.
  carryArm(skeleton, side, arm.arm, swung(sweep * release));
  const shoulder = at(arm.arm.b);
  const freeWrist = shoulder.clone().addScaledVector(down.clone().applyQuaternion(free), a);
  const forearm = free.clone().multiply(rotation(X, -hang.flex - .21 * sweep)).multiply(rotation(Y, dir * hang.supinate));
  freeWrist.addScaledVector(down.clone().applyQuaternion(forearm), b);
  const freeHand = forearm.clone().multiply(rotation(X, hang.wrist)).multiply(rotation(Y, dir * hang.hand));
  if (release === 1) {
    setWorld(arm.forearm, forearm);
    setWorld(arm.hand, freeHand);
    solveFingerGrasp(skeleton, side, 'relaxed');
    return { position: at(arm.hand.b), contact: null, gap: null, release };
  }

  const chain = { skeleton, side, arm, shoulder, across, dir, a, b, free, forearm };
  function support(rail) {
    const tangent = rail ? forward : knee.clone().sub(hip).normalize();
    const normal = Y.clone().projectOnPlane(tangent).normalize();
    const target = rail ? plan.armrests[side].clone().addScaledVector(forward, -.055 * L)
      : hip.clone().lerp(knee, .46);
    // Keep the intended support on the rail as the rising shoulder
    // moves beyond it. The arm is clamped only in the final reach.
    let position;
    const surface = rail ? p => p.y - plan.armrests[side].y - (position ? position.y - target.y : 0)
      : thighSurface(skeleton, target, normal, L);
    const depth = surface(target);
    target.addScaledVector(normal, .027 * L - (Number.isFinite(depth) ? depth : -.105 * L));
    const palm = palmFrame(arm.hand, tangent, normal.clone().negate());
    // The hand lies a little across the thigh, so the fingers close over its
    // inner side.
    if (!rail) palm.premultiply(rotation(normal, -dir * .2)).premultiply(rotation(across, dir * .177)).premultiply(rotation(tangent, -dir * .1));
    position = reach(chain, target, palm, 0);
    const correct = () => {
      let gap = patchGap(skeleton, side[0], surface);
      for (let i = 0; i < 4 && Number.isFinite(gap) && Math.abs(gap) > .00001; i++) {
        target.addScaledVector(normal, -gap);
        position = reach(chain, target, palm, 0);
        gap = patchGap(skeleton, side[0], surface);
      }
      return gap;
    };
    const gap = drapeFingers(skeleton, side, surface, rail, correct, L);
    const supported = Math.abs(gap) < .001 && position.distanceTo(target) < .001;
    const contact = supported ? (rail ? 'armrest' : 'thigh') : null;
    const measured = rail ? gap + position.y - target.y : gap;
    return { position: rail && release ? target : position, palm, contact, gap: Number.isFinite(measured) ? measured : null };
  }

  const start = support(rest === 1);
  if (!release && (rest === 0 || rest === 1))
    return { position: start.position, contact: start.contact, gap: start.gap };

  const joints = [];
  arm.hand.b.traverse(b => { if (b.isBone && b !== arm.hand.b) joints.push(b); });
  const capture = () => joints.map(b => b.quaternion.clone());
  const model = handModel(skeleton, side);
  const blend = (from, weight) => {
    joints.forEach((b, i) => b.quaternion.slerp(from[i], 1 - weight));
    const open = 4 * weight * (1 - weight) * degree;
    digits.forEach((digit, i) => {
      const spread = parting[i] && model.find[digit + '.spread'];
      if (!spread) return;
      const { bone, post } = model.hinges[spread.hinge];
      bone.quaternion.multiply(post.clone().invert()).multiply(rotation(Z, spread.sense * open * parting[i])).multiply(post);
    });
    syncHelpers(model.hinges);
    arm.hand.b.updateMatrixWorld(true);
  };
  if (rest > 0 && rest < 1) {
    const held = capture(), end = support(true);
    start.position.lerp(end.position, rest);
    start.palm.slerp(end.palm, rest);
    blend(held, rest);
  }
  // Turn the palm and drape the fingers ahead of wrist contact.
  const handRelease = settling ? release ** 3 : release;
  if (release > 0) {
    const held = capture();
    solveFingerGrasp(skeleton, side, 'relaxed');
    blend(held, handRelease);
  }
  if (settling) {
    // Soft lower bound at lap height. A dangling wrist can otherwise
    // dip below the knee while the torso is still leaning forwards.
    const delta = freeWrist.y - start.position.y;
    freeWrist.y += ramp(1 - release, 0, .14) * .5 * (Math.hypot(delta, .045 * L) - delta);
  }
  const target = start.position.lerp(freeWrist, release);
  const lift = settling ? .029 : assistance === 'thigh_push' ? .065 : .16;
  const clearance = settling ? 1 - (2 * release - 1) ** 4 : Math.sin(Math.PI * release);
  target.y += L * (.08 * Math.sin(Math.PI * rest) + lift * clearance);
  const palm = start.palm.slerp(freeHand, handRelease);
  if (settling) palm.premultiply(rotation(across, -dir * .18 * Math.sin(Math.PI * release)));
  const position = reach(chain, target, palm, release);
  return { position, contact: null, gap: null, release };
}

export function evaluateSitToStandPose(skeleton, plan, seconds) {
  if (!Number.isFinite(seconds)) throw TypeError('Expected time in seconds');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  const time = clamp(seconds, 0, plan.duration);
  const u = time / plan.duration;
  const motion = timing(plan.direction === 'rise' ? u : 1 - u);
  const body = lowerBody(skeleton, rig, plan, motion);
  const hands = {};
  for (const side of sides) hands[side] = supportHand(skeleton, rig, side, plan, motion, body);
  // A released arm clears the clothes and ends at its rest pose. The hands
  // meet the lap from above, so contact at the sides eases in as they leave.
  const free = side => Math.sqrt(ramp(hands[side].release ?? 0, 0, 1));
  solveArmClearance(skeleton, { left: free('left'), right: free('right') });
  for (const side of sides) {
    if (hands[side].release) hands[side].position = at(rig[side].hand.b);
    delete hands[side].release;
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { time, phase: motion.phase, seated: motion.t <= seatOff, pelvis: body.center,
    feet: body.feet, hands, trunkLean: motion.lean, ankleDorsiflexion: motion.shin };
}
