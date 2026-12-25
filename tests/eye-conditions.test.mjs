// Eyes that differ: which eye changes, what a heavy lid leaves alone, and what
// is left once the figure is gone.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eyeConditions, readConditions, redden } from '../src/optics/conditions.mjs';
import { liveEyes } from '../src/optics/conditions/layer.mjs';

test('neutral options ask for nothing and wrong ones are refused', () => {
  assert.deepEqual(readConditions({ heterochromia: { eye: 'l', irisHex: '#557799', sector: { width: 0 } }, strabismus: { eye: 'l' }, ptosis: { eye: 'r', amount: 0 }, cataract: 0, bloodshot: { l: 0 }, circles: 0 }), {});
  assert.deepEqual(readConditions({ bloodshot: .5, cataract: { r: 1 } }), { cataract: { l: 0, r: 1 }, bloodshot: { l: .5, r: .5 } });
  for (const [bad, says] of [[{ squint: 1 }, /Unknown field squint/], [{ ptosis: { eye: 'left' } }, /'l' or 'r'/], [{ strabismus: { eye: 'l', yaw: 30 } }, /-25 to 25/], [{ strabismus: { eye: 'l', pitch: -16 } }, /-15 to 15/],
    [{ heterochromia: { eye: 'l', irisHex: 'blue' } }, /#rrggbb/], [{ cataract: { l: 2 } }, /from 0 to 1/], [{ circles: '1' }, /finite circles/], [{ bloodshot: null }, /as an object/]]) {
    assert.throws(() => eyeConditions(bad), says, JSON.stringify(bad));
  }
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : [];

// Heights of both margins over the middle of the pupil, the upper one first, in millimetres.
function margins(human, side) {
  const { eyeLids, eyeSpan, eyeA } = liveEyes(human).material.userData.eye, e = side === 'l' ? 0 : 1, at = -eyeSpan[e].x / eyeSpan[e].y * (eyeLids.length - 1), i = Math.floor(at);
  const row = eyeLids[i].clone().lerp(eyeLids[i + 1], at - i), mm = 1000 * eyeA.x;
  return e ? [row.z * mm, row.w * mm] : [row.x * mm, row.y * mm];
}
const axis = (human, side) => new Vector3(0, 1, 0).transformDirection(human.bones['eye_' + side].matrixWorld);

for (const file of files) {
  test(file + ' a heavy lid comes down alone and still blinks shut', async () => {
    const base = await loadHuman(join(folder, file)), plain = assembleHuman(base, { level: 'preview' }), heavy = assembleHuman(base, { level: 'preview' }, { plugins: [eyeConditions({ ptosis: { eye: 'l', amount: .6 } })] });
    const [upper, lower] = margins(plain, 'l'), [low, still] = margins(heavy, 'l');
    assert.ok(upper - low > 2.2 && upper - low < 3.8, 'down by ' + (upper - low));
    assert.ok(Math.abs(still - lower) < .15, 'the lower lid moved by ' + (still - lower));
    // Clothes take a copy of the skin while the figure is made.
    const dressed = assembleHuman(base, { level: 'preview', wardrobe: ['basic_top'] }, { plugins: [eyeConditions({ ptosis: { eye: 'l', amount: .6 } })] });
    margins(dressed, 'l').forEach((height, i) => assert.ok(Math.abs(height - [low, still][i]) < .1, 'dressed ' + height));
    dressed.dispose();
    margins(plain, 'r').forEach((height, i) => assert.ok(Math.abs(margins(heavy, 'r')[i] - height) < .15));
    heavy.setPose({ morphs: { blink: 1 } });
    for (const side of ['l', 'r']) {
      const [top, bottom] = margins(heavy, side);
      assert.ok(top - bottom < .1, side + ' stays open by ' + (top - bottom));
    }
    plain.dispose();
    heavy.dispose();
  });

  test(file + ' one eye turns away and the other meets the target', async () => {
    const base = await loadHuman(join(folder, file)), entry = { gaze: [.2, 1.6, 2] }, plain = assembleHuman(base, { level: 'preview' }), human = assembleHuman(base, { level: 'preview' }, { plugins: [eyeConditions({ strabismus: { eye: 'r', yaw: 15 } })] });
    for (const one of [plain, human]) one.setPose(entry);
    const apart = side => axis(plain, side).angleTo(axis(human, side)) * 180 / Math.PI;
    assert.ok(apart('l') < .01 && Math.abs(apart('r') - 15) < .5, apart('l') + ' and ' + apart('r'));
    // Yaw goes to the figure's left, which for the right eye is towards the nose.
    assert.ok(axis(human, 'r').x > axis(plain, 'r').x);
    plain.dispose();
    human.dispose();
  });

  test(file + ' changes the eye that is named, at every level and in files', async () => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base, { level: 'preview', irisHex: '#4a2e1a' }, { plugins: [eyeConditions({ heterochromia: { eye: 'l', irisHex: '#6f97b8' }, cataract: { r: 1 }, circles: 1 })] });
    const far = human.lod[1].find(({ material }) => material.name === 'Human_eyes'), { position, color } = far.geometry.attributes, blue = { l: 0, r: 0 }, pale = { l: 0, r: 0 };
    for (let i = 0; i < position.count; i++) {
      const side = position.getX(i) > 0 ? 'l' : 'r', [r, , b] = [0, 1, 2].map(c => color.getComponent(i, c));
      if (b > 1.3 * r && r > .01) blue[side]++;
      if (position.getZ(i) > human.meta.eyes[side][2] + .011 && Math.hypot(position.getX(i) - human.meta.eyes[side][0], position.getY(i) - human.meta.eyes[side][1]) < .0005 && r > .1) pale[side]++;
    }
    assert.ok(blue.l && !blue.r, JSON.stringify(blue));
    assert.ok(pale.r && !pale.l, JSON.stringify(pale));
    // The picture for files holds both eyes, the left one first. Look half way out on the iris and in the pupil.
    const live = liveEyes(human), { material: { map: { image } } } = live.userData.plain();
    assert.equal(image.width, 2 * image.height);
    const pixel = (side, out) => { const k = 4 * (image.height / 2 * image.width + side * image.height + Math.round(image.height / 2 * (1 + out))); return [...image.data.subarray(k, k + 3)]; };
    const mean = side => { const all = [.34, .36, .38, .40, .42].map(out => pixel(side, out)); return [0, 1, 2].map(c => all.reduce((sum, rgb) => sum + rgb[c], 0) / all.length); };
    assert.ok(mean(0)[2] > mean(0)[0] && mean(1)[0] > mean(1)[2], JSON.stringify([mean(0), mean(1)]));
    assert.ok(pixel(1, .02)[1] > 60 && pixel(0, .02)[1] < 30, JSON.stringify([pixel(1, .02), pixel(0, .02)]));
    // So do the layers for path tracers.
    const layers = Object.fromEntries(live.userData.film.meshes().map(({ name, material }) => [name.slice(5), material]));
    assert.ok(layers.iris_l.map !== layers.iris_r.map && layers.pupil_r.color.g > .1 && layers.pupil_l.color.g < .001);
    human.dispose();
  });

  test(file + ' redness is shared by its callers and leaves with the last', async () => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base, { level: 'preview' }), { material } = liveEyes(human), rims = human.lod[0].find(mesh => mesh.material.name === 'Human_waterline').material;
    const before = [material.customProgramCacheKey(), rims.onBeforeCompile, rims.customProgramCacheKey()];
    const one = redden(human), two = redden(human);
    assert.equal(material.customProgramCacheKey(), before[0], 'calm eyes keep their program');
    one.set(.2, .7);
    two.set(.5);
    const { layers: [{ uniforms: { eyeRed } }, ...more] } = material.userData;
    assert.equal(more.length, 0);
    assert.deepEqual(eyeRed.value.toArray(), [.5, .7]);
    one.dispose();
    assert.deepEqual(eyeRed.value.toArray(), [.5, .5]);
    assert.throws(() => two.set(2), /from 0 to 1/);
    two.dispose();
    assert.deepEqual([material.customProgramCacheKey(), rims.onBeforeCompile, rims.customProgramCacheKey()], before);
    human.dispose();
  });
}
