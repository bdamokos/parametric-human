// Colour and fullness of the brows. The brow is a card with a drawn texture,
// and close up a row of single hairs stands on it.
import { Color } from 'three';
import { finite } from './math.mjs';

const range = [.4, 1.6];

export function readBrows({ color, density = 1, ...rest } = {}) {
  const [extra] = Object.keys(rest);
  if (extra) throw new RangeError('Unknown field ' + extra + ' in brows. Expected color, density');
  if (color !== undefined && !(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) throw new TypeError('Expected brows.color as #rrggbb');
  if (finite(density, 'brows.density') < range[0] || density > range[1]) throw new RangeError('Expected brows.density from ' + range.join(' to '));
  return { color: color && new Color(color), density };
}

// Draw the card in the wanted colour. Its texture is nearly black, so only the
// outline of its hairs is kept. Returns a function that sets the opacity and
// how far the thin hairs of the tail fade: 1 as drawn, less to lift them.
export function paintBrows(material, { color, density }) {
  const curve = { value: 1 / density };
  if (color) material.color.copy(color);
  material.onBeforeCompile = shader => {
    shader.uniforms.browCurve = curve;
    shader.fragmentShader = 'uniform float browCurve;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
  diffuseColor.a = opacity * pow( diffuseColor.a / opacity, browCurve );${color ? '\n  diffuseColor.rgb = diffuse;' : ''}`);
  };
  material.customProgramCacheKey = () => color ? 'human-brow-tinted' : 'human-brow';
  return (opacity, fade) => {
    material.opacity = opacity;
    curve.value = fade / density;
  };
}
