import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman, contract, createLibrary, definePlugin, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { crossingTest } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const legacy = ['basic_top', 'long_sleeve', 'basic_shorts', 'trousers', 'jacket', 'shoes'];
const filter = process.env.WARDROBE_FILTER && new RegExp(process.env.WARDROBE_FILTER);
const ids = library.wardrobe.ids().filter(id => !legacy.includes(id) && (!filter || filter.test(id)));
const slots = id => library.wardrobe.get(id).slots;
const group = key => ids.filter(id => slots(id).toSorted().join('+') === key);

// Pair the shorter list cyclically. A shard can contain just one slot, in
// which case the foundation pieces fill the other slots. A coat hides a
// shirt, so give each coat its own outfit and exercise every shirt separately.
function outfits() {
  const tops = group('top'), bottoms = group('bottom'), feet = group('feet');
  const pick = (items, i, fallback) => items.length ? items[i % items.length] : fallback;
  const looks = [];
  for (let i = 0; i < Math.max(tops.length, bottoms.length); i++) {
    looks.push([pick(tops, i, 'basic_top'), pick(bottoms, i, 'trousers')]);
  }
  for (const id of group('bottom+top')) looks.push([id]);
  for (const id of group('outerwear')) looks.push([id, 'trousers']);
  // The field jacket's side vents fall over the bellows pockets.
  if (ids.includes('field_jacket') && ids.includes('cargo_pants')) {
    looks.push(['field_jacket', 'cargo_pants']);
  }
  while (looks.length < feet.length) looks.push(['basic_top', 'trousers']);
  return looks.map((look, i) => [...look, pick(feet, i, 'shoes')]);
}

const looks = outfits();
test('catalog outfits cover each selected piece and respect occupied slots', () => {
  assert.ok(ids.length, 'No catalog pieces matched ' + (filter || 'the registry'));
  const covered = new Set(looks.flat());
  for (const id of ids) {
    assert.ok(covered.has(id), 'Missing outfit for ' + id + ' in ' + slots(id));
    if (id.endsWith('_dress')) assert.deepEqual(slots(id).toSorted(), ['bottom', 'top'], id);
    if (id.endsWith('_skirt')) assert.deepEqual(slots(id), ['bottom'], id);
    for (const other of legacy) {
      const conflict = slots(other).find(slot => slots(id).includes(slot));
      const resolve = () => library.resolve({ wardrobe: [id, other] });
      if (conflict) assert.throws(resolve, new RegExp('both use slot ' + conflict), id + ' with ' + other);
      else assert.doesNotThrow(resolve, id + ' with ' + other);
    }
  }
  for (const wardrobe of looks) library.resolve({ wardrobe });
});

// A custom open coat may share the name of a closed coat. The ID
// alone is not evidence that the shirt is covered. An alias for the
// actual zipped jacket must still suppress the shirt.
test('layering uses the selected installers in an independent wardrobe', () => {
  const part = id => {
    const { install, slots } = library.wardrobe.get(id);
    return { install, slots };
  };
  const registry = createLibrary({ wardrobe: {
    shirt: part('basic_top'),
    blazer: { slots: ['outerwear'], install() {} },
    zipped: part('jacket'),
  } });
  for (const id of ['blazer', 'zipped']) {
    const wardrobe = ['shirt', { id }];
    const figure = assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe }, { library: registry });
    release(figure);
    assert.deepEqual(figure.recipe.wardrobe, wardrobe);
    for (const lod of figure.lod) {
      assert.equal(lod.some(m => m.material.name === 'Garment_top'), id === 'blazer');
      assert.equal(lod.some(m => m.material.name === 'Garment_outerwear'), id === 'zipped');
    }
  }
});

// Suppressing a hidden dress bodice must preserve its skirt, including
// when the outer layer appears before the dress in the recipe.
test('a coat replaces only the covered part of a dress in either order', () => {
  for (const wardrobe of [['jacket', 'wrap_dress'], ['wrap_dress', 'bomber_jacket']]) {
    const figure = assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe });
    release(figure);
    for (const meshes of figure.lod) {
      const garments = meshes.filter(m => m.material.name.startsWith('Garment_'));
      const slots = new Set(garments.map(m => m.material.name));
      assert.deepEqual(slots, new Set(['Garment_outerwear', 'Garment_bottom']));
      for (const { material } of garments) {
        assert.ok(!material.map && !material.normalMap, 'simple clothing allocated textures');
      }
    }
  }
});

const both = (joint, value) => ({ [joint + '_l']: value, [joint + '_r']: value });
const arms = both('shoulder', { abduct: 13 });
const poses = {
  standing: { surfaceY: 0, joints: arms },
  seated: { surfaceY: .45, seat: true, joints: {
    ...arms, ...both('hip', { raise: 100, abduct: 8 }), ...both('knee', { flex: 110 }),
  } },
  // The shoulders close in on the neck overhead. Arms kept parallel press the sleeves against it.
  overhead: { surfaceY: 0, joints: both('shoulder', { raise: 170, abduct: -8 }) },
};
const skin = meshes => meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);
const xyz = point => point.toArray().map(n => n.toFixed(5)).join(',');

function checkMesh(mesh, skeleton) {
  assert.ok(mesh.isSkinnedMesh && mesh.skeleton === skeleton, 'wrong skeleton');
  const { attributes, index } = mesh.geometry;
  const { position, normal, skinIndex, skinWeight } = attributes;
  assert.ok(position.count > 0 && position.itemSize === 3 && normal.itemSize === 3, 'missing surface');
  assert.ok(index?.count > 0 && index.count % 3 === 0 && index.itemSize === 1, 'missing triangles');
  for (const [name, attribute] of Object.entries(attributes)) {
    assert.equal(attribute.count, position.count, name + ' count');
    const bad = attribute.array.findIndex(n => !Number.isFinite(n));
    assert.equal(bad, -1, name + ' non-finite component at ' + bad);
  }
  const bad = index.array.findIndex(i => !Number.isInteger(i) || i < 0 || i >= position.count);
  assert.equal(bad, -1, 'invalid vertex index at ' + bad);
  assert.equal(skinIndex.itemSize, 4);
  assert.equal(skinWeight.itemSize, 4);
  for (let i = 0; i < position.count; i++) {
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j), weight = skinWeight.getComponent(i, j);
      if (!Number.isInteger(bone) || !skeleton.bones[bone]) assert.fail('bone ' + bone + ' at vertex ' + i);
      if (weight < 0 || weight > 1) assert.fail('weight ' + weight + ' at vertex ' + i);
      sum += weight;
    }
    if (Math.abs(sum - 1) > 1e-5) assert.fail('weights sum to ' + sum + ' at vertex ' + i);
  }
}

// A hole between hems can pass the crossing test if the underlying skin was
// removed. Probe the actual cloth at and either side of the fitted waist.
function waistProbes(figure) {
  const centre = figure.bones.spine_01.getWorldPosition(new Vector3());
  const rays = new Set(), point = new Vector3();
  for (const dy of [.004, .012, .020]) {
    const origin = centre.clone();
    origin.y += dy * figure.root.scale.y;
    for (let i = 0; i < 8; i++) {
      const angle = (i + .05) * Math.PI / 4;
      rays.add(new Ray(origin, new Vector3(Math.sin(angle), 0, Math.cos(angle))));
    }
  }
  return {
    rays,
    sample(mesh, indices, face) {
      const [a, b, c] = face;
      if (!Number.isFinite(a.lengthSq() + b.lengthSq() + c.lengthSq())) {
        assert.fail(mesh.material.name + ' non-finite posed triangle ' + indices);
      }
      if (rays.size) {
        const low = Math.min(a.y, b.y, c.y), high = Math.max(a.y, b.y, c.y);
        for (const ray of rays) if (ray.origin.y >= low && ray.origin.y <= high &&
          ray.intersectTriangle(a, b, c, false, point)) rays.delete(ray);
      }
      return true;
    },
  };
}

function checkOutfit(base, recipe, label) {
  const original = [], resources = new Map(), failures = [];
  const invalid = new Set();
  const capture = definePlugin({
    id: 'before-clothing',
    install({ figure }) {
      for (const meshes of figure.lod) original.push({ count: meshes.length });
    },
  });
  const figure = assembleHuman(base, recipe, { plugins: [capture] }), worn = recipe.wardrobe.map(part => part.id ?? part);
  function check(where, run) {
    try { run(); return true; }
    catch (error) { failures.push(where + ' ' + error.message); return false; }
  }
  function checkSurface(level, garments, where) {
    figure.setLOD(level);
    const body = skin(figure.lod[level]);
    assert.ok(body.visible && body.geometry.index.count, 'missing skin');
    const crosses = crossingTest([body]), waist = waistProbes(figure);
    const start = failures.length;
    for (const mesh of garments) {
      if (invalid.has(mesh)) continue;
      const part = where + ' ' + mesh.material.name;
      check(part, () => {
        assert.ok(mesh.visible, 'hidden');
        const hit = crosses([mesh], waist.sample);
        if (hit) failures.push(part + ' skin crossing at ' + xyz(hit.point));
      });
    }
    // A crossing terminates the face walk for that mesh early.
    if (failures.length !== start || garments.some(mesh => invalid.has(mesh))) return;
    if (worn.includes('field_jacket') && worn.includes('cargo_pants')) {
      // Check both sides of the vent. Pressing it away from a hand can
      // also push its lining through the pocket flap on the thigh.
      const belt = figure.bones.spine_01.getWorldPosition(new Vector3()).y;
      const belowWaist = (mesh, indices, face) => face.some(p => p.y < belt - .045 * figure.root.scale.y);
      const coat = garments.filter(m => m.material.name === 'Garment_outerwear');
      const trousers = garments.filter(m => m.material.name === 'Garment_bottom');
      const hit = crossingTest(coat, belowWaist)(trousers);
      if (hit) failures.push(where + ' coat and trousers cross at ' + xyz(hit.point));
    }
    const names = [...new Set(garments.map(m => m.material.name))].join('/');
    for (const ray of waist.rays) {
      failures.push(where + ' ' + names + ' waist gap from ' + xyz(ray.origin) + ' towards ' + xyz(ray.direction));
    }
  }
  try {
    const layers = figure.lod.map((meshes, level) => meshes.slice(original[level].count));
    for (const [level, garments] of layers.entries()) {
      const materials = new Set(garments.map(mesh => mesh.material));
      if (materials.size < recipe.wardrobe.length) failures.push('LOD' + level + ' missing garment');
      for (const mesh of garments) {
        const where = 'LOD' + level + ' ' + mesh.material.name;
        if (!check(where, () => checkMesh(mesh, figure.skeleton))) invalid.add(mesh);
        for (const resource of [mesh.geometry, mesh.material, ...Object.values(mesh.material).filter(x => x?.isTexture)]) {
          if (!resource || resources.has(resource)) continue;
          const record = { label: where + ' ' + (resource.isTexture ? 'texture' : resource.type), count: 0 };
          resources.set(resource, record);
          resource.addEventListener('dispose', () => record.count++);
        }
      }
    }
    for (const [name, pose] of Object.entries(poses)) {
      if (!check(name, () => figure.setPose(pose))) continue;
      for (const [level, garments] of layers.entries()) {
        const where = name + ' LOD' + level;
        check(where, () => checkSurface(level, garments, where));
      }
    }
  } finally {
    check('dispose', () => figure.dispose());
  }
  for (const level of original.keys()) {
    const mesh = skin(figure.lod[level]);
    if (mesh.geometry !== base.scene.getObjectByName(mesh.name).geometry) failures.push('LOD' + level + ' skin not restored');
  }
  for (const record of resources.values()) {
    if (record.count !== 1) failures.push(record.label + ' disposed ' + record.count + ' times');
  }
  if (failures.length) assert.fail(failures.map(message => label + ' ' + message).join('\n'));
}

// HUMAN_BASES alone runs one outfit per base. WARDROBE_FILTER selects all
// matching IDs. HUMAN_SWEEP distributes uniform height scales over builds.
const folder = process.env.HUMAN_BASES, sweep = process.env.HUMAN_SWEEP;
const statures = Object.keys(contract.presets.stature);
const builds = sweep ? Object.keys(contract.presets.build) : ['athletic'];
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' catalog fit and disposal', async t => {
    const base = await loadHuman(join(folder, file));
    for (const [i, build] of builds.entries()) {
      for (const stature of sweep === 'all' ? statures : [statures[i % statures.length]]) {
        for (const wardrobe of sweep || filter ? looks : looks.slice(0, 1)) {
          const label = [file, build, stature, ...wardrobe].join(' ');
          await t.test(label, () => checkOutfit(base, { level: 'live', build, stature, wardrobe }, label));
        }
      }
    }
  });
}

// Every piece in the cut that its base does not wear by itself, and in both with a sweep.
const cuts = { female: 'straight', male: 'fitted' }, cutting = id => library.wardrobe.get(id).options.includes('cut');
const inCut = (look, cut) => look.map(id => cutting(id) ? { id, cut } : id);
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' wears either cut', async t => {
    const base = await loadHuman(join(folder, file)), own = cuts[file.split('_')[0]];
    const all = [...looks, ['basic_top', 'basic_shorts', 'shoes'], ['long_sleeve', 'trousers', 'shoes'], ['jacket', 'trousers', 'shoes']];
    const tried = sweep || filter ? all : [['pique_polo', 'jeans', 'derby'], ['jacket', 'pencil_skirt', 'evening_pump'], ['shift_dress', 'penny_loafer']];
    for (const cut of sweep ? Object.values(cuts) : [own]) for (const look of tried) {
      const label = [file, cut, ...look].join(' ');
      await t.test(label, () => checkOutfit(base, { level: 'live', wardrobe: inCut(look, cut) }, label));
    }
  });
}
