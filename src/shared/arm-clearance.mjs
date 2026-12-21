// A free arm hangs from the shoulder and rests against whatever is worn.
// Balance its weight, the slack in its joints and the contact with the posed
// clothes. The result depends on the pose alone, never on the frame before.
import { MathUtils, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { contactSurfaces } from './cloth.mjs';

const { clamp, smoothstep } = MathUtils;
const profiles = new WeakMap();
const zero = new Vector3(), X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);

// The undisturbed hang, in radians: the elbow a little behind and away from
// the ribs, the upper arm rolled in so the slightly bent forearm falls
// forward and inward, and the roll given back below the elbow, which leaves
// the thumb in front and the palm at the thigh.
export const hang = { abduct: .055, back: .065, roll: .30, flex: .27, supinate: .15, hand: .11, wrist: .08 };

// Moments in N m per radian. The weight resists lifting the elbow or tilting
// the forearm. The muscles add a little for the roll and the bend.
const stiffness = { lift: 7, roll: .8, bend: 1.5, tilt: 6 };
// Share of the forearm in giving back the roll. The wrist does the rest.
const share = .5;
// Newtons per metre for each sample. Onset and air in metres. The merged
// outline already stands a few millimetres proud, which the air takes back.
// Folded cloth fills the armpit.
const contact = { stiffness: 5000, onset: .008, gap: -.004, fold: .0085 };
// Radii of the paraboloids over the worn surface, in height and in depth.
// A swinging arm is too heavy to dip into every hollow it passes, so the
// surface is drawn flatter along its path.
const round = { y: .06, still: .20, swinging: .60 }, soft = .003;
const rows = .012, passes = 6, steps = 14, relax = .72;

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

// Keep the outermost landmark in each narrow strip along and around the
// arm and the trunk. Selected once from the fitted detailed meshes, so the
// LOD, the first pose and the rendering tier make no difference.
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
  const p = new Vector3(), q = new Vector3();
  function keep(cells, key, reach, joints) {
    if (reach > (cells.get(key)?.reach ?? 0)) cells.set(key, { reach, joints, p: p.clone() });
  }
  for (const mesh of surfaces) {
    // Coat tails count here even when excluded from seat and floor contact.
    if (mesh.skeleton !== skeleton || (mesh.userData.contact === false && !mesh.material.name?.startsWith('Garment_'))) continue;
    const { index, userData, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
    const count = userData.sourceVertexCount ?? position.count, used = new Uint8Array(count);
    if (index) for (const i of index.array) if (i < count) used[i] = 1;
    for (let i = 0; i < count; i++) {
      if (index && !used[i]) continue;
      let arm = 0, main = 0, most = 0;
      const joints = [];
      for (let j = 0; j < 4; j++) {
        const b = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
        if (!w) continue;
        joints.push([b, w]);
        if (segment[b] >= 0) arm += w;
        if (w > most) [main, most] = [b, w];
      }
      if (arm > .2 && arm < .8) continue; // continuous fabric or skin across the armhole
      Mesh.prototype.getVertexPosition.call(mesh, i, p).applyMatrix4(mesh.bindMatrix);
      if (arm > .5) {
        const { x, y, z } = axes[main] ?? {};
        if (!y) continue;
        q.copy(p).sub(bind[main]);
        const a = q.dot(x), b = q.dot(z), row = Math.floor(q.dot(y) / rows);
        const sector = Math.round(Math.atan2(b, a) * 10 / Math.PI), angle = sector * Math.PI / 10;
        keep(arms[bones[main].name.at(-1)], (main * 512 + row + 128) * 32 + sector + 10, a * Math.cos(angle) + b * Math.sin(angle), joints);
      } else {
        q.copy(p).sub(shoulder);
        if (-q.y < .2 * length || -q.y > 3.2 * length) continue;
        const sector = Math.round(Math.atan2(q.z, Math.abs(q.x)) * 18 / Math.PI);
        keep(trunks[q.x > 0 ? 'l' : 'r'], Math.floor(q.y / rows) * 32 + sector, Math.hypot(q.x, q.z), joints);
      }
    }
  }
  const profile = { skeleton, segment, matrices: bones.map(() => new Matrix4()), length,
    inverse: boneInverses[bones.findIndex(b => b.name === 'spine_03')] };
  for (const [side, s, sign] of [['left', 'l', 1], ['right', 'r', -1]]) {
    const bone = name => skeleton.getBoneByName(name + '_' + s);
    const arm = table([...arms[s].values()]), trunk = table([...trunks[s].values()]);
    profile[side] = { sign, arm, trunk, points: new Float64Array(3 * trunk.n), slopes: new Float64Array(4 * arm.n),
      upper: bone('upperarm'), half: bone('upperarm_half'), lower: bone('lowerarm'), hand: bone('hand') };
  }
  profiles.set(skeleton, profile);
  return profile;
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
function outline({ trunk, points }, matrices, depth) {
  const { rows, columns } = grid, p = [0, 0, 0], reach = 7;
  const width = depth * soft, ratio = Math.exp(-grid.z * grid.z / width);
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
    if (near < -reach || near >= rows + reach || x < Math.max(-.1, top[row(y)] - .1)) continue;
    // Step a Gaussian along the columns by its second ratio.
    const d = grid.front - z;
    let w = Math.exp((x + offset) / soft - .5 * d * d / width), step = Math.exp((d - grid.z / 2) * grid.z / width);
    for (let c = 0; c < columns; c++) {
      across[c] = w;
      w *= step;
      step *= ratio;
    }
    for (let r = Math.max(0, near - reach); r <= Math.min(rows - 1, near + reach); r++) {
      const d = r * grid.y + y, w = Math.exp(-.5 * d * d / (round.y * soft));
      for (let c = 0, k = r * columns; c < columns; c++) field[k++] += w * across[c];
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

// Symmetric 3 x 3 system by elimination. The joint stiffness keeps it definite.
function solve3([a, b, c, d, e, f], [u, v, w]) {
  const m = b / a, n = c / a, d1 = d - m * b, e1 = e - m * c, f1 = f - n * c;
  const v1 = v - m * u, k = e1 / d1, z = (w - n * u - k * v1) / (f1 - k * e1), y = (v1 - e1 * z) / d1;
  return [(u - b * y - c * z) / a, y, z];
}

// Split a sample into the shares carried by the trunk, both upper arm
// joints, the forearm and the hand. A trial pose then needs no skinning.
function shares({ rest, bone, weight }, i, matrices, segment) {
  const part = new Float64Array(20), x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
  for (let j = 4 * i; j < 4 * i + 4; j++) {
    const w = weight[j];
    if (!w) break;
    const e = matrices[bone[j]].elements, s = 4 * (segment[bone[j]] + 1);
    part[s] += w;
    part[s + 1] += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
    part[s + 2] += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
    part[s + 3] += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
  }
  return part;
}

// Find the balance of one arm. Lift is the angle at the shoulder in the
// plane of the chest, roll turns the upper arm inwards about its own axis
// and bend adds to the elbow. Work in metres of the fitted figure with x
// pointing outwards from the shoulder, so both sides share the geometry.
function settle(side, profile, turned, scale, swing, amount) {
  const { sign, arm, slopes, upper, half, lower, hand } = side, { skeleton, segment, matrices, length } = profile;
  const origin = new Vector3().setFromMatrixPosition(upper.matrixWorld);
  const frame = new Matrix4().makeRotationFromQuaternion(turned)
    .multiply(new Matrix4().makeScale(sign * scale, scale, scale)).setPosition(origin).invert();
  const joint = b => new Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(frame);
  const elbow = joint(lower), wrist = joint(hand), gain = amount * smoothstep(-elbow.y / length, .5, .8);
  if (!gain) return 0;
  skeleton.bones.forEach((b, i) => matrices[i].multiplyMatrices(b.matrixWorld, skeleton.boneInverses[i]).premultiply(frame));
  outline(side, matrices, 1 / MathUtils.lerp(1 / round.still, 1 / round.swinging, swing));
  let near = [];
  const p = [0, 0, 0];
  for (let i = 0; i < arm.n; i++) {
    skinPoint(arm, i, matrices, p);
    if (p[0] < .2 && boundary(p[1], p[2]) && p[0] - edge[0] < .07) near.push(shares(arm, i, matrices, segment));
  }
  // Start on the outside. Clearing every sample with the shoulder alone
  // leaves the balance a short way to go from first contact.
  let lift = 0;
  for (let pass = 0; pass < 2; pass++) {
    const c = Math.cos(lift), s = Math.sin(lift), c2 = Math.cos(lift / 2), s2 = Math.sin(lift / 2);
    let sum = 1;
    near = near.filter(part => {
      const x = part[5] + part[13] + part[17], y = part[6] + part[14] + part[18];
      const px = part[1] + c * x - s * y + c2 * part[9] - s2 * part[10], py = part[2] + s * x + c * y + s2 * part[9] + c2 * part[10];
      if (!boundary(py, part[3] + part[7] + part[11] + part[15] + part[19])) return true;
      const depth = contact.gap + edge[0] - px;
      sum += Math.exp(clamp(depth / -py / .008, -40, 60));
      return depth > -.11;
    });
    lift += .008 * Math.log(sum);
  }
  const along = elbow.clone().normalize(), fore = wrist.clone().sub(elbow).normalize();
  // The elbow's own hinge, or straight across the body for a straight arm.
  const hinge = along.clone().cross(fore).addScaledVector(X, -.03).projectOnPlane(fore).normalize();

  const q = [lift, 0, 0], shifts = new Float64Array(20), m = [0, 1, 2, 3, 4].map(() => new Matrix4()), v = new Vector3();
  const { tilt } = stiffness, joints = [stiffness.lift, stiffness.roll, stiffness.bend], k = contact.stiffness * gain;
  let turns;
  for (let pass = 0; ; pass++) {
    const shoulder = rotation(Z, q[0]).multiply(rotation(along, q[1]));
    const forearm = shoulder.clone().multiply(rotation(hinge, q[2])).multiply(rotation(fore, -share * q[1]));
    const palm = forearm.clone().multiply(rotation(fore, (share - 1) * q[1]));
    turns = [shoulder, new Quaternion().slerp(shoulder, .5), forearm, palm];
    if (pass === passes) break;
    // Rigid motion of each share about its own joint.
    const e = elbow.clone().applyQuaternion(shoulder), w = wrist.clone().sub(elbow).applyQuaternion(forearm).add(e);
    [[zero, zero], [zero, zero], [elbow, e], [wrist, w]].forEach(([from, to], i) => {
      m[i + 1].makeRotationFromQuaternion(turns[i]);
      v.copy(from).applyQuaternion(turns[i]).sub(to).negate().toArray(shifts, 4 * i + 4);
    });
    const axis = along.clone().applyQuaternion(shoulder), h = hinge.clone().applyQuaternion(shoulder), f = fore.clone().applyQuaternion(forearm);
    const lean = f.clone().sub(fore), turn = [Z, axis, h].map(axis => axis.clone().cross(f));
    // Depth of every sample behind the outline, and its change with each angle.
    let n = 0;
    for (const part of near) {
      let x = part[1], y = part[2], z = part[3];
      for (let s = 4; s < 20; s += 4) {
        const w = part[s];
        if (!w) continue;
        const e = m[s / 4].elements, px = part[s + 1], py = part[s + 2], pz = part[s + 3];
        x += e[0] * px + e[4] * py + e[8] * pz + w * shifts[s];
        y += e[1] * px + e[5] * py + e[9] * pz + w * shifts[s + 1];
        z += e[2] * px + e[6] * py + e[10] * pz + w * shifts[s + 2];
      }
      if (!boundary(y, z)) continue;
      const depth = contact.gap + contact.fold * (1 - smoothstep(-y / length, .45, .95)) + edge[0] - x, sy = edge[1], sz = edge[2];
      if (depth < -.1) continue;
      const about = (a, qx, qy, qz) => a.z * qy - a.y * qz + sy * (a.z * qx - a.x * qz) + sz * (a.x * qy - a.y * qx);
      const low = part[12] + part[16], moving = part[4] + .5 * part[8] + low;
      // A sleeve slides round the upper arm, so contact there doesn't roll it.
      let roll = .35 * (moving - low) * about(axis, x, y, z), bend = 0;
      if (low) {
        roll += low * about(axis, x, y, z) - low * share * about(f, x - e.x, y - e.y, z - e.z) - part[16] * (1 - share) * about(f, x - w.x, y - w.y, z - w.z);
        bend = low * about(h, x - e.x, y - e.y, z - e.z);
      }
      slopes[4 * n] = depth; slopes[4 * n + 1] = moving * (y + sy * x); slopes[4 * n + 2] = roll; slopes[4 * n++ + 3] = bend;
    }
    // Newton's method on the total energy. The onset of contact starts wide
    // and narrows, so no step runs past the surface before meeting it.
    const d = [0, 0, 0], pull = joints.map((k, i) => k * q[i] + tilt * lean.dot(turn[i])), weight = [];
    [Z, axis, h].forEach((axis, i) => {
      for (let j = i; j < 3; j++) weight.push((i === j ? joints[i] : 0) + tilt * (turn[i].dot(turn[j]) + axis.clone().cross(turn[j]).dot(lean)));
    });
    for (let step = 0; step < steps; step++) {
      const smooth = contact.onset * (1 + 4 * Math.max(0, 1 - step / (steps - 4)) ** 2);
      const H = weight.slice(), [a, b, c] = d;
      const g = [pull[0] + H[0] * a + H[1] * b + H[2] * c, pull[1] + H[1] * a + H[3] * b + H[4] * c, pull[2] + H[2] * a + H[4] * b + H[5] * c];
      for (let i = 0; i < 4 * n; i += 4) {
        const a = slopes[i + 1], b = slopes[i + 2], c = slopes[i + 3], depth = slopes[i] + a * d[0] + b * d[1] + c * d[2];
        if (depth <= -smooth) continue;
        // The cloth takes up the load gradually over twice the onset.
        const u = Math.min(1, (depth + smooth) / (2 * smooth)), stiff = k * u * u * (3 - 2 * u);
        const force = k * (u < 1 ? smooth * u * u * u * (2 - u) : depth);
        g[0] += force * a; g[1] += force * b; g[2] += force * c;
        H[0] += stiff * a * a; H[1] += stiff * a * b; H[2] += stiff * a * c; H[3] += stiff * b * b; H[4] += stiff * b * c; H[5] += stiff * c * c;
      }
      solve3(H, g).forEach((v, i) => { d[i] -= v; });
    }
    d.forEach((v, i) => { q[i] += clamp(relax * v, -.4, .4); });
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
  return q[0];
}

// Up is the direction the arms hang from. Pass the figure's own when it lies
// or tilts as a whole. A side takes a number to ease contact in. Swing runs from 0 at rest to 1 for a full arm swing.
export function solveArmClearance(skeleton, enabled = {}) {
  const surfaces = contactSurfaces.get(skeleton), result = { left: 0, right: 0 };
  if (!surfaces || enabled === false || (enabled.left === false && enabled.right === false)) return result;
  const profile = profiles.get(skeleton) ?? calibrate(skeleton, surfaces);
  skeleton.getBoneByName('pelvis').updateWorldMatrix(true, true);
  // Upright axes that turn with the chest.
  const up = enabled.up ?? Y, chest = skeleton.getBoneByName('spine_03');
  const forward = Z.clone().transformDirection(chest.matrixWorld.clone().multiply(profile.inverse)).projectOnPlane(up).normalize();
  const turned = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(up.clone().cross(forward), up, forward));
  const scale = chest.matrixWorld.getMaxScaleOnAxis() / profile.inverse.clone().invert().getMaxScaleOnAxis();
  for (const side of ['left', 'right']) {
    result[side] = settle(profile[side], profile, turned, scale, clamp(enabled.swing ?? 0, 0, 1), Number(enabled[side] ?? 1));
  }
  return result;
}
