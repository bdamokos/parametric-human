// Ears of another form: the options, where the skin goes, and the hole in a stretched lobe.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { cold } from 'parametric-human/physiology';
import { sunburn } from 'parametric-human/sunburn';
import { sweating } from 'parametric-human/sweat';
import { earShape, readEars } from '../src/ears/index.mjs';
import { skinFields } from '../src/skin/fields.mjs';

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

const folder = process.env.HUMAN_BASES, files = folder ? (await readdir(folder)).filter(name => name.endsWith('.glb')) : [];
const adults = files.filter(name => /^(fe)?male_base/.test(name));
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
    for (let y = 30; y < 44; y += 4) for (let z = -26; z < -8; z += 2) {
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
  await t.test('a stretched lobe has a hole right through, in a whole band of skin', () => {
    for (const hole of [6, 24]) {
      const human = assembleHuman(base, recipe, { plugins: [earShape({ prominence: .4, stretched: { l: hole, r: hole } })] });
      human.root.updateMatrixWorld(true);
      for (const [level, side] of [[0, 'l'], [0, 'r'], [1, 'l']]) {
        const band = human.lod[level].find(mesh => mesh.name === 'LOD' + level + '_ear_lobe_' + side), { centre, axis, up, width, height } = band.userData.hole, turn = band.matrixWorld;
        const at = new Vector3(...centre).applyMatrix4(turn), way = new Vector3(...axis).transformDirection(turn), high = new Vector3(...up).transformDirection(turn), flat = high.clone().cross(way);
        for (let k = 0; k < 12; k++) {
          const a = k * Math.PI / 6, edge = 1 / Math.hypot(Math.cos(a) / height, Math.sin(a) / width) / 2;
          const out = high.clone().multiplyScalar(Math.cos(a)).addScaledVector(flat, Math.sin(a));
          // Nothing stands in the hole within the thickness of an ear, and skin all round it.
          // The edge of an empty one wavers by up to seven per cent, and the skin under a wide one is only 1.6 mm high.
          const met = share => through(human, level, at.clone().addScaledVector(out, share).addScaledVector(way, .012), way.clone().negate()).filter(d => d < 15.5);
          assert.equal(met(edge * .9).length, 0, [hole, level, side, k, 'open'].join());
          assert.ok([.95, 1, 1.07].some(part => met(edge * part + .0012).length > 0), [hole, level, side, k, 'skin'].join());
        }
      }
      human.dispose();
    }
  });
  await t.test('the band of a stretched lobe gets what cold, sweat and the sun bring to the skin', () => {
    const human = assembleHuman(base, { ...recipe, level: 'live' }, { plugins: [earShape({ stretched: { l: 10 } }), cold(), sweating(), sunburn({ clothing: [] })] });
    const pairs = [0, 1].map(level => [human.lod[level].find(mesh => mesh.material.name === 'Human_skin'), human.lod[level].find(mesh => mesh.name === 'LOD' + level + '_ear_lobe_l')]), own = ['position', 'normal', 'skinIndex', 'skinWeight'];
    const read = mesh => Object.entries(mesh.geometry.attributes).filter(([name]) => !own.includes(name)).map(([name, { array, itemSize }]) => [name, array instanceof Uint32Array, itemSize].join()).sort();
    const pale = pairs[1][1].geometry.attributes.color.array.slice();
    human.setPose({ cold: .8, sweat: { level: .8 }, sunburn: { dose: 14, days: 1 } });
    for (const [skin, band] of pairs) {
      assert.deepEqual(read(band), read(skin));
      assert.equal(band.material.customProgramCacheKey(), skin.material.customProgramCacheKey());
      assert.equal(band.material.version, skin.material.version);
    }
    const { color } = pairs[1][1].geometry.attributes, burnt = pairs[0].map(mesh => {
      const { sun } = skinFields(mesh);
      return Math.max(...Array.from({ length: sun.count }, (_, i) => sun.get(i)).filter((v, i) => i % 7 === 0));
    });
    assert.ok(burnt[1] > .1 && burnt[1] <= burnt[0] + .01, burnt.join());
    assert.ok(color.array.some((v, i) => i % 3 === 1 && v < .95 * pale[i]));
    human.setPose({});
    for (const { sun } of pairs[0].map(skinFields)) for (let i = 0; i < sun.count; i++) assert.ok(!sun.get(i) && !sun.get(i, 1) && !sun.get(i, 3));
    assert.ok(pairs[1][1].geometry.attributes.color.array.every((v, i) => Math.abs(v - pale[i]) < 1e-6));
    human.dispose();
  });
  await t.test('a stud sits on the lobe wherever that is', () => {
    for (const shape of [{ lobe: -1 }, { lobe: 1 }, { prominence: 1 }]) {
      const human = assembleHuman(base, { hair: null, accessories: ['stud'] }, { plugins: [earShape(shape)] }), skin = human.lod[0].filter(mesh => mesh.material.name === 'Human_skin' || mesh.userData.flesh);
      const jewel = [...new Set(human.lod[0])].filter(mesh => mesh.parent === human.socket('ear_l'));
      assert.ok(jewel.length, JSON.stringify(shape));
      // The stone, not the pin that goes through the lobe.
      const middle = new Box3().setFromObject(jewel.at(-1)).getCenter(new Vector3()), hit = new Raycaster(middle.clone().add(new Vector3(.03, 0, 0)), new Vector3(-1, 0, 0)).intersectObjects(skin, false)[0];
      assert.ok(hit && Math.abs(hit.distance - .03) < .004, JSON.stringify(shape) + ' ' + hit?.distance);
      human.dispose();
    }
  });
  await t.test('glasses and hair find attached and prominent ears', () => {
    const human = assembleHuman(base, { ...recipe, hair: { id: 'short', color: '#2a1d16' }, accessories: ['glasses'] }, { plugins: [earShape({ lobe: -1, prominence: 1 })] });
    human.setLOD(1);
    human.setLOD(0);
    human.dispose();
  });
});
