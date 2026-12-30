// What a look from the front shows of ears and nose: round lobes, and nostrils that lead into the dark.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { attachTargets } from '../src/geometry.mjs';
import { chartAt } from '../src/skin/chart.mjs';
import { body } from './support/mouth.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, { abs, hypot, max, min } = Math;
const without = name => !folder ? 'Set HUMAN_BASES' : !existsSync(join(folder, name + '.glb')) && 'no ' + name + '.glb';
const file = name => join(folder, name + '.glb');

/** The lightest shade in the nostrils as a share of the skin right below them. */
function nostrils(human) {
  const { color, uv } = body(human).geometry.attributes, light = i => color.getX(i) + color.getY(i) + color.getZ(i), inside = [], below = [];
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    const [s, y] = chartAt(u, v);
    if (hypot((abs(s) - .027) / .012, (y - .478) / .0085) < .5) inside.push(light(i));
    else if (abs(s) < .03 && y > .505 && y < .53) below.push(light(i));
  }
  assert.ok(inside.length > 3 && below.length > 3, [inside.length, below.length].join());
  return max(...inside) / min(...below);
}

for (const variant of ['female', 'male']) test(variant + ' lobes end round and nostrils are dark', { skip: without(variant + '_base') }, async () => {
  const base = await loadHuman(file(variant + '_base')), human = assembleHuman(base, { hair: null, wardrobe: [] });
  human.root.updateMatrixWorld(true);
  const skin = body(human), p = new Vector3(), { count } = skin.geometry.attributes.position;
  for (const side of [1, -1]) {
    // The lowest point of the lobe in each millimetre from the cheek outwards.
    const lobe = human.socket(side > 0 ? 'ear_l' : 'ear_r').getWorldPosition(new Vector3()), low = new Map();
    for (let i = 0; i < count; i++) {
      skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).sub(lobe).multiplyScalar(1000);
      const x = Math.round(side * p.x);
      if (abs(p.z) > 9 || p.y < -5 || p.y > 9 || x < -7 || x > 4) continue;
      low.set(x, min(low.get(x) ?? Infinity, p.y));
    }
    const least = (from, to) => min(...[...low].filter(([x]) => x >= from && x <= to).map(([, y]) => y));
    const [root, middle, outside] = [least(-6, -5), least(-1, 1), least(4, 4)];
    assert.ok(middle < root - .7 && middle < outside - 1, [root, middle, outside].join());
  }
  assert.ok(nostrils(human) < .5, nostrils(human));
  human.dispose();
  assert.ok(skin.geometry.attributes.position, 'the mesh has its points back');
});

test('a child keeps the lobes and the nostrils of its base', { skip: without('child_07') }, async () => {
  const base = await loadChild(file('child_07')), child = assembleChild(base);
  assert.equal(child.form.lobesRound, false);
  assert.ok(nostrils(child) > .8, nostrils(child));
  child.dispose();
});

// A target that one figure adds in use would otherwise turn up in the skin of all, and the points would outlive their base.
test('figures of one base share the skin with the round lobes, and it goes with the base', () => {
  const base = syntheticHuman(), source = base.scene.getObjectByName('LOD0_body').geometry, [one, other] = [0, 1].map(() => body(assembleHuman(base, { level: 'crowd' }))), { geometry } = other, targets = geometry.morphAttributes.position?.length ?? 0;
  assert.equal(one.geometry, geometry);
  assert.notEqual(geometry, source);
  const move = geometry.attributes.position.clone(), undo = [];
  attachTargets(one, [{ name: 'own', move, tilt: move }], source, release => undo.push(release));
  assert.equal(one.geometry.morphAttributes.position.length, targets + 1);
  assert.equal(geometry.morphAttributes.position?.length ?? 0, targets);
  let gone = 0;
  geometry.addEventListener('dispose', () => gone++);
  for (const release of undo) release();
  assert.equal(gone, 0);
  source.dispose();
  assert.equal(gone, 1);
});
