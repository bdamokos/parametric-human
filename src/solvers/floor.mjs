// A crouch, half kneel or stoop. The prop's origin is on the floor under a
// horizontal carrying handle. Its transform is in world metres throughout.
import { Quaternion, Vector3 } from 'three';
import { drapes } from '../shared/cloth.mjs';
import { isAdult } from '../shared/grown.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { restingHand } from '../shared/hand-contact.mjs';
import { armChain, carryShoulder, nearThigh, restHand } from '../shared/lap-hands.mjs';
import { clothedBody } from '../shared/seat-contact.mjs';
import { floorStance } from './floor-stance.mjs';
import { rigFor, rotation, sides, X, Y } from './locomotion-rig.mjs';
import { sign, smooth, clamp, degree } from './footstep-plan.mjs';
import { handSide, known, finite, positive } from './vectors.mjs';
import { fitHandle, withdrawal } from './object-grasp.mjs';
import { solveHandChain } from './hand-ik.mjs';

const ramp = (t, a, b) => smooth((t - a) / (b - a));
const arm = (human, side, goal) => solveHandChain(human.skeleton, side, goal, { spine: false });

function aimFor(stance, side, body, length, pickup) {
  const { local, facing } = body, k = sign(side);
  const { radius = .012, height = .21, ahead = (stance === 'kneel' ? .54 : .45) * length,
    across: aside = (stance === 'kneel' ? .26 : stance === 'stoop' ? .35 : .46) * length } = pickup;
  known(pickup, ['radius', 'height', 'ahead', 'across'], 'Floor pickup');
  if (![radius, height, ahead, aside].every(Number.isFinite) || radius < .006 || radius > .022 || height < .11
      || height > .44 || ahead < .18 * length || ahead > .85 * length || aside < 0 || aside > .65 * length)
    throw RangeError('Invalid handle dimensions or placement');
  return { radius, height, position: local(k * aside, 0, ahead),
    quaternion: facing.clone().multiply(rotation(Y, k * across * degree)) };
}

const strain = ({ wristFlex, wristDeviation, pronation }) => wristFlex ** 2 + 2 * wristDeviation ** 2 + .25 * pronation ** 2;
// Degrees between the crossbar and the line of the shoulders.
const across = 58;

// The crossbar can roll under the palm without moving the object. Try
// different purchases, and bend no further for it than the arm is short. Less
// than `spare` degrees under the usual bend the hips would be behind the heels.
function purchase(human, side, body, target, pole, spare) {
  const { radius, height, position, quaternion } = target;
  const part = { id: 'handle', type: 'cylinder', horizontal: true, height: .16, radius };
  const grip = fitHandle(human, side, { style: 'wrap', part }, [part]);
  const handle = position.clone().addScaledVector(Y, height);
  let best;
  for (let extra = -spare; extra <= 20; extra += 5) {
    const lean = body.bend + extra * degree;
    body.pose(1, lean, 1);
    for (const angle of [70, 55, 85, 40, 100]) {
      const roll = rotation(X, angle * degree), frame = quaternion.clone().multiply(roll);
      const wrist = grip.wrist.clone().applyQuaternion(frame).add(handle);
      const turn = frame.clone().multiply(grip.turn);
      const solved = arm(human, side, { position: wrist, quaternion: turn, elbowPole: pole });
      if (!solved.reached || solved.clearance < -.001) continue;
      const cost = strain(solved) + .2 * (solved.elbowFlex - .55) ** 2;
      if (!best || cost < best.cost) best = { cost, lean, angle, grip, wrist, elbow: solved.elbow,
        retreat: grip.retreat.clone().applyQuaternion(frame) };
    }
    if (best) return best;
  }
  throw RangeError('Handle outside the reach of this stance. Move it nearer or raise it.');
}

// How the hand that lifted the bag holds it beside the hip. A hand that kept the
// turn it had at the floor bent the wrist to its limit, and the bag hung askew.
function carried(human, rig, side, { pose, facing, local }, grip) {
  const L = rig.legLength, s = sign(side), elbowPole = local(s * .56 * L, 1.19 * L, -.26 * L);
  let best;
  pose(0, 0, 0);
  // On an arm that is almost straight.
  const [shoulder, elbow, hand] = [rig[side].arm.b, rig[side].forearm.b, rig[side].hand.b].map(b => b.getWorldPosition(new Vector3()));
  const position = local(s * .398 * L, 0, .115 * L), length = .97 * (shoulder.distanceTo(elbow) + elbow.distanceTo(hand));
  position.y = shoulder.y - Math.sqrt(length ** 2 - (position.x - shoulder.x) ** 2 - (position.z - shoulder.z) ** 2);
  for (const yaw of [58, 66, 74, 82, 90]) for (const angle of [55, 70, 85, 100, 115, 130]) {
    const quaternion = facing.clone().multiply(rotation(Y, sign(side) * yaw * degree)).multiply(rotation(X, angle * degree)).multiply(grip.turn);
    const solved = arm(human, side, { position, quaternion, elbowPole, elbowFixed: true }), cost = strain(solved) + 9 * solved.quaternion.angleTo(quaternion);
    if (!best || cost < best.cost) best = { cost, yaw, angle, position };
  }
  return best;
}

const fingersOf = hand => {
  const joints = [];
  hand.traverse(b => { if (b.isBone && b !== hand) joints.push(b); });
  return joints;
};

// The free hand of somebody who squats or kneels to pick something up leans on
// the thigh of its own side, which takes a part of the load off the back. Where it
// lies then, in the space of that thigh, or nothing if it does not get there.
function leanOn(human, rig, side, { pose, facing }, lean) {
  const { skeleton } = human, { legLength: L } = rig, { hip: { b: thigh }, arm: { b: upper }, forearm, hand } = rig[side], links = [upper.parent.parent, upper.parent];
  const { feet } = pose(1, lean, 1);
  upper.traverse(b => links.push(b));
  const before = links.map(b => b.quaternion.clone()), restore = () => links.forEach((b, i) => b.quaternion.copy(before[i]));
  drapes.get(skeleton)?.lay();
  const clothes = clothedBody(skeleton, 0), forward = new Vector3(0, 0, 1).applyQuaternion(facing), turn = thigh.getWorldQuaternion(new Quaternion()).invert();
  const at = b => b.getWorldPosition(new Vector3());
  let best;
  // The shoulder is low over the knee by then. An arm that cannot fold so far
  // takes a place further back, and beside a belly the elbow goes in.
  search: for (const along of [.74, .68, .62, .56, .5]) for (const out of [.15, -.15, -.4]) {
    restore();
    const chain = armChain(skeleton, side, { facing, forward });
    carryShoulder(chain, nearThigh(chain, feet[side], L, along));
    const { contact, normal } = restHand(skeleton, side, chain, clothes, { feet, length: L, along, out });
    if (!contact) continue;
    const quaternion = hand.b.getWorldQuaternion(new Quaternion()), elbowPole = at(forearm.b), position = at(hand.b).addScaledVector(normal, .005);
    const spot = { thigh, wrist: thigh.worldToLocal(position.clone()), elbow: thigh.worldToLocal(elbowPole.clone()), turn: turn.clone().multiply(quaternion), fingers: fingersOf(hand.b).map(b => b.quaternion.clone()) };
    restore();
    const solved = arm(human, side, { position, quaternion, elbowPole, elbowFixed: true });
    const short = solved.position.distanceTo(position), cost = short + .3 * solved.quaternion.angleTo(quaternion);
    if (!best || cost < best.cost) best = { cost, spot };
    if (cost < .008) break search;
    if (short > .008) continue search;
  }
  restore();
  return best?.spot;
}

export function createFloorMotion(human, options = {}) {
  known(options, ['stance', 'side', 'heels', 'position', 'yaw', 'pickup', 'duration'], 'Floor motion');
  const { stance = 'crouch', side = 'right', heels = 'flat', position = {}, yaw = 0,
    pickup = false, duration = pickup ? 3.6 : 2.8 } = options;
  if (!isAdult(human) || human.disposed) throw TypeError('Floor motion requires an assembled adult');
  handSide(side);
  finite(yaw, 'yaw');
  positive(duration, 'duration');
  if (!['crouch', 'kneel', 'stoop'].includes(stance) || !['flat', 'raised'].includes(heels) || stance !== 'crouch' && heels === 'raised')
    throw RangeError('Expected crouch, kneel or stoop. Heel lift is optional in a crouch.');
  if (typeof pickup !== 'boolean' && !(pickup && typeof pickup === 'object' && !Array.isArray(pickup)))
    throw TypeError('Expected pickup to be a boolean or handle placement');
  known(position, ['x', 'y', 'z'], 'Floor position');
  const { x = 0, y = 0, z = 0 } = position;
  const origin = new Vector3(finite(x, 'x'), finite(y, 'y'), finite(z, 'z'));
  const { skeleton } = human, contact = pickup ? .56 * duration : null;
  human.setPose({ surfaceY: y });
  const rig = rigFor(skeleton), L = rig.legLength;
  const body = floorStance(human, rig, { stance, side, heels, yaw, origin, pickup });
  const { local, facing, open: apart } = body, k = sign(side);
  const target = pickup && aimFor(stance, side, body, L, pickup === true ? {} : pickup);
  const hold = target && purchase(human, side, body, target, local(k * .57 * L, .62 * L, .10 * L), stance === 'crouch' ? 10 : 20);
  const bend = hold ? hold.lean : body.bend;
  const last = hold && carried(human, rig, side, body, hold.grip);
  const support = hold && stance !== 'stoop' && leanOn(human, rig, side === 'left' ? 'right' : 'left', body, bend);
  const hands = {};
  for (const name of sides) {
    const model = handModel(skeleton, name[0]);
    hands[name] = { model, rest: restingHand(model) };
  }
  let disposed = false;

  function sample(seconds) {
    if (disposed || human.disposed) throw Error('Floor motion is disposed');
    const t = clamp(finite(seconds, 'seconds') / duration);
    const down = ramp(t, .025, .435), up = ramp(t, .575, .98), depth = down - up;
    const attention = pickup ? ramp(t, 0, .34) - ramp(t, .6, .99) : 0;
    const frame = body.pose(depth, bend * (ramp(t, 0, .41) - ramp(t, .60, 1)), attention);
    const held = !!pickup && seconds >= contact;
    const object = target ? { position: target.position.clone(), quaternion: target.quaternion.clone() } : null;
    const arms = {};
    for (const name of sides) {
      const { model, rest } = hands[name], s = sign(name);
      const atSide = local(s * .362 * L, 1.064 * L, .07 * L);
      // The free arm balances the hip moving back. Bring it round the outside
      // of the bent knee, keeping the elbow soft as the wrist passes the thigh.
      const forward = stance === 'kneel' ? .61 : .535;
      const balance = local(s * .444 * L, .675 * L, forward * L);
      // Bent over, it hangs beside the knee.
      if (stance === 'stoop') balance.copy(local(s * .37 * L, .44 * L, .3 * L));
      // In an upright half-kneel let the trailing arm hang and bring the
      // other hand over the forward knee.
      if (stance === 'kneel' && !hold) balance.copy(name === side
        ? local(s * .36 * L, .60 * L, .12 * L)
        : local(s * .31 * L, .75 * L, .53 * L));
      // Over a thigh that is turned out, the elbow as well.
      const over = stance === 'stoop' ? 0 : (stance === 'kneel' ? .16 : .09) * L * apart;
      balance.addScaledVector(Y, over);
      const position = atSide.lerp(balance, depth);
      const pole = local(s * .56 * L, (1.19 - .46 * depth) * L, (-.26 + .31 * depth) * L).addScaledVector(Y, 1.5 * over * depth);
      if (!hold || name !== side) {
        pole.y -= .14 * L * depth;
        // A loose hand follows the forearm with only a small downward bend.
        const target = { position, elbowPole: pole, elbowFixed: true };
        const free = arm(human, name, target);
        const fingerDir = free.position.clone().sub(free.elbow).normalize().lerp(new Vector3(0, -1, 0), .2);
        arms[name] = arm(human, name, { ...target, fingerDir,
          palmNormal: new Vector3(-s, -.45 * depth, -.22 * (1 - depth)).applyQuaternion(facing) });
        model.apply(rest);
        const on = support ? ramp(t, .08, .36) - ramp(t, .7, .95) : 0;
        if (on) {
          // Round the outside of the thigh, and down on it from above.
          const { thigh, wrist, elbow, turn, fingers } = support, way = Math.sin(Math.PI * on) * L;
          const goal = thigh.localToWorld(wrist.clone()), to = thigh.getWorldQuaternion(new Quaternion()).multiply(turn);
          arms[name] = arm(human, name, { position: free.position.clone().lerp(goal, on).add(new Vector3(.05 * s * way, .05 * way, 0).applyQuaternion(facing)),
            quaternion: arms[name].quaternion.clone().slerp(to, on), elbowPole: arms[name].elbow.clone().lerp(thigh.localToWorld(elbow.clone()), on), elbowFixed: true });
          fingersOf(rig[name].hand.b).forEach((b, i) => b.quaternion.slerp(fingers[i], on));
        }
        continue;
      }
      const { grip, wrist, retreat, elbow, angle } = hold;
      // The hand turns as the arm comes up, and the bag hangs plumb from it.
      const turned = ramp(t, .575, .9), frame = facing.clone().multiply(rotation(Y, s * (across + (last.yaw - across) * turned) * degree));
      object.quaternion.copy(frame);
      frame.multiply(rotation(X, (angle + (last.angle - angle) * turned) * degree));
      const turn = frame.clone().multiply(grip.turn);
      const open = grip.fingers.clock.at(1 - ramp(t, .395, .56));
      const reach = ramp(t, .08, .395);
      const goal = wrist.clone().addScaledVector(retreat, withdrawal(open));
      if (held) {
        // Lift first. Once the load clears the knee, draw it in beside the hip.
        const inward = ramp(t, .71, .98);
        const finish = last.position;
        goal.y += (finish.y - goal.y) * ramp(t, .565, .972);
        goal.x += (finish.x - goal.x) * inward;
        goal.z += (finish.z - goal.z) * inward;
      }
      const solved = arms[name] = arm(human, name, { position: position.lerp(goal, reach), quaternion: turn,
        elbowPole: pole.lerp(elbow, reach * (1 - up)), elbowFixed: true });
      const angles = grip.fingers(open);
      model.apply(angles.map((v, i) => rest[i] + (v - rest[i]) * reach));
      if (held) {
        // Rigid in the palm, including when a wrist limit changes its angle.
        const delta = solved.quaternion.clone().multiply(turn.clone().invert());
        object.position.copy(grip.wrist).applyQuaternion(frame).addScaledVector(Y, target.height).negate().applyQuaternion(delta).add(solved.position);
        object.quaternion.premultiply(delta);
      }
    }
    human.root.updateMatrixWorld(true);
    const worn = drapes.get(skeleton);
    worn?.lay();
    worn?.sleeves();
    if (object) human.updateOptics({ gaze: { target: object.position.clone().addScaledVector(Y, target.height).toArray(),
      headWeight: 0, weight: attention } });
    return { ...frame, time: t * duration, depth, held, object, arms };
  }
  return { sample, duration, contact, dispose() { disposed = true; } };
}
