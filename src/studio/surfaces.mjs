// What a studio adds to the materials of a figure: skin that tells the still how
// much light it gets and lets the light behind it through, a grain that stays
// smooth however close the camera is, eyes that mirror the softbox instead of
// a lamp, hair whose fine ends are drawn by chance, right in the mean, clear glass, and films
// that are as thin in a still as on the canvas.
//
// It works on the finished source of each shader, so a figure without a studio
// has the same shaders as before.
import { NormalBlending, ShaderChunk } from 'three';
import { GRAIN, PATCHES, RELIEF } from '../skin/patterns.mjs';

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
  // The spline blurs a little; what the next coarser level lacks brings the relief back.
  even += 0.45 * ( even - textureLod( map, at, 1.0 ) );
  return mix( seen, even, much );
}
`;

// Skin already reads as many textures as a graphics card must offer. The entry
// map takes the place of two others: a fit of the table of reflectance, and the
// room of `stage.mjs` as a formula, sharp and as rough or matt skin sees it.
const room = /* glsl */`
uniform vec3 studioTop, studioGround, studioWall, studioLamp, studioWay;
vec2 studioDfg( vec2 at ) {
  vec4 r = at.x * vec4( -1.0, -0.0275, -0.572, 0.022 ) + vec4( 1.0, 0.0425, 1.04, -0.04 );
  float a = min( r.x * r.x, exp2( -9.28 * at.y ) ) * r.x + r.y;
  return vec2( -1.04, 1.04 ) * a + r.zw;
}
vec3 studioRoom( vec3 d, float rough ) {
  float y = d.y, c = dot( d, studioWay ), high = smoothstep( 0.0, 0.8, y ), low = smoothstep( -0.35, 0.05, y );
  vec4 sharp = vec4( ( 1.0 - low ) * ( 1.0 - high ), low * ( 1.0 - high ), high, smoothstep( 0.55, 1.0, c ) );
  vec4 matt = vec4( 0.402 + y * ( -0.485 + 0.070 * y ), 0.345 + y * ( 0.081 - 0.211 * y ), 0.253 + y * ( 0.404 + 0.141 * y ), 0.068 + c * ( 0.195 + 0.133 * c ) );
  vec4 seen = mix( sharp, matt, smoothstep( 0.05, 0.95, rough ) );
  return 0.75 * ( 0.55 * seen.x * studioGround + seen.y * studioWall + seen.z * studioTop ) + 1.5 * seen.w * studioLamp;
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
    passed += step( entry, 0.99999 ) * smoothstep( -0.4, 0.4, thick ) * ( 0.9 * exp( - d * vec3( 0.40, 0.62, 0.90 ) ) + 0.1 * exp( - d * vec3( 0.20, 0.38, 0.55 ) ) );
    dir = mat2( -0.73737, 0.67549, -0.67549, -0.73737 ) * dir;
  }
  light.directDiffuse += lamp.color * RECIPROCAL_PI * sqrt( albedo ) * passed / 8.0 * known * smoothstep( - 0.35, 0.2, - facing ) * vec3( 0.92, 0.50, 0.28 );
  lamp.color *= mix( 1.0, open / 8.0, known );
  #ifdef SKIN_FINE
    // What came through is measured now, not guessed from the place on the body.
    skinBehind *= 1.0 - known;
  #endif
}
`;

// From a hand's breadth away the furrows of skin have finer ones between them.
// The same patch of relief, turned and four times as small, stands for those,
// and the large ones step back.
const close = `float studioClose = studioGrain * smoothstep(0.10, 0.03, pixel);
    amount.y *= 1.0 - 0.5 * studioClose;
    roughnessFactor *= 1.0 - 0.15 * studioClose;
    if (lost < 1.0) {`;
const finer = `if (studioClose > 0.0) {
        const mat2 turned = 4.1 * mat2(0.819, 0.574, -0.574, 0.819);
        vec2 tx = turned * sides.ax, ty = turned * sides.ay, at = turned * sides.a;
        vec4 fine = (skinPiece(GRAIN_AT, at, tx, ty) * 2.0 - 1.004) * studioClose;
        // Slopes of the turned patch, over the way that one pixel is on the skin.
        vec2 up = 0.5 * GRAIN_SLOPE * (0.7 * fine.xy * amount.x + fine.zw * amount.y) / 4.1;
        rise += vec2(dot(up, tx), dot(up, ty));
        pit += 0.35 * studioClose * skinPiece(PITS_AT, at, tx, ty).xy;
      }
      `.replace('GRAIN_SLOPE', (GRAIN * RELIEF).toFixed(5)).replace('GRAIN_AT', PATCHES.grain.toFixed(5)).replace('PITS_AT', PATCHES.pits.toFixed(5));

export function studioSkin(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  let text = shader.fragmentShader;
  for (const map of ['skinPattern', 'skinCrease']) text = swap(text, `textureGrad(${map},`, `studioGrad(${map},`);
  text = swap(text, '#include <common>', '#include <common>\n' + grain + room);
  if (text.includes('#include <map_fragment>')) text = swap(text, '#include <map_fragment>', swap(ShaderChunk.map_fragment, 'texture2D( map, vMapUv )', 'studioGrad( map, vMapUv, dFdx( vMapUv ), dFdy( vMapUv ) )'));
  text = swap(swap(text, 'if (lost < 1.0) {', close), 'skinPit = (1.0 - lost)', finer + 'skinPit = (1.0 - lost)');
  text = swap(text, 'void main() {', through + 'void main() {');
  if (text.includes('#include <lights_fragment_begin>')) text = swap(text, '#include <lights_fragment_begin>', ShaderChunk.lights_fragment_begin);
  for (const name of ['lights_physical_pars_fragment', 'envmap_physical_pars_fragment']) text = text.replace(`#include <${name}>`, () => ShaderChunk[name]);
  text = swap(text, /texture2D\( dfgLUT, (vec2\( [^;]+ \)) \)\.rg;/g, (_, at) => `studioDfg( ${at} );`);
  text = swap(text, /textureLod\( envMap, envMapRotation \* (\w+), (ENVMAP_MAX_LOD|roughnessToMip\( roughness \)) \)/g, (_, way, mip) => `vec4( studioRoom( ${way}, ${mip === 'ENVMAP_MAX_LOD' ? '1.0' : 'roughness'} ), 1.0 )`);
  text = swap(text, /(getDirectionalLightInfo[^]*?)(RE_Direct\()/, (_, info, call) => info + 'studioBehind( directLight, geometryPosition, geometryNormal, diffuseColor.rgb, reflectedLight );\n\t\t' + call);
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
  if ( dot( lamp, studioKey ) > 0.999999 ) return studioPane( r, studioBox, studioBoxSize.xy, studioBoxSize.zw, 0.10 ) * 15.0 / ( studioBoxSize.x * studioBoxSize.y * 4.0 );
  if ( dot( lamp, studioRim ) > 0.999999 ) return studioPane( r, studioStrip, studioStripSize, vec2( 1.0 ), 0.12 ) * 0.6 / ( studioStripSize.x * studioStripSize.y * 4.0 );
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

// The canvas blends glass, lashes and the ends of hair as displayed, where the
// mean blends light. There the same share of a pale film would be a thick veil,
// and that of a dark lash almost nothing. This is the share that looks the same
// over something of the usual brightness behind such a film.
export function studioSheer(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = swap(swap(shader.fragmentShader, 'void main() {', 'uniform float studioStill;\nvoid main() {'), '#include <opaque_fragment>', `#include <opaque_fragment>
  if ( studioStill > 0.0 ) {
    float own = pow( clamp( dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.0, 1.0 ), 0.4545 ), under = 0.65 - 0.4 * smoothstep( 0.3, 0.6, own ), apart = pow( own, 2.2 ) - pow( under, 2.2 );
    if ( abs( apart ) > 0.01 ) gl_FragColor.a = clamp( ( pow( mix( under, own, gl_FragColor.a ), 2.2 ) - pow( under, 2.2 ) ) / apart, 0.0, 1.0 );
  }`);
}

// Clear glass has no colour of its own, it only mirrors.
export function studioGlass(shader) {
  shader.fragmentShader = swap(shader.fragmentShader, '#include <opaque_fragment>', `
  vec3 mirror = min( reflectedLight.directSpecular + reflectedLight.indirectSpecular, vec3( 4.0 ) );
  diffuseColor.a = clamp( max( mirror.r, max( mirror.g, mirror.b ) ), 0.004, 1.0 );
  outgoingLight = mirror / diffuseColor.a;
  #include <opaque_fragment>`);
}

const kinds = [
  ['skin', studioSkin, ({ userData, name }) => name === 'Human_skin' && userData.skin],
  ['eye', studioEye, ({ userData }) => userData.eye && userData.pupil],
  ['strands', studioStrands, ({ alphaToCoverage, alphaTest }) => alphaToCoverage && alphaTest > 0],
  ['glass', studioGlass, ({ userData, opacity, vertexColors }) => userData.finish === 'lens' && opacity <= .12 && !vertexColors],
  ['sheer', studioSheer, ({ isMeshStandardMaterial, transparent, blending, premultipliedAlpha, transmission }) => isMeshStandardMaterial && transparent && blending === NormalBlending && !premultipliedAlpha && !transmission],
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
