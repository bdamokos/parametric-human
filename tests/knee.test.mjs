import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planSitting } from 'parametric-human/solvers';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';
import { kneePads } from '../src/shared/knee-pads.mjs';
import { capDents, leftKnee } from './support/knee.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { workOf } from './support/work.mjs';

const folder = process.env.HUMAN_BASES;
const pose = flex => ({ joints: { hip_l: { raise: 74, abduct: 12 }, knee_l: { flex }, ankle_l: { flex: -30 } } });
const skin = h => h.lod.map(level => level.find(m => m.material.name === 'Human_skin'));
const snapshot = h => skin(h).flatMap(({ geometry: { attributes } }) => [attributes.position.array.slice(), attributes.normal.array.slice()]);

function unchanged(human, expected, message) {
  snapshot(human).forEach((a, k) => assert.ok(a.every((v, i) => v === expected[k][i]), message));
}

test('the detailed skin starts contact, and neither pad pulls on a free surface', () => {
  // At a fixed angle a slim pair can still be apart. The coarse surface
  // has an overlap throughout, but must never trigger the correction.
  const pad = (side, height) => [[-42, 84], [0, 170], [42, 84], [0, 120], [0, 192]].map(([x, y]) =>
    ({ x, y, z: side * (y === 192 ? 28 : height), along: side * y, back: 45, facing: 1 }));
  const pair = height => [...pad(1, height), ...pad(-1, height)];
  const fine = pair(3), coarse = pair(-6);
  const solve = kneePads(), bend = points => solve([points, coarse], [0, 1, 2, 5, 7, 6], Math.sqrt(.75), .5);
  assert.equal(bend(fine), false);
  assert.deepEqual(fine, pair(3));
  assert.deepEqual(coarse, pair(-6));
  const touch = pair(-6);
  assert.ok(bend(touch));
  for (const points of [touch, coarse]) {
    assert.ok(points[3].z > -6 && points[8].z < 6, 'both pads must yield');
    assert.ok(points[3].z <= points[8].z, 'the pads separated');
    assert.ok(points[4].z >= 28 && points[9].z <= -28, 'the free ends were pulled together');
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
        // The resting hand can follow the raised thigh. Check the leg
        // itself against plain skinning while the two pads are apart.
        if (flex === 60) assert.ok(sample.offsets.every(v => v.lengthSq() === 0), 'early contact at ' + where);
        if (previous[level]) {
          let jump = 0;
          sample.offsets.forEach((v, i) => { jump = Math.max(jump, v.distanceTo(previous[level][i])); });
          assert.ok(jump < 3, `${jump} mm jump at ${where}`);
        }
        previous[level] = sample.offsets;
        if (![90, 106, 120, 129, 135].includes(flex)) continue;
        const { thigh, calf, depth, gap, core, spread, curve, front } = knee.measure(sample);
        assert.ok(thigh >= .85 && calf >= .85, `retained ${thigh} thigh and ${calf} calf at ${where}`);
        assert.ok(depth >= .40, `only ${depth} of the flesh below the femur at ${where}`);
        assert.equal(gap, 0, `open contact at ${where}`);
        assert.ok(front < .25, `front of thigh or shin moved ${front} mm at ${where}`);
        // At a right angle only the fullest female pads meet on these
        // bases. A corrective driven by angle alone would move all six.
        if (flex === 90 && family === 'female' && build === 'soft') assert.ok(core > 0, 'missing early contact');
        if (flex === 90 && !core) assert.ok(sample.offsets.every(v => v.lengthSq() === 0), 'movement without contact at ' + where);
        if (flex >= 120) assert.ok(core > 400, 'no broad contact to measure at ' + where);
        // The narrowest patches are less than 2 cm wide at first contact.
        if (core) {
          const broad = core > 150;
          // Under 1 cm² the coarse light skin only touches along an edge, which has no curve yet.
          if (!level || core > 25) assert.ok(curve > (broad ? .75 : .25), `flat crease at ${where}`);
          assert.ok(spread > (broad ? 2 : .25), `no outward bulge at ${where}`);
        }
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
