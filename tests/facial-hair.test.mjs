import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from 'parametric-human/population/bodies';
import { articulate } from 'parametric-human/solvers';
import { singleBeard } from '../src/body-hair/beard.mjs';
import { beardGrowth, beardHair, facialHair as parts, facialHairCatalog as styles, standsSingly } from '../src/facial-hair.mjs';
import { chartAt, onHead } from '../src/skin/chart.mjs';
import { crossingTest, eachFace } from './support/clearance.mjs';
import { budgetOf } from './support/shader-budget.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const skin = level => level.find(m => m.material.name === contract.asset.materials.skin);
const beard = level => level.find(m => m.material.name === 'Facial_hair');
// Beards that have not closed are cards in the second level of detail only.
const levelsOf = style => standsSingly(style) ? [1] : [0, 1];
const world = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

test('facial hair keeps tint, geometry and disposal local to each figure', () => {
  const base = syntheticHuman(), plain = assembleHuman(base), facialHair = { id: 'trim', color: '#765538' };
  assert.throws(() => assembleHuman(base, { facialHair: { id: 'trim', color: 'brown' } }), /color/);
  assert.throws(() => assembleHuman(base, { facialHair: { id: 'trim', style: 'goatee' } }), /style/);
  const clean = plain.lod.map(level => skin(level).geometry.attributes.position.array.slice());
  const human = assembleHuman(base, { skinHex: '#bb9966', facialHair });
  const other = assembleHuman(base, { facialHair });
  const owned = new Set();
  for (const [lod, level] of human.lod.entries()) {
    assert.equal(beard(plain.lod[lod]), undefined);
    assert.deepEqual(skin(level).geometry.attributes.position.array, clean[lod]);
    assert.equal(skin(level).material.color.getHexString(), human.skinHex.slice(1));
    const mesh = beard(level), copy = beard(other.lod[lod]);
    assert.notEqual(mesh.geometry, copy.geometry);
    assert.notEqual(mesh.material, copy.material);
    assert.equal(mesh.material.color.getHexString(), '765538');
    assert.ok(mesh.material.vertexColors && mesh.geometry.index.count > 0);
    for (const name of ['position', 'color', 'normal']) {
      const attr = mesh.geometry.attributes[name];
      assert.ok(attr.array.every(Number.isFinite));
      assert.deepEqual(attr.array, copy.geometry.attributes[name].array);
    }
    human.setLOD(lod);
    assert.ok(mesh.visible && !mesh.userData.contact && !beard(human.lod[1 - lod]).visible);
    owned.add(mesh.material).add(mesh.geometry);
  }
  assert.ok(beard(human.lod[0]).geometry.index.count > beard(human.lod[1]).geometry.index.count);
  for (const resource of owned) resource.addEventListener('dispose', () => assert.ok(owned.delete(resource)));
  human.dispose();
  human.dispose();
  assert.equal(owned.size, 0);
  other.setPose({ joints: { head: { yaw: -35 } } });
  other.dispose();
  plain.dispose();
});

test('every style of the library is listed, builds and takes the colour of the hair', () => {
  const base = syntheticHuman();
  assert.throws(() => assembleHuman(base, { facialHair: 'mullet' }), /mullet/);
  assert.deepEqual(styles.map(({ id }) => id).sort(), library.facialHair.ids().sort());
  for (const { id, label, color } of styles) {
    assert.ok(label && /^[a-z][a-z0-9_]*$/.test(id));
    const human = assembleHuman(base, { hair: { id: 'short', color }, facialHair: id });
    for (const lod of levelsOf({ id })) {
      const level = human.lod[lod];
      assert.ok(beard(level).geometry.attributes.position.array.every(Number.isFinite), id);
      assert.equal('#' + beard(level).material.color.getHexString(), color);
    }
    human.dispose();
  }
});

// Hairs of a level of detail, as the number of strands, their mean length
// from root to tip and their mean width at the root.
function hairs(human, lod) {
  const { index, attributes: { position, spread } } = beard(human.lod[lod]).geometry;
  const count = spread ? spread.array.findIndex((v, i) => i % 4 === 3 && v) >> 2 : position.count;
  // A strand of n vertices has n - 2 triangles.
  const strand = spread || !count ? 3 : Math.round(2 + 2 / (3 * count / index.count - 1)), at = i => new Vector3().fromBufferAttribute(position, i);
  let length = 0, width = 0;
  for (let i = 0; i < count; i += strand) {
    width += at(i).distanceTo(at(i + 1));
    length += at(i).lerp(at(i + 1), .5).distanceTo(at(i + strand - 1));
  }
  return { position, strand, count: count / strand, length: length * strand / count, width: width * strand / count };
}

test('density and patches thin a beard, and leave it as it is by default', () => {
  const base = syntheticHuman(), wear = facialHair => {
    const human = assembleHuman(base, { facialHair }), found = hairs(human, 1);
    human.dispose();
    return found;
  };
  for (const id of ['stubble', 'trim', 'full_beard']) {
    const usual = wear(id), same = wear({ id, density: 1, patchy: 0 }), thin = wear({ id, density: .4 }), patchy = wear({ id, patchy: .8 });
    assert.deepEqual(same.position.array, usual.position.array);
    for (const less of [thin, patchy]) {
      assert.ok(less.count > 0 && less.count < .85 * usual.count, `${id}: ${less.count} of ${usual.count}`);
      assert.ok(less.position.array.every(Number.isFinite));
    }
    assert.ok(thin.length < usual.length && thin.width < usual.width, `${id} keeps coarse hairs where it is thin: ${[thin.length, usual.length, thin.width, usual.width]}`);
    assert.equal(wear({ id, density: 0 }).count, 0);
  }
  for (const name of ['density', 'patchy']) {
    for (const value of [-.1, 1.1]) assert.throws(() => wear({ id: 'trim', [name]: value }), new RegExp(name + ' from 0 to 1'));
    for (const value of ['1', NaN, null]) assert.throws(() => wear({ id: 'trim', [name]: value }), new RegExp('finite facial hair ' + name));
  }
  assert.throws(() => wear({ id: 'trim', patches: 1 }), /patches/);
});

test('facial hair is for adults', () => {
  const base = syntheticHuman();
  assert.throws(() => assembleHuman(base, { age: 17, facialHair: 'wisps' }), RangeError);
  for (const [stage, age] of [['child', undefined], ['adult', 17], [undefined, undefined]]) {
    assert.throws(() => parts.stubble.install({ options: {}, figure: { meta: { stage }, recipe: { age } }, meta: { stage }, recipe: { age } }), /Facial hair is for adult/);
    assert.throws(() => singleBeard({ facialHair: 'wisps' }).install({ meta: { stage }, recipe: { age } }), /adult/);
  }
  assembleHuman(base, { age: 18, facialHair: 'wisps' }).dispose();
});

test('facial hair thins and shortens gradually across the cheek and neckline', () => {
  const normal = new Vector3(.65, 0, .76);
  const sample = (id, x, z, downs) => downs.map(down => beardHair(new Vector3(x, -down, z), normal, false, { id }));
  for (const [id, x, z, downs] of [
    ['trim', 48, -7, [48, 53, 60, 67, 76]],
    ['full_beard', 48, -7, [48, 53, 60, 67, 76]],
    ['stubble', 48, -7, [32, 41, 49, 56, 76]],
    ['goatee', 20, 12, [123, 118, 112, 105]],
    ['full_beard', 8, -13, [125, 120, 114, 107]],
  ]) {
    const fringe = sample(id, x, z, downs), inner = fringe.at(-1), outer = fringe[0];
    assert.ok(outer && inner && outer.growth > 0 && outer.growth < .3 * inner.growth, id);
    assert.ok(outer.length < .7 * inner.length, id);
    fringe.slice(1).forEach((hair, i) => assert.ok(hair.growth >= fringe[i].growth, id));
  }
});

test('moustache and full beard grow across the philtrum and its recessed flanks', () => {
  for (const id of ['moustache', 'full_beard']) {
    for (const [point, normal] of [
      [[0, -62.75, 31], [0, .69, .73]],
      [[12, -55, 22], [.2, .3, .92]],
      [[-12, -55, 22], [-.2, .3, .92]],
    ]) {
      const hair = beardHair(new Vector3(...point), new Vector3(...normal).normalize(), false, { id });
      assert.ok(hair?.growth > .25, id + ' is bare at ' + point);
    }
    assert.equal(beardHair(new Vector3(0, -72, 29), new Vector3(0, -.57, .82), false, { id }), undefined);
  }
});

test('trim and full beard reach the temple behind the cheek band, with finer hair at the back', () => {
  const normal = new Vector3(.94, 0, .34).normalize();
  for (const id of ['trim', 'full_beard']) {
    const at = (down, z) => beardHair(new Vector3(61, -down, z), normal, false, { id });
    const front = at(34, -55), behind = at(29, -64);
    assert.ok(behind?.growth > 0 && behind.growth < front.growth, id);
    assert.ok(behind.length < front.length, id);
    assert.equal(at(29, -72), undefined);
  }
});

test('trim and full beard taper at the temple while keeping roots against the scalp hair', () => {
  const normal = new Vector3(.94, 0, .34).normalize();
  for (const id of ['trim', 'full_beard']) {
    const at = (down, z = -43) => beardHair(new Vector3(61, -down, z), normal, false, { id });
    const [top, middle, bottom] = [0, 14, 32].map(down => at(down));
    assert.ok(top.growth > 0 && top.growth < .65 * bottom.growth, id);
    assert.ok(top.growth < middle.growth && middle.growth < bottom.growth, id);
    assert.ok(top.length < .7 * bottom.length && top.length < middle.length, id);
    assert.ok(at(0, -54).growth > top.growth, id);
  }
});

test('moustache ends have less growth and shorter hairs than the middle', () => {
  const normal = new Vector3(.2, .3, .92).normalize();
  for (const id of ['moustache', 'goatee', 'full_beard']) {
    const middle = beardHair(new Vector3(12, -55, 22), normal, false, { id });
    const end = beardHair(new Vector3(27, -63, 18), normal, false, { id });
    assert.ok(end.growth < .6 * middle.growth && end.length < .7 * middle.length, id);
  }
});

test('beard layers leave the skin shader and vertex layout within the same budget', () => {
  const base = syntheticHuman(), plain = assembleHuman(base), withHair = assembleHuman(base, { facialHair: 'stubble' });
  try {
    for (const [lod, level] of withHair.lod.entries()) {
      const bare = skin(plain.lod[lod]), grown = skin(level);
      assert.deepEqual(Object.keys(grown.geometry.attributes).sort(), Object.keys(bare.geometry.attributes).sort());
      assert.deepEqual(budgetOf(grown.material), budgetOf(bare.material));
    }
  } finally {
    withHair.dispose();
    plain.dispose();
  }
});

test('a razor finds hair over the beard and the upper neck, in the order in which it comes in', () => {
  const ahead = new Vector3(0, 0, 1), aside = new Vector3(.9, 0, .43), down = new Vector3(0, -.8, .6);
  const spots = { lip: [[11, -55, 30], ahead], chin: [[5, -104, 24], ahead], cheek: [[50, -72, -14], aside], neck: [[8, -122, -22], down] };
  const at = (name, ...rest) => beardGrowth(new Vector3(...spots[name][0]), spots[name][1], ...rest);
  for (const name of Object.keys(spots)) {
    const { growth, cover, flow } = at(name);
    assert.ok(growth > 0 && growth <= 1 && cover > 0 && cover <= 1, name);
    assert.ok(Math.abs(flow.length() - 1) < 1e-9 && flow.y < -.6, name);
  }
  const left = name => at(name, false, { density: .4 }).cover / at(name).cover;
  assert.ok(left('chin') > 1.5 * left('cheek') && left('lip') > left('cheek'));
  for (const [point, normal] of [[[0, -72, 28], ahead], [[45, -30, 11], ahead], [[0, 30, 30], ahead], [[20, -152, -46], down], [[80, -10, -60], aside]]) assert.equal(beardGrowth(new Vector3(...point), normal), undefined);
  // The lip of the female base lies higher and further forwards.
  assert.ok(beardGrowth(new Vector3(11, -50, 34), ahead, true).growth > .5);
  assert.equal(beardGrowth(new Vector3(0, -67, 32), ahead, true), undefined);
});

// On dark hair the pale fibres stand out from the pigment. Count opaque
// texels on cards and lit tips on stubble, where the sheet is only an average.
function paleBeard({ material, geometry: { attributes: { color, spread } } }) {
  let pale = 0, count = 0;
  if (material.map) {
    const { data } = material.map.image;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 250) {
      count++;
      pale += material.color.r * (data[i] / 255) ** 2.2 > .15;
    }
  } else {
    for (let i = 2; i < color.count && !spread.getW(i); i += 3) {
      count++;
      pale += material.color.r * color.getX(i) > .15;
    }
  }
  assert.ok(count > 0);
  return pale / count;
}

function greying(base, age, grey, id) {
  const color = '#222222', human = assembleHuman(base, {
    level: 'live', age, ageing: { grey },
    hair: { id: 'short', color }, facialHair: { id, color },
  });
  try {
    const level = human.lod[0], cards = level.filter(mesh => mesh.material.name.startsWith('Hair_'));
    let white = 0, count = 0;
    for (const { geometry: { attributes: { aged } } } of cards) if (aged) {
      for (let i = 0; i < aged.count; i++) white += aged.getX(i);
      count += aged.count;
    }
    return { scalp: count ? white / count : 0, beard: paleBeard(beard(level)) };
  } finally {
    human.dispose();
  }
}

const folder = process.env.HUMAN_BASES;
if (folder) test('beard cards and stubble keep pace with scalp greying', async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  for (const id of ['trim', 'stubble']) {
    let previous = -1;
    for (const age of [25, 43, 55, 67, 87]) {
      const { scalp, beard } = greying(base, age, 0, id);
      const at = `${id} at ${age}: beard ${beard}, scalp ${scalp}`;
      assert.ok(Math.abs(beard - scalp) < .13, at);
      assert.ok(beard > previous, at);
      if (age === 25) assert.equal(beard + scalp, 0, at);
      if (age === 43) assert.ok(beard < .09, at);
      if (age === 87) assert.ok(beard > .85 && scalp > .85, at);
      previous = beard;
    }
  }
});

if (folder) test('the seeded greying trait changes the scalp and beard at the same age', async () => {
  const base = await loadHuman(join(folder, 'male_base.glb')), age = 56;
  const traits = Array.from({ length: 12 }, (_, seed) => appearanceOf({ sex: 'male', age }, { seed }).ageing.grey);
  for (const id of ['trim', 'stubble']) {
    const late = greying(base, age, Math.min(...traits), id);
    const early = greying(base, age, Math.max(...traits), id);
    assert.ok(early.scalp - late.scalp > .1 && early.beard - late.beard > .1, `${id}: ${JSON.stringify({ late, early })}`);
  }
});

if (folder) test('black stubble can turn silver, and the same bristles lighten as age increases', async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  const stages = [25, 55, 65, 87].map(age => {
    const human = assembleHuman(base, { age, facialHair: { id: 'stubble', color: '#000000' } });
    const { material, geometry: { attributes: { color, spread } } } = beard(human.lod[0]);
    const bristles = [];
    for (let i = 2; i < color.count && !spread.getW(i); i += 3) bristles.push(material.color.r * color.getX(i));
    human.dispose();
    return bristles;
  });
  assert.ok(stages[0].length && stages[0].every(v => v === 0));
  assert.ok(stages[1].some(v => v > 0) && stages[1].some(v => v === 0), 'midlife is salt and pepper');
  for (let i = 1; i < stages.length; i++) {
    assert.equal(stages[i].length, stages[0].length);
    assert.ok(stages[i].every((v, j) => v >= stages[i - 1][j]), 'one bristle darkened with age');
  }
  assert.ok(stages.at(-1).filter(v => v > .25).length > .85 * stages[0].length);
});

if (folder) test('a smile in the initial pose cannot change where moustache tufts grow', async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  const roots = pose => {
    const human = assembleHuman(base, { pose, level: 'live', facialHair: 'moustache' });
    try {
      human.setPose({});
      return human.lod.map(level => beard(level).geometry.attributes.position.array.slice());
    } finally {
      human.dispose();
    }
  };
  const open = { morphs: { jaw_open: 1, expr_smile_duchenne: .85 } };
  assert.deepEqual(roots(open), roots({}));
});

// Fails when stubble gets lighter or darker from further off, when its shade
// leaves the skin, or when an export or a bake finds the shade beside the hairs.
test('the shade that stands for stubble far off lies on the skin and holds as much hair', () => {
  const human = assembleHuman(syntheticHuman(), { facialHair: 'stubble' });
  human.setPose({ joints: { head: { yaw: 25 } } });
  for (const level of human.lod) {
    const { index, attributes: { position, spread } } = beard(level).geometry, face = new Triangle();
    const corners = t => [0, 1, 2].map(k => index.getX(3 * t + k)), at = i => new Vector3().fromBufferAttribute(position, i);
    let hair = 0, shade = 0, closed = 0;
    for (let t = 0; t < index.count / 3; t++) {
      const [a, b, c] = corners(t), area = face.set(at(a), at(b), at(c)).getArea();
      if (!spread.getW(a)) { hair += area; continue; }
      closed = Math.max(closed, area);
      const [d, e, f] = [a, b, c].map(i => at(i).add(new Vector3(spread.getX(i), spread.getY(i), spread.getZ(i))));
      shade += face.set(d, e, f).getArea() * ([a, b, c].reduce((sum, i) => sum + spread.getW(i), 0) / 3 - 1);
    }
    assert.ok(hair > 0 && closed < 1e-12);
    assert.ok(Math.abs(shade / hair - 1) < .1, `${shade / hair} of the hair`);
    const mesh = beard(level), body = skin(level), open = new Vector3(), found = new Vector3();
    for (let i = 0; i < spread.count; i += 97) if (spread.getW(i)) {
      open.copy(at(i)).add(new Vector3(spread.getX(i), spread.getY(i), spread.getZ(i))).applyMatrix4(mesh.matrixWorld);
      let least = Infinity;
      for (let v = 0; v < body.geometry.attributes.position.count; v++) least = Math.min(least, open.distanceTo(body.getVertexPosition(v, found).applyMatrix4(body.matrixWorld)));
      assert.ok(least < .0004, `${least} m off the skin`);
    }
  }
  human.dispose();
});

// Locate roots independently on the visible skin. A tuft starts midway between
// its first two vertices.
function attachments(human, lod) {
  const mesh = beard(human.lod[lod]), body = skin(human.lod[lod]);
  const eyes = human.bones.eye_l.getWorldPosition(new Vector3()).lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const samples = [[11, -55, 30], [-11, -55, 30], [5, -98, 27], [42, -76, 5], [-62, -35, -33]]
    .map(p => ({ target: new Vector3(...p).multiplyScalar(.001).add(eyes), distance: Infinity }));
  const root = i => world(mesh, i).lerp(world(mesh, i + 1), .5);
  for (let i = 0; i < mesh.geometry.attributes.position.count; i += 4) {
    const p = root(i);
    for (const sample of samples) {
      const distance = p.distanceTo(sample.target);
      if (distance < sample.distance) Object.assign(sample, { distance, i, p });
    }
  }
  const triangle = new Triangle(), hit = new Vector3();
  eachFace(body, (points, box, ids) => {
    for (const sample of samples) {
      if (box.distanceToPoint(sample.p) > 1e-6) continue;
      triangle.set(...points).closestPointToPoint(sample.p, hit);
      const gap = hit.distanceTo(sample.p);
      if (gap < (sample.gap ?? Infinity)) {
        const weights = triangle.getBarycoord(hit, new Vector3());
        Object.assign(sample, { gap, weights, ids });
      }
    }
  });
  for (const { distance, gap } of samples) {
    assert.ok(distance < .012, 'missing moustache, chin, cheek or sideburn');
    assert.ok(gap < 1e-6, 'detached root before posing');
  }
  return () => {
    for (const { i, weights, ids } of samples) {
      const expected = new Vector3();
      ids.forEach((id, j) => expected.addScaledVector(world(body, id), weights.getComponent(j)));
      assert.ok(root(i).distanceTo(expected) < 2e-6, mesh.name + ' slipped on the posed skin');
    }
  };
}

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' trim follows the fitted jaw, lips and cheeks through poses and LOD changes', async () => {
    const base = await loadHuman(join(folder, file));
    const human = assembleHuman(base, {
      age: 75, morphs: { face_soft: .3, height_delta: .7 }, hair: 'short', facialHair: 'trim',
    });
    const check = [attachments(human, 0), attachments(human, 1)];
    for (const pose of [
      { joints: { head: { yaw: 41, pitch: -18 } }, root: { yaw: .45, x: .73 }, scale: .88, morphs: { jaw_open: 1 } },
      { joints: { spine: { twist: 22 } }, morphs: { expr_upper_lip_raise_l: .82, expr_smile_social_r: .9 } },
      { morphs: { expr_lip_pucker: 1 } }, {},
    ]) {
      human.setLOD(1);
      human.setPose(pose);
      check[1]();
      human.setLOD(0);
      check[0]();
    }
    human.dispose();

    // Skin subdivision runs after the hair is installed. An earlier binding
    // would leave roots on the old, flat cheek triangles.
    const studio = assembleHuman(base, { level: 'preview', facialHair: 'trim' });
    const follow = attachments(studio, 0);
    studio.setPose({ morphs: { expr_smile_duchenne: .8, jaw_open: .5 } });
    follow();
    studio.dispose();
  });
}

// The face map names the red of the lips, the nose down to its wings and the
// ears on every base. No style may put a root there.
const bare = {
  lips: (d, y) => { const along = Math.max(0, 1 - (d / .072) ** 2) ** .6; return d < .07 && y > .59 - .043 * along && y < .576 + .036 * along; },
  nose: (d, y) => d < .055 && y > .3 && y < .465,
  ears: (d, y) => Math.hypot((d - .478) / .05, (y - .375) / .085) < .95,
};
for (const file of folder ? (await readdir(folder)).filter(name => name === 'female_base.glb') : []) {
  test('no style grows on the lips, the nose or the ears of the female base', async () => {
    const base = await loadHuman(join(folder, file));
    for (const { id } of styles) {
      const [lod] = levelsOf({ id }), human = assembleHuman(base, { facialHair: id }), body = skin(human.lod[lod]), mesh = beard(human.lod[lod]), { uv } = body.geometry.attributes;
      const { count, strand } = hairs(human, lod), rows = new Map(), row = y => Math.floor(1000 * y);
      for (let i = 0; i < count * strand; i += strand) {
        const p = world(mesh, i).lerp(world(mesh, i + 1), .5);
        rows.set(row(p.y), [...rows.get(row(p.y)) ?? [], p]);
      }
      const found = [], seen = { lips: 0, nose: 0, ears: 0 }, triangle = new Triangle(), hit = new Vector3();
      eachFace(body, (points, box, ids) => {
        const map = ids.map(i => onHead(uv.getX(i), uv.getY(i)) && chartAt(uv.getX(i), uv.getY(i)));
        const place = map.every(Boolean) && Object.keys(bare).find(name => map.every(([s, y]) => bare[name](Math.abs(s), y)));
        if (!place) return;
        seen[place]++;
        triangle.set(...points);
        for (let y = row(box.min.y); y <= row(box.max.y); y++) for (const p of rows.get(y) ?? []) if (box.distanceToPoint(p) < 1e-6 && triangle.closestPointToPoint(p, hit).distanceTo(p) < 1e-6) found.push([place, ...map.flat().map(v => +v.toFixed(3))]);
      });
      assert.ok(Object.values(seen).every(n => n > 20), JSON.stringify(seen));
      assert.deepEqual(found, [], id);
      human.dispose();
    }
  });
}

// Skin points in millimetres from the midpoint of the eyes, on both sides of
// the face, and the styles that grow hair there. The rest stay clean-shaven.
const growth = {
  lip: [[11, -55, 30], ['trim', 'stubble', 'wisps', 'moustache', 'goatee', 'full_beard']],
  chin: [[5, -104, 24], ['trim', 'stubble', 'wisps', 'goatee', 'full_beard']],
  corner: [[30, -84, 15], ['trim', 'stubble', 'goatee', 'full_beard']],
  cheek: [[45, -76, -2], ['trim', 'stubble', 'full_beard']],
  sideburn: [[65, -30, -42], ['trim', 'stubble', 'full_beard']],
  cheekbone: [[45, -30, 11], []],
  mouth: [[0, -72, 28], []],
  neck: [[20, -152, -46], []],
};

for (const file of folder ? (await readdir(folder)).filter(name => /^(female|male)_base.glb$/.test(name)) : []) {
  test(file + ' keeps moustache cards out of the mouth through a smile, speech and an open jaw', async () => {
    const base = await loadHuman(join(folder, file));
    const poses = [
      { morphs: { jaw_open: .38, expr_lip_part: .5, expr_smile_duchenne: .9 } },
      articulate({ TH: 1 }),
      articulate({ O: .85, I: .15 }, { expr_smile_duchenne: .8 }),
      { morphs: { jaw_open: 1, expr_lip_stretch: .3 } },
      { morphs: { jaw_open: .6, expr_upper_lip_raise_l: 1, expr_upper_lip_raise_r: 1 } },
    ];
    for (const id of ['moustache', 'full_beard']) {
      const human = assembleHuman(base, { age: 33, level: 'live', facialHair: id, wardrobe: ['basic_top', 'jeans'] });
      try {
        for (const [lod, level] of human.lod.entries()) {
          human.setLOD(lod);
          const mesh = beard(level), inside = level.filter(m => /^Human_(teeth|gums|tongue|throat|mouth)$/.test(m.material.name));
          assert.ok(inside.length && mesh.geometry.index.count);
          for (const pose of poses) {
            human.setPose(pose);
            const hit = crossingTest(inside)([mesh]);
            assert.ok(!hit, `${id} LOD${lod} crosses ${hit?.meshA.material.name} at ${hit?.point.toArray()} in ${JSON.stringify(pose)}`);
          }
        }
      } finally {
        human.dispose();
      }
    }
  });
}

for (const file of folder ? (await readdir(folder)).filter(name => name === 'male_base.glb') : []) {
  test('each style grows in its own region, within budget and rooted in the posed skin', async () => {
    const base = await loadHuman(join(folder, file));
    for (const { id } of styles) {
      const human = assembleHuman(base, { facialHair: id });
      const eyes = human.bones.eye_l.getWorldPosition(new Vector3()).lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5);
      const levels = levelsOf({ id }), triangles = levels.map(lod => beard(human.lod[lod]).geometry.index.count / 3);
      assert.ok(triangles[0] < 60000 && !(triangles[1] >= triangles[0] / 2), id + ' is too heavy: ' + triangles);
      for (const lod of levels) {
        const mesh = beard(human.lod[lod]), { index, attributes: { position } } = mesh.geometry;
        // A strand of n vertices has n - 2 triangles. Its broad root is centred
        // between its first two vertices.
        // The shade of stubble comes after the strands.
        const { spread } = mesh.geometry.attributes, count = spread ? spread.array.findIndex((v, i) => i % 4 === 3 && v) >> 2 : position.count;
        const strand = spread ? 3 : Math.round(2 + 2 / (3 * count / index.count - 1));
        assert.ok(Number.isInteger(count / strand));
        const root = i => world(mesh, i).lerp(world(mesh, i + 1), .5);
        const roots = Array.from({ length: count / strand }, (_, i) => root(i * strand));
        for (const [place, [point, wearers]] of Object.entries(growth)) for (const side of [1, -1]) {
          const target = new Vector3(point[0] * side, point[1], point[2]).multiplyScalar(.001).add(eyes);
          const near = roots.some(p => p.distanceTo(target) < .006);
          assert.equal(near, wearers.includes(id), id + ' LOD' + lod + ' ' + place);
        }
        human.setLOD(lod);
        human.setPose({ joints: { head: { yaw: 30, pitch: 12 } }, morphs: { jaw_open: 1, expr_smile_social_l: .8 } });
        const posed = Array.from({ length: 24 }, (_, i) => root(Math.floor((i + .5) / 24 * roots.length) * strand));
        const gaps = posed.map(() => Infinity), triangle = new Triangle(), hit = new Vector3();
        eachFace(skin(human.lod[lod]), (points, box) => posed.forEach((p, i) => {
          if (box.distanceToPoint(p) < 1e-5) gaps[i] = Math.min(gaps[i], triangle.set(...points).closestPointToPoint(p, hit).distanceTo(p));
        }));
        assert.ok(Math.max(...gaps) < 2e-6, id + ' LOD' + lod + ' left the skin');
        human.setPose({});
      }
      human.dispose();
    }
  });
}

for (const file of folder ? (await readdir(folder)).filter(name => /^(female|male)_base.glb$/.test(name)) : []) {
  test('a beard that has not closed grows hair by hair on ' + file, async () => {
    const base = await loadHuman(join(folder, file)), female = file.startsWith('female'), { l, r } = base.scene.userData[contract.asset.userDataKey].eyes, eyes = new Vector3().fromArray(l).lerp(new Vector3().fromArray(r), .5);
    const grown = facialHair => {
      const human = assembleHuman(base, { facialHair }), { hairs: found } = human.plugins.get('single-beard'), body = skin(human.lod[0]), { position, uv } = body.geometry.attributes;
      assert.equal(beard(human.lod[0]), undefined);
      const at = { lip: 0, chin: 0, cheek: 0, neck: 0 }, p = new Vector3(), corner = new Vector3();
      for (let i = 0; i < found.count; i++) {
        const corners = [0, 1, 2].map(k => found.corners[3 * i + k]), part = [0, 1, 2].map(k => found.share[3 * i + k]);
        p.set(0, 0, 0);
        corners.forEach((v, k) => p.addScaledVector(corner.fromBufferAttribute(position, v), part[k]));
        p.sub(eyes).multiplyScalar(1000);
        if (p.y < -112) at.neck++; else if (Math.abs(p.x) > 36) at.cheek++; else if (p.y < -84) at.chin++; else at.lip++;
        const map = corners.map(v => onHead(uv.getX(v), uv.getY(v)) && chartAt(uv.getX(v), uv.getY(v)));
        if (map.every(Boolean)) for (const name of ['lips', 'nose']) assert.ok(!map.every(([s, y]) => bare[name](Math.abs(s), y)), 'a hair on the ' + name);
      }
      const { count } = found;
      human.dispose();
      return { ...at, count };
    };
    const usual = grown({ id: 'trim', density: .85 }), thin = grown({ id: 'trim', density: .4 }), wisps = grown('wisps');
    for (const name of ['lip', 'chin', 'cheek', 'neck']) assert.ok(usual[name] > 40, `${name} ${usual[name]}`);
    assert.ok(thin.count < .6 * usual.count && thin.cheek < .4 * usual.cheek, JSON.stringify([thin, usual]));
    assert.ok(wisps.lip > 10 && wisps.chin > 10 && wisps.cheek < 5 && wisps.count < .25 * usual.count, JSON.stringify([female, wisps, usual]));
  });
}
