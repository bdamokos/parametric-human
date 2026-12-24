// Sends shaders, textures and buffers of a figure to the GPU ahead of time, a
// little per picture, so that it can appear without holding a picture up.
import { MeshBasicMaterial, WebGLRenderTarget } from 'three';
import { readMorphs } from '../shared/morphs.mjs';

const plain = o => o.isMesh || o.isLine || o.isPoints || o.isSprite;
// Milliseconds a picture that everything but the first job must stay within.
const budget = 3;

// The shapes of a body are one buffer of megabytes, which can't be sent in parts,
// and a large texture takes longer than a picture has. Send both at once, while
// the figure is loading or far away.
function sendLarge(list, textures, { renderer, camera }) {
  const target = new WebGLRenderTarget(1, 1), used = [], before = renderer.getRenderTarget(), shadows = renderer.shadowMap.autoUpdate;
  renderer.setRenderTarget(target);
  renderer.shadowMap.autoUpdate = false;
  for (const { object } of list) {
    if (!object.morphTargetInfluences) continue;
    const { material, frustumCulled } = object, cheap = readMorphs(new MeshBasicMaterial(), object);
    used.push(cheap);
    Object.assign(object, { material: cheap, frustumCulled: false });
    object.layers.mask = camera.layers.mask;
    renderer.render(object, camera);
    object.layers.mask = 0;
    Object.assign(object, { material, frustumCulled });
  }
  for (const texture of textures) renderer.initTexture(texture);
  renderer.shadowMap.autoUpdate = shadows;
  renderer.setRenderTarget(before);
  target.dispose();
  for (const cheap of used) cheap.dispose();
}

// Draw one triangle instead of a whole object, shadow included. Other figures
// may share its geometry, so that stays as it is between the pictures. Returns
// how to undo it.
function trim(object) {
  const hooks = ['onBeforeRender', 'onBeforeShadow', 'onAfterRender', 'onAfterShadow'].map(name => [name, Object.hasOwn(object, name), object[name]]);
  let count;
  hooks.forEach(([name, , own], i) => {
    object[name] = (...given) => {
      const { drawRange } = object.geometry;
      if (i > 1) drawRange.count = count;
      own.apply(object, given);
      if (i > 1) return;
      ({ count } = drawRange);
      drawRange.count = Math.min(3, count);
    };
  });
  return () => { for (const [name, had, own] of hooks) had ? object[name] = own : delete object[name]; };
}

// Until it is done, the figure is part of the scene but hardly drawn.
// `stage` is a renderer with the scene and the camera, once there is one.
export function sendAhead(roots) {
  const list = [], textures = new Set(), jobs = [];
  for (const root of roots) root.traverseVisible(object => {
    if (!plain(object) || !object.material) return;
    list.push({ object, mask: object.layers.mask, whole: trim(object) });
    // The renderer sorts by it and would find it in the first picture.
    if (object.isSkinnedMesh && !object.boundingSphere) object.computeBoundingSphere();
    for (const material of [object.material].flat()) for (const value of Object.values(material)) {
      if (value?.isTexture && value.version > 0 && !value.isRenderTargetTexture) textures.add(value);
    }
  });
  for (const { object } of list) object.layers.mask = 0;
  // The driver compiles on the side. Ask for everything first.
  const asked = new Set();
  for (const { object } of list) jobs.push(({ renderer, scene, camera, target }) => {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    for (const material of renderer.compile(object, camera, scene)) asked.add(material);
    renderer.setRenderTarget(before);
  });
  let shown = 0, over = false, large = true;
  return {
    // Whether the large things still have to go, which holds a picture up.
    get large() { return large && !over; },
    load(stage) {
      if (this.large) sendLarge(list, textures, stage);
      large = false;
    },
    // Do a share of the work. True once everything is there.
    next(stage) {
      if (over) return true;
      if (large) {
        this.load(stage);
        return false;
      }
      if (jobs.length) {
        const until = performance.now() + budget;
        do jobs.shift()(stage); while (jobs.length && performance.now() < until);
        return false;
      }
      const waits = material => stage.renderer.properties.get(material).currentProgram?.isReady() === false;
      if ([...asked].some(waits)) return false;
      // Many drivers finish a shader when something is drawn with it. Let the
      // scene draw one triangle of each part, shadow included.
      if (shown < list.length) {
        const { object, mask } = list[shown++];
        object.layers.mask = mask;
        return false;
      }
      this.finish();
      return true;
    },
    finish() {
      if (over) return;
      over = true;
      for (const { object, mask, whole } of list) {
        object.layers.mask = mask;
        whole();
      }
    },
  };
}
