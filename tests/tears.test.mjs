// Crying: the pose entry, where the tears run, and what a dry figure keeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eyeConditions } from '../src/optics/conditions.mjs';
import { wholeGlint } from '../src/optics/conditions/glint.mjs';
import { liveEyes } from '../src/optics/conditions/layer.mjs';
import { crying } from '../src/tears/index.mjs';
import { planTracks, readTears } from '../src/tears/plan.mjs';

const root = process.env.HUMAN_BASES, bases = {};
for (const family of ['female', 'male']) if (root) {
  const path = join(root, family + '_base.glb');
  if (await access(path).then(() => true, () => false)) bases[family] = await loadHuman(path);
}
const skip = Object.keys(bases).length < 2 && 'needs both bases in HUMAN_BASES', lengths = [.07, .07, .1, .1];

test('eyes fill and redden before the lids run over, and wrong entries are refused', () => {
  const early = readTears({ level: .3 });
  assert.ok(early.pool > .3 && early.redness > .2 && early.tracks === 0, JSON.stringify(early));
  assert.deepEqual(readTears({ level: 1 }), { level: 1, pool: 1, tracks: 1, redness: 1, time: 0 });
  assert.equal(readTears({ level: 1, tracks: 0 }).tracks, 0);
  for (const [bad, type, says] of [[{ level: 2 }, RangeError, /tears\.level/], [{ drops: 1 }, RangeError, /tears\.drops/], [{ time: NaN }, TypeError, /tears\.time/], [null, TypeError, /object/], [[], TypeError, /object/]]) {
    assert.throws(() => readTears(bad), error => error instanceof type && says.test(error.message), JSON.stringify(bad));
  }
  assert.throws(() => crying({ speed: 1 }), /speed/);
  assert.throws(() => crying({ seed: -1 }), RangeError);
});

// Catches drops that jump, run upwards or leave their track.
test('drops only run down, and nothing pops from one frame to the next', () => {
  for (let seed = 0, last; seed < 4; seed++, last = undefined) for (let i = 0; i <= 2400; i++) {
    const now = planTracks(readTears({ level: .9, time: i / 120 }), lengths, seed);
    assert.ok(now.filter(({ size, end }) => size > 0 || end > 0).length <= 2, 'a face has at most two drops');
    now.forEach((track, k) => {
      assert.ok(track.at >= 0 && track.at <= track.reach + 1e-9 && track.reach <= lengths[k]);
      if (!last) return;
      const before = last[k];
      if (before.size > 1e-5 && track.size > 1e-5) assert.ok(track.at >= before.at - 1e-9 && track.at - before.at < .003, `track ${k} at ${i / 120} s`);
      for (const name of ['size', 'end', 'reach', 'width']) assert.ok(Math.abs(track[name] - before[name]) < 2e-4, `${name} of track ${k} at ${i / 120} s`);
    });
    last = now;
  }
});

test('tears run from the lids down the cheeks and stay on the face', { skip }, () => {
  for (const [family, recipe] of [['female', {}], ['male', { age: 70 }], ['female', { morphs: { weight: 1 } }]]) {
    const human = assembleHuman(bases[family], recipe, { plugins: [crying()] }), { l: [ex, ey] } = human.meta.eyes;
    const material = human.lod[0].find(mesh => mesh.name === 'LOD0_body').material, key = material.customProgramCacheKey();
    human.setPose({ tears: { level: 0 } });
    assert.equal(material.customProgramCacheKey(), key, 'a dry figure keeps its plain skin');
    human.setPose({ tears: { level: 1 } });
    const shader = { uniforms: {}, vertexShader: '#include <skinning_pars_vertex>\n#include <begin_vertex>', fragmentShader: ['common', 'shadowmap_pars_fragment', 'color_fragment', 'normal_fragment_maps', 'clearcoat_normal_fragment_maps', 'lights_physical_fragment', 'aomap_fragment', 'lights_physical_pars_fragment', 'lights_fragment_begin'].map(name => `#include <${name}>`).join('\n') };
    material.onBeforeCompile(shader);
    const path = shader.uniforms.tearPath.value, points = path.length / 4;
    for (let k = 0; k < 4; k++) {
      const way = path.slice(k * points, (k + 1) * points), side = k % 2 ? -1 : 1;
      assert.ok(way.at(-1).w > .05, `${family} ${k} is only ${way.at(-1).w} m long`);
      assert.ok(Math.abs(way[0].y - ey) < .012 && Math.abs(side * way[0].x - ex) < .02, `${family} ${k} starts at the eye`);
      way.slice(1).forEach((p, i) => assert.ok(p.y < way[i].y + 1e-4 && side * p.x > .005, `${family} ${k} goes down at ${i}`));
    }
    human.setLOD(1);
    human.dispose();
  }
});

// Catches tears that stay behind when the pose is dry again.
test('tears in the eyes rise with the level and go again', { skip }, () => {
  const human = assembleHuman(bases.female, {}, { plugins: [crying()] }), plain = assembleHuman(bases.female, {});
  const film = figure => figure.lod[0].find(mesh => mesh.name === 'LOD0_tear').geometry.attributes.position.array.slice();
  human.setPose({ tears: { level: 1 } });
  plain.setPose({ tears: { level: 1 } });
  const wet = film(human), dry = film(plain);
  assert.ok(wet.some((x, i) => Math.abs(x - dry[i]) > .0004));
  human.setPose({});
  assert.deepEqual(film(human), dry);
  human.dispose();
  plain.dispose();
});

test('children do not take the adult plugin', () => {
  assert.throws(() => crying().install({ figure: { meta: { stage: 'child' } } }), /adult/);
});

// Catches a window mirrored twice, or one that stays in dry eyes.
test('full eyes mirror a window once, with other plugins for the eyes as well', { skip }, () => {
  for (const others of [[], [eyeConditions({ bloodshot: .5 })]]) {
    const human = assembleHuman(bases.female, {}, { plugins: [crying(), ...others] }), { layers } = liveEyes(human).material.userData, panes = () => layers.filter(layer => layer === wholeGlint).length;
    human.setPose({ tears: { level: 0 } });
    assert.equal(panes(), others.length);
    human.setPose({ tears: { level: 1 } });
    assert.equal(panes(), 1);
    human.setPose({});
    assert.equal(panes(), others.length);
    human.dispose();
  }
});
