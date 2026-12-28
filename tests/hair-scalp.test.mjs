// The follicle layer on the scalp, and the cuts that rely on it.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { AddEquation, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, Vector3, ZeroFactor } from 'three';
import { assembleHuman, contract, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const layerOf = (human, level = 0) => human.lod[level].find(m => m.material.name === 'Human_scalp');
const skinOf = (human, level = 0) => human.lod[level].find(m => m.material.name === contract.asset.materials.skin);

// The share of the skin that the layer hides at each of its vertices, with
// the direction of the vertex from the centre of the scalp the hair was fitted
// to. Both in the bind pose: a stance moves the head.
function shares(human) {
  const layer = layerOf(human), { uv, color } = layer.geometry.attributes, points = fittedPositions(layer);
  const { centre, radii } = human.lod[0].find(m => m.userData.groom).userData.groom;
  const { image: { data, width } } = layer.material.userData.follicles.cover;
  return Array.from(new Set(layer.geometry.index.array), i => {
    const at = [uv.getX(i), uv.getY(i)].map(x => Math.min(width - 1, Math.max(0, Math.floor(x * width))));
    const d = new Vector3().fromArray(points, 3 * i).sub(centre), height = 1000 * d.y, unit = d.divide(radii);
    return { share: data[4 * (at[1] * width + at[0]) + 3] / 255 * color.getW(i), height, reach: unit.length(), d: unit.normalize() };
  });
}

// A missing alpha factor makes every strand edge show the page behind the
// canvas instead of the scene.
test('strand coverage never thins out the alpha of the canvas', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'bob' });
  const { material } = human.lod[0].find(m => m.material.name === 'Hair_bob_cards');
  assert.ok(material.alphaToCoverage && !material.transparent);
  assert.deepEqual([material.blending, material.blendEquation, material.blendSrc, material.blendDst, material.blendSrcAlpha, material.blendDstAlpha],
    [CustomBlending, AddEquation, OneFactor, ZeroFactor, OneFactor, OneMinusSrcAlphaFactor]);
  human.dispose();
});

test('the follicles lie a hair off the body and leave with the hair', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'buzz' });
  for (const level of [0, 1]) {
    const layer = layerOf(human, level), body = skinOf(human, level);
    assert.ok(layer, 'LOD' + level);
    // Offline renderers and exports have no depth offset to tell the two apart.
    const [over, skin] = [layer, body].map(mesh => mesh.geometry.attributes.position), p = new Vector3(), q = new Vector3();
    for (const i of new Set(layer.geometry.index.array)) {
      const gap = p.fromBufferAttribute(over, i).distanceTo(q.fromBufferAttribute(skin, layer.geometry.userData.under[i]));
      assert.ok(gap > .0001 && gap < .0003, 'vertex ' + i + ' is ' + 1e3 * gap + ' mm off');
    }
    assert.equal(layer.skeleton, body.skeleton);
    assert.ok(layer.geometry.index.count < body.geometry.index.count);
    // Bakes read the blend of skin and hair here.
    const tones = Array.from(new Set(layer.geometry.index.array), i => layer.userData.colorAt(i).r), bare = body.material.color.r;
    assert.ok(Math.abs(Math.max(...tones) - bare) < 1e-6 && Math.min(...tones) < .5 * bare);
  }
  human.dispose();
  const low = assembleHuman(syntheticHuman(), { hair: 'buzz', level: 'crowd' });
  assert.ok(!layerOf(low), 'low quality has no textures to draw follicles with');
  low.dispose();
});

// Catches a layer that is made anew whenever lips, lids or hands move, which
// took half of each frame of a figure that talks.
test('the follicles stay as they are while the face moves, and follow the skin under them', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'buzz' }), layer = layerOf(human), body = skinOf(human);
  const { uv, color } = layer.geometry.attributes, { index } = layer.geometry, { under } = layer.geometry.userData, { position } = body.geometry.attributes;
  const elsewhere = Array.from({ length: position.count }, (_, i) => i).find(i => !under.includes(i));
  position.setX(elsewhere, position.getX(elsewhere) + .001);
  position.needsUpdate = true;
  human.setPose({ morphs: { blink: 1, jaw_open: .5 } });
  assert.ok(layer.geometry.attributes.uv === uv && layer.geometry.attributes.color === color && layer.geometry.index === index, 'the layer is another');
  const own = layer.geometry.attributes.position, before = own.getZ(7), { version } = own;
  position.setZ(under[7], position.getZ(under[7]) + .001);
  position.needsUpdate = true;
  human.setPose({});
  assert.ok(Math.abs(own.getZ(7) - before - .001) < 1e-6 && own.version > version, 'the layer stays behind the skin');
  human.dispose();
});

// A coarser layer over a subdivided body dips below the skin between its
// vertices and leaves bare diamonds along the hairline.
test('the follicles lie on the very triangles that the body draws', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'low_ponytail', level: 'preview', wardrobe: ['basic_top'] });
  const faces = ({ geometry: { index, userData: { under } } }) => Array.from({ length: index.count / 3 }, (_, k) => [0, 1, 2].map(j => index.getX(3 * k + j)).map(i => under?.[i] ?? i).join());
  const drawn = new Set(faces(skinOf(human, 0)));
  assert.ok(faces(layerOf(human, 0)).every(face => drawn.has(face)));
  human.dispose();
});

// A painted edge reads as a cap. The skin takes more than 2 mm to darken.
test('partings of bare skin run between the locs all over the head', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'locs', level: 'preview' });
  const crown = shares(human).filter(({ d }) => d.y > .55);
  const bare = crown.filter(({ share }) => share < .3).length / crown.length, full = crown.filter(({ share }) => share > .6).length / crown.length;
  assert.ok(bare > .06 && bare < .5 && full > .3, (100 * bare).toFixed(0) + ' % bare, ' + (100 * full).toFixed(0) + ' % covered');
  human.dispose();
});

test('no hairline is a hard line', () => {
  for (const hair of ['bob', 'long', 'short', 'pixie', 'braid', 'low_ponytail', 'buzz', 'fade']) {
    const human = assembleHuman(syntheticHuman(), { hair }), { map, userData: { follicles: { span } } } = layerOf(human).material, { data, width } = map.image;
    // The map spans about twice the size of the head.
    const run = Math.round(2 / (2 * span / width)), at = (i, j) => data[4 * (j * width + i) + 3] / 255;
    let step = 0, most = 0;
    for (let j = 0; j < width - run; j++) for (let i = 0; i < width - run; i++) {
      step = Math.max(step, Math.abs(at(i, j) - at(i + run, j)), Math.abs(at(i, j) - at(i, j + run)));
      most = Math.max(most, at(i, j));
    }
    assert.ok(step < .8 * most, hair + ' goes from bare to ' + step.toFixed(2) + ' of ' + most.toFixed(2) + ' within 2 mm');
    human.dispose();
  }
});

for (const file of bases) {
  test(file + ' a fade grades evenly from bare skin to full tone', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { hair: 'fade' }), all = shares(human);
    // Beside the ear and at the back, in columns two centimetres wide.
    for (const angle of [1.57, -1.57, 2.7, -2.7]) {
      const column = all.filter(({ d }) => Math.abs(Math.atan2(d.x, d.z) - angle) < .12).sort((a, b) => a.height - b.height);
      const level = share => column.find(x => x.share > share)?.height ?? Infinity;
      const run = level(.8) - level(.08);
      assert.ok(run > 9 && run < 60, angle + ' grades over ' + run.toFixed(1) + ' mm');
      assert.ok(column.at(-1).share > .9, angle + ' ends at ' + column.at(-1).share);
    }
    human.dispose();
  });

  // The crown rises above the ellipsoid of the fit. It is not an ear.
  test(file + ' the whole crown of a buzz cut has follicles, the ears have none', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { hair: 'buzz' }), all = shares(human);
    const crown = all.filter(({ d }) => d.y > .5 && d.z < .5);
    assert.ok(crown.length > 20, crown.length + ' vertices');
    const bare = crown.filter(({ share }) => share < .6);
    assert.equal(bare.length, 0, bare.length + ' of ' + crown.length + ' bare');
    const ears = all.filter(({ d, reach }) => reach > 1.12 && Math.abs(d.x) > .8 && d.y < .2);
    const hairy = ears.filter(({ share }) => share > .05);
    assert.equal(hairy.length, 0, hairy.length + ' of ' + ears.length + ' with hair');
    human.dispose();
  });

  // Flat pads or ribbons cannot pass for hair wound into a cord.
  test(file + ' locs are round cords', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { hair: 'locs' });
    const { uv, position } = human.lod[0].find(m => m.material.name === 'Hair_locs_cards').geometry.attributes, ratios = [];
    const p = i => new Vector3().fromBufferAttribute(position, i);
    for (let start = 0, end = 1; end <= uv.count; end++) {
      if (end < uv.count && uv.getY(end) === uv.getY(start)) continue;
      if (end - start > 3) {
        const ring = Array.from({ length: end - start - 1 }, (_, k) => p(start + k)), centre = ring.reduce((a, b) => a.clone().add(b)).divideScalar(ring.length);
        const reach = ring.map(q => q.distanceTo(centre));
        // Not the closed tips.
        if (Math.max(...reach) > .002) ratios.push(Math.min(...reach) / Math.max(...reach));
      }
      start = end;
    }
    ratios.sort((a, b) => a - b);
    assert.ok(ratios.length > 1000, ratios.length + ' rings');
    assert.ok(ratios[Math.floor(.15 * ratios.length)] > .7, 'a cross-section as flat as ' + ratios[Math.floor(.15 * ratios.length)].toFixed(2));
    human.dispose();
  });
}

// A missing patch stays on the same side of the scalp when the parting
// changes sides. Compare the loss of cover away from the hairline, where
// the follicles of the two cuts would otherwise look alike.
for (const file of bases) test(file + ' keeps patch locations when the hair is mirrored', async () => {
  const base = await loadHuman(join(folder, file));
  const mask = mirror => {
    const human = assembleHuman(base, {
      level: 'live', hair: { id: 'buzz', mirror }, hairLoss: { id: 'alopecia_areata', strength: 1, seed: 7 },
    });
    const data = layerOf(human).material.map.image.data.slice();
    human.dispose();
    return data;
  };
  const a = mask(false), b = mask(true);
  let opposite = 0, hidden = 0;
  for (let k = 3; k < a.length; k += 4) {
    if (Math.abs(a[k] - b[k]) > 120) opposite++;
    if (a[k] > 160) hidden++;
  }
  assert.ok(hidden > 5000 && opposite < .01 * hidden, opposite + ' pixels differ by half their cover');
  for (const level of ['crowd', 'live']) {
    const human = assembleHuman(base, { age: 85, level, hair: 'short', hairLoss: 'alopecia_totalis' });
    for (const lod of human.lod) assert.ok(!lod.some(m => m.material.name === 'Human_scalp'), 'no residual fuzz on the bare scalp');
    human.dispose();
  }
});
