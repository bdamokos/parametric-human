// Thousands of single hairs in one draw without a texture. The curve of a hair
// comes from a few numbers per instance, and it turns its flat side to the camera.
import { DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Float32BufferAttribute, MeshStandardMaterial, SkinnedMesh, Vector2, Vector3 } from 'three';
import { strandLight } from '../hair/shading.mjs';
import { WHITE } from '../optics/fibres.mjs';
import { edit } from '../shared/shader-edit.mjs';

const { max, min, round, sqrt } = Math;
// The longest and the widest hair that the packed numbers hold, in metres.
const LONGEST = .08, WIDEST = .00016;

/** A flat strip of `steps` pieces that the instances share, and under it a coarser one, with `z` at 1, for the shadow. */
function strip(steps) {
  const position = [], index = [];
  for (const [z, pieces] of [[1, Math.ceil(steps / 3)], [0, steps]]) {
    const first = position.length / 3;
    for (let k = 0; k <= pieces; k++) for (const side of [-1, 1]) position.push(side, k / pieces, z);
    for (let k = first; k < first + 2 * pieces; k += 2) index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  const geometry = new InstancedBufferGeometry();
  geometry.userData.shadow = 6 * Math.ceil(steps / 3);
  geometry.setIndex(index);
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  // Only its presence counts: without one three.js shades by facets.
  geometry.setAttribute('normal', new Float32BufferAttribute(position.map((_, i) => i % 3 >> 1), 3));
  return geometry;
}

const unit = value => round(255 * max(0, min(1, value))), signed = value => round(127 * max(-1, min(1, value)));
export function pack(hairs, steps) {
  const { count } = hairs, geometry = strip(steps);
  const rise = new Int8Array(4 * count), way = new Int8Array(4 * count), look = new Uint8Array(4 * count), form = new Uint8Array(4 * count), joints = new Uint8Array(4 * count), weights = new Uint8Array(4 * count);
  for (let i = 0; i < count; i++) {
    const j = 3 * i, k = 4 * i;
    for (let c = 0; c < 3; c++) {
      rise[k + c] = signed(hairs.normal[j + c]);
      way[k + c] = signed(hairs.flow[j + c]);
    }
    rise[k + 3] = signed(hairs.lift[i]);
    way[k + 3] = signed(hairs.bend[i]);
    look.set([unit(sqrt(hairs.length[i] / LONGEST)), unit(hairs.width[i] / WIDEST), unit(hairs.tone[i] / 2), unit(hairs.white[i])], k);
    form.set([unit(hairs.curl[i]), unit(hairs.phase[i]), unit(hairs.taper[i]), unit(hairs.key[i] / 4)], k);
    let left = 255;
    for (let c = 3; c > 0; c--) left -= weights[k + c] = unit(hairs.weights[k + c]);
    weights[k] = left;
    for (let c = 0; c < 4; c++) joints[k + c] = hairs.joints[k + c];
  }
  const add = (name, array, size, normalized) => geometry.setAttribute(name, new InstancedBufferAttribute(array, size, normalized));
  add('hairRoot', hairs.root.slice(), 3, false);
  add('hairRise', rise, 4, true);
  add('hairWay', way, 4, true);
  add('hairLook', look, 4, true);
  add('hairForm', form, 4, true);
  add('skinIndex', joints, 4, false);
  add('skinWeight', weights, 4, true);
  geometry.instanceCount = count;
  return geometry;
}

const curve = /* glsl */`
  attribute vec3 hairRoot;
  attribute vec4 hairRise, hairWay, hairLook, hairForm;
  uniform float hairView, hairKept, hairRaise;
  varying vec3 vStrand;
  varying vec3 vHair;
  varying float vAcross;
  vec3 hairAt( const in float s, const in float size ) {
    float lift = mix( hairRise.w, 1.0, hairRaise ), curl = hairForm.x, tight = max( 0.0, 2.0 * curl - 1.0 ), turns = curl * ( .72 + .28 * tight ) * min( 2.6, 130.0 * size );
    float wide = size * curl * ( .2 + .12 * tight ) / ( 1.0 + turns ), start = 6.28318 * hairForm.y, turn = start + 6.28318 * turns * s, grown = min( 1.0, 4.0 * s );
    vec3 n = normalize( hairRise.xyz ), f = normalize( hairWay.xyz );
    return hairRoot
      + f * ( size * s * ( 1.0 - .3 * lift ) * ( 1.0 - .3 * curl - .3 * tight ) + wide * ( sin( turn ) - sin( start ) ) * ( .5 + .5 * tight ) * grown )
      + n * ( size * lift * s * ( 1.0 - .55 * s ) + wide * ( 1.0 - cos( turn - start ) ) * .5 * grown - .0002 * ( 1.0 - grown ) )
      + cross( n, f ) * ( size * hairWay.w * s * s + ( hairWay.w < 0.0 ? - wide : wide ) * ( cos( turn ) - cos( start ) ) * grown );
  }
`;

function compile(shader) {
  Object.assign(shader.uniforms, this.userData.hair);
  // `hairHigh`: The shadow lies on the skin, further down the higher the hair stands.
  // `hairKey`: Hairs that stand for others that are left out are wider, and those of the finer kind go first.
  // `hairAway`: At the outline many hairs fall on one pixel, and from further off they would draw a blurred rim. One in eight stays, and stands out.
  // `hairCover`: A hair that lies down darkens the skin beside it by its shadow, so that it shows more than its width.
  // `hairSoft`: Soft, fainter the wider it gets, and darkest where the hair leaves the skin. Fine and cut hair hardly has one.
  shader.vertexShader = curve + edit('body hair', shader.vertexShader)
    .replace('#include <beginnormal_vertex>', `
      vec3 objectNormal = normalize( hairRise.xyz );
      float hairLong = hairLook.x * hairLook.x * ${LONGEST};`)
    .replace('#include <begin_vertex>', `
      vec3 transformed = hairAt( position.y, hairLong ), hairAhead = hairAt( position.y + .04, hairLong ) - transformed;
      float hairHigh = position.z * max( 0.0, dot( transformed - hairRoot, objectNormal ) );
      if ( position.z > .5 ) {
        vec3 hairFall = vec3( 0.0, - 1.0, 0.0 );
        hairFall -= objectNormal * dot( hairFall, objectNormal );
        transformed += hairFall * min( .006, .8 * hairHigh ) - objectNormal * ( dot( transformed - hairRoot, objectNormal ) - .0003 );
      }`)
    .replace('#include <skinning_vertex>', `#include <skinning_vertex>
      #ifdef USE_SKINNING
        hairAhead = ( skinMatrix * vec4( hairAhead, 0.0 ) ).xyz;
      #endif`)
    .replace('#include <project_vertex>', `#include <project_vertex>
      vStrand = ( modelViewMatrix * vec4( hairAhead, 0.0 ) ).xyz;
      vec3 hairEye = isPerspectiveMatrix( projectionMatrix ) ? normalize( mvPosition.xyz ) : vec3( 0.0, 0.0, - 1.0 );
      vec3 hairSide = cross( vStrand, hairEye );
      hairSide /= max( length( hairSide ), 1e-7 );
      float hairScale = length( modelViewMatrix[ 0 ].xyz );
      float hairPixel = ( isPerspectiveMatrix( projectionMatrix ) ? - mvPosition.z : 1.0 ) / ( projectionMatrix[ 1 ][ 1 ] * hairView );
      float hairKey = hairForm.w * 4.0, hairShare = hairKey < 1.0 ? min( 1.0, hairKept ) : clamp( ( hairKept - 1.0 ) / 3.0, .01, 1.0 );
      float hairHalf = .5 * hairLook.y * ${WIDEST} * hairScale * ( 1.0 - .88 * hairForm.z * pow( position.y, 4.0 ) );
      float hairWide = max( hairHalf, 1.15 * hairPixel );
      float hairAway = dot( normalize( transformedNormal ), hairEye ), hairRim = smoothstep( .35, .85, 1.0 - abs( hairAway ) ) * smoothstep( .0001, .0005, hairPixel );
      float hairEdge = ( 1.0 + hairRim * ( hairKey < 1.0 ? mix( .7, - .97, smoothstep( .12, .16, hairForm.y ) ) : - .9 ) ) * ( 1.0 - .9 * smoothstep( .0, .25, hairAway ) );
      float hairCover = 1.0 - pow( 1.0 - min( 1.0, hairHalf / hairWide ), 1.1 + .3 * hairForm.z );
      vHair = vec3( min( 1.0, hairEdge * hairCover * min( 4.0, 1.0 / hairShare ) ), hairLook.z * 2.0 * ( .94 + .12 * position.y ), hairLook.w );
      if ( position.z > .5 ) {
        float hairSoft = 1.6 * hairHalf + ( .00006 + .3 * hairHigh ) * hairScale, hairRoots = max( 0.0, 1.0 - 5.0 * position.y );
        hairWide = max( hairSoft, 1.3 * hairPixel );
        vHair = vec3( min( 1.0, .8 * hairHalf / hairSoft + .12 * hairRoots ) * hairSoft / hairWide * smoothstep( .15, .55, - hairAway ) * smoothstep( .0008, .0004, hairPixel ) * ( 1.0 - .8 * hairLook.w ) * smoothstep( .15, .4, hairLook.y ) * mix( .25, 1.0, hairForm.z ), - 1.0, 0.0 );
      }
      vAcross = position.x;
      mvPosition.xyz += hairSide * position.x * hairWide;
      gl_Position = projectionMatrix * mvPosition;`);
  shader.fragmentShader = '' + edit('body hair', shader.fragmentShader)
    .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
      varying vec3 vStrand;
      varying vec3 vHair;
      varying float vAcross;
      uniform vec3 hairWhite;
      vec3 hairStrand;
      float hairOpen, hairTone, hairWidth;
      const float hairReflection = 1.0;
      ${strandLight}`)
    .replace('#include <color_fragment>', `
      diffuseColor.rgb = mix( diffuseColor.rgb * vHair.y, hairWhite * ( .7 + .3 * vHair.y ), vHair.z );
      diffuseColor.a *= vHair.y < 0.0 ? 1.4 * vHair.x * ( 1.0 - vAcross * vAcross ) : vHair.x;`)
    .replace('#include <normal_fragment_begin>', `
      vec3 normal = normalize( vNormal );
      vec3 nonPerturbedNormal = normal;
      hairStrand = normalize( vStrand );
      hairOpen = 1.0;
      hairTone = .7;
      hairWidth = .42;`)
    .replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      reflectedLight.indirectSpecular *= .2;`)
    .replace('#include <opaque_fragment>', `
      if ( vHair.y < 0.0 ) outgoingLight = vec3( .06, .016, .008 );
      #include <opaque_fragment>`);
}

/** One material for the hairs of a figure. `raise` from 0 to 1 stands them up. */
export function hairMaterial(color) {
  const material = new MeshStandardMaterial({ name: 'Body_hair', color, roughness: .6, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true });
  material.userData.hair = { hairView: { value: 1080 }, hairKept: { value: 4 }, hairRaise: { value: 0 }, hairWhite: { value: WHITE } };
  material.onBeforeCompile = compile;
  material.customProgramCacheKey = () => 'body-hair';
  return material;
}

/**
 * How much of the list to draw where a pixel spans so many metres: up to 4, all of
 * it, near by, 1 for the coarse hair alone, and less from further off.
 */
export const keptAt = pixel => pixel < .0011 ? max(1, min(4, 4.2 - 3.2 * (pixel - .00035) / .00075)) : max(.2, (.0011 / pixel) ** .8);

const drawing = new Vector2(), eye = new Vector3(), place = new Vector3();
/**
 * The hairs as a layer on the skin they stand on. It shares the joints of that mesh
 * and goes with it. From further off fewer hairs are drawn, each wider.
 */
export function hairLayer(skin, geometry, material, name) {
  const layer = new SkinnedMesh(geometry, material), { count } = geometry.attributes.hairRoot, near = skin.skeleton.bones.filter(bone => /^(spine_02|hand_|foot_|head|calf_|lowerarm_)/.test(bone.name) && !/twist/.test(bone.name));
  layer.name = name;
  layer.receiveShadow = true;
  layer.frustumCulled = false;
  layer.renderOrder = -1;
  layer.raycast = () => {};
  layer.userData = { again: true, contact: false };
  for (const key of ['skeleton', 'bindMatrix', 'bindMatrixInverse', 'bindMode', 'boundingSphere', 'boundingBox']) Object.defineProperty(layer, key, { configurable: true, get: () => skin[key], set() {} });
  layer.computeBoundingSphere = () => skin.boundingSphere ?? skin.computeBoundingSphere();
  layer.computeBoundingBox = () => skin.boundingBox ?? skin.computeBoundingBox();
  const { hairView, hairKept } = material.userData.hair;
  layer.onBeforeRender = (renderer, scene, camera) => {
    const target = renderer.getRenderTarget(), { elements } = camera.projectionMatrix;
    hairView.value = target ? target.height : renderer.getDrawingBufferSize(drawing).y;
    eye.setFromMatrixPosition(camera.matrixWorld);
    let far = 1;
    if (camera.isPerspectiveCamera) {
      far = Infinity;
      for (const bone of near) far = min(far, place.setFromMatrixPosition(bone.matrixWorld).distanceTo(eye));
      far = max(.05, far - .12);
    }
    const pixel = 2 * far / (elements[5] * hairView.value), kept = keptAt(pixel);
    hairKept.value = kept;
    // The list is in the order of the keys, evenly from 0 to 1 for coarse hair and from 1 to 4 for fine hair.
    const { coarse, shadow } = geometry.userData;
    // Shadows fade out before this.
    geometry.setDrawRange(pixel < .0009 ? 0 : shadow, Infinity);
    geometry.instanceCount = Math.ceil(kept < 1 ? coarse * kept : coarse + (count - coarse) * (kept - 1) / 3);
  };
  skin.add(layer);
  return layer;
}
