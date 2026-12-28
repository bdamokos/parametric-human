// The same pair of pads drives both skin meshes. Keep the fitted points in
// bind space so a pose can be revisited without undoing a previous bend.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { fittedPositions, triangleGrid } from '../garment.mjs';
import { kneePads } from './knee-pads.mjs';
import { kneecap } from './kneecap.mjs';
import { skinner } from './posed-points.mjs';
import { upload } from './upload.mjs';

export const kneeSkin = new WeakMap();

const { abs, hypot } = Math, { smoothstep } = MathUtils;
const v = new Vector3(), edge = new Vector3(), delta = new Vector3();

// Turn the original smooth normals by the change in the adjacent faces.
// This leaves the detail in the normal and the identity targets intact.
function normals(points, faces) {
  for (const p of points) p.sum.setScalar(0);
  for (let k = 0; k < faces.length; k += 3) {
    const a = points[faces[k]], b = points[faces[k + 1]], c = points[faces[k + 2]];
    v.subVectors(b.now, a.now).cross(edge.subVectors(c.now, a.now));
    a.sum.add(v);
    b.sum.add(v);
    c.sum.add(v);
  }
  for (const p of points) p.sum.normalize();
}

function patch(mesh, fitted, leg) {
  const { geometry, skeleton, bindMatrix } = mesh;
  const { attributes: { position, normal, skinIndex, skinWeight }, userData: { fullIndex, fullPosition = position } } = geometry;
  const { side, origin, up, down, sign, mm } = leg;
  const belongs = skeleton.bones.map(b => b.name.endsWith('_' + side) && /^(thigh|calf)_/.test(b.name));
  const points = [], map = new Int32Array(position.count).fill(-1), ids = [], triangles = [];
  const straight = new Quaternion();
  for (let i = 0; i < position.count; i++) {
    if (!belongs[skinIndex.getX(i)] && !belongs[skinIndex.getY(i)]) continue;
    v.fromArray(fitted, 3 * i).applyMatrix4(bindMatrix).sub(origin).divideScalar(mm);
    if (abs(v.y) > 283 || abs(v.x) > 180 || abs(v.z) > 165) continue;
    let weight = 0;
    for (let k = 0; k < 4; k++) if (belongs[skinIndex.getComponent(i, k)]) weight += skinWeight.getComponent(i, k);
    if (weight < .5) continue;
    // The exported rig is slightly bowed. Measure depth with the leg straight.
    v.applyQuaternion(straight.slerpQuaternions(down, up, smoothstep(v.y, -40, 40)));
    const across = sign * v.x, back = -v.z, along = v.y;
    map[i] = points.length;
    ids.push(i);
    const rest = new Vector3().fromBufferAttribute(fullPosition, i);
    points.push({ i, across, back, along, facing: back / Math.max(1, hypot(across, back)),
      x: 0, y: 0, z: 0, initial: new Vector3(), rest, now: rest.clone(), move: new Vector3(), sum: new Vector3(),
      inset: position === fullPosition ? null : new Vector3().fromBufferAttribute(position, i),
      normal: new Vector3().fromBufferAttribute(normal, i) });
  }
  const corners = (fullIndex ?? geometry.index).array;
  for (let k = 0; k < corners.length; k += 3) {
    const a = map[corners[k]], b = map[corners[k + 1]], c = map[corners[k + 2]];
    if (a >= 0 && b >= 0 && c >= 0) triangles.push(a, b, c);
  }
  normals(points, triangles);
  for (const p of points) p.before = p.sum.clone();
  // x runs outwards on both legs.
  if (sign < 0) triangles.reverse();
  const cut = Float64Array.from({ length: 3 * ids.length }, (_, k) => fitted[3 * ids[Math.floor(k / 3)] + k % 3]);
  const skin = skinner(mesh, ids, cut);
  const ranges = [];
  for (const i of ids) {
    const last = ranges.at(-1);
    if (!last || 3 * i > last[0] + last[1] + 48) ranges.push([3 * i, 3]);
    else last[1] = 3 * i + 3 - last[0];
  }
  let nearest;
  const { x, y, z, knee } = leg;
  function pose(scale) {
    const world = skin.pose();
    for (let k = 0; k < points.length; k++) {
      const p = points[k];
      v.fromArray(world, 3 * k).sub(knee).divideScalar(scale);
      p.initial.set(p.x = v.dot(x), p.y = v.dot(y), p.z = v.dot(z));
    }
  }
  function apply(scale) {
    for (let k = 0; k < points.length; k++) {
      const p = points[k], { i, initial, now, rest, inset } = p;
      now.copy(rest);
      if (scale && (p.x !== initial.x || p.y !== initial.y || p.z !== initial.z)) {
        delta.copy(x).multiplyScalar(p.x - initial.x).addScaledVector(y, p.y - initial.y).addScaledVector(z, p.z - initial.z);
        now.add(skin.back(k, delta.multiplyScalar(scale)));
      }
      p.move.subVectors(now, rest);
      fullPosition.setXYZ(i, now.x, now.y, now.z);
      if (inset) {
        v.subVectors(now, rest).add(inset);
        position.setXYZ(i, v.x, v.y, v.z);
      }
    }
    if (scale) normals(points, triangles);
    for (const p of points) {
      v.copy(p.normal);
      if (scale) v.addScaledVector(p.sum, sign).sub(p.before).normalize();
      normal.setXYZ(p.i, v.x, v.y, v.z);
    }
    upload(position, ranges);
    upload(normal, ranges);
  }
  return { points, triangles, pose, apply, origin,
    nearest(point) {
      nearest ??= triangleGrid(cut, cut, triangles, .025);
      return nearest(point, .048);
    } };
}

function legOf({ bones, skeleton }, side, mm) {
  const thigh = bones['thigh_' + side], calf = bones['calf_' + side], foot = bones['foot_' + side];
  const bind = bone => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bone)].clone().invert());
  const origin = bind(calf), vertical = new Vector3(0, 1, 0);
  const straight = bone => new Quaternion().setFromUnitVectors(bind(bone).sub(origin).normalize(), vertical.clone().multiplyScalar(bone === foot ? -1 : 1));
  const thighDistance = origin.distanceTo(bind(thigh));
  const up = straight(thigh), down = straight(foot);
  const sign = side === 'l' ? 1 : -1;
  const x = new Vector3(), y = new Vector3(), z = new Vector3(), knee = new Vector3();
  const above = new Vector3(), below = new Vector3();
  const turns = [thigh, calf, foot].map(bone => ({ bone, last: new Quaternion() }));
  return { active: false, side, origin, up, down, sign, mm, x, y, z, knee,
    pose(prepare) {
      foot.updateWorldMatrix(true, false);
      knee.setFromMatrixPosition(calf.matrixWorld);
      above.setFromMatrixPosition(thigh.matrixWorld).sub(knee);
      below.setFromMatrixPosition(foot.matrixWorld).sub(knee).normalize();
      const scale = mm * above.length() / thighDistance;
      const bend = above.normalize().dot(below);
      if (bend < -.5 && !this.active) return false;
      if (this.patches && turns.every(({ bone, last }) => last.equals(bone.quaternion))) return false;
      for (const { bone, last } of turns) last.copy(bone.quaternion);
      let pressure = 0;
      if (bend >= -.5) {
        prepare();
        y.addVectors(above, below).normalize();
        z.subVectors(above, below).normalize();
        x.crossVectors(y, z).multiplyScalar(sign);
        for (const p of this.patches) p.pose(scale);
        const sin = above.dot(y), cos = above.dot(z);
        pressure = this.solve(this.levels, this.patches[0].triangles, sin, cos);
        if (pressure) this.front(Math.atan2(sin, cos), .82 * pressure);
      }
      if (!this.active && !pressure) return false;
      for (const p of this.patches) p.apply(pressure ? scale : 0);
      this.active = !!pressure;
      return true;
    } };
}

// Called only for adult skin, once helpers and hip morphs have followed
// the joints and before the seat and draped layers take their measurements.
export function knees(figure, meshes, take) {
  const mm = figure.nativeHeight / 1760;
  const legs = ['l', 'r'].map(side => legOf(figure, side, mm));
  const weights = meshes.map(mesh => mesh.morphTargetInfluences.slice());
  function prepare() {
    if (legs[0].patches) return;
    for (const mesh of meshes) take(mesh);
    const solve = kneePads();
    const fitted = meshes.map(({ geometry }, k) => fittedPositions({ geometry, morphTargetInfluences: weights[k] }));
    for (const leg of legs) {
      leg.patches = meshes.map((mesh, k) => patch(mesh, fitted[k], leg));
      leg.levels = leg.patches.map(p => p.points);
      leg.front = kneecap(leg.levels);
      leg.solve = solve;
    }
  }
  return { posed() {
    const left = legs[0].pose(prepare);
    const right = legs[1].pose(prepare);
    if (left || right) {
      if (legs.some(leg => leg.active)) kneeSkin.set(figure.skeleton, legs.map(leg => leg.patches[0]));
      else kneeSkin.delete(figure.skeleton);
    }
    return left || right;
  } };
}
