// Every hairstyle, garment and accessory of the library goes through the real
// writers, with all expressions and with film detail. One figure per hairstyle
// shares out the garments and accessories, and each figure is a test of its
// own, so an edit to one item exports only the figures that wear it.
// HUMAN_BASES with HUMAN_SWEEP repeats it on the built bases.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { USDCParser } from 'three/addons/loaders/usd/USDCParser.js';
import { assembleHuman, contract, library } from 'parametric-human';
import { rigFigure, writeGLB, writeUSDZ } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { catalog } from '../src/accessories/piercings.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { hair, wardrobe, accessories } = library;
const figures = hair.ids().map(id => ({ hair: id, wardrobe: [], accessories: [] }));
// Piercings are measured on a face and a belly, which only the built bases have.
const piercings = catalog.map(({ id }) => id);
accessories.ids().filter(id => !piercings.includes(id)).forEach((id, i) => figures[i % figures.length].accessories.push(id));
for (const id of wardrobe.ids()) {
  const { slots } = wardrobe.get(id), free = figure => !figure.wardrobe.some(other => wardrobe.get(other).slots.some(slot => slots.includes(slot)));
  figures.filter(free).reduce((a, b) => b.wardrobe.length < a.wardrobe.length ? b : a).wardrobe.push(id);
}
// The pixels don't matter here, only who points at them.
const encodeImage = () => ({ mimeType: 'image/png', bytes: new Uint8Array(4) });

const moving = [...contract.targets.expression, ...contract.targets.pose];

async function writeAll(base, recipe) {
  const human = assembleHuman(base, { ...recipe, level: 'film' });
  try {
    human.setPose({ joints: { shoulder_r: { raise: 70 }, elbow_r: { flex: 60 } } });
    for (const film of [false, true]) {
      const rig = rigFigure(human, { film });
      for (const { name, position, normal, index } of rig.parts) assert.ok(index.length && [position, normal].every(values => values.every(Number.isFinite)), name);
      assert.ok(rig.morphs.every(name => moving.includes(name)), 'only expressions and raised arms: ' + rig.morphs);
      const glb = await writeGLB(rig, { encodeImage }), json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true))));
      assert.equal(json.meshes.length, rig.parts.length);
      const usdz = await writeUSDZ(rig, { encodeImage }), view = new DataView(usdz.buffer, usdz.byteOffset), start = 30 + view.getUint16(26, true) + view.getUint16(28, true);
      const paths = Object.keys(new USDCParser().parseData(usdz.slice(start, start + view.getUint32(18, true)).buffer).specsByPath);
      assert.equal(paths.filter(path => path.endsWith('.points')).length, rig.parts.length);
    }
  } finally { human.dispose(); }
}

for (const figure of figures) test('exports ' + Object.values(figure).flat().join(', '), () => writeAll(syntheticHuman(), figure));

for (const [i, sex] of ['female', 'male'].entries()) {
  const worn = piercings.filter((id, k) => k % 2 === i), folder = process.env.HUMAN_BASES;
  test('exports ' + worn.join(', ') + ' on the ' + sex + ' base', { skip: !folder }, async () => writeAll(await loadHuman(join(folder, sex + '_base.glb')), { accessories: worn }));
}

const bases = process.env.HUMAN_SWEEP && process.env.HUMAN_BASES;
for (const sex of bases ? ['female', 'male'] : []) for (const figure of figures) {
  test('exports ' + Object.values(figure).flat().join(', ') + ' on the ' + sex + ' base', async () => writeAll(await loadHuman(join(bases, sex + '_base.glb')), figure));
}
