// A pixel that a triangle covers in part is lit once, for the middle of the
// pixel, and that may lie outside the triangle. Colours and normals continued
// that far are wrong: from some metres on, when triangles are smaller than a
// pixel, seams, nostrils and collars get single dark dots that flicker with
// every step. `centroid` asks for a point inside instead. Three.js writes
// `varying` in all of its shaders, so it is enough to say what that means.
import { isNamesake } from '../attach.mjs';
import { plainFill } from './fill-light.mjs';

const seen = new WeakSet();

/** Light a material at points inside its triangles. Call it after whatever adds varyings of its own in front of the shader. */
export function lightInside(material) {
  if (seen.has(material) || !material.isMaterial || material.isShaderMaterial || isNamesake(material)) return material;
  seen.add(material);
  const { onBeforeCompile, customProgramCacheKey } = material, text = material.customProgramCacheKey();
  // Without a key of its own a material is known by the text of what changes its shader.
  const key = Object.hasOwn(material, 'customProgramCacheKey') ? customProgramCacheKey : () => text;
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    shader.vertexShader = '#undef varying\n#define varying centroid out\n' + shader.vertexShader;
    shader.fragmentShader = '#undef varying\n#define varying centroid in\n' + (material.isMeshStandardMaterial ? plainFill(shader.fragmentShader) : shader.fragmentShader);
  };
  material.customProgramCacheKey = () => key.call(material) + ' inside';
  return material;
}
