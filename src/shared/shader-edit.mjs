// Skin, eyes, hair, clothes and crowds change the shaders of three.js. Whatever all of them need for that is here.
import { REVISION } from 'three';
import { isNamesake } from '../attach.mjs';

// Every change to a shader of three.js goes through `edit`. A later three.js may
// word a line differently, and `String.replace` would then change nothing and say nothing.
class Edit {
  constructor(part, text) { Object.assign(this, { part, text }); }
  /** As `String.replace`, but a line that is not there throws. */
  replace(line, by) {
    if (line.exec ? this.text.search(line) < 0 : !this.text.includes(line)) throw new Error(`The shader for ${this.part} does not fit, it has no ${line}\nThis page uses three.js r${REVISION}. This version of parametric-human needs r187 or r188.`);
    this.text = this.text.replace(line, by);
    return this;
  }
  toString() { return this.text; }
}

/** The text of a shader, to change line by line for `part`, which errors name: `'' + edit('hair', text).replace(line, by)`. */
export const edit = (part, text) => new Edit(part, text);

/** Let `change(shader, renderer)` have the shader of a material after all that change it already. `mark`, text or a
 * function that gives it, tells its program from that of a material without the change. Returns the way back. */
export function reshade(material, mark, change) {
  const { onBeforeCompile, customProgramCacheKey } = material, compiles = Object.hasOwn(material, 'onBeforeCompile'), keyed = Object.hasOwn(material, 'customProgramCacheKey');
  // Without a key of its own a material is known by the text of what changes its shader.
  const text = material.customProgramCacheKey();
  let live = true;
  const compile = material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    if (live) change(shader, renderer);
  };
  const key = material.customProgramCacheKey = () => (keyed ? customProgramCacheKey.call(material) : text) + (!live ? '' : mark.call ? mark() : mark);
  return () => {
    live = false;
    // Something may have been put round it since.
    if (material.onBeforeCompile === compile) {
      if (compiles) material.onBeforeCompile = onBeforeCompile;
      else delete material.onBeforeCompile;
    }
    if (material.customProgramCacheKey === key) {
      if (keyed) material.customProgramCacheKey = customProgramCacheKey;
      else delete material.customProgramCacheKey;
    }
    material.needsUpdate = true;
  };
}

// From release 188 on, three.js lets surfaces mirror ambient and hemisphere light,
// which greys black cloth, dark skin and dark hair. Figures look as they do under
// release 187 with either: there the function below does not exist, so nobody misses it.
const lamps = '#include <lights_pars_begin>';

/** A fragment shader in which ambient and hemisphere light only light the surface. */
export const plainFill = text => '' + edit('fill light', text).replace(lamps, lamps + '\n#define getIndirectLightRadiance( way, normal, rough ) vec3( 0.0 )');

// A pixel that a triangle covers in part is lit once, for the middle of the
// pixel, and that may lie outside the triangle. Colours and normals continued
// that far are wrong: from some metres on, when triangles are smaller than a
// pixel, seams, nostrils and collars get single dark dots that flicker with
// every step. `centroid` asks for a point inside instead. Three.js writes
// `varying` in all of its shaders, so it is enough to say what that means.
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

// Skin, eyes, hair, clothes and crowds change the shaders of WebGLRenderer. The
// WebGPURenderer of three.js takes none of that, also where it falls back to WebGL 2,
// and says nothing: skin and hair turn plain, and a baked crowd stands still.
let told = false;

/** Whether `renderer` draws figures as they are meant. The first one that does not is named in the console. */
export function drawsFigures(renderer) {
  if (renderer.isRenderer && !told) {
    told = true;
    console.warn('parametric-human needs the WebGLRenderer of three.js. With WebGPURenderer skin, eyes, hair and clothes look plain, and baked crowds stand still.');
  }
  return !!renderer.isWebGLRenderer;
}

/** Refuse a renderer that `what` can't work with. */
export function needWebGL(renderer, what) {
  if (renderer?.isRenderer) throw new TypeError(what + ' needs the WebGLRenderer of three.js, not WebGPURenderer');
}
