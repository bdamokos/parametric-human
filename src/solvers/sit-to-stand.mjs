// Seekable chair transfers. Time in seconds, positions in world metres.
// The foot midpoint and heading are shared by both ends of the motion.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { hang, solveArmClearance } from '../shared/arm-clearance.mjs';
import { drapes } from '../shared/cloth.mjs';
import { clamp, degree, sign, smooth } from './footstep-plan.mjs';
import { X, Y, Z, sides, rotation, face, rigFor, setWorld, poseLeg } from './locomotion-rig.mjs';
import { solveFingerGrasp } from './hand-ik.mjs';
import { armOutline, clothedBody, patchGap, seatBottom } from './seat-contact.mjs';

const at = b => b.getWorldPosition(new Vector3());
const down = new Vector3(0, -1, 0);
const ramp = (t, a, b) => smooth((t - a) / (b - a));
const mix = (a, b, u) => a + (b - a) * u;
const seatOff = .33, transferEnd = .47, upright = .86;
// Where a hand rests between the hip and the knee.
const lapReach = .62;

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
function reach({ arm, shoulder, across, dir, a, b, free, forearm, swing }, target, palm, release) {
  const axis = target.clone().sub(shoulder);
  const d = clamp(axis.length(), Math.abs(a - b) + 1e-6, a + b - 1e-6);
  axis.normalize();
  const along = (a * a + d * d - b * b) / (2 * d);
  // Interpolate the elbow hinge, not the projected elbow. The latter
  // vanishes when the hand passes directly under the shoulder.
  const hinge = across.clone().multiplyScalar(dir).lerp(X.clone().applyQuaternion(free), release);
  const back = hinge.cross(axis).normalize();
  const out = Math.atan(.55 * (1 - release)) + swing;
  const outward = back.clone().multiplyScalar(Math.cos(out)).addScaledVector(axis.clone().cross(back), dir * Math.sin(out));
  const elbow = shoulder.clone().addScaledVector(axis, along)
    .addScaledVector(outward, Math.sqrt(Math.max(0, a * a - along * along)));
  const wrist = shoulder.clone().addScaledVector(axis, d);
  const aim = (frame, from, to) => new Quaternion().setFromUnitVectors(
    down.clone().applyQuaternion(frame), to.clone().sub(from).normalize()).multiply(frame);
  setWorld(arm.arm, aim(free, shoulder, elbow));
  const lower = aim(forearm, elbow, wrist);
  setWorld(arm.forearm, lower.slerp(aim(palm, elbow, wrist), .72 * (1 - release)));
  setWorld(arm.hand, palm);
  // The bones that share the twist of an arm branch off above the hand.
  arm.arm.b.updateWorldMatrix(true, true);
  return wrist;
}

// Keep the greatest need of two points, or of one with less weight.
function note(need, alone, value) {
  need[0] = Math.max(need[0], Math.min(value, need[1]), alone * value);
  need[1] = Math.max(need[1], value);
}

// Turn the elbow out about the line from shoulder to wrist until the forearm
// and its sleeve clear the trunk and the lap. What lies too near the wrist for
// that raises it instead, as does the hand itself where it is on its way.
const widest = 1.35;
function clearArm(skeleton, chain, clothes, side, away, place, moving, share, most = Infinity) {
  let position = place(0);
  if (!share) return position;
  const outline = armOutline(skeleton, side[0]), line = new Vector3(), q = new Vector3(), { across, shoulder, dir } = chain;
  const ways = [[1, 0, 0], [.7, .7, 0], [0, 1, 0], [.7, 0, .7], [.7, 0, -.7], [0, .8, .6], [0, .2, 1], [-.5, .85, 0]].map(([x, y, z]) =>
    across.clone().multiplyScalar(x).addScaledVector(Y, y).addScaledVector(chain.forward, z).normalize());
  ways.push(away);
  const inside = clothes.inside(ways, away);
  let raise = 0, searched = 0;
  for (let pass = 0; pass < 14; pass++) {
    const marks = outline.marks();
    if (!marks.length) break;
    line.subVectors(position, shoulder).normalize();
    // A single point can catch on the edge of a fold. It counts from 4 mm on,
    // two of them count in full.
    const turns = [0, 0], lifts = [0, 0], spent = smooth((raise / most - .6) / .4);
    for (const { p, hand } of marks) {
      if (hand && !moving) continue;
      const depth = inside(p);
      if (depth <= 0) continue;
      // How far a turn takes this point the way it has to go.
      const lever = hand ? 0 : dir * inside.way.dot(q.subVectors(p, shoulder).cross(line).negate());
      // Once the wrist is as high as it goes, the elbow does what it can.
      const near = (1 - smooth((lever - .05) / .05)) * (moving ? 1 : 1 - spent * smooth((lever - .01) / .02));
      const alone = Math.max(0, 1 - .004 / depth);
      if (near) note(lifts, alone, near * Math.min(inside.along(p), depth / Math.max(.35, inside.way.dot(away))));
      if (near < 1) note(turns, alone, (1 - near) * depth / Math.max(.08, lever));
    }
    const turn = turns[0], lift = lifts[0];
    if (turn < .002 && (lift < .0002 || raise === most)) {
      if (searched++ > 1 || !outline.search(inside, .002)) break;
      continue;
    }
    chain.swing = Math.min(widest, chain.swing + share * turn);
    raise = Math.min(most, raise + share * lift);
    position = place(raise);
  }
  return position;
}

const digits = ['thumb', 'index', 'middle', 'ring', 'pinky'];

// The palm and distal pads do not lie in a plane. Start with a relaxed
// arch, then close each ray independently until the first skin contact.
// The middle segment acts as a stop on a convex thigh. Where the root of a
// digit lands first, it stays there and the outer two joints close on.
function drapeFingers(skeleton, side, surface, rail, correct, length) {
  const angles = (rail ? [17, 3, 1, 3, 6] : [37, 18, 8, 11, 16]).map(v => v * degree);
  const limits = digits.map((_, i) => [-.18, i ? 1.05 : 1.26]);
  const top = limits.map(([, high]) => high), rests = digits.map(() => Infinity), tips = digits.map(() => 0);
  const keys = digits.map(d => [1, 2, 3].map(j => d + '_0' + j + '_' + side[0]));
  const dir = sign(side);
  let palmGap;
  for (let k = 0; k < 12; k++) {
    const directions = angles.flatMap((angle, i) => [0, 1, 2].map(j => {
      const flex = (j ? angle : Math.min(angle, rests[i])) + (i ? [0, 9, 14][j] : [-4, 6, 14][j]) * degree + (j === 2 ? tips[i] : 0);
      const spread = dir * (i ? (i - 2) * .045 : -[.95, .49, .21][j]);
      return [Math.sin(spread) * Math.cos(flex), -Math.sin(flex), Math.cos(spread) * Math.cos(flex)];
    }));
    solveFingerGrasp(skeleton, side, { type: 'opposed', directions });
    // Closing a finger also moves the skin around its knuckle. Re-seat
    // the palm before narrowing the final angular bounds.
    palmGap = correct();
    let done = true;
    for (let i = 0; i < digits.length; i++) {
      const [root, ...outer] = keys[i].map(key => patchGap(skeleton, key, surface));
      let gap = Math.min(...outer);
      if (rests[i] === Infinity) {
        if (root < .001 && gap > .0003) {
          rests[i] = angles[i] + Math.min(0, root) / (.05 * length);
          limits[i][1] = top[i];
        } else gap = Math.min(root, gap);
      }
      if (!Number.isFinite(gap)) continue;
      if (Math.abs(gap) < .00004) {
        // Past the round of the thigh the last joint curls on to it.
        if (outer[1] > .0003 && outer[1] < .02 && tips[i] < .5) {
          tips[i] = Math.min(.5, tips[i] + outer[1] / (.03 * length));
          done = false;
        }
        continue;
      }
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
  return palmGap;
}

// Solve the two support poses before blending them. Rays cast from a
// travelling wrist can miss the edge of a thigh and snap to the other leg.
function supportHand(skeleton, rig, side, plan, motion, body, clothes) {
  const { t } = motion;
  const { assistance, legLength: L } = plan;
  const { feet, facing, forward } = body;
  const arm = rig[side], { hip, knee } = feet[side], dir = sign(side);
  if (!arm.hand.normal) throw new Error('Palm contact requires index, middle and pinky joints');
  const shoulder = at(arm.arm.b);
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
  const free = facing.clone().multiply(rotation(Z, dir * (hang.abduct + .1 * sweep)))
    .multiply(rotation(X, hang.back - excursion * sweep)).multiply(rotation(Y, -dir * hang.roll));
  const freeWrist = shoulder.clone().addScaledVector(down.clone().applyQuaternion(free), a);
  const forearm = free.clone().multiply(rotation(X, -hang.flex - .21 * sweep)).multiply(rotation(Y, dir * hang.supinate));
  freeWrist.addScaledVector(down.clone().applyQuaternion(forearm), b);
  const freeHand = forearm.clone().multiply(rotation(X, hang.wrist)).multiply(rotation(Y, dir * hang.hand));
  if (release === 1) {
    setWorld(arm.arm, free);
    setWorld(arm.forearm, forearm);
    setWorld(arm.hand, freeHand);
    solveFingerGrasp(skeleton, side, 'relaxed');
    return { position: at(arm.hand.b), contact: null, gap: null, release };
  }

  const chain = { arm, shoulder, across, dir, a, b, free, forearm, forward, swing: 0 };
  function support(rail) {
    const tangent = rail ? forward : knee.clone().sub(hip).normalize();
    const normal = Y.clone().projectOnPlane(tangent).normalize();
    const target = rail ? plan.armrests[side].clone().addScaledVector(forward, -.055 * L)
      : hip.clone().lerp(knee, plan.along ?? lapReach).addScaledVector(across, .003 * L);
    // Keep the intended support on the rail as the rising shoulder
    // moves beyond it. The arm is clamped only in the final reach.
    let position;
    const surface = rail ? p => p.y - plan.armrests[side].y - (position ? position.y - target.y : 0)
      : clothes.thigh(target, normal, L);
    const settle = () => {
      const depth = surface(target);
      target.addScaledVector(normal, .027 * L - (Number.isFinite(depth) ? depth : -.105 * L));
    };
    settle();
    if (!rail) {
      // A belly on the lap sends the hands on towards the knees.
      const inside = clothes.inside([tangent], tangent), p = new Vector3();
      const deep = [0, -.03, -.05].map(inward => inside(p.copy(target).addScaledVector(normal, .03 * L).addScaledVector(tangent, -.06 * L).addScaledVector(across, inward * L)));
      target.addScaledVector(tangent, Math.min(.12 * L, Math.max(...deep)));
      settle();
    }
    const palm = palmFrame(arm.hand, tangent, normal.clone().negate());
    if (!rail) palm.premultiply(rotation(across, dir * .177)).premultiply(rotation(tangent, -dir * .212));
    position = reach(chain, target, palm, 0);
    let lifted = false;
    const correct = () => {
      let gap = patchGap(skeleton, side[0], surface);
      if (lifted) return gap;
      for (let i = 0; i < 4 && Number.isFinite(gap) && Math.abs(gap) > .00001; i++) {
        target.addScaledVector(normal, -gap);
        position = reach(chain, target, palm, 0);
        gap = patchGap(skeleton, side[0], surface);
      }
      return gap;
    };
    // The palm lands first. A thick cuff then holds the wrist off the lap, and
    // the hand tips forward on to its knuckles there.
    solveFingerGrasp(skeleton, side, 'relaxed');
    correct();
    const landed = target.clone(), flat = palm.clone(), span = at(arm.hand.b).distanceTo(at(arm.knuckle));
    // On a rail the hand moves out along with a wide coat.
    position = clearArm(skeleton, chain, clothes, side, rail ? across : normal, raise => {
      if (!rail) palm.copy(flat).premultiply(rotation(across, dir * raise / span));
      return reach(chain, target.copy(landed).addScaledVector(rail ? across : normal, raise), palm, 0);
    }, rail, 1, (rail ? .03 : .04) * L);
    lifted = !target.equals(landed);
    const gap = drapeFingers(skeleton, side, surface, rail, correct, L);
    const supported = Math.abs(gap) < (lifted ? .02 : .001) && position.distanceTo(target) < .001;
    const contact = supported ? (rail ? 'armrest' : 'thigh') : null;
    const measured = rail ? gap + position.y - target.y : gap;
    return { position: rail && release ? target : position, palm, contact, normal, swing: chain.swing, gap: Number.isFinite(measured) ? measured : null };
  }

  const start = support(rest === 1);
  if (!release && (rest === 0 || rest === 1))
    return { position: start.position, contact: start.contact, gap: start.gap };

  const joints = [];
  arm.hand.b.traverse(b => { if (b.isBone && b !== arm.hand.b) joints.push(b); });
  const capture = () => joints.map(b => b.quaternion.clone());
  const blend = (from, weight) => joints.forEach((b, i) => b.quaternion.slerp(from[i], 1 - weight));
  if (rest > 0 && rest < 1) {
    const held = capture(), end = support(true);
    start.position.lerp(end.position, rest);
    start.palm.slerp(end.palm, rest);
    start.swing = mix(start.swing, end.swing, rest);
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
  const lift = settling ? .029 : assistance === 'thigh_push' ? .10 : .16;
  const clearance = settling ? 1 - (2 * release - 1) ** 4 : Math.sin(Math.PI * release);
  target.y += L * .08 * Math.sin(Math.PI * rest);
  // Leaving the thigh, the hand goes round it to hang at the side.
  const away = assistance === 'thigh_push' ? start.normal.clone().addScaledVector(across, .8).normalize() : Y.clone().addScaledVector(across, .4).normalize();
  target.addScaledVector(assistance === 'thigh_push' ? away : Y, L * lift * clearance);
  const palm = start.palm.slerp(freeHand, handRelease);
  if (settling) palm.premultiply(rotation(across, -dir * .18 * Math.sin(Math.PI * release)));
  // The rest of the way the free arm clears the clothes by itself.
  chain.swing = start.swing * (1 - release);
  const position = clearArm(skeleton, chain, clothes, side, away,
    raise => reach(chain, target.clone().addScaledVector(away, raise), palm, release), true, 1 - ramp(release, .85, 1));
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
  // The hands meet the clothes as they lie at this moment.
  drapes.get(skeleton)?.();
  const clothes = clothedBody(skeleton), hands = {};
  for (const side of sides) hands[side] = supportHand(skeleton, rig, side, plan, motion, body, clothes);
  // A released arm clears the clothes and ends at its rest pose. The hands
  // leave the lap upwards, so contact at the sides eases in once they are past.
  const free = side => ramp(hands[side].release ?? 0, .55, 1);
  solveArmClearance(skeleton, { left: free('left'), right: free('right') });
  for (const side of sides) {
    if (hands[side].release) hands[side].position = at(rig[side].hand.b);
    delete hands[side].release;
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { time, phase: motion.phase, seated: motion.t <= seatOff, pelvis: body.center,
    feet: body.feet, hands, trunkLean: motion.lean, ankleDorsiflexion: motion.shin };
}

// Free hands of a seated figure rest on the thighs as they do at either end of
// a transfer. Call this with the clothes laid over the pose. Returns the sides
// that found a lap. A steep thigh, or one out of reach, has none.
export function restHands(skeleton, wanted = sides) {
  const rig = rigFor(skeleton), L = rig.legLength;
  rig.pelvis.b.updateWorldMatrix(true, true);
  const feet = {};
  for (const side of sides) feet[side] = { hip: at(rig[side].hip.b), knee: at(rig[side].knee.b) };
  const forward = feet.left.hip.clone().sub(feet.right.hip).cross(Y).normalize();
  const body = { feet, forward, facing: rotation(Y, Math.atan2(forward.x, forward.z)) };
  const clothes = clothedBody(skeleton);
  return wanted.filter(side => {
    const { hip, knee } = feet[side], { arm, forearm, hand } = rig[side], thigh = knee.clone().sub(hip);
    const length = rig.scale * (forearm.b.position.length() + hand.b.position.length()), shoulder = at(arm.b);
    // The wrist lies on top of the thigh. Nearer the hip than this, the belly
    // is in the way and the arm hangs.
    let along = lapReach + .6 * Math.max(0, thigh.y / thigh.length());
    while (along > .4 && hip.clone().addScaledVector(thigh, along).setY(hip.y + along * thigh.y + .11 * L).distanceTo(shoulder) > .97 * length) along -= .02;
    if (along <= .4 || Math.abs(thigh.normalize().y) > .55 || !hand.normal) return false;
    supportHand(skeleton, rig, side, { assistance: 'thigh_push', legLength: L, along }, { t: 0 }, body, clothes);
    return true;
  });
}
