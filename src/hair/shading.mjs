// How hair takes light. A strand is a translucent cylinder, not a surface: it
// reflects a clear highlight off its cuticle, a second, tinted one that has
// passed through it, and glows at the edges when lit from behind. A groom adds
// depth: less light reaches the strands below its surface.
import { motionShader } from '../shared/hair-motion.mjs';
import {
  CustomBlending, DoubleSide, LessDepth, MathUtils, Mesh, MeshDepthMaterial, MeshDistanceMaterial, MeshStandardMaterial, OneFactor, OneMinusSrcAlphaFactor, ShaderChunk, SkinnedMesh, Vector3, ZeroFactor,
} from 'three';
import { edgeOf, rootShader } from './edge.mjs';
import { atlas, FOILS, WARMTH } from './fibres.mjs';
import { edit } from '../shared/shader-edit.mjs';

const { abs, floor, max, min, exp, sqrt } = Math, hypot = (x, y, z) => sqrt(x * x + y * y + z * z);

// After Marschner et al. (2003) in the closed form of Karis, "Physically Based
// Hair Shading in Unreal" (SIGGRAPH 2016): R, TT and TRT lobes. The diffuse
// part stands in for light scattered between strands: it follows the rounded
// shape of the whole groom, wraps past the terminator and falls off along
// the strand.
// `fresnelR`: Cuticle scales tilt the first highlight to the root, the second to the tip. Ends that point every way never line up into a glaze
// against the light.
// `lit`: Strands on the far side of the groom see no light of their own.
export const strandLight = /* glsl */`
float hairLobe( const in float width, const in float theta ) {
  return exp( - .5 * theta * theta / ( width * width ) ) / ( 2.50663 * width );
}
void RE_Direct_Hair( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 L = directLight.direction, V = geometryViewDir, T = hairStrand;
  float sinL = clamp( dot( T, L ), - 1.0, 1.0 ), sinV = clamp( dot( T, V ), - 1.0, 1.0 ), VoL = dot( V, L );
  float cosD = cos( .5 * abs( asin( sinV ) - asin( sinL ) ) );
  vec3 Lp = L - sinL * T, Vp = V - sinV * T;
  float cosPhi = dot( Lp, Vp ) * inversesqrt( dot( Lp, Lp ) * dot( Vp, Vp ) + 1e-4 );
  float cosHalf = sqrt( saturate( .5 + .5 * cosPhi ) );
  vec3 tint = clamp( material.diffuseContribution * 1.4, vec3( .004 ), vec3( .96 ) );
  float rough = hairWidth * hairWidth, theta = sinL + sinV, tilt = .07 * ( hairTone - .7 );
  float fresnelR = .0465 + .9535 * ( 1.0 - .8 * smoothstep( .38, .5, hairWidth ) ) * pow( 1.0 - sqrt( saturate( .5 + .5 * VoL ) ), 5.0 );
  float R = hairLobe( rough * 1.4142 * max( cosHalf, .3 ), theta + .07 + tilt ) * .25 * cosHalf * fresnelR * 2.0;
  float fresnelT = .0465 + .9535 * pow( 1.0 - cosD * .5, 5.0 );
  vec3 TRT = hairLobe( rough * 2.0, theta - .14 + tilt ) * ( 1.0 - fresnelT ) * ( 1.0 - fresnelT ) * fresnelT
    * pow( tint, vec3( .8 / max( cosD, .2 ) ) ) * exp( 17.0 * cosPhi - 16.78 );
  vec3 TT = hairLobe( rough * .5 + .1, theta - .035 ) * .85 * pow( tint, vec3( .5 / max( cosD, .2 ) ) )
    * exp( - 3.65 * cosPhi - 3.98 );
  float facing = dot( geometryNormal, L );
  float lit = smoothstep( - .35, .25, facing );
  reflectedLight.directSpecular += directLight.color * hairOpen * ( ( vec3( R * .85 * hairReflection ) + TRT * 2.6 ) * lit + TT * hairOpen * hairOpen );
  float wrap = saturate( ( facing + .35 ) / 1.35 );
  float along = sqrt( max( 0.0, 1.0 - sinL * sinL ) );
  reflectedLight.directDiffuse += directLight.color * wrap * mix( 1.0, along, .5 ) * BRDF_Lambert( material.diffuseContribution );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Hair
`;

// Hair casts shadows on itself at a scale far below the texels of a shadow
// map. Its own depth shading covers that. Take only occluders that stand well
// clear of the strand from the map, such as the head or a hat. Light that grazes
// the hair passes through more of it, which would show as patches with hard edges.
const shadow = '' + edit('hair', ShaderChunk.shadowmap_vertex).replace(
  'vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * shadowWorldPosition;', match => match + `
      {
        vec3 along = vec3( directionalShadowMatrix[ i ][ 0 ].z, directionalShadowMatrix[ i ][ 1 ].z, directionalShadowMatrix[ i ][ 2 ].z );
        float steep = length( along ), graze = 1.0 - abs( dot( along, shadowWorldNormal ) ) / max( steep, 1e-6 );
        vDirectionalShadowCoord[ i ].z -= ( .04 + .2 * graze * graze ) * steep;
      }`);

// Light also filters through the hair that casts a shadow, the more the lighter
// it is.
const filtered = '' + edit('hair', ShaderChunk.lights_fragment_begin).replace(/\? getShadow\(/g, '? hairFilter + ( 1.0 - hairFilter ) * getShadow(');

// The share of its colour that hair keeps at the bottom of the groom. Light hair
// passes light on from strand to strand, so its inside is less dark.
export const lightness = ({ r, g, b }) => sqrt(.2126 * r + .7152 * g + .0722 * b);
const shadeOf = light => .3 + .4 * light;

// Cards that lie almost level run through one another. Each strand of a card has
// a depth of its own, in metres either way, so that they part along the strands
// and not along the rows of a card. From further off, strands of one to three
// pixels take the place of those of the texture. A shader that sets the depth
// draws every hidden card in full, three times the work for a head of hair, so
// that only the levels for stills do it.
const parting = `
  {
    #ifdef USE_REVERSED_DEPTH_BUFFER
      const float range = 1.0;
    #else
      const float range = .5;
    #endif
    float lanes = vMapUv.x * exp2( floor( - log2( 1.3 * max( fwidth( vMapUv.x ), 1e-5 ) ) ) );
    float apart = .0012 * ( texture2D( hairFlow, vMapUv ).a + fract( sin( floor( lanes ) * 12.9898 ) * 43758.5453 ) - 1.0 );
    float depth = - vViewPosition.z, near = min( depth + apart, -1e-4 );
    gl_FragDepth = gl_FragCoord.z + range * ( isPerspectiveMatrix( projectionMatrix ) ? projectionMatrix[ 3 ].z * ( 1.0 / depth - 1.0 / near ) : projectionMatrix[ 2 ].z * apart );
  }`;

// With this share of its cover the blended layer makes up for the samples: the
// edge is then as dense as with sixteen times as many pixels.
const EDGE = '.33';

// Leave out the hairs of a card that have not started yet.
function startHairs(shader) {
  shader.vertexShader = 'attribute vec3 rooted;\nvarying vec3 vRooted;\n' + edit('hair', shader.vertexShader).replace('#include <begin_vertex>', '#include <begin_vertex>\nvRooted = rooted;');
  shader.fragmentShader = 'varying vec3 vRooted;\n' + rootShader + edit('hair', shader.fragmentShader).replace('#include <alphatest_fragment>', `
      vec2 startTexel = fwidth( vMapUv ) * vec2( textureSize( map, 0 ) );
      float startLanes = vMapUv.x * exp2( floor( - log2( 1.3 * max( fwidth( vMapUv.x ), 1e-5 ) ) ) );
      if ( vRooted.x > 0.0 ) {
        float rank = ( sampledDiffuseColor.r / max( sampledDiffuseColor.g, .01 ) - ${WARMTH[0]} ) / ${(WARMTH[1] - WARMTH[0]).toFixed(2)};
        diffuseColor.a *= hairStarted( rank, startLanes, smoothstep( 1.0, 4.0, max( startTexel.x, .1 * startTexel.y ) ), vRooted );
      }
      #include <alphatest_fragment>`);
}

function compile(shader) {
  const { flow, width, under, motion, white, foil, kind, parted, reflection = 1, light = lightness(this.color) } = this.userData.hair, { hair } = this.userData;
  shader.uniforms.hairWidth = { value: width };
  shader.uniforms.hairReflection = { value: reflection };
  shader.uniforms.hairSheen = { value: under ? .25 : 1 };
  if (flow) shader.uniforms.hairFlow = { value: flow };
  shader.vertexShader = 'attribute vec4 strand;\nvarying vec3 vStrand;\nvarying float vOpen;\n' + edit('hair', shader.vertexShader)
    .replace('#include <skinnormal_vertex>', `#include <skinnormal_vertex>
      vec3 strandDirection = strand.xyz;
      #ifdef USE_SKINNING
        strandDirection = ( skinMatrix * vec4( strandDirection, 0.0 ) ).xyz;
      #endif
      vStrand = ( modelViewMatrix * vec4( strandDirection, 0.0 ) ).xyz;
      vOpen = strand.w;`)
    .replace('#include <shadowmap_vertex>', shadow);
  if (foil) {
    // The vertex colour holds the average here as well. Up close a foil shows as single
    // hairs and strands of a millimetre or two, from further off as that average. Each
    // takes the dye a little differently, and at the ends of a card they run into the
    // average, so that none stops short.
    shader.uniforms.hairFoil = { value: foil };
    // A number from 1 on is the line on the scalp that combed hair lies along, the same for all cards there. Other cards have a number of their own
    // below 1.
    // Hairs that wind have only themselves. The others lie in strands, whose order is not even, and the level makes up for that.
    shader.fragmentShader = `uniform vec3 hairFoil;
      float foilHash( float n, float card ) { return fract( sin( mod( n, ${FOILS}.0 ) * 12.9898 + card * 78.233 ) * 43758.5453 ); }
    ` + edit('hair', shader.fragmentShader).replace('#include <color_fragment>', `#include <color_fragment>
      {
        float rank = ( sampledDiffuseColor.r / max( sampledDiffuseColor.g, .01 ) - ${WARMTH[0]} ) / ${(WARMTH[1] - WARMTH[0]).toFixed(2)};
        bool combed = vAged.z >= 1.0;
        float at = combed ? vAged.z * ${FOILS}.0 : vMapUv.x * 28.0, card = combed ? 7.0 : floor( 997.0 * vAged.z + .5 );
        float cell = floor( at ), beside = smoothstep( .1, .9, at - cell ), hair = abs( 2.0 * fract( rank + ( combed ? 0.0 : vAged.z ) + .37 ) - 1.0 );
        ${/straight|wavy/.test(kind) ? `float order = mix( hair, mix( foilHash( cell, card ), foilHash( cell + 1.0, card ), beside ), combed ? .7 : .5 );
        float share = min( .97, 1.2 * vAged.w ), level = .5 + .1 * log( ( share + .003 ) / ( 1.003 - share ) );` : 'float order = hair, level = vAged.w * 1.5 - .12;'}
        float pale = mix( .6, 1.0, mix( fract( 7.0 * rank ), mix( foilHash( cell, card + 1.0 ), foilHash( cell + 1.0, card + 1.0 ), beside ), .6 ) );
        float ends = max( 1.0 - smoothstep( .0, .12, vMapUv.y ), smoothstep( .72, .98, vMapUv.y ) );
        float foil = mix( pale * smoothstep( order - .16, order + .16, level ), vAged.w, max( max( .2, ends ), smoothstep( .3, .9, fwidth( at ) ) ) );
        diffuseColor.rgb *= mix( vec3( 1.0 ), hairFoil, foil ) / mix( vec3( 1.0 ), hairFoil, vAged.w );
      }`);
  }
  if (white) {
    // The vertex colour holds the average of white hairs and hairs with
    // pigment. Up close each hair is one or the other: its warmth, the same
    // along its length, ranks it. Offset the white hairs in each tuft so
    // thinning never selects only the white fibres of the same atlas lane.
    shader.uniforms.hairWhite = { value: white };
    // `lanes`: From further off the hairs of the texture run together. Strands of one to three pixels take their place, or thin hair would be a grey
    // veil.
    // `left`: A strand that stays gets finer as its neighbours go.
    shader.fragmentShader = `uniform vec3 hairWhite;
      float hairHash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
    ` + edit('hair', shader.fragmentShader).replace('#include <color_fragment>', `#include <color_fragment>
      {
        float rank = ( sampledDiffuseColor.r / max( sampledDiffuseColor.g, .01 ) - ${WARMTH[0]} ) / ${(WARMTH[1] - WARMTH[0]).toFixed(2)};
        vec2 texel = fwidth( vMapUv ) * vec2( textureSize( map, 0 ) );
        float blend = smoothstep( 1.0, 4.0, max( texel.x, .1 * texel.y ) );
        float lanes = vMapUv.x * exp2( floor( - log2( 1.3 * max( fwidth( vMapUv.x ), 1e-5 ) ) ) );
        vec2 lane = vec2( floor( lanes ), ${foil ? 'vAged.z >= 1.0 ? 7.0 : ' : ''}floor( 997.0 * vAged.z + .5 ) );
        float turn = hairHash( lane ), pale = hairHash( lane + 31.0 );
        float order = abs( 2.0 * fract( rank + vAged.z ) - 1.0 );
        float white = mix( smoothstep( order - .12, order + .12, vAged.x * 1.24 - .12 ), mix( vAged.x, smoothstep( pale - .1, pale + .1, vAged.x * 1.2 - .1 ), .3 ), blend );
        diffuseColor.rgb *= mix( vec3( 1.0 ), hairWhite, white ) / mix( vec3( 1.0 ), hairWhite, vAged.x );
        float left = diffuseColor.a * ( 1.0 - vAged.y ), beside = 2.0 * abs( fract( lanes ) - .5 ), wide = mix( .65, 1.35, left );
        float strands = smoothstep( turn - .12, turn + .12, left * 1.24 - .12 ) * ( 1.0 - smoothstep( wide - .3, wide + .1, beside ) );
        diffuseColor.a = mix( diffuseColor.a * ( 1.0 - smoothstep( -.12, .12, rank - 1.12 + 1.24 * vAged.y ) ), mix( left, strands, smoothstep( .03, .15, vAged.y ) ), blend );
      }`);
  }
  if (white || foil) {
    const size = foil ? 'vec4' : 'vec3';
    shader.vertexShader = 'attribute ' + size + ' aged;\nvarying ' + size + ' vAged;\n' + edit('hair', shader.vertexShader).replace('#include <begin_vertex>', '#include <begin_vertex>\nvAged = aged;');
    shader.fragmentShader = 'varying ' + size + ' vAged;\n' + shader.fragmentShader;
  }
  if (flow) startHairs(shader);
  if (motion) {
    // The shade was measured on the hair as it was cut. A lock that slides by a
    // finger's width lays bare the one below, which would show as a dark patch.
    // So `hairGone` fades the shade to the tone of the hair on top as a lock
    // leaves its place, and turns its normal away from the head. On the way there a
    // normal that pointed inwards gets short, and the pixel takes the side that shows.
    // A tail or braid moves as one and keeps its shade.
    // Three.js keeps the program and its uniforms when the figure gets new hair
    // physics, so they ask for what moves the hair now.
    for (const name in motion) shader.uniforms[name] = { get value() { return hair.motion?.[name].value; } };
    shader.uniforms.hairShade = { value: shadeOf(light) };
    shader.vertexShader = 'uniform float hairShade;\n' + motionShader + edit('hair', shader.vertexShader)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        vec3 hairMiddle = transformed;
        #ifdef USE_SKINNING
          if ( hairCore != position ) {
            vec4 middle = bindMatrix * vec4( hairCore, 1.0 );
            hairMiddle = ( bindMatrixInverse * ( boneMatX * middle * skinWeight.x + boneMatY * middle * skinWeight.y + boneMatZ * middle * skinWeight.z + boneMatW * middle * skinWeight.w ) ).xyz;
          }
        #endif
        transformed = hairMoved( transformed, hairMiddle );
        #ifdef USE_SKINNING
          float hairGone = hairLoose * smoothstep( .006, .03, distance( hairSkull * modelMatrix * vec4( transformed, 1.0 ), bindMatrix * vec4( position, 1.0 ) ) );
          vec4 hairOut = modelMatrix * vec4( transformed, 1.0 ) - vec4( hairHead, 1.0 );
          vNormal = mix( vNormal, normalize( ( viewMatrix * vec4( hairOut.x, 0.0, hairOut.z, 0.0 ) ).xyz ), hairGone * ( 1.0 - vOpen ) );
          float hairBare = mix( vOpen, max( vOpen, .5 ), hairGone );
          vColor.rgb *= mix( hairShade, 1.0, hairBare ) / mix( hairShade, 1.0, vOpen );
          vOpen = hairBare;
        #endif`);
    if (under) shader.vertexShader = '' + edit('hair', shader.vertexShader).replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_SKINNING
          vec4 hairDeep = projectionMatrix * vec4( mvPosition.xyz + ( isPerspectiveMatrix( projectionMatrix ) ? normalize( mvPosition.xyz ) : vec3( 0.0, 0.0, - 1.0 ) ) * hairSink(), 1.0 );
          gl_Position.z = hairDeep.z / hairDeep.w * gl_Position.w;
        #endif`);
  }
  // At the edge only the core of a strand is solid. The rest is blended.
  // `hairOpen`: A card dips into its lock and out of it at its ends. Their slant must not catch a light that the lock does not.
  // `hairView`: Hair that shows its inside, such as a tip that hangs lower than the lock over it, lies in the same light as that lock. That comes
  // from the side, not from the floor.
  // `hairOpen`: Hairs that start at the edge lie on the skin, not on other hair.
  // `hairFill`: Ambient and hemisphere light alone. From release 188 on, three.js adds that of the environment later.
  shader.fragmentShader = '' + edit('hair', shader.fragmentShader)
    .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
      varying vec3 vStrand;
      varying float vOpen;
      uniform float hairWidth, hairSheen, hairReflection;
      ${flow ? 'uniform sampler2D hairFlow;\n      uniform mat4 projectionMatrix;' : ''}
      vec3 hairStrand;
      float hairOpen, hairTone;
      ${strandLight}`)
    // Smooth coverage goes to the samples of the pixel. Without multisampling
    // the plain cut-out applies. At the edge only the core of a strand is solid.
    .replace('#include <alphatest_fragment>', `
      #ifdef USE_ALPHATEST
        #ifdef HAIR_EDGE
          diffuseColor.a *= mix( ${EDGE}, 1.0, ${flow ? 'vRooted.z' : '0.0'} );
          if ( diffuseColor.a < .02 ) discard;
        #elif defined( ALPHA_TO_COVERAGE )
          ${flow ? 'diffuseColor.a = mix( diffuseColor.a, smoothstep( .55, .95, diffuseColor.a ), vRooted.z );' : ''}
          diffuseColor.a = saturate( diffuseColor.a * 1.45 - .02 );
          if ( diffuseColor.a < .03 ) discard;
        #else
          if ( diffuseColor.a < alphaTest ) discard;
        #endif
      #endif${flow && parted ? parting : ''}`)
    // The normals describe the shape of the groom, so that both faces of a
    // strand card shade alike. Hair that shows its inside, such as a tip that hangs
    // lower than the lock over it, lies in the same light as that lock. That comes
    // from the side, not from the floor. Hairs that start at the edge lie on the
    // skin, not on other hair. A card dips into its lock and out of it at its ends.
    // Their slant must not catch a light that the lock does not.
    .replace('#include <normal_fragment_begin>', `
      vec3 hairView = normalize( vViewPosition ), hairUp = viewMatrix[ 1 ].xyz;
      vec3 normal = normalize( vNormal + max( 0.0, 1.0 - length( vNormal ) ) * hairView );
      float hairInside = - min( 0.0, dot( normal, hairView ) );
      normal += 1.7 * hairInside * hairView;
      normal = normalize( normal - smoothstep( .0, .3, hairInside ) * min( 0.0, dot( normal, hairUp ) ) * hairUp );
      vec3 nonPerturbedNormal = normal;
      hairOpen = vOpen${flow ? ' * ( 1.0 - .7 * vRooted.x )' : ''};
      hairTone = .7;
      hairStrand = normalize( vStrand );
      ${flow ? `
      vec4 course = texture2D( hairFlow, vMapUv );
      vec3 bent = course.xyz * 2.0 - 1.0, side = normalize( cross( normal, hairStrand ) + 1e-5 );
      hairStrand = normalize( hairStrand * bent.y + side * bent.x + cross( hairStrand, side ) * bent.z );
      hairTone = sampledDiffuseColor.g;
      hairOpen *= ( .55 + .6 * course.a ) * ( .3 + .7 * smoothstep( .0, .14, vMapUv.y ) ) * ( 1.0 - .55 * smoothstep( .84, .98, vMapUv.y ) );` : ''}`)
    .replace('#include <lights_fragment_begin>', `float hairFilter = .5 * sqrt( luminance( diffuse ) );
      ${filtered}
      #ifdef RE_IndirectDiffuse
        vec3 hairFill = irradiance;
      #endif`)
    // The cuticle also reflects light from all around. Without it dark hair,
    // which returns next to nothing by scattering, would turn into a hole.
    .replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      reflectedLight.indirectSpecular *= .5 * hairOpen;
      #ifdef RE_IndirectDiffuse
        reflectedLight.indirectSpecular += hairFill * RECIPROCAL_PI * hairSheen * hairOpen * ( .05 + .45 * hairTone * sqrt( material.diffuseContribution ) * ( .25 - .2 * material.diffuseContribution ) );
      #endif`);
}

function shaded(material, hair) {
  material.userData.hair = hair;
  // A plain surface with this much shine returns as much light as the strands,
  // for whoever draws them as one.
  material.userData.shine = .3;
  material.onBeforeCompile = compile;
  material.customProgramCacheKey = () => 'hair' + (hair.flow ? 1 : 0) + (hair.motion ? hair.under ? 'mu' : 'm' : '') + (hair.white ? 'w' : '') + (hair.foil ? 'f' + hair.kind : '') + (hair.parted ? 'p' : '');
  return material;
}

// The strands of a style: `kind` is one of the structures in fibres.mjs and
// `width` the spread of its highlights, from sleek to matt.
export function* strandMaterial(id, color, studio, own, { kind = 'straight', width = kind === 'straight' ? .38 : .5, reflection = 1 } = {}) {
  const { map, flow } = yield* atlas(kind, studio ? 2048 : 1024);
  own(flow);
  return own(shaded(new MeshStandardMaterial({
    name: 'Hair_' + id + '_cards', color, vertexColors: true, roughness: .8, map: own(map), side: DoubleSide, alphaTest: .35, alphaToCoverage: true,
    // Coverage picks the samples a strand fills. Those are opaque: keep the
    // alpha of the canvas, or the page shines through every edge.
    blending: CustomBlending, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
  }), { flow, width, reflection, kind, parted: studio }));
}

// The shadow of the cards of `mesh`, without the hairs that have not started and the
// single ones at the edge, which hide next to no light. On a fair skin they would show
// as a dark comb in front of the hairline.
function castStarted(shader) {
  startHairs(shader);
  shader.fragmentShader = '' + edit('hair', shader.fragmentShader).replace('#include <alphatest_fragment>', 'if ( vRooted.z > .2 ) discard;\n#include <alphatest_fragment>');
}
export function shadeStarted(mesh, { userData }, own) {
  userData.casts ??= [new MeshDepthMaterial(), new MeshDistanceMaterial()].map(material => own(Object.assign(material, { onBeforeCompile: castStarted, customProgramCacheKey: () => 'hair started' })));
  [mesh.customDepthMaterial, mesh.customDistanceMaterial] = userData.casts;
}

// A pixel has a few samples only, which show the thin hairs at an edge as a
// screen of dots. So the strands are drawn once more, blended into the samples
// that they left open. They leave no depth behind, and those of a head are of one
// tone, so their order does not matter. `mesh` keeps the layer as a child. It
// covers the strands at the hairline, or with `all` those of the whole outline.
export function soften(mesh, fibres, own, all) {
  const { userData } = fibres;
  if (!userData.edge) {
    const { name, color, map, roughness, side, vertexColors } = fibres;
    userData.edge = own(shaded(new MeshStandardMaterial({
      name: name + '_edge', map, roughness, side, vertexColors, transparent: true, depthWrite: false, forceSinglePass: true, alphaTest: .02,
      depthFunc: LessDepth, polygonOffset: true, polygonOffsetUnits: 1,
    }), Object.create(userData.hair, { parted: { value: false } })));
    userData.edge.color = color;
    userData.edge.defines.HAIR_EDGE = '';
  }
  const pick = all ? geometry => geometry : edgeOf(own), first = pick(mesh.geometry);
  if (!first.index.count) return;
  const layer = mesh.isSkinnedMesh ? new SkinnedMesh(first, userData.edge) : new Mesh(first, userData.edge);
  layer.name = mesh.name + '_edge';
  layer.receiveShadow = true;
  layer.frustumCulled = false;
  layer.raycast = () => {};
  layer.userData = { again: true, contact: false };
  // For a page that has every mesh cast a shadow.
  if (userData.casts) [layer.customDepthMaterial, layer.customDistanceMaterial] = userData.casts;
  // It follows whatever is done to the strands.
  Object.defineProperty(layer, 'geometry', { get: () => pick(mesh.geometry), set() {} });
  if (mesh.isSkinnedMesh) for (const name of ['skeleton', 'bindMatrix', 'bindMatrixInverse', 'bindMode']) Object.defineProperty(layer, name, { get: () => mesh[name], set() {} });
  let version;
  layer.onBeforeRender = () => {
    if (version !== fibres.version) userData.edge.needsUpdate = true;
    ({ version } = fibres);
  };
  mesh.add(layer);
}

// The body of the hair `under` the strands, which stays dull, and the whole of
// a solid level.
export const bodyMaterial = (id, color, own, roughness, under) => own(shaded(
  new MeshStandardMaterial({ name: 'Hair_' + id, color, vertexColors: true, roughness }), { width: .3 + .35 * roughness, under }));

// The direction of the hair at each vertex: along V on a card, from row to
// row on a section. The pattern of a `cord` turns back along its length, but
// its strands run on.
function courses(positions, triangles, uv, grain, cord) {
  const course = new Float32Array(positions.length);
  if (uv) for (let k = 0; k < triangles.length; k += 3) {
    const a = triangles[k], b = triangles[k + 1], c = triangles[k + 2];
    const u1 = uv[2 * b] - uv[2 * a], v1 = uv[2 * b + 1] - uv[2 * a + 1], u2 = uv[2 * c] - uv[2 * a], v2 = uv[2 * c + 1] - uv[2 * a + 1];
    let sign = Math.sign(u1 * v2 - u2 * v1);
    const dx = u1 * (positions[3 * c] - positions[3 * a]) - u2 * (positions[3 * b] - positions[3 * a]);
    const dy = u1 * (positions[3 * c + 1] - positions[3 * a + 1]) - u2 * (positions[3 * b + 1] - positions[3 * a + 1]);
    const dz = u1 * (positions[3 * c + 2] - positions[3 * a + 2]) - u2 * (positions[3 * b + 2] - positions[3 * a + 2]);
    if (cord && sign * (dx * course[3 * a] + dy * course[3 * a + 1] + dz * course[3 * a + 2]) < 0) sign = -sign;
    for (let k = 0; k < 3; k++) {
      const i = 3 * (k ? k > 1 ? c : b : a);
      course[i] += sign * dx;
      course[i + 1] += sign * dy;
      course[i + 2] += sign * dz;
    }
  } else for (let i = 0; i < positions.length / 3; i++) {
    const from = grain?.[2 * i] ?? i, to = grain?.[2 * i + 1] ?? i;
    for (let j = 0; j < 3; j++) course[3 * i + j] = positions[3 * to + j] - positions[3 * from + j];
  }
  return course;
}

// The cap on the head shows one side only. Deep under the strands the groom falls
// off towards the head as well: there the normals keep to the side that shows.
function outward(p, triangles, normals) {
  for (let pass = 0; pass < 6; pass++) for (let k = 0; k < triangles.length; k += 3) {
    const [a, b, c] = [3 * triangles[k], 3 * triangles[k + 1], 3 * triangles[k + 2]];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, size = hypot(x, y, z);
    if (!size) continue;
    const short = .45 - ((normals[a] + normals[b] + normals[c]) * x + (normals[a + 1] + normals[b + 1] + normals[c + 1]) * y + (normals[a + 2] + normals[b + 2] + normals[c + 2]) * z) / size;
    if (short > 0) for (const i of [a, b, c]) {
      const nx = normals[i] + .4 * short * x / size, ny = normals[i + 1] + .4 * short * y / size, nz = normals[i + 2] + .4 * short * z / size, long = hypot(nx, ny, nz) || 1;
      normals[i] = nx / long;
      normals[i + 1] = ny / long;
      normals[i + 2] = nz / long;
    }
  }
}

// Where the hair is and how much of it lies over each point, from all parts
// of one level of a style: { positions, triangles, uv, colors, grain, round }.
// `round` is how far a vertex shades by its own face rather than by the shape
// of the whole groom.
// Works in millimetres. Writes `normals`, `strand` and depth-shaded colours
// into each part. `light` is how light the hair is, from black at 0 to white at 1.
// `tint` is its colour. Light that went through more fair hair is warmer, not only
// weaker, so its depths turn brown instead of grey. Where a part is `dyed` the
// colour of the dye does the same.
const margin = 8, directions = [[0, 1, 0], [.8, .6, 0], [-.8, .6, 0], [0, .6, .8], [0, .6, -.8], [.9, -.2, .4], [-.9, -.2, .4], [.9, -.2, -.4], [-.9, -.2, -.4]];
// The cells that light from each direction crosses on its way in, and how much
// of the way each stands for. They stay within the margin of the grid.
const crossed = directions.flatMap(d => [1.3, 2.4, 3.8, 5.6].map(step => [d.map(x => Math.round(step * x)), step < 2 ? 1 : 1.5]));
export function* shade(parts, { centre, radii }, light = 0, tint) {
  const warmth = (colour, light) => colour.map(c => 1 + 1.5 * light * (1 - c / (max(...colour) || 1)));
  const usual = { light, deep: shadeOf(light), backing: 1 - .8 * light, rooted: 1 - .5 * light, warm: warmth(tint?.toArray() ?? [1, 1, 1], light) };
  const toned = ({ dyed, covered }, i) => {
    const own = dyed && covered[i] > .01 && tint?.toArray().map((c, k) => MathUtils.lerp(c, dyed[3 * i + k], covered[i]));
    if (!own) return usual;
    const light = lightness({ r: own[0], g: own[1], b: own[2] });
    return { light, deep: shadeOf(light), backing: 1 - .8 * light, rooted: 1 - .5 * light, warm: warmth(own, light) };
  };
  // Solid locks are too coarse to need the finer grid.
  const cell = parts.some(part => part.uv) ? 7 : 10;
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of parts) for (let i = 0; i < positions.length; i++) {
    low[i % 3] = min(low[i % 3], positions[i]);
    high[i % 3] = max(high[i % 3], positions[i]);
  }
  // Cells meet in the middle of the head, so that hair combed to the other side
  // or onto a slightly different head is shaded alike.
  centre.toArray().forEach((middle, k) => { low[k] = middle - Math.ceil((middle - low[k]) / cell) * cell; });
  const size = low.map((value, k) => Math.ceil((high[k] - value) / cell) + 2 * margin + 1), [nx, ny] = size, layer = nx * ny;
  const origin = low.map(value => value - margin * cell);
  const counts = new Float32Array(size[0] * size[1] * size[2]);
  // Spread the area of each triangle over the cells it covers. Cards are
  // partly open, the solid body is not.
  const facings = [];
  for (const { positions: p, triangles, uv } of parts) {
    const own = new Float32Array(p.length), fine = (.8 * cell) ** 2;
    for (let k = 0; k < triangles.length; k += 3) {
      if (!(k % 49152)) yield;
      const a = 3 * triangles[k], b = 3 * triangles[k + 1], c = 3 * triangles[k + 2];
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
      const mx = uy * wz - uz * wy, my = uz * wx - ux * wz, mz = ux * wy - uy * wx, area = .5 * hypot(mx, my, mz);
      if (!area) continue;
      own[a] += mx; own[a + 1] += my; own[a + 2] += mz;
      own[b] += mx; own[b + 1] += my; own[b + 2] += mz;
      own[c] += mx; own[c + 1] += my; own[c + 2] += mz;
      const long = max(ux * ux + uy * uy + uz * uz, wx * wx + wy * wy + wz * wz) / fine;
      const n = long <= 1 ? 1 : min(6, Math.ceil(sqrt(long))), count = n * (n + 1) / 2;
      const cover = uv ? [.85, .6, .25, .07][min(3, floor(4 * (uv[2 * triangles[k]] + uv[2 * triangles[k + 1]] + uv[2 * triangles[k + 2]]) / 3))] : 1.6;
      const amount = cover * area / count / (cell * cell);
      for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
        const s = (i + 1 / 3) / n, t = (j + 1 / 3) / n;
        const x = floor((p[a] + s * ux + t * wx - origin[0]) / cell), y = floor((p[a + 1] + s * uy + t * wy - origin[1]) / cell), z = floor((p[a + 2] + s * uz + t * wz - origin[2]) / cell);
        counts[x + nx * y + layer * z] += amount;
      }
    }
    facings.push(own);
  }
  yield;
  // The skull behind the hair takes as much light away as the hair does. No way
  // out of the groom leads through the head.
  const head = new Uint8Array(counts.length);
  for (let z = 0, o = 0; z < size[2]; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, o++) {
    const u = (origin[0] + (x + .5) * cell - centre.x) / radii.x, v = (origin[1] + (y + .5) * cell - centre.y) / radii.y, w = (origin[2] + (z + .5) * cell - centre.z) / radii.z;
    const reach = v > -.75 ? u * u + v * v + w * w : 2;
    if (reach < .86) counts[o] += 1.6;
    if (reach < 1) head[o] = 1;
  }
  // Two passes of a small tent make the density smooth enough to follow.
  const blur = (source, spare) => {
    let a = source, b = spare;
    for (const step of [1, nx, layer]) {
      for (let i = step; i < a.length - step; i++) b[i] = .25 * (a[i - step] + a[i + step]) + .5 * a[i];
      [a, b] = [b, a];
    }
    return [a, b];
  };
  const [field, spare] = blur(counts, new Float32Array(counts.length));
  for (let i = 0; i < spare.length; i++) spare[i] = head[i] ? 1.2 : min(field[i], 1.2);
  const [solid] = blur(spare, new Float32Array(counts.length));
  yield;
  // What each cell sees: the light that reaches it from each direction through
  // the hair, and the way out of the groom.
  const ways = directions.length, steps = crossed.length / ways, wide = ways + 3, views = new Float32Array(wide * counts.length), seen = new Uint8Array(counts.length);
  const offsets = Int32Array.from(crossed, ([[x, y, z]]) => x + nx * y + layer * z), spans = Float32Array.from(crossed, ([, span]) => -.55 * span);
  function look(o) {
    seen[o] = 1;
    for (let m = 0, k = 0; m < ways; m++) {
      let depth = 0;
      for (const end = k + steps; k < end; k++) depth += spans[k] * field[o + offsets[k]];
      views[wide * o + m] = exp(depth);
    }
    views[wide * o + ways] = solid[o - 1] - solid[o + 1];
    views[wide * o + ways + 1] = solid[o - nx] - solid[o + nx];
    views[wide * o + ways + 2] = solid[o - layer] - solid[o + layer];
  }
  const around = [0, 1, nx, nx + 1, layer, layer + 1, layer + nx, layer + nx + 1], aims = new Float32Array(3 * ways), slants = new Float32Array(ways), view = new Float32Array(wide);
  directions.forEach((d, m) => { aims.set(d, 3 * m); slants[m] = 1 + .5 * d[1]; });
  const cards = parts.some(part => part.uv);
  const n = new Vector3(), g = new Vector3(), t = new Vector3(), sky = new Vector3();
  // Turns the normal at a point `out` of the groom, by its own share, and
  // returns how much light reaches it.
  function shadeAt(px, py, pz, own, normals, a, share, clipped) {
    const x = (px - origin[0]) / cell - .5, y = (py - origin[1]) / cell - .5, z = (pz - origin[2]) / cell - .5;
    const i = floor(x), j = floor(y), k = floor(z), u = x - i, v = y - j, w = z - k, o = i + nx * j + layer * k;
    view.fill(0);
    for (let c = 0; c < 8; c++) {
      const next = o + around[c], part = (c & 1 ? u : 1 - u) * (c & 2 ? v : 1 - v) * (c & 4 ? w : 1 - w);
      if (!seen[next]) look(next);
      for (let m = 0, q = wide * next; m < wide; m++) view[m] += part * views[q + m];
    }
    // The groom ends where its density falls off, whatever its shape.
    g.set(view[ways], view[ways + 1], view[ways + 2]);
    const steep = g.length(), out = t.set(px - centre.x, .5 * max(0, py - centre.y), pz - centre.z).normalize();
    g.addScaledVector(out, .06 + .2 * max(0, .1 - steep)).normalize();
    sky.copy(g);
    // Thin hair on the scalp in front of a mass of it faces away from the head,
    // not away from the mass. What it sees stays the same.
    const level = (py - centre.y) / radii.y, short = .6 - g.dot(out);
    if (short > 0 && level > -.35) g.addScaledVector(out, 1.3 * short * min(1, (level + .35) / .3)).normalize();
    // Stubble is thinner than a cell. At its rim the density gradient points
    // down the forehead. The scalp carries both the sheen and the sky view.
    if (clipped) {
      out.set(px - centre.x, py - centre.y, pz - centre.z).divide(radii).divide(radii).normalize();
      g.lerp(out, .88).normalize();
      sky.copy(g);
    }
    n.set(own[a], own[a + 1], own[a + 2]);
    if (n.lengthSq() < 1e-12) n.copy(g);
    n.normalize();
    if (n.dot(g) < 0) n.negate();
    n.multiplyScalar(share).add(g).normalize();
    normals[a] = n.x;
    normals[a + 1] = n.y;
    normals[a + 2] = n.z;
    // How much sky reaches the vertex through the hair around it.
    let open = 0, total = 0;
    for (let m = 0; m < ways; m++) {
      const weight = max(.08, aims[3 * m] * sky.x + aims[3 * m + 1] * sky.y + aims[3 * m + 2] * sky.z) * slants[m];
      open += weight * view[m];
      total += weight;
    }
    return open / total;
  }
  for (const [k, part] of parts.entries()) {
    yield;
    const { positions: p, triangles, uv, colors, grain, round, fine, clipped } = part, count = p.length / 3, own = facings[k];
    const normals = part.normals = new Float32Array(p.length), strand = part.strand = new Float32Array(4 * count), reached = part.light = new Float32Array(count);
    const course = courses(p, triangles, uv, grain, round > 1), share = round ?? (uv ? .45 : .7);
    for (let i = 0; i < count; i++) {
      if (!(i % 8192)) yield;
      const a = 3 * i, seen = shadeAt(p[a], p[a + 1], p[a + 2], own, normals, a, clipped ? .12 : share, clipped);
      let x = course[a], y = course[a + 1], z = course[a + 2], long = hypot(x, y, z);
      if (long < 1e-6) {
        // Without a course of its own the hair lies downwards.
        const down = normals[a + 1];
        x = normals[a] * down;
        y = down * down - 1;
        z = normals[a + 2] * down;
        long = hypot(x, y, z) || 1;
      }
      if (uv && round === undefined) {
        // A card that slants up through its neighbours lies in the same sheen as they
        // do. Hair that stands off the head keeps its course.
        const up = (normals[a] * x + normals[a + 1] * y + normals[a + 2] * z) / long, flat = .8 * long * up * (1 - MathUtils.smoothstep(abs(up), .35, .7));
        x -= flat * normals[a];
        y -= flat * normals[a + 1];
        z -= flat * normals[a + 2];
        long = hypot(x, y, z);
      }
      strand[4 * i] = x /= long;
      strand[4 * i + 1] = y /= long;
      strand[4 * i + 2] = z /= long;
      // The groom ends below its tips, but hair takes light from its sides.
      const over = .9 * max(0, normals[a] * x + normals[a + 1] * y + normals[a + 2] * z) * min(1, max(0, -2 * normals[a + 1]));
      if (over) {
        const nx = normals[a] - over * x, ny = normals[a + 1] - over * y, nz = normals[a + 2] - over * z, size = hypot(nx, ny, nz) || 1;
        normals[a] = nx / size;
        normals[a + 1] = ny / size;
        normals[a + 2] = nz / size;
      }
      // A strand at the surface still has half of the groom behind it.
      // Fine hair in front of the hairline lies in the open.
      // Light goes through fair hair: what shows between its strands is not black.
      const { light, deep, backing, rooted, warm } = toned(part, i);
      const open = strand[4 * i + 3] = max(fine && i >= fine.start && i < fine.end ? .62 + .23 * uv[2 * i + 1] : cards ? (uv ? .4 : .5) * light : 0, reached[i] = min(1, 1.25 * seen));
      const value = deep + (1 - deep) * open;
      // So are its roots.
      for (let j = a; j < a + 3; j++) {
        const share = value * (light ? colors[j] ** (uv ? colors[j] < 1 ? rooted : 1 : backing) : colors[j]);
        colors[j] = share < 1 ? share ** warm[j - a] : share;
      }
    }
    if (!uv && !(part.bind?.[0] >= 0)) outward(p, triangles, normals);
  }
}
