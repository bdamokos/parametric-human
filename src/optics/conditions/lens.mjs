import { Color, Vector2 } from 'three';

// A clouded lens. The view ray that the cornea bent goes on through the pupil and
// meets three depths of the lens: the cortex close behind the iris, with a few
// wedges that grow inwards from its edge, a milky layer, and the yellowed nucleus
// two millimetres further back. They slide against the pupil as the view moves, and
// the iris keeps the light from the deeper ones near its edge.
const head = /* glsl */`
uniform vec2 eyeCloud;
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
    float far = length( cortex ), wedges = 0.0;
    // A handful of wedges, each with its own place, width and length, and a ragged edge.
    for ( int i = 0; i < 6; i ++ ) {
      vec3 w = vec3( lensHash( own + float( i ) ), lensHash( own.yx + 1.7 * float( i ) ), lensHash( own - 2.3 * float( i ) ) );
      float a = 6.2832 * ( float( i ) + 0.85 * w.x ) / 6.0, tip = mix( 0.7, 2.6, w.y ) * mix( 1.25, 0.9, cloud );
      vec2 dir2 = vec2( cos( a ), sin( a ) );
      float along = dot( cortex, dir2 ), beside = abs( dir2.x * cortex.y - dir2.y * cortex.x + 0.22 * ( lensNoise( cortex * 1.7 + own ) - 0.5 ) );
      float wide = max( 0.0, along - tip ) * mix( 0.16, 0.42, w.z ) + 0.03;
      wedges = max( wedges, smoothstep( tip - 0.1, tip + 1.1, along ) * ( 1.0 - smoothstep( 0.35 * wide, 1.5 * wide + 0.08, beside ) ) * mix( 0.5, 1.0, w.x ) );
    }
    float mottle = 0.6 * lensNoise( milk * 1.3 + own ) + 0.4 * lensNoise( milk * 3.1 - own );
    // The nucleus is a soft ball, never quite round and not quite in the middle.
    vec2 ball = core - vec2( 0.12, - 0.10 ) + 0.5 * ( vec2( lensNoise( core * 1.1 + own ), lensNoise( core * 1.1 - own ) ) - 0.5 );
    float nucleus = exp( - dot( ball, ball ) / mix( 1.15, 1.9, cloud ) );
    float ripe = smoothstep( 0.35, 1.0, cloud );
    float dense = cloud * ( 0.04 + 1.25 * nucleus * ( 0.5 + 0.9 * mottle ) + 0.9 * wedges ) + ripe * ( 0.10 + 1.0 * mottle * mottle + 0.8 * nucleus + 0.9 * wedges );
    float veil = 1.0 - exp( - 1.35 * dense );
    // Yellow and brown in the middle while it is young, milk over a cream core once it is ripe.
    vec3 tint = mix( vec3( 0.27, 0.165, 0.080 ), vec3( 0.37, 0.375, 0.36 ), max( ripe, 0.8 * wedges ) );
    tint = mix( tint, vec3( 0.42, 0.375, 0.285 ), 0.65 * ripe * nucleus ) * ( 0.62 + 0.55 * mottle + 0.35 * wedges );
    // The iris stands before the lens and keeps the light from it near the rim, most under its upper edge.
    float depth1 = length( mix( on, milk, 0.8 ) + vec2( 0.0, 0.16 * hole ) ) / hole, rim = length( on ) / hole;
    float shaded = ( 1.0 - 0.86 * smoothstep( 0.50, 1.10, depth1 ) ) * ( 1.0 - 0.9 * smoothstep( 0.84, 0.97, rim ) );
    eyeIrisColor += opening * veil * shaded * tint;
    eyeRelief = normalize( mix( eyeRelief, vec3( 0.0, 0.0, 1.0 ), opening ) );
  }
}
`;

/** What a pupil looks like from afar with this much of a cataract, from 0 to 1. */
export const lensTone = amount => new Color(.004, .004, .004).lerp(new Color(.24, .235, .215), 1 - Math.exp(-1.5 * amount * (.3 + amount * amount)));

export const cloudedLens = ({ l = 0, r = 0 }) => ({ key: 'cataract', uniforms: { eyeCloud: { value: new Vector2(l, r) } }, head, late, paint: { key: () => l + ',' + r, lens: side => (side ? r : l) ? lensTone(side ? r : l).toArray() : undefined } });
