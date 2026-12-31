import { Color, MathUtils, Matrix3, MeshPhysicalMaterial, Vector2, Vector3, Vector4 } from 'three';
import { softShadow } from '../soft-shadow.mjs';
import { eyeGLSL, eyeUniforms, IOR } from './anatomy.mjs';
import { HEIGHT, LOWEST, TILES, WIDTH } from './caustic.mjs';
import { COOL, HAZE, pigmentTone, RIM, SPAN } from './pigment.mjs';
import { edit } from '../shared/shader-edit.mjs';

export const COLUMNS = 24;

// The live eye. One opaque mesh and no transmission pass: the fragment bends
// its own view ray at the cornea, follows it to the iris and lights what it
// hits. `eyeSpace` holds the position in the eye's own frame, and w tells the
// two eyes apart. Head-frame lid lines give the shadow, the shade and the
// reflection of the lids, which are finer than a shadow map can resolve.
const vertexHead = /* glsl */`
attribute vec4 eyeSpace;
varying vec4 vEyeSpace;
varying mat3 vEyeFrame;
`;
const vertexBody = /* glsl */`
#include <skinning_vertex>
vEyeSpace = eyeSpace;
#ifdef USE_SKINNING
  mat3 eyeFrame = mat3( modelMatrix * skinMatrix );
#else
  mat3 eyeFrame = mat3( modelMatrix );
#endif
eyeFrame = mat3( normalize( eyeFrame[ 0 ] ), normalize( eyeFrame[ 1 ] ), normalize( eyeFrame[ 2 ] ) );
vEyeFrame = mat3( viewMatrix ) * eyeFrame;
`;

// upper and lower elevation, left then right
// `eyeAge`: the pale ring at the edge of the cornea, and the yellow of the white
// `eyeYoung`: 1 for a child: a whiter white, and less shade from a flat brow and short lashes
// `eyeRim`: overhang of the upper and lower lid, limbus angle and blur
// `lidWall`: How far a lid stands above the tangent plane here, at the distance s.
// `lidPass`: Share of light from a head-frame direction that passes both lids. Walk along the eye towards the light. The surface falls away below the
// ray, and a lid blocks it where the ray is still under the height of the margin.
// `eyeSky`: The brow and the lashes take some of the sky everywhere.
// `inward`: The upper lid and its lashes cast a soft shadow across the top of the eye, and both corners sit deeper between the lids.
// Bend the view ray at the cornea and walk it to the iris.
// `dx`: Gradients from the hit point: the angle jumps at the back of the circle.
// `irisGain`: Dark brown irises absorb more light than light stroma, so scale the stroma gain down for dark tones.
// `eyeIrisColor`: The chamber wall beyond the root, then the open pupil.
// The lining over the white is fuller of blood towards the corners.
// `ring`: Fat in the cornea, thickest above and below, with a clear line outside it.
const fragmentHead = /* glsl */`
varying vec4 vEyeSpace;
varying mat3 vEyeFrame;
uniform sampler2D eyeIris;
uniform sampler2D eyeWhite;
uniform sampler2D eyeCaustic;
uniform float eyePupil;
uniform vec3 eyeTone;
uniform vec3 eyePigment;
uniform mat3 eyeTurn[ 2 ];
uniform vec2 eyeSpan[ 2 ];
uniform vec4 eyeLids[ ${COLUMNS} ];
uniform vec2 eyeAge;
uniform float eyeYoung;
uniform vec4 eyeRim;
${eyeGLSL}

int eyeSide;
vec3 eyeUp, eyeOut, eyeIrisColor, eyeWhiteColor, eyeRelief, eyeWhiteNormal;
vec2 eyeHit;
float eyeInside, eyeSky, eyeShade, eyeElevation;

vec2 lidsAt( float x ) {
  float u = clamp( ( x - eyeSpan[ eyeSide ].x ) / eyeSpan[ eyeSide ].y, 0.0, 1.0 ) * ${COLUMNS - 1}.0;
  int i = int( min( u, ${COLUMNS - 2}.0 ) );
  vec4 row = mix( eyeLids[ i ], eyeLids[ i + 1 ], u - float( i ) );
  return eyeSide == 0 ? row.xy : row.zw;
}

float lidWall( float s, float overhang ) {
  return max( 0.0, overhang - s * s / ( 2.0 * eyeA.x ) );
}

float lidPass( vec3 dir, float blur ) {
  float rise = dot( dir, eyeOut ), up = dot( dir, eyeUp ), flat1 = max( length( vec2( dir.x, up ) ), 1e-3 );
  vec2 heading = vec2( dir.x, up ) / flat1;
  float slope = rise / flat1, pass = smoothstep( - blur, blur, rise );
  float s = 0.0005;
  for ( int i = 0; i < 6; i ++ ) {
    vec2 here = lidsAt( eyeOut.x * eyeA.x + heading.x * s );
    float at = eyeElevation + heading.y * s / eyeA.x, soft = ( 0.0003 + 0.45 * s ) / eyeA.x;
    vec2 under = smoothstep( vec2( - 0.4 * soft ), vec2( soft ), vec2( at - here.x, here.y - at ) );
    float height = s * slope + s * s / ( 2.0 * eyeA.x );
    vec2 clear1 = smoothstep( eyeRim.xy * ( 1.0 - blur ) - blur * 2e-4, eyeRim.xy * ( 1.0 + blur ) + blur * 2e-4, vec2( height ) );
    vec2 lit = 1.0 - under * ( 1.0 - clear1 );
    pass = min( pass, lit.x * lit.y );
    s *= 1.75;
  }
  return pass;
}

vec4 causticTile( vec2 p, float tile ) {
  vec2 cell = vec2( ${WIDTH}.0, ${HEIGHT}.0 );
  vec2 q = clamp( vec2( 0.5 + 0.5 * p.x, abs( p.y ) ) * cell, vec2( 0.5 ), cell - 0.5 );
  return texture2D( eyeCaustic, ( q + vec2( 0.0, tile * cell.y ) ) / ( cell * vec2( 1.0, ${TILES + 1}.0 ) ) );
}
float irisLight( vec3 dir ) {
  vec2 across = dir.xy / max( length( dir.xy ), 1e-4 );
  vec2 p = vec2( dot( eyeHit, across ), across.x * eyeHit.y - across.y * eyeHit.x );
  p *= min( 1.0, 0.95 / max( length( p ), 1e-4 ) );
  float level = clamp( ( dir.z - ${LOWEST.toFixed(4)} ) / ${(1 - LOWEST).toFixed(4)}, 0.0, 1.0 ) * ${TILES - 1}.0;
  float low = min( floor( level ), ${TILES - 2}.0 );
  float light = mix( causticTile( p, low ).r, causticTile( p, low + 1.0 ).r, level - low );
  vec3 inner = vec3( dir.xy * eyeB.w, 1.0 );
  return light * clamp( dot( eyeRelief, inner ) / eyeRelief.z, 0.0, 2.2 );
}

vec3 multiBounce( float ao, vec3 albedo ) {
  vec3 a = 2.0404 * albedo - 0.3324, b = - 4.7951 * albedo + 0.6417, c = 2.7552 * albedo + 0.6903;
  return max( vec3( ao ), ( ( ao * a + b ) * ao + c ) * ao );
}

void eyeSurface( inout vec3 normal, vec3 viewDir ) {
  eyeSide = vEyeSpace.w > 0.5 ? 1 : 0;
  vec3 dir = normalize( vEyeSpace.xyz );
  vec3 at = dir * eyeReach( dir.z ), n = eyeNormal( dir );
  vec3 view = normalize( viewDir * vEyeFrame );
  normal = normalize( vEyeFrame * n );

  vec3 head = eyeTurn[ eyeSide ] * dir;
  eyeOut = eyeTurn[ eyeSide ] * n;
  eyeElevation = atan( head.y, max( 1e-4, head.z ) );
  eyeUp = normalize( vec3( 0.0, eyeOut.z, - eyeOut.y ) );
  vec2 lids = lidsAt( head.x * eyeA.x );
  vec2 s = max( vec2( 1e-5 ), vec2( lids.x - eyeElevation, eyeElevation - lids.y ) * eyeA.x );
  vec2 wall = vec2( lidWall( s.x, eyeRim.x ), lidWall( s.y, eyeRim.y ) );
  vec2 open = 0.5 + 0.5 * s / sqrt( s * s + wall * wall );
  eyeSky = max( 0.04, open.x + open.y - 1.0 ) * mix( 0.78, 0.88, eyeYoung );
  float inward = head.x * eyeA.x - eyeSpan[ eyeSide ].x;
  vec2 depth = max( vec2( 0.0 ), vec2( inward, eyeSpan[ eyeSide ].y - inward ) );
  vec3 reach = mix( vec3( 0.0042, 0.0014, 0.0040 ), vec3( 0.0026, 0.0008, 0.0034 ), eyeYoung );
  vec3 shade = mix( vec3( 0.80, 0.28, 0.50 ), vec3( 0.64, 0.22, 0.34 ), eyeYoung ) * exp( - vec3( s, min( depth.x, depth.y ) ) / reach );
  eyeShade = ( 1.0 - shade.x ) * ( 1.0 - shade.y ) * ( 1.0 - shade.z );
  eyeSky *= eyeShade;

  vec3 ray = refract( - view, n, eyeB.w );
  ray.z = min( ray.z, - 0.05 );
  float t = 0.0;
  for ( int i = 0; i < 3; i ++ ) {
    vec2 q = ( at.xy + t * ray.xy ) / eyeB.x;
    t = ( eyeB.y - eyeB.z * dot( q, q ) - at.z ) / ray.z;
  }
  eyeHit = ( at.xy + t * ray.xy ) / eyeB.x;
  float rho = length( eyeHit ), around = atan( eyeHit.y, eyeHit.x );
  float edge = max( fwidth( rho ), 0.004 );
  float across = ( rho - eyePupil ) / ( 1.0 - eyePupil );
  vec2 dx = dFdx( eyeHit ), dy = dFdy( eyeHit ), out2 = eyeHit / max( rho, 0.05 ), round2 = vec2( - out2.y, out2.x ) / max( rho, 0.05 );
  const float turn = 0.15915494;
  vec2 gx = vec2( dot( dx, round2 ) * turn, dot( dx, out2 ) / ( 1.0 - eyePupil ) );
  vec2 gy = vec2( dot( dy, round2 ) * turn, dot( dy, out2 ) / ( 1.0 - eyePupil ) );
  vec2 uv = vec2( around * turn + ( eyeSide == 0 ? 0.0 : 0.37 ), clamp( across, 0.004, 0.996 ) );
  vec4 stroma = textureGrad( eyeIris, uv, gx, gy );
  vec2 slope = ( stroma.ba * 2.0 - 1.0 ) * vec2( 0.55, 0.75 );
  eyeRelief = normalize( vec3( - out2 * slope.x - vec2( - out2.y, out2.x ) * slope.y, 1.0 ) );
  float irisGain = mix( 1.65, 2.35, smoothstep( 0.012, 0.065, dot( eyeTone, vec3( 0.2126, 0.7152, 0.0722 ) ) ) );
  eyeIrisColor = mix( eyeTone, eyePigment, stroma.g ) * stroma.r * irisGain;
  //@iris
  eyeIrisColor *= 1.0 - 0.75 * smoothstep( 0.97, 1.08, rho );
  eyeIrisColor *= smoothstep( - 0.6 * edge, 0.6 * edge, rho - eyePupil );

  float angle = acos( clamp( dir.z, - 1.0, 1.0 ) );
  vec2 flat2 = dir.xy / max( length( dir.xy ), 1e-4 ) * angle / ${SPAN.toFixed(3)};
  flat2.x *= eyeSide == 0 ? 1.0 : - 1.0;
  flat2.y *= eyeSide == 0 ? 1.0 : - 1.0;
  vec4 white = texture2D( eyeWhite, 0.5 + 0.5 * flat2 );
  float limbus = smoothstep( eyeRim.z + 0.16, eyeRim.z, angle );
  vec3 blood = exp( - white.r * vec3( 0.13, 1.15, 1.02 ) - white.g * vec3( 0.06, 0.36, 0.38 ) );
  float lining = exp( - min( depth.x, depth.y ) / 0.0052 );
  blood *= mix( vec3( 1.0 ), vec3( 0.97, 0.72, 0.65 ), lining ) * mix( vec3( 1.0 ), vec3( 0.95, 0.88, 0.73 ), eyeAge.y );
  eyeWhiteColor = mix( vec3( 0.48, 0.415, 0.355 ), vec3( 0.39, 0.365, 0.335 ), 0.55 * limbus ) * blood * mix( vec3( 1.0 ), vec3( 1.12, 1.14, 1.17 ), eyeYoung );
  eyeWhiteColor *= mix( vec3( ${COOL} ), vec3( 1.0 ), smoothstep( eyeRim.z, eyeRim.z + ${HAZE.toFixed(3)}, angle ) );
  eyeIrisColor *= 1.0 - ${RIM[1].toFixed(3)} * smoothstep( ${RIM[0].toFixed(3)}, 1.0, angle / eyeRim.z );
  //@white
  vec2 swell = ( white.ba * 2.0 - 1.0 ) * 0.07 * ( 1.0 - limbus );
  eyeWhiteNormal = normalize( vEyeFrame * normalize( n + vec3( swell, 0.0 ) ) );
  eyeInside = smoothstep( eyeRim.z + eyeRim.w, eyeRim.z - eyeRim.w, angle );
  float ring = smoothstep( 0.74, 0.86, angle / eyeRim.z ) * ( 1.0 - 0.6 * smoothstep( 0.93, 0.99, angle / eyeRim.z ) );
  eyeIrisColor = mix( eyeIrisColor, vec3( 0.30, 0.31, 0.31 ), eyeAge.x * ring * ( 0.55 + 0.45 * abs( dir.y ) / max( length( dir.xy ), 1e-4 ) ) );
  //@late
}
`;

// `lampDisc`: A lamp seen in the tear film is a soft-edged disc, as wide as a large softbox.
// `wrap`: Light scatters under the white of the eye, red furthest.
// `mirrored`: No environment to mirror: the sky and ground light still show faintly.
// `RE_IndirectSpecular_Eye`: Release 187 hands over the light of the environment here, later ones with that of the lamps above.
const lighting = /* glsl */`
#include <lights_physical_pars_fragment>

float lampDisc( vec3 lightDir, vec3 viewDir, vec3 n ) {
  float c = dot( reflect( - viewDir, n ), lightDir );
  return smoothstep( 0.98900, 0.99200, c ) * 30.0;
}
float eyeFresnel( float c ) {
  return 0.0207 + 0.9793 * pow( 1.0 - saturate( c ), 5.0 );
}

void RE_Direct_Eye( const in IncidentLight lamp, const in vec3 position, const in vec3 n, const in vec3 viewDir, const in vec3 coat, const in PhysicalMaterial material, inout ReflectedLight light ) {
  vec3 local = normalize( lamp.direction * vEyeFrame ), head = eyeTurn[ eyeSide ] * local;
  float pass = lidPass( head, 0.35 ) * eyeShade, facing = dot( n, lamp.direction );
  const vec3 wrap = vec3( 0.32, 0.20, 0.16 );
  vec3 soft = max( vec3( 0.0 ), ( facing + wrap ) / ( ( 1.0 + wrap ) * ( 1.0 + wrap ) ) );
  vec3 white = eyeWhiteColor * soft * mix( vec3( pass ), vec3( 1.0 ), vec3( 0.05, 0.02, 0.015 ) );
  vec3 iris = eyeIrisColor * irisLight( local ) * pass;
  //@lamp
  light.directDiffuse += lamp.color * RECIPROCAL_PI * mix( white, iris, eyeInside );
  vec3 halfway = normalize( lamp.direction + viewDir );
  float gloss = mix( lampDisc( lamp.direction, viewDir, eyeWhiteNormal ), lampDisc( lamp.direction, viewDir, n ), eyeInside );
  //@gloss
  light.directSpecular += lamp.color * gloss * eyeFresnel( dot( viewDir, halfway ) ) * pass * step( 0.0, facing );
}

vec3 eyeAmbient( vec3 irradiance ) {
  vec3 white = eyeWhiteColor * multiBounce( eyeSky, vec3( 0.45, 0.30, 0.26 ) );
  float rho = min( length( eyeHit ), 1.0 );
  vec3 iris = eyeIrisColor * causticTile( vec2( 2.0 * rho - 1.0, 0.5 ), ${TILES}.0 ).r * mix( eyeSky, 1.0, 0.08 );
  return irradiance * RECIPROCAL_PI * mix( white, iris, eyeInside );
}
void RE_IndirectDiffuse_Eye( const in vec3 irradiance, const in vec3 position, const in vec3 n, const in vec3 viewDir, const in vec3 coat, const in PhysicalMaterial material, inout ReflectedLight light ) {
  light.indirectDiffuse += eyeAmbient( irradiance );
  #ifndef USE_ENVMAP
    vec3 mirrored = normalize( reflect( - viewDir, n ) * vEyeFrame );
    float mirrorShade = mix( 0.65 + 0.35 * eyeShade, 0.32 + 0.68 * eyeShade, eyeInside ) * mix( 1.0, 0.55 + 0.45 * eyeSky, eyeInside );
    mirrorShade = mix( mirrorShade, 1.0, eyeYoung );
    light.indirectSpecular += irradiance * RECIPROCAL_PI * eyeFresnel( dot( n, viewDir ) ) * lidPass( eyeTurn[ eyeSide ] * mirrored, 0.6 ) * mirrorShade;
  #endif
}
void RE_IndirectSpecular_Eye( const in vec3 radiance, const in vec3 coatRadiance, const in vec3 position, const in vec3 n, const in vec3 viewDir, const in vec3 coat, const in PhysicalMaterial material, inout ReflectedLight light ) {
  vec3 mirrored = normalize( reflect( - viewDir, n ) * vEyeFrame );
  float mirrorShade = mix( 0.65 + 0.35 * eyeShade, 0.32 + 0.68 * eyeShade, eyeInside ) * mix( 1.0, 0.55 + 0.45 * eyeSky, eyeInside );
  mirrorShade = mix( mirrorShade, 1.0, eyeYoung );
  light.indirectSpecular += radiance * eyeFresnel( dot( n, viewDir ) ) * lidPass( eyeTurn[ eyeSide ] * mirrored, 0.6 ) * mirrorShade;
}
void RE_IndirectSpecular_Eye( const in vec3 radiance, const in vec3 irradiance, const in vec3 coatRadiance, const in vec3 position, const in vec3 n, const in vec3 viewDir, const in vec3 coat, const in PhysicalMaterial material, inout ReflectedLight light ) {
  light.indirectDiffuse += eyeAmbient( irradiance );
  RE_IndirectSpecular_Eye( radiance, coatRadiance, position, n, viewDir, coat, material, light );
}
#undef RE_Direct
#undef RE_IndirectDiffuse
#undef RE_IndirectSpecular
#define RE_Direct RE_Direct_Eye
#define RE_IndirectDiffuse RE_IndirectDiffuse_Eye
#define RE_IndirectSpecular RE_IndirectSpecular_Eye
`;

// Each of `layers` adds to the eye: `uniforms`, and text as `head` for functions and
// uniforms, `iris` once the colour of the iris is known, `white` for that of the white,
// `late` when both are done, `lamp` for what one lamp lights in the iris and `gloss` for its reflection. Without any, the program is the plain one.
function patch(shader) {
  for (const [name, value] of Object.entries(this.userData.eye)) shader.uniforms[name] = { value };
  const { layers } = this.userData, text = name => layers.map(layer => layer[name] ?? '').join('');
  Object.assign(shader.uniforms, ...layers.map(layer => layer.uniforms));
  const head = layers.length ? fragmentHead.replace('int eyeSide;', () => 'int eyeSide;' + text('head')).replace(/\/\/@(\w+)\n/g, (_, name) => text(name)) : fragmentHead;
  // The pupil is a number, so keep it live through the shared vector.
  shader.uniforms.eyePupil = this.userData.pupil;
  shader.vertexShader = vertexHead + edit('eyes', shader.vertexShader)
    .replace('#include <skinning_vertex>', vertexBody)
    // Lids cast through their lines. The map adds what stands further out, so
    // look it up from a point nearer the lamp, past the lids and their corners.
    .replace('#include <shadowmap_vertex>', `
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 0
        worldPosition.xyz += eyeFrame[ 2 ] * 0.0060;
      #endif
      #include <shadowmap_vertex>
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
        #ifdef USE_REVERSED_DEPTH_BUFFER
          const float nearer = 0.0060;
        #else
          const float nearer = - 0.0060;
        #endif
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
          vDirectionalShadowCoord[ i ].z += nearer * length( vec3( directionalShadowMatrix[ i ][ 0 ].z, directionalShadowMatrix[ i ][ 1 ].z, directionalShadowMatrix[ i ][ 2 ].z ) );
        }
        #pragma unroll_loop_end
      #endif`);
  shader.fragmentShader = '' + edit('eyes', shader.fragmentShader)
    .replace('void main() {', () => head + 'void main() {')
    .replace('#include <shadowmap_pars_fragment>', softShadow)
    .replace('#include <lights_physical_pars_fragment>', '/* eye lighting */')
    .replace('void main() {', () => (layers.length ? lighting.replace(/ *\/\/@(\w+)\n/g, (_, name) => text(name)) : lighting) + 'void main() {')
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      eyeSurface( normal, isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition ) );`);
}

// What `eyeSurface` works out for the shade of brow, lids and lashes, for a
// picture that is painted once: the mean of what is left of the sky and of a
// lamp, at a direction in the frame of the eye.
const turned = new Vector3();
export function lidShade({ eyeA, eyeTurn, eyeSpan, eyeLids, eyeRim, eyeYoung }, side, direction) {
  const { x, y, z } = turned.copy(direction).normalize().applyMatrix3(eyeTurn[side]), { x: left, y: width } = eyeSpan[side], { lerp } = MathUtils;
  const inward = x * eyeA.x - left, u = MathUtils.clamp(inward / width, 0, 1) * (COLUMNS - 1), i = Math.min(Math.floor(u), COLUMNS - 2), keys = side ? ['z', 'w'] : ['x', 'y'];
  const [upper, lower] = keys.map(key => lerp(eyeLids[i][key], eyeLids[i + 1][key], u - i)), elevation = Math.atan2(y, Math.max(1e-4, z));
  const gaps = [upper - elevation, elevation - lower].map(gap => Math.max(1e-5, gap * eyeA.x)), corner = Math.min(Math.max(0, inward), Math.max(0, width - inward));
  const open = [eyeRim.x, eyeRim.y].reduce((sum, rim, k) => sum + .5 * gaps[k] / Math.hypot(gaps[k], Math.max(0, rim - gaps[k] ** 2 / (2 * eyeA.x))), 0);
  const shade = [[gaps[0], .80, .64, .0042, .0026], [gaps[1], .28, .22, .0014, .0008], [corner, .50, .34, .0040, .0034]].reduce((left, [gap, most, least, far, near]) => left * (1 - lerp(most, least, eyeYoung) * Math.exp(-gap / lerp(far, near, eyeYoung))), 1);
  return shade * (1 + Math.max(.04, open) * lerp(.78, .88, eyeYoung)) / 2;
}

export function eyeMaterial(shape, tone, maps, { arcus = 0, yellow = 0, young = false } = {}) {
  const material = new MeshPhysicalMaterial({ name: 'Human_eyes', roughness: .06, ior: 1.336 });
  const { eyeA, eyeB } = eyeUniforms(shape);
  material.userData.eye = {
    eyeA: new Vector4(...eyeA), eyeB: new Vector4(...eyeB),
    eyeIris: maps.iris, eyeWhite: maps.white, eyeCaustic: maps.caustic,
    eyeTone: tone, eyePigment: pigmentTone(tone),
    eyeTurn: [new Matrix3(), new Matrix3()], eyeSpan: [new Vector2(-1, 2), new Vector2(-1, 2)],
    eyeLids: Array.from({ length: COLUMNS }, () => new Vector4(1, -1, 1, -1)),
    eyeAge: new Vector2(arcus, yellow), eyeYoung: Number(young),
    eyeRim: new Vector4(.0028, .0010, shape.irisAngle, .034),
  };
  material.userData.pupil = { value: .36 };
  material.userData.layers = [];
  // Plain colour for a renderer that ignores the patch.
  material.color = new Color(.6, .57, .54);
  material.onBeforeCompile = patch;
  material.customProgramCacheKey = () => ['human-eye', ...material.userData.layers.map(layer => layer.key)].join('+');
  return material;
}

export { IOR };
