import { MathUtils, Matrix4, Vector3 } from 'three';
import { around, radius, sleeveShell } from './sleeve-shell.mjs';

const { smoothstep, clamp } = MathUtils;
const { sin, cos, abs, min, max, hypot, atan2, floor, PI } = Math;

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

// A cubic through the points of the shell, so that a fold keeps its full
// height and cloth resting on cloth stays flat.
function cubic(f, out) {
  const g = 1 - f;
  out[0] = -.5 * f * g * g;
  out[1] = 1 + f * f * (1.5 * f - 2.5);
  out[2] = 1 + g * g * (1.5 * g - 2.5);
  out[3] = -.5 * g * f * f;
}

const at = (out, bone, to) => out.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(to);

// One solve per bend of the arm, shared by every layer sewn to it.
export function elbowDrape({ bones }, arm, profile) {
  const { side, sign, cuff, upperLength, frame } = arm;
  const upper = bones['upperarm_' + side], lower = bones['lowerarm_' + side], hand = bones['hand_' + side];
  const a = new Vector3(), b = new Vector3(), hinge = new Vector3(), into = new Vector3();
  const along = new Vector3(), across = new Vector3(), front = new Vector3();
  const solve = sleeveShell(profile, { cuff, length: upperLength, seed: sign });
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
      // Round off the bend, so that a turned or translated figure folds
      // its sleeve exactly like one at the origin.
      const next = [half, ...roll].map(x => Math.round(x * 1e5) / 1e5);
      if (next.some((x, i) => x !== key?.[i])) {
        key = next;
        shell = solve(key[0], key.slice(1));
      }
      return { shell, blend, joint, axes: [into.clone(), v, hinge.clone()], half };
    },
  };
}

// Fix each vertex of a panel to the tube once, by its station, angle and
// height above the averaged cloth, and move it along with every solve.
export function elbowFit({ mesh, data }, surface, drapes) {
  const { position } = mesh.geometry.attributes, { bones } = mesh.skeleton;
  // The cut belongs to the pattern. The state immediately before
  // the drape can already include a seated lap or a raised shoulder.
  const cut = position.array.slice(), to = new Matrix4();
  function fit(arm) {
    const drape = drapes[arm.side], reach = arm.upperLength + .03;
    const stem = ['upperarm_', 'lowerarm_'].map(name => bones.findIndex(b => b.name === name + arm.side));
    const p = new Vector3(), q = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
    const wu = new Float64Array(4), wv = new Float64Array(4), base = new Float64Array(3), rigid = new Float64Array(3);
    const matrix = i => new Matrix4().multiplyMatrices(bones[i].matrixWorld, mesh.skeleton.boneInverses[i])
      .premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
    let patch, pressed = false, held = false;
    const region = () => patch ??= hang();
    function hang() {
      const points = drape ? unroll(mesh, cut, arm).filter(({ t, r }) => r < .125 && t > -reach && t < arm.cuff + .03) : [];
      const area = surface.around(points.map(v => v.i));
      return { points, ids: area.ids, saved: new Float32Array(3 * points.length), border: surface.around(area.points) };
    }
    function press(save = false) {
      to.copy(mesh.matrixWorld).invert();
      const state = drape?.measure(to, name => matrix(bones.indexOf(name)));
      const { points, saved } = region();
      pressed = false;
      if (save) held = false;
      if (!state || !points.length) return;
      pressed = true;
      held ||= save;
      surface.refresh();
      const { shell, blend, joint, axes } = state, a = position.array;
      const { P, N, from, step, rows, limbs, divide } = shell;
      for (let n = 0; n < points.length; n++) {
        const { i, t: t0, q: q0, turn, influence } = points[n], k = 3 * i;
        if (save) for (let c = 0; c < 3; c++) saved[3 * n + c] = a[k + c];
        p.fromArray(a, k).sub(arm.elbow);
        arm.frame(turn, along, across, front);
        const t = p.dot(along), x = p.dot(across), z = p.dot(front), r = hypot(x, z), angle = atan2(z, x);
        const f = clamp((t - from) / step, 1, rows - 2), beyond = t - from - f * step, g = (angle / (2 * PI) + 1) * around;
        const j0 = min(rows - 3, floor(f)), i0 = floor(g);
        cubic(f - j0, wu);
        cubic(g - i0, wv);
        let u = 0, v = 0, s = 0, nx = 0, ny = 0, nz = 0;
        for (let j = 0; j < 4; j++) {
          const row = (j0 - 1 + j) * around;
          for (let c = 0; c < 4; c++) {
            const w = wu[j] * wv[c], o = 3 * (row + (i0 - 1 + c) % around);
            u += w * P[o]; v += w * P[o + 1]; s += w * P[o + 2];
            nx += w * N[o]; ny += w * N[o + 1]; nz += w * N[o + 2];
          }
        }
        // Beyond either sewn edge the tube runs on straight.
        const limb = limbs[t > 0 ? 1 : 0], tau = abs(t), proud = r - drape.radius(t, angle);
        // Folds pressed into the cut flatten where the shell folds instead.
        const flat = 1 - .8 * smoothstep(sin(angle), -.4, .4) * (1 - smoothstep(tau, .06, .11));
        const lift = flat * proud / (hypot(nx, ny, nz) || 1);
        u += lift * nx + limb.sign * beyond * limb.C;
        v += lift * ny + beyond * limb.S;
        s += lift * nz;
        if (u > 0) {
          const gap = limb.sign * (v - divide(u, s)), clear = min(.0012, .2 * tau);
          if (gap < clear) v += limb.sign * (clear - gap);
        }
        q.copy(joint).addScaledVector(axes[0], u).addScaledVector(axes[1], v).addScaledVector(axes[2], s);
        surface.read(i, base, 0);
        surface.follow(stem[t > 0 ? 1 : 0], a[k], a[k + 1], a[k + 2], rigid);
        // Above the biceps the cap follows the helper bones. Add only the
        // displacement from the straight tube there, and none at the seam.
        const near = 1 - smoothstep(t0, -.62 * arm.upperLength, -.40 * arm.upperLength);
        // The front of the shoulder gives way to the cuff. The web under
        // the arm and the sewn cuff itself are left as they hang.
        const web = smoothstep(-cos(q0), -.2, .6) * smoothstep(-t0, .12, .20);
        const hold = blend * smoothstep(t0, -reach, -reach + .095) * smoothstep(influence, .5, .85) * (1 - web)
          * (1 - smoothstep(proud, .012, .045)) * (1 - smoothstep(t0, arm.cuff - .060, arm.cuff - .036));
        q.x += near * (base[0] - rigid[0]); q.y += near * (base[1] - rigid[1]); q.z += near * (base[2] - rigid[2]);
        surface.write(i, base[0] + hold * (q.x - base[0]), base[1] + hold * (q.y - base[1]), base[2] + hold * (q.z - base[2]));
      }
      position.needsUpdate = true;
    }
    // Motion adds folds and slides the cuff before draping again. Undo
    // only the drape, including when a skeleton driver changed the bend
    // without calling setPose.
    function release() {
      if (!held) return;
      const { ids, saved } = region(), a = position.array;
      for (let n = 0; n < ids.length; n++) for (let k = 0; k < 3; k++) a[3 * ids[n] + k] = saved[3 * n + k];
      position.needsUpdate = true;
    }
    return {
      ...arm, cut, press, release,
      get contact() { return region().ids; },
      get moved() { return pressed ? region().border : null; },
      shade() { if (pressed) surface.shade(region().border); },
    };
  }
  data = data.map(fit);
  return data;
}
