// The ends of a scarf hang from the knot or the roll at the neck. Each is one
// pendulum that bends along its length, and never swings into the chest.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { airSpring, ripple } from './garment-air.mjs';

// `data` holds one entry for every end: `ids` and, for each, how far down it
// is in metres (`down`) and across from -1 to 1 (`over`), the `length` of the
// end and `out`, the way off the chest in pattern space.
export function scarfMotion(figure, mesh, data, moving) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes, positions = position.array;
  const { bones, inverses } = { bones: mesh.skeleton.bones, inverses: mesh.skeleton.boneInverses };
  const pose = new Matrix4(), part = new Matrix4(), turn = new Matrix3(), load = new Vector3(), gust = new Vector3(), side = new Vector3();
  const ends = data.map(({ ids, down, over, length, out }) => {
    for (const id of ids) moving[id] = 1;
    const omega = 1.25 * Math.sqrt(9.81 / length);
    // The joints that carry the root of the end give the frame it swings in.
    return { ids, down, over, length, out: new Vector3(...out), level: new Vector3(out[0], 0, out[2]).normalize(), root: ids[down.indexOf(Math.min(...down))], swing: airSpring(omega, .3), target: new Vector3(), across: new Vector3() };
  });
  return frame => {
    for (const { ids, down, over, length, out, level, root, swing, target } of ends) {
      pose.elements.fill(0);
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(root, k), j = skinIndex.getComponent(root, k);
        if (!w) continue;
        part.multiplyMatrices(bones[j].matrixWorld, inverses[j]);
        for (let e = 0; e < 16; e++) pose.elements[e] += w * part.elements[e];
      }
      // From pattern space to where the cloth was built.
      turn.setFromMatrix4(pose.premultiply(frame.toPattern)).transpose();
      load.copy(frame.acceleration).negate();
      if (frame.air) load.addScaledVector(gust.copy(frame.air), 1.1 * (1 - .4 * frame.wet));
      load.applyMatrix3(turn);
      load.y = Math.max(0, load.y);
      // The chest holds against what presses the end on it, which then neither
      // slides up nor lifts off.
      const press = -load.dot(level), pressed = press > 0;
      if (pressed) load.addScaledVector(level, press).multiplyScalar(Math.hypot(load.x, load.z) / (press + Math.hypot(load.x, load.z))).setY(0);
      const push = load.length(), far = Math.min(.92, push / Math.hypot(push, 9.81));
      target.copy(load).multiplyScalar(far * length / (push || 1));
      const at = swing(frame, target);
      if (frame.hidden) continue;
      const depth = at.dot(out), wave = frame.air ? Math.min(.03, .003 * frame.wind) * (1 - .7 * frame.wet) * (pressed ? .3 : 1) : 0;
      side.copy(at).addScaledVector(out, -depth);
      const into = depth < 0 ? depth : 0;
      for (let i = 0; i < ids.length; i++) {
        const k = 3 * ids[i], t = Math.min(1.25, down[i] / length), free = t * Math.sqrt(t);
        // Little more than its slack goes back towards the chest.
        const off = free * (depth - into + .15 * side.length()) + Math.max(-.004, free * into) + (frame.air ? Math.max(0, t * wave * (1 + ripple(frame.beat, down[i], .3 * over[i]))) : 0);
        const x = free * side.x + off * out.x, y = free * side.y + off * out.y, z = free * side.z + off * out.z;
        positions[k] += x;
        // It keeps its length, so its tip rises as it swings out.
        const flat = Math.min(.96 * down[i], Math.hypot(x, z));
        positions[k + 1] += y + down[i] - Math.sqrt(down[i] * down[i] - flat * flat);
        positions[k + 2] += z;
      }
    }
  };
}
