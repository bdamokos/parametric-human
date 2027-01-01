// Skirts and the tails of coats on a chair, as the nets that they are on the floor. They
// fall over the legs from standing on, each on what is worn below it and on the seat.
// Every pose is reached in one way: down on to the seat as people sit down, and from
// there straight to the pose. So the cloth lies the same whatever the figure did before.
import { Quaternion, Vector3 } from 'three';
import { drapes, motionStates } from '../shared/cloth.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { lapReach } from '../shared/lap-hands.mjs';
import { finish, poseInSteps, within } from '../shared/pose-grid.mjs';
import { backOf, bearingOf, solidsIn } from '../shared/solids.mjs';
import { inTurn } from '../shared/spare-time.mjs';
import { laying, makingFloorCloth } from './floor-cloth.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { evaluateSitToStandPose, planSitToStand } from './sit-to-stand.mjs';
import { DEG, clamp, finite, positive } from './vectors.mjs';

// Seconds from the seat to the pose, and in which the cloth comes to rest there. A seat
// is at least so thick, in metres.
const ON = 1, PULL = .8, REST = .6, THIN = .05, ease = u => u * u * (3 - 2 * u);
// A knee or a hand that goes further than this on the way is lifted by up to so many
// degrees, so that a leg gets over the other one and a hand over the lap.
const LIFTS = [['thigh_', 'calf_', .25, 16], ['lowerarm_', 'hand_', .2, 24]];

const limbs = LIFTS.flatMap(([from, to, far, most]) => ['l', 'r'].map(side => ({ from: from + side, to: to + side, far, most: most * DEG })));
const UP = new Vector3(0, 1, 0), at = (bone, to = new Vector3()) => to.setFromMatrixPosition(bone.matrixWorld);

// Where every joint of a figure is, and what lies between two such places.
function jointsOf({ root, skeleton }) {
  root.updateMatrixWorld(true);
  return { joints: [root, ...skeleton.bones].map(({ position, quaternion }) => [position.clone(), quaternion.clone()]), ends: limbs.map(({ to }) => at(skeleton.getBoneByName(to))) };
}
function put({ root, skeleton }, a, b, u) {
  [root, ...skeleton.bones].forEach((bone, i) => { bone.position.lerpVectors(a.joints[i][0], b.joints[i][0], u); bone.quaternion.slerpQuaternions(a.joints[i][1], b.joints[i][1], u); });
  root.updateMatrixWorld(true);
  const way = new Vector3(), turn = new Quaternion(), above = new Quaternion();
  limbs.forEach(({ from, to, far, most }, k) => {
    const lift = most * Math.min(1, a.ends[k].distanceTo(b.ends[k]) / far) * Math.sin(Math.PI * u) ** 2, bone = skeleton.getBoneByName(from);
    if (lift < 1e-6) return;
    at(skeleton.getBoneByName(to), way).sub(at(bone)).cross(UP);
    turn.setFromAxisAngle(way.normalize(), lift);
    bone.parent.getWorldQuaternion(above);
    bone.quaternion.premultiply(above).premultiply(turn).premultiply(above.invert());
    bone.updateWorldMatrix(false, true);
  });
}
const hipsOf = ({ root, skeleton }) => {
  root.updateMatrixWorld(true);
  return ['thigh_l', 'thigh_r'].reduce((sum, name) => sum.add(new Vector3().setFromMatrixPosition(skeleton.getBoneByName(name).matrixWorld)), new Vector3()).multiplyScalar(.5);
};

// The way down to a seated pose, or to the seat alone.
function* sitDown(human, { pose, height, yaw, floorY, pulls }) {
  const { skeleton } = human, worn = drapes.get(skeleton), given = { skeleton, direction: 'sit', seatHeight: height, yaw: yaw * DEG };
  // While the nets fall only the legs count, which takes a third of the time.
  const bare = { ...worn, legs: true, lay: worn.level, sleeves() {} };
  let plan = planSitToStand({ ...given, position: { y: floorY } }), falls = true, to = null, stood = null;
  // While they fall every moment starts from the same stand, which has to be found once.
  function* stand() {
    yield* poseInSteps(human, { surfaceY: floorY });
    stood = jointsOf(human).joints;
  }
  function down(t) {
    if (falls) stood.forEach(([place, turn], i) => { const { position, quaternion } = i ? skeleton.bones[i - 1] : human.root; position.copy(place); quaternion.copy(turn); });
    else human.setPose({ surfaceY: floorY });
    sit(t);
  }
  function sit(t) {
    const over = drapes.get(skeleton);
    if (falls) drapes.set(skeleton, bare);
    try { evaluateSitToStandPose(skeleton, falls ? { ...plan } : plan, t); } finally { drapes.set(skeleton, over); }
    human.root.updateMatrixWorld(true);
  }
  yield* stand();
  yield;
  down(plan.duration);
  yield;
  if (pose) {
    const at = hipsOf(human);
    yield* poseInSteps(human, pose);
    const off = hipsOf(human).sub(at);
    to = jointsOf(human);
    yield;
    yield* stand();
    yield;
    plan = planSitToStand({ ...given, position: { x: off.x, y: floorY, z: off.z } });
    down(plan.duration);
  }
  let from = jointsOf(human);
  yield;
  const sat = plan.duration, there = sat + (to ? ON : 0);
  return { sat, hips: hipsOf(human), duration: there + (pulls ? PULL : 0) + REST,
    arrived: t => ease(clamp((t - there) / PULL, 0, 1)),
    // Hands are on the clothes from now on. `ready` sorts in short steps what they feel
    // for, as it is when somebody sits.
    * fallen(dressed, ready) {
      if (to && ready) { down(sat); yield; yield* ready(); }
      falls = false;
      if (!to) return;
      yield;
      yield* laying(() => within(dressed, function* () {
        yield* poseInSteps(human, { surfaceY: floorY });
        yield;
        yield* evaluateSitToStandPose.inSteps(skeleton, plan, sat);
        human.root.updateMatrixWorld(true);
      }()));
      from = jointsOf(human);
    },
    pose(t) {
      if (t <= sat || !to) down(Math.min(t, sat));
      else if (t < there || falls) put(human, from, to, ease(Math.min(1, (t - sat) / ON)));
      else human.setPose(pose);
    } };
}

function* making(human, options = {}) {
  checkObjectOptions(options, ['pose', 'motion', 'seat', 'solids', 'where', 'floorY']);
  adultsOnly(human, 'Cloth on a chair');
  const { pose, motion, solids = [], where, floorY = 0 } = options, { skeleton } = human;
  // What it sits on may be among the solids. Without a `seat` there is then no other one.
  const things = solidsIn(solids, where), high = bearingOf(things.list), spot = options.seat ?? {}, boxed = !!options.seat || high === undefined;
  checkObjectOptions(spot, ['height', 'wide', 'deep', 'thick', 'ahead', 'x', 'z', 'yaw', 'back']);
  const { height = boxed ? .45 : high - floorY, wide = .46, deep = .44, thick = height, ahead = .06, yaw = pose?.root?.yaw ?? 0, back } = spot;
  for (const [name, value] of Object.entries({ height, wide, deep, thick })) positive(value, 'seat.' + name);
  for (const [name, value] of Object.entries({ ahead, yaw, floorY })) finite(value, name);
  if (pose && motion) throw new TypeError('Expected a pose or a motion, not both');
  if (motion) {
    checkObjectOptions(motion, ['duration', 'sample', 'ends']);
    positive(motion.duration, 'motion.duration');
    if (typeof motion.sample !== 'function') throw new TypeError('Expected motion.sample as a function of seconds');
    if (!['seated', 'standing'].includes(motion.ends ?? 'seated')) throw new RangeError("Expected motion.ends as 'seated' or 'standing'");
  }
  const state = motionStates.get(human), { layers } = state, worn = drapes.get(skeleton), up = motion?.ends === 'standing';
  let way;
  layers.netted = true;
  try {
    if (motion) {
      motion.sample(up ? 0 : motion.duration);
      way = { hips: hipsOf(human), duration: motion.duration, pose: motion.sample, * fallen() {} };
    } else way = yield* sitDown(human, { pose, height, yaw, floorY, pulls: solids.some(({ comes }) => comes) });
    const { x = way.hips.x + ahead * Math.sin(yaw * DEG), z = way.hips.z + ahead * Math.cos(yaw * DEG) } = spot;
    const { duration } = way, box = boxed ? { x, z, wide, deep, top: floorY + height, ...thick < height && { thick: Math.max(thick, THIN) }, yaw: yaw * DEG } : null;
    const all = back ? [...solids, backOf({ x, z, yaw, floorY, height, wide, deep, back })] : solids, { list, parts, rides, at: placed } = solidsIn(all, where, way.arrived);
    const cloth = yield* makingFloorCloth(human, floorY, { seat: box, list, parts, rides, quick: rides >= 0, at: placed && (t => placed(up ? t : duration - t)) });
    yield;
    // Nothing else folds what the nets carry. A short coat or top right over a skirt is
    // laid on the lap as ever, and then on the net.
    const netted = cloth.nets.length > 0 && !cloth.laps;
    // Until a net is laid its cloth stands round the figure as it is cut. Hands on the way
    // to the lap feel for what is below, as thick as the nets are.
    const feels = netted && { ...worn, feel: () => cloth.lap.feel(lapReach) };
    function dressed(run) {
      if (feels) drapes.set(skeleton, feels);
      try { return run(); } finally { drapes.set(skeleton, worn); }
    }
    // The nets go through a movement from standing on. One that ends there comes last. While
    // they fall in a worker the hands come to lie on the clothes, which needs no net.
    yield* cloth.followed(up ? way.pose : t => way.pose(duration - t), duration, !up, 0, function* () {
      layers.netted = netted;
      yield* way.fallen(dressed, netted && cloth.lap.ready);
    });
    let disposed = false;
    function sample(seconds) {
      if (disposed || human.disposed) throw new Error('Cloth on a chair is disposed');
      const t = clamp(finite(seconds, 'seconds'), 0, duration);
      cloth.undo();
      // Until the next pose, which takes the nets off. Without nets the clothes fold as ever.
      layers.netted = netted;
      try {
        const frame = dressed(() => way.pose(t));
        human.root.updateMatrixWorld(true);
        worn.lay();
        worn.sleeves();
        if (cloth.nets.length) cloth.lay(up ? t / duration : 1 - t / duration);
        human.root.updateMatrixWorld(true);
        return { time: t, seated: way.sat === undefined ? undefined : t >= way.sat, ...motion && { frame } };
      } finally { if (state.floor !== cloth) layers.netted = false; }
    }
    return { duration, sat: way.sat, seat: { x, z, wide, deep, height, thick, yaw }, sample, pose: () => sample(up ? 0 : duration),
      dispose() {
        if (disposed) return;
        disposed = true;
        cloth.dispose();
      } };
  } finally { layers.netted = false; }
}

// The same for as long as there is a figure.
function* lasting(human, options) {
  const work = making(human, options);
  try {
    for (;;) {
      if (human?.disposed) throw new Error('This figure was disposed');
      const step = work.next();
      if (step.done) return step.value;
      yield step.value;
    }
  } finally { work.return(); }
}

export { chairSolids } from '../shared/solids.mjs';

// The cloth of a figure that sits, for a seated `pose` or a whole `motion`. It takes some
// seconds.
export const createClothOver = (human, options) => finish(lasting(human, options));

// The same with the cloth in a worker, so that a page keeps drawing.
export const prepareClothOver = (human, { signal, budget, wait, ...options } = {}) => inTurn(lasting(human, options), { signal, budget, wait });
