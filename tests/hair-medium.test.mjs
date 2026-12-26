import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { hairSuite, identities } from './support/catalog.mjs';
import { cover } from './support/cover.mjs';
import { pieces } from './support/loose.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = ['french_bob', 'wavy_bob', 'lob', 'shag', 'shoulder_layers', 'curtain_bangs'];
hairSuite(ids);

// On coarse locks a taper that lasts a whole segment leaves a sawtooth
// outline. Check how much of each cut is still there 3 mm from its tip.
test('a blunt bob keeps a broad hem at both crowd distances', () => {
  const base = syntheticHuman();
  for (const hair of ['lob', 'french_bob']) {
    const human = assembleHuman(base, { hair, level: 'crowd' });
    human.root.updateMatrixWorld(true);
    for (const lod of human.lod) {
      const locks = lod.filter(mesh => mesh.userData.hair).flatMap(pieces);
      const broad = locks.filter(faces => {
        const points = [...new Set(faces.flat())];
        const bottom = Math.min(...points.map(p => p.y));
        const ends = points.filter(p => p.y < bottom + .003);
        return ends.some(a => ends.some(b => a.distanceTo(b) > .006));
      });
      assert.ok(broad.length > .6 * locks.length, hair + ' has ' + broad.length + ' broad ends out of ' + locks.length);
    }
    human.dispose();
  }
});

// A cap that sits above the lengths makes a dark shelf around the head.
// Look in from above the ears and behind, clear of the deliberate part.
test('the lengths cover the crown of a crowd bob', () => {
  const base = syntheticHuman(), ray = new Raycaster();
  for (const hair of ['lob', 'french_bob']) {
    const human = assembleHuman(base, { hair, level: 'crowd' });
    human.root.updateMatrixWorld(true);
    for (const lod of human.lod) {
      const meshes = lod.filter(mesh => mesh.material.name.startsWith('Hair_'));
      const { centre } = meshes[0].userData.groom;
      let covered = 0, samples = 0;
      for (const side of [-1, 1]) for (const turn of [1.32, 1.64, 1.96, 2.28, 2.6]) {
        for (const elevation of [.3, .55, .8, 1.05]) {
          const out = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - elevation, side * turn);
          ray.set(centre.clone().addScaledVector(out, .3), out.negate());
          if (ray.intersectObjects(meshes, false)[0]?.object.userData.hair) covered++;
          samples++;
        }
      }
      assert.ok(covered >= .95 * samples, hair + ' covers ' + covered + ' of ' + samples + ' points');
    }
    human.dispose();
  }
});

// A lock built outside the kit, or cards without a guide, would stay rigid
// while the rest of the style swings.
test('medium styles hang every free vertex from a few guide chains', () => {
  const base = syntheticHuman();
  for (const id of ids) {
    const human = assembleHuman(base, { hair: id });
    for (const level of [0, 1]) {
      const lengths = human.lod[level].filter(m => m.userData.hair);
      assert.equal(lengths.length, 2, id + ' needs a backing and cards in the lengths');
      for (const mesh of lengths) {
        const { guides, style } = mesh.userData.hair, { index, along } = mesh.geometry.userData.guide;
        assert.equal(style, id);
        assert.ok(guides.length > 3 && guides.length <= 16, id + ' has ' + guides.length + ' guides');
        assert.ok(guides.flat(2).every(Number.isFinite));
        assert.equal(index.length, mesh.geometry.attributes.position.count);
        assert.ok(index.every(i => i >= 0 && i < guides.length), id + ' leaves free vertices without a guide');
        assert.ok(along.every(t => t >= 0 && t <= 1));
        // Chains run from the roots down to the tips.
        for (const chain of guides) assert.ok(chain[0][1] > chain.at(-1)[1] + .03, id);
      }
    }
    human.dispose();
  }
});

// Lengths are cut to the chin and shoulders measured on each figure. A wrong
// landmark would leave a bob on the shoulders or a lob at the jaw.
const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' medium styles end between the jaw and the shoulders they were cut for', async () => {
    const base = await loadHuman(join(folder, file));
    // The jaw styles and the shoulder styles each have their own landmark.
    const atJaw = id => ['french_bob', 'wavy_bob'].includes(id);
    const figures = [true, false].flatMap(short => cover({ id: ids.filter(id => atJaw(id) === short), identity: identities }));
    for (const { id, identity } of figures) {
      const human = assembleHuman(base, { hair: id, ...identity });
      const height = name => human.bones[name].getWorldPosition(new Vector3()).y, p = new Vector3();
      let hem = Infinity;
      for (const mesh of human.lod[0].filter(m => m.material.name.startsWith('Hair_'))) {
        for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
          hem = Math.min(hem, mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y);
        }
      }
      // The hem as a share of the way from the head joint down to the shoulder joints.
      const share = (height('head') - hem) / (height('head') - height('upperarm_l'));
      const [least, most] = atJaw(id) ? [.25, .55] : [.5, .92];
      assert.ok(share > least && share < most, [id, JSON.stringify(identity), 'hem at', share.toFixed(2)].join(' '));
      human.dispose();
    }
  });
}
