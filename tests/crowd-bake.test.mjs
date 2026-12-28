import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Group, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { packPeople, unpackPeople } from 'parametric-human/crowd';
import { checkpoint, publish, signature, writePart } from '../scripts/ladder/crowd-checkpoint.mjs';
import { aidedClips, aidedStandClip } from '../scripts/ladder/crowd-recipes.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const script = fileURLToPath(new URL('../scripts/ladder/bake-crowd.mjs', import.meta.url));
const run = promisify(execFile);

test('both hands follow the same pickup walker when walking and waiting', t => {
  const human = assembleHuman(syntheticHuman()), things = [];
  t.after(() => {
    human.dispose();
    for (const thing of things) thing.userData.dispose();
  });
  const { walk, stand } = aidedClips(human, 'walker', things);
  assert.equal(things.length, 1);
  const [frame] = things, { grip, length } = frame.userData.aid.support;
  for (const clip of [walk, stand, walk]) {
    clip.pose(human, clip.duration * .4);
    for (const side of ['l', 'r']) {
      const handle = frame.localToWorld(new Vector3(side === 'l' ? grip.x : -grip.x, length, 0));
      const wrist = human.bones['hand_' + side].getWorldPosition(new Vector3());
      assert.ok(wrist.distanceTo(handle) < .13);
    }
  }
});

test('a waiting pose centres the pelvis with the hand still on its grounded aid', () => {
  const root = new Group(), carrier = new Group(), pelvis = new Group(), hand = new Group(), aid = new Group(), grip = new Group();
  root.add(carrier);
  carrier.add(pelvis);
  pelvis.add(hand);
  aid.add(grip);
  root.position.set(1, .2, -2);
  carrier.rotation.set(.2, .7, -.1);
  carrier.scale.setScalar(.9);
  hand.position.set(.4, .45, .2);
  const at = part => part.getWorldPosition(new Vector3());
  const move = t => {
    pelvis.position.set(.26, .8, -.3 + t);
    const { x, y, z } = at(hand);
    aid.position.set(x, 0, z);
    grip.position.y = y;
  };
  const human = { root, bones: { pelvis } }, stand = aidedStandClip(human, [aid], () => move(0));
  move(0);
  const height = at(pelvis).y;

  for (const t of [0, stand.duration * .8, -.25]) {
    move(3);
    stand.pose(human, t);
    assert.ok(at(pelvis).distanceTo(new Vector3(root.position.x, height, root.position.z)) < 1e-9);
    assert.ok(at(hand).distanceTo(at(grip)) < 1e-9);
    assert.equal(aid.position.y, 0);
  }
});

test('crowd bake resumes in list order and publishes only a complete file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'crowd-bake-'));
  try {
    const input = join(dir, 'people.json'), out = join(dir, 'people.bin'), parts = join(dir, 'parts'), recipes = join(dir, 'fitted.json'), bases = join(dir, 'bases');
    const list = [{ name: 'zara', base: 'female', recipe: { hair: 'short' } }, { name: 'alba', base: 'female', recipe: { hair: 'bun' } }];
    // Distinct payloads and an unaligned byte array exercise the file offsets.
    const packets = list.map(({ name }, i) => packPeople([{ name, color: Uint8Array.of(i, 3, 5), position: Float32Array.of(i, i + 1, i + 2) }]));
    const lines = JSON.stringify(list);
    await mkdir(parts);
    await mkdir(bases);
    await writeFile(input, lines);
    await writeFile(join(bases, 'female_base.glb'), 'A cache hit needs no base loader');
    await writeFile(out, 'previous output');
    checkpoint(parts, signature(lines, bases, ['female'], { close: false, more: false }));

    writePart(parts, 1, packets[1], list[1].recipe);
    assert.throws(() => publish(list, parts, out, recipes), { code: 'ENOENT' });
    assert.equal(await readFile(out, 'utf8'), 'previous output');

    writePart(parts, 0, packets[0], list[0].recipe);
    const bake = () => run(process.execPath, [script, input, out, '1', '--resume', parts, '--recipes', recipes], { env: { ...process.env, HUMAN_BASES: bases } });
    assert.match((await bake()).stdout, /2\/2 people already baked/);
    const first = await readFile(out);
    assert.equal(first.compare(packPeople(packets.flatMap(unpackPeople))), 0);
    assert.deepEqual(JSON.parse(await readFile(recipes, 'utf8')), list);

    await writeFile(input, JSON.stringify(list.toReversed()));
    await assert.rejects(bake(), /Checkpoint belongs to another bake/);
    await writeFile(join(parts, '1.bin'), 'interrupted packet');
    assert.throws(() => publish(list, parts, out, recipes), /Checkpoint checksum/);
    assert.equal((await readFile(out)).compare(first), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
