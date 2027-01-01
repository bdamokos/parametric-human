// Shaders asked for while a figure is put together are those that its pictures need.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ACESFilmicToneMapping, Fog, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { assembleHuman, createStudioLights } from 'parametric-human';
import { shadersAhead } from 'parametric-human/shaders-ahead';
import { blankCanvas } from './support/blank-gl.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

globalThis.self ??= Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
const page = () => {
  const renderer = new WebGLRenderer(blankCanvas()), scene = new Scene();
  Object.assign(renderer, { toneMapping: ACESFilmicToneMapping }).shadowMap.enabled = true;
  scene.add(createStudioLights());
  return { renderer, scene, camera: new PerspectiveCamera(24, .72, .1, 20) };
};
const named = ({ info }) => new Map(info.programs.map(({ cacheKey, name, type }) => [cacheKey, name || type]));

// A material that changes after it was asked for, or a shader that is put together another
// way in the picture, costs its whole wait again and nothing else tells.
test('no picture waits for a shader that was not asked for', () => {
  const at = page(), { renderer, scene, camera } = at;
  const human = assembleHuman(syntheticHuman(), { hair: 'long_straight', wardrobe: ['oxford_shirt', 'blazer', 'jeans', 'derby'], accessories: ['glasses'] }, { plugins: [shadersAhead(at)] });
  const asked = named(renderer);
  assert.ok(asked.size > 20, asked.size + ' shaders asked for');
  scene.add(human.root);
  for (const picture of ['first', 'second']) {
    renderer.render(scene, camera);
    assert.deepEqual([...named(renderer)].filter(([key]) => !asked.has(key)).map(([, name]) => name), [], `the ${picture} picture needs more`);
  }
  human.dispose();
  // Three.js keeps a few for shadows itself.
  assert.deepEqual([...named(renderer).values()].filter(name => name !== 'MeshDepthMaterial'), [], 'shaders stay behind');
  renderer.dispose();
});

test('a scene keeps its fog when a shader fails', () => {
  const at = page(), { renderer, scene } = at, fog = scene.fog = new Fog(0xffffff, 1, 9), { compile } = renderer;
  renderer.compile = (...given) => {
    if (!scene.fog) throw new Error('no shader');
    return compile.apply(renderer, given);
  };
  assert.throws(() => assembleHuman(syntheticHuman(), {}, { plugins: [shadersAhead(at)] }), /no shader/);
  assert.equal(scene.fog, fog);
  assert.equal(renderer.getRenderTarget(), null);
  renderer.dispose();
});

test('a renderer that figures do not work with is refused', () => {
  assert.throws(() => shadersAhead({ renderer: { isRenderer: true }, scene: new Scene(), camera: new PerspectiveCamera() }), /WebGLRenderer/);
});
