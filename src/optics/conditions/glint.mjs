// The cornea and the white both mirror a lamp, and the groove between them breaks
// the picture where a turned eye brings it there. Each lamp then shows once and
// whole: on the cornea as long as its middle lies there, and on the white after.
const gloss = /* glsl */`
{
  vec3 spot = vec3( 0.0, 0.0, eyeA.z ) + eyeA.y * normalize( halfway * vEyeFrame ), here = normalize( vEyeSpace.xyz );
  bool onCornea = acos( clamp( normalize( spot ).z, - 1.0, 1.0 ) ) < eyeRim.z + 0.02;
  vec3 smooth1 = onCornea ? here * eyeReach( here.z ) - vec3( 0.0, 0.0, eyeA.z ) : here;
  gloss = lampDisc( lamp.direction, viewDir, normalize( vEyeFrame * smooth1 ) );
}
`;
export const wholeGlint = { key: 'whole-glint', uniforms: {}, gloss };
