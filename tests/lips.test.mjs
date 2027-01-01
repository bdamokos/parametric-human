// How the mouth looks from the front: the outline of rounded lips on the drawn
// triangles, and the light on lips, tongue and back teeth.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ShaderChunk } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { planSpeech, sampleViseme } from 'parametric-human/solvers';
import { body, surface } from './support/mouth.mjs';
import { compile } from './support/shader-budget.mjs';

const folder = process.env.HUMAN_BASES, STEP = .25;
const without = name => !folder ? 'Set HUMAN_BASES' : !existsSync(join(folder, name + '.glb')) && 'no ' + name + '.glb';
const { abs, atan2, hypot, max, min, PI } = Math;

/** The opening as rows of [x, edge of the lower lip, edge of the upper lip], in mm. */
function outline(human) {
  const mesh = body(human), { uv1 } = mesh.geometry.attributes, side = i => .5 - uv1.getY(i), far = i => abs(60 * (hypot(4 * uv1.getX(i) - 2, 2 - 4 * uv1.getY(i)) - 1)), rows = new Map();
  for (const [k, lip] of [i => side(i) < .004, i => side(i) > -.004].entries()) for (const face of surface(mesh, i => far(i) < 14 && lip(i)).faces) {
    for (let e = 0; e < 3; e++) {
      const [a, b] = [face[e], face[(e + 1) % 3]].map(p => [1000 * p.x, 1000 * p.y]).sort((p, q) => p[0] - q[0]);
      for (let n = Math.ceil(a[0] / STEP); n * STEP <= b[0]; n++) {
        if (a[0] === b[0]) break;
        const y = a[1] + (n * STEP - a[0]) / (b[0] - a[0]) * (b[1] - a[1]), row = rows.get(n) ?? [n * STEP, -Infinity, Infinity];
        row[k + 1] = k ? min(row[2], y) : max(row[1], y);
        rows.set(n, row);
      }
    }
  }
  return [...rows.values()].filter(row => row.every(Number.isFinite)).sort((a, b) => a[0] - b[0]);
}

/** How far in mm the corners of the mouth are from the middle. */
function cornerOf(mesh) {
  const { uv1 } = mesh.geometry.attributes, line = surface(mesh, i => abs(60 * (hypot(4 * uv1.getX(i) - 2, 2 - 4 * uv1.getY(i)) - 1)) < 1.5);
  return max(...line.faces.flat().map(p => abs(1000 * p.x)));
}

/** Width and height of the opening in mm, and by how many degrees the lower lip turns at most within 2 mm. */
function measure(human) {
  // Beside the corners the skin of the cheek has two edges as well. The opening goes on from the middle.
  const rows = outline(human), gap = ([, low, up]) => up - low > .4, middle = rows.findIndex(([x]) => x >= 0), shut = rows.findIndex((row, i) => i > middle && !gap(row));
  const open = rows.slice(rows.findLastIndex((row, i) => i < middle && !gap(row)) + 1, shut < 0 ? undefined : shut), edge = open.slice(8, -8), slope = (a, b) => atan2(b[1] - a[1], b[0] - a[0]) * 180 / PI;
  let turn = 0;
  for (let i = 4; i < edge.length - 4; i++) turn = max(turn, abs(slope(edge[i], edge[i + 4]) - slope(edge[i - 4], edge[i])));
  // By how much the line of the closed lips climbs again on its way from the opening to a corner.
  let wave = 0;
  const corner = cornerOf(body(human));
  for (const way of [-1, 1]) {
    const beside = rows.filter(([x]) => abs(x) < corner && (way < 0 ? x < open[0][0] : x > open.at(-1)[0])).sort((a, b) => way * (a[0] - b[0]));
    let least = Infinity;
    for (const [, , up] of beside) {
      least = min(least, up);
      wave = max(wave, up - least);
    }
  }
  // The part of the line between the corners that stays shut, on the side where it is longer.
  const shutBeside = (corner - min(-open[0][0], open.at(-1)[0])) / (2 * corner);
  return { wide: open.length * STEP, tall: max(0, ...open.map(([, low, up]) => up - low)), turn, wave, shut: shutBeside };
}

const at = (list, t) => sampleViseme(planSpeech(list, { effort: 'normal' }), t), long = phoneme => at([{ phoneme, start: 0, end: 1 }], .5);
const we = at([{ phoneme: 'ə', start: 0, end: .1 }, { phoneme: 'w', start: .1, end: .19 }, { phoneme: 'ˈiː', start: .19, end: .35 }], .14);

for (const variant of ['female', 'male']) {
  test(variant + ' lips round to an oval without a corner in the lower lip', { skip: without(variant + '_base') }, async () => {
    const human = assembleHuman(await loadHuman(join(folder, variant + '_base.glb')), { level: 'preview', wardrobe: [], hair: null });
    assert.ok(human.meta.mouth.rounded, 'this body was built without finer lips');
    const of = pose => (human.setPose(pose), measure(human)), open = of(long('ɑː')), ee = of(long('iː'));
    // Ten people open their lips 15.2 mm wide and 5.1 mm high in o, and 12.3 by 3.3 mm in y, with the corners of
    // the mouth 45 mm apart, so a third of the line stays shut on each side (Bonneau et al. 2009). Less than that
    // looks like a hole punched into a pinched mouth. They did not measure oo. It gets about the limits of y, because
    // a higher opening still looks punched from across a table. In y people keep 37% of the line shut on each side.
    // The open o of "or" goes up to four fifths of the width of a or ee. In oo the shut line climbs by a millimetre to
    // the corners. Blind comparisons of four faces still preferred these lips to levelled ones every time.
    for (const [name, pose, tall, flat, shut, share, climb] of [['oo', long('uː'), 2.5, 4.5, .35, .7, 1.25], ['y', long('yː'), 2.5, 4.5, .35, .7, 1.25], ['w', we, 2.5, 4.5, .35, .7, 1.25], ['o', long('oː'), 4, 3.2, .3, .7, .85], ['or', long('ɔː'), 4, 4.2, .3, .85]]) {
      const m = of(pose), says = name + ' ' + JSON.stringify(m);
      assert.ok(m.tall > tall && m.wide > 1.2 * m.tall && m.wide < flat * m.tall && m.wide < share * min(open.wide, ee.wide), says);
      assert.ok(m.shut < shut, 'the lips stay shut beside a hole: ' + says);
      assert.ok(m.turn < 28, 'a corner in the lower lip: ' + says);
      if (climb) assert.ok(m.wave < climb, 'the shut lips beside the hole climb again: ' + says);
    }
    human.dispose();
  });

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
