// How hair takes light. A strand is a translucent cylinder, not a surface: it
// reflects a clear highlight off its cuticle, a second, tinted one that has
// passed through it, and glows at the edges when lit from behind. A groom adds
// depth: less light reaches the strands below its surface.
import { motionShader } from '../shared/hair-motion.mjs';
import {
  CustomBlending, DoubleSide, MeshStandardMaterial, OneFactor, OneMinusSrcAlphaFactor, ShaderChunk, Vector3, ZeroFactor,
} from 'three';
import { atlas, WARMTH } from './fibres.mjs';

const { abs, floor, max, min, exp, sqrt } = Math, hypot = (x, y, z) => sqrt(x * x + y * y + z * z);

// After Marschner et al. (2003) in the closed form of Karis, "Physically Based
// Hair Shading in Unreal" (SIGGRAPH 2016): R, TT and TRT lobes. The diffuse
// part stands in for light scattered between strands: it follows the rounded
// shape of the whole groom, wraps past the terminator and falls off along
// the strand.
const direct = /* glsl */`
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
  // Cuticle scales tilt the first highlight to the root, the second to the tip.
  float fresnelR = .0465 + .9535 * pow( 1.0 - sqrt( saturate( .5 + .5 * VoL ) ), 5.0 );
  float R = hairLobe( rough * 1.4142 * max( cosHalf, .3 ), theta + .07 + tilt ) * .25 * cosHalf * fresnelR * 2.0;
  float fresnelT = .0465 + .9535 * pow( 1.0 - cosD * .5, 5.0 );
  vec3 TRT = hairLobe( rough * 2.0, theta - .14 + tilt ) * ( 1.0 - fresnelT ) * ( 1.0 - fresnelT ) * fresnelT
    * pow( tint, vec3( .8 / max( cosD, .2 ) ) ) * exp( 17.0 * cosPhi - 16.78 );
  vec3 TT = hairLobe( rough * .5 + .1, theta - .035 ) * .85 * pow( tint, vec3( .5 / max( cosD, .2 ) ) )
    * exp( - 3.65 * cosPhi - 3.98 );
  float facing = dot( geometryNormal, L );
  // Strands on the far side of the groom see no light of their own.
  float lit = smoothstep( - .35, .25, facing );
  reflectedLight.directSpecular += directLight.color * hairOpen * ( ( vec3( R * .85 ) + TRT * 2.6 ) * lit + TT * hairOpen * hairOpen );
  float wrap = saturate( ( facing + .35 ) / 1.35 );
  float along = sqrt( max( 0.0, 1.0 - sinL * sinL ) );
  reflectedLight.directDiffuse += directLight.color * wrap * mix( 1.0, along, .5 ) * BRDF_Lambert( material.diffuseContribution );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Hair
`;

// Hair casts shadows on itself at a scale far below the texels of a shadow
// map. Its own depth shading covers that. Take only occluders that stand well
// clear of the strand from the map, such as the head or a hat.
const shadow = ShaderChunk.shadowmap_vertex.replace(
  'vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * shadowWorldPosition;', match => match + `
      vDirectionalShadowCoord[ i ].z -= .022 * length( vec3( directionalShadowMatrix[ i ][ 0 ].z, directionalShadowMatrix[ i ][ 1 ].z, directionalShadowMatrix[ i ][ 2 ].z ) );`);

function compile(shader) {
  const { flow, width, motion, white } = this.userData.hair;
  shader.uniforms.hairWidth = { value: width };
  if (flow) shader.uniforms.hairFlow = { value: flow };
  shader.vertexShader = 'attribute vec4 strand;\nvarying vec3 vStrand;\nvarying float vOpen;\n' + shader.vertexShader
    .replace('#include <skinnormal_vertex>', `#include <skinnormal_vertex>
      vec3 strandDirection = strand.xyz;
      #ifdef USE_SKINNING
        strandDirection = ( skinMatrix * vec4( strandDirection, 0.0 ) ).xyz;
      #endif
      vStrand = ( modelViewMatrix * vec4( strandDirection, 0.0 ) ).xyz;
      vOpen = strand.w;`)
    .replace('#include <shadowmap_vertex>', shadow);
  if (white) {
    // The vertex colour holds the average of white hairs and hairs with
    // pigment. Up close each hair is one or the other: its warmth, the same
    // along its length, ranks it.
    shader.uniforms.hairWhite = { value: white };
    shader.vertexShader = 'attribute float white;\nvarying float vWhite;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWhite = white;');
    shader.fragmentShader = 'varying float vWhite;\nuniform vec3 hairWhite;\n' + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        float rank = ( sampledDiffuseColor.r / max( sampledDiffuseColor.g, .01 ) - ${WARMTH[0]} ) / ${(WARMTH[1] - WARMTH[0]).toFixed(2)};
        vec2 texel = fwidth( vMapUv ) * vec2( textureSize( map, 0 ) );
        float white = mix( smoothstep( rank - .12, rank + .12, vWhite * 1.24 - .12 ), vWhite, smoothstep( 1.0, 4.0, max( texel.x, .1 * texel.y ) ) );
        diffuseColor.rgb *= mix( vec3( 1.0 ), hairWhite, white ) / mix( vec3( 1.0 ), hairWhite, vWhite );
      }`);
  }
  if (motion) {
    Object.assign(shader.uniforms, motion);
    shader.vertexShader = motionShader + shader.vertexShader
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        vec3 hairAlone = transformed, hairOwn = transformed, hairMiddle = transformed;
        #ifdef USE_SKINNING
          if ( hairCore != position ) {
            mat4 nearer = bindMatrixInverse * ( boneMatX * skinWeight.x + boneMatY * skinWeight.y ) / ( skinWeight.x + skinWeight.y ) * bindMatrix;
            hairAlone = ( nearer * vec4( position, 1.0 ) ).xyz;
            hairOwn = ( nearer * vec4( hairCore, 1.0 ) ).xyz;
            vec4 middle = bindMatrix * vec4( hairCore, 1.0 );
            hairMiddle = ( bindMatrixInverse * ( boneMatX * middle * skinWeight.x + boneMatY * middle * skinWeight.y + boneMatZ * middle * skinWeight.z + boneMatW * middle * skinWeight.w ) ).xyz;
          }
        #endif
        transformed = hairMoved( transformed, hairAlone, hairOwn, hairMiddle );`);
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
      varying vec3 vStrand;
      varying float vOpen;
      uniform float hairWidth;
      ${flow ? 'uniform sampler2D hairFlow;' : ''}
      vec3 hairStrand;
      float hairOpen, hairTone;
      ${direct}`)
    // Smooth coverage goes to the samples of the pixel. Without multisampling
    // the plain cut-out applies.
    .replace('#include <alphatest_fragment>', `
      #ifdef USE_ALPHATEST
        #ifdef ALPHA_TO_COVERAGE
          diffuseColor.a = saturate( diffuseColor.a * 1.45 - .02 );
          if ( diffuseColor.a < .03 ) discard;
        #else
          if ( diffuseColor.a < alphaTest ) discard;
        #endif
      #endif`)
    // The normals describe the shape of the groom, so that both faces of a
    // strand card shade alike.
    .replace('#include <normal_fragment_begin>', `
      vec3 normal = normalize( vNormal ), nonPerturbedNormal = normal;
      hairOpen = vOpen;
      hairTone = .7;
      hairStrand = normalize( vStrand );
      ${flow ? `
      vec4 course = texture2D( hairFlow, vMapUv );
      vec3 bent = course.xyz * 2.0 - 1.0, side = normalize( cross( normal, hairStrand ) + 1e-5 );
      hairStrand = normalize( hairStrand * bent.y + side * bent.x + cross( hairStrand, side ) * bent.z );
      hairTone = sampledDiffuseColor.g;
      hairOpen *= .55 + .6 * course.a;` : ''}`)
    .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= .5 * hairOpen;');
}

function shaded(material, hair) {
  material.userData.hair = hair;
  material.onBeforeCompile = compile;
  material.customProgramCacheKey = () => 'hair' + (hair.flow ? 1 : 0) + (hair.motion ? 'm' : '') + (hair.white ? 'w' : '');
  return material;
}

// The strands of a style: `kind` is one of the structures in fibres.mjs and
// `width` the spread of its highlights, from sleek to matt.
export function strandMaterial(id, color, studio, own, { kind = 'straight', width = kind === 'straight' ? .38 : .5 } = {}) {
  const { map, flow } = atlas(kind, studio ? 2048 : 1024);
  own(flow);
  return own(shaded(new MeshStandardMaterial({
    name: 'Hair_' + id + '_cards', color, vertexColors: true, roughness: .8, map: own(map), side: DoubleSide, alphaTest: .35, alphaToCoverage: true,
    // Coverage picks the samples a strand fills. Those are opaque: keep the
    // alpha of the canvas, or the page shines through every edge.
    blending: CustomBlending, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
  }), { flow, width, kind }));
}

// The body of the hair below the strands, and the whole of a solid level.
export const bodyMaterial = (id, color, own, roughness) => own(shaded(
  new MeshStandardMaterial({ name: 'Hair_' + id, color, vertexColors: true, roughness }), { width: .3 + .35 * roughness }));

// The direction of the hair at each vertex: along V on a card, from row to
// row on a section.
function courses(positions, triangles, uv, grain) {
  const course = new Float32Array(positions.length);
  if (uv) for (let k = 0; k < triangles.length; k += 3) {
    const a = triangles[k], b = triangles[k + 1], c = triangles[k + 2];
    const u1 = uv[2 * b] - uv[2 * a], v1 = uv[2 * b + 1] - uv[2 * a + 1], u2 = uv[2 * c] - uv[2 * a], v2 = uv[2 * c + 1] - uv[2 * a + 1];
    const sign = Math.sign(u1 * v2 - u2 * v1);
    for (let j = 0; j < 3; j++) {
      const d = sign * (u1 * (positions[3 * c + j] - positions[3 * a + j]) - u2 * (positions[3 * b + j] - positions[3 * a + j]));
      for (const i of [a, b, c]) course[3 * i + j] += d;
    }
  } else for (let i = 0; i < positions.length / 3; i++) {
    const from = grain?.[2 * i] ?? i, to = grain?.[2 * i + 1] ?? i;
    for (let j = 0; j < 3; j++) course[3 * i + j] = positions[3 * to + j] - positions[3 * from + j];
  }
  return course;
}

// Where the hair is and how much of it lies over each point, from all parts
// of one level of a style: { positions, triangles, uv, colors, grain, share }.
// Works in millimetres. Writes `normals`, `strand` and depth-shaded colours
// into each part.
const cell = 7, directions = [[0, 1, 0], [.8, .6, 0], [-.8, .6, 0], [0, .6, .8], [0, .6, -.8], [.9, -.2, .4], [-.9, -.2, .4], [.9, -.2, -.4], [-.9, -.2, -.4]];
export function shade(parts, { centre, radii }) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of parts) for (let i = 0; i < positions.length; i++) {
    low[i % 3] = min(low[i % 3], positions[i]);
    high[i % 3] = max(high[i % 3], positions[i]);
  }
  const size = low.map((value, k) => Math.ceil((high[k] - value) / cell) + 7), [nx, ny] = size, layer = nx * ny;
  const origin = low.map(value => value - 3 * cell);
  let field = new Float32Array(size[0] * size[1] * size[2]);
  // Spread the area of each triangle over the cells it covers. Cards are
  // partly open, the solid body is not.
  for (const { positions: p, triangles, uv } of parts) for (let k = 0; k < triangles.length; k += 3) {
    const [a, b, c] = [3 * triangles[k], 3 * triangles[k + 1], 3 * triangles[k + 2]];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
    const area = .5 * hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
    if (!area) continue;
    const n = min(6, Math.ceil(max(hypot(ux, uy, uz), hypot(wx, wy, wz)) / (.8 * cell))), count = n * (n + 1) / 2;
    const cover = uv ? [.85, .6, .25, .07][min(3, floor(4 * (uv[2 * triangles[k]] + uv[2 * triangles[k + 1]] + uv[2 * triangles[k + 2]]) / 3))] : 1.6;
    const amount = cover * area / count / (cell * cell);
    for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
      const s = (i + 1 / 3) / n, t = (j + 1 / 3) / n;
      const x = floor((p[a] + s * ux + t * wx - origin[0]) / cell), y = floor((p[a + 1] + s * uy + t * wy - origin[1]) / cell), z = floor((p[a + 2] + s * uz + t * wz - origin[2]) / cell);
      field[x + nx * y + layer * z] += amount;
    }
  }
  // The skull behind the hair takes as much light away as the hair does.
  for (let z = 0, o = 0; z < size[2]; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, o++) {
    const u = (origin[0] + (x + .5) * cell - centre.x) / radii.x, v = (origin[1] + (y + .5) * cell - centre.y) / radii.y, w = (origin[2] + (z + .5) * cell - centre.z) / radii.z;
    if (v > -.75 && u * u + v * v + w * w < .86) field[o] += 1.6;
  }
  // Two passes of a small tent make the density smooth enough to follow.
  const blur = source => {
    let a = source;
    for (const step of [1, nx, layer]) {
      const b = new Float32Array(a.length);
      for (let i = step; i < a.length - step; i++) b[i] = .25 * (a[i - step] + a[i + step]) + .5 * a[i];
      a = b;
    }
    return a;
  };
  field = blur(field);
  const solid = blur(field.map(value => min(value, 1.2)));
  const at = (f, x, y, z) => {
    const i = floor(x), j = floor(y), k = floor(z);
    if (i < 0 || j < 0 || k < 0 || i > nx - 2 || j > ny - 2 || k > size[2] - 2) return 0;
    const u = x - i, v = y - j, w = z - k, o = i + nx * j + layer * k;
    return (1 - w) * ((1 - v) * ((1 - u) * f[o] + u * f[o + 1]) + v * ((1 - u) * f[o + nx] + u * f[o + nx + 1])) +
      w * ((1 - v) * ((1 - u) * f[o + layer] + u * f[o + layer + 1]) + v * ((1 - u) * f[o + layer + nx] + u * f[o + layer + nx + 1]));
  };
  // The light that reaches a cell from each direction through the hair.
  const known = new Map(), skies = [], shares = [];
  function sky(x, y, z) {
    const id = x + nx * y + layer * z;
    let light = known.get(id);
    if (!light) known.set(id, light = directions.map(([dx, dy, dz]) => {
      let depth = 0;
      for (const step of [1.3, 2.4, 3.8, 5.6]) depth += (step < 2 ? 1 : 1.5) * at(field, x + step * dx, y + step * dy, z + step * dz);
      return exp(-.55 * depth);
    }));
    return light;
  }
  for (const part of parts) {
    const { positions: p, triangles, uv, colors, grain } = part, count = p.length / 3;
    const own = new Float32Array(p.length), normals = part.normals = new Float32Array(p.length), strand = part.strand = new Float32Array(4 * count);
    for (let k = 0; k < triangles.length; k += 3) {
      const [a, b, c] = [3 * triangles[k], 3 * triangles[k + 1], 3 * triangles[k + 2]];
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
      const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
      for (const i of [a, b, c]) for (let j = 0; j < 3; j++) own[i + j] += n[j];
    }
    const course = courses(p, triangles, uv, grain), n = new Vector3(), g = new Vector3(), t = new Vector3();
    for (let i = 0; i < count; i++) {
      const a = 3 * i, x = (p[a] - origin[0]) / cell - .5, y = (p[a + 1] - origin[1]) / cell - .5, z = (p[a + 2] - origin[2]) / cell - .5;
      // The groom ends where its density falls off, whatever its shape.
      g.set(at(solid, x - 1, y, z) - at(solid, x + 1, y, z), at(solid, x, y - 1, z) - at(solid, x, y + 1, z), at(solid, x, y, z - 1) - at(solid, x, y, z + 1));
      const steep = g.length(), out = t.set(p[a] - centre.x, .5 * max(0, p[a + 1] - centre.y), p[a + 2] - centre.z).normalize();
      g.addScaledVector(out, .06 + .2 * max(0, .1 - steep)).normalize();
      n.fromArray(own, a);
      if (n.lengthSq() < 1e-12) n.copy(g);
      n.normalize();
      if (n.dot(g) < 0) n.negate();
      n.multiplyScalar(uv ? .45 : .7).add(g).normalize().toArray(normals, a);
      t.fromArray(course, a);
      if (t.lengthSq() < 1e-12) t.set(0, -1, 0).addScaledVector(n, n.y);
      t.normalize().toArray(strand, 4 * i);
      // How much sky reaches the vertex through the hair around it.
      const i0 = floor(x), j0 = floor(y), k0 = floor(z), u = x - i0, v = y - j0, w = z - k0;
      for (let k = 0; k < 8; k++) {
        skies[k] = sky(i0 + (k & 1), j0 + (k >> 1 & 1), k0 + (k >> 2));
        shares[k] = (k & 1 ? u : 1 - u) * (k & 2 ? v : 1 - v) * (k & 4 ? w : 1 - w);
      }
      let open = 0, total = 0;
      for (let m = 0; m < directions.length; m++) {
        const [dx, dy, dz] = directions[m];
        const weight = max(.08, dx * g.x + dy * g.y + dz * g.z) * (1 + .5 * dy);
        let light = 0;
        for (let k = 0; k < 8; k++) light += shares[k] * skies[k][m];
        open += weight * light;
        total += weight;
      }
      // A strand at the surface still has half of the groom behind it.
      const share = min(1, 1.25 * open / total);
      strand[4 * i + 3] = share;
      const value = .3 + .7 * share;
      for (let j = 0; j < 3; j++) colors[a + j] *= value;
    }
  }
}
