import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Group, ShaderLib, Vector3 } from 'three';
import { assembleHuman, breathVapor, fittedPositions, nursingHold } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman, parseGLB } from 'parametric-human/node';
import { pressureAmounts, pressureIds } from '../src/physiology/pressure.mjs';
import { readPostpartum } from '../src/physiology/postpartum.mjs';
import { striaePaint } from '../src/skin/striae.mjs';
import { skinTraits } from '../src/skin.mjs';
import { skinLayers, skinSurface } from '../src/skin/layers.mjs';
import { paintConditions, paintMarks } from '../src/skin/marks.mjs';
import { frameAt } from '../src/skin/places.mjs';

const adult = { kind: 'body', stage: 'adult' };
const marks = (minutesSinceRelease, strength = 1) => pressureIds.map(id => ({ id, minutesSinceRelease, strength }));
test('blood returns before the indentation relaxes, with no residual print', () => {
  for (const strength of [.2, .5, 1]) {
    const read = minutesSinceRelease => pressureAmounts({ strength, minutesSinceRelease });
    const first = read(0), flush = read(.3), half = read(7.5 + 15 * strength);
    assert.ok(first.pale > flush.pale * 5 && first.red < flush.red);
    assert.ok(first.depth > flush.depth && flush.depth > half.depth && half.depth > 0);
    assert.ok(flush.red > half.red && half.red > 0 && half.pale < .001);
    assert.deepEqual(read(15 + 30 * strength), { red: 0, depth: 0, pale: 0 });
  }
  for (const value of [-1, NaN, '3', Infinity]) assert.throws(() => skinTraits({ marks: marks(value) }), /minutesSinceRelease/);
  for (const extra of [{ side: 'both' }, { strength: 1.01 }, { at: 'forearm' }, { days: 1 }]) {
    assert.throws(() => skinTraits({ marks: [{ id: 'sock_cuff', ...extra }] }));
  }
  assert.throws(() => skinTraits({ marks: [{ id: 'waistband', side: 'left' }] }));
  assert.throws(() => skinTraits({ sebum: -1 }));
});

test('recovery requires an adult base and a bounded week and intensity', () => {
  const read = (weeks, age, meta = adult) => readPostpartum({ weeks }, meta, age);
  for (const age of [0, 13, 17.99]) assert.throws(() => read(0, age), /adult/);
  for (const kind of ['baby', 'child', 'teenager']) {
    assert.throws(() => read(0, 25, { ...adult, kind }), /adult/);
    assert.throws(() => read(0, 25, { ...adult, stage: kind }), /adult/);
  }
  for (const weeks of [-.01, 52.01, Infinity, NaN, null, undefined]) assert.throws(() => read(weeks), /weeks/);
  assert.throws(() => readPostpartum({ weeks: 8, striae: 1.01 }, adult), /striae/);
  assert.ok(read(2, 18).striae > read(2, 41).striae);
  assert.ok(read(6).abdomen < read(6).chest);
  for (const key of ['abdomen', 'chest']) {
    let last = read(0)[key];
    for (let week = .5; week <= 52; week += .5) {
      const now = read(week)[key];
      assert.ok(now < last && now >= 0);
      last = now;
    }
    assert.equal(last, 0);
  }
});

const folder = process.env.HUMAN_BASES;
const body = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name === 'Human_skin');
function budget(figure) {
  const mesh = body(figure);
  const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
  mesh.material.onBeforeCompile(shader);
  return { attributes: Object.keys(mesh.geometry.attributes).sort(),
    textures: Object.keys(shader.uniforms).filter(key => shader.uniforms[key].value?.isTexture).sort() };
}

// Sample through the UV rasterizer. This also catches a valid paint function
// whose bounding regions miss the body, or a band clipped at an island seam.
function extrema(surface, items, tone) {
  const layers = skinLayers(surface, items, tone.melanin);
  const lo = Array(6).fill(0), hi = Array(6).fill(0);
  for (const window of layers.windows) layers.scan(window, 192, (_, out) => {
    for (let i = 0; i < 6; i++) {
      lo[i] = Math.min(lo[i], out[i]);
      hi[i] = Math.max(hi[i], out[i]);
    }
  });
  return { lo, hi };
}

if (folder) test('pressure, shine and stretch marks share the skin layers on both bases', async t => {
  for (const sex of ['female', 'male']) await t.test(sex, async () => {
    const base = await loadHuman(join(folder, sex + '_base.glb'));
    assert.throws(() => assembleHuman(base, { age: 17, postpartum: { weeks: 0 } }), /from 18/);
    assert.throws(() => assembleHuman(base, { pregnancy: 20, postpartum: { weeks: 3 } }), /either pregnancy or postpartum/);
    const make = recipe => assembleHuman(base, { level: 'live', ...recipe });
    const clean = make(), plain = budget(clean);
    assert.ok(!plain.textures.includes('skinOwn') && !('postpartum' in body(clean).morphTargetDictionary));
    const surface = skinSurface(body(clean), clean.skeleton), skin = clean.skin.tone, seed = 193;
    for (const id of pressureIds) {
      const sample = t => extrema(surface, paintMarks(surface, skinTraits({ marks: [{ id, strength: 1, minutesSinceRelease: t }] }).marks, { skin, seed }), skin);
      const start = sample(0), later = sample(20);
      assert.ok(start.lo[1] < -.025 && start.hi[1] > .05, id + ' blanches and flushes');
      assert.ok(start.lo[3] < later.lo[3] && later.lo[3] < -.00001, id + ' indentation');
      assert.ok(start.hi[1] > later.hi[1] && later.hi[1] > 0, id + ' fading rim');
    }
    const oil = paintConditions(surface, { sebum: 1 }, { skin, seed });
    for (const place of ['forehead', 'nose', 'chin', 'cheek_l']) {
      const { point, n } = frameAt(surface, place), out = new Float64Array(6);
      for (const item of oil) item.paint(point.toArray(), n.toArray(), out);
      assert.ok(place === 'cheek_l' ? out[4] === 0 : out[4] > .1, place);
      out[4] = 0;
      assert.ok(out.every(v => !v));
    }
    for (const melanin of [.15, 2.8]) {
      const tone = { melanin, blood: .25 };
      const at = weeks => extrema(surface, striaePaint(surface, readPostpartum({ weeks }, adult, 30), seed, tone), tone);
      const early = at(0), late = at(52);
      assert.ok(early.hi[1] > .12 && early.hi[2] > .1 && early.lo[3] < 0);
      assert.ok(late.lo[0] < -.04 && late.hi[1] === 0 && late.hi[4] > early.hi[4]);
    }
    clean.dispose();
    const seen = recipe => {
      const figure = make(recipe);
      try { return budget(figure); } finally { figure.dispose(); }
    };
    assert.deepEqual(seen({ skin: { marks: marks(45) }, postpartum: { weeks: 52, striae: 0 } }), plain);
    // Even an otherwise unmodified body must not acquire a private morph sampler.
    assert.deepEqual(seen({ postpartum: { weeks: 0, striae: 0 } }), plain);
    const marked = seen({ skin: { marks: [{ id: 'raised_mole' }] } });
    assert.ok(marked.textures.includes('skinOwn'));
    assert.deepEqual(seen({ skin: { marks: marks(0), sebum: 1 }, postpartum: { weeks: 0 } }), marked);
  });
});

if (folder) test('recovery changes fitted geometry at both levels and returns to the same build', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  const sample = weeks => {
    const h = assembleHuman(base, { age: 31, chest: { size: .15 }, level: 'crowd', wardrobe: ['basic_top', 'basic_shorts'],
      ...weeks === undefined ? {} : { postpartum: { weeks, striae: 0 } } });
    try {
      return [0, 1].map(level => {
        const points = fittedPositions(body(h, level));
        const top = h.lod[level].find(m => m.material.name === 'Garment_top');
        const front = (p, min, max) => {
          let z = -Infinity;
          for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i]) < .14 && p[i + 1] > min && p[i + 1] < max) z = Math.max(z, p[i + 2]);
          return z;
        };
        return [front(points, .96, 1.08), front(points, 1.23, 1.33), front(fittedPositions(top), 1.06, 1.13), h.chest.volume.l];
      });
    } finally { h.dispose(); }
  };
  const baseline = sample(), initial = sample(0), middle = sample(6), end = sample(52);
  assert.deepEqual(end, baseline);
  assert.deepEqual(sample(), baseline);
  assert.ok(Math.abs(sample(51.99)[0][3] - end[0][3]) < 1e-5);
  for (const lod of [0, 1]) for (let i = 0; i < 4; i++) {
    assert.ok(initial[lod][i] > middle[lod][i] && middle[lod][i] > end[lod][i], JSON.stringify({ lod, i, initial, middle, end }));
  }
  // The band must still reach the front of a deep abdomen, not just its sides.
  const h = assembleHuman(base, { postpartum: { weeks: 0 }, proportions: { waist: { depth: 1.6 } }, level: 'live' });
  try {
    const surface = skinSurface(body(h), h.skeleton);
    const [band] = paintMarks(surface, [{ id: 'waistband', minutesSinceRelease: 0, strength: 1 }], { seed: 1, skin: h.skin.tone });
    const z = surface.joints.get('spine_01').z;
    for (const sign of [-1, 1]) {
      assert.ok(band.spots.some(([x, , depth]) => Math.abs(x) < .02 && (depth - z) * sign > .02));
    }
  } finally { h.dispose(); }
});

if (folder) test('the cold breath source follows posed lips in world space', async () => {
  const h = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { level: 'live' });
  try {
    const sample = (temperatureC, exhale) => breathVapor(h, { temperatureC, exhale });
    assert.equal(sample(20, 1), null);
    assert.equal(sample(-4, 0), null);
    assert.throws(() => sample(-4, 2), /exhale/);
    const children = [...h.bones.head.children];
    const before = sample(-6, 1);
    assert.deepEqual(h.bones.head.children, children);
    assert.ok(before.emission > sample(4, 1).emission);
    const eyes = new Vector3().lerpVectors(h.bones.eye_l.getWorldPosition(new Vector3()), h.bones.eye_r.getWorldPosition(new Vector3()), .5);
    assert.ok(eyes.y - before.position.y > .035 && before.position.distanceTo(eyes) < .11);
    h.setPose({ joints: { head: { yaw: 40 } }, morphs: { jaw_open: .5 } });
    const after = sample(-6, 1);
    assert.ok(after.position.distanceTo(before.position) > .025);
    assert.ok(after.direction.dot(before.direction) < .9);
    assert.ok(Math.abs(after.up.dot(after.direction)) < 1e-6);
    assert.ok(after.openingMm > before.openingMm);
    const parent = new Group();
    parent.add(h.root);
    parent.position.set(1, .3, -2);
    assert.ok(sample(-6, 1).position.sub(after.position).distanceTo(parent.position) < 1e-6);
  } finally { h.dispose(); }
});

if (folder) for (const file of readdirSync(folder).filter(name => /^child_.*\.glb$/.test(name))) {
  test(file + ' refuses recovery and feeding poses', async () => {
    const base = await loadChild(join(folder, file));
    assert.throws(() => assembleChild(base, { postpartum: { weeks: 0 } }), /postpartum/);
    const child = assembleChild(base, { level: 'crowd' });
    try { assert.throws(() => nursingHold(child), /adult/); } finally { child.dispose(); }
  });
}
if (folder && existsSync(join(folder, 'baby.glb'))) test('an infant base rejects adult traits', async () => {
  const baby = await parseGLB(await readFile(join(folder, 'baby.glb')));
  assert.throws(() => assembleHuman(baby, { postpartum: { weeks: 0 } }), /base/);
  assert.throws(() => nursingHold({ meta: baby.scene.userData.parametricHuman }), /adult/);
});
