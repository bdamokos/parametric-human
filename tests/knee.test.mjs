import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { BufferGeometry, Float32BufferAttribute, MeshBasicMaterial, Vector3 } from 'three';
import { assembleHuman, bindGarment, fittedPositions, transferSkin } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planSitting, prepareClothes } from 'parametric-human/solvers';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';
import { bendCage, fleshCage, RINGS } from '../src/shared/knee-flesh.mjs';
import { unsolved } from '../src/shared/pose-grid.mjs';
import { capDents, leftKnee } from './support/knee.mjs';
import { showing } from './support/showing.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { workOf } from './support/work.mjs';

const folder = process.env.HUMAN_BASES;
const pose = flex => ({ joints: { hip_l: { raise: 74, abduct: 12 }, knee_l: { flex }, ankle_l: { flex: -30 } } });
const skin = h => h.lod.map(level => level.find(m => m.material.name === 'Human_skin'));
const snapshot = h => skin(h).flatMap(({ geometry: { attributes } }) => [attributes.position.array.slice(), attributes.normal.array.slice()]);

function unchanged(human, expected, message) {
  snapshot(human).forEach((a, k) => assert.ok(a.every((v, i) => v === expected[k][i]), message));
}

// Catches a first squat that stalls the page although the page has prepared for it.
// First here: figures of one shape share the work.
test('preparing the clothes for a squat prepares the flesh of the knees', async t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const squat = pose(120), missing = () => {
    const works = unsolved(() => human.setPose(squat)).length;
    human.setPose(pose(0));
    return works;
  };
  assert.equal(missing(), 1);
  assert.equal(await prepareClothes(human, { poses: [squat] }), true);
  assert.equal(missing(), 0);
});

// Catches a method that keeps thigh and calf apart by pressing them flat: every test of
// contact passes on a leg that has become a sheet behind the bone.
test('the flesh of a round leg keeps its volume in a squat and moves evenly', () => {
  const cage = fleshCage(new Float64Array(RINGS.length * 20).fill(58)), at = (x, i) => new Vector3().fromArray(x, 3 * i);
  const volume = x => cage.tets.reduce((sum, [a, b, c, d]) => sum + Math.abs(at(x, b).sub(at(x, a)).cross(at(x, c).sub(at(x, a))).dot(at(x, d).sub(at(x, a)))) / 6, 0);
  function solve() {
    const work = bendCage(cage);
    for (;;) {
      const { value, done } = work.next();
      if (done) return { shapes: value, kept: volume(cage.now) / volume(cage.rest) };
    }
  }
  const { shapes, kept } = solve();
  assert.deepEqual(solve().shapes, shapes, 'the same leg bent differently');
  assert.ok(kept > .9 && kept < 1.02, `${kept} of the flesh in the deepest squat`);
  for (const side of [-1, 1]) for (const along of [124, 145, 168]) {
    // How far the skin at the back still lies behind the bone.
    const o = 3 * (RINGS.indexOf(side * along) * 20 + 5), depth = shapes.map((shape, k) => shape[o + 1] * Math.cos(k * Math.PI / 36) - side * shape[o + 2] * Math.sin(k * Math.PI / 36));
    assert.ok(depth[13] > .6 * depth[0], `${depth[13]} of ${depth[0]} mm left ${along} mm from the joint`);
    depth.forEach((d, k) => assert.ok(!k || Math.abs(d - depth[k - 1]) < 15, `${d - depth[k - 1]} mm in ten degrees`));
  }
});

test('legs that differ by a hair fold alike', () => {
  // Or people of nearly the same build get different creases.
  const solve = by => {
    const work = bendCage(fleshCage(Float64Array.from({ length: RINGS.length * 20 }, (_, n) => {
      const along = RINGS[Math.floor(n / 20)], j = n % 20;
      return (along > 0 ? 58 + along / 9 : 50 + 9 * Math.max(0, Math.sin(j * Math.PI / 10)) * Math.exp(-(((along + 125) / 60) ** 2))) + by * ((7 * Math.floor(n / 20) + 13 * j) % 11 / 5 - 1);
    })));
    for (;;) {
      const { value, done } = work.next();
      if (done) return value;
    }
  };
  const [one, other] = [solve(0), solve(.05)];
  for (let k = 1; k <= 12; k++) for (let o = 0; o < one[k].length; o += 3) {
    const off = Math.hypot(...[0, 1, 2].map(c => one[k][o + c] - other[k][o + c]));
    assert.ok(off < 3, `${off} mm apart at ${10 * k} degrees`);
  }
});

test('bending and straightening a knee keeps the skin of a second figure intact', t => {
  const base = syntheticHuman(), a = assembleHuman(base), b = assembleHuman(base);
  t.after(() => { a.dispose(); b.dispose(); });
  const first = snapshot(a), other = snapshot(b);
  a.setPose(pose(129));
  unchanged(b, other, 'the other figure moved');
  a.setPose(pose(0));
  unchanged(a, first, 'the straight leg changed');
});

test('a garment of the page goes with the flesh of the knee and keeps its own geometry', t => {
  // Or skin comes through leggings that somebody made, and one geometry on two people is bent for both.
  const base = syntheticHuman(), [a, b] = [1, 2].map(() => assembleHuman(base)), body = skin(a)[0], { normal } = body.geometry.attributes;
  t.after(() => { a.dispose(); b.dispose(); });
  const cut = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(fittedPositions(body).map((v, k) => v + .003 * normal.array[k]), 3)).setIndex(body.geometry.index);
  transferSkin(cut, body);
  cut.computeVertexNormals();
  const sewn = cut.attributes.position.array.slice(), worn = bindGarment(a, cut, new MeshBasicMaterial(), { lod: 0 }), still = bindGarment(b, cut, new MeshBasicMaterial(), { lod: 0 });
  const off = mesh => {
    const p = new Vector3(), q = new Vector3();
    // Tubes of the stand-in run through each other at the joint, where the nearest skin can be another's.
    const far = Array.from({ length: sewn.length / 3 }, (_, i) => mesh.getVertexPosition(i, p).distanceTo(body.getVertexPosition(i, q))).sort((x, y) => x - y);
    return far[Math.floor(.98 * far.length)];
  };
  a.setPose(pose(110));
  a.root.updateMatrixWorld(true);
  assert.ok(off(worn) < .008, `${off(worn)} m from the skin`);
  assert.deepEqual(cut.attributes.position.array, sewn);
  assert.equal(still.geometry, cut);
  const late = bindGarment(a, cut.clone(), new MeshBasicMaterial(), { lod: 0 });
  a.setPose(pose(110));
  assert.ok(off(late) < .008, 'a garment put on at a bent knee stays behind');
  a.setPose(pose(0));
  assert.deepEqual(worn.geometry.attributes.position.array, sewn);
});

test('a short hem follows the bend and returns to the same cut', t => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: [{ id: 'basic_shorts', leg: .92 }] });
  t.after(() => human.dispose());
  const cloth = human.lod[0].find(m => m.material.name === 'Garment_bottom');
  const read = flex => {
    human.setPose(pose(flex));
    return cloth.geometry.attributes.position.array.slice();
  };
  const straight = read(0), bent = read(129);
  assert.ok(bent.some((v, i) => Math.abs(v - straight[i]) > .001));
  assert.deepEqual(read(0), straight);
  assert.deepEqual(read(129), bent);
});

// A hand that lies on a crossed leg presses in on a copy of the skin. A copy that
// misses how the knees straighten keeps their folds: a torn band behind both knees.
for (const [name, wardrobe] of folder ? [['bare', ['basic_top']], ['covered', ['basic_top', 'leggings']]] : []) {
  test(`${name} knees are whole again after crossed legs`, async t => {
    registerLegwear();
    const base = await loadHuman(join(folder, 'female_base.glb'));
    for (const legs of ['ankle_over_knee', 'knee_over_knee']) {
      const human = assembleHuman(base, { level: 'live', wardrobe }), [body] = skin(human);
      t.after(() => human.dispose());
      const read = () => ['position', 'normal'].map(key => body.geometry.attributes[key].array.slice()), straight = read();
      human.setPose(planSitting(human, { seat: .45, seed: 1, legs }).pose);
      human.setPose({});
      read().forEach((now, k) => assert.ok(now.every((v, i) => Math.abs(v - straight[k][i]) < 1e-4), legs));
    }
  });
}

// Catches work of the size of binding the eyelids anew in the frame where a knee
// first bends past 70 degrees. The knee takes points of its own then, so the skin
// is a copy, and lids that take the copy for another skin work all of it out again:
// three and a half million vector operations where fifty thousand do, and a page
// misses frames. Counted, so that no machine changes it.
for (const family of folder ? ['male', 'female'] : []) {
  test(`the first deep bend of a ${family} knee is no long frame`, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')));
    t.after(() => human.dispose());
    human.setPose({ ...pose(60), morphs: { blink: .6 } });
    const { work } = workOf(() => human.setPose(pose(75)));
    t.diagnostic(work + ' vector operations');
    assert.ok(work < 200000, work + ' vector operations in the first bend');
  });
}

// Check the outline and individual stitches. A single dent in the
// front of the knee is invisible to the test of the outline alone.
for (const family of folder ? ['male', 'female'] : []) {
  test(`the trousers cover the bent ${family} knee without dents over the cap`, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      level: { name: 'live', body: 'smooth' }, wardrobe: ['trousers'],
    });
    t.after(() => human.dispose());
    const joint = name => human.bones[name + '_l'].getWorldPosition(new Vector3()), p = new Vector3();
    function cover(flex) {
      human.setPose(pose(flex));
      human.root.updateMatrixWorld(true);
      const centre = joint('calf');
      const front = joint('thigh').sub(centre).normalize().add(joint('foot').sub(centre).normalize()).normalize().negate();
      function extent(mesh, points) {
        let far = 0;
        for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
          if (points) mesh.applyBoneTransform(i, p.fromArray(points, i * 3));
          else mesh.getVertexPosition(i, p);
          p.applyMatrix4(mesh.matrixWorld).sub(centre);
          if (p.lengthSq() < .15 ** 2) far = Math.max(far, p.dot(front));
        }
        return far;
      }
      return skin(human).map((body, level) => {
        const panel = human.lod[level].find(m => m.material.name === 'Garment_bottom');
        // Include skin triangles hidden by the trousers.
        const gap = extent(panel) - extent(body, fittedPositions(body));
        const where = `${flex}° on LOD${level}`;
        assert.ok(gap > 0, `${gap * 1000} mm over the cap at ${where}`);
        const { count, depth } = capDents(panel, centre, front);
        assert.ok(count >= 10, 'too few stitches over the cap at ' + where);
        assert.ok(depth < 1.3, `${depth} mm dent over the cap at ${where}`);
        return { gap, depth };
      });
    }
    const first = cover(129);
    for (const flex of [90, 106, 120, 135]) cover(flex);
    assert.deepEqual(cover(129), first);
  });
}

for (const family of folder ? ['male', 'female'] : []) for (const build of ['lean', 'default', 'soft']) {
  test(`deep knee bends keep both pads round and in contact on the ${build} ${family} leg`, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      level: { name: 'live', body: 'smooth' }, wardrobe: [], build: build === 'default' ? undefined : build,
    });
    t.after(() => human.dispose());
    const straight = { joints: { hip_l: { raise: 0, abduct: 0 }, knee_l: { flex: 0 }, ankle_l: { flex: 0 } } };
    human.setPose(straight);
    human.root.updateMatrixWorld(true);
    const rest = snapshot(human), knees = [leftKnee(human), leftKnee(human, 1)];
    const set = flex => { human.setPose(pose(flex)); human.root.updateMatrixWorld(true); };
    set(0);
    const raised = snapshot(human), previous = [];
    let shallow, deep;
    // Measure the change in correction separately from the rigid sweep
    // of the lower leg. A solver switching off at 128° must fail this.
    for (let flex = 60; flex <= 135; flex++) {
      set(flex);
      if (flex === 60) shallow = snapshot(human);
      if (flex === 129) deep = snapshot(human);
      for (const [level, knee] of knees.entries()) {
        const sample = knee.sample(), where = flex + '° at LOD' + level;
        // The resting hand can follow the raised thigh. A walk and
        // a stair keep plain skinning, which costs nothing.
        if (flex === 60) assert.ok(sample.offsets.every(v => v.lengthSq() === 0), 'the flesh moved at ' + where);
        if (previous[level]) {
          let jump = 0;
          sample.offsets.forEach((v, i) => { jump = Math.max(jump, v.distanceTo(previous[level][i])); });
          assert.ok(jump < 3, `${jump} mm jump at ${where}`);
        }
        previous[level] = sample.offsets;
        if (![90, 106, 120, 129, 135].includes(flex)) continue;
        const { thigh, calf, depth, gap, core, spread, curve, front } = knee.measure(sample);
        assert.ok(thigh >= .92 && calf >= .92, `retained ${thigh} thigh and ${calf} calf at ${where}`);
        assert.ok(depth >= .45, `only ${depth} of the flesh below the femur at ${where}`);
        assert.ok(gap < 2, `contact open by ${gap} mm at ${where}`);
        // The bend draws skin from as far as this over the knee, a little.
        assert.ok(front < 10, `front of thigh or shin moved ${front} mm at ${where}`);
        if (flex >= 120) assert.ok(core > 400, 'no broad contact to measure at ' + where);
        // Soft pads do not meet like boards. A patch under 16 cm² has no curve to speak of yet.
        if (core > 400) assert.ok(curve > (core > 800 ? .5 : .25), `flat crease at ${where}`);
        if (core > 200) assert.ok(spread > 2, `no outward bulge at ${where}`);
      }
    }
    set(60);
    unchanged(human, shallow, 'the shallow bend changed');
    set(0);
    unchanged(human, raised, 'the raised leg changed');
    human.setPose(straight);
    unchanged(human, rest, 'the straight leg changed');
    set(129);
    unchanged(human, deep, 'the bend depends on the previous pose');
  });
}

// Catches a lap laid on legs without a kneecap, where the end of a thigh or a kneecap comes out of the skirt.
for (const family of ['female', 'male']) test(`no knee comes through the skirt of somebody who sits, ${family}`, { skip: !folder }, async t => {
  const base = await loadHuman(join(folder, family + '_base.glb'));
  // From the front, both sides and above.
  const views = [[0, 1, 2, 1], [2, 1, 0, 1], [2, 1, 0, -1], [0, 2, 1, 1]];
  for (const name of ['pleated_skirt', 'pencil_skirt']) await t.test(name, () => {
    const human = assembleHuman(base, { wardrobe: ['oxford_shirt', name] }), bones = human.skeleton.bones.map(bone => bone.name);
    try {
      for (const bend of [84, 90, 100]) {
        const hip = { raise: bend, abduct: 8 }, knee = { flex: bend };
        human.setPose({ seat: true, surfaceY: .45, joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } });
        for (const [level, meshes] of human.lod.entries()) {
          const [body, cloth] = ['Human_skin', 'Garment_bottom'].map(part => meshes.find(mesh => mesh.material.name === part));
          if (!body || !cloth) continue;
          human.setLOD(level);
          human.root.updateMatrixWorld(true);
          for (const side of ['l', 'r']) {
            const leg = new RegExp(`^(thigh|calf).*_${side}$`), { skinIndex } = body.geometry.attributes;
            const out = showing(cloth, [body], (mesh, i) => mesh === cloth || leg.test(bones[skinIndex.getX(i)]) ? 1 : 0, views);
            assert.ok(out < .3, `${out} cm² of the leg on side ${side} at ${bend} degrees, level ${level}`);
          }
        }
      }
    } finally { human.dispose(); }
  });
});
