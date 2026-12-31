import { Color, Vector2 } from 'three';

// A clouded lens. The view ray that the cornea bent goes on through the pupil and
// meets three depths of the lens: the cortex close behind the iris, with a few
// faint spokes that grow inwards from its edge, a milky layer, and the browned nucleus
// two millimetres further back. They slide against the pupil as the view moves, and
// each lamp throws the shadow of the iris on them, a crescent on its own side.
const head = /* glsl */`
uniform vec2 eyeCloud;
float lensOpen = 0.0, lensHole = 1.0, lensDeep = 1.0;
vec2 lensAt = vec2( 0.0 );
float lensHash( vec2 p ) {
  vec3 q = fract( p.xyx * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
float lensNoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f *= f * ( 3.0 - 2.0 * f );
  return mix( mix( lensHash( i ), lensHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( lensHash( i + vec2( 0.0, 1.0 ) ), lensHash( i + 1.0 ), f.x ), f.y );
}
`;
// `opening`: Its light spreads under the thin margin of the iris, so it ends in no line.
// `unit`: In millimetres, for an eye of 24 mm.
// `far`: Spokes that only just show: no two alike, some missing, and none in the middle.
// The nucleus is a wide soft ball, never quite round and not quite in the middle.
// While it is young the light comes back as a dull brown haze from the depth, hardly brighter than the pupil.
// `white`: Ripe, the cortex is grey milk, thicker in some places than in others, over a cream core.
// `sunk`: The sky stands above, so the upper edge of the iris shades it even without a lamp.
const late = /* glsl */`
{
  float cloud = eyeSide == 0 ? eyeCloud.x : eyeCloud.y;
  float opening = 1.0 - smoothstep( - 0.05 - edge, 0.035 + edge, rho - eyePupil );
  if ( cloud * opening > 0.0 ) {
    float unit = 0.012 / eyeA.x;
    vec2 on = eyeHit * eyeB.x * 1000.0 * unit, slide = ray.xy / - ray.z, own = vec2( eyeSide == 0 ? 3.7 : 11.3, 5.1 );
    float hole = eyePupil * eyeB.x * 1000.0 * unit;
    vec2 cortex = on + 0.5 * slide, milk = on + 1.1 * slide, core = on + 2.4 * slide;
    float far = length( cortex ) / hole;
    vec2 round = cortex / max( length( cortex ), 1e-4 );
    float spokes = lensNoise( 3.1 * round + 0.35 * cortex + own ) * 0.6 + lensNoise( 7.3 * round + 0.5 * cortex - own ) * 0.4;
    spokes = smoothstep( 0.50, 0.80, spokes ) * smoothstep( 0.25, 0.95, far + 0.5 * lensNoise( 2.3 * round - own ) - 0.25 );
    float mottle = 0.65 * lensNoise( milk * 0.8 + own ) + 0.35 * lensNoise( milk * 1.9 - own );
    vec2 ball = core - vec2( 0.12, - 0.10 ) + 0.5 * ( vec2( lensNoise( core * 0.8 + own ), lensNoise( core * 0.8 - own ) ) - 0.5 );
    float ripe = smoothstep( 0.45, 1.0, cloud ), nucleus = exp( - dot( ball, ball ) / mix( 1.9, 1.5, ripe ) );
    vec3 brown = vec3( 0.045, 0.030, 0.0195 ) * nucleus * ( 0.70 + 0.60 * mottle ) + vec3( 0.004, 0.003, 0.0022 );
    vec3 white = vec3( 0.150, 0.153, 0.154 ) * ( 0.55 + 0.75 * mottle ) + vec3( 0.036, 0.037, 0.037 ) * spokes + vec3( 0.074, 0.064, 0.048 ) * nucleus;
    float veil = 1.0 - exp( - 5.0 * cloud );
    float sunk = smoothstep( mix( 0.35, 0.50, ripe ), mix( 1.25, 1.45, ripe ), length( milk + vec2( 0.0, mix( 0.42, 0.55, ripe ) ) ) / hole );
    eyeIrisColor += opening * veil * mix( brown, white, ripe ) * ( 1.0 - mix( 0.90, 0.82, ripe ) * sunk );
    eyeRelief = normalize( mix( eyeRelief, vec3( 0.0, 0.0, 1.0 ), opening ) );
    lensOpen = opening;
    lensHole = hole;
    lensAt = on + mix( 1.3, 0.8, ripe ) * slide;
    lensDeep = 1.7;
  }
}
`;

// The iris stands before the lens, so a lamp reaches a point of it only through the pupil.
const lamp = /* glsl */`
{
  vec2 through = lensAt + lensDeep * local.xy * eyeB.w / max( 0.35, sqrt( max( 0.0, 1.0 - eyeB.w * eyeB.w * dot( local.xy, local.xy ) ) ) );
  iris *= 1.0 - 0.90 * lensOpen * smoothstep( lensHole - 0.50, lensHole + 0.30, length( through ) );
}
`;

/** What a pupil looks like from afar with this much of a cataract, from 0 to 1. */
export const lensTone = amount => new Color(.004, .004, .004).lerp(new Color(.24, .235, .215), 1 - Math.exp(-1.5 * amount * (.3 + amount * amount)));

export const cloudedLens = ({ l = 0, r = 0 }) => ({ key: 'cataract', uniforms: { eyeCloud: { value: new Vector2(l, r) } }, head, late, lamp, paint: { key: () => l + ',' + r, lens: side => (side ? r : l) ? lensTone(side ? r : l).toArray() : undefined } });
