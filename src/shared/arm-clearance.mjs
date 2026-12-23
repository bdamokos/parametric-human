// A free arm hangs from the shoulder and rests against whatever is worn.
// Balance its weight, the slack in its joints and the contact with the posed
// clothes. The result depends on the pose alone, never on the frame before.
import { MathUtils, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { contactSurfaces } from './cloth.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const profiles = new WeakMap();
const zero = new Vector3(), X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);

// The undisturbed hang, in radians: the elbow a little behind and away from
// the ribs, the upper arm rolled in so the slightly bent forearm falls
// forward and inward, and the roll given back below the elbow, which leaves
// the thumb in front and the palm at the thigh.
export const hang = { abduct: .055, back: .065, roll: .30, flex: .27, supinate: .15, hand: .11, wrist: .08 };

// Moments in N m per radian: the weight at the shoulder and at the elbow, and
// the reluctance of the elbow to leave the line of the upper arm.
const stiffness = { lift: 7, tilt: 4, joint: .6 };
// Share of the forearm in giving back the roll. The wrist does the rest.
const share = .5;
// Newtons per metre for each sample. Onset and air in metres. The merged
// outline already stands a few millimetres proud, which the air takes back.
// Down to the elbow the arm sinks into the side, where flesh and cloth give
// way and nobody can look in. Both are less for a padded jacket.
// Bare hands touch lightly and keep more air than a sleeve.
const contact = { stiffness: 800, onset: .016, palm: .014 }, thin = { gap: -.009, sink: .018 }, padded = { gap: -.007, sink: .010 };
// Radii of the paraboloids over the worn surface, in height and in depth.
// A swinging arm is too heavy to dip into every hollow it passes, so the
// surface is drawn flatter along its path.
const round = { y: .06, still: .20, swinging: .90 }, soft = .003;
const armhole = .6, strip = .012, passes = 4, steps = 30, relax = .8;

const segments = [['upperarm_'], ['upperarm_half_'], ['lowerarm_'], ['hand_', 'thumb_', 'index_', 'middle_', 'ring_', 'pinky_']];
function segmentOf(name) {
  if (!/_[lr]$/.test(name)) return -1;
  if (name.startsWith('upperarm_half_')) return 1;
  return segments.findIndex(names => names.some(n => name.startsWith(n)));
}

// Flat copies of the samples, for skinning them without a scene graph.
function table(samples) {
  const n = samples.length;
  const t = { n, rest: new Float64Array(3 * n), bone: new Uint16Array(4 * n), weight: new Float64Array(4 * n) };
  samples.forEach(({ p, joints }, i) => {
    p.toArray(t.rest, 3 * i);
    joints.forEach(([b, w], j) => {
      t.bone[4 * i + j] = b;
      t.weight[4 * i + j] = w;
    });
  });
  return t;
}

// Keep the outermost landmark in each narrow strip along and around the arm
// and in each patch of the trunk's side, by height and depth. Long edges get
// extra points between their ends.
// Selected once from the fitted detailed meshes, so the LOD, the first pose
// and the rendering tier make no difference.
function calibrate(skeleton, surfaces) {
  const { bones, boneInverses } = skeleton;
  const bind = bones.map((_, i) => new Vector3().setFromMatrixPosition(boneInverses[i].clone().invert()));
  const segment = bones.map(b => segmentOf(b.name));
  const at = name => bind[bones.findIndex(b => b.name === name)];
  // Straight axes from each joint to the next one along the limb.
  const axes = bones.map((b, i) => {
    if (segment[i] < 0) return null;
    const child = b.children.findLast(c => c.isBone && segmentOf(c.name) >= 0);
    const next = b.name.startsWith('hand_') ? at(b.name.replace('hand', 'middle_01'))
      : b.name.startsWith('upperarm_') ? at('lowerarm_' + b.name.at(-1)) : child && bind[bones.indexOf(child)];
    const from = next ? bind[i] : bind[bones.indexOf(b.parent)], to = next ?? bind[i];
    const y = to.clone().sub(from).normalize(), x = Z.clone().cross(y).normalize();
    return { y, x, z: x.clone().cross(y) };
  });
  const arms = { l: new Map(), r: new Map() }, trunks = { l: new Map(), r: new Map() };
  const shoulder = at('upperarm_l').clone().lerp(at('upperarm_r'), .5), length = at('upperarm_l').distanceTo(at('lowerarm_l'));
  const p = new Vector3(), q = new Vector3(), from = new Vector3(), to = new Vector3();
  function keep(cells, key, reach, joints, source) {
    if (reach > (cells.get(key)?.reach ?? 0)) cells.set(key, { reach, joints, source, p: p.clone() });
  }
  for (const mesh of surfaces) {
    // Coat tails count here even when excluded from seat and floor contact.
    if (mesh.skeleton !== skeleton || (mesh.userData.contact === false && !mesh.material.name?.startsWith('Garment_'))) continue;
    const { index, userData, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
    const count = userData.sourceVertexCount ?? position.count, used = new Uint8Array(position.count);
    if (index) for (const i of index.array) used[i] = 1;
    const at = (i, out) => Mesh.prototype.getVertexPosition.call(mesh, i, out).applyMatrix4(mesh.bindMatrix);
    const blend = new Map();
    function landmark(i, end, t) {
      blend.clear();
      let arm = 0, main = 0, most = 0;
      for (const [v, share] of t ? [[i, 1 - t], [end, t]] : [[i, 1]]) for (let j = 0; j < 4; j++) {
        const b = skinIndex.getComponent(v, j), w = share * skinWeight.getComponent(v, j);
        if (w) blend.set(b, (blend.get(b) ?? 0) + w);
      }
      const joints = [...blend].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = joints.reduce((total, [, w]) => total + w, 0);
      for (const joint of joints) {
        const [b] = joint, w = joint[1] /= sum;
        if (segment[b] >= 0) arm += w;
        if (w > most) [main, most] = [b, w];
      }
      if (arm > .2 && arm < .8) return; // continuous fabric or skin across the armhole
      if (arm > .5) {
        const { x, y, z } = axes[main] ?? {};
        if (!y) return;
        q.copy(p).sub(bind[main]);
        // Down to here arm and trunk meet in the armpit. That fold closes, it never holds the arm off.
        if (segment[main] < 2 && q.dot(y) < armhole * length) return;
        const a = q.dot(x), b = q.dot(z), row = Math.floor(q.dot(y) / strip);
        const fine = segment[main] < 3 ? 1 : 2; // a hand is slim
        const sector = fine * Math.round(Math.atan2(b, a) * 10 / Math.PI / fine), angle = sector * Math.PI / 10;
        keep(arms[bones[main].name.at(-1)], (main * 512 + row + 128) * 32 + sector + 10, a * Math.cos(angle) + b * Math.sin(angle), joints);
      } else {
        q.copy(p).sub(shoulder);
        if (-q.y < armhole * length || -q.y > 4 * length) return;
        const column = Math.round(q.z / .02);
        keep(trunks[q.x > 0 ? 'l' : 'r'], Math.floor(q.y / strip) * 64 + column, Math.abs(q.x), joints, { mesh, i, end, t });
      }
    }
    for (let i = 0; i < count; i++) if (!index || used[i]) {
      at(i, p);
      landmark(i);
    }
    // A refined mesh remembers the triangles it divided.
    const faces = (userData.sourceIndex ?? index)?.array ?? [];
    for (let k = 0; k < faces.length; k++) {
      const a = faces[k], b = faces[k % 3 === 2 ? k - 2 : k + 1], i = Math.min(a, b), end = Math.max(a, b);
      const pieces = Math.ceil(at(i, from).distanceTo(at(end, to)) / strip);
      for (let n = 1; n < pieces; n++) {
        p.lerpVectors(from, to, n / pieces);
        landmark(i, end, n / pieces);
      }
    }
  }
  // Batting of 13 mm fills a winter jacket.
  const padding = clamp(Math.max(0, ...surfaces.map(mesh => mesh.userData.padding ?? 0)) / .013, 0, 1);
  const profile = { skeleton, segment, matrices: bones.map(() => new Matrix4()), length,
    gap: lerp(thin.gap, padded.gap, padding), sink: lerp(thin.sink, padded.sink, padding),
    inverse: boneInverses[bones.findIndex(b => b.name === 'spine_03')] };
  for (const [side, s, sign] of [['left', 'l', 1], ['right', 'r', -1]]) {
    const bone = name => skeleton.getBoneByName(name + '_' + s);
    const samples = [...trunks[s].values()], arm = table([...arms[s].values()]), trunk = table(samples);
    const cloth = samples.map(({ source }, k) => ({ ...source, k: 3 * k })).filter(c => c.mesh.material.name !== 'Human_skin');
    profile[side] = { sign, arm, trunk, posed: { ...trunk, rest: trunk.rest.slice() }, cloth, points: new Float64Array(3 * trunk.n), parts: new Float64Array(20 * arm.n), slopes: new Float64Array(4 * arm.n),
      upper: bone('upperarm'), half: bone('upperarm_half'), lower: bone('lowerarm'), hand: bone('hand') };
  }
  profiles.set(skeleton, profile);
  return profile;
}

// Coat tails and lined hems take a new shape in each pose. Read the clothes
// again where the arms may touch them and return the largest move in metres.
// Only a solve with `posed` set uses them. Motion solvers keep to the fitted
// shape, so a moment in a walk never depends on the pose set before it.
export function sampleClothes(skeleton) {
  const profile = profiles.get(skeleton), p = new Vector3(), q = new Vector3();
  let moved = 0;
  if (profile) for (const { cloth, posed: { rest } } of [profile.left, profile.right]) {
    for (const { mesh, i, end, t, k } of cloth) {
      Mesh.prototype.getVertexPosition.call(mesh, i, p);
      if (t) p.lerp(Mesh.prototype.getVertexPosition.call(mesh, end, q), t);
      p.applyMatrix4(mesh.bindMatrix);
      moved = Math.max(moved, Math.abs(p.x - rest[k]), Math.abs(p.y - rest[k + 1]), Math.abs(p.z - rest[k + 2]));
      rest[k] = p.x; rest[k + 1] = p.y; rest[k + 2] = p.z;
    }
  }
  return moved;
}

function skinPoint({ rest, bone, weight }, i, matrices, out) {
  const x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
  let a = 0, b = 0, c = 0;
  for (let j = 4 * i; j < 4 * i + 4; j++) {
    const w = weight[j];
    if (!w) break;
    const e = matrices[bone[j]].elements;
    a += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
    b += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
    c += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
  }
  out[0] = a; out[1] = b; out[2] = c;
}

// Outer edge of the posed trunk over height and depth, each landmark
// rounded to a paraboloid and the highest ones merged smoothly. In the
// exponential domain that is a sum of Gaussians, separable in both axes.
const grid = { rows: 92, columns: 36, y: .01, z: .025, front: .44 };
const field = new Float64Array(grid.rows * grid.columns), across = new Float64Array(grid.columns), top = new Float64Array(grid.rows + 14);
function outline(trunk, points, matrices, depth) {
  const { rows, columns } = grid, p = [0, 0, 0], reach = 7;
  const width = depth * soft, wide = Math.ceil(7 * Math.sqrt(width) / grid.z), ratio = Math.exp(-grid.z * grid.z / width);
  const offset = .36; // keeps the far tails above the smallest double
  field.fill(0);
  top.fill(-1);
  const row = y => clamp(Math.round(-y / grid.y) + reach, 0, top.length - 1);
  for (let i = 0; i < trunk.n; i++) {
    skinPoint(trunk, i, matrices, p);
    points.set(p, 3 * i);
    top[row(p[1])] = Math.max(top[row(p[1])], p[0]);
  }
  for (let i = 0; i < 3 * trunk.n; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2], near = Math.round(-y / grid.y);
    // The front and back of the body never reach a hanging arm.
    if (near < -reach || near >= rows + reach || x < Math.max(-.3, top[row(y)] - .1)) continue;
    // Step a Gaussian along the columns by its second ratio, seven deviations
    // to either side.
    const middle = Math.round((grid.front - z) / grid.z), first = Math.max(0, middle - wide), last = Math.min(columns - 1, middle + wide);
    const d = grid.front - first * grid.z - z;
    let w = Math.exp((x + offset) / soft - .5 * d * d / width), step = Math.exp((d - grid.z / 2) * grid.z / width);
    for (let c = first; c <= last; c++) {
      across[c] = w;
      w *= step;
      step *= ratio;
    }
    for (let r = Math.max(0, near - reach); r <= Math.min(rows - 1, near + reach); r++) {
      const d = r * grid.y + y, w = Math.exp(-.5 * d * d / (round.y * soft));
      for (let c = first, k = r * columns; c <= last; c++) field[k + c] += w * across[c];
    }
  }
  for (let k = 0; k < field.length; k++) field[k] = field[k] > 0 ? soft * Math.log(field[k]) - offset : -1;
}

// Cubic B-spline over the outline: x and its slopes by height and depth.
const edge = [0, 0, 0], wy = new Float64Array(8), wz = new Float64Array(8);
function spline(t, w) {
  const u = 1 - t;
  w[0] = u * u * u / 6; w[1] = (4 - 6 * t * t + 3 * t * t * t) / 6; w[2] = (4 - 6 * u * u + 3 * u * u * u) / 6; w[3] = t * t * t / 6;
  w[4] = -u * u / 2; w[5] = (3 * t * t - 4 * t) / 2; w[6] = (4 * u - 3 * u * u) / 2; w[7] = t * t / 2;
}
function boundary(y, z) {
  const { rows, columns } = grid, v = -y / grid.y, u = (grid.front - z) / grid.z, r = Math.floor(v), c = Math.floor(u);
  if (!(r >= 1 && r < rows - 2 && c >= 1 && c < columns - 2)) return false;
  spline(v - r, wy); spline(u - c, wz);
  let x = 0, dy = 0, dz = 0;
  for (let i = 0; i < 4; i++) {
    let row = 0, slope = 0;
    for (let j = 0, k = (r + i - 1) * columns + c - 1; j < 4; j++, k++) {
      if (field[k] === -1) return false;
      row += wz[j] * field[k]; slope += wz[4 + j] * field[k];
    }
    x += wy[i] * row; dy += wy[4 + i] * row; dz += wy[i] * slope;
  }
  edge[0] = x; edge[1] = -dy / grid.y; edge[2] = -dz / grid.z;
  return true;
}

const rotation = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);

// Split a sample into the shares carried by the trunk, both upper arm
// joints, the forearm and the hand. A trial pose then needs no skinning.
function shares({ rest, bone, weight }, i, matrices, segment, part, o) {
  part.fill(0, o, o + 20);
  const x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
  for (let j = 4 * i; j < 4 * i + 4; j++) {
    const w = weight[j];
    if (!w) break;
    const e = matrices[bone[j]].elements, s = o + 4 * (segment[bone[j]] + 1);
    part[s] += w;
    part[s + 1] += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
    part[s + 2] += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
    part[s + 3] += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
  }
}

// Find the balance of one arm, a pendulum of two links. Lift swings the upper
// arm out from the shoulder and tilt the forearm out from plumb. The elbow is
// a hinge, so where they differ the upper arm also rolls inwards and the elbow
// bends. Work in metres of the fitted figure with x pointing outwards from the
// shoulder, so both sides share the geometry.
function settle(side, trunk, profile, turned, scale, swing, amount) {
  const { sign, arm, parts, slopes, upper, half, lower, hand } = side, { skeleton, segment, matrices, length, gap, sink } = profile;
  const origin = new Vector3().setFromMatrixPosition(upper.matrixWorld);
  const frame = new Matrix4().makeRotationFromQuaternion(turned)
    .multiply(new Matrix4().makeScale(sign * scale, scale, scale)).setPosition(origin).invert();
  const joint = b => new Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(frame);
  const elbow = joint(lower), wrist = joint(hand), gain = amount * smoothstep(-elbow.y / length, .5, .8);
  if (!gain) return 0;
  skeleton.bones.forEach((b, i) => matrices[i].multiplyMatrices(b.matrixWorld, skeleton.boneInverses[i]).premultiply(frame));
  outline(trunk, side.points, matrices, 1 / lerp(1 / round.still, 1 / round.swinging, swing));
  // Start on the outside. Clearing every sample by turning the whole arm
  // leaves the balance a short way to go from first contact.
  let near = 0, lift = 0;
  const p = [0, 0, 0];
  for (let i = 0; i < arm.n; i++) {
    skinPoint(arm, i, matrices, p);
    // The far side of the arm follows its near side.
    const t = clamp(p[1] / elbow.y, 0, 1), u = clamp((p[1] - elbow.y) / Math.min(-.1, wrist.y - elbow.y), 0, 2);
    if (p[0] > elbow.x * t + (wrist.x - elbow.x) * u + .035) continue;
    if (p[0] < .2 && boundary(p[1], p[2]) && p[0] - edge[0] < .07) shares(arm, i, matrices, segment, parts, 20 * near++);
  }
  for (let pass = 0; pass < 2; pass++) {
    const c = Math.cos(lift), s = Math.sin(lift), c2 = Math.cos(lift / 2), s2 = Math.sin(lift / 2);
    let sum = 1;
    for (let o = 0; o < 20 * near; o += 20) {
      const x = parts[o + 5] + parts[o + 13] + parts[o + 17], y = parts[o + 6] + parts[o + 14] + parts[o + 18];
      const px = parts[o + 1] + c * x - s * y + c2 * parts[o + 9] - s2 * parts[o + 10];
      const py = parts[o + 2] + s * x + c * y + s2 * parts[o + 9] + c2 * parts[o + 10];
      if (boundary(py, parts[o + 3] + parts[o + 7] + parts[o + 11] + parts[o + 15] + parts[o + 19]))
        sum += Math.exp(clamp((gap + edge[0] - px) / -py / .008, -40, 60));
    }
    lift += .008 * Math.log(sum);
  }
  const along = elbow.clone().normalize(), fore = wrist.clone().sub(elbow).normalize();
  const shifts = new Float64Array(20), m = [0, 1, 2, 3, 4].map(() => new Matrix4()), v = new Vector3();
  // Stiff cloth answers to the order of magnitude, hence the steep power.
  const k = contact.stiffness * gain ** 4;
  let tilt = lift, turns;
  for (let pass = 0; ; pass++) {
    const raised = rotation(Z, lift), hung = rotation(Z, tilt), axis = along.clone().applyQuaternion(raised);
    // Roll towards the plane through the new forearm. The slack of the elbow
    // takes up the other half. A straight elbow has no plane and keeps its roll.
    const a = fore.clone().applyQuaternion(raised).projectOnPlane(axis), b = fore.clone().applyQuaternion(hung).projectOnPlane(axis);
    const roll = .5 * Math.atan2(v.crossVectors(a, b).dot(axis), a.dot(b) + .004);
    const shoulder = raised.multiply(rotation(along, roll));
    turns = [shoulder, new Quaternion().slerp(shoulder, .5), hung.clone().multiply(rotation(fore, (1 - share) * roll)), hung];
    if (pass === passes) break;
    // Rigid motion of each share about its own joint.
    const e = elbow.clone().applyQuaternion(shoulder), w = wrist.clone().sub(elbow).applyQuaternion(hung).add(e);
    [[zero, zero], [zero, zero], [elbow, e], [wrist, w]].forEach(([from, to], i) => {
      m[i + 1].makeRotationFromQuaternion(turns[i]);
      v.copy(from).applyQuaternion(turns[i]).sub(to).negate().toArray(shifts, 4 * i + 4);
    });
    // Depth of every sample behind the outline, and its change with each angle.
    let n = 0;
    for (let o = 0; o < 20 * near; o += 20) {
      let x = parts[o + 1], y = parts[o + 2], z = parts[o + 3];
      for (let s = 4; s < 20; s += 4) {
        const w = parts[o + s];
        if (!w) continue;
        const e = m[s / 4].elements, px = parts[o + s + 1], py = parts[o + s + 2], pz = parts[o + s + 3];
        x += e[0] * px + e[4] * py + e[8] * pz + w * shifts[s];
        y += e[1] * px + e[5] * py + e[9] * pz + w * shifts[s + 1];
        z += e[2] * px + e[6] * py + e[10] * pz + w * shifts[s + 2];
      }
      if (!boundary(y, z)) continue;
      const pit = 1 - smoothstep(-y / length, .45, .95), palm = parts[o + 16];
      const depth = gap - sink * pit + contact.palm * palm + edge[0] - x;
      if (depth < -.1) continue;
      const low = parts[o + 12] + palm, high = parts[o + 4] + .5 * parts[o + 8], slope = edge[1];
      slopes[n++] = depth;
      slopes[n++] = high * (y + slope * x) + low * (e.y + slope * e.x);
      slopes[n++] = low * (y - e.y + slope * (x - e.x));
      slopes[n++] = k * (1 + 2 * palm);
    }
    // Newton's method on the total energy. The onset of contact starts wide
    // and narrows, so no step runs past the surface before meeting it.
    let da = 0, db = 0;
    for (let step = 0; step < steps; step++) {
      const smooth = contact.onset * (1 + 3 * Math.max(0, 1 - step / 5) ** 2);
      const fa = lift + da, fb = tilt + db;
      let ga = stiffness.lift * fa + stiffness.joint * (fa - fb), gb = stiffness.tilt * fb - stiffness.joint * (fa - fb);
      let aa = stiffness.lift + stiffness.joint, ab = -stiffness.joint, bb = stiffness.tilt + stiffness.joint;
      for (let i = 0; i < n; i += 4) {
        const a = slopes[i + 1], b = slopes[i + 2], k = slopes[i + 3], depth = slopes[i] + a * da + b * db;
        if (depth <= -smooth) continue;
        // The cloth takes up the load gradually over twice the onset.
        const u = Math.min(1, (depth + smooth) / (2 * smooth)), stiff = k * u * u * (3 - 2 * u);
        const force = k * (u < 1 ? smooth * u * u * u * (2 - u) : depth);
        ga += force * a; gb += force * b;
        aa += stiff * a * a; ab += stiff * a * b; bb += stiff * b * b;
      }
      const det = aa * bb - ab * ab, turnA = (ab * gb - bb * ga) / det, turnB = (ab * ga - aa * gb) / det;
      da += turnA;
      db += turnB;
      if (step > 5 && Math.abs(turnA) + Math.abs(turnB) < 1e-6) break;
    }
    const ease = pass < passes - 1 ? relax : 1;
    lift += clamp(ease * da, -.4, .4);
    tilt += clamp(ease * db, -.4, .4);
  }
  // Mirror the turns back and apply them from the hand up, in world space.
  const inverse = turned.clone().invert();
  const world = q => new Quaternion(q.x, sign * q.y, sign * q.z, q.w).premultiply(turned).multiply(inverse);
  const placed = [upper, half, lower, hand].map((b, i) => b && world(turns[i]).multiply(b.getWorldQuaternion(new Quaternion())));
  [upper, half, lower, hand].forEach((b, i) => {
    if (!b) return;
    b.quaternion.copy(b.parent.getWorldQuaternion(new Quaternion()).invert()).multiply(placed[i]).normalize();
    b.updateWorldMatrix(false, i > 0);
  });
  return lift;
}

// Up is the direction the arms hang from. Pass the figure's own when it lies
// or tilts as a whole. A side takes a number from 0 to 1 to ease contact in,
// or false to leave that arm alone. Swing is 1 for a full walking arm swing.
export function solveArmClearance(skeleton, enabled = {}) {
  const surfaces = contactSurfaces.get(skeleton), result = { left: 0, right: 0 };
  if (!surfaces || enabled === false || (enabled.left === false && enabled.right === false)) return result;
  const profile = profiles.get(skeleton) ?? calibrate(skeleton, surfaces);
  skeleton.getBoneByName('pelvis').updateWorldMatrix(true, true);
  // Upright axes that turn with the chest: its rotation less the shortest
  // swing that brings it upright, which holds through any lean.
  const up = enabled.up ?? Y, chest = skeleton.getBoneByName('spine_03');
  const turned = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(chest.matrixWorld.clone().multiply(profile.inverse)));
  turned.premultiply(new Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(turned), up));
  const scale = chest.matrixWorld.getMaxScaleOnAxis() / profile.inverse.clone().invert().getMaxScaleOnAxis();
  for (const side of ['left', 'right']) {
    const trunk = enabled.posed ? profile[side].posed : profile[side].trunk;
    result[side] = settle(profile[side], trunk, profile, turned, scale, clamp(enabled.swing ?? 0, 0, 1), Number(enabled[side] ?? 1));
  }
  return result;
}
