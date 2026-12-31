import { Vector3 } from 'three';
import { hang, hangArms, weighArms } from '../shared/arm-clearance.mjs';
import { toesUnder } from '../shared/sole-profile.mjs';
import { track, mix } from './motion-track.mjs';
import { clamp, degree, sign, smooth, strideShare } from './footstep-plan.mjs';
import { X, Y, Z, sides, carryArm, face, legGeometry, poseLeg, rigFor, rotation, setWorld } from './locomotion-rig.mjs';
import { EARTH_GRAVITY as G } from './gravity.mjs';
import { MASS } from './segment-mass.mjs';
import { hipsOver, lower, pivoted } from './terrain-feet.mjs';

const prepared = new WeakMap();
const up = new Vector3(0, 1, 0);

// Last value at or before time, or -1 before the first entry.
function before(items, time, key) {
  let a = 0, b = items.length;
  while (a < b) {
    const m = (a + b) >>> 1;
    if (items[m][key] <= time) a = m + 1;
    else b = m;
  }
  return a - 1;
}

function stancePitch(strike, push, u, run) {
  const roll = mix(.57, .38, run);
  return strike * (1 - smooth(u / mix(.18, .24, run))) + push * smooth((u - roll) / (1 - roll));
}

function ankleOf(leg, plant, pitch, toeBend, height) {
  const sole = leg.sole ? leg.sole(pitch, toeBend) : pivoted(leg, pitch);
  return new Vector3(0, height + sole.height, sole.forward).applyQuaternion(face(plant.yaw)).add(plant.position);
}

function footTrack(plan, side) {
  const steps = plan.steps.filter(step => step.side === side);
  const initial = { to: plan.feet[side], land: 0, strike: 0,
    push: (side === plan.firstSide ? (plan.apa ? -9 : 0) : -24) * degree, takeoff: steps[0].lift };
  const contacts = [initial, ...steps];
  const swings = steps.map((step, i) => {
    const prev = contacts[i], duration = step.land - step.lift;
    const gait = plan.gait(step.lift + .48 * duration);
    const run = gait.run, tuck = gait.tuck * (i ? 1 : .40) * (step.kind === 'close' ? .48 : 1);
    // Fold behind the hip, pull the thigh through, then let the knee extend
    // before contact. The relative timing stays smooth as the stance shortens.
    const start = prev.to.position.clone().sub(plan.startPos).dot(plan.forward);
    const length = step.to.position.clone().sub(prev.to.position).dot(plan.forward);
    const ahead = u => plan.at(step.lift + u * duration).distance;
    const back = start - ahead(0), front = start + length - ahead(1);
    // Bring the thigh through before reaching for the ground under the hips.
    const drive = .14 * plan.legLength * clamp((plan.at(step.land).speed / plan.scale - 2) / 2.5);
    const relative = (u, r, plain) => length > .18 * plan.legLength
      ? mix(plain, clamp((ahead(u) + r - start) / length), run) : plain;
    const advance = track([[0, 0],
      [.22, relative(.22, back - .065 * plan.legLength, .13)],
      [.44, relative(.44, mix(back, front, .30) + .35 * drive, .45)],
      [.70, relative(.70, mix(back, front, .66) + drive, .80)],
      [.87, relative(.87, front + .025 * plan.legLength + .35 * drive, .95)], [1, 1]]);
    const rise = track([[0, 0], [.20, .52 * tuck], [.36, tuck], [.52, .87 * tuck],
      [.76, .35 * tuck], [1, 0]]);
    const pitch = track([[0, prev.push], [.23, Math.max(-83 * degree, prev.push - 21 * run * degree)], [.40, -59 * run * degree],
      [.68, -21 * run * degree], [.85, mix(3, -2, run) * degree], [1, step.strike]]);
    const knee = track([[0, 29], [.15, .66 * gait.swingKnee], [.38, gait.swingKnee], [.55, .91 * gait.swingKnee],
      [.76, .52 * gait.swingKnee], [.93, 24], [1, 21]]);
    return { advance, rise, pitch, duration, run, knee };
  });
  return (leg, time) => {
    const index = before(contacts, time, 'land'), step = contacts[index], next = contacts[index + 1];
    let plant = step.to, clearance = 0, progress = 0, swing = null, pitch = 0, toeShare = 1, knee, run;
    if (time > step.takeoff && next) {
      const curve = swings[index];
      swing = clamp((time - step.takeoff) / curve.duration);
      progress = curve.advance(swing);
      plant = { position: step.to.position.clone().lerp(next.to.position, progress), yaw: mix(step.to.yaw, next.to.yaw, progress) };
      clearance = curve.rise(swing);
      pitch = curve.pitch(swing);
      knee = curve.knee(swing);
      run = curve.run;
      toeShare = 1 - smooth(swing / .27) + smooth((swing - .74) / .26);
    } else if (Number.isFinite(step.takeoff) && step.takeoff > step.land) {
      pitch = stancePitch(step.strike, step.push, (time - step.land) / (step.takeoff - step.land), step.profile?.run ?? 0);
    }
    const toeBend = pitch < 0 ? toesUnder(-pitch) * toeShare : 0;
    const ankle = ankleOf(leg, plant, pitch, toeBend, plan.height + clearance);
    return { side, plant, yaw: plant.yaw, pitch, toeBend, ankle, clearance, swing, progress, knee, run,
      planted: swing === null, patch: swing !== null ? null : pitch > 0 ? 'heel' : pitch < 0 ? 'ball' : 'flat' };
  };
}

function upper(rig, plan, motion, orient, shapeHand) {
  const { yaw, armSwing, headLead } = plan, { pulse, drive, gait } = motion;
  const chestYaw = yaw - gait.chest * pulse * degree;
  const skeleton = rig.pelvis.skeleton;
  const frame = face(chestYaw).multiply(rotation(Z, -.37 * motion.list)).multiply(rotation(X, gait.lean * drive * degree));
  rig.spine.forEach((link, i) => setWorld(link, orient.clone().slerp(frame, (i + 1) / rig.spine.length)));
  if (headLead !== false && rig.head && rig.neck) {
    const head = face(yaw).multiply(rotation(X, (.7 * Math.cos(2 * motion.phase) + .13 * gait.lean) * drive * degree));
    setWorld(rig.neck, frame.clone().slerp(head, .46));
    setWorld(rig.head, head);
  }
  for (const side of sides) {
    if (armSwing === false || armSwing[side] === false) continue;
    const arm = rig[side], dir = sign(side), swing = dir * motion.arm;
    const turn = frame.clone().multiply(rotation(Z, dir * (hang.abduct + drive * mix(.02, .10, gait.run))))
      .multiply(rotation(X, hang.back - drive * (gait.swing * swing - 2 * gait.run) * degree))
      .multiply(rotation(Y, -dir * mix(hang.roll, .16 + .14 * swing, gait.run)));
    carryArm(skeleton, side, arm.arm, turn);
    const bend = mix(hang.flex + drive * (13 + 9 * swing) * degree, (92.5 + 6 * swing) * degree, gait.run);
    turn.multiply(rotation(X, -bend)).multiply(rotation(Y, dir * mix(hang.supinate, .30, gait.run)));
    setWorld(arm.forearm, turn);
    turn.multiply(rotation(X, hang.wrist + .035 * swing)).multiply(rotation(Y, dir * hang.hand));
    setWorld(arm.hand, turn);
    shapeHand?.(side, drive * (.08 + .44 * gait.run));
  }
  if (motion.arms) hangArms(skeleton, {}, motion.arms);
  return chestYaw;
}

function weigh(out, a, b, [share, at]) {
  out.addScaledVector(a, share * (1 - at)).addScaledVector(b, share * at);
}
const point = bone => bone.getWorldPosition(new Vector3());
const upperShare = MASS.trunk[0] + MASS.head[0] + 2 * (MASS.upper[0] + MASS.fore[0] + MASS.hand[0]);

function upperMass(rig, center, offsets) {
  const result = new Vector3();
  const shoulders = point(rig.left.arm.b).lerp(point(rig.right.arm.b), .5);
  weigh(result, center.clone().add(offsets.left).lerp(center.clone().add(offsets.right), .5), shoulders, MASS.trunk);
  result.addScaledVector(point(rig.head?.b ?? rig.spine.at(-1).b).addScaledVector(up, .06 * rig.legLength), MASS.head[0]);
  for (const side of sides) {
    const arm = rig[side], a = point(arm.arm.b), b = point(arm.forearm.b), c = point(arm.hand.b);
    weigh(result, a, b, MASS.upper);
    weigh(result, b, c, MASS.fore);
    weigh(result, c, arm.knuckle ? point(arm.knuckle) : c, MASS.hand);
  }
  return result.addScaledVector(center, -upperShare);
}

// Carry the heel under the body in early swing and extend the knee late.
// Keep the planned sole clearance as the lower bound. Near full extension,
// lift the trailing sole the small amount needed to reach it without stretch.
function swingHeight(leg, foot, hip) {
  const { swing, ankle, clearance, knee, run } = foot;
  if (swing === null) return ankle.y;
  const x = hip.x - ankle.x, z = hip.z - ankle.z, h = x * x + z * z;
  const at = bend => hip.y - Math.sqrt(Math.max(0, leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(bend * degree) - h));
  const envelope = smooth(swing / .23) * smooth((1 - swing) / .20);
  const target = clamp(at(knee), ankle.y - .60 * clearance, ankle.y + .05 * leg.a);
  const y = mix(ankle.y, target, envelope * run);
  return -lower(-y, -at(5), .011 * envelope);
}

function massOf(rig, plan, center, offsets, feet, bodyMass) {
  const mass = bodyMass.clone().addScaledVector(center, upperShare);
  for (const side of sides) {
    const leg = rig[side], foot = feet[side], hip = center.clone().add(offsets[side]);
    const ankle = foot.ankle.clone();
    ankle.y = swingHeight(leg, foot, hip);
    const { knee } = legGeometry(leg, { ...foot, hip, ankle }, plan.yaw);
    const ball = leg.ball.clone().applyQuaternion(face(foot.yaw).multiply(rotation(X, -foot.pitch))).add(ankle);
    weigh(mass, hip, knee, MASS.thigh);
    weigh(mass, knee, ankle, MASS.shank);
    weigh(mass, ankle, ball, MASS.foot);
  }
  return mass;
}

function seat(rig, center, orient) {
  const pelvis = rig.pelvis.b;
  pelvis.position.copy(pelvis.parent.worldToLocal(center.clone()));
  setWorld(rig.pelvis, orient);
}

function frameAt(plan, tracks, phaseAt, rig, time) {
  const gait = plan.gait(time), drive = smooth(plan.at(time).speed / (1.1 * plan.scale));
  const phase = phaseAt(time) * Math.PI, lead = sign(plan.firstSide);
  const pulse = lead * Math.cos(phase - .29) * drive;
  const arm = -lead * Math.cos(phase - .28), list = mix(3.2, 4.1, gait.run) * lead * Math.sin(phase - .34) * drive * degree;
  const pelvisYaw = plan.yaw + pulse * gait.pelvis * degree;
  const orient = face(pelvisYaw).multiply(rotation(Z, list)).multiply(rotation(X, .31 * gait.lean * drive * degree));
  const feet = Object.fromEntries(sides.map(side => [side, tracks[side](rig[side], time)]));
  const offsets = Object.fromEntries(sides.map(side => [side, rig[side].offset.clone().applyQuaternion(orient)]));
  const shift = plan.apa ? -.037 * plan.scale * lead * Math.sin(Math.PI * smooth(time / (plan.apa.end + .12 * plan.scale))) ** 2 : 0;
  return { gait, drive, phase, pulse, arm, list, pelvisYaw, orient, feet, offsets, sway: shift + .018 * pulse * (1 - gait.run) };
}

function reach(rig, feet, offsets, center, bend, candidates) {
  let top = Infinity;
  for (const side of candidates) {
    const hip = center.clone().add(offsets[side]);
    top = Math.min(top, hipsOver(rig[side], feet[side], hip, bend * degree) - offsets[side].y);
  }
  return top;
}

function supportRange(motion, length) {
  // Keep some knee flexion as support transfers during the walk. Near full
  // extension a small rise of the pelvis can produce a large change in knee speed.
  const walking = motion.drive * (1 - motion.gait.run);
  return { bend: mix(7, 18, walking) * degree, rounding: mix(.012, .022, walking) * length,
    release: mix(.19, .32, walking) };
}

function supportCeiling(leg, foot, offset, center, range, length) {
  const hip = center.clone().add(offset);
  const released = foot.swing === null ? 0 : smooth(Math.min(foot.swing, 1 - foot.swing) / range.release);
  return hipsOver(leg, foot, hip, range.bend) - offset.y + .26 * released * length;
}

function level(rig, plan, frame, time, bend, side, flightEdge) {
  const { feet, offsets, orient } = frame;
  const aim = plan.startPos.clone().addScaledVector(plan.forward, plan.at(time).distance)
    .addScaledVector(plan.across, flightEdge ? 0 : frame.sway);
  const candidates = side ? [side] : sides.filter(s => feet[s].planted);
  const range = flightEdge ? supportRange(frame, plan.legLength) : null;
  const center = aim.clone();
  center.y = reach(rig, feet, offsets, center, bend, candidates);
  seat(rig, center, orient);
  upper(rig, plan, frame, orient);
  const bodyMass = upperMass(rig, center, offsets);
  for (let i = 0; i < 10; i++) {
    const mass = massOf(rig, plan, center, offsets, feet, bodyMass);
    center.x += aim.x - mass.x;
    center.z += aim.z - mass.z;
    center.y = reach(rig, feet, offsets, center, bend, candidates);
    // At a flight edge both feet must be inside the range used by the stance
    // solver. Leave room for its rounding so it can meet the arc at speed.
    if (range) for (const side of sides) {
      const cap = supportCeiling(rig[side], feet[side], offsets[side], center, range, plan.legLength);
      center.y = Math.min(center.y, cap - range.rounding);
    }
  }
  return massOf(rig, plan, center, offsets, feet, bodyMass).y;
}

function cubic(u, a, b, v, w, pushOff) {
  const tangent = mix(u, u ** 5, pushOff) * w;
  return mix(a, b, smooth(u)) + u * (1 - u) * ((1 - u) * v - tangent);
}

// The contact search can change its answer as it crosses garment seams.
// Sample it against known poses and interpolate the two angular corrections
// per arm, so those changes do not become jumps in a wrist's velocity.
function armTrack(rig, plan, frame) {
  const { armSwing } = plan;
  if (armSwing === false || armSwing.left === false && armSwing.right === false) return () => null;
  const beats = Math.ceil(plan.duration / (.08 * plan.scale)), keys = [];
  for (let i = 0; i <= beats; i++) {
    const t = plan.duration * i / beats, pose = frame(t);
    let angles = {};
    if (pose.gait.run < 1) {
      const center = plan.startPos.clone().addScaledVector(plan.forward, plan.at(t).distance);
      center.y = plan.height + rig.legLength;
      seat(rig, center, pose.orient);
      upper(rig, plan, pose, pose.orient);
      angles = weighArms(rig.pelvis.skeleton, { ...armSwing, swing: pose.drive });
    }
    const values = sides.flatMap(side => [angles[side]?.lift ?? 0, angles[side]?.tilt ?? 0]);
    keys.push([t, values]);
  }
  const at = track(keys);
  return (time, run) => {
    if (run >= 1) return null;
    const values = at(time), share = 1 - run, arms = {};
    sides.forEach((side, i) => {
      const lift = values[i * 2], tilt = values[i * 2 + 1];
      if (lift || tilt) arms[side] = { lift: lift * share, tilt: tilt * share };
    });
    return arms;
  };
}

function prepare(rig, plan) {
  const tracks = Object.fromEntries(sides.map(side => [side, footTrack(plan, side)]));
  const step = plan.steps, phaseAt = track(step.map((s, i) => [s.land, i]));
  const raw = t => frameAt(plan, tracks, phaseAt, rig, t), arms = armTrack(rig, plan, raw);
  const frame = t => {
    const pose = raw(t);
    pose.arms = arms(t, pose.gait.run);
    return pose;
  };
  const y = (t, knee, side, flightEdge = false) => level(rig, plan, frame(t), t, knee, side, flightEdge);
  const flight = plan.flights.map(({ from, to, step: i }) => {
    // The hip leaves the foot behind faster than the foot rises, so the knee
    // still straightens after push-off. Leave it enough bend not to lock.
    const h = Math.min(y(from, 26, step[i].side, true), y(to, 18, step[i + 1].side, true)) - .003 * plan.legLength;
    const a = plan.at(from).distance, b = plan.at(to).distance;
    return { from, to, h, a, speed: (b - a) / (to - from) };
  });
  const bookmarks = [{ t: 0, y: y(0, 5), v: 0 }, { t: plan.duration, y: y(plan.duration, 5), v: 0 }];
  const air = new Map(plan.flights.map((span, i) => [span.step, flight[i]]));
  for (const [i, s] of step.entries()) {
    const incoming = air.get(i - 1), outgoing = air.get(i);
    if (incoming) bookmarks.push({ t: incoming.to, y: incoming.h, v: -.5 * G * (incoming.to - incoming.from) });
    else bookmarks.push({ t: s.land, y: y(s.land, s.kind === 'close' ? 13 : mix(10, 20, s.profile.run)), v: 0 });
    if (s.kind !== 'close') {
      const mid = mix(s.land, Math.min(step[i + 1].land, s.takeoff), mix(.37, .40, s.profile.run));
      // Walking rises over the stiff supporting leg. Running compresses it.
      const high = Math.min(incoming?.h ?? Infinity, outgoing?.h ?? Infinity);
      const measured = y(mid, mix(9, s.profile.knee, s.profile.run), s.side);
      const dip = .002 * plan.legLength * s.profile.run;
      bookmarks.push({ t: mid, y: Math.min(measured, high - dip), v: 0 });
    }
    if (outgoing) {
      // Build the launch velocity late. A prolonged push-off tangent can
      // pull the preceding support curve down after the knee has loaded.
      bookmarks.push({ t: outgoing.from, y: outgoing.h, v: .5 * G * (outgoing.to - outgoing.from), pushOff: s.profile.run });
    } else {
      const transfer = step[i + 1]?.lift;
      if (transfer > s.land + .036 * plan.scale && transfer < Math.min(step[i + 1].land, s.takeoff) - .055 * plan.scale) {
        bookmarks.push({ t: transfer, y: y(transfer, 15), v: 0 });
      }
    }
  }
  bookmarks.sort((a, b) => a.t - b.t);
  return { frame, flight, bookmarks };
}

export function runningPose(skeleton, plan, time, shapeHand) {
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw new RangeError('Replan for this skeleton scale');
  if (!prepared.has(rig)) prepared.set(rig, new WeakMap());
  const routes = prepared.get(rig);
  if (!routes.has(plan)) routes.set(plan, prepare(rig, plan));
  const { frame, flight, bookmarks } = routes.get(plan);
  const motion = frame(time), { feet, offsets, orient } = motion;
  const index = before(flight, time, 'from'), current = flight[index], next = flight[index + 1];
  const airborne = !!current && time > current.from && time < current.to;
  const active = current && time < current.to;
  let longitudinal = plan.at(time).distance, across = motion.sway, vertical;
  if (active) {
    const elapsed = time - current.from, remaining = current.to - time;
    longitudinal = current.a + elapsed * current.speed;
    across = 0;
    vertical = current.h + .5 * G * elapsed * remaining;
  } else {
    // Match the horizontal flight velocity at the ends of stance. Apply
    // corrections only near those edges, leaving the underlying pace intact.
    for (const [edge, speed, dir] of [[current?.to, current?.speed, 1], [next?.from, next?.speed, -1]]) {
      if (edge === undefined) continue;
      const dt = time - edge, w = smooth(1 - dir * dt / (.11 * plan.scale));
      longitudinal += (speed - plan.at(edge).speed) * dt * w;
      across *= 1 - w;
    }
    const i = Math.min(bookmarks.length - 2, before(bookmarks, time, 't')), a = bookmarks[i], b = bookmarks[i + 1], dt = b.t - a.t;
    vertical = cubic((time - a.t) / dt, a.y, b.y, a.v * dt, b.v * dt, b.pushOff ?? 0);
  }
  const aim = plan.startPos.clone().addScaledVector(plan.forward, longitudinal).addScaledVector(plan.across, across);
  aim.y = vertical;
  const center = aim.clone().addScaledVector(up, -.13 * plan.legLength);
  seat(rig, center, orient);
  const chestYaw = upper(rig, plan, motion, orient, shapeHand);
  const bodyMass = upperMass(rig, center, offsets);
  const range = supportRange(motion, plan.legLength);

  // The limbs swing about the pelvis, so a ballistic pelvis alone would
  // accelerate the body's actual centre of mass. Solve for the pelvis from
  // the mass of the angled segments, holding the shoe trajectories fixed.
  for (let i = 0; i < 16; i++) {
    const miss = aim.clone().sub(massOf(rig, plan, center, offsets, feet, bodyMass));
    const next = center.clone().add(miss);
    if (!active) for (const side of sides) {
      const cap = supportCeiling(rig[side], feet[side], offsets[side], next, range, plan.legLength);
      next.y = lower(next.y, cap, range.rounding);
    }
    if (center.distanceToSquared(next) < 1e-18) break;
    center.copy(next);
  }
  const mass = massOf(rig, plan, center, offsets, feet, bodyMass);
  seat(rig, center, orient);
  for (const side of sides) {
    const foot = feet[side];
    foot.hip = offsets[side].add(center);
    const clean = swingHeight(rig[side], foot, foot.hip);
    foot.clearance += clean - foot.ankle.y;
    foot.ankle.y = clean;
    poseLeg(rig[side], foot, plan.yaw);
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { time, feet, pelvis: center, mass, yaw: plan.yaw, pelvisYaw: motion.pelvisYaw, chestYaw,
    headYaw: plan.headLead === false ? chestYaw : plan.yaw, gazeYaw: plan.yaw,
    sway: across, apa: plan.apa ? clamp(time / plan.apa.end) : 1,
    airborne, running: motion.gait.run, speed: plan.at(time).speed, striding: strideShare(plan, time),
    doubleSupport: feet.left.planted && feet.right.planted,
    clearance: Math.hypot(feet.left.ankle.x - feet.right.ankle.x, feet.left.ankle.z - feet.right.ankle.z) };
}
