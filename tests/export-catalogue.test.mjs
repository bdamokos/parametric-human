// Every hairstyle, garment and accessory of the library goes through the real
// writers, with all expressions and with film detail. HUMAN_BASES with
// HUMAN_SWEEP repeats it on the built bases.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { USDCParser } from 'three/addons/loaders/usd/USDCParser.js';
import { assembleHuman, contract, library } from 'parametric-human';
import { rigFigure, writeGLB, writeUSDZ } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

const recipes = [...library.hair.ids().map(id => ({ hair: id })), ...library.wardrobe.ids().map(id => ({ wardrobe: [id] })), ...library.accessories.ids().map(id => ({ accessories: [id] }))];
// The pixels don't matter here, only who points at them.
const encodeImage = () => ({ mimeType: 'image/png', bytes: new Uint8Array(4) });

async function writeAll(base, recipe) {
  const human = assembleHuman(base, { ...recipe, level: 'film' });
  try {
    human.setPose({ joints: { shoulder_r: { raise: 70 }, elbow_r: { flex: 60 } } });
    for (const film of [false, true]) {
      const rig = rigFigure(human, { film });
      for (const { name, position, normal, index } of rig.parts) assert.ok(index.length && [position, normal].every(values => values.every(Number.isFinite)), name);
      assert.ok(rig.morphs.every(name => contract.targets.expression.includes(name)), 'only expressions: ' + rig.morphs);
      const glb = await writeGLB(rig, { encodeImage }), json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true))));
      assert.equal(json.meshes.length, rig.parts.length);
      const usdz = await writeUSDZ(rig, { encodeImage }), view = new DataView(usdz.buffer, usdz.byteOffset), start = 30 + view.getUint16(26, true) + view.getUint16(28, true);
      const paths = Object.keys(new USDCParser().parseData(usdz.slice(start, start + view.getUint32(18, true)).buffer).specsByPath);
      assert.equal(paths.filter(path => path.endsWith('.points')).length, rig.parts.length);
    }
  } finally { human.dispose(); }
}

async function sweep(base) {
  const failed = [];
  for (const recipe of recipes) await writeAll(base, recipe).catch(error => failed.push(JSON.stringify(recipe) + ' ' + error.message));
  assert.equal(failed.length, 0, failed.length + ' of ' + recipes.length + ':\n' + failed.join('\n'));
}

test('all ' + recipes.length + ' items of the library export with expressions and film detail', () => sweep(syntheticHuman()));

const bases = process.env.HUMAN_BASES;
for (const sex of ['female', 'male']) test('all items export on the ' + sex + ' base', { skip: !(bases && process.env.HUMAN_SWEEP) && 'set HUMAN_BASES and HUMAN_SWEEP' }, async () => sweep(await loadHuman(join(bases, sex + '_base.glb'))));
