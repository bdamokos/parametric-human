// Absolute (seekable) floor locomotion for Three.Skeletons that use the
// contract's joint names. Axes and layering: docs/solvers.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { hang, hangArms, weighArms } from '../shared/arm-clearance.mjs';
import { contactSurfaces, wornLevels } from '../shared/cloth.mjs';
import { pregnancyOf } from '../shared/pregnancy.mjs';
import { resolveGravity } from './gravity.mjs';
import { planFreeFloat, sampleFreeFloat, poseFreeFloat } from './free-float.mjs';
import { giveBack } from './loan.mjs';
import { buildPlan, clamp, degree, left, sign, smooth, strideShare } from './footstep-plan.mjs';
import { SPINE } from './walking-mood.mjs';
import { runningPlan } from './running-plan.mjs';
import { runningPose } from './running-pose.mjs';
import { mixGait } from './walking-profile.mjs';
import { restingHand } from '../shared/hand-contact.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { toesUnder } from '../shared/sole-profile.mjs';
import { heelsOf } from '../shared/heels.mjs';
import { stepRoomOf } from '../shared/step-room.mjs';
import { groundFeet, readyGround, travel, trend } from './footstep-ground.mjs';
import { settleArms, settleChest, settleHips, trunkBrace, trunkCarry } from './walk-arrival.mjs';
import { X, Y, Z, sides, rotation, face, rigFor, setWorld, carryArm, poseLeg } from './locomotion-rig.mjs';
import { unposed } from '../shared/own-geometry.mjs';

const blend = (a, b, t) => a + (b - a) * t;
// When in its swing a foot points down the most, and a knee bends the most.
const KICK = .08, BENT = .32;
const minimumJerk = value => {
  const t = clamp(value);
  return t * t * t * (10 + t * (6 * t - 15));
};

export function measureLegLength(skeleton) {
  return rigFor(skeleton).legLength;
}

// Plain lengths for standing motion, in metres at the current scale. `joints`
// holds the matrix of every joint at rest, from the middle between the feet.
export function measureLegs(skeleton) {
  const { left, right, legLength } = rigFor(skeleton), scale = skeleton.getBoneByName('pelvis').getWorldScale(new Vector3()).y;
  const joints = Object.fromEntries(skeleton.bones.map((bone, i) => [bone.name, skeleton.boneInverses[i].clone().invert().premultiply(new Matrix4().makeScale(scale, scale, scale)).elements]));
  return { length: legLength, thigh: (left.a + right.a) / 2, shank: (left.b + right.b) / 2,
    hips: { l: left.offset.toArray(), r: right.offset.toArray() }, joints };
}

const OPTIONS = ['skeleton', 'legLength', 'targetPos', 'targetYaw', 'startPos', 'startYaw', 'leftFoot', 'rightFoot', 'waypoints', 'weightBias', 'armSwing',
  'stanceWidth', 'stepWidth', 'enableApa', 'apaDuration', 'headLead', 'speed', 'walker', 'mood', 'variability', 'seed', 'ground', 'load', 'carrying', 'profile', 'standing', 'pregnancy', 'gravity', 'gait', 'strike', 'heels', 'stairs'];
export function planFootsteps(options = {}) {
  const other = Object.keys(options).find(key => !OPTIONS.includes(key));
  if (other) throw new TypeError(`Unknown walk option "${other}". Expected one of: ` + OPTIONS.join(', '));
  if (resolveGravity(options.gravity).microgravity) return planFreeFloat(options);
  if (!options.targetPos) throw new TypeError('Expected targetPos, the place to walk to');
  const rig = options.skeleton && rigFor(options.skeleton);
  if (options.gait !== undefined && !['walk', 'auto'].includes(options.gait)) throw new RangeError('Expected walk or auto gait');
  if (options.strike !== undefined && options.gait !== 'auto') throw new RangeError('Strike requires auto gait');
  if (options.gait === 'auto') {
    const run = runningPlan(options, rig?.legLength ?? options.legLength);
    if (run.kind === 'run') return run;
    options = { ...options, speed: run.speed };
  }
  // Who sets off to the side or back walks out of the turn. With a thing in the hands it comes first.
  return buildPlan({ ...options, leaves: !options.load, stepWidth: options.stepWidth ?? options.stanceWidth,
    pregnancy: options.pregnancy ?? pregnancyOf(options.skeleton), stepRoom: stepRoomOf(options.skeleton), heels: options.heels ?? heelsOf(options.skeleton),
    legLength: rig ? rig.legLength : options.legLength, soles: rig ? { left: rig.left.under, right: rig.right.under } : undefined });
}

// Cubic through two body knots, with the derivatives stored on each.
function between(a, b, time) {
  const dt = b.time - a.time, t = clamp((time - a.time) / dt);
  return { t, u: smooth(t), out: dt * t * (1 - t) ** 2, into: -dt * t * t * (1 - t) };
}

function bodyYaw({ apa, knots }, time) {
  if (knots.length === 1 || time <= knots[0].time) return (apa?.rest ?? knots[0]).yaw;
  let i = 0;
  while (i + 2 < knots.length && knots[i + 1].time < time) ++i;
  const a = knots[i], b = knots[i + 1], { u, out, into } = between(a, b, time);
  return blend(a.yaw, b.yaw, u) + out * a.yawRate + into * b.yawRate;
}

// Turns run from the top down. Each segment reads the body's own turning
// curve a little further ahead than the one below it, so onset, travel and
// arrival all keep the order and everyone arrives at the same final facing.
// Twist between neighbours saturates smoothly within the range of the spine.
// In a fast turn the head goes further ahead of the chest, less so with age,
// and the eyes up to 40° further still. Sources: docs/walking.md.
const LEAD = { pelvis: .14, chest: .19, head: .34, gaze: .5 };
const TWIST = { pelvis: 15 * degree, chest: 15 * degree, head: 30 * degree, gaze: 40 * degree };
function facing(plan, time) {
  // The shortest initiation outlasts the longest preview. An instant start
  // does not, so grow the preview from zero there instead of jumping at t = 0.
  const ready = plan.apa ? 1 : smooth(time / .35);
  const result = {};
  let below = bodyYaw(plan, time), yaw = below;
  for (const part of ['pelvis', 'chest', 'head', 'gaze']) {
    const ahead = bodyYaw(plan, time + LEAD[part] * ready);
    const gap = ahead - below, more = part === 'head' ? .9 * clamp(1 - 5 * (1 - plan.walker.balance)) : part === 'gaze' ? 1 : 0;
    yaw += TWIST[part] * Math.tanh(gap * (1 + more * gap ** 2 / (gap ** 2 + .01)) / TWIST[part]);
    result[part] = yaw;
    below = ahead;
  }
  return result;
}

// Twist of the trunk against the legs, from one double support to the next.
function turning({ knots }, time) {
  if (time <= knots[0].time) return 0;
  let i = 0;
  while (i + 2 < knots.length && knots[i + 1].time < time) ++i;
  const a = knots[i], b = knots[i + 1] ?? a;
  return blend(a.twist, b.twist, b === a ? 1 : smooth((time - a.time) / (b.time - a.time)));
}

// How far the pelvis hangs towards the swinging leg. It starts to drop as the
// other heel lands, is lowest soon after toe-off and level by mid-stance.
const list = t => t < .11 ? smooth((t + .22) / .33) : smooth((.49 - t) / .38);

// Knots lie in the middle of double support. Use one cycle of lateral
// motion per stride, but a loading and extension wave on *each* support.
function phase(plan, time, rig) {
  const { steps, knots, weightBias, apa, legLength: L } = plan;
  const { gait } = knots[0];
  const rest = { time, center: knots[0].center.clone(), yaw: knots[0].yaw, gait,
    sway: weightBias * .039 * L, drop: weightBias * .043, twist: 0, drive: 0, swing: 0 };
  if (!steps.length) return rest;
  let i = 0;
  while (i + 1 < steps.length && steps[i].end < time) ++i;
  const step = steps[i], prev = steps[i - 1];
  const initiating = apa && time < apa.settle;
  const a = initiating ? apa.rest : knots[i], b = initiating ? knots[0] : knots[i + 1];
  const { u, out, into, t: progress } = between(a, b, time);
  const t = initiating ? 0 : progress;
  const center = a.center.clone().lerp(b.center, u).addScaledVector(a.velocity, out).addScaledVector(b.velocity, into);
  const yaw = bodyYaw(plan, time);
  // Heel contact precedes the centre of transfer by 11% of a step. The body
  // vaults over the standing leg: quickest just after heel contact while it
  // is low, slowest a little after the middle of the step.
  const reach = step => step ? step.advance * step.roll : 0;
  // Before the feet come together the hips hang back, to brake.
  const lead = (step, next) => reach(step) * (next?.kind === 'close' ? .5 : 1);
  const advance = initiating ? 0 : blend(lead(prev, step), lead(step, steps[i + 1]), u);
  // Nobody vaults out of or into standing still.
  const vault = initiating ? 0 : blend(Math.min(reach(prev), reach(step)), Math.min(reach(step), reach(steps[i + 1])), u);
  center.addScaledVector(Z.clone().applyQuaternion(face(yaw)), .108 * advance + .021 * Math.min(1, gait.pace ** -1.5) * Math.sin(2 * Math.PI * (t + .05)) * vault);
  // Hands that push or pull take the hips ahead of the feet, or behind them.
  if (a.press || b.press) center.addScaledVector(Z.clone().applyQuaternion(face(yaw)), blend(a.press ?? 0, b.press ?? 0, smooth(progress)));
  const drive = blend(Math.abs(a.twist), Math.abs(b.twist), u);
  const stance = -sign(step.side);
  const p = { step, t, time, prev, next: steps[i + 1], center, yaw, gait: mixGait(a.gait ?? gait, b.gait, u), drive,
    twist: blend(a.twist, b.twist, u) };
  // The arm reverses just before contralateral heel strike. Allow the
  // forearm to trail instead of rotating the entire limb as one pendulum.
  const from = a.twist * (a.swing ?? 1), to = b.twist * (b.swing ?? 1);
  p.swing = blend(from, to, u) + (to - from) * .17 * Math.sin(Math.PI * t);
  // Hips and shoulders do not turn back together. The hips follow the leg a
  // little late, the shoulders are already on their way.
  p.hips = turning(plan, time - .15 * plan.beat);
  p.chest = turning(plan, time + .10 * plan.beat);
  // When the foot that just closed the walk opens the turn, support
  // stays on the same side. Let the hips slow to rest in the middle,
  // instead of reversing their lateral speed in a single frame.
  const rounding = u => u < .35 ? u * (1 - (1 - u / .35) ** 2) : u;
  const across = step.kind === 'pivot' && prev?.kind === 'close' && prev.side === step.side ? rounding(t)
    : step.kind === 'close' && steps[i + 1]?.kind === 'pivot' && steps[i + 1].side === step.side ? 1 - rounding(1 - t) : t;
  const shift = stance * Math.sin(Math.PI * across);
  const breadth = clamp((rig.breadth - .57) / .06);
  const tilt = (s, from, to, x) => s ? -sign(s.side) * list(x) * blend(.043, ((s.gait ?? gait).obliquity + breadth) * degree, (Math.abs(from.twist) + Math.abs(to.twist)) / 2) : 0;
  const after = steps[i + 1];
  p.drop = tilt(step, knots[i], knots[i + 1], t) * (i ? 1 : smooth(t / .11)) + (after ? tilt(after, knots[i + 1], knots[i + 2], (time - after.start) / after.duration) : 0);
  // The shoulders lead the hips over the leg that carries.
  p.weigh = stance * Math.sin(Math.PI * (1 - (1 - t) ** 1.22));
  p.over = p.drive * p.weigh;
  p.sway = L * blend(plan.arrival && time > plan.arrival.start ? .031 : .041, (.0215 + .003 * breadth) * p.gait.pace ** -.7 * p.gait.sway, drive) * shift;
  if (!i) {
    const load = apa ? minimumJerk(time / apa.end) : 0;
    const hold = 1 - smooth((t - .38) / .62);
    p.sway = blend(rest.sway, stance * (apa?.shift ?? 0), load) * hold + p.sway * (1 - hold * load);
    p.drop = blend(rest.drop, stance * .043, load) * hold + p.drop * (1 - hold * load);
  }
  const { arrival } = plan;
  if (arrival) {
    p.carry = trunkCarry(arrival, time);
    p.brace = trunkBrace(arrival, time);
    if (time > arrival.start && a.twist) {
      const back = knots[i - 1];
      p.swing = settleArms(arrival, time, from, -.17 * Math.PI * (from - (back?.twist ?? 0) * (back?.swing ?? 1)) / (prev?.duration ?? step.duration));
      const over = clamp((time - arrival.start) / (.2 * step.duration));
      p.chest = blend(p.chest, settleChest(arrival, time, a.twist), smooth(over));
      p.free = smooth((time - arrival.start) / .3);
    }
    if (time > arrival.feet) {
      // The hips close in on the mark and come over the leg that arrived last.
      const along = arrival.velocity.length();
      if (along) center.copy(arrival.center).addScaledVector(arrival.velocity, settleHips(arrival, time, -arrival.behind * along, along) / along);
      p.sway = settleHips(arrival, time, 0, -stance * Math.PI * L * .031 / step.duration, [4.6, .85]);
    }
  }
  return p;
}

function hermite(t, a, b, start, end) {
  return blend(a, b, smooth(t)) + t * (1 - t) * (start * (1 - t) - end * t);
}

// From `a` to `b` with a rate that leaves at `start` per unit, holds and comes
// to rest. A cubic that starts slowly has to be faster in the middle; this is not.
function steady(t, a, b, start, rise = .35, fall = .3) {
  const ran = x => clamp(x) ** 3 * (1 - clamp(x) / 2), rate = (b - a - start * rise / 2) / (1 - (rise + fall) / 2);
  return a + start * t + (rate - start) * (Math.max(0, t - rise) + rise * ran(t / rise)) - rate * fall * ran((t - 1 + fall) / fall);
}

// A rounded bare heel and a square boot lower the ankle at different
// rates. Estimate the first part of heel roll using the measured change
// in height and the forward travel projected along the inclined shin.
function heelRates(leg, gait, length) {
  // The ball lands first on the way down: the heel follows at its own pace.
  if (gait.strike <= 0) return { rateIn: 1.2, impactRate: 1.2 };
  const pitch = gait.heelStrike * degree;
  const sample = x => leg.sole?.(x, 0) ?? { height: leg.height - leg.heel.z * x, forward: -leg.height * x };
  const full = sample(pitch), rolling = sample(.86 * pitch);
  const drop = leg.sole ? (full.height - leg.height) / length : .012;
  const leverage = (full.height - rolling.height + .35 * (rolling.forward - full.forward)) / (.14 * length);
  const speed = gait.stepScale ** 2;
  return { rateIn: clamp(2.1 - 72 * drop, .35, 2.1) * speed,
    impactRate: clamp(.052 * speed / Math.max(leverage, .001), .1, 4.5) };
}

// Footfall geometry is fixed for a plan and a calibrated skeleton. Lazy
// evaluation keeps random seeks cheap even on a long route. Cache scalar
// measurements only, never the pose from the preceding animation frame.
const walks = new WeakMap();
function walkingRig(skeleton, plan) {
  const rig = rigFor(skeleton), L = rig.legLength;
  if (Math.abs(plan.legLength - L) > 1e-5) throw RangeError('Replan for this skeleton scale');
  if (!walks.has(rig)) walks.set(rig, new WeakMap());
  const routes = walks.get(rig);
  if (!routes.has(plan)) {
    const tempo = Math.sqrt(L / .82) * (plan.tempo ?? 1);
    routes.set(plan, { ...rig, tempo, contacts: new WeakMap(), heights: new Float64Array(Math.ceil(plan.duration / (GRID * tempo)) + 5).fill(NaN) });
  }
  return routes.get(plan);
}

function contact(rig, step) {
  if (!rig.contacts.has(step)) rig.contacts.set(step, {});
  return rig.contacts.get(step);
}

// Landings differ along a route, and so does the way the heel comes down.
function ratesOf(rig, leg, step) {
  const sample = contact(rig, step);
  return sample.rates ??= heelRates(leg, { ...step.gait, strike: step.strike || 1 }, rig.legLength);
}

const heelDuration = (landing, next) => next.start + .105 * next.duration - landing.land;

// The three rockers share one absolute clock across steps of unequal
// duration. At toe-off carry the angular velocity into initial swing.
function footAt(rig, plan, phase, side) {
  const { step, prev, next, time } = phase, leg = rig[side];
  let plant = plan.feet[side], pitch = 0, swing = null;
  let lift = 0, toeBend = 0, progress = 0, fall = 0;
  if (step) {
    const impact = (a, b) => {
      if (!a?.strike) return 0;
      const angle = a.strike * degree, { rateIn, impactRate } = ratesOf(rig, leg, a);
      const x = clamp((time - a.land) / heelDuration(a, b));
      return angle * (hermite(x, 1, 0, -rateIn, 0) - (impactRate - rateIn) * x * (1 - x) ** 3);
    };
    const push = (a, b) => {
      if (!a && plan.apa) {
        const { end } = plan.apa;
        return -(5 + 9 * b.roll) * degree * smooth((time - .48 * end) / (.52 * end));
      }
      if (!a?.push) return 0;
      const flat = a.start + .55 * a.duration;
      return -a.push * degree * clamp((time - flat) / (b.lift - flat)) ** a.gait.pushExponent;
    };
    if (side !== step.side) {
      plant = step.support;
      pitch = impact(prev, step) + push(step, next);
    } else if (time <= step.lift) {
      plant = step.from;
      pitch = push(prev, step);
    } else if (time >= step.land) {
      plant = step.to;
      pitch = impact(step, next);
    } else {
      swing = (time - step.lift) / (step.land - step.lift);
      const { s, fall: h } = travel(step, swing, contact(rig, step).way);
      progress = s; fall = h;
      const start = push(prev, step), end = impact(step, next);
      const heel = prev?.roll ?? 0;
      // On the way up the toes go on pointing down until the foot is over the edge.
      const { up: climb = 0 } = step, kick = blend(KICK, .3, climb), soon = blend(.8, 1, climb);
      const peak = start - (2 + 10 * climb) * degree * heel;
      const duration = step.land - step.lift;
      const rate = heel ? prev.gait.pushExponent * start * duration / (step.lift - prev.start - .55 * prev.duration) : 0;
      // A foot that will land on its ball is ready for it by mid-swing.
      const early = end < 0;
      pitch = swing < kick ? hermite(swing / kick, start, peak, rate * kick, 0)
        : early ? blend(peak, end, smooth((swing - kick) / .5))
        : hermite(((swing - kick) / (1 - kick)) ** soon, peak, end, 0, -2.5 * end);
      // Match the heel's incoming angular velocity within terminal
      // swing, without changing toe clearance through the pass.
      const finalRate = end && ratesOf(rig, leg, step).impactRate * end * duration / heelDuration(step, next);
      pitch += (finalRate - (early ? 0 : 2.5 * end * soon / (1 - kick))) * (1 - swing) * swing ** 18;
      plant = { position: step.arc(s), yaw: blend(step.from.yaw, step.to.yaw, s) };
      lift = plan.legLength * (.05 - .035 * heel) * Math.sin(Math.PI * swing ** 1.5) ** 2;
    }
  }
  if (pitch < 0) toeBend = leg.toes(-pitch) * (swing === null ? 1 : 1 - smooth(swing / .62) + (step.strike < 0 ? smooth((swing - .7) / .3) : 0));
  let height, forward;
  if (leg.sole) {
    ({ height, forward } = leg.sole(pitch, toeBend));
  } else {
    // Unmeshed skeletons use the anatomical heel / metatarsal pivots.
    const pivot = pitch < 0 ? leg.ball : leg.heel;
    const offset = pivot.clone().sub(pivot.clone().applyQuaternion(rotation(X, -pitch)));
    forward = offset.z;
    height = leg.height + offset.y;
  }
  const ankle = new Vector3(0, height + lift, forward).applyQuaternion(face(plant.yaw)).add(plant.position);
  return { side, plant, yaw: plant.yaw, pitch, ankle, toeBend, swing, progress, fall, base: height, planted: swing === null,
    patch: swing !== null ? null : pitch < 0 ? 'ball' : pitch > 0 ? 'heel' : 'flat' };
}

// C1 upper envelope. Keep a little bend even at the limit of reach and
// lower the body instead of stretching bones or dragging a contact point.
function cap(a, b, width = .016) {
  const h = Math.max(0, width - Math.abs(a - b));
  if (!h) return Math.min(a, b);
  return Math.min(a, b) - h * h / (4 * width);
}

// Height of the pelvis for a prescribed knee angle and a fixed footprint.
// Both stance and swing use the same two-link geometry, in opposite directions.
function heightAt(leg, foot, center, degrees) {
  const dx = center.x + foot.hip.x - foot.ankle.x;
  const dz = center.z + foot.hip.z - foot.ankle.z;
  const reach = leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(degrees * degree);
  const vertical = reach - dx * dx - dz * dz;
  if (vertical <= 0 && degrees <= 2) throw RangeError('Footprint outside leg reach');
  return foot.ankle.y + Math.sqrt(Math.max(0, vertical)) - foot.hip.y;
}

// Bend of the knee in stance, from one double support to the next. It gives as
// the weight comes on and stretches early, so the hips are high over the foot.
// From heel rise on it folds again and lets them down on to the other leg, mostly
// after that one has touched down (t=.89). On stairs it stretches and folds later.
function supportFlex(t, gait) {
  const { soft, level, transfer } = gait, low = 3 + soft, peak = gait.loading + .3 * level, rise = .67 - .07 * level;
  if (t < .13) return hermite(clamp((t + transfer) / (.13 + transfer)), low + 5.5 - .5 * level, peak, 8, 0);
  if (t < rise) return blend(peak, low, smooth((t - .13) / (.5 - .12 * level)));
  return low + (gait.preSwing + 4 * level - low) * clamp((t - rise) / (1 - rise + transfer)) ** 1.9;
}

// 0 while standing at either end of a walk and 1 on the way. Whoever walks bent,
// guarding, loaded or in a mood stands at ease before and after, so that the walk
// goes with any stance it starts from or ends in.
const underWay = (plan, time) => smooth(time / .8) * (1 - smooth((time - plan.duration) / .9 + 1));

// Ground geometry stays in world space. Lean upstream within the leg rig's
// range of support instead of turning the floor with the gravity vector.
function gravityLean({ x, y, z }) {
  const horizontal = Math.hypot(x, z);
  const tilt = Math.min(horizontal, -.29 * y) / (horizontal || 1);
  return new Quaternion().setFromUnitVectors(Y, new Vector3(-x * tilt, -y, -z * tilt).normalize());
}

function frameAt(rig, plan, time) {
  const p = phase(plan, time, rig);
  p.facing = facing(plan, time);
  const feet = { left: footAt(rig, plan, p, 'left'), right: footAt(rig, plan, p, 'right') };
  const pelvisYaw = p.facing.pelvis - p.gait.pelvis * degree * (p.hips ?? p.twist);
  p.ground = plan.ground ? trend(plan, time) : null;
  // Hitch the hip on the higher tread, reaching down with the lower one.
  if (p.ground?.stair) p.drop = (1 - p.ground.stair) * p.drop + degree * p.ground.list;
  p.wary = underWay(plan, time);
  const { bearing } = plan;
  if (bearing) {
    // Whoever holds the load through the whole plan also stands with it.
    p.laden = bearing.always ? 1 : p.wary;
    p.drop += p.laden * bearing.hitch;
    p.sway += p.laden * bearing.shift * plan.legLength;
  }
  const tilt = degree * (2.5 * p.drive + 1.4 * p.twist ** 2 + .4 * (p.ground?.lean ?? 0) - p.gait.tip * p.wary);
  const orient = face(pelvisYaw).multiply(rotation(Z, p.drop)).multiply(rotation(X, tilt));
  if (plan.gravity) orient.premultiply(gravityLean(plan.gravity));
  const center = p.center.addScaledVector(left(p.yaw), p.sway);
  for (const side of sides) feet[side].hip = rig[side].offset.clone().applyQuaternion(orient);
  center.sub(feet.left.hip.clone().lerp(feet.right.hip, .5));
  return { p, feet, center, orient, pelvisYaw };
}

// Intersect the two reach spheres once at heel strike. Holding this
// correction through double support prevents changing rocker angles
// from braking and accelerating the entire body on every footfall.
function landingOffset(rig, plan, landing) {
  if (!landing?.roll) return 0;
  const sample = contact(rig, landing);
  if (sample.offset !== undefined) return sample.offset;
  const { p, feet, center } = frameAt(rig, plan, landing.land);
  const forward = Z.clone().applyQuaternion(face(p.yaw));
  const circle = side => {
    const f = feet[side], leg = rig[side];
    const u = side === landing.side ? -p.gait.transfer : 1 - p.gait.transfer;
    const reach = leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(supportFlex(u, p.gait) * degree);
    const d = f.ankle.clone().sub(f.hip).sub(center);
    return { z: d.dot(forward), y: d.y, radius2: reach - d.dot(left(p.yaw)) ** 2 };
  };
  const a = circle('left'), b = circle('right');
  const dz = b.z - a.z, dy = b.y - a.y, d = Math.hypot(dz, dy);
  const along = (d * d + a.radius2 - b.radius2) / (2 * d);
  const normal = Math.sqrt(Math.max(0, a.radius2 - along ** 2));
  const shift = a.z + (along * dz - normal * Math.sign(dz) * dy) / d;
  const limit = rig.legLength * .075;
  sample.offset = Math.abs(dz) < .15 * rig.legLength ? 0 : clamp(shift, -limit, limit) * smooth(landing.roll / .7);
  // Hips held further back than that, as in the braking step, or a foot that
  // lands far to the side in a turn: they come down to what that leg can reach.
  center.addScaledVector(forward, sample.offset);
  const reach = side => heightAt(rig[side], feet[side], center, supportFlex(side === landing.side ? -p.gait.transfer : 1 - p.gait.transfer, p.gait));
  const short = Math.max(0, reach(landing.side === 'left' ? 'right' : 'left') - reach(landing.side));
  // A little lower still, so the knee keeps its bend as the foot rolls flat.
  sample.drop = short + .0025 * rig.legLength * smooth(short / (.01 * rig.legLength));
  return sample.offset;
}
const landingDrop = (rig, landing) => landing?.roll ? contact(rig, landing).drop ?? 0 : 0;

// Carry the hips over the feet, by the correction of the last landing and the
// next one.
function carryOver(rig, plan, { t, gait, yaw, prev, step }, center) {
  const shift = blend(landingOffset(rig, plan, prev), landingOffset(rig, plan, step), smooth((t - gait.transfer) / (1 - 2 * gait.transfer)));
  center.addScaledVector(Z.clone().applyQuaternion(face(yaw)), shift);
}

// How far a body that hardly walks sinks for a small step on the level, so that
// neither leg is stretched as the foot lands. It rises again right after.
function stoop(rig, plan, step, time) {
  if (!step || step.ledge) return 0;
  const sample = contact(rig, step);
  if (sample.stoop === undefined) {
    const { feet, center } = frameAt(rig, plan, step.land);
    sample.stoop = Math.max(0, tall(rig, center) - Math.min(...sides.map(side => heightAt(rig[side], feet[side], center, 6))));
  }
  return sample.stoop * smooth((time - step.start - .05 * step.duration) / (.75 * step.duration)) * (1 - smooth((time - step.land) / (.7 * step.duration)));
}
const tall = (rig, center) => center.y + (rig.left.height + rig.right.height) / 2 + rig.legLength * .995;

// The last foot of a stance often stands lower than the other one, or away from
// the hips. They come down for it all through its step.
function wantedHeight(rig, plan, frame) {
  const height = kneeHeight(rig, plan, frame), step = plan.standing && plan.steps.at(-1), { time } = frame.p;
  if (!step || time <= step.lift) return height;
  const sample = contact(rig, step);
  if (sample.sink === undefined) {
    const last = frameAt(rig, plan, step.land), wish = kneeHeight(rig, plan, last);
    sample.sink = Math.max(0, wish - Math.min(...sides.map(side => heightAt(rig[side], last.feet[side], last.center, 5))));
  }
  return height - sample.sink * smooth((time - step.lift) / (step.land - step.lift)) * (1 - smooth((time - step.land) / step.duration));
}
// Height the two knees ask for at one moment. Also carries the hips over the feet.
function kneeHeight(rig, plan, frame) {
  const { p, feet, center } = frame;
  if (!p.step) return tall(rig, center);
  const { t, gait, drive } = p, walks = smooth(drive / .6);
  const rest = tall(rig, center) - (walks < 1 ? Math.max(stoop(rig, plan, p.step, p.time), stoop(rig, plan, p.prev, p.time)) : 0);
  const stance = p.step.side === 'left' ? 'right' : 'left';
  carryOver(rig, plan, p, center);
  let height = heightAt(rig[stance], feet[stance], center, supportFlex(t, gait))
    - landingDrop(rig, p.step) * smooth((t - .25) / (.75 - gait.transfer));
  if (t <= gait.transfer || t >= 1 - gait.transfer) {
    const transfer = t <= gait.transfer ? t : t - 1;
    const opposite = supportFlex(t <= gait.transfer ? 1 + t : t - 1, gait);
    const other = heightAt(rig[p.step.side], feet[p.step.side], center, opposite) - (t <= gait.transfer ? landingDrop(rig, p.prev) : 0);
    // Accept weight on the leading leg all through double support.
    const share = smooth((transfer + gait.transfer) / (2 * gait.transfer));
    height = blend(height, other, t <= gait.transfer ? 1 - share : share);
  }
  return blend(rest, height, walks);
}

// The body is heavy: it takes a mean over a few hundredths of a second and not
// every wish of a knee. A cubic B-spline over a fixed grid of wishes does that
// with a continuous acceleration. Each wish is worked out once, on demand.
const GRID = .04;
function smoothHeight(rig, plan, time) {
  const h = GRID * rig.tempo, x = time / h, i = Math.floor(x), u = x - i, v = 1 - u;
  const wish = k => {
    const old = rig.heights[k + 1];
    if (old === old) return old;
    const f = frameAt(rig, plan, clamp(k * h, 0, plan.duration));
    return rig.heights[k + 1] = wantedHeight(rig, plan, f);
  };
  return (v * v * v * wish(i - 1) + (3 * u * u * u - 6 * u * u + 4) * wish(i)
    + (3 * v * v * v - 6 * v * v + 4) * wish(i + 1) + u * u * u * wish(i + 2)) / 6;
}
function balance(rig, plan, frame) {
  const { p, feet, center } = frame;
  const L = rig.legLength;
  wantedHeight(rig, plan, frame);
  center.y = smoothHeight(rig, plan, p.time);
  for (const side of sides) {
    const leg = rig[side], foot = feet[side];
    // A swinging foot follows the hips and does not pull them down, except in
    // short adjustments. The trailing leg lets go gradually.
    const free = foot.planted ? 0 : smooth(Math.min(foot.swing / .14, (1 - foot.swing) / .03));
    const width = L * blend(.008, .0005, smooth(p.drive / .6));
    center.y = blend(cap(center.y, heightAt(leg, foot, center, 1.5), width), center.y, free * smooth(p.drive / .6));
  }
  return frame;
}

// Match the knee to the actual reach at each end of swing.
const FLEX_SAMPLE = .01;
function flexAt(rig, plan, step, event, before = 0) {
  const sample = contact(rig, step), key = event + before;
  if (sample[key] !== undefined) return sample[key];
  const { side } = step;
  const { feet, center } = balance(rig, plan, frameAt(rig, plan, step[event] - before));
  const { hip, ankle } = feet[side], { a, b } = rig[side];
  const d2 = hip.add(center).distanceToSquared(ankle);
  sample[key] = Math.acos(clamp((d2 - a * a - b * b) / (2 * a * b), -1, 1)) / degree;
  return sample[key];
}

function body(rig, plan, frame) {
  const { p, feet, center } = balance(rig, plan, frame);
  for (const side of sides) {
    const leg = rig[side], foot = feet[side];
    if (!foot.planted) {
      const t = foot.swing;
      // A knee swings high after a push from behind, not out of a short step.
      const pushed = p.step.kind === 'walk' && p.prev?.roll ? clamp(1.1 * p.prev.push / p.prev.gait.toeOff) : 0;
      const peak = p.gait.swing * blend(.71, 1, pushed);
      // After a full push-off the knee goes on as it moved on the ground. After
      // a weak one it is nearly straight and starts quickly, as before.
      const { step } = p, duration = step.land - step.lift;
      let angle;
      if (t < BENT) {
        const lift = flexAt(rig, plan, step, 'lift');
        const speed = (lift - flexAt(rig, plan, step, 'lift', FLEX_SAMPLE)) / FLEX_SAMPLE;
        const ground = speed * (BENT * duration);
        angle = pushed < 1 ? hermite(t / BENT, lift, peak, blend(clamp(ground, -10, 45), 45, smooth(pushed)), 0)
          : steady(t / BENT, lift, peak, clamp(ground, -10, 90));
      } else {
        // The standing leg takes over at heel strike. Match its rate of
        // flexion to avoid a sudden change as the heel accepts weight.
        const land = flexAt(rig, plan, step, 'land');
        const speed = (flexAt(rig, plan, step, 'land', -FLEX_SAMPLE) - land) / FLEX_SAMPLE;
        const last = 1 - BENT;
        angle = hermite((t - BENT) / last, peak, land, 0, speed * last * duration);
      }
      const extra = center.y - heightAt(leg, foot, center, angle);
      const width = .011 * smooth(t / .2) * smooth((1 - t) / .19);
      foot.ankle.y -= cap(0, -extra, width) * smooth(p.drive / .6);
      // On real ground the hips come down for a foot that is about to land.
      const own = plan.ground ? smooth(Math.min(t, 1 - t) / .25) : 1;
      foot.ankle.y += own * Math.max(0, center.y - heightAt(leg, foot, center, 1.5));
    }
  }
}

// How far the front of the trunk stands out before the shoulder joints of a figure
// at rest, clothes included, in metres. Read once for each figure.
const fronts = new WeakMap(), HAND = .035;
function frontOf(skeleton, rig) {
  if (!fronts.has(skeleton)) {
    const place = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)].clone().invert());
    const shoulder = place('upperarm_l'), low = place('pelvis').y, high = place('spine_02').y, v = new Vector3();
    let front = shoulder.z;
    for (const mesh of contactSurfaces.get(skeleton) ?? []) if (mesh.skeleton === skeleton) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 3) {
      unposed(mesh, i, v).applyMatrix4(mesh.bindMatrix);
      if (v.y > low && v.y < high && Math.abs(v.x) < .8 * shoulder.x) front = Math.max(front, v.z);
    }
    fronts.set(skeleton, front - shoulder.z);
  }
  return fronts.get(skeleton) * rig.scale;
}
// Forearms that are turned in lie in front of the belly. The upper arm goes
// forward until they clear it: `turn(forward)` gives the wrist from the shoulder.
function clearBelly(turn, front) {
  let forward = 0;
  for (let i = 0; i < 4; i++) forward = clamp(forward + (front - turn(forward).z) / .4, 0, 1.1);
  return forward;
}

function poseUpper(skeleton, rig, plan, p, orient) {
  // Counter-lean: the ribcage tips back over the midline as the pelvis leaves it.
  // On a stair one leg lifts or lowers the whole body: the trunk comes over it,
  // also where the other foot only joins it.
  const edge = p.ground?.edge ?? 0;
  const lean = -.30 * p.drop - (.015 + p.gait.limp) * (p.over ?? 0) - .055 * edge * (p.weigh ?? 0);
  // The steps are short there, but shoulders and arms still go with the legs.
  const free = 1 + 1.1 * edge, turn = free * (p.chest ?? p.twist);
  const { wary } = p, bent = p.gait.lean * wary, guard = p.gait.guard * wary, held = key => p.gait[key] * wary * degree;
  // What is carried leans the trunk in the same way. The arms still hang down.
  const { bearing } = plan, { laden = wary } = p, borne = SPINE * (plan.carriedLean ?? 0) * laden;
  // A load at one side also tips it the other way, most over the far leg.
  const list = bearing ? laden * bearing.list : 0, rock = bearing ? laden * bearing.rock * (p.over ?? 0) : 0;
  const chestYaw = p.facing.chest + degree * (p.gait.thorax * turn * (1 - (p.ground?.stair ?? 0)) + (p.ground?.turn ?? 0));
  const carry = p.carry ?? 0, bow = carry + (p.brace ?? 0);
  const chest = face(chestYaw).multiply(rotation(Z, lean * (bearing ? 1 + laden * (bearing.steady - 1) : 1) + list - rock))
    .multiply(rotation(X, degree * (1.5 * p.drive + 1.2 * p.twist ** 2) * p.gait.pace + bow + degree * (bent + (p.ground?.lean ?? 0)) + borne));
  if (plan.gravity) chest.premultiply(gravityLean(plan.gravity));
  rig.spine.forEach((link, i) => setWorld(link, orient.clone().slerp(chest, (i + 1) / rig.spine.length)));
  if (plan.headLead !== false && rig.neck && rig.head) {
    // Hold the head level and steady in space. Only steering turns it.
    // The eyes stay on the way ahead while the trunk works underneath: a
    // small nod against the bounce, a trace of the turn and the lean.
    const nod = p.drive * (.9 * (1 - 2 * p.twist ** 2) + .3) * degree;
    const head = face(p.facing.head + 1.3 * degree * (p.chest === undefined ? 0 : turn) * p.drive).multiply(rotation(Z, .22 * p.drop)).multiply(rotation(X, nod + held('head'))).multiply(rotation(X, .3 * bow + degree * (p.ground?.look ?? 0)));
    setWorld(rig.neck, chest.clone().slerp(head, .45));
    setWorld(rig.head, head);
  }
  const girdle = shoulderGirdle(skeleton).controls;
  for (const side of sides) {
    if (plan.armSwing === false || plan.armSwing[side] === false) continue;
    const arm = rig[side], dir = sign(side), own = bearing?.[side], less = own ? 1 + laden * (own.swing - 1) : 1;
    // Braking throws both arms a little forward.
    const angle = less * (dir * p.swing * (1 + dir * (plan.uneven?.swing ?? 0)) * p.gait.shoulder * free * degree + 1.8 * carry);
    const folded = Math.min(1, held('fold') / (30 * degree)), upright = .8 * borne * (1 - folded);
    const upper = forward => rotation(Z, dir * (hang.abduct + .17 * guard - held('tuck') + (own ? laden * own.out : 0)) - .8 * list).multiply(rotation(X, hang.back + (own ? laden * own.back : 0) - angle - upright - forward))
      .multiply(rotation(Y, -dir * (hang.roll + held('fold'))));
    // Weight in the hand pulls the elbow straight.
    const straight = own ? 1 - laden * own.straight : 1;
    const flex = rotation(X, -straight * (hang.flex + held('bend') + .35 * guard + less * (13 * p.drive + 11 * dir * p.swing) * p.gait.elbow * degree * p.gait.pace));
    let forward = 0;
    if (folded > 0) {
      const [a, b] = [[arm.arm, arm.forearm], [arm.forearm, arm.hand]].map(([from, to]) => to.b.getWorldPosition(new Vector3()).distanceTo(from.b.getWorldPosition(new Vector3())));
      forward = folded * clearBelly(forward => {
        const turned = upper(forward), elbow = new Vector3(0, -a, 0).applyQuaternion(turned);
        return elbow.add(new Vector3(0, -b, 0).applyQuaternion(turned.multiply(flex)));
      }, frontOf(skeleton, rig) + HAND * rig.scale);
    }
    const frame = chest.clone().multiply(upper(forward));
    const { lift = 0, protract = 0, ...rest } = girdle[side[0]];
    carryArm(skeleton, side, arm.arm, frame, { ...rest, lift: lift + p.gait.lift * wary + (own ? laden * own.lift : 0), protract: protract + p.gait.round * wary + (own ? laden * own.protract : 0) });
    // The elbow gives a little more on the forward swing. The hand trails.
    frame.multiply(flex).multiply(rotation(Y, dir * hang.supinate));
    setWorld(arm.forearm, frame);
    frame.multiply(rotation(X, hang.wrist + .045 * dir * p.swing)).multiply(rotation(Y, dir * hang.hand));
    setWorld(arm.hand, frame);
    if (p.gait.grip) closeHand(skeleton, side, .01 * p.gait.grip * wary);
  }
  return chestYaw;
}

// Fingers curled into a loose fist, with the thumb across the index finger.
const FIST = { index: { mcp: 50, pip: 74, dip: 34, spread: 0 }, middle: { mcp: 56, pip: 80, dip: 38, spread: 0 }, ring: { cup: 3, mcp: 60, pip: 82, dip: 40, spread: 1 },
  pinky: { cup: 7, mcp: 62, pip: 82, dip: 40, spread: 3 }, thumb: { abduct: 12, flex: 20, roll: 14, mcp: 16, ip: 28 } };
function closeHand(skeleton, side, share) {
  const model = handModel(skeleton, side), open = restingHand(model), fist = anglesOf(model, FIST);
  model.apply(open.map((angle, i) => angle + share * (fist[i] - angle)));
}

// Legs of ordinary proportions, for a plan without a figure.
const plain = new WeakMap();
function plainRig(plan) {
  if (!plain.has(plan)) {
    const L = plan.legLength, height = .115 * L;
    const leg = k => ({ a: .49 * L, b: .51 * L, height, heel: new Vector3(0, -height, -.033 * L), ball: new Vector3(0, -.075 * L, .145 * L), toes: toesUnder, offset: new Vector3(k * .128 * L, -.01 * L, 0) });
    plain.set(plan, { legLength: L, breadth: .6, left: leg(1), right: leg(-1), contacts: new WeakMap() });
  }
  return plain.get(plan);
}

// Where the body, both feet and the arms are at one moment, from the plan alone.
// Yaws in radians, to the right. `swing` is how far each arm hangs forward,
// `bend` how much its elbow gives, `lean` how far the trunk tips forward.
export function sampleWalk(plan, t, breadth = .6) {
  if (plan.kind === 'float') return sampleFreeFloat(plan, t);
  const time = clamp(t, 0, plan.duration), p = phase(plan, time, { breadth }), turn = facing(plan, time);
  const { step } = p, feet = {};
  for (const side of sides) {
    let { position, yaw } = plan.feet[side], swing = 0;
    if (step && side !== step.side) ({ position, yaw } = step.support);
    else if (step) {
      const x = clamp((time - step.lift) / (step.land - step.lift)), { s } = travel(step, x);
      position = x === 0 ? step.from.position : x === 1 ? step.to.position : step.arc(s);
      yaw = blend(step.from.yaw, step.to.yaw, s);
      swing = x === 1 ? 0 : x;
    }
    feet[side] = { x: position.x, z: position.z, yaw, swing };
  }
  if (step) carryOver(plainRig(plan), plan, p, p.center);
  if (plan.bearing) p.sway += (plan.bearing.always ? 1 : underWay(plan, time)) * plan.bearing.shift * plan.legLength;
  const { x, z } = p.center.addScaledVector(left(p.yaw), p.sway), carry = 1.8 * (p.carry ?? 0);
  const { bearing } = plan, laden = bearing ? bearing.always ? 1 : underWay(plan, time) : 0, less = dir => bearing ? 1 + laden * (bearing[dir > 0 ? 'left' : 'right'].swing - 1) : 1;
  const arm = dir => less(dir) * (dir * p.swing * (1 + dir * (plan.uneven?.swing ?? 0)) * p.gait.shoulder * degree + carry);
  const elbow = dir => (13 * p.drive + 11 * dir * p.swing) * p.gait.elbow * degree * p.gait.pace + p.gait.bend * degree;
  return { x, z, yaw: p.yaw, lean: (p.carry ?? 0) + (p.brace ?? 0) + degree * (4 * p.drive * p.gait.pace + p.gait.lean) + (plan.carriedLean ?? 0) * (bearing ? laden : underWay(plan, time)), pelvis: turn.pelvis - p.gait.pelvis * degree * (p.hips ?? p.twist),
    chest: turn.chest + p.gait.thorax * degree * (p.chest ?? p.twist), feet,
    swing: { left: arm(1), right: arm(-1) }, bend: { left: elbow(1), right: elbow(-1) } };
}

// The body over its feet at one moment.
function frameOf(rig, plan, time) {
  const frame = frameAt(rig, plan, time);
  body(rig, plan, frame);
  return frame;
}

// The same, on the ground that the plan walks on.
function settled(rig, plan, time) {
  // The swings of the whole route come first: they shape every frame.
  if (plan.ground) readyGround(rig, plan, at => frameOf(rig, plan, at));
  const frame = frameOf(rig, plan, time);
  if (plan.ground) groundFeet(rig, plan, frame);
  return frame;
}

// Where the hips travel, without posing anything. `grounded` also takes them to
// the height that uneven or sloping ground asks for.
export function sampleHips(skeleton, plan, t, grounded = false) {
  if (plan.kind === 'float') {
    const { position, yaw } = sampleFreeFloat(plan, t);
    return { position, yaw };
  }
  const rig = walkingRig(skeleton, plan), frame = (grounded ? settled : frameOf)(rig, plan, clamp(t, 0, plan.duration));
  return { position: frame.center, yaw: frame.p.yaw };
}

// The hips and both feet at one moment of a walk, before any joint turns.
export const frameOfWalk = (skeleton, plan, t) => settled(walkingRig(skeleton, plan), plan, clamp(t, 0, plan.duration));

// Where the clothes hold the arms changes smoothly in a walk. Work it out about ARMS
// seconds apart, a whole number of times in a stride so that a walk in a loop
// closes, each moment once, and pass a cubic curve through the four around `t`.
// Meanwhile the collarbones, which the walk leaves to others, are as they were
// fitted, so an answer never depends on who asked first.
// Returns null where only the pose itself will do.
const ARMS = .1, girdles = new WeakMap();
function asFitted(skeleton) {
  if (!girdles.has(skeleton)) girdles.set(skeleton, skeleton.bones.flatMap((bone, i) => /^(clavicle|scapula|upperarm_half)_/.test(bone.name)
    ? [[bone, new Quaternion().setFromRotationMatrix(new Matrix4().multiplyMatrices(skeleton.boneInverses[skeleton.bones.indexOf(bone.parent)], skeleton.boneInverses[i].clone().invert()))]] : []));
  return girdles.get(skeleton);
}
function armsBeat({ steps }, wish) {
  const lands = steps.filter(step => step.side === steps[0].side).map(step => step.land), i = lands.length >> 1, stride = lands[i + 1] - lands[i];
  return stride > wish ? stride / Math.round(stride / wish) : wish;
}
function restingArms(skeleton, plan, t) {
  if (!wornLevels.has(skeleton) || wornLevels.get(skeleton).fine?.()) return null;
  const rig = walkingRig(skeleton, plan), h = rig.beat ??= armsBeat(plan, ARMS * rig.tempo), x = clamp(t, 0, plan.duration) / h, i = Math.floor(x), u = x - i;
  rig.arms ??= new Map();
  const at = k => {
    if (!rig.arms.has(k)) {
      const lent = asFitted(skeleton), now = lent.map(([bone]) => bone.quaternion.clone());
      for (const [bone, fitted] of lent) bone.quaternion.copy(fitted);
      rig.arms.set(k, poseWalk(skeleton, plan, clamp(k * h, 0, plan.duration), { arms: 'weigh' }));
      lent.forEach(([bone], j) => bone.quaternion.copy(now[j]));
    }
    return rig.arms.get(k);
  };
  const near = [i - 1, i, i + 1, i + 2].map(at), rests = {};
  for (const side of sides) {
    const four = near.map(angles => angles[side]);
    if (four.every(angles => !angles)) continue;
    if (!four.every(Boolean)) return null;
    rests[side] = {};
    for (const key of ['lift', 'tilt']) {
      const [a, b, c, d] = four.map(angles => angles[key]);
      rests[side][key] = b + .5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
    }
  }
  return rests;
}

export function evaluateLocomotionPose(skeleton, plan, t) {
  const frame = poseWalk(skeleton, plan, t);
  wornLevels.get(skeleton)?.afterWalk?.(frame.striding);
  return frame;
}

// `arms: false` leaves the swinging arms where they are and does not rest them
// against the clothes. That is most of the cost of a pose.
// `arms: 'exact'` solves them for this very moment, and `'weigh'` returns what the solver
// finds without moving them.
export function poseWalk(skeleton, plan, t, { arms = true } = {}) {
  if (!Number.isFinite(t)) throw TypeError('Expected time in seconds');
  giveBack(skeleton);
  if (plan.kind === 'float') return poseFreeFloat(skeleton, plan, t, arms);
  if (plan.kind === 'run') return runningPose(skeleton, plan, clamp(t, 0, plan.duration), (side, share) => closeHand(skeleton, side, share));
  const swings = plan.armSwing !== false, rests = arms === true && swings ? restingArms(skeleton, plan, t) : null;
  const rig = walkingRig(skeleton, plan);
  const time = clamp(t, 0, plan.duration);
  const frame = settled(rig, plan, time);
  const { p, center, orient, pelvisYaw, feet } = frame;
  for (const side of sides) feet[side].hip.add(center);
  const pelvis = rig.pelvis.b;
  pelvis.position.copy(center).applyMatrix4(new Matrix4().copy(pelvis.parent.matrixWorld).invert());
  setWorld(rig.pelvis, orient);
  for (const side of sides) poseLeg(rig[side], feet[side], p.yaw);
  const chestYaw = poseUpper(skeleton, rig, plan, p, orient);
  const free = { ...plan.armSwing, swing: smooth(p.drive) };
  if (arms === 'weigh') return weighArms(skeleton, free);
  if (arms && swings) {
    // Forearms before the belly don't hang against the side of the body.
    const angles = rests ?? weighArms(skeleton, free), share = 1 - .65 * Math.min(1, p.gait.fold * p.wary / 30);
    if (share < 1) for (const side in angles) for (const key in angles[side]) angles[side][key] *= share;
    hangArms(skeleton, free, angles);
  }
  pelvis.updateWorldMatrix(true, true);
  return { time, feet, pelvis: center, yaw: p.yaw, pelvisYaw, chestYaw,
    headYaw: plan.headLead === false ? chestYaw : p.facing.head, gazeYaw: p.facing.gaze,
    sway: p.sway, apa: plan.apa ? clamp(time / plan.apa.end) : 1, striding: strideShare(plan, time),
    doubleSupport: feet.left.planted && feet.right.planted,
    clearance: Math.hypot(feet.left.ankle.x - feet.right.ankle.x, feet.left.ankle.z - feet.right.ankle.z) };
}
