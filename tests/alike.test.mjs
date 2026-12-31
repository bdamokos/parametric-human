// A double and the full figure that takes its place show the same head.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { bakePerson, crowdLevels } from 'parametric-human/crowd';
import { loadHuman } from 'parametric-human/node';
import { apart, doubleViews, figureViews, headOf, sides } from './support/alike.mjs';
import { check } from './support/known.mjs';

// The largest differences of 255 that each may show: in the mean colour of all
// its hair, and in patches of 15 mm.
// The bun has bare skin below it: at the nape the few triangles of the double end
// a millimetre or two beside the hairline.
const styles = { bun: [5, 17], side_part: [5, 12], bob: [9, 30], ponytail: [18, 36] };
const folder = process.env.HUMAN_BASES, frame = { pixel: .0025, wide: 160, tall: 200 };

// Fails when the bake loses a bun, a tail or a parting, cuts the ends of hair
// short, or gives hair another colour or sheen, such as that of the ear beside
// it, so that hair would change while the figure takes over.
test('hair has the same outline and the same colours in a double as in its full figure', { skip: !folder }, async t => {
  const source = await loadHuman(join(folder, 'female_base.glb')), seen = Object.entries(styles).map(([id, [tone, patch]]) => {
    const human = assembleHuman(source, { hair: { id, color: '#3a2418' }, wardrobe: ['cable_sweater'], level: 'live' }), meshes = headOf(human), middle = human.bones.head.getWorldPosition(new Vector3());
    middle.y -= .03;
    const { levels: [double] } = bakePerson(human, { meshes, levels: [{ ...crowdLevels[0], triangles: 1800, texels: 256 }] });
    // How much light the crown returns beside its colour, from 0 to 1.
    const crown = double.position.reduce((top, y, i) => (i % 3 === 1 && y > double.position[top] ? i : top), 1), shine = double.surface[4 * Math.floor(crown / 3) + 2] / 255;
    const views = { shine, id, tone, patch, full: figureViews(human, middle, frame, meshes), double: doubleViews(double, middle, frame) };
    human.dispose();
    return views;
  });
  for (const { shine, id, tone, patch, full, double } of seen) {
    for (const side of Object.keys(sides)) {
      const off = apart(full[side], double[side]), told = `${id} from the ${side}: ${JSON.stringify(off)}`;
      assert.ok(off.stray < .015, told);
      await check(t, off.tone < tone && off.patch < patch, told);
    }
    // A plain surface would lay a grey sky over dark hair.
    assert.ok(shine > .2 && shine < .4, `${id} shines like ${shine} of a plain surface`);
  }
  // The same measure tells one style from another.
  const [bun, parted, , tail] = seen;
  assert.ok(apart(bun.full.left, parted.double.left).stray > .02, 'a bun is missed');
  assert.ok(apart(tail.full.left, parted.double.left).stray > .02, 'a tail is missed');
});
