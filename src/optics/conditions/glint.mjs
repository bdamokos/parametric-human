// The cornea and the white both mirror a lamp, and the groove between them breaks
// the picture where a turned eye brings it there. Each lamp then shows once and
// whole: on the cornea as long as its middle lies there, and on the white after.
// It has the shape of a window with soft edges, a little uneven, and not of a disc.
const head = /* glsl */`
float lampWindow( vec3 lightDir, vec3 viewDir, vec3 n ) {
  vec3 seen = reflect( - viewDir, n ), side = normalize( vec3( lightDir.z, 0.0, - lightDir.x ) + vec3( 1e-4, 0.0, 0.0 ) );
  vec2 at = vec2( dot( seen, side ), dot( seen, cross( lightDir, side ) ) );
  at.x += 0.10 * at.y;
  vec2 past = abs( at ) - vec2( 0.050, 0.085 );
  float outside = length( max( past, 0.0 ) ) + min( max( past.x, past.y ), 0.0 );
  return step( 0.0, dot( seen, lightDir ) ) * ( 1.0 - smoothstep( - 0.020, 0.075, outside ) ) * ( 24.0 + 60.0 * at.y );
}
`;
const gloss = /* glsl */`
{
  vec3 spot = vec3( 0.0, 0.0, eyeA.z ) + eyeA.y * normalize( halfway * vEyeFrame ), here = normalize( vEyeSpace.xyz );
  bool onCornea = acos( clamp( normalize( spot ).z, - 1.0, 1.0 ) ) < eyeRim.z + 0.02;
  vec3 smooth1 = onCornea ? here * eyeReach( here.z ) - vec3( 0.0, 0.0, eyeA.z ) : here;
  gloss = lampWindow( lamp.direction, viewDir, normalize( vEyeFrame * smooth1 ) );
}
`;
export const wholeGlint = { key: 'whole-glint', uniforms: {}, head, gloss };
