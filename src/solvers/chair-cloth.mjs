// Trial: skirts and the tails of coats as the nets of the floor, on a chair. A pose is
// always reached the same way: from standing, down on to the seat as people sit down,
// and from there straight to the pose. The cloth falls along with that.
import { Quaternion, Vector3 } from 'three';
import { drapes, motionStates } from '../shared/cloth.mjs';
import { createFloorCloth } from './floor-cloth.mjs';
import { evaluateSitToStandPose, planSitToStand } from './sit-to-stand.mjs';

// Seconds from the seat to the pose, and in which the cloth comes to rest there.
const ON = 1, REST = .6, ease = u => u * u * (3 - 2 * u);

// Where every joint of a figure is, and back again.
export function jointsOf({ root, skeleton: { bones } }) { return [root, ...bones].map(({ position, quaternion }) => [position.clone(), quaternion.clone()]); }
function put({ root, skeleton: { bones } }, a, b, u) {
  [root, ...bones].forEach((bone, i) => { bone.position.lerpVectors(a[i][0], b[i][0], u); bone.quaternion.slerpQuaternions(a[i][1], b[i][1], u); });
  root.updateMatrixWorld(true);
}

// `seat` is { height, wide, deep, ahead }: how far its middle is ahead of the hips of who
// sits there. `pose` is an entry for setPose on that seat, moved so that the hips are where
// sitting down has brought them. Without one the way ends when the figure has sat down.
export function createChairCloth(human, { seat: { height = .45, wide = .46, deep = .44, ahead = .06 } = {}, pose, lift = null, plan: given = {} } = {}) {
  const { skeleton, root } = human, start = performance.now(), hips = () => ['thigh_l', 'thigh_r'].reduce((sum, name) => sum.add(skeleton.getBoneByName(name).getWorldPosition(new Vector3())), new Vector3()).multiplyScalar(.5);
  const { layers } = motionStates.get(human), worn = drapes.get(skeleton);
  layers.netted = true;
  human.setPose({ surfaceY: 0 });
  // While the nets fall only the legs count: nobody feels for the clothes with their hands.
  const plan = planSitToStand({ skeleton, direction: 'sit', seatHeight: height, ...given }), dry = { ...plan }, bare = { ...worn, lay: worn.level, sleeves() {} };
  let falling = true;
  function down(t) {
    if (falling) drapes.set(skeleton, bare);
    try { evaluateSitToStandPose(skeleton, falling ? dry : plan, t); } finally { drapes.set(skeleton, worn); }
  }
  down(plan.duration);
  root.updateMatrixWorld(true);
  const from = jointsOf(human), at = hips();
  let to = null;
  if (pose) {
    human.setPose(pose);
    root.updateMatrixWorld(true);
    const off = hips().sub(at);
    pose = { ...pose, root: { ...pose.root, x: (pose.root?.x ?? 0) - off.x, z: (pose.root?.z ?? 0) - off.z } };
    human.setPose(pose);
    root.updateMatrixWorld(true);
    to = jointsOf(human);
  }
  const box = { x: at.x, z: at.z + ahead, wide, deep, top: height }, cloth = createFloorCloth(human, 0, box), sat = plan.duration, there = sat + (to ? ON : 0), duration = there + REST;
  function move(t) {
    if (t <= sat || !to) {
      human.setPose({ surfaceY: 0 });
      down(Math.min(t, sat));
      root.updateMatrixWorld(true);
    } else {
      const u = Math.min(1, (t - sat) / ON);
      put(human, from, to, ease(u));
      lift?.(human, u);
    }
  }
  cloth.follow(t => move(duration - t), duration, true);
  falling = false;
  function place(t) {
    cloth.undo();
    if (to && t >= there) human.setPose(pose); else move(t);
    root.updateMatrixWorld(true);
  }
  const prepared = performance.now() - start;
  return {
    box, duration, sat, pose, prepared, cloth, plan,
    place,
    sample(t) {
      place(t);
      worn.lay();
      worn.sleeves();
      cloth.lay(1 - t / duration);
      root.updateMatrixWorld(true);
    },
    dispose() { cloth.dispose(); layers.netted = false; },
  };
}
