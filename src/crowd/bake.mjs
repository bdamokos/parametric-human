// Derive a light stand-in from an assembled figure: one closed skinned mesh
// per level with its own atlas, a reduced set of joints and recorded motion.
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { bakeAtlas, compress, stopper } from './atlas.mjs';
import { partClothes } from './away.mjs';
import { unwrap } from './charts.mjs';
import { lies, packCloth, packRest, togetherIn } from './cloth.mjs';
import { createFlow } from './flow.mjs';
import { hairStyle, lying, packKeys, snap } from './keys.mjs';
import { alongOf, restOf } from './look.mjs';
import { fitter, follow, freeJoints, shareAnew } from './motion.mjs';
import { tipsify } from './order.mjs';
import { overClothes } from './over.mjs';
import { createRays } from './rays.mjs';
import { anyLayer, onLayer, shared, shell, vertexNormals } from './shell.mjs';
import { simplify } from './simplify.mjs';
import { gather } from './soup.mjs';
import { partSheets, unsew } from './unsew.mjs';
import { kindOf } from '../shared/worn-surface.mjs';

const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
// Limbs apart, so that arms and legs come out as separate tubes.
export const openPose = { surfaceY: 0, joints: { ...both('shoulder', { abduct: 32 }), ...both('elbow', { flex: 8 }), ...both('hip', { abduct: 7 }) } };

export const crowdLevels = [{ triangles: 3500, texels: 512, reach: .03, samples: 4 }, { triangles: 900, texels: 256, reach: .04, samples: 6 }, { triangles: 300, texels: 128, reach: .07, samples: 12 }];
// Goes in front of those for people who fill the picture: about 1.4 MB more.
export const closeLevel = { triangles: 14000, texels: 1024, reach: .015, samples: 2, size: .005 };

// Fold joints that carry little visible surface into their parents. Returns
// the kept joints and, for every joint, the kept one that stands in for it.
// The joints from `body` on belong to things: the first `things` of them stay,
// the rest turn inside those.
function reduceJoints(bones, body, things, soup, least) {
  const carried = new Float64Array(bones.length), { position: p, index, joint, weight } = soup;
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [3 * index[k], 3 * index[k + 1], 3 * index[k + 2]];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const third = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 6;
    for (let j = 0; j < 3; j++) for (let n = 4 * index[k + j], end = n + 4; n < end; n++) carried[joint[n]] += third * weight[n];
  }
  const at = new Map(bones.map((bone, j) => [bone, j])), parent = bones.map((bone, j) => {
    if (j < body) return at.get(bone.parent) ?? -1;
    if (j < body + things) return -1;
    let up = bone.parent;
    while (!at.has(up)) up = up.parent;
    return at.get(up);
  });
  const total = carried.slice();
  for (let j = bones.length - 1; j >= 0; j--) for (let up = parent[j]; up >= 0; up = parent[up]) total[up] += carried[j];
  // What folds into a joint counts as its own, or an elbow whose skin hangs on
  // helpers alone would fold on into the upper arm and take that skin along.
  const kept = [];
  for (let j = bones.length - 1; j >= 0; j--) {
    if (parent[j] < 0 || total[j] > least && carried[j] > least / 4) kept.unshift(j);
    else carried[parent[j]] += carried[j];
  }
  const slot = new Map(kept.map((j, i) => [j, i]));
  const stand = bones.map((_, j) => {
    while (!slot.has(j)) j = parent[j];
    return slot.get(j);
  });
  return { kept, stand };
}

// What the loose parts grow from, such as the skin of head and neck under hair:
// surfaces that go with the joint that carries most of the loose parts, with
// those above it or with the next one below. Tells it for every triangle.
function baseOf({ position: p, index, joint, weight, part, parts, layer }, bones) {
  const carried = new Float64Array(bones.length), triangles = part.length;
  const lead = t => { const v = 4 * index[3 * t]; let best = 0; for (let k = 1; k < 4; k++) if (weight[v + k] > weight[v + best]) best = k; return joint[v + best]; };
  for (let t = 0; t < triangles; t++) if (layer[t] === 1) {
    const [a, b, c] = [3 * index[3 * t], 3 * index[3 * t + 1], 3 * index[3 * t + 2]], ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    carried[lead(t)] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  const main = bones[carried.indexOf(Math.max(...carried))], above = bone => !!bone && (bone === main || above(bone.parent)), held = bones.map(above), near = bones.map((bone, j) => held[j] || bone === main.parent);
  const grown = parts.map(() => false);
  for (let t = 0; t < triangles; t++) if (held[lead(t)]) grown[part[t]] = true;
  return Uint8Array.from({ length: triangles }, (_, t) => +(near[lead(t)] && grown[part[t]] && !layer[t]));
}

// Joint weights for every vertex of the shell, from the surface beneath it.
function carry(mesh, soup, rays, stand, joints) {
  const normals = vertexNormals(mesh), n = mesh.position.length / 3, label = new Uint16Array(n).fill(65535), out = new Float32Array(n * joints), solid = t => !soup.parts[soup.part[t]].soft && onLayer(soup.layer[t], mesh.shows[i]);
  const missed = [];
  let i = 0;
  for (; i < n; i++) {
    const [x, y, z] = [mesh.position[3 * i], mesh.position[3 * i + 1], mesh.position[3 * i + 2]], [dx, dy, dz] = [normals[3 * i], normals[3 * i + 1], normals[3 * i + 2]];
    const hit = rays.cast(x + .01 * dx, y + .01 * dy, z + .01 * dz, -dx, -dy, -dz, .03, solid) ?? rays.cast(x, y, z, dx, dy, dz, .02, solid);
    if (!hit) { missed.push(i); continue; }
    label[i] = soup.part[hit.triangle];
    [1 - hit.u - hit.v, hit.u, hit.v].forEach((share, c) => {
      const v = soup.index[3 * hit.triangle + c];
      for (let k = 0; k < 4; k++) out[i * joints + stand[soup.joint[4 * v + k]]] += share * soup.weight[4 * v + k];
    });
  }
  spread(out, joints, mesh, missed);
  return { weights: out, label };
}

// A lid over an opening has no surface beneath it. Its weights run evenly
// between those around it, so it stays inside when they move apart. Its open
// edge goes with the nearest cloth.
function spread(weights, joints, { position, index, layer }, lid, passes = 40) {
  const edges = new Map(), known = new Uint8Array(position.length / 3).fill(1), held = new Set();
  for (let k = 0; k < index.length; k++) {
    const a = index[k], b = index[k % 3 === 2 ? k - 2 : k + 1], id = Math.min(a, b) * known.length + Math.max(a, b);
    edges.set(id, edges.has(id) ? null : [a, b]);
  }
  for (const v of lid) known[v] = 0;
  for (const edge of edges.values()) for (const v of edge ?? []) {
    if (known[v]) continue;
    let near = -1, least = .06 ** 2;
    for (let u = 0; u < known.length; u++) if (known[u] && layer[u] === layer[v]) {
      const d = (position[3 * u] - position[3 * v]) ** 2 + (position[3 * u + 1] - position[3 * v + 1]) ** 2 + (position[3 * u + 2] - position[3 * v + 2]) ** 2;
      if (d < least) [near, least] = [u, d];
    }
    if (near < 0) continue;
    weights.copyWithin(v * joints, near * joints, (near + 1) * joints);
    held.add(v);
  }
  const missed = lid.filter(v => !held.has(v));
  const near = new Map(missed.map(v => [v, new Set()])), row = new Float32Array(joints);
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) near.get(index[k + j])?.add(index[k + (j + 1) % 3]).add(index[k + (j + 2) % 3]);
  const old = new Map(missed.map(v => [v, weights.slice(v * joints, (v + 1) * joints)]));
  for (const v of missed) weights.fill(0, v * joints, (v + 1) * joints);
  for (let pass = 0; pass < passes; pass++) for (const v of pass & 1 ? missed.toReversed() : missed) {
    row.fill(0);
    let sum = 0;
    for (const u of near.get(v)) for (let j = 0; j < joints; j++) { const w = weights[u * joints + j]; row[j] += w; sum += w; }
    if (sum) for (let j = 0; j < joints; j++) weights[v * joints + j] = row[j] / sum;
  }
  // The far side of a thin plate can be a piece of its own that nothing leads
  // to. It stays with what it went with, or goes with the nearest point.
  for (const v of missed) {
    if (weights.subarray(v * joints, (v + 1) * joints).some(w => w)) continue;
    if (old.get(v).some(w => w)) { weights.set(old.get(v), v * joints); continue; }
    let near = -1, least = Infinity;
    for (let u = 0; u < known.length; u++) if (known[u]) {
      const d = (position[3 * u] - position[3 * v]) ** 2 + (position[3 * u + 1] - position[3 * v + 1]) ** 2 + (position[3 * u + 2] - position[3 * v + 2]) ** 2 + (layer[u] === layer[v] ? 0 : 1);
      if (d < least) [near, least] = [u, d];
    }
    if (near >= 0) weights.copyWithin(v * joints, near * joints, (near + 1) * joints);
  }
}

// Mark the vertices that may be covered and lie within `reach` metres under
// one that is `over` them when the points are here. `on` tells of two such
// whether the second really goes over the first.
function coverIn(at, index, { over, may, on = () => true, reach = .03 }, mark) {
  const normal = vertexNormals({ position: at, index }), cells = new Map(), key = (x, y, z) => `${x},${y},${z}`, cell = i => [at[i], at[i + 1], at[i + 2]].map(x => Math.floor(x / reach)), n = at.length / 3;
  for (let v = 0; v < n; v++) {
    if (!over(v) || Number.isNaN(at[3 * v])) continue;
    const id = key(...cell(3 * v));
    if (!cells.has(id)) cells.set(id, []);
    cells.get(id).push(3 * v);
  }
  const covered = (v, i) => {
    const [x, y, z] = cell(i);
    for (let k = 0; k < 27; k++) for (const u of cells.get(key(x + k % 3 - 1, y + Math.floor(k / 3) % 3 - 1, z + Math.floor(k / 9) - 1)) ?? []) {
      if (!on(v, u / 3)) continue;
      const dx = at[u] - at[i], dy = at[u + 1] - at[i + 1], dz = at[u + 2] - at[i + 2];
      if (dx * dx + dy * dy + dz * dz < reach * reach && dx * normal[i] + dy * normal[i + 1] + dz * normal[i + 2] > 0) return true;
    }
    return false;
  };
  for (let v = 0; v < n; v++) if (may(v) && !Number.isNaN(at[3 * v]) && covered(v, 3 * v)) mark(v);
}

// Cloth swings, so a leg counts as covered a little way out from under a hem
// too, and less and less over as much again.
function reachOut(covered, { position, index }, free, by = .04) {
  const way = Float32Array.from(covered, v => (v ? 0 : 2 * by));
  for (let changed = true; changed;) {
    changed = false;
    for (let k = 0; k < index.length; k++) {
      const a = index[k], b = index[k % 3 === 2 ? k - 2 : k + 1], to = way[a] + Math.hypot(position[3 * a] - position[3 * b], position[3 * a + 1] - position[3 * b + 1], position[3 * a + 2] - position[3 * b + 2]);
      if (to < way[b] - 1e-6 && free(b)) { way[b] = to; changed = true; }
    }
  }
  return way.map(v => Math.min(1, 2 - v / by));
}

// The faces of clothes that somebody before an open coat sees from the inside,
// with nothing behind them, such as its back beside the waist. A closed cloth
// has no such place. `clips` are recorded, and a few moments of them tell. A
// face that would hide more of what lies behind it stays away.
function insides({ position: P, index, layer }, { joints, weights }, clips, wall, count = 8, step = .012) {
  const gain = new Int32Array(index.length / 3), all = Object.values(clips).flatMap(({ data, frames }) => Array.from({ length: Math.min(2, frames) }, (_, i) => { const size = data.length / frames, f = Math.floor(i * frames / 2); return data.subarray(f * size, (f + 1) * size); })), some = all.filter((_, i) => i % Math.ceil(all.length / count) === 0), at = new Float32Array(P.length);
  for (const data of some) {
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    at.fill(0);
    for (let v = 0; v < layer.length; v++) {
      for (let k = 0; k < 4; k++) {
        const w = weights[4 * v + k] / 255, m = 12 * joints[4 * v + k];
        if (w) for (let r = 0; r < 3; r++) at[3 * v + r] += w * (data[m + 4 * r] * P[3 * v] + data[m + 4 * r + 1] * P[3 * v + 1] + data[m + 4 * r + 2] * P[3 * v + 2] + data[m + 4 * r + 3]);
      }
      if (layer[v] > 1) { lo[0] = Math.min(lo[0], at[3 * v]); hi[0] = Math.max(hi[0], at[3 * v]); lo[1] = Math.min(lo[1], at[3 * v + 1]); hi[1] = Math.max(hi[1], at[3 * v + 1]); }
    }
    const rays = createRays({ position: at, index }, .03), wide = (hi[0] - lo[0]) / 2, middle = (hi[0] + lo[0]) / 2;
    for (let turn = -45; turn <= 45; turn += 15) {
      const c = Math.cos(turn * Math.PI / 180), s = Math.sin(turn * Math.PI / 180), front = t => {
        const [a, b, d] = [3 * index[3 * t], 3 * index[3 * t + 1], 3 * index[3 * t + 2]], ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[d] - at[a], vy = at[d + 1] - at[a + 1], vz = at[d + 2] - at[a + 2];
        return (uy * vz - uz * vy) * s + (ux * vy - uy * vx) * c > 0 || index.subarray(3 * t, 3 * t + 3).some(v => wall[v]);
      };
      for (let y = lo[1]; y < hi[1]; y += step) for (let x = -wide; x <= wide; x += step) {
        const from = [middle + c * x + 2 * s, y, -s * x + 2 * c], hit = rays.cast(...from, -s, 0, -c, 4);
        if (!hit || front(hit.triangle) || !index.subarray(3 * hit.triangle, 3 * hit.triangle + 3).every(v => layer[v] > 1)) continue;
        const { triangle } = hit;
        gain[triangle] += rays.cast(...from, -s, 0, -c, 4, front) ? -2 : 1;
      }
    }
  }
  return gain.map(v => +(v > 0));
}

// The parts of things that turn or slide inside them in some clip, such as the
// wheels of a pram.
function turningIn(human, things, clips) {
  const parts = things.flatMap(thing => { const list = []; thing.traverseVisible(o => { if (o !== thing && !things.includes(o) && meshesOf(o).length) list.push(o); }); return list; });
  if (!parts.length) return parts;
  const first = [], moves = new Set();
  for (const _ of glance(human, things, clips)) parts.forEach((part, i) => {
    const e = part.matrix.elements;
    first[i] ??= e.slice();
    if (e.some((x, k) => Math.abs(x - first[i][k]) > (k < 12 ? .05 : .005))) moves.add(part);
  });
  return parts.filter(part => moves.has(part));
}

// Mark the points that `may` leave their joints and lie more than `far` metres
// from where those put them. The tail of a shirt does by less in any walk.
function leave(astray, may, { at, rest, weights, limit, matrices }, far = .1) {
  const joints = matrices.length / 12;
  for (let v = 0; v < astray.length; v++) {
    if (astray[v] || !may(v) || Number.isNaN(at[3 * v])) continue;
    let off = 0;
    for (let r = 0; r < 3; r++) {
      let sum = -at[3 * v + r];
      for (let j = 0; j < joints; j++) {
        const w = weights[v * limit + j], m = 12 * j + 4 * r;
        if (w) sum += w * (matrices[m] * rest[3 * v] + matrices[m + 1] * rest[3 * v + 1] + matrices[m + 2] * rest[3 * v + 2] + matrices[m + 3]);
      }
      off += sum * sum;
    }
    if (off > far * far) astray[v] = 1;
  }
}

// Some moments of each clip, to see which clothes come away from the body. Every
// clip is made just for that and once more to be recorded: a bag stays where
// the last pose has put it, also through the clips that follow.
function* glance(human, things, clips, count = 8) {
  const over = overClothes(human);
  for (const source of Object.values(clips)) {
    const clip = typeof source === 'function' ? source(human) : source;
    let again = false;
    try {
      for (let i = 0; i < count; i++) {
        over.bare(() => clip.pose(human, clip.duration * i / count));
        settle(human, things);
        over.lay();
        yield;
      }
      again = clip === source;
    } finally { if (!again) clip.dispose?.(); }
  }
}

// Weights of a lighter mesh: the mean over the vertices each one stands for.
function collect(weights, into, joints, count) {
  const out = new Float32Array(count * joints), n = new Float32Array(count);
  into.forEach((to, v) => {
    if (to < 0) return;
    n[to]++;
    for (let j = 0; j < joints; j++) out[to * joints + j] += weights[v * joints + j];
  });
  for (let i = 0; i < out.length; i++) out[i] /= n[Math.floor(i / joints)];
  return out;
}

// The four strongest joints of each vertex, in bytes.
function pinch(weights, source, joints) {
  const out = { joints: new Uint8Array(4 * source.length), weights: new Uint8Array(4 * source.length) };
  source.forEach((v, i) => {
    const row = weights.subarray(v * joints, (v + 1) * joints), top = Array.from(row.keys()).sort((a, b) => row[b] - row[a]).slice(0, 4), all = top.reduce((sum, j) => sum + row[j], 0) || 1;
    let rest = 255;
    top.forEach((j, k) => {
      out.joints[4 * i + k] = j;
      rest -= out.weights[4 * i + k] = Math.round(255 * row[j] / all);
    });
    out.weights[4 * i] += rest;
  });
  return out;
}

// Stand things in a row beside the figure, clear of its surface. Returns where
// the row starts.
function setAside(human, things) {
  const box = new Box3(), to = new Matrix4(), size = new Vector3();
  human.root.updateMatrixWorld(true);
  const side = .2 + Math.max(...human.skeleton.bones.map(bone => bone.matrixWorld.elements[12]));
  let edge = side;
  for (const thing of things) {
    thing.updateWorldMatrix(true, true);
    box.setFromObject(thing, true);
    to.makeTranslation(edge - box.min.x, -box.min.y, -(box.min.z + box.max.z) / 2).multiply(thing.matrixWorld);
    if (thing.parent) to.premultiply(new Matrix4().copy(thing.parent.matrixWorld).invert());
    to.decompose(thing.position, thing.quaternion, new Vector3());
    thing.updateWorldMatrix(true, true);
    edge += box.getSize(size).x + .06;
  }
  return side;
}

// Put the density patches on the front of the globes, where the atlas rays
// pick up the iris and sclera, instead of at the pivots behind the face.
function eyeSurfaces(bones, soup, rays) {
  const isEye = t => soup.parts[soup.part[t]].name === contract.asset.materials.eyes;
  return ['eye_l', 'eye_r'].flatMap(name => {
    const bone = bones[name];
    if (!bone) return [];
    const front = new Vector3(0, 1, 0).transformDirection(bone.matrixWorld);
    const from = bone.getWorldPosition(new Vector3()).addScaledVector(front, .05);
    const hit = rays.cast(from.x, from.y, from.z, -front.x, -front.y, -front.z, .05, isEye);
    return hit ? [from.addScaledVector(front, -hit.t)] : [];
  });
}

// Bake any assembled figure. `clips` maps names to { duration, frames, pose },
// where pose(human, seconds) puts the figure into the pose of that moment,
// with setPose or any solver, or to functions that make one for a figure. A
// clip with `settle` seconds of run-up gets swinging cloth and hair, and every
// joint of it is kept, so that the full figure can go through it again.
// Travel over the floor is taken out and kept as a speed. `size` is the cell in
// metres that the surface is found with. `things` are objects that the person
// carries, pushes or leans on: `pose` moves them too, and each keeps a joint,
// as do parts that turn inside it, such as wheels.
// At most `extra` joints follow what no joint of the figure does, and the clips
// share them: a skirt takes most for a walk and needs some to hang at rest.
// Up to twelve more go to cloth that is still far off, as a skirt in a squat is.
// `loose` picks the materials that lie over the rest and swing away from it.
// Clothes that the clips move away from the body are found by themselves.
// With `cloth` the folds of clips with a run-up come along, so the full figure
// need not solve them. With `live` the result has `read()`, which gives the pose the figure is in
// right now and keeps the figure in memory for that.
export function bakePerson(human, { reference = openPose, things = [], ...options } = {}) {
  const before = human.state?.pose, homes = things.map(({ position, quaternion }) => [position.clone(), quaternion.clone()]);
  const restore = () => things.forEach((thing, i) => { thing.position.copy(homes[i][0]); thing.quaternion.copy(homes[i][1]); });
  try {
    const turning = turningIn(human, things, options.clips ?? {});
    human.setPose(reference);
    restore();
    return derive(human, things, { side: setAside(human, things), restore, turning }, reference, options);
  } finally {
    restore();
    human.setPose(before ?? {});
  }
}

function derive(human, things, { side, restore, turning }, reference, { levels = crowdLevels, clips = {}, size = levels[0].size ?? .008, extra = 10, meshes = human.lod[0], loose = ({ name }) => /^Hair_/.test(name), name = human.root.name, live = false, cloth = false }) {
  const point = new Vector3(), soup = gather(human, [...meshes, ...things.flatMap(meshesOf)], [...things, ...turning], loose), rays = createRays(soup), accept = stopper(soup), body = human.skeleton.bones.length, bones = [...human.skeleton.bones, ...things, ...turning];
  const { kept, stand } = reduceJoints(bones, body, things.length, soup, .012), own = kept.length, base = kept.map(j => bones[j]), inverse = base.map(bone => bone.matrixWorld.clone().invert()), looks = restOf(human.bones);
  const spot = name => human.bones[name]?.getWorldPosition(new Vector3()), eyes = spot('eye_l') && spot('eye_r') ? spot('eye_l').lerp(spot('eye_r'), .5) : spot('head'), head = spot('head'), hands = ['hand_l', 'hand_r'].map(spot);
  const eyePatches = eyeSurfaces(human.bones, soup, rays);
  // That is all the reference pose is needed for. What a clip doesn't move stays
  // where it was, like a bag in the hand.
  restore();
  partClothes(soup, rays, glance(human, things, clips));
  // The chair's caster hubs share a material with the frame. Splitting them
  // from their tyres leaves rings small enough to be discarded as stray
  // pieces. Keep both wheels on one surface, separate from the swivelling forks.
  for (const thing of things) if (thing.userData.aid?.model === 'wheelchair') {
    const casters = ['caster_left', 'caster_right'].map(name => thing.getObjectByName(name)).filter(Boolean);
    if (!casters.length) continue;
    const wheels = new Set(casters.flatMap(meshesOf)), belongs = soup.parts.map(({ mesh }) => wheels.has(mesh));
    const layer = 1 + soup.layer.reduce((most, value) => Math.max(most, value), 1);
    soup.part.forEach((part, t) => { if (belongs[part]) soup.layer[t] = layer; });
  }
  human.setPose(reference);
  restore();
  soup.base = baseOf(soup, bones);
  let sheets = null;
  const parts = !!human.recipe?.wardrobe?.some?.(({ open }) => open > 0);
  const slitOf = mesh => (sheets = partSheets(soup, rays, mesh, glance(human, things, clips)))?.slit, whole = shell(soup, rays, accept, { size, aside: side - .02, slitOf: soup.layer.some(l => l > 1) ? slitOf : null, parts }), dense = sheets ? unsew(soup, rays, whole, sheets) : whole;
  // Two fronts that swing apart need more joints than a coat in one piece. The straps of
  // a bag bend over the shoulders and slide on the cloth: they get two on each side.
  const usual = own + extra + (sheets ? 6 : 0) + (soup.parts.some(({ mesh }) => kindOf(mesh) === 'strap') ? 4 : 0);
  const limit = usual + (extra ? 12 : 0);
  human.setPose(reference);
  restore();
  let height = 0, radius = 0;
  for (let i = 0; i < dense.position.length; i += 3) {
    height = Math.max(height, dense.position[i + 1]);
    if (dense.position[i] < side) radius = Math.max(radius, Math.hypot(dense.position[i], dense.position[i + 2]));
  }
  // Faces are what people recognise, then heads and hands.
  const scale = height / 1.75, matters = (x, y, z) => {
    point.set(x, y, z);
    if (point.distanceTo(eyes) < .1 * scale) return 3.2;
    if (point.distanceTo(head) < .2 * scale) return 2;
    return hands.some(h => h && point.distanceTo(h) < .2 * scale) ? 1.5 : 1;
  };

  // Each level is cut down from the one before. What a garment hangs over is
  // drawn a little farther away. Hands and heads don't move under their cuffs
  // and collars, and shoes would sink into the ground.
  const { position: D } = dense, free = v => D[3 * v + 1] > .15 * scale && matters(D[3 * v], D[3 * v + 1], D[3 * v + 2]) === 1;
  // Cloth that leaves the joints lies elsewhere in the clips. It keeps the points
  // that it bends with there, or a knee would come through the flat front of a
  // skirt in a squat. What clothes slide over that come away counts as covered
  // too: a strap across the chest would sink into the dress where only the way it
  // lay before is drawn farther away. So would the cuff of a crutch into the
  // sleeve, however loose that is: nothing that somebody uses counts as covered.
  dense.poses = [];
  const { layer } = dense, loosened = layer.some(l => l > 1), held = new Set(), isThing = v => D[3 * v] >= side - .02, grips = v => { point.fromArray(D, 3 * v); return hands.some(h => h && point.distanceTo(h) < .1 * scale); };
  let { weights, label } = carry(dense, soup, rays, stand, limit);
  if (Object.keys(clips).length) {
    const track = follow(soup, dense, vertexNormals(dense), rays), astray = Uint8Array.from(layer, l => +(l > 1)), isCloth = v => /^Garment_/.test(soup.parts[label[v]]?.name), count = loosened || things.length ? 8 : 2, here = new Matrix4();
    let moment = 0;
    for (const _ of glance(human, things, clips, count)) {
      const at = track();
      if (things.length) coverIn(at, dense.index, { over: isThing, may: v => !held.has(v) && !isThing(v) && D[3 * v + 1] > .15 * scale && !grips(v) }, v => held.add(v));
      if (loosened) coverIn(at, dense.index, { over: u => layer[u] > 1, on: (v, u) => !layer[v] || layer[u] < layer[v], may: v => layer[v] !== 1 && !dense.under[v] && !isThing(v) && free(v) }, v => { dense.under[v] = 1; });
      // Two moments of a clip are enough to tell where the cloth bends.
      if (moment++ % (count / 2)) continue;
      dense.poses.push(at);
      leave(astray, isCloth, { at, rest: track.rest, weights, limit, matrices: jointsOf(base.map(bone => bone.matrixWorld), inverse, here) });
    }
    if (astray.includes(1)) for (const at of dense.poses) astray.forEach((is, v) => { if (!is) at[3 * v] = NaN; });
    else dense.poses = [];
    human.setPose(reference);
    restore();
  }
  // A shirt that is loose under a coat still lies before the chest.
  let source = dense, { wall, veiled } = dense, under = reachOut(dense.under, dense, free).map((u, v) => Math.max(layer[v] > 2 ? .7 * u : u, held.has(v) ? .25 : dense.laps?.has(v) ? .1 : 0));
  function reduce(triangles) {
    const { position: P } = source, leads = strongest(weights, limit), light = simplify(source, triangles, {
      importance: a => matters(P[3 * a], P[3 * a + 1], P[3 * a + 2]) ** 2 * (veiled[a] ? .1 : 1),
      apart: (a, b) => (leads[a] === leads[b] ? 0 : 2), label,
    });
    const labels = new Uint16Array(light.position.length / 3), walls = new Uint8Array(labels.length), layers = new Uint8Array(labels.length), veils = new Uint8Array(labels.length).fill(1), shows = new Uint8Array(labels.length).fill(anyLayer), unders = new Float32Array(labels.length), n = new Uint32Array(labels.length);
    light.into.forEach((to, v) => {
      if (to < 0) return;
      labels[to] = label[v];
      walls[to] |= wall[v];
      layers[to] = source.layer[v];
      veils[to] &= veiled[v];
      shows[to] = shared(shows[to], source.shows[v]);
      unders[to] += under[v];
      n[to]++;
    });
    unders.forEach((sum, v) => { unders[v] = sum / n[v]; });
    weights = collect(weights, light.into, limit, labels.length);
    [label, wall, veiled, under] = [labels, walls, veils, unders];
    return source = { ...light, layer: layers, shows };
  }
  const lights = [reduce(levels[0].triangles)];

  // Watch the full figure move, then fit joints and weights to it.
  const track = follow(soup, source, vertexNormals(source), rays), { rest } = track;
  const watched = Object.entries(clips).map(([name, clip]) => [name, watch(human, clip, things, base, inverse, track, cloth, { first: kept.findIndex(j => j >= body), weights, limit })]), frames = watched.flatMap(([, w]) => w.frames);
  const all = Uint32Array.from({ length: label.length }, (_, i) => i), leads = [], prior = (joints, count) => Float32Array.from({ length: 12 * count }, (_, i) => { let j = Math.floor(i / 12); while (j >= own) j = leads[j - own]; return joints[12 * j + i % 12]; });
  const solve = count => {
    const fit = fitter(rest, pinch(weights, all, limit), count);
    return frames.map(frame => { const out = prior(frame.joints, count); frame.miss = fit(frame.target, out); return out; });
  };
  const surface = { index: source.index, position: source.position.map((v, i) => (Number.isNaN(rest[i]) ? v : rest[i])) };
  const count = own + freeJoints(surface, frames.map(f => f.target), weights, limit, own, solve, leads, { usual, apart: !!sheets, clips: watched.map(([, w]) => w.frames.length) });
  let solved = frames.length ? solve(count) : [];
  for (let pass = 0; pass < 3 && frames.length; pass++) {
    shareAnew(surface, frames.map(f => f.target), solved, weights, limit, count);
    solved = solve(count);
  }
  spread(weights, limit, source, Array.from(all).filter(v => Number.isNaN(rest[3 * v])));
  const recorded = {}, dressed = watched.find(([, { worn }]) => worn)?.[1].worn[0], groups = togetherIn(human.lod[0]);
  for (const [name, { frames: list, worn, ...clip }] of watched) {
    const data = new Float32Array(12 * count * list.length);
    list.forEach((frame, f) => data.set(solved[frames.indexOf(frame)], 12 * count * f));
    recorded[name] = { ...clip, frames: list.length, miss: [0, 1].map(k => Math.max(...list.map(f => f.miss[k]))), data, ...worn && { cloth: packCloth(worn, dressed, groups) } };
  }
  const skin = pinch(weights, all, limit), fit = fitter(rest, skin, count);
  if (looks) {
    const sum = new Float64Array(count), mass = new Float64Array(count);
    for (const v of all) for (let j = 0; j < count; j++) {
      mass[j] += weights[v * limit + j];
      sum[j] += weights[v * limit + j] * source.position[3 * v + 1];
    }
    looks.share = alongOf(looks, Array.from(sum, (_, j) => { while (j >= own) j = leads[j - own]; return base[j]; }), sum.map((y, j) => (mass[j] ? y / mass[j] : Infinity)));
  }

  const baked = levels.map(({ triangles, texels, reach, samples }, l) => {
    const light = lights[l] ?? reduce(triangles), around = vertexNormals(light);
    const regions = new Uint8Array(light.index.length / 3), density = Float64Array.from(regions, (_, t) => {
      const [a, b, c] = [0, 1, 2].map(k => 3 * light.index[3 * t + k]), at = k => (light.position[a + k] + light.position[b + k] + light.position[c + k]) / 3;
      const base = matters(at(0), at(1), at(2)), hidden = light.index.subarray(3 * t, 3 * t + 3).every(v => veiled[v]);
      if (texels >= 512 && !hidden && base > 2) {
        const eye = eyePatches.findIndex(at => point.distanceToSquared(at) < (.020 * scale) ** 2);
        if (eye >= 0) regions[t] = eye + 1;
      }
      return regions[t] ? 6 : Math.min(2.4, base) * (hidden ? .4 : 1);
    });
    // The front of an open coat and the shirt behind it may be one piece, and
    // land on each other along the edge of the coat.
    const mesh = unwrap(light, texels, t => density[t], regions, parts ? .001 : .003);
    const normal = new Float32Array(mesh.position.length);
    mesh.source.forEach((v, i) => normal.set(around.subarray(3 * v, 3 * v + 3), 3 * i));
    // A shoulder must not show the hair that lies on it, or it stays when the
    // hair swings away.
    const layerOf = (...corners) => corners.map(v => light.shows[mesh.source[v]]).reduce(shared);
    const atlas = bakeAtlas(mesh, normal, soup, rays, accept, texels, { reach, samples, layerOf });
    // Cloth around an opening shows its inside as well: the same triangles once
    // more, facing the other way.
    const twins = new Map(), index = Array.from(mesh.index), n = mesh.source.length, inside = parts ? insides(light, pinch(weights, Uint32Array.from(label, (_, v) => v), limit), recorded, wall) : null;
    for (let k = 0; k < mesh.index.length; k += 3) {
      const corners = [mesh.index[k + 2], mesh.index[k + 1], mesh.index[k]];
      if (inside?.[k / 3] || corners.some(v => wall[mesh.source[v]])) for (const v of corners) index.push(twins.get(v) ?? twins.set(v, n + twins.size).get(v));
    }
    const look = [...atlas.surface, Array.from(mesh.source, v => under[v])], from = Uint32Array.from([...mesh.source.keys(), ...twins.keys()]), pick = (list, size) => Float32Array.from({ length: size * from.length }, (_, i) => list[size * from[Math.floor(i / size)] + i % size]);
    return {
      texels, position: pick(mesh.position, 3), normal: Int8Array.from(pick(normal, 3), (v, i) => Math.round((i < 3 * n ? 127 : -127) * v)), uv: Uint16Array.from(pick(mesh.uv, 2), v => Math.round(65535 * v)),
      index: Uint16Array.from(tipsify(index, from.length)), ...pinch(weights, from.map(v => mesh.source[v]), limit),
      // An inside is always drawn farther away, as the cloth before it may be.
      surface: Uint8Array.from({ length: 4 * from.length }, (_, i) => Math.round(255 * ((i & 3) === 3 && i >> 2 >= n ? 1 : look[i & 3][from[i >> 2]]))),
      ...compress(atlas, texels), charts: mesh.charts, metres: mesh.metres,
    };
  });
  const read = () => {
    settle(human, things);
    const place = new Vector3(), turn = new Quaternion(), back = new Matrix4();
    human.root.matrixWorld.decompose(place, turn, new Vector3());
    back.compose(place, turn, new Vector3(1, 1, 1)).invert();
    const out = prior(jointsOf(base.map(bone => bone.matrixWorld), inverse, back), count);
    fit(track(back), out);
    return out;
  };
  return { name, height, radius, hairStyle: hairStyle(human),
    joints: [...base.map(({ name }, i) => { const past = kept[i] - body; return past < 0 ? name : past < things.length ? 'thing_' + past : 'part_' + (past - things.length); }), ...leads.map((_, i) => 'free_' + i)], bones: human.skeleton.bones.map(({ name }) => name), looks, levels: baked, clips: recorded, ...dressed && { cloth: packRest(dressed) }, ...live && { read } };
}

function settle({ root }, things) {
  root.updateMatrixWorld(true);
  for (const thing of things) thing.updateWorldMatrix(true, true);
}

function meshesOf(thing) {
  const list = [];
  thing.traverseVisible(o => { if (o.isMesh) list.push(o); });
  return list;
}

const strongest = (weights, joints) => Uint8Array.from({ length: weights.length / joints }, (_, v) => {
  let best = 0;
  for (let j = 1; j < joints; j++) if (weights[v * joints + j] > weights[v * joints + best]) best = j;
  return best;
});

const matrix = new Matrix4();
// Each joint's movement away from the reference pose, 3 x 4 by rows.
function jointsOf(worlds, inverse, back) {
  const out = new Float32Array(12 * worlds.length);
  worlds.forEach((world, j) => {
    const e = matrix.multiplyMatrices(back, world).multiply(inverse[j]).elements;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out[12 * j + 4 * r + c] = e[4 * c + r];
  });
  return out;
}

// A joint of a thing on the way from one frame to another. A wheel turns there:
// the mean of two matrices half a turn apart would leave nothing of it.
function between(a, b, j, inverse, share) {
  const [from, to] = [a, b].map(joints => new Matrix4().set(...joints.subarray(12 * j, 12 * j + 12), 0, 0, 0, 1)), hub = new Vector3().setFromMatrixPosition(inverse.clone().invert());
  const at = hub.clone().applyMatrix4(from).lerp(hub.clone().applyMatrix4(to), share), turn = new Quaternion().setFromRotationMatrix(from).slerp(new Quaternion().setFromRotationMatrix(to), share);
  return new Matrix4().makeRotationFromQuaternion(turn).setPosition(at.sub(hub.applyQuaternion(turn)));
}

function carryThings({ joints, target }, turned, rest, { first, weights, limit }) {
  const point = new Vector3(), sum = new Vector3();
  turned.forEach(({ elements: e }, i) => { for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) joints[12 * (first + i) + 4 * r + c] = e[4 * c + r]; });
  for (let v = 0; v < target.length / 3; v++) {
    const shares = turned.map((_, i) => weights[v * limit + first + i]);
    if (Number.isNaN(target[3 * v]) || shares.reduce((a, b) => a + b, 0) < .99) continue;
    sum.set(0, 0, 0);
    turned.forEach((m, i) => { if (shares[i]) sum.addScaledVector(point.fromArray(rest, 3 * v).applyMatrix4(m), shares[i]); });
    sum.toArray(target, 3 * v);
  }
}

function watch(human, source, things, bones, inverse, track, cloth, solid) {
  const clip = typeof source === 'function' ? source(human) : source, { duration, frames = Math.max(2, Math.ceil(duration * 30)), loop = true } = clip;
  const { settle: runUp = 0, steps } = clip, flow = runUp ? createFlow(human, t => { clip.pose(human, t); human.root.updateMatrixWorld(true); }) : null, pose = t => (flow ? flow.reach(t, runUp, steps) : clip.pose(human, t));
  const over = overClothes(human), hips = human.bones.pelvis ?? human.root, whole = [human.root, ...things], back = new Matrix4(), turn = new Matrix4(), point = new Vector3();
  // A loop runs on a little and fades that into its start, so cloth that
  // isn't quite back where it was doesn't jump.
  const seam = loop ? Math.min(4, frames >> 2) : 0, step = duration / (loop ? frames : frames - 1), list = [];
  try {
    for (let f = 0; f < frames + seam; f++) {
      over.bare(() => pose(step * f));
      settle(human, things);
      over.lay();
      list.push({ at: hips.getWorldPosition(new Vector3()), bones: bones.map(bone => bone.matrixWorld.clone()), target: track(), keys: runUp && snap(human.skeleton.bones), whole: whole.map(o => o.matrixWorld.clone()), worn: cloth && runUp ? lies(human.lod[0]) : [] });
    }
  } finally {
    flow?.dispose();
    clip.dispose?.();
  }
  const origin = human.root.getWorldPosition(new Vector3()), last = Math.min(frames, list.length - 1), drift = list[last].at.clone().sub(list[0].at).setY(0).divideScalar(step * last), speed = drift.length();
  const travels = speed > .1;
  if (travels) {
    // Someone who travels is centred on their hips.
    turn.makeRotationY(-Math.atan2(drift.x, drift.z));
    origin.set(0, 0, 0);
    for (let f = 0; f < last; f++) origin.add(list[f].at).addScaledVector(drift, -step * f);
    origin.divideScalar(last);
  } else drift.set(0, 0, 0);
  list.forEach((frame, f) => {
    back.makeTranslation(-origin.x - drift.x * step * f, 0, -origin.z - drift.z * step * f).premultiply(turn);
    frame.joints = jointsOf(frame.bones, inverse, back);
    for (let i = 0; i < frame.target.length; i += 3) point.fromArray(frame.target, i).applyMatrix4(back).toArray(frame.target, i);
    if (frame.keys) frame.keys.push(...frame.whole.map(world => lying(world, back)));
  });
  for (let f = 0; f < seam; f++) {
    const next = list[frames + f], share = 1 - (f + 1) / (seam + 1);
    const turned = solid.first < 0 ? [] : bones.slice(solid.first).map((_, i) => between(list[f].joints, next.joints, solid.first + i, inverse[solid.first + i], share));
    for (const key of ['joints', 'target']) list[f][key].forEach((v, i, to) => { to[i] = v + (next[key][i] - v) * share; });
    if (turned.length) carryThings(list[f], turned, track.rest, solid);
    list[f].worn.forEach((shape, m) => shape.forEach((to, kind) => { const from = next.worn[m][kind]; for (let i = 0; i < to.length; i++) to[i] += (from[i] - to[i]) * share; }));
    if (runUp) list[f].keys.forEach(({ at, turn }, j) => { at.lerp(next.keys[j].at, share); turn.slerp(next.keys[j].turn, share); });
  }
  // Where the figure stood at the start, how it moved and which way it faced.
  const place = { origin: [origin.x, origin.z], drift: [drift.x, drift.z], turn: travels ? -Math.atan2(drift.x, drift.z) : 0 };
  list.length = frames;
  return { duration, loop, speed: travels ? speed : 0, place, frames: list, ...runUp && { settle: runUp, steps, keys: packKeys(list.map(({ keys }) => keys)) }, ...cloth && runUp && { worn: list.map(({ worn }) => worn) } };
}
