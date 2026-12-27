// A virtual anthropometer. It poses an assembled figure as the surveyor does,
// standing, reaching and sitting, and reads the skin itself, by the landmark
// definitions of ANSUR II (Natick TR-11/017). World metres.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';

const { skin } = contract.asset.materials;
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });

// Three postures hold every measure. The right arm reaches while the left hangs or rests.
const POSTURES = {
  stand: { surfaceY: 0, joints: { ...both('shoulder', { abduct: 6 }), shoulder_r: { raise: 90 } } },
  span: { surfaceY: 0, joints: both('shoulder', { abduct: 90 }) },
  sit: { surfaceY: 0, seat: true, joints: { ...both('hip', { raise: 90 }), ...both('knee', { flex: 90 }), shoulder_l: { abduct: 4 }, elbow_l: { flex: 90 },
    // Reaching up as high as they can, people lift the whole shoulder.
    shoulder_r: { raise: 180 }, clavicle_r: { lift: 17 } } },
};
// Heights between the crotch (0) and the acromion (1), from the same survey.
const LEVELS = { female: { navel: .358, chest: .705 }, male: { navel: .354, chest: .749 } };
// The survey tapes a tensed arm: 1.7% and 4.7% more than the relaxed arm of
// NHANES III at the same stature and body mass index.
const FLEXED = { female: 1.017, male: 1.047 };
// Acromion above and beside the shoulder joint, and stylion behind the wrist
// joint, at the reference stature (de Leva 1996, as the builder places them).
const ACROMION = { up: .0343, out: .0204 }, STYLION = .0019;
// Mean density of the adult body with air in the lungs, kg per cubic metre.
const DENSITY = 1000;

// Flesh gives way on the flat, hard seat of the survey. The posed skin keeps
// its shape, so the seat comes up into it by this much: the soft-tissue
// solver's hip and thigh under 10 kPa.
export const SEAT = { hip: .032, thigh: .022 };

const GROUPS = [['head', /^head$/], ['neck', /^neck/], ['trunk', /^(pelvis|spine|clavicle|scapula)/], ['upperarm', /^upperarm/], ['forearm', /^lowerarm/],
  ['hand', /^(hand|index|middle|ring|pinky)/], ['thumb', /^thumb/], ['thigh', /^thigh/], ['shin', /^calf/], ['foot', /^(foot|ball)/]];

// Which body part each vertex mostly belongs to, and on which side.
const layouts = new WeakMap();
function layoutOf(mesh) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  if (layouts.has(skinIndex)) return layouts.get(skinIndex);
  const names = mesh.skeleton.bones.map(b => b.name), count = skinIndex.count;
  const group = names.map(name => Math.max(0, GROUPS.findIndex(([, test]) => test.test(name))));
  const part = new Uint8Array(count), left = new Uint8Array(count), sum = new Float64Array(GROUPS.length);
  for (let i = 0; i < count; i++) {
    sum.fill(0);
    let side = 0;
    for (let j = 0; j < 4; j++) {
      const w = skinWeight.getComponent(i, j), bone = skinIndex.getComponent(i, j);
      sum[group[bone]] += w;
      side += w * (names[bone].endsWith('_l') ? 1 : names[bone].endsWith('_r') ? -1 : 0);
    }
    part[i] = sum.indexOf(Math.max(...sum));
    left[i] = side > 0 ? 1 : 0;
  }
  const layout = { part, left };
  layouts.set(skinIndex, layout);
  return layout;
}
const PART = Object.fromEntries(GROUPS.map(([name], i) => [name, i]));

// World positions of the whole skin, also where clothes hide it.
function posedSkin(mesh, rest) {
  const { skeleton, geometry } = mesh, { skinIndex, skinWeight } = geometry.attributes;
  const blends = skeleton.bones.map((bone, i) => new Matrix4().multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[i]).elements);
  const out = new Float64Array(rest.length);
  for (let i = 0; i < skinIndex.count; i++) {
    const x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
    for (let j = 0; j < 4; j++) {
      const w = skinWeight.getComponent(i, j);
      if (!w) continue;
      const e = blends[skinIndex.getComponent(i, j)];
      for (let k = 0; k < 3; k++) out[3 * i + k] += w * (e[k] * x + e[k + 4] * y + e[k + 8] * z + e[k + 12]);
    }
  }
  return out;
}

// Lowest skin of the seat on a figure that sits, whatever it wears.
export function seatLevel(figure, points) {
  const mesh = figure.lod[0].find(m => m.material.name === skin), { part } = layoutOf(mesh);
  const p = points ?? posedSkin(mesh, fittedPositions(mesh)), { x, y, z } = figure.bones.pelvis.getWorldPosition(new Vector3());
  let low = Infinity;
  for (let i = 0; i < part.length; i++) {
    if (p[3 * i + 1] >= low || part[i] !== PART.trunk && part[i] !== PART.thigh) continue;
    if (Math.hypot(p[3 * i] - x, p[3 * i + 1] - y, p[3 * i + 2] - z) < .24 * figure.root.scale.x) low = p[3 * i + 1];
  }
  return low;
}

// Length of a tape around the cut of a plane through chosen triangles. A tape
// bridges hollows, so it follows the convex hull.
function tape(points, index, use, origin, normal) {
  const [nx, ny, nz] = normal, d = nx * origin[0] + ny * origin[1] + nz * origin[2];
  const u = Math.abs(ny) > .9 ? [1, 0, 0] : [0, 1, 0], dot = u[0] * nx + u[1] * ny + u[2] * nz;
  const a = [u[0] - dot * nx, u[1] - dot * ny, u[2] - dot * nz], la = Math.hypot(...a);
  a.forEach((_, k) => { a[k] /= la; });
  const b = [ny * a[2] - nz * a[1], nz * a[0] - nx * a[2], nx * a[1] - ny * a[0]], cut = [];
  for (let k = 0; k < index.length; k += 3) {
    if (!use(index[k])) continue;
    for (let e = 0; e < 3; e++) {
      const i = 3 * index[k + e], j = 3 * index[k + (e + 1) % 3];
      const p = nx * points[i] + ny * points[i + 1] + nz * points[i + 2] - d, q = nx * points[j] + ny * points[j + 1] + nz * points[j + 2] - d;
      if (p > 0 === q > 0) continue;
      const t = p / (p - q), at = [0, 1, 2].map(c => points[i + c] + t * (points[j + c] - points[i + c]));
      cut.push([at[0] * a[0] + at[1] * a[1] + at[2] * a[2], at[0] * b[0] + at[1] * b[1] + at[2] * b[2]]);
    }
  }
  if (cut.length < 3) return 0;
  cut.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const half = list => {
    const chain = [];
    for (const p of list) {
      while (chain.length > 1 && (chain.at(-1)[0] - chain.at(-2)[0]) * (p[1] - chain.at(-2)[1]) <= (chain.at(-1)[1] - chain.at(-2)[1]) * (p[0] - chain.at(-2)[0])) chain.pop();
      chain.push(p);
    }
    return chain.slice(0, -1);
  };
  const hull = [...half(cut), ...half([...cut].reverse())];
  return hull.reduce((sum, p, i) => sum + Math.hypot(p[0] - hull[(i + 1) % hull.length][0], p[1] - hull[(i + 1) % hull.length][1]), 0);
}

// Height of the lowest point of some skin within `half` of the middle, on its
// edges and not only at its vertices: those enter and leave the strip as a body
// changes, and the height would jump by a centimetre with one of them.
function underside(points, index, use, middle, half) {
  let low = Infinity;
  for (let k = 0; k < index.length; k += 3) for (let e = 0; e < 3; e++) {
    const i = index[k + e], j = index[k + (e + 1) % 3];
    if (!use(i) || !use(j)) continue;
    const p = points[3 * i] - middle, q = points[3 * j] - middle, y = points[3 * i + 1], rise = points[3 * j + 1] - y;
    if (Math.max(p, q) < -half || Math.min(p, q) > half) continue;
    for (const x of [p, q]) low = Math.min(low, p === q ? Math.min(y, y + rise) : y + rise * (Math.min(half, Math.max(-half, x)) - p) / (q - p));
  }
  return low;
}

// Every dimension of population DIMENSIONS, as the survey would have taken it
// from this figure. The figure keeps its last posture: call setPose afterwards.
export function measureHuman(figure) {
  const mesh = figure.lod[0].find(m => m.material.name === skin), { geometry } = mesh;
  const index = (geometry.userData.fullIndex ?? geometry.index).array, { part, left } = layoutOf(mesh);
  const rest = fittedPositions(mesh), level = LEVELS[figure.meta.family] ?? LEVELS.female;
  const flexed = FLEXED[figure.meta.family] ?? 1, out = {};
  const joint = name => figure.bones[name].getWorldPosition(new Vector3());
  const pose = posture => {
    figure.setPose(POSTURES[posture]);
    straighten(figure);
    figure.root.updateMatrixWorld(true);
    return posedSkin(mesh, rest);
  };
  // Furthest vertex along an axis among those a test accepts.
  const far = (points, axis, sign, test) => {
    let best = -Infinity;
    for (let i = 0; i < part.length; i++) {
      const v = sign * points[3 * i + axis];
      if (v > best && test(i, points)) best = v;
    }
    return sign * best;
  };
  const is = (...names) => {
    const set = names.map(name => PART[name]);
    return i => set.includes(part[i]);
  };
  const scale = figure.root.scale.x;

  let p = pose('stand');
  const height = i => p[3 * i + 1], trunk = is('trunk'), body = is('trunk', 'thigh');
  out.stature = far(p, 1, 1, is('head'));
  const shoulder = joint('upperarm_l');
  out.acromialHeight = shoulder.y + ACROMION.up * scale;
  out.biacromialBreadth = 2 * (shoulder.x + ACROMION.out * scale) - 2 * figure.root.position.x;
  out.trochanterionHeight = joint('thigh_l').y - .003 * scale;
  out.wristHeight = joint('hand_l').y + STYLION * scale;
  // The survey presses its blade up into the crotch.
  out.crotchHeight = underside(p, index, trunk, figure.root.position.x, .008 * scale) + .01;
  const between = share => out.crotchHeight + share * (out.acromialHeight - out.crotchHeight), up = [0, 1, 0];
  const slice = y => {
    const near = i => body(i) && Math.abs(height(i) - y) < .012 * scale;
    return { girth: tape(p, index, body, [0, y, 0], up), breadth: far(p, 0, 1, near) - far(p, 0, -1, near), depth: far(p, 2, 1, near) - far(p, 2, -1, near) };
  };
  const waist = slice(between(level.navel)), chest = slice(between(level.chest));
  Object.assign(out, { waistCircumference: waist.girth, waistBreadth: waist.breadth, waistDepth: waist.depth });
  Object.assign(out, { chestCircumference: chest.girth, chestDepth: chest.depth });
  // Hips: at the level where the buttocks stand out furthest.
  let hips = 0, back = Infinity;
  for (let i = 0; i < part.length; i++) if (body(i) && height(i) < between(.3) && height(i) > out.crotchHeight - .03 && p[3 * i + 2] < back) [back, hips] = [p[3 * i + 2], height(i)];
  out.hipCircumference = tape(p, index, body, [0, hips, 0], up);
  out.hipBreadth = [-.04, -.02, 0, .02, .04].reduce((most, d) => Math.max(most, slice(hips + d * scale).breadth), 0);
  const limb = (group, side) => i => part[i] === PART[group] && left[i] === side;
  const knee = joint('calf_l'), foot = joint('foot_l'), hip = joint('thigh_l');
  const lower = knee.clone().sub(hip).normalize().toArray(), leg = i => left[i] && (part[i] === PART.thigh || part[i] === PART.trunk) && p[3 * i] > figure.root.position.x;
  out.thighCircumference = tape(p, index, leg, [hip.x, out.crotchHeight - .012 * scale, hip.z], lower);
  out.calfCircumference = [.2, .26, .32, .38].reduce((most, t) => Math.max(most, tape(p, index, i => left[i] && (part[i] === PART.shin || part[i] === PART.thigh), knee.clone().lerp(foot, t).toArray(), foot.clone().sub(knee).normalize().toArray())), 0);
  const arm = [joint('upperarm_l'), joint('lowerarm_l')];
  out.upperArmCircumference = flexed * tape(p, index, limb('upperarm', 1), arm[0].clone().lerp(arm[1], .6).toArray(), arm[1].clone().sub(arm[0]).normalize().toArray());
  const nape = joint('neck_01'), skull = joint('head'), along = skull.clone().sub(nape).normalize().toArray(), throat = i => part[i] === PART.neck || part[i] === PART.head || part[i] === PART.trunk;
  out.neckCircumference = [.25, .4, .55].reduce((least, t) => Math.min(least, tape(p, index, i => throat(i), nape.clone().lerp(skull, t).toArray(), along)), Infinity);
  const eye = joint('eye_l'), skullOnly = is('head');
  // The survey laid the tape over the hair. Heads of the same length and breadth
  // measure 12 mm more around on its women than on its men.
  out.headCircumference = [.03, .04, .05, .06].reduce((most, d) => Math.max(most, tape(p, index, skullOnly, [0, eye.y + d * scale, 0], [0, .996, -.087])), 0) + (figure.meta.family === 'female' ? .012 : 0);
  out.headLength = far(p, 2, 1, i => skullOnly(i) && Math.abs(p[3 * i] - figure.root.position.x) < .008 && Math.abs(height(i) - eye.y - .03 * scale) < .008) - far(p, 2, -1, skullOnly);
  out.headBreadth = far(p, 0, 1, i => skullOnly(i) && height(i) > eye.y + .045 * scale) - far(p, 0, -1, i => skullOnly(i) && height(i) > eye.y + .045 * scale);
  out.footLength = far(p, 2, 1, limb('foot', 1)) - far(p, 2, -1, i => left[i] && height(i) < .05 && (part[i] === PART.foot || part[i] === PART.shin));
  const ball = joint('ball_l'), forefoot = i => limb('foot', 1)(i) && Math.abs(p[3 * i + 2] - ball.z) < .03 * scale;
  out.footBreadth = far(p, 0, 1, forefoot) - far(p, 0, -1, forefoot);
  // Buttocks and shoulders against a wall, arm forward, the thumb in line with it.
  const wall = far(p, 2, -1, i => trunk(i) && height(i) > between(.55));
  const thumb = ['hand_r', 'thumb_01_r', 'thumb_02_r', 'thumb_03_r'].map(joint);
  const tip = thumb[3].clone().add(thumb[3].clone().sub(thumb[2]).normalize().multiplyScalar(thumbTip(figure, mesh, rest) * scale));
  out.thumbTipReach = thumb[0].z - wall + (thumb[1].z - thumb[0].z) + thumb[1].distanceTo(thumb[2]) + thumb[2].distanceTo(thumb[3]) + thumb[3].distanceTo(tip);
  out.weight = DENSITY * volume(p, index);
  out.bmi = out.weight / out.stature ** 2;
  out.eyeHeight = eye.y;

  p = pose('span');
  out.span = far(p, 0, 1, limb('hand', 1)) - far(p, 0, -1, limb('hand', 0));

  p = pose('sit');
  const sole = far(p, 1, -1, is('foot'));
  out.sittingHeight = far(p, 1, 1, is('head'));
  out.eyeHeightSitting = joint('eye_l').y;
  const [socket, cap, elbow] = [joint('thigh_l'), joint('calf_l'), joint('lowerarm_l')], shank = joint('foot_l');
  const lap = (sign, from, to) => far(p, 1, sign, i => left[i] && (part[i] === PART.thigh || part[i] === PART.shin) && p[3 * i + 2] > from && p[3 * i + 2] < to);
  const top = (from, to) => lap(1, from, to), reach = cap.z - socket.z;
  // The thigh rests on the seat along its whole length, so take its thickness.
  out.thighClearance = [.35, .45, .55, .65].reduce((most, t) => {
    const at = [socket.z + t * reach - .015 * scale, socket.z + t * reach + .015 * scale];
    return Math.max(most, lap(1, ...at) - lap(-1, ...at));
  }, 0) - SEAT.thigh;
  out.kneeHeightSitting = top(cap.z - .035 * scale, cap.z + .06 * scale) - sole;
  const legs = is('thigh', 'shin'), crease = popliteal(mesh, rest, figure, { part, left });
  out.poplitealHeight = crease.reduce((sum, i) => sum + height(i), 0) / crease.length - sole;
  const seatBack = far(p, 2, -1, body);
  out.buttockKneeLength = far(p, 2, 1, i => left[i] && legs(i) && Math.abs(height(i) - cap.y) < .06 * scale) - seatBack;
  out.buttockPoplitealLength = crease.reduce((sum, i) => sum + p[3 * i + 2], 0) / crease.length - seatBack;
  const seated = i => body(i) && height(i) < socket.y + .15 * scale;
  out.hipBreadthSitting = far(p, 0, 1, seated) - far(p, 0, -1, seated);
  // The deepest level of the belly above the lap.
  out.abdominalDepthSitting = 0;
  for (let y = out.thighClearance + SEAT.hip + .03; y < .55 * out.sittingHeight - .1; y += .02) {
    const near = i => trunk(i) && Math.abs(height(i) - y) < .012;
    out.abdominalDepthSitting = Math.max(out.abdominalDepthSitting, far(p, 2, 1, near) - far(p, 2, -1, near));
  }
  const bend = i => left[i] && (part[i] === PART.forearm || part[i] === PART.upperarm) && Math.hypot(p[3 * i] - elbow.x, p[3 * i + 1] - elbow.y, p[3 * i + 2] - elbow.z) < .09 * scale;
  out.elbowRestHeight = far(p, 1, -1, bend);
  const tipOf = joint('upperarm_l');
  out.shoulderElbowLength = tipOf.y + ACROMION.up * scale - out.elbowRestHeight;
  out.forearmHandLength = far(p, 2, 1, limb('hand', 1)) - far(p, 2, -1, bend);
  const middle = figure.root.position.x;
  // The arms rest against the sides, so a wide trunk pushes the elbows out.
  const beside = i => trunk(i) && height(i) > elbow.y - .05 * scale && height(i) < elbow.y + .14 * scale;
  const outside = far(p, 0, 1, bend), inside = far(p, 0, -1, bend), side = far(p, 0, 1, beside);
  out.elbowToElbowBreadth = 2 * (Math.max(outside, side + outside - inside) - middle);
  out.bideltoidBreadth = 2 * (far(p, 0, 1, i => left[i] && part[i] === PART.upperarm && height(i) > tipOf.y - .16 * scale) - middle);
  out.handLength = far(p, 2, 1, limb('hand', 1)) - joint('hand_l').z + STYLION * scale;
  out.handBreadth = handBreadth(p, joint, limb('hand', 1), scale);
  out.overheadReachSitting = far(p, 1, 1, limb('hand', 0));
  // Heights above the seat: the flesh of the buttocks is pressed flat, and
  // clothes don't count.
  const seat = seatLevel(figure, p);
  for (const name of ['sittingHeight', 'eyeHeightSitting', 'elbowRestHeight', 'overheadReachSitting']) out[name] -= SEAT.hip + seat;
  return out;
}

// The survey measures flat hands: the fingers as they were built, each turned
// at its knuckle in line with the palm.
function straighten({ bones, root, skeleton }) {
  root.updateMatrixWorld(true);
  const at = name => bones[name].getWorldPosition(new Vector3()), ignored = new Vector3();
  const built = name => new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])]).invert();
  for (const side of ['l', 'r']) for (const finger of ['index', 'middle', 'ring', 'pinky']) {
    const [first, second, third] = [1, 2, 3].map(k => finger + '_0' + k + '_' + side);
    for (const [name, parent] of [[second, first], [third, second]])
      built(parent).invert().multiply(built(name)).decompose(ignored, bones[name].quaternion, new Vector3());
    bones[first].updateMatrixWorld(true);
    const knuckle = at(first), now = at(third).sub(knuckle).normalize(), palm = knuckle.clone().sub(at('hand_' + side)).normalize();
    const world = bones[first].getWorldQuaternion(new Quaternion()).premultiply(new Quaternion().setFromUnitVectors(now, palm));
    bones[first].quaternion.copy(bones[first].parent.getWorldQuaternion(new Quaternion()).invert().multiply(world));
  }
}

// Across the knuckles of the four fingers, at right angles to the hand.
function handBreadth(p, joint, hand, scale) {
  const wrist = joint('hand_l'), along = joint('middle_01_l').sub(wrist), size = along.length();
  along.normalize();
  const across = joint('index_01_l').sub(joint('pinky_01_l'));
  across.addScaledVector(along, -across.dot(along)).normalize();
  let [low, high] = [Infinity, -Infinity];
  for (let i = 0; i < p.length / 3; i++) {
    if (!hand(i)) continue;
    const v = new Vector3().fromArray(p, 3 * i).sub(wrist), t = v.dot(along);
    if (Math.abs(t - size + .012 * scale) > .008 * scale) continue;
    const s = v.dot(across);
    low = Math.min(low, s);
    high = Math.max(high, s);
  }
  return high - low;
}

// The vertices in the hollow of the left knee: behind the joint, level with it.
const hollows = new WeakMap();
function popliteal(mesh, rest, figure, { part, left }) {
  const key = mesh.geometry.attributes.skinIndex;
  if (hollows.has(key)) return hollows.get(key);
  const k = figure.skeleton.bones.findIndex(b => b.name === 'calf_l');
  const [x, y, z] = new Matrix4().copy(figure.skeleton.boneInverses[k]).invert().elements.slice(12, 15), found = [];
  for (let i = 0; i < part.length; i++) {
    if (!left[i] || rest[3 * i + 2] > z || Math.abs(rest[3 * i + 1] - y) > .012 || Math.abs(rest[3 * i] - x) > .02) continue;
    found.push(i);
  }
  hollows.set(key, found);
  return found;
}

// How far the skin of the thumb extends beyond its last joint, unscaled.
function thumbTip(figure, mesh, rest) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, bones = figure.skeleton.bones;
  const [a, b] = ['thumb_02_r', 'thumb_03_r'].map(name => bones.findIndex(bone => bone.name === name));
  const at = k => new Vector3().setFromMatrixPosition(new Matrix4().copy(figure.skeleton.boneInverses[k]).invert());
  const tip = at(b), along = tip.clone().sub(at(a)).normalize(), v = new Vector3();
  let far = 0;
  for (let i = 0; i < skinIndex.count; i++) for (let j = 0; j < 4; j++) {
    if (skinIndex.getComponent(i, j) === b && skinWeight.getComponent(i, j) > .5) far = Math.max(far, v.fromArray(rest, 3 * i).sub(tip).dot(along));
  }
  return far;
}

// The mouth and eye openings are small: close them towards one inner point.
function volume(p, index) {
  let sum = 0;
  const c = [0, 1, 0];
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, d] = [0, 1, 2].map(e => [0, 1, 2].map(x => p[3 * index[k + e] + x] - c[x]));
    sum += a[0] * (b[1] * d[2] - b[2] * d[1]) + a[1] * (b[2] * d[0] - b[0] * d[2]) + a[2] * (b[0] * d[1] - b[1] * d[0]);
  }
  return Math.abs(sum) / 6;
}
