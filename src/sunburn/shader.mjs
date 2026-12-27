// What a burn adds to the skin shader: redness and tan up to the edge of the clothes,
// skin that swells and shines, then dries, and holes with fresh skin in them.
import { ATTRIBUTES } from '../skin/fields.mjs';
import { BLOOD, MELANIN } from '../skin/tone.mjs';
import { MARKS } from '../skin/patterns.mjs';
import { REACH } from './peeling.mjs';

const f = x => Number(x).toFixed(5), v3 = list => 'vec3(' + list.map(f).join() + ')';

const vertexHead = `attribute vec4 ${ATTRIBUTES.sun}; varying vec4 vSkinSun;\n`;
const vertexBody = `vSkinSun = ${ATTRIBUTES.sun};\n`;

const fragmentHead = `
// Redness, tan, distance to the edge of the clothes in units of its softness, how burnt.
varying vec4 vSkinSun;
// Swelling, dryness, how much blood shows on this skin, and the days since it began to peel.
uniform vec4 sunState; uniform vec3 sunDead;
float sunIn = 0.0, sunHole = 0.0, sunLoose = 0.0, sunHeight = 0.0;
#ifdef SUN_PARTS
uniform sampler2DArray sunPeel; uniform vec3 sunParts[SUN_PARTS];
vec4 sunRead(vec2 at, vec2 gx, vec2 gy) {
  for (int i = 0; i < SUN_PARTS; i++) {
    vec2 q = (at - sunParts[i].xy) * sunParts[i].z;
    if (min(q.x, q.y) > 0.0 && max(q.x, q.y) < 1.0) return textureGrad(sunPeel, vec3(q, float(i)), gx * sunParts[i].z, gy * sunParts[i].z);
  }
  return vec4(0.0);
}
#endif
`;

const colour = `
{
  vec3 sunX = dFdx(vSkinPlace.xyz), sunY = dFdy(vSkinPlace.xyz);
  // Unevenness a few centimetres and a few millimetres wide.
  vec4 wide = skinTile(skinMarks, skinSides(${f(5.1 * MARKS)}, skinSeed.yzx, sunX, sunY)), near = skinTile(skinMarks, skinSides(${f(1.3 * MARKS)}, skinSeed.zxy, sunX, sunY));
  float edge = vSkinSun.z + 1.5 * (wide.z - 0.5) + 0.7 * (near.w - 0.5);
  // Clothes shift during the day, so a faint border runs along the line.
  sunIn = 0.86 * smoothstep(-1.0, 1.0, edge) + 0.14 * smoothstep(-4.5, 3.0, edge);
  float blood = vSkinSun.x * sunIn * max(0.3, 1.0 + 0.34 * (wide.w - 0.5) + 0.4 * (near.w - 0.5) + 0.24 * (wide.z - 0.5)), tan = vSkinSun.y * sunIn * (1.0 + 0.5 * (near.z - 0.5) + 0.35 * (wide.z - 0.5));
  float dry = sunState.y * sunIn * vSkinSun.w;
  #ifdef SUN_PARTS
    vec4 peel = sunRead(vMapUv, dFdx(vMapUv), dFdy(vMapUv));
    // Millimetres into a hole. The edge is torn finer than the picture can show.
    float into = peel.x * ${f(2 * REACH)} - ${f(REACH)} + 0.3 * (near.z - 0.5) + 0.2 * (near.w - 0.5);
    float soft = clamp(0.6 * fwidth(into), 0.10, 1.2);
    sunHole = smoothstep(-soft, soft, into) * step(0.002, peel.x) * smoothstep(0.0, 1.5, edge);
    // Around it the dead skin has come off its bed, and the air below makes it pale.
    sunLoose = (1.0 - sunHole) * smoothstep(-0.3 - 1.5 * peel.y, -0.05, into) * smoothstep(0.0, 1.5, edge) * smoothstep(0.02, 0.5, peel.y);
    sunHeight = 0.00006 * (1.0 - sunHole) + 0.00014 * sunLoose;
    // The skin that comes to light is new: pinker, and with the tan of the dead layers gone.
    float fresh = sunHole * peel.z;
    tan *= 1.0 - 0.45 * fresh;
    blood += 0.12 * sunState.z * fresh * (1.0 + 0.5 * (near.w - 0.5));
    dry *= 1.0 - fresh;
    // It lies in the shade of the edge.
    blood += 0.10 * smoothstep(0.8, 0.0, abs(into - 0.35)) * sunHole * peel.y;
  #endif
  diffuseColor.rgb *= exp(-tan * ${v3(MELANIN)} - blood * ${v3(BLOOD)});
  // Dead, dry skin scatters light before it reaches the colour below.
  float veil = 0.16 * dry * clamp(0.65 + 1.4 * (near.z - 0.5) + 0.5 * (wide.z - 0.5), 0.0, 1.4);
  diffuseColor.rgb = mix(diffuseColor.rgb, sunDead, clamp(veil + 0.36 * sunLoose, 0.0, 0.8));
}
`;

const surface = `
{
  float swollen = sunState.x * sunIn * vSkinSun.w, dry = sunState.y * sunIn * vSkinSun.w * (1.0 - sunHole);
  #ifdef SUN_PARTS
    normal = skinTurn(-vViewPosition, normal, clamp(vec2(dFdx(sunHeight), dFdy(sunHeight)), -0.0004, 0.0004), faceDirection);
  #endif
  // Swollen skin is tight, and new skin smooth. Both have lost some of their fine lines.
  normal = normalize(mix(normal, skinSmooth, clamp(0.45 * swollen + 0.25 * sunHole, 0.0, 0.7)));
  roughnessFactor = clamp(roughnessFactor - 0.13 * swollen - 0.05 * sunHole + 0.10 * dry + 0.2 * sunLoose, 0.22, 1.0);
}
`;

/** Add the burn to a skin shader that is ready otherwise. `parts` counts the parts of the picture of the holes. */
export function burnShader(shader, uniforms, parts) {
  Object.assign(shader.uniforms, uniforms);
  const swap = (source, chunk, text) => {
    if (!source.includes(chunk)) throw new Error('Sunburn does not fit this skin shader: ' + chunk);
    return source.replace(chunk, () => text);
  };
  shader.vertexShader = swap(swap(shader.vertexShader, '#include <skinning_pars_vertex>', vertexHead + '#include <skinning_pars_vertex>'), '#include <begin_vertex>', vertexBody + '#include <begin_vertex>');
  // After the functions of the skin, which it uses.
  let fragment = swap(shader.fragmentShader, 'void main() {', (parts ? `#define SUN_PARTS ${parts}\n` : '') + fragmentHead + 'void main() {');
  fragment = swap(fragment, '#include <roughnessmap_fragment>', colour + '#include <roughnessmap_fragment>');
  shader.fragmentShader = swap(fragment, '#include <clearcoat_normal_fragment_begin>', surface + '#include <clearcoat_normal_fragment_begin>');
}
