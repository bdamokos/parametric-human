// What a plugin may paint, where, and how its shine changes.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { ShaderLib, Vector3 } from 'three';
import { assembleHuman, definePlugin } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, skinOf = figure => figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
const patches = list => ({ plugins: [definePlugin({ id: 'badge', skin: () => list })] });
const round = (x, y) => Math.hypot(x, y) < 18 ? { melanin: 2 } : null;

test('the frame and the sheen of a patch are checked', () => {
  const base = syntheticHuman(), make = patch => () => assembleHuman(base, {}, patches([{ reach: 5, paint() {}, ...patch }])).dispose(), frame = () => {};
  assert.throws(make({ frame: 'forehead' }), /frame must be a function/);
  assert.throws(make({ frame, at: 'forehead' }), /takes no at/);
  assert.throws(make({ frame, turn: 5 }), /takes no turn/);
  assert.throws(make({ at: 'forehead', sheen: 1 }), /sheen must be an object/);
  assert.throws(make({ at: 'forehead', sheen: { wet: 1 } }), /no wet/);
  assert.throws(make({ at: 'forehead', sheen: { coat: '1' } }), /sheen\.coat/);
  const many = Array.from({ length: 9 }, () => ({ at: 'forehead', reach: 5, paint() {}, sheen: {} }));
  assert.throws(() => assembleHuman(base, {}, patches(many)), /8 skin patches/);
});

for (const family of folder ? ['female', 'male'] : []) test(family + ' takes patches at a landmark and in a frame of their own', async t => {
  const base = await loadHuman(join(folder, family + '_base.glb')), { landmarks } = base.scene.userData.parametricHuman;
  const { position, uv } = base.scene.getObjectByName('LOD0_body').geometry.attributes, at = new Vector3();
  // A vertex in the middle of the front of each thigh.
  const thigh = side => {
    let best = Infinity, found;
    for (let i = 0; i < position.count; i++) {
      at.fromBufferAttribute(position, i);
      const d = Math.hypot(at.x - side * .1, at.y - .7) + (at.z > 0 ? 0 : 1);
      if (d < best) [best, found] = [d, i];
    }
    return found;
  };
  const [left, right] = [thigh(1), thigh(-1)];
  landmarks.thigh_front = { position: at.fromBufferAttribute(position, left).toArray(), offsets: {} };
  t.after(() => { delete landmarks.thigh_front; });
  const point = (surface, i) => new Vector3().fromArray(surface.points, 3 * i);
  const frame = surface => {
    // Refined skin has more vertices, but keeps those of the base first.
    const n = new Vector3().fromArray(surface.normals, 3 * right), y = new Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize();
    return { point: point(surface, right), n, x: y.clone().cross(n), y };
  };
  const shade = (figure, i) => {
    const { data, width, height } = skinOf(figure).userData.wholeColour(1024).image, o = 4 * (Math.floor(uv.getY(i) * height) * width + Math.floor(uv.getX(i) * width));
    return data[o] + data[o + 1] + data[o + 2];
  };
  for (const recipe of [{}, { morphs: { weight: 1 }, stature: 'tall', age: 70 }]) {
    const make = list => assembleHuman(base, { ...recipe, skinHex: '#d9a27d', level: 'live' }, patches(list)), plain = make([]), painted = make([{ at: 'thigh_front', reach: 20, paint: round }, { frame, reach: 20, paint: round }]);
    for (const i of [left, right]) assert.ok(shade(painted, i) < .7 * shade(plain, i), `${JSON.stringify(recipe)} vertex ${i}: ${shade(painted, i)} against ${shade(plain, i)}`);
    plain.dispose();
    painted.dispose();
  }
  const wrong = value => () => assembleHuman(base, { level: 'live' }, patches([{ frame: () => value, reach: 9, paint: round }]));
  assert.throws(wrong(null), /point, n, x, y/);
  assert.throws(wrong({ point: new Vector3(), n: new Vector3(0, 0, 1), x: new Vector3(1, 0, 0), y: new Vector3(0, .5, 0) }), /length one/);
});

for (const level of folder ? ['live', 'still'] : []) test('the sheen of a patch changes without a new picture at level ' + level, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), sheen = { roughness: .2, coat: 0 };
  const paint = (x, y) => Math.hypot(x, y) < 15 ? { sheen: x < 0 ? 1 : .5 } : null;
  const figure = assembleHuman(base, { level }, patches([{ at: 'shoulder_l', reach: 16, paint, sheen }])), { material } = skinOf(figure);
  const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
  material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /#define SKIN_SHEENS 1\n/);
  assert.match(material.customProgramCacheKey(), /sheen1/);
  const read = () => shader.uniforms.skinSheens.value[0].toArray(), picture = shader.uniforms.skinOwn.value, { version } = picture;
  assert.deepEqual(read(), [.2, 0]);
  Object.assign(sheen, { roughness: -3, coat: .8 });
  assert.deepEqual(read(), [-1, .8]);
  sheen.coat = NaN;
  assert.deepEqual(read(), [-1, 0]);
  assert.ok(shader.uniforms.skinOwn.value === picture && picture.version === version);
  // The cover lies in the last channel of the shape: whole on one half, half on the other.
  const cover = new Set(picture.image.data.filter((_, i) => i % 4 === 3 && Math.floor(i / (4 * picture.image.width ** 2)) % 2));
  assert.ok(cover.has(0) && cover.has(128) && cover.has(255));
  figure.dispose();
  const bare = assembleHuman(base, { level }, patches([{ at: 'shoulder_l', reach: 16, paint: round }]));
  assert.doesNotMatch(skinOf(bare).material.customProgramCacheKey(), /sheen/);
  bare.dispose();
});
