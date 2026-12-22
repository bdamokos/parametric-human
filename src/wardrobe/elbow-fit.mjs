import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { around, radius, sleeveShell } from './sleeve-shell.mjs';

const { smoothstep, clamp, lerp } = MathUtils;
const { sin, cos, abs, min, max, hypot, atan2, floor, PI, sqrt } = Math;

// The part of the lag in roll, from the top of the arm to the elbow, that the
// cloth on each joint keeps.
const late = { upperarm_half: 1, upperarm_twist_01: 1, upperarm_twist_02: .5 };

// Read the cut sleeve in its own coordinates: t from the elbow along the
// limb, q around it, and the share of the turn each section has made.
function unroll(mesh, cut, { side, elbow, frame }, least = .5) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const { bones } = mesh.skeleton;
  const limb = bones.map(b => b.name.endsWith('_' + side) && /^(clavicle|scapula|upperarm|lowerarm)_/.test(b.name));
  const lower = bones.findIndex(b => b.name === 'lowerarm_' + side);
  const behind = bones.map(b => b.name.endsWith('_' + side) && late[b.name.slice(0, -2)] || 0);
  const p = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
  const out = [];
  for (let i = 0; i < position.count; i++) {
    p.fromArray(cut, 3 * i).sub(elbow);
    if (p.lengthSq() > .36 ** 2) continue;
    let turn = 0, influence = 0, lag = 0;
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j), weight = skinWeight.getComponent(i, j);
      if (bone === lower) turn += weight;
      if (limb[bone]) influence += weight;
      lag += behind[bone] * weight;
    }
    if (influence < least) continue;
    frame(turn, along, across, front);
    const t = p.dot(along), x = p.dot(across), z = p.dot(front);
    out.push({ i, t, turn, r: hypot(x, z), q: atan2(z, x), influence, lag });
  }
  return out;
}

// Average the folds out of the cut. Keep its taper, and the offset of a
// padded sleeve from the bone, as harmonics round regular stations. fill
// tells quilting, which stands proud of that average, from plain cloth.
export function sleeveProfile(mesh, cut, arm) {
  const from = -arm.upperLength - .02, step = .014, sectors = 12;
  const n = Math.ceil((arm.cuff - from) / step) + 1;
  const bins = Array.from({ length: n }, () => Array.from({ length: sectors }, () => [0, 0]));
  const points = unroll(mesh, cut, arm);
  for (const { t, r, q } of points) {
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
  let proud = 0, count = 0;
  for (const { t, r, q } of points) {
    if (abs(t) > .06 || sin(q) > -.3) continue;
    proud += (r - radius({ from, step, rows }, t, q)) ** 2;
    count++;
  }
  return { from, step, rows, fill: count ? smoothstep(sqrt(proud / count), .0014, .0022) : 0 };
}

// A cubic through the points of the shell, so that a fold keeps its full
// height and cloth resting on cloth stays flat.
function cubic(f, out, o) {
  const g = 1 - f;
  out[o] = -.5 * f * g * g;
  out[o + 1] = 1 + f * f * (1.5 * f - 2.5);
  out[o + 2] = 1 + g * g * (1.5 * g - 2.5);
  out[o + 3] = -.5 * g * f * f;
}

const at = (out, bone, to) => out.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(to);

// One solve per bend of the arm, shared by every layer sewn to it.
export function elbowDrape({ bones }, arm, profile) {
  const { side, sign, cuff, upperLength, frame } = arm;
  const upper = bones['upperarm_' + side], lower = bones['lowerarm_' + side], hand = bones['hand_' + side];
  const a = new Vector3(), b = new Vector3(), hinge = new Vector3(), into = new Vector3();
  const along = new Vector3(), across = new Vector3(), front = new Vector3();
  const solve = sleeveShell(profile, { cuff, length: upperLength, seed: sign });
  const turned = new Quaternion(), held = new Quaternion(), rotation = new Matrix4();
  let key, shell;
  return {
    fill: profile.fill,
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
      // The upper sleeve rolls less than the bone. Turn from the shoulder's
      // end of the arm to the bone, about the limb.
      const slow = bones['upperarm_twist_01_' + side];
      let lag = 0;
      if (slow) {
        turned.setFromRotationMatrix(rotation.extractRotation(bind(upper)));
        held.setFromRotationMatrix(rotation.extractRotation(bind(slow))).invert();
        turned.multiply(held);
        lag = 2 * atan2(turned.x * a.x + turned.y * a.y + turned.z * a.z, turned.w);
        lag = Math.round((lag - 2 * PI * Math.round(lag / (2 * PI))) * 1e5) / 1e5;
      }
      // Round off the bend, so that a turned or translated figure folds
      // its sleeve exactly like one at the origin.
      const next = [half, ...roll].map(x => Math.round(x * 1e5) / 1e5);
      if (next.some((x, i) => x !== key?.[i])) {
        key = next;
        shell = solve(key[0], key.slice(1));
      }
      return { shell, blend, joint, axes: [into.clone(), v, hinge.clone()], half, lag, top: a };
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
    const p = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
    const base = new Float64Array(3), rigid = new Float64Array(3);
    const matrix = i => new Matrix4().multiplyMatrices(bones[i].matrixWorld, mesh.skeleton.boneInverses[i])
      .premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
    let patch, pressed = false, held = false;
    arm.frame(0, along, across, front);
    const sense = Math.sign(p.crossVectors(across, front).dot(along));
    const region = () => patch ??= hang();
    function hang() {
      const points = drape ? unroll(mesh, cut, arm, .01).filter(({ t, r }) => r < .15 && t > -reach - .03 && t < arm.cuff + .03) : [];
      const area = surface.around(points.map(v => v.i));
      return { points, ids: area.ids, saved: new Float32Array(3 * points.length), site: new Float64Array(16 * points.length),
        last: new Float32Array(3 * points.length).fill(NaN), border: surface.around(area.points) };
    }
    // Where a vertex sits on the shell. Keep this until the cut moves.
    function locate(n, { from, step, rows }) {
      const { i, t: t0, r: r0, turn, influence } = patch.points[n], k = 3 * i, o = 16 * n, a = position.array;
      const { site, last } = patch;
      p.set(last[3 * n] = a[k], last[3 * n + 1] = a[k + 1], last[3 * n + 2] = a[k + 2]).sub(arm.elbow);
      arm.frame(turn, along, across, front);
      const t = p.dot(along), x = p.dot(across), z = p.dot(front), angle = atan2(z, x), proud = hypot(x, z) - drape.radius(t, angle);
      const f = clamp((t - from) / step, 1, rows - 2), g = (angle / (2 * PI) + 1) * around, j0 = min(rows - 3, floor(f));
      site[o] = t; site[o + 1] = j0; site[o + 2] = g; site[o + 3] = t - from - f * step;
      cubic(f - j0, site, o + 7);
      cubic(g - floor(g), site, o + 11);
      // Folds pressed into the cut flatten where the shell folds instead,
      // and the filling where the point of the elbow stretches it.
      site[o + 4] = proud * (1 - lerp(.45 + .5 * drape.fill, .8, smoothstep(sin(angle), -.4, .4)) * (1 - smoothstep(abs(t), .06, .11)));
      // The cap, the web under the arm and the sewn cuff stay as they hang.
      site[o + 5] = smoothstep(t0, -reach + .05, -reach + .175) * smoothstep(influence, .5, 1) * (1 - smoothstep(r0, .10, .125))
        * (1 - smoothstep(proud, .012, .045)) * (1 - smoothstep(t0, arm.cuff - .060, arm.cuff - .036));
      // Above the biceps the cap follows the helper bones. Add only the
      // displacement from the straight tube there, and none at the seam.
      site[o + 15] = smoothstep(influence, 0, .3) * (1 - smoothstep(r0, .10, .15)) * smoothstep(t0, -reach - .03, -reach + .03);
      site[o + 6] = 1 - smoothstep(t0, -.70 * arm.upperLength, -.24 * arm.upperLength);
    }
    function press(save = false) {
      to.copy(mesh.matrixWorld).invert();
      const state = drape?.measure(to, name => matrix(bones.indexOf(name)));
      const { points, saved, site, last } = region();
      pressed = false;
      if (save) held = false;
      if (!state || !points.length) return;
      pressed = true;
      held ||= save;
      surface.refresh();
      const { shell, blend, joint, axes: [A, B, H], lag, top } = state, a = position.array;
      const { P, N, limbs, divide } = shell;
      for (let n = 0; n < points.length; n++) {
        const point = points[n], { i, t: t0 } = point, k = 3 * i, o = 16 * n;
        if (save) for (let c = 0; c < 3; c++) saved[3 * n + c] = a[k + c];
        if (a[k] !== last[3 * n] || a[k + 1] !== last[3 * n + 1] || a[k + 2] !== last[3 * n + 2]) locate(n, shell);
        const t = site[o], tau = abs(t), j0 = site[o + 1] | 0, beyond = site[o + 3], slow = point.lag * lag;
        // Cloth that rolls less than the bone lies further round the tube.
        const g = site[o + 2] + (1 + sense * slow / (2 * PI)) * around, i0 = floor(g);
        if (point.lag) cubic(g - i0, site, o + 11);
        const lift = site[o + 4], hold = blend * site[o + 5], near = site[o + 6];
        let u = 0, v = 0, s = 0, nx = 0, ny = 0, nz = 0;
        for (let j = 0; j < 4; j++) {
          const row = (j0 - 1 + j) * around;
          for (let c = 0; c < 4; c++) {
            const w = site[o + 7 + j] * site[o + 11 + c], e = 3 * (row + (i0 - 1 + c) % around);
            u += w * P[e]; v += w * P[e + 1]; s += w * P[e + 2];
            nx += w * N[e]; ny += w * N[e + 1]; nz += w * N[e + 2];
          }
        }
        // Beyond either sewn edge the tube runs on straight.
        const limb = limbs[t > 0 ? 1 : 0], out = lift / (hypot(nx, ny, nz) || 1);
        u += out * nx + limb.sign * beyond * limb.C;
        v += out * ny + beyond * limb.S;
        s += out * nz;
        surface.read(i, base, 0);
        surface.follow(stem[t > 0 ? 1 : 0], a[k], a[k + 1], a[k + 2], rigid);
        if (slow) {
          // Keep what the cap adds to the bone. The roll is in the tube already.
          p.fromArray(rigid).sub(joint).applyAxisAngle(top, -slow).add(joint).toArray(rigid);
        }
        const x = base[0] - joint.x, y = base[1] - joint.y, z = base[2] - joint.z;
        const dx = near * (base[0] - rigid[0]), dy = near * (base[1] - rigid[1]), dz = near * (base[2] - rigid[2]);
        u = lerp(x * A.x + y * A.y + z * A.z, u + dx * A.x + dy * A.y + dz * A.z, hold);
        v = lerp(x * B.x + y * B.y + z * B.z, v + dx * B.x + dy * B.y + dz * B.z, hold);
        s = lerp(x * H.x + y * H.y + z * H.z, s + dx * H.x + dy * H.y + dz * H.z, hold);
        // Meet the other limb last. Where the drape is blended out the cloth
        // gives way over a depth, and keeps its order however far it is
        // pushed. It clears the round of the forearm, and only the wrist
        // past the end of the sleeve. The sewn cuff keeps its shape.
        if (u > 0) {
          const give = t > 0 ? 0 : (1 - site[o + 5]) * smoothstep(u, .05, .12), soft = .025 * give;
          const room = give * (6 * s * s + smoothstep(u, arm.cuff, arm.cuff + .05) * max(0, u * limb.T - .015));
          const gap = limb.sign * (v - divide(u, s) - room), clear = min(.0018, .2 * tau);
          const away = soft > 1e-6 ? (gap + sqrt((gap - clear) ** 2 + 4 * soft * soft) + clear) / 2 : max(gap, clear);
          v += limb.sign * (away - gap) * (t > 0 ? hold : blend * site[o + 15]);
        }
        surface.write(i, joint.x + u * A.x + v * B.x + s * H.x, joint.y + u * A.y + v * B.y + s * H.y, joint.z + u * A.z + v * B.z + s * H.z);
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
