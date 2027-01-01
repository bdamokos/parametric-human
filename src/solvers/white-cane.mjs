import { Matrix4, Quaternion, Vector3 } from 'three';
import { isAdult } from '../shared/grown.mjs';
import { left, sign, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps, sampleHips } from './footstep-pose.mjs';
import { face, rigFor, Y } from './locomotion-rig.mjs';
import { lend } from './loan.mjs';
import { caneGrip } from './white-cane-grip.mjs';
import { evaluateBalanceRecovery } from './recovery.mjs';
import { meetObstacles, turned } from './white-cane-obstacle.mjs';
import { planCaneRoute, rollCaneRoute } from './white-cane-route.mjs';

const forwardAt = yaw => new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
const at = bone => bone.getWorldPosition(new Vector3());

// Pivots and gathering bring the cane back in front of the traveller.
function strokes(plan, contact) {
  const { steps, duration } = plan;
  const taps = steps.filter(step => step.kind === 'walk' && (contact || step.strike > 0))
    .map(step => ({ time: step.land, side: -sign(step.side), lead: step.side }));
  if (!taps.length) return { taps, marks: [] };
  const first = steps.find(step => step.land === taps[0].time);
  const last = steps.findIndex(step => step.land === taps.at(-1).time);
  const start = steps[0] === first ? 0 : first.start;
  const end = Math.min(duration, steps[last + 1]?.land ?? duration);
  return { taps, marks: [{ time: start, side: 0 }, ...taps, { time: end, side: 0 }] };
}

function sweep(marks, time) {
  const standby = .023;
  if (marks.length === 0 || time <= marks[0].time || time >= marks.at(-1).time)
    return { side: 0, lift: standby };
  let i = 1;
  while (marks[i].time < time) i++;
  const [a, b] = [marks[i - 1], marks[i]];
  const phase = (time - a.time) / (b.time - a.time);
  const wave = Math.sin(Math.PI * phase), u = (1 - Math.cos(Math.PI * phase)) / 2;
  const side = a.side * (1 - u) + b.side * u;
  const lift = .026 * wave ** 2 + standby * ((a.side === 0 ? 1 - u : 0) + (b.side === 0 ? u : 0));
  // Hold the endpoint in world space just long enough for the tip to touch
  // without dragging. Blend back into the moving arc after each tap.
  const end = phase < .5 ? a : b;
  const planted = 1 - smooth(Math.min(phase, 1 - phase) / .16);
  return { side, lift, anchor: end.point, planted, tap: time === b.time ? b.lead : undefined };
}

function putCane(prop, { position, quaternion }, roll) {
  if (prop.parent) {
    prop.position.copy(prop.parent.worldToLocal(position.clone()));
    prop.quaternion.copy(prop.parent.getWorldQuaternion(new Quaternion()).invert().multiply(quaternion));
    prop.scale.setScalar(1 / prop.parent.getWorldScale(new Vector3()).x);
  } else {
    prop.position.copy(position);
    prop.quaternion.copy(quaternion);
    prop.scale.setScalar(1);
  }
  const { loop, roller } = prop.userData;
  if (loop) {
    // The cord hangs from the cap in world gravity as the wrist turns.
    const vertical = Y.clone().applyQuaternion(quaternion.clone().invert());
    const across = new Vector3(1, 0, 0).projectOnPlane(vertical);
    if (across.lengthSq() < 1e-8) across.set(0, 0, 1).projectOnPlane(vertical);
    across.normalize();
    loop.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(across, vertical, across.clone().cross(vertical)));
  }
  if (roller && roll !== undefined) roller.rotation.y = roll;
  prop.updateWorldMatrix(true, true);
}

// World-space, seekable mobility cane walk for an assembled adult.
export function createCaneWalk(human, options = {}) {
  if (typeof options.obstacle !== 'function' || options.stopAtObstacle === false) return layWalk(human, options);
  // Who stops at a thing needs a foot to land with some room before it. A wall gives that by itself. Something
  // narrow has to be met by a sweep at the right time too. The walk ends there, so its way may just as well lead
  // a little further or less far, and the steps may be slower. And who meets the thing in the middle of a step
  // makes that one shorter.
  const { targetPos: goal, waypoints, startPos } = options, from = waypoints?.at?.(-1) ?? startPos ?? { x: 0, z: 0 };
  const x = goal?.x - from.x, z = goal?.z - from.z, leg = Math.hypot(x, z), seen = [];
  let best, speed, other, met, laid = 0;
  // Gives a walk if the foot that lands has that share of the wanted room, and keeps the one that ends with the most.
  const lay = (tried, share, step) => {
    const trial = { share, first: !speed, met, step }, walk = layWalk(human, tried, trial);
    if (walk && !(trial.room <= best?.room)) {
      best?.walk.dispose();
      best = { walk, room: trial.room };
    } else walk?.dispose();
    if (walk) laid++;
    return trial;
  };
  for (const pace of [1, .8, .65]) {
    for (const more of leg > 1 ? [0, .15, -.15, .3, -.3].slice(0, pace < .8 ? 3 : 5) : [0]) {
      // Where the cane swings past the thing it may meet it with the other foot first: that moves every sweep on by a step.
      for (const swap of leg > 1 ? [false, true] : [false]) {
        let cut, step;
        for (const stride of [1, .75, .5, .35]) {
          const tried = { ...options, ...more && { targetPos: { ...goal, x: goal.x + more * x / leg, z: goal.z + more * z / leg } }, ...swap && { weightBias: other },
            ...pace < 1 && { speed: pace * speed }, ...stride < 1 && { load: shorter(options.load, cut, stride) } };
          const trial = lay(tried, 1, step);
          if (best && !(laid < 3 && best.room < .9)) return best.walk;
          speed ??= trial.speed;
          other ??= trial.foot === 'left' ? 1e-6 : -1e-6;
          met ??= trial.far;
          cut ??= trial.cut;
          step ??= trial.landed;
          if (cut === undefined || trial.room === -Infinity) break;
          if (!best) seen.push({ tried, step, room: trial.room });
        }
        if (cut !== undefined) break;
      }
    }
    // Nearly enough will do before the steps get slower still, and at last whatever comes nearest to it.
    const [near] = seen.sort((a, b) => b.room - a.room);
    if (!best && near && (near.room > .96 || pace === .65)) lay(near.tried, -Infinity, near.step);
    if (best && !(best.room < .88)) return best.walk;
  }
  return best?.walk ?? layWalk(human, options);
}

const shorter = (load, cut, stride) => s => {
  const own = load?.(s);
  // A short step is a slow one too: otherwise the feet would patter.
  return s < cut ? own : { ...own, stride: stride * (own?.stride ?? 1), pace: stride ** .7 * (own?.pace ?? 1) };
};

function layWalk(human, { createProp, side = 'right', length, armSwing = true,
  technique = 'two-point', cane, tactile, obstacle, stopAtObstacle = true, detect = technique === 'constant-contact' || tactile !== undefined, ...options }, trial) {
  if (!human?.skeleton || !isAdult(human) || human.disposed)
    throw new TypeError('Expected an assembled adult');
  if (typeof createProp !== 'function') throw new TypeError('Expected createProp: createWhiteCane');
  if (side !== 'left' && side !== 'right') throw new RangeError('Expected left or right hand');
  if (technique !== 'two-point' && technique !== 'constant-contact') throw new RangeError('Expected two-point or constant-contact technique');
  if (tactile !== undefined && typeof tactile !== 'function') throw new TypeError('Expected tactile(x, z)');
  if (obstacle !== undefined && typeof obstacle !== 'function') throw new TypeError('Expected obstacle(from, to)');
  if (typeof stopAtObstacle !== 'boolean' && !(stopAtObstacle > 0 && stopAtObstacle < Infinity)) throw new TypeError('Expected stopAtObstacle: true, false or a distance in metres');
  const contact = technique === 'constant-contact';
  const { skeleton } = human, k = sign(side), key = side[0];
  const rig = rigFor(skeleton), { scale, legLength: leg } = rig;
  const plan = planFootsteps({ ...options, skeleton, armSwing: armSwing === false ? false : { ...armSwing, [side]: false } });
  const floor = (x, z) => plan.ground?.height(x, z) ?? 0;
  const { arm, forearm, hand } = rig[side];
  const bind = bone => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bone)].clone().invert());
  const shoulderRise = scale * bind(arm.b).sub(bind(rig.pelvis.b)).y;
  const halfShoulders = .5 * scale * bind(rig.left.arm.b).distanceTo(bind(rig.right.arm.b));
  const width = contact ? halfShoulders + .025 : Math.max(.34 * leg, halfShoulders + .09 * leg);
  const tipAt = (position, yaw, side) => position.clone().addScaledVector(left(yaw), side * width)
    .addScaledVector(forwardAt(yaw), (.99 + .055 * (1 - side ** 2)) * leg);
  const armLength = scale * (forearm.b.position.length() + hand.b.position.length());
  const start = sampleHips(skeleton, plan, 0, true).position;
  const carryRise = shoulderRise - .62 * armLength;
  const height = start.y - floor(start.x, start.z) + shoulderRise - .62 * armLength;
  const prop = createProp({ ...cane, length: length ?? cane?.length, fit: { height, run: .68 * leg, adjustment: .14 * leg } });
  const { reach, tipRadius, gripRadius } = prop.userData;
  if (prop.userData.folded) {
    prop.userData.dispose();
    throw new RangeError('Open the folding cane before walking');
  }
  const grip = caneGrip(skeleton, side, scale, gripRadius);
  const { marks, taps } = strokes(plan, contact);
  for (const tap of taps) {
    const { position, yaw } = sampleHips(skeleton, plan, tap.time);
    tap.point = tipAt(position, yaw, tap.side);
    tap.point.y = floor(tap.point.x, tap.point.z);
  }
  let met;
  function nominal(time, position, yaw, turns = met?.turns) {
    const sw = turns && turned(turns, time, sweep) || sweep(marks, time), point = tipAt(position, yaw, sw.side);
    if (!contact && sw.anchor) point.lerp(sw.anchor, sw.planted);
    point.y = floor(point.x, point.z);
    return { point, sw, position, yaw };
  }
  const usual = time => {
    const { position, yaw } = sampleHips(skeleton, plan, time);
    return nominal(time, position, yaw);
  };
  const checks = detect && Boolean(plan.ground || tactile);
  const lay = (halt, checked = checks) => planCaneRoute(plan, usual, floor, tactile, tipRadius, checked, side, skeleton, halt, route);
  let route;
  route = lay(undefined, checks && !trial);
  function surfaceNormal(point, event) {
    const n = contact && !event && plan.ground ? new Vector3(...plan.ground.at(point.x, point.z).normal) : Y;
    return n.y >= .65 ? n : Y;
  }
  function gripAt(position, yaw, stroke, tip, reaching, checking) {
    const forward = forwardAt(yaw);
    const held = position.clone().addScaledVector(left(yaw), (.115 * k + .072 * stroke) * leg)
      .addScaledVector(forward, .37 * leg);
    const riseFor = () => Math.sqrt(Math.max(0, reach ** 2 - Math.hypot(held.x - tip.x, held.z - tip.z) ** 2));
    if (reaching) {
      // Keep the shaft clear of the legs and let the hand follow the
      // tip forward when it sounds a lower surface.
      const close = Math.min(.25 * leg, Math.max(0, .76 * leg - Math.hypot(position.x - tip.x, position.z - tip.z)));
      held.addScaledVector(forward, .075 * leg - .16 * close);
      held.addScaledVector(left(yaw), k * .45 * close);
      const dip = position.y + carryRise - (tip.y + riseFor());
      held.addScaledVector(forward, Math.min(.09, .90 * Math.max(0, dip - .012)));
    }
    if (obstacle && !checking) {
      // The elbow bends as the body closes in on a tip that stays at a thing.
      const closer = Math.max(0, .66 * leg - Math.hypot(position.x - tip.x, position.z - tip.z));
      held.addScaledVector(forward, -.45 * closer);
    }
    held.y = tip.y + riseFor();
    return held;
  }
  const above = ({ sw, event }, point) => point.clone().addScaledVector(surfaceNormal(point, event), tipRadius + (contact || event ? 0 : sw.lift));
  function shifted(time, frame) {
    const lost = met.shift(time, new Vector3());
    if (lost.lengthSq() < 1e-12) return frame;
    const point = frame.point.clone().add(lost);
    if (!frame.checking) point.y = floor(point.x, point.z);
    return { ...frame, point };
  }
  // How far the hips can still go from a place: to the thing, or on a slant until a shoulder is there.
  function roomAt({ position, yaw }, { point, level }) {
    const way = point.clone().sub(position), forward = forwardAt(yaw), facing = -level.dot(forward);
    const slant = facing > .2 && facing < .97 ? (-way.dot(level) - halfShoulders * Math.sqrt(1 - facing ** 2)) / facing : Infinity;
    let on = way.dot(forward);
    if (facing < .2) {
      // A post that is felt on its side begins a little nearer.
      const inside = point.clone().addScaledVector(level, -.01), beside = inside.clone().addScaledVector(forward, -on), front = obstacle(beside.clone(), inside);
      if (front) on = new Vector3(front.point.x, 0, front.point.z).sub(beside.setY(0)).dot(forward);
    }
    return Math.min(on, slant);
  }
  // How far the walk has come where a step begins, metres.
  function walkedTo({ lift, support }) {
    let far = 0, last = start;
    for (let i = 1, count = Math.ceil(20 * lift); i <= count; i++) {
      const { position, yaw } = sampleHips(skeleton, plan, i / count * lift);
      far += Math.hypot(position.x - last.x, position.z - last.z);
      last = position;
      if (i === count) far += support.position.clone().sub(position).dot(forwardAt(yaw));
    }
    return far;
  }
  // Whether the hips would walk into something narrow that the cane swings past on both sides, below the hands.
  function bumps() {
    let last;
    for (let time = 0; time < plan.duration; time += .1) {
      const { position, yaw } = sampleHips(skeleton, plan, time), low = position.setY(floor(position.x, position.z) + .5 * leg);
      for (const aside of last ? [-1.2, -.9, -.6, -.3, 0, .3, .6, .9, 1.2] : []) {
        const over = left(yaw).multiplyScalar(aside * halfShoulders), hit = obstacle(last.clone().add(over), low.clone().add(over));
        if (hit) return true;
      }
      last = low;
    }
    return false;
  }
  if (obstacle) {
    // Posing somebody who waits takes longer than the rest, so the hips are read `often` a second and joined.
    const often = 30, known = new Map(), read = i => {
      if (!known.has(i)) {
        const { pelvis, yaw, clock } = evaluateBalanceRecovery(skeleton, route.held, route.body(i / often));
        known.set(i, { position: pelvis, yaw, clock });
      }
      return known.get(i);
    };
    const hipsAt = time => {
      const clock = route.at(time);
      if (!route.held) return { ...sampleHips(skeleton, plan, clock), clock };
      const i = Math.floor(time * often), a = read(i), b = read(i + 1), u = time * often - i;
      return { position: a.position.clone().lerp(b.position, u), yaw: a.yaw + (b.yaw - a.yaw) * u, clock };
    };
    const meet = (look, from = 0) => meetObstacles({ from, obstacle, duration: route.duration, marks, floor, radius: tipRadius, width, shoulders: halfShoulders, stops: Boolean(stopAtObstacle), look, centre: above,
      frame(time, turns) {
        const { clock, position, yaw } = hipsAt(time);
        return { ...route.tip(time, nominal(clock, position, yaw, turns)), position, yaw, clock };
      },
      hand: ({ position, yaw, sw, event }, tip) => gripAt(position, yaw, sw.side, tip, contact || event, event),
      ahead: clock => ({ ...sampleHips(skeleton, plan, clock), done: clock > plan.duration }) });
    const enough = stopAtObstacle === true ? .54 * leg : stopAtObstacle;
    let stop, landed, room;
    const look = from => {
      ({ stop } = meet(true, from));
      landed = stop ? plan.steps.find((step, i) => !(plan.steps[i + 1]?.lift <= stop.clock + .05)) : undefined;
      room = !stop ? bumps() ? -Infinity : undefined : landed && stop.clock > plan.steps[0].lift ? roomAt(landed.to, stop) : undefined;
      // One short step is enough: nobody goes on with them.
      const i = plan.steps.indexOf(landed);
      if (stop && trial?.step !== undefined && i !== trial.step) room = -Infinity;
      // A `trial` learns how much of the wanted room there is, and is laid only where that is its `share`.
      if (trial) Object.assign(trial, { cut: landed && walkedTo(landed), landed: landed && i, room: room / enough, speed: plan.speed, foot: plan.startFoot, far: stop && (stop.clock - 1.5) * plan.speed });
      return !trial || room >= trial.share * enough || trial.first && room === undefined;
    };
    // A later trial first looks only at the last part before the thing, and without the pauses at kerbs, which take long to plan.
    const soon = Math.max(0, trial?.met / plan.speed || 0);
    let fits = look(soon);
    if (fits && trial && (checks || soon)) {
      if (checks) route = lay();
      known.clear();
      fits = look();
    }
    if (!fits) {
      prop.userData.dispose();
      return;
    }
    if (stop) {
      route = lay({ clock: stop.clock, lift: plan.steps[plan.steps.indexOf(landed) + 1]?.lift });
      // Not everybody comes to a stand with the first foot that lands.
      if (trial) trial.room = roomAt(hipsAt(route.duration), stop) / enough;
    }
    known.clear();
    met = meet(false);
    met.stop ??= stop;
  }
  const roll = contact && prop.userData.roller ? rollCaneRoute(met ? { duration: route.duration, tip: time => shifted(time, route.tip(time)) } : route, (frame, travel) => {
    const { point, position, yaw, sw, event } = frame;
    const normal = surfaceNormal(point, event);
    const centre = point.clone().addScaledVector(normal, tipRadius);
    const shaft = gripAt(position, yaw, sw.side, centre, true, event).sub(centre).normalize();
    const tangent = normal.clone().cross(shaft);
    // Only the component the axial bearing can roll contributes. The
    // nearly vertical tip can slip instead of spinning around its point.
    return -travel.dot(tangent) / (tipRadius * Math.max(.12, tangent.lengthSq()));
  }) : null;
  const borrowed = [];
  skeleton.getBoneByName('clavicle_' + key).traverse(bone => { if (bone.isBone) borrowed.push(bone); });
  let disposed = false;

  function sample(seconds) {
    if (disposed) throw new Error('The cane walk has been disposed');
    if (!Number.isFinite(seconds)) throw new TypeError('Expected time in seconds');
    const time = Math.max(0, Math.min(route.duration, seconds));
    const body = route.held ? evaluateBalanceRecovery(skeleton, route.held, route.body(time)) : evaluateLocomotionPose(skeleton, plan, route.at(time));
    const walkTime = body.clock ?? body.time;
    const free = borrowed.map(bone => bone.quaternion.clone());
    const meant = route.tip(time, nominal(walkTime, body.pelvis, body.yaw));
    const { point, sw, event, checking } = met ? shifted(time, meant) : meant;
    const normal = surfaceNormal(point, event);
    const tip = point.clone().addScaledVector(normal, tipRadius + (contact || event ? 0 : sw.lift));
    const held = gripAt(body.pelvis, body.chestYaw, sw.side, tip, contact || event, event);

    const elbowPole = at(arm.b).add(new Vector3(.20 * k, -.34, -.22).multiplyScalar(leg).applyQuaternion(face(body.chestYaw)));
    const attached = grip.hold(held, tip, forwardAt(body.chestYaw), elbowPole);
    lend(skeleton, borrowed, free);
    putCane(prop, attached, roll?.(time));
    const tipCenter = attached.position.clone().addScaledVector(attached.shaft, -reach);
    const tipBottom = tipCenter.clone().addScaledVector(normal, -tipRadius);
    return { ...body, time, walkTime, event: event?.kind, checking: Boolean(checking), grip: attached.position, tip: tipBottom, tipCenter, arm: attached.arm, tap: sw.tap, ...met && { touch: met.touches.find(touch => time >= touch.time && time <= touch.until) } };
  }

  const strikes = taps.map(tap => ({ ...tap, walkTime: tap.time, time: route.wallTime(tap.time) }));
  if (met) {
    // A sweep that ends at a thing does not get to its place on the floor.
    const lost = tap => met.turns.some(turn => tap.time > turn.from && !(tap.time >= turn.next?.time));
    const kept = strikes.filter(tap => tap.time <= route.duration && !lost({ time: tap.walkTime }));
    strikes.splice(0, Infinity, ...[...kept, ...met.touches].sort((a, b) => a.time - b.time));
  }
  const events = route.events.map(e => ({ kind: e.kind, point: e.edge.clone(),
    found: e.hit, pause: e.arrival, resume: e.departure, walkTime: e.stop }));
  if (met?.stop) events.push({ kind: 'obstacle', point: met.stop.point.clone(), found: met.stop.touch.time, pause: route.stand, resume: undefined, walkTime: met.stop.clock, hit: met.stop.touch.hit });
  return { prop, plan, taps: strikes, events, duration: route.duration, sample, dispose() {
    if (disposed) return;
    disposed = true;
    prop.userData.dispose();
  } };
}
