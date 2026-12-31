// A pixel that a triangle covers in part is lit once, for the middle of the
// pixel, and that may lie outside the triangle. Colours and normals continued
// that far are wrong: from some metres on, when triangles are smaller than a
// pixel, seams, nostrils and collars get single dark dots that flicker with
// every step. `centroid` asks for a point inside instead. Three.js writes
// `varying` in all of its shaders, so it is enough to say what that means.
import { isNamesake } from '../attach.mjs';
import { plainFill } from './fill-light.mjs';
import { reshade } from './shader-edit.mjs';

const seen = new WeakSet();

/** Light a material at points inside its triangles. Call it after whatever adds varyings of its own in front of the shader. */
export function lightInside(material) {
  if (seen.has(material) || !material.isMaterial || material.isShaderMaterial || isNamesake(material)) return material;
  seen.add(material);
  reshade(material, ' inside', shader => {
    shader.vertexShader = '#undef varying\n#define varying centroid out\n' + shader.vertexShader;
    shader.fragmentShader = '#undef varying\n#define varying centroid in\n' + (material.isMeshStandardMaterial ? plainFill(shader.fragmentShader) : shader.fragmentShader);
  });
  return material;
}
