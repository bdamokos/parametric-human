import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { DOWN, X, Z } from '../math.mjs';
import { poseGrid } from '../shared/pose-grid.mjs';
import { radius, sleeveShell } from './sleeve-shell.mjs';

const { smoothstep, clamp, lerp } = MathUtils;
const { sin, cos, acos, abs, min, max, hypot, atan2, floor, PI, sqrt } = Math;
const DEG = PI / 180;

// Read the cut sleeve in its own coordinates: t from the elbow along the
// limb, q around it, and the share of the turn each section has made.
function unroll(mesh, cut, { side, elbow, frame }, least = .5) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const { bones } = mesh.skeleton;
  // The helper that takes half the turn of the shoulder belongs half to the chest.
  const limb = bones.map(b => !b.name.endsWith('_' + side) || !/^(clavicle|scapula|upperarm|lowerarm)_/.test(b.name) ? 0 : b.name.includes('_half_') ? .5 : 1);
  const lower = bones.findIndex(b => b.name === 'lowerarm_' + side);
  const p = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
  const out = [];
  for (let i = 0; i < position.count; i++) {
    p.fromArray(cut, 3 * i).sub(elbow);
    if (p.lengthSq() > .36 ** 2) continue;
    let turn = 0, influence = 0, chest = 1;
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j), weight = skinWeight.getComponent(i, j);
      if (bone === lower) turn += weight;
      influence += limb[bone] * weight;
      if (/^(upper|lower)arm_/.test(bones[bone].name) && limb[bone]) chest -= weight;
    }
    if (influence < least) continue;
    frame(turn, along, across, front);
    const t = p.dot(along), x = p.dot(across), z = p.dot(front);
    out.push({ i, t, turn, r: hypot(x, z), q: atan2(z, x), influence, chest });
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

// The bends at which the sleeve is solved, in degrees. Up to the first the
// cloth hangs as cut.
export const bends = [4, 18, 32, 46, 60, 74, 88, 102, 116, 130, 143, 154, 165];

// One solve per bend of the arm, shared by every layer sewn to it. The elbow
// is a hinge, so the folds depend on its angle alone.
export function elbowDrape({ bones }, arm, profile, fabric) {
  const { side, sign, axis, upper, cuff, upperLength, frame } = arm;
  const along = new Vector3(), across = new Vector3(), front = new Vector3();
  // Each limb in the pattern: along it from the joint, towards the crook and
  // along the hinge. The straight figure has both limbs hanging down.
  const hangs = [upper, axis].map(limb => new Quaternion().setFromUnitVectors(DOWN, limb)), straight = hangs[1].clone().invert();
  const bend = new Quaternion(), rest = new Quaternion();
  const limbs = [upper, axis].map((limb, turn) => {
    const hang = hangs[turn];
    const hinge = X.clone().applyQuaternion(hang).multiplyScalar(sign), inner = Z.clone().applyQuaternion(hang);
    frame(turn, along, across, front);
    return { roll: atan2(across.dot(inner), across.dot(hinge)), axes: [turn ? axis.clone() : upper.clone().negate(), inner, hinge] };
  });
  const roll = limbs.map(l => l.roll), shells = new Map();
  let solve;
  const joints = ['upperarm_', 'lowerarm_', 'hand_'].map(n => bones[n + side]);
  const at = (out, bone) => out.setFromMatrixPosition(bone.matrixWorld), a = new Vector3(), b = new Vector3(), c = new Vector3(), h = new Vector3();
  return {
    limbs, fill: profile.fill,
    radius: (t, q) => radius(profile, t, q),
    shell(degrees) {
      let shell = shells.get(degrees);
      if (!shell) {
        solve ??= sleeveShell(profile, { cuff, length: upperLength, seed: sign, fabric });
        shells.set(degrees, shell = solve((180 - degrees) * DEG / 2, roll));
      }
      return shell;
    },
    // Where the two limbs meet at some bend: the height above the middle of the
    // crook, by the distance out of it.
    divide(degrees) {
      const k = clamp(bends.findLastIndex(b => b <= degrees), 1, bends.length - 2), share = clamp((degrees - bends[k]) / (bends[k + 1] - bends[k]), 0, 1);
      const [below, above] = [k, k + 1].map(k => this.shell(bends[k]).divide);
      return out => lerp(below(out), above(out), share);
    },
    // How far the elbow is closed, in degrees. Rounded, so that a turned or
    // translated figure folds its sleeve exactly like one at the origin.
    bend() {
      at(c, joints[1]);
      at(a, joints[0]).sub(c);
      at(b, joints[2]).sub(c);
      return Math.round(1e3 * (180 - a.angleTo(b) / DEG)) / 1e3;
    },
    // How far the forearm rolls about its own axis, given its turn against the
    // upper arm in the pattern. The cloth at the elbow keeps to the hinge and
    // takes up that roll on the way to the cuff.
    roll(degrees, turn) {
      rest.copy(hangs[0]).multiply(bend.setFromAxisAngle(X, -degrees * DEG)).multiply(straight).invert().multiply(turn);
      const twist = 2 * atan2(rest.x * axis.x + rest.y * axis.y + rest.z * axis.z, rest.w);
      const roll = (twist - 2 * PI * Math.round(twist / (2 * PI))) * smoothstep(degrees, 20, 60);
      return abs(roll) < .05 ? 0 : roll;
    },
    // Where a driver swings the forearm out of the plane of the hinge, the
    // limbs meet on one side of the crook first. Fold the cloth for a closer
    // bend, so that it leaves them room there.
    closer(degrees, turn) {
      rest.copy(hangs[0]).multiply(bend.setFromAxisAngle(X, -degrees * DEG)).multiply(straight).invert().multiply(turn);
      const swing = 2 * acos(min(1, hypot(rest.x * axis.x + rest.y * axis.y + rest.z * axis.z, rest.w))) / DEG;
      return .5 * max(0, swing - 1) * smoothstep(degrees, 50, 85);
    },
  };
}

// Fix each vertex of a panel to the tube once, by its station, angle and
// height above the averaged cloth. At every solved bend, store how far the
// drape carries it from the skinned cut, in the frame of the limb it lies on.
// The chords of the coarse level need more room between the limbs.
// A pose then only blends those displacements.
export function elbowFit({ mesh, data }, drapes, level) {
  const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton;
  // The cut belongs to the pattern. The state immediately before
  // the drape can already include a seated lap or a raised shoulder.
  const cut = position.array.slice(), lit = normal.array.slice(), index = mesh.geometry.index.array;
  function fit(arm) {
    const drape = drapes[arm.side], reach = arm.upperLength + .03;
    const stem = ['upperarm_', 'lowerarm_'].map(name => bones.findIndex(b => b.name === name + arm.side));
    let patch, pressed = null, raised = 0;
    const share = i => {
      let w = 0;
      for (let j = 4 * i; j < 4 * i + 4; j++) if (skinIndex.array[j] === stem[1]) w += skinWeight.array[j];
      return w;
    };
    function hang() {
      const points = drape ? unroll(mesh, cut, arm, .01).filter(({ t, r }) => r < .15 && t > -reach - .03 && t < arm.cuff + .03) : [];
      // Those that turn with one limb alone need no correction for the blend.
      const other = ({ t, turn }) => t > 0 ? 1 - turn : turn;
      points.sort((a, b) => (other(a) > 1e-4) - (other(b) > 1e-4));
      const n = points.length, ids = Uint32Array.from(points, v => v.i), inner = new Uint8Array(position.count), faces = [];
      for (const i of ids) inner[i] = 1;
      for (let k = 0; k < index.length; k += 3) if (inner[index[k]] || inner[index[k + 1]] || inner[index[k + 2]]) faces.push(index[k], index[k + 1], index[k + 2]);
      patch = { ids, points, faces, mixed: points.findIndex(v => other(v) > 1e-4), other: Float32Array.from(points, other),
        near: Array.from(new Set(faces), i => [i, share(i)]), site: points.map(locate), cloth: new Float32Array(3 * n), light: new Float32Array(3 * n),
        cap: Float32Array.from(points, ({ t }) => 1 - smoothstep(t / arm.upperLength, -.8, -.5)), blend: new Float32Array(6 * n) };
      if (patch.mixed < 0) patch.mixed = n;
      const slack = new Map(patch.site.flatMap(({ hold }, j) => {
        const { i, t, q, influence } = points[j], w = t < -.1 ? .7 * (1 - smoothstep(hold, 0, .6)) * smoothstep(influence, .2, .4) : .25 * smoothstep(sin(q), 0, .5) * (1 - smoothstep(abs(t), .05, .07));
        return w > .01 ? [[i, [3 * i, w, 0]]] : [];
      }));
      const loose = new Map();
      for (let k = 0; k < faces.length; k += 3) for (let j = 0; j < 3; j++) {
        const a = min(faces[k + j], faces[k + (j + 1) % 3]), b = max(faces[k + j], faces[k + (j + 1) % 3]);
        if (slack.has(a) || slack.has(b)) loose.set(a * position.count + b, [3 * a, 3 * b]);
      }
      for (const [a, b] of loose.values()) for (const k of [a, b]) if (slack.has(k / 3)) slack.get(k / 3)[2]++;
      patch.loose = [...loose.values()];
      patch.slack = [...slack.values()].filter(v => v[2]);
      patch.grid = poseGrid([bends], ([degrees]) => shape(degrees));
      return patch;
    }
    const region = () => patch ?? hang();
    function locate({ t, r, q, influence }) {
      const proud = r - drape.radius(t, q);
      return { proud,
        // Folds pressed into the cut flatten where the shell folds instead,
        // and the filling where the point of the elbow stretches it.
        flat: lerp(.45 + .5 * drape.fill, .85, smoothstep(sin(q), -.4, .4)) * (1 - smoothstep(abs(t), .08, .15)),
        // The cap, the web under the arm and the sewn cuff stay as they hang.
        hold: smoothstep(t, -reach + .05, -reach + .175) * smoothstep(influence, .5, 1) * (1 - smoothstep(r, .10, .125))
          * (1 - smoothstep(proud, .012, .045)) * (1 - smoothstep(t, arm.cuff - .060, arm.cuff - .036)),
        // Above the biceps the cap gives way to the forearm, but not at the seam.
        give: smoothstep(influence, 0, .3) * (1 - smoothstep(r, .10, .15)) * smoothstep(t, -reach - .03, -reach + .03) };
    }
    // The drape at one solved bend, as displacements and turns of the normal.
    function shape(degrees) {
      const { points, faces, near, site, ids } = patch, n = points.length, out = new Float32Array(6 * n);
      if (degrees === bends[0]) return out;
      const { P, N, M, rows, from, step, limbs: [{ C, S, T }], divide } = drape.shell(degrees);
      const [U, L] = drape.limbs, engaged = smoothstep(degrees, 5, 50);
      const half = [U.axes, L.axes], E = arm.elbow, [A, W, H] = U.axes, mirrored = Math.sign(A.clone().cross(W).dot(H));
      // Skin a point or a direction of the cut in the plane of the elbow.
      const posed = new Float64Array(3 * position.count), sums = new Float64Array(3 * position.count), moves = new Float64Array(3 * position.count);
      function skin(x, y, z, w, to, k) {
        to[k] = to[k + 1] = to[k + 2] = 0;
        for (let turn = 0; turn < 2; turn++) {
          const m = turn ? w : 1 - w, sg = turn ? 1 : -1;
          if (!m) continue;
          const [A, W, H] = half[turn], a = x * A.x + y * A.y + z * A.z, c = x * W.x + y * W.y + z * W.z;
          to[k] += m * (a * C + c * S); to[k + 1] += m * sg * (a * S - c * C); to[k + 2] += m * (x * H.x + y * H.y + z * H.z);
        }
      }
      function store(turn, u, v, s, k) {
        const [A, W, H] = half[turn], sg = turn ? 1 : -1, a = u * C + sg * v * S, c = u * S - sg * v * C;
        out[k] = a * A.x + c * W.x + s * H.x; out[k + 1] = a * A.y + c * W.y + s * H.y; out[k + 2] = a * A.z + c * W.z + s * H.z;
      }
      for (const [i, w] of near) skin(cut[3 * i] - E.x, cut[3 * i + 1] - E.y, cut[3 * i + 2] - E.z, w, posed, 3 * i);
      const row = new Float64Array(4), column = new Float64Array(4);
      for (let j = 0; j < n; j++) {
        const { i, t, q } = points[j], { proud, flat, hold, give } = site[j], k = 3 * i;
        const f = clamp((t - from) / step, 1, rows - 2), g = (q / (2 * PI) + 1) * M, j0 = min(rows - 3, floor(f)), i0 = floor(g);
        cubic(f - j0, row, 0);
        cubic(g - i0, column, 0);
        let u = 0, v = 0, s = 0, nx = 0, ny = 0, nz = 0;
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
          const w = row[y] * column[x], e = 3 * ((j0 - 1 + y) * M + (i0 - 1 + x) % M);
          u += w * P[e]; v += w * P[e + 1]; s += w * P[e + 2];
          nx += w * N[e]; ny += w * N[e + 1]; nz += w * N[e + 2];
        }
        // Beyond either sewn edge the tube runs on straight.
        const sg = t > 0 ? 1 : -1, beyond = t - from - f * step, lift = proud * (1 - engaged * flat) / (hypot(nx, ny, nz) || 1);
        const held = engaged * hold, x = posed[k], y = posed[k + 1], z = posed[k + 2];
        u = lerp(x, u + lift * nx + sg * beyond * C, held);
        v = lerp(y, v + lift * ny + beyond * S, held);
        s = lerp(z, s + lift * nz, held);
        // Meet the other limb last. Where the drape is blended out the cloth
        // gives way over a depth, and keeps its order however far it is
        // pushed. It clears the round of the forearm, and only the wrist
        // past the end of the sleeve. The sewn cuff keeps its shape.
        if (u > 0) {
          const soften = t > 0 ? 0 : (1 - hold) * smoothstep(u, .05, .12), soft = .025 * soften;
          const room = soften * (6 * s * s + smoothstep(u, arm.cuff, arm.cuff + .05) * max(0, u * T - .015));
          const gap = sg * (v - divide(u) - room), clear = min(level ? .0035 : .0018, .2 * abs(t));
          const away = soft > 1e-6 ? (gap + sqrt((gap - clear) ** 2 + 4 * soft * soft) + clear) / 2 : max(gap, clear);
          v += sg * (away - gap) * engaged * (t > 0 ? hold : give);
        }
        moves[k] = u - x; moves[k + 1] = v - y; moves[k + 2] = s - z;
      }
      // Towards the armhole the cloth hardly bends. Even out its moves there,
      // and a little in the crook, where a crease can be finer than the cut.
      for (let pass = 0; pass < 16; pass++) {
        sums.fill(0);
        for (const [a, b] of patch.loose) for (let c = 0; c < 3; c++) {
          sums[a + c] += moves[b + c];
          sums[b + c] += moves[a + c];
        }
        for (const [k, w, count] of patch.slack) for (let c = 0; c < 3; c++) moves[k + c] += w * (sums[k + c] / count - moves[k + c]);
      }
      // Under a hanging arm the chest stays as cut, and the arm need not
      // settle against it again.
      const still = 1 - smoothstep(degrees, 32, 60);
      for (let j = 0; j < n; j++) {
        const { i, t, chest } = points[j], k = 3 * i, move = 1 - still * smoothstep(chest, 0, .3);
        for (let c = k; c < k + 3; c++) moves[c] *= move;
        store(t > 0 ? 1 : 0, moves[k], moves[k + 1], moves[k + 2], 6 * j);
        for (let c = k; c < k + 3; c++) posed[c] += moves[c];
      }
      sums.fill(0);
      for (let k = 0; k < faces.length; k += 3) {
        const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
        const ax = posed[a] - posed[b], ay = posed[a + 1] - posed[b + 1], az = posed[a + 2] - posed[b + 2];
        const cx = posed[c] - posed[b], cy = posed[c + 1] - posed[b + 1], cz = posed[c + 2] - posed[b + 2];
        const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
        for (const e of [a, b, c]) { sums[e] += x; sums[e + 1] += y; sums[e + 2] += z; }
      }
      const to = new Float64Array(3);
      for (let j = 0; j < n; j++) {
        const { i, t, turn } = points[j], k = 3 * i, l = mirrored / (hypot(sums[k], sums[k + 1], sums[k + 2]) || 1);
        skin(lit[k], lit[k + 1], lit[k + 2], turn, to, 0);
        const w = engaged * max(smoothstep(site[j].hold, 0, .3), smoothstep(hypot(out[6 * j], out[6 * j + 1], out[6 * j + 2]), 0, .002));
        store(t > 0 ? 1 : 0, w * (l * sums[k] - to[0]), w * (l * sums[k + 1] - to[1]), w * (l * sums[k + 2] - to[2]), 6 * j + 3);
      }
      return out;
    }
    const m = new Matrix4(), low = new Matrix4(), spin = new Quaternion(), untwist = new Quaternion(), part = new Vector3(), whole = new Vector3();
    // Undo the skinning blend on a displacement that belongs to one limb. The
    // blend of two turns about one axis is a turn and a shrink about it.
    function carry(D) {
      const { ids, mixed, other, points, cloth, light } = patch, a = position.array, b = normal.array;
      for (let j = 0, o = 0; j < mixed; j++, o += 6) {
        const k = 3 * ids[j], e = 3 * j;
        a[k] = cloth[e] + D[o]; a[k + 1] = cloth[e + 1] + D[o + 1]; a[k + 2] = cloth[e + 2] + D[o + 2];
        b[k] = light[e] + D[o + 3]; b[k + 1] = light[e + 1] + D[o + 4]; b[k + 2] = light[e + 2] + D[o + 5];
      }
      const half = hypot(spin.x, spin.y, spin.z) || 1, X = spin.x / half, Y = spin.y / half, Z = spin.z / half;
      const cosine = 1 - 2 * half * half, sine = 2 * half * spin.w;
      for (let j = mixed, o = 6 * mixed; j < ids.length; j++, o += 6) {
        const k = 3 * ids[j], e = 3 * j, w = other[j], sg = points[j].t > 0 ? -1 : 1;
        let c = 1 - w + w * cosine, s = sg * w * sine;
        const r = 1 / max(.004, c * c + s * s);
        c *= r; s *= r;
        let x = D[o], y = D[o + 1], z = D[o + 2], p = (1 - c) * (x * X + y * Y + z * Z);
        a[k] = cloth[e] + c * x + p * X - s * (Y * z - Z * y);
        a[k + 1] = cloth[e + 1] + c * y + p * Y - s * (Z * x - X * z);
        a[k + 2] = cloth[e + 2] + c * z + p * Z - s * (X * y - Y * x);
        x = D[o + 3]; y = D[o + 4]; z = D[o + 5]; p = (1 - c) * (x * X + y * Y + z * Z);
        b[k] = light[e] + c * x + p * X - s * (Y * z - Z * y);
        b[k + 1] = light[e + 1] + c * y + p * Y - s * (Z * x - X * z);
        b[k + 2] = light[e + 2] + c * z + p * Z - s * (X * y - Y * x);
      }
      position.needsUpdate = normal.needsUpdate = true;
    }
    // Where the forearm rolls, first take that roll out of the cloth, all of
    // it at the elbow and none at the cuff.
    function unwind(D, roll) {
      const { ids, points } = patch, E = arm.elbow, hinged = spin.clone().multiply(untwist.setFromAxisAngle(arm.axis, -roll)), back = hinged.clone().invert();
      const loose = spin.clone().invert();
      for (let j = 0, o = 0; j < ids.length; j++, o += 6) {
        const { t, turn } = points[j], k = 3 * ids[j];
        if (t <= 0 && !turn) continue;
        if (t > 0) untwist.setFromAxisAngle(arm.axis, -roll * (1 - smoothstep(t, .01, .85 * arm.cuff)));
        for (const [from, off, x, y, z] of [[cut, o, E.x, E.y, E.z], [lit, o + 3, 0, 0, 0]]) {
          part.set(from[k] - x, from[k + 1] - y, from[k + 2] - z);
          const px = part.x, py = part.y, pz = part.z;
          // The skinned point as it is and as it would be without the roll.
          whole.copy(part).applyQuaternion(spin).multiplyScalar(turn);
          whole.x += (1 - turn) * px; whole.y += (1 - turn) * py; whole.z += (1 - turn) * pz;
          part.applyQuaternion(hinged).multiplyScalar(turn);
          part.x += (1 - turn) * px; part.y += (1 - turn) * py; part.z += (1 - turn) * pz;
          if (t > 0) {
            part.applyQuaternion(back);
            part.x += D[off]; part.y += D[off + 1]; part.z += D[off + 2];
            part.applyQuaternion(untwist);
            whole.applyQuaternion(loose);
            D[off] = part.x - whole.x; D[off + 1] = part.y - whole.y; D[off + 2] = part.z - whole.z;
          } else {
            D[off] += part.x - whole.x; D[off + 1] += part.y - whole.y; D[off + 2] += part.z - whole.z;
          }
        }
      }
    }
    // Put the drape for the present bend on the cloth as the shoulder left it.
    // Returns that bend, unless the cloth already takes it.
    function press() {
      const { grid, blend, ids, cap } = region(), degrees = ids.length ? max(drape.bend(), bends[0]) : bends[0];
      if (degrees === pressed) return pressed;
      if (degrees > bends[0]) {
        m.multiplyMatrices(bones[stem[0]].matrixWorld, boneInverses[stem[0]]).invert();
        low.multiplyMatrices(bones[stem[1]].matrixWorld, boneInverses[stem[1]]).premultiply(m);
        spin.setFromRotationMatrix(m.extractRotation(low));
        for (const k of ['x', 'y', 'z', 'w']) spin[k] = Math.round(spin[k] * 1e5) / 1e5;
        const roll = drape.roll(degrees, spin);
        grid.blend([degrees + drape.closer(degrees, spin)], blend);
        // On a raised arm the shoulder has laid the upper sleeve anew, and
        // makes room for the forearm itself.
        if (raised) for (let j = 0; j < cap.length; j++) if (cap[j]) for (let k = 6 * j; k < 6 * j + 6; k++) blend[k] *= 1 - raised * cap[j];
        if (roll) unwind(blend, roll);
        carry(blend);
      } else restore();
      return degrees;
    }
    function restore() {
      const { ids, cloth, light } = patch, a = position.array, b = normal.array;
      for (let j = 0, e = 0; j < ids.length; j++, e += 3) {
        const k = 3 * ids[j];
        a[k] = cloth[e]; a[k + 1] = cloth[e + 1]; a[k + 2] = cloth[e + 2];
        b[k] = light[e]; b[k + 1] = light[e + 1]; b[k + 2] = light[e + 2];
      }
      position.needsUpdate = normal.needsUpdate = true;
    }
    return {
      ...arm, cut,
      // A skeleton driver can change the bend without calling setPose. Motion
      // undoes this before the next pose, so the fitted bend stays on record.
      press() { if (pressed !== null) press(); },
      hang(lift) {
        raised = lift;
        const { ids, cloth, light } = region(), a = position.array, b = normal.array;
        for (let j = 0, e = 0; j < ids.length; j++, e += 3) {
          const k = 3 * ids[j];
          cloth[e] = a[k]; cloth[e + 1] = a[k + 1]; cloth[e + 2] = a[k + 2];
          light[e] = b[k]; light[e + 1] = b[k + 1]; light[e + 2] = b[k + 2];
        }
        pressed = bends[0];
        pressed = press();
      },
      release() {
        if (pressed !== null) restore();
        pressed = null;
      },
      // Where the limbs meet in the present bend.
      divide: () => drape?.divide(drape.bend()),
      // Solve every bend before an arm comes to it, one at a time.
      *ahead() { yield* region().grid.ahead([drape.bend()]); },
      get contact() { return region().ids; },
    };
  }
  return data.map(fit);
}
