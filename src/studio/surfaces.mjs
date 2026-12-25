// What a studio adds to the materials of a figure: skin that tells the still how
// much light it gets and lets the light behind it through, a grain that stays
// smooth however close the camera is, eyes that mirror the softbox instead of
// a lamp, and hair whose fine ends are drawn by chance, right in the mean.
//
// It works on the finished source of each shader, so a figure without a studio
// has the same shaders as before.
import { ShaderChunk } from 'three';

// Where the shader of three.js or of this library has changed, say so.
const swap = (source, from, to) => {
  if (!(from instanceof RegExp ? source.search(from) >= 0 : source.includes(from))) throw new Error('The studio does not fit this shader: ' + from);
  return source.replace(from, typeof to === 'string' ? () => to : to);
};

// A picture magnified by the graphics card shows its texels as diamonds. Four
// reads between them give a cubic B-spline, which has no edges at all.
const grain = /* glsl */`
uniform float studioGrain;
vec4 studioGrad( sampler2D map, vec2 at, vec2 dx, vec2 dy ) {
  vec4 seen = textureGrad( map, at, dx, dy );
  vec2 size = vec2( textureSize( map, 0 ) ), a = dx * size, b = dy * size;
  // Texels to a pixel.
  float much = studioGrain * smoothstep( 1.0, 0.55, sqrt( max( dot( a, a ), dot( b, b ) ) ) );
  if ( much <= 0.0 ) return seen;
  vec2 p = at * size - 0.5, f = fract( p ), i = p - f, r = 1.0 - f;
  vec2 w0 = r * r * r / 6.0, w3 = f * f * f / 6.0, w1 = ( 4.0 - 6.0 * f * f + 3.0 * f * f * f ) / 6.0, low = w0 + w1, high = 1.0 - low;
  vec2 from = ( i - 0.5 + w1 / low ) / size, to = ( i + 1.5 + w3 / high ) / size;
  vec4 even = low.y * ( low.x * textureLod( map, from, 0.0 ) + high.x * textureLod( map, vec2( to.x, from.y ), 0.0 ) )
    + high.y * ( low.x * textureLod( map, vec2( from.x, to.y ), 0.0 ) + high.x * textureLod( map, to, 0.0 ) );
  return mix( seen, even, much );
}
`;

// The depth map of the light behind the person tells where that light went in.
// From there to here is flesh, and red gets furthest through it. The same map
// keeps that light off skin that lies in the shadow of other skin or cloth.
const through = /* glsl */`
uniform float studioStill, studioTurn;
uniform sampler2D studioEntry; uniform mat4 studioEntryView;
uniform vec3 studioEntrySize; // one texel, its millimetres, the millimetres of the whole depth
uniform vec3 studioRim;
void studioBehind( inout IncidentLight lamp, vec3 at, vec3 n, vec3 albedo, inout ReflectedLight light ) {
  if ( studioEntrySize.x == 0.0 || dot( lamp.direction, studioRim ) < 0.999999 ) return;
  vec3 q = 0.5 + 0.5 * ( studioEntryView * vec4( cameraPosition + at * mat3( viewMatrix ), 1.0 ) ).xyz;
  vec2 rim = min( q.xy, 1.0 - q.xy );
  float known = smoothstep( 0.0, 0.05, min( rim.x, rim.y ) );
  if ( known <= 0.0 ) return;
  float facing = dot( n, lamp.direction ), slack = 0.5 + studioEntrySize.y * min( 4.0, 1.1 / max( 0.02, abs( facing ) ) );
  float turn = 6.2831853 * ( studioTurn + fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) ), open = 0.0;
  vec2 dir = vec2( cos( turn ), sin( turn ) );
  vec3 passed = vec3( 0.0 );
  for ( int i = 0; i < 8; i ++ ) {
    float mm = sqrt( ( float( i ) + 0.3 ) / 8.0 ) * ( 1.3 + 0.6 * studioEntrySize.y );
    float entry = textureLod( studioEntry, q.xy + dir * mm * studioEntrySize.x / studioEntrySize.y, 0.0 ).r, thick = ( q.z - entry ) * studioEntrySize.z;
    float loose = slack + mm * min( 4.0, 1.0 / max( 0.15, abs( facing ) ) );
    open += 1.0 - smoothstep( 0.75 * loose, 2.0 * loose, thick );
    float d = max( 0.0, thick );
    passed += step( entry, 0.99999 ) * smoothstep( -0.4, 0.4, thick ) * ( 0.8 * exp( - d * vec3( 0.20, 0.42, 0.68 ) ) + 0.2 * exp( - d * vec3( 0.075, 0.24, 0.42 ) ) );
    dir = mat2( -0.73737, 0.67549, -0.67549, -0.73737 ) * dir;
  }
  light.directDiffuse += lamp.color * RECIPROCAL_PI * sqrt( albedo ) * passed / 8.0 * known * smoothstep( 0.0, 0.7, - facing ) * vec3( 0.62, 0.34, 0.22 );
  lamp.color *= mix( 1.0, open / 8.0, known );
  #ifdef SKIN_FINE
    // What came through is measured now, not guessed from the place on the body.
    skinBehind *= 1.0 - known;
  #endif
}
`;

export function studioSkin(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  let text = shader.fragmentShader;
  text = text.replace(/textureGrad\(\s*(skinGrain|skinPits|skinSlopes|skinHeights|map)\s*,/g, 'studioGrad($1,');
  text = swap(text, '#include <common>', '#include <common>\n' + grain);
  if (text.includes('#include <map_fragment>')) text = swap(text, '#include <map_fragment>', swap(ShaderChunk.map_fragment, 'texture2D( map, vMapUv )', 'studioGrad( map, vMapUv, dFdx( vMapUv ), dFdy( vMapUv ) )'));
  text = swap(text, 'void main() {', through + 'void main() {');
  if (text.includes('#include <lights_fragment_begin>')) text = swap(text, '#include <lights_fragment_begin>', ShaderChunk.lights_fragment_begin);
  text = swap(text, /(getDirectionalLightInfo[^]*?)(RE_Direct\()/, '$1studioBehind( directLight, geometryPosition, geometryNormal, diffuseColor.rgb, reflectedLight );\n\t\t$2');
  text = swap(text, '#include <opaque_fragment>', `#include <opaque_fragment>
  if ( studioStill > 0.0 ) {
    const vec3 eye = vec3( 0.2126, 0.7152, 0.0722 );
    gl_FragColor.a = 2.0 + min( 13.0, dot( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, eye ) / max( 0.004, dot( diffuseColor.rgb, eye ) ) );
  }`);
  shader.fragmentShader = text;
}

// The eye mirrors a softbox where its middle hangs, also while the samples of a
// still move the lamp over its area. A window has its bars.
const mirrored = /* glsl */`
uniform mat3 studioBox, studioStrip; uniform vec4 studioBoxSize; uniform vec2 studioStripSize; uniform vec3 studioKey, studioRim;
float studioPane( vec3 r, mat3 at, vec2 size, vec2 panes, float soft ) {
  vec3 q = r * at;
  if ( q.z <= 0.0 ) return 0.0;
  vec2 p = q.xy / ( q.z * size ), corner = max( vec2( 0.0 ), abs( p ) - 0.86 );
  float lit = 1.0 - smoothstep( 0.14 - soft, 0.14 + soft, length( corner ) );
  vec2 cell = abs( fract( ( 0.5 + 0.5 * p ) * panes ) - 0.5 );
  vec2 bar = smoothstep( vec2( 0.5 ), vec2( 0.5 ) - 0.10 * sqrt( panes ) - soft * panes * 0.25, cell );
  if ( panes.x > 1.0 ) lit *= mix( 0.12, 1.0, bar.x );
  if ( panes.y > 1.0 ) lit *= mix( 0.12, 1.0, bar.y );
  // Brighter in the middle, where the bulb is.
  return lit * ( 1.12 - 0.3 * dot( p, p ) );
}
float studioCatch( vec3 lamp, vec3 view, vec3 n ) {
  vec3 r = reflect( - view, n );
  if ( dot( lamp, studioKey ) > 0.999999 ) return studioPane( r, studioBox, studioBoxSize.xy, studioBoxSize.zw, 0.10 ) * 3.6 / ( studioBoxSize.x * studioBoxSize.y * 4.0 );
  if ( dot( lamp, studioRim ) > 0.999999 ) return studioPane( r, studioStrip, studioStripSize, vec2( 1.0 ), 0.12 ) * 1.4 / ( studioStripSize.x * studioStripSize.y * 4.0 );
  return lampDisc( lamp, view, n ) * 0.12;
}
`;

export function studioEye(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  let text = swap(shader.fragmentShader, /lampDisc\( lamp\.direction/g, 'studioCatch( lamp.direction');
  text = swap(text, 'float eyeFresnel( float c ) {', mirrored + 'float eyeFresnel( float c ) {');
  shader.fragmentShader = text;
}

// Without the samples of the canvas a strand would fill whole pixels. Here each
// sample of a still draws it or leaves it out, as often as it covers the pixel.
export function studioStrands(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = swap(swap(shader.fragmentShader, 'void main() {', 'uniform float studioStill, studioTurn;\nvoid main() {'), '#include <alphahash_fragment>', `#include <alphahash_fragment>
  if ( studioStill > 0.0 ) {
    // The depth is in the chance: strands behind each other must not all be left out at once.
    if ( diffuseColor.a <= fract( studioTurn + 7919.0 * gl_FragCoord.z + 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) ) discard;
    diffuseColor.a = 1.0;
  }`);
}

const kinds = [
  ['skin', studioSkin, ({ userData, name }) => name === 'Human_skin' && userData.skin],
  ['eye', studioEye, ({ userData }) => userData.eye && userData.pupil],
  ['strands', studioStrands, ({ alphaToCoverage, alphaTest }) => alphaToCoverage && alphaTest > 0],
];

/** Add the studio to the materials of a figure. Returns the function that takes it out. */
export function dress(meshes, uniforms) {
  const done = new Map();
  for (const mesh of meshes) for (const material of [mesh.material].flat()) {
    const kind = !done.has(material) && kinds.find(([,, fits]) => fits(material));
    if (!kind) continue;
    const [name, patch] = kind, own = Object.getOwnPropertyDescriptor(material, 'customProgramCacheKey'), { onBeforeCompile, customProgramCacheKey } = material;
    material.onBeforeCompile = (shader, renderer) => {
      onBeforeCompile.call(material, shader, renderer);
      patch(shader, uniforms);
    };
    material.customProgramCacheKey = () => customProgramCacheKey.call(material) + ':studio-' + name;
    material.needsUpdate = true;
    done.set(material, () => {
      material.onBeforeCompile = onBeforeCompile;
      if (own) material.customProgramCacheKey = customProgramCacheKey;
      else delete material.customProgramCacheKey;
      material.needsUpdate = true;
    });
  }
  return () => {
    for (const undo of done.values()) undo();
    done.clear();
  };
}
