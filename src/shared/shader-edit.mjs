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
