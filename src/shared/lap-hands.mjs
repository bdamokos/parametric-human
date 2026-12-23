// Hands that rest on the lap or a rail, over the clothes as they lie. A seated
// figure and a chair transfer share them.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { createHelperDriver } from '../helpers.mjs';
import { DEG } from '../math.mjs';
import { hang } from './arm-clearance.mjs';
import { X, Y, Z, sides, rotation, rigFor, setWorld } from './limb-rig.mjs';
import { armOutline, clothedBody, patchGap } from './seat-contact.mjs';

const { clamp } = MathUtils, smooth = t => MathUtils.smoothstep(t, 0, 1);
const at = b => b.getWorldPosition(new Vector3());
const down = new Vector3(0, -1, 0);
const sign = side => side === 'left' ? 1 : -1;
// Where a hand rests between the hip and the knee.
const lapReach = .62;

function palmFrame(link, direction, normal) {
  const basis = (a, b) => new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(a, b, a.clone().cross(b)));
  return basis(direction, normal).multiply(basis(down, link.normal).invert());
}

// Aim each segment from its free-swing rotation. The forearm shares
// pronation with the hand instead of putting the full twist at the wrist.
export function reach({ arm, shoulder, across, dir, a, b, free, forearm, swing }, target, palm, release) {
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

// How far to go along some stops until what is in the clothes has come out. It
// goes on for as long as more of it can come out, and that counts gradually. So
// the way changes smoothly with the pose, where the first free stop would jump,
// and it ends where going on would only push the arm in elsewhere. A hand that
// has `settled`, from 0 to 1, goes on whatever else stays in.
const counts = depth => MathUtils.smoothstep(depth, .001, .008), parts = 8;
function wayOut(stops, depthAt, gain, settled = 0) {
  const depths = [];
  for (const stop of stops) if (depths.push(depthAt(stop)) && depths.at(-1) <= .001) break;
  const least = depths.map(d => (1 - settled) * d);
  for (let k = least.length - 1; k > 0; k--) least[k - 1] = Math.min(least[k - 1], least[k]);
  let held = counts(depths[0] - least[0]), way = 0;
  for (let k = 1; k < depths.length && held > .001; k++) {
    const step = (stops[k] - stops[k - 1]) / parts;
    for (let n = 1; n <= parts; n++) {
      const depth = depths[k - 1] + (depths[k] - depths[k - 1]) * n / parts;
      const still = Math.min(held, counts(depth - Math.min(depth, least[k])));
      way += .5 * step * (held + still);
      held = still;
    }
  }
  return Math.min(way, gain * Math.max(0, depths[0] - .001));
}

// The joints that share the turn of an upper arm carry its sleeve along.
const drivers = new WeakMap();
function follow(skeleton) {
  if (!drivers.has(skeleton)) drivers.set(skeleton, createHelperDriver({ skeleton,
    bones: Object.fromEntries(skeleton.bones.filter(b => b.name.startsWith('upperarm')).map(b => [b.name, b])) }));
  drivers.get(skeleton)();
}

// Turn the elbow out about the line from shoulder to wrist until the forearm
// and its sleeve clear the trunk and the lap. What lies too near the wrist for
// that raises it instead, as does the hand itself as far as it is on its way.
const bends = [0, .12, .26, .42, .62, .86, 1.12, 1.35], heights = [0, .008, .018, .032, .05, .075, .11];
export function clearArm(skeleton, chain, clothes, side, away, place, moving, share, most = Infinity, settled = 0) {
  if (!share) return place(0);
  const { across, shoulder, dir, forward, swing: start } = chain;
  const { depth, firm } = clothes.depth(across.clone().multiplyScalar(dir), forward);
  place(0);
  follow(skeleton);
  const outline = armOutline(skeleton, side[0]), line = new Vector3(), out = new Vector3(), q = new Vector3();
  // The two deepest points, of those that a turn moves and of those it does
  // not. A single one can catch on the edge of a fold and counts from 4 mm on.
  const pair = found => Math.max(found[1], found[0] - .004);
  const note = (found, value) => {
    if (value > found[0]) { found[1] = found[0]; found[0] = value; } else if (value > found[1]) found[1] = value;
  };
  function look(position) {
    follow(skeleton);
    const turns = [0, 0], lifts = [0, 0], length = line.subVectors(position, shoulder).length();
    line.divideScalar(length);
    out.subVectors(at(chain.arm.forearm.b), shoulder);
    out.addScaledVector(line, -out.dot(line)).normalize();
    for (const { p, hand } of outline()) {
      if (hand && !moving) continue;
      const deep = depth(p, dir);
      if (!deep) continue;
      q.subVectors(p, shoulder);
      const turned = hand ? 0 : MathUtils.smoothstep(q.dot(out), .04, .09);
      if (turned) note(turns, turned * (firm ? firm(p, dir) : deep));
      if (turned < 1) note(lifts, (1 - turned) * deep * (hand ? moving : MathUtils.smoothstep(q.dot(line) / length, .4, .7)));
    }
    return { turn: pair(turns), lift: pair(lifts) };
  }
  const swing = wayOut(bends, bend => {
    chain.swing = Math.min(bends.at(-1), start + bend);
    return look(place(0)).turn;
  }, 40);
  chain.swing = Math.min(bends.at(-1), start + share * swing);
  const stops = heights.filter(h => h < most);
  if (most < Infinity) stops.push(most);
  return place(share * wayOut(stops, height => look(place(height)).lift, 3, settled));
}

const digits = ['thumb', 'index', 'middle', 'ring', 'pinky'];

// Point each phalanx along a direction in the frame of a straight hand: across
// the palm, out of its back and towards the fingers.
const straight = new WeakMap();
export function pointFingers(skeleton, side, directions) {
  const { hand } = rigFor(skeleton)[side];
  if (!straight.has(skeleton)) straight.set(skeleton, {});
  const chains = straight.get(skeleton)[side] ??= digits.map(digit => {
    const joints = [1, 2, 3].map(j => skeleton.getBoneByName(digit + '_0' + j + '_' + side[0]));
    if (!joints.every(Boolean)) return null;
    const bind = b => new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(b)]).invert();
    const turn = b => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(bind(b)));
    const palm = hand.q.clone().multiply(turn(hand.b).invert());
    return joints.map((joint, j) => {
      const q = palm.clone().multiply(turn(joint));
      const axis = (joints[j + 1]?.position.clone() ?? Y.clone()).normalize().applyQuaternion(q);
      return { joint, q: q.premultiply(new Quaternion().setFromUnitVectors(axis, down)) };
    });
  });
  const basis = new Matrix4().makeBasis(down.clone().cross(hand.normal), hand.normal.clone().negate(), down);
  const palm = hand.b.getWorldQuaternion(new Quaternion()).multiply(hand.q.clone().invert());
  chains.forEach((chain, i) => chain?.forEach(({ joint, q }, j) => {
    const target = new Vector3(...directions[3 * i + j]).applyMatrix4(basis).normalize();
    const parent = joint.parent.getWorldQuaternion(new Quaternion()).invert();
    joint.quaternion.copy(parent.multiply(palm).multiply(new Quaternion().setFromUnitVectors(down, target)).multiply(q)).normalize();
    joint.updateWorldMatrix(false, false);
  }));
  hand.b.updateWorldMatrix(false, true);
}

// Finger directions of a loose hand, in the order of the digits.
const loose = [[.85, .54], [.58, .82], [.36, .94]];
export function relaxFingers(skeleton, side) {
  const dir = sign(side);
  pointFingers(skeleton, side, digits.flatMap((_, i) => [18, 45, 59].map((flex, j) => {
    if (!i) return [-dir * loose[j][0], -.57, loose[j][1]];
    const spread = dir * (i - 2) * 3 * DEG;
    return [Math.sin(spread) * Math.cos(flex * DEG), -Math.sin(flex * DEG), Math.cos(spread) * Math.cos(flex * DEG)];
  })));
}

// The palm and distal pads do not lie in a plane. Start with a relaxed
// arch, then close each ray independently until the first skin contact.
// The middle segment acts as a stop on a convex thigh. Where the root of a
// digit lands first, it stays there and the outer two joints close on.
function drapeFingers(skeleton, side, surface, rail, correct, length, tip) {
  const angles = (rail ? [17, 3, 1, 3, 6] : [37, 18, 8, 11, 16]).map(v => v * DEG);
  const lowest = -.18 - tip, limits = digits.map((_, i) => [lowest, i ? 1.05 : 1.26]);
  const top = limits.map(([, high]) => high), rests = digits.map(() => Infinity), tips = digits.map(() => 0);
  const keys = digits.map(d => [1, 2, 3].map(j => d + '_0' + j + '_' + side[0]));
  const dir = sign(side), gaps = digits.map(() => [0, 0]), open = digits.map(() => false);
  let palmGap;
  for (let k = 0; k <= 12; k++) {
    // At the edge of a fold a pad is either clear or deep. End short of it by
    // as much as it would drop there.
    if (k === 12) open.forEach((still, i) => { if (still) angles[i] = Math.max(lowest, limits[i][0] - (gaps[i][0] - gaps[i][1]) / (.095 * length)); });
    const directions = angles.flatMap((angle, i) => [0, 1, 2].map(j => {
      const flex = (j ? angle : Math.min(angle, rests[i])) + (i ? [0, 9, 14][j] : [-4, 6, 14][j]) * DEG + (j === 2 ? tips[i] : 0);
      const spread = dir * (i ? (i - 2) * .045 : -[.65, .35, .2][j]);
      return [Math.sin(spread) * Math.cos(flex), -Math.sin(flex), Math.cos(spread) * Math.cos(flex)];
    }));
    pointFingers(skeleton, side, directions);
    // Closing a finger also moves the skin around its knuckle. Re-seat
    // the palm before narrowing the final angular bounds.
    palmGap = correct();
    if (k === 12) break;
    let done = true;
    for (let i = 0; i < digits.length; i++) {
      const [root, ...outer] = keys[i].map(key => patchGap(skeleton, key, surface));
      let gap = Math.min(...outer), turn = gap / (.095 * length);
      if (rests[i] === Infinity) {
        if (root < .001 && gap > .0003) {
          rests[i] = angles[i] + Math.min(0, root) / (.05 * length);
          limits[i][1] = top[i];
        } else if (root < gap) {
          // A root close above the lap hardly sinks as its digit closes.
          turn = root > 0 ? Math.min(turn, root / (.02 * length)) : root / (.095 * length);
          gap = root;
        }
      }
      open[i] = Number.isFinite(gap) && Math.abs(gap) >= .00004;
      if (!Number.isFinite(gap)) continue;
      if (Math.abs(gap) < .00004) {
        // Past the round of the thigh the last joint curls on to it.
        if (outer[1] > .0003 && outer[1] < .02 && tips[i] < .5) {
          tips[i] = Math.min(.5, tips[i] + outer[1] / (.03 * length));
          done = false;
        }
        continue;
      }
      const end = gap > 0 ? 0 : 1;
      limits[i][end] = angles[i];
      gaps[i][end] = gap;
      const [lo, hi] = limits[i];
      // The gap divided by finger length estimates a small correction
      // in radians. Fall back to bisection when it would overshoot.
      const estimate = angles[i] + turn;
      angles[i] = lo < estimate && estimate < hi ? estimate : (lo + hi) / 2;
      done = false;
    }
    if (done) break;
  }
  return palmGap;
}

// An arm on its way down from the shoulder, with its hanging frames. It can
// swing back for balance.
export function armChain(rig, side, { forward, facing }, sweep = 0, excursion = 0) {
  const arm = rig[side], dir = sign(side), shoulder = at(arm.arm.b);
  const a = rig.scale * arm.forearm.b.position.length(), b = rig.scale * arm.hand.b.position.length();
  const across = X.clone().applyQuaternion(facing).multiplyScalar(dir);
  const free = facing.clone().multiply(rotation(Z, dir * (hang.abduct + .1 * sweep)))
    .multiply(rotation(X, hang.back - excursion * sweep)).multiply(rotation(Y, -dir * hang.roll));
  const forearm = free.clone().multiply(rotation(X, -hang.flex - .21 * sweep)).multiply(rotation(Y, dir * hang.supinate));
  return { arm, shoulder, across, dir, a, b, free, forearm, forward, swing: 0 };
}

// Rest a hand on the thigh, or on a rail at the point given. The clothes
// under it carry the palm and the finger pads.
export function restHand(skeleton, side, chain, clothes, { feet, length: L, along = lapReach, rail, settled = 1 }) {
  const { arm, across, dir, forward } = chain, { hip, knee } = feet[side];
  chain.swing = 0;
  const tangent = rail ? forward : knee.clone().sub(hip).normalize();
  const normal = Y.clone().projectOnPlane(tangent).normalize();
  const target = rail ? rail.clone().addScaledVector(forward, -.055 * L)
    : hip.clone().lerp(knee, along).addScaledVector(across, .003 * L);
  // Keep the intended support on the rail as the rising shoulder
  // moves beyond it. The arm is clamped only in the final reach.
  let position;
  const surface = rail ? p => p.y - rail.y - (position ? position.y - target.y : 0)
    : clothes.thigh(target, normal, L);
  const spot = new Vector3(), around = [[0, 0], [.025, 0], [-.025, 0], [0, .025], [0, -.025]];
  const settle = () => {
    // Take the mean over a palm's breadth. A hem on the lap is a step.
    const depths = around.map(([u, v]) => surface(spot.copy(target).addScaledVector(tangent, u).addScaledVector(across, v))).filter(Number.isFinite);
    const depth = depths.reduce((sum, d) => sum + d, 0) / depths.length;
    target.addScaledVector(normal, .027 * L - (Number.isFinite(depth) ? depth : -.105 * L));
  };
  settle();
  if (!rail) {
    // A belly on the lap sends the hands on towards the knees.
    const high = [.018, .024, .03, .036, .042], inner = [0, -.0125, -.025, -.0375, -.05];
    const ways = clothes.leave(inner.flatMap(inward => high.map(up =>
      target.clone().addScaledVector(normal, up * L).addScaledVector(tangent, -.06 * L).addScaledVector(across, inward * L))), tangent);
    const deep = inner.map((_, i) => high.reduce((sum, _, j) => sum + ways[high.length * i + j], 0) / high.length);
    target.addScaledVector(tangent, Math.min(.12 * L, Math.max(...deep.slice(1).map((d, i) => .5 * (d + deep[i])))));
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
  relaxFingers(skeleton, side);
  correct();
  const landed = target.clone(), flat = palm.clone(), span = at(arm.hand.b).distanceTo(at(arm.knuckle));
  // On a rail the hand moves out along with a wide coat.
  position = clearArm(skeleton, chain, clothes, side, rail ? across : normal, raise => {
    if (!rail) palm.copy(flat).premultiply(rotation(across, dir * raise / span));
    return reach(chain, target.copy(landed).addScaledVector(rail ? across : normal, raise), palm, 0);
  }, rail ? 1 : 0, 1, (rail ? .03 : .04) * L, settled);
  lifted = !target.equals(landed);
  // Its fingers bend back as far as that tips them.
  const tip = rail ? 0 : target.distanceTo(landed) / span;
  const gap = drapeFingers(skeleton, side, surface, rail, correct, L, tip);
  const supported = Math.abs(gap) < (lifted ? .02 : .001) && position.distanceTo(target) < .001;
  const contact = supported ? (rail ? 'armrest' : 'thigh') : null;
  const measured = rail ? gap + position.y - target.y : gap;
  return { position, target, palm, contact, normal, swing: chain.swing, gap: Number.isFinite(measured) ? measured : null };
}

// The way of a hand between its rest and the pose of a hanging arm, for a
// release from 0 to 1: up, round what is in the way and down at the side. Turn
// the palm and drape the fingers ahead of contact, by `turned`.
export function letGo(skeleton, side, chain, clothes, start, { release, turned = release, target, palm, away, lift }) {
  const { arm } = chain, joints = [];
  arm.hand.b.traverse(b => { if (b.isBone && b !== arm.hand.b) joints.push(b); });
  const held = joints.map(b => b.quaternion.clone());
  relaxFingers(skeleton, side);
  joints.forEach((b, i) => b.quaternion.slerp(held[i], 1 - turned));
  target = start.position.clone().lerp(target ?? freeWrist(chain), release).add(lift);
  const hand = start.palm.clone().slerp(freeHand(chain), turned);
  if (palm) hand.premultiply(palm);
  // The rest of the way the free arm clears the clothes by itself.
  chain.swing = start.swing * (1 - release);
  const ease = smooth(release / .25);
  return clearArm(skeleton, chain, clothes, side, away,
    raise => reach(chain, target.clone().addScaledVector(away, ease * raise), hand, release), ease, 1 - smooth((release - .85) / .15));
}
// Leaving the thigh, a hand goes round it to hang at the side.
export const roundThigh = ({ normal }, { across }) => normal.clone().addScaledVector(across, .8).normalize();
export const freeWrist = ({ shoulder, a, b, free, forearm }) =>
  shoulder.clone().addScaledVector(down.clone().applyQuaternion(free), a).addScaledVector(down.clone().applyQuaternion(forearm), b);
export const freeHand = ({ dir, forearm }) => forearm.clone().multiply(rotation(X, hang.wrist)).multiply(rotation(Y, dir * hang.hand));

// Free hands of a seated figure rest on the thighs as they do at either end of
// a transfer. A steep thigh, or one out of reach, is no lap, and on the way
// there the hand lets go. This looks where each hand goes and how far it is on
// the lap, from 0 to 1.
export function findLap(skeleton, wanted = sides) {
  const rig = rigFor(skeleton), L = rig.legLength, feet = {}, share = {}, along = {};
  rig.pelvis.b.updateWorldMatrix(true, true);
  for (const side of sides) feet[side] = { hip: at(rig[side].hip.b), knee: at(rig[side].knee.b) };
  for (const side of sides) {
    share[side] = 0;
    const { hip, knee } = feet[side], { arm, forearm, hand } = rig[side], thigh = knee.clone().sub(hip);
    if (!wanted.includes(side) || !hand.normal) continue;
    const length = rig.scale * (forearm.b.position.length() + hand.b.position.length()), shoulder = at(arm.b), slope = thigh.y / thigh.length();
    // The wrist lies on top of the thigh, as far along as the arm is long. Nearer
    // the hip the belly is in the way and the arm hangs.
    const from = hip.clone().sub(shoulder).setY(hip.y + .11 * L - shoulder.y), a = thigh.lengthSq(), b = from.dot(thigh) / a;
    const place = Math.min(lapReach + .6 * Math.max(0, slope), Math.sqrt(Math.max(0, b * b - (from.lengthSq() - (.97 * length) ** 2) / a)) - b);
    along[side] = place;
    share[side] = smooth((place - .16) / .26) * (1 - smooth((Math.abs(slope) - .5) / .47));
  }
  return { share, along, feet };
}

// Lay the hands on the lap that was found, over the clothes as they lie. An arm
// that is only part of the way comes from how it hangs now. `after` may move a
// hand from where it rests.
export function restHands(skeleton, { share, along, feet }, level = 0, after) {
  const rig = rigFor(skeleton), L = rig.legLength;
  const forward = feet.left.hip.clone().sub(feet.right.hip).cross(Y).normalize();
  const body = { feet, forward, facing: rotation(Y, Math.atan2(forward.x, forward.z)) };
  const clothes = clothedBody(skeleton, level);
  for (const side of sides) if (share[side]) {
    const { arm, forearm, hand } = rig[side], bones = [arm.b, forearm.b], release = 1 - share[side];
    hand.b.traverse(b => { if (b.isBone) bones.push(b); });
    const hanging = bones.map(b => b.quaternion.clone()), chain = armChain(rig, side, body);
    const start = restHand(skeleton, side, chain, clothes, { feet, length: L, along: along[side] });
    if (release) {
      const away = roundThigh(start, chain);
      letGo(skeleton, side, chain, clothes, start, { release, away, lift: away.clone().multiplyScalar(.1 * L * Math.sin(Math.PI * release)) });
    }
    after?.(side);
    if (release) {
      const hung = smooth((release - .4) / .6);
      bones.forEach((b, i) => b.quaternion.slerp(hanging[i], hung));
      arm.b.updateWorldMatrix(true, true);
    }
  }
}
