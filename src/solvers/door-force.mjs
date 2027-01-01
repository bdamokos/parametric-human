// What a heavy door asks of whoever opens it. Lies over a plan of planDoor(): the
// closer, the mass of the leaf and how fast it turns give the force in the hand,
// and the body leans into it. Method and sources: docs/doors.md.
import { Quaternion, Vector2, Vector3 } from 'three';
import { frameOf, leafIn, signsOf } from '../shared/door-geometry.mjs';
import { expectOptions, expectNumbers } from '../shared/options.mjs';
import { BENDS, braced, planBrace, turnAbout } from './door-brace.mjs';
import { evaluateDoor } from './doors.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { rigFor, setWorld, sides } from './locomotion-rig.mjs';
import { ease } from './motion-regions.mjs';
import { readPusher } from './push-force.mjs';
import { blur } from './push-plan.mjs';
import { table } from './rolling.mjs';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const HZ = 60, G = 9.81;
// Door closers by power size: the middle of the range of the closing moment near the
// latch, the least of it on the way, both in N·m, and the least share that they give
// back of what opening them took (EN 1154).
export const doorClosers = Object.freeze({ 0: [0, 0, 1], 1: [11, 2, .5], 2: [15.5, 3, .5], 3: [22, 4, .55], 4: [31.5, 6, .6], 5: [45.5, 8, .65], 6: [70.5, 11, .65] });
const HINGE = 1;
// How closely the force follows the line from the shoulder to the hand (Hoffman and
// others 2007), and the share of the balance that the trunk gives by leaning.
const ALONG = .84, TRUNK = .62;
// Share of the mass above the hips and the height of its centre, as in push-force.mjs.
const HAT = { mass: .678, height: .38 };
// The hardest pull or push that somebody takes in their stride, as a share of the weight.
const EASY = .24;
// Beyond this share of the weight the shoes start to slip, as in push-force.mjs.
const GRIP = .6;
const MOST = { ahead: .36, back: -.22, hips: .1 };
// How far a hand draws back from a leaf in metres while it turns down to the hip.
const AWAY = .14;

const at = bone => bone.getWorldPosition(new Vector3()), turned = bone => bone.getWorldQuaternion(new Quaternion());

// What the door asks at an angle in radians while it moves slowly, in N·m. A measured moment has the hinges in it.
function resistance({ closer = 3, moment }, door, degree) {
  if (moment === undefined) {
    if (!Object.hasOwn(doorClosers, closer)) throw RangeError('Expected a door closer of power size 0 to 6');
    const [latch, hold, efficiency] = doorClosers[closer];
    // A closer pushes hardest near the latch, and opening it takes more than it gives back.
    return theta => (latch + (hold - latch) * ease((theta / degree - 3) / 25)) / efficiency + HINGE;
  }
  const given = angle => {
    const now = typeof moment === 'function' ? moment(angle) : moment;
    if (!(Number.isFinite(now) && now >= 0 && now <= 1000)) throw RangeError(`Expected a moment of 0 to 1000 N·m, got ${now} at ${angle} degrees`);
    return now;
  };
  // Read once, so that the same door stays the same.
  return table(Array.from({ length: 4 * Math.ceil(door.maxAngle) + 1 }, (_, i) => given(Math.min(door.maxAngle, i / 4))), .25 * degree, { smooth: false });
}

/**
 * `mass` is that of the leaf in kilograms and `closer` its power size, 0 to 6. Instead
 * of the closer, `moment` is what the door asks in N·m, as a number or by its angle in
 * degrees. Gives the force in newtons at any second of `plan` and poses the figure that bears it.
 */
export function planDoorForce(human, plan, options = {}) {
  expectOptions(options, ['mass', 'closer', 'moment', 'person'], 'door force option');
  const { mass = 40, moment: asked, closer = asked === undefined ? 3 : undefined, person } = options;
  expectNumbers({ mass }, 'door force');
  if (!(mass >= 5 && mass <= 200)) throw RangeError('Expected a door leaf of 5 to 200 kg');
  if (asked !== undefined && closer !== undefined) throw TypeError('Use either closer or moment');
  const { spec: door, events: e } = plan, { skeleton } = human, rig = rigFor(skeleton), pusher = readPusher(rig.legLength, person);
  const degree = Math.PI / 180, against = resistance({ closer, moment: asked }, door, degree), inertia = mass * door.width ** 2 / 3, { s } = signsOf(door), world = frameOf(door);
  const second = plan.leafHand ?? plan.hand, split = second !== plan.hand, change = split ? e.onLeaf : (e.swap + e.onLeaf) / 2, hinge = new Vector3().setFromMatrixPosition(leafIn(door, 0)).applyMatrix4(world);
  // The hand that has the leaf: the one on the handle, then the one on the panel.
  const count = Math.ceil(plan.duration * HZ), step = plan.duration / count, holds = Array.from({ length: count + 1 }, (_, i) => {
    const t = i * step, idle = { lever: door.width - door.handle.backset, rise: 0, height: door.handle.height };
    if (t < e.open - .3 || t > e.release + .05) return idle;
    // The first hand stays until the other one has the leaf.
    evaluateDoor(human, plan, split && t < change ? Math.min(t, e.swap) : t);
    const side = (t < change ? plan.hand : second)[0], hand = at(human.bones['hand_' + side]), away = hand.clone().sub(at(human.bones['upperarm_' + side]));
    // A push goes from the shoulder to the hand, a pull the other way round.
    return { lever: Math.max(.25, Math.hypot(hand.x - hinge.x, hand.z - hinge.z)), rise: s * ALONG * Math.atan2(away.y, Math.hypot(away.x, away.z)), height: hand.y };
  });
  const held = Object.fromEntries(['lever', 'rise', 'height'].map(key => [key, table(blur(holds.map(hold => hold[key]), 3), step)]));

  // The movement was planned for a light door. A heavy leaf takes the same way more slowly.
  function attempt(rate, brace) {
    const { clock, back, duration } = slower(rate, e.open - .15, e.release - .1, plan.duration, brace && { from: e.grasp, until: e.open + .02, by: .65 * brace.amount }), n = Math.ceil(duration * HZ), hz = n / duration;
    const calm = blur(Array.from({ length: n + 1 }, (_, i) => plan.door(clock(i / hz)).angle * degree), 3), lists = { moment: [], normal: [], lean: [] };
    for (let i = 0; i <= n; i++) {
      const t = clock(i / hz), holding = ease((t - e.open + .24) / .26) * (1 - ease((t - e.release + .1) / .1)), theta = calm[i];
      const faster = (calm[Math.min(n, i + 1)] - 2 * theta + calm[Math.max(0, i - 1)]) * hz * hz;
      // A flat palm cannot hold a leaf back.
      const moment = holding * Math.max(s > 0 ? 0 : -20, inertia * faster + against(theta));
      lists.moment.push(moment); lists.normal.push(moment / held.lever(t)); lists.lean.push(moment / held.lever(t) * held.height(t) / (pusher.mass * G));
    }
    // The body leans a little before the hand needs it, into the mean of the force.
    const early = Math.round(.12 * hz), ahead = blur(lists.lean.map((_, i) => lists.lean[Math.min(n, i + early)]), Math.round(.2 * hz));
    const peak = Math.max(...lists.normal), most = Math.max(...lists.moment), hardest = Math.max(...ahead), braces = brace && {
      under: blur(ahead.map((_, i) => brace.under(clock(i / hz))), Math.round(.18 * hz)),
      press: ahead.map(share => { const u = clamp(share / (.4 * hardest)); return brace.amount * u * u * (3 - 2 * u); }) };
    // What it takes to get the door off the latch, with the hand on the handle.
    const first = Math.max(...lists.normal.filter((_, i) => clock(i / hz) < e.swap));
    return { rate, clock, back, duration, peak, most, first, read: { rise: held.rise, ...Object.fromEntries(Object.entries({ ...lists, ahead, ...braces }).map(([key, list]) => [key, table(list, 1 / hz)])) } };
  }
  let kept = null;
  if (split) {
    evaluateDoor(human, plan, e.swap);
    const bone = human.bones['hand_' + plan.hand[0]];
    kept = { position: at(bone), quaternion: turned(bone), elbow: at(human.bones['lowerarm_' + plan.hand[0]]), shoulder: at(human.bones['upperarm_' + plan.hand[0]]), fingers: fingersOf(bone) };
  }
  const easy = EASY * pusher.mass * G * pusher.strength;
  let found = attempt(1);
  while (found.peak > easy && found.rate > .5) found = attempt(found.rate - .04);
  // Closers are made for people. Any other door may ask for more than somebody can give.
  if (asked !== undefined && found.peak > GRIP * pusher.weight) throw RangeError(`This door asks for ${Math.round(found.peak)} N, and shoes slip at ${Math.round(GRIP * pusher.weight)} N: give a smaller moment, or a longer lever in planDoor`);
  // Before a heavy door comes free, the person sets the feet apart and takes a moment to lean on it.
  const brace = planBrace(human, plan, found.first / (pusher.mass * G * pusher.strength), pusher.legLength, t => evaluateDoor(human, plan, t));
  if (brace) found = attempt(found.rate, brace);
  const { clock, back, read, duration, peak, rate } = found;
  return { own: { human, plan, read, clock, pusher, kept, brace }, mass, closer, peak, moment: found.most, rate, duration, clock, events: Object.fromEntries(Object.entries(e).map(([name, t]) => [name, back(t)])), door: t => plan.door(clock(t)) };
}

// A clock that runs at `rate` between two seconds of the plan, and as usual before and after.
function slower(rate, from, until, length, heave) {
  const at = [0], step = 1 / 240;
  for (let own = 0; own < length;) {
    const slow = ease((own - from) / .25) * (1 - ease((own - until) / .3));
    const held = heave ? heave.by * ease((own - heave.from) / .08) * (1 - ease((own - heave.until) / .08)) : 0;
    own += step * (1 + (rate - 1) * slow) * (1 - held);
    at.push(Math.min(length, own));
  }
  const clock = table(at, step), duration = (at.length - 1) * step;
  return { clock, duration, back: t => { const i = at.findIndex(own => own >= t); return i <= 0 ? 0 : (i - 1 + (t - at[i - 1]) / (at[i] - at[i - 1])) * step; } };
}

/** The force of the hand on the leaf at a second: its vector and the part that turns the leaf. */
export function sampleDoorForce({ own: { plan, read, clock }, duration }, t) {
  const { spec: door } = plan, { h, s } = signsOf(door), time = clamp(t, 0, duration), own = clock(time), normal = read.normal(time), rise = read.rise(own), turn = plan.door(own).angle * Math.PI / 180;
  // Square to the leaf, the way it opens.
  const way = new Vector3(0, 0, s).applyAxisAngle(new Vector3(0, 1, 0), h * s * turn).transformDirection(frameOf(door));
  return { vector: way.clone().multiplyScalar(normal).setY(Math.abs(normal) * Math.tan(rise)), normal, moment: read.moment(time), rise: rise * 180 / Math.PI, way };
}

const fingersOf = hand => { const list = []; hand.traverse(b => { if (b.isBone && b !== hand) list.push([b, b.quaternion.clone()]); }); return list; };

// Move the hips over the feet and `turn` them. The knees bend the way they already do,
// and the hips come down where a leg would get too long. `steps` moves the feet.
function carryHips(rig, by, turn, steps) {
  const pelvis = rig.pelvis.b, legs = sides.map(side => {
    const { hip, knee, foot, toe, a, b } = rig[side], from = at(hip.b), ankle = at(foot.b);
    return { bones: [hip.b, knee.b, foot.b, toe.b], hip: from, knee: at(knee.b), ankle, toes: at(toe.b).sub(ankle).setY(0), goal: steps ? ankle.clone().add(steps[side]) : ankle, was: from.distanceTo(ankle), turns: [hip.b, knee.b, foot.b, toe.b].map(turned), a, b };
  });
  const move = by.clone(), centre = at(pelvis);
  if (turn) pelvis.quaternion.copy(turned(pelvis.parent).invert().multiply(turn).multiply(turned(pelvis)));
  const tops = legs.map(({ hip }) => turn ? hip.clone().sub(centre).applyQuaternion(turn).add(centre) : hip);
  legs.forEach(({ goal, a, b, was }, i) => {
    const from = tops[i].clone().add(by), flat = Math.hypot(from.x - goal.x, from.z - goal.z), most = Math.min(a + b, Math.max(was, .997 * (a + b)));
    move.y = Math.min(move.y, goal.y + Math.sqrt(Math.max(.04, most ** 2 - flat ** 2)) - tops[i].y);
  });
  pelvis.position.copy(pelvis.parent.worldToLocal(centre.add(move)));
  pelvis.updateWorldMatrix(false, true);
  legs.forEach(({ bones, hip, knee, ankle, toes, goal, turns, a, b }, i) => {
    const top = tops[i].clone().add(move), axis = goal.clone().sub(top), d = Math.min(axis.length(), a + b - 1e-6);
    axis.normalize();
    const along = (d * d + a * a - b * b) / (2 * d), pole = knee.clone().sub(hip);
    // A straight leg does not say which way its knee goes. The toes do.
    if (steps) pole.projectOnPlane(ankle.clone().sub(hip).normalize()).addScaledVector(toes.projectOnPlane(axis).normalize(), .08);
    pole.projectOnPlane(axis).normalize();
    const bent = top.clone().addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along)));
    const aims = [[knee.clone().sub(hip), bent.clone().sub(top)], [ankle.clone().sub(knee), goal.clone().sub(bent)]].map(([from, to]) => new Quaternion().setFromUnitVectors(from.normalize(), to.normalize()));
    bones.forEach((bone, i) => {
      const goal = i < 2 ? aims[i].multiply(turns[i]) : turns[i];
      bone.quaternion.copy(turned(bone.parent).invert().multiply(goal));
      bone.updateWorldMatrix(false, true);
    });
  });
  return move;
}

// The share of a movement ahead that keeps the face off the leaf.
const FACE = { ahead: .15, up: .07, gap: .05 };
function roomAhead(human, door, angle, hips, lean) {
  const { h, s } = signsOf(door);
  if (s < 0 || lean <= 0) return 1;
  const { pelvis, head } = human.bones, size = rigFor(human.skeleton).legLength / .82, high = at(head).y - at(pelvis).y, travel = hips + high * Math.sin(lean);
  const leaf = frameOf(door).multiply(leafIn(door, angle)), way = new Vector3(0, 0, 1).transformDirection(leaf);
  const face = at(head).addScaledVector(way, FACE.ahead * size).add(new Vector3(0, FACE.up * size, 0)).applyMatrix4(leaf.invert());
  // Past the free edge nothing is in the way.
  const free = -door.thickness - face.z - FACE.gap + .6 * ease((-h * face.x - door.width - .08) / .15), soft = .02;
  return -soft * Math.log(Math.exp(-travel / soft) + Math.exp(-free / soft)) / Math.max(travel, .02);
}

// The share of a lean backwards at which the arms still reach what they hold.
const STRAIGHT = .985;
function roomBehind(human, arms, flat, hips, lean) {
  if (lean >= 0) return 1;
  const low = at(human.bones.pelvis).y, soft = .05;
  return Math.min(...arms.map(({ share, side, shoulder, elbow, position }) => {
    if (!(share > 0)) return 1;
    const most = STRAIGHT * (shoulder.distanceTo(elbow) + elbow.distanceTo(at(human.bones['hand_' + side[0]]))), high = shoulder.y - low;
    const reaches = room => shoulder.clone().addScaledVector(flat, room * hips + high * Math.sin(room * lean)).setY(shoulder.y - high * (1 - Math.cos(room * lean))).distanceTo(position) <= most;
    let near = 0, far = 1.3;
    for (let i = 0; i < 14; i++) { const mid = (near + far) / 2; if (reaches(mid)) near = mid; else far = mid; }
    const room = Math.max(0, -soft * Math.log(Math.exp(-1 / soft) + Math.exp(-near / soft)));
    return 1 - share * (1 - Math.min(1, room));
  }));
}

// How far an elbow lies off the line from the shoulder to the hand: to the outside,
// and across that. The two mean the same on every line, so that they can be blended.
function offLine(arm, out) {
  const along = arm.clone().normalize(), side = out.clone().projectOnPlane(along).normalize();
  return [side, along.cross(side)];
}
const offOf = (arm, out, elbow) => new Vector2(...offLine(arm, out).map(axis => elbow.dot(axis)));

/** In place of evaluateDoor(): the same pose, leaning into the force. */
export function evaluateDoorForce(human, load, t) {
  const { own: { human: whose, plan, read, clock, pusher, kept, brace }, duration } = load;
  if (whose !== human) throw new TypeError('Expected the figure that planDoorForce was given');
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  const time = clamp(t, 0, duration), own = clock(time), pose = evaluateDoor(human, plan, own), force = sampleDoorForce(load, time), { skeleton } = human, rig = rigFor(skeleton), { events: e } = plan;
  const push = signsOf(plan.spec).s, ahead = push * read.ahead(time), wish = Math.asin(clamp(TRUNK * ahead / (HAT.mass * HAT.height * pusher.legLength), Math.sin(MOST.back), Math.sin(MOST.ahead)));
  // Before the hands come and after they have left, all is as in the plan. In between
  // the arms and the trunk still ease back when the door asks for nothing any more.
  if (Math.abs(ahead) < 1e-6 && (own < e.grasp - .75 || own > Math.max(e.onLeaf, e.release) + .35) && !(brace && (brace.shift.left(own) || brace.shift.right(own)))) return { ...pose, force, lean: 0, arm: null };
  const flat = force.way.clone().multiplyScalar(push).setY(0).normalize();
  // What each hand holds, from just before the grasp until just after it lets go.
  const second = plan.leafHand ?? plan.hand, split = second !== plan.hand;
  const spans = { [plan.hand]: [e.grasp - .45, split ? e.onLeaf : e.release], ...split && { [second]: [e.onLeaf - .45, e.release] } };
  const arms = Object.entries(spans).map(([side, [from, until]]) => {
    const bone = human.bones['hand_' + side[0]], joint = human.bones['upperarm_' + side[0]];
    const hold = { side, bone, joint, share: ease((own - from) / .28) * (1 - ease((own - until) / .35)), early: ease((own - from + .3) / .6) * (1 - ease((own - until) / .35)), position: at(bone), quaternion: turned(bone), elbow: at(human.bones['lowerarm_' + side[0]]), shoulder: at(joint), steady: 0, fingers: fingersOf(bone) };
    // The hand on the handle waits there for the other one.
    if (kept && side === plan.hand && own > e.swap) {
      const share = 1 - ease((own - e.onLeaf) / .35);
      // Then it goes to the hip of a body that leans. On the way the fingers turn
      // over, further from the leaf than they are long.
      Object.assign(hold, { share: share * share, position: kept.position.clone().addScaledVector(force.way, -AWAY * 4 * (1 - share)), quaternion: kept.quaternion, elbow: kept.elbow.clone(), shoulder: kept.shoulder, steady: ease((own - e.swap) / .3) });
      hold.fingers.forEach(([, q], i) => q.slerp(kept.fingers[i][1], share));
    }
    return hold;
  });
  const hips = clamp((1 - TRUNK) * ahead, -MOST.hips, MOST.hips), room = Math.min(roomAhead(human, plan.spec, pose.angle, hips, wish), roomBehind(human, arms, flat, hips, wish)), press = brace ? read.press(time) : 0;
  const stand = brace && braced(human, brace, plan.spec, { angle: pose.angle, own, under: read.under(time), press, need: ahead, arms, usual: { lean: room * wish, hips: room * hips }, way: flat });
  // The trunk leans from the hips, and the head stays level.
  const { across, turn: lean } = stand || { across: new Vector3(0, 1, 0).cross(flat).normalize(), turn: room * wish }, links = [...rig.spine, rig.neck, rig.head].filter(Boolean), was = links.map(({ b }) => turned(b));
  if (stand) carryHips(rig, stand.flat.clone().multiplyScalar(stand.hips).setY(-stand.drop), turnAbout(across, stand.bend), { left: stand.through.clone().multiplyScalar(stand.shift.left), right: stand.through.clone().multiplyScalar(stand.shift.right) });
  else carryHips(rig, flat.clone().multiplyScalar(room * hips));
  links.forEach((link, i) => {
    const { b, q } = link, back = i < rig.spine.length, part = back ? (i + 1) / rig.spine.length : b === rig.head?.b ? .15 : .6, whole = back ? BENDS.spine : b === rig.head?.b ? BENDS.head : BENDS.neck;
    setWorld(link, new Quaternion().setFromAxisAngle(across, lean * (part + (whole - part) * (stand ? stand.coming : 0))).multiply(was[i]).multiply(q.clone().invert()));
  });
  rig.pelvis.b.updateWorldMatrix(true, true);
  let arm = null;
  for (const { side, bone, joint, share, position, quaternion, elbow, shoulder, steady, fingers } of arms) if (share > 0) {
    // A free arm hangs from the shoulder as the trunk has it, and its elbow with it.
    const goal = at(bone).lerp(position, share), turn = turned(bone).slerp(quaternion, share), from = at(joint), other = side === 'left' ? 'right' : 'left';
    const out = at(rig[side].hip.b).sub(at(rig[other].hip.b)).setY(0), bent = elbow.sub(shoulder);
    // The body walks on past a hand that waits at the door. That one keeps the angle it had.
    const held = offOf(position.clone().sub(from), out, bent.clone().addScaledVector(from.clone().sub(shoulder), -.4));
    if (steady) held.lerp(offOf(kept.position.clone().sub(shoulder), out, bent), steady);
    // An arm that is all but straight has next to no say in where its elbow goes.
    const free = offOf(at(bone).sub(from), out, at(human.bones['lowerarm_' + side[0]]).sub(from)), line = goal.clone().sub(from), off = free.lerp(held, share).setLength(.3), axes = offLine(line, out);
    const pole = from.clone().addScaledVector(line, .5).addScaledVector(axes[0], off.x).addScaledVector(axes[1], off.y);
    const chain = ['clavicle_', 'scapula_', 'upperarm_', 'lowerarm_', 'hand_'].map(name => human.bones[name + side[0]]).filter(Boolean), loose = chain.map(b => b.quaternion.clone());
    const solved = solveHandChain(skeleton, side, { position: goal, quaternion: turn, elbowPole: pole, elbowFixed: true, force: force.vector.clone().negate() }, { spine: false });
    // As in the plan, the wrist has the last few degrees that lay the palm on the leaf.
    bone.quaternion.copy(turned(bone.parent).invert().multiply(turn));
    // An arm that is hardly held yet moves over to this from how it hung.
    if (share < .2) chain.forEach((b, i) => b.quaternion.slerp(loose[i], 1 - ease(share / .2)));
    for (const [b, q] of fingers) b.quaternion.copy(q);
    if (share > .99) arm = { side, ...solved };
  }
  human.root.updateMatrixWorld(true);
  return { ...pose, force, lean: lean * 180 / Math.PI, arm };
}
