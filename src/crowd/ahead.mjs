// Sends shaders, textures and buffers of a figure to the GPU ahead of time, a
// little per picture, so that it can appear without holding a picture up.
import { MeshBasicMaterial, WebGLRenderTarget } from 'three';

const plain = o => o.isMesh || o.isLine || o.isPoints || o.isSprite;
// Milliseconds a picture that everything but the first job must stay within.
const budget = 3;

// A body with all its shapes is one buffer of tens of megabytes, which can't be
// sent in parts. Send it at once, while the figure is being loaded.
function sendShapes(list, { renderer, camera }) {
  const target = new WebGLRenderTarget(1, 1), cheap = new MeshBasicMaterial(), before = renderer.getRenderTarget(), shadows = renderer.shadowMap.autoUpdate;
  renderer.setRenderTarget(target);
  renderer.shadowMap.autoUpdate = false;
  for (const { object } of list) {
    if (!object.morphTargetInfluences) continue;
    const { material, frustumCulled } = object;
    Object.assign(object, { material: cheap, frustumCulled: false });
    object.layers.mask = camera.layers.mask;
    renderer.render(object, camera);
    object.layers.mask = 0;
    Object.assign(object, { material, frustumCulled });
  }
  renderer.shadowMap.autoUpdate = shadows;
  renderer.setRenderTarget(before);
  target.dispose();
  cheap.dispose();
}

// Until it is done, the figure is part of the scene but nothing of it is drawn.
// `stage` is a renderer with the scene and the camera, once there is one.
export function sendAhead(roots, stage) {
  const list = [], textures = new Set(), jobs = [];
  for (const root of roots) root.traverseVisible(object => {
    if (!plain(object) || !object.material) return;
    list.push({ object, mask: object.layers.mask, count: object.geometry.drawRange.count });
    for (const material of [object.material].flat()) for (const value of Object.values(material)) {
      if (value?.isTexture && value.version > 0 && !value.isRenderTargetTexture) textures.add(value);
    }
  });
  for (const { object } of list) {
    object.layers.mask = 0;
    object.geometry.drawRange.count = 0;
  }
  if (stage) sendShapes(list, stage);
  // The driver compiles on the side. Ask for everything first.
  const asked = new Set();
  for (const { object } of list) jobs.push(({ renderer, scene, camera, target }) => {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    for (const material of renderer.compile(object, camera, scene)) asked.add(material);
    renderer.setRenderTarget(before);
  });
  for (const texture of textures) jobs.push(({ renderer }) => renderer.initTexture(texture));
  let shown = 0, over = false;
  return {
    // Do a share of the work. True once everything is there.
    next(stage) {
      if (over) return true;
      if (jobs.length) {
        const until = performance.now() + budget;
        do jobs.shift()(stage); while (jobs.length && performance.now() < until);
        return false;
      }
      const waits = material => stage.renderer.properties.get(material).currentProgram?.isReady() === false;
      if ([...asked].some(waits)) return false;
      // Then let the scene draw each part with nothing in it.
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
      for (const { object, mask, count } of list) {
        object.layers.mask = mask;
        object.geometry.drawRange.count = count;
      }
    },
  };
}
