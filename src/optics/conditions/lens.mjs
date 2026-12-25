import { Color, Vector2 } from 'three';

// A clouded lens. The view ray that the cornea bent goes on through the pupil and
// meets three depths of the lens: the cortex close behind the iris, with a few
// wedges that grow inwards from its edge, a milky layer, and the yellowed nucleus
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
const late = /* glsl */`
{
  float cloud = eyeSide == 0 ? eyeCloud.x : eyeCloud.y;
  float opening = 1.0 - smoothstep( - 0.6 * edge, 0.6 * edge, rho - eyePupil );
  if ( cloud * opening > 0.0 ) {
    // In millimetres, for an eye of 24 mm.
    float unit = 0.012 / eyeA.x;
    vec2 on = eyeHit * eyeB.x * 1000.0 * unit, slide = ray.xy / - ray.z, own = vec2( eyeSide == 0 ? 3.7 : 11.3, 5.1 );
    float hole = eyePupil * eyeB.x * 1000.0 * unit;
    vec2 cortex = on + 0.5 * slide, milk = on + 1.1 * slide, core = on + 2.4 * slide;
    float far = length( cortex ) / hole, turn = atan( cortex.y, cortex.x ) + 0.5 * ( lensNoise( cortex * 1.4 + own ) - 0.5 );
    // Faint spokes of uneven width and length, which leave the middle free.
    float fan = 0.5 + 0.5 * sin( 7.0 * turn + 1.7 * sin( 2.0 * turn + own.x ) ), thin = 0.5 + 0.5 * sin( 17.0 * turn + 2.2 * sin( 3.0 * turn - own.x ) );
    float start = 0.10 + 0.40 * lensNoise( vec2( 1.7 * cos( turn ), 1.7 * sin( turn ) ) + own );
    float wedges = ( 0.75 * fan * fan * fan + 0.35 * thin * thin * thin ) * smoothstep( start, start + 0.5, far );
    float mottle = 0.7 * lensNoise( milk * 0.9 + own ) + 0.3 * lensNoise( milk * 2.3 - own );
    // The nucleus is a soft ball, never quite round and not quite in the middle.
    vec2 ball = core - vec2( 0.12, - 0.10 ) + 0.4 * ( vec2( lensNoise( core * 0.8 + own ), lensNoise( core * 0.8 - own ) ) - 0.5 );
    float ripe = smoothstep( 0.45, 1.0, cloud ), nucleus = exp( - dot( ball, ball ) / mix( 0.95, 0.8, ripe ) );
    // While it is young the light comes back dull amber from the nucleus, less and less towards the rim.
    vec3 amber = vec3( 0.092, 0.040, 0.011 ) * nucleus * ( 0.82 + 0.36 * mottle ) + vec3( 0.010, 0.0055, 0.003 ) + vec3( 0.022, 0.017, 0.012 ) * wedges;
    // Ripe, the cortex is bluish milk with spokes in it, over a denser cream core.
    vec3 white = vec3( 0.112, 0.122, 0.128 ) * ( 0.35 + 1.1 * mottle ) + vec3( 0.100, 0.103, 0.100 ) * wedges + vec3( 0.120, 0.106, 0.080 ) * nucleus;
    // The sky stands above, so the upper edge of the iris shades it even without a lamp.
    float veil = 1.0 - exp( - 5.0 * cloud );
    eyeIrisColor += opening * veil * mix( amber, white, ripe ) * ( 1.0 - 0.60 * smoothstep( 0.62, 1.20, length( milk + vec2( 0.0, 0.35 ) ) / hole ) );
    eyeRelief = normalize( mix( eyeRelief, vec3( 0.0, 0.0, 1.0 ), opening ) );
    lensOpen = opening;
    lensHole = hole;
    lensAt = on + mix( 1.3, 0.8, ripe ) * slide;
    lensDeep = 1.4;
  }
}
`;

// The iris stands before the lens, so a lamp reaches a point of it only through the pupil.
const lamp = /* glsl */`
{
  vec2 through = lensAt + lensDeep * local.xy * eyeB.w / max( 0.35, sqrt( max( 0.0, 1.0 - eyeB.w * eyeB.w * dot( local.xy, local.xy ) ) ) );
  iris *= 1.0 - 0.88 * lensOpen * smoothstep( lensHole - 0.30, lensHole + 0.22, length( through ) );
}
`;

/** What a pupil looks like from afar with this much of a cataract, from 0 to 1. */
export const lensTone = amount => new Color(.004, .004, .004).lerp(new Color(.24, .235, .215), 1 - Math.exp(-1.5 * amount * (.3 + amount * amount)));

export const cloudedLens = ({ l = 0, r = 0 }) => ({ key: 'cataract', uniforms: { eyeCloud: { value: new Vector2(l, r) } }, head, late, lamp, paint: { key: () => l + ',' + r, lens: side => (side ? r : l) ? lensTone(side ? r : l).toArray() : undefined } });
