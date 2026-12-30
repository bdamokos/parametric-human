import { EARTH_GRAVITY } from './gravity.mjs';
import { Matrix3, Matrix4, Vector3 } from 'three';

// Differentiate the attachment relative to the waist in world axes. The
// frame already supplies the waist acceleration. A shoe adds the motion of
// its own foot, including the lever from the ankle out to the knot.
function attachment({ bones, skeleton }, { skinIndex, skinWeight, position }, { start, foot, rest = position.array }) {
  const origin = new Vector3().fromArray(rest, 3 * start);
  const pose = new Matrix4(), part = new Matrix4(), local = new Matrix3();
  const point = new Vector3(), last = new Vector3(), waist = new Vector3();
  const velocity = new Vector3(), previous = new Vector3(), inertia = new Vector3();
  const load = new Vector3();
  let elapsed = 0, stride = 0;
  return ({ gravity, acceleration, air, dt, settle, turn, stride: split }, toRoot) => {
    // At a high collar part of the knot follows the calf, even when
    // the foot flexes. Use the same blend as the rendered attachment.
    pose.elements.fill(0);
    for (let j = 0; j < 4; j++) {
      const i = skinIndex.getComponent(start, j), w = skinWeight.getComponent(start, j);
      if (!w) continue;
      part.multiplyMatrices(skeleton.bones[i].matrixWorld, skeleton.boneInverses[i]);
      for (let k = 0; k < 16; k++) pose.elements[k] += w * part.elements[k];
    }
    point.copy(origin).applyMatrix4(pose).sub(waist.setFromMatrixPosition(bones.spine_01.matrixWorld));
    load.subVectors(gravity, acceleration);
    // Little air reaches a lace, and a cord on the chest hangs free.
    if (air) load.addScaledVector(air, foot ? .12 : 1.1);
    if (settle) {
      elapsed = 0;
      inertia.setScalar(0);
    } else if (dt) {
      velocity.subVectors(point, last).divideScalar(dt);
      if (elapsed) {
        previous.sub(velocity).multiplyScalar(2 / (dt + elapsed)).clampLength(0, 38);
        inertia.lerp(previous, -Math.expm1(-32 * dt));
      }
      previous.copy(velocity);
      elapsed = dt;
      // Drag across the front of the garment reverses with gait and yaw.
      load.x -= .46 * turn + .36 * Math.max(-3, Math.min(3, (split - stride) / dt));
    }
    last.copy(point);
    stride = split;
    local.setFromMatrix4(pose).premultiply(toRoot).transpose();
    return load.add(velocity.copy(inertia).applyMatrix3(toRoot)).applyMatrix3(local);
  };
}

function strand(position, { start, sides, rings, loop, normals, pressed, rest = position.array }) {
  // The sewn bands duplicate their UV seam. Count that point only once.
  const count = normals ? sides : sides - 1, p = new Vector3();
  const centres = Array.from({ length: rings }, (_, i) => {
    const centre = new Vector3();
    for (let j = 0; j < count; j++) centre.add(p.fromArray(rest, 3 * (start + i * sides + j)));
    return centre.divideScalar(count);
  });
  const tip = loop ? (rings - 1) / 2 : rings - 1;
  const axis = centres[tip].clone().sub(centres[0]), length = axis.length();
  axis.normalize();
  // Both ends of a loop are captured by the wrap. Use distance along the
  // braid so coincident sections on the lip of an aglet move together.
  const distance = [0];
  for (let i = 1; i < rings; i++) distance.push(distance[i - 1] + centres[i].distanceTo(centres[i - 1]));
  const weights = distance.map(d => {
    const t = d / distance.at(-1);
    return loop ? Math.sin(Math.PI * t) ** 2 : t * t * (1.6 - .6 * t);
  });
  const rate = Math.sqrt(EARTH_GRAVITY / Math.max(length, 1e-6)) * (loop ? 2.4 : normals ? 1.8 : 1.25);
  // A trouser hem resting on a bow leaves it no room to swing.
  const reach = length * (pressed ? .008 : loop ? .11 : .19);
  const offset = new Vector3(), speed = new Vector3(), target = new Vector3(), delta = new Vector3();
  return ({ dt, settle, hidden, air, gravityRatio = 1, microgravity }, load) => {
    const omega = rate * Math.sqrt(Math.max(.12, gravityRatio));
    const limit = air && !normals ? 3 * reach : reach;
    // The string resists stretch along its axis. Loops are stiffer than
    // single ends, which also carry the weight of the ferrule.
    target.copy(load);
    if (normals) target.addScaledVector(axis, -load.dot(axis));
    else target.y = 0;
    target.multiplyScalar(.52 / (omega * omega)).clampLength(0, limit);
    if (microgravity && !pressed) target.z += (loop ? .37 : .8) * limit;
    if (settle) {
      offset.copy(target);
      speed.setScalar(0);
    } else if (dt) {
      // Exact underdamped spring for this sample's constant load.
      const decay = .4 * omega, w = Math.sqrt(omega * omega - decay * decay);
      const e = Math.exp(-decay * dt), c = e * Math.cos(w * dt), s = e * Math.sin(w * dt) / w;
      delta.subVectors(offset, target);
      offset.copy(target).addScaledVector(delta, c + decay * s).addScaledVector(speed, s).clampLength(0, limit);
      speed.multiplyScalar(c - decay * s).addScaledVector(delta, -omega * omega * s);
    }
    if (hidden) return;
    for (let i = 1; i < rings - (loop ? 1 : 0); i++) {
      delta.copy(offset).multiplyScalar(weights[i]);
      if (normals) {
        // Keep the lace above the tongue and the fixed crossings, even
        // where the outside of a loop turns around the side of the shoe.
        const n = normals[i];
        delta.addScaledVector(n, Math.max(0, -delta.dot(n) - .0007));
      } else {
        delta.z = Math.max(-.001, delta.z);
        // Lift the tip as it swings away from the sloping chest.
        delta.y = (delta.dot(axis) + delta.lengthSq() / (2 * length)) / -axis.y;
      }
      const end = 3 * (start + (i + 1) * sides), a = position.array;
      for (let k = end - 3 * sides; k < end; k += 3) {
        a[k] += delta.x;
        a[k + 1] += delta.y;
        a[k + 2] += delta.z;
      }
    }
  };
}

export function cordMotion(figure, mesh, data, moving) {
  const { attributes } = mesh.geometry;
  const groups = new Map(), toRoot = new Matrix3();
  for (const cord of data) {
    const { foot, start, sides, rings } = cord;
    moving?.fill(1, start, start + sides * rings);
    if (!groups.has(foot)) groups.set(foot, { sample: attachment(figure, attributes, cord), strands: [] });
    groups.get(foot).strands.push(strand(attributes.position, cord));
  }
  return frame => {
    toRoot.setFromMatrix4(figure.root.matrixWorld).invert();
    for (const { sample, strands } of groups.values()) {
      const load = sample(frame, toRoot);
      for (const apply of strands) apply(frame, load);
    }
  };
}
