// A baby in an adult's arms: across the chest in the crook of an elbow, upright
// against a shoulder or astride a hip. The adult keeps any pose or walk, and
// only the arms change. Metres, seconds and degrees.
import { Matrix4, Quaternion } from 'three';
import { createBodyEnvelope, thickness } from '../shared/body-envelope.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { solveHandChain, solveTwoHandTargets } from '../solvers/hand-ik.mjs';
import { astride } from './astride.mjs';
import { V, at, bothSides, checkFigure, checkSeed, checkTime, chestFrame, cloudOf, deg, drift, easeOut, feel, gaps, infantBreath, into, keepPose, letter, limb, looseFists, near as nearTo, nudge, outOf, posed, putDown, snug, surfaceOf, tucked } from './body.mjs';

export const HOLD_STYLES = Object.freeze(['cradle', 'shoulder', 'hip']);
const sides = ['left', 'right'], digits = ['thumb', 'index', 'middle', 'ring', 'pinky'];
// Room between the clothes of both, and between a hand or a sleeve and the baby.
// Hands that carry press closer, and a head sinks into the sleeve that it lies on.
const ROOM = .0055, TOUCH = .004, PRESSED = .0015, SINK = .012;
// How far a finger curls round a baby at most. A hand that holds one stays open.
const OPEN = .62;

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

// Fingers from flat, at 0, to well curled, at 1. They lie side by side, or
// `apart` degrees from each other.
const curled = (c, apart = 0) => Object.fromEntries(digits.map((digit, i) => [digit, digit === 'thumb' ? { abduct: -16 + 22 * c.thumb, flex: -8 + 14 * c.thumb, roll: 6 + 14 * c.thumb, mcp: 2 + 14 * c.thumb, ip: 4 + 22 * c.thumb }
  : { mcp: 58 * c[digit], pip: 4 + 54 * c[digit], dip: 2 + 28 * c[digit], spread: [2, 0, -3, -8][i - 1] + apart * (2 - i) }]));

const EASY = Object.fromEntries(digits.map(digit => [digit, .3]));
// The least curl of a hand at rest on a baby, more towards the little finger.
const RELAXED = { thumb: .10, index: .10, middle: .13, ring: .17, pinky: .22 };

// The skin of one hand of an adult and the way that its arm reaches a target.
function handOf(adult, side, frame, chest, gapOf, arms) {
  const s = letter[side], hand = cloudOf(adult, .008, (kind, own, material) => own === s && material === 'Human_skin' && (kind === 'hand' || digits.includes(kind)));
  const byKind = Object.fromEntries(['hand', ...digits].map(kind => [kind, hand.filter(q => q.kind === kind)])), least = points => posed(points).reduce((most, p) => Math.min(most, gapOf(p)), Infinity);
  const wide = gapOf.wide ?? gapOf, fore = adult.bones['lowerarm_' + s], wrist = adult.bones['hand_' + s];
  // The least room of the arm with its sleeve at `shares` of one of its parts.
  const sleeve = (shares, part = 'lower') => {
    const [a, b] = part === 'lower' ? [at(fore), at(wrist)] : [at(adult.bones['upperarm_' + s]), at(fore)];
    return shares.reduce((most, t) => Math.min(most, wide(a.clone().lerp(b, t)) - thickness(arms[s][part], t) * chest.scale - .006), Infinity);
  };
  const reach = (target, curl) => reachRound(adult, frame, chest, { [side]: { ...target, fingers: curled(curl, target.apart) } })[side];
  const palm = () => byKind.hand.length ? least(byKind.hand) : gapOf(at(wrist)) - .02;
  return { hand, byKind, least, sleeve, reach, palm };
}

// Feels its way with one hand: moves the palm along the way out of the baby
// until it touches, then closes each finger as far as it goes. `gap` is how far
// the palm and the fingers stay off on average, and `flat` the palm alone.
function settleHand({ hand, byKind, least, sleeve, reach, palm }, first, chest, touching) {
  const target = { ...first, position: first.position.clone() }, out = target.palmNormal.clone().negate(), curl = Object.fromEntries(digits.map(digit => [digit, first.relaxed ? RELAXED[digit] : 0]));
  // The open hand comes in until any of it touches.
  let found;
  for (let pass = 0; pass < 8; pass++) {
    found = reach(target, curl);
    const room = Math.min(palm(), hand.length ? least(hand) : Infinity, sleeve([.55, .7, .85, .97])) - touching;
    if (Math.abs(room) < 3e-4) break;
    target.position.addScaledVector(out, -Math.max(-.03, Math.min(.03, room)));
  }
  for (const digit of digits) {
    const points = byKind[digit];
    if (!points.length) continue;
    let [low, high] = [curl[digit], digit === 'thumb' ? .4 : OPEN];
    for (let pass = 0; pass < 6; pass++) {
      curl[digit] = (low + high) / 2;
      reach(target, curl);
      if (least(points) < touching) high = curl[digit]; else low = curl[digit];
    }
    curl[digit] = low;
  }
  found = reach(target, curl);
  const gap = (2 * palm() + digits.reduce((sum, digit) => sum + (byKind[digit].length ? least(byKind[digit]) : 0), 0)) / 7;
  // From now on the elbow stays where it was found.
  return { gap, flat: palm(), least: Math.min(palm(), least(hand)), skin: posed(hand), target: { ...target, fingers: curled(curl, target.apart), pole: target.pole ?? into(chest, found.elbow) } };
}

// Of many ways to put one hand to the baby, the one with room for the forearm,
// the least strain in the wrist and the most of the hand on the baby. Each way
// may have a `strain` of its own and a place in the world for its `elbow`. The
// fingers of a `relaxed` hand never lie quite flat, and may lie `apart`.
// `gapOf(p)` is the distance of a point from what the hand lies on, `other` the
// skin of a hand to keep away from and `room` what stays below the hand.
// Returns { target, skin }.
export function layHand(adult, side, ways, frame, chest, gapOf, arms, other = [], room = TOUCH) {
  const own = handOf(adult, side, frame, chest, gapOf, arms), found = [];
  for (const { strain = 0, elbow, ...target } of ways) {
    const { positionError, orientationError, wristFlex, elbowFlex, elbow: bend } = own.reach(target, EASY);
    const room = Math.min(own.sleeve([.1, .3, .5, .7, .85, .97]), own.sleeve([.6, .8, .97], 'upper')), palm = own.palm();
    // Whatever goes into the baby moves the hand away from it.
    const cost = strain + (elbow ? 30 * bend.distanceTo(elbow) : 0) + 40 * Math.max(0, .003 - room) + 12 * Math.max(0, palm) + 40 * Math.max(0, -palm, -room) + 30 * positionError + 1.2 * orientationError + .5 * Math.abs(wristFlex) + Math.max(0, .5 - elbowFlex);
    found.push({ cost, target });
  }
  let best = null;
  for (const { cost, target } of found.sort((a, b) => a.cost - b.cost).slice(0, 30)) {
    const settled = settleHand(own, target, chest, room), apart = other.reduce((most, p) => settled.skin.reduce((m, q) => Math.min(m, q.distanceTo(p)), most), 1), total = cost + 220 * Math.max(0, .02 - apart) + 80 * Math.abs(settled.gap - room) + 40 * Math.max(0, settled.flat - 2.5 * room) + 90 * Math.max(0, .002 - Math.min(own.sleeve([.1, .25, .4, .55, .7]), own.sleeve([.6, .8, .97], 'upper'))) + 500 * Math.max(0, .8 * room - settled.least);
    if (!best || total < best.total) best = { total, ...settled };
  }
  return best;
}

// A hand along `fingers` with its back towards `out`, bent in at the wrist.
export function bent(fingers, out, angle) {
  const c = Math.cos(angle * deg), s = Math.sin(angle * deg);
  return { fingers: fingers.clone().multiplyScalar(c).addScaledVector(out, -s), back: out.clone().multiplyScalar(c).addScaledVector(fingers, s) };
}

// Ways to cup the bottom from behind and below, with the forearm outside the
// near leg.
export function* seatWays(gapOf, { frame, chest, hip, neck, side, shoulder }) {
  const k = side === 'left' ? 1 : -1, world = (x, y, z) => V(x, y, z).applyQuaternion(chest.quaternion).normalize(), way = d => d.clone().applyQuaternion(frame.quaternion.clone().invert());
  for (const tilt of [20, 35, 50, 65]) for (const turn of [-48, -32, -16, 0]) for (const [wide, ahead] of [[0, 0], [.1, .04], [.2, .14], [.14, .22], [.06, .28]]) for (const mid of [-.16, -.05, .06, .17]) for (const bend of [-15, 5, 25, 45]) {
    const under = world(0, -Math.cos(tilt * deg), Math.sin(tilt * deg)), along = world(-k * Math.cos(turn * deg), .04, Math.sin(turn * deg));
    along.addScaledVector(under, -along.dot(under)).normalize();
    const { fingers, back } = bent(along, under, bend), position = surface(gapOf, hip.clone().lerp(neck, mid), under, .026).addScaledVector(fingers, -.075 * chest.scale);
    yield { position: into(frame, position), palmNormal: way(back.negate()), fingerDir: way(fingers), relaxed: true, strain: .002 * Math.abs(turn + 16) + .005 * Math.abs(tilt - 50), ...wide && { pole: shoulder.clone().add(V(k * wide, -.26, ahead)) } };
  }
}

// The way from the middle of a body to its surface along `n`, plus `room`.
export function surface(gapOf, c, n, room) {
  const p = V();
  let s = .3;
  for (let pass = 0; pass < 40; pass++) {
    const step = gapOf(p.copy(c).addScaledVector(n, s)) - room;
    s -= .9 * step;
    if (Math.abs(step) < 3e-4 || s < 0) break;
  }
  return c.clone().addScaledVector(n, Math.max(0, s));
}

const cradled = (wrapped, k) => {
  const [shoulder, elbow] = limb([.10, -.93, .34], [-.5, .55, .42]);
  // The face is turned to the chest that the baby lies against, and the body
  // curls round it.
  const head = { pitch: -9, yaw: -24 * k, tilt: 0 }, spine = { lean: 2, side: 8 * k };
  return { pelvis: { lean: -8 }, spine, head, ...wrapped ? bothSides({ hip: { raise: 26, abduct: 1 }, knee: { flex: 24 }, ankle: { flex: 12 }, ...tucked })
    : bothSides({ hip: { raise: 46, abduct: 10, twist: 8 }, knee: { flex: 58 }, ankle: { flex: 14 }, shoulder, elbow, wrist: { flex: 12 }, clavicle: { protract: 7 } }) };
};

// Curled up against a shoulder, with a round back. The thighs open `splay`
// degrees each and rise `rise` above the front of the bottom, with the shins
// folded in below it. The face is turned to the neck of the adult, so `pitch`
// lays the cheek down. Each arm is lifted `lift` degrees off the chest.
const curledUp = (wrapped, k, { splay = 52, rise = 34, pitch = 0, near = 0, far = 0 } = {}) => {
  const c = Math.cos(rise * deg), [hip, knee] = limb([c * Math.sin(splay * deg), Math.sin(rise * deg), c * Math.cos(splay * deg)], [-.60, -.58, -.38], true);
  const arm = (out, lift) => { const [shoulder, elbow] = limb([out, -Math.cos(lift * deg), Math.sin(lift * deg)], [-.18, .95, .32]); return { shoulder, elbow, wrist: { flex: 10 }, clavicle: { protract: 6 } }; };
  const [l, r] = k > 0 ? [near, far] : [far, near], legs = { hip, knee, ankle: { flex: 22 } }, one = (s, joints) => Object.fromEntries(Object.entries(joints).map(([name, controls]) => [name + '_' + s, controls]));
  return { pelvis: { lean: wrapped ? -4 : -22 }, spine: { lean: wrapped ? 6 : 26, side: 4 * k }, head: { pitch, yaw: 56 * k, tilt: 0 },
    ...wrapped ? bothSides({ hip: { raise: 14, abduct: 1 }, knee: { flex: 18 }, ankle: { flex: 12 }, ...tucked }) : { ...bothSides(legs), ...one('l', arm(k > 0 ? .42 : .14, l)), ...one('r', arm(k > 0 ? .14 : .42, r)) } };
};

// Fits a baby to the arms and the clothes of an adult once, in the pose that
// the adult stands in. Both figures keep their pose. `side` is the arm that
// carries the head, or the shoulder or hip that has the baby.
export function planBabyHold(adult, baby, options = {}) {
  checkFigure(adult, false);
  checkFigure(baby, true);
  expectNames(options, ['style', 'side', 'seed'], 'the options of planBabyHold');
  const { style = 'cradle', side = 'left', seed = 0 } = options;
  if (!HOLD_STYLES.includes(style)) throw new RangeError('Unknown style ' + style + '. Expected ' + HOLD_STYLES.join(', '));
  if (!sides.includes(side)) throw new RangeError('Unknown side ' + side + '. Expected left, right');
  checkSeed(seed);
  if (style === 'hip' && baby.outfit === 'swaddle') throw new RangeError('Swaddled legs do not go round a hip. Expected a sleepsuit or a snowsuit');
  adult.root.updateMatrixWorld(true);
  const restore = [keepPose(adult), keepPose(baby)];
  try {
    return { cradle, shoulder: upright, hip: astride }[style](adult, baby, { style, side, seed });
  } finally {
    for (const back of restore) back();
  }
}

// The points of a baby that must not go into anybody.
export const clothedPoints = baby => cloudOf(baby, .018, () => true);

// What both holds measure: the adult's body, the joints of the arms in the
// frame of the chest and the points of the baby as it is posed.
export function measure(adult, baby, side, joints, points = clothedPoints(baby), seat = undefined) {
  const body = createBodyEnvelope(adult.skeleton), read = body.read(), chest = chestFrame(adult, seat), k = side === 'left' ? 1 : -1;
  if (!body.measured) throw new TypeError('Expected an adult with a surface to hold the baby against');
  const joint = name => into(chest, at(adult.bones[name])), shoulder = { left: joint('upperarm_l'), right: joint('upperarm_r') };
  const long = ['l', 'r'].map(s => [joint('upperarm_' + s).distanceTo(joint('lowerarm_' + s)), joint('lowerarm_' + s).distanceTo(joint('hand_' + s))])[0];
  const entry = { joints, fingers: looseFists };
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

// How far a point is from a baby as it is posed now, up to 24 mm away. Its
// `wide` feels as far as an arm is thick, but less finely.
export function touch(baby) {
  const own = createBodyEnvelope(baby.skeleton), soft = own.read(), n = V();
  const far = p => own.distance(soft, p, n);
  return Object.assign(feel(baby, far), { wide: feel(baby, far, .013, .08) });
}

// The least room between a cheek and the clothes that it lies on, from pairs of
// a point on each. It is Infinity where there are none.
const from = V(), way = V();
function cheekGap(pairs) {
  const heads = posed(pairs.map(({ own }) => own)), cloths = posed(pairs.map(({ cloth }) => cloth));
  return pairs.reduce((most, { cloth }, i) => {
    way.set(0, 0, 0);
    for (const { bone, w, way: rest } of cloth.links) way.addScaledVector(from.copy(rest).transformDirection(bone.matrixWorld), w);
    return Math.min(most, from.subVectors(heads[i], cloths[i]).dot(way.normalize()));
  }, Infinity);
}

function finishPlan(adult, baby, kit, placed, gapOf, targets, { style, side, seed }) {
  const { body, read, chest, entry, points } = kit, frame = { position: placed.position, quaternion: placed.quaternion };
  const hands = {};
  let skin;
  for (const name of [side, side === 'left' ? 'right' : 'left']) ({ target: hands[name], skin } = layHand(adult, name, targets[name], frame, chest, gapOf, body.radii, skin, PRESSED));
  // Only what lies near the adult can ever touch, so later looks measure that.
  const near = gaps(body, read, placed.list).slice(0, 140).map(({ index }) => points[index]);
  return { style, side, seed, entry, place: { position: into(chest, placed.position), quaternion: chest.quaternion.clone().invert().multiply(placed.quaternion) }, hands, near, cheek: placed.cheek ?? [],
    clearance: Math.min(gaps(body, read, placed.list)[0].gap, cheekGap(placed.cheek ?? [])) };
}

function cradle(adult, baby, options) {
  const kit = measure(adult, baby, options.side, cradled(baby.outfit === 'swaddle', options.side === 'left' ? 1 : -1)), { body, chest, k, shoulder, upper, fore } = kit, { side } = options, other = side === 'left' ? 'right' : 'left', s = letter[side];
  const head = 21 * deg, roll = 34 * deg, belly = V(0, Math.cos(roll), -Math.sin(roll)), radius = t => thickness(body.radii[s].lower, t) * chest.scale;
  const joint = shoulder[side];
  let best = null;
  // Look for the place where the head lies in the crook of an elbow that the
  // upper arm can reach. The head end turns back beside the chest.
  for (const back of [0, .12, .24, .36]) for (const aside of [.14, .20, .26, .31]) for (let drop = .42; drop <= 1.1; drop += .1) {
    const turned = basis(V(k * Math.cos(head), Math.sin(head), -back), belly), place = V(joint.x - k * aside, joint.y - drop * upper, 0), placed = bringIn(kit, turned, place), frame = { position: placed.position, quaternion: placed.quaternion };
    const own = createBodyEnvelope(baby.skeleton), n = V();
    putDown(baby, kit.entry, placed.position, placed.quaternion);
    const soft = own.read(), gapOf = p => own.distance(soft, p, n), y = V(0, 1, 0).applyQuaternion(placed.quaternion);
    const outwards = angle => { const d = V(0, -Math.cos(angle * deg), Math.sin(angle * deg)).applyQuaternion(chest.quaternion); return d.addScaledVector(y, -d.dot(y)).normalize(); };
    const away = outwards(16), below = outwards(4), neck = at(baby.bones.neck_01), hip = at(baby.bones.pelvis);
    // The forearm runs from below the back of the head to the bottom, which
    // lies in the hand. Its wrist lies at the share `seat` from the hip to the neck.
    const armBelow = (gapOf, seat) => {
      const wrist = surface(gapOf, hip.clone().lerp(neck, seat), away, radius(.95) + TOUCH);
      let elbow;
      for (let over = 0, step = .1; step > .004; step /= 2) {
        elbow = surface(gapOf, neck.clone().addScaledVector(y, (over + step) * 1.2 - .02), below, radius(.1) - SINK);
        if (elbow.distanceTo(wrist) < fore) over += step;
      }
      return { wrist, elbow: wrist.clone().addScaledVector(elbow.sub(wrist).normalize(), fore) };
    };
    // The outline will do to look for the place.
    for (const seat of [.08, .2]) {
      const { wrist, elbow } = armBelow(gapOf, seat);
      const e = into(chest, elbow), way = e.clone().sub(joint).divideScalar(upper);
      // The head lies beside the upper arm, not in it.
      const crook = [.55, .7, .85, 1].reduce((most, t) => Math.min(most, gapOf(outOf(chest, joint.clone().lerp(e, t))) - thickness(body.radii[s].upper, t) * chest.scale), Infinity);
      // An upper arm that hangs, a little ahead and away from the ribs, is at ease.
      const error = .5 * back + 6 * Math.abs(e.distanceTo(joint) / upper - 1) + Math.abs(k * way.x - .30) + .7 * Math.abs(way.z - .50) + 3 * Math.max(0, way.y + .6) + 40 * Math.max(0, .02 - crook);
      if (!best || error < best.error) best = { error, placed, frame, armBelow, y, hip, neck, seat };
    }
  }
  const { placed, frame, armBelow, y, hip, neck, seat } = best, home = q => into(frame, q), way = d => d.clone().applyQuaternion(frame.quaternion.clone().invert());
  putDown(baby, kit.entry, placed.position, placed.quaternion);
  const gapOf = touch(baby), { wrist, elbow } = armBelow(gapOf.wide, seat), forearm = wrist.clone().sub(elbow).normalize();
  // The hand of that arm bends in at the wrist to cup the bottom from below.
  const palm = .075 * chest.scale, cups = [], pole = into(chest, elbow);
  for (const up of [-.10, -.065, -.03, .03].map(more => seat + (more - palm) / hip.distanceTo(neck))) for (const turn of [16, 32, 48, 64]) for (const bend of [0, 12, 24, 36]) {
    const out = V(0, -Math.cos(turn * deg), Math.sin(turn * deg)).applyQuaternion(chest.quaternion), along = forearm.clone();
    out.addScaledVector(y, -out.dot(y)).normalize();
    along.addScaledVector(out, -along.dot(out)).normalize();
    const { fingers, back } = bent(along, out, bend);
    cups.push({ position: home(surface(gapOf, hip.clone().lerp(neck, up), out, .028).addScaledVector(fingers, -palm)), palmNormal: way(back.negate()), fingerDir: way(fingers), relaxed: true, pole, elbow, strain: .004 * Math.abs(bend) + .01 * Math.abs(turn - 48) });
  }
  const targets = { [side]: cups };
  // The other forearm crosses below the thighs, palm up, so that the baby lies
  // on both arms.
  const middle = (a, b, t) => at(baby.bones[a + '_l']).lerp(at(baby.bones[a + '_r']), .5).lerp(at(baby.bones[b + '_l']).lerp(at(baby.bones[b + '_r']), .5), t), ways = [];
  for (const down of [.5, .7, .9, 1.1]) for (const tilt of [-25, 0, 25]) for (const turn of [15, 35, 55, 75]) for (const bend of [0, 20, 40]) {
    const under = V(0, -Math.cos(tilt * deg), Math.sin(tilt * deg)).applyQuaternion(chest.quaternion), across = V(k * Math.cos(turn * deg), .12, Math.sin(turn * deg)).applyQuaternion(chest.quaternion);
    under.addScaledVector(y, -under.dot(y)).normalize();
    across.addScaledVector(under, -across.dot(under)).normalize();
    const { fingers, back } = bent(across, under, bend), spot = surface(gapOf, middle('thigh', 'calf', down), under, .024).addScaledVector(fingers, -palm);
    ways.push({ position: home(spot), palmNormal: way(back.negate()), fingerDir: way(fingers), relaxed: true, strain: .002 * Math.abs(tilt) });
  }
  targets[other] = ways;
  return finishPlan(adult, baby, kit, placed, gapOf, targets, options);
}

function upright(adult, baby, options) {
  const { side } = options, other = side === 'left' ? 'right' : 'left', wrapped = baby.outfit === 'swaddle';
  const k = side === 'left' ? 1 : -1, cloud = clothedPoints(baby), kit = measure(adult, baby, side, curledUp(wrapped, k), cloud), { body, read, chest, shoulder, own } = kit, joint = shoulder[side];
  const out = V(0, 0, 1).applyQuaternion(chest.quaternion), of = (...kinds) => cloud.filter(({ kind }) => kinds.includes(kind));
  const hand = s => cloud.filter(q => q.side === s && !['trunk', 'leg', 'head'].includes(q.kind)), part = { bulk: of('trunk', 'leg'), trunk: of('trunk'), head: of('head'), l: hand('l'), r: hand('r') };
  // Every fourth point will do to look for the place.
  const few = part.bulk.filter((_, i) => i % 4 === 0), least = points => gaps(body, read, posed(points))[0].gap;
  // The outline of a body fills the hollow between the neck and the shoulder,
  // where the cheek lies, so the head feels the clothes themselves.
  const soft = surfaceOf(adult, .008, kind => kind !== 'leg').filter(({ p }) => p.distanceTo(outOf(chest, joint)) < .3), skin = nearTo(soft, () => 1, .008, false, .04), rest = () => posed(part.head).reduce((most, p) => Math.min(most, skin(p)), Infinity);
  // The largest angle from `low` to `high` that leaves room.
  const settle = (room, low, high, set) => {
    for (let pass = 0; pass < 7; pass++) {
      const middle = (low + high) / 2;
      set(middle);
      if (room() < ROOM) high = middle; else low = middle;
    }
    set(low);
    return low;
  };
  const wear = (shape, turned, position = V(0, 0, 0)) => { kit.entry.joints = curledUp(wrapped, k, shape); putDown(baby, kit.entry, position, turned); };
  // Brings the baby in with its neck `aside` out to the shoulder and `high` above it.
  const come = (aside, high, points = few) => {
    const { root, bones } = baby, neck = into(chest, at(bones.neck_01)), by = outOf(chest, V(joint.x * aside - neck.x, joint.y + high - neck.y, -neck.z)).sub(chest.position);
    const [s] = snug(body, read, posed(points).map(p => p.add(by)), out, ROOM);
    root.position.add(by.addScaledVector(out, s));
    root.updateMatrixWorld(true);
  };
  // The trunk leans on the chest so far that the knees touch as well.
  let lying = null;
  for (const lean of wrapped ? [12, 16, 20] : [14, 19, 25]) for (const splay of wrapped ? [0] : [48, 56, 64]) for (const rise of wrapped ? [0] : [26, 34]) {
    const shape = { splay, rise }, quaternion = own(basis(V(k * .08, Math.cos(lean * deg), -Math.sin(lean * deg)), V(0, -Math.sin(lean * deg), -Math.cos(lean * deg))));
    wear(shape, quaternion);
    come(.70, .16);
    const cost = 25 * least(part.trunk) + .004 * Math.abs(lean - 20) - .002 * rise;
    if (!lying || cost < lying.cost) lying = { cost, shape, quaternion };
  }
  // The cheek comes down on the shoulder. The neck turns about one axis, so
  // the poses in between follow from the two ends.
  const { shape, quaternion } = lying, neckline = [baby.bones.neck_01, baby.bones.head], [raised, bowed] = [-20, 50].map(pitch => { wear({ ...shape, pitch }, quaternion); return neckline.map(bone => bone.quaternion.clone()); });
  const bow = pitch => { neckline.forEach((bone, i) => bone.quaternion.slerpQuaternions(raised[i], bowed[i], (pitch + 20) / 70)); baby.root.updateMatrixWorld(true); };
  let best = null;
  for (const aside of [.66, .75, .84, .93]) for (const high of [.13, .16, .19]) {
    come(aside, high);
    const pitch = settle(rest, -20, 50, bow), room = rest(), cost = .02 * Math.abs(pitch - 6) + 20 * Math.max(0, room - 2 * ROOM) + 40 * Math.max(0, -room) + 25 * least(part.trunk) + aside;
    if (!best || cost < best.cost) best = { cost, aside, high };
  }
  come(best.aside, best.high, part.bulk);
  const position = at(baby.bones.pelvis), frame = { position, quaternion };
  shape.pitch = settle(rest, -20, 50, bow);
  wear(shape, quaternion, position);
  if (!wrapped) for (const [name, s] of [['near', k > 0 ? 'l' : 'r'], ['far', k > 0 ? 'r' : 'l']]) settle(() => least(part[s]), -40, 60, angle => wear(Object.assign(shape, { [name]: angle }), quaternion, position));
  // Between them the nearest places of head and clothes tell how the cheek lies.
  // Only clothes that face ahead count, as the baby gives way in that direction.
  const lap = soft.filter(({ kind, way }) => kind !== 'head' && way.dot(out) > .3), over = nearTo(lap, () => 1, .008, false, .04);
  const cheek = posed(part.head).map((p, i) => ({ p, own: part.head[i], gap: over(p) })).filter(({ gap }) => gap < .04).sort((a, b) => a.gap - b.gap).slice(0, 24)
    .map(({ p, own }) => ({ p, own, cloth: lap.reduce((a, b) => b.p.distanceToSquared(p) < a.p.distanceToSquared(p) ? b : a) })).filter(({ p, cloth }) => p.clone().sub(cloth.p).dot(cloth.way) > 0).map(({ own, cloth }) => ({ own, cloth }));
  const points = cloud.filter(({ kind }) => kind !== 'head'), placed = { position, quaternion, list: posed(points), cheek };
  const gapOf = touch(baby), home = q => into(frame, q), way = d => d.clone().applyQuaternion(frame.quaternion.clone().invert()), world = (x, y, z) => V(x, y, z).applyQuaternion(chest.quaternion).normalize();
  const neck = at(baby.bones.neck_01), hip = at(baby.bones.pelvis), palm = .075 * chest.scale;
  // The other hand lies spread on the nape and the back of the head, with the
  // forearm across the back and an elbow that hangs.
  const ways = [], back = V(0, 0, -1).applyQuaternion(quaternion);
  for (const up of [.78, .90, 1.02]) for (const [wide, ahead] of [[.04, .12], [.10, .22], [0, .3]]) for (const rise of [.35, .7, 1.1]) for (const aside of [-.25, .05, .35]) for (const bend of [0, 15, 30]) {
    const out = world(-k * aside, 0, 0).multiplyScalar(Math.abs(aside)).add(back).normalize(), along = world(k, rise, 0);
    along.addScaledVector(out, -along.dot(out)).normalize();
    const { fingers, back: top } = bent(along, out, bend);
    ways.push({ position: home(surface(gapOf, hip.clone().lerp(neck, up), out, .024).addScaledVector(fingers, -palm)), palmNormal: way(top.negate()), fingerDir: way(fingers), relaxed: true, apart: 4, pole: shoulder[other].clone().add(V(-k * wide, -.30, ahead)), strain: .3 * Math.abs(up - .90) });
  }
  const targets = { [side]: seatWays(gapOf, { frame, chest, hip, neck, side, shoulder: joint }), [other]: ways };
  return finishPlan(adult, baby, { ...kit, points }, placed, gapOf, targets, options);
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
  const chest = chestFrame(adult, plan.seat), body = createBodyEnvelope(adult.skeleton), read = body.read(), out = V(0, 0, 1).applyQuaternion(chest.quaternion);
  const position = outOf(chest, plan.place.position), quaternion = chest.quaternion.clone().multiply(plan.place.quaternion).normalize();
  putDown(baby, carriedPose(baby, plan, t, breath), position, quaternion);
  const room = () => Math.min(gaps(body, read, posed(plan.near))[0].gap, cheekGap(plan.cheek ?? []));
  let clearance = room();
  for (let pass = 0; pass < 10; pass++) {
    const by = easeOut(.6 * ROOM - clearance);
    if (by < 1e-4) break;
    // The way out is seldom straight ahead, so that takes a little more, and
    // more than once.
    position.addScaledVector(out, 1.15 * by);
    baby.root.position.addScaledVector(out, 1.15 * by);
    baby.root.updateMatrixWorld(true);
    clearance = room();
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
