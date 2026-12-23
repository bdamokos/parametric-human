// Face shape: a longer nose, a wider jaw, fuller lips, one brow higher than the
// other. Smooth fields around the landmarks of the bind pose move the skin, so
// brows, lashes and lids go along at every level of detail. The result acts as
// one more identity target. The eyeballs keep their size and stay in their lids,
// and the row of teeth is as wide as its mouth.
import { Float32BufferAttribute, MathUtils, Vector3 } from 'three';
import { unevenFace } from './asymmetry.mjs';
import { contract } from './contract.mjs';
import { addIdentity } from './geometry.mjs';
import { finite } from './math.mjs';
import { chartAt } from './mouth/lips.mjs';

export const FACE = 'face';
const mm = .001, rad = Math.PI / 180, { traits, range } = contract.face;
const interior = /_(teeth|tongue|throat|gums|mouth)$/, globes = contract.asset.materials.eyes;

// { nose_width: .5 } checked, or null for the face of the base.
export function readFace(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected face as an object of traits');
  for (const [name, v] of Object.entries(value)) {
    if (!traits.includes(name)) throw new RangeError('Unknown face trait ' + name);
    if (finite(v, name) < range[0] || v > range[1]) throw new RangeError('Expected ' + name + ' from ' + range[0] + ' to ' + range[1]);
  }
  return Object.values(value).some(Boolean) ? value : null;
}

// Heights and depths of the profile, read from the middle of the face. The
// lips meet where the skin outside ends and their lining begins.
function landmarksOf(points, eye, chart) {
  const middle = points.filter(([x, y]) => Math.abs(x) < 1.5 * mm && y > eye.y - .16 && y < eye.y + .02);
  const peak = (low, high, sign = 1, deep = -Infinity) => middle.reduce((best, p) =>
    p[1] > low && p[1] < high && p[2] > deep && (!best || sign * p[2] > sign * best[2]) ? p : best, null);
  const tip = peak(eye.y - .06, eye.y - .025);
  const base = tip && peak(tip[1] - .02, tip[1] - .006, -1, tip[2] - .03), root = tip && peak(tip[1] + .025, tip[1] + .05, -1, tip[2] - .03);
  const upper = base && peak(base[1] - .016, base[1] - .005), lower = base && peak(base[1] - .033, base[1] - .021);
  const inside = p => chart && (chartAt(chart, points.indexOf(p))?.[0] ?? 0) < -.1;
  const parting = lower && middle.reduce((best, p) => p[1] > lower[1] && p[1] < upper[1] && p[2] > upper[2] - 10 * mm && !inside(p) && !(best?.[2] <= p[2]) ? p : best, null);
  const skin = lower && middle.filter(p => p[1] < lower[1] && p[2] > lower[2] - 26 * mm), chin = skin?.reduce((low, p) => p[1] < low[1] ? p : low, lower);
  if (!root || !parting || chin[1] > lower[1] - .015) throw new Error('This base has no face to shape');
  return { tip, base, root, upper, lower, parting, chin };
}
// Which vertices they are, so that a face shaped twice keeps its landmarks.
const verticesOf = (points, landmarks) => Object.fromEntries(Object.entries(landmarks).map(([name, p]) => [name, points.indexOf(p)]));

// The skull above the ears and behind them, in millimetres. Its width is taken
// over the ears, its length from the forehead to the back. The ears stay. A
// trait of one changes the head by this many metres.
export const SKULLS = { skull_width: .01, skull_length: .014 };
function vault(width, length, x, y, z) {
  const { smoothstep } = MathUtils, aside = smoothstep(y, 4, 42) * smoothstep(-z, 25, 85), behind = Math.max(0, -z - 108) / 70;
  return [500 * SKULLS.skull_width * width * x / 76 * aside, -1000 * SKULLS.skull_length * length * behind ** 1.5 / (.4 + .6 * behind) * smoothstep(y, -75, -30)];
}

// The displacement of a point, and of a point on the eyeball, in metres.
function fields(value, uneven, { tip, base, root, lower, parting, chin }, eye) {
  const v = name => value[name] ?? 0, u = name => uneven?.[name] ?? 0;
  const bell = (d, size) => Math.exp(-.5 * (d / size) ** 2);
  // Largest at `at`, and none on the midline.
  const aside = (x, at) => x / at * Math.exp(.5 * (1 - (x / at) ** 2));
  const near = ([a, b, c], x, y, z, cy, cz, cx = 0) => bell((x - cx) * 1000, a) * bell((y - cy) * 1000, b) * bell((z - cz) * 1000, c);
  const around = (x, y, z) => 1 - MathUtils.smoothstep(Math.hypot(Math.abs(x) - eye.x, y - eye.y, z - eye.z), .017, .032);
  const globe = x => Math.sign(x) * 2.4 * mm * v('eye_distance');
  // A narrow mouth has a narrow row of teeth behind it. It narrows less than a
  // wide one widens, as the teeth need their room in a smile.
  const broad = (v('mouth_width') < 0 ? 2.4 : 4.2) * v('mouth_width');
  // Eyes sit level only on average. The lids go with their eyeball.
  const level = x => Math.sign(x) * mm * u('eye');
  const arch = (x, z) => mm * broad * aside(x, .025) * bell((z - parting[2]) * 1000 + 4, 18);
  return { globe, level, arch, move(x, y, z, out) {
    const side = Math.sign(x), wide = Math.abs(x);
    let dx = 0, dy = 0, dz = 0, k;

    dx += 3.1 * v('nose_width') * aside(x, .017) * near([1e3, 9, 17], 0, y, z, base[1] + .006, tip[2] - .014);
    k = near([15, 12, 18], x, y, z, base[1] + .005, tip[2] - .008);
    dy -= 4.4 * v('nose_length') * k;
    dx += 1.3 * v('nose_side') * k;
    dz += 3.6 * v('nose_bridge') * near([7.5, 10, 20], x, y, z, (tip[1] + root[1]) / 2 + .004, (tip[2] + root[2]) / 2);
    k = near([12, 9, 15], x, y, z, tip[1], tip[2]);
    dz += 3.6 * v('nose_projection') * k;
    dy += 2.6 * v('nose_tilt') * k;

    dx += 6.5 * v('jaw_width') * aside(x, .05) * near([1e3, 17, 34], 0, y, z, parting[1] - .012, tip[2] - .085);
    dx += 3.8 * v('chin_width') * aside(x, .019) * near([1e3, 11, 24], 0, y, z, chin[1] + .01, lower[2] - .008);
    k = near([32, 14, 34], x, y, z, chin[1] + .002, lower[2] - .015);
    dy -= 9 * v('chin_height') * k;
    dx += 2 * v('chin_side') * k;
    // The fold under the lower lip stays in front of the gums.
    dz += 5 * v('chin_projection') * near([21, 12, 28], x, y, z, chin[1] + .012, lower[2] - .008) * MathUtils.smoothstep(parting[1] - y, .010, .030);

    k = near([17, 12, 30], wide, y, z, eye.y - .029, eye.z - .012, .05);
    dx += 3.6 * v('cheekbones') * k * side;
    dz += 2 * v('cheekbones') * k;
    // Cheeks fill or hollow beside the mouth. Its corners stay on the teeth, and
    // a hollow stays off the molars, which a smile pulls it against.
    k = near([14, 14, 26], wide, y, z, parting[1] + .010, parting[2] - .026, .042) * MathUtils.smoothstep(wide, v('cheeks') < 0 ? .030 : .024, .042);
    dx += 3.6 * v('cheeks') * k * side;
    dz += 2.4 * v('cheeks') * k;

    k = near([19, 9, 11], x, y, z, parting[1], parting[2] + .004);
    dy += 280 * (y - parting[1]) * v('lips') * k;
    // Thin lips lie flat on the teeth, they don't sink into them.
    dz += (v('lips') < 0 ? .4 : 1.5) * v('lips') * k;
    k = near([1e3, 9, 18], 0, y, z, parting[1], parting[2] - .004);
    dx += broad * aside(x, .025) * k;
    dy += .9 * v('mouth_tilt') * aside(x, .025) * k;

    k = near([24, 6.5, 28], wide, y, z, eye.y + .021, eye.z + .01, .026);
    dz += 2.4 * v('brow_ridge') * k;
    dy += (2.8 * v('brow_height') + 1.1 * v('brow_tilt') * side) * k;

    const [broader, longer] = vault(v('skull_width'), v('skull_length'), x * 1000, (y - eye.y) * 1000, (z - eye.z) * 1000);
    dx += broader;
    dz += longer;

    // What only one side has. The jaw tilts below the mouth, so the teeth stay straight.
    if (uneven) {
      k = near([13, 20, 26], wide, y, z, eye.y - .025, eye.z - .1, .078);
      dy += side * u('ear') * k;
      dx += u('flare') * k;
      dx += u('nostril') * near([5, 6, 12], wide, y, z, base[1] + .006, tip[2] - .014, .015);
      dy += side * u('wing') * near([7, 7, 14], wide, y, z, base[1] + .005, tip[2] - .012, .014);
      k = near([18, 16, 30], wide, y, z, eye.y - .034, eye.z - .018, .05);
      dx += .8 * u('cheek') * k;
      // One half of the face sits a little behind the other.
      dz += u('front') * aside(x, .045) * near([1e3, 34, 34], 0, y, z, eye.y - .04, eye.z - .01) * (1 - .8 * around(x, y, z));
      dx += u('jaw') * near([26, 20, 40], wide, y, z, parting[1] - .022, eye.z - .045, .055);
      dy += u('cant') * aside(x, .035) * bell((z - parting[2]) * 1000 + 20, 40) * MathUtils.smoothstep(parting[1] - y, .012, .032) * (1 - MathUtils.smoothstep(parting[1] - y, .055, .09));
      dy += side * u('brow') * near([24, 6.5, 28], wide, y, z, eye.y + .021, eye.z + .01, .026);
      dy += side * u('fold') * near([13, 3.5, 14], wide, y, z, eye.y + .012, eye.z + .006, eye.x);
    }

    // The eye moves as one piece, and its lids turn about the eyeball.
    const e = around(x, y, z), turn = side * 4 * rad * v('eye_tilt') * e, a = x - side * eye.x, b = y - eye.y;
    dx = dx * mm + globe(x) * e - turn * b;
    dy = dy * mm + level(x) * e + turn * a;
    return out.set(dx, dy, dz * mm);
  } };
}

// Add the face to a figure that is still in its bind pose and hasn't been
// rebound. Returns the metadata with one more identity target, whose weight is
// one, or null for the face of the base.
export function applyFace(parts, meta, identity, value, asymmetry, own) {
  const wanted = value && readFace(value), uneven = asymmetry?.face ? unevenFace(asymmetry) : null;
  if (!wanted && !uneven) return null;
  return applyShape(parts, meta, identity, FACE, (landmarks, eye) => fields(wanted ?? {}, uneven, landmarks, eye), own);
}

// Move a head by smooth fields as the identity target `name`. `build` gets the
// landmarks of the face and the left eye and returns `{ move, globe, level, arch, lining }`:
// the displacement of the skin, of an eyeball sideways and up, of the inside of the mouth,
// and the share of it that skin takes this many millimetres behind the lips.
export function applyShape({ root, bones, meshes }, meta, identity, name, build, own) {
  root.updateMatrixWorld(true);
  const shift = (offsets, name) => Object.entries(offsets).reduce((sum, [target, list]) =>
    identity[target] && list[name] ? sum.addScaledVector(new Vector3().fromArray(list[name]), identity[target]) : sum, new Vector3());
  const place = name => {
    if (!bones[name]) throw new Error('This base has no face to shape');
    return new Vector3().setFromMatrixPosition(bones[name].matrixWorld).add(shift(meta.jointOffsets, name));
  };
  // The fields are drawn for an adult's face. A child's is smaller by the distance between the eyes.
  const eye = place('eye_l'), size = meta.kind === 'child' ? eye.x / .0315 : 1;
  eye.divideScalar(size);
  const low = eye.y - .19, back = eye.z - .21;
  const shaped = meshes.map(mesh => {
    const { geometry } = mesh, { position } = geometry.attributes, points = [];
    const active = Object.entries(mesh.morphTargetDictionary ?? {}).filter(([name]) => identity[name]).map(([name, k]) => [k, identity[name]]);
    for (let i = 0; i < position.count; i++) {
      const p = [position.getX(i), position.getY(i), position.getZ(i)];
      for (const [k, w] of active) {
        const t = geometry.morphAttributes.position[k];
        p[0] += w * t.getX(i); p[1] += w * t.getY(i); p[2] += w * t.getZ(i);
      }
      points.push(p.map(x => x / size));
    }
    return { mesh, points, active, globe: mesh.material.name === globes, inner: interior.test(mesh.name) || interior.test(mesh.parent?.name ?? '') };
  });
  const skin = shaped.find(({ mesh }) => mesh.material.name === contract.asset.materials.skin);
  const faceVertices = meta.faceVertices ?? verticesOf(skin.points, landmarksOf(skin.points, eye, skin.mesh.geometry.attributes.uv1));
  const known = Object.fromEntries(Object.entries(faceVertices).map(([name, i]) => [name, skin.points[i]]));
  const { globe = () => 0, level = () => 0, arch = () => 0, lining = () => 1, move } = build(known, eye);

  const d = new Vector3(), n = new Vector3(), step = .0004, slope = [new Vector3(), new Vector3(), new Vector3()], b = new Vector3();
  for (const { mesh, points, active, globe: rigid, inner } of shaped) {
    const { normal } = mesh.geometry.attributes, count = points.length, moved = new Float32Array(3 * count), tilt = new Float32Array(3 * count);
    const { uv1 } = mesh.geometry.attributes, behind = i => uv1 && !inner ? -(chartAt(uv1, i)?.[0] ?? 0) : 0;
    points.forEach(([x, y, z], i) => {
      if (rigid) [moved[3 * i], moved[3 * i + 1]] = [size * globe(x), size * level(x)];
      if (inner) moved[3 * i] = size * arch(x, z);
      if (rigid || inner || y < low || z < back) return;
      const share = lining(Math.max(0, behind(i) / size));
      move(x, y, z, d).multiplyScalar(share);
      moved.set([size * d.x, size * d.y, size * d.z], 3 * i);
      if (!normal || d.lengthSq() < 1e-12) return;
      n.fromBufferAttribute(normal, i);
      for (const [k, w] of active) {
        const t = mesh.geometry.morphAttributes.normal?.[k];
        if (t) n.set(n.x + w * t.getX(i), n.y + w * t.getY(i), n.z + w * t.getZ(i));
      }
      // For a gentle field, the normal loses the slope of the displacement along it.
      const long = n.length();
      [[step, 0, 0], [0, step, 0], [0, 0, step]].forEach(([u, v, w], axis) =>
        move(x + u, y + v, z + w, slope[axis]).sub(move(x - u, y - v, z - w, b)).multiplyScalar(share / (2 * step)));
      const turned = new Vector3(...slope.map(s => s.dot(n))).multiplyScalar(-1).add(n).setLength(long).sub(n);
      turned.toArray(tilt, 3 * i);
    });
    addIdentity(mesh, name, new Float32BufferAttribute(moved, 3), new Float32BufferAttribute(tilt, 3), own);
  }

  const landmarks = Object.fromEntries(Object.entries(meta.landmarks ?? {}).map(([id, landmark]) => {
    const at = Object.entries(landmark.offsets).reduce((p, [target, offset]) => identity[target] ? p.addScaledVector(new Vector3().fromArray(offset), identity[target]) : p, new Vector3().fromArray(landmark.position)).divideScalar(size);
    return [id, { ...landmark, offsets: { ...landmark.offsets, [name]: move(at.x, at.y, at.z, new Vector3()).multiplyScalar(size).toArray() } }];
  }));
  return {
    ...meta, landmarks, faceVertices,
    targets: { ...meta.targets, identity: [...meta.targets.identity, name] },
    jointOffsets: { ...meta.jointOffsets, [name]: { eye_l: [size * globe(1), size * level(1), 0], eye_r: [size * globe(-1), size * level(-1), 0] } },
    statureOffsets: { ...meta.statureOffsets, [name]: 0 },
  };
}
