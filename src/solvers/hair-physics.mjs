// Real-time motion for hair. Guide chains of a few particles follow the styled
// shape with inertia and slide over the measured surface of the dressed figure.
// The strand cards ride on them, and the graphics card fits every vertex to
// the same surface. The hair on the head itself sways on two springs.
import { resolveGravity } from './gravity.mjs';
import { Bone, BufferGeometry, Float32BufferAttribute, Matrix4, Quaternion, Skeleton, Uint16BufferAttribute, Vector3 } from 'three';
import { asCut } from '../shared/cloth.mjs';
import { hang as hung } from '../shared/arm-clearance.mjs';
import { hairMotion } from '../shared/hair-motion.mjs';
import { createHairSurface } from '../shared/hair-surface.mjs';
import { clamp, createChainSolver, finite, ramp, toSegment } from './hair-chains.mjs';
import { pushOfAir } from './garment-air.mjs';
import { readGround } from './ground.mjs';
import { unposed } from '../shared/own-geometry.mjs';

// Hair has far more surface for its weight than cloth, but its strands shelter
// one another. A steady 5 m/s lifts a lock by some 45 degrees.
const HAIR_PUSH = .4;

export { createChainSolver } from './hair-chains.mjs';
export { createHairSurface } from '../shared/hair-surface.mjs';

// How each structure moves. `stiffness` scales the weight that keeps a lock
// taut along its styled line (1 swings like a free-hanging strand), `shape`
// springs it back to where it was styled (per second squared), `bend` holds
// its curve (0 to 1) and `damping` is the decay of a swing per second.
// `anchor` is how much of the static skin's hold on the back remains (0 to
// 1). Loose hair that lies on the shoulders stays there, a tail follows the
// head alone.
// Locks whose guides pass within `reach` metres of each other move as one
// curtain. Tails and braids stay separate bundles.
export const HAIR_STRUCTURES = Object.freeze({
  straight: Object.freeze({ stiffness: 1, shape: 0, bend: .15, damping: 3, anchor: .8, reach: .06 }),
  wavy: Object.freeze({ stiffness: 1.3, shape: 12, bend: .35, damping: 3.5, anchor: .8, reach: .06 }),
  curly: Object.freeze({ stiffness: 2, shape: 45, bend: .6, damping: 4.5, anchor: .8, reach: .06 }),
  coily: Object.freeze({ stiffness: 3.5, shape: 160, bend: .85, damping: 6, anchor: .8, reach: .06 }),
  tail: Object.freeze({ stiffness: 1.15, shape: 0, bend: .5, damping: 3, anchor: 0, reach: 0 }),
  braid: Object.freeze({ stiffness: 1.2, shape: 0, bend: .8, damping: 2.8, anchor: .4, reach: 0 }),
});

function bindOf(skeleton, bone) {
  const index = skeleton.bones.indexOf(bone);
  if (index < 0) throw RangeError('Missing joint ' + bone?.name);
  return skeleton.boneInverses[index].clone().invert();
}
const percentile = (values, share) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(share * values.length))] ?? 0;

// Capsules for the parts that move on their own: the head and the upper arms,
// measured on the figure's body and clothes in the bind pose as { name, bone,
// a, b, radius } in metres, each riding on one joint, and those of what the
// figure wears on its head from extractWornColliders. The surface of the torso
// comes from createHairSurface.
export function extractHairColliders(figure, meshes) {
  const { skeleton } = figure;
  const at = name => {
    if (!figure.bones[name]) throw RangeError('Missing joint ' + name);
    return new Vector3().setFromMatrixPosition(bindOf(skeleton, figure.bones[name]));
  };
  const level = figure.lod[1]?.some(mesh => mesh.isSkinnedMesh) ? figure.lod[1] : figure.lod[0];
  meshes ??= level.filter(mesh => mesh.isSkinnedMesh && mesh.skeleton === skeleton && !mesh.userData.hair && !mesh.material.userData?.follicles);
  const families = { head: /^head$/, neck: /^neck_01$/, arm_l: /^upperarm_(\w+_)?l$/, arm_r: /^upperarm_(\w+_)?r$/ };
  const points = Object.fromEntries(Object.keys(families).map(key => [key, []]));
  const masks = Object.entries(families).map(([key, pattern]) => [points[key], skeleton.bones.map(bone => pattern.test(bone.name))]);
  for (const mesh of meshes) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes, cut = asCut(mesh);
    for (let i = 0; i < skinIndex.count; i++) {
      // The fitted surface after identity morphs but before skinning, clothes as they were cut.
      const p = cut ? new Vector3().fromArray(cut, 3 * i) : unposed(mesh, i, new Vector3());
      p.applyMatrix4(mesh.bindMatrix);
      for (const [list, mask] of masks) {
        let share = 0;
        for (let k = 0; k < skinIndex.itemSize; k++) if (mask[skinIndex.getComponent(i, k)]) share += skinWeight.getComponent(i, k);
        if (share > .5) list.push(p);
      }
    }
  }
  const colliders = [];
  const add = (name, bone, a, b, radius) => {
    if (radius > 0) colliders.push({ name, bone, a: a.toArray(), b: b.toArray(), radius });
  };
  const around = (list, a, b, share) => percentile(list.map(p => toSegment(p.toArray(), a.toArray(), b.toArray())), share);

  // The skull is a capsule from brow to occiput under the crown. A sphere
  // stands in for the jaw below it.
  const joint = at('head'), head = points.head;
  if (head.length) {
    const top = Math.max(...head.map(p => p.y)), height = top - joint.y;
    const radius = Math.max(...head.filter(p => p.y > joint.y + .45 * height).map(p => Math.abs(p.x - joint.x)));
    const y = top - radius, band = head.filter(p => p.y > y - .35 * radius).map(p => p.z);
    const back = Math.min(...band) + radius, front = Math.max(Math.max(...band) - radius, back);
    add('skull', 'head', new Vector3(joint.x, y, back), new Vector3(joint.x, y, front), radius);
    const jaw = head.filter(p => p.y < y - .9 * radius);
    if (jaw.length) {
      const centre = jaw.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(jaw.length).setX(joint.x);
      add('jaw', 'head', centre, centre, around(jaw, centre, centre, .9));
    }
  }
  // Above the field the nape follows the neck and the skull in equal parts.
  if (points.neck.length) {
    const neck = at('neck_01'), top = neck.clone().lerp(joint, .8);
    add('neck', 'neck_01', top, joint, around(points.neck.filter(p => p.y > top.y), top, joint, .5));
  }
  for (const s of ['l', 'r']) {
    const shoulder = at('upperarm_' + s), elbow = at('lowerarm_' + s);
    add('upperarm_' + s, 'upperarm_' + s, shoulder, elbow, around(points['arm_' + s], shoulder, elbow, .5));
    // The body is bound with its arms out. Hair is styled with them down: a
    // little back and against the body, however broad that is.
    const down = out => new Vector3(out * Math.sign(shoulder.x), -1, -hung.back).setLength(shoulder.distanceTo(elbow)).add(shoulder).toArray();
    // Raised beside the head they leave the hair on it some room.
    if (colliders.at(-1)?.name === 'upperarm_' + s) Object.assign(colliders.at(-1), { hanging: [.1, .15].map(down), leaves: { skull: .04 } });
  }
  return [...colliders, ...extractWornColliders(figure)];
}

// What the figure wears on its head that hair can rest on or part around,
// matched by material name. Contact is swept along the guide links.
const WORN = [
  [/^Accessory_headphones_\w+_(band|pad|canopy|steel)$/, 'band'],
  [/^Accessory_cochlear_implant_(coil|magnet)$/, 'coil'],
  [/^Accessory_cochlear_implant_housing$/, 'processor'],
  [/^Accessory_hearing_aid\w*_housing$/, 'processor'],
];

// Bind-space points of a worn mesh, each with the joint that carries it.
function wornPoints(figure, mesh) {
  const { skeleton } = figure, names = new Map(Object.entries(figure.bones).map(([name, bone]) => [bone, name]));
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes, out = [];
  if (mesh.isSkinnedMesh) {
    if (mesh.skeleton !== skeleton) return out;
    for (let i = 0; i < position.count; i++) {
      const p = unposed(mesh, i, new Vector3()).applyMatrix4(mesh.bindMatrix);
      let best = 0, joint = skinIndex.getComponent(i, 0);
      for (let k = 0; k < skinIndex.itemSize; k++) {
        if (skinWeight.getComponent(i, k) > best) [best, joint] = [skinWeight.getComponent(i, k), skinIndex.getComponent(i, k)];
      }
      out.push([p, names.get(skeleton.bones[joint])]);
    }
    return out;
  }
  // A rigid part rides on the joint above its socket. Undo that joint's pose.
  let bone = mesh.parent;
  while (bone && !names.has(bone)) bone = bone.parent;
  if (!bone) return out;
  figure.root.updateMatrixWorld(true);
  const toBind = new Matrix4().multiplyMatrices(bindOf(skeleton, bone), new Matrix4().copy(bone.matrixWorld).invert()).multiply(mesh.matrixWorld);
  for (let i = 0; i < position.count; i++) out.push([new Vector3().fromBufferAttribute(position, i).applyMatrix4(toBind), names.get(bone)]);
  return out;
}
const dominant = list => {
  const votes = new Map();
  for (const [, bone] of list) votes.set(bone, (votes.get(bone) ?? 0) + 1);
  return [...votes].reduce((best, entry) => entry[1] > best[1] ? entry : best)[0];
};

// Centrelines of strips such as headbands: cells of `cell` metres,
// grouped into connected strips and walked from one end in steps of `span`.
function centrelines(list, cell, span) {
  const cells = new Map(), key = (x, y, z) => x + ',' + y + ',' + z;
  for (const entry of list) {
    const [p] = entry, id = key(...p.toArray().map(v => Math.floor(v / cell)));
    if (!cells.has(id)) cells.set(id, { id, at: p.toArray().map(v => Math.floor(v / cell)), members: [] });
    cells.get(id).members.push(entry);
  }
  const around = c => {
    const out = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const next = cells.get(key(c.at[0] + dx, c.at[1] + dy, c.at[2] + dz));
      if (next && next !== c) out.push(next);
    }
    return out;
  };
  const walk = start => {
    const depth = new Map([[start, 0]]), queue = [start];
    for (let q = 0; q < queue.length; q++) for (const next of around(queue[q])) {
      if (!depth.has(next)) { depth.set(next, depth.get(queue[q]) + 1); queue.push(next); }
    }
    return depth;
  };
  const seen = new Set(), lines = [];
  for (const first of [...cells.values()].sort((a, b) => a.id < b.id ? -1 : 1)) {
    if (seen.has(first)) continue;
    const reach = walk(first);
    for (const c of reach.keys()) seen.add(c);
    // Walk from the end furthest from any cell, level by level.
    const end = [...reach].reduce((best, entry) => entry[1] > best[1] ? entry : best)[0];
    const levels = [];
    for (const [c, d] of walk(end)) (levels[d] ??= []).push(...c.members);
    const per = Math.max(1, Math.round(span / cell)), line = [];
    for (let d = 0; d < levels.length; d += per) {
      const group = levels.slice(d, d + per).flat();
      if (!group.length) continue;
      line.push({ centre: group.reduce((sum, [p]) => sum.add(p), new Vector3()).divideScalar(group.length), members: group });
    }
    if (line.length) lines.push(line);
  }
  return lines;
}

// Colliders for the devices and headbands on the head, in bind space like the
// body: capsules along a headband or a housing and a ball for an implant coil.
// Each comes with `kind` and `thin: true`.
export function extractWornColliders(figure) {
  const groups = new Map();
  for (const mesh of new Set(figure.lod.flat())) {
    if (!mesh.isMesh || mesh.userData.hair) continue;
    const match = WORN.find(([pattern]) => pattern.test(mesh.material?.name ?? ''));
    if (!match) continue;
    // A worn part with a mesh per level of detail counts once, from the finer level.
    if (figure.lod[1]?.includes(mesh) && !figure.lod[0]?.includes(mesh)) continue;
    const label = mesh.material.name.replace(/^Accessory_/, ''), name = match[1] + ':' + label + ':' + mesh.name.split('_').at(-1);
    if (!groups.has(name)) groups.set(name, { kind: match[1], label, points: [] });
    groups.get(name).points.push(...wornPoints(figure, mesh));
  }
  const colliders = [], head = new Vector3().setFromMatrixPosition(bindOf(figure.skeleton, figure.bones.head));
  let count = 0;
  const add = (label, kind, bone, a, b, radius) => {
    if (radius > 0 && bone) colliders.push({ name: label + '_' + count++, bone, a: a.toArray(), b: b.toArray(), radius, kind, thin: true });
  };
  for (const { kind, label, points } of groups.values()) {
    if (kind === 'coil') {
      // A flat coil on the scalp. Sink a ball under its outer face.
      const centre = points.reduce((sum, [p]) => sum.add(p), new Vector3()).divideScalar(points.length);
      const out = centre.clone().sub(head).setY(0).normalize();
      const reach = percentile(points.map(([p]) => p.clone().sub(centre).projectOnPlane(out).length()), .9);
      const face = percentile(points.map(([p]) => p.clone().sub(centre).dot(out)), .95);
      const ball = centre.clone().addScaledVector(out, face - reach);
      add('coil', kind, dominant(points), ball, ball, reach);
      continue;
    }
    const housing = kind === 'processor';
    for (const line of centrelines(points, housing ? .008 : .025, housing ? .016 : .05)) {
      for (let j = 0; j + 1 < line.length || (line.length === 1 && j === 0); j++) {
        const a = line[j].centre, b = (line[j + 1] ?? line[j]).centre, members = [...line[j].members, ...(line[j + 1]?.members ?? [])];
        // As thick as the strip, not as wide.
        const spread = members.map(([p]) => toSegment(p.toArray(), a.toArray(), b.toArray()));
        // Check the link between particles too, since it is longer than
        // either a band or a housing is thick.
        add(kind + '_' + label, kind, dominant(members), a, b, clamp(percentile(spread, housing ? .6 : .5), .005, housing ? .012 : .016));
      }
    }
  }
  return colliders;
}

const sample = (guide, t) => {
  const x = clamp(t, 0, 1) * (guide.length - 1), i = Math.min(guide.length - 2, Math.floor(x)), f = x - i;
  return guide[i].map((value, k) => value + (guide[i + 1][k] - value) * f);
};
const gap = (a, b) => [0, .25, .5, .75, 1].reduce((sum, t) => sum + toSegment(sample(a, t), sample(b, t), sample(b, t)) ** 2, 0);

// Spread a limited number of chains over the recorded guides, furthest first.
function pickEven(guides, count) {
  const length = guide => guide.reduce((sum, p, i) => sum + (i ? toSegment(p, guide[i - 1], guide[i - 1]) : 0), 0);
  const picked = [guides.reduce((best, guide, i) => length(guide) > length(guides[best]) ? i : best, 0)];
  const near = guides.map(guide => gap(guide, guides[picked[0]]));
  while (picked.length < count) {
    const next = near.reduce((best, d, i) => d > near[best] ? i : best, 0);
    picked.push(next);
    guides.forEach((guide, i) => { near[i] = Math.min(near[i], gap(guide, guides[next])); });
  }
  return picked.sort((a, b) => a - b);
}

const idle = Object.freeze({ particles: 0, chains: 0, colliders: [], solver: null, surface: null, step() {}, reset() {}, settle() {}, dispose() {} });

// How far a vertex stays off the surface, from its clearance in the style: as
// close as it was cut, and less spread out than there, so that the layers of
// the hair press together but keep their order. Hair styled deep inside the
// body passes through it. Hair that was cut for a barer figure and starts
// inside its clothes comes out of them.
const spread = gap => .014 * (1 - Math.exp(-gap / .025)) + .06 * Math.min(gap, .1);
// Over the sharp folds of a hood or a scarf and the edge of a pack it needs a little more room.
const press = (gap, { dressed, hood, wraps }) => {
  const least = hood || wraps ? .0085 : .0065;
  if (!dressed) return gap < -.03 ? -1 : gap < .003 ? Math.max(gap, -.006) : .001 + spread(gap);
  return gap < -.06 ? -1 : gap < .006 ? least - .03 * (.006 - gap) : least + spread(gap - .006);
};

// A long flat triangle over a round shoulder dips below its corners: by the
// square of its edge over eight radii. Its corners stay that much higher.
function sagOf({ index, attributes: { position } }) {
  const edge = new Float32Array(position.count), a = new Vector3(), b = new Vector3();
  for (let k = 0; k < index.count; k++) {
    const i = index.getX(k), j = index.getX(k % 3 === 2 ? k - 2 : k + 1), d = a.fromBufferAttribute(position, i).distanceToSquared(b.fromBufferAttribute(position, j));
    edge[i] = Math.max(edge[i], d);
    edge[j] = Math.max(edge[j], d);
  }
  return edge.map(d => Math.min(.004, d / (8 * .04)));
}

// How firmly a hat holds the hair at a point of the bind pose, from 0 to 1. It
// lets go below its rim.
const holding = ({ centre, radii, cover }) => {
  if (!cover) return null;
  const d = new Vector3();
  return p => {
    d.copy(p).sub(centre).divide(radii).normalize();
    return ramp(d.y - cover.rim(Math.atan2(d.x, d.z)), -4 * cover.blend, -cover.blend);
  };
};

// How far a point lies above the skin of the head, both given from the centre of the round shape of
// `radii` that the hair is built on. A forehead stands up to two centimetres out of that shape, and
// hair that lies on it must not count as hair that stands off. The map runs outwards from the crown.
const recent = new WeakMap();
function skinUnder(figure, centre, radii) {
  const size = 40, skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  let map = recent.get(skin);
  const p = new Vector3(), out = d => Math.hypot(d.x / radii.x, d.y / radii.y, d.z / radii.z) || 1;
  const cell = d => {
    const r = Math.acos(clamp(d.y / (d.length() || 1), -1, 1)) / (2 * Math.PI) / (Math.hypot(d.x, d.z) || 1);
    return [(r * d.x + .5) * (size - 1), (r * d.z + .5) * (size - 1)];
  };
  if (!map) {
    const { count } = skin.geometry.attributes.position, found = new Float32Array(size * size);
    for (let i = 0; i < count; i++) {
      const far = out(unposed(skin, i, p).sub(centre));
      if (far > 1.6) continue;
      const [x, z] = cell(p).map(Math.round), k = x + size * z;
      found[k] = Math.max(found[k], far);
    }
    // A cell between the vertices takes the skin beside it.
    map = found.map((_, k) => {
      let most = 0;
      for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) most = Math.max(most, found[clamp(k % size + x, 0, size - 1) + size * clamp(Math.floor(k / size) + z, 0, size - 1)]);
      return Math.max(1, most);
    });
    recent.set(skin, map);
  }
  return d => {
    const [x, z] = cell(d), i = Math.min(size - 2, Math.floor(x)), j = Math.min(size - 2, Math.floor(z)), k = i + size * j, a = x - i, b = z - j, length = d.length();
    const reach = (1 - b) * ((1 - a) * map[k] + a * map[k + 1]) + b * ((1 - a) * map[k + size] + a * map[k + size + 1]);
    return length - length * reach / out(d);
  };
}

// Hair physics for an assembled figure. The hair on the head sways, and the
// free lengths hang from guide chains, on both levels of detail, until
// dispose() hands them back to the figure's skeleton. Call step(dt) after
// posing, once per frame. `weather` from createWeather blows through it.
export function createHairPhysics(figure, {
  gravity = figure.gravity, stiffness = 1, damping = 1, bend = 1, anchor, reach, structure, particles = 144,
  colliders = extractHairColliders(figure), surface: given, ground, substep, maxSubsteps, weather,
} = {}) {
  const field = resolveGravity(gravity);
  const all = [...new Set(figure.lod.flat())].filter(mesh => mesh.userData.groom);
  const hanging = all.filter(mesh => mesh.isSkinnedMesh && mesh.userData.hair?.guides?.length && mesh.geometry.userData.guide);
  if (structure && !Object.hasOwn(HAIR_STRUCTURES, structure)) throw RangeError('Unknown hair structure ' + structure);
  if (!(finite(particles) >= 8)) throw RangeError('Expected at least 8 particles');
  if (!all.length) return idle;
  if (all.some(mesh => mesh.geometry.attributes.hairMove)) throw new Error('This figure already has hair physics');
  const { skeleton } = figure, held = holding(all[0].userData.groom), surface = given ?? createHairSurface(figure), kind = structure ?? all[0].userData.groom.structure;
  const chains = hanging.length ? hang(figure, hanging, surface, HAIR_STRUCTURES[kind] ?? HAIR_STRUCTURES.straight,
    { gravity: field.vector, stiffness, damping, bend, anchor, reach, particles, colliders, ground, substep, maxSubsteps, held }) : null;
  const wind = weather && windOn(weather, all[0].userData.groom, chains?.solver);

  // Each vertex gets its room off the surface and its share of the sway, which
  // grows with the height over the scalp and gives way to the chains.
  const motion = hairMotion(surface, kind, chains ? 1 : 1.7), detach = [];
  const p = new Vector3(), r = new Vector3(), q = new Quaternion(), size = new Vector3(), place = new Matrix4();
  figure.root.updateMatrixWorld(true);
  const bindHead = bindOf(skeleton, figure.bones.head).multiply(new Matrix4().copy(figure.bones.head.matrixWorld).invert());
  for (const mesh of all) {
    const { centre, radii } = mesh.userData.groom, { geometry } = mesh, { position } = geometry.attributes, move = new Float32Array(3 * position.count), { hairCore } = geometry.attributes;
    if (mesh.isSkinnedMesh) place.copy(mesh.bindMatrix);
    else place.multiplyMatrices(bindHead, mesh.matrixWorld);
    const overSkin = skinUnder(figure, centre, radii), freedom = chains?.freedom.get(mesh), sag = surface.dressed && sagOf(geometry);
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(place);
      move[3 * i] = press(surface.clearance(p.x, p.y, p.z), surface);
      if (sag && move[3 * i] >= 0) move[3 * i] += sag[i];
      // The middle of a lock may lie as deep as it was cut, unless that was for
      // a barer figure.
      move[3 * i + 2] = .004;
      if (hairCore && !surface.dressed) {
        r.fromBufferAttribute(hairCore, i).applyMatrix4(place);
        move[3 * i + 2] = Math.min(.004, surface.clearance(r.x, r.y, r.z));
      }
      const hat = held?.(p) ?? 0;
      if (hat > .5) move[3 * i] = -1;
      p.sub(centre);
      const high = overSkin(p);
      move[3 * i + 1] = clamp((high - .004) / .05, 0, 1) ** 1.2 * (1 - (freedom?.[i] ?? 0)) * (1 - hat) * (1 + .22 * Math.sin(61 * p.x + 3) * Math.sin(47 * p.z + 71 * p.y));
    }
    geometry.setAttribute('hairMove', new Float32BufferAttribute(move, 3));
    detach.push(motion.attach(mesh), () => geometry.deleteAttribute('hairMove'));
  }
  const headBone = figure.bones.head, pivot = all[0].userData.groom.centre.clone().applyMatrix4(bindOf(skeleton, headBone).invert());

  let live = true;
  // `dt` above 0 lets time pass. At 0 the hair keeps up with a cut.
  const run = action => (value) => {
    if (!live) return;
    figure.root.updateWorldMatrix(true, false);
    for (const joint of joints) joint.updateWorldMatrix(false, false);
    surface.update();
    headBone.matrixWorld.decompose(p, q, size);
    const passing = action === 'step' ? value : 0;
    motion.sway(p.copy(pivot).applyMatrix4(headBone.matrixWorld), q, size.x, passing, wind?.(p, size.x, passing));
    chains?.run(action, value);
    surface.store();
  };
  // Only the joints that carry hair, colliders or the surface matter. Visit
  // each ancestor once, in parent-first order.
  const joints = new Set();
  function include(bone) {
    if (!bone || bone === figure.root || joints.has(bone)) return;
    include(bone.parent);
    joints.add(bone);
  }
  for (const bone of [headBone, ...surface.frames.map(f => f.bone), ...(chains?.bones ?? [])]) include(bone);
  const physics = {
    particles: chains?.solver.count ?? 0, chains: chains?.count ?? 0, colliders: chains ? colliders : [], solver: chains?.solver ?? null, surface,
    step(dt) {
      if (finite(dt) < 0) throw RangeError('Expected nonnegative seconds');
      advance(dt);
    },
    reset: run('reset'),
    settle(seconds = 1.5) {
      if (finite(seconds) < 0) throw RangeError('Expected nonnegative seconds');
      rest(seconds);
    },
    dispose() {
      if (!live) return;
      live = false;
      for (const undo of detach) undo();
      chains?.dispose();
      if (!given) surface.dispose();
    },
  };
  const advance = run('step'), rest = run('settle');
  // Lay the hair over what the figure wears before the first frame. Without
  // a bag or a scarf it already hangs as it was styled.
  if (!field.earth) rest();
  else if (surface.wraps) rest(.5);
  else physics.reset();
  return physics;
}

// The wind on hair. Behind the head, seen from where it blows, the air is
// slower and turns over itself. Returns the lean of the hair on the head.
function windOn(weather, { radii }, solver) {
  const breeze = new Vector3(), moving = new Vector3(), before = new Vector3(), push = new Vector3(), off = new Vector3(), lean = new Vector3(), way = new Vector3();
  const air = solver && new Float64Array(3 * solver.count), wide = 1.15 * (radii.x + radii.z) / 2;
  let known = false;
  return (centre, size, dt) => {
    if (dt > 0 && known) moving.lerp(off.subVectors(centre, before).divideScalar(dt).clampLength(0, 8), -Math.expm1(-5 * dt));
    if (!(dt > 0)) moving.setScalar(0);
    before.copy(centre);
    known = true;
    const { wetness: wet, time, blown } = weather;
    pushOfAir(weather.at(centre.x, centre.y, centre.z, breeze), moving, push, HAIR_PUSH);
    way.subVectors(breeze, moving).normalize();
    lean.copy(push).multiplyScalar(.0011 * size * (1 - .75 * wet)).clampLength(0, .024 * size);
    lean.y = Math.max(0, lean.y);
    if (solver) {
      solver.wet = wet;
      solver.air = air;
      const { offsets, positions } = solver, beat = 5 * time + .7 * blown;
      for (let c = 0; c < offsets.length; c++) for (let i = offsets[c], end = offsets[c + 1] ?? solver.count; i < end; i++) {
        const a = 3 * i;
        off.fromArray(positions, a);
        weather.at(off.x, off.y, off.z, breeze);
        off.sub(centre);
        const behind = off.dot(way), beside = Math.sqrt(Math.max(0, off.lengthSq() - behind * behind)) / (wide * size);
        const lee = ramp(behind / (wide * size), .2, 1) * (1 - ramp(beside, .5, 1.3));
        pushOfAir(breeze, moving, push, HAIR_PUSH).multiplyScalar(1 - .55 * lee);
        // Every lock flutters in its own time.
        const flutter = (.12 + .25 * lee) * push.length();
        air[a] = push.x + flutter * Math.sin(beat + 2.4 * c);
        air[a + 1] = push.y + .7 * flutter * Math.sin(1.3 * beat + 3.9 * c + 1);
        air[a + 2] = push.z + flutter * Math.sin(.8 * beat + 5.1 * c + 2);
      }
    }
    return lean;
  };
}

// The stretch of its lock that each vertex stands for. Rows lie closer where a
// card bends, which must not make those places count for more.
function stretches({ index, along }) {
  const out = new Float32Array(index.length).fill(1), rows = [];
  for (let i = 0; i < index.length;) {
    rows.length = 0;
    const lock = index[i];
    while (i < index.length && index[i] === lock && (!rows.length || along[i] > along[rows.at(-1)])) {
      rows.push(i);
      const t = along[i];
      while (i < index.length && index[i] === lock && along[i] === t) i++;
    }
    if (lock >= 0 && rows.length > 1) rows.forEach((from, k) => {
      const low = Math.max(0, k - 1), high = Math.min(rows.length - 1, k + 1);
      out.fill((along[rows[high]] - along[rows[low]]) / (high - low) / ((rows[k + 1] ?? i) - from), from, rows[k + 1] ?? i);
    });
  }
  return out;
}

// Which two chains carry each vertex, the share of the second, and the middles
// of the rows of a lock that they carry as a whole. A card, or a lock with a body of its own, goes as a whole with the chains that pass nearest
// along its length. It keeps its width that way where the hair parts, and the
// hair parts between the locks. A wide sheet blends from one side to the other.
// `apart` tells how much of a pair is left where the body comes between them.
function pairing({ userData: { guide: { index, along } }, attributes: { position } }, stretch, bindMatrix, owner, line, count, links, near, apart) {
  const p = new Vector3(), low = new Vector3(), high = new Vector3(), away = new Float64Array(count), middles = new Float32Array(3 * position.count);
  const pair = [0, 0, 0, null];
  let start = 0, end = 0, whole = false;
  function measure(from, to) {
    away.fill(0);
    let total = 0;
    for (let i = from; i < to; i++) {
      const x = clamp(along[i], 0, 1) * (links - 1), j = Math.min(links - 2, Math.floor(x)), f = x - j, w = stretch[i] * (.02 + clamp(along[i], 0, 1));
      p.fromBufferAttribute(position, i).applyMatrix4(bindMatrix);
      for (let k = 0; k < count; k++) {
        const a = 3 * (k * links + j);
        away[k] += w * Math.hypot(line[a] + f * (line[a + 3] - line[a]) - p.x, line[a + 1] + f * (line[a + 4] - line[a + 1]) - p.y,
          line[a + 2] + f * (line[a + 5] - line[a + 2]) - p.z);
      }
      total += w;
    }
    let c1 = owner[index[from]], c2 = c1, d1 = Infinity, d2 = Infinity, d3 = Infinity;
    for (let k = 0; k < count; k++) {
      const d = away[k] / total;
      if (d < d1) [c2, d3, d2, c1, d1] = [c1, d2, d1, k, d];
      else if (d < d2) [d3, c2, d2] = [d2, k, d];
      else if (d < d3) d3 = d;
    }
    // The second fades out before a third comes as close, so the shares change
    // smoothly from lock to lock.
    const edge = Math.min(d3, near);
    pair[0] = c1; pair[1] = c2;
    pair[2] = d2 < edge ? Math.min(1, 2 - 2 * d2 / edge) * .5 * (2 * d1 / (d1 + d2)) ** 2 : 0;
  }
  return i => {
    if (!near) return [owner[index[i]], owner[index[i]], 0, null];
    if (i >= end || i < start) {
      start = i;
      for (end = i + 1; end < position.count && index[end] === index[i] && along[end] >= along[end - 1];) end++;
      // How wide its widest row is.
      let width = 0;
      for (let k = start; k < end;) {
        low.setScalar(Infinity);
        high.setScalar(-Infinity);
        const row = along[k], from = k;
        for (; k < end && along[k] === row; k++) {
          low.min(p.fromBufferAttribute(position, k));
          high.max(p);
        }
        width = Math.max(width, low.distanceTo(high));
        for (let m = from; m < k; m++) p.addVectors(low, high).multiplyScalar(.5).toArray(middles, 3 * m);
      }
      whole = width < .05;
      pair[3] = whole ? middles : null;
      if (whole) {
        measure(start, end);
        pair[2] *= apart(pair[0], pair[1]);
      }
    }
    if (!whole) measure(i, i + 1);
    return pair;
  };
}

// The chains of the free lengths and the skeleton that carries their cards.
function hang(figure, meshes, surface, profile, { gravity, stiffness, damping, bend, anchor, reach, particles, colliders, ground, substep, maxSubsteps, held: hat }) {
  // Both levels of detail move on the chains of the finer one.
  const sets = [...new Set(meshes.map(mesh => mesh.userData.hair.guides))], [primary] = sets;
  const count = Math.min(primary.length, Math.floor(particles / 6));
  const links = clamp(Math.floor(particles / count), 4, primary[0].length);
  const picked = pickEven(primary, count);
  const rests = picked.map(g => Array.from({ length: links }, (_, j) => sample(primary[g], j / (links - 1))));
  const line = Float64Array.from(rests.flat(2)), near = Math.max(0, finite(reach ?? profile.reach));
  const owners = new Map(sets.map(set => [set, set.map((guide, g) => {
    if (set === primary && picked.includes(g)) return picked.indexOf(g);
    return picked.reduce((best, p, c) => gap(guide, primary[p]) < gap(guide, primary[picked[best]]) ? c : best, 0);
  })]));

  // Hair lying on the scalp stays put. It frees up where the styled shape
  // leaves the head, or some way down from its root: hair that falls past the
  // ears lifts off them in a turn. Worn things are not the scalp.
  const scalp = colliders.filter(collider => collider.bone === 'head' && collider.name !== 'jaw' && !collider.kind);
  const at = new Vector3(), mobility = rests.map(points => {
    let freedom = 0, run = 0;
    return points.map((point, j) => {
      if (!j || hat?.(at.fromArray(point)) > .5) return 0;
      run += toSegment(point, points[j - 1], points[j - 1]);
      const clearance = Math.min(...scalp.map(({ a, b, radius }) => toSegment(point, a, b) - radius));
      return freedom = Math.max(freedom, scalp.length ? ramp(clearance, .012, .04) : 1, .8 * ramp(run, .1, .2));
    });
  });

  // Rebind every vertex that follows a guide to the two nearest chain bones.
  // Note which joints the styled skin blends there, and how thick the lock is.
  const { skeleton } = figure, headIndex = skeleton.bones.indexOf(figure.bones.head), frames = new Map();
  const frame = index => {
    if (!frames.has(index)) {
      frames.set(index, { slot: count * links + frames.size, bone: skeleton.bones[index], inverse: skeleton.boneInverses[index].clone(),
        skin: new Matrix4(), turn: new Quaternion() });
    }
    return frames.get(index);
  };
  // Two chains on either side of a shoulder: a lock between them would run
  // through it.
  const between = new Map();
  function apart(c1, c2) {
    const key = Math.min(c1, c2) * count + Math.max(c1, c2);
    if (!between.has(key)) {
      // The scalp curves away between any two roots.
      const deepest = Math.max(...rests[c1].map((point, j) => mobility[c1][j] < .5 ? -1 : -surface.clearance(...point.map((v, k) => .5 * (v + rests[c2][j][k])))));
      between.set(key, 1 - ramp(deepest, -.004, .008));
    }
    return between.get(key);
  }
  const tally = rests.map(() => Array.from({ length: links }, () => ({ shares: new Map(), spread: 0, n: 0 })));
  const p = new Vector3(), bound = [], freedom = new Map();
  for (const mesh of meshes) {
    const source = mesh.geometry, { index, along } = source.userData.guide, owner = owners.get(mesh.userData.hair.guides);
    const { position, skinIndex, skinWeight } = source.attributes, loose = new Float32Array(position.count);
    const ids = new Uint16Array(4 * position.count), weights = new Float32Array(4 * position.count), core = new Float32Array(position.array);
    freedom.set(mesh, loose);
    const stretch = stretches(source.userData.guide), share = pairing(source, stretch, mesh.bindMatrix, owner, line, count, links, near, apart);
    for (let i = 0; i < position.count; i++) {
      const g = index[i];
      if (g < 0) {
        for (let k = 0; k < 4; k++) {
          const w = skinWeight.getComponent(i, k);
          if (!w) continue;
          ids[4 * i + k] = frame(skinIndex.getComponent(i, k)).slot;
          weights[4 * i + k] = w;
        }
        continue;
      }
      const c = owner[g], x = clamp(along[i], 0, 1) * (links - 1), j = Math.min(links - 2, Math.floor(x)), f = x - j;
      const [c1, c2, shared, middles] = share(i);
      p.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
      const fast = hat?.(p) ?? 0, part = fast ? 0 : shared;
      ids.set([c1 * links + j, c1 * links + j + 1, c2 * links + j, c2 * links + j + 1], 4 * i);
      weights.set([(1 - part) * (1 - f), (1 - part) * f, part * (1 - f), part * f], 4 * i);
      if (fast) {
        ids[4 * i + 2] = frame(headIndex).slot;
        weights.set([(1 - fast) * (1 - f), (1 - fast) * f, fast], 4 * i);
      }
      if (middles) for (let k = 3 * i; k < 3 * i + 3; k++) core[k] = middles[k];
      loose[i] = (1 - part) * ((1 - f) * mobility[c1][j] + f * mobility[c1][j + 1]) + part * ((1 - f) * mobility[c2][j] + f * mobility[c2][j + 1]);
      // Fine temple wisps ride the lock but contribute negligible mass.
      // Their higher sampling density must not change its radius or drag.
      if (mesh.userData.temples?.some(([start, end]) => i >= start && i < end)) continue;
      const entry = tally[c][Math.round(x)];
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(i, k), id = skinIndex.getComponent(i, k);
        if (w) entry.shares.set(id, (entry.shares.get(id) ?? 0) + w * stretch[i]);
      }
      if (primary[picked[c]] !== mesh.userData.hair.guides[g]) continue;
      entry.spread += toSegment(p.toArray(), rests[c][j], rests[c][j + 1]) ** 2 * stretch[i];
      entry.n += stretch[i];
    }
    const geometry = new BufferGeometry();
    geometry.name = source.name;
    geometry.userData = source.userData;
    geometry.index = source.index;
    geometry.groups = source.groups.map(group => ({ ...group }));
    geometry.drawRange = { ...source.drawRange };
    geometry.attributes = { ...source.attributes, skinIndex: new Uint16BufferAttribute(ids, 4), skinWeight: new Float32BufferAttribute(weights, 4),
      hairCore: new Float32BufferAttribute(core, 3) };
    geometry.morphAttributes = source.morphAttributes;
    geometry.morphTargetsRelative = source.morphTargetsRelative;
    bound.push({ mesh, source, geometry });
  }

  const head = headIndex, held = clamp(finite(anchor ?? profile.anchor), 0, 1);
  const blends = [], chains = rests.map((points, c) => {
    const filled = j => tally[c].reduce((best, entry, k) =>
      entry.shares.size && (best < 0 || Math.abs(k - j) < Math.abs(best - j)) ? k : best, -1);
    points.forEach((point, j) => {
      const source = tally[c][filled(j)]?.shares ?? new Map([[head, 1]]);
      const total = [...source.values()].reduce((sum, w) => sum + w, 0);
      // The head takes over what the other joints let go of.
      const shares = new Map([[head, 1 - held], ...[...source].map(([index, w]) => [index, held * w / total])]);
      shares.set(head, 1 - held + held * (source.get(head) ?? 0) / total);
      blends.push([...shares].filter(([, w]) => w > 0).map(([index, w]) => [frame(index), w]));
    });
    const radius = tally[c].map(({ spread: sum, n }) => n ? Math.min(.04, Math.sqrt(sum / n)) : 0);
    const room = points.map(point => {
      const clear = surface.clearance(...point);
      // Hair that was cut inside the clothes comes out over them.
      return surface.dressed ? clamp(clear - 5e-4, .0035, .008) : clear < -.03 ? -1 : Math.min(.008, clear - 5e-4);
    });
    return { points, mobility: mobility[c], radius, room, stiffness: profile.stiffness * finite(stiffness), shape: profile.shape * stiffness,
      bend: profile.bend * finite(bend), damping: profile.damping * finite(damping) };
  });
  const carriers = colliders.map(({ bone, a, b = a }) => {
    if (!figure.bones[bone]) throw RangeError('Unknown collider joint ' + bone);
    return { bone: figure.bones[bone], inverse: skeleton.boneInverses[skeleton.bones.indexOf(figure.bones[bone])], a: new Vector3(...a), b: new Vector3(...b) };
  });
  const solver = createChainSolver(chains, { surface, ground, colliders, gravity, ...(substep && { substep }), ...(maxSubsteps && { maxSubsteps }) });

  const bones = rests.flat().map(() => new Bone());
  const inverses = rests.flat().map(([x, y, z]) => new Matrix4().makeTranslation(-x, -y, -z));
  const hairSkeleton = new Skeleton([...bones, ...[...frames.values()].map(f => f.bone)], [...inverses, ...[...frames.values()].map(f => f.inverse)]);
  // Binding resets the inverse that a skinned mesh keeps of its own place.
  const bind = (mesh, geometry, bones) => {
    mesh.geometry = geometry;
    mesh.bind(bones, mesh.bindMatrix);
    mesh.updateMatrixWorld(true);
  };
  for (const { mesh, geometry } of bound) bind(mesh, geometry, hairSkeleton);

  // A lock that comes to lie on a bed or a floor spreads out flat on it, or the
  // hair beside its chain would stand up.
  const bed = readGround(ground), squash = new Matrix4();
  function flatten(place) {
    const { height, normal } = bed.at(p.x, p.z), flat = .9 * (1 - ramp(p.y - height, .02 * size.x, .06 * size.x));
    if (!flat) return;
    const [x, y, z] = normal;
    squash.set(1 - flat * x * x, -flat * x * y, -flat * x * z, 0, -flat * x * y, 1 - flat * y * y, -flat * y * z, 0, -flat * x * z, -flat * y * z, 1 - flat * z * z, 0, 0, 0, 0, 1);
    place.setPosition(0, 0, 0).premultiply(squash).setPosition(p);
  }
  const turn = new Quaternion(), size = new Vector3(), matrix = new Matrix4(), flat = rests.flat();
  function pose() {
    let first;
    for (const f of frames.values()) {
      f.skin.multiplyMatrices(f.bone.matrixWorld, f.inverse).decompose(p, f.turn, size);
      // Keep every joint on one side of the quaternion sphere before blending.
      if (first && first.dot(f.turn) < 0) f.turn.set(-f.turn.x, -f.turn.y, -f.turn.z, -f.turn.w);
      first ??= f.turn;
    }
    solver.scale = size.x;
    flat.forEach((point, i) => {
      let x = 0, y = 0, z = 0;
      turn.set(0, 0, 0, 0);
      for (const [f, w] of blends[i]) {
        p.fromArray(point).applyMatrix4(f.skin);
        x += w * p.x; y += w * p.y; z += w * p.z;
        turn.set(turn.x + w * f.turn.x, turn.y + w * f.turn.y, turn.z + w * f.turn.z, turn.w + w * f.turn.w);
      }
      solver.targets[3 * i] = x; solver.targets[3 * i + 1] = y; solver.targets[3 * i + 2] = z;
      turn.normalize().toArray(solver.turns, 4 * i);
    });
    carriers.forEach(({ bone, inverse, a, b }, k) => {
      matrix.multiplyMatrices(bone.matrixWorld, inverse);
      p.copy(a).applyMatrix4(matrix).toArray(solver.capsules, 6 * k);
      p.copy(b).applyMatrix4(matrix).toArray(solver.capsules, 6 * k + 3);
    });
  }
  return {
    solver, count, freedom, bones: [...frames.values(), ...carriers].map(f => f.bone),
    run(action, value) {
      pose();
      if (solver[action](value) === false) return;
      size.setScalar(solver.scale);
      bones.forEach((bone, i) => {
        bone.matrixWorld.compose(p.fromArray(solver.positions, 3 * i), turn.fromArray(solver.rotations, 4 * i), size);
        if (bed && solver.free[i]) flatten(bone.matrixWorld);
      });
    },
    dispose() {
      for (const { mesh, source, geometry } of bound) {
        if (mesh.geometry === geometry) bind(mesh, source, skeleton);
        // The shared buffers belong to the style.
        geometry.index = null;
        const { skinIndex, skinWeight, hairCore } = geometry.attributes;
        geometry.attributes = { skinIndex, skinWeight, hairCore };
        geometry.morphAttributes = {};
        geometry.dispose();
      }
      hairSkeleton.dispose();
    },
  };
}
