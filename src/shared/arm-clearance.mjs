// A free arm hangs from the shoulder and rests against whatever is worn.
// Balance its weight, the slack in its joints and the contact with the posed
// clothes. The result depends on the pose alone, never on the frame before.
import { MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { contactSurfaces, wornLevels } from './cloth.mjs';
import { finish } from './pose-grid.mjs';
import { unposed } from './own-geometry.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const profiles = new WeakMap();
const linear = new Matrix3(), zero = new Vector3(), X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);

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
const contact = { stiffness: 1100, onset: .016, palm: .014 }, thin = { gap: -.009, sink: .018 }, padded = { gap: -.007, sink: .010 };
// Radii of the paraboloids over the worn surface, in height and in depth.
// A swinging arm is too heavy to dip into every hollow it passes, so the
// surface is drawn flatter along its path.
const round = { y: .06, still: .20, swinging: .90 }, soft = .003;
const armhole = .6, strip = .012, ring = .02, passes = 4, steps = 30, relax = .8;
// Only the sweater yarns compress at the ribs. The hoodie has a second
// layer at the pouch and needs its full clearance as the elbow comes in.
const knits = new Set(['knit', 'rib', 'wool']);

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
export function* calibrate(skeleton, surfaces = contactSurfaces.get(skeleton)) {
  const { bones, boneInverses } = skeleton;
  const bind = bones.map((_, i) => new Vector3().setFromMatrixPosition(boneInverses[i].clone().invert()));
  const segment = bones.map(b => segmentOf(b.name));
  // The joints that carry the flesh of an elbow or a wrist count as the bone they sit on.
  const stems = bones.map((b, i) => /^(upperarm_fold|hand_half|lowerarm_(half|fold|twist_0\d))_/.test(b.name) ? bones.findIndex(s => s.name === b.name.replace(/_(half|fold|twist_0\d)/, '')) : i);
  const at = name => bind[bones.findIndex(b => b.name === name)];
  // Straight axes from each joint to the next one along the limb.
  const axes = stems.map(i => {
    if (segment[i] < 0) return null;
    const b = bones[i], child = b.children.findLast(c => c.isBone && segmentOf(c.name) >= 0 && !/^hand_half|_(fold|twist_0\d)_/.test(c.name));
    const next = b.name.startsWith('hand_') ? at(b.name.replace('hand', 'middle_01'))
      : b.name.startsWith('upperarm_') ? at('lowerarm_' + b.name.at(-1)) : child && bind[bones.indexOf(child)];
    const from = next ? bind[i] : bind[bones.indexOf(b.parent)], to = next ?? bind[i];
    const y = to.clone().sub(from).normalize(), x = Z.clone().cross(y).normalize();
    return { y, x, z: x.clone().cross(y) };
  });
  const arms = { l: new Map(), r: new Map() }, trunks = { l: new Map(), r: new Map() };
  const shoulder = at('upperarm_l').clone().lerp(at('upperarm_r'), .5), length = at('upperarm_l').distanceTo(at('lowerarm_l'));
  const p = new Vector3(), q = new Vector3(), from = new Vector3(), to = new Vector3();
  // The joints of the point in hand, the heaviest first.
  const held = new Uint16Array(9), shares = new Float64Array(9);
  let holding = 0;
  function keep(cells, key, reach, source) {
    if (reach > (cells.get(key)?.reach ?? 0)) cells.set(key, { reach, joints: Array.from({ length: holding }, (_, j) => [held[j], shares[j]]), source, p: p.clone() });
  }
  for (const mesh of surfaces) {
    // Coat tails and a cast on the arm count here even when excluded from seat and floor contact.
    // A cape hangs over the arms and goes where they go.
    if (mesh.skeleton !== skeleton || mesh.userData.overArms || (mesh.userData.contact === false && !mesh.userData.onArm && !mesh.material.name?.startsWith('Garment_'))) continue;
    const { index, userData, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
    const count = userData.sourceVertexCount ?? position.count, used = new Uint8Array(position.count);
    if (index) for (const i of index.array) used[i] = 1;
    // Many edges share a vertex, and each one goes through all the shapes of the mesh.
    const places = new Float64Array(3 * position.count).fill(NaN), bound = new Float64Array(4 * position.count), bone = new Uint16Array(4 * position.count);
    for (let i = 0; i < position.count; i++) for (let j = 0; j < 4; j++) {
      bound[4 * i + j] = skinWeight.getComponent(i, j);
      bone[4 * i + j] = skinIndex.getComponent(i, j);
    }
    const at = (i, out) => {
      if (places[3 * i] === places[3 * i]) return out.fromArray(places, 3 * i);
      unposed(mesh, i, out).applyMatrix4(mesh.bindMatrix).toArray(places, 3 * i);
      return out;
    };
    function add(v, part) {
      for (let k = 4 * v; k < 4 * v + 4; k++) {
        const w = part * bound[k];
        if (!w) continue;
        let j = 0;
        while (j < holding && held[j] !== bone[k]) j++;
        if (j === holding) [held[holding], shares[holding++]] = [bone[k], 0];
        shares[j] += w;
      }
    }
    function landmark(i, end, t) {
      let arm = 0, main = 0, most = 0, sum = 0;
      holding = 0;
      add(i, t ? 1 - t : 1);
      if (t) add(end, t);
      for (let k = 1; k < holding; k++) {
        const b = held[k], w = shares[k];
        let j = k;
        for (; j && shares[j - 1] < w; j--) [held[j], shares[j]] = [held[j - 1], shares[j - 1]];
        [held[j], shares[j]] = [b, w];
      }
      holding = Math.min(holding, 4);
      for (let j = 0; j < holding; j++) sum += shares[j];
      for (let j = 0; j < holding; j++) {
        const b = held[j], w = shares[j] /= sum;
        if (segment[b] >= 0) arm += w;
        if (w > most) [main, most] = [stems[b], w];
      }
      if (arm > .2 && arm < .8) return; // continuous fabric or skin across the armhole
      if (arm > .5) {
        const { x, y, z } = axes[main] ?? {};
        if (!y) return;
        q.copy(p).sub(bind[main]);
        // Down to here arm and trunk meet in the armpit. That fold closes, it never holds the arm off.
        if (segment[main] < 2 && q.dot(y) < armhole * length) return;
        const a = q.dot(x), b = q.dot(z), row = Math.floor(q.dot(y) / ring);
        const fine = segment[main] < 3 ? 1 : 2; // a hand is slim
        const sector = fine * Math.round(Math.atan2(b, a) * 10 / Math.PI / fine), angle = sector * Math.PI / 10;
        keep(arms[bones[main].name.at(-1)], (main * 512 + row + 128) * 32 + sector + 10, a * Math.cos(angle) + b * Math.sin(angle));
      } else {
        q.copy(p).sub(shoulder);
        if (-q.y < armhole * length || -q.y > 4 * length) return;
        const column = Math.round(q.z / .02);
        keep(trunks[q.x > 0 ? 'l' : 'r'], Math.floor(q.y / strip) * 64 + column, Math.abs(q.x), { mesh, i, end, t });
      }
    }
    for (let i = 0; i < count; i++) {
      if (!(i % 2048)) yield;
      if (index && !used[i]) continue;
      at(i, p);
      landmark(i);
    }
    // A refined mesh remembers the triangles it divided.
    const faces = (userData.sourceIndex ?? index)?.array ?? [];
    for (let k = 0; k < faces.length; k++) {
      if (!(k % 6144)) yield;
      const a = faces[k], b = faces[k % 3 === 2 ? k - 2 : k + 1], i = Math.min(a, b), end = Math.max(a, b);
      // Most edges are short.
      let far = 0;
      for (let j = 0; j < 3; j++) far += (places[3 * i + j] - places[3 * end + j]) ** 2;
      if (far <= strip * strip) continue;
      const pieces = Math.ceil(at(i, from).distanceTo(at(end, to)) / strip);
      for (let n = 1; n < pieces; n++) {
        p.lerpVectors(from, to, n / pieces);
        landmark(i, end, n / pieces);
      }
    }
  }
  // Batting of 13 mm fills a winter jacket.
  const padding = clamp(Math.max(0, ...surfaces.map(mesh => mesh.userData.padding ?? 0)) / .013, 0, 1);
  const knit = surfaces.some(mesh => mesh.material.name === 'Garment_top' && knits.has(mesh.material.userData.textile))
    && !surfaces.some(mesh => mesh.material.name === 'Garment_outerwear');
  const profile = { skeleton, segment, matrices: bones.map(() => new Matrix4()), length,
    gap: lerp(thin.gap, padded.gap, padding), sink: lerp(thin.sink, padded.sink, padding), sleeveGive: knit ? .009 : 0,
    inverse: boneInverses[bones.findIndex(b => b.name === 'spine_03')] };
  for (const [side, s, sign] of [['left', 'l', 1], ['right', 'r', -1]]) {
    const bone = name => skeleton.getBoneByName(name + '_' + s);
    const samples = [...trunks[s].values()], arm = table([...arms[s].values()]), trunk = table(samples);
    const cloth = samples.map(({ source }, k) => ({ ...source, k: 3 * k })).filter(c => c.mesh.material.name !== 'Human_skin');
    profile[side] = { sign, arm, trunk, posed: { ...trunk, rest: trunk.rest.slice() }, cloth, points: new Float64Array(3 * trunk.n), parts: new Float64Array(20 * arm.n + 20), slopes: new Float64Array(4 * arm.n), live: new Uint32Array(arm.n),
      upper: bone('upperarm'), half: bone('upperarm_half'), lower: bone('lowerarm'), hand: bone('hand') };
  }
  profiles.set(skeleton, profile);
  return profile;
}

// The three stitches of another level around the place each sample was cut from.
function findTwins(skeleton, { cloth }, level) {
  const { lod, cut } = wornLevels.get(skeleton), p = new Vector3(), q = new Vector3();
  const at = (mesh, i, out) => out.fromArray(cut.get(mesh) ?? mesh.geometry.attributes.position.array, 3 * i);
  return cloth.map(({ mesh, i, end, t }) => {
    at(mesh, i, p);
    if (t) p.lerp(at(mesh, end, q), t);
    let near = [];
    for (const other of lod[level]) {
      if (other.material.name !== mesh.material.name || !cut.has(other)) continue;
      const rest = cut.get(other), now = other.geometry.attributes.position.array;
      for (let i = 0; i < rest.length; i += 3) {
        const d = (rest[i] - p.x) ** 2 + (rest[i + 1] - p.y) ** 2 + (rest[i + 2] - p.z) ** 2;
        if (near.length === 3 && d >= near[2].d) continue;
        near = [...near, { d, i, cut: rest, now }].sort((a, b) => a.d - b.d).slice(0, 3);
      }
    }
    const total = near.reduce((sum, { d }) => sum + 1 / (d + 1e-6), 0);
    return near.map(({ d, ...stitch }) => ({ ...stitch, w: 1 / (d + 1e-6) / total }));
  });
}

// Coat tails and lined hems take a new shape in each pose. Read the clothes
// again where the arms may touch them and return the largest move in metres.
// Where another level took up the pose, the samples move as its cloth does.
// Only a solve with `posed` set uses them. Motion solvers keep to the fitted
// shape, so a moment in a walk never depends on the pose set before it.
export function sampleClothes(skeleton, level = 0) {
  const profile = profiles.get(skeleton), p = new Vector3(), q = new Vector3();
  let moved = 0;
  if (profile) for (const side of [profile.left, profile.right]) {
    const { cloth, trunk, posed: { rest } } = side, twins = level && (side.twins ??= findTwins(skeleton, side, level));
    for (let n = 0; n < cloth.length; n++) {
      const { mesh, i, end, t, k } = cloth[n];
      if (level) {
        p.setScalar(0);
        for (const { cut, now, i, w } of twins[n]) {
          p.x += w * (now[i] - cut[i]); p.y += w * (now[i + 1] - cut[i + 1]); p.z += w * (now[i + 2] - cut[i + 2]);
        }
        p.applyMatrix3(linear.setFromMatrix4(mesh.bindMatrix)).add(q.fromArray(trunk.rest, k));
      }
      else {
        unposed(mesh, i, p);
        if (t) p.lerp(unposed(mesh, end, q), t);
        p.applyMatrix4(mesh.bindMatrix);
      }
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
// exponential domain that is a sum of Gaussians, separable in both axes:
// share every landmark between the four nodes around it, then blur the
// columns and the rows. Only the part the arm can reach is needed,
// between `front` and `back` and down to `low`.
const grid = { rows: 92, columns: 36, y: .01, z: .025, front: .44 }, reach = 7, rim = grid.rows + 2 * reach;
const field = new Float64Array(grid.rows * grid.columns), bins = new Float64Array(rim * (grid.columns + 1)), across = new Float64Array(rim * grid.columns);
const top = new Float64Array(rim), kernelY = blur(round.y * soft, grid.y, reach), kernels = new Map();
// Half a Gaussian on the grid, and the height a landmark loses by standing
// between two nodes, for 32 places on the way.
// In depth it reaches seven deviations, where a landmark has sunk 7 cm. Cut
// off sooner, a hip still in play would switch the outline on and off.
function blur(width, step, wide) {
  const at = d => Math.exp(-.5 * (d * step) ** 2 / width);
  return { wide, weight: Float64Array.from({ length: wide + 1 }, (_, i) => at(i)),
    lost: Float64Array.from({ length: 33 }, (_, i) => 1 / ((1 - i / 32) * at(i / 32) + i / 32 * at(1 - i / 32))) };
}
function outline(trunk, points, matrices, depth, front, back, low) {
  const { rows, columns } = grid, p = [0, 0, 0], width = depth * soft;
  let kernelZ = kernels.get(depth);
  if (!kernelZ) {
    if (kernels.size > 40) kernels.clear();
    kernels.set(depth, kernelZ = blur(width, grid.z, Math.ceil(7 * Math.sqrt(width) / grid.z)));
  }
  const offset = .36; // keeps the far tails above the smallest double
  field.fill(-1);
  bins.fill(0);
  top.fill(-1);
  const first = Math.max(0, Math.floor((grid.front - front) / grid.z)), last = Math.min(columns - 1, Math.ceil((grid.front - back) / grid.z));
  const row = y => clamp(Math.round(-y / grid.y) + reach, 0, rim - 1);
  for (let i = 0; i < trunk.n; i++) {
    skinPoint(trunk, i, matrices, p);
    points[3 * i] = p[0]; points[3 * i + 1] = p[1]; points[3 * i + 2] = p[2];
    top[row(p[1])] = Math.max(top[row(p[1])], p[0]);
  }
  for (let i = 0; i < 3 * trunk.n; i += 3) {
    const x = points[i], y = points[i + 1], v = -y / grid.y + reach, u = (grid.front - points[i + 2]) / grid.z;
    const r = Math.floor(v), c = Math.floor(u), f = v - r, g = u - c;
    // The front and back of the body never reach a hanging arm.
    if (r < 0 || r >= rim - 1 || c < 0 || c >= columns || x < Math.max(-.3, top[row(y)] - .1)) continue;
    const w = Math.exp((x + offset) / soft) * kernelY.lost[Math.round(32 * f)] * kernelZ.lost[Math.round(32 * g)];
    const k = r * (columns + 1) + c;
    bins[k] += w * (1 - f) * (1 - g); bins[k + 1] += w * (1 - f) * g;
    bins[k + columns + 1] += w * f * (1 - g); bins[k + columns + 2] += w * f * g;
  }
  const deep = clamp(Math.ceil(-low / grid.y), 1, rows);
  for (let r = 0; r < deep + 2 * reach; r++) {
    const from = r * (columns + 1), to = r * columns, { wide, weight } = kernelZ;
    for (let c = first; c <= last; c++) {
      const start = Math.max(0, c - wide), end = Math.min(columns, c + wide);
      let sum = 0;
      for (let k = start; k <= end; k++) sum += bins[from + k] * weight[k < c ? c - k : k - c];
      across[to + c] = sum;
    }
  }
  const { weight } = kernelY;
  for (let r = 0; r < deep; r++) for (let c = first; c <= last; c++) {
    const k = (r + reach) * columns + c;
    let sum = across[k] * weight[0];
    for (let d = 1, step = columns; d <= reach; d++, step += columns) sum += weight[d] * (across[k - step] + across[k + step]);
    if (sum > 0) field[r * columns + c] = soft * Math.log(sum) - offset;
  }
}

// Cubic B-spline over the outline: x and its slope by height.
const edge = [0, 0];
function boundary(y, z) {
  const { rows, columns } = grid, v = -y / grid.y, u = (grid.front - z) / grid.z, r = Math.floor(v), c = Math.floor(u);
  if (!(r >= 1 && r < rows - 2 && c >= 1 && c < columns - 2)) return false;
  const t = u - c, s = 1 - t, a = s * s * s / 6, b = (4 - 6 * t * t + 3 * t * t * t) / 6, d = (4 - 6 * s * s + 3 * s * s * s) / 6, e = t * t * t / 6;
  const g = v - r, h = 1 - g;
  let x = 0, dy = 0;
  for (let i = 0, k = (r - 1) * columns + c - 1; i < 4; i++, k += columns) {
    const f0 = field[k], f1 = field[k + 1], f2 = field[k + 2], f3 = field[k + 3];
    if (f0 === -1 || f1 === -1 || f2 === -1 || f3 === -1) return false;
    const row = a * f0 + b * f1 + d * f2 + e * f3;
    x += row * (i === 0 ? h * h * h : i === 1 ? 4 - 6 * g * g + 3 * g * g * g : i === 2 ? 4 - 6 * h * h + 3 * h * h * h : g * g * g);
    dy += row * (i === 0 ? -h * h : i === 1 ? 3 * g * g - 4 * g : i === 2 ? 4 * h - 3 * h * h : g * g);
  }
  edge[0] = x / 6; edge[1] = -dy / (2 * grid.y);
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

// The frame of one arm: metres of the fitted figure from the shoulder, with x outwards.
function frameOf({ sign, upper, lower, hand }, turned, scale) {
  const frame = new Matrix4().makeRotationFromQuaternion(turned)
    .multiply(new Matrix4().makeScale(sign * scale, scale, scale)).setPosition(new Vector3().setFromMatrixPosition(upper.matrixWorld)).invert();
  const joint = b => new Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(frame);
  return { frame, elbow: joint(lower), wrist: joint(hand) };
}

// The turns of the upper arm, its second joint, the forearm and the hand.
function turnsOf(along, fore, lift, tilt) {
  const raised = rotation(Z, lift), hung = rotation(Z, tilt), axis = along.clone().applyQuaternion(raised);
  // Roll towards the plane through the new forearm. The slack of the elbow
  // takes up the other half. A straight elbow has no plane and keeps its roll.
  const a = fore.clone().applyQuaternion(raised).projectOnPlane(axis), b = fore.clone().applyQuaternion(hung).projectOnPlane(axis);
  const roll = .5 * Math.atan2(a.clone().cross(b).dot(axis), a.dot(b) + .004);
  const shoulder = raised.multiply(rotation(along, roll));
  return [shoulder, new Quaternion().slerp(shoulder, .5), hung.clone().multiply(rotation(fore, (1 - share) * roll)), hung];
}

// Find the balance of one arm, a pendulum of two links. Lift swings the upper
// arm out from the shoulder and tilt the forearm out from plumb. The elbow is
// a hinge, so where they differ the upper arm also rolls inwards and the elbow
// bends. Work in metres of the fitted figure with x pointing outwards from the
// shoulder, so both sides share the geometry.
// Returns { lift, tilt } in radians, or null for an arm that doesn't hang.
function weigh(side, trunk, profile, turned, scale, swing, amount) {
  const { arm, parts, slopes, live } = side, { skeleton, segment, matrices, length, gap, sink, sleeveGive } = profile;
  const { frame, elbow, wrist } = frameOf(side, turned, scale), gain = amount * smoothstep(-elbow.y / length, .5, .8);
  if (!gain) return null;
  skeleton.bones.forEach((b, i) => matrices[i].multiplyMatrices(b.matrixWorld, skeleton.boneInverses[i]).premultiply(frame));
  // Keep the samples on the near side of the arm. The far side follows them.
  let near = 0, lift = 0, front = -Infinity, back = Infinity, low = Infinity;
  for (let i = 0; i < arm.n; i++) {
    const o = 20 * near;
    shares(arm, i, matrices, segment, parts, o);
    const x = parts[o + 1] + parts[o + 5] + parts[o + 9] + parts[o + 13] + parts[o + 17];
    const y = parts[o + 2] + parts[o + 6] + parts[o + 10] + parts[o + 14] + parts[o + 18];
    const z = parts[o + 3] + parts[o + 7] + parts[o + 11] + parts[o + 15] + parts[o + 19];
    const t = clamp(y / elbow.y, 0, 1), u = clamp((y - elbow.y) / Math.min(-.1, wrist.y - elbow.y), 0, 2);
    if (x >= .2 || x > elbow.x * t + (wrist.x - elbow.x) * u + .035) continue;
    front = Math.max(front, z);
    back = Math.min(back, z);
    low = Math.min(low, y);
    near++;
  }
  outline(trunk, side.points, matrices, 1 / MathUtils.lerp(1 / round.still, 1 / round.swinging, swing), front + .08, back - .08, low - .05);
  // Start on the outside. Clearing every sample by turning the whole arm
  // leaves the balance a short way to go from first contact. A few of the
  // samples will do for that.
  const sparse = 3;
  for (let pass = 0; pass < 2; pass++) {
    const c = Math.cos(lift), s = Math.sin(lift), c2 = Math.cos(lift / 2), s2 = Math.sin(lift / 2);
    let sum = 1;
    for (let o = 0; o < 20 * near; o += 20 * sparse) {
      const x = parts[o + 5] + parts[o + 13] + parts[o + 17], y = parts[o + 6] + parts[o + 14] + parts[o + 18];
      const px = parts[o + 1] + c * x - s * y + c2 * parts[o + 9] - s2 * parts[o + 10];
      const py = parts[o + 2] + s * x + c * y + s2 * parts[o + 9] + c2 * parts[o + 10];
      if (boundary(py, parts[o + 3] + parts[o + 7] + parts[o + 11] + parts[o + 15] + parts[o + 19]))
        sum += sparse * Math.exp(clamp((gap + edge[0] - px) / -py / .008, -40, 60));
    }
    lift += .008 * Math.log(sum);
  }
  const along = elbow.clone().normalize(), fore = wrist.clone().sub(elbow).normalize();
  const shifts = new Float64Array(20), m = [0, 1, 2, 3, 4].map(() => new Matrix4()), v = new Vector3();
  // Stiff cloth answers to the order of magnitude, hence the steep power.
  const k = contact.stiffness * gain ** 4;
  let tilt = lift;
  for (let i = 0; i < near; i++) live[i] = 20 * i;
  for (let pass = 0; pass < passes; pass++) {
    const turns = turnsOf(along, fore, lift, tilt), [shoulder, , , hung] = turns;
    // Rigid motion of each share about its own joint.
    const e = elbow.clone().applyQuaternion(shoulder), w = wrist.clone().sub(elbow).applyQuaternion(hung).add(e);
    [[zero, zero], [zero, zero], [elbow, e], [wrist, w]].forEach(([from, to], i) => {
      m[i + 1].makeRotationFromQuaternion(turns[i]);
      v.copy(from).applyQuaternion(turns[i]).sub(to).negate().toArray(shifts, 4 * i + 4);
    });
    // Depth of every sample behind the outline, and its change with each angle.
    // One well clear of it at the first balance stays clear, unless it is on
    // a forearm that has yet to swing in below a raised elbow.
    let n = 0, kept = 0;
    for (let i = 0; i < near; i++) {
      const o = live[i];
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
      // Knit gives at the side of the chest and around the elbow, while the
      // lower sleeve and the hand keep their clearance.
      const give = sleeveGive && sleeveGive * (1 - swing) * (1 - smoothstep(-y / length, .85, 1.50)) * (1 - palm);
      const depth = gap - sink * pit - give + contact.palm * palm + edge[0] - x;
      const low = parts[o + 12] + palm, high = parts[o + 4] + .5 * parts[o + 8], slope = edge[1];
      if (depth < (pass ? -.07 : -.1) - .4 * low * Math.max(0, tilt - .15)) continue;
      live[kept++] = o;
      slopes[n++] = depth;
      slopes[n++] = high * (y + slope * x) + low * (e.y + slope * e.x);
      slopes[n++] = low * (y - e.y + slope * (x - e.x));
      slopes[n++] = k * (1 + 2 * palm);
    }
    near = kept;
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
      if (step > 5 && Math.abs(turnA) + Math.abs(turnB) < 1e-5) break;
    }
    const ease = pass < passes - 1 ? relax : 1;
    lift += clamp(ease * da, -.4, .4);
    tilt += clamp(ease * db, -.4, .4);
  }
  return { lift, tilt };
}

// Take the arm to that balance.
function hangArm(side, turned, scale, { lift, tilt }) {
  const { sign, upper, half, lower, hand } = side, { elbow, wrist } = frameOf(side, turned, scale);
  const turns = turnsOf(elbow.clone().normalize(), wrist.sub(elbow).normalize(), lift, tilt), inverse = turned.clone().invert();
  // Mirror the turns back and apply them from the hand up, in world space.
  const world = q => new Quaternion(q.x, sign * q.y, sign * q.z, q.w).premultiply(turned).multiply(inverse);
  const placed = [upper, half, lower, hand].map((b, i) => b && world(turns[i]).multiply(b.getWorldQuaternion(new Quaternion())));
  [upper, half, lower, hand].forEach((b, i) => {
    if (!b) return;
    b.quaternion.copy(b.parent.getWorldQuaternion(new Quaternion()).invert()).multiply(placed[i]).normalize();
    b.updateWorldMatrix(false, i > 0);
  });
}

// Up is the direction the arms hang from. Pass the figure's own when it lies
// or tilts as a whole. A side takes a number from 0 to 1 to ease contact in,
// or false to leave that arm alone. Swing is 1 for a full walking arm swing.
export function solveArmClearance(skeleton, enabled = {}) {
  const angles = weighArms(skeleton, enabled), result = { left: 0, right: 0 };
  hangArms(skeleton, enabled, angles);
  for (const side in angles) result[side] = angles[side].lift;
  return result;
}

function chestOf(skeleton, profile, up = Y) {
  // Upright axes that turn with the chest: its rotation less the shortest
  // swing that brings it upright, which holds through any lean.
  const chest = skeleton.getBoneByName('spine_03');
  const turned = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(chest.matrixWorld.clone().multiply(profile.inverse)));
  turned.premultiply(new Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(turned), up));
  return { turned, scale: chest.matrixWorld.getMaxScaleOnAxis() / profile.inverse.clone().invert().getMaxScaleOnAxis() };
}

// The balance of the arms in the present pose, without moving them, as
// { left: { lift, tilt }, right }. An arm that doesn't hang freely is missing.
export function weighArms(skeleton, enabled = {}) {
  const surfaces = contactSurfaces.get(skeleton), angles = {};
  if (!surfaces || enabled === false || (enabled.left === false && enabled.right === false)) return angles;
  const profile = profiles.get(skeleton) ?? finish(calibrate(skeleton, surfaces));
  skeleton.getBoneByName('pelvis').updateWorldMatrix(true, true);
  const { turned, scale } = chestOf(skeleton, profile, enabled.up);
  for (const side of ['left', 'right']) {
    const trunk = enabled.posed ? profile[side].posed : profile[side].trunk;
    const found = weigh(profile[side], trunk, profile, turned, scale, clamp(enabled.swing ?? 0, 0, 1), Number(enabled[side] ?? 1));
    if (found) angles[side] = found;
  }
  return angles;
}

// Turn the arms of the present pose by the angles of `weighArms`.
export function hangArms(skeleton, { up } = {}, angles = {}) {
  const profile = profiles.get(skeleton);
  if (!profile || !(angles.left || angles.right)) return;
  skeleton.getBoneByName('pelvis').updateWorldMatrix(true, true);
  const { turned, scale } = chestOf(skeleton, profile, up);
  for (const side in angles) hangArm(profile[side], turned, scale, angles[side]);
}
