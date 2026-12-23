// A face laughs, speaks and blinks at once, on every shape and height. The
// shapes of the eyes, the cheeks and the mouth come from separate builder
// steps and overlap here.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { articulate, planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';
import { frontView } from './support/front.mjs';
import { band, depth, named, surface } from './support/mouth.mjs';

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : [];
const people = [
  { heightScale: .9 }, { heightScale: 1.12, morphs: { face_narrow: 1 } }, { morphs: { face_soft: 1, body_fat_soft: 1, height_delta: -1 } },
  { heightScale: 1.05, morphs: { face_narrow: .5, height_delta: 1, adult_age: 1 } },
];
const { expressions: laugh } = sampleFacialExpression(planFacialExpression('belly_laugh', 1), 1.6);
const smile = { expr_smile_duchenne: 1 };
const moments = { smile: { morphs: smile }, laugh: { morphs: laugh }, I: articulate({ I: 1 }, smile), U: articulate({ U: 1 }, smile), FF: articulate({ FF: 1 }, laugh), aa: articulate({ aa: 1 }, smile) };

for (const file of files) test(file + ' laughs, speaks and blinks at once', async () => {
  const base = await loadHuman(join(folder, file));
  for (const recipe of people) {
    const human = assembleHuman(base, recipe), teeth = named(human, 'LOD0_teeth');
    for (const [name, pose] of Object.entries(moments)) {
      const label = JSON.stringify([recipe, name]);
      human.setPose({ ...pose, morphs: { ...pose.morphs, blink: 1 } });
      for (const side of ['l', 'r']) {
        const { eyeball, backs } = frontView(human, 0, side);
        assert.ok(eyeball < 1 && backs < 3, `${eyeball} mm² of an eye behind shut lids, ${backs} of their backs: ${label}`);
      }
      if (!teeth) continue;
      const through = depth(band(human, -20, 12), surface(teeth)) / human.root.scale.x;
      assert.ok(through < .6, `lips ${through} mm inside the teeth: ${label}`);
    }
    human.dispose();
  }
});
