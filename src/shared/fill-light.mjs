// From release 188 on, three.js lets surfaces mirror ambient and hemisphere light,
// which greys black cloth, dark skin and dark hair. Figures look as they do under
// release 187 with either: there the function below does not exist, so nobody misses it.
import { edit } from './shader-edit.mjs';

const lamps = '#include <lights_pars_begin>';

/** A fragment shader in which ambient and hemisphere light only light the surface. */
export const plainFill = text => '' + edit('fill light', text).replace(lamps, lamps + '\n#define getIndirectLightRadiance( way, normal, rough ) vec3( 0.0 )');
