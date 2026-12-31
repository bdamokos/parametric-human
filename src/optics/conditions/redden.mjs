import { Vector2, Vector3 } from 'three';
import { finite } from '../../math.mjs';
import { layEye, liveEyes } from './layer.mjs';
import { edit } from '../../shared/shader-edit.mjs';

const { exp, max, min } = Math;

// A red eye is above all a blurred wash of blood, uneven, strongest in the corners
// and under the lids, with some vessels on it. Those come from the map of the calm
// eye, which branches as vessels do: drawn in towards the iris, and read again
// upside down and turned, sharp or blurred, so that they cross and differ in width.
// The whites of dark skin carry pigment of their own and look out of deeper shade.
// Reddened, they turn a dull greyish brown and not a bright pink: what is absorbed
// on top, by the melanin of the skin. Fair skin adds nothing.
const DULL = [.80, .56, .48];
const dullness = melanin => {
  const t = max(0, min(1, (melanin - .9) / .9));
  return DULL.map(x => t * t * (3 - 2 * t) * x);
};
const head = /* glsl */`
uniform vec2 eyeRed;
uniform vec3 eyeDull;
float redHash( vec2 p ) {
  vec3 q = fract( p.xyx * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
float redNoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f *= f * ( 3.0 - 2.0 * f );
  return mix( mix( redHash( i ), redHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( redHash( i + vec2( 0.0, 1.0 ) ), redHash( i + 1.0 ), f.x ), f.y );
}
`;
const white = /* glsl */`
{
  float red = eyeSide == 0 ? eyeRed.x : eyeRed.y;
  // Millimetres on the white, other ones for each eye.
  vec2 mm = 12.0 * angle * dir.xy / max( length( dir.xy ), 1e-4 ) + vec2( eyeSide == 0 ? 0.0 : 31.0, 7.0 );
  float far = smoothstep( eyeRim.z, eyeRim.z + 0.45, angle );
  // The map leaves a bare ring round the iris. Reading further out than here closes it.
  vec2 drawn = flat2 * ( 1.0 + ( 1.0 - smoothstep( eyeRim.z, eyeRim.z + 0.95, angle ) ) * ( 0.22 + 0.32 * redNoise( 0.45 * mm + 41.0 ) ) / max( angle, 0.1 ) );
  drawn += 0.012 * ( vec2( redNoise( 0.8 * mm ), redNoise( 0.8 * mm + 19.0 ) ) - 0.5 );
  vec2 over = vec2( drawn.x, - drawn.y ) * 1.16, askew = vec2( 0.93 * drawn.x + 0.37 * drawn.y, 0.93 * drawn.y - 0.37 * drawn.x ) * 1.08;
  float thick = texture2D( eyeWhite, 0.5 + 0.5 * drawn, 1.6 ).r, thin = texture2D( eyeWhite, 0.5 + 0.5 * drawn ).r;
  float crossing = texture2D( eyeWhite, 0.5 + 0.5 * over, 0.6 ).r, deep = texture2D( eyeWhite, 0.5 + 0.5 * askew, 2.4 ).r;
  float haze = texture2D( eyeWhite, 0.5 + 0.5 * drawn, 5.0 ).r + texture2D( eyeWhite, 0.5 + 0.5 * over, 5.0 ).r;
  // Some stand out and others hardly show, in patches a few millimetres across.
  float some = smoothstep( 0.25, 0.70, redNoise( 0.42 * mm + 3.0 ) ), others = smoothstep( 0.35, 0.75, redNoise( 0.5 * mm + 23.0 ) );
  float vessels = red * ( 0.55 + 0.45 * far ) * ( ( 0.5 + 1.1 * some ) * ( 0.9 * thin + 1.3 * thick ) + 1.5 * others * crossing + 1.2 * ( 1.0 - 0.6 * some ) * deep );
  float blotch = 0.6 * smoothstep( 0.2, 0.8, redNoise( 0.38 * mm + 11.0 ) ) + 0.4 * redNoise( 1.0 * mm + 5.0 );
  float corner = exp( - min( depth.x, depth.y ) / 0.0045 ), under = exp( - min( s.x, s.y ) / 0.0016 );
  float pink = red * ( 0.12 + 0.62 * blotch + 1.5 * haze + 0.26 * corner + 0.26 * under );
  eyeWhiteColor *= exp( - vessels * vec3( 0.13, 1.15, 1.02 ) - pink * vec3( 0.08, 0.72, 0.66 ) - red * ( 1.0 - far ) * vec3( 0.0, 0.05, 0.16 ) - red * eyeDull );
}
`;

// The same without the crossing vessels, for pictures.
const paint = (value, dull) => ({
  key: () => [...value, ...dull].join(),
  white(side, { vessel, flush, angle, limbus }) {
    const red = side ? value.y : value.x, t = max(0, min(1, (angle - limbus) / .6)), far = t * t * (3 - 2 * t);
    const vessels = red * (.42 + .58 * far) * 3 * vessel, pink = red * (.36 + .15 * far + .3 * flush);
    return [[.13, .08], [1.15, .72], [1.02, .66]].map(([v, p], i) => exp(-vessels * v - pink * p - red * dull[i]));
  },
});

// The wet rim and the caruncle at the nose redden with the white.
function redRims(figure, value, dull) {
  const mesh = figure.lod[0].find(({ material }) => material.name === 'Human_waterline');
  if (!mesh) return () => {};
  const { material } = mesh, { onBeforeCompile: plain } = material, key = Object.getOwnPropertyDescriptor(material, 'customProgramCacheKey');
  material.onBeforeCompile = (shader, renderer) => {
    plain.call(material, shader, renderer);
    shader.uniforms.eyeRed = value;
    shader.uniforms.eyeDull = dull;
    shader.vertexShader = '' + edit('red eyes', shader.vertexShader).replace('void main() {', 'varying float vEyeSide;\nvoid main() {\nvEyeSide = position.x;');
    shader.fragmentShader = '' + edit('red eyes', shader.fragmentShader).replace('void main() {', 'varying float vEyeSide;\nuniform vec2 eyeRed;\nuniform vec3 eyeDull;\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= exp( - ( vEyeSide > 0.0 ? eyeRed.x : eyeRed.y ) * ( vec3( 0.0, 0.66, 0.58 ) + 0.6 * eyeDull ) );');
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
      const dull = dullness(figure.skin?.tone?.melanin ?? .3), eyeDull = { value: new Vector3(...dull) };
      const parts = [layEye(live.material, { key: 'red', uniforms: { eyeRed: value, eyeDull }, head, white, paint: paint(value.value, dull) }), redRims(figure, value, eyeDull)];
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
