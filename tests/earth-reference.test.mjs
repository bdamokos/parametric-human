import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { earthPhysics, earthWalk } from './support/earth-reference.mjs';

const root = new URL('../', import.meta.url);
const stored = JSON.parse(readFileSync(new URL('./support/earth-reference.json', import.meta.url)));

test('default and explicit Earth both preserve stored cloth, hair, jewellery, tissue and load results', async () => {
  for (const options of [{}, { gravity: 'earth' }]) {
    assert.deepEqual(await earthPhysics(root, options), stored.physics, 'Earth physics from ' + stored.physicsCommit);
  }
});

test('default and explicit Earth both preserve the stored walk after the heel-strike repair', async () => {
  for (const options of [{}, { gravity: 'earth' }]) {
    assert.equal(await earthWalk(root, options), stored.walk, 'Earth walk from ' + stored.walkCommit);
  }
});
