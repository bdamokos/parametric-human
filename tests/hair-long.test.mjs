import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers/hair-physics';
import { catalog } from '../src/hair/long.mjs';
import { hairSuite, poses } from './support/catalog.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = catalog.map(entry => entry.id);
const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

hairSuite(ids);

// A lock without a guide, or bound past the end of one, would stay rigid or
// tear away once a motion solver moves the chains.
test('long hair hangs from a few guide chains that every free vertex follows', () => {
  const base = syntheticHuman();
  for (const id of ids) for (const quality of ['live', 'crowd']) {
    const human = assembleHuman(base, { hair: id, level: quality });
    for (const level of [0, 1]) {
      const free = human.lod[level].filter(mesh => mesh.userData.hair);
      assert.ok(free.length, id + ' needs free lengths');
      for (const mesh of free) {
        const { guides, structure, style } = mesh.userData.hair, { index, along } = mesh.geometry.userData.guide;
        assert.equal(style, id);
        assert.equal(structure, id === 'long_waves' ? 'wavy' : 'straight');
        assert.ok(guides.length > 3 && guides.length <= 20, id + ' has ' + guides.length + ' guides');
        for (const chain of guides) {
          assert.ok(chain.length === 9 && chain.flat().every(Number.isFinite), id);
          assert.ok(chain[8][1] < chain[0][1], id + ' hangs down');
        }
        assert.equal(index.length, mesh.geometry.attributes.position.count);
        assert.ok(index.every(guide => guide >= 0 && guide < guides.length), mesh.name + ' is bound to a guide');
        assert.ok(along.every(t => t >= 0 && t <= 1), mesh.name);
      }
    }
    human.dispose();
  }
});

// Hair that hugs the skin would vanish under a T-shirt, which stands a
// centimetre or two off the back and more off the chest.
for (const file of bases) test(file + ' long hair lies over a plain top', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of ids) {
    const human = assembleHuman(base, { hair: id, level: 'live', wardrobe: ['basic_top'] });
    human.setPose(poses.neutral);
    human.root.updateMatrixWorld(true);
    const cloth = human.lod[0].filter(mesh => mesh.material.name.startsWith('Garment_'));
    const hair = human.lod[0].filter(mesh => mesh.material.name.startsWith('Hair_'));
    const hit = firstCrossing(cloth, hair);
    if (hit) assert.fail([id, hit.meshB.name, 'dips into the top at', hit.point.toArray().map(v => v.toFixed(4))].join(' '));
    human.dispose();
  }
});

const points = (meshes, name) => meshes.filter(mesh => name.test(mesh.material.name)).flatMap(mesh =>
  Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)));

// Locks that part in the air above the shoulder, or hang in front of the chest
// without touching it, look like stiff panels.
for (const file of bases) test(file + ' long hair falls onto the shoulders and lies on the chest', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of [...ids, 'long']) {
    const human = assembleHuman(base, { hair: id, level: 'live', wardrobe: ['basic_top'] });
    human.setPose(poses.neutral);
    human.root.updateMatrixWorld(true);
    const at = name => human.bones[name].getWorldPosition(new Vector3()), neck = at('neck_01'), shoulder = at('upperarm_l');
    const hair = points(human.lod[0], /^Hair_.*_cards$/), cell = .02, grid = new Map();
    const cellOf = p => p.toArray().map(x => Math.floor(x / cell));
    for (const p of points(human.lod[0], /^(Garment_|Human_skin)/)) {
      const key = cellOf(p).join();
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(p);
    }
    const resting = p => {
      const [x, y, z] = cellOf(p);
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) {
        if (grid.get([x + i, y + j, z + k].join())?.some(q => q.distanceTo(p) < .031)) return true;
      }
      return false;
    };
    const chest = hair.filter(p => p.z > neck.z && p.y < shoulder.y - .02 && p.y > shoulder.y - .14);
    const free = chest.filter(p => !resting(p)).length;
    assert.ok(free <= .05 * chest.length, id + ': ' + free + ' of ' + chest.length + ' points hang clear of the upper chest');
    for (const side of [-1, 1]) for (const height of [.06, .09]) {
      const round = hair.filter(p => Math.abs(p.y - neck.y - height) < .02 && side * (p.x - neck.x) > 0)
        .map(p => Math.atan2(side * (p.x - neck.x), p.z - neck.z)).filter(a => a > .6 && a < 2.6);
      const angles = [.6, ...round.sort((a, b) => a - b), 2.6];
      const split = Math.max(...angles.slice(1).map((a, i) => a - angles[i]));
      assert.ok(split < .12, id + ' splits ' + (height * 1000).toFixed(0) + ' mm above the shoulders: ' + split.toFixed(2) + ' rad');
    }
    human.dispose();
  }
});

// The guide of locks in front of the shoulder and locks behind it runs through the
// body. As the hair starts to move it is pushed out to the side, with a lock that stands off.
for (const file of bases) test(file + ' no guide of long hair runs through the shoulders', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of ['long', 'long_layers', 'half_up']) {
    const human = assembleHuman(base, { hair: id, level: 'live', wardrobe: ['basic_top'], pose: poses.neutral }), physics = createHairPhysics(human), { solver, surface } = physics;
    const deepest = Math.min(...Array.from({ length: solver.count }, (_, i) => surface.clearance(...surface.toRest(...solver.targets.slice(3 * i, 3 * i + 3), [0, 0, 0]))));
    assert.ok(deepest > -.045, id + ' has a guide ' + (-1000 * deepest).toFixed(0) + ' mm inside the body');
    physics.dispose();
    human.dispose();
  }
});

// The atlas thins its hairs out over the last third of a card. Stretched over a
// third of long hair that would leave spikes.
test('the ends of long straight hair lie within centimetres of each other', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long' });
  const cards = human.lod[0].find(m => m.name.endsWith('_lengths_cards')), { uv } = cards.geometry.attributes, tips = [];
  const at = i => cards.getVertexPosition(i, new Vector3());
  for (let i = 0, start = 0; i <= uv.count; i++) {
    if (i && i < uv.count && uv.getY(i) >= uv.getY(i - 1)) continue;
    let tip = 0, whole = 0;
    for (let k = start + 1; k < i; k++) {
      if (uv.getY(k) === uv.getY(k - 1)) continue;
      const step = at(k).distanceTo(at(k - 1)), share = (uv.getY(k) - Math.max(.7, uv.getY(k - 1))) / (uv.getY(k) - uv.getY(k - 1));
      whole += step;
      tip += step * Math.max(0, share);
    }
    if (whole > .2 && uv.getY(i - 1) > .95) tips.push(tip);
    start = i;
  }
  tips.sort((a, b) => a - b);
  assert.ok(tips.length > 100, tips.length + ' long cards');
  assert.ok(tips[Math.floor(.9 * tips.length)] < .06, 'nine in ten thin out within ' + (1000 * tips[Math.floor(.9 * tips.length)]).toFixed(0) + ' mm');
  human.dispose();
});
