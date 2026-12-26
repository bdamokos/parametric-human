// A person sits in a thing that someone else moves. The chair's own motion
// sways the trunk, the head steadies against it and looks where the ride goes.
// Metres, seconds, degrees in pose entries. Method: docs/pushing.md.
import { Quaternion, Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { contactSurfaces } from '../shared/cloth.mjs';
import { rollPoint } from '../shared/sole-profile.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { solveHandChain, solveTwoHandTargets } from './hand-ik.mjs';
import { poseLeg, rigFor } from './locomotion-rig.mjs';
import { samplePushedThing } from './push.mjs';
import { table } from './rolling.mjs';

const sides = [['l', 'left', 1], ['r', 'right', -1]];
// Trunk on a seat and head on the trunk, each a damped pendulum: cycles per
// second, damping, length in metres. The backrest takes over from the trunk as
// soon as it leans back.
const TRUNK = { rate: 2 * Math.PI * .6, damping: .42, length: .42, rest: 3.5 }, HEAD = { rate: 2 * Math.PI * .95, damping: .34, length: .15 };
// Seconds from tensing to the jolt, through it, and until it is let go.
const BRACE = { before: 1.3, ready: .55, after: .7, ease: 1.2 };
// Where hands go when nothing happens. Two of a kind are less usual.
const RESTS = [['armrests', 'lap'], ['lap', 'lap'], ['folded', 'folded'], ['lap', 'armrests'], ['armrests', 'armrests'], ['armrests', 'lap']];
// Clothes that a seated person has pressed flat, in metres.
const PRESSED = .008;
const at = (b, p = new Vector3()) => b.getWorldPosition(p);
const noise = (i, seed) => { const x = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); };

// Keep the thigh on the cushion. With a riser, put the back of the level
// shoe just inside the heel strap, then fill the gap under the sole.
function shortFoot(leg, kneeY, kneeZ, footY, footZ, risers) {
  if (risers) {
    const heel = footZ - .088, shin = Math.asin(clamp((heel - leg.under.back - kneeZ) / leg.b, -.36, .46));
    const height = kneeY - leg.b * Math.cos(shin) - leg.height - footY;
    if (height > .004) return { shin, down: 0, height };
  }
  // On a fixed plate bring the ball of the foot down towards the front half.
  const trial = (down, underneath = false) => {
    let low = Infinity, ahead = 0;
    for (const point of leg.under.points) {
      const [, y, z] = rollPoint(point, -down, 0);
      if (y < low) { low = y; ahead = z; }
    }
    const support = underneath ? clamp(kneeZ + ahead, footZ - .035, footZ + .05) : footZ + .05;
    const shin = Math.asin(clamp((support - ahead - kneeZ) / leg.b, -.36, .46));
    return { shin, gap: kneeY - leg.b * Math.cos(shin) + low - footY };
  };
  let low = 0, high = 30 * degree;
  const underneath = trial(high).gap > 0;
  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    if (trial(mid, underneath).gap > 0) low = mid;
    else high = mid;
  }
  return { down: high, shin: trial(high, underneath).shin };
}

// `motion(t)` gives the acceleration along and across the seat in m/s². Read
// it from a push plan, or pass your own, for a car or a tram. A seat that tips
// back presses the trunk into it just as speeding up does; people make up for
// about half of a tilt.
export function rideMotion(plan) {
  const e = .06;
  return t => {
    const [a, b] = [t - e, t + e].map(at => samplePushedThing(plan, at)), speed = (a.speed + b.speed) / 2;
    return { along: (b.speed - a.speed) / (2 * e) + 4.9 * Math.sin((a.pitch + b.pitch) / 2), across: speed * (b.yaw - a.yaw) / (2 * e) };
  };
}

// `brace` lists the jolts that the person sees coming. `restless` runs from 0,
// as still as a statue, to 1: glances, small shifts of weight and hands that
// find another place.
export function planRide({ motion, duration, route, tilt = () => 0, brace = [], restless = 1, seed = 0 }) {
  if (!(duration > 0 && duration < 3600)) throw RangeError('Expected a duration in seconds');
  const hz = 60, n = Math.ceil(duration * hz) + 1, sub = 2, dt = 1 / (hz * sub), lists = { lean: [], side: [], nod: [], loll: [] };
  // Tense for a jolt, and for as long as the seat hangs back.
  const ready = t => brace.reduce((most, cue) => Math.max(most, smooth((t - cue + BRACE.before) / (BRACE.before - BRACE.ready)) * (1 - smooth((t - cue - BRACE.after) / BRACE.ease))), smooth((tilt(t) / degree - 7) / 5));
  // Angles and their rates: trunk forward and to the right, head on it.
  const x = [0, 0, 0, 0], v = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    Object.values(lists).forEach((list, k) => list.push(x[k]));
    for (let k = 0; k < sub; k++) {
      const t = i / hz + k * dt, m = motion(t), tense = 1 + 1.5 * ready(t), soft = x[0] < -TRUNK.rest * degree * .3 ? 7 : 1;
      const pull = ({ rate: w, damping: z, length: l }, c, along, stiff) => v[c] += dt * (-w * w * stiff * x[c] - 2 * z * w * Math.sqrt(stiff) * v[c] - along / l);
      // Positive curvature turns right and throws the body to the left.
      pull(TRUNK, 0, m.along, tense * soft); pull(TRUNK, 1, m.across, .55 * tense);
      pull(HEAD, 2, m.along, tense); pull(HEAD, 3, m.across, .5 * tense);
      for (let c = 0; c < 4; c++) x[c] += v[c] * dt;
    }
  }
  const tables = Object.fromEntries(Object.entries(lists).map(([k, list]) => [k, table(list, 1 / hz)]));
  return { duration, ...tables, route, tilt, brace, ready, restless, ...settle(duration, brace, tilt, restless, seed), glance: t => restless * glance(t, seed) };
}

// Now and then something at the roadside is worth a look: degrees to the left.
function glance(t, seed) {
  const every = 5.5;
  let yaw = 0;
  for (let i = Math.max(0, Math.floor(t / every) - 1); i <= t / every; i++) {
    const [a, b, c] = [0, 1, 2].map(k => noise(3 * i + k, seed));
    if (a < .2) continue;
    const from = every * i + .8 + 2.2 * b, to = from + .9 + 1.6 * c, side = b * 10 % 1 < .5 ? 1 : -1;
    yaw += side * (18 + 26 * a) * smooth((t - from) / .5) * (1 - smooth((t - to) / .65));
  }
  return yaw;
}

// When the hands move, and where to, and how the weight lies in between.
// Before a jolt both hands take hold of the seat.
function settle(duration, brace, tilt, restless, seed) {
  const moves = { left: [], right: [] }, weight = [{ t: 0, side: 0, twist: 0, lean: 0 }];
  const held = t => brace.some(cue => t > cue - BRACE.before - .4 && t < cue + BRACE.after + .5) || [0, .5, 1].some(d => tilt(t + d) > 7 * degree);
  const move = (t, places, take, lag) => sides.forEach(([, name], i) => moves[name].push({ t: t + (i === lag > 0 ? Math.abs(lag) : 0), place: places[i], take }));
  if (restless) for (let i = 0, t = 0; ; i++) {
    const [a, b, c, d] = [0, 1, 2, 3].map(k => noise(50 + 4 * i + k, seed));
    t += (4 + 5 * a) / restless;
    if (t > duration) break;
    weight.push({ t, side: 5 * (b - .5), twist: 7 * (c - .5), lean: 5 * (d - .5) });
    if (!held(t)) move(t + .3, RESTS[Math.floor(RESTS.length * b)], .9 + .4 * c, .25 + .3 * d);
  }
  brace.forEach(cue => { move(cue - BRACE.before, ['armrests', 'armrests'], .5, .08); if (restless) move(cue + BRACE.after + .8, RESTS[Math.floor(RESTS.length * noise(cue, seed))], 1, .3); });
  for (const name in moves) moves[name] = moves[name].filter(({ t, place }) => place === 'armrests' || !held(t)).sort((a, b) => a.t - b.t);
  return { moves, weight: t => weight.reduce((now, next) => { const w = smooth((t - next.t) / 1.8); return { side: now.side + (next.side - now.side) * w, twist: now.twist + (next.twist - now.twist) * w, lean: now.lean + (next.lean - now.lean) * w }; }, weight[0]) };
}

// Lowest skin under the hips. Loose trousers would hold the body up off the
// seat, and give way under it instead.
function lowestSkin({ root, bones }, scale) {
  const hips = at(bones.pelvis), p = new Vector3();
  let low = Infinity;
  root.traverse(o => {
    if (o.isSkinnedMesh && o.material.name === 'Human_skin') for (let i = 0; i < o.geometry.attributes.position.count; i++)
      if (o.getVertexPosition(i, p).applyMatrix4(o.matrixWorld).distanceTo(hips) < .24 * scale) low = Math.min(low, p.y);
  });
  return low;
}

// Skin and clothes without the arms, within `near` of a place.
function around(skeleton, middle, near) {
  const arm = skeleton.bones.map(b => /^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name)), points = [], p = new Vector3();
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (mesh.skeleton === skeleton && skinIndex) for (let i = 0; i < position.count; i++) {
      if ([0, 1, 2, 3].some(j => arm[skinIndex.getComponent(i, j)] && skinWeight.getComponent(i, j) > .1)) continue;
      if (mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).distanceTo(middle) < near) points.push(p.clone());
    }
  }
  return points;
}

// The thighs with what lies on them: skin, clothes and the skirt of a coat.
function lapOf({ skeleton, bones }, scale) {
  const points = around(skeleton, at(bones.thigh_l).add(at(bones.thigh_r)).add(at(bones.calf_l)).add(at(bones.calf_r)).divideScalar(4), .4 * scale);
  // How far a wrist has to come up so that it and the palm ahead of it lie on top.
  return ({ position, fingerDir }, up) => [0, .05, .1].reduce((lift, ahead) => {
    const c = position.clone().addScaledVector(fingerDir, ahead * scale), q = new Vector3();
    return points.reduce((most, point) => { const y = q.subVectors(point, c).dot(up); return y > most && y < .2 && q.addScaledVector(up, -y).lengthSq() < .0009 ? y : most; }, lift);
  }, 0);
}

// Fit a figure to the seat once. The result turns any later pose entry into a
// seated one in the frame of the thing. `slouch` runs from 0, upright, to 1.
// `hands` rest on the 'lap', the 'armrests' or 'folded', or for each side
// { left, right } on the lap, on an armrest or 'free' for you to place.
// With `risers: true`, pass the resulting `risers` to moveAid with the chair.
export function fitRider(human, thing, { back = 8, slouch = .6, hands, risers = false } = {}) {
  const { seat, contacts, joystick, rims, model, handles, tiller } = readAid(thing, 'seat'), [, seatY] = contacts.seat, turned = (seat.facing ?? 0) * degree;
  // A transport chair can have just a seat, footrests and attendant grips.
  const attendant = !model && !tiller && contacts.feet && handles && (handles.type === 'grips' || seat.arms);
  const wheelchair = rims || joystick || model === 'wheelchair' || model === 'power_chair' || attendant;
  const useRisers = risers && !joystick && model !== 'power_chair', lifts = {};
  const pose = { seat: true, surfaceY: seatY, root: { x: 0, y: 0, z: 0 }, joints: {
    spine: { lean: 5 * slouch - back }, pelvis: { lean: -back - 4 - 14 * slouch },
    ...Object.fromEntries(sides.flatMap(([s]) => [['hip_' + s, { raise: 84, abduct: 3 }], ['knee_' + s, { flex: 78 }], ['ankle_' + s, { flex: 0 }],
      ['shoulder_' + s, { raise: 22, abduct: 7 }], ['elbow_' + s, { flex: 60 }]])) } };
  human.setPose(pose);
  const { bones } = human, scale = at(bones.neck_01).distanceTo(at(bones.pelvis)) / .5;
  // The back of the pelvis and its clothes against the backrest.
  const slope = Math.tan(5 * degree), depth = (.118 + .03 * slouch) * scale;
  const hip = at(bones.thigh_l).lerp(at(bones.thigh_r), .5);
  pose.root.z = contacts.back[2] + slope * (contacts.back[1] - hip.y) + depth - hip.z;
  for (let pass = 0; pass < 3; pass++) {
    human.setPose(pose);
    const above = lowestSkin(human, scale) - seatY - PRESSED;
    if (above > 0 && above < .1) { pose.surfaceY -= above; human.setPose(pose); }
    // A broad back, a coat or a loose shirt sits further forward. A backrest
    // gives by half a centimetre.
    if (pass === 1) {
      const wide = (seat.width ?? .4) / 2 - .03, deep = around(human.skeleton, new Vector3(0, contacts.back[1], contacts.back[2]), .4).reduce((most, { x, y, z }) =>
        Math.abs(x) > wide || y < seatY + .06 || y > seatY + .44 ? most : Math.max(most, contacts.back[2] + slope * (contacts.back[1] - y) - z), 0);
      if (deep > .005) { pose.root.z += deep - .005; human.setPose(pose); }
    }
    const rig = rigFor(human.skeleton);
    for (const [s, name] of sides) {
      const h = at(bones['thigh_' + s]), leg = rig[name], sole = leg.height, rest = contacts.feet?.[name];
      const y = (rest ? rest[1] : 0) + sole - h.y, z = (rest ? rest[2] - .055 * scale : h.z + leg.a * .98) - h.z;
      const d = Math.min(Math.hypot(y, z), .995 * (leg.a + leg.b));
      let raise = Math.atan2(z, -y) + Math.acos(clamp((leg.a ** 2 + d * d - leg.b ** 2) / (2 * leg.a * d), -1, 1));
      let flex = Math.acos(clamp((d * d - leg.a ** 2 - leg.b ** 2) / (2 * leg.a * leg.b), -1, 1));
      // The thighs rest on the cushion.
      const least = 86 * degree;
      let down = 0;
      if (raise < least) {
        flex = least - Math.min(Math.atan2(z - leg.a * Math.sin(least), leg.a * Math.cos(least) - y), 28 * degree);
        if (rest && wheelchair) {
          const support = shortFoot(leg, h.y - leg.a * Math.cos(least), h.z + leg.a * Math.sin(least), rest[1], rest[2], useRisers);
          down = support.down;
          flex = least - support.shin;
          if (pass === 2 && support.height) lifts[name] = { at: [...rest], height: support.height };
        }
        raise = least;
      }
      pose.joints['hip_' + s] = { raise: raise / degree, abduct: 0 };
      pose.joints['knee_' + s] = { flex: flex / degree };
      pose.joints['ankle_' + s] = { flex: (raise - flex + down) / degree };
    }
  }
  human.setPose(pose);
  // Where hands can rest, in the frame of the seat.
  const rests = { left: {}, right: {} }, hold = { left: hands, right: hands };
  if (hands === undefined) Object.assign(hold, { left: seat.arms ? 'armrests' : 'lap', right: 'lap' });
  else if (typeof hands === 'object') Object.assign(hold, { left: 'lap', right: 'lap' }, hands);
  const lap = lapOf(human, scale);
  for (const [s, name, k] of sides) {
    const h = at(bones['thigh_' + s]), knee = at(bones['calf_' + s]), along = knee.clone().sub(h).normalize(), up = new Vector3(0, 1, 0).projectOnPlane(along).normalize();
    const place = (across, share, above, palm, fingers) => ({ position: h.clone().lerp(knee, share).setX(k * across).addScaledVector(up, above * scale),
      palmNormal: up.clone().negate().add(new Vector3(k * palm, 0, 0)).normalize(), fingerDir: along.clone().add(new Vector3(k * fingers, 0, 0)).normalize(), grasp: { type: 'relaxed' },
      elbowPole: at(bones['upperarm_' + s]).add(new Vector3(k * .2, -.3, -.12)) });
    rests[name].lap = place(Math.abs(h.x) * .54 + Math.abs(knee.x) * .46 + .012, .46, .098, -.18, -.22);
    // One hand over the other, between the thighs.
    rests[name].folded = place(.085, .38, k > 0 ? .088 : .116, -.35, -1.5);
    rests[name].lap.position.addScaledVector(up, lap(rests[name].lap, up));
    if (seat.arms) {
      const { x, y } = seat.arms;
      // The fingertips end behind a joystick.
      const z = joystick && k * joystick.at[0] > 0 ? Math.min(seat.arms.z, joystick.at[2] - .15 * scale) : seat.arms.z;
      rests[name].armrests = { position: new Vector3(k * (x + .004), y + .034 * scale, z - .055 * scale), palmNormal: new Vector3(-.12 * k, -1, -.1).normalize(), fingerDir: new Vector3(-.12 * k, -.14, 1).normalize(), grasp: { type: 'cylinder', radius: .045 },
        elbowPole: new Vector3(k * (x + .12), y - .25, -.45) };
    }
    if (hold[name] === 'armrests' && !seat.arms) throw RangeError('This seat has no armrests');
    if (hold[name] !== 'free' && !rests[name][hold[name]]) throw RangeError('Unknown place for the hands: ' + hold[name]);
  }
  // The left hand lies below the right one.
  const lift = Math.max(0, lap(rests.left.folded, new Vector3(0, 1, 0)) - .02);
  for (const [, name] of sides) rests[name].folded.position.y += lift;
  const feet = wheelchair && Object.fromEntries(sides.filter(([, name]) => contacts.feet?.[name]).map(([s, name]) => {
    const { ['hip_' + s]: hip, ['knee_' + s]: knee, ['ankle_' + s]: ankle } = pose.joints;
    // Callers can edit a pose returned by ridePose. Keep an independent
    // copy of the controls used for this foot's fit.
    const controls = { ['hip_' + s]: { ...hip }, ['knee_' + s]: { ...knee }, ['ankle_' + s]: { ...ankle } };
    return [name, { ankle: at(bones['foot_' + s]), pitch: (hip.raise - knee.flex - ankle.flex) * degree, controls }];
  }));
  return { pose, rests, hold, turned, scale, ...feet && { feet }, ...Object.keys(lifts).length && { risers: lifts } };
}

const add = (a = {}, b) => { const out = { ...a }; for (const k in b) out[k] = (out[k] ?? 0) + b[k]; return out; };

// The seated pose entry at time t, before the thing carries it along.
export function ridePose(fit, ride, t) {
  const { pose } = fit, [lean, side, nod, loll] = ['lean', 'side', 'nod', 'loll'].map(k => ride[k](t) / degree), ready = ride.ready(t), tilt = ride.tilt(t) / degree;
  // The neck gives back the sway of the trunk, a little late.
  const late = ride.lean(t - .18) / degree, over = ride.side(t - .18) / degree, w = ride.weight(t), calm = 1 - ready;
  let yaw = 0;
  if (ride.route) yaw = clamp((ride.route(t + 1.3) - ride.route(t + .1)) / degree, -40, 40);
  const j = pose.joints, look = (1 - Math.min(1, Math.abs(yaw) / 12)) * calm * ride.glance(t);
  // Before a jolt the trunk comes off the backrest and the chin goes in. Tipped
  // back, people pull themselves up towards the level.
  const up = 5 * ready + .3 * Math.max(0, tilt), settled = calm * w.lean;
  return { ...pose, joints: { ...j,
    spine: add(j.spine, { lean: lean + up + settled, side: calm * w.side - side, twist: -.12 * yaw + calm * w.twist + .12 * look }),
    head: add(j.head, { pitch: -(j.spine.lean + .8 * late + .7 * up + settled) * .9 + nod + 10 * ready + .75 * Math.max(0, tilt) + .4 * Math.min(0, tilt), tilt: .8 * over - loll - .7 * calm * w.side, yaw: -.7 * yaw + look - .6 * calm * w.twist }) } };
}

// Where the hands are at time t, in the frame of the seat.
export function rideHands(fit, ride, t) {
  const out = {};
  for (const [, name] of sides) {
    const rests = fit.rests[name];
    if (fit.hold[name] === 'free') continue;
    const spot = place => rests[place] ?? rests.lap;
    let from, now = { ...spot(fit.hold[name]), last: spot(fit.hold[name]) };
    for (const { t: start, place, take } of ride.moves[name]) {
      const u = (t - start) / take, to = spot(place);
      if (u <= 0) break;
      if (now.last === to) continue;
      from = now;
      const w = smooth(u), open = Math.cos(Math.PI * Math.min(1, u)) ** 2, near = u < .5 ? from : to;
      now = { position: from.position.clone().lerp(to.position, w), palmNormal: from.palmNormal.clone().lerp(to.palmNormal, w).normalize(), fingerDir: from.fingerDir.clone().lerp(to.fingerDir, w).normalize(),
        // Fingers open as the hand lifts off.
        grasp: { ...near.grasp, amount: open }, elbowPole: from.elbowPole.clone().lerp(to.elbowPole, w), last: to };
      now.position.y += .055 * fit.scale * Math.sin(Math.PI * Math.min(1, u)) ** 2;
    }
    out[name] = now;
  }
  return out;
}

// Pose the figure on the seat and move it with the thing. Returns what the arms
// reached. `hands` are targets for one hand or both in the frame of the seat, or
// a function of the posed figure.
export function carryRider(human, fit, entry, object, hands = Object.fromEntries(sides.map(([, name]) => [name, fit.rests[name][fit.hold[name]]]))) {
  human.setPose(entry);
  if (fit.feet && entry.seat) {
    const rig = rigFor(human.skeleton);
    for (const [s, name] of sides) {
      const foot = fit.feet[name], leg = rig[name];
      // The hips move when the rider leans. Keep passive feet in the chair's
      // frame, while leaving any explicitly posed leg alone.
      if (!foot || !Object.entries(foot.controls).every(([joint, from]) => {
        const to = entry.joints?.[joint];
        return to && Object.keys({ ...from, ...to }).every(axis => (to[axis] ?? 0) === (from[axis] ?? 0));
      })) continue;
      const hip = at(leg.hip.b), reach = hip.distanceTo(foot.ankle);
      if (reach < leg.a + leg.b && reach > Math.abs(leg.a - leg.b))
        poseLeg(leg, { ...foot, hip, yaw: 0, toeBend: 0 }, 0);
    }
    human.root.updateMatrixWorld(true);
  }
  const { left, right } = typeof hands === 'function' ? hands(human) : hands;
  const options = { spine: false }, reached = left && right ? solveTwoHandTargets(human.skeleton, left, right, options)
    : Object.fromEntries(Object.entries({ left, right }).filter(([, target]) => target).map(([side, target]) => [side, solveHandChain(human.skeleton, side, target, options)]));
  const { root } = human, turn = object.quaternion.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), fit.turned));
  root.position.applyQuaternion(turn).add(object.position);
  root.quaternion.premultiply(turn);
  root.updateMatrixWorld(true);
  return reached;
}

// The passenger at time t: sway, hands and all, in the `thing` that
// `evaluatePush` or `samplePushedThing` returned. `life` is an idle life to
// breathe and blink with.
export function evaluateRide(human, fit, ride, t, { thing, life } = {}) {
  const pose = ridePose(fit, ride, t);
  return carryRider(human, fit, life ? life.sample(t, { pose, stance: false }).pose : pose, thing, rideHands(fit, ride, t));
}

// All of it for a figure in a pushed chair.
export function rideAlong(plan, options = {}) {
  const look = t => samplePushedThing(plan, t);
  return planRide({ motion: rideMotion(plan), duration: plan.duration + 1.5, route: t => look(t).yaw, tilt: t => look(t).pitch, brace: plan.brace, ...options });
}

