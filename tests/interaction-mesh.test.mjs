import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { planArmMotion } from '../src/solvers/arm-motion.mjs';
import { buildInteractionMesh, deformInteractionMesh } from '../src/solvers/interaction-mesh.mjs';
import { loadHuman } from '../src/node/index.mjs';
import { createSurfaceReader, found, nearest } from '../src/shared/worn-surface.mjs';
import { bodyCapsules } from '../src/solvers/body-capsules.mjs';
import { evaluateClosePose, planClosePose } from '../src/solvers/close-pose.mjs';
import { posing, smooth, touching } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = bone => bone.getWorldPosition(new Vector3()), apart = (a, b) => Math.hypot(...a.map((x, k) => x - b[k]));
const largest = list => Math.max(...list);

// Two simple people face to face, arms round each other.
const person = [[0, .9, 0], [0, 1.1, 0], [0, 1.4, 0], [0, 1.6, 0], [.18, 1.4, 0], [-.18, 1.4, 0], [.2, 1.2, .2], [-.2, 1.2, .2], [.1, 1.2, .45], [-.1, 1.2, .45], [.1, .85, 0], [-.1, .85, 0], [.1, .45, .03], [-.1, .45, .03], [.1, .05, 0], [-.1, .05, 0]];
const links = [[0, 1], [1, 2], [2, 3], [2, 4], [2, 5], [4, 5], [4, 6], [6, 8], [5, 7], [7, 9], [0, 10], [0, 11], [10, 11], [10, 12], [12, 14], [11, 13], [13, 15]];
const pair = [...person.map(([x, y, z]) => [x, y, z - .2]), ...person.map(([x, y, z]) => [-x, y, .2 - z])];
const bones = sizes => sizes.flatMap((size, i) => links.map(([a, b]) => ({ a: a + 16 * i, b: b + 16 * i, length: size * apart(person[a], person[b]) })));
const feet = [14, 15, 30, 31].map(point => ({ point, target: pair[point], weight: 200 }));

test('the tetrahedra fill the hull of the joints and tie the two bodies together', () => {
  const mesh = buildInteractionMesh(pair), volume = ids => { const [a, b, c, d] = ids.map(i => new Vector3(...mesh.points[i])); return Math.abs(b.sub(a).cross(c.sub(a)).dot(d.sub(a))) / 6; };
  const cube = buildInteractionMesh([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1], [1, 1, 1], [.5, .4, .6]]);
  const whole = cube.tetrahedra.reduce((sum, ids) => { const [a, b, c, d] = ids.map(i => new Vector3(...cube.points[i])); return sum + Math.abs(b.sub(a).cross(c.sub(a)).dot(d.sub(a))) / 6; }, 0);
  assert.ok(Math.abs(whole - 1) < .002, 'a cube is filled once, not ' + whole);
  assert.ok(mesh.tetrahedra.reduce((sum, ids) => sum + volume(ids), 0) > .1);
  assert.ok(mesh.edges.some(([i, j]) => i < 16 && j >= 16), 'no edge joins the two');
  assert.ok(mesh.around.every(list => list.length >= 3));
});

test('people of the size of the source keep its pose', () => {
  const mesh = buildInteractionMesh(pair), { points } = deformInteractionMesh(mesh, { lengths: bones([1, 1]) });
  assert.ok(largest(points.map((p, i) => apart(p, pair[i]))) < 1e-6);
});

test('other sizes keep their bones and their distance, and hands stay by the partner', () => {
  const mesh = buildInteractionMesh(pair);
  for (const sizes of [[.92, 1.08], [1.1, .88], [1, 1.12]]) {
    const { points, error } = deformInteractionMesh(mesh, { lengths: bones(sizes), pins: feet, apart: [{ a: [0, 2], b: [16, 18], distance: .4 }] });
    assert.ok(error.length < .003, `a bone is ${error.length} m off for ${sizes}`);
    assert.ok(error.apart < .003, `trunks are ${error.apart} m too near for ${sizes}`);
    for (const { point, target } of feet) assert.ok(apart(points[point], target) < .01, 'a foot slides');
    // The wrist of one lies 5 cm behind the trunk of the other in the source.
    for (const [wrist, low, high] of [[8, 17, 18], [24, 1, 2]]) {
      const near = Math.hypot(points[wrist][0] - points[low][0], points[wrist][2] - (points[low][2] + points[high][2]) / 2);
      assert.ok(near < .2, `the hand is ${near} m from the back for ${sizes}`);
    }
  }
});

test('a small change of the input is a small change of the pose', () => {
  const mesh = buildInteractionMesh(pair), solve = size => deformInteractionMesh(mesh, { lengths: bones([1, size]), pins: feet }).points;
  let last = solve(1);
  for (let size = 1.002; size < 1.1; size += .002) {
    const now = solve(size);
    assert.ok(largest(now.map((p, i) => apart(p, last[i]))) < .02, 'a jump at ' + size);
    last = now;
  }
});

test('wrong input to the mesh is named', () => {
  const mesh = buildInteractionMesh(pair);
  assert.throws(() => buildInteractionMesh([[0, 0, 0]]), TypeError);
  assert.throws(() => buildInteractionMesh(pair.map(() => [1, 1, 1])), RangeError);
  assert.throws(() => deformInteractionMesh(mesh, { bones: [] }), /Unknown option bones/);
  assert.throws(() => deformInteractionMesh(mesh, { lengths: [{ a: 0, b: 99, length: 1 }] }), RangeError);
  assert.throws(() => deformInteractionMesh(mesh, { pins: [{ point: 0, target: [0, NaN, 0] }] }), TypeError);
});

// A racket swing: from behind the head overhead to the front in half a second.
test('an elbow goes where a fast swing asks for it, without jumps', () => {
  const human = assembleHuman(syntheticHuman()), { skeleton, bones: b } = human;
  const swing = t => {
    const u = Math.min(1, Math.max(0, (t - .2) / .5)), s = u * u * u * (10 + u * (6 * u - 15)), angle = -.5 + 2.1 * s;
    return { angle, position: shoulder => shoulder.clone().add(new Vector3(-.12 + .1 * s, .42 * Math.cos(angle), .42 * Math.sin(angle))) };
  };
  human.setPose({});
  const shoulder = at(b.upperarm_r), paths = {};
  const cases = {
    out: position => ({ position, elbowPole: position.clone().add(shoulder).multiplyScalar(.5).add(new Vector3(-.5, 0, .1)) }),
    in: position => ({ position, elbowPole: position.clone().add(shoulder).multiplyScalar(.5).add(new Vector3(.1, 0, .5)) }),
    plain: position => ({ position }), up: position => ({ position, swivelBias: .5 }), down: position => ({ position, swivelBias: -.5 }),
  };
  for (const [name, target] of Object.entries(cases)) {
    human.setPose({});
    const motion = planArmMotion(skeleton, t => ({ right: target(swing(t).position(shoulder)) }), { to: .9, pose: () => human.setPose({}) });
    paths[name] = Array.from({ length: 109 }, (_, i) => { human.setPose({}); motion.solve(i / 120); human.root.updateMatrixWorld(true); return at(b.lowerarm_r); });
    human.setPose({});
    const steps = paths[name].slice(1).map((p, i) => p.distanceTo(paths[name][i])), turns = paths[name].slice(2).map((p, i) => p.clone().add(paths[name][i]).addScaledVector(paths[name][i + 1], -2).length());
    // At 120 pictures a second: under 3.6 m/s, and no kink in the path.
    assert.ok(largest(steps) < .03, name + ': the elbow leaps by ' + largest(steps));
    assert.ok(largest(turns) < .004, name + ': the path of the elbow has a kink of ' + largest(turns));
  }
  // The middle of the swing, in metres to the right of the figure and up.
  const mean = (name, k) => paths[name].slice(24, 84).reduce((sum, p) => sum + p.getComponent(k), 0) / 60;
  assert.ok(mean('out', 0) < mean('plain', 0) - .03 && mean('plain', 0) < mean('in', 0) - .1, 'the pole has no say in the side of the elbow');
  assert.ok(Math.abs(mean('up', 0) - mean('down', 0)) > .05, 'the bias has no say in the side of the elbow');
  human.dispose();
});

// --- Real people -------------------------------------------------------------

const folder = process.env.HUMAN_BASES, skip = !folder && 'set HUMAN_BASES to the folder with the GLB files';
const look = {
  middle: { wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] },
  small: { heightScale: .93, wardrobe: ['cable_sweater', 'chinos', 'court_sneaker'] },
  tall: { heightScale: 1.07, morphs: { weight: -.25 }, wardrobe: ['henley', 'chinos', 'court_sneaker'] },
  broad: { build: 'soft', wardrobe: ['henley', 'chinos', 'court_sneaker'] },
  old: { age: 71, wardrobe: ['oxford_shirt', 'chinos', 'penny_loafer'] },
};
async function couple([sexA, lookA], [sexB, lookB], body) {
  const pair = [];
  for (const [sex, name] of [[sexA, lookA], [sexB, lookB]]) pair.push(assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), look[name]));
  try { await body(...pair); } finally { pair.forEach(human => human.dispose()); }
}
const trunkOnly = human => new Set(human.skeleton.bones.map(b => b.name).filter(name => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky|neck|head|jaw|eye|tongue)/.test(name)));
const partsOf = (human, reader, radius = .5) => reader.around('spine_03', new Vector3(), radius, trunkOnly(human)).filter(part => part.kind !== 'hair');
// The least signed distance of points in the world from a figure, in metres.
function least(parts, into, points, limit) {
  let gap = limit;
  for (const p of points) { const q = p.clone().applyMatrix4(into); for (const part of parts) if (nearest(part, q.x, q.y, q.z, limit) && found.gap < gap) gap = found.gap; }
  return gap;
}
// The same with only the sheet nearest to each point: under a collar the skin ends in a rim that faces up, and says nothing about a hand on the cloth.
function deepest(parts, into, points, limit) {
  let gap = limit;
  for (const p of points) {
    const q = p.clone().applyMatrix4(into);
    let near = limit;
    for (const part of parts) if (nearest(part, q.x, q.y, q.z, limit) && Math.abs(found.gap) < Math.abs(near)) near = found.gap;
    gap = Math.min(gap, near);
  }
  return gap;
}
function skinOf(human, reader, test) {
  const points = [], identity = new Matrix4();
  for (const mesh of human.lod[0]) if (mesh.isSkinnedMesh && mesh.material.name === 'Human_skin') {
    const all = reader.points(mesh, identity), every = 4, { skinIndex, skinWeight } = mesh.geometry.attributes, names = human.skeleton.bones.map(b => test.test(b.name));
    for (let i = 0; i < skinIndex.count; i += every) if (skinWeight.getX(i) > .5 && names[skinIndex.getX(i)]) points.push(new Vector3().fromArray(all, 3 * i));
  }
  return points;
}
const cast = [[['male', 'middle'], ['female', 'middle']], [['female', 'small'], ['male', 'tall']], [['female', 'broad'], ['male', 'old']]];

for (const [one, two] of cast) test(`a hug of ${one[1]} and ${two[1]} touches with hands and chests and goes into nobody`, { skip }, () => couple(one, two, (a, b) => {
  const plan = planClosePose(a, b, { kind: 'embrace', at: { x: 1, z: -2, yaw: 70 } }), readers = [a, b].map(createSurfaceReader);
  for (const u of [.47, .52, .66]) {
    evaluateClosePose(plan, u * plan.duration);
    [a, b].forEach((me, i) => {
      const you = i ? a : b, reader = readers[1 - i], parts = partsOf(you, reader), into = reader.space('spine_03');
      for (const s of ['l', 'r']) {
        const gap = deepest(parts, into, skinOf(me, readers[i], new RegExp(`^(hand|middle_0.|index_0.)_${s}$`)), .035);
        const pats = plan.script[i ? 'b' : 'a'].arms[s === 'l' ? 'left' : 'right'].pat;
        assert.ok(gap > -.012, `a hand is ${gap} m deep in the back at ${u}`);
        assert.ok(gap < (pats ? .03 : .006), `a hand hovers ${gap} m off the back at ${u}`);
      }
    });
    // Bones of the arms keep their own thickness, less 15 mm of give, off the partner's clothes.
    [a, b].forEach((me, i) => {
      const you = i ? a : b, reader = readers[1 - i], parts = partsOf(you, reader), into = reader.space('spine_03');
      for (const { part, a: from, b: to, radius, side } of bodyCapsules(me).filter(c => c.part === 'upper_arm' || c.part === 'forearm')) {
        const start = new Vector3(...from), end = new Vector3(...to), points = [.3, .5, .7, .9].map(f => start.clone().lerp(end, f)), gap = deepest(parts, into, points, .1);
        assert.ok(gap > radius - .015, `the ${part} (${side ?? ''}) of ${'ab'[i]} is ${radius - gap} m deep in the partner at ${u}`);
      }
    });
    const parts = partsOf(a, readers[0]), into = readers[0].space('spine_03'), chest = [];
    for (const part of partsOf(b, readers[1])) { const back = readers[1].space('spine_03').invert(); for (const i of part.vertices.filter((_, k) => !(k % 6))) chest.push(new Vector3().fromArray(part.points, 3 * i).applyMatrix4(back)); }
    const gap = least(parts, into, chest, .03);
    assert.ok(gap > -.025 && gap < .015, `the trunks are ${gap} m apart at ${u}`);
    const heads = [a, b].map(human => bodyCapsules(human).find(c => c.part === 'head')), [p, q] = heads.map(c => new Vector3(...c.a).add(new Vector3(...c.b)).multiplyScalar(.5));
    assert.ok(p.distanceTo(q) > .15, 'the heads share a place');
  }
}));

test('close poses move smoothly, in any order, over feet that stay', { skip }, () => couple(...cast[1], (a, b) => {
  for (const kind of ['embrace', 'dance_hold', 'assisted_rise']) {
    const plan = planClosePose(a, b, { kind }), read = human => posing(human)(t => evaluateClosePose(plan, t));
    for (const human of [a, b]) smooth(kind, read(human), { ...touching, to: plan.duration, step: 1 / 8, jump: 1e-3, memory: 1e-5 });
    // The left foot of `a` has only one step in a hug, and does not slide while it bears weight.
    if (kind !== 'embrace') continue;
    const foot = [.45, .5, .55, .6, .65].map(u => { evaluateClosePose(plan, u * plan.duration); return at(a.bones.foot_l); });
    assert.ok(largest(foot.map(p => p.distanceTo(foot[0]))) < .004, 'a foot slides');
  }
}));

test('close poses name what they do not know', { skip }, () => couple(...cast[0], (a, b) => {
  assert.throws(() => planClosePose(a, b, { kind: 'wrestle' }), /Expected embrace, dance_hold, assisted_rise/);
  assert.throws(() => planClosePose(a, b, { speed: 2 }), /Unknown option speed/);
  assert.throws(() => planClosePose(a, b, { at: { y: 1 } }), /Unknown option y/);
  assert.throws(() => planClosePose(a, b, { duration: .5 }), RangeError);
  assert.throws(() => planClosePose(a, a), TypeError);
  assert.throws(() => evaluateClosePose({}, 0), TypeError);
}));
