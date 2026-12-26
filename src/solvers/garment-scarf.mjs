// The ends of a scarf hang from the knot or the roll at the neck. Each is one
// pendulum that bends along its length. Wind from the front presses it on the
// chest, never into it, and sweeps the free part of both ends to one side.
import { MathUtils, Matrix3, Matrix4, Vector3 } from 'three';
import { airSpring, ripple } from './garment-air.mjs';

const { smoothstep } = MathUtils;

// How far forward what is worn under an end reaches, on a smooth grid of 12 mm
// round all the places where the end can swing.
function chestUnder(figure, mesh, { ids, length }) {
  // The knit and the fringe are one thing.
  const worn = mesh.material.name.replace(/_[^_]*$/, '_'), { array } = mesh.geometry.attributes.position, cell = .012, low = [Infinity, Infinity], high = [-Infinity, -Infinity];
  for (const id of ids) for (const e of [0, 1]) {
    low[e] = Math.min(low[e], array[3 * id + e]);
    high[e] = Math.max(high[e], array[3 * id + e]);
  }
  low[0] -= length;
  high[0] += length;
  high[1] += .06;
  low[1] -= .06;
  const wide = Math.ceil((high[0] - low[0]) / cell) + 1, tall = Math.ceil((high[1] - low[1]) / cell) + 1;
  let front = new Float32Array(wide * tall).fill(-1);
  for (const other of figure.lod[0]) {
    if (other === mesh || !other.isSkinnedMesh || other.material.userData?.hair || other.material.name.startsWith(worn)) continue;
    const { index: { array: corners }, attributes: { position: { array: p } } } = other.geometry;
    for (let i = 0; i < corners.length; i += 3) {
      const [a, b, c] = [3 * corners[i], 3 * corners[i + 1], 3 * corners[i + 2]], left = Math.min(p[a], p[b], p[c]), right = Math.max(p[a], p[b], p[c]), under = Math.min(p[a + 1], p[b + 1], p[c + 1]), over = Math.max(p[a + 1], p[b + 1], p[c + 1]);
      if (right < low[0] || left > high[0] || over < low[1] || under > high[1]) continue;
      // Points on the triangle no further apart than the cells.
      const n = Math.min(24, Math.ceil(Math.max(right - left, over - under) / cell) + 1);
      for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) {
        const f = u / n, g = v / n, h = 1 - f - g, x = Math.round((f * p[a] + g * p[b] + h * p[c] - low[0]) / cell), y = Math.round((f * p[a + 1] + g * p[b + 1] + h * p[c + 1] - low[1]) / cell);
        if (x >= 0 && y >= 0 && x < wide && y < tall) front[y * wide + x] = Math.max(front[y * wide + x], f * p[a + 2] + g * p[b + 2] + h * p[c + 2]);
      }
    }
  }
  // The foremost of the neighbours closes the gaps between points, and a mean rounds it.
  for (const blend of [false, false, true, true]) front = front.map((_, i) => {
    let most = -1, sum = 0;
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
      const x = Math.min(wide - 1, Math.max(0, i % wide + u)), y = Math.min(tall - 1, Math.max(0, Math.floor(i / wide) + v)), z = front[y * wide + x];
      most = Math.max(most, z);
      sum += z / 9;
    }
    return blend ? sum : most;
  });
  return (x, y) => {
    const u = Math.min(wide - 1.001, Math.max(0, (x - low[0]) / cell)), v = Math.min(tall - 1.001, Math.max(0, (y - low[1]) / cell)), i = Math.floor(u), j = Math.floor(v), k = j * wide + i;
    return (front[k] * (1 - u + i) + front[k + 1] * (u - i)) * (1 - v + j) + (front[k + wide] * (1 - u + i) + front[k + wide + 1] * (u - i)) * (v - j);
  };
}

// The share of the wind on the chest that goes round it.
const SIDEWAYS = .45;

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
    return { ids, down, over, length, half: half / (square || 1), out: new Vector3(...out), root: ids[down.indexOf(Math.min(...down))], swing: airSpring(omega, .3), target: new Vector3(), chest: null, room: null };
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
      if (pressed) {
        load.y = 0;
        // The air that the chest stops flows off sideways: to where the wind
        // has a slant, or else to the wearer's left.
        side.set(out.z, 0, -out.x).normalize();
        const into = -load.dot(out), slant = load.dot(side) + .25 * into;
        load.addScaledVector(out, SIDEWAYS * into).addScaledVector(side, SIDEWAYS * into * slant / Math.hypot(slant, .15 * into));
      }
      const push = load.length(), far = Math.min(.92, push / Math.hypot(push, 9.81));
      target.copy(load).multiplyScalar(far * length / (push || 1));
      const at = swing(frame, target);
      if (frame.hidden) continue;
      if (frame.air && !end.chest) {
        end.chest = chestUnder(figure, mesh, end);
        // Its face stays in front of its back by the thickness of the knit.
        const backs = new Map(), place = i => Math.round(down[i] / .012) * 64 + Math.round(4 * over[i]);
        ids.forEach((id, i) => backs.set(place(i), Math.min(backs.get(place(i)) ?? Infinity, positions[3 * id + 2])));
        end.room = ids.map((id, i) => Math.min(.012 + positions[3 * id + 2] - backs.get(place(i)), positions[3 * id + 2] - end.chest(positions[3 * id], positions[3 * id + 1])));
      }
      const depth = at.dot(out), wave = frame.air ? Math.min(.035, .0035 * frame.wind) * (1 - .7 * frame.wet) : 0;
      side.copy(at).addScaledVector(out, -depth);
      const into = Math.min(0, depth), off = depth - into, bend = Math.min(1, at.length() / length), sway = frame.air ? .5 * bend * Math.sin(.31 * frame.beat + 25 * length) : 0;
      for (let i = 0; i < ids.length; i++) {
        const k = 3 * ids[i], t = Math.min(1.25, down[i] / length), free = t * Math.sqrt(t);
        const flap = wave ? Math.max(0, t * wave * (pressed ? .2 + .5 * smoothstep(t, .5, .95) : 1) * (1 + ripple(frame.beat, down[i], .3 * over[i]))) : 0;
        const away = free * (off + .15 * side.length()) + Math.max(frame.air ? -.1 : -.004, free * into) + flap;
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
        if (frame.air) positions[k + 2] = Math.max(positions[k + 2], end.chest(positions[k], positions[k + 1]) + end.room[i]);
      }
    }
  };
}
