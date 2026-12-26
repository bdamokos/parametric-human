// The ends of a scarf hang from the knot or the roll at the neck. Each is one
// pendulum that bends along its length. Wind from the front presses it on the
// chest, and never into it.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { airSpring, ripple } from './garment-air.mjs';

// How far each point of an end can go back before it lies on what is worn
// under it, by the foremost points of that in cells of 15 mm.
function slackBehind(figure, mesh, { ids }) {
  const { array } = mesh.geometry.attributes.position, cell = .015, front = new Map(), key = (x, y) => Math.round(x / cell) * 4096 + Math.round(y / cell), box = [Infinity, -Infinity, Infinity, -Infinity];
  for (const id of ids) {
    const x = array[3 * id], y = array[3 * id + 1];
    box[0] = Math.min(box[0], x); box[1] = Math.max(box[1], x); box[2] = Math.min(box[2], y); box[3] = Math.max(box[3], y);
  }
  for (const other of figure.lod[0]) {
    if (other === mesh || !other.isSkinnedMesh || other.material.userData?.hair || other.material.name === mesh.material.name) continue;
    const { array: p } = other.geometry.attributes.position;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i] < box[0] - .03 || p[i] > box[1] + .03 || p[i + 1] < box[2] - .03 || p[i + 1] > box[3] + .03) continue;
      const k = key(p[i], p[i + 1]);
      if (!(front.get(k) >= p[i + 2])) front.set(k, p[i + 2]);
    }
  }
  return Float32Array.from(ids, id => {
    let z = -Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) z = Math.max(z, front.get(key(array[3 * id] + i * cell, array[3 * id + 1] + j * cell)) ?? -Infinity);
    return Number.isFinite(z) ? Math.max(.004, Math.min(.12, array[3 * id + 2] - z - .01)) : .004;
  });
}

// `data` holds one entry for every end: `ids` and, for each, how far down it
// is in metres (`down`) and across from -1 to 1 (`over`), the `length` of the
// end and `out`, the way off the chest in pattern space.
export function scarfMotion(figure, mesh, data, moving) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes, positions = position.array;
  const { bones, inverses } = { bones: mesh.skeleton.bones, inverses: mesh.skeleton.boneInverses };
  const pose = new Matrix4(), part = new Matrix4(), turn = new Matrix3(), load = new Vector3(), gust = new Vector3(), side = new Vector3();
  const ends = data.map(end => {
    const { ids, down, over, length, out } = end, omega = 1.25 * Math.sqrt(9.81 / length);
    let half = 0, square = 0;
    ids.forEach((id, i) => {
      moving[id] = 1;
      half += over[i] * positions[3 * id];
      square += over[i] ** 2;
    });
    // The joints that carry the root of the end give the frame it swings in.
    return { ids, down, over, length, half: half / (square || 1), out: new Vector3(...out), root: ids[down.indexOf(Math.min(...down))], swing: airSpring(omega, .3), target: new Vector3(), slack: null };
  });
  return frame => {
    for (const end of ends) {
      const { ids, down, over, length, half, out, root, swing, target } = end;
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
      if (frame.air) load.addScaledVector(gust.copy(frame.air), 1 - .4 * frame.wet);
      load.applyMatrix3(turn);
      load.y = Math.max(0, load.y);
      // What presses the end on the chest doesn't slide it up.
      const pressed = load.dot(out) < 0;
      if (pressed) load.y = 0;
      const push = load.length(), far = Math.min(.92, push / Math.hypot(push, 9.81));
      target.copy(load).multiplyScalar(far * length / (push || 1));
      const at = swing(frame, target);
      if (frame.hidden) continue;
      if (frame.air) end.slack ??= slackBehind(figure, mesh, end);
      const depth = at.dot(out), wave = frame.air ? Math.min(.035, .0035 * frame.wind) * (1 - .7 * frame.wet) * (pressed ? .25 : 1) : 0;
      side.copy(at).addScaledVector(out, -depth);
      const into = Math.min(0, depth), off = depth - into, bend = Math.min(1, at.length() / length), sway = frame.air ? .5 * bend * Math.sin(.31 * frame.beat + 2 * half * 40) : 0;
      for (let i = 0; i < ids.length; i++) {
        const k = 3 * ids[i], t = Math.min(1.25, down[i] / length), free = t * Math.sqrt(t);
        const flap = wave ? Math.max(0, t * wave * (1 + ripple(frame.beat, down[i], .3 * over[i]))) : 0;
        const away = free * (off + .15 * side.length()) + Math.max(-(end.slack?.[i] ?? .004), free * into) + flap;
        const x = free * side.x + away * out.x, y = free * side.y + away * out.y, z = free * side.z + away * out.z;
        // It keeps its length, so its tip rises as it swings out.
        const flat = Math.min(.96 * down[i], Math.hypot(x, z));
        positions[k] += x;
        positions[k + 1] += y + down[i] - Math.sqrt(down[i] * down[i] - flat * flat);
        positions[k + 2] += z;
        // It keeps its width too: across turns with the end, and it twists a
        // little about its length where it flies.
        const wide = over[i] * half, slope = Math.max(-.95, Math.min(.95, 1.5 * Math.sqrt(t) * side.x / length)), twist = sway * t;
        positions[k] += wide * (Math.sqrt(1 - slope * slope) - 1);
        positions[k + 1] += wide * (slope + twist * (1 - Math.abs(slope)));
        positions[k + 2] += Math.max(0, wide * twist * .5);
      }
    }
  };
}
