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
  tearRun: { value: Array.from({ length: TRACKS }, () => new Vector4()) },           // reach, width, size of the drop at the end, the whole length or 0
  tearDrop: { value: Array.from({ length: TRACKS }, () => new Vector4()) },          // where the running drop is, and its size
  tearEye: { value: new Vector4() },                                                 // centre of the left eye, then the redness
  tearNose: { value: new Vector3() },
  tearBlood: { value: new Vector3() },                                               // what the redness absorbs
});

const fragmentHead = /* glsl */`
uniform vec4 tearPath[${TRACKS * POINTS}], tearRun[${TRACKS}], tearDrop[${TRACKS}], tearEye; uniform vec3 tearNose, tearBlood;
float tearWet = 0.0, tearDamp = 0.0, tearDeep = 0.0, tearEdge = 0.0, tearGlow = 0.0; vec2 tearRise = vec2(0.0);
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
// Water laid over what is there: 'x' is the share of the way from its middle to
// its edge, 'steep' its slope at the edge and 'round' how domed it is.
void tearLay(float x, float soft, float steep, float dome, vec3 away, vec3 px, vec3 py) {
  float here = 1.0 - smoothstep(1.0 - soft, 1.0 + 0.5 * soft, x);
  if (here <= 0.0) return;
  float slope = -steep * pow(min(x, 1.0), dome);
  tearRise = mix(tearRise, slope * vec2(dot(away, px), dot(away, py)), here);
  tearEdge = mix(tearEdge, pow(min(x, 1.0), dome), here);
  tearWet = max(tearWet, here);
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
  // What a drop leaves behind it: as wide as the drop at first, then a thread that
  // dries, breaks and holds a small bead here and there.
  vec2 next = s < tearDrop[k].x && tearDrop[k].y > 1e-4 ? tearDrop[k].xy : vec2(run.x, run.z);
  float fray = tearNoise(p * 700.0) - 0.5, behind = next.x - s, old = smoothstep(0.002, 0.045, behind);
  float whole = smoothstep(0.0, 0.2, tearNoise(vec3(s * 150.0, seed, 0.0)) - mix(-0.2, 0.42, old) + 0.12 * (run.y - 1.0));
  float w = mix(0.62 * next.y, 0.00042 * mix(1.0, spread, 0.6), smoothstep(0.0, 0.014, behind)) * (0.75 + 0.5 * tearNoise(vec3(s * 260.0, seed, 3.0))) * whole;
  float cell = floor(s / 0.0085), lone = tearHash(vec3(cell, seed, 5.0)), bead = 0.0004 + 0.0004 * tearHash(vec3(cell, seed, 9.0)), from = s - (cell + 0.3 + 0.4 * lone) * 0.0085;
  if (lone < 0.45) w = max(w, sqrt(max(0.0, bead * bead - 0.4 * from * from)));
  w = (w + 0.00016 * fray * step(1e-5, w)) * smoothstep(-0.0002, 0.0008, behind);
  if (w > 0.00006) tearLay(d / w, min(0.9, pixel / w + 0.15), 0.5, 1.1, away, px, py);
  // Skin beside it stays damp.
  tearDamp = max(tearDamp, 0.6 * run.y * exp(-least / 2.2e-6) * smoothstep(-0.001, 0.006, run.x - s));
  for (int j = 0; j < 2; j++) {
    vec2 drop = j == 0 ? vec2(run.x, run.z) : tearDrop[k].xy;
    if (drop.y < 0.0001) continue;
    // Longer behind than in front, as gravity pulls it.
    float ahead = s - drop.x, r = drop.y, tall = r * (ahead > 0.0 ? 1.15 : 2.3);
    // Below the end of the way the nearest place no longer moves on.
    vec2 q = vec2(d / r, ahead / tall);
    float x = length(q) * (1.0 + 0.1 * fray);
    if (x > 1.6) continue;
    tearLay(x, min(0.9, pixel / r + 0.08), 1.1, 1.25, normalize(away * q.x + along * q.y * r / tall + 1e-6), px, py);
    tearDeep = max(tearDeep, 1.0 - smoothstep(0.75, 1.0, x));
    // The light from above comes together low in the drop.
    tearGlow = max(tearGlow, (1.0 - smoothstep(0.0, 0.6, length(q - vec2(0.0, 0.4)))) * smoothstep(0.0008, 0.0014, r));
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
    float under = max(tearWet, 0.4 * tearDamp);
    // The edge of a drop sends the light aside and looks dark.
    diffuseColor.rgb *= 1.0 - vec3(0.08, 0.09, 0.10) * under - tearWet * mix(0.10, 0.28, tearDeep) * smoothstep(0.55, 0.95, tearEdge);
    diffuseColor.rgb = min(diffuseColor.rgb * (1.0 + 0.5 * tearGlow), vec3(0.92));
  }
}
`;

// A drop gathers the light that enters it on the far side.
const surface = /* glsl */`
if (tearWet > 0.0) normal = normalize(mix(normal, skinTurn(-vViewPosition, skinSmooth, -0.55 * tearDeep * tearRise, faceDirection), 0.8 * tearDeep));
#ifndef USE_CLEARCOAT
  // The plain material has one surface, which takes the shape of the water.
  if (tearWet > 0.0) normal = skinTurn(-vViewPosition, normal, tearRise, faceDirection);
  roughnessFactor = mix(mix(roughnessFactor, 0.42, 0.5 * tearDamp), 0.12, tearWet);
#endif
`;
const coat = /* glsl */`
#ifdef USE_CLEARCOAT
  // A thin film still follows a little of the grain below it.
  clearcoatNormal = normalize(mix(mix(normal, clearcoatNormal, 0.9), clearcoatNormal, tearDeep));
  if (tearWet > 0.0) {
    clearcoatNormal = skinTurn(-vViewPosition, clearcoatNormal, tearRise, faceDirection);
    // Seen from the side, the far slope of the water would turn away and mirror nothing but black.
    vec3 tearView = normalize(vViewPosition);
    clearcoatNormal = normalize(clearcoatNormal + max(0.0, 0.3 - dot(clearcoatNormal, tearView)) * tearView);
  }
#endif
`;
const light = /* glsl */`
#ifdef USE_CLEARCOAT
  material.clearcoat = max(tearWet, 0.45 * tearDamp);
  material.clearcoatRoughness = min(1.0, mix(0.42, 0.07, tearWet) + 0.5 * geometryRoughness);
  material.clearcoatF0 = vec3(0.02 + 0.02 * tearDeep); // water, n = 1.33. A drop mirrors on its inside as well.
  // Little is mirrored between water and skin, which bend light alike.
  material.specularColor *= 1.0 - 0.3 * tearWet; material.specularColorBlended *= 1.0 - 0.3 * tearWet; material.specularF90 *= 1.0 - 0.3 * tearWet;
#endif
`;
// Skin mirrors its surroundings as well as water does, so an even surround must not whiten the
// film. Only what is brighter than the average, as a window is, shows in it.
const gleam = /* glsl */`
#if defined( USE_CLEARCOAT ) && defined( USE_ENVMAP )
{
  const vec3 grey = vec3(0.2126, 0.7152, 0.0722);
  float seen = dot(clearcoatRadiance, grey), mean = RECIPROCAL_PI * dot(iblIrradiance, grey);
  clearcoatSpecularIndirect *= smoothstep(1.15, 2.2, seen / max(mean, 1e-5));
}
#endif
`;
export const tearLayer = uniforms => ({ key: 'tears', uniforms, fragmentHead, colour, surface, coat, light, gleam });
