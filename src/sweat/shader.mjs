// Sweat on skin, drawn without a picture: everything follows from the place on the
// resting body, so drops keep to their spot when the skin moves.
//
// A film of water fills the pores and gives the skin a second, sharper highlight. It
// reflects 2 % of the light from straight ahead (index 1.33) on any skin, which is why
// sweat shows as bright points on dark skin and as a dewy gleam on fair skin. More of it
// gathers in beads, and past what beads can hold it runs down in threads that wind from
// side to side, stop and go on.
import { OUTPUT, GATHER, ARM, ZONES } from '../skin/zones.mjs';

const COUNT = ZONES.length;

const vertexHead = `
uniform float skinSweat[${COUNT}], skinGlaze[${COUNT}]; uniform float skinRunning;
`;
// `vSkinMoist.x`: Lips, lids and ears hardly sweat, but what runs over them leaves a film.
// `vSkinMoist.w`: Threads on an arm run along it. The sign tells them from those on the body, and none cross between.
const vertexBody = `
{
  float wet = 0.0, glaze = 0.0;
  for (int z = 0; z < ${COUNT}; z++) {
    float share = zoneShare(z);
    wet += skinSweat[z] * share;
    glaze += skinGlaze[z] * share;
  }
  float own = clamp(1.15 * zoneShare(${OUTPUT}) + 0.04, 0.0, 1.0);
  vSkinMoist.x = max(glaze * min(1.0, own + 0.35), smoothstep(0.0, 0.75, wet * max(0.38, own)));
  vSkinMoist.y = wet * own;
  vSkinMoist.w = skinRunning * smoothstep(0.42, 1.0, wet) * zoneShare(${GATHER}) * (1.0 - 2.0 * zoneShare(${ARM}));
}
`;

// `skinDrops`: How many beads and threads, the seconds that threads have run; the way of the left arm
// `sweatFacing`: The far side of a drop is out of sight. Turned away from the eye it would mirror like glass and show as a dark slit.
// `sweatBeads`: One bead at most in every cell of a loose grid. 'q' is the place on one side of the body in metres, 'qx' and 'qy' its change to the
// next pixels, 'radius' the smallest and the largest as part of a cell. Small beads are shallow, so they glint only near the light they mirror.
// Skin pins the edge of a bead unevenly.
// `slope`: Flat on top and steep at the edge, so its middle keeps the gleam of the skin around it.
// `sweatRuns`: 'q' is across and down, in metres.
// `age`: A drop waits until more joins it, then slips on.
// `width`: Behind the drop the thread stays, narrower the older it is, and at last it breaks.
// Where a bead stands in its way, the thread has run into it.
// `b.y`: The drop at the head hangs: flat above, full below.
const fragmentHead = `
uniform vec3 skinDrops, skinArm;
float sweatCoat = 0.0, sweatRough = 0.3; vec3 sweatNormal;
vec2 dropRise = vec2(0.0); float dropCover = 0.0, dropRing = 0.0, dropTurn = 0.0, dropLost = 0.0, dropBody = 0.0, dropLit = 0.0, runCover = 0.0, runNear = 0.0;

vec3 sweatChance(ivec2 cell, int k) {
  uvec3 v = uvec3(cell, k) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v >> 8u) / 16777215.0;
}
vec3 sweatFacing(vec3 n) {
  vec3 eye = normalize(vViewPosition);
  return normalize(n + eye * max(0.0, 0.42 - dot(n, eye)));
}
float sweatWave(float x, int k) {
  float i = floor(x), t = x - i;
  return 2.0 * mix(sweatChance(ivec2(int(i), 0), k).x, sweatChance(ivec2(int(i) + 1, 0), k).x, t * t * (3.0 - 2.0 * t)) - 1.0;
}
void sweatBeads(vec2 q, vec2 qx, vec2 qy, float share, float cell, float many, vec2 radius, float steep, int k, float pixel) {
  vec2 at = q / cell;
  ivec2 id = ivec2(floor(at));
  vec3 c = sweatChance(id, k), e = sweatChance(id, k + 1);
  if (c.z > many * smoothstep(0.2 + 0.35 * e.z, 0.32 + 0.35 * e.z, share)) return;
  float r = cell * mix(radius.x, radius.y, e.x * e.x), soft = pixel / r, seen = 1.0 - smoothstep(0.8, 2.2, soft);
  dropLost = max(dropLost, (1.0 - seen) * many);
  vec2 d = (fract(at) - 0.5) * cell - (c.xy - 0.5) * (cell - 2.4 * r);
  d += 0.13 * r * vec2(sin(2.6 * d.y / r + 6.2832 * e.y), sin(2.2 * d.x / r + 6.2832 * c.x));
  float t = length(d) / r;
  if (t >= 1.0 || seen <= 0.0) return;
  vec2 slope = -steep * seen * mix(0.4, 1.0, t * t) * d / r;
  dropRise += vec2(dot(slope, qx), dot(slope, qy));
  float edge = seen * smoothstep(1.0, max(0.0, 1.0 - 2.0 * soft), t);
  dropCover = max(dropCover, edge);
  dropRing = max(dropRing, edge * t * t * t);
  dropTurn = max(dropTurn, steep * soft); dropBody = max(dropBody, edge * smoothstep(0.35, 0.62, steep));
}
void sweatRuns(vec2 q, vec2 qx, vec2 qy, float share, float amount, int k, float pixel) {
  const float WIDE = 0.0135;
  float lane = floor(q.x / WIDE);
  vec3 c = sweatChance(ivec2(int(lane), k), 71);
  float span = mix(0.055, 0.15, c.y), down = q.y / span + 9.0 * c.x, part = floor(down), y = down - part;
  vec3 e = sweatChance(ivec2(int(lane), int(part)), k + 73);
  if (e.z > amount * smoothstep(0.3 + 0.3 * c.z, 0.45 + 0.3 * c.z, share)) return;
  float age = fract(e.x + skinDrops.z * mix(0.02, 0.07, e.y)), head = 0.06 + 0.94 * (age + 0.036 * sin(26.0 * age)), left = 1.0 - smoothstep(0.86, 1.0, age);
  float bend = 0.62 * sweatWave(q.y / 0.019 + 40.0 * e.x, k + 5) + 0.38 * sweatWave(q.y / 0.0072 + 90.0 * e.y, k + 6);
  float d = q.x - (lane + 0.5 + 0.2 * bend) * WIDE, wave = sweatWave(q.y / 0.0036 + 50.0 * e.x, k + 7);
  float width = mix(0.0006, 0.0014, e.y) * (0.85 + 0.42 * wave) * smoothstep(0.0, 0.1, y) * left, tip = (head - y) * span, ball = mix(0.0014, 0.0022, e.y) * left;
  width *= mix(1.4, 0.6, smoothstep(0.0, 0.05, tip));
  float behind = smoothstep(-0.0006, 0.0006, tip) * smoothstep(-0.8, -0.2, wave + 1.0 - 1.1 * smoothstep(0.015, 0.07, tip));
  float s = d / max(1e-5, width), soft = pixel / max(1e-5, width), seen = 1.0 - smoothstep(0.6, 1.8, soft);
  runNear = max(runNear, behind * exp(-d * d / 6.0e-6) * smoothstep(0.0, 0.1, y) * left);
  if (behind > 0.0 && abs(s) < 1.0 && dropCover < 0.3) {
    vec2 slope = vec2(-0.17 * seen * behind * mix(0.4, 1.0, s * s) * s, 0.0);
    dropRise = vec2(dot(slope, qx), dot(slope, qy));
    float edge = seen * behind * smoothstep(1.0, max(0.0, 1.0 - 2.0 * soft), abs(s));
    runCover = max(runCover, edge);
    dropRing = max(0.7 * dropRing, 0.4 * edge * s * s);
    dropTurn = max(dropTurn, 0.17 * soft);
  }
  vec2 b = vec2(d, (y - head) * span) / vec2(ball, 1.45 * ball);
  b.y += 0.25 * (1.0 - b.y * b.y) * step(abs(b.y), 1.0);
  float t = length(b);
  soft = pixel / ball; seen = 1.0 - smoothstep(0.8, 2.2, soft);
  if (t < 1.0 && seen > 0.0) {
    vec2 slope = -seen * mix(0.4, 1.0, t * t) * b;
    dropRise = vec2(dot(slope, qx), dot(slope, qy));
    float edge = seen * smoothstep(1.0, max(0.0, 1.0 - 2.0 * soft), t);
    dropCover = max(dropCover, edge);
    dropRing = edge * t * t * t;
    dropTurn = max(dropTurn, soft); dropBody = max(dropBody, edge);
  }
}
`;

// `px`: Neighbouring pixels are compared out here, before any branch.
// `uneven`: Glands differ from spot to spot, so beads stand thick in one place and thin in the next.
// `sweatBeads`: Each grid lies at an angle of its own, so that no rows show.
// `running`: Water stands on what lies flat and runs where the skin is steep.
// `drops`: A thread is a thin layer that lies in the pores like the film does. As smooth as a drop it would cut a dark slit into the gleam.
// `dropLit`: The upper edge of a bead catches the light.
// `diffuseColor.rgb`: Water shows a little more of the colour below, since less light turns back at the surface.
// `patchy`: Beads too small to see still scatter the gleam into a broad, bright sheen.
// `tiny`: Without a coat of their own, beads of a pixel or two would glitter, so they melt into the film.
// A dull film would spread its gleam all over dark skin and turn it ashen.
// `normal`: It lies level over small relief, or the gleam would break into pale patches along every vein.
// `normal`: A bead gathers the light on the side away from the lamp.
const surface = `
{
  vec3 px = dFdx(vSkinPlace.xyz), py = dFdy(vSkinPlace.xyz);
  float pixel = max(length(px), length(py)), film = vSkinMoist.x, wet = vSkinMoist.y;
  if (film > 0.002) {
    vec3 place = vSkinPlace.xyz + 0.05 * skinSeed, side = vec3(vSkinCrease.w, vSkinPlace.w, vSkinMark.w);
    if (wet > 0.05) {
      vec3 n = abs(side) / max(1e-6, length(side)), w = max(vec3(0.0), n - 0.42);
      w /= max(1e-6, w.x + w.y + w.z);
      float uneven = clamp(1.0 + 1.5 * skinPatch, 0.35, 1.5), full = smoothstep(0.75, 1.0, wet);
      vec3 many = skinDrops.x * uneven * vec3(1.15 * smoothstep(0.06, 0.38, wet) * (1.0 - 0.4 * full), 1.1 * smoothstep(0.12, 0.6, wet), 0.7 * smoothstep(0.45, 0.95, wet));
      for (int axis = 0; axis < 3; axis++) if (w[axis] > 0.2) {
        vec2 q = skinOnto(place, axis), qx = skinOnto(px, axis), qy = skinOnto(py, axis);
        int k = 10 * axis;
        sweatBeads(mat2(0.921, 0.389, -0.389, 0.921) * q, mat2(0.921, 0.389, -0.389, 0.921) * qx, mat2(0.921, 0.389, -0.389, 0.921) * qy, w[axis], 0.0013, many.x, vec2(0.10, 0.30), 0.26, k + 1, pixel);
        sweatBeads(mat2(0.755, -0.656, 0.656, 0.755) * q, mat2(0.755, -0.656, 0.656, 0.755) * qx, mat2(0.755, -0.656, 0.656, 0.755) * qy, w[axis], 0.0029, many.y, vec2(0.10, 0.29), 0.42, k + 3, pixel);
        sweatBeads(mat2(0.985, 0.174, -0.174, 0.985) * q, mat2(0.985, 0.174, -0.174, 0.985) * qx, mat2(0.985, 0.174, -0.174, 0.985) * qy, w[axis], 0.0068, many.z, vec2(0.12, 0.25), 0.62, k + 5, pixel);
      }
    }
    float running = abs(vSkinMoist.w) * skinDrops.y;
    if (running > 0.02) {
      vec3 down = vec3(0.0, -1.0, 0.0), out1 = vec3(1.0, 0.0, 0.0), out2 = vec3(0.0, 0.0, 1.0);
      if (vSkinMoist.w < 0.0) {
        down = vec3(skinArm.x * sign(vSkinPlace.x), skinArm.yz);
        out1 = normalize(cross(down, out2)); out2 = cross(out1, down);
      }
      vec2 w = abs(vec2(dot(side, out2), dot(side, out1)));
      float level = length(w) / max(1e-6, length(side));
      w *= w; w /= max(1e-6, w.x + w.y);
      running *= smoothstep(0.35, 0.7, level);
      if (w.x > 0.3) sweatRuns(vec2(dot(place, out1), dot(place, down)), vec2(dot(px, out1), dot(px, down)), vec2(dot(py, out1), dot(py, down)), w.x, running, 31, pixel);
      if (w.y > 0.3) sweatRuns(vec2(dot(place, out2), dot(place, down)), vec2(dot(px, out2), dot(px, down)), vec2(dot(py, out2), dot(py, down)), w.y, running, vSkinPlace.x > 0.0 ? 47 : 59, pixel);
    }
  }
  float drops = max(dropCover, runCover), thread = clamp(runCover - dropCover, 0.0, 1.0);
  vec3 dome = sweatFacing(skinTurn(-vViewPosition, skinSmooth, dropRise, faceDirection)), lens = skinTurn(-vViewPosition, normal, -0.22 * dropRise, faceDirection);
  sweatNormal = normal;
  dropLit = smoothstep(0.0, 0.8, dot(normalize(dome - skinSmooth + 1e-5), (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  if (film > 0.002) {
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.935, 0.905, 0.89), 0.8 * film) * (1.0 - (0.03 + 0.09 * dropBody + 0.12 * (1.0 - dropLit)) * dropRing * (1.0 - smoothstep(0.3, 1.0, dropTurn)));
    roughnessFactor = mix(roughnessFactor, max(0.27, 0.74 * roughnessFactor), film);
    float patchy = clamp(film * (0.55 + 1.4 * skinPatch + 0.25 * dropLost) + 0.8 * runNear * film, 0.0, 1.0);
    sweatCoat = max(drops, patchy) * (1.0 - 0.75 * vSkinMark.z);
    sweatRough = mix(mix(0.4, 0.23, film) + 0.08 * dropLost, sqrt(0.015 + 0.1 * dropTurn * dropTurn), smoothstep(0.0, 0.6, drops) * (1.0 - 0.8 * thread));
    sweatNormal = normalize(mix(normalize(mix(skinSmooth, normal, 0.95 - 0.25 * film)), dome, smoothstep(0.0, 0.4, drops) * (1.0 - 0.8 * thread)));
    float tiny = 0.0;
    #if ! defined( USE_CLEARCOAT ) || ! defined( PHYSICAL )
      tiny = 0.9 * smoothstep(0.08, 0.25, dropTurn);
      float dark = smoothstep(0.0, 0.5, film) * smoothstep(0.0, 0.8, skinWet.w / 0.028) * (1.0 - drops * (1.0 - tiny));
      roughnessFactor = mix(mix(roughnessFactor, max(sweatRough, 0.34 * tiny), 0.8 * sweatCoat), 0.25, 0.8 * dark);
      normal = normalize(mix(normal, nonPerturbedNormal, 0.6 * dark));
    #endif
    normal = normalize(mix(normal, lens, smoothstep(0.0, 0.4, drops) * (1.0 - tiny)));
    #if ! defined( USE_CLEARCOAT ) || ! defined( PHYSICAL )
      normal = normalize(mix(normal, dome, drops * mix(0.6, 0.25, thread) * (1.0 - tiny)));
    #endif
  }
}
`;

export const sweatLayer = uniforms => ({
  key: 'sweat', uniforms, vertexHead, vertexBody, fragmentHead, surface,
  coat: `
#if defined( USE_CLEARCOAT ) && defined( PHYSICAL )
  clearcoatNormal = sweatNormal;
#endif
`,
  // `material.clearcoat`: A bead also gathers what enters it and sends a part back from its far side.
  // `material.clearcoatF90`: Pores and creases break the film up, so seen from the side it mirrors far less than still water. Under much melanin
  // little light comes back from below, and all that it mirrors would lie on the skin as a grey veil.
  // `material.specularColor`: Skin under water hardly mirrors: the two bend light almost alike.
  // `sweatDark`: Skin without a coat of its own mirrors as little as water does where it is wet, least under much melanin.
  // `sweatFilm`: A bead gleams at its rim, or it would show as a brown dot. Its flat middle does so little, or it would lie there as a pale flake in
  // the shade.
  light: `
#if defined( USE_CLEARCOAT ) && defined( PHYSICAL )
  material.clearcoat = sweatCoat; material.clearcoatRoughness = clamp(sweatRough, 0.07, 1.0);
  material.clearcoatF0 = vec3(mix(0.0201, 0.05, dropBody));
  material.clearcoatF90 = mix(mix(0.55, 0.06, smoothstep(0.0, 0.8, skinWet.w / 0.028)), 1.0, dropCover);
  material.specularColor *= 1.0 - 0.8 * sweatCoat; material.specularColorBlended *= 1.0 - 0.8 * sweatCoat; material.specularF90 *= 1.0 - 0.8 * sweatCoat;
#else
  float sweatDark = smoothstep(0.0, 0.8, skinWet.w / 0.028), sweatWet = smoothstep(0.0, 0.5, vSkinMoist.x), sweatBead = dropCover * (1.0 - 0.9 * smoothstep(0.08, 0.25, dropTurn));
  vec3 sweatFilm = mix(vec3(0.034), vec3(0.015, 0.0125, 0.011), sweatDark), sweatGlint = vec3(mix(mix(0.05, 0.012, sweatDark), mix(0.13, 0.3 * dropLit + 0.02, sweatDark), dropRing));
  material.specularColor = mix(mix(material.specularColor, sweatFilm, sweatWet), sweatGlint, sweatBead); material.specularColorBlended = mix(mix(material.specularColorBlended, sweatFilm, sweatWet), sweatGlint, sweatBead);
  material.specularF90 = mix(mix(1.0, mix(0.55, 0.06, sweatDark), sweatWet), mix(0.6, 0.3, sweatDark), sweatBead);
#endif
`,
  // The clear coat of the material becomes the water. Without a trace of it three.js leaves it out.
  prepare(mesh, zones, material) {
    uniforms.skinArm.value.copy(zones.axis);
    if (material.isMeshPhysicalMaterial) material.clearcoat = Math.max(material.clearcoat, .001);
  },
});
