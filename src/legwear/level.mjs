import { MathUtils, Matrix4, Vector3 } from 'three';
import { posedWriter } from '../garment.mjs';

const { clamp, smoothstep } = MathUtils;
// How far past the band the knit gives way, in metres.
const GIVE = .055;

/** An elastic edge is a tight ring. The skin below it slides up on one side and down on the other as the knee closes
 * and the calf spreads. Keep the band level across its bone, on the skin as it lies there. Each ring has its bone, the
 * centre of the edge, the axis that points out of the knit there and the width of the band. */
export function levelBand(mesh, rings, relief) {
  const { position } = mesh.geometry.attributes, { array: faces } = mesh.geometry.index, { skeleton } = mesh;
  const carry = new Matrix4(), into = new Matrix4(), up = new Vector3(), centre = new Vector3(), a = new Vector3(), b = new Vector3(), moved = [];
  const patches = rings.map(({ suffix, bone, centre: middle, axis, band }) => {
    const points = [], near = new Map(), reach = band + GIVE;
    for (let i = 0; i < position.count; i++) {
      const depth = -a.fromBufferAttribute(position, i).sub(middle).dot(axis);
      if ((position.getX(i) >= 0) !== (suffix === 'l') || depth > reach) continue;
      const point = { i, depth, share: 1 - smoothstep(depth, band, reach), before: new Vector3(), at: new Vector3(), out: new Vector3() };
      points.push(point);
      near.set(i, point);
    }
    const triangles = [];
    for (let k = 0; k < faces.length; k += 3) {
      const face = [near.get(faces[k]), near.get(faces[k + 1]), near.get(faces[k + 2])];
      if (face.every(Boolean)) triangles.push(face);
    }
    const at = name => skeleton.bones.findIndex(b => b.name === name + suffix);
    return { points, triangles, rim: points.filter(({ depth }) => depth < .0007), middle, axis, joint: at(bone), knee: [at('thigh_'), at('calf_')] };
  }).filter(({ rim }) => rim.length > 5);
  return {
    reset() {
      const any = moved.length > 0;
      for (const { i, before } of moved) position.setXYZ(i, before.x, before.y, before.z);
      moved.length = 0;
      return any;
    },
    apply() {
      let write;
      for (const { points, triangles, rim, middle, axis, joint, knee: [thigh, calf] } of patches) {
        const turn = i => carry.multiplyMatrices(skeleton.bones[i].matrixWorld, skeleton.boneInverses[i]).elements;
        up.fromArray(turn(thigh), 4).normalize();
        const bend = Math.acos(clamp(up.dot(centre.fromArray(turn(calf), 4).normalize()), -1, 1)), share = smoothstep(bend, .15, .6);
        if (!share) continue;
        const scale = mesh.matrixWorld.getMaxScaleOnAxis();
        turn(joint);
        up.copy(axis).transformDirection(carry);
        centre.copy(middle).applyMatrix4(carry);
        for (const { i, at, out } of points) {
          mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld);
          out.setScalar(0);
        }
        for (const [p, q, r] of triangles) {
          a.subVectors(q.at, p.at).cross(b.subVectors(r.at, p.at));
          p.out.add(a);
          q.out.add(a);
          r.out.add(a);
        }
        const height = p => a.subVectors(p, centre).dot(up), level = rim.reduce((sum, { at }) => sum + height(at), 0) / rim.length;
        write ??= posedWriter(mesh);
        into.copy(mesh.matrixWorld).invert();
        for (const { i, depth, share: here, before, at, out } of points) {
          const by = share * here * (level - scale * depth - height(at));
          before.fromBufferAttribute(position, i);
          moved.push({ i, before });
          out.normalize();
          // Along the skin, which gets wider or narrower on the way.
          const slope = out.dot(up), rise = 1 - slope * slope, step = by / Math.max(.6, rise);
          at.addScaledVector(a.copy(up).addScaledVector(out, -slope), step).addScaledVector(up, by - step * rise);
          if (relief) at.addScaledVector(out, scale * Math.max(0, relief(by / scale - depth) - relief(-depth)));
          write(i, at.applyMatrix4(into), .025);
        }
      }
      return moved.length > 0;
    },
  };
}
