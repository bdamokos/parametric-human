// The light on lips, tongue and back teeth.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ShaderChunk } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { compile } from './support/shader-budget.mjs';

const folder = process.env.HUMAN_BASES;
const without = name => !folder ? 'Set HUMAN_BASES' : !existsSync(join(folder, name + '.glb')) && 'no ' + name + '.glb';
const { abs, hypot, max, min } = Math;

for (const variant of ['female', 'male']) {
  test(variant + ' tongue and lips blur a shadow, and back teeth are no yellower than the cheeks beside them', { skip: without(variant + '_base') }, async () => {
    const human = assembleHuman(await loadHuman(join(folder, variant + '_base.glb')), { level: 'live', wardrobe: [], hair: null });
    const text = name => compile(human.lod[0].find(({ material }) => material.name === name).material).fragmentShader;
    // A lamp that covers `wide` metres with a map of 2048 texels, turned a quarter about the view.
    const radius = (fragment, wide, line) => {
      const [, rule] = /getShadow\([^;]*?(max\( ?directionalLightShadow\.shadowRadius[^;]*?shadowMapSize\.x ?\))/.exec(fragment) ?? [];
      assert.ok(rule, 'the edge of a shadow is as the lamp draws it');
      const smoothstep = (a, b, x) => (x = min(1, max(0, (x - a) / (b - a)))) * x * (3 - 2 * x);
      return Function('directionalLightShadow', 'directionalShadowMatrix', 'i', 'vMouth', 'max', 'abs', 'smoothstep', 'vec3', 'length', 'return ' + rule)(
        { shadowRadius: 1.5, shadowMapSize: { x: 2048 } }, [[{ x: 0 }, { x: 1 / wide }, { x: 0 }]], 0, { w: line }, max, abs, smoothstep, (...v) => v, v => hypot(...v));
    };
    const [tongue, skin] = ['Human_tongue', 'Human_skin'].map(text), mm = (r, wide) => r / 2048 * wide * 1000;
    for (const wide of [.5, 1, 3]) {
      assert.ok(mm(radius(tongue, wide, 0), wide) > 2, 'tongue under a lamp of ' + wide + ' m');
      for (const line of [-5, 0, 5]) assert.ok(mm(radius(skin, wide, line), wide) > 2, 'lips under a lamp of ' + wide + ' m');
      // The rest of the skin keeps the edge of the lamp.
      assert.equal(radius(skin, wide, 20), 1.5);
    }
    assert.equal(skin.match(/uniform mat4 directionalShadowMatrix/g).length, 1);

    // The colour that light in the corner of the mouth has on a white tooth: red leads, and green never does.
    const teeth = text('Human_teeth'), step = (a, b, x) => (x = min(1, max(0, (x - a) / (b - a)))) * x * (3 - 2 * x);
    const [around, kept, more] = [/vec3 around = ([^;]+);/, /vec3 kept = ([^;]+);/, /kept \*= ([^;]+);/].map(rule => rule.exec(teeth)[1]);
    const colour = (seen, back, up, hole) => [0, 1, 2].map(channel => [around, kept, more].reduce((sum, rule) => sum * Function('seen', 'near', 'mouthPlane', 'vMouth', 'hole', 'mix', 'smoothstep', 'vec3', 'return ' + rule)(
      seen, Math.exp(-back / 17), { x: 0, z: hole }, { y: back, z: up }, hole, (x, y, t) => x + (y - x) * t, step, (...v) => v[channel] ?? v[0]), 1));
    assert.ok(colour(.3, 12, -6, 1)[0] < .6 * colour(.3, 3, -6, 1)[0], 'a row of teeth stands in the dark behind rounded lips');
    for (const [seen, back, up] of [[.5, 14, 0], [.3, 20, -6], [.15, 28, -6], [.1, 34, 2]]) {
      const [r, g, b] = colour(seen, back, up, 0), says = [seen, back, up, '→', r.toFixed(3), g.toFixed(3), b.toFixed(3)].join(' ');
      assert.ok(r > g && g < 1.06 * b, 'olive teeth: ' + says);
      assert.ok(r > .12 && r < .85, 'as light as front teeth or black: ' + says);
      assert.ok(colour(seen, back, up, 1)[0] < .7 * r, 'back teeth shine through the hole of an oo: ' + says);
    }
    human.dispose();
  });
}

test('only the mouth of an adult gets this light', { skip: without('child_07') }, async () => {
  const child = assembleChild(await loadChild(join(folder, 'child_07.glb')), { level: 'live' });
  const inside = child.lod.flat().filter(({ material }) => /Human_(skin|tongue)$/.test(material.name));
  assert.ok(inside.length > 1);
  for (const { material } of inside) assert.ok(!compile(material).fragmentShader.includes('max(directionalLightShadow.shadowRadius'), material.name);
  child.dispose();
  assert.ok(ShaderChunk.lights_fragment_begin.includes('directionalLightShadow.shadowRadius'));
});
