// Tears on the skin, as text for its shader. Water runs in four tracks, whose
// middle lines are lists of places on the base. The distance to them gives the
// thickness of the film, and its slope bends the clear coat of the material. No
// texture and no attribute is read.
import { Vector3, Vector4 } from 'three';
import { BLOOD } from '../skin/tone.mjs';
import { POINTS } from './path.mjs';

export const TRACKS = 4;
const { max, min } = Math, DEEP = [.16, .27, .17];

/**
 * What full redness absorbs per channel. Under much melanin a flush hardly shows as red: the
 * skin turns a little deeper and browner, with a hint of violet.
 */
export const flush = melanin => {
  const dark = min(1, max(0, melanin - .25) / 1.7);
  return BLOOD.map((x, i) => .54 * x * (1 - dark) + DEEP[i] * dark);
};

export const tearUniforms = () => ({
  tearPath: { value: Array.from({ length: TRACKS * POINTS }, () => new Vector4()) }, // places at even steps, then the width there
  tearRun: { value: Array.from({ length: TRACKS }, () => new Vector4()) },           // reach, width, size of the drop resting at the end, the whole length or 0
  tearDrop: { value: Array.from({ length: TRACKS }, () => new Vector4()) },          // where the running drop is, its size, how whole the film is, and where it starts
  tearEye: { value: new Vector4() },                                                 // centre of the left eye, then the redness
  tearNose: { value: new Vector3() },
  tearFair: { value: 1 },                                                            // 1 on fair skin, where a shine needs more to show, 0 on dark skin
  tearBlood: { value: new Vector3() },                                               // what the redness absorbs
});

const fragmentHead = /* glsl */`
uniform vec4 tearPath[${TRACKS * POINTS}], tearRun[${TRACKS}], tearDrop[${TRACKS}], tearEye; uniform vec3 tearNose, tearBlood; uniform float tearFair;
float tearWet = 0.0, tearDeep = 0.0, tearShade = 0.0, tearDim = 0.0, tearGlow = 0.0, tearShare = 0.0; vec2 tearRise = vec2(0.0);
float tearHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1130, 0.1370)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float tearNoise(vec3 p) {
  vec3 c = floor(p), f = p - c;
  f = f * f * (3.0 - 2.0 * f);
  vec4 low = vec4(tearHash(c), tearHash(c + vec3(1, 0, 0)), tearHash(c + vec3(0, 1, 0)), tearHash(c + vec3(1, 1, 0)));
  vec4 high = vec4(tearHash(c + vec3(0, 0, 1)), tearHash(c + vec3(1, 0, 1)), tearHash(c + vec3(0, 1, 1)), tearHash(c + vec3(1, 1, 1)));
  vec4 m = mix(low, high, f.z);
  return mix(mix(m.x, m.y, f.x), mix(m.z, m.w, f.x), f.y);
}
// Redness of the lids, the nose and the cheeks, from 0 to 1.
float tearRed(vec3 p) {
  vec3 e = vec3(abs(p.x), p.yz) - tearEye.xyz, n = vec3(abs(p.x), p.yz) - tearNose;
  float cloud = tearNoise(p * 160.0) * 0.6 + tearNoise(p * 370.0) * 0.4;
  // The rims most, then the thin skin under the eye down to the bone, less above it.
  float r = length(vec2(e.x / 0.0185, e.y / (e.y > 0.0 ? 0.0088 : 0.0105))), front = smoothstep(-0.012, 0.002, e.z);
  float lids = front * (mix(0.75, 0.5, smoothstep(0.0, 0.004, e.y)) * exp(-pow(max(0.0, r - 0.85) / 0.36, 2.0)) + 0.5 * smoothstep(0.004, -0.004, e.y) * exp(-pow(max(0.0, r - 0.9) / 0.95, 2.0)));
  float nose = exp(-dot(n, n) / 1.3e-4) + 0.95 * exp(-dot(n - vec3(0.0145, -0.002, -0.014), n - vec3(0.0145, -0.002, -0.014)) / 0.7e-4) + 0.35 * exp(-dot(n + vec3(0.0, 0.016, 0.006), n + vec3(0.0, 0.016, 0.006)) / 1.0e-4);
  float cheeks = clamp(vSkinFlow.x, 0.0, 1.0) * smoothstep(0.25, 0.75, cloud);
  return clamp(lids * (0.75 + 0.5 * cloud) + 0.95 * nose * (0.8 + 0.4 * cloud) + 0.6 * cheeks, 0.0, 1.25);
}
void tearTrack(int k, vec3 p, vec3 px, vec3 py, float pixel) {
  vec4 run = tearRun[k];
  if (run.w <= 0.0) return;
  float least = 1e9, s = 0.0, spread = 1.0; vec3 away = vec3(0.0), along = vec3(0.0);
  for (int i = k * ${POINTS}; i < k * ${POINTS} + ${POINTS - 1}; i++) {
    vec4 a = tearPath[i], b = tearPath[i + 1];
    vec3 ab = b.xyz - a.xyz, ap = p - a.xyz;
    float t = clamp(dot(ap, ab) / max(1e-12, dot(ab, ab)), 0.0, 1.0);
    vec3 off = ap - t * ab;
    float d = dot(off, off);
    if (d < least) { least = d; s = (float(i - k * ${POINTS}) + t) * run.w / ${POINTS - 1}.0; spread = mix(a.w, b.w, t); away = off; along = ab; }
  }
  if (least > 4.9e-5) return;
  float d = sqrt(least), seed = 31.0 * float(k);
  away /= max(d, 1e-6); along = normalize(along);
  vec2 last = vec2(run.x - run.z, run.z), next = s < tearDrop[k].x && tearDrop[k].y > 0.0001 ? tearDrop[k].xy : last;
  // A film without a bank: a hair wide here and two millimetres there, gone in places, whole behind a drop.
  float behind = next.x - s, fresh = next.y > 0.0001 ? smoothstep(-0.0004, 0.0004, behind) * exp(-max(0.0, behind) / 0.026) : 0.0;
  float swell = tearNoise(vec3(s * 210.0, seed, 3.0)), fray = tearNoise(p * 1300.0) - 0.5;
  float w = mix(0.00026, 0.00078, swell * swell * (3.0 - 2.0 * swell)) * (0.6 + 0.4 * run.y) * mix(1.0, spread, 0.4) * (1.0 + 0.8 * exp(-s / 0.005));
  w = mix(w, max(w, 0.5 * next.y), fresh * fresh);
  float there = smoothstep(0.24, 0.48, tearNoise(vec3(s * 120.0, seed, 7.0)) + 0.12 * (tearDrop[k].z - 0.7) + 0.2 * exp(-s / 0.03));
  there = max(there, smoothstep(0.0, 0.6, fresh)) * (tearDrop[k].w > 0.0 ? smoothstep(0.0, 0.0025, s - tearDrop[k].w) : 1.0) * smoothstep(0.0, 0.006, run.x - s + 0.006 * fresh);
  // The two that run far shine beyond the water that darkens the skin, so they widen where light falls and only there.
  float bold = smoothstep(0.6, 0.9, tearDrop[k].z) * mix(0.45, 1.0, tearFair), broad = mix(w, clamp(2.3 * w, 0.00070, 0.00125), bold);
  tearDim = max(tearDim, there * (1.0 - smoothstep(0.35, 1.25, d / w + 0.9 * fray)));
  float film = there * (1.0 - smoothstep(0.35, 1.25, d / broad + 0.7 * fray));
  if (film > 0.0) {
    // It lies on the grain of the skin and wrinkles with it, so each spot of light on it is small.
    float fine = 1.0 - smoothstep(0.00012, 0.0005, pixel), coarse = 1.0 - smoothstep(0.0004, 0.0014, pixel);
    vec3 small = vec3(tearNoise(p * 3100.0), tearNoise(p * 3100.0 + 17.0), tearNoise(p * 3100.0 + 41.0)) - 0.5;
    vec3 large = vec3(tearNoise(p * 1150.0 + 5.0), tearNoise(p * 1150.0 + 23.0), tearNoise(p * 1150.0 + 59.0)) - 0.5;
    vec3 slope = mix(1.7, 1.0, bold) * fine * small + mix(1.3, 0.8, bold) * coarse * large - 0.45 * bold * min(1.0, d / broad) * away;
    tearRise = mix(tearRise, vec2(dot(slope, px), dot(slope, py)), film);
    tearWet = max(tearWet, film);
  }
  for (int j = 0; j < 2; j++) {
    vec2 bead = j == 0 ? last : tearDrop[k].xy;
    if (bead.y < 0.0001) continue;
    // Only a drop is thick. It hangs a little longer behind than in front.
    float way = s - bead.x, tall = bead.y * (way > 0.0 ? 1.05 : 1.3);
    vec2 q = vec2(d / bead.y, way / tall);
    float x = length(q) * (1.0 + 0.10 * (tearNoise(p * 420.0) - 0.5)), soft = min(0.9, pixel / bead.y + 0.06), full = smoothstep(0.0001, 0.0009, bead.y);
    // Its shadow lies on the skin below it.
    tearShade = max(tearShade, full * (1.0 - smoothstep(1.0, 1.28, x)) * smoothstep(1.0 - soft, 1.0, x) * (0.35 + 0.65 * smoothstep(-0.5, 0.8, q.y)));
    float wet = 1.0 - smoothstep(1.0 - soft, 1.0 + 0.5 * soft, x);
    if (wet <= 0.0) continue;
    float bank = clamp(x, 0.0, 1.0);
    vec3 out3 = normalize(away * q.x + along * q.y * bead.y / tall + 1e-6), slope = -1.05 * full * pow(bank, 1.2) * out3;
    tearRise = mix(tearRise, vec2(dot(slope, px), dot(slope, py)), wet);
    tearWet = max(tearWet, wet); tearDeep = max(tearDeep, wet * full);
    // Light from above comes together low in it.
    tearGlow = max(tearGlow, wet * full * (1.0 - smoothstep(0.0, 0.7, length(q - vec2(0.0, 0.42)))));
  }
}
`;

// The film is laid with the pigments, because what lies under water looks darker and fuller.
const colour = /* glsl */`
{
  vec3 p = vSkinPlace.xyz, px = dFdx(p), py = dFdy(p), e = p - tearNose;
  float pixel = max(length(px), length(py));
  if (dot(e, e) < 0.0144 && p.z > tearEye.z - 0.05) {
    if (tearEye.w > 0.0) diffuseColor.rgb *= exp(-tearEye.w * tearRed(p) * tearBlood);
    if (pixel < 0.003) {
      int side = p.x > 0.0 ? 0 : 1;
      tearTrack(side + 2, p, px, py, pixel);
      tearTrack(side, p, px, py, pixel);
    }
    // Alike in all colours, or it would look like a stain.
    diffuseColor.rgb *= 1.0 - 0.11 * tearDim * (1.0 - tearDeep) - 0.30 * tearShade - 0.10 * tearDeep;
    diffuseColor.rgb = min(diffuseColor.rgb * (1.0 + 0.45 * tearGlow), max(diffuseColor.rgb, vec3(0.92)));
  }
}
`;

// A drop gathers the light that enters it on the far side.
const surface = /* glsl */`
// Water fills the grain of the skin.
if (tearWet > 0.0) normal = normalize(mix(normal, skinTurn(-vViewPosition, skinSmooth, -0.3 * tearDeep * tearRise, faceDirection), tearWet * mix(0.45, 0.85, tearDeep)));
#ifndef USE_CLEARCOAT
  // The plain material has one surface, which takes the shape of the water.
  if (tearWet > 0.0) normal = skinTurn(-vViewPosition, normal, tearRise, faceDirection);
  roughnessFactor = mix(roughnessFactor, 0.12, tearWet);
#endif
`;
const coat = /* glsl */`
#ifdef USE_CLEARCOAT
  if (tearWet > 0.0) {
    clearcoatNormal = skinTurn(-vViewPosition, normalize(mix(normal, clearcoatNormal, 0.92)), tearRise, faceDirection);
    // Seen from the side, the far slope of the water would turn away and mirror nothing but black.
    vec3 tearView = normalize(vViewPosition);
    clearcoatNormal = normalize(clearcoatNormal + max(0.0, 0.3 - dot(clearcoatNormal, tearView)) * tearView);
  }
#endif
`;
const light = /* glsl */`
#ifdef USE_CLEARCOAT
  // Sweat may lie there already. A material with no more than a trace of a coat has none.
  float tearBare = material.clearcoat < 0.002 ? 0.0 : (1.0 - tearWet) * material.clearcoat;
  material.clearcoat = tearBare + tearWet;
  tearShare = tearWet / max(1e-4, material.clearcoat);
  material.clearcoatRoughness = mix(material.clearcoatRoughness, min(1.0, mix(0.16, 0.08, tearDeep) + 0.5 * geometryRoughness), tearShare);
  material.clearcoatF0 = mix(material.clearcoatF0, vec3(mix(mix(0.035, 0.075, tearFair), 0.04, tearDeep)), tearShare); // water, n = 1.33, which mirrors on its inside as well.
  material.clearcoatF90 = mix(material.clearcoatF90, 0.35, tearShare); // Low waves hide each other at a flat angle, so no edge turns white.
  // Little is mirrored between water and skin, which bend light alike.
  material.specularColor *= 1.0 - 0.3 * tearWet; material.specularColorBlended *= 1.0 - 0.3 * tearWet; material.specularF90 *= 1.0 - 0.3 * tearWet;
#endif
`;
// Skin mirrors its surroundings as well as water does, so an even surround must not whiten the
// film. Little but what is brighter than the average, as a window is, shows in it.
const gleam = /* glsl */`
#if defined( USE_CLEARCOAT ) && defined( USE_ENVMAP )
{
  const vec3 grey = vec3(0.2126, 0.7152, 0.0722);
  float seen = dot(clearcoatRadiance, grey), mean = RECIPROCAL_PI * dot(iblIrradiance, grey);
  clearcoatSpecularIndirect *= mix(1.0, mix(0.24, 1.0, smoothstep(1.4, 3.4, seen / max(mean, 1e-5))), tearShare);
}
#endif
`;
// Tears run over whatever else is on the skin, sweat included.
export const tearLayer = uniforms => ({ key: 'tears', over: true, uniforms, fragmentHead, colour, surface, coat, light, gleam });
