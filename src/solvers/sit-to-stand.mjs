// Seekable chair transfers. Time in seconds, positions in world metres.
// The foot midpoint and heading are shared by both ends of the motion.
import { Matrix4, Vector3 } from 'three';
import { pregnancyAmounts, pregnancyOf } from '../shared/pregnancy.mjs';
import { hangArms, weighArms } from '../shared/arm-clearance.mjs';
import { drapes, seats } from '../shared/cloth.mjs';
import { armChain, carryShoulder, freeHand, freeWrist, heldFingers, lapReach, letGo, nearRail, nearThigh, offThigh, readHold, relaxFingers, restHand, roundThigh, writeHold } from '../shared/lap-hands.mjs';
import { finish, incomplete } from '../shared/pose-grid.mjs';
import { clothedBody, seatBottom } from '../shared/seat-contact.mjs';
import { createRandom, mixSeed } from '../shared/random.mjs';
import { keyOf } from '../shared/seeded.mjs';
import { clamp, degree, sign, smooth } from './footstep-plan.mjs';
import { X, Y, Z, sides, rotation, face, rigFor, setWorld, carryArm, poseLeg } from './locomotion-rig.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { typicalWalker } from './walker.mjs';

const at = b => b.getWorldPosition(new Vector3());
const ramp = (t, a, b) => smooth((t - a) / (b - a));
const mix = (a, b, u) => a + (b - a) * u;
// Standing up: the hips leave the seat at `off`. Sitting down: they land at `on`.
const off = .33, on = .58;

// What is somebody's own on any chair: a little more or less lean and haste, and the
// foot that goes first.
function habitsOf(seed) {
  if (seed === undefined) return { lean: 0, pace: 1, firstFoot: 'left' };
  const draw = createRandom(mixSeed(keyOf(seed), 30));
  return { lean: 7 * (draw() - .5), pace: 1 + .14 * (draw() - .5), firstFoot: draw() < .5 ? 'left' : 'right' };
}

// How somebody gets up, from what it costs them. `effort` is the share of the
// strength of the knees that rising without hands takes, about a third for a
// young adult on a chair. The knees work harder on a low seat.
const usual = .35;
function manage(walker, seed, L, knee, seatHeight, rests) {
  const { strength, weaker } = typicalWalker({ legLength: L, ...walker });
  const effort = .7 * Math.max(.3, 1 + 1.2 * (1 - seatHeight / knee)) / (strength * (1 + (weaker?.strength ?? 1)) / 2);
  // Some use their hands long before they must, and some only then.
  const habit = .14 * clamp(sampleMotorNoise(0, { seed, channel: 86 }).value, -2, 2), more = Math.min(effort, 1.3) - usual, need = Math.max(0, more);
  return { effort, need, lean: clamp(41 + 20 * more, 34, 58), pace: 1 + .3 * more + .5 * need * need, reach: lapReach + .18 * Math.min(1, need),
    assistance: rests && effort + habit > .5 ? 'armrest_push' : effort + habit > .6 ? 'thigh_push' : 'unassisted' };
}

export function planSitToStand({ skeleton, direction = 'rise', assistance, position = {}, yaw = 0, duration, lean, walker, seed,
  seatHeight, armrestHeight, armrestWidth, armrestFront }) {
  const rig = rigFor(skeleton), L = rig.legLength;
  seatHeight ??= .53 * L;
  if (seed !== undefined && !Number.isInteger(seed) && typeof seed !== 'string') throw RangeError('Expected seed as a whole number or string');
  const habits = habitsOf(seed), own = walker && manage(walker, seed ?? 0, L, rig.left.height + L - (rig.left.a + rig.right.a) / 2, seatHeight, [armrestHeight, armrestWidth, armrestFront].some(size => size !== undefined));
  assistance ??= own?.assistance ?? 'unassisted';
  lean ??= clamp((own?.lean ?? 41) + habits.lean, 25, 60);
  const { x = 0, y = 0, z = 0 } = position;
  if (!['unassisted', 'thigh_push', 'armrest_push'].includes(assistance)) throw RangeError('Invalid assistance mode');
  if (!['rise', 'sit'].includes(direction)) throw RangeError('Expected direction rise or sit');
  // Slower with a belly, the feet a little further apart.
  const weeks = pregnancyOf(skeleton), carried = pregnancyAmounts(weeks);
  duration ??= (direction === 'rise' ? 2 : 2.3) * Math.sqrt(L / .82) * (own?.pace ?? 1) * habits.pace * (carried?.sitting.durationScale ?? 1);
  armrestHeight ??= .265 * L;
  armrestWidth ??= .64 * L;
  // Hands hold the front end of an armrest, the middle joints of the fingers just past the edge.
  const grip = armrestFront === undefined ? undefined : .064 * L, ahead = armrestFront === undefined ? .215 * L : armrestFront - grip;
  if (![x, y, z, yaw, duration, lean, ahead, seatHeight, armrestHeight, armrestWidth].every(Number.isFinite)
      || duration <= 0 || armrestHeight <= 0 || armrestWidth <= 0 || Math.abs(ahead) > .5 * L || lean < 25 || lean > 60)
    throw RangeError('Invalid chair dimensions, placement, lean or duration');
  if (seatHeight < .38 * L || seatHeight > .72 * L)
    throw RangeError(`Choose a seatHeight from ${Math.ceil(38 * L) / 100} to ${Math.floor(72 * L) / 100} m for this person`);
  const origin = new Vector3(x, y, z), facing = face(yaw);
  const point = (x, y, z) => new Vector3(x, y, z).applyQuaternion(facing).add(origin);
  const seat = point(0, seatHeight, -.41 * L);
  const armrests = {}, ankles = {};
  for (const side of sides) {
    armrests[side] = point(sign(side) * armrestWidth / 2, seatHeight + armrestHeight, ahead - .41 * L);
    ankles[side] = point(rig[side].offset.x + sign(side) * .5 * (carried?.gait.stanceWidthAdd ?? 0), rig[side].height, 0);
  }
  return { origin, yaw, duration, direction, assistance, lean, seat, armrests, grip, ankles, legLength: L, firstFoot: habits.firstFoot, ...weeks && { pregnancy: weeks },
    need: own?.need ?? 0, reach: own && assistance === 'thigh_push' ? own.reach : lapReach, ...own && { effort: own.effort } };
}

// Raise the heel over the planted toes, move the whole foot, then set the
// heel down and roll to flat. The other sole stays on the floor.
function step(t, from, to, a, b) {
  const u = clamp((t - a) / (b - a)), travel = ramp(u, .22, .82);
  return {
    ahead: mix(from, to, travel),
    lift: .019 * (4 * travel * (1 - travel)) ** 2,
    pitch: degree * (-5 * give(u, 0, .22, .57) + 3 * give(u, .52, .82, 1)),
  };
}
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
  }),
};
// What the hands do: `rest` goes from where they lie on the lap to where they
// push, on the armrest or nearer the knee, and `release` from there to the free
// arm, which swings by `sweep`. Who finds it hard pushes for longer, and
// the hands slide back up the thighs as the trunk takes the shoulders along.
const holds = {
  rise: (t, { assistance, reach, need }) => ({ settled: 1 - ramp(t, 0, .25), rest: assistance === 'armrest_push' ? ramp(t, .045, .24) : reach > lapReach ? ramp(t, .03, .22) : 0,
    release: assistance === 'unassisted' ? ramp(t, .37, .68) : ramp(t, .48 + (assistance === 'armrest_push' ? .08 : .14) * need, .75 + .12 * need),
    sweep: ramp(t, .1, .42) * (1 - ramp(t, .48, .92)), excursion: .24, along: mix(reach, lapReach, ramp(t, off, .62)) }),
  sit: (t, { assistance, reach, need }) => ({ settled: ramp(t, .78, 1), rest: assistance === 'armrest_push' ? 1 - ramp(t, .74, .93) : reach > lapReach ? 1 - ramp(t, .74, .93) : 0,
    release: 1 - (assistance === 'unassisted' ? ramp(t, .2, on) : assistance === 'thigh_push' ? ramp(t, .14 - .06 * need, .48 - .06 * need) : ramp(t, .1, .42)),
    sweep: ramp(t, .06, .4) * (1 - ramp(t, .42, .8)), excursion: .24, along: reach }),
};
function timing(plan, t) {
  const { direction, lean: most, firstFoot = 'left', pregnancy } = plan, { shin, lean, nod, ...rest } = moves[direction](t, most), rising = direction === 'rise';
  // The trunk comes less far forward with a belly, so that it clears the thighs.
  const ease = pregnancyAmounts(pregnancy)?.sitting.trunkLeanScale ?? 1;
  const first = rising ? step(t, 1, 0, .008, .148) : step(t, 0, 1, .66, .824);
  const second = rising ? step(t, 1, 0, .105, .244) : step(t, 0, 1, .807, .97);
  // The foot that comes back first goes forward last.
  const [left, right] = (firstFoot === 'left') === rising ? [first, second] : [second, first];
  // The hands of a person are never quite together.
  const hands = { left: holds[direction](clamp(t + .008), plan), right: holds[direction](clamp(t - .008), plan) };
  // `dip` lowers the feet and all that rests on them, as when somebody slides off a high bed.
  return { ...rest, drop: plan.dip?.(t) ?? 0, shin: shin * degree, lean: lean * ease * degree, still: 6 * ease * degree, nod: nod * degree, hands, left, right };
}

function lowerBody(skeleton, rig, plan, motion) {
  const { yaw, ankles, seat, soft, origin, legLength: L } = plan;
  const facing = face(yaw), forward = Z.clone().applyQuaternion(facing), across = X.clone().applyQuaternion(facing);
  const a = (rig.left.a + rig.right.a) / 2, b = L - a;
  const pelvis = rig.pelvis.b, inverse = new Matrix4().copy(pelvis.parent.matrixWorld).invert();
  const center = new Vector3(), feet = {};

  function frame({ shin, lean, nod, rise, drop }) {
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
      center.copy(origin).addScaledVector(forward, b * Math.sin(shin) - dz).addScaledVector(across, motion.sway * L).setY(hipY - drop).sub(offset);
      pelvis.position.copy(center).applyMatrix4(inverse);
      for (const side of sides) {
        const leg = rig[side];
        const hip = leg.offset.clone().applyQuaternion(orientation).add(center);
        const { ahead, lift, pitch } = motion[side], toeBend = pitch < 0 ? leg.toes(-pitch) : 0;
        const ankle = ankles[side].clone().addScaledVector(forward, .12 * L * ahead).addScaledVector(Y, L * lift - drop);
        if (pitch && leg.sole) {
          const support = leg.sole(pitch, toeBend);
          ankle.addScaledVector(forward, support.forward).y += support.height - leg.height;
        } else if (pitch) {
          const pivot = pitch < 0 ? leg.ball : leg.heel;
          const offset = pivot.clone().sub(pivot.clone().applyQuaternion(rotation(X, -pitch)));
          ankle.addScaledVector(forward, offset.z).y += offset.y;
        }
        feet[side] = { hip, ankle, yaw, pitch, toeBend, planted: !lift, patch: lift ? null : pitch < 0 ? 'ball' : pitch > 0 ? 'heel' : 'flat' };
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
  seats.delete(skeleton);
  if (motion.rise < 1) {
    const { place } = frame(motion.rise ? timing(plan, plan.direction === 'rise' ? off : on) : motion);
    const dress = drapes.get(skeleton);
    let below, above, gapBelow, gapAbove;
    for (let i = 0; i < 16; i++) {
      place(height);
      dress?.sit();
      const gap = seatBottom(skeleton, seat, forward, L, soft) - seat.y;
      if (!Number.isFinite(gap) || Math.abs(gap) < .00001 || i === 15) break;
      if (gap < 0) { below = height; gapBelow = gap; }
      else { above = height; gapAbove = gap; }
      // At the front rim, a small change in hip height also moves the thigh
      // across the edge. Keep the two sides of the contact once they are found.
      height = below !== undefined && above !== undefined
        ? mix(below, above, clamp(-gapBelow / (gapAbove - gapBelow), .12, .88))
        : height - clamp(gap, -.05 * L, .05 * L);
    }
  }
  if (motion.rise > 0) {
    const { place, kneeY } = frame(motion);
    const seated = Math.acos(clamp((height - kneeY) / a, -.95, .95));
    place(kneeY + a * Math.cos(mix(seated, 5.6 * degree, motion.rise)));
  }
  if (motion.rise < 1 && !soft) seats.set(skeleton, { at: seat, forward, depth: .24 * L, width: .28 * L });
  return { center, feet, forward, facing };
}

// What the hands found at some moments of a movement, as plain numbers: the hold
// on the thigh and on the armrest, how far it is off, and the way of the arm
// round the clothes. A list has four moments, two before and two after.
const blendRow = ([a, b, c, d], u) => b.map((_, i) => b[i] + u / 2 * (c[i] - a[i] + u * (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i] + u * (3 * (b[i] - c[i]) + d[i] - a[i]))));
// Both signs of a quaternion are the same turn.
function blendHold(rows, u) {
  const near = rows[1], held = blendRow(rows.map(row => row.map((value, i) => {
    if (i < 3 || i === 7) return value;
    const k = i < 7 ? 3 : i - i % 4;
    return near[k] * row[k] + near[k + 1] * row[k + 1] + near[k + 2] * row[k + 2] + near[k + 3] * row[k + 3] < 0 ? -value : value;
  })), u);
  for (let k = 3; k < held.length; k += k === 3 ? 5 : 4) {
    const length = Math.hypot(held[k], held[k + 1], held[k + 2], held[k + 3]);
    for (let i = k; i < k + 4; i++) held[i] /= length;
  }
  return held;
}
// A moment without the hold takes that of the next one which has it.
function between(moments, side, u) {
  const found = {};
  for (const name of ['lap', 'push', 'way']) {
    const row = moments.map(moment => moment[side][name]);
    row[1] ??= row[2];
    row[2] ??= row[1];
    if (!row[1]) continue;
    row[0] ??= row[1];
    row[3] ??= row[2];
    if (name === 'way') {
      const [height, turn] = blendRow(row, u);
      found.way = { known: true, height: Math.max(0, height), turn };
    } else found[name] = { held: blendHold(row.map(({ held }) => held), u), gap: mix(row[1].gap, row[2].gap, u), contact: row[u < .5 ? 1 : 2].contact };
  }
  return found;
}

// Solve the two support poses before blending them. Rays cast from a
// travelling wrist can miss the edge of a thigh and snap to the other leg.
// `felt` is what was found for this moment. Else the hand feels for the
// clothes itself and leaves in `note` what it finds.
function supportHand(skeleton, rig, side, plan, motion, body, clothes, { felt = {}, note = {} }) {
  const { rest, release, settled, sweep, excursion, along } = motion.hands[side];
  const { assistance, reach, legLength: L } = plan, rail = assistance === 'armrest_push' && plan.armrests[side];
  const arm = rig[side], dir = sign(side);
  if (!arm.hand.normal) throw new Error('Palm contact requires index, middle and pinky joints');
  // Hands that come to the lap on their own land there softly.
  const settling = plan.direction === 'sit' && assistance === 'unassisted';
  const chain = armChain(skeleton, side, body, sweep, excursion), { across, forearm } = chain;
  // A hand on a support holds the arm back, so the shoulder joins the swing
  // as the hand lets go.
  const near = nearThigh(chain, body.feet[side], L);
  carryShoulder(chain, rest ? near.lerp(rail ? nearRail(chain, rail, L) : nearThigh(chain, body.feet[side], L, along), rest) : near, release);
  if (release === 1) {
    note.way = [0, 0];
    setWorld(arm.forearm, forearm);
    setWorld(arm.hand, freeHand(chain));
    relaxFingers(skeleton, side);
    return { position: at(arm.hand.b), contact: null, gap: null, release };
  }

  // Over hands on the thighs the elbows go out as the trunk comes down.
  const out = .42 * ramp(motion.lean, 8 * degree, 32 * degree);
  // How far along the thigh an arm reaches is decided as the trunk is at rest on the seat.
  // So the hand stays where it lies while the trunk leans over it.
  const hip = body.feet[side].hip, upright = chain.shoulder.clone().sub(hip).applyAxisAngle(across.clone().multiplyScalar(dir), -.85 * (motion.lean - motion.still)).add(hip);
  const support = push => {
    const name = push ? 'push' : 'lap', known = felt[name], held = push && rail, thigh = held ? null : rig[side].hip.b;
    const hand = known ? { ...known, ...readHold(skeleton, side, chain, known.held, thigh), normal: offThigh(skeleton, side) }
      : restHand(skeleton, side, chain, clothes(), { feet: body.feet, length: L, ...held ? { rail, front: plan.grip } : { along: push ? along : lapReach, out, short: !push && !plan.soft && upright }, settled });
    if (!known) note[name] = { held: writeHold(skeleton, side, hand, thigh), gap: hand.gap, contact: hand.contact };
    if (held && release) hand.position = hand.target;
    return hand;
  };
  const start = support(rest === 1);
  if (!release && (rest === 0 || rest === 1)) {
    note.way = [0, 0];
    return { position: start.position, contact: start.contact, gap: start.gap };
  }

  if (rest > 0 && rest < 1) {
    const blend = heldFingers(skeleton, side), end = support(true);
    start.position.lerp(end.position, rest);
    start.palm.slerp(end.palm, rest);
    start.swing = mix(start.swing, end.swing, rest);
    blend(rail ? ramp(rest, .55, 1) : rest);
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
  const away = thigh ? roundThigh(start, chain) : Y.clone().addScaledVector(across, mix(.4, 2.5, rail ? rest : 0)).normalize();
  const lift = (thigh ? away : Y).clone().multiplyScalar(L * height).addScaledVector(Y, L * (rail ? .08 : .2 * (reach - lapReach)) * Math.sin(Math.PI * rest));
  // Turn the palm and drape the fingers ahead of wrist contact. Fingers that held
  // an armrest open while the hand is still close to it.
  const way = felt.way ?? {}, position = letGo(skeleton, side, chain, way.known ? null : clothes(), start, { release, under: Math.max(release, rest * (1 - rest)), target, away, lift, way,
    turned: settling ? release ** 3 : release, fingers: rail && rest === 1 ? ramp(release, 0, .44) : undefined,
    palm: settling && rotation(across, -dir * .18 * Math.sin(Math.PI * release)) });
  note.way = [way.height, way.turn];
  return { position, contact: null, gap: null, release };
}

// Whether hands feel for the clothes: not while folds are missing, nor for `legs` alone.
const feels = skeleton => !incomplete() && !drapes.get(skeleton)?.legs;

// The figure at one moment, up to its hands on the clothes as they lie then. In short steps.
function* moment(skeleton, rig, plan, t, { felt, note } = {}) {
  const motion = timing(plan, t), body = lowerBody(skeleton, rig, plan, motion);
  // The hands meet the clothes as they lie at this moment, round hanging arms.
  // Where the arms were before has no say in it.
  for (const side of sides) {
    const { free, forearm } = armChain(skeleton, side, body);
    carryArm(skeleton, side, rig[side].arm, free);
    setWorld(rig[side].forearm, forearm);
    rig[side].arm.b.updateWorldMatrix(true, true);
  }
  yield;
  const level = drapes.get(skeleton)?.lay(), hands = {};
  yield;
  // Whoever looks for missing folds comes again once the lap has them.
  const laid = feels(skeleton);
  let surface;
  const clothes = () => surface ??= drapes.get(skeleton)?.feel?.() ?? clothedBody(skeleton, level);
  for (const side of sides) {
    hands[side] = laid ? supportHand(skeleton, rig, side, plan, motion, body, clothes, { felt: felt?.[side], note: note?.[side] })
      : { position: at(rig[side].hand.b), contact: null, gap: null };
    yield;
  }
  return { motion, body, hands, laid };
}

// A hand that feels for the clothes anew in every picture takes most of the time
// and trembles with each fold. So the hands do it at even steps of the movement,
// at least fifteen in a second, and go on evenly from one to the next. A step
// depends on the movement alone, not on what was shown before.
const steps = 15, stepped = new WeakMap();
function stepsOf(skeleton, plan) {
  if (!stepped.has(plan)) stepped.set(plan, new WeakMap());
  const bySkeleton = stepped.get(plan), worn = drapes.get(skeleton), level = worn?.level();
  let known = bySkeleton.get(skeleton);
  if (known?.worn !== worn || known.level !== level) bySkeleton.set(skeleton, known = { worn, level, notes: [] });
  return known.notes;
}

export const evaluateSitToStandPose = (...given) => finish(standingUp(...given));
// The same in short steps, where nobody else touches the figure meanwhile.
evaluateSitToStandPose.inSteps = standingUp;
function* standingUp(skeleton, plan, seconds) {
  if (!Number.isFinite(seconds)) throw TypeError('Expected time in seconds');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  const time = clamp(seconds, 0, plan.duration), count = Math.max(24, Math.ceil(steps * plan.duration));
  const notes = stepsOf(skeleton, plan), now = time / plan.duration * count, near = Math.round(now), on = Math.abs(now - near) < 1e-6;
  const feel = function* (k) {
    const note = { left: {}, right: {} }, seen = yield* moment(skeleton, rig, plan, k / count, { note });
    if (seen.laid) notes[k] = note;
    return seen;
  };
  let seen;
  if (on) seen = yield* feel(near);
  else {
    const before = Math.floor(now), four = [before - 1, before, before + 1, before + 2].map(k => Math.min(Math.max(k, 0), count));
    for (const k of four) if (!notes[k] && feels(skeleton)) yield* feel(k);
    const moments = four.map(k => notes[k]);
    seen = yield* moment(skeleton, rig, plan, time / plan.duration, moments.every(Boolean)
      ? { felt: Object.fromEntries(sides.map(side => [side, between(moments, side, now - before)])) } : {});
  }
  const { motion, body, hands, laid } = seen;
  // A released arm clears the clothes and ends at its rest pose. The hands
  // leave the lap upwards, and the arms take their turns past a wide skirt bit by bit.
  if (laid) {
    const free = side => ramp(hands[side].release ?? 0, .4, 1), angles = weighArms(skeleton, { left: free('left') > 0, right: free('right') > 0 });
    for (const side in angles) for (const turn in angles[side]) angles[side][turn] *= free(side);
    hangArms(skeleton, {}, angles);
  }
  for (const side of sides) {
    if (hands[side].release) hands[side].position = at(rig[side].hand.b);
    delete hands[side].release;
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  drapes.get(skeleton)?.sleeves();
  return { time, phase: motion.phase, seated: motion.seated, pelvis: body.center,
    feet: body.feet, hands, trunkLean: motion.lean, ankleDorsiflexion: motion.shin };
}
