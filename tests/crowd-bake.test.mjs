import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { packPeople, unpackPeople } from 'parametric-human/crowd';

const script = fileURLToPath(new URL('../scripts/ladder/bake-crowd.mjs', import.meta.url));
const run = (...args) => promisify(execFile)(process.execPath, [script, ...args]);

test('crowd bake resumes in list order and publishes only a complete file', { skip: !process.env.HUMAN_BASES, timeout: 600_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'crowd-bake-'));
  try {
    const input = join(dir, 'people.json'), out = join(dir, 'people.bin'), parts = join(dir, 'parts'), recipes = join(dir, 'fitted.json');
    const list = [
      { base: 'female', name: 'zara', recipe: { wardrobe: ['hoodie', 'jeans', 'runner'] } },
      { base: 'female', name: 'alba', recipe: { wardrobe: ['oxford_shirt', 'chinos', 'derby'] } },
    ];
    await writeFile(input, JSON.stringify(list));
    const bake = (workers = '2') => run(input, out, workers, '--resume', parts, '--recipes', recipes);
    await bake();
    const first = await readFile(out), people = unpackPeople(first);
    assert.deepEqual(people.map(person => person.name), ['zara', 'alba']);
    assert.deepEqual(first, Buffer.from(packPeople(people)));
    assert.deepEqual(JSON.parse(await readFile(recipes, 'utf8')), list);

    assert.match((await bake('1')).stdout, /2\/2 people already baked/);
    assert.deepEqual(await readFile(out), first);
    await writeFile(join(parts, '1.bin'), 'interrupted packet');
    const repaired = await bake('1');
    assert.match(repaired.stdout, /1\/2 people already baked/);
    assert.match(repaired.stderr, /alba: rebaking invalid checkpoint/);
    assert.deepEqual(await readFile(out), first);

    await writeFile(input, JSON.stringify(list.toReversed()));
    await assert.rejects(bake(), /Checkpoint belongs to another bake/);
    await writeFile(input, JSON.stringify([{ ...list[0], recipe: { heightScale: -1 } }]));
    await assert.rejects(run(input, out, '1'), /zara:.*heightScale/);
    assert.deepEqual(await readFile(out), first);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
