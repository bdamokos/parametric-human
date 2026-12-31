// Tights and leggings under a top with nothing else over them.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planSitting } from 'parametric-human/solvers';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';
import { eye } from './support/eye.mjs';

const folder = process.env.HUMAN_BASES, step = .003;
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const poses = { standing: () => ({}), 'arms up': () => ({ joints: both('shoulder', { raise: 165 }) }), seated: figure => planSitting(figure, { seat: .45, seed: 3 }).pose };

// Rays that go in between the hem of the top and the leggings, and meet the other side of the body from within.
function holes(view) {
  const within = key => view.has(key) && !view.get(key).outer && view.get(key).mesh.material.side !== 2;
  let count = 0;
  for (const [key, { mesh }] of view) {
    if (mesh.material.name !== 'Garment_top' || !within(key - 1)) continue;
    let end = key - 1;
    while (within(end)) end--;
    if (view.get(end)?.mesh.material.name.startsWith('Garment_legwear')) count += key - 1 - end;
  }
  return count;
}

// Fault: a plain top ends at the waist and the knit ended 9 mm below it, so that a strip of bare skin went round the body.
// Behind the hem at the back of a man there was not even skin, and one saw through him.
test('no skin shows between a top and the leggings under it', { skip: !folder }, async () => {
  registerLegwear();
  for (const family of ['female', 'male']) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const wardrobe of [['basic_top', 'leggings'], ['long_sleeve', 'opaque_tights']]) {
      const figure = assembleHuman(base, { level: 'live', wardrobe }), { bones, boneInverses } = figure.skeleton;
      const waist = boneInverses[bones.indexOf(figure.bones.spine_01)].clone().invert().elements[13];
      for (const [name, pose] of Object.entries(poses)) for (const level of [0, 1]) {
        figure.setPose({});
        figure.setLOD(level);
        figure.setPose(pose(figure));
        figure.root.updateMatrixWorld(true);
        const shown = figure.lod[level].filter(({ material }) => /^(Human_skin|Garment_)/.test(material.name)), body = shown.find(({ material }) => material.name === 'Human_skin');
        const { position, skinIndex } = body.geometry.attributes, trunk = i => Math.abs(position.getY(i) - waist) < .07 && /^(pelvis|spine)/.test(bones[skinIndex.getX(i)].name);
        for (const from of [[0, 0, 1], [0, 0, -1], [1, 0, .3], [.3, -.4, 1]]) {
          const view = eye(shown, from, { step }), open = holes(view) * step ** 2 * 1e6;
          assert.ok(open <= 20, `${family}, ${wardrobe}, ${name}, level ${level}: ${Math.round(open)} mm2 of nothing from ${from}`);
          const bare = [...view.values()].filter(({ mesh, id, outer }) => mesh === body && outer && trunk(id)).length * step ** 2 * 1e6;
          assert.ok(bare <= 60, `${family}, ${wardrobe}, ${name}, level ${level}: ${Math.round(bare)} mm2 of skin from ${from}`);
        }
      }
      figure.dispose();
    }
  }
});
