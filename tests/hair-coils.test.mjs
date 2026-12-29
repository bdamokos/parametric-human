import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { firstCrossing } from './support/clearance.mjs';
import { hairSuite } from './support/catalog.mjs';
import { check } from './support/known.mjs';
import { loosePieces, pieces } from './support/loose.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const compact = ['afro', 'short_curls', 'twist_out'], hanging = ['curly_bob', 'long_curls', 'locs'];
hairSuite(compact);
hairSuite(hanging);

const meshes = (human, level) => human.lod[level].filter(m => m.material.name.startsWith('Hair_'));

// An open edge away from the head leaves a gap when the section is seen
// from below. In particular, check the underside of the solid coil tufts.
function openRim(mesh) {
  const { array } = mesh.geometry.index, edges = new Map();
  for (let k = 0; k < array.length; k++) {
    const a = array[k], b = array[k % 3 === 2 ? k - 2 : k + 1];
    if (!edges.delete(b + ',' + a)) edges.set(a + ',' + b, a);
  }
  return Array.from(edges.values(), i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
}

for (const family of process.env.HUMAN_BASES ? ['female', 'male'] : []) {
  test(family + ' solid coils meet the scalp at every open edge', async () => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
    for (const id of compact) {
      const human = assembleHuman(base, { hair: id, level: 'crowd' });
      human.root.updateMatrixWorld(true);
      const neck = human.socket('head').getWorldPosition(new Vector3()).y - .04;
      for (const [level, lod] of human.lod.entries()) {
        const skin = lod.find(m => m.material.name === 'Human_skin'), nearest = new Vector3();
        const scalp = pieces(skin).flat().filter(face => face.some(p => p.y > neck)).map(face => new Triangle(...face));
        const rim = meshes(human, level).flatMap(openRim);
        const loose = rim.filter(p => !scalp.some(face => face.closestPointToPoint(p, nearest).distanceTo(p) < .01));
        assert.equal(loose.length, 0, id + ' LOD' + level + ' has ' + loose.length + ' exposed edges over 10 mm from the scalp');
      }
      human.dispose();
    }
  });
}

// A motion solver moves every vertex of the free lengths with a guide chain.
// A lock without one would stay behind when the rest swings.
test('hanging curls and locs follow a few shared guide chains', () => {
  const base = syntheticHuman();
  for (const id of hanging) {
    const human = assembleHuman(base, { hair: id });
    for (const level of [0, 1]) {
      const lengths = meshes(human, level).filter(m => m.isSkinnedMesh);
      assert.equal(lengths.length, 2, id + ' has a backing and cards on the skeleton');
      for (const mesh of lengths) {
        const { guides, structure } = mesh.userData.hair, { index, along } = mesh.geometry.userData.guide;
        assert.ok(['curly', 'coily'].includes(structure), id);
        assert.ok(guides.length > 3 && guides.length <= 16, id + ' has ' + guides.length + ' guides');
        assert.ok(guides.every(chain => chain.every(p => p.every(Number.isFinite))), id);
        assert.equal(index.length, mesh.geometry.attributes.position.count);
        assert.ok(index.every(k => k >= 0 && k < guides.length), id + ' leaves vertices without a guide');
        assert.ok(along.every(t => t >= 0 && t <= 1), id);
      }
    }
    human.dispose();
  }
});

// The dark roots end a few centimetres down, and nothing else of the style changes.
test('light locs on dark skin show dark roots unless the recipe says otherwise', () => {
  const base = syntheticHuman();
  const colours = (skinHex, hair) => {
    const human = assembleHuman(base, { skinHex, hair: { id: 'locs', color: '#c9a56a', ...hair } });
    const { color, position } = meshes(human, 0).find(m => m.material.name.endsWith('_cards')).geometry.attributes, out = { values: color.array.slice(), heights: position.array.filter((_, i) => i % 3 === 1) };
    human.dispose();
    return out;
  };
  const even = colours('#e3c0a0'), dyed = colours('#7a4d35'), top = Math.max(...even.heights);
  const change = even.values.map((value, i) => dyed.values[i] / value);
  assert.ok(Math.min(...change) < .1 && change.every(share => share < 1.001), 'the roots are dark');
  assert.ok(change.every((share, i) => share > .999 || even.heights[Math.floor(i / 3)] > top - .2), 'the lengths keep the dye');
  assert.deepEqual(colours('#7a4d35', { roots: '#c9a56a' }).values, even.values);
  assert.deepEqual(colours('#7a4d35', { wig: true }).values, even.values);
  assert.throws(() => colours('#7a4d35', { roots: 'dark' }), /roots/);
});

// Between the layers of a hood it is unclear which way is out. A corner that is
// moved far from its neighbours turns a loc into a slab.
for (const family of process.env.HUMAN_BASES ? ['female', 'male'] : []) {
  test(family + ' locs and ringlets keep their shape over a hood', async () => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb')), a = new Vector3(), b = new Vector3();
    const longest = (hair, top, level) => {
      const human = assembleHuman(base, { hair, level: 'live', wardrobe: [top, 'jeans'] });
      let most = 0;
      for (const { material, geometry: { index: { array }, attributes: { position } } } of meshes(human, level)) {
        if (!material.name.endsWith('_cards')) continue;
        for (let k = 0; k < array.length; k++) most = Math.max(most, a.fromBufferAttribute(position, array[k]).distanceTo(b.fromBufferAttribute(position, array[k % 3 === 2 ? k - 2 : k + 1])));
      }
      human.dispose();
      return 1000 * most;
    };
    for (const id of ['locs', 'long_curls']) for (const level of [0, 1]) {
      const plain = longest(id, 'basic_top', level), hood = longest(id, 'hoodie', level);
      assert.ok(hood < 1.7 * plain, id + ' LOD' + level + ' has an edge of ' + hood.toFixed(0) + ' mm over a hood, ' + plain.toFixed(0) + ' mm without');
    }
  });
}

// Curls only read as curls when the fibres themselves are curled: the centre
// of the fibres in a lane has to wander from row to row of the atlas.
test('curl cards carry coiled fibres and stay within the standard budgets', () => {
  const base = syntheticHuman();
  for (const id of [...compact, ...hanging]) {
    const human = assembleHuman(base, { hair: id });
    const count = level => meshes(human, level).reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
    assert.ok(count(0) < 50000 && count(1) < 15000, id + ' uses ' + count(0) + ' and ' + count(1) + ' triangles');
    const { data, width, height } = meshes(human, 0).find(m => m.material.map).material.map.image;
    const centre = row => {
      let sum = 0, weight = 0;
      for (let x = 3 * width / 4; x < width; x++) {
        sum += x * data[4 * (row * width + x) + 3];
        weight += data[4 * (row * width + x) + 3];
      }
      return sum / weight;
    };
    const rows = Array.from({ length: 64 }, (_, i) => centre(Math.floor(height * (.3 + .4 * i / 64))));
    assert.ok(Math.max(...rows) - Math.min(...rows) > .02 * width, id + ' has straight fibres in its loosest lane');
    human.dispose();
  }
});

// Measure over the protruding helix, independently of the scalp envelope.
// A single stray strand in an otherwise bare strip does not count as cover.
async function checkEarNap(t, human, gap = .008, worn = []) {
  human.root.updateMatrixWorld(true);
  const skin = human.lod[0].find(m => m.material.name === 'Human_skin');
  const cards = meshes(human, 0).find(m => m.material.map);
  const at = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
  const body = Array.from({ length: skin.geometry.attributes.position.count }, (_, i) => at(skin, i));
  const hairs = Array.from(new Set(cards.geometry.index.array), i => at(cards, i));
  for (const side of [-1, 1]) {
    const ear = human.socket(side > 0 ? 'ear_l' : 'ear_r').getWorldPosition(new Vector3());
    const rim = body.filter(p => side * (p.x - ear.x) > .002 && Math.abs(p.z - ear.z) < .025 &&
      p.y > ear.y && p.y < ear.y + .065).sort((a, b) => b.y - a.y)[0];
    assert.ok(rim);
    for (const dz of [-.006, 0, .006]) {
      const close = hairs.filter(p => Math.abs(p.z - rim.z - dz) < .003 && p.y > rim.y &&
        p.y < rim.y + gap && Math.abs(p.x - ear.x) < .013);
      await check(t, close.length > 10, [human.level.name, 'leaves a bare strip above ear', side, 'at', dz, 'with', close.length, 'hairs', ...worn.map(item => item.id ?? item)].join(' '));
    }
  }
}

for (const family of process.env.HUMAN_BASES ? ['female', 'male'] : []) {
  // Every coil hangs on another one, on the backing or on the scalp. The rounded
  // styles end above the joint of the head: a coil below it floats behind the neck.
  test(family + ' coils hold together and leave the neck bare', async () => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
    for (const id of [...compact, ...hanging]) {
      const human = assembleHuman(base, { hair: id, level: 'live' }), head = human.socket('head');
      human.root.updateMatrixWorld(true);
      const place = p => head.worldToLocal(p.clone()).toArray().map(value => Math.round(1000 * value)).join(', ') + ' mm from the head';
      for (const [level, lod] of human.lod.entries()) {
        const strands = m => m.material.name.startsWith('Hair_') && m.material.name.endsWith('_cards');
        const hair = lod.filter(strands).flatMap(pieces), held = lod.filter(m => m.material.name === 'Human_skin' || m.material.name.startsWith('Hair_') && !strands(m));
        assert.ok(hair.length && held.length > 1, id);
        const loose = loosePieces(held.flatMap(pieces), hair, .008);
        assert.equal(loose.length, 0, loose.length && id + ' LOD' + level + ' has a piece in the air ' + place(loose[0]));
        const low = compact.includes(id) && hair.find(faces => faces.flat().every(p => head.worldToLocal(p.clone()).y < 0));
        if (low) assert.fail(id + ' LOD' + level + ' has a piece behind the neck ' + place(low[0][0]));
      }
      human.dispose();
    }
  });

  test(family + ' afro tapers to both ears and leaves room for frames and processors', async t => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
    for (const quality of ['live', 'preview']) {
      const human = assembleHuman(base, { hair: 'afro', level: quality });
      await checkEarNap(t, human);
      human.dispose();
    }
    const panto = [
      ['glasses'],
      ['glasses', { id: 'cochlear_implant', socket: 'ear_l' }],
      ['glasses', 'hearing_aid', { id: 'cochlear_implant', socket: 'ear_r' }],
    ];
    for (const accessories of [...panto, ['cat_eye', 'hearing_aid_classic']]) {
      const human = assembleHuman(base, { level: 'preview', hair: 'afro', accessories });
      if (panto.includes(accessories)) await checkEarNap(t, human, .009, accessories);
      for (const [level, lod] of human.lod.entries()) {
        human.setLOD(level);
        const gear = lod.filter(m => m.material.name.startsWith('Accessory_') || m.material.name === 'Human_skin');
        const hit = firstCrossing(gear, meshes(human, level));
        if (hit) assert.fail(hit.meshA.name + ' crosses ' + hit.meshB.name);
      }
      human.dispose();
    }
  });
}
