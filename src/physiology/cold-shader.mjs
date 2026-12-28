// Cold skin, drawn without a picture. The goose bumps follow from the place on the
// resting body, so each stays at its hair when the skin moves.
//
// Hairs stand 2 to 2.6 mm apart on arms and legs (14 to 32 follicles per cm2, Otberg
// et al. 2004, J Invest Dermatol 122:14). The muscle at each pulls up a mound about 2 mm
// wide and a few tenths high, with a small dip where the hair comes out.
import { BLOOD } from '../skin/tone.mjs';
import { coldReader } from './cold-map.mjs';

const { exp } = Math;
const f = x => Number(x).toFixed(5), v3 = list => 'vec3(' + list.map(f).join() + ')';
const CELL = .00235, WIDE = .00112, HIGH = .00033;

// What blood without oxygen absorbs on top of what BLOOD does: more red, less blue
// (molar extinction near 610, 550 and 465 nm, S. Prahl, omlc.org/spectra/hemoglobin).
const SPENT = [.5, .24, -.2];
// Most blood that closed vessels take from the skin, that then stands in it, and the share of
// the red that stays away while it does.
const LOST = .24, POOLED = .85, LEFT = .65;

/** How well the loss of blood shows under this much melanin. */
export const lossSeen = melanin => .42 + .58 * exp(-.5 * melanin);

/** What cold does to a colour, per channel, where it shows fully: the same sum as in the shader. */
export const chill = (pallor, cyanosis, melanin, ends) => BLOOD.map((oxygen, k) => exp(ends * lossSeen(melanin) * (LOST * pallor * (1 - (1 - LEFT) * cyanosis) * oxygen - POOLED * cyanosis * (SPENT[k] + .15 * oxygen))));

/**
 * The layer for `skin.extend`, on top of the one of the zones. `skinCold` holds goose bumps, pallor, cyanosis and the
 * melanin of the person, `skinColdSeen` how well the loss of blood shows on the body and on palms, soles and lips.
 */
export const coldLayer = uniforms => ({
  key: 'cold', uniforms,
  // Its three numbers travel where the vectors of the skin have room: the ends beside the marks, the bumps behind the
  // colour, and how bare palms and soles are above the greatest distance to the lips. Lips have no bumps and no
  // skin with bumps beside them, so there the number behind the colour is how bare they are, below zero.
  vertexBody: `{
  float bare = ${coldReader('bare')};
  bool face = zoneShare(0) + zoneShare(1) > 0.5;
  vSkinMark.y = ${coldReader('ends')};
  vColor.a = ${coldReader('bumps')} - (face ? bare : 0.0);
  if (!face) vSkinSite.w += bare;
}
`,
  fragmentHead: `
uniform float skinCold[4]; uniform vec2 skinColdSeen;
vec2 coldRise = vec2(0.0); float coldLost = 0.0, coldTop = 0.0;
vec3 coldChance(ivec2 cell, int k) {
  uvec3 v = uvec3(cell, k) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v >> 8u) / 16777215.0;
}
// Mounds on one side of the body. 'q' is the place there, 'qx' and 'qy' its change to the next pixels.
void coldBumps(vec2 q, vec2 qx, vec2 qy, float amount, int k, float seen) {
  // Rows of hairs lean, and every other one is shifted, as follicles stand in life.
  vec2 at = mat2(0.94, 0.34, -0.34, 0.94) * q / ${f(CELL)};
  vec2 near = floor(at - 0.5);
  for (int j = 0; j < 4; j++) {
    vec2 cell = near + vec2(j & 1, j >> 1);
    vec3 c = coldChance(ivec2(cell), k);
    vec2 d = at - cell - 0.5 - 0.64 * (c.xy - 0.5), way = c.yz - 0.5;
    // The hair leaves at a slant, so a mound is longer that way and steeper behind.
    d += 0.5 * d * dot(d, way);
    float r = ${f(WIDE / CELL)} * mix(0.76, 1.0, fract(7.0 * c.z)), t = dot(d, d) / (r * r);
    // Some hairs hardly rise, and in mild cold most don't yet.
    float own = amount * smoothstep(0.0, 0.5, amount * 1.6 - 0.8 * fract(11.0 * c.x)) * mix(0.5, 0.95, fract(5.0 * c.y)) * (1.0 - 0.3 * smoothstep(1.2, 2.8, skinCold[3]));
    if (t >= 1.0) continue;
    float side = 1.0 - t, top = side * side, pit = 0.2 * exp(-t * 26.0);
    // The slope of (1 - t)^2 less the dip, back from the turned grid.
    vec2 slope = own * seen * ${f(HIGH / CELL)} * d / (r * r) * (-4.0 * side + 2.0 * 26.0 * pit);
    slope = slope * mat2(0.94, 0.34, -0.34, 0.94);
    coldRise += vec2(dot(slope, qx), dot(slope, qy));
    coldTop = max(coldTop, seen * own * (top - pit));
  }
}
`,
  colour: `
{
  // Neighbouring pixels are compared out here, before any branch.
  vec3 px = dFdx(vSkinPlace.xyz), py = dFdy(vSkinPlace.xyz);
  float pixel = max(length(px), length(py)), bumps = skinCold[0] * max(0.0, vColor.a), seen = 1.0 - smoothstep(0.00045, 0.0013, pixel);
  // Bumps, and the dusk below, gather in faint patches of a few centimetres.
  vec4 patches = skinMarks(skinSides(0.04500, skinSeed.yzx, px, py));
  bumps *= clamp(0.92 + 0.4 * (patches.z - 0.5), 0.6, 1.0);
  if (bumps > 0.01) {
    coldLost = bumps * (1.0 - seen);
    if (seen > 0.0) {
      vec3 p = vSkinPlace.xyz + 0.05 * skinSeed, side = vec3(vSkinCrease.w, vSkinPlace.w, vSkinMark.w), n = abs(side) / max(1e-6, length(side));
      // The side that faces the skin most, and the next one where the two are close.
      vec3 w = max(vec3(0.0), n - max(max(min(n.x, n.y), min(n.y, n.z)), min(n.x, n.z)) + 0.05);
      w /= w.x + w.y + w.z;
      if (w.x > 0.02) coldBumps(p.yz, px.yz, py.yz, bumps * w.x, side.x > 0.0 ? 11 : 12, seen);
      if (w.y > 0.02) coldBumps(p.zx, px.zx, py.zx, bumps * w.y, side.y > 0.0 ? 13 : 14, seen);
      if (w.z > 0.02) coldBumps(p.xy, px.xy, py.xy, bumps * w.z, side.z > 0.0 ? 15 : 16, seen);
    }
  }
  float ends = vSkinMark.y, lips = max(0.0, -vColor.a), shows = mix(skinColdSeen.x, skinColdSeen.y, max(vSkinSite.w - 99.0, 0.8 * lips)), pale = skinCold[1], blue = skinCold[2];
  // The whole skin pales a little, and dusk gathers at the ends.
  float dusk = blue * smoothstep(0.08, 0.95, ends + 0.3 * (patches.w - 0.5) * smoothstep(0.02, 0.4, ends));
  float lost = pale * (0.3 + 0.7 * ends) * (1.0 - ${f(1 - LEFT)} * dusk);
  diffuseColor.rgb *= exp(shows * (${f(LOST)} * lost * ${v3(BLOOD)} - ${f(POOLED)} * dusk * (${v3(SPENT)} + 0.15 * ${v3(BLOOD)})));
  // Stretched over a bump, the skin holds less blood. Light from all around reaches less into the dips between.
  diffuseColor.rgb *= exp(0.05 * coldTop * shows * ${v3(BLOOD)}) * (1.0 - 0.09 * bumps * seen * (1.0 - smoothstep(0.0, 0.45, coldTop)));
  // Cold skin is dry. Under much melanin that and the missing blood turn it ashen.
  float ash = 0.34 * (1.0 - exp(-0.8 * skinCold[3])) * pale * (0.25 + 0.75 * ends) * (1.0 - 0.6 * lips);
  float grey = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.06, 1.04, 1.07) * grey, ash);
}
`,
  surface: `
{
  // Light that spreads in the skin rounds small relief off, so half of it goes into that.
  normal = skinTurn(-vViewPosition, normal, coldRise, faceDirection);
  skinSmooth = skinTurn(-vViewPosition, skinSmooth, 0.75 * coldRise, faceDirection);
  roughnessFactor = sqrt(min(1.0, roughnessFactor * roughnessFactor + 0.03 * coldLost ));
}
`,
});
