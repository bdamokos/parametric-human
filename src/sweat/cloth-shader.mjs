// How wet cloth looks. The front of a patch is drawn in the fragment shader, on
// noise that lies still on the garment, so that it stays sharp on any mesh.
//
// Colour follows Lekner and Dorf 1988 (Appl Opt 27:1278): a film of water sends a
// part of the light that the fibres scatter back to them, so a rough surface absorbs
// more of each colour. Water between the fibres also lets light in deeper, which
// darkens cloth further. That share differs from cloth to cloth. What the surface of
// the water itself reflects, 2 %, is left to the highlights.

const head = `
#define WET_ZONES 10
attribute uvec4 wetArrival;
attribute vec3 wetPlace;
attribute vec4 wetSkin;
uniform float wetLevel[WET_ZONES], wetPeak[WET_ZONES];
varying vec4 vWetSpot;
varying vec2 vWetMore;
// Above zero where the water has come, over all zones, without a crease between two.
float wetField(float levels[WET_ZONES]) {
  float most = -9.0;
  for (int i = 0; i < WET_ZONES; i++) {
    float arrival = float((wetArrival[i >> 2] >> uint(8 * (i & 3))) & 255u) / 127.5 - 1.0;
    float level = arrival + levels[i], close = max(0.16 - abs(most - level), 0.0) / 0.16;
    most = max(most, level) + 0.04 * close * close;
  }
  return most;
}
`;

// Wet cloth lies closer to the skin, along the way to it in the resting shape.
const cling = `
vec3 wetMove = vec3(0.0);
{
  float field = wetField(wetLevel), high = dot(wetSkin.xyz, transformed) - wetSkin.w;
  float pull = float((wetArrival[2] >> 16) & 255u) / 255.0;
  float way = max(0.0, min(min(0.55 * high, 0.006), high - 0.0015)) * pull * smoothstep(-0.02, 0.2, field);
  wetMove = -way * wetSkin.xyz;
  transformed += wetMove;
  vWetSpot = vec4(wetPlace, field);
  vWetMore = vec2(float(wetArrival[2] >> 24) / 255.0, wetField(wetPeak));
}
`;

// The shadow of a garment is cast by its dry shape. Look it up from there, or the
// cloth that has moved in would lie in its own shadow.
const shade = `
#if defined(USE_ENVMAP) || defined(DISTANCE) || defined(USE_SHADOWMAP) || defined(USE_TRANSMISSION) || NUM_SPOT_LIGHT_COORDS > 0
#ifdef USE_SKINNING
  wetMove = mat3(skinMatrix) * wetMove;
#endif
  worldPosition.xyz -= mat3(modelMatrix) * wetMove;
#endif
`;

const noise = `
varying vec4 vWetSpot;
// How near the skin is, and how far the water had come before the cloth began to dry.
varying vec2 vWetMore;
uniform vec4 wetCloth;
uniform vec3 wetBeneath;
float wetHash(ivec3 p) {
  uvec3 q = uvec3(p) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = (q.x ^ q.y ^ q.z) * 1597334673u;
  return float((n ^ (n >> 15)) >> 8) / 8388607.5 - 1.0;
}
float wetNoise(vec3 p) {
  vec3 cell = floor(p), f = p - cell;
  ivec3 i = ivec3(cell);
  const ivec2 o = ivec2(0, 1);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wetHash(i), wetHash(i + o.yxx), f.x), mix(wetHash(i + o.xyx), wetHash(i + o.yyx), f.x), f.y),
    mix(mix(wetHash(i + o.xxy), wetHash(i + o.yxy), f.x), mix(wetHash(i + o.xyy), wetHash(i + o.yyy), f.x), f.y), f.z);
}
// Single drops that came through ahead of the front, as the depth inside the nearest.
float wetSpots(vec3 p, float chance) {
  vec3 cell = floor(p), f = p - cell - 0.5;
  ivec3 i = ivec3(cell);
  float size = 0.12 + 0.2 * abs(wetHash(i + 7));
  return 0.5 + 0.5 * wetHash(i) < chance ? size - length(f - 0.18 * vec3(wetHash(i + 17), wetHash(i + 29), wetHash(i + 43))) : -1.0;
}
// Ridges between the places where wet cloth sticks to the skin, a few centimetres long.
float wetFolds(vec3 p) {
  p += 0.012 * vec3(wetNoise(p * 22.0), wetNoise(p * 22.0 + 31.0), wetNoise(p * 22.0 + 57.0));
  vec2 n = vec2(wetNoise(p * vec3(34.0, 13.0, 34.0) + 0.45 * p.yxz * 34.0), wetNoise(p * vec3(24.0, 46.0, 24.0) + 11.0));
  n = 1.12 - sqrt(n * n + 0.0144);
  return 0.62 * n.x * n.x * n.x + 0.38 * n.y * n.y * n.y;
}
`;

// wetCloth: how much further than by the film alone the cloth darkens, how much of
// what lies beneath shows, how rough it is when wet, and how ragged the front runs.
const soak = `
vec3 wetAt = vWetSpot.xyz;
float wetPixel = length(fwidth(wetAt)), wetFront = vWetSpot.w, wetHigh = 0.0, wetSoft = mix(0.016, 0.06, smoothstep(0.58, 0.72, wetCloth.z)), wetUneven = 0.0, wetSalt = 0.0;
if (vWetMore.y > -0.7) {
  float broad = wetNoise(wetAt * 17.0) + 0.5 * wetNoise(wetAt * 39.0 + 5.0);
  float lobes = wetNoise(wetAt * vec3(78.0, 60.0, 78.0) + 0.6 * broad);
  // The finest threads draw the water ahead. They blur away in the distance.
  float threads = wetNoise(wetAt * vec3(330.0, 130.0, 330.0)) + 0.6 * wetNoise(wetAt * vec3(210.0, 520.0, 210.0));
  float chance = 0.05 * wetCloth.w * smoothstep(-0.36, -0.04, wetFront);
  float spot = max(wetSpots(wetAt * vec3(45.0, 38.0, 45.0) + 0.1 * lobes, chance), 0.6 * wetSpots(wetAt * vec3(83.0, 70.0, 83.0) + 0.12 * lobes + 3.0, chance));
  wetFront += 0.13 * broad + wetCloth.w * (0.034 * lobes + 0.016 * threads * smoothstep(0.006, 0.0015, wetPixel));
  wetFront = max(wetFront, 0.16 * spot + 0.008 * threads);
  // Here and there the front has slowed down and runs out softly.
  wetSoft += 0.07 * smoothstep(0.05, 0.75, wetNoise(wetAt * 12.0 + 40.0)) * smoothstep(-1.0, 0.3, spot);
  // Salt stays in a thin broken line where the water stood last.
  float tide = vWetMore.y + 0.13 * broad + wetCloth.w * (0.034 * lobes + 0.016 * threads);
  wetSalt = smoothstep(0.05, 0.0, abs(tide - 0.03)) * smoothstep(0.04, 0.3, vWetMore.y - vWetSpot.w) * smoothstep(-1.0, 0.5, wetNoise(wetAt * 26.0 + 70.0) + 0.3 * threads);
  wetUneven = broad + 0.7 * lobes;
}
float wetEdge = max(wetSoft, min(0.7 * fwidth(wetFront), 0.2)), wetNow = smoothstep(-wetEdge, wetEdge, wetFront);
if (wetNow > 0.0) wetHigh = wetFolds(wetAt) * smoothstep(0.0, 0.2, wetFront) * (0.25 + 0.75 * vWetMore.x);
{
  // Little water at the thin outside of the front, more within.
  float deep = 0.8 + 0.2 * smoothstep(0.0, 0.16, wetFront) + 0.05 * wetUneven, rim = 0.07 * wetNow * smoothstep(0.07, 0.016, wetFront) * smoothstep(0.03, 0.016, wetEdge);
  float amount = max(wetNow * deep + rim, 0.07 * smoothstep(-0.16, 0.0, wetFront));
  vec3 dry = clamp(diffuseColor.rgb, 0.0, 1.0), wet = 0.98 * 0.525 * dry / (1.0 - 0.475 * dry);
  // Black cloth has little scattered light left to lose.
  float light = dot(wet, vec3(0.2126, 0.7152, 0.0722));
  wet = pow(wet, vec3(1.0 + wetCloth.x * light / (light + 0.06)));
  // Pale cloth darkens as its threads go clear, undyed white towards grey, and lets the
  // colour beneath through.
  float pale = smoothstep(0.35, 0.8, light), dye = max(dry.r, max(dry.g, dry.b)) - min(dry.r, min(dry.g, dry.b));
  wet = mix(wet, vec3(light), 0.75 * pale * (1.0 - smoothstep(0.12, 0.3, dye))) * (1.0 - 0.36 * pale);
  wet = mix(wet, wetBeneath * (0.4 + 0.6 * wet), 0.3 * wetCloth.y * vWetMore.x * wetNow * smoothstep(0.2, 0.75, light));
  wetSalt *= 1.0 - wetNow;
  if (amount > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, wet, min(amount, 1.0));
  if (wetSalt > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.77, 0.74), (0.02 + 0.2 * light) * wetSalt);
}
`;

const smoother = `
roughnessFactor = mix(roughnessFactor, wetCloth.z, wetNow * (0.6 + 0.4 * smoothstep(0.0, 0.4, wetFront)));
`;

const folded = `
{
  vec3 across = dFdx(-vViewPosition), up = dFdy(-vViewPosition);
  vec2 rise = 0.0016 * vec2(dFdx(wetHigh), dFdy(wetHigh));
  if (wetNow > 0.0) {
    normal = normalize(mix(normal, nonPerturbedNormal, 0.35 * wetNow));
    vec3 r1 = cross(up, normal), r2 = cross(normal, across);
    float area = dot(across, r1) * faceDirection;
    normal = normalize(abs(area) * normal - sign(area) * (rise.x * r1 + rise.y * r2));
  }
}
`;

const shine = `
#ifdef USE_SHEEN
material.sheenColor *= 1.0 - 0.85 * wetNow;
#endif
material.specularF90 = mix(material.specularF90, max(material.specularF90, 0.4), wetNow);
`;

const after = (text, chunk, more) => {
  const line = '#include <' + chunk + '>';
  if (!text.includes(line)) throw new Error('No ' + chunk + ' in the shader of the cloth');
  return text.replace(line, line + '\n' + more);
};

/** Add wet patches to the shader of a cloth material. */
export function wetShader(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = after(after(after(shader.vertexShader, 'common', head), 'begin_vertex', cling), 'worldpos_vertex', shade);
  let text = shader.fragmentShader;
  for (const [chunk, more] of [['common', noise], ['color_fragment', soak], ['roughnessmap_fragment', smoother], ['normal_fragment_maps', folded], ['lights_physical_fragment', shine]]) text = after(text, chunk, more);
  shader.fragmentShader = text;
}
