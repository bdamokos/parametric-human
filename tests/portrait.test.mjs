import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, definePlugin } from 'parametric-human';
import { earShape } from 'parametric-human/ears';
import { eyeConditions } from 'parametric-human/eyes/conditions';
import { babyHairs } from 'parametric-human/hair/hairline';
import { handDetails } from 'parametric-human/hands/wear';
import { braces } from 'parametric-human/mouth/braces';
import { dentition } from 'parametric-human/mouth/dentition';
import { loadHuman } from 'parametric-human/node';
import { crying } from 'parametric-human/tears';
import { lostAt } from '../src/hair/ageing.mjs';
import { lineOf, scalp } from '../src/hair/kit.mjs';

const bases = process.env.HUMAN_BASES ?? 'build';
const all = () => ({
  teeth: dentition({ shade: 'A3', crowding: .6, seed: 4, missing: [24], retainer: 'lower' }), braces: braces({ ties: ['#2f7fd0'] }),
  eyes: eyeConditions({ heterochromia: { eye: 'l', irisHex: '#6f93b5' }, strabismus: { eye: 'l', yaw: 8 }, ptosis: { eye: 'r', amount: .4 }, bloodshot: .5, circles: .7 }),
  tears: crying(), ears: earShape({ prominence: .6, stretched: { l: 12, plug: 'tunnel' } }), hands: handDetails({ arthritis: .6, calluses: { palm: 1 } }), hairs: babyHairs(),
});

// The parts share the skin, the mouth and the eyes, and each was made alone.
for (const family of ['female', 'male']) test(family + ': one person can have all of the portrait details, in any order', async t => {
  const base = await loadHuman(bases + '/' + family + '_base.glb').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!base) return t.skip('needs the bases');
  const recipe = { age: 72, hair: { id: 'ponytail', color: '#6d4630' }, nails: { bitten: { index_l: 1 } } }, entry = { morphs: { expr_smile_duchenne: .6, jaw_open: .15 }, tears: { level: 1, time: 2.4 } };
  const shapes = [], { teeth, braces: metal, ...rest } = all();
  // Braces go on the teeth that are there, so those come first.
  for (const plugins of [Object.values(all()), [...Object.values(rest).reverse(), teeth, metal]]) {
    const h = assembleHuman(base, recipe, { plugins });
    h.setPose(entry);
    h.root.updateMatrixWorld(true);
    let points = 0;
    for (const mesh of new Set(h.lod.flat())) for (const [name, { array }] of Object.entries(mesh.geometry.attributes)) {
      assert.ok(array.every(Number.isFinite), mesh.name + ' ' + name);
      // Where the fine hairs land is up to chance, and that starts from the skin as each plugin finds it.
      if (name === 'position' && !/baby/.test(mesh.name)) points += array.length;
      if (mesh.isMesh) assert.ok(Object.keys(mesh.geometry.attributes).length <= 16, mesh.name + ' has too many attributes');
    }
    shapes.push([points, h.lod.flat().map(mesh => mesh.name).sort()]);
    h.dispose();
  }
  assert.deepEqual(shapes[1], shapes[0]);
  // The base is as it was.
  const plain = assembleHuman(base, { hair: { id: 'short' } });
  assert.ok(!plain.lod.flat().some(mesh => /brace|retainer|lobe|baby/i.test(mesh.name)));
  plain.dispose();
});

// Age brings the head forward and down, and takes a man's hairline back. The fine
// hairs belong where the hair ends on that head, not on the forehead below it.
for (const [family, hair] of [['female', 'ponytail'], ['male', 'short']]) test(family + ': baby hairs grow at the hairline that is left at 59', async t => {
  const base = await loadHuman(bases + '/' + family + '_base.glb').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!base) return t.skip('needs the bases');
  for (const level of ['live', 'preview']) {
    let fit;
    const measure = definePlugin({ id: 'test/scalp', install({ figure }) { fit = scalp(figure); } });
    const h = assembleHuman(base, { level, age: 59, hair: { id: hair } }, { plugins: [babyHairs(), measure] });
    const { userData: { strands: { steps, sides } }, attributes: { position } } = h.lod[0].find(mesh => mesh.name === 'LOD0_baby_hairs').geometry;
    const line = lineOf(h.meta), above = [], lost = [], d = new Vector3(), corner = new Vector3();
    for (let i = 0; i < position.count; i += (steps + 1) * sides) {
      d.set(0, 0, 0);
      for (let j = 0; j < sides; j++) d.add(corner.fromBufferAttribute(position, i + j));
      d.divideScalar(sides).sub(fit.origin).multiplyScalar(1000).sub(fit.centre).divide(fit.radii).normalize();
      const angle = Math.atan2(d.x, d.z);
      if (Math.abs(angle) > .6) continue;
      above.push((d.y - line(angle)) * fit.radii.y);
      lost.push(lostAt(d, h.years.thinning, family === 'male', line));
    }
    const at = (list, share) => list.sort((a, b) => a - b)[Math.floor(share * (list.length - 1))], [low, middle, high] = [.05, .5, .95].map(share => at(above, share));
    const found = level + ': ' + [low, middle, high].map(x => x.toFixed(1)).join(', ') + ' mm above the line of a young head, ' + at(lost, .5).toFixed(2) + ' lost';
    assert.ok(above.length > 200, level + ': ' + above.length + ' hairs over the forehead');
    // A woman keeps her line. A man's has gone back by more than a centimetre, unevenly.
    if (family === 'female') assert.ok(low > -8 && Math.abs(middle) < 5 && high < 12, found);
    else assert.ok(low > 3 && middle > 10 && high < 35 && at(lost, .5) < .6, found);
    h.dispose();
  }
});
