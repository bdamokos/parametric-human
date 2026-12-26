// What a shoe does while the foot rolls. The vamp breaks into creases across
// the ball as the toes bend back, and a foam sole swells by a few millimetres
// where it comes off the ground. The shoe as it was cut stands under the full
// weight, so a shoe that stands flat costs nothing. The pose alone decides both.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { shader } from '../shared/shade-again.mjs';
import { worldPoint, worldRotation } from '../math.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const { abs, exp, floor, max, min, sin, PI } = Math;

// Degrees that the toes bend back: the leather begins to break, and has broken.
const onset = 7, full = 42;
// Metres along the sole between two places where its height is read.
const step = .01;
const SINK = .0014, ridge = .002;
// Share of the room under a raised sole that the foam may take up.
const room = .4;

// A furrow with the leather heaped up on either side of it.
const furrow = q => (1.9 * q * q - 1) * exp(-q * q);

// The upper bends in front of the ball the higher it stands over the sole, and
// over a longer stretch. `h` goes from 0 at the sole to 1 on top of the vamp.
const middle = h => .007 + .013 * h, reach = h => .028 + .016 * h;

// Four creases start where the upper meets the sole beside the ball and fan
// out over the vamp. The break runs back towards the little toe, as the joints
// do. `s` is metres in front of the ball and `x` runs from the big toe (-1) to
// the outside (1).
const breaks = [
  { at: -.017, lean: .004, depth: .6, width: .0074, from: -1.4, to: .7 },
  { at: .001, lean: -.003, depth: 1, width: .0078, from: -1.6, to: 1.6 },
  { at: .019, lean: .003, depth: .7, width: .0066, from: -1.0, to: 1.6 },
  { at: .036, lean: -.002, depth: .32, width: .0072, from: -1.4, to: .5 },
];
export function vampBreak(s, x, h, sign = 1, { depth = 1, width = 1 } = {}) {
  const line = middle(h) - .009 * x - .004 * x * x + .0016 * sin(5.1 * x + 1.7 * sign), fan = lerp(.5, 1, h);
  let sum = 0;
  for (const [i, { at, lean, depth: deep, width: wide, from, to }] of breaks.entries()) {
    const own = (sign > 0 ? at : at * .94 + .0015 * (i - 1)) * fan + line + sign * lean * x;
    const across = smoothstep(x, from - .3, from + .25) * (1 - smoothstep(x, to - .25, to + .3));
    if (across) sum += deep * across * (i % 3 ? 1 : smoothstep(h, .15, .8)) * furrow((s - own) / (wide * width * lerp(.75, 1, h)));
  }
  // Beside the sole the creases run together and die away.
  return depth * lerp(.35, 1, smoothstep(h, 0, .7)) * sum;
}

// Skin under a shoe bends in a narrow crook at the joint. Leather over it is
// stiffer: share the bend between the foot and the toes over a longer stretch.
export function stiffen({ position, skinIndex, skinWeight }, { bones, boneInverses }) {
  for (const [side, sign] of [['l', 1], ['r', -1]]) {
    const ankle = bones.findIndex(bone => bone.name === 'foot_' + side), toe = bones.findIndex(bone => bone.name === 'ball_' + side);
    if (ankle < 0 || toe < 0) continue;
    const ball = new Vector3().setFromMatrixPosition(new Matrix4().copy(boneInverses[toe]).invert());
    let ground = Infinity;
    for (let i = 0; i < position.count; i++) if (position.getX(i) * sign > 0) ground = min(ground, position.getY(i));
    for (let i = 0; i < position.count; i++) {
      const s = position.getZ(i) - ball.z, over = position.getY(i) - ground;
      if (position.getX(i) * sign <= 0 || abs(s) > .09) continue;
      const change = smoothstep(over, .010, .028), h = smoothstep(over, .010, .060);
      if (!change) continue;
      const slots = [0, 1, 2, 3], own = bone => slots.find(j => skinIndex.getComponent(i, j) === bone && skinWeight.getComponent(i, j) > 0);
      let a = own(ankle), b = own(toe);
      const both = (a === undefined ? 0 : skinWeight.getComponent(i, a)) + (b === undefined ? 0 : skinWeight.getComponent(i, b));
      if (!both) continue;
      const free = () => slots.toSorted((j, k) => skinWeight.getComponent(i, j) - skinWeight.getComponent(i, k)).find(j => j !== a && j !== b);
      const share = lerp((b === undefined ? 0 : skinWeight.getComponent(i, b)) / both, smoothstep(s, middle(h) - reach(h), middle(h) + reach(h)), change);
      if (a === undefined && share < 1) skinIndex.setComponent(i, a = free(), ankle);
      if (b === undefined && share > 0) skinIndex.setComponent(i, b = free(), toe);
      if (a !== undefined) skinWeight.setComponent(i, a, both * (1 - share));
      if (b !== undefined) skinWeight.setComponent(i, b, both * share);
    }
  }
}

// `parts` says what a vertex belongs to: 2 for the sole, 1 for the upper itself
// and 0 for what is sewn on to it. `leather` is the depth in metres and the
// width of the creases, `foam` how far the free sole swells and
// `pliable` the share of the creases that each vertex keeps.
export function shoeGive(figure, mesh, parts, { leather = { depth: .0050, width: 1 }, foam = 0, pliable } = {}) {
  const { geometry, skeleton } = mesh, { position, normal, skinIndex, skinWeight } = geometry.attributes;
  const rest = position.array.slice(), normals = normal.array.slice(), p = new Vector3();
  const feet = [['l', 1], ['r', -1]].map(([side, sign]) => {
    const ankle = figure.bones['foot_' + side], toe = figure.bones['ball_' + side];
    if (!ankle || !toe) return null;
    const ball = worldPoint(toe), ids = [], bins = [];
    for (let i = 0; i < position.count; i++) if (rest[3 * i] * sign > 0) ids.push(i);
    // The underside, one centimetre at a time from the heel.
    const back = ids.reduce((least, i) => min(least, rest[3 * i + 2]), Infinity);
    const across = [Infinity, -Infinity];
    for (const i of ids) {
      const [x, y, z] = rest.subarray(3 * i, 3 * i + 3);
      if (parts[i] !== 2) continue;
      const bin = bins[floor((z - back) / step)] ??= { low: Infinity, high: -Infinity, id: i };
      if (y < bin.low) Object.assign(bin, { low: y, id: i });
      bin.high = max(bin.high, y);
      if (abs(z - ball.z) < .02) { across[0] = min(across[0], x); across[1] = max(across[1], x); }
    }
    for (let k = 0; k < bins.length; k++) bins[k] ??= bins[k - 1];
    const at = z => {
      const u = clamp((z - back) / step - .5, 0, bins.length - 1), k = min(floor(u), bins.length - 2);
      return [k, u - k];
    };
    const centre = (across[0] + across[1]) / 2, half = (across[1] - across[0]) / 2;
    const folds = [], walls = [];
    for (const i of ids) {
      p.fromArray(rest, 3 * i);
      const [k, t] = at(p.z);
      if (parts[i] === 2) {
        const low = lerp(bins[k].low, bins[k + 1].low, t), high = lerp(bins[k].high, bins[k + 1].high, t);
        const h = clamp((p.y - low) / max(.004, high - low), 0, 1);
        if (foam && h < .98) walls.push({ i, k, t, down: 1 - h, out: sin(PI * h) * clamp((p.x - centre) / half, -1, 1) });
        continue;
      }
      const s = p.z - ball.z;
      if (abs(s) > .075) continue;
      const over = p.y - lerp(bins[k].high, bins[k + 1].high, t), x = sign * (p.x - centre) / half;
      const h = smoothstep(over, 0, .045), edge = smoothstep(over, -.001, .009), s0 = s - middle(h);
      // The upper sinks a little below the pieces on top of it, whose nets are coarser.
      const under = parts[i] ? SINK * (1 - smoothstep(abs(s0), .024, .042)) : 0;
      let fold = edge * ((pliable?.[i] ?? 1) * vampBreak(s, x, h, sign, leather) - under);
      // The ridges stay low, for the hem of a trouser leg may lie on the leather.
      if (fold > 0) fold = ridge * smoothstep(s, -.01, .02) * Math.tanh(fold / ridge);
      if (abs(fold) < 2e-5) continue;
      // Away from the middle of the foot, so that every layer moves alike.
      const out = new Vector3(p.x - centre, .6 * max(.004, over) + .012, 0).normalize().multiplyScalar(fold);
      folds.push(3 * i, out.x, out.y);
    }
    return { ankle, toe, bins, folds: Float32Array.from(folds), walls,
      bind: toe.quaternion.clone().invert(), hinge: new Vector3(1, 0, 0).applyQuaternion(worldRotation(toe).invert()) };
  }).filter(Boolean);
  const ids = feet.flatMap(({ folds, walls }) => [...Array.from({ length: folds.length / 3 }, (_, k) => folds[3 * k] / 3), ...walls.map(({ i }) => i)]);
  const paint = shader(geometry, ids);
  const q = new Quaternion(), m = new Matrix4();
  // Degrees that the toes are bent back against the foot.
  function bent({ toe, bind, hinge }) {
    q.copy(bind).multiply(toe.quaternion);
    return -2 * Math.atan2((hinge.x * q.x + hinge.y * q.y + hinge.z * q.z) * (q.w < 0 ? -1 : 1), abs(q.w)) * MathUtils.RAD2DEG;
  }
  // Height of a vertex of the underside as the bones stand.
  function height(i) {
    let y = 0;
    for (let j = 0; j < 4; j++) {
      const w = skinWeight.getComponent(i, j);
      if (!w) continue;
      const bone = skinIndex.getComponent(i, j);
      m.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone]);
      y += w * p.fromArray(rest, 3 * i).applyMatrix4(mesh.bindMatrix).applyMatrix4(m).y;
    }
    return y;
  }
  let active = false;
  function update() {
    if (!active) return;
    // Others move the bow. Leave it where it is.
    for (const i of ids) for (let k = 3 * i; k < 3 * i + 3; k++) position.array[k] = rest[k];
    normal.array.set(normals);
    position.needsUpdate = normal.needsUpdate = true;
    active = false;
  }
  function lay() {
    update();
    const buffer = position.array;
    for (const foot of feet) {
      const { folds, walls, bins } = foot, broken = smoothstep(bent(foot), onset, full);
      if (broken) {
        active = true;
        for (let k = 0; k < folds.length; k += 3) {
          buffer[folds[k]] += broken * folds[k + 1];
          buffer[folds[k] + 1] += broken * folds[k + 2];
        }
      }
      if (!walls.length) continue;
      const heights = bins.map(({ id }) => height(id)), low = min(...heights), free = heights.map(y => y - low);
      // A sole that lies flat bears the weight over its whole length.
      const raised = max(...free);
      if (raised < .012) continue;
      active = true;
      const swell = free.map(gap => min(room * gap, foam * smoothstep(gap, 0, .03)));
      // The less of it stands, the more its walls bulge there.
      const pressed = smoothstep(raised, .012, .06), bulge = free.map(gap => .38 * foam * pressed * (1 - smoothstep(gap, .001, .014)));
      for (const { i, k, t, down, out } of walls) {
        buffer[3 * i + 1] -= down * lerp(swell[k], swell[k + 1], t);
        buffer[3 * i] += out * lerp(bulge[k], bulge[k + 1], t);
      }
    }
    if (!active) return;
    paint();
    position.needsUpdate = true;
  }
  return { update, drape: lay };
}
