// Every change to a shader of three.js goes through `edit`. A later three.js may
// word a line differently, and `String.replace` would then change nothing and say nothing.
import { REVISION } from 'three';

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
