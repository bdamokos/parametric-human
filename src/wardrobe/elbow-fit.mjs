import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { DOWN, X, Z } from '../math.mjs';
import { finish, incomplete, poseGrid } from '../shared/pose-grid.mjs';
import { clothTurn, forearmTwists } from '../shared/helpers.mjs';
import { forearmShares } from './sleeve-pattern.mjs';
import { foldRelaxation } from './fold-relax.mjs';
import { divide, drapeOver, radius, site, sleeveCrew, sleeveShell } from './sleeve-shell.mjs';

const { smoothstep, clamp, lerp } = MathUtils;
const { sin, cos, acos, abs, min, max, hypot, atan2, floor, PI, sqrt } = Math;
const DEG = PI / 180;

// Read the cut sleeve in its own coordinates: t from the elbow along the
// limb, q around it, and the share of the turn each section has made. In short
// steps.
function* unroll(mesh, cut, { side, elbow, frame }, least = .5) {
  const { position, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
  const { bones } = mesh.skeleton;
  // The helper that takes half the turn of the shoulder belongs half to the chest, and that of the wrist half to the hand.
  const limb = bones.map(b => !b.name.endsWith('_' + side) || !/^(clavicle|scapula|upperarm|lowerarm|hand_half)_/.test(b.name) ? 0 : /^(upperarm|hand)_half_/.test(b.name) ? .5 : 1);
  const lower = forearmShares(bones), arm = bones.map((b, j) => /^(upper|lower)arm_/.test(b.name) && limb[j] > 0);
  const p = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
  const out = [];
  for (let i = 0, k = 0; i < position.count; i++, k += 3) {
    if (i % 8000 === 7999) yield;
    p.set(cut[k] - elbow.x, cut[k + 1] - elbow.y, cut[k + 2] - elbow.z);
    if (p.lengthSq() > .36 ** 2) continue;
    let turn = 0, influence = 0, chest = 1;
    for (let j = 4 * i; j < 4 * i + 4; j++) {
      const bone = joints[j], weight = weights[j];
      turn += lower[bone] * weight;
      influence += limb[bone] * weight;
      if (arm[bone]) chest -= weight;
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
  const points = finish(unroll(mesh, cut, arm));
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
  const cutting = { cuff, length: upperLength, seed: sign, fabric }, roll = limbs.map(l => l.roll);
  let solve;
  const shells = poseGrid([bends], function* ([degrees]) {
    const half = (180 - degrees) * DEG / 2, solved = yield* sleeveCrew.ask({ sleeve: { profile, cut: cutting, half, roll } });
    if (solved) return solved;
    yield;
    return (solve ??= sleeveShell(profile, cutting))(half, roll);
  });
  // Nothing while somebody only asks what is missing.
  function shell(degrees) {
    let found;
    shells.around([degrees], solved => { found = solved; }, 1);
    return found;
  }
  const joints = ['upperarm_', 'lowerarm_', 'hand_'].map(n => bones[n + side]);
  const at = (out, bone) => out.setFromMatrixPosition(bone.matrixWorld), a = new Vector3(), b = new Vector3(), c = new Vector3(), h = new Vector3();
  return {
    limbs, fill: profile.fill,
    radius: (t, q) => radius(profile, t, q),
    // The sleeve at one of the bends, in short steps.
    * shell(degrees) {
      yield* shells.ready([degrees]);
      return shell(degrees);
    },
    // Where the two limbs meet at some bend: the height above the middle of the
    // crook, by the distance out of it.
    divide(degrees) {
      const k = clamp(bends.findLastIndex(b => b <= degrees), 1, bends.length - 2), share = clamp((degrees - bends[k]) / (bends[k + 1] - bends[k]), 0, 1);
      const [below, above] = [k, k + 1].map(k => shell(bends[k])?.press);
      return below === undefined || above === undefined ? null : out => lerp(divide(below, out), divide(above, out), share);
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
// A pose then only blends those displacements.
export function elbowFit({ mesh, data }, drapes, level, room) {
  const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton;
  // The cut belongs to the pattern. The state immediately before
  // the drape can already include a seated lap or a raised shoulder.
  const cut = position.array.slice(), lit = normal.array.slice(), index = mesh.geometry.index.array;
  function fit(arm) {
    const drape = drapes[arm.side], reach = arm.upperLength + .03;
    const stem = ['upperarm_', 'lowerarm_', 'hand_'].map(name => bones.findIndex(b => b.name === name + arm.side));
    // The cloth is folded without the turn of the palm. The twist joints put it back on the way to the cuff.
    const twists = forearmTwists(arm.side).map(name => bones.findIndex(b => b.name === name)), forearm = [...twists, stem[1], stem[2]];
    stem[1] = twists[0];
    let patch, pressed = null, raised = 0;
    // The stitches round the elbow, and what the solver needs to know of them.
    function* cutOut() {
      const points = drape ? (yield* unroll(mesh, cut, arm, .01)).filter(({ t, r }) => r < .15 && t > -reach - .03 && t < arm.cuff + .03) : [];
      yield;
      // Those that turn with one limb alone need no correction for the blend.
      const other = ({ t, turn }) => t > 0 ? 1 - turn : turn;
      points.sort((a, b) => (other(a) > 1e-4) - (other(b) > 1e-4));
      const n = points.length, ids = Uint32Array.from(points, v => v.i), mixed = points.findIndex(v => other(v) > 1e-4);
      // The faces round them, with their corners in a list of their own.
      const inner = new Uint8Array(position.count), place = new Int32Array(position.count).fill(-1), corners = [], faces = [];
      const own = i => place[i] < 0 ? place[i] = corners.push(i) - 1 : place[i];
      for (const i of ids) inner[i] = 1;
      for (let k = 0; k < index.length; k += 3) if (inner[index[k]] || inner[index[k + 1]] || inner[index[k + 2]]) faces.push(own(index[k]), own(index[k + 1]), own(index[k + 2]));
      yield;
      const shaded = corners.length, sites = new Float64Array(site * n), slack = new Map();
      points.forEach(({ i, t, r, q, turn, influence, chest }, j) => {
        const proud = r - drape.radius(t, q);
        // Folds pressed into the cut flatten where the shell folds instead,
        // and the filling where the point of the elbow stretches it.
        const flat = lerp(.45 + .5 * drape.fill, .85, smoothstep(sin(q), -.4, .4)) * (1 - smoothstep(abs(t), .08, .15));
        // The cap, the web under the arm and the sewn cuff stay as they hang.
        const hold = smoothstep(t, -reach + .05, -reach + .175) * smoothstep(influence, .5, 1) * (1 - smoothstep(r, .10, .125))
          * (1 - smoothstep(proud, .012, .045)) * (1 - smoothstep(t, arm.cuff - .060, arm.cuff - .036));
        // Above the biceps the cap gives way to the forearm, but not at the seam.
        const give = smoothstep(influence, 0, .3) * (1 - smoothstep(r, .10, .15)) * smoothstep(t, -reach - .03, -reach + .03);
        const w = t < -.1 ? .7 * (1 - smoothstep(hold, 0, .6)) * smoothstep(influence, .2, .4) : .25 * smoothstep(sin(q), 0, .5) * (1 - smoothstep(abs(t), .05, .07));
        sites.set([t, q, proud, turn, chest, flat, hold, give], site * j);
        if (w > .01) slack.set(own(i), [3 * own(i), w, 0]);
      });
      yield;
      const count = corners.length, loose = new Map();
      for (let k = 0; k < faces.length; k += 3) for (let j = 0; j < 3; j++) {
        const v = faces[k + j], w = faces[k + (j + 1) % 3];
        if (!slack.has(v) && !slack.has(w)) continue;
        const [a, b] = corners[v] < corners[w] ? [v, w] : [w, v];
        loose.set(a * count + b, [3 * a, 3 * b]);
      }
      for (const thread of loose.values()) for (const k of thread) if (slack.has(k / 3)) slack.get(k / 3)[2]++;
      yield;
      const E = arm.elbow, axes = drape ? drape.limbs.flatMap(limb => limb.axes) : [], away = [E.x, E.y, E.z];
      const net = drape && { sites, own: Int32Array.from(ids, i => place[i]), axes: Float64Array.from(axes.flatMap(v => v.toArray())), mirrored: Math.sign(axes[0].clone().cross(axes[1]).dot(axes[2])), cuff: arm.cuff, coarse: Boolean(level),
        cut: Float64Array.from({ length: 3 * count }, (_, k) => cut[3 * corners[floor(k / 3)] + k % 3] - away[k % 3]), lit: Float32Array.from({ length: 3 * count }, (_, k) => lit[3 * corners[floor(k / 3)] + k % 3]),
        share: Float64Array.from(corners, (i, v) => {
          if (v >= shaded) return -1;
          let w = 0;
          for (let j = 4 * i; j < 4 * i + 4; j++) if (forearm.includes(skinIndex.array[j])) w += skinWeight.array[j];
          return w;
        }),
        faces: Uint32Array.from(faces), threads: Uint32Array.from([...loose.values()].flat()), slack: Float64Array.from([...slack.values()].filter(v => v[2]).flat()) };
      return { ids, net, mixed: mixed < 0 ? n : mixed, other: Float32Array.from(points, other), along: Float64Array.from(points, v => v.t), turn: Float64Array.from(points, v => v.turn),
        cloth: new Float32Array(3 * n), light: new Float32Array(3 * n), cap: Float32Array.from(points, ({ t }) => 1 - smoothstep(t / arm.upperLength, -.8, -.5)), blend: new Float32Array(6 * n) };
    }
    const patches = poseGrid([[0]], cutOut);
    // Nothing while somebody only asks what is missing.
    function region() {
      if (!patch) patches.around([0], found => { patch = found; }, 1);
      return patch;
    }
    // The drape at one solved bend, as displacements and turns of the normal.
    const grid = poseGrid([bends], function* ([degrees]) {
      yield* patches.ready([0]);
      const { net, ids } = region();
      if (degrees === bends[0] || !net) return new Float32Array(6 * ids.length);
      const part = { net, shell: yield* drape.shell(degrees), degrees }, solved = yield* sleeveCrew.ask({ part });
      if (solved) return solved;
      yield;
      return drapeOver(net, part.shell, degrees);
    });
    const m = new Matrix4(), low = new Matrix4(), spin = new Quaternion(), untwist = new Quaternion(), part = new Vector3(), whole = new Vector3();
    // Undo the skinning blend on a displacement that belongs to one limb. The
    // blend of two turns about one axis is a turn and a shrink about it.
    function carry(D) {
      const { ids, mixed, other, along, cloth, light } = patch, a = position.array, b = normal.array;
      for (let j = 0, o = 0; j < mixed; j++, o += 6) {
        const k = 3 * ids[j], e = 3 * j;
        a[k] = cloth[e] + D[o]; a[k + 1] = cloth[e + 1] + D[o + 1]; a[k + 2] = cloth[e + 2] + D[o + 2];
        b[k] = light[e] + D[o + 3]; b[k + 1] = light[e + 1] + D[o + 4]; b[k + 2] = light[e + 2] + D[o + 5];
      }
      const half = hypot(spin.x, spin.y, spin.z) || 1, X = spin.x / half, Y = spin.y / half, Z = spin.z / half;
      const cosine = 1 - 2 * half * half, sine = 2 * half * spin.w;
      for (let j = mixed, o = 6 * mixed; j < ids.length; j++, o += 6) {
        const k = 3 * ids[j], e = 3 * j, w = other[j], sg = along[j] > 0 ? -1 : 1;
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
      const { ids, along, turn: turns } = patch, E = arm.elbow, hinged = spin.clone().multiply(untwist.setFromAxisAngle(arm.axis, -roll)), back = hinged.clone().invert();
      const loose = spin.clone().invert();
      for (let j = 0, o = 0; j < ids.length; j++, o += 6) {
        const t = along[j], turn = turns[j], k = 3 * ids[j];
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
    const bent = () => patch.ids.length ? max(drape.bend(), bends[0]) : bends[0];
    // The turn of the forearm against the upper arm.
    function turned() {
      m.multiplyMatrices(bones[stem[0]].matrixWorld, boneInverses[stem[0]]).invert();
      low.multiplyMatrices(bones[stem[1]].matrixWorld, boneInverses[stem[1]]).premultiply(m);
      spin.setFromRotationMatrix(m.extractRotation(low));
      for (const k of ['x', 'y', 'z', 'w']) spin[k] = Math.round(spin[k] * 1e5) / 1e5;
      return spin;
    }
    // Put the drape for the present bend on the cloth as the shoulder left it.
    // Returns that bend, unless the cloth already takes it.
    function press() {
      const { blend, cap } = patch, degrees = bent();
      if (degrees === pressed) return pressed;
      if (degrees > bends[0]) {
        turned();
        const roll = drape.roll(degrees, spin);
        grid.blend([degrees + drape.closer(degrees, spin)], blend);
        // On a raised arm the shoulder has laid the upper sleeve anew, and
        // makes room for the forearm itself.
        if (raised) for (let j = 0; j < cap.length; j++) if (cap[j]) for (let k = 6 * j; k < 6 * j + 6; k++) blend[k] *= 1 - raised * cap[j];
        if (roll) unwind(blend, roll);
        room?.fold(arm.side, patch.ids, blend);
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
      // Ask for the folds of the present pose without laying them.
      ask() {
        const degrees = region() ? bent() : 0;
        if (degrees <= bends[0]) return;
        grid.around([degrees + drape.closer(degrees, turned())], () => {});
        // The shoulder asks where the limbs of a closed arm meet.
        if (degrees > 85) drape.divide(degrees);
      },
      hang(lift) {
        raised = lift;
        // Somebody only asks what is missing.
        if (!region()) return;
        const { ids, cloth, light } = patch, a = position.array, b = normal.array;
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
      *ahead() {
        yield* patches.ready([0]);
        if (region().net) yield* grid.ahead([drape.bend()]);
      },
      get contact() { return region().ids; },
    };
  }
  return data.map(fit);
}

// The plain top and zip jacket are cut from the fitted body, with the joints of
// its elbow. Cloth has no flesh to press flat: leave the bend to the two limbs,
// as in a sewn sleeve, and the folds to the drape. The upper arm has made its
// whole roll just above the elbow, so that the cloth has no step there.
export function limbWeights({ bones }, { position, skinIndex: { array: joints }, skinWeight: { array: weights } }, lines) {
  const at = new Map(bones.map((b, i) => [b.name, i]));
  const to = bones.map(({ name }, i) => {
    // A cuff goes only half as far with the wrist as the skin in it, or its edge would slant.
    if (name.startsWith('hand_half_')) return [at.get('lowerarm_twist_00_' + name.at(-1)), i];
    const [, limb, , side] = /^(upperarm|lowerarm)_(half|fold|twist_0\d)_([lr])$/.exec(name) ?? [];
    if (!limb || /^upperarm_(half|twist)/.test(name)) return null;
    const fore = at.get('lowerarm_twist_00_' + side);
    return !name.includes('_half_') ? [limb === 'lowerarm' ? fore : at.get(limb + '_' + side)] : [at.get('upperarm_' + side), fore];
  });
  const rolls = new Map(lines.flatMap(({ side, elbow, upper }) => ['01', '02'].map(k => [at.get('upperarm_twist_' + k + '_' + side), { whole: at.get('upperarm_' + side), elbow, upper }])));
  const fores = lines.map(({ side, elbow, axis, length }) => ({ all: forearmTwists(side).map(name => at.get(name)), elbow, axis, length }));
  const sum = new Map(), p = new Vector3(), along = new Vector3();
  for (let i = 0; i < joints.length; i += 4) {
    if (![0, 1, 2, 3].some(j => weights[i + j] && (to[joints[i + j]] || rolls.has(joints[i + j])))) continue;
    sum.clear();
    p.fromBufferAttribute(position, i / 4);
    for (let j = i; j < i + 4; j++) {
      const own = to[joints[j]] ?? [joints[j]], roll = rolls.get(joints[j]);
      if (roll && weights[j]) {
        const kept = smoothstep(roll.elbow.clone().sub(p).dot(roll.upper), .03, .09);
        sum.set(joints[j], (sum.get(joints[j]) ?? 0) + weights[j] * kept);
        sum.set(roll.whole, (sum.get(roll.whole) ?? 0) + weights[j] * (1 - kept));
      } else if (weights[j]) for (const joint of own) sum.set(joint, (sum.get(joint) ?? 0) + weights[j] / own.length);
    }
    for (const { all, elbow, axis, length } of fores) {
      const whole = sum.get(all[0]);
      if (whole) clothTurn(along.copy(p).sub(elbow).dot(axis) / length).forEach((share, k) => sum.set(all[k], whole * share));
    }
    const kept = [...sum].filter(([, w]) => w).sort((a, b) => b[1] - a[1]).slice(0, 4), total = kept.reduce((t, [, w]) => t + w, 0);
    for (let j = 0; j < 4; j++) {
      joints[i + j] = kept[j]?.[0] ?? 0;
      weights[i + j] = (kept[j]?.[1] ?? 0) / total;
    }
  }
}

// One drape for both levels of a close sleeve. Where its folds are laid over
// each other in the crook, the cloth gives way.
export function closeDrapes(figure, mesh, lines, fabric) {
  const cut = mesh.geometry.attributes.position.array;
  return Object.fromEntries(lines.flatMap(arm => {
    const profile = sleeveProfile(mesh, cut, arm);
    return profile ? [[arm.side, elbowDrape(figure, arm, profile, fabric)]] : [];
  }));
}
export function closeElbow(mesh, lines, drapes, level, room, lined = false) {
  return elbowFit({ mesh, data: lines }, drapes, level, room).map(fit => {
    let relax, eased = null;
    function ease() {
      const degrees = drapes[fit.side]?.bend() ?? 0;
      if (degrees === eased) return;
      eased = degrees;
      const folded = smoothstep(degrees, 40, 70);
      if (!folded) return;
      const { cut, elbow } = fit;
      const free = i => 1 - smoothstep(hypot(cut[3 * i] - elbow.x, cut[3 * i + 1] - elbow.y, cut[3 * i + 2] - elbow.z), .10, .15);
      (relax ??= foldRelaxation(mesh, Array.from(fit.contact).filter(free), free, .012))(folded, lined);
    }
    return Object.defineProperties({
      press() {
        fit.press();
        if (eased !== null) ease();
      },
      hang(lift) {
        fit.hang(lift);
        if (incomplete()) return;
        eased = -1;
        ease();
      },
      release() {
        fit.release();
        eased = null;
      },
    }, Object.fromEntries(['side', 'sign', 'elbow', 'axis', 'length', 'cuff', 'climb', 'upper', 'upperLength', 'frame', 'cut', 'contact', 'ask', 'ahead', 'divide']
      .map(name => [name, { enumerable: true, get: () => fit[name] }])));
  });
}
