// Colour, fullness and lie of the brows. The brow is a card with a drawn texture,
// and close up a row of single hairs stands on it.
import { Color } from 'three';
import { finite } from './math.mjs';
import { edit } from './shared/shader-edit.mjs';

const range = [.4, 1.6];

export function readBrows({ color, density = 1, sweep = 0, strays = 0, ...rest } = {}) {
  const [extra] = Object.keys(rest);
  if (extra) throw new RangeError('Unknown field ' + extra + ' in brows. Expected color, density, sweep, strays');
  if (color !== undefined && !(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) throw new TypeError('Expected brows.color as #rrggbb');
  if (finite(density, 'brows.density') < range[0] || density > range[1]) throw new RangeError('Expected brows.density from ' + range.join(' to '));
  if (Math.abs(finite(sweep, 'brows.sweep')) > 1) throw new RangeError('Expected brows.sweep from -1 to 1');
  if (finite(strays, 'brows.strays') < 0 || strays > 1) throw new RangeError('Expected brows.strays from 0 to 1');
  return { color: color && new Color(color), density, sweep, strays };
}

// Paint the card. Close up, single hairs carry the brow and the card is the
// down between them, in their colour. Far away the card is the whole brow and
// keeps its own texture, which is nearly black, unless a colour is given.
// Smaller copies of its map thin out the tail, so lift it there. Returns a
// function that takes the level of detail.
export function paintBrows(material, { color, tint = color ?? new Color(0x39251d), density, grey = 0, lost = 0 }) {
  const curve = { value: 1 / density }, ink = { value: color ? 1 : 0 };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { browCurve: curve, browInk: ink, browTint: { value: tint }, browGrey: { value: .85 * grey } });
    shader.fragmentShader = 'uniform float browCurve, browInk, browGrey;\nuniform vec3 browTint;\n' + edit('brows', shader.fragmentShader)
      .replace('#include <map_fragment>', `#include <map_fragment>
  diffuseColor.a = opacity * pow( diffuseColor.a / opacity, browCurve );
  diffuseColor.rgb = mix( mix( diffuseColor.rgb, browTint, browInk ), vec3( .46, .44, .41 ), browGrey );`);
  };
  material.customProgramCacheKey = () => 'human-brow';
  return level => {
    material.opacity = (level ? .6 : .17) * (1 - lost);
    curve.value = (level ? .55 : 1.5) / density;
    ink.value = color ? 1 : level ? 0 : .8;
  };
}
