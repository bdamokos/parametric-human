// The solid backing of long hair stays behind its strands while they move.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MathUtils } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers/hair-physics';
import { backingShown } from './support/hair-view.mjs';
import { relaxed } from './support/worn.mjs';

const folder = process.env.HUMAN_BASES, files = (folder ? await readdir(folder) : []).filter(file => file.endsWith('_base.glb'));

// Straight hair on the broad shoulders and tied hair over loose: the two that
// gather their backing most.
for (const file of files) for (const hair of file.startsWith('male') ? ['long'] : ['half_up']) {
  test(file + ' the backing of ' + hair + ' stays behind the strands as the head turns', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { hair: { id: hair, color: '#e8cf96' }, wardrobe: ['basic_top'] }), physics = createHairPhysics(human);
    for (const head of [{}, { yaw: 60, pitch: 10 }, { pitch: 30 }]) {
      human.setPose({ surfaceY: 0, joints: { ...relaxed, head } });
      physics.settle();
      for (let i = 0; i < 60; i++) physics.step(1 / 60);
      const from = 200 * MathUtils.DEG2RAD, { dark, shown } = backingShown(human, from), flat = backingShown(human, from, { depth: () => 0 }).shown, where = JSON.stringify(head);
      // Half a percent, scattered over the hair, already reads as tears.
      assert.ok(dark < .002, where + ' shows dark backing on ' + (100 * dark).toFixed(2) + '% of the hair');
      // Drawn where it lies, it would cut through the strands. Where hardly any
      // shows either way, there is nothing to hold back.
      assert.ok(shown < Math.max(.005, .8 * flat), where + ' shows the backing on ' + (100 * shown).toFixed(2) + '% of the hair, ' + (100 * flat).toFixed(2) + '% if it were not drawn deeper');
    }
    physics.dispose();
    human.dispose();
  });
}
