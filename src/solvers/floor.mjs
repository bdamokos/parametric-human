// A crouch, half kneel or stoop. The prop's origin is on the floor under a
// horizontal carrying handle. Its transform is in world metres throughout.
import { Vector3 } from 'three';
import { drapes } from '../shared/cloth.mjs';
import { isAdult } from '../shared/grown.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { restingHand } from '../shared/hand-contact.mjs';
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
    across = (stance === 'kneel' ? .26 : stance === 'stoop' ? .35 : .46) * length } = pickup;
  known(pickup, ['radius', 'height', 'ahead', 'across'], 'Floor pickup');
  if (![radius, height, ahead, across].every(Number.isFinite) || radius < .006 || radius > .022 || height < .11
      || height > .44 || ahead < .18 * length || ahead > .85 * length || across < 0 || across > .65 * length)
    throw RangeError('Invalid handle dimensions or placement');
  return { radius, height, position: local(k * across, 0, ahead),
    quaternion: facing.clone().multiply(rotation(Y, k * 58 * degree)) };
}

// The crossbar can roll under the palm without moving the object. Try
// different purchases and a little more hip hinge before rejecting a reach.
function purchase(human, side, body, target, pole) {
  const { radius, height, position, quaternion } = target;
  const part = { id: 'handle', type: 'cylinder', horizontal: true, height: .16, radius };
  const grip = fitHandle(human, side, { style: 'wrap', part }, [part]);
  const handle = position.clone().addScaledVector(Y, height);
  let best;
  for (const extra of [0, 5, 10, 15, 20]) {
    const lean = body.bend + extra * degree;
    body.pose(1, lean, 1);
    for (const angle of [70, 55, 85, 40, 100]) {
      const roll = rotation(X, angle * degree), frame = quaternion.clone().multiply(roll);
      const wrist = grip.wrist.clone().applyQuaternion(frame).add(handle);
      const turn = frame.clone().multiply(grip.turn);
      const solved = arm(human, side, { position: wrist, quaternion: turn, elbowPole: pole });
      if (!solved.reached || solved.clearance < -.001) continue;
      const cost = solved.wristFlex ** 2 + 2 * solved.wristDeviation ** 2 + .25 * solved.pronation ** 2
        + .2 * (solved.elbowFlex - .55) ** 2;
      if (!best || cost < best.cost) best = { cost, lean, grip, wrist, turn, elbow: solved.elbow,
        retreat: grip.retreat.clone().applyQuaternion(frame) };
    }
    if (best) return best;
  }
  throw RangeError('Handle outside the reach of this stance. Move it nearer or raise it.');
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
  const hold = target && purchase(human, side, body, target, local(k * .57 * L, .62 * L, .10 * L));
  const bend = hold ? hold.lean : body.bend;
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
      const forward = stance === 'kneel' ? .61 : stance === 'stoop' ? .54 : .535;
      const balance = local(s * .444 * L, (stance === 'stoop' ? .54 : .675) * L, forward * L);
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
        continue;
      }
      const { grip, wrist, turn, retreat, elbow } = hold;
      const open = grip.fingers.clock.at(1 - ramp(t, .395, .56));
      const reach = ramp(t, .08, .395);
      const goal = wrist.clone().addScaledVector(retreat, withdrawal(open));
      if (held) {
        // Lift first. Once the load clears the knee, draw it in beside the hip.
        const inward = ramp(t, .71, .98);
        const finish = local(s * .398 * L, 1.12 * L, .115 * L);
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
        object.position.sub(wrist).applyQuaternion(delta).add(solved.position);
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
