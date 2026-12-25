import { Color, Vector2 } from 'three';

// A clouded lens. The view ray that the cornea bent goes on through the pupil and
// meets three depths of the lens: the cortex close behind the iris, with spokes
// that grow inwards from the rim, a milky layer, and the yellowed nucleus two
// millimetres further back. They slide against the pupil as the view moves, and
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
    float unit = 12000.0 / eyeA.x * 0.001;
    vec2 on = eyeHit * eyeB.x * 1000.0 * unit, slide = ray.xy / - ray.z, turn2 = vec2( eyeSide == 0 ? 3.7 : 11.3, 5.1 );
    float hole = eyePupil * eyeB.x * 1000.0 * unit;
    vec2 cortex = on + 0.45 * slide, milk = on + 1.0 * slide, core = on + 2.3 * slide;
    float a = atan( cortex.y, cortex.x ), far = length( cortex );
    // Spokes of uneven length and width.
    float ray1 = 0.5 + 0.5 * cos( 7.0 * a + 1.3 * sin( 2.0 * a + turn2.x ) + 0.9 * sin( 3.0 * a ) + 0.5 * lensNoise( cortex * 2.0 + turn2 ) );
    float ray2 = 0.5 + 0.5 * cos( 17.0 * a + 1.7 * sin( 3.0 * a + turn2.y ) );
    float reach = mix( 1.9, 0.7, cloud ) + 0.7 * sin( 2.0 * a + turn2.y ) * sin( 3.0 * a + turn2.x );
    float spokes = ( pow( ray1, 4.0 ) + 0.4 * pow( ray2, 6.0 ) ) * smoothstep( reach, reach + 1.6, far );
    float mottle = 0.6 * lensNoise( milk * 1.3 + turn2 ) + 0.4 * lensNoise( milk * 3.1 - turn2 );
    float nucleus = exp( - dot( core, core ) / 5.0 );
    float dense = cloud * ( 0.10 + 1.5 * cloud * cloud ) * ( 0.55 + 0.9 * mottle ) + 0.55 * cloud * nucleus + ( 0.25 + 0.55 * cloud ) * cloud * spokes;
    float veil = 1.0 - exp( - 1.75 * dense );
    vec3 grey = vec3( 0.40, 0.42, 0.42 ), amber = vec3( 0.40, 0.315, 0.19 );
    vec3 tint = mix( grey, amber, clamp( nucleus * ( 0.85 - 0.45 * cloud ) + 0.12, 0.0, 1.0 ) );
    tint = mix( tint, vec3( 0.50, 0.51, 0.49 ), clamp( spokes * 0.7, 0.0, 0.7 ) );
    // The rim of the pupil shades what lies deeper.
    float shaded = mix( 0.42, 1.0, 1.0 - smoothstep( 0.66 * hole, 1.10 * hole, length( mix( milk, core, 0.4 ) ) ) );
    eyeIrisColor += opening * veil * shaded * tint;
    eyeRelief = normalize( mix( eyeRelief, vec3( 0.0, 0.0, 1.0 ), opening ) );
  }
}
`;

/** What a pupil looks like from afar with this much of a cataract, from 0 to 1. */
export const lensTone = amount => new Color(.004, .004, .004).lerp(new Color(.36, .355, .32), 1 - Math.exp(-1.75 * amount * (.45 + 1.4 * amount * amount)));

export const cloudedLens = ({ l = 0, r = 0 }) => ({ key: 'cataract', uniforms: { eyeCloud: { value: new Vector2(l, r) } }, head, late });
