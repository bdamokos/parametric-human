import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BackSide, Scene } from 'three';
import { assembleHuman, createStudioLights, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { jewellery } from 'parametric-human/examples/jewellery';
import { drawnMaterial, eachSurface } from '../scripts/studio/surfaces.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { skinFields } from '../src/skin/fields.mjs';

test('a jewellery set respects a watch or custom stud already on the recipe', () => {
  const accessories = Object.freeze(['watch', { id: 'stud', color: '#6600cc' }]);
  const h = assembleHuman(syntheticHuman(), { accessories }, { plugins: [jewellery()] });
  const ids = [...h.plugins.keys()].filter(id => id.startsWith('accessories/'));
  assert.ok(ids.includes('accessories/ring@finger_ring_l') && ids.includes('accessories/stud@ear_r'));
  assert.ok(ids.includes('accessories/watch@wrist_l') && !ids.some(id => id.includes('bracelet')));
  assert.equal(ids.length, 4);
  h.dispose();
});

test('studio lighting owns its shadow maps and leaves scene lighting intact on removal', () => {
  const scene = new Scene(), rig = createStudioLights();
  scene.add(rig);
  const key = rig.getObjectByName('Key');
  assert.ok(key.castShadow && key.target.parent === rig);
  let released = 0;
  key.shadow.map = { dispose() { released++; } };
  rig.dispose();
  assert.ok(!scene.children.length && released === 1);
});

// Double-sided skin that casts from its lit side draws contour rings on the
// face under any shadow-casting light.
const folder = process.env.HUMAN_BASES;
if (folder) test('skin casts shadows from the side away from the light', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  for (const quality of ['crowd', 'live', 'preview']) {
    const h = assembleHuman(base, { level: quality });
    for (const level of h.lod) assert.equal(level.find(m => m.material.name === 'Human_skin').material.shadowSide, BackSide);
    h.dispose();
  }
});

if (folder) test('a held pose refines only new skin samples and unwinds on resume', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  const pose = { joints: { elbow_l: { flex: 85 }, shoulder_l: { raise: 130 } }, morphs: { smile: .5 } };
  const h = assembleHuman(base, { level: 'preview', wardrobe: ['basic_top', 'trousers'], pose });
  const body = h.lod[0].find(m => m.name === 'LOD0_body');
  const g = body.geometry, original = base.scene.getObjectByName('LOD0_body').geometry;
  const { position, color } = g.attributes, { thin } = skinFields(g);
  const rest = position.array.slice(), colors = color?.array.slice();
  // Hair and jewellery are fitted to the whole skin, also where clothes hide it.
  const whole = new Set(g.userData.fullIndex.array);
  assert.ok(g.userData.fullIndex.count > g.index.count && original.index.array.every(i => whole.has(i)));
  assert.ok(fittedPositions(body).every(Number.isFinite));
  assert.ok(h.refinePaused());
  assert.deepEqual(position.array.subarray(0, original.attributes.position.array.length), rest.subarray(0, original.attributes.position.array.length));
  assert.ok(position.array.some((v, i) => Math.abs(v - rest[i]) > 1e-5));
  const once = position.array.slice();
  h.refinePaused();
  assert.deepEqual(position.array, once);
  if (thin) {
    // Fingertips and ears let light through, and folded skin darkens where it touches.
    const through = Array.from({ length: thin.count }, (_, i) => thin.get(i));
    assert.ok(through.some(v => v > .75) && through.some(v => v < .05));
    assert.ok(color.array.some((v, i) => v < colors[i] - .01));
  }
  h.setPose(pose);
  assert.deepEqual(position.array, rest);
  if (colors) assert.deepEqual(color.array, colors);
  h.setLOD(1);
  assert.equal(h.refinePaused(), false);
  h.dispose();
  assert.ok(!skinFields(original).thin);
});

if (folder) test('the studio renderer knows every value of the surfaces it is given, and gets the blush in the picture of the skin', async () => {
  const known = readFileSync(new URL('../scripts/studio/render.py', import.meta.url), 'utf8').match(/^FILM = dict\(([^]*?)\)$/m)[1];
  const h = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { level: 'preview' });
  eachSurface(h, mesh => {
    const { material, film } = drawnMaterial(mesh);
    for (const name of Object.keys(film)) assert.match(known, new RegExp('\\b' + name + '='), material.name + ' has ' + name);
    if (material.name === 'Human_skin') assert.equal(material.map.name, 'Skin_painted');
  });
  h.dispose();
});
