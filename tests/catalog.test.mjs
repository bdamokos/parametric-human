// The catalogs drive pickers and the gallery. A part without an entry would
// be invisible there, and an entry without a part would break them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman, library } from 'parametric-human';
import { accessoryCatalog } from '../src/accessories.mjs';
import { hairCatalog } from '../src/hair.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

test('every hairstyle and accessory has exactly one catalog entry', () => {
  for (const [ids, catalog] of [[library.hair.ids(), hairCatalog], [library.accessories.ids(), accessoryCatalog]]) {
    assert.deepEqual(catalog.map(entry => entry.id).sort(), [...ids].sort());
    for (const { id, label, group, family } of catalog) {
      assert.ok(label && group && ['female', 'male'].includes(family), id);
    }
  }
  for (const { id, color } of hairCatalog) assert.match(color, /^#[0-9a-f]{6}$/, id);
});

test('the v0.1.0 parts keep their ids and default sockets', () => {
  for (const id of ['short', 'bob', 'ponytail', 'braid', 'bun', 'long']) assert.ok(library.hair.has(id), id);
  const defaults = { glasses: 'head', collar: 'neck', stud: 'ear_l', watch: 'wrist_l', bracelet: 'wrist_l', ring: 'finger_ring_l' };
  for (const [id, socket] of Object.entries(defaults)) assert.equal(library.accessories.get(id).sockets[0], socket);
});

// Headwear presses the hair under it flat instead of letting it poke through.
test('hair under registered headwear keeps close to the scalp', () => {
  const hats = accessoryCatalog.filter(entry => entry.group === 'headwear').map(entry => entry.id);
  const base = syntheticHuman();
  for (const hat of hats.slice(0, 2)) {
    const [bare, covered] = [[], [hat]].map(accessories => {
      const human = assembleHuman(base, { hair: 'afro', accessories });
      const crown = human.lod[0].filter(m => m.material.name.startsWith('Hair_') && !m.isSkinnedMesh);
      let top = -Infinity;
      for (const mesh of crown) {
        const { position } = mesh.geometry.attributes;
        for (let i = 0; i < position.count; i++) top = Math.max(top, position.getY(i));
      }
      human.dispose();
      return top;
    });
    assert.ok(covered < bare - .01, hat + ' lowers the afro from ' + bare + ' to ' + covered);
  }
});
