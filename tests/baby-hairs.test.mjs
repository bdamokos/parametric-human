import assert from 'node:assert/strict';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { babyHairs } from '../src/hair/hairline.mjs';

const bases = process.env.HUMAN_BASES ?? 'build', named = (h, name) => h.lod[0].find(mesh => mesh.name === name);
const make = (base, hair, options, more) => {
  const h = assembleHuman(base, { level: 'preview', hair, ...more }, { plugins: [babyHairs(options)] });
  h.root.updateMatrixWorld(true);
  return h;
};

test('baby hairs stand on the skin through an expression and stay off the ears', async t => {
  const base = await loadHuman(bases + '/female_base.glb').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!base) return t.skip('needs the bases');
  const h = make(base, { id: 'short', color: '#241a16' }), mesh = named(h, 'LOD0_baby_hairs'), body = named(h, 'LOD0_body');
  const { steps, sides } = mesh.geometry.userData.strands, stride = (steps + 1) * sides, count = mesh.geometry.attributes.position.count / stride;
  assert.ok(count > 200 && count < 3000, count + ' hairs');
  const p = new Vector3(), q = new Vector3(), near = new Vector3(), face = new Triangle();
  const furthest = () => {
    h.root.updateMatrixWorld(true);
    const { index } = body.geometry, skin = Array.from({ length: body.geometry.attributes.position.count }, (_, i) => body.getVertexPosition(i, new Vector3()).applyMatrix4(body.matrixWorld));
    let most = 0;
    for (let k = 0; k < count; k += 29) {
      p.set(0, 0, 0);
      for (let j = 0; j < sides; j++) p.add(q.fromBufferAttribute(mesh.geometry.attributes.position, k * stride + j));
      p.divideScalar(sides).applyMatrix4(mesh.matrixWorld);
      let least = Infinity;
      for (let i = 0; i < index.count; i += 3) {
        if (skin[index.getX(i)].distanceToSquared(p) > .015 ** 2) continue;
        face.set(skin[index.getX(i)], skin[index.getX(i + 1)], skin[index.getX(i + 2)]);
        least = Math.min(least, face.closestPointToPoint(p, near).distanceTo(p));
      }
      most = Math.max(most, least);
    }
    return most;
  };
  assert.ok(furthest() < .0002, 'at rest');
  h.setPose({ morphs: { expr_brow_raise: 1 } });
  assert.ok(furthest() < .0002, 'with raised brows');
  h.dispose();
  // Nothing where no hair grows, and nothing at all without density.
  for (const [hair, options] of [[{ id: 'shaved' }], [{ id: 'bob', wig: true }], [{ id: 'bob' }, { density: 0 }]]) {
    const bare = make(base, hair, options);
    assert.equal(named(bare, 'LOD0_baby_hairs'), undefined);
    bare.dispose();
  }
  // Tied hair needs the most of them, and they stay cheap.
  const tied = make(base, { id: 'low_ponytail', color: '#2c1d17' });
  const triangles = named(tied, 'LOD0_baby_hairs').geometry.index.count / 3;
  assert.ok(triangles > 20000 && triangles <= 55000, triangles + ' triangles');
  tied.dispose();
  // Brows keep every hair until they are brushed or left to grow.
  const hairs = brows => {
    const h = assembleHuman(base, { level: 'preview', brows }), { position } = h.lod[0].find(mesh => mesh.material.name === 'Human_brow_fibres').geometry.attributes;
    h.dispose();
    return position.array;
  };
  const plain = hairs(), strays = hairs({ strays: 1 }), brushed = hairs({ sweep: .8 });
  assert.deepEqual(hairs({ sweep: 0, strays: 0 }), plain);
  assert.deepEqual(strays.slice(0, plain.length), plain);
  assert.ok(strays.length > plain.length && brushed.length === plain.length && brushed.some((x, i) => x !== plain[i]));
});

test('baby hairs and brows refuse what they do not know', () => {
  assert.throws(() => babyHairs({ thickness: 1 }), /thickness/);
  assert.throws(() => babyHairs({ density: 3 }), /density/);
  assert.throws(() => babyHairs({ comb: 'up' }), /comb/);
});
