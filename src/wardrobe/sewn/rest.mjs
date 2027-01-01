// Keeps the lower part of a sewn top off the trousers and the ends of its
// sleeves off the arms. Each spot of the cloth looks outwards, along its own
// normal, for the highest support beneath it, as a ball rolled over the body
// would find it. So the cloth bridges the crease at the hips of someone
// seated, and comes to rest without a jump. What it does depends on the pose
// alone.
import { MathUtils, Matrix4 } from 'three';
import { contract } from '../../contract.mjs';
import { seatedExtras } from '../../shared/seated.mjs';
import { styling } from '../styling-hooks.mjs';
import { motionPanels } from '../../shared/cloth.mjs';
import { armTest } from '../patterns.mjs';

const ball = 1 / (2 * .03), blur = .0025, slots = 4, folded = .003;

// Bone matrices from the bind pose to the pose, in the frame of the root.
export function palette({ skeleton, root }, out) {
  const r = root.matrixWorld.clone().invert(), m = r.clone();
  skeleton.bones.forEach((bone, j) => {
    const e = m.multiplyMatrices(r, bone.matrixWorld).multiply(skeleton.boneInverses[j]).elements;
    for (let k = 0; k < 12; k++) out[12 * j + k] = e[k + Math.floor(k / 3)];
  });
  return out;
}

const blend = new Float64Array(12);
export function blended(bones, joints, weights, i) {
  blend.fill(0);
  for (let j = 4 * i; j < 4 * i + 4; j++) {
    const w = weights[j], b = 12 * joints[j];
    if (w) for (let k = 0; k < 12; k++) blend[k] += w * bones[b + k];
  }
  return blend;
}

// One point of a surface for each cube of this size: the one that stands out
// furthest, such as a button, where that is asked for.
function thin(points, size, use, count = points.length / 3, far = () => 0) {
  const taken = new Map();
  for (let i = 0; i < count; i++) {
    const key = Math.round(points[3 * i] / size) + '_' + Math.round(points[3 * i + 1] / size) + '_' + Math.round(points[3 * i + 2] / size), known = taken.get(key);
    if (known !== undefined && far(i) <= far(known) || !use(i)) continue;
    taken.set(key, i);
  }
  return Int32Array.from(taken.values());
}

export function comeToRest(figure, garment, belt) {
  const { mesh, rest, inset } = garment, { skinIndex, skinWeight } = mesh.geometry.attributes, names = figure.skeleton.bones.map(b => b.name);
  const bones = new Float64Array(12 * names.length), skin = figure.lod[0].find(m => m.material.name === contract.asset.materials.skin), trousers = figure.lod[0].find(m => m.isSkinnedMesh && m.material.name === 'Garment_bottom') ?? skin;
  const arm = (attributes, i, side) => {
    let share = 0;
    for (let k = 0; k < 4; k++) if (/^(upper|lower)arm/.test(names[attributes.skinIndex.getComponent(i, k)]) && names[attributes.skinIndex.getComponent(i, k)].endsWith(side)) share += attributes.skinWeight.getComponent(i, k);
    return share;
  };
  // Without trousers it lies on the skin. The hands of the base are as low as the hem, and carry none of it.
  const onArm = armTest(figure, trousers);
  const cords = motionPanels(figure).flatMap(({ mesh, kind, data }) => kind === 'cords' && mesh === trousers ? data : []);
  // Hanging sleeves reach as low as the hem.
  const sleeve = i => arm({ skinIndex, skinWeight }, i, '') >= .2;
  // A bent trunk lets cloth from above the belt slide down over the trousers.
  const high = belt + .10, over = belt + .18, own = trousers.geometry.attributes.position;
  const joint = name => names.indexOf(name), left = Math.sign(new Matrix4().copy(figure.skeleton.boneInverses[joint('thigh_l')]).invert().elements[12]);
  const place = j => new Matrix4().copy(figure.skeleton.boneInverses[j]).invert().elements.slice(12, 15), middle = place(joint('pelvis'))[2], knee = place(joint('calf_l'))[1];
  // Straight away from the bone between two joints.
  function outwards(chain) {
    const joints = chain.map(place), ends = new Float64Array(6);
    return (way, o, i, spots) => {
      let along = 0, length = 0;
      for (let e = 0; e < 2; e++) for (let a = 0; a < 3; a++) {
        const [x, y, z] = joints[e], b = 12 * chain[e] + a;
        ends[3 * e + a] = bones[b] * x + bones[b + 3] * y + bones[b + 6] * z + bones[b + 9];
      }
      for (let a = 0; a < 3; a++) {
        const d = ends[3 + a] - ends[a];
        along += (spots[o + a] - ends[a]) * d;
        length += d * d;
      }
      for (let a = 0; a < 3; a++) way[o + a] = spots[o + a] - ends[a] - along / length * (ends[3 + a] - ends[a]);
      return 0;
    };
  }
  // How far the more bent hip is on the way from standing to a lap.
  let bent = 0;
  const sides = ['_l', '_r'].map(side => {
    const thigh = joint('thigh' + side), calf = joint('calf' + side);
    return { thigh: 12 * thigh, calf: 12 * calf, pelvis: 12 * joint('pelvis'), down: place(calf).map((v, a) => v - place(thigh)[a]), sign: side === '_l' ? left : -left, across: 0 };
  });
  // When the shin lies across the lap, the front of that thigh faces sideways.
  // The shirt still lifts towards the waist, clear of the leg.
  const up = ({ thigh, pelvis, across }, a) => MathUtils.lerp(bones[thigh + 6 + a], bones[pelvis + 3 + a], across);
  const layers = [layer(garment, bones, trousers, {
    gap: .0045,
    facing: .35,
    depth: [.05, .21],
    cords,
    cell: .06,
    // On a lap the cloth spans the gap between the thighs.
    span: 1 / (2 * .09),
    // In front, the way out turns with the thighs: forwards when standing,
    // upwards from the lap of someone seated.
    turn(way, o, i) {
      const pelvis = 12 * joint('pelvis') + 6, ahead = way[o] * bones[pelvis] + way[o + 1] * bones[pelvis + 1] + way[o + 2] * bones[pelvis + 2];
      const low = 1 - MathUtils.smoothstep(rest[3 * i + 1], belt, high), much = 1.6 * Math.max(0, ahead) * low, front = low * MathUtils.smoothstep(rest[3 * i + 2] - middle, .02, .07);
      if (!much) return bent * front;
      const share = MathUtils.smoothstep(left * rest[3 * i], -.05, .05);
      for (let a = 0; a < 3; a++) way[o + a] += much * (share * up(sides[0], a) + (1 - share) * up(sides[1], a));
      return bent * Math.max(front, Math.min(1, much));
    },
    beneath: i => own.getY(i) > knee && own.getY(i) < high + .03 && !onArm(i),
    hold: i => rest[3 * i + 1] < over && !sleeve(i) ? 1 - MathUtils.smoothstep(rest[3 * i + 1], high, over) : 0,
  })];
  // A cuff closes round the wrist and needs none of this.
  if (!garment.long) for (const side of ['_l', '_r']) layers.push(layer(garment, bones, skin, {
    gap: .003,
    depth: [.05, .05],
    cell: .04,
    grain: .012,
    // At a bent elbow the skin that swells into the sleeve faces along the arm.
    facing: -1,
    turn: outwards(['upperarm', 'lowerarm'].map(name => joint(name + side))),
    beneath: i => arm(skin.geometry.attributes, i, side) > .6,
    hold: i => inset[3 * i + 1] < .14 && arm({ skinIndex, skinWeight }, i, side) > .3 ? 1 - MathUtils.smoothstep(inset[3 * i + 1], .09, .14) : 0,
  }));
  const hang = carried(garment, bones, names), spread = lap(garment, bones, belt, middle, sides, sleeve), tuck = tail(garment, bones, trousers, onArm, belt, middle, sides);
  const buttons = styling.rigidButtons?.(garment, bones, blended, shift);
  let crease;
  return function settle() {
    palette(figure, bones);
    const angles = sides.map(({ pelvis, thigh }) => bend(bones, pelvis, thigh)), least = Math.min(...angles), seated = MathUtils.smoothstep(least, .5, .9);
    bent = MathUtils.smoothstep(Math.max(...angles), .15, .7);
    // Both thighs raised, and the ankle swung inwards across the pelvis.
    for (const side of sides) {
      const { calf, pelvis, sign } = side;
      let inward = 0;
      for (let a = 0; a < 3; a++) inward += bones[calf + 3 + a] * bones[pelvis + a];
      side.across = seated * MathUtils.smoothstep(sign * inward, .62, .9);
    }
    const across = Math.max(sides[0].across, sides[1].across);
    hang();
    spread(across);
    // The folds of a bent trunk are finer than the net of nodes. They keep further
    // off the trousers and are laid twice.
    const angle = turn(bones, 12 * joint('pelvis'), 12 * joint('spine_03')), leans = MathUtils.smoothstep(angle, .05, .3);
    // Past a right angle between the two, the front of the trunk comes down on the lap.
    const folds = seatedExtras.creased ? seated * MathUtils.smoothstep(least + angle, 1.58, 1.72) : 0;
    if (folds) (crease ??= seatedExtras.creased(garment, bones, { top: over, middle, sides, sleeve, blended, shift })).before();
    for (const lay of layers) lay(1, leans * folded);
    if (leans) layers[0](leans, leans * folded);
    if (folds) crease.after(folds);
    tuck(least, across);
    buttons?.();
  };
}

function unit(list, o) {
  const length = Math.sqrt(list[o] ** 2 + list[o + 1] ** 2 + list[o + 2] ** 2) || 1;
  for (let a = 0; a < 3; a++) list[o + a] /= length;
}

// The way of a point in the pose, taken back into the bind pose through the
// inverse of its blend of bones.
export function shift(p, q, m, u, v, w) {
  const A = m[4] * m[8] - m[7] * m[5], B = m[7] * m[2] - m[1] * m[8], C = m[1] * m[5] - m[4] * m[2], D = m[0] * A + m[3] * B + m[6] * C;
  if (Math.abs(D) < .02) return;
  p[q] += (A * u + (m[6] * m[5] - m[3] * m[8]) * v + (m[3] * m[7] - m[6] * m[4]) * w) / D;
  p[q + 1] += (B * u + (m[0] * m[8] - m[6] * m[2]) * v + (m[6] * m[1] - m[0] * m[7]) * w) / D;
  p[q + 2] += (C * u + (m[3] * m[2] - m[0] * m[5]) * v + (m[0] * m[4] - m[3] * m[1]) * w) / D;
}

// The angle between two joints, in radians.
function turn(bones, a, b) {
  let sum = 0;
  for (let k = 0; k < 9; k++) sum += bones[a + k] * bones[b + k];
  return Math.acos(MathUtils.clamp((sum - 1) / 2, -1, 1));
}

// How far a thigh points forward, seen from the pelvis.
function bend(bones, pelvis, thigh) {
  let down = 0, forward = 0;
  for (let a = 0; a < 3; a++) {
    down += bones[thigh + 3 + a] * bones[pelvis + 3 + a];
    forward -= bones[thigh + 3 + a] * bones[pelvis + 6 + a];
  }
  return Math.atan2(forward, down);
}

// Below the waist the cloth hangs from the pelvis. A walking leg hardly takes
// it along; the thigh of someone seated carries it.
function carried({ mesh }, bones, names) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, pelvis = 12 * names.indexOf('pelvis');
  const sides = ['_l', '_r'].map(side => {
    const ids = [], share = [], own = names.map(name => /^(thigh|calf)/.test(name) && name.endsWith(side));
    for (let i = 0; i < skinIndex.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) if (own[skinIndex.getComponent(i, k)]) sum += skinWeight.getComponent(i, k);
      if (sum > .002) { ids.push(i); share.push(sum); }
    }
    return { ids, share, thigh: 12 * names.indexOf('thigh' + side) };
  });
  return function hang() {
    const p = mesh.geometry.attributes.position.array;
    for (const { ids, share, thigh } of sides) {
      const free = .8 * (1 - MathUtils.smoothstep(bend(bones, pelvis, thigh), .3, 1.25));
      if (!free) continue;
      for (let k = 0; k < ids.length; k++) {
        const i = ids[k], q = 3 * i, x = p[q], y = p[q + 1], z = p[q + 2], d = [0, 0, 0];
        for (let a = 0; a < 3; a++) {
          const P = pelvis + a, T = thigh + a;
          d[a] = free * share[k] * ((bones[P] - bones[T]) * x + (bones[P + 3] - bones[T + 3]) * y + (bones[P + 6] - bones[T + 6]) * z + bones[P + 9] - bones[T + 9]);
        }
        shift(p, q, blended(bones, skinIndex.array, skinWeight.array, i), ...d);
      }
    }
  };
}

// The joints take the front of the hem no further than the crease of the hip,
// and push the cloth above it together there. On someone seated the cloth
// slides out over the lap instead, evenly from the belt to the hem: this far
// for its length.
const slide = .52;
function lap({ mesh, rest }, bones, belt, middle, sides, sleeve) {
  const ids = [], out = [], part = [], back = [], share = [], top = belt + .05, front = z => MathUtils.smoothstep(z - middle, 0, .08);
  let low = belt;
  for (let i = 0; i < rest.length; i += 3) if (front(rest[i + 2]) > .8) low = Math.min(low, rest[i + 1]);
  for (let i = 0; i < rest.length / 3; i++) {
    const [x, y, z] = rest.subarray(3 * i, 3 * i + 3), much = front(z) * MathUtils.smoothstep(top - y, 0, .2 * (top - low));
    const rear = (1 - front(z)) * MathUtils.smoothstep(belt - y, .04, .16);
    if (Math.max(much, rear) < .002 || sleeve(i)) continue;
    ids.push(i);
    out.push(slide * (top - y));
    part.push(much < .002 ? 0 : much);
    back.push(rear);
    share.push(MathUtils.smoothstep(sides[0].sign * x, -.06, .06));
  }
  return function spread(across) {
    const { position: { array: p }, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
    const [l, r] = sides.map(({ thigh, pelvis, down: [x, y, z] }) => {
      const way = [0, 1, 2].map(a => bones[thigh + a] * x + bones[thigh + 3 + a] * y + bones[thigh + 6 + a] * z);
      unit(way, 0);
      // On thighs that rise towards the knees the cloth goes uphill, and as far.
      const uphill = MathUtils.clamp(way[0] * bones[pelvis + 3] + way[1] * bones[pelvis + 4] + way[2] * bones[pelvis + 5], 0, .5);
      return { way, climb: 1 + (1 - across) * uphill / slide, much: MathUtils.smoothstep(bend(bones, pelvis, thigh), .5, 1.4) };
    });
    if (!l.much && !r.much) return;
    const { pelvis } = sides[0], d = [0, 0, 0];
    for (let k = 0; k < ids.length; k++) {
      // The tail hangs from the belt instead of winding under a turned-out
      // thigh. In front the hem stops short of the shin across its path.
      const held = back[k] * MathUtils.lerp(sides[1].across, sides[0].across, share[k]);
      if (!held && !part[k]) continue;
      const i = ids[k], q = 3 * i, m = blended(bones, joints, weights, i), x = p[q], y = p[q + 1], z = p[q + 2];
      // From where the joints take the cloth to where it hangs from the belt.
      for (let a = 0; a < 3; a++) d[a] = (bones[pelvis + a] - m[a]) * x + (bones[pelvis + 3 + a] - m[3 + a]) * y + (bones[pelvis + 6 + a] - m[6 + a]) * z + bones[pelvis + 9 + a] - m[9 + a];
      const far = ({ way, much, climb }, share) => share * part[k] * much * (d[0] * way[0] + d[1] * way[1] + d[2] * way[2] + out[k] * climb * (1 - .15 * across)), s = far(l, share[k]), t = far(r, 1 - share[k]);
      shift(p, q, m, s * l.way[0] + t * r.way[0] + held * d[0], s * l.way[1] + t * r.way[1] + held * d[1], s * l.way[2] + t * r.way[2] + held * d[2]);
    }
  };
}

// Someone seated sits on the tail of a shirt: what would hang past the seat
// turns under the thighs in a small round.
const turnUnder = .02;
function tail({ mesh, rest }, bones, under, onArm, belt, middle, sides) {
  const ids = Int32Array.from(Array(rest.length / 3).keys()).filter(i => rest[3 * i + 1] < belt && rest[3 * i + 2] < middle + .03);
  const { skinIndex: { array: ownJoints }, skinWeight: own } = under.geometry.attributes, ownWeights = Float32Array.from({ length: 4 * own.count }, (_, k) => own.getComponent(k >> 2, k & 3)), source = () => (under.geometry.userData.fullPosition ?? under.geometry.attributes.position).array;
  const first = source(), buttocks = thin(first, .012, i => first[3 * i + 1] < belt && first[3 * i + 1] > belt - .3 && first[3 * i + 2] < middle + .03 && !onArm(i), first.length / 3, i => -first[3 * i + 2]);
  const { pelvis } = sides[0], ahead = [0, 0, 0], up = [0, 0, 0];
  const height = (m, x, y, z) => { let sum = 0; for (let a = 0; a < 3; a++) sum += up[a] * (m[a] * x + m[3 + a] * y + m[6 + a] * z + m[9 + a]); return sum; };
  return function tuck(least, across) {
    const much = MathUtils.lerp(MathUtils.smoothstep(least, .8, 1.3), 1, across);
    if (!much) return;
    // The seat runs along the thighs, under the lowest point of the trousers.
    for (let a = 0; a < 3; a++) ahead[a] = sides.reduce((sum, { thigh, down: [x, y, z] }) => sum + bones[thigh + a] * x + bones[thigh + 3 + a] * y + bones[thigh + 6 + a] * z, 0);
    // A knee raised to carry the ankle no longer gives the slope of the seat.
    ahead[1] *= 1 - across;
    unit(ahead, 0);
    const along = ahead[0] * bones[pelvis + 3] + ahead[1] * bones[pelvis + 4] + ahead[2] * bones[pelvis + 5];
    for (let a = 0; a < 3; a++) up[a] = MathUtils.lerp(bones[pelvis + 3 + a] - along * ahead[a], +(a === 1), across);
    unit(up, 0);
    const q = source(), { position: { array: p }, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
    let seat = Infinity;
    for (const i of buttocks) seat = Math.min(seat, height(blended(bones, ownJoints, ownWeights, i), q[3 * i], q[3 * i + 1], q[3 * i + 2]));
    for (const i of ids) {
      const m = blended(bones, joints, weights, i), past = seat + turnUnder - height(m, p[3 * i], p[3 * i + 1], p[3 * i + 2]);
      if (past <= 0) continue;
      const angle = Math.min(Math.PI / 2, past / turnUnder), rise = much * (past - turnUnder * Math.sin(angle)), inwards = much * (turnUnder * (1 - Math.cos(angle)) + Math.max(0, past - turnUnder * Math.PI / 2));
      shift(p, 3 * i, m, rise * up[0] + inwards * ahead[0], rise * up[1] + inwards * ahead[1], rise * up[2] + inwards * ahead[2]);
    }
  };
}

function layer({ mesh, cloth, rest, lift }, bones, under, { gap, depth, cell, span, cords = [], grain = .02, facing: least, beneath, hold, turn }) {
  // Cloth further in than the depth is taken out only part of the way. Where
  // the way out turns, it goes through a thigh and is longer.
  const [short, long] = depth, deepest = long + .02;
  const { skinIndex: { array: ownJoints }, skinWeight: own } = under.geometry.attributes, ownWeights = Float32Array.from({ length: 4 * own.count }, (_, k) => own.getComponent(k >> 2, k & 3)), source = () => under.geometry.userData.fullPosition ?? under.geometry.attributes.position;
  const ids = [], eased = [], around = [], share = [], held = Float32Array.from({ length: rest.length / 3 }, (_, i) => hold(i)), nodes = thin(rest, grain, i => held[i] > 0, cloth), size = nodes.length;
  // Each stitch takes the surface beneath it from the four nodes around it.
  for (let i = 0; i < held.length; i++) {
    if (!held[i]) continue;
    const [x, y, z] = rest.subarray(3 * i, 3 * i + 3), best = Array.from({ length: slots }, () => [Infinity, 0]);
    for (let k = 0; k < size; k++) {
      const n = 3 * nodes[k], d = (rest[n] - x) ** 2 + (rest[n + 1] - y) ** 2 + (rest[n + 2] - z) ** 2;
      if (d >= best[slots - 1][0]) continue;
      let at = slots - 1;
      while (at && best[at - 1][0] > d) best[at] = best[--at];
      best[at] = [d, k];
    }
    const w = best.map(([d]) => 1 / (d + 4e-5)), sum = w.reduce((a, b) => a + b);
    ids.push(i);
    eased.push(held[i]);
    best.forEach(([, k], j) => { around.push(k); share.push(w[j] / sum); });
  }
  const pose = (m, x, y, z, a) => m[a] * x + m[3 + a] * y + m[6 + a] * z;
  const first = source().array, taken = thin(first, .012, beneath, first.length / 3, i => first[3 * i] ** 2 + first[3 * i + 2] ** 2), count = taken.length, points = new Float32Array(3 * count), normals = new Float32Array(3 * count);
  // A drawstring is finer than the net of nodes and counts as thicker than it is. Its faces are wound the other way round.
  const cord = taken.map(i => cords.some(({ start, sides, rings }) => i >= start && i < start + sides * rings));
  // What lies beneath, in the pose, sorted into a box of cubes just large enough.
  const side = 32, most = side ** 3, start = new Int32Array(most + 1), next = new Int32Array(most), sorted = new Int32Array(count), bucket = new Int32Array(count), visited = new Int32Array(most), low = new Float64Array(3), dims = new Int32Array(3), high = new Float64Array(3);
  const cube = (v, a) => Math.floor((v - low[a]) / cell);
  const steeper = (deepest - ball * cell * cell) / cell ** 4;
  let visit = 0;
  function gather() {
    const p = source().array, n = under.geometry.attributes.normal.array;
    low.fill(Infinity);
    high.fill(-Infinity);
    for (let k = 0; k < count; k++) {
      const i = taken[k], q = 3 * i, m = blended(bones, ownJoints, ownWeights, i);
      for (let a = 0; a < 3; a++) {
        points[3 * k + a] = pose(m, p[q], p[q + 1], p[q + 2], a) + m[9 + a];
        normals[3 * k + a] = (cord[k] ? -1 : 1) * pose(m, n[q], n[q + 1], n[q + 2], a);
        if (cord[k]) points[3 * k + a] += .005 * normals[3 * k + a];
      }
      for (let a = 0; a < 3; a++) {
        low[a] = Math.min(low[a], points[3 * k + a]);
        high[a] = Math.max(high[a], points[3 * k + a]);
      }
    }
    for (let a = 0; a < 3; a++) dims[a] = Math.min(side, cube(high[a], a) + 1);
    const buckets = dims[0] * dims[1] * dims[2];
    start.fill(0, 0, buckets + 1);
    for (let k = 0; k < count; k++) {
      let s = 0;
      for (let a = 2; a >= 0; a--) s = s * dims[a] + Math.min(dims[a] - 1, cube(points[3 * k + a], a));
      start[1 + (bucket[k] = s)]++;
    }
    for (let s = 0; s < buckets; s++) next[s] = start[s + 1] += start[s];
    for (let k = count; k--;) sorted[--next[bucket[k]]] = k;
  }
  // Neighbouring nodes look the same way, whatever fold they lie in.
  const beside = Array.from(nodes, i => Int32Array.from(nodes.keys()).filter(l => {
    const j = nodes[l];
    return Math.hypot(rest[3 * i] - rest[3 * j], rest[3 * i + 1] - rest[3 * j + 1], rest[3 * i + 2] - rest[3 * j + 2]) < .05;
  }));
  const over = span && Array.from(nodes, i => Int32Array.from(nodes.keys()).filter(l => {
    const j = nodes[l];
    return Math.hypot(rest[3 * i] - rest[3 * j], rest[3 * i + 1] - rest[3 * j + 1], rest[3 * i + 2] - rest[3 * j + 2]) < .11;
  })), turned = new Float64Array(size), wide = new Float64Array(4 * size);
  // For each node: how far out the support lies, and how that changes sideways.
  const spots = new Float64Array(3 * size), facing = new Float64Array(3 * size), way = new Float64Array(3 * size), support = new Float64Array(size), slope = new Float64Array(3 * size), found = new Float64Array(4 * Math.max(count, size));
  function look(k, depth) {
    const o = 3 * k, X = spots[o], Y = spots[o + 1], Z = spots[o + 2], u = way[o], v = way[o + 1], w = way[o + 2];
    let n = 0, top = -1;
    visit++;
    for (let far = 0; far < depth + cell / 2; far += cell) {
      const cx = cube(X + far * u, 0), cy = cube(Y + far * v, 1), cz = cube(Z + far * w, 2);
      for (let c = Math.max(0, cz - 1); c <= Math.min(dims[2] - 1, cz + 1); c++) for (let b = Math.max(0, cy - 1); b <= Math.min(dims[1] - 1, cy + 1); b++) for (let a = Math.max(0, cx - 1); a <= Math.min(dims[0] - 1, cx + 1); a++) {
        const s = a + dims[0] * (b + dims[1] * c);
        if (visited[s] === visit) continue;
        visited[s] = visit;
        for (let j = start[s]; j < start[s + 1]; j++) {
          const l = 3 * sorted[j], dx = points[l] - X, dy = points[l + 1] - Y, dz = points[l + 2] - Z, out = dx * u + dy * v + dz * w, aside = dx * dx + dy * dy + dz * dz - out * out;
          // Only what faces the way the cloth does lies beneath it.
          const away = Math.max(0, least - normals[l] * u - normals[l + 1] * v - normals[l + 2] * w);
          // Nothing counts that lies too far aside for the cubes looked into.
          const height = out - ball * aside - steeper * aside * aside - .3 * away * away - 2 * Math.max(0, out - depth);
          if (height < top - 6 * blur) continue;
          if (height > top) top = height;
          found[n++] = height;
          found[n++] = dx - out * u;
          found[n++] = dy - out * v;
          found[n++] = dz - out * w;
        }
      }
    }
    let total = 0, height = 0, a = 0, b = 0, c = 0;
    for (let j = 0; j < n; j += 4) {
      const part = Math.exp((found[j] - top) / blur);
      total += part;
      height += part * found[j];
      a += part * found[j + 1]; b += part * found[j + 2]; c += part * found[j + 3];
    }
    support[k] = n ? height / total : -1;
    const steep = n ? 2 * ball / Math.max(total, 2.5 * ball * Math.sqrt(a * a + b * b + c * c)) : 0;
    slope[o] = steep * a; slope[o + 1] = steep * b; slope[o + 2] = steep * c;
  }
  // A wider ball, rolled over what the first one found at the nodes.
  function bridge(k) {
    const o = 3 * k, u = way[o], v = way[o + 1], w = way[o + 2];
    let n = 0, top = -1;
    for (const l of over[k]) {
      if (support[l] <= -1) continue;
      const q = 3 * l, h = support[l], dx = spots[q] + h * way[q] - spots[o], dy = spots[q + 1] + h * way[q + 1] - spots[o + 1], dz = spots[q + 2] + h * way[q + 2] - spots[o + 2], out = dx * u + dy * v + dz * w;
      // Cloth further up looks elsewhere and has no say here.
      const height = out - span * (dx * dx + dy * dy + dz * dz - out * out) - .3 * Math.max(0, turned[k] - turned[l]);
      if (height > top) top = height;
      found[n++] = height; found[n++] = dx - out * u; found[n++] = dy - out * v; found[n++] = dz - out * w;
    }
    let total = 0, height = 0, a = 0, b = 0, c = 0;
    for (let j = 0; j < n; j += 4) {
      const part = Math.exp((found[j] - top) / blur);
      total += part;
      height += part * found[j];
      a += part * found[j + 1]; b += part * found[j + 2]; c += part * found[j + 3];
    }
    const much = n ? turned[k] : 0, steep = n ? 2 * span / total : 0;
    wide[4 * k] = support[k] + much * ((n ? height / total : 0) - support[k]);
    wide[4 * k + 1] = slope[o] + much * (steep * a - slope[o]);
    wide[4 * k + 2] = slope[o + 1] + much * (steep * b - slope[o + 1]);
    wide[4 * k + 3] = slope[o + 2] + much * (steep * c - slope[o + 2]);
  }
  return function lay(much = 1, more = 0) {
    const { position: { array: p }, normal: { array: n }, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
    gather();
    for (let k = 0; k < size; k++) {
      const q = 3 * nodes[k], m = blended(bones, joints, weights, nodes[k]);
      for (let a = 0; a < 3; a++) {
        spots[3 * k + a] = pose(m, p[q], p[q + 1], p[q + 2], a) + m[9 + a];
        facing[3 * k + a] = pose(m, n[q], n[q + 1], n[q + 2], a);
      }
    }
    for (let k = 0; k < size; k++) {
      let u = 0, v = 0, w = 0;
      for (const l of beside[k]) { u += facing[3 * l]; v += facing[3 * l + 1]; w += facing[3 * l + 2]; }
      const o = 3 * k;
      way[o] = u; way[o + 1] = v; way[o + 2] = w;
      unit(way, o);
      let far = 0;
      if (turn) {
        far = turn(way, o, nodes[k], spots);
        unit(way, o);
      }
      turned[k] = far;
      look(k, short + far * (long - short));
    }
    if (over) {
      for (let k = 0; k < size; k++) if (turned[k]) bridge(k);
      // The creases of the trousers stand up a little between the points looked at.
      for (let k = 0; k < size; k++) if (turned[k]) { support[k] = wide[4 * k] + .0025 * turned[k]; for (let a = 0; a < 3; a++) slope[3 * k + a] = wide[4 * k + 1 + a]; }
    }
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k], q = 3 * i, m = blended(bones, joints, weights, i), x = p[q], y = p[q + 1], z = p[q + 2];
      const X = pose(m, x, y, z, 0) + m[9], Y = pose(m, x, y, z, 1) + m[10], Z = pose(m, x, y, z, 2) + m[11];
      let u = 0, v = 0, w = 0;
      for (let j = slots * k; j < slots * (k + 1); j++) {
        const l = around[j], o = 3 * l, dx = X - spots[o], dy = Y - spots[o + 1], dz = Z - spots[o + 2], out = dx * way[o] + dy * way[o + 1] + dz * way[o + 2];
        // The slope lies across the way out, so the height of the stitch above the node drops out of it.
        const push = gap + more + lift[i] + support[l] + slope[o] * dx + slope[o + 1] * dy + slope[o + 2] * dz - out;
        if (push <= 0) continue;
        const s = share[j] * Math.min(deepest, push);
        u += s * way[o]; v += s * way[o + 1]; w += s * way[o + 2];
      }
      const part = much * eased[k];
      u *= part; v *= part; w *= part;
      if (u || v || w) shift(p, q, m, u, v, w);
    }
  };
}
