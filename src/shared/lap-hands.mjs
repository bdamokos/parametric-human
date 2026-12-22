// Hands that rest on the lap or a rail, over the clothes as they lie. A seated
// figure and a chair transfer share them.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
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

// Keep the greatest need of two points, or of one with less weight.
function note(need, alone, value) {
  need[0] = Math.max(need[0], Math.min(value, need[1]), alone * value);
  need[1] = Math.max(need[1], value);
}

// Turn the elbow out about the line from shoulder to wrist until the forearm
// and its sleeve clear the trunk and the lap. What lies too near the wrist for
// that raises it instead, as does the hand itself where it is on its way.
const widest = 1.35;
export function clearArm(skeleton, chain, clothes, side, away, place, moving, share, most = Infinity) {
  let position = place(0);
  if (!share) return position;
  const outline = armOutline(skeleton, side[0]), line = new Vector3(), q = new Vector3(), { across, shoulder, dir } = chain;
  const ways = [[1, 0, 0], [.7, .7, 0], [0, 1, 0], [.7, 0, .7], [.7, 0, -.7], [0, .8, .6], [0, .2, 1], [-.5, .85, 0]].map(([x, y, z]) =>
    across.clone().multiplyScalar(x).addScaledVector(Y, y).addScaledVector(chain.forward, z).normalize());
  ways.push(away);
  const inside = clothes.inside(ways, away);
  let raise = 0, searched = 0;
  for (let pass = 0; pass < 14; pass++) {
    const marks = outline.marks();
    if (!marks.length) break;
    line.subVectors(position, shoulder).normalize();
    // A single point can catch on the edge of a fold. It counts from 4 mm on,
    // two of them count in full.
    const turns = [0, 0], lifts = [0, 0], spent = smooth((raise / most - .6) / .4);
    for (const { p, hand } of marks) {
      if (hand && !moving) continue;
      const depth = inside(p);
      if (depth <= 0) continue;
      // How far a turn takes this point the way it has to go.
      const lever = hand ? 0 : dir * inside.way.dot(q.subVectors(p, shoulder).cross(line).negate());
      // Once the wrist is as high as it goes, the elbow does what it can.
      const near = (1 - smooth((lever - .05) / .05)) * (moving ? 1 : 1 - spent * smooth((lever - .01) / .02));
      const alone = Math.max(0, 1 - .004 / depth);
      if (near) note(lifts, alone, near * Math.min(inside.along(p), depth / Math.max(.35, inside.way.dot(away))));
      if (near < 1) note(turns, alone, (1 - near) * depth / Math.max(.08, lever));
    }
    const turn = turns[0], lift = lifts[0];
    if (turn < .002 && (lift < .0002 || raise === most)) {
      if (searched++ > 1 || !outline.search(inside, .002)) break;
      continue;
    }
    chain.swing = Math.min(widest, chain.swing + share * turn);
    raise = Math.min(most, raise + share * lift);
    position = place(raise);
  }
  return position;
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
  const limits = digits.map((_, i) => [-.18 - tip, i ? 1.05 : 1.26]);
  const top = limits.map(([, high]) => high), rests = digits.map(() => Infinity), tips = digits.map(() => 0);
  const keys = digits.map(d => [1, 2, 3].map(j => d + '_0' + j + '_' + side[0]));
  const dir = sign(side), sunk = digits.map(() => false);
  let palmGap;
  for (let k = 0; k <= 12; k++) {
    // At the edge of a fold a pad is either clear or deep. End short of it.
    if (k === 12) sunk.forEach((deep, i) => { if (deep) angles[i] = limits[i][0] - DEG; });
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
      sunk[i] = gap < 0;
      if (!Number.isFinite(gap)) continue;
      if (Math.abs(gap) < .00004) {
        // Past the round of the thigh the last joint curls on to it.
        if (outer[1] > .0003 && outer[1] < .02 && tips[i] < .5) {
          tips[i] = Math.min(.5, tips[i] + outer[1] / (.03 * length));
          done = false;
        }
        continue;
      }
      limits[i][gap > 0 ? 0 : 1] = angles[i];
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
export function restHand(skeleton, side, chain, clothes, { feet, length: L, along = lapReach, rail }) {
  const { arm, across, dir, forward } = chain, { hip, knee } = feet[side];
  const tangent = rail ? forward : knee.clone().sub(hip).normalize();
  const normal = Y.clone().projectOnPlane(tangent).normalize();
  const target = rail ? rail.clone().addScaledVector(forward, -.055 * L)
    : hip.clone().lerp(knee, along).addScaledVector(across, .003 * L);
  // Keep the intended support on the rail as the rising shoulder
  // moves beyond it. The arm is clamped only in the final reach.
  let position;
  const surface = rail ? p => p.y - rail.y - (position ? position.y - target.y : 0)
    : clothes.thigh(target, normal, L);
  const settle = () => {
    const depth = surface(target);
    target.addScaledVector(normal, .027 * L - (Number.isFinite(depth) ? depth : -.105 * L));
  };
  settle();
  if (!rail) {
    // A belly on the lap sends the hands on towards the knees.
    const inside = clothes.inside([tangent], tangent), p = new Vector3();
    const deep = [0, -.03, -.05].map(inward => inside(p.copy(target).addScaledVector(normal, .03 * L).addScaledVector(tangent, -.06 * L).addScaledVector(across, inward * L)));
    target.addScaledVector(tangent, Math.min(.12 * L, Math.max(...deep)));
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
  }, rail, 1, (rail ? .03 : .04) * L);
  lifted = !target.equals(landed);
  // Its fingers bend back as far as that tips them.
  const tip = rail ? 0 : target.distanceTo(landed) / span;
  const gap = drapeFingers(skeleton, side, surface, rail, correct, L, tip);
  const supported = Math.abs(gap) < (lifted ? .02 : .001) && position.distanceTo(target) < .001;
  const contact = supported ? (rail ? 'armrest' : 'thigh') : null;
  const measured = rail ? gap + position.y - target.y : gap;
  return { position, target, palm, contact, normal, swing: chain.swing, gap: Number.isFinite(measured) ? measured : null };
}

// Free hands of a seated figure rest on the thighs as they do at either end of
// a transfer. Call this with the clothes laid over the pose. Returns the sides
// that found a lap. A steep thigh, or one out of reach, has none.
export function restHands(skeleton, wanted = sides, level = 0) {
  const rig = rigFor(skeleton), L = rig.legLength;
  rig.pelvis.b.updateWorldMatrix(true, true);
  const feet = {};
  for (const side of sides) feet[side] = { hip: at(rig[side].hip.b), knee: at(rig[side].knee.b) };
  const forward = feet.left.hip.clone().sub(feet.right.hip).cross(Y).normalize();
  const body = { feet, forward, facing: rotation(Y, Math.atan2(forward.x, forward.z)) };
  const clothes = clothedBody(skeleton, level);
  return wanted.filter(side => {
    const { hip, knee } = feet[side], { arm, forearm, hand } = rig[side], thigh = knee.clone().sub(hip);
    const length = rig.scale * (forearm.b.position.length() + hand.b.position.length()), shoulder = at(arm.b);
    // The wrist lies on top of the thigh. Nearer the hip than this, the belly
    // is in the way and the arm hangs.
    let along = lapReach + .6 * Math.max(0, thigh.y / thigh.length());
    while (along > .4 && hip.clone().addScaledVector(thigh, along).setY(hip.y + along * thigh.y + .11 * L).distanceTo(shoulder) > .97 * length) along -= .02;
    if (along <= .4 || Math.abs(thigh.normalize().y) > .55 || !hand.normal) return false;
    restHand(skeleton, side, armChain(rig, side, body), clothes, { feet, length: L, along });
    return true;
  });
}
