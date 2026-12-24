import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { hairAfter, hairLosses, readHairLoss, scalpLoss } from '../src/hair/loss.mjs';

const hairline = () => .1;
// Directions spread evenly over the scalp above that hairline.
const scalp = Array.from({ length: 4000 }, (_, i) => {
  const y = 1 - .9 * (i + .5) / 4000, r = Math.sqrt(1 - y * y), a = i * 2.39996;
  return new Vector3(r * Math.sin(a), y, r * Math.cos(a));
});
const share = (given, at = scalp) => {
  const lost = scalpLoss(readHairLoss(given), hairline);
  return lost ? at.reduce((sum, d) => sum + lost(d), 0) / at.length : 0;
};

test('a loss takes its share of the scalp', () => {
  for (const id of ['alopecia_totalis', 'alopecia_universalis', 'chemotherapy']) assert.equal(share(id), 1);
  const patches = [.1, .5, 1].map(strength => share({ id: 'alopecia_areata', strength }));
  assert.ok(patches[0] > .005 && patches[0] < patches[1] && patches[1] < patches[2] && patches[2] < .6, patches.join());
  assert.notEqual(share({ id: 'alopecia_areata', seed: 2 }), patches[1]);
  // Treatment thins the hair at first, and it all grows back.
  const grown = [0, 1, 2, 4].map(months => share({ id: 'chemotherapy', months }));
  assert.deepEqual([...grown].sort((a, b) => b - a), grown);
  assert.equal(grown.at(-1), 0);
  assert.ok(Math.abs(share({ id: 'chemotherapy', strength: .5 }) - .5) < .05);
});

test('traction leaves a fringe before the bare band, and the crown', () => {
  const lost = scalpLoss(readHairLoss({ id: 'traction_alopecia', strength: .8 }), hairline);
  const at = inside => lost(new Vector3(Math.sqrt(1 - (.1 + inside) ** 2) * .8, .1 + inside, Math.sqrt(1 - (.1 + inside) ** 2) * .6));
  assert.ok(at(.005) < .1 && at(.08) > .8 && at(.8) === 0);
});

test('hair is as short as it has grown back, except a wig', () => {
  const hair = { id: 'bob', color: '#4d3025' }, after = months => hairAfter(hair, readHairLoss({ id: 'chemotherapy', months }));
  assert.deepEqual([after(0).id, after(1.2).id, after(3).id, after(6).id], ['shaved', 'shaved', 'buzz', 'bob']);
  // Up to about a half the style stays and thins. Beyond that it is cut to fuzz.
  assert.deepEqual([.4, .7].map(strength => hairAfter(hair, readHairLoss({ id: 'chemotherapy', strength })).id), ['bob', 'shaved']);
  assert.equal(after(3).color, hair.color);
  assert.equal(hairAfter('shaved', readHairLoss({ id: 'chemotherapy', months: 3 })), 'shaved');
  assert.equal(hairAfter({ ...hair, wig: true }, readHairLoss({ id: 'chemotherapy', months: 3 })).id, 'bob');
});

test('a wrong loss names the legal ones', () => {
  assert.throws(() => readHairLoss('baldness'), new RegExp(hairLosses.join(', ')));
  assert.throws(() => readHairLoss({ id: 'alopecia_totalis', months: 2 }), /Unknown hairLoss.months for alopecia_totalis, not one of id, strength, seed/);
  assert.throws(() => readHairLoss({ id: 'chemotherapy', strength: 2 }), /from 0 to 1/);
});

const folder = process.env.HUMAN_BASES;
if (folder) test('all hair goes at every level, and a wig hides it', async () => {
  for (const [family, level] of [['female', 'crowd'], ['male', 'live'], ['female', 'preview']]) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const hairs = recipe => {
      const human = assembleHuman(base, { level, hair: 'short', ...recipe }), names = [];
      let drawn = 0;
      human.root.traverse(o => {
        if (/brow|lash/i.test(o.name + (o.material?.name ?? ''))) names.push(o.name);
        if (/_hair_/.test(o.name)) drawn += o.geometry.index.count;
      });
      human.dispose();
      return { names, drawn };
    };
    const full = hairs({}), none = hairs({ hairLoss: 'alopecia_universalis' });
    assert.ok(full.drawn > 0);
    assert.deepEqual(none, { names: [], drawn: 0 }, family + ' at ' + level);
    // Some of it goes at first, never all at once.
    const some = [.2, .4].map(strength => hairs({ hairLoss: { id: 'chemotherapy', strength } }).drawn);
    assert.ok(some.every(drawn => drawn > .4 * full.drawn), family + ' at ' + level + ' ' + some);
    // From far away a hole in the solid hair would look like broken geometry.
    if (level === 'crowd') for (const id of ['alopecia_areata', 'traction_alopecia']) assert.equal(hairs({ hairLoss: { id, strength: 1 } }).drawn, full.drawn, id);
    assert.equal(hairs({ hairLoss: 'alopecia_totalis', hair: { id: 'short', wig: true } }).drawn, full.drawn);
  }
});

if (folder) test('long hair thins out and stays long', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), point = new Vector3();
  const tips = recipe => {
    const human = assembleHuman(base, { level: 'live', hair: 'bob', ...recipe });
    let low = Infinity;
    for (const mesh of human.lod[0]) if (/_hair_.*_lengths/.test(mesh.name)) {
      const { index, attributes: { position } } = mesh.geometry;
      for (let k = 0; k < index.count; k++) low = Math.min(low, point.fromBufferAttribute(position, index.getX(k)).y);
    }
    human.dispose();
    return low;
  };
  assert.ok(Math.abs(tips({ hairLoss: { id: 'chemotherapy', strength: .4 } }) - tips({})) < .03);
});
