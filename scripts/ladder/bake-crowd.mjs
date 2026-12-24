// Bake a list of recipes into one file for createCrowd, several at a time.
// node scripts/ladder/bake-crowd.mjs people.json people.bin [workers] [close]
// `close` puts a level in front for people who fill the picture.
// people.json: [{ "base": "female", "name": "ada", "recipe": { ... }, "cloth": true }, ...]
// `cloth` is for those who are met as full figures.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { assembleHuman } from '../../src/index.mjs';
import { bakePerson, closeLevel, crowdLevels, packPeople, standClip, unpackPeople, walkClip } from '../../src/crowd/index.mjs';
import { loadHuman } from '../../src/node/index.mjs';

const folder = process.env.HUMAN_BASES ?? 'build';

if (isMainThread) {
  const [, , from, to, workers = 4, close] = process.argv, list = JSON.parse(readFileSync(from, 'utf8')), done = new Array(list.length);
  let next = 0, ready = 0;
  await Promise.all(Array.from({ length: Math.min(+workers, list.length) }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { list, levels: close ? [closeLevel, ...crowdLevels] : crowdLevels } }), give = () => (next < list.length ? worker.postMessage(next++) : worker.postMessage(null));
    worker.on('message', ({ id, bytes, error }) => {
      if (error) console.error(list[id].name ?? id, error);
      else done[id] = bytes;
      console.log(`${++ready}/${list.length}`);
      give();
    });
    worker.on('error', reject);
    worker.on('exit', resolve);
    give();
  })));
  const people = done.filter(Boolean).flatMap(bytes => unpackPeople(bytes));
  writeFileSync(to, packPeople(people));
  console.log(`${people.length} people in ${to}`);
} else {
  const { list, levels } = workerData, bases = {};
  parentPort.on('message', async id => {
    if (id === null) return process.exit();
    try {
      const { base, name = 'person_' + id, recipe, cloth } = list[id], human = assembleHuman(bases[base] ??= await loadHuman(join(folder, base + '_base.glb')), { ...recipe, name, level: 'live' });
      const bytes = packPeople([bakePerson(human, { name, levels, cloth, clips: { walk: walkClip, stand: standClip } })]);
      human.dispose();
      parentPort.postMessage({ id, bytes });
    } catch (error) { parentPort.postMessage({ id, error: error.stack }); }
  });
}
