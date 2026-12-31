import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Quaternion, Triangle, Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { planArmMotion } from '../src/solvers/arm-motion.mjs';
import { buildInteractionMesh, deformInteractionMesh } from '../src/solvers/interaction-mesh.mjs';
import { loadHuman } from '../src/node/index.mjs';
import { createSurfaceReader, found, inside, nearest, surfaceOf } from '../src/shared/worn-surface.mjs';
import { encloses, handSkin, poseSkin } from '../src/shared/hand-contact.mjs';
import { FINGERS, handModel } from '../src/shared/hand-model.mjs';
import { bodyCapsules } from '../src/solvers/body-capsules.mjs';
import { evaluateClosePose, planClosePose, prepareClosePose } from '../src/solvers/close-pose.mjs';
import { posing, smooth, touching } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { callsOf } from './support/work.mjs';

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

// Catches a search that walks the empty room round a figure again, cell by cell.
// A hand some centimetres off its partner then looks into thousands of cells for
// each of its points, and an assisted rise takes five minutes to plan instead
// of one. Counted, so that no machine changes it.
test('the nearest face is found without a walk through empty room', () => {
  const points = [], faces = [];
  for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) points.push(.01 * i, .01 * j, 0);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) faces.push(5 * j + i, 5 * j + i + 1, 5 * j + i + 6, 5 * j + i, 5 * j + i + 6, 5 * j + i + 5);
  const sheet = surfaceOf(Float64Array.from(points), faces);
  assert.ok(nearest(sheet, .02, .02, .004, .06) && Math.abs(found.gap - .004) < 1e-9, 'a point close over the sheet');
  // From 30 cm above it and from 5 cm. Then from far beside it, where a sheet has no inside
  // and no outside, and from where nothing is in reach.
  const asked = [[.02, .02, .3, .5, .3], [.02, .02, .05, .06, .05], [.3, .02, .05, .5], [.5, .5, .5, .06]];
  const work = callsOf(Math, ['max'], () => callsOf(Map.prototype, ['get'], () => {
    for (const [x, y, z, reach, gap] of asked) {
      const met = nearest(sheet, x, y, z, reach);
      assert.equal(met, gap !== undefined, `from ${x} ${y} ${z}`);
      if (met) assert.ok(Math.abs(found.gap - gap) < 1e-4, `from ${x} ${y} ${z}: ${found.gap}`);
    }
  }));
  // A walk through every cell in reach takes hundreds of thousands.
  assert.ok(work < 3000, work + ' steps for four questions');
});

// Catches a wrong answer to "does only this face use this edge", which is counted when a
// search asks. Along a seam of the texture the vertices are there twice, a fraction of a
// micrometre apart at most, and here the two halves of a ridge fall into different cells of
// the search: called open, the ridge would be a rim, and a hand over it would meet nothing.
test('a seam is no rim, and a rim is one', () => {
  // A roof of two faces, 60 degrees steep. Its ridge runs along y at x = 2 cm, which is where two cells meet.
  const tiny = 4e-7, drop = .02 * Math.sqrt(3);
  const points = [.02 - tiny, 0, 0, .02 - tiny, .04, 0, 0, .02, -drop, .02 + tiny, 0, 0, .02 + tiny, .04, 0, .04, .02, -drop];
  const roof = surfaceOf(Float64Array.from(points), [0, 1, 2, 3, 5, 4]);
  // A centimetre over the ridge: nearer to the left half by less than a micrometre, and far off its plane.
  const over = () => nearest(roof, .02 - tiny, .02, .01, .05), gap = () => `${found.gap} from face ${found.face}`;
  assert.ok(over(), 'the ridge is taken for a rim');
  assert.ok(Math.abs(found.gap - .01) < 1e-9 && found.face === 0, 'over the ridge: ' + gap());
  // Beside the slanting edge of the left half, in the plane of that half: a sheet has no inside and no outside there.
  const beside = () => nearest(roof, .008, .004, -.6 * drop, .05);
  assert.equal(beside(), false, 'the edge of the roof is not taken for a rim: ' + gap());
  assert.equal(found.face, 0);
  // Asked again, the answers are the ones that were kept.
  assert.ok(over() && !beside(), 'the second time');
});

// Catches a shortcut that calls a point outside a finger when it is in it. The
// test of a point in a sheet of skin first looks for a plane that parts the two,
// and only without one adds up how much of the sky the sheet takes. A finger is
// bent, and open where it joins the hand, with a rim that is not flat: there a
// plane is easily found for a point that is just inside.
test('a point that a plane parts from a bent finger is outside it', () => {
  const rings = 28, round = 14, bend = 150 * Math.PI / 180, long = .03, thick = .008, posed = [], faces = [];
  for (let k = 0; k <= rings; k++) for (let n = 0; n < round; n++) {
    // The first ring waves like the web between two fingers.
    const turn = 2 * Math.PI * n / round, along = bend * k / rings + (k ? 0 : .12 * Math.cos(2 * turn)), out = long + thick * Math.cos(turn);
    posed.push(out * Math.cos(along), out * Math.sin(along), thick * Math.sin(turn));
  }
  const tip = posed.length / 3;
  posed.push(long * Math.cos(bend) - thick * Math.sin(bend), long * Math.sin(bend) + thick * Math.cos(bend), 0);
  for (let k = 0; k < rings; k++) for (let n = 0; n < round; n++) {
    const a = k * round + n, b = k * round + (n + 1) % round;
    faces.push([a, b, b + round], [a, b + round, a + round]);
  }
  for (let n = 0; n < round; n++) faces.push([rings * round + n, rings * round + (n + 1) % round, tip]);
  const skin = { posed: Float64Array.from(posed), faces, region: new Uint8Array(tip + 1).fill(1) };
  // How much of the sky the faces take from a point, each from its own side, over two.
  const sky = (x, y, z) => faces.reduce((sum, ids) => {
    const [a, b, c] = ids.map(i => new Vector3(posed[3 * i] - x, posed[3 * i + 1] - y, posed[3 * i + 2] - z)), [A, B, C] = [a, b, c].map(p => p.length());
    return sum + Math.atan2(a.dot(b.clone().cross(c)), A * B * C + a.dot(b) * C + a.dot(c) * B + b.dot(c) * A);
  }, 0);
  // Outside along the middle of the finger the sum is nothing, and inside it is all of the sky. Turn the faces if they face inwards.
  const middle = [long * Math.cos(bend / 2), long * Math.sin(bend / 2), 0];
  if (sky(...middle) < 0) faces.forEach(ids => ids.reverse());
  assert.ok(Math.abs(sky(...middle) - 2 * Math.PI) < .2, 'the middle of the finger is inside: ' + sky(...middle));
  let seed = 7, within = 0, mouth = 0;
  const draw = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 6000; k++) {
    // Most of them round the open end, where it is closest.
    const near = k % 3 ? .012 : .06, [x, y, z] = k % 3 ? [long + near * (2 * draw() - 1), near * (2 * draw() - 1), near * (2 * draw() - 1)] : [near * (2 * draw() - 1), near * draw(), .02 * (2 * draw() - 1)];
    const sum = sky(x, y, z);
    // On the skin itself either answer is right.
    if (Math.abs(sum - Math.PI) < 1e-6) continue;
    const is = encloses(skin, 1, x, y, z);
    assert.equal(is, sum > Math.PI, `at ${[x, y, z].map(n => n.toFixed(4)).join(' ')}, where the finger takes ${sum.toFixed(3)} of the sky`);
    if (is) { within++; if (k % 3) mouth++; }
  }
  assert.ok(within > 300 && mouth > 100, `${within} points inside, ${mouth} of them by the open end`);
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
function skinOf(human, reader, test, every = 4) {
  const points = [], identity = new Matrix4();
  for (const mesh of human.lod[0]) if (mesh.isSkinnedMesh && mesh.material.name === 'Human_skin') {
    const all = reader.points(mesh, identity), { skinIndex, skinWeight } = mesh.geometry.attributes, names = human.skeleton.bones.map(b => test.test(b.name));
    for (let i = 0; i < skinIndex.count; i += every) if (skinWeight.getX(i) > .5 && names[skinIndex.getX(i)]) points.push(new Vector3().fromArray(all, 3 * i));
  }
  return points;
}
const cast = [[['male', 'middle'], ['female', 'middle']], [['female', 'small'], ['male', 'tall']], [['female', 'broad'], ['male', 'old']]];
const digits = ['thumb', ...FINGERS];
function tipDistances(human, reader, side, parts, into, scale) {
  return digits.map(digit => {
    const tips = skinOf(human, reader, new RegExp(`^${digit}_03(?:_.*)?_${side}$`), 1);
    return [digit, contactGap(parts, into, tips, .035 / scale) * scale];
  });
}

// A thumb that gives way to the partner must not come out through its own hand.
// The web reaches to the middle of its second bone, and is no fault. The depth is
// the way out to the skin: its corners are up to 15 mm apart, and the nearest one
// can be 3 mm from a thumb that only touches.
function thumbDepth(human, side) {
  const model = handModel(human.skeleton, side), skin = handSkin(model.skeleton, side), { bind } = model;
  poseSkin(skin, model.measure());
  const root = bind.thumb_02.p, along = bind.thumb_03.p.clone().sub(root), p = new Vector3(), q = new Vector3();
  const { faces, region, posed } = skin, triangle = new Triangle();
  const wayOut = digit => Math.min(...faces.filter(ids => ids.some(i => region[i] === digit) && ids.every(i => region[i]))
    .map(([a, b, c]) => { triangle.a.fromArray(posed, 3 * a); triangle.b.fromArray(posed, 3 * b); triangle.c.fromArray(posed, 3 * c); return triangle.closestPointToPoint(p, q).distanceTo(p); }));
  let deep = 0;
  for (const k of skin.members[0]) {
    if (p.fromArray(skin.rest, 3 * k).sub(root).dot(along) <= .5 * along.lengthSq()) continue;
    p.fromArray(skin.posed, 3 * k);
    for (const digit of [1, 2, 3, 4, 5]) if (encloses(skin, digit, p.x, p.y, p.z)) deep = Math.max(deep, wayOut(digit));
  }
  return deep * model.hand.matrixWorld.getMaxScaleOnAxis();
}

function thumbsThrough(people, u) {
  return people.flatMap((human, i) => ['l', 'r'].map(side => [i, side, 1000 * thumbDepth(human, side)]))
    .filter(([, , depth]) => depth > 1).map(([i, side, depth]) => `${'ab'[i]}.${side} thumb is ${depth.toFixed(1)} mm inside its own hand at ${u}`);
}

function palmContact(human, reader, side, partner, other) {
  const { hand, palm, bind } = handModel(human.skeleton, side);
  const inverse = hand.matrixWorld.clone().invert(), long = bind.middle_01.p.dot(palm.along);
  const centre = palm.along.clone().multiplyScalar(.58 * long);
  const local = new Vector3();
  let pad, nearestPad = Infinity;
  for (const point of skinOf(human, reader, new RegExp(`^hand_${side}$`), 1)) {
    local.copy(point).applyMatrix4(inverse);
    if (local.dot(palm.normal) <= 0) continue;
    const distance = local.distanceToSquared(centre);
    if (distance < nearestPad) { pad = point; nearestPad = distance; }
  }
  assert.ok(pad, `missing centre of the ${side} palm`);
  const into = other.space('spine_03'), scale = partner.bones.spine_03.matrixWorld.getMaxScaleOnAxis();
  const q = pad.applyMatrix4(into), normal = palm.normal.clone().negate().transformDirection(hand.matrixWorld).transformDirection(into);
  let gap = .10, angle;
  for (const part of partsOf(partner, other).filter(p => p.kind === 'cloth')) {
    if (!nearest(part, q.x, q.y, q.z, .10 / scale) || Math.abs(found.gap * scale) >= Math.abs(gap)) continue;
    gap = found.gap * scale;
    angle = normal.angleTo(new Vector3(found.nx, found.ny, found.nz)) * 180 / Math.PI;
  }
  return { gap, angle };
}

// A reader keeps the points of a mesh that stands as it stood. This fails when it
// keeps them although a joint, the face or the space has changed: hands would
// then lie on the surface of an earlier pose.
test('a surface that is read again is the surface as it stands now', { skip }, () => couple(...cast[0], a => {
  const kept = createSurfaceReader(a), centre = new Vector3(0, 0, .08);
  const read = (reader, bone, wanted) => reader.around(bone, centre, .3, new Set(), wanted).map(({ kind, faces, vertices, points }) => [kind, faces.length, Array.from(vertices, k => [points[3 * k], points[3 * k + 1], points[3 * k + 2]]).flat()]);
  // The first difference in a few words: a whole surface is too much to print.
  const differs = (one, two) => {
    if (one.length !== two.length) return `${one.length} parts against ${two.length}`;
    for (const [n, [kind, faces, at]] of one.entries()) {
      const [kind2, faces2, at2] = two[n], i = at.findIndex((value, i) => value !== at2[i]);
      if (kind !== kind2 || faces !== faces2 || at.length !== at2.length) return `part ${n}: ${kind} of ${faces} faces and ${at.length / 3} points against ${kind2} of ${faces2} and ${at2.length / 3}`;
      if (i >= 0) return `part ${n}, ${kind}: point ${i / 3 | 0} at ${at[i]} against ${at2[i]}`;
    }
    return '';
  };
  const same = (bone, when) => {
    const now = read(createSurfaceReader(a), bone);
    assert.ok(now.some(([kind, faces]) => kind === 'skin' && faces > 300), `skin round ${bone} ${when}`);
    assert.equal(differs(read(kept, bone), now), '', `round ${bone} ${when}`);
  };
  a.setPose({ surfaceY: 0 });
  same('spine_03', 'at first');
  same('spine_03', 'again, with nothing moved');
  same('head', 'from another joint');
  a.setPose({ surfaceY: 0, joints: { spine: { lean: 25 } } });
  same('spine_03', 'after a bow');
  a.setPose({ surfaceY: 0, joints: { spine: { lean: 25 } }, morphs: { smile: .5, blink: .9 } });
  same('head', 'after a smile');
  a.bones.upperarm_l.rotateZ(.4);
  a.root.updateMatrixWorld(true);
  same('upperarm_l', 'after an arm turned by hand');
  same('spine_03', 'beside that arm');
  const skin = kind => kind === 'skin';
  assert.equal(differs(read(kept, 'spine_03', skin), read(createSurfaceReader(a), 'spine_03').filter(([kind]) => skin(kind))), '', 'only the kind that is asked for');
}));

for (const [one, two] of cast) test(`a hug of ${one[1]} and ${two[1]} touches with hands and chests and goes into nobody`, { skip }, check => couple(one, two, (a, b) => {
  const plan = planClosePose(a, b, { kind: 'embrace', at: { x: 1, z: -2, yaw: 70 } }), readers = [a, b].map(createSurfaceReader);
  const failures = [], mm = n => (1000 * n).toFixed(1);
  for (const u of [.47, .52, .66]) {
    evaluateClosePose(plan, u * plan.duration);
    failures.push(...thumbsThrough([a, b], u));
    [a, b].forEach((me, i) => {
      const you = i ? a : b, reader = readers[1 - i], parts = partsOf(you, reader), into = reader.space('spine_03');
      const scale = you.bones.spine_03.matrixWorld.getMaxScaleOnAxis();
      for (const s of ['l', 'r']) {
        const gap = deepest(parts, into, skinOf(me, readers[i], new RegExp(`^hand_${s}$`)), .035 / scale) * scale;
        if (gap < -.005 || gap > .015) failures.push(`hand ${'ab'[i]}.${s} has ${mm(gap)} mm signed palm gap to the back at ${u}`);
        const [[, thumb], ...fingers] = tipDistances(me, readers[i], s, parts, into, scale);
        // A relaxed hand can lift its thumb and one finger a little off the cloth.
        if (thumb > .025) failures.push(`${'ab'[i]}.${s} thumb floats ${mm(thumb)} mm from the back at ${u}`);
        for (const [n, [digit, miss]] of fingers.sort((a, b) => b[1] - a[1]).entries()) {
          if (miss > (n === 0 ? .018 : .015)) failures.push(`${'ab'[i]}.${s} ${digit} fingertip floats ${mm(miss)} mm from the back at ${u}`);
        }
      }
    });
    for (const { person, side, depth, against } of armDepths([a, b], readers)) {
      if (depth > .015) failures.push(`${person}.${side} arm is ${mm(depth)} mm into ${against} at ${u}`);
    }
    // Bones of the arms keep their own thickness, less 15 mm of give, off the partner's clothes.
    [a, b].forEach((me, i) => {
      const you = i ? a : b, reader = readers[1 - i], parts = partsOf(you, reader), into = reader.space('spine_03');
      const scale = you.bones.spine_03.matrixWorld.getMaxScaleOnAxis();
      for (const { part, a: from, b: to, radius, side } of bodyCapsules(me).filter(c => c.part === 'upper_arm' || c.part === 'forearm')) {
        const start = new Vector3(...from), end = new Vector3(...to), points = [.3, .5, .7, .9].map(f => start.clone().lerp(end, f));
        const gap = deepest(parts, into, points, .1 / scale) * scale;
        if (gap <= radius - .015) failures.push(`the ${part} (${side ?? ''}) of ${'ab'[i]} is ${mm(radius - gap)} mm deep in the partner at ${u}`);
      }
    });
    const parts = partsOf(a, readers[0]), into = readers[0].space('spine_03'), chest = [];
    for (const part of partsOf(b, readers[1])) { const back = readers[1].space('spine_03').invert(); for (const i of part.vertices.filter((_, k) => !(k % 6))) chest.push(new Vector3().fromArray(part.points, 3 * i).applyMatrix4(back)); }
    const scale = a.bones.spine_03.matrixWorld.getMaxScaleOnAxis(), gap = least(parts, into, chest, .03 / scale) * scale;
    if (gap <= -.025 || gap >= .015) failures.push(`the trunks have a ${mm(gap)} mm signed gap at ${u}`);
    const heads = [a, b].map(human => bodyCapsules(human).find(c => c.part === 'head')), [p, q] = heads.map(c => new Vector3(...c.a).add(new Vector3(...c.b)).multiplyScalar(.5));
    if (p.distanceTo(q) <= .15) failures.push(`the heads share a place at ${u}`);
  }
  const people = [a, b], lower = people.flatMap((human, i) => ['left', 'right']
    .filter(side => plan.anchors[i][side]?.bone === 'spine_02')
    .map(side => ({ i, human, side: side[0], frames: [] })));
  for (let percent = 40; percent <= 70; percent++) {
    const pose = evaluateClosePose(plan, plan.duration * percent / 100);
    for (const { i, human, side, frames } of lower) {
      const { gap, angle } = palmContact(human, readers[i], side, people[1 - i], readers[1 - i]);
      const sample = `${percent}% ${mm(gap)} mm / ${angle === undefined ? 'outside range' : angle.toFixed(0) + '°'}`;
      frames.push(sample);
      // A palm lies on the ball of the thumb. Its middle is a hollow behind that, 17 to 20 mm deep in these hands.
      if (pose.touching && (gap < -.005 || gap > .018 || angle === undefined || angle > 35)) {
        failures.push(`${'ab'[i]}.${side} lower palm at ${sample}`);
      }
    }
  }
  for (const { i, side, frames } of lower) check.diagnostic(`${'ab'[i]}.${side} lower palm, gap / angle: ${frames.join(' · ')}`);
  assert.ok(!failures.length, failures.join('\n'));
}));

function surfaceDepth(parts, into, points, limit) {
  const q = new Vector3(), normal = new Vector3();
  let depth = 0;
  for (const point of points) {
    q.copy(point).applyMatrix4(into);
    for (const part of parts) {
      if (!nearest(part, q.x, q.y, q.z, limit) || found.gap >= -depth) continue;
      const gap = found.gap;
      // These regions end at the wrist or the shoulder. An outward ray
      // excludes points just beyond one of those open boundaries.
      if (inside(part, q.x, q.y, q.z, normal.set(found.nx, found.ny, found.nz), 2 * limit)) depth = -gap;
    }
  }
  return depth;
}

function contactGap(parts, into, points, limit) {
  const q = new Vector3();
  let gap = limit;
  for (const point of points) {
    q.copy(point).applyMatrix4(into);
    for (const part of parts) if (nearest(part, q.x, q.y, q.z, gap)) gap = Math.min(gap, Math.abs(found.gap));
  }
  return gap;
}

// Do not test the shoulder seam where an upper arm is joined to its trunk.
// The remaining arm skin must clear both bodies throughout contact.
function armDepths(people, readers) {
  const surfaces = (person, reader, onlyTrunk) => {
    const bone = 'spine_03', skip = onlyTrunk ? trunkOnly(person) : new Set();
    const parts = reader.around(bone, new Vector3(), .72, skip).filter(part => part.kind === 'skin' || part.kind === 'cloth');
    const into = reader.space(bone), scale = person.bones[bone].matrixWorld.getMaxScaleOnAxis();
    return points => surfaceDepth(parts, into, points, .05 / scale) * scale;
  };
  const arms = people.map((me, i) => ['l', 'r'].map(side => {
    const start = at(me.bones['upperarm_' + side]), end = at(me.bones['lowerarm_' + side]), line = end.clone().sub(start);
    const points = skinOf(me, readers[i], new RegExp(`^(upperarm|lowerarm).*_${side}$`));
    return { side, points: points.filter(point => point.clone().sub(start).dot(line) > .38 * line.lengthSq()) };
  }));
  const all = people.map((person, i) => surfaces(person, readers[i], false));
  const trunks = people.map((person, i) => surfaces(person, readers[i], true));
  return arms.flatMap((own, i) => own.map(({ side, points }) => {
    const partner = all[1 - i](points), self = trunks[i](points);
    return { side, person: 'ab'[i], depth: Math.max(partner, self), against: self > partner ? 'own trunk' : 'partner' };
  }));
}

// Sample the vertical plane through each supporting forearm. Its outward
// normal points away from the helper's torso, independently of wrist roll.
function riseForearms(plan, people, readers) {
  const first = .31 * plan.duration, last = .84 * plan.duration, count = Math.ceil((last - first) / .02);
  const pairs = ['l', 'r'].map(s => {
    const other = s === 'l' ? 'r' : 'l';
    const sleeves = [other, s].map((side, i) => {
      const lower = 'lowerarm_' + side, hand = 'hand_' + side, { bones, skeleton } = people[i];
      // The hand belongs to the surface because it closes the end of the sleeve.
      // Without it a point beside the open cuff counts as inside the forearm.
      const names = new RegExp(`^(lowerarm|hand).*_${side}$`);
      const omit = new Set(skeleton.bones.map(b => b.name).filter(name => !names.test(name)));
      return { lower, hand, bones, omit, reader: readers[i] };
    });
    return { s, other, sleeves, wrist: [Infinity, -Infinity], middle: [Infinity, -Infinity], depth: 0, deepest: first };
  });
  const y = new Vector3(0, 1, 0), forward = new Vector3(), outward = new Vector3();
  for (let k = 0; k <= count; k++) {
    const time = first + k * (last - first) / count;
    evaluateClosePose(plan, time);
    for (const pair of pairs) {
      const [helper, sitter] = pair.sleeves, elbow = at(helper.bones[helper.lower]), wrist = at(sitter.bones[sitter.hand]);
      forward.copy(at(helper.bones[helper.hand])).sub(elbow).normalize();
      const away = new Vector3(pair.other === 'l' ? 1 : -1, 0, 0).transformDirection(people[0].root.matrixWorld);
      outward.crossVectors(y, forward).normalize();
      if (outward.lengthSq() < 1e-8) outward.copy(away);
      else if (outward.dot(away) < 0) outward.negate();
      const middle = at(sitter.bones[sitter.lower]).lerp(wrist, .5);
      for (const [name, point] of [['wrist', wrist], ['middle', middle]]) {
        const distance = point.clone().sub(elbow).dot(outward);
        pair[name][0] = Math.min(pair[name][0], distance);
        pair[name][1] = Math.max(pair[name][1], distance);
      }
      const cloth = pair.sleeves.map(({ lower, reader, omit, bones }) => {
        const parts = reader.around(lower, new Vector3(), .34, omit).filter(part => part.kind === 'skin' || part.kind === 'cloth');
        const into = reader.space(lower), back = into.clone().invert();
        const points = parts.flatMap(part => Array.from(part.vertices.filter((_, n) => n % 3 === 0),
          k => new Vector3().fromArray(part.points, 3 * k).applyMatrix4(back)));
        return { into, parts, points, scale: bones[lower].matrixWorld.getMaxScaleOnAxis() };
      });
      for (const [i, { into, parts, scale }] of cloth.entries()) {
        const depth = surfaceDepth(parts, into, cloth[1 - i].points, .05 / scale) * scale;
        if (depth > pair.depth) Object.assign(pair, { depth, deepest: time });
      }
    }
  }
  return pairs;
}

for (const [kind, times, limit] of [['dance_hold', [.262, .49, .525], .004], ['assisted_rise', [.31, .45, .48, .61, .84], .005]]) {
  for (const [one, two] of cast) test(`${kind} keeps fingertips out of the partner's grip for ${one[1]} and ${two[1]}`, { skip }, check => couple(one, two, (a, b) => {
    const people = [a, b], readers = people.map(createSurfaceReader), failures = [];
    // Catches a plan that takes up the whole pose again for each round of fitting: the
    // sleeves of a rise are fitted in thirteen rounds at nine moments, and with both
    // bodies and all their clothes posed for each the plan takes twice as long.
    // A dance hold poses them for each turn of an elbow that it tries, as often as it must.
    let poses = 0;
    for (const human of [a, b]) {
      const { setPose } = human;
      human.setPose = entry => { poses++; return setPose(entry); };
    }
    const plan = planClosePose(a, b, { kind }), dance = kind === 'dance_hold';
    check.diagnostic(`${poses} whole poses to plan it`);
    if (!dance) assert.ok(poses < 60, poses + ' whole poses to plan it');
    for (const u of times) {
      const pose = evaluateClosePose(plan, plan.duration * u);
      failures.push(...thumbsThrough(people, u));
      if (dance) {
        const side = new Vector3(1, 0, 0).transformDirection(a.root.matrixWorld);
        const clasp = at(a.bones.middle_01_l).lerp(at(b.bones.middle_01_r), .5);
        for (const [i, human] of people.entries()) {
          const across = clasp.clone().sub(at(human.bones.head)).dot(side);
          if (across < .35) failures.push(`clasp is only ${(1000 * across).toFixed(1)} mm beside ${'ab'[i]}'s head at ${u}`);
        }
        for (const [i, role, side] of [[0, 'a', 'right'], [1, 'b', 'left']]) {
          const miss = pose[role].hands[side].positionError;
          if (miss > .015) failures.push(`${role}.${side} misses its contact by ${(1000 * miss).toFixed(1)} mm at ${u}`);
          const partner = people[1 - i], reader = readers[1 - i], bone = i ? 'upperarm_r' : 'spine_03';
          const arm = new Set(partner.skeleton.bones.map(b => b.name).filter(name => !/^upperarm.*_r$/.test(name)));
          const parts = i ? reader.around(bone, new Vector3(), .19, arm) : partsOf(partner, reader);
          const into = reader.space(bone), scale = partner.bones[bone].matrixWorld.getMaxScaleOnAxis();
          for (const [digit, gap] of tipDistances(people[i], readers[i], side[0], parts, into, scale)) {
            if (gap > .015) failures.push(`${role}.${side} ${digit} fingertip floats ${(1000 * gap).toFixed(1)} mm from its support at ${u}`);
          }
        }
      }
      for (const { person, side, depth, against } of armDepths(people, readers)) {
        if (depth > .015) failures.push(`${person}.${side} arm is ${(1000 * depth).toFixed(1)} mm into ${against} at ${u}`);
      }
      for (const [i, me] of people.entries()) for (const s of dance ? [i ? 'r' : 'l'] : ['l', 'r']) {
        const other = s === 'l' ? 'r' : 'l', you = people[1 - i], reader = readers[1 - i];
        const target = new RegExp(`^(${dance ? ['hand', ...digits.map(d => d + '.*')].join('|') : 'upperarm.*|lowerarm.*'})_${other}$`);
        const bone = (dance ? 'hand_' : 'lowerarm_') + other;
        const omit = new Set(you.skeleton.bones.map(b => b.name).filter(name => !target.test(name)));
        const parts = reader.around(bone, new Vector3(), .24, omit).filter(part => part.kind === 'skin' || !dance && part.kind === 'cloth');
        const into = reader.space(bone), scale = you.bones[bone].matrixWorld.getMaxScaleOnAxis();
        assert.ok(parts.length, `missing surface for ${kind} ${bone}`);
        // Both hands close round each other, also those that age or build has reshaped.
        if (dance) for (const [digit, gap] of tipDistances(me, readers[i], s, parts, into, scale)) {
          if (gap > .02) failures.push(`${'ab'[i]}.${s} ${digit} fingertip stays ${(1000 * gap).toFixed(1)} mm off the joined hand at ${u}`);
        }
        if (!dance) {
          const palm = skinOf(me, readers[i], new RegExp(`^hand_${s}$`), 2);
          const gap = contactGap(parts, into, palm, .03 / scale) * scale;
          if (gap > .012) failures.push(`${'ab'[i]}.${s} palm misses the sleeve by ${(1000 * gap).toFixed(1)} mm at ${u}`);
          const sunk = surfaceDepth(parts, into, palm, .040 / scale) * scale;
          if (sunk > .015) failures.push(`${'ab'[i]}.${s} palm lies ${(1000 * sunk).toFixed(1)} mm inside the sleeve at ${u}`);
          const [[, thumb], ...fingers] = tipDistances(me, readers[i], s, parts, into, scale);
          // A relaxed hand can lift its thumb and one finger a little off the sleeve.
          // The hand that holds from below closes as a row over the folds of a loose
          // sleeve, where a second finger up to 20 mm off looks the same: on bodies of
          // format 4 the little finger is 19.3 mm off at one moment.
          if (thumb > .025) failures.push(`${'ab'[i]}.${s} thumb floats ${(1000 * thumb).toFixed(1)} mm from the sleeve at ${u}`);
          fingers.sort((one, two) => two[1] - one[1]).forEach(([digit, miss], n) => {
            if (miss > (n < (i ? 1 : 2) ? .020 : .015)) failures.push(`${'ab'[i]}.${s} ${digit} fingertip floats ${(1000 * miss).toFixed(1)} mm from the sleeve at ${u}`);
          });
          if (i === 1) {
            const tips = skinOf(me, readers[i], new RegExp(`^(${digits.join('|')})_03(?:_.*)?_${s}$`), 1);
            assert.ok(tips.length, `missing fingertip skin on b.${s}`);
            const trunk = partsOf(you, reader), frame = reader.space('spine_03'), trunkScale = you.bones.spine_03.matrixWorld.getMaxScaleOnAxis();
            const clearance = deepest(trunk, frame, tips, .10 / trunkScale) * trunkScale;
            // Clear of the trunk by a hand's thickness.
            if (clearance < .07) failures.push(`b.${s} fingertips are ${(1000 * clearance).toFixed(1)} mm from the helper's trunk at ${u}`);
            const model = handModel(me.skeleton, s), measured = model.measure();
            const fore = at(model.hand).sub(at(me.bones['lowerarm_' + s]));
            const finger = model.palm.along.clone().transformDirection(model.hand.matrixWorld);
            const bend = fore.angleTo(finger) * 180 / Math.PI;
            if (bend > 40) failures.push(`b.${s} wrist bends ${bend.toFixed(1)}° at ${u}`);
            // The final grip can turn the thumb under the sleeve even with
            // little wrist bend. Undo that bend and measure the palm's roll
            // from the neutral hand, perpendicular to the elbow plane.
            const upper = at(me.bones['lowerarm_' + s]).sub(at(me.bones['upperarm_' + s]));
            const neutral = upper.cross(fore).multiplyScalar(model.sign);
            const palmNormal = model.palm.normal.clone().transformDirection(model.hand.matrixWorld);
            palmNormal.applyQuaternion(new Quaternion().setFromUnitVectors(finger, fore.normalize()));
            const roll = neutral.angleTo(palmNormal) * 180 / Math.PI;
            if (roll > 100) failures.push(`b.${s} forearm rolls ${roll.toFixed(1)}° at ${u}`);
            for (const control of ['mcp', 'pip', 'dip']) {
              const angles = FINGERS.map(digit => measured[model.find[digit + '.' + control].index]);
              const difference = Math.max(...angles.slice(1).map((angle, k) => Math.abs(angle - angles[k]))) * 180 / Math.PI;
              if (difference > 20) failures.push(`b.${s} neighbouring ${control} bends differ by ${difference.toFixed(1)}° at ${u}`);
            }
          }
        }
        for (const digit of digits) {
          const points = skinOf(me, readers[i], new RegExp(`^${digit}_.*_${s}$`), 1);
          assert.ok(points.length, `missing skin on ${digit}_${s}`);
          const depth = surfaceDepth(parts, into, points, .040 / scale) * scale;
          if (depth > limit) failures.push(`${'ab'[i]}.${s} ${digit} at ${u}: ${(1000 * depth).toFixed(1)} mm deep`);
        }
      }
    }
    if (!dance) for (const { s, wrist, middle, depth, deepest } of riseForearms(plan, people, readers)) {
      const mm = n => (1000 * n).toFixed(1), range = values => values.map(mm).join(' to ');
      const line = `b.${s} relative to helper's sleeve: wrist ${range(wrist)} mm, mid-forearm ${range(middle)} mm, greatest overlap ${mm(depth)} mm at ${deepest.toFixed(2)} s`;
      check.diagnostic(line);
      const staysOut = Math.min(wrist[0], middle[0]) >= -.005, staysIn = Math.max(wrist[1], middle[1]) <= .005;
      if (!staysOut && !staysIn) failures.push('forearm changes sides: ' + line);
      if (depth > .015) failures.push('forearms overlap: ' + line);
    }
    assert.ok(!failures.length, failures.join('\n'));
  }));
}

test('close poses move smoothly, in any order, over feet that stay', { skip }, () => couple(...cast[1], (a, b) => {
  for (const kind of ['embrace', 'dance_hold', 'assisted_rise']) {
    const plan = planClosePose(a, b, { kind });
    for (const [i, human] of [a, b].entries()) {
      const read = posing(human)(t => evaluateClosePose(plan, t));
      smooth(kind, t => {
        try { return read(t); }
        catch (cause) { throw new Error(`${kind}, person ${'ab'[i]}, ${t.toFixed(4)} s: ${cause.message}`, { cause }); }
      }, { ...touching, to: plan.duration, step: 1 / 8, jump: 1e-3, memory: 1e-5 });
    }
    // The left foot of `a` has only one step in a hug, and does not slide while it bears weight.
    if (kind !== 'embrace') continue;
    const foot = [.45, .5, .55, .6, .65].map(u => { evaluateClosePose(plan, u * plan.duration); return at(a.bones.foot_l); });
    assert.ok(largest(foot.map(p => p.distanceTo(foot[0]))) < .004, 'a foot slides');
  }
}));

// Catches a plan made between frames that is another plan than the one made at once,
// one that keeps the page for a long part of the work in one turn (counted in whole
// poses, since each takes a tenth of a second and more), and one that goes on
// after it has been stopped.
test('a hug planned between frames is the same hug, in turns of one pose at most', { skip }, check => couple(...cast[0], async (a, b) => {
  const options = { kind: 'embrace', at: { x: 1, z: -2, yaw: 70 } };
  const shape = plan => [.2, .5, .8].flatMap(u => {
    evaluateClosePose(plan, u * plan.duration);
    return [a, b].flatMap(human => human.skeleton.bones.flatMap(bone => bone.matrixWorld.elements));
  });
  const atOnce = shape(planClosePose(a, b, options));
  let poses = 0, turns = 0, most = 0, before = 0;
  for (const human of [a, b]) {
    const { setPose } = human;
    human.setPose = entry => { poses++; return setPose(entry); };
  }
  // With hardly any time for a turn, each turn is one step of the work.
  const wait = () => {
    turns++;
    most = Math.max(most, poses - before);
    before = poses;
  };
  const plan = await prepareClosePose(a, b, { ...options, budget: 1e-6, wait });
  check.diagnostic(`${turns} turns, ${poses} whole poses`);
  assert.ok(most <= 1, most + ' whole poses in one turn');
  assert.ok(turns > 100, `the whole plan in ${turns} turns`);
  assert.deepEqual(shape(plan), atOnce);
  const stop = new AbortController();
  turns = 0;
  await assert.rejects(prepareClosePose(a, b, { ...options, budget: 1e-6, signal: stop.signal, wait() { if (++turns === 5) stop.abort(new Error('not wanted')); } }), /not wanted/);
  assert.equal(turns, 5);
  await assert.rejects(prepareClosePose(a, b, { kind: 'wrestle' }), /Expected embrace, dance_hold, assisted_rise/);
}));

test('close poses name what they do not know', { skip }, () => couple(...cast[0], (a, b) => {
  assert.throws(() => planClosePose(a, b, { kind: 'wrestle' }), /Expected embrace, dance_hold, assisted_rise/);
  assert.throws(() => planClosePose(a, b, { speed: 2 }), /Unknown option speed/);
  assert.throws(() => planClosePose(a, b, { at: { y: 1 } }), /Unknown option y/);
  assert.throws(() => planClosePose(a, b, { duration: .5 }), RangeError);
  assert.throws(() => planClosePose(a, a), TypeError);
  assert.throws(() => evaluateClosePose({}, 0), TypeError);
}));
