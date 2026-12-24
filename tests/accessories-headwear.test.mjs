import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { compress, coverFor } from '../src/hair/cover.mjs';
import { scalp } from '../src/hair/kit.mjs';
import { accessorySuite, hairSuite, identities } from './support/catalog.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { cover } from './support/cover.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const hats = ['beanie', 'baseball_cap', 'fedora', 'sun_hat', 'bucket_hat', 'flat_cap', 'headscarf'];
const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

// A raised arm passes where a bill or a brim is, as it does on a real hat.
const brimmed = ['baseball_cap', 'fedora', 'sun_hat', 'bucket_hat'];
accessorySuite(hats.map(id => ({ id, inPoses: brimmed.includes(id) ? ['neutral', 'turn', 'seated'] : undefined })));
// Hair pressed under a hat must not be pushed into the ears or the brow.
hairSuite(['short', 'bob', 'long', 'ponytail', 'bun'], { hats, inPoses: ['neutral', 'turn'] });

test('headwear takes a colour, carries textured cloth and stays within budget', () => {
  for (const id of hats) {
    const human = assembleHuman(syntheticHuman(), { accessories: [{ id, color: '#3f6b52' }], hair: 'short' });
    const meshes = human.lod[0].filter(m => m.material.name.startsWith('Accessory_' + id + '_'));
    const [main] = meshes;
    assert.equal(main.material.color.getHexString(), '3f6b52', id);
    assert.ok(main.material.map && main.material.bumpMap && main.geometry.attributes.uv, id + ' cloth');
    assert.ok(['knit', 'felt', 'fabric'].includes(main.material.userData.finish), id + ' finish');
    const triangles = meshes.reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
    assert.ok(triangles < 25000, id + ' uses ' + triangles + ' triangles');
    human.dispose();
  }
});

// The scalp fit is only valid while the parts go on. Keep the one the hats used.
let fit;
library.accessories.register('headwear_fit', { sockets: ['head'], install: ({ figure }) => { fit = scalp(figure); } });

// How far a point in the head socket, in metres, lies outside the scalp
// envelope, by the unit direction of the fit. The envelope is sampled once.
function envelope() {
  const steps = 48, row = 2 * steps + 1, table = new Float32Array((steps + 1) * row), u = new Vector3(), p = new Vector3();
  for (let i = 0; i <= steps; i++) for (let j = 0; j < row; j++) {
    const polar = Math.PI * i / steps, turn = Math.PI * j / steps;
    u.set(Math.sin(polar) * Math.sin(turn), Math.cos(polar), Math.sin(polar) * Math.cos(turn));
    table[i * row + j] = fit.offset(u, 0).sub(fit.centre).length();
  }
  return (array, k, skinned) => {
    p.fromArray(array, k);
    if (skinned) p.sub(fit.origin);
    const length = p.multiplyScalar(1000).sub(fit.centre).length();
    u.copy(p).divide(fit.radii).normalize();
    const a = Math.acos(u.y) / Math.PI * steps, b = (Math.atan2(u.x, u.z) / Math.PI + 2) % 2 * steps;
    const i = Math.min(Math.floor(a), steps - 1), j = Math.min(Math.floor(b), 2 * steps - 1), s = a - i, t = b - j, at = i * row + j;
    const reach = (1 - s) * ((1 - t) * table[at] + t * table[at + 1]) + s * ((1 - t) * table[at + row] + t * table[at + row + 1]);
    return { excess: length - reach, u, cell: Math.floor(a) * row + Math.floor(b) };
  };
}

// The hat is built over the same envelope that the cover presses the hair
// against. No hair above the rim may reach as far out as the hat over it. The
// suite above looks for crossings under every hat with every style, so each
// hat and each style comes once here.
const hairStyles = ['short', 'bob', 'long', 'ponytail', 'bun'];
for (const file of bases) test(file + ' headwear encloses the pressed hair', async () => {
  const base = await loadHuman(join(folder, file));
  // Loose hair falls over the coil of an implant, but not through a hat.
  const worn = [{ id: 'baseball_cap', hair: 'bob', more: ['cochlear_implant'] }, { id: 'beanie', hair: 'long', more: ['cochlear_implant'] }];
  for (const { id, hair, identity, more = [] } of [...cover({ id: hats, hair: hairStyles, identity: identities.slice(0, 3) }), ...worn]) {
    const human = assembleHuman(base, { hair, accessories: [id, 'headwear_fit', ...more], ...identity });
    const cover = coverFor(human.recipe), measure = envelope();
    // The outermost hat surface in each direction from the centre of the fit.
    const shell = new Float32Array(49 * 97);
    for (const mesh of human.lod[0].filter(m => m.material.name.startsWith('Accessory_' + id + '_'))) {
      const { array } = mesh.geometry.attributes.position;
      for (let k = 0; k < array.length; k += 3) {
        const { excess, cell } = measure(array, k, false);
        shell[cell] = Math.max(shell[cell], excess);
      }
    }
    for (const level of [0, 1]) for (const mesh of human.lod[level].filter(m => m.material.name.startsWith('Hair_'))) {
      const { array } = mesh.geometry.attributes.position;
      for (let k = 0; k < array.length; k += 3) {
        const { excess, u, cell } = measure(array, k, mesh.isSkinnedMesh);
        if (u.y - cover.rim(Math.atan2(u.x, u.z)) < 2.2 * cover.blend || !shell[cell]) continue;
        assert.ok(excess < shell[cell], [id, 'lets', mesh.name, 'through by', (excess - shell[cell]).toFixed(1), 'mm at', u.toArray().map(x => x.toFixed(2))].join(' '));
      }
    }
    human.dispose();
  }
});

test('a cover leaves the hair below its rim alone', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long', accessories: ['beanie', 'headwear_fit'] });
  const cover = coverFor(human.recipe);
  assert.equal(cover.id, 'beanie');
  const low = fit.offset(new Vector3(.6, -.7, -.4), 30), high = fit.offset(new Vector3(.3, .8, -.2), 30);
  assert.ok(compress(low.clone(), fit, cover).equals(low));
  assert.ok(compress(high.clone(), fit, cover).distanceTo(high) > 20);
  human.dispose();
});

// The temples of the glasses pass under the rim, and a bill or a snapped
// brim comes down in front of the frame.
for (const file of bases) test(file + ' glasses fit under the cap and the fedora', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of ['baseball_cap', 'fedora']) for (const identity of identities.slice(0, 3)) {
    const human = assembleHuman(base, { hair: 'short', accessories: [id, 'glasses'], ...identity });
    human.root.updateMatrixWorld(true);
    const of = name => human.lod[0].filter(m => m.material.name.startsWith('Accessory_' + name + '_'));
    const hit = firstCrossing(of(id), of('glasses'));
    assert.equal(hit, null, hit && [hit.meshA.name, 'crosses', hit.meshB.name, JSON.stringify(identity)].join(' '));
    human.dispose();
  }
});
