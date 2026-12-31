// A face laughs, speaks and blinks at once, on every shape and height. The
// shapes of the eyes, the cheeks and the mouth come from separate builder
// steps and overlap here.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { articulate, planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';
import { frontView } from './support/front.mjs';
import { band, body, depth, named, surface } from './support/mouth.mjs';

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : [];
const people = [
  { heightScale: .9 }, { heightScale: 1.12, morphs: { face_narrow: 1 } }, { morphs: { face_soft: 1, body_fat_soft: 1, height_delta: -1 } },
  { age: 75, heightScale: 1.05, morphs: { face_narrow: .5, height_delta: 1 } },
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
      // Further in than this the lining of the cheek is out of sight.
      const through = depth(band(human, -12, 12), surface(teeth)) / human.root.scale.x;
      assert.ok(through < .6, `lips ${through} mm inside the teeth: ${label}`);
    }
    human.dispose();
  }
});

// Skin that lets go of the corner of the mouth too early turns over and shows
// as a dark hook above the lip.
for (const file of files) test(file + ' keeps the skin beside a smiling mouth right side out', async () => {
  const { geometry, morphTargetDictionary: names } = body(assembleHuman(await loadHuman(join(folder, file))));
  const { position, uv1 } = geometry.attributes, { array } = geometry.index, rest = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
  const out = i => Math.hypot(4 * uv1.getX(i) - 2, 2 - 4 * uv1.getY(i)), line = rest.filter((_, i) => Math.abs(out(i) - 1) < .03);
  const corner = line.reduce((a, b) => b.x > a.x ? b : a);
  for (const name of ['smile', 'expr_smile_duchenne', 'expr_smile_social_l']) {
    const moved = geometry.morphAttributes.position[names[name]];
    let near = 0, turned = 0;
    for (let k = 0; k < array.length; k += 3) {
      const face = [array[k], array[k + 1], array[k + 2]];
      if (!face.every(i => out(i) > 1.02 && rest[i].distanceTo(corner) < .012)) continue;
      const still = new Triangle(...face.map(i => rest[i])), flat = still.getNormal(new Vector3());
      const smiling = new Triangle(...face.map(i => new Vector3().fromBufferAttribute(moved, i).add(rest[i]))).getNormal(new Vector3());
      near++;
      if (flat.dot(smiling) < 0) turned += 1e6 * still.getArea();
    }
    // The finer lip has triangles a quarter of a millimetre wide, of which one on edge shows to nobody.
    assert.ok(near > 100 && turned < .1, `${turned} mm² turned over by ${name}`);
  }
});
