// The flesh of a bent knee moves the skin on both levels. The fitted points stay in
// bind space, so a pose can be revisited without undoing a previous bend.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { fittedPositions, triangleGrid } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { kneeCloth } from './knee-cloth.mjs';
import { EASE, fleshOf, kneeFlesh } from './knee-flesh.mjs';
import { ownBelow, shapeChanged } from './own-geometry.mjs';
import { skinner } from './posed-points.mjs';
import { fleshCuts, lapShapes, straightLegs } from './seated.mjs';
import { runs, upload } from './upload.mjs';

export const kneeSkin = new WeakMap();

const { abs, hypot, sqrt } = Math, { smoothstep } = MathUtils;
const v = new Vector3(), w = new Vector3();
// A straighter leg than this keeps the shape its joints give it.
const CHECK = -Math.cos(EASE[0] * Math.PI / 180);

// The normals of the surface through some points. Corners along a seam lie on
// each other and count as one, `same`.
function normals(points, faces, same, out) {
  out.fill(0);
  for (let k = 0; k < faces.length; k += 3) {
    const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const wx = points[c] - points[a], wy = points[c + 1] - points[a + 1], wz = points[c + 2] - points[a + 2];
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    for (let j = k; j < k + 3; j++) {
      const o = 3 * same[faces[j]];
      out[o] += x; out[o + 1] += y; out[o + 2] += z;
    }
  }
  return out;
}

function legOf(figure, { rest, straighten }, side, mm) {
  const { bones } = figure;
  const thigh = bones['thigh_' + side], calf = bones['calf_' + side], foot = bones['foot_' + side];
  const origin = rest['calf_' + side], [up, down] = straighten[side];
  const thighDistance = origin.distanceTo(rest['thigh_' + side]);
  const sign = side === 'l' ? 1 : -1;
  const x = new Vector3(), y = new Vector3(), z = new Vector3(), knee = new Vector3();
  const above = new Vector3(), below = new Vector3();
  const turns = [thigh, calf, foot].map(bone => ({ bone, last: new Quaternion() }));

  function patch(mesh, geometry, fitted) {
    const { skeleton, bindMatrix } = mesh;
    const { attributes: { position, normal, skinIndex, skinWeight }, morphAttributes, userData: { fullIndex, fullPosition = position } } = geometry;
    const belongs = skeleton.bones.map(b => b.name.endsWith('_' + side) && /^(thigh|calf)_/.test(b.name));
    const part = skeleton.bones.map(({ name }) => /^(calf_[lr]|foot|ball|toe)/.test(name) ? 2 : name.startsWith('calf_half') ? 1 : 0);
    const points = [], map = new Int32Array(position.count).fill(-1), ids = [], triangles = [], cut = [], same = [], known = new Map();
    const straight = new Quaternion(), joints = plain(skinIndex), weights = plain(skinWeight);
    // Nearly every point of a skin belongs to another limb: its two first joints say so at once.
    for (let i = 0; i < position.count; i++) {
      if (!belongs[joints[4 * i]] && !belongs[joints[4 * i + 1]]) continue;
      v.fromArray(fitted, 3 * i).applyMatrix4(bindMatrix).sub(origin).divideScalar(mm);
      if (abs(v.y) > 283 || abs(v.x) > 180 || abs(v.z) > 165) continue;
      let weight = 0;
      const share = [0, 0, 0];
      for (let k = 4 * i; k < 4 * i + 4; k++) {
        if (belongs[joints[k]]) weight += weights[k];
        share[part[joints[k]]] += weights[k];
      }
      if (weight < .5) continue;
      // The exported rig is slightly bowed. Measure with the leg straight, as the
      // thigh, the joint halfway and the calf each see it, and in between.
      const seen = by => {
        w.copy(v).applyQuaternion(straight.slerpQuaternions(down, up, by));
        return [sign * w.x, w.y, -w.z];
      };
      const [across, along, back] = seen(smoothstep(v.y, -40, 40)), key = [0, 1, 2].map(c => Math.round(fitted[3 * i + c] * 1e6)).join();
      map[i] = points.length;
      if (!known.has(key)) known.set(key, points.length);
      same.push(known.get(key));
      ids.push(i);
      cut.push(fitted[3 * i], fitted[3 * i + 1], fitted[3 * i + 2]);
      points.push({ across, back, along, share, from: [1, .5, 0].map(seen), move: new Vector3() });
    }
    const corners = (fullIndex ?? geometry.index).array;
    for (let k = 0; k < corners.length; k += 3) {
      const a = map[corners[k]], b = map[corners[k + 1]], c = map[corners[k + 2]];
      if (a >= 0 && b >= 0 && c >= 0) triangles.push(a, b, c);
    }
    const n = ids.length, live = Uint32Array.from(points.flatMap(({ along }, k) => abs(along) < 232 ? [k] : []));
    const first = new Float32Array(3 * n), bare = position === fullPosition ? null : new Float32Array(3 * n), shade = new Float32Array(3 * n), morphed = new Float32Array(3 * n);
    ids.forEach((id, k) => { for (let c = 0; c < 3; c++) {
      first[3 * k + c] = fullPosition.getComponent(id, c);
      if (bare) bare[3 * k + c] = position.getComponent(id, c);
      shade[3 * k + c] = normal.getComponent(id, c);
      morphAttributes.normal?.forEach((target, t) => { morphed[3 * k + c] += (mesh.morphTargetInfluences[t] ?? 0) * target.getComponent(id, c); });
    } });
    // Which way the triangles of the cut face, against the light of the skin.
    const faces = Uint32Array.from(triangles), flat = normals(cut, faces, same, new Float64Array(3 * n)), fresh = new Float64Array(3 * n);
    // How far the light of each point leans over, as `move` says for its place.
    const lean = new Float32Array(3 * n);
    const local = new Float64Array(3 * n), shift = new Float64Array(3 * n), M = new Float64Array(9);
    // x runs outwards on both legs.
    if (sign < 0) triangles.reverse();
    const skin = skinner(mesh, ids, cut), spans = runs(ids, 64);
    let nearest;
    function apply(scale, by, laid) {
      if (scale) {
        const world = skin.pose();
        for (let o = 0; o < 3 * n; o += 3) {
          const a = (world[o] - knee.x) / scale, b = (world[o + 1] - knee.y) / scale, c = (world[o + 2] - knee.z) / scale;
          local[o] = a * x.x + b * x.y + c * x.z + shift[o];
          local[o + 1] = a * y.x + b * y.y + c * y.z + shift[o + 1];
          local[o + 2] = a * z.x + b * z.y + c * z.z + shift[o + 2];
        }
        normals(local, faces, same, fresh);
      }
      const { array: whole } = fullPosition, { array: drawn } = position, { array: light } = normal;
      for (let q = 0; q < live.length; q++) {
        const k = live[q], o = 3 * k, i = 3 * ids[k], { move } = points[k];
        let nx = shade[o], ny = shade[o + 1], nz = shade[o + 2];
        move.setScalar(0);
        if (scale) {
          const [a, b, c, d, e, f, g, h, j] = skin.turn(k, M), det = a * (e * j - f * h) + b * (f * g - d * j) + c * (d * h - e * g);
          // The way to go, in the world and then in the cut.
          const s = scale * (shift[o] * x.x + shift[o + 1] * y.x + shift[o + 2] * z.x), t = scale * (shift[o] * x.y + shift[o + 1] * y.y + shift[o + 2] * z.y), u = scale * (shift[o] * x.z + shift[o + 1] * y.z + shift[o + 2] * z.z);
          undo(move, a, b, c, d, e, f, g, h, j, det, s, t, u);
          // Lean the light of the skin as far as its triangles have turned.
          const m = 3 * same[k], px = nx + morphed[o], py = ny + morphed[o + 1], pz = nz + morphed[o + 2];
          turnTo(v.set(a * px + d * py + g * pz, b * px + e * py + h * pz, c * px + f * py + j * pz).normalize(),
            flat[m] * a + flat[m + 1] * d + flat[m + 2] * g, flat[m] * b + flat[m + 1] * e + flat[m + 2] * h, flat[m] * c + flat[m + 1] * f + flat[m + 2] * j,
            sign * (fresh[m] * x.x + fresh[m + 1] * y.x + fresh[m + 2] * z.x), sign * (fresh[m] * x.y + fresh[m + 1] * y.y + fresh[m + 2] * z.y), sign * (fresh[m] * x.z + fresh[m + 1] * y.z + fresh[m + 2] * z.z),
            by * (1 - smoothstep(abs(points[k].along), 190, 232)));
          undo(w, a, b, c, d, e, f, g, h, j, det, v.x, v.y, v.z).normalize().multiplyScalar(hypot(px, py, pz));
          nx = w.x - morphed[o]; ny = w.y - morphed[o + 1]; nz = w.z - morphed[o + 2];
        }
        whole[i] = first[o] + move.x; whole[i + 1] = first[o + 1] + move.y; whole[i + 2] = first[o + 2] + move.z;
        if (bare) { drawn[i] = bare[o] + move.x; drawn[i + 1] = bare[o + 1] + move.y; drawn[i + 2] = bare[o + 2] + move.z; }
        laid[i] = cut[o] + move.x; laid[i + 1] = cut[o + 1] + move.y; laid[i + 2] = cut[o + 2] + move.z;
        light[i] = nx; light[i + 1] = ny; light[i + 2] = nz;
        lean[o] = nx - shade[o]; lean[o + 1] = ny - shade[o + 1]; lean[o + 2] = nz - shade[o + 2];
      }
      upload(position, spans);
      upload(normal, spans);
      // Feet and shoes keep a copy of this skin above it.
      shapeChanged(geometry, spans);
    }
    // Adds the flesh to a cut for a blend of every joint that no figure stands in: what
    // cloth is laid on. `shift` lies along these axes, and lengths are in metres.
    function bend(shape, blends, shift, [ax, ay, az]) {
      for (let q = 0; q < live.length; q++) {
        const k = live[q], o = 3 * k, i = ids[k], s = mm * shift[o], t = mm * shift[o + 1], u = mm * shift[o + 2];
        M.fill(0);
        for (let j = 4 * i; j < 4 * i + 4; j++) for (let c = 0; c < 9; c++) M[c] += weights[j] * blends[12 * joints[j] + c];
        const [a, b, c, d, e, f, g, h, j] = M, det = a * (e * j - f * h) + b * (f * g - d * j) + c * (d * h - e * g);
        undo(w, a, b, c, d, e, f, g, h, j, det, s * ax.x + t * ay.x + u * az.x, s * ax.y + t * ay.y + u * az.y, s * ax.z + t * ay.z + u * az.z);
        shape[3 * i] += w.x; shape[3 * i + 1] += w.y; shape[3 * i + 2] += w.z;
      }
    }
    return { points, triangles, shift, lean, apply, bend, origin, pressure: 0,
      nearest(point, reach = .065) {
        nearest ??= triangleGrid(cut, cut, triangles, .025);
        return nearest(point, reach);
      } };
  }

  let patches, solve;
  return {
    prepare(meshes, geometries, fitted) {
      patches = meshes.map((mesh, k) => patch(mesh, geometries[k], fitted[k]));
      return { levels: patches.map(p => p.points), triangles: patches[0].triangles };
    },
    solved(by) {
      solve = by;
      return patches[0];
    },
    // Adds the flesh to the cut of one level, for the blend of every joint of a pair of legs
    // that stands nowhere: what cloth is laid on.
    lay(shape, level, blends) {
      const { skeleton } = figure, at = (bone, p) => {
        const o = 12 * skeleton.bones.indexOf(bone), [a, b, c, d, e, f, g, h, j, k, l, m] = blends.subarray(o, o + 12);
        return new Vector3(a * p.x + d * p.y + g * p.z + k, b * p.x + e * p.y + h * p.z + l, c * p.x + f * p.y + j * p.z + m);
      };
      const place = at(thigh, origin), up = at(thigh, rest['thigh_' + side]).sub(place).normalize(), low = at(calf, rest['foot_' + side]).sub(place).normalize();
      if (up.dot(low) < CHECK) return;
      const out = up.clone().add(low).normalize(), back = up.clone().sub(low).normalize(), wide = out.clone().cross(back).multiplyScalar(sign);
      const shifts = patches.map(p => p.shift.slice());
      if (solve(Math.atan2(up.dot(out), up.dot(back)), shifts)) patches[level].bend(shape, blends, shifts[level], [wide, out, back]);
    },
    pose(prepare, laid) {
      const active = patches?.[0].pressure;
      foot.updateWorldMatrix(true, false);
      knee.setFromMatrixPosition(calf.matrixWorld);
      above.setFromMatrixPosition(thigh.matrixWorld).sub(knee);
      below.setFromMatrixPosition(foot.matrixWorld).sub(knee).normalize();
      const scale = mm * above.length() / thighDistance;
      const bend = above.normalize().dot(below);
      if (bend < CHECK && !active) return false;
      if (patches && turns.every(({ bone, last }) => last.equals(bone.quaternion))) return false;
      if (bend >= CHECK && !prepare()) return false;
      for (const { bone, last } of turns) last.copy(bone.quaternion);
      let pressure = 0;
      if (bend >= CHECK) {
        y.addVectors(above, below).normalize();
        z.subVectors(above, below).normalize();
        x.crossVectors(y, z).multiplyScalar(sign);
        pressure = solve(Math.atan2(above.dot(y), above.dot(z)), patches.map(p => p.shift));
      }
      if (!active && !pressure) return false;
      patches.forEach((p, k) => p.apply(pressure ? scale : 0, pressure, laid()[k]));
      patches[0].pressure = pressure;
      return true;
    } };
}

// A direction back through a matrix given by its columns.
function undo(out, a, b, c, d, e, f, g, h, j, det, s, t, u) {
  return out.set((s * (e * j - f * h) + t * (f * g - d * j) + u * (d * h - e * g)) / det,
    (s * (c * h - b * j) + t * (a * j - c * g) + u * (b * g - a * h)) / det,
    (s * (b * f - c * e) + t * (c * d - a * f) + u * (a * e - b * d)) / det);
}

// Turn n by a share of the shortest way from one direction to another.
function turnTo(n, ax, ay, az, bx, by, bz, share) {
  const l = 1 / (sqrt((ax * ax + ay * ay + az * az) * (bx * bx + by * by + bz * bz)) || 1);
  const cx = (ay * bz - az * by) * l, cy = (az * bx - ax * bz) * l, cz = (ax * by - ay * bx) * l, sine = hypot(cx, cy, cz);
  if (sine < 1e-7 || !share) return n;
  const angle = share * Math.atan2(sine, (ax * bx + ay * by + az * bz) * l);
  return n.applyAxisAngle(w.set(cx / sine, cy / sine, cz / sine), angle);
}

// Called only for adult skin, once helpers and hip morphs have followed
// the joints and before the seat and draped layers take their measurements.
export function knees(figure, meshes, take) {
  const mm = figure.nativeHeight / 1760;
  const bind = straightLegs(figure);
  const legs = ['l', 'r'].map(side => legOf(figure, bind, side, mm));
  const weights = meshes.map(mesh => mesh.morphTargetInfluences.slice());
  const cloth = kneeCloth(figure);
  let read, skin;
  let cuts, now;
  // The cuts with the flesh of the present pose.
  const laid = () => now ??= cuts.map(cut => Float64Array.from(cut));
  function measured() {
    if (read) return read;
    const geometries = meshes.map(mesh => ownBelow(mesh, take));
    cuts = geometries.map((geometry, k) => fittedPositions({ geometry, morphTargetInfluences: weights[k] }));
    return read = legs.map(leg => leg.prepare(meshes, geometries, cuts));
  }
  const solved = flesh => skin ??= flesh && legs.map((leg, k) => leg.solved(flesh[k]));
  const prepare = () => !!(skin ?? solved(kneeFlesh(measured())));
  // Skirts, robes and coats are laid on the same legs that the figure shows.
  meshes.forEach((mesh, level) => lapShapes.set(mesh, function* (raise, flex, blends) {
    if (flex < EASE[0]) return;
    if (!skin) solved(yield* fleshOf(measured()));
    const shape = Float64Array.from(cuts[level]);
    for (const leg of legs) leg.lay(shape, level, blends);
    return shape;
  }));
  return { posed() {
    const left = legs[0].pose(prepare, laid);
    const right = legs[1].pose(prepare, laid);
    if (left || right) {
      const bent = skin.some(p => p.pressure);
      if (bent) kneeSkin.set(figure.skeleton, skin);
      else kneeSkin.delete(figure.skeleton);
      meshes.forEach((mesh, k) => bent ? fleshCuts.set(mesh, laid()[k]) : fleshCuts.delete(mesh));
    }
    if (left || right || kneeSkin.has(figure.skeleton)) cloth(skin, left || right);
    return left || right;
  } };
}
