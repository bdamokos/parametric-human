// What a look adds to the skin shader. Pigment goes over the finished skin with its
// freckles, veins and blood, in proportion to how much it covers, and leaves the pores
// and creases below to shape the light.
import { ShaderChunk } from 'three';
import { RELIEF } from './lips.mjs';

const f = x => Number(x).toFixed(6);

const head = parts => `
#define MAKE_PARTS ${parts}
uniform sampler2DArray skinFace; uniform vec4 makeParts[MAKE_PARTS]; uniform vec3 makeSkin;
vec4 makeColour = vec4(0.0); vec3 makeFilm = vec3(0.0), makeTint = vec3(1.0); float makeGloss = 0.0, makePearl = 0.0, makeLip = 0.0; vec2 makeRise = vec2(0.0);
void readLook(vec2 at, vec2 gx, vec2 gy) {
  for (int i = 0; i < MAKE_PARTS; i++) {
    vec3 part = makeParts[i].xyz;
    vec2 q = (at - part.xy) * part.z;
    if (min(q.x, q.y) <= 0.0 || max(q.x, q.y) >= 1.0) continue;
    vec2 qx = gx * part.z, qy = gy * part.z;
    vec4 colour = textureGrad(skinFace, vec3(q, float(1 + 2 * i)), qx, qy), film = textureGrad(skinFace, vec3(q, float(2 + 2 * i)), qx, qy);
    colour.rgb *= colour.rgb / max(0.002, colour.a);
    makeColour = vec4(makeColour.rgb * (1.0 - colour.a) + colour.rgb, 1.0 - (1.0 - makeColour.a) * (1.0 - colour.a));
    makeFilm = vec3(makeFilm.x * (1.0 - film.y) + film.x, 1.0 - (1.0 - makeFilm.y) * (1.0 - film.y), 0.0);
    // On the lips the shine is a wet film, elsewhere mica in the powder.
    if (makeParts[i].w > 0.7) {
      makeGloss = film.z;
      makeLip = colour.a;
    } else makePearl = makePearl * (1.0 - film.y) + film.z;
    // Relief is for near by, and the slopes of a pixel on the corner of a triangle can be far off.
    if (makeParts[i].w > 0.0 && max(dot(qx, qx), dot(qy, qy)) < 0.002) makeRise += vec2(textureGrad(skinFace, vec3(q + qx, float(2 + 2 * i)), qx, qy).w, textureGrad(skinFace, vec3(q + qy, float(2 + 2 * i)), qx, qy).w) - film.w;
  }
}
`;

const colour = `
{
  readLook(vMapUv, dFdx(vMapUv), dFdy(vMapUv));
  vec3 below = diffuseColor.rgb;
  // A film follows what it lies on, so darker and lighter spots come through a little even where it is dense.
  float spots = clamp(dot(below, vec3(0.3, 0.6, 0.1)) / max(1e-4, dot(makeSkin, vec3(0.3, 0.6, 0.1))), 0.55, 1.35);
  makeTint = makeColour.rgb / max(1e-4, max(makeColour.r, max(makeColour.g, makeColour.b)));
  diffuseColor.rgb = below * (1.0 - makeColour.a) + makeColour.rgb * mix(1.0, spots, 0.3 * (1.0 - makeLip));
}
`;

const surface = `
{
  float film = makeFilm.y;
  if (film > 0.0) {
    float own = clamp(makeFilm.x / film, 0.2, 1.0);
    // Powder dulls the oil of the skin and cream adds to it.
    skinCalm = mix(skinCalm, clamp(0.2 * (own - 0.42), -0.025, 0.05), film);
    roughnessFactor = mix(roughnessFactor, own, 0.85 * film);
    normal = normalize(mix(normal, skinSmooth, 0.3 * film));
  }
  vec3 risen = skinTurn(-vViewPosition, normal, ${f(2 * .001 * RELIEF)} * clamp(makeRise, -0.5, 0.5), faceDirection);
  if (makeRise != vec2(0.0)) normal = risen;
  #if ! defined( USE_CLEARCOAT ) || ! defined( PHYSICAL )
    roughnessFactor = mix(roughnessFactor, 0.27, 0.8 * makeGloss);
  #endif
}
`;

const coat = `
#if defined( USE_CLEARCOAT ) && defined( PHYSICAL )
  // A film of gloss evens out what is small and still follows the pleats of the lips.
  clearcoatNormal = normalize(mix(clearcoatNormal, mix(skinSmooth, normal, 0.8), step(0.004, makeGloss)));
#endif
`;

const light = `
#if defined( USE_CLEARCOAT ) && defined( PHYSICAL )
  if (makeGloss > 0.004) {
    material.clearcoat = max(material.clearcoat, min(1.0, makeGloss));
    material.clearcoatRoughness = mix(0.34, 0.07, smoothstep(0.2, 0.95, makeGloss));
    material.clearcoatF0 = vec3(0.045);
  } else if (material.clearcoat < 0.002) material.clearcoat = 0.0;
#endif
// Flakes of mica mirror the light in the colour of the powder.
material.specularColor += 0.24 * makePearl * mix(vec3(1.0), makeTint, 0.9); material.specularColorBlended += 0.24 * makePearl * mix(vec3(1.0), makeTint, 0.9);
`;

/** Add a look to a skin shader that is ready otherwise. */
export function lookShader(shader, parts) {
  const swap = (source, chunk, text) => {
    if (!source.includes(chunk)) throw new Error('Make-up does not fit this skin shader: ' + chunk);
    return source.replace(chunk, () => text);
  };
  // The heights of the creases move into the first layer of the look and free their texture unit for it.
  let fragment = swap(shader.fragmentShader, 'uniform sampler2D skinSlopes, skinHeights,', 'uniform sampler2D skinSlopes,');
  fragment = swap(fragment, 'textureGrad(skinHeights, face,', 'textureGrad(skinFace, vec3(face, 0.0),');
  fragment = swap(fragment, 'struct SkinSides', head(parts) + 'struct SkinSides');
  // After all that belongs to the skin itself, a sunburn included, and before water that stands on it.
  fragment = swap(fragment, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + colour);
  fragment = swap(fragment, '#include <clearcoat_normal_fragment_begin>', surface + '#include <clearcoat_normal_fragment_begin>');
  fragment = swap(fragment, '#include <emissivemap_fragment>', coat + '#include <emissivemap_fragment>');
  const lamps = '#include <lights_fragment_begin>', start = fragment.includes(lamps) ? lamps : ShaderChunk.lights_fragment_begin.trim().split('\n').find(line => line.startsWith('vec3 geometryPosition'));
  shader.fragmentShader = swap(fragment, start, light + start);
}
