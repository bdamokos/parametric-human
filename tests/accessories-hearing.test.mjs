import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman, createLibrary } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { parts } from '../src/accessories/hearing.mjs';
import { accessorySuite, identities, poses } from './support/catalog.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const devices = ['hearing_aid', 'cochlear_implant'];
const hardware = meshes => meshes.filter(m => /^Accessory_(hearing_aid|cochlear_implant)_/.test(m.material.name));
const hairOf = meshes => meshes.filter(m => m.material.name.startsWith('Hair_'));
const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

// The soft dome seats in the canal, which the base closes with skin.
accessorySuite(devices.map(id => ({ id, touch: /_dome$/, wardrobes: [[], ['jacket', 'trousers']], inPoses: ['neutral', 'turn'] })));

test('hearing devices scale detail and keep the selected finish on either ear', () => {
  const base = syntheticHuman();
  for (const id of devices) {
    const counts = ['low', 'standard', 'studio'].map(quality => {
      const human = assembleHuman(base, { quality, accessories: [
        { id, finish: 'matte', color: '#43352a' }, { id, socket: 'ear_r', finish: 'metallic', color: '#b7bfca' },
      ] });
      const pieces = hardware(human.lod[0]), left = pieces.filter(m => m.parent === human.socket('ear_l'));
      for (const mesh of left.filter(m => /_(housing|coil)$/.test(m.material.name))) {
        const right = pieces.find(m => m.parent === human.socket('ear_r') && m.material.name === mesh.material.name);
        assert.equal(mesh.material.color.getHexString(), '43352a');
        assert.equal(right.material.color.getHexString(), 'b7bfca');
        assert.ok(mesh.material.metalness < right.material.metalness && mesh.material.roughness > right.material.roughness);
      }
      assert.equal(left.some(m => m.material.map), quality !== 'low');
      const triangles = left.reduce((n, m) => n + m.geometry.index.count / 3, 0);
      human.dispose();
      return triangles;
    });
    const [low, standard, studio] = counts;
    assert.ok(low < .6 * standard && standard < .5 * studio && studio < 30000, id + ' triangles ' + counts);
  }
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'hearing_aid', socket: 'head' }] }), /socket/);
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'cochlear_implant', finish: 'glass' }] }), /finish/);
});

test('a coil can blend with hair independently of the processor colour', () => {
  const human = assembleHuman(syntheticHuman(), { accessories: [
    { id: 'cochlear_implant', color: 'honey', coilColor: 'espresso' },
    { id: 'cochlear_implant', socket: 'ear_r', color: 'espresso' },
  ] });
  const color = (side, part) => hardware(human.lod[0]).find(m => m.parent === human.socket('ear_' + side) &&
    m.material.name.endsWith('_' + part)).material.color.getHex();
  assert.notEqual(color('l', 'housing'), color('l', 'coil'));
  assert.equal(color('l', 'coil'), color('r', 'housing'));
  assert.equal(color('r', 'housing'), color('r', 'coil'));
  human.dispose();
});

test('one processor only tapers the hair on its own side', () => {
  const base = syntheticHuman();
  const [plain, worn] = [[], ['cochlear_implant']].map(accessories => assembleHuman(base, { hair: 'short', accessories }));
  for (const lod of [0, 1]) {
    const after = hairOf(worn.lod[lod]);
    let changed = 0;
    hairOf(plain.lod[lod]).forEach((m, j) => {
      const a = m.geometry.attributes.position, b = after[j].geometry.attributes.position;
      for (let i = 0; i < a.count; i++) {
        if (a.getX(i) === b.getX(i)) continue;
        assert.ok(a.getX(i) > 0 && b.getX(i) <= a.getX(i));
        changed++;
      }
    });
    assert.ok(changed > 0);
  }
  plain.dispose();
  worn.dispose();
});

// A custom style may reuse a mesh from another figure. Mesh.clone shares
// geometry, and a hand-authored mesh need not even have an index.
test('fitting a hearing device leaves shared custom hairstyles intact', () => {
  const base = syntheticHuman(), plain = assembleHuman(base, { hair: 'short' });
  const source = hairOf(plain.lod.flat()), before = source.map(m => m.geometry.attributes.position.array.slice());
  const custom = source[0].clone();
  custom.geometry = source[0].geometry.toNonIndexed();
  const library = createLibrary({ accessories: parts, hair: {
    shared: { install({ addMesh }) { for (const m of source) addMesh(m.clone(), { socket: 'head' }); } },
    unindexed: { install({ addMesh }) { addMesh(custom.clone()); } },
  } });
  for (const hair of ['shared', 'unindexed']) {
    const wearer = assembleHuman(base, { hair, accessories: ['cochlear_implant'] }, { library });
    source.forEach((m, j) => assert.ok(m.geometry.attributes.position.array.every((x, i) => x === before[j][i]), hair));
    wearer.dispose();
  }
  custom.geometry.dispose();
  plain.dispose();
});

function points(mesh, frame) {
  return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).applyMatrix4(frame).multiplyScalar(1000));
}

// Measure the gap at the centre of the transmitter and around its rim.
// A point on a tilted or hovering disc could look seated in a side view.
function checkCoil(skin, coil, magnet, frame) {
  const mean = mesh => {
    const ps = points(mesh, frame);
    return ps.reduce((a, p) => a.add(p), new Vector3()).divideScalar(ps.length);
  };
  const centre = mean(coil), normal = mean(magnet).sub(centre).normalize();
  const depth = Math.min(...points(coil, frame).map(p => p.sub(centre).dot(normal)));
  const base = centre.addScaledVector(normal, depth);
  assert.ok(base.y > 55 && base.z < -32, 'coil above and behind ear');
  const u = new Vector3(0, 1, 0).cross(normal).normalize(), w = u.clone().cross(normal);
  const corners = points(skin, frame), index = skin.geometry.index.array, hit = new Vector3();
  for (const shift of [new Vector3(), u, w, u.clone().negate(), w.clone().negate()]) {
    const origin = base.clone().addScaledVector(shift, 10), ray = new Ray(origin, normal.clone().negate());
    let gap = Infinity;
    for (let i = 0; i < index.length; i += 3) {
      if (ray.intersectTriangle(corners[index[i]], corners[index[i + 1]], corners[index[i + 2]], false, hit)) {
        gap = Math.min(gap, origin.distanceTo(hit));
      }
    }
    assert.ok(gap < 3, 'coil stands ' + gap.toFixed(2) + ' mm off scalp');
  }
}

for (const file of bases) {
  test(file + ' receiver seats in the ear and the processor connects to a flush coil', async () => {
    const base = await loadHuman(join(folder, file));
    for (const identity of [identities[0], identities[2]]) for (const socket of ['ear_l', 'ear_r']) {
      const human = assembleHuman(base, { ...identity, accessories: [
        { id: 'cochlear_implant', socket }, { id: 'hearing_aid', socket: socket === 'ear_l' ? 'ear_r' : 'ear_l' },
      ] });
      human.setPose(poses.turn);
      human.root.updateMatrixWorld(true);
      const frame = human.socket(socket).matrixWorld.clone().invert();
      const meshes = human.lod[0], skin = meshes.find(m => m.material.name === 'Human_skin');
      const part = name => meshes.find(m => m.material.name === 'Accessory_' + name);
      const joins = (a, b) => assert.ok(firstCrossing([a], [b]), a.name + ' disconnected from ' + b.name);
      joins(skin, part('hearing_aid_dome'));
      joins(part('hearing_aid_receiver'), part('hearing_aid_dome'));
      joins(part('hearing_aid_receiver'), part('hearing_aid_tube'));
      joins(part('hearing_aid_tube'), part('hearing_aid_housing'));
      joins(part('cochlear_implant_hook'), part('cochlear_implant_housing'));
      joins(part('cochlear_implant_housing'), part('cochlear_implant_cable'));
      joins(part('cochlear_implant_cable'), part('cochlear_implant_coil'));
      checkCoil(skin, part('cochlear_implant_coil'), part('cochlear_implant_magnet'), frame);
      human.dispose();
    }
  });

  test(file + ' glasses and hair clear both devices, including the coarse strand cards', async () => {
    const base = await loadHuman(join(folder, file));
    const combinations = [
      ['short', 'glasses', 0], ['braid', 'round_wire', 1], ['bob', 'bold_acetate', 2], ['afro', 'rimless', 0],
      ['long', 'cat_eye', 1], ['pixie', 'aviator', 2], ['ponytail', 'rectangle_acetate', 0],
      ['long_layers', 'browline', 1], ['side_braid', 'round_wire', 0],
    ];
    for (const [i, [hair, glasses, build]] of combinations.entries()) {
      const wear = devices.map((id, j) => ({ id, socket: (i + j) % 2 ? 'ear_r' : 'ear_l' }));
      const human = assembleHuman(base, { ...identities[build], hair, accessories: i % 2 ? [glasses, ...wear] : [...wear, glasses] });
      human.setPose(poses.turn);
      human.root.updateMatrixWorld(true);
      for (const [level, meshes] of human.lod.entries()) {
        human.setLOD(level);
        const frames = meshes.filter(m => m.material.name.startsWith('Accessory_' + glasses + '_'));
        const hairMeshes = hairOf(meshes), skin = meshes.filter(m => m.material.name === 'Human_skin');
        const hit = firstCrossing(hardware(meshes), [...frames, ...hairMeshes]) ?? firstCrossing(skin, hairMeshes);
        if (hit) assert.fail([hair, 'LOD' + level, hit.meshA.name, 'crosses', hit.meshB.name].join(' '));
      }
      human.dispose();
    }
  });
}
