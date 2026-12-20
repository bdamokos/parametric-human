import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import { foundation } from '../src/wardrobe/foundation.mjs';

// A measured torso with a narrow waist, a fuller chest and an isolated
// surface detail. A maximum-depth projection passes that detail straight
// through the cloth. Averaging the whole chest loses the supported shape.
function fit(spec, spike = 0) {
  const pos = [], skin = [], weight = [];
  for (let j = 0; j <= 30; j++) for (let i = 0; i < 128; i++) {
    const h = j * .016, a = i * Math.PI / 64;
    const curve = centre => Math.exp(-(((h - centre) / .071) ** 2));
    const front = .125 + .047 * curve(.272) - .04 * curve(.123);
    const detail = j === 17 && i === 6 ? spike : 0;
    pos.push((.176 - .037 * curve(.122)) * Math.sin(a), h, front * Math.cos(a) + detail);
    skin.push(0, 0, 0, 0);
    weight.push(1, 0, 0, 0);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geometry.setAttribute('skinIndex', new Float32BufferAttribute(skin, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weight, 4));
  const figure = { meta: { family: 'female' }, skeleton: { bones: [{ name: 'spine_02' }] } };
  return foundation({ figure, body: { geometry }, belt: 0, shoulder: new Vector3(.20, .407, 0), spec });
}

test('the supported front rejects local peaks and heavier cloth bridges the waist', () => {
  const knit = { weave: 'rib', ease: .009 };
  const top = fit(knit), detailed = fit(knit, .025), coat = fit({ slot: 'outerwear', weave: 'tweed', ease: .017 });
  for (let i = 0; i < 16; i++) {
    const h = .18 + .01 * i;
    assert.ok(Math.abs(top.section(h).front - detailed.section(h).front) < .001);
  }
  const suppression = form => form.section(.27).front - form.section(.12).front;
  assert.ok(suppression(top) > .035);
  assert.ok(suppression(coat) < .65 * suppression(top));
  assert.ok(coat.section(.12).width > top.section(.12).width);
});

test('casual folds start at different heights on the two side seams and stay on grain between fittings', () => {
  const spec = { weave: 'fleece', ease: .017 };
  const { panel } = fit(spec), again = fit(spec);
  let distinct = 0;
  for (let i = 0; i < 22; i++) {
    const h = i * .01, left = panel(.91, h), right = panel(-.91, h);
    assert.deepEqual(again.panel(.91, h), left);
    if (Math.hypot(left.z - right.z, left.x + right.x) > .002) distinct++;
  }
  assert.ok(distinct >= 5, 'mirrored pressure folds');
});
