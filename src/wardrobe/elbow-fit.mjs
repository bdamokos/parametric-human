import { MathUtils, Matrix4, Vector3 } from 'three';
import { around, radius, solveSleeve } from './sleeve-shell.mjs';

const { smoothstep, clamp } = MathUtils;
const { sin, cos, abs, min, max, hypot, atan2, sqrt, floor, PI } = Math;

// Read the cut sleeve in its own coordinates: t from the elbow along the
// limb, q around it, and the share of the turn each section has made.
function unroll(mesh, cut, { side, elbow, frame }) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const { bones } = mesh.skeleton;
  const limb = bones.map(b => b.name.endsWith('_' + side) && /^(clavicle|upperarm|lowerarm)_/.test(b.name));
  const lower = bones.findIndex(b => b.name === 'lowerarm_' + side);
  const p = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
  const out = [];
  for (let i = 0; i < position.count; i++) {
    p.fromArray(cut, 3 * i).sub(elbow);
    if (p.lengthSq() > .36 ** 2) continue;
    let turn = 0, influence = 0;
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j), weight = skinWeight.getComponent(i, j);
      if (bone === lower) turn += weight;
      if (limb[bone]) influence += weight;
    }
    if (influence < .5) continue;
    frame(turn, along, across, front);
    const t = p.dot(along), x = p.dot(across), z = p.dot(front);
    out.push({ i, t, turn, r: hypot(x, z), q: atan2(z, x), influence });
  }
  return out;
}

// Average the folds out of the cut. Keep its taper, and the offset of a
// padded sleeve from the bone, as harmonics round regular stations.
export function sleeveProfile(mesh, cut, arm) {
  const from = -arm.upperLength - .02, step = .014, sectors = 12;
  const n = Math.ceil((arm.cuff - from) / step) + 1;
  const bins = Array.from({ length: n }, () => Array.from({ length: sectors }, () => [0, 0]));
  for (const { t, r, q } of unroll(mesh, cut, arm)) {
    if (t < -.60 * arm.upperLength || t > arm.cuff - .001 || r < .025 || r > .10) continue;
    const j = clamp(Math.round((t - from) / step), 0, n - 1), s = floor((q / (2 * PI) + 1) * sectors) % sectors;
    bins[j][s][0] += r;
    bins[j][s][1]++;
  }
  let rows = bins.map(ring => {
    if (ring.some(b => !b[1])) return null;
    const h = [0, 0, 0, 0, 0];
    ring.forEach(([sum, count], s) => {
      const q = 2 * PI * (s + .5) / sectors, r = sum / count;
      [1, 2 * cos(q), 2 * sin(q), 2 * cos(2 * q), 2 * sin(2 * q)].forEach((w, k) => { h[k] += w * r / sectors; });
    });
    return h;
  });
  // Carry the last full section on under the armhole and past the hem.
  const known = rows.flatMap((r, j) => r ? [j] : []);
  if (!known.length) return null;
  rows = rows.map((r, j) => r ?? rows[known.reduce((a, b) => abs(b - j) < abs(a - j) ? b : a)]);
  for (let pass = 0; pass < 3; pass++) {
    rows = rows.map((r, j) => r.map((v, k) => .5 * v + .25 * (rows[max(0, j - 1)][k] + rows[min(n - 1, j + 1)][k])));
  }
  return { from, step, rows };
}

// Cubic basis, so shading stays smooth between the points of the shell.
function basis(f, out, k) {
  const g = 1 - f;
  out[k] = g * g * g / 6;
  out[k + 1] = (3 * f * f * f - 6 * f * f + 4) / 6;
  out[k + 2] = (3 * g * g * g - 6 * g * g + 4) / 6;
  out[k + 3] = f * f * f / 6;
}

const at = (out, bone, to) => out.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(to);

// One solve per bend of the arm, shared by every layer sewn to it.
export function elbowDrape({ bones }, arm, profile) {
  const { side, sign, cuff, upperLength, frame } = arm;
  const upper = bones['upperarm_' + side], lower = bones['lowerarm_' + side], hand = bones['hand_' + side];
  const a = new Vector3(), b = new Vector3(), hinge = new Vector3(), into = new Vector3();
  const along = new Vector3(), across = new Vector3(), front = new Vector3();
  let key, shell;
  return {
    radius: (t, q) => radius(profile, t, q),
    measure(to, bind) {
      const joint = at(new Vector3(), lower, to);
      at(a, upper, to).sub(joint).normalize();
      at(b, hand, to).sub(joint).normalize();
      const half = a.angleTo(b) / 2, blend = 1 - smoothstep(half, .80, 1.13);
      if (!blend) return null;
      hinge.crossVectors(a, b).normalize().multiplyScalar(sign);
      into.addVectors(a, b).normalize();
      const v = new Vector3().subVectors(b, a).normalize();
      // How far the cut has rolled about each bone, relative to the hinge.
      const roll = [[upper, 0, -1], [lower, 1, 1]].map(([bone, turn, sg]) => {
        frame(turn, along, across, front);
        across.transformDirection(bind(bone));
        const limb = turn ? b : a, inner = into.clone().addScaledVector(limb, -into.dot(limb)).normalize();
        return atan2(across.dot(inner), across.dot(hinge));
      });
      const next = [half, ...roll].map(x => x.toFixed(7)).join();
      if (next !== key) {
        key = next;
        shell = solveSleeve(profile, { half, cuff, length: upperLength, roll, seed: sign });
      }
      return { shell, blend, joint, axes: [into.clone(), v, hinge.clone()], half };
    },
  };
}

export function elbowFit(figure, panel, drapes) {
  const { mesh } = panel, { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes;
  const { boneInverses, bones } = mesh.skeleton;
  // The cut belongs to the pattern. The state immediately before
  // the drape can already include a seated lap or a raised shoulder.
  const cut = position.array.slice();
  const to = new Matrix4(), blends = bones.map(() => new Matrix4()), used = new Set();
  let normals, active = false;
  function fit(arm) {
    const drape = drapes[arm.side];
    let patch;
    const region = () => patch ??= hang();
    // Fix each vertex to the tube once, by its station, angle and height
    // above the averaged cloth.
    function hang() {
      const points = drape ? unroll(mesh, cut, arm).filter(({ t, r }) =>
        r < .125 && t > -arm.upperLength + .012 && t < arm.cuff + .03) : [];
      const n = points.length, inner = new Map(points.map((p, j) => [p.i, j]));
      const faces = [], index = mesh.geometry.index.array;
      for (let k = 0; k < index.length; k += 3) {
        if (inner.has(index[k]) || inner.has(index[k + 1]) || inner.has(index[k + 2])) faces.push(index[k], index[k + 1], index[k + 2]);
      }
      for (const { i } of points) for (let j = 0; j < 4; j++) if (skinWeight.getComponent(i, j)) used.add(skinIndex.getComponent(i, j));
      for (const i of faces) for (let j = 0; j < 4; j++) if (skinWeight.getComponent(i, j)) used.add(skinIndex.getComponent(i, j));
      return { points, ids: Uint32Array.from(points, p => p.i), faces: Uint32Array.from(faces),
        border: Uint32Array.from(new Set(faces.filter(i => !inner.has(i)))),
        saved: new Float32Array(3 * n), posed: new Float32Array(3 * position.count), shade: new Float32Array(3 * position.count) };
    }
    const m = new Matrix4(), e = m.elements, p = new Vector3(), base = new Vector3(), q = new Vector3(), d = new Vector3();
    const wu = new Float64Array(4), wv = new Float64Array(4);
    const along = new Vector3(), across = new Vector3(), front = new Vector3();
    let pressed = false, held = false;
    function skin(i) {
      e.fill(0);
      for (let j = 0; j < 4; j++) {
        const w = skinWeight.getComponent(i, j);
        if (!w) continue;
        const b = blends[skinIndex.getComponent(i, j)].elements;
        for (let k = 0; k < 16; k++) e[k] += w * b[k];
      }
    }
    function press(save = false) {
      to.copy(mesh.matrixWorld).invert();
      const matrix = i => new Matrix4().multiplyMatrices(bones[i].matrixWorld, boneInverses[i])
        .premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
      const state = drape?.measure(to, bone => matrix(bones.indexOf(bone)));
      const { points, ids, saved, posed, faces, border } = region();
      pressed = false;
      if (save) held = false;
      if (!state || !ids.length) return false;
      if (save && !active) {
        normals ??= new Float32Array(normal.array.length);
        normals.set(normal.array);
        active = true;
      }
      pressed = true;
      held ||= save;
      for (const i of used) blends[i].copy(matrix(i));
      const { shell, blend, joint, axes } = state, a = position.array;
      const { P, N, from, step, rows, limbs, divide } = shell;
      const stem = [blends[bones.findIndex(b => b.name === 'upperarm_' + arm.side)], blends[bones.findIndex(b => b.name === 'lowerarm_' + arm.side)]];
      for (let n = 0; n < points.length; n++) {
        const { i, t: t0, q: q0, turn } = points[n], k = 3 * i;
        if (save) for (let c = 0; c < 3; c++) saved[3 * n + c] = a[k + c];
        p.fromArray(a, k).sub(arm.elbow);
        arm.frame(turn, along, across, front);
        const t = p.dot(along), x = p.dot(across), z = p.dot(front), r = hypot(x, z), angle = atan2(z, x);
        const f = clamp((t - from) / step, 1, rows - 2), beyond = t - from - f * step, g = (angle / (2 * PI) + 1) * around;
        const j0 = min(rows - 3, floor(f)), i0 = floor(g);
        basis(f - j0, wu, 0); basis(g - i0, wv, 0);
        let u = 0, v = 0, s = 0, nx = 0, ny = 0, nz = 0;
        for (let j = 0; j < 4; j++) {
          const row = min(rows - 1, max(0, j0 - 1 + j)) * around;
          for (let c = 0; c < 4; c++) {
            const w = wu[j] * wv[c], o = 3 * (row + (i0 - 1 + c) % around);
            u += w * P[o]; v += w * P[o + 1]; s += w * P[o + 2];
            nx += w * N[o]; ny += w * N[o + 1]; nz += w * N[o + 2];
          }
        }
        const lift = (r - drape.radius(t, angle)) / (sqrt(nx * nx + ny * ny + nz * nz) || 1);
        // Beyond either sewn edge the tube runs on straight.
        const limb = limbs[t > 0 ? 1 : 0], tau = abs(t);
        u += lift * nx + limb.sign * beyond * limb.C;
        v += lift * ny + beyond * limb.S;
        s += lift * nz;
        if (u > 0) {
          const gap = limb.sign * (v - divide(u, s)), clear = min(.0012, .2 * tau);
          if (gap < clear) v += limb.sign * (clear - gap);
        }
        q.copy(joint).addScaledVector(axes[0], u).addScaledVector(axes[1], v).addScaledVector(axes[2], s);
        skin(i);
        base.fromArray(a, k).applyMatrix4(m);
        // Above the biceps the cap follows the helper bones. Add only the
        // displacement from the straight tube there, and none at the seam.
        const near = smoothstep(t0, -.62 * arm.upperLength, -.40 * arm.upperLength);
        const hold = blend * smoothstep(t0, -arm.upperLength + .012, -arm.upperLength + .075) * (1 - smoothstep(points[n].r, .085, .12));
        d.fromArray(a, k).applyMatrix4(stem[t > 0 ? 1 : 0]);
        q.addScaledVector(d.sub(base), near - 1);
        base.lerp(q, hold);
        base.toArray(posed, k);
        p.copy(base).applyMatrix4(m.invert()).toArray(a, k);
      }
      for (const i of border) {
        skin(i);
        p.fromArray(a, 3 * i).applyMatrix4(m).toArray(posed, 3 * i);
      }
      return true;
    }
    // Light the draped surface. The renderer turns normals by the skinning
    // blend, so store the direction that this blend carries to the true one.
    function shade() {
      if (!pressed) return;
      const { ids, faces, posed: P, shade: S } = region();
      for (const i of ids) S[3 * i] = S[3 * i + 1] = S[3 * i + 2] = 0;
      for (let k = 0; k < faces.length; k += 3) {
        const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
        const ax = P[a] - P[b], ay = P[a + 1] - P[b + 1], az = P[a + 2] - P[b + 2];
        const cx = P[c] - P[b], cy = P[c + 1] - P[b + 1], cz = P[c + 2] - P[b + 2];
        const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
        for (const o of [a, b, c]) { S[o] += x; S[o + 1] += y; S[o + 2] += z; }
      }
      for (const i of ids) {
        skin(i);
        e[12] = e[13] = e[14] = 0;
        p.fromArray(S, 3 * i).applyMatrix4(m.invert()).normalize().toArray(normal.array, 3 * i);
      }
      normal.needsUpdate = true;
    }
    // Motion adds folds and slides the cuff before draping again. Undo
    // only the drape, including when a skeleton driver changed the bend
    // without calling setPose.
    function release() {
      if (!held) return;
      const { ids, saved } = region(), a = position.array;
      for (let n = 0; n < ids.length; n++) for (let k = 0; k < 3; k++) a[3 * ids[n] + k] = saved[3 * n + k];
    }
    return { ...arm, cut, press, release, shade, get contact() { return region().ids; } };
  }
  panel.data = panel.data.map(fit);
  return {
    update() {
      if (!active) return;
      for (const arm of panel.data) arm.release();
      normal.array.set(normals);
      position.needsUpdate = normal.needsUpdate = true;
      active = false;
    },
    afterPose() {
      if (!panel.data.map(arm => arm.press(true)).includes(true)) return;
      position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      for (const arm of panel.data) arm.shade();
    },
  };
}
