import { Matrix3, Matrix4, Mesh, Vector3 } from 'three';
import { baseGeometry } from '../shared/own-geometry.mjs';

// The knit stands .4 mm off the skin, so a third of that needs no answer.
const LEAST = .00012;

/** Keep the points of the knit that lie across a face of the skin on that face. Waistbands and hems cut
 * through faces. In a bent hip a point on such a cut turns with weights of its own and sinks into the skin. */
export function followCuts(mesh, body, cuts) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton;
  const { skinIndex: joints, skinWeight: weights } = body.geometry.attributes;
  const used = [], places = new Map(), saved = [];
  const place = bone => {
    if (!places.has(bone)) places.set(bone, used.push({ bone, matrix: new Matrix4() }) - 1);
    return places.get(bone);
  };
  // For each cut the point of the skin less that of the knit, as a sum over the bones: a place and a weight for each.
  const parts = cuts.map(({ i, a, b, t }) => {
    const sums = new Map(), add = (from, share, attributes) => {
      for (let k = 0; k < 4; k++) {
        const weight = share * attributes[1].getComponent(from, k), bone = attributes[0].getComponent(from, k);
        if (weight) sums.set(bone, [...sums.get(bone) ?? [], [from, weight]]);
      }
    };
    add(a, 1 - t, [joints, weights]);
    add(b, t, [joints, weights]);
    const own = new Map(Array.from({ length: 4 }, (_, k) => [skinIndex.getComponent(i, k), skinWeight.getComponent(i, k)]).filter(([, weight]) => weight));
    return { i, a, b, t, by: [...new Set([...sums.keys(), ...own.keys()])].map(bone => ({
      at: place(bone), a: 0, b: 0, own: own.get(bone) ?? 0, x: 0, y: 0, z: 0, w: 0,
      ...Object.fromEntries((sums.get(bone) ?? []).map(([from, weight]) => [from === a ? 'a' : 'b', weight])),
    })) };
  }).filter(({ by }) => by.some(({ a, b, own }) => Math.abs(a - own) + Math.abs(b - own) > 1e-5));
  const from = new Vector3(), to = new Vector3(), target = new Vector3(), back = new Matrix3(), turn = new Array(9);
  const ends = parts.flatMap(({ a, b }) => [a, b]), known = new Float32Array(3 * ends.length);
  let shaped, skin, version;
  // The body changes shape far less often than it moves. The knees write to the skin or to a copy of it, mostly away
  // from the cuts.
  function same(now, last) {
    if (!shaped || shaped.some((value, k) => value !== now[k])) return false;
    return skin === last && version === skin.version || ends.every((i, k) => skin.getX(i) === known[3 * k] && skin.getY(i) === known[3 * k + 1] && skin.getZ(i) === known[3 * k + 2]);
  }
  function prepare() {
    const { morphTargetInfluences: now = [] } = body, last = skin;
    skin = baseGeometry(body.geometry).attributes.position;
    const still = same(now, last);
    version = skin.version;
    if (still) return;
    shaped = [...now];
    ends.forEach((i, k) => { known[3 * k] = skin.getX(i); known[3 * k + 1] = skin.getY(i); known[3 * k + 2] = skin.getZ(i); });
    for (const { a, b, t, by } of parts) {
      Mesh.prototype.getVertexPosition.call(body, a, from);
      Mesh.prototype.getVertexPosition.call(body, b, to);
      for (const part of by) {
        const wa = part.a - part.own * (1 - t), wb = part.b - part.own * t;
        part.x = wa * from.x + wb * to.x;
        part.y = wa * from.y + wb * to.y;
        part.z = wa * from.z + wb * to.z;
        part.w = wa + wb;
      }
    }
  }
  return {
    reset() {
      for (const { i, x, y, z } of saved) position.setXYZ(i, x, y, z);
      const moved = saved.length > 0;
      saved.length = 0;
      return moved;
    },
    apply() {
      if (!parts.length) return false;
      prepare();
      for (const { bone, matrix } of used) matrix.multiplyMatrices(bones[bone].matrixWorld, boneInverses[bone]).premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
      for (const { i, by } of parts) {
        let x = 0, y = 0, z = 0;
        for (const part of by) {
          const e = used[part.at].matrix.elements;
          x += e[0] * part.x + e[4] * part.y + e[8] * part.z + e[12] * part.w;
          y += e[1] * part.x + e[5] * part.y + e[9] * part.z + e[13] * part.w;
          z += e[2] * part.x + e[6] * part.y + e[10] * part.z + e[14] * part.w;
        }
        if (x * x + y * y + z * z < LEAST * LEAST) continue;
        // The way back from the pose: the inverse of the turn that the bones give this point.
        turn.fill(0);
        for (const { at, own } of by) if (own) {
          const e = used[at].matrix.elements;
          for (let k = 0; k < 9; k++) turn[k] += own * e[k + (k / 3 | 0)];
        }
        if (Math.abs(back.fromArray(turn).determinant()) < .02) continue;
        back.invert();
        const shift = target.set(x, y, z).applyMatrix3(back).clampLength(0, .02);
        const px = position.getX(i), py = position.getY(i), pz = position.getZ(i);
        saved.push({ i, x: px, y: py, z: pz });
        position.setXYZ(i, px + shift.x, py + shift.y, pz + shift.z);
      }
      return saved.length > 0;
    },
  };
}

/** A stocking that ends below the knee goes along where a bent knee pushes the calf and the thigh out of one another. */
export function followCalf(mesh, body, { stitches, cuts }) {
  const { position } = mesh.geometry.attributes, points = cuts.slice(), saved = [], known = new Set();
  stitches.forEach((i, a) => {
    if (i < 0 || known.has(i)) return;
    known.add(i);
    points.push({ i, a, b: a, t: 0 });
  });
  // The knees give the skin points of its own when they first bend far. Clothes draw in the skin at
  // their edges, which the knit does not follow.
  const skin = () => {
    const { attributes, userData } = baseGeometry(body.geometry);
    return userData.fullPosition ?? attributes.position;
  };
  const place = (now, { a, b, t }, out) => out.fromBufferAttribute(now, a).lerp(other.fromBufferAttribute(now, b), t);
  const other = new Vector3(), move = new Vector3(), first = skin(), before = points.map(point => place(first, point, new Vector3()));
  return {
    reset() {
      const moved = saved.length > 0;
      for (const { i, x, y, z } of saved) position.setXYZ(i, x, y, z);
      saved.length = 0;
      return moved;
    },
    apply() {
      const now = skin();
      points.forEach((point, k) => {
        if (place(now, point, move).sub(before[k]).lengthSq() < 1e-12) return;
        const { i } = point, x = position.getX(i), y = position.getY(i), z = position.getZ(i);
        saved.push({ i, x, y, z });
        position.setXYZ(i, x + move.x, y + move.y, z + move.z);
      });
      return saved.length > 0;
    },
  };
}
