// A baby in an adult's arms: across the chest in the crook of an elbow, or
// upright against a shoulder. The adult keeps any pose or walk, and only the
// arms change. Metres, seconds and degrees.
import { Matrix4, Quaternion } from 'three';
import { createBodyEnvelope, thickness } from '../shared/body-envelope.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { solveHandChain, solveTwoHandTargets } from '../solvers/hand-ik.mjs';
import { V, at, bothSides, checkFigure, checkSeed, checkTime, chestFrame, cloudOf, deg, drift, easeOut, gaps, infantBreath, into, keepPose, letter, limb, nudge, outOf, posed, putDown, snug } from './body.mjs';

export const HOLD_STYLES = Object.freeze(['cradle', 'shoulder']);
const sides = ['left', 'right'], digits = ['thumb', 'index', 'middle', 'ring', 'pinky'];
// Room between the clothes of both, and between a hand or a sleeve and the baby.
const ROOM = .003, TOUCH = .0015;

export const basis = (y, z) => {
  const up = y.clone().normalize(), ahead = z.clone().addScaledVector(up, -z.dot(up)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(V().crossVectors(up, ahead), up, ahead)).normalize();
};

// The arms of an adult as they reach round a baby: solved from targets in the
// frame of the baby, with the shape that the fingers found in the plan.
export function reachRound(adult, frame, chest, targets) {
  const goal = ({ position, palmNormal, fingerDir, pole, fingers }) => ({ position: outOf(frame, position), palmNormal: palmNormal.clone().applyQuaternion(frame.quaternion), fingerDir: fingerDir.clone().applyQuaternion(frame.quaternion),
    ...pole && { elbowPole: outOf(chest, pole), elbowFixed: true }, grasp: { type: 'angles', angles: fingers } });
  const options = { spine: false }, { left, right } = targets;
  if (left && right) return solveTwoHandTargets(adult.skeleton, goal(left), goal(right), options);
  const side = left ? 'left' : 'right';
  return { [side]: solveHandChain(adult.skeleton, side, goal(targets[side]), options) };
}

// Fingers from flat, at 0, to well curled, at 1. They lie side by side.
const curled = c => Object.fromEntries(digits.map((digit, i) => [digit, digit === 'thumb' ? { abduct: -16 + 22 * c.thumb, flex: -8 + 14 * c.thumb, roll: 6 + 14 * c.thumb, mcp: 2 + 14 * c.thumb, ip: 4 + 22 * c.thumb }
  : { mcp: 58 * c[digit], pip: 4 + 54 * c[digit], dip: 2 + 28 * c[digit], spread: [2, 0, -3, -8][i - 1] }]));

const EASY = Object.fromEntries(digits.map(digit => [digit, .3]));

// Feels its way with one hand: moves the palm along the way out of the baby
// until it touches, then closes each finger as far as it goes. `gapOf(p)` is
// the distance of a point from what the hand lies on.
export function settleHand(adult, side, target, frame, chest, gapOf, arms) {
  const s = letter[side], hand = cloudOf(adult, .008, (kind, own, material) => own === s && material === 'Human_skin' && (kind === 'hand' || digits.includes(kind)));
  const byKind = kind => hand.filter(q => q.kind === kind), palm = byKind('hand'), least = points => posed(points).reduce((most, p) => Math.min(most, gapOf(p)), Infinity);
  const curl = { ...EASY }, out = target.palmNormal.clone().negate();
  const fore = { a: adult.bones['lowerarm_' + s], b: adult.bones['hand_' + s] };
  const reach = () => reachRound(adult, frame, chest, { [side]: { ...target, fingers: curled(curl) } });
  // The least room of the forearm with its sleeve, nearer the wrist.
  const sleeve = () => {
    const [a, b] = [at(fore.a), at(fore.b)];
    return [.55, .7, .85, .97].reduce((most, t) => Math.min(most, gapOf(a.clone().lerp(b, t)) - thickness(arms[s].lower, t) * chest.scale), Infinity);
  };
  for (let pass = 0; pass < 7; pass++) {
    reach();
    const room = Math.min(palm.length ? least(palm) : gapOf(at(fore.b)) - .02, sleeve()) - TOUCH;
    if (Math.abs(room) < 4e-4) break;
    target.position.addScaledVector(out, -Math.max(-.03, Math.min(.03, room)));
  }
  for (const digit of digits) {
    const points = byKind(digit);
    if (!points.length) continue;
    let [low, high] = [0, 1];
    for (let pass = 0; pass < 7; pass++) {
      curl[digit] = (low + high) / 2;
      reach();
      if (least(points) < TOUCH) high = curl[digit]; else low = curl[digit];
    }
    curl[digit] = low;
  }
  const { [side]: found } = reach();
  // From now on the elbow stays where it was found.
  return { ...target, fingers: curled(curl), pole: target.pole ?? into(chest, found.elbow) };
}

// Of many ways to put one hand to the baby, the one with room for the forearm
// and the least strain in the wrist. Each target may have a `strain` of its own.
export function easiest(adult, side, targets, frame, chest, gapOf, arms) {
  const s = letter[side];
  let best = null;
  for (const { strain = 0, ...target } of targets) {
    const { [side]: found } = reachRound(adult, frame, chest, { [side]: { ...target, fingers: curled(EASY) } }), from = at(adult.bones['lowerarm_' + s]), to = at(adult.bones['hand_' + s]);
    const room = [.1, .3, .5, .7, .85, .97].reduce((most, t) => Math.min(most, gapOf(from.clone().lerp(to, t)) - thickness(arms[s].lower, t) * chest.scale), Infinity);
    const cost = strain + 40 * Math.max(0, .003 - room) + 30 * found.positionError + 1.2 * found.orientationError + .5 * Math.abs(found.wristFlex) + Math.max(0, .5 - found.elbowFlex);
    if (!best || cost < best.cost) best = { cost, target };
  }
  return best.target;
}

// Ways to put a hand below the bottom with the palm up, its forearm round the
// near leg. `room` is what lies between the palm and the clothes.
export function* seatWays(own, soft, { frame, chest, hip, neck, side, shoulder, room = 0 }) {
  const k = side === 'left' ? 1 : -1, world = (x, y, z) => V(x, y, z).applyQuaternion(chest.quaternion).normalize(), way = d => d.clone().applyQuaternion(frame.quaternion.clone().invert());
  for (const tilt of [15, 30, 45, 60]) for (const turn of [0, 20, 40, 60]) for (const wide of [null, .1, .3]) for (const mid of [-.08, .06]) {
    const under = world(0, -Math.cos(tilt * deg), Math.sin(tilt * deg)), along = world(-k * Math.cos(turn * deg), .04, Math.sin(turn * deg));
    along.addScaledVector(under, -along.dot(under)).normalize();
    const position = surface(own, soft, hip.clone().lerp(neck, mid), under, .026 + room).addScaledVector(along, -.075 * chest.scale);
    yield { position: into(frame, position), palmNormal: way(under.clone().negate()), fingerDir: way(along), strain: .004 * Math.abs(turn - 20) + .003 * tilt, ...wide !== null && { pole: shoulder.clone().add(V(k * wide, -.28, .02)) } };
  }
}

// The way from the middle of a body to its surface along `n`, plus `room`.
export function surface(body, read, c, n, room) {
  const p = V(), out = V();
  let s = .3;
  for (let pass = 0; pass < 40; pass++) {
    const step = body.distance(read, p.copy(c).addScaledVector(n, s), out) - room;
    s -= .9 * step;
    if (Math.abs(step) < 3e-4 || s < 0) break;
  }
  return c.clone().addScaledVector(n, Math.max(0, s));
}

function postures(style, wrapped, k) {
  const straight = bothSides({ hip: { raise: 12, abduct: 1 }, knee: { flex: 16 }, ankle: { flex: 12 }, shoulder: { raise: 4, abduct: 3 }, elbow: { flex: 12 } });
  if (style === 'cradle') {
    const [shoulder, elbow] = limb([.3, -.9, .25], [-.6, .45, .42]);
    // The face is turned to the chest that the baby lies against.
    const head = { pitch: 8, yaw: -20 * k, tilt: 0 }, spine = { lean: 12 };
    return { pelvis: { lean: -6 }, spine, head, ...wrapped ? straight : bothSides({ hip: { raise: 58, abduct: 12, twist: 8 }, knee: { flex: 62 }, ankle: { flex: 14 }, shoulder, elbow, wrist: { flex: 12 }, clavicle: { protract: 7 } }) };
  }
  const [shoulder, elbow] = limb([.36, -.92, .04], [-.02, .97, .16]);
  // Its cheek lies on the shoulder and the face looks past the neck, outwards.
  return { pelvis: { lean: -4 }, spine: { lean: 5 }, head: { pitch: 2, yaw: -52 * k, tilt: 0 },
    ...wrapped ? straight : bothSides({ hip: { raise: 66, abduct: 12, twist: 8 }, knee: { flex: 62 }, ankle: { flex: 12 }, shoulder, elbow, wrist: { flex: 8 } }) };
}

// Fits a baby to the arms and the clothes of an adult once, in the pose that
// the adult stands in. Both figures keep their pose. `side` is the arm that
// carries the head, or the shoulder that it leans on.
export function planBabyHold(adult, baby, options = {}) {
  checkFigure(adult, false);
  checkFigure(baby, true);
  expectNames(options, ['style', 'side', 'seed'], 'the options of planBabyHold');
  const { style = 'cradle', side = 'left', seed = 0 } = options;
  if (!HOLD_STYLES.includes(style)) throw new RangeError('Unknown style ' + style + '. Expected ' + HOLD_STYLES.join(', '));
  if (!sides.includes(side)) throw new RangeError('Unknown side ' + side + '. Expected left, right');
  checkSeed(seed);
  adult.root.updateMatrixWorld(true);
  const restore = [keepPose(adult), keepPose(baby)];
  try {
    return (style === 'cradle' ? cradle : upright)(adult, baby, { style, side, seed });
  } finally {
    for (const back of restore) back();
  }
}

// What both holds measure: the adult's body, the joints of the arms in the
// frame of the chest and the points of the baby as it is posed.
export function measure(adult, baby, side, joints) {
  const body = createBodyEnvelope(adult.skeleton), read = body.read(), chest = chestFrame(adult), k = side === 'left' ? 1 : -1;
  if (!body.measured) throw new TypeError('Expected an adult with a surface to hold the baby against');
  const joint = name => into(chest, at(adult.bones[name])), shoulder = { left: joint('upperarm_l'), right: joint('upperarm_r') };
  const long = ['l', 'r'].map(s => [joint('upperarm_' + s).distanceTo(joint('lowerarm_' + s)), joint('lowerarm_' + s).distanceTo(joint('hand_' + s))])[0];
  const entry = { joints }, points = cloudOf(baby, .018, () => true);
  const pose = quaternion => { putDown(baby, entry, V(0, 0, 0), quaternion); return posed(points); };
  return { body, read, chest, k, joint, shoulder, upper: long[0], fore: long[1], entry, points, pose, own: q => chest.quaternion.clone().multiply(q) };
}

// Puts the baby at `place` in the frame of the chest and brings it in until
// the clothes touch.
export function bringIn({ body, read, chest, pose, own }, turned, place) {
  const out = V(0, 0, 1).applyQuaternion(chest.quaternion), quaternion = own(turned), from = outOf(chest, place), list = pose(quaternion).map(p => p.add(from));
  const [s] = snug(body, read, list, out, ROOM);
  return { position: from.addScaledVector(out, s), quaternion, list: list.map(p => p.addScaledVector(out, s)) };
}

function finishPlan(adult, baby, kit, placed, targets, { style, side, seed }) {
  const { body, read, chest, entry, points } = kit, frame = { position: placed.position, quaternion: placed.quaternion };
  putDown(baby, entry, placed.position, placed.quaternion);
  const own = createBodyEnvelope(baby.skeleton), soft = own.read(), n = V(), gapOf = p => own.distance(soft, p, n);
  const hands = {};
  for (const name of sides) hands[name] = settleHand(adult, name, targets[name], frame, chest, gapOf, body.radii);
  // Only what lies near the adult can ever touch, so later looks measure that.
  const near = gaps(body, read, placed.list).slice(0, 140).map(({ index }) => points[index]);
  return { style, side, seed, entry, place: { position: into(chest, placed.position), quaternion: chest.quaternion.clone().invert().multiply(placed.quaternion) }, hands, near,
    clearance: gaps(body, read, placed.list)[0].gap };
}

function cradle(adult, baby, options) {
  const kit = measure(adult, baby, options.side, postures(options.style, baby.outfit === 'swaddle', options.side === 'left' ? 1 : -1)), { body, chest, k, shoulder, upper, fore } = kit, { side } = options, other = side === 'left' ? 'right' : 'left', s = letter[side];
  const head = 24 * deg, roll = 24 * deg, belly = V(0, Math.cos(roll), -Math.sin(roll)), radius = t => thickness(body.radii[s].lower, t) * chest.scale;
  const joint = shoulder[side];
  let best = null;
  // Look for the place where the head lies in the crook of an elbow that the
  // upper arm can reach. The head end turns back beside the chest.
  for (const back of [.2, .4, .6]) for (const aside of [.13, .17, .21]) for (let drop = .62; drop <= 1.2; drop += .08) {
    const turned = basis(V(k * Math.cos(head), Math.sin(head), -back), belly), place = V(joint.x - k * aside, joint.y - drop * upper, 0), placed = bringIn(kit, turned, place), frame = { position: placed.position, quaternion: placed.quaternion };
    const own = createBodyEnvelope(baby.skeleton);
    putDown(baby, kit.entry, placed.position, placed.quaternion);
    const soft = own.read(), y = V(0, 1, 0).applyQuaternion(placed.quaternion);
    const outwards = angle => { const d = V(0, -Math.cos(angle * deg), Math.sin(angle * deg)).applyQuaternion(chest.quaternion); return d.addScaledVector(y, -d.dot(y)).normalize(); };
    // The forearm runs from below the nape to the outer side of the hip.
    const away = outwards(52), below = outwards(14);
    const neck = at(baby.bones.neck_01), hip = at(baby.bones.pelvis), wrist = surface(own, soft, hip.clone().lerp(neck, .3), away, radius(.95) + TOUCH);
    let elbow;
    for (let over = 0, step = .1; step > .004; step /= 2) {
      const next = over + step, c = neck.clone().addScaledVector(y, next * 1.2 - .02), e = surface(own, soft, c, below, radius(.1) + TOUCH);
      elbow = e;
      if (e.distanceTo(wrist) < fore) over = next;
    }
    elbow = wrist.clone().addScaledVector(elbow.sub(wrist).normalize(), fore);
    const e = into(chest, elbow), way = e.clone().sub(joint).divideScalar(upper);
    // An upper arm that hangs, a little ahead and away from the ribs, is at ease.
    const error = 6 * Math.abs(e.distanceTo(joint) / upper - 1) + Math.abs(k * way.x - .28) + Math.abs(way.z - .35) + 3 * Math.max(0, way.y + .7);
    if (!best || error < best.error) best = { error, placed, frame, wrist, elbow, away, y, hip, neck, own, soft };
  }
  const { placed, frame, wrist, elbow, away, y, hip, neck, own, soft } = best, home = q => into(frame, q), way = d => d.clone().applyQuaternion(frame.quaternion.clone().invert());
  putDown(baby, kit.entry, placed.position, placed.quaternion);
  const forearm = wrist.clone().sub(elbow).normalize();
  const targets = { [side]: { position: home(wrist), palmNormal: way(away.clone().negate()), fingerDir: way(forearm), pole: into(chest, elbow) } };
  // The other hand comes from below and lies under the bottom.
  const under = V(0, -1, -.3).applyQuaternion(chest.quaternion), across = V(k * .62, .12, .78).applyQuaternion(chest.quaternion);
  under.addScaledVector(y, -under.dot(y)).normalize();
  across.addScaledVector(under, -across.dot(under)).normalize();
  const spot = surface(own, soft, hip.clone().lerp(neck, -.16), under, .024).addScaledVector(across, -.075 * chest.scale);
  targets[other] = { position: home(spot), palmNormal: way(under.negate()), fingerDir: way(across) };
  return finishPlan(adult, baby, kit, placed, targets, options);
}

function upright(adult, baby, options) {
  const kit = measure(adult, baby, options.side, postures(options.style, baby.outfit === 'swaddle', options.side === 'left' ? 1 : -1)), { chest, k, shoulder } = kit, { side } = options, other = side === 'left' ? 'right' : 'left', joint = shoulder[side];
  // The chin comes just over the shoulder. The baby leans in as far as it can.
  let best = null;
  const lift = at(baby.bones.neck_01).distanceTo(at(baby.bones.pelvis));
  for (const lean of [4, 9, 14, 19]) {
    const tip = lean * deg, turned = basis(V(k * .05, Math.cos(tip), -Math.sin(tip)), V(0, -Math.sin(tip), -Math.cos(tip)));
    const placed = bringIn(kit, turned, V(joint.x * .62, joint.y + .055 - lift, 0)), depth = into(chest, placed.position).z + .5 * into(chest, at(baby.bones.neck_01).add(placed.position)).z;
    if (!best || depth < best.depth) best = { depth, placed };
  }
  const { placed } = best, frame = { position: placed.position, quaternion: placed.quaternion };
  putDown(baby, kit.entry, placed.position, placed.quaternion);
  const own = createBodyEnvelope(baby.skeleton), soft = own.read(), home = q => into(frame, q), way = d => d.clone().applyQuaternion(frame.quaternion.clone().invert()), world = (x, y, z) => V(x, y, z).applyQuaternion(chest.quaternion).normalize();
  const neck = at(baby.bones.neck_01), hip = at(baby.bones.pelvis), palm = .075 * chest.scale;
  const n = V(), gapOf = p => own.distance(soft, p, n);
  const seat = easiest(adult, side, seatWays(own, soft, { frame, chest, hip, neck, side, shoulder: joint }), frame, chest, gapOf, kit.body.radii);
  // The other hand lies spread on the back, between the shoulders.
  const back = world(0, .1, 1), rise = world(k * .80, .58, .05);
  rise.addScaledVector(back, -rise.dot(back)).normalize();
  const upperBack = surface(own, soft, hip.clone().lerp(neck, .66), back, .024).addScaledVector(rise, -palm);
  const targets = { [side]: seat, [other]: { position: home(upperBack), palmNormal: way(back.negate()), fingerDir: way(rise) } };
  return finishPlan(adult, baby, kit, placed, targets, options);
}

// Breath and small movements of a baby that somebody carries.
export function carriedPose(baby, { entry, seed }, t, breath = true) {
  const asleep = baby.expression === 'sleeping', calm = asleep ? .3 : 1, move = (channel, size, rate) => size * calm * drift(t, seed, channel, rate), air = breath ? infantBreath(t, seed, asleep) : 0;
  return { ...entry, joints: nudge(entry.joints, { spine: { lean: .4 * air }, head: { pitch: move(0, .9) - .2 * air, yaw: move(1, 2.2, .06), tilt: move(2, .8) } }) };
}

// Where a planned baby is now. The chest carries it, and gives it the room
// that a bent back or a turn of the hips takes away.
export function carryBaby(adult, baby, plan, t, breath) {
  adult.root.updateWorldMatrix(true, true);
  const chest = chestFrame(adult), body = createBodyEnvelope(adult.skeleton), read = body.read(), out = V(0, 0, 1).applyQuaternion(chest.quaternion);
  const position = outOf(chest, plan.place.position), quaternion = chest.quaternion.clone().multiply(plan.place.quaternion).normalize();
  putDown(baby, carriedPose(baby, plan, t, breath), position, quaternion);
  let clearance = gaps(body, read, posed(plan.near))[0].gap;
  for (let pass = 0; pass < 10; pass++) {
    const by = easeOut(.6 * ROOM - clearance);
    if (by < 1e-4) break;
    // The way out is seldom straight ahead, so that takes a little more, and
    // more than once.
    position.addScaledVector(out, 1.15 * by);
    baby.root.position.addScaledVector(out, 1.15 * by);
    baby.root.updateMatrixWorld(true);
    clearance = gaps(body, read, posed(plan.near))[0].gap;
  }
  return { chest, position, quaternion, clearance };
}

// The baby and both arms at time t. Call it after whatever poses the adult and
// before `createHelperDriver`. `clearance` is the least room between the
// clothes of both in metres.
export function evaluateBabyHold(adult, baby, plan, t = 0, options = {}) {
  checkTime(t);
  expectNames(options, ['breath'], 'the options of evaluateBabyHold');
  if (!plan?.hands || !plan.place) throw new TypeError('Expected a plan from planBabyHold');
  const { chest, position, quaternion, clearance } = carryBaby(adult, baby, plan, t, options.breath ?? true);
  const hands = reachRound(adult, { position, quaternion }, chest, plan.hands);
  adult.root.updateMatrixWorld(true);
  return { baby: { position: position.clone(), quaternion: quaternion.clone() }, hands, clearance };
}
