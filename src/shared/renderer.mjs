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
