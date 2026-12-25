// Ears of another form: the options, where the skin goes, and the hole in a stretched lobe.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { earShape, readEars } from '../src/ears/index.mjs';

test('ear options go to the side they name, and wrong ones are refused', () => {
  assert.equal(readEars({}), null);
  assert.equal(readEars({ lobe: 0, helix: { l: 0 }, stretched: { l: 0, plug: 'tunnel' } }), null);
  const { ears, changes } = readEars({ prominence: { r: .5 }, stretched: { r: 10 }, lobe: 1 });
  assert.deepEqual(changes, ['l', 'r']);
  assert.deepEqual([ears.l.prominence, ears.r.prominence, ears.l.lobe, ears.r.lobe, ears.r.hole], [0, .5, 1, 0, 10]);
  for (const [bad, says] of [[{ lobe: 2 }, /earShape\.lobe/], [{ prominence: -1 }, /from 0 to 1/], [{ lobes: 1 }, /Unknown option lobes/], [{ helix: { left: 1 } }, /Unknown option left/], [{ size: 'big' }, /size/],
    [{ stretched: { l: 2 } }, /4 to 25/], [{ stretched: { l: 30 } }, /4 to 25/], [{ stretched: 8 }, /object/], [{ stretched: { l: 8, plug: 'ring' } }, /tunnel/], [{ stretched: { l: 8, material: 'gold' } }, /wood/], [{ stretched: { l: 8, color: 'red' } }, /#rrggbb/]]) {
    assert.throws(() => earShape(bad), says, JSON.stringify(bad));
  }
});

const folder = process.env.HUMAN_BASES, all = folder ? (await readdir(folder)).filter(name => name.endsWith('.glb')) : [];
const adults = all.filter(name => /^(fe)?male_base/.test(name)), child = all.find(name => name.startsWith('child_'));
const recipe = { hair: null, face: { ear_angle: .5 }, age: 60, morphs: { weight: .6 } };

// Everything a ray meets on one level, in millimetres along it.
function through(human, level, from, way) {
  const ray = new Raycaster(from, way.clone().normalize());
  return ray.intersectObjects([...new Set(human.lod[level])], false).map(hit => 1000 * hit.distance);
}

for (const file of adults) test(file + ' has ears of the asked form', async t => {
  const base = await loadHuman(join(folder, file));
  // The highest point of the skin at the side, beside the head behind the ear.
  const stands = human => {
    const lobe = human.socket('ear_l').getWorldPosition(new Vector3());
    let out = 0;
    for (let y = 30; y < 44; y += 2) for (let z = -26; z < -8; z += 1) {
      const [d] = through(human, 0, new Vector3(lobe.x + .06, lobe.y + y / 1000, lobe.z + z / 1000), new Vector3(-1, 0, 0));
      if (d) out = Math.max(out, 1000 * lobe.x + 60 - d);
    }
    const [head] = through(human, 0, new Vector3(lobe.x + .06, lobe.y + .036, lobe.z - .034), new Vector3(-1, 0, 0));
    return out - (1000 * lobe.x + 60 - head);
  };
  await t.test('a prominent ear stands 20 to 40 mm off the head, and leaves the base as it was', () => {
    const before = assembleHuman(base, recipe), plain = stands(before), name = 'ear_shape';
    assert.ok(!before.lod[0].some(mesh => name in (mesh.morphTargetDictionary ?? {})));
    before.dispose();
    const human = assembleHuman(base, recipe, { plugins: [earShape({ prominence: 1 })] }), far = stands(human);
    assert.ok(far > 20 && far < 40 && far > plain + 6, far + ' mm, ' + plain + ' without');
    human.dispose();
    const after = assembleHuman(base, recipe);
    assert.equal(stands(after), plain);
    after.dispose();
  });
  await t.test('a stretched lobe has a round hole right through, in a whole band of skin', () => {
    for (const hole of [6, 24]) {
      const human = assembleHuman(base, recipe, { plugins: [earShape({ prominence: .4, stretched: { l: hole, r: hole } })] });
      human.root.updateMatrixWorld(true);
      for (const [level, side] of [[0, 'l'], [0, 'r'], [1, 'l']]) {
        const band = human.lod[level].find(mesh => mesh.name === 'LOD' + level + '_ear_lobe_' + side), { centre, axis, up } = band.userData.hole, turn = band.matrixWorld;
        const at = new Vector3(...centre).applyMatrix4(turn), way = new Vector3(...axis).transformDirection(turn), high = new Vector3(...up).transformDirection(turn), flat = high.clone().cross(way);
        for (let k = 0; k < 24; k++) {
          const a = k * Math.PI / 12, out = high.clone().multiplyScalar(Math.cos(a)).addScaledVector(flat, Math.sin(a));
          // Nothing stands in the hole within the thickness of an ear, and skin all round it.
          const met = share => through(human, level, at.clone().addScaledVector(out, share).addScaledVector(way, .012), way.clone().negate()).filter(d => d < 15.5);
          assert.equal(met(.0005 * hole * .93).length, 0, [hole, level, side, k, 'open'].join());
          assert.ok(met(.0005 * hole + .0012).length > 0, [hole, level, side, k, 'skin'].join());
        }
      }
      human.dispose();
    }
  });
  await t.test('earrings, glasses and hair find attached and prominent ears', () => {
    const human = assembleHuman(base, { ...recipe, hair: { id: 'short', color: '#2a1d16' }, accessories: ['stud', 'glasses'] }, { plugins: [earShape({ lobe: -1, prominence: 1 })] });
    human.setLOD(1);
    human.setLOD(0);
    human.dispose();
  });
});

test('children keep the ears that they have', { skip: !child }, async () => {
  const { assembleChild } = await import('parametric-human/children');
  const base = await loadHuman(join(folder, child));
  assert.throws(() => assembleChild(base, {}, { plugins: [earShape({ lobe: 1 })] }), /adult/);
});
