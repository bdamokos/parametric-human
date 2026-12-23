// Where the hands of a seated figure lie while nobody needs them: on its
// thighs, palms and fingers down on whatever it wears.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { DOWN, X, Y, Z, turn, worldPoint, worldRotation } from './math.mjs';
import { hang } from './shared/arm-clearance.mjs';
import { createBodyEnvelope, thickness } from './shared/body-envelope.mjs';
import { aboveThigh, bendTo, gapOverThigh, layOnThigh, reachRest, setWorld } from './shared/hand-rest.mjs';
import { lapPoints } from './shared/seat-contact.mjs';
import { shoulderGirdle } from './shared/shoulder-girdle.mjs';

const { smoothstep, DEG2RAD } = MathUtils;
const digit = /^(thumb|index|middle|ring|pinky)_/, still = new Quaternion();
const frameOf = link => worldRotation(link.b).multiply(link.q.clone().invert());

export function createLapRest({ skeleton, bones }) {
  const girdle = shoulderGirdle(skeleton), bind = {};
  skeleton.bones.forEach((b, i) => {
    const p = new Vector3(), q = new Quaternion();
    skeleton.boneInverses[i].clone().invert().decompose(p, q, new Vector3());
    bind[b.name] = { p, q };
  });
  const between = (a, b) => bind[b].p.clone().sub(bind[a].p);
  // A joint with the rotation it has while the limb hangs straight down.
  const link = (name, next) => ({ b: bones[name], q: new Quaternion().setFromUnitVectors(between(name, next).normalize(), DOWN).multiply(bind[name].q) });
  const chest = { b: bones.spine_03, q: bind.spine_03.q };
  const spine = ['spine_01', 'spine_02', 'spine_03'].map(name => ({ b: bones[name], upright: bones[name].quaternion.clone() }));
  const limbs = {};
  for (const [s, side, dir] of [['l', 'left', 1], ['r', 'right', -1]]) {
    const digits = [], [upper, lower, wrist, middle, index, pinky, thigh, calf, foot] =
      ['upperarm_', 'lowerarm_', 'hand_', 'middle_01_', 'index_01_', 'pinky_01_', 'thigh_', 'calf_', 'foot_'].map(name => name + s);
    // Without these there is no telling which way the palm faces.
    if (!bind[index] || !bind[pinky]) continue;
    bones[wrist].traverse(b => { if (digit.test(b.name)) digits.push(b); });
    const arm = { arm: link(upper, lower), forearm: link(lower, wrist), hand: link(wrist, middle) };
    const across = between(pinky, index).normalize().applyQuaternion(bind[wrist].q.clone().invert()).applyQuaternion(arm.hand.q);
    arm.hand.normal = DOWN.clone().cross(across).normalize().multiplyScalar(dir);
    limbs[side] = { side, dir, arm, digits, joints: [bones['clavicle_' + s], bones['scapula_' + s], bones[upper], bones[lower], bones[wrist], ...digits],
      thigh: bones[thigh], calf: bones[calf], a: bones[lower].position.length(), b: bones[wrist].position.length(),
      length: bones[calf].position.length() + bones[foot].position.length(), lies: null };
  }

  function chain({ side, dir, arm, thigh, calf, a, b, length }) {
    const scale = new Vector3().setFromMatrixScale(bones.pelvis.matrixWorld).x, turned = frameOf(chest);
    const facing = new Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(turned), Y).multiply(turned);
    const free = facing.clone().multiply(turn(Z, dir * hang.abduct)).multiply(turn(X, hang.back)).multiply(turn(Y, -dir * hang.roll));
    return { skeleton, side, arm, dir, chest: turned, free, forearm: free.clone().multiply(turn(X, -hang.flex)).multiply(turn(Y, dir * hang.supinate)),
      across: X.clone().applyQuaternion(facing).multiplyScalar(dir), hip: worldPoint(thigh), knee: worldPoint(calf),
      a: scale * a, b: scale * b, length: scale * length };
  }
  const carry = (side, link, frame) => {
    girdle.pose(side, girdle.read(side, frame.clone().multiply(link.q)), girdle.controls[side[0]]);
    girdle.drive(side);
  };

  // How far a hand on the lap would press its arm into the trunk, belly and
  // clothes included, with the elbow this far out.
  let body = null;
  const p = new Vector3(), n = new Vector3();
  function press(c, outline, target, spread) {
    const { elbow, wrist } = bendTo({ ...c, spread }, target), { upper, lower } = body.radii[c.side[0]];
    let depth = -Infinity;
    for (const [from, to, radii, t] of [[c.shoulder, elbow, upper, .7], [elbow, wrist, lower, 0], [elbow, wrist, lower, .3], [elbow, wrist, lower, .6], [elbow, wrist, lower, .9]]) {
      depth = Math.max(depth, outline.scale * thickness(radii, t) - body.distance(outline, p.lerpVectors(from, to, t), n));
    }
    return depth - .002;
  }
  // How far to go from low to high until nothing presses, or as little as it
  // can. Every step counts by what still presses there, so the answer never
  // jumps while the body moves.
  const steps = 12, soft = .003;
  function least(low, high, depth) {
    const pressing = Float64Array.from({ length: steps + 1 }, (_, i) => i ? Infinity : depth(low));
    if (pressing[0] <= 0) return low;
    for (let i = 1; i <= steps; i++) pressing[i] = Math.min(pressing[i - 1], depth(low + (high - low) * i / steps));
    const rest = Math.max(0, pressing[steps]), left = pressing.map(x => Math.max(0, x - rest));
    let share = 0;
    for (let i = 0; i < steps; i++) share += ramped(left[i], left[i + 1]);
    return low + (high - low) * share / steps;
  }
  // The mean of min(1, x / soft) on the way from a down to b.
  function ramped(a, b) {
    const area = x => x < soft ? x * x / (2 * soft) : x - soft / 2;
    return a - b < 1e-9 ? Math.min(1, a / soft) : (area(a) - area(b)) / (a - b);
  }
  const outline = () => (body ??= createBodyEnvelope(skeleton)).read([], 1, { legs: false });

  // Collarbone and blade follow the arm, so the arm takes a second look.
  function reach(c, { target, palm }) {
    let frame = c.free;
    const around = outline();
    for (let pass = 0; pass < 2; pass++) {
      carry(c.side, c.arm.arm, frame);
      c.shoulder = worldPoint(c.arm.arm.b);
      c.spread = least(.55, 4, spread => press(c, around, target, spread));
      reachRest(c, target, palm);
      frame = frameOf(c.arm.arm);
    }
  }

  // How the hand lies, in the space of the thigh. The trunk is upright while
  // the hand comes down, so a breath or a nod never moves it.
  function lay(limb) {
    const before = spine.map(({ b }) => b.quaternion.clone());
    spine.forEach(({ b, upright }) => b.quaternion.copy(upright));
    spine[0].b.updateWorldMatrix(true, true);
    const points = lapPoints(skeleton, limb.thigh);
    if (!limb.lies || points.length !== limb.lies.points.length || points.some((x, i) => Math.abs(x - limb.lies.points[i]) > 1e-6)) {
      const c = chain(limb), around = outline();
      // Further along the thigh where a belly or a stiff front is in the way.
      c.along = least(.58, .72, along => {
        const { target } = aboveThigh(c, { ...c, along });
        reach(c, { target, palm: still });
        return press(c, around, target, c.spread);
      });
      reach(c, aboveThigh(c, c));
      const { target, palm } = layOnThigh(c, c);
      limb.lies = { points, along: c.along, target: limb.thigh.worldToLocal(target), palm: worldRotation(limb.thigh).invert().multiply(palm), digits: limb.digits.map(b => b.quaternion.clone()) };
    }
    spine.forEach(({ b }, i) => b.quaternion.copy(before[i]));
    spine[0].b.updateWorldMatrix(true, true);
    return limb.lies;
  }

  // A trunk that leans or twists drags the clothes over the lap. Raise the
  // hand by what comes up under it.
  function clear(c, limb, spot) {
    const { points, target, along } = limb.lies, now = lapPoints(skeleton, limb.thigh), scale = c.a / limb.a;
    let moved = 0;
    for (let i = 0; i < now.length; i += 3) {
      if (Math.hypot(points[i] - target.x, points[i + 1] - target.y, points[i + 2] - target.z) * scale > .28 * c.length) continue;
      moved = Math.max(moved, scale * Math.hypot(now[i] - points[i], now[i + 1] - points[i + 1], now[i + 2] - points[i + 2]));
    }
    const share = smoothstep(moved, .001, .003);
    if (!share) return;
    const { gap, normal } = gapOverThigh(c, { ...c, along });
    if (!(gap < 0)) return;
    spot.target.addScaledVector(normal, -share * gap);
    reach(c, spot);
  }

  // Lift the hand by turns of the joints on top of its rest. What would press
  // it into the lap fades out.
  function lift({ side, arm, chest }, { shoulder, elbow, wrist }, normal, scale) {
    const at = [arm.arm, arm.forearm, arm.hand].map(({ b }) => worldPoint(b)), frames = [arm.arm, arm.forearm, arm.hand].map(frameOf);
    const upper = at[1].clone().sub(at[0]), lower = at[2].clone().sub(at[1]), hinge = upper.clone().cross(lower).normalize();
    const turned = share => {
      const swing = chest.clone().multiply(still.clone().slerp(shoulder, share)).multiply(chest.clone().invert());
      return { swing, bend: turn(hinge.clone().applyQuaternion(swing), share * elbow * DEG2RAD).multiply(swing), twist: still.clone().slerp(wrist, share) };
    };
    const { swing, bend } = turned(1), rise = upper.applyQuaternion(swing).add(lower.applyQuaternion(bend)).add(at[0]).sub(at[2]).dot(normal);
    const share = smoothstep(rise, 0, .02 * scale);
    if (!share) return;
    const now = turned(share), forearm = now.bend.clone().multiply(frames[1]);
    carry(side, arm.arm, now.swing.multiply(frames[0]));
    setWorld(arm.forearm, forearm);
    arm.forearm.b.updateWorldMatrix(false, false);
    setWorld(arm.hand, forearm.clone().multiply(now.twist).multiply(frames[1].invert()).multiply(frames[2]));
    arm.hand.b.updateWorldMatrix(false, true);
  }

  // Take the arms from where they hang to the lap. `sides` holds the `turns`
  // on top for each arm that is free. With `worn`, the clothes have settled
  // and the hands come down on them. Before that they only come near.
  function rest(sides, worn) {
    for (const [side, turns] of Object.entries(sides)) {
      const limb = limbs[side];
      if (!limb) continue;
      const first = chain(limb), slope = first.knee.clone().sub(first.hip).normalize().y;
      // On a high perch the thighs slope too much to hold a hand.
      const share = smoothstep(slope, -.85, -.55);
      if (!share) continue;
      const hung = limb.joints.map(b => b.quaternion.clone());
      const lies = worn ? lay(limb) : null, c = chain(limb);
      const spot = lies ? { target: limb.thigh.localToWorld(lies.target.clone()), palm: worldRotation(limb.thigh).multiply(lies.palm) } : aboveThigh(c, c);
      reach(c, spot);
      if (lies) {
        lies.digits.forEach((q, i) => limb.digits[i].quaternion.copy(q));
        limb.joints[4].updateWorldMatrix(false, true);
        clear(c, limb, spot);
      }
      if (turns) lift(c, turns, Y.clone().projectOnPlane(c.knee.clone().sub(c.hip)).normalize(), c.length);
      if (share < 1) limb.joints.forEach((b, i) => b.quaternion.slerpQuaternions(hung[i], b.quaternion.clone(), share));
      limb.joints[0].updateWorldMatrix(false, true);
    }
  }
  return { rest };
}
