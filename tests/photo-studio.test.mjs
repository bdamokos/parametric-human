// Stills, lamps and shaders of parametric-human/studio, without a graphics card.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import {
  BoxGeometry, Color, CustomBlending, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Scene, ShaderLib, Vector2, Vector3,
} from 'three';
import { assembleHuman, createStudioLights } from 'parametric-human';
import { closeShadow, PausedRefinement, studioPresets } from 'parametric-human/studio';
import { discPoint, MiB, shadowTier, stillTiers } from '../src/studio/sampling.mjs';
import { footprints } from '../src/studio/stage.mjs';
import { dress } from '../src/studio/surfaces.mjs';
import { comparedInBranches } from './support/branches.mjs';

// Catches a lamp that drifts off its place while a still gathers samples.
test('the samples of a lamp fill its disc evenly round the middle', () => {
  for (const count of [16, 48, 128]) {
    const points = Array.from({ length: count }, (_, k) => discPoint(k)), mean = k => points.reduce((sum, p) => sum + p[k], 0) / count;
    assert.ok(points.every(([x, y]) => Math.hypot(x, y) <= 1));
    assert.ok(Math.hypot(mean(0), mean(1)) < .12, `${count}: ${mean(0)}, ${mean(1)}`);
    const inner = points.filter(([x, y]) => Math.hypot(x, y) < Math.SQRT1_2).length / count;
    assert.ok(Math.abs(inner - .5) < .08, `${count}: ${inner} inside half the area`);
  }
});

test('a still stays inside its budget and gives up the finer shadows first', () => {
  const screen = { width: 1280, height: 800, ratio: 1, maxSize: 16384 }, sizes = [];
  for (let budget = 256; budget >= 16; budget -= 8) {
    const { size, tiers } = shadowTier({ ...screen, budget: budget * MiB, fixed: 5 * MiB });
    sizes.push(tiers.length ? size : 0);
    for (const tier of tiers) assert.ok(tier.bytes <= budget * MiB, `${tier.bytes} of ${budget} MiB`);
    if (tiers.length) assert.equal(tiers[0].width, 1280);
    assert.ok(tiers.every((tier, i) => !i || tier.width > tiers[i - 1].width));
  }
  assert.deepEqual([...new Set(sizes)], [4096, 3072, 2048, 0]);
  assert.deepEqual(stillTiers({ ...screen, budget: MiB }), []);
});

// A renderer that draws nothing and remembers how the scene stood each time.
function recorder(watch) {
  const drawn = [];
  let target = null, clear = new Color(), alpha = 1;
  return { drawn, capabilities: { maxTextureSize: 8192 }, shadowMap: { enabled: true }, extensions: { get: () => ({}) },
    getSize: at => at.set(320, 200), getPixelRatio: () => 1, getRenderTarget: () => target, setRenderTarget(next) { target = next; },
    getClearColor: at => at.copy(clear), getClearAlpha: () => alpha, setClearColor(next, a) { clear = new Color(next); alpha = a; }, clear() {},
    readRenderTargetPixels() {}, render(scene, camera) { if (watch.scene === scene) drawn.push(watch.state()); } };
}

// Catches a scene that keeps a lamp aside, a shadow map or a blending of the
// still: the next live frame would show it.
test('between the samples of a still the scene is as the page left it', () => {
  const scene = new Scene(), camera = new PerspectiveCamera(30, 1.6, .1, 20), rig = createStudioLights(), key = rig.getObjectByName('Key');
  const glass = new MeshBasicMaterial({ transparent: true }), map = { dispose() { throw new Error('the live map is not ours'); } };
  rig.rotation.y = .7;
  scene.background = new Color('#336699');
  scene.add(rig, new Mesh(new BoxGeometry(), glass));
  camera.position.z = 4;
  key.shadow.map = map;
  const state = () => JSON.stringify([key.position.toArray().map(v => +v.toFixed(9)), key.shadow.mapSize, key.shadow.map === map, key.shadow.normalBias, key.shadow.camera.left, key.shadow.autoUpdate,
    glass.blending, glass.blendSrcAlpha, scene.background?.getHex(), camera.projectionMatrix.toArray(), camera.aspect]);
  scene.updateMatrixWorld();
  const live = state(), renderer = recorder({ scene, state }), still = new PausedRefinement(renderer, scene, camera, { stage: {}, wait: 100, samples: 40 });
  still.reset(0);
  assert.equal(still.render(50), false, 'too soon');
  assert.equal(renderer.drawn.length, 0);
  let now = 200;
  while (still.status.phase !== 'settled' && now < 2000) {
    assert.equal(still.render(now++), true, still.status.error);
    assert.equal(state(), live);
  }
  assert.equal(still.status.phase, 'settled');
  assert.ok(renderer.drawn.length >= 32 && new Set(renderer.drawn).size === new Set(renderer.drawn.map((_, i) => i % 1000)).size, 'each sample has a lamp and a camera of its own');
  assert.ok(renderer.drawn.every(s => JSON.parse(s)[6] === CustomBlending && JSON.parse(s)[1].x === 4096));
  const { length } = renderer.drawn;
  assert.equal(still.render(now), true);
  assert.equal(renderer.drawn.length, length, 'a finished still costs nothing');
  still.reset(now);
  assert.equal(still.active, false);
  assert.equal(state(), live);
  still.dispose();
});

// Catches a finished picture that is thrown away before the finer one has begun,
// and one that is kept at the cost of memory beyond the budget.
test('after any number of steps a page can show the best picture so far', () => {
  const scene = new Scene(), camera = new PerspectiveCamera(30, 1.6, .1, 20), rig = createStudioLights(), budget = 128 * MiB, map = 8 * 3072 ** 2;
  scene.add(rig, new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
  camera.position.z = 4;
  for (const { samples, seconds, steps } of [{ samples: 24, seconds: 15, steps: 60 }, { samples: 40, seconds: 15, steps: 100 }, { samples: 24, seconds: .03, steps: 60 }]) {
    // How many samples each picture holds, and what is on the canvas.
    const held = new Map(), renderer = recorder({ scene, state() {} }), { render } = renderer;
    let shown = null, last = { width: 0, samples: 0 }, sizes = new Set();
    renderer.getSize = at => at.set(1440, 900);
    renderer.render = (what, view) => {
      render(what, view);
      const { uniforms, name } = what.children[0]?.material ?? {}, target = renderer.getRenderTarget();
      if (name === 'Studio_mean') held.set(target.texture, { width: target.width, samples: Math.round(1 / uniforms.share.value) });
      if (name === 'Studio_show' && !target) shown = held.get(uniforms.map.value);
    };
    const still = new PausedRefinement(renderer, scene, camera, { budget, wait: 0, samples, seconds });
    for (let step = 1; step <= steps; step++) {
      still.render(step);
      const { targets } = still, bytes = targets.reduce((sum, { width, height, depthBuffer }) => sum + width * height * (depthBuffer ? 12 : 8), 0);
      assert.ok(bytes + (still.areas.length && map) <= budget, `${bytes} at step ${step}`);
      shown = null;
      assert.equal(still.present(null), true);
      assert.ok(shown, `nothing to show after ${step} steps of ${samples}`);
      assert.ok(shown.width > last.width ? shown.samples >= Math.min(samples, last.samples || 1, 24) : shown.width === last.width && shown.samples >= last.samples, `${shown.samples} samples after ${step} steps`);
      last = shown;
      sizes.add(shown.width);
    }
    assert.equal(still.status.phase, 'settled');
    assert.deepEqual([still.status.samples, still.status.tier], [last.samples, sizes.size]);
    assert.equal(sizes.size, seconds < 1 ? 1 : 2);
    still.dispose();
  }
  rig.dispose();
});

test('a close picture gets a shadow map of its own size, one with the floor keeps the whole', () => {
  const rig = createStudioLights(), key = rig.getObjectByName('Key'), camera = new PerspectiveCamera(20, 1, .1, 20), head = new Mesh(new BoxGeometry(.2, .3, .2, 4, 4, 4), new MeshBasicMaterial());
  head.position.y = 1.6;
  for (const object of [rig, head]) object.updateMatrixWorld(true);
  const from = (y, z, to) => {
    camera.position.set(0, y, z);
    camera.lookAt(0, to, 0);
    camera.updateMatrixWorld();
  }, floor = { centre: new Vector3(), level: 0, radius: 1.9 };
  from(1.6, 1.2, 1.6);
  const fit = closeShadow(key, camera, [head], { floor });
  assert.ok(fit.span > .3 && fit.span < .7, String(fit.span));
  // Every corner of the head lies on the part of the map that is left.
  const { camera: view } = key.shadow;
  Object.assign(view, { left: fit.left, right: fit.right, top: fit.top, bottom: fit.bottom });
  view.updateProjectionMatrix();
  key.shadow.updateMatrices(key);
  for (const x of [-.1, .1]) for (const y of [1.45, 1.75]) for (const z of [-.1, .1]) {
    const at = new Vector3(x, y, z).applyMatrix4(key.shadow.matrix);
    assert.ok(Math.min(at.x, at.y) > 0 && Math.max(at.x, at.y) < 1, at.toArray().join());
  }
  Object.assign(view, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6 });
  from(1.2, 6, .9);
  assert.equal(closeShadow(key, camera, [head], { floor }), null);
  rig.dispose();
});

test('feet mark the floor where they come near it, the nearer the darker', () => {
  const at = height => {
    const sole = new Mesh(new PlaneGeometry(.08, .2, 8, 20).rotateX(-Math.PI / 2), new MeshBasicMaterial());
    sole.position.y = height;
    sole.updateMatrixWorld();
    return footprints([sole], new Vector3(), 0);
  };
  const [flat, raised, high] = [.002, .04, .08].map(at), sum = data => data.reduce((a, b) => a + b, 0), wide = (data, most = Math.max(...data)) => data.filter(v => v > most / 3).length;
  assert.ok(Math.max(...flat) > 3 * Math.max(...raised) && wide(raised) > wide(flat) && sum(raised) > 0);
  assert.equal(sum(high), 0);
});

test('every preset names the same parts and lights a face from the side of the camera', () => {
  const parts = ['key', 'fill', 'rim', 'sky', 'wall', 'floor', 'box', 'panes'];
  assert.deepEqual(Object.keys(studioPresets), ['studio', 'window', 'blinds', 'sunset', 'dusk']);
  for (const [name, preset] of Object.entries(studioPresets)) {
    for (const part of parts) assert.ok(preset[part] !== undefined, name + ' ' + part);
    assert.ok(Math.abs(preset.key.angle) < 90 && Math.abs(preset.rim.angle) > 90, name);
  }
});

const folder = process.env.HUMAN_BASES;
if (folder) test('the studio goes into the shaders of a figure and out again', async t => {
  const { loadHuman } = await import('parametric-human/node');
  const human = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { level: 'preview', hair: 'short', facialHair: 'stubble' });
  t.after(() => human.dispose());
  const materials = [...new Set(human.lod.flat().flatMap(mesh => mesh.material))];
  const source = material => {
    const made = { ...ShaderLib.physical, uniforms: {} };
    material.onBeforeCompile(made, {});
    return made.vertexShader + made.fragmentShader;
  };
  const before = materials.map(source), keys = materials.map(m => m.customProgramCacheKey()), undress = dress(human.lod.flat(), {});
  const changed = materials.filter((m, i) => source(m) !== before[i]).map(m => m.name);
  assert.ok(changed.includes('Human_skin') && changed.includes('Human_eyes') && changed.some(name => /_cards$/.test(name)), changed.join());
  materials.forEach((m, i) => {
    assert.equal(m.customProgramCacheKey() !== keys[i], source(m) !== before[i], m.name);
    // A comparison of neighbours inside a branch leaves black points on some graphics cards.
    const made = { ...ShaderLib.physical, uniforms: {} };
    m.onBeforeCompile(made, {});
    assert.deepEqual(comparedInBranches(made.fragmentShader), [], m.name);
    if (m.userData.skin) assert.match(made.fragmentShader, /getDirectionalLightInfo\( directionalLight, directLight \);[^]+\n\s*studioBehind\( directLight[^]+?RE_Direct\(/);
    // Its textures are as many as a graphics card must offer already, so the studio reads its room from a formula.
    if (m.userData.skin) assert.doesNotMatch(made.fragmentShader, /texture\w*\(\s*(envMap|dfgLUT)/);
  });
  undress();
  materials.forEach((m, i) => {
    assert.equal(source(m), before[i], m.name);
    assert.equal(m.customProgramCacheKey(), keys[i], m.name);
  });
});

test('the main entry point brings none of the studio', async () => {
  const root = new URL('../src/', import.meta.url);
  for (const name of await readdir(new URL('studio/', root))) assert.doesNotMatch(await readFile(new URL('studio/' + name, root), 'utf8'), /children\//, name);
  for (const name of await readdir(root)) if (name.endsWith('.mjs')) assert.doesNotMatch(await readFile(new URL(name, root), 'utf8'), /\.\/studio\//, name);
});
