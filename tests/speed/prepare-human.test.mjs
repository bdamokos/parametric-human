import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { prepareHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { slowness, spent } from '../support/work.mjs';

const folder = process.env.HUMAN_BASES, file = folder && join(folder, 'female_base.glb');
const missing = folder ? await access(file).then(() => false, () => 'no female base in HUMAN_BASES') : 'set HUMAN_BASES to a folder of generated bases';

// Catches a part that is made in one long go again, also one that only the
// first figure of a page needs: a page that shows others meanwhile then stands
// still for as long.
test('a dressed figure is assembled in steps that hardly hold up a picture', { skip: missing }, async t => {
  const real = await loadHuman(file), dressed = { hair: 'bob', wardrobe: ['oxford_shirt', 'blazer', 'jeans', 'derby'], accessories: ['glasses'] };
  const all = [];
  let some = [], from;
  // How fast the machine is may change on the way.
  const note = () => {
    const slow = slowness();
    for (const ms of some) all.push(ms / slow);
    some = [];
  };
  const human = await prepareHuman(real, dressed, { budget: 1e-9, async wait() {
    if (from && some.push(spent() - from) === 100) note();
    await new Promise(setImmediate);
    from = spent();
  } });
  note();
  human.dispose();
  all.sort((a, b) => b - a);
  const together = all.reduce((sum, ms) => sum + ms, 0), late = all.reduce((sum, ms) => sum + Math.max(0, ms - 16), 0);
  t.diagnostic(`${all.length} steps, ${together.toFixed(0)} ms, the longest ${all.slice(0, 5).map(ms => ms.toFixed(0)).join(', ')}, ${late.toFixed(0)} ms beyond a picture`);
  assert.ok(late < 1000, late.toFixed(0) + ' ms beyond a picture');
  assert.ok(all[0] < 100, all[0].toFixed(0) + ' ms in one step');
});
