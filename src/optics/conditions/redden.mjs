import { Vector2 } from 'three';
import { finite } from '../../math.mjs';
import { layEye, liveEyes } from './layer.mjs';

const { exp, max, min } = Math;

// A red eye has more vessels in view, not another white. The map of the calm eye
// is read again upside down and turned, so new vessels cross the old ones and run
// further in, and from a coarser size, so the old ones fill. They start in the
// corners and under the lids and fade towards the cornea. Between them the lining turns pink.
const head = /* glsl */`
uniform vec2 eyeRed;
`;
const white = /* glsl */`
{
  float red = eyeSide == 0 ? eyeRed.x : eyeRed.y;
  vec4 full = texture2D( eyeWhite, 0.5 + 0.5 * flat2, 1.4 );
  float crossing = texture2D( eyeWhite, 0.5 + 0.5 * 1.34 * vec2( flat2.x, - flat2.y ) ).r;
  float turned = texture2D( eyeWhite, 0.5 + 0.5 * 1.20 * vec2( 0.92 * flat2.x + 0.39 * flat2.y, 0.92 * flat2.y - 0.39 * flat2.x ) ).r;
  float other = texture2D( eyeWhite, 0.5 + 0.5 * 1.42 * vec2( 0.95 * flat2.x + 0.31 * flat2.y, 0.31 * flat2.x - 0.95 * flat2.y ) ).r;
  // From above and below, out of the folds behind the lids.
  float folds = texture2D( eyeWhite, 0.5 + 0.5 * 1.38 * vec2( 0.26 * flat2.x + 0.97 * flat2.y, 0.97 * flat2.x - 0.26 * flat2.y ) ).r;
  float far = smoothstep( eyeRim.z + 0.03, eyeRim.z + 0.42, angle ), corner = exp( - min( depth.x, depth.y ) / 0.0050 );
  // Some stand out and others hardly show, in patches a few millimetres across.
  float uneven = 0.55 + 0.9 * smoothstep( 0.25, 0.75, 0.5 + 0.25 * sin( 9.0 * flat2.y + 4.0 * flat2.x ) + 0.25 * sin( 13.0 * flat2.y - 7.0 * flat2.x + 2.0 ) );
  float reach = red * ( 0.62 + 0.38 * far ) * smoothstep( eyeRim.z - 0.02, eyeRim.z + 0.10, angle );
  float vessels = reach * ( uneven * ( 1.7 * full.r + 1.5 * crossing ) + smoothstep( 0.15, 0.6, red ) * ( 1.2 * turned + 2.0 * folds ) + smoothstep( 0.4, 1.0, red ) * ( 2.05 - uneven ) * 1.1 * other );
  float pink = red * ( 0.74 + 0.20 * far * ( 0.4 + full.g ) + 0.10 * corner );
  eyeWhiteColor *= exp( - vessels * vec3( 0.13, 1.15, 1.02 ) - pink * vec3( 0.08, 0.72, 0.66 ) );
}
`;

// The same without the crossing vessels, for pictures.
const paint = value => ({
  key: () => value.toArray().join(),
  white(side, { vessel, flush, angle, limbus }) {
    const red = side ? value.y : value.x, t = max(0, min(1, (angle - limbus) / .6)), far = t * t * (3 - 2 * t);
    const vessels = red * (.42 + .58 * far) * 3 * vessel, pink = red * (.74 + .2 * far * (.4 + flush) + .06 * far);
    return [[.13, .08], [1.15, .72], [1.02, .66]].map(([v, p]) => exp(-vessels * v - pink * p));
  },
});

// The wet rim and the caruncle at the nose redden with the white.
function redRims(figure, value) {
  const mesh = figure.lod[0].find(({ material }) => material.name === 'Human_waterline');
  if (!mesh) return () => {};
  const { material } = mesh, { onBeforeCompile: plain } = material, key = Object.getOwnPropertyDescriptor(material, 'customProgramCacheKey');
  material.onBeforeCompile = (shader, renderer) => {
    plain.call(material, shader, renderer);
    shader.uniforms.eyeRed = value;
    shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying float vEyeSide;\nvoid main() {\nvEyeSide = position.x;');
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying float vEyeSide;\nuniform vec2 eyeRed;\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= exp( - ( vEyeSide > 0.0 ? eyeRed.x : eyeRed.y ) * vec3( 0.0, 0.50, 0.44 ) );');
  };
  material.customProgramCacheKey = () => 'human-waterline+red';
  material.needsUpdate = true;
  return () => {
    material.onBeforeCompile = plain;
    if (key) Object.defineProperty(material, 'customProgramCacheKey', key);
    else delete material.customProgramCacheKey;
    material.needsUpdate = true;
  };
}

const reds = new WeakMap();

/**
 * Redden the eyes of a figure. `set(l, r)` takes how much, from 0 to 1, for its
 * left and right eye. Several callers may redden one figure: each has a `set` and
 * a `dispose` of its own, and the strongest shows. Painted eyes stay as they are.
 */
export function redden(figure) {
  const live = liveEyes(figure), mine = [0, 0];
  if (!live) return { set() {}, dispose() {} };
  let shared = reds.get(figure);
  if (!shared) {
    const value = { value: new Vector2() }, asked = new Set();
    shared = { asked, value };
    reds.set(figure, shared);
  }
  const { asked, value } = shared;
  asked.add(mine);
  const show = () => {
    value.value.fromArray([0, 1].map(e => max(0, ...[...asked].map(ask => ask[e]))));
    // Nothing is laid on the eyes before somebody has red ones.
    if (!shared.release && (value.value.x || value.value.y)) {
      const parts = [layEye(live.material, { key: 'red', uniforms: { eyeRed: value }, head, white, paint: paint(value.value) }), redRims(figure, value)];
      shared.release = () => parts.forEach(part => part());
    }
  };
  return {
    set(l = 0, r = l) {
      for (const [e, amount] of [l, r].entries()) {
        if (finite(amount, 'redness of an eye') < 0 || amount > 1) throw new RangeError('Expected the redness of an eye from 0 to 1');
        mine[e] = amount;
      }
      show();
    },
    dispose() {
      if (!asked.delete(mine)) return;
      show();
      if (asked.size) return;
      shared.release?.();
      reds.delete(figure);
    },
  };
}
