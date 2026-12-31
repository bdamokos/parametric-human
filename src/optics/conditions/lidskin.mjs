import { Vector2, Vector3 } from 'three';
import { flush } from '../../skin/flush-tint.mjs';

// The lids of a sore red eye. The skin turns pink next to the lashes and in the
// corners, unevenly, and fades out before the brow and the cheek. It swells a
// little too: the upper lid above the lashes, the lower one as a low soft pad with
// a shallow fold under it. Millimetres from the middle of the eye on the calm
// face, `x` towards the temple.
// `soreEye`: the middle of the left eye, in metres
const fragmentHead = /* glsl */`
uniform vec3 soreEye;
uniform vec2 soreLids;
uniform vec3 soreBlood;
vec4 soreAt() {
  vec3 p = 1000.0 * ( vec3( abs( vSkinPlace.x ), vSkinPlace.yz ) - soreEye.xyz );
  return vec4( p.x, p.y, smoothstep( 0.0, 5.0, p.z ) * ( 1.0 - smoothstep( 22.0, 30.0, abs( p.x ) ) ), vSkinPlace.x > 0.0 ? soreLids.x : soreLids.y );
}
float soreRed( vec4 at ) {
  float out1 = length( vec2( at.x / 17.5, ( at.y + 0.5 ) / ( at.y > - 0.5 ? 9.0 : 9.5 ) ) );
  float corner = exp( - dot( at.xy - vec2( - 16.0, - 2.0 ), at.xy - vec2( - 16.0, - 2.0 ) ) / 30.0 );
  return at.z * at.w * ( ( 1.0 - smoothstep( 0.45, 1.45, out1 ) ) * ( 0.85 + 0.35 * skinPatch ) + 0.35 * corner );
}
float sorePuff( vec4 at ) {
  float along = smoothstep( - 17.0, - 7.0, at.x ) * ( 1.0 - smoothstep( 8.0, 17.0, at.x ) ), bow = 0.012 * at.x * at.x;
  float pad = ( at.y + 8.2 - bow ) / 2.6, fold = ( at.y + 12.6 - bow ) / 1.5, upper = ( at.y - 7.0 + bow ) / 2.6;
  return 0.001 * at.z * at.w * along * ( 0.75 * exp( - pad * pad ) - 0.22 * exp( - fold * fold ) + 0.45 * exp( - upper * upper ) );
}
`;
const colour = /* glsl */`
diffuseColor.rgb *= exp( - soreRed( soreAt() ) * soreBlood );
`;
const surface = /* glsl */`
{
  float puff = sorePuff( soreAt() );
  vec2 rise = vec2( dFdx( puff ), dFdy( puff ) );
  normal = skinTurn( - vViewPosition, normal, rise, faceDirection );
  #ifdef SKIN_FINE
    skinSmooth = skinTurn( - vViewPosition, skinSmooth, rise, faceDirection );
  #endif
}
`;

/** Redden and swell the skin of the lids by what `l` and `r` say, from 0 to 1. */
export function soreLids(figure, { l, r }) {
  const [x, y, z] = figure.meta.eyes.l, blood = new Vector3().fromArray(flush(figure.skin?.tone?.melanin ?? .3));
  figure.skin?.extend?.({ key: 'sore-lids', uniforms: { soreEye: { value: new Vector3(x, y, z) }, soreLids: { value: new Vector2(l, r) }, soreBlood: { value: blood } }, fragmentHead, colour, surface });
}
