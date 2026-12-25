import { Float32BufferAttribute, Vector4 } from 'three';
import { addIdentity } from '../../geometry.mjs';
import { worldPoint } from '../../math.mjs';

const { max, min } = Math;
const NAME = 'ptosis_brow';
const smooth = (x, a, b) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Millimetres that the edge of the lid comes down over the pupil, by the weight of
// `blink_l` or `blink_r`. The lids seat the edge on the eye, so it is not linear.
const DOWN = [[0, 0], [.67, .067], [1.16, .17], [1.57, .275], [1.97, .378], [2.44, .482], [3.07, .585], [3.92, .689], [4.45, .741], [5.06, .793]];
/** The resting weight of the lid for an amount from 0 to 1, which stands for 5 mm. */
export function droop(amount) {
  const k = DOWN.findIndex(([mm]) => mm >= 5 * amount), [a, from] = DOWN[max(0, k - 1)], [b, to] = DOWN[k];
  return b > a ? from + (to - from) * (5 * amount - a) / (b - a) : to;
}

// Whoever looks out from under a heavy lid lifts the brow on that side. The base
// has one target for both brows, so this figure gets the half of it as a shape of
// its own.
export function liftBrow(figure, { eye, amount }, own) {
  const sign = eye === 'l' ? 1 : -1, level = figure.meta.eyes[eye][1];
  for (const mesh of new Set(figure.lod.flat())) {
    const { morphTargetDictionary: names, geometry: { morphAttributes: { position: moves, normal: tilts }, attributes: { position } } } = mesh;
    const parts = [['expr_brow_raise', .62], ['expr_inner_brow_raise', .30]].filter(([name]) => moves?.[names?.[name]]);
    if (!parts.length || !/^LOD[01]_(body|brows)$/.test(mesh.name)) continue;
    const half = targets => {
      const out = new Float32Array(3 * position.count);
      for (const [name, weight] of parts) {
        const delta = targets?.[names[name]];
        for (let i = 0; delta && i < position.count; i++) {
          const share = amount * weight * smooth(sign * position.getX(i), -.004, .016) * smooth(position.getY(i) - level, .009, .02);
          if (share) for (let j = 0; j < 3; j++) out[3 * i + j] += share * delta.getComponent(i, j);
        }
      }
      return new Float32BufferAttribute(out, 3);
    };
    addIdentity(mesh, NAME, half(moves), half(tilts), own);
    mesh.morphTargetInfluences[mesh.morphTargetDictionary[NAME]] = 1;
  }
}

// The crease of a heavy lid stays where the skin folds in, a little high and
// shallow, while the lid below it hangs. The skin above rolls over it, a second
// fold runs beside it, and fine ones cross the lid. They lie still in the socket,
// so they are placed on the finished face: millimetres from the middle of the
// eye, x towards the temple.
const fragmentHead = /* glsl */`
varying vec3 vHeavy;
uniform vec4 heavyLid; // side, amount
float heavyArc( float x, float top, float ends ) {
  float u = ( x - 0.8 ) / 16.5;
  return top - ends * pow( abs( u ), 2.2 ) + 0.10 * sin( 0.55 * x + 0.6 ) + 0.025 * sin( 2.3 * x + 1.0 );
}
float heavyLine( float d, float wide ) { return exp( - d * d / ( wide * wide ) ); }
// How deep the crease and the folds are here, then the height of the skin in millimetres.
vec2 heavyFolds() {
  vec3 p = vec3( heavyLid.x * vHeavy.x, vHeavy.yz );
  float along = smoothstep( - 15.0, - 9.0, p.x ) * ( 1.0 - smoothstep( 11.0, 17.0, p.x ) ) * smoothstep( 2.0, 6.0, p.z );
  float d = p.y - heavyArc( p.x, 8.4, 5.6 ), second = p.y - heavyArc( p.x, 10.3, 5.0 ) - 0.03 * p.x, third = p.y - heavyArc( p.x, 6.7, 4.6 ) + 0.02 * p.x, fourth = p.y - heavyArc( p.x + 1.0, 5.2, 3.9 );
  float some = smoothstep( - 9.0, - 2.0, p.x ) * ( 1.0 - smoothstep( 6.0, 12.0, p.x ) ), outer = smoothstep( - 4.0, 5.0, p.x );
  float crease = heavyLine( d, d > 0.0 ? 0.60 : 1.05 ), fold = 0.42 * outer * heavyLine( second, 0.45 );
  float fine = 0.20 * some * heavyLine( third, 0.30 ) + 0.13 * some * heavyLine( fourth, 0.26 );
  // The lid hangs flat below the crease, not round.
  float height = - 0.17 * crease * ( 0.8 + 0.2 * sin( 0.7 * p.x ) ) - 0.45 * heavyLine( d + 3.6, 2.5 ) - 0.22 * fold - 0.34 * fine;
  return heavyLid.y * along * vec2( 0.5 * crease + 0.35 * heavyLine( d + 0.6, 2.6 ) + 0.8 * fold + 1.1 * fine, height );
}
`;
const colour = /* glsl */`
diffuseColor.rgb *= exp( - 0.42 * heavyFolds().x * vec3( 0.80, 1.0, 1.05 ) );
`;
const surface = /* glsl */`
{
  float fold = 0.001 * heavyFolds().y;
  vec2 rise = vec2( dFdx( fold ), dFdy( fold ) );
  normal = skinTurn( - vViewPosition, normal, rise, faceDirection );
  #ifdef SKIN_FINE
    skinSmooth = skinTurn( - vViewPosition, skinSmooth, rise, faceDirection );
  #endif
}
`;
export function foldLid(figure, { eye, amount }) {
  const e = eye === 'l' ? 0 : 1, much = smooth(amount, 0, .5);
  figure.heavyLids = [0, 1].map(k => k === e ? .55 * much : 0);
  figure.root.updateMatrixWorld(true);
  const uniforms = { heavyEye: { value: worldPoint(figure.bones['eye_' + eye]) }, heavyLid: { value: new Vector4(e ? -1 : 1, much, 0, 0) } };
  figure.skin?.extend?.({ key: 'heavy-lid', uniforms, vertexHead: 'uniform vec3 heavyEye; varying vec3 vHeavy;\n', fragmentHead, colour, surface, prepare(mesh, material) {
    const compile = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      // Expressions and the lids have moved the skin by now, the joints have not.
      shader.vertexShader = shader.vertexShader.replace('#include <skinning_vertex>', () => 'vHeavy = 1000.0 * ( transformed - heavyEye );\n#include <skinning_vertex>');
    };
  } });
}
