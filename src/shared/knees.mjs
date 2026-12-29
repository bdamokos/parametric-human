// The same pair of pads drives both skin meshes. Keep the fitted points in
// bind space so a pose can be revisited without undoing a previous bend.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { fittedPositions, triangleGrid } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { kneePads } from './knee-pads.mjs';
import { kneecap } from './kneecap.mjs';
import { skinner } from './posed-points.mjs';
import { straightLegs } from './seated.mjs';
import { runs, upload } from './upload.mjs';

export const kneeSkin = new WeakMap();

// Put the knees back as they are cut, until the joints are followed again. A solver
// that looks for a pose has to measure the same skin in each one it tries, not the
// fold of the one before.
export function unfoldKnees(skeleton) {
  kneeSkin.get(skeleton)?.forEach(patch => patch.unfold());
  kneeSkin.delete(skeleton);
}

const { abs, hypot } = Math, { smoothstep } = MathUtils;
const v = new Vector3(), edge = new Vector3(), delta = new Vector3();
// The fullest fitted legs first meet above 73°. Leave a margin for
// the bowed rig, and keep an ordinary walking stride off the grid.
const CHECK = -Math.cos(70 * Math.PI / 180);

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

function legOf(bones, { rest, straighten }, side, mm) {
  const thigh = bones['thigh_' + side], calf = bones['calf_' + side], foot = bones['foot_' + side];
  const origin = rest['calf_' + side], [up, down] = straighten[side];
  const thighDistance = origin.distanceTo(rest['thigh_' + side]);
  const sign = side === 'l' ? 1 : -1;
  const x = new Vector3(), y = new Vector3(), z = new Vector3(), knee = new Vector3();
  const above = new Vector3(), below = new Vector3();
  const turns = [thigh, calf, foot].map(bone => ({ bone, last: new Quaternion() }));

  function patch(mesh, fitted) {
    const { geometry, skeleton, bindMatrix } = mesh;
    const { attributes: { position, normal, skinIndex, skinWeight }, userData: { fullIndex, fullPosition = position } } = geometry;
    const belongs = skeleton.bones.map(b => b.name.endsWith('_' + side) && /^(thigh|calf)_/.test(b.name));
    const points = [], map = new Int32Array(position.count).fill(-1), ids = [], triangles = [], cut = [];
    const straight = new Quaternion(), joints = plain(skinIndex), weights = plain(skinWeight);
    // Nearly every point of a skin belongs to another limb: its two first joints say so at once.
    for (let i = 0; i < position.count; i++) {
      if (!belongs[joints[4 * i]] && !belongs[joints[4 * i + 1]]) continue;
      v.fromArray(fitted, 3 * i).applyMatrix4(bindMatrix).sub(origin).divideScalar(mm);
      if (abs(v.y) > 283 || abs(v.x) > 180 || abs(v.z) > 165) continue;
      let weight = 0;
      for (let k = 4 * i; k < 4 * i + 4; k++) if (belongs[joints[k]]) weight += weights[k];
      if (weight < .5) continue;
      // The exported rig is slightly bowed. Measure depth with the leg straight.
      v.applyQuaternion(straight.slerpQuaternions(down, up, smoothstep(v.y, -40, 40)));
      const across = sign * v.x, back = -v.z, along = v.y;
      map[i] = points.length;
      ids.push(i);
      cut.push(fitted[3 * i], fitted[3 * i + 1], fitted[3 * i + 2]);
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
    const skin = skinner(mesh, ids, cut);
    const spans = runs(ids, 64);
    let nearest;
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
        if (scale && !initial.equals(p)) {
          delta.copy(x).multiplyScalar(p.x - initial.x).addScaledVector(y, p.y - initial.y).addScaledVector(z, p.z - initial.z);
          now.add(skin.back(k, delta.multiplyScalar(scale)));
        }
        p.move.subVectors(now, rest);
        fullPosition.setXYZ(i, now.x, now.y, now.z);
        if (inset) {
          v.addVectors(p.move, inset);
          position.setXYZ(i, v.x, v.y, v.z);
        }
      }
      if (scale) normals(points, triangles);
      for (const p of points) {
        v.copy(p.normal);
        if (scale) v.addScaledVector(p.sum, sign).sub(p.before).normalize();
        normal.setXYZ(p.i, v.x, v.y, v.z);
      }
      upload(position, spans);
      upload(normal, spans);
    }
    return { points, triangles, pose, apply, origin, pressure: 0,
      nearest(point) {
        nearest ??= triangleGrid(cut, cut, triangles, .025);
        return nearest(point, .065);
      } };
  }

  let patches, levels, front, solve;
  return {
    prepare(meshes, fitted, pads) {
      patches = meshes.map((mesh, k) => patch(mesh, fitted[k]));
      levels = patches.map(p => p.points);
      front = kneecap(levels);
      solve = pads;
      patches[0].unfold = () => {
        if (!patches[0].pressure) return;
        for (const p of patches) p.apply(0);
        patches[0].pressure = 0;
        for (const { last } of turns) last.set(0, 0, 0, 0);
      };
      return patches[0];
    },
    pose(prepare) {
      const active = patches?.[0].pressure;
      foot.updateWorldMatrix(true, false);
      knee.setFromMatrixPosition(calf.matrixWorld);
      above.setFromMatrixPosition(thigh.matrixWorld).sub(knee);
      below.setFromMatrixPosition(foot.matrixWorld).sub(knee).normalize();
      const scale = mm * above.length() / thighDistance;
      const bend = above.normalize().dot(below);
      if (bend < CHECK && !active) return false;
      if (patches && turns.every(({ bone, last }) => last.equals(bone.quaternion))) return false;
      for (const { bone, last } of turns) last.copy(bone.quaternion);
      let pressure = 0;
      if (bend >= CHECK) {
        prepare();
        y.addVectors(above, below).normalize();
        z.subVectors(above, below).normalize();
        x.crossVectors(y, z).multiplyScalar(sign);
        for (const p of patches) p.pose(scale);
        const sin = above.dot(y), cos = above.dot(z);
        pressure = solve(levels, patches[0].triangles, sin, cos);
        if (pressure) front(Math.atan2(sin, cos), .82 * pressure);
      }
      if (!active && !pressure) return false;
      for (const p of patches) p.apply(pressure ? scale : 0);
      patches[0].pressure = pressure;
      return true;
    } };
}

// Called only for adult skin, once helpers and hip morphs have followed
// the joints and before the seat and draped layers take their measurements.
export function knees(figure, meshes, take) {
  const mm = figure.nativeHeight / 1760;
  const bind = straightLegs(figure);
  const legs = ['l', 'r'].map(side => legOf(figure.bones, bind, side, mm));
  const weights = meshes.map(mesh => mesh.morphTargetInfluences.slice());
  let skin;
  function prepare() {
    if (skin) return;
    for (const mesh of meshes) take(mesh);
    const solve = kneePads();
    const fitted = meshes.map(({ geometry }, k) => fittedPositions({ geometry, morphTargetInfluences: weights[k] }));
    skin = legs.map(leg => leg.prepare(meshes, fitted, solve));
  }
  return { posed() {
    const left = legs[0].pose(prepare);
    const right = legs[1].pose(prepare);
    if (left || right) {
      if (skin.some(p => p.pressure)) kneeSkin.set(figure.skeleton, skin);
      else kneeSkin.delete(figure.skeleton);
    }
    return left || right;
  } };
}
