// Pose a figure as one of the people of a plan, at any second in any order.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { hangArms, weighArms } from '../shared/arm-clearance.mjs';
import { heelsOf } from '../shared/heels.mjs';
import { SHOULDER_STRETCH } from '../shared/scapulohumeral.mjs';
import { createChannelMixer } from './channel-mixer.mjs';
import { evaluateLocomotionPose, measureLegs } from './footstep-pose.mjs';
import { poseLeg, rigFor, setWorld, sides } from './locomotion-rig.mjs';
import { createIdleLife } from './idle-life.mjs';
import { evaluateAided, standAided } from './aided.mjs';
import { bagAt } from './bag.mjs';
import { carriedLoad } from './carried-load.mjs';
import { carrying, createRiderActor, holdOn, leaning, pulling, pushing, stoop, supportsOf } from './meeting-aids.mjs';
import { timeInto, trackAt, walkAt, whileThere } from './track.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { createPocketHands } from './pocket-hands.mjs';
import { naturalSpeed } from './walker.mjs';
import { planStance } from './ways-to-stand.mjs';
import { createWaitingHands } from './waiting-pose.mjs';
import { lookAround, peekAt, shiftAt, standing as standsFrom, stepAt, waitAt, weightAt, withoutPhone } from './waiting.mjs';

const up = new Vector3(0, 1, 0), q = new Quaternion(), p = new Quaternion();
const spine = ['spine_01', 'spine_02', 'spine_03'], degree = Math.PI / 180;
// Knees as soft as at the last moment of a walk, over feet that stay where they
// stand, by the plan of that walk.
function softKnees({ bones, root, skeleton, setPose }, rest) {
  const height = () => (root.updateMatrixWorld(true), bones.pelvis.getWorldPosition(new Vector3()).y), at = name => bones[name].getWorldPosition(new Vector3());
  setPose({ surfaceY: 0 });
  const tall = height(), legs = ['l', 'r'].map(side => {
    const [hip, knee, ankle] = ['thigh_', 'calf_', 'foot_'].map(name => at(name + side));
    return { side, thigh: knee.clone().sub(hip), shank: ankle.sub(knee) };
  });
  const { feet } = evaluateLocomotionPose(skeleton, rest, 0);
  // From the place of a foot in a plan to its ankle, facing ahead.
  const ankles = Object.fromEntries(sides.map(side => {
    const foot = rest.apa ? rest.steps[0][rest.steps[0].side === side ? 'from' : 'support'] : rest.feet[side];
    return [side, feet[side].ankle.clone().sub(foot.position).applyAxisAngle(up, foot.yaw)];
  }));
  const knees = plan => {
    setPose({ surfaceY: 0 });
    evaluateLocomotionPose(skeleton, plan, plan.duration);
    // The wider somebody stands, the lower the hips.
    const { apart = 0 } = plan, lower = tall - height();
    return { apart, joints: Object.assign({}, ...legs.map(({ side, thigh, shank }) => {
      const ahead = (side === 'l' ? 1 : -1) * apart / 2;
      // The thigh goes forward by an angle and the shank back by as much as brings
      // the ankle under the hip again.
      const long = Math.hypot(shank.y, shank.z), behind = Math.atan2(shank.z, -shank.y);
      const bent = up => {
        const c = Math.cos(up), s = Math.sin(up), z = ahead + thigh.z + shank.z - thigh.z * c + thigh.y * s;
        return { back: behind - Math.asin(z / long), high: thigh.y * c + thigh.z * s - Math.sqrt(long * long - z * z) };
      };
      // From a straight leg on.
      let least = Math.atan2(ahead + thigh.z + shank.z, -thigh.y - shank.y) - Math.atan2(thigh.z, -thigh.y), most = least + .6;
      for (let i = 0; i < 30; i++) {
        const up = (least + most) / 2;
        if (bent(up).high < thigh.y + shank.y + lower) least = up; else most = up;
      }
      const back = bent(least).back;
      return { ['hip_' + side]: { raise: least / degree }, ['knee_' + side]: { flex: (least + back) / degree }, ['ankle_' + side]: { flex: -back / degree } };
    })) };
  };
  return { knees, ankles };
}
// Somebody's own way to stand, with the feet where this walk left them.
const stanceAfter = (skeleton, standing, { feet, targetPos: { x, z }, targetYaw }) => ({ ...standing, feet: planStance(skeleton, { habit: standing.habit, mark: { root: { x, z, yaw: -targetYaw } }, leftFoot: feet.left, rightFoot: feet.right }).feet });
// Keep both feet exactly where the last walk of a plan left them, or one on a
// small step from there. The knees go between the feet and the hips.
function standOn(skeleton, { feet, targetYaw }, ankles, step, ground) {
  const rig = rigFor(skeleton);
  const marks = sides.map(side => {
    const { position, yaw, high } = step?.side === side ? { position: new Vector3(step.x, 0, step.z), yaw: step.yaw, high: step.high } : { ...feet[side], high: 0 };
    const ankle = ankles[side].clone().applyAxisAngle(up, -yaw).add(position);
    ankle.y += high;
    return { leg: rig[side], ankle, yaw };
  });
  if (ground) {
    // Let the loaded knee give enough that the farther shoe can stay planted.
    const lower = Math.max(0, ...marks.map(({ leg, ankle }) => {
      const { x, y, z } = leg.hip.b.getWorldPosition(new Vector3()).sub(ankle);
      return y - Math.sqrt(Math.max(0, (leg.a + leg.b) ** 2 - x * x - z * z));
    }));
    if (lower > 0) {
      const pelvis = rig.pelvis.b, point = pelvis.getWorldPosition(new Vector3()).addScaledVector(up, -lower);
      pelvis.position.copy(pelvis.parent.worldToLocal(point));
      pelvis.updateWorldMatrix(false, true);
    }
  }
  for (const { leg, ankle, yaw } of marks) {
    const hip = leg.hip.b.getWorldPosition(new Vector3());
    poseLeg(leg, { hip, ankle, yaw, pitch: 0, toeBend: 0 }, targetYaw);
  }
}
// How far the neck turns against the chest, in radians. The eyes do the rest.
const NECK = 1.2;

const ease = x => {
  const u = MathUtils.clamp(x, 0, 1);
  return u * u * (3 - 2 * u);
};

// Turn a bone and all it carries, about the vertical to the right.
export function turn(bone, angle, axis = up) {
  orient(bone, bone.getWorldQuaternion(q).premultiply(new Quaternion().setFromAxisAngle(axis, -angle)));
}

function orient(bone, world) {
  bone.parent.getWorldQuaternion(p);
  bone.quaternion.copy(p.invert()).multiply(world).normalize();
  bone.updateWorldMatrix(false, true);
}

// Who somebody is for a planner: their outline and legs, as they stand. A figure
// may bring a walk of its own as `gait` and the ways it stands and waits as `waits`. With
// `pushes`, the name or the record of a pram, a rollator or a chair, they have
// it before them, and with `rider: true` somebody sits in it. `uses: 'stick'`
// has them walk with a stick in `hand`, `pulls` with a case behind it, and
// `carries` with a bag that they set down before their feet while they queue.
// `loads`, as for `carriedLoad`, is the weight of the bags they wear.
export function describeWalker(human, outline, { pushes, rider, uses, pulls, carries, hand, loads, ...person } = {}) {
  if ([loads ?? []].flat().some(({ as }) => as === 'hand' || as === 'box')) throw new RangeError('Expected loads that are worn. A bag in the hand comes with carries');
  const { length, hips } = measureLegs(human.skeleton), { gait, waits } = human, small = gait ? Math.min(1, length / .82) : 1, heels = heelsOf(human.skeleton);
  const stage = human.meta?.stage;
  return { outline, legLength: length, stanceWidth: MathUtils.clamp(hips.l[0] - hips.r[0], .15 * small, .4), stepWidth: .12 * small, ...heels && { heels }, ...loads && { carrying: carriedLoad(loads) }, ...gait && { ...gait, speed: naturalSpeed(length, gait.profile) }, ...waits && { waits }, ...pushes && pushing(human, outline, pushes, { rider }), ...uses && leaning(human, outline, uses, { hand }), ...pulls && pulling(human, outline, pulls, { hand }), ...carries && carrying(human, outline, carries, { hand }), ...person, ...stage && stage !== 'adult' && { stage } };
}

// The look two people give each other as they come closer, some two seconds
// before they pass. Where one has to turn the shoulders for it, a nod follows,
// and now and then without a reason.
function glance(track, people, t) {
  let best = null;
  for (const { time, with: i, share = 0 } of track.meets ?? []) {
    // Each at a moment of their own, and away again before they are level.
    const draw = channel => MathUtils.clamp(.5 + .3 * sampleMotorNoise(7.3 * i, { seed: track.person.seed ?? 0, channel }).value, 0, 1);
    const left = time - t, off = .5 + .4 * draw(216), weight = ease((2 + .6 * draw(217) - left) / .4) * ease((left - off) / .35);
    if (weight <= (best?.weight ?? 0) || !people[i]) continue;
    const other = trackAt(people[i], t);
    if (other) best = { weight, other, eyes: .94 * people[i].person.outline.head.high, nod: share > .3 || draw(218) > .6 ? ease((off + .85 - left) / .25) * ease((left - off - .25) / .3) : 0 };
  }
  return best;
}

// From 0 on the way to 1 for somebody who stands and doesn't set off yet.
function rested(track, walk, t) {
  const [from, until] = standsFrom(track, track.walks.indexOf(walk), Infinity);
  return ease(until - t) * (walk.start === -Infinity ? 1 : ease(t - from));
}

// Lean out to look past somebody. The feet stay, and the face stays level and
// on what the eyes are on.
function leanOut(bones, { turn: angle, tilt }, yaw) {
  const ahead = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  for (const name of spine) {
    turn(bones[name], angle / spine.length);
    turn(bones[name], -tilt / spine.length, ahead);
  }
  for (const name of ['neck_01', 'head']) {
    turn(bones[name], -angle / 2);
    turn(bones[name], .35 * tilt, ahead);
  }
}

// The collarbone gives towards the grip when the chest turns away from it.
// Move the shoulder along its arc until the wrist is back within reach.
function giveAtCollar(collar, shoulder, wrist, reach) {
  const base = collar.getWorldPosition(new Vector3()), from = shoulder.clone().sub(base), line = wrist.clone().sub(base);
  const radius = from.length(), distance = line.length();
  if (!radius || !distance) return;
  line.divideScalar(distance);
  const along = Math.min(radius, (radius ** 2 + distance ** 2 - reach ** 2) / (2 * distance));
  const to = from.clone().projectOnPlane(line).setLength(Math.sqrt(Math.max(0, radius ** 2 - along ** 2))).addScaledVector(line, along);
  const give = new Quaternion().setFromUnitVectors(from.normalize(), to.normalize()), still = new Quaternion();
  still.rotateTowards(give, SHOULDER_STRETCH.lift * degree);
  orient(collar, collar.getWorldQuaternion(new Quaternion()).premultiply(still));
}

// Turn around the planted stick by keeping the same wrist position and grip
// orientation. Move the elbow in its existing bend plane as the shoulder turns.
function turnWithStick({ bones, skeleton }, side, angle) {
  const { arm, forearm, hand } = rigFor(skeleton)[side];
  const point = ({ b }) => b.getWorldPosition(new Vector3()), wrist = point(hand), elbow = point(forearm), initial = point(arm);
  const grip = hand.b.getWorldQuaternion(new Quaternion()), a = initial.distanceTo(elbow), b = elbow.distanceTo(wrist);
  const before = initial.distanceTo(wrist), back = Math.min(a + b, Math.max(before, a + b - .001));
  const yaw = amount => leanOut(bones, { turn: amount, tilt: 0 }, 0);
  const collar = bones['clavicle_' + side[0]];
  let rest;
  let amount = angle;
  yaw(amount);
  let shoulder = point(arm), reach = shoulder.distanceTo(wrist);
  if (reach > back + 1e-8) {
    rest = collar.quaternion.clone();
    giveAtCollar(collar, shoulder, wrist, back);
    shoulder = point(arm);
    reach = shoulder.distanceTo(wrist);
  }
  for (let i = 0; reach > back + 1e-8 && i < 5; i++) {
    const next = amount * Math.max(0, (back - before) / (reach - before) - 1e-5);
    yaw(next - amount);
    amount = next;
    shoulder = point(arm);
    reach = shoulder.distanceTo(wrist);
  }
  if (reach > back + 1e-8) {
    collar.quaternion.copy(rest);
    yaw(-amount);
    return;
  }
  const axis = wrist.clone().sub(shoulder).divideScalar(reach), along = (a * a + reach * reach - b * b) / (2 * reach);
  const out = elbow.sub(shoulder);
  out.addScaledVector(axis, -out.dot(axis)).normalize();
  const bent = shoulder.clone().addScaledVector(axis, along).addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along)));
  const aim = (link, from, start, end) => {
    const change = new Quaternion().setFromUnitVectors(from.sub(start).normalize(), end.clone().sub(start).normalize());
    setWorld(link, change.multiply(link.b.getWorldQuaternion(new Quaternion())).multiply(link.q.clone().invert()));
    link.b.updateWorldMatrix(false, true);
  };
  aim(arm, point(forearm), shoulder, bent);
  aim(forearm, point(hand), point(forearm), wrist);
  setWorld(hand, grip.multiply(hand.q.clone().invert()));
  hand.b.updateWorldMatrix(false, true);
}

// Follow the same path around the hips as the forearm in placeOutline. If
// contact with the clothes already gives the arm that room, keep its balance.
function clearPassingArms(skeleton, outline, enabled, passing) {
  const angles = weighArms(skeleton, enabled);
  if (passing?.aside) {
    const { chest, pelvis, aside } = passing;
    for (const side of sides) {
      const arm = angles[side];
      if (!arm) continue;
      const sign = side === 'left' ? 1 : -1;
      const round = angle => .15 * Math.max(0, sign * (angle - pelvis) - .05);
      const out = round(chest) - round(chest - aside.angle);
      if (out > 0) {
        const lift = outline.arm.upper * Math.sin(arm.lift);
        arm.tilt = Math.max(arm.tilt, Math.atan2(out - lift, outline.forearm.lower + .1));
      }
    }
  }
  hangArms(skeleton, enabled, angles);
}

// Eyes on the phone or the watch, on something around for a moment, or on the
// counter past the line: each goes on top of the one before by its weight. They
// blend as directions, because on a straight line from something far away to a
// phone nearly all of the turn would come at the very end.
function wander({ head: { high } }, { x, z, yaw }, held, wait, peek, look, rest, surfaceY) {
  const eyes = .94 * high, layers = [], add = (point, head, eye = head) => {
    const across = Math.hypot(point.x, point.z), rise = point.y - eyes;
    layers.push({ yaw: Math.atan2(point.x, point.z), pitch: Math.atan2(rise, across), near: 1 / Math.hypot(across, rise), head, eye });
  };
  if (held) add(held, wait.weight);
  // Nobody looks around from the watch.
  const free = wait?.kind === 'watch' ? 1 - wait.weight : 1;
  if (look) add(new Vector3(-3 * Math.sin(look.yaw), eyes + 3 * look.pitch, 3 * Math.cos(look.yaw)), free * look.weight, free * look.eyes);
  if (peek) add(new Vector3(peek.to.x - x, .85 * high, peek.to.z - z).applyAxisAngle(up, -yaw), peek.weight);
  if (!layers.length) return {};
  const aim = part => {
    const sum = { yaw: 0, pitch: 0, near: 0 };
    let left = 1;
    for (const layer of layers.toReversed()) {
      for (const key in sum) sum[key] += left * layer[part] * layer[key];
      left *= 1 - layer[part];
    }
    const weight = 1 - left, { yaw: a, pitch: b, near } = weight > 1e-6 ? { yaw: sum.yaw / weight, pitch: sum.pitch / weight, near: sum.near / weight } : layers[0], level = Math.cos(b) / near;
    return { weight: rest * weight, target: new Vector3(level * Math.sin(a), eyes + Math.sin(b) / near, level * Math.cos(a)).applyAxisAngle(up, yaw).add(new Vector3(x, surfaceY, z)).toArray() };
  };
  const head = aim('head'), eye = aim('eye');
  return { gaze: { target: eye.target, weight: eye.weight, headTarget: head.target, headWeight: head.weight, headShare: .65 } };
}

// Turn the face from where it is towards a point in the world, and then the eyes.
// `ahead` is the way of the face in the frame of the head bone. What lies behind
// is looked at over the shoulder nearer to it, or over the left one with 1 as
// `around` and the right one with -1.
const FACE = { yaw: 1.1, pitch: .6, neck: .4 };
export function lookTo(human, ahead, entry, target, weight, share, around = 0) {
  const { neck_01: neck, head, eye_l, eye_r } = human.bones, eyes = eye_l ? eye_l.getWorldPosition(new Vector3()).lerp(eye_r.getWorldPosition(new Vector3()), .5) : head.getWorldPosition(new Vector3());
  const face = ahead.clone().applyQuaternion(head.getWorldQuaternion(new Quaternion())).normalize(), way = target.clone().sub(eyes).normalize(), off = Math.atan2(way.x, way.z) - Math.atan2(face.x, face.z), part = weight * share, short = Math.atan2(Math.sin(off), Math.cos(off));
  const yaw = MathUtils.clamp(short * around < -1 ? short + 2 * Math.PI * around : short, -FACE.yaw, FACE.yaw) * part, pitch = MathUtils.clamp(Math.asin(way.y) - Math.asin(face.y), -FACE.pitch, FACE.pitch) * part;
  for (const [bone, own] of [[neck, FACE.neck], [head, 1 - FACE.neck]]) turn(bone, -own * yaw);
  const across = new Vector3(-Math.cos(Math.atan2(face.x, face.z) + yaw), 0, Math.sin(Math.atan2(face.x, face.z) + yaw));
  for (const [bone, own] of [[neck, FACE.neck], [head, 1 - FACE.neck]]) turn(bone, -own * pitch, across);
  human.updateOptics?.({ ...entry, gaze: { target, weight, headWeight: 0 } });
}

/**
 * Draw `human` as the person `track` of a plan. `people`, all tracks of the
 * plan, lets them look at whom they meet. What they ride or push comes back as
 * `thing` and a stick as `aids.left` or `aids.right`, for `moveAid`. With a
 * `phone` from `createPhone`, those who read one in a queue have it in the hand.
 * With a plan from `planStanding` as `standing`, they stand in their own way.
 * `claims` gets the mixer, books channels for something else they do and returns
 * its layers. `lean` is that of `createIdleLife`.
 */
export function createMeetingActor(human, track, { seed = track.person.seed ?? 0, surfaceY = 0, pose = {}, habit, people = [], phone, standing, claims, lean } = {}) {
  // Before a small step the weight goes over the foot that stays.
  const legs = measureLegs(human.skeleton), over = .55 * (legs.hips.l[0] - legs.hips.r[0]);
  if (track.shuffles?.length) lean ??= t => ({ x: over * weightAt(track, whileThere(track, t)) });
  const life = { seed, legs, seekable: true, restlessness: track.person.restlessness, ...lean && { lean }, ...habit !== undefined && { habit } }, idle = createIdleLife(life);
  const { aid, bag, outline, support } = track.person, held = support && supportsOf(human, track);
  if (outline.rides) return createRiderActor(human, track, { seed, life: idle, people });
  const ground = track.shifts !== undefined && !held && !outline.grips;
  const waits = phone ? track.waits ?? [] : (track.waits ?? []).map(withoutPhone);
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const facing = new Vector3(0, 0, 1).applyQuaternion(human.bones.head.getWorldQuaternion(new Quaternion()).invert());
  const { knees, ankles } = softKnees(human, track.walks[0].plan), stands = track.walks.map(({ plan }) => knees(plan)), mixer = createChannelMixer({ layers: { walk: { priority: 1 } } }), hands = createWaitingHands(human, outline, waits, { phone, seed });
  for (const { start, plan, late } of track.walks) if (start > -Infinity) {
    // Both feet carry again before the first step.
    const at = Math.max(0, start - .7), fadeIn = Math.max(0, start - at), until = start + plan.duration + (late?.(Infinity) ?? 0);
    mixer.claim('walk', { channels: ['spine', 'head'], at, fadeIn, until });
    // Hips and legs let go together, or the feet would slide.
    mixer.claim('walk', { channels: ['root', 'pelvis', 'legs'], at, fadeIn, until, fadeOut: .5 });
  }
  const more = claims?.(mixer);
  const own = standing && !held && track.walks.map(({ plan }) => createIdleLife({ ...life, standing: stanceAfter(human.skeleton, standing, plan) }));
  return function draw(seconds, state = {}) {
    const t = whileThere(track, seconds), walk = walkAt(track, t), { start, plan, twist, look: ahead } = walk, time = timeInto(walk, t), walking = start > -Infinity && time < plan.duration;
    const early = walking && time < .5 * plan.duration, stood = stands[Math.max(0, track.walks.indexOf(walk) - early)], place = early ? plan.apa.rest.center : plan.targetPos;
    const root = { x: place.x, z: place.z, yaw: -(walking ? plan.apa.rest.yaw : plan.targetYaw) }, shift = !walking && shiftAt(track, t);
    if (shift) {
      root.x += shift.x * Math.cos(root.yaw);
      root.z -= shift.x * Math.sin(root.yaw);
    }
    const from = Math.max(0, track.walks.indexOf(walk) - early);
    const seen = walking && glance(track, people, t), wait = waitAt({ waits }, t), peek = peekAt(track, t);
    const look = track.waits && !walking ? wander(outline, root, hands.eyesOn(wait), wait, peek, lookAround(track, t), rested(track, walk, t), surfaceY) : {};
    const at = bag && bagAt(track, t), minding = at && (at.pushes ? ease(time / .35) * ease((.75 * plan.duration - time) / .4) : ease(3 * at.held) * ease(3 - 3 * at.off));
    const frame = (own?.[from] ?? idle).sample(t, { ...state, apart: own ? 0 : stood.apart, pose: { surfaceY, ...pose, ...state.pose, root }, mixer, layers: { ...more, walk: { root, joints: stood.joints } } });
    // A look goes on top of idle life, so that it comes and goes by its weight.
    human.setPose({ ...look, ...frame.pose });
    let aided;
    if (peek) leanOut(human.bones, peek, root.yaw);
    if (shift) leanOut(human.bones, { turn: 0, tilt: shift.tilt }, root.yaw);
    if (bag && !walking) stoop(human, track, t, plan.targetYaw);
    if (!walking) standOn(human.skeleton, plan, ankles, stepAt(track, t), ground);
    if (held && !walking) aided = standAided(human, held[track.walks.indexOf(walk)], plan.targetYaw);
    if (walking) {
      if (held) aided = evaluateAided(human, held[track.walks.indexOf(walk)], time);
      else evaluateLocomotionPose(human.skeleton, plan, time);
      const angle = twist?.(time) ?? 0, back = ahead?.(time) ?? 0;
      const passing = track.turns?.length || seen?.nod ? trackAt(track, t) : null, aside = passing?.aside;
      const free = side => plan.armSwing !== false && plan.armSwing?.[side] !== false && support?.hand !== side;
      if (angle || back) {
        for (const name of spine) turn(human.bones[name], angle / spine.length);
        const level = NECK * Math.tanh((back + angle) / NECK);
        turn(human.bones.neck_01, -.45 * level);
        turn(human.bones.head, -.55 * level);
      }
      if (aside) {
        const { yaw, chest } = passing;
        if (support) turnWithStick(human, support.hand, aside.angle);
        else {
          // The shoulders give sideways. The free arms follow their yaw but
          // keep hanging over the floor as the chest tips underneath them.
          const arms = aside.tilt ? sides.filter(free).map(side => {
            const bone = human.bones['upperarm_' + side[0]];
            return [bone, bone.getWorldQuaternion(new Quaternion())];
          }) : [];
          leanOut(human.bones, { turn: aside.angle, tilt: aside.tilt }, -yaw);
          const around = new Quaternion().setFromAxisAngle(up, -aside.angle);
          for (const [bone, before] of arms) orient(bone, before.premultiply(around));
        }
        // The free arm on the side of the passerby stops swinging.
        if (aside.swing) turn(human.bones['upperarm_' + aside.side[0]], -aside.swing, new Vector3(Math.cos(chest), 0, Math.sin(chest)));
      }
      const amount = Math.max(ease((Math.abs(angle) + Math.abs(back)) / .15), ease(Math.abs(aside?.angle ?? 0) / .1));
      if (amount) clearPassingArms(human.skeleton, outline, { swing: 1, left: free('left') && amount, right: free('right') && amount }, passing);
      if (seen?.nod) {
        const yaw = passing.head ?? 0;
        turn(human.bones.head, -.14 * seen.nod, new Vector3(Math.cos(yaw), 0, Math.sin(yaw)));
      }
    }
    const taken = aid && holdOn(human, track, t);
    // The legs have moved the pocket since.
    if (['pocket', 'hooked'].includes(frame.handUse?.use)) createPocketHands(human).apply();
    hands.pose(wait);
    // A look goes on top of the walk and of whatever the trunk does.
    if (minding) lookTo(human, facing, frame.pose, new Vector3(at.x, surfaceY + at.y + .8 * bag.record.size[1], at.z), minding, .8);
    else if (seen) lookTo(human, facing, frame.pose, new Vector3(seen.other.x, surfaceY + seen.eyes, seen.other.z), seen.weight, .8);
    return { ...frame, walking, ...taken, ...bag && holdOn(human, track, t), ...aided && { aids: aided.aids, hands: aided.hands } };
  };
}
