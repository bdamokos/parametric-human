import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Ray, Raycaster, Triangle, Vector2, Vector3 } from 'three';
import { assembleHuman, createLibrary } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { parts } from '../src/accessories/hearing.mjs';
import { accessorySuite, identities, poses } from './support/catalog.mjs';
import { eachFace, firstCrossing } from './support/clearance.mjs';
import { check } from './support/known.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const devices = ['hearing_aid_classic', 'hearing_aid', 'cochlear_implant'];
const hardware = meshes => meshes.filter(m => /^Accessory_(hearing_aid|cochlear_implant)_/.test(m.material.name));
const hairOf = meshes => meshes.filter(m => m.material.name.startsWith('Hair_'));
const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

// Only the soft ends enter the canal, which the base closes with skin.
accessorySuite(devices.map(id => ({ id, touch: /_(dome|earmould)$/, wardrobes: [[], ['jacket', 'trousers']], inPoses: ['neutral', 'turn'] })));

test('hearing devices scale detail and keep the selected finish on either ear', () => {
  const base = syntheticHuman();
  for (const id of devices) {
    const counts = ['crowd', 'live', 'preview'].map(quality => {
      const human = assembleHuman(base, { level: quality, accessories: [
        { id, finish: 'matte', color: '#43352a' }, { id, socket: 'ear_r', finish: 'metallic', color: '#b7bfca' },
      ] });
      const pieces = hardware(human.lod[0]), left = pieces.filter(m => m.parent === human.socket('ear_l'));
      for (const mesh of left.filter(m => /_(housing|coil)$/.test(m.material.name))) {
        const right = pieces.find(m => m.parent === human.socket('ear_r') && m.material.name === mesh.material.name);
        assert.equal(mesh.material.color.getHexString(), '43352a');
        assert.equal(right.material.color.getHexString(), 'b7bfca');
        assert.ok(mesh.material.metalness < right.material.metalness && mesh.material.roughness > right.material.roughness);
      }
      if (id === 'hearing_aid_classic') {
        const part = name => left.find(m => m.material.name.endsWith('_' + name));
        assert.ok(!firstCrossing([part('wheel')], [part('housing')]), quality + ' wheel clips the case');
        joins(part('wheel'), part('controls'));
      }
      assert.equal(left.some(m => m.material.map), quality !== 'crowd');
      const triangles = left.reduce((n, m) => n + m.geometry.index.count / 3, 0);
      human.dispose();
      return triangles;
    });
    const [low, standard, studio] = counts;
    assert.ok(low < .6 * standard && standard < .5 * studio && studio < 30000, id + ' triangles ' + counts);
  }
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'hearing_aid', socket: 'head' }] }), /socket/);
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'cochlear_implant', finish: 'glass' }] }), /finish/);
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'cochlear_implant', hairCover: 'hidden' }] }), /hairCover/);
});

test('the classic aid has a larger matte case and a thicker clear tube than the receiver aid', () => {
  const human = assembleHuman(syntheticHuman(), { accessories: ['hearing_aid_classic', { id: 'hearing_aid', socket: 'ear_r' }] });
  const part = name => hardware(human.lod[0]).find(m => m.material.name === 'Accessory_hearing_aid_' + name);
  const size = mesh => new Box3().setFromBufferAttribute(mesh.geometry.attributes.position).getSize(new Vector3());
  const classic = part('classic_housing'), shell = size(classic), slim = size(part('housing'));
  const { color, metalness, roughness } = classic.material;
  assert.ok(metalness < .2 && roughness > .5);
  assert.ok(color.r > color.g && color.g > color.b && color.r > .4, 'warm beige');
  assert.ok(shell.y > slim.y && shell.z > slim.z);
  assert.ok(part('classic_earmould') && !part('classic_receiver') && !part('classic_dome'));
  const tube = part('classic_tube');
  assert.ok(tube.material.transparent && tube.material.opacity < .7);
  // Measure across the straight run in front of the ear, clear of the
  // heavier hook at one end and the bend into the ear at the other.
  function width(mesh) {
    const ps = points(mesh, mesh.matrixWorld.clone().invert());
    const mid = new Box3().setFromPoints(ps).getCenter(new Vector3());
    const section = ps.filter(p => p.z > mid.z && Math.abs(p.y - mid.y) < 2);
    const { x, z } = new Box3().setFromPoints(section).getSize(new Vector3());
    return Math.min(x, z);
  }
  const thin = width(part('tube'));
  assert.ok(thin > 0 && width(tube) > 1.3 * thin);
  human.dispose();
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

test('one processor only reshapes the hair on its own side', () => {
  const base = syntheticHuman();
  const [plain, worn] = [[], ['cochlear_implant']].map(accessories => assembleHuman(base, { hair: 'short', accessories }));
  const opposite = mesh => mesh.geometry.index.array.filter(i => mesh.geometry.attributes.position.getX(i) < 0);
  for (const lod of [0, 1]) {
    const after = hairOf(worn.lod[lod]);
    let changed = 0;
    hairOf(plain.lod[lod]).forEach((m, j) => {
      const a = m.geometry.attributes.position, b = after[j].geometry.attributes.position;
      assert.deepEqual(opposite(after[j]), opposite(m), 'clipping must leave the opposite side intact');
      for (let i = 0; i < a.count; i++) {
        if (a.getX(i) === b.getX(i) && a.getY(i) === b.getY(i) && a.getZ(i) === b.getZ(i)) continue;
        assert.ok(a.getX(i) > 0 && b.getX(i) > 0);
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

// Looking along the diagonal catches an elbow that reaches too far into
// the temple even when the top of the hook sits at the right height.
function checkHook(skin, hook) {
  const frame = hook.parent.matrixWorld.clone().invert();
  const rim = points(skin, frame).filter(p => Math.abs(p.x) < 30 && p.x * (hook.name.endsWith('_l') ? 1 : -1) > 2
    && p.y > 10 && p.y < 65 && p.z > -40 && p.z < 10);
  const reach = ps => Math.max(...ps.map(p => p.y + p.z)) / Math.SQRT2;
  const gap = reach(points(hook, frame)) - reach(rim);
  assert.ok(gap > 0 && gap < 3.2, hook.name + ' projects ' + gap.toFixed(2) + ' mm beyond the upper rim');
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
  let closest = Infinity;
  for (const shift of [new Vector3(), u, w, u.clone().negate(), w.clone().negate()]) {
    const origin = base.clone().addScaledVector(shift, 10), ray = new Ray(origin, normal.clone().negate());
    let gap = Infinity;
    for (let i = 0; i < index.length; i += 3) {
      if (ray.intersectTriangle(corners[index[i]], corners[index[i + 1]], corners[index[i + 2]], false, hit)) {
        gap = Math.min(gap, origin.distanceTo(hit));
      }
    }
    assert.ok(gap < 3, 'coil stands ' + gap.toFixed(2) + ' mm off scalp');
    closest = Math.min(closest, gap);
  }
  assert.ok(closest > .1 && closest < 1.5, 'nearest scalp sample is ' + closest.toFixed(2) + ' mm from the coil');
}

// Sample the visible side of each part on a millimetre grid. Trace back
// towards the viewer through posed hair, ignoring gaps in the strand atlas.
function hairCoverage(meshes, ear, side) {
  const view = new Vector3(side, 0, 0).transformDirection(ear.matrixWorld);
  const inward = view.clone().negate();
  const piece = name => meshes.find(m => m.parent === ear && m.material.name === 'Accessory_cochlear_implant_' + name);
  function sample(parts, pitch) {
    const { min, max } = new Box3().setFromBufferAttribute(parts[0].geometry.attributes.position);
    const rays = [], probe = new Raycaster();
    for (let y = min.y + pitch / 2; y < max.y; y += pitch) for (let z = min.z + pitch / 2; z < max.z; z += pitch) {
      probe.set(new Vector3(side * .1, y, z).applyMatrix4(ear.matrixWorld), inward);
      const [hit] = probe.intersectObjects(parts, false);
      if (hit) rays.push(new Ray(hit.point, view));
    }
    assert.ok(rays.length, parts[0].name);
    return rays;
  }
  const coil = sample([piece('coil'), piece('magnet')], .002), cable = sample([piece('cable')], .001);
  const rays = [...coil, ...cable], blocked = new Set(), hit = new Vector3(), uv = new Vector2();
  const region = new Box3().setFromPoints(rays.flatMap(r => [r.origin, r.at(.1, new Vector3())]));
  for (const mesh of hairOf(meshes)) eachFace(mesh, (face, box, ids) => {
    if (!region.intersectsBox(box)) return;
    for (const ray of rays) {
      if (blocked.has(ray) || !ray.intersectsBox(box) || !ray.intersectTriangle(...face, false, hit)) continue;
      const { map, alphaTest } = mesh.material;
      if (map && alphaTest) {
        const { data, width, height } = map.image;
        const weights = Triangle.getBarycoord(hit, ...face, new Vector3());
        Triangle.getInterpolatedAttribute(mesh.geometry.attributes.uv, ...ids, weights, uv);
        const x = Math.min(width - 1, Math.floor(uv.x * width)), y = Math.min(height - 1, Math.floor(uv.y * height));
        if (data[4 * (y * width + x) + 3] < 255 * alphaTest) continue;
      }
      blocked.add(ray);
    }
  });
  const fraction = probes => probes.filter(r => blocked.has(r)).length / probes.length;
  return { coil: fraction(coil), cable: fraction(cable) };
}

const joins = (a, b) => assert.ok(firstCrossing([a], [b]), a.name + ' disconnected from ' + b.name);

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
      joins(skin, part('hearing_aid_dome'));
      joins(part('hearing_aid_receiver'), part('hearing_aid_dome'));
      joins(part('hearing_aid_receiver'), part('hearing_aid_tube'));
      joins(part('hearing_aid_tube'), part('hearing_aid_housing'));
      joins(part('cochlear_implant_hook'), part('cochlear_implant_housing'));
      joins(part('cochlear_implant_housing'), part('cochlear_implant_cable'));
      joins(part('cochlear_implant_cable'), part('cochlear_implant_coil'));
      checkHook(skin, part('hearing_aid_tube'));
      checkHook(skin, part('cochlear_implant_hook'));
      checkCoil(skin, part('cochlear_implant_coil'), part('cochlear_implant_magnet'), frame);
      human.dispose();
    }
  });

  test(file + ' classic earmould seats in either ear and the case clears glasses and hair', async () => {
    const base = await loadHuman(join(folder, file));
    const human = assembleHuman(base, { hair: 'short', accessories: [
      'round_wire', 'hearing_aid_classic', { id: 'hearing_aid_classic', socket: 'ear_r' },
    ] });
    human.setPose(poses.turn);
    human.root.updateMatrixWorld(true);
    for (const [level, meshes] of human.lod.entries()) {
      human.setLOD(level);
      const skin = meshes.find(m => m.material.name === 'Human_skin');
      for (const socket of ['ear_l', 'ear_r']) {
        const part = name => meshes.find(m => m.parent === human.socket(socket) && m.material.name === 'Accessory_hearing_aid_classic_' + name);
        joins(skin, part('earmould'));
        joins(part('earmould'), part('tube'));
        joins(part('tube'), part('housing'));
        if (level === 0) checkHook(skin, part('tube'));
      }
      const frames = meshes.filter(m => m.material.name.startsWith('Accessory_round_wire_'));
      const hit = firstCrossing(hardware(meshes), [...frames, ...hairOf(meshes)]);
      if (hit) assert.fail(['LOD' + level, hit.meshA.name, 'crosses', hit.meshB.name].join(' '));
    }
    human.dispose();
  });

  test(file + ' hair cover changes the view of the processor without lifting the coil off the scalp', async t => {
    const base = await loadHuman(join(folder, file));
    for (const [hair, hairCover, socket] of [
      ['long', 'auto', 'ear_l'], ['bob', 'auto', 'ear_r'], ['long_curls', 'auto', 'ear_l'],
      ['short', 'over', 'ear_r'], ['short', 'exposed', 'ear_l'], ['short', 'mixed', 'ear_r'],
    ]) {
      const human = assembleHuman(base, { hair, accessories: [{ id: 'cochlear_implant', socket, hairCover }] });
      human.setPose(poses.turn);
      human.root.updateMatrixWorld(true);
      const ear = human.socket(socket), frame = ear.matrixWorld.clone().invert();
      for (const [level, meshes] of human.lod.entries()) {
        human.setLOD(level);
        const part = name => meshes.find(m => m.material.name === 'Accessory_cochlear_implant_' + name);
        checkCoil(meshes.find(m => m.material.name === 'Human_skin'), part('coil'), part('magnet'), frame);
        const { coil, cable } = hairCoverage(meshes, ear, socket === 'ear_l' ? 1 : -1);
        const hit = firstCrossing(hardware(meshes), hairOf(meshes));
        if (hit) assert.fail([hair, hairCover, 'LOD' + level, hit.meshA.name, 'crosses', hit.meshB.name].join(' '));
        const label = [hair, hairCover, 'LOD' + level, 'hair covers', Math.round(coil * 100) + '% of coil and',
          Math.round(cable * 100) + '% of cable'].join(' ');
        if (hairCover === 'exposed') assert.ok(coil < .15 && cable < .15, label);
        else if (hairCover === 'mixed') await check(t, coil > .1 && coil < .85 && cable > .05 && cable < .9, label);
        else assert.ok(coil > .9 && cable > .9, label);
      }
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
      const wear = ['hearing_aid', 'cochlear_implant'].map((id, j) => ({ id, socket: (i + j) % 2 ? 'ear_r' : 'ear_l' }));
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
