import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { leftKnee } from './support/knee.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const pose = flex => ({ joints: { hip_l: { raise: 74, abduct: 12 }, knee_l: { flex }, ankle_l: { flex: -30 } } });
const skin = h => h.lod.map(level => level.find(m => m.material.name === 'Human_skin'));
const snapshot = h => skin(h).flatMap(({ geometry: { attributes } }) => [attributes.position.array.slice(), attributes.normal.array.slice()]);

function unchanged(human, expected, message) {
  snapshot(human).forEach((a, k) => assert.ok(a.every((v, i) => v === expected[k][i]), message));
}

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

for (const family of folder ? ['male', 'female'] : []) for (const build of ['lean', 'default', 'soft']) {
  test(`deep knee bends keep both pads round and in contact on the ${build} ${family} leg`, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      level: { name: 'live', body: 'smooth' }, wardrobe: [], build: build === 'default' ? undefined : build,
    });
    t.after(() => human.dispose());
    human.setPose({ joints: { hip_l: { raise: 0, abduct: 0 }, knee_l: { flex: 0 }, ankle_l: { flex: 0 } } });
    human.root.updateMatrixWorld(true);
    const rest = snapshot(human), knees = [leftKnee(human), leftKnee(human, 1)];
    const set = flex => { human.setPose(pose(flex)); human.root.updateMatrixWorld(true); };
    const previous = [];
    let deep;
    // Measure the change in correction separately from the rigid sweep
    // of the lower leg. A solver switching off at 128° must fail this.
    for (let flex = 60; flex <= 135; flex++) {
      set(flex);
      if (flex === 60) unchanged(human, rest, 'the pads are apart');
      if (flex === 129) deep = snapshot(human);
      for (const [level, knee] of knees.entries()) {
        const sample = knee.sample(), where = flex + '° at LOD' + level;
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
        if (flex >= 120) {
          assert.ok(core > 100, 'no broad contact to measure at ' + where);
          assert.ok(curve > .75, `flat crease at ${where}`);
          assert.ok(spread > 2, `no outward bulge at ${where}`);
        }
      }
    }
    set(0);
    unchanged(human, rest, 'the straight leg changed');
    set(129);
    unchanged(human, deep, 'the bend depends on the previous pose');
  });
}
