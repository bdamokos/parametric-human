// How much of its surroundings a point of the hand can see past the digits and
// the palm. Every link counts as a capsule on its bone, so a closed hand is
// dark inside and fingers shade each other at any pose, without a bake.
import { Matrix4, Vector3 } from 'three';
import { DIGITS } from '../shared/hand-model.mjs';
import { edit } from '../shared/shader-edit.mjs';

// Radii in millimetres on a reference hand, from the knuckle outwards.
const RADII = [[12, 9.5, 8.5], [9, 8, 7], [9, 8, 7], [8.5, 7.5, 6.5], [7.5, 6.5, 5.8]];
// `MIDDLE` is the link of the middle knuckle, `APART` the metres between two of
// them from which neither hand shades the other.
const PALM = 10, LINKS = 19, MIDDLE = 7, APART = .3;

const fragmentHead = /* glsl */`
uniform vec4 handLinks[${4 * LINKS}];
uniform bool handsMeet;
float handOcclusion(vec3 p, vec3 n, int first) {
  float open = 1.0;
  for (int i = first; i < first + ${LINKS}; i++) {
    vec4 a = handLinks[2 * i];
    vec3 b = handLinks[2 * i + 1].xyz, way = p - a.xyz;
    float along = clamp(dot(way, b) * handLinks[2 * i + 1].w, 0.0, 1.0);
    vec3 to = b * along - way;
    float d = length(to);
    // The share of the sky behind a long cylinder is r / d, weighted by the cosine.
    // Skin closer than its radius belongs to the link itself.
    open *= 1.0 - 0.9 * min(1.0, a.w / d) * max(0.0, dot(n, to) / d) * smoothstep(9.0, 3.0, d / a.w) * smoothstep(0.5, 0.9, d / a.w);
  }
  return open;
}
float handOcclusion(vec3 p, vec3 n) {
  int own = distance(p, handLinks[${2 * MIDDLE}].xyz) < distance(p, handLinks[${2 * (LINKS + MIDDLE)}].xyz) ? 0 : ${LINKS};
  float open = handOcclusion(p, n, own);
  return handsMeet ? open * handOcclusion(p, n, ${LINKS} - own) : open;
}
`;
// Light that bounces between skin keeps creases red instead of grey. Jimenez
// et al. 2016, Practical Realtime Strategies for Accurate Indirect Occlusion.
const fragmentBody = part => /* glsl */`
if (${part} > 0.0) {
  float open = mix(1.0, handOcclusion(-vViewPosition, normal), ${part});
  vec3 tint = diffuseColor.rgb;
  vec3 bounce = max(vec3(open), ((open * (2.0404 * tint - 0.3324) - 4.7951 * tint + 0.6417) * open + 2.7552 * tint + 0.6903) * open);
  reflectedLight.indirectDiffuse *= bounce;
  reflectedLight.indirectSpecular *= open * open;
  // Lamps without a shadow map must not reach into a closed fist either.
  float reached = smoothstep(0.02, 0.35, open), shine = smoothstep(0.1, 0.7, open);
  reflectedLight.directDiffuse *= mix(bounce, vec3(1.0), reached);
  reflectedLight.directSpecular *= shine;
  #ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect *= open * open;
    clearcoatSpecularDirect *= shine;
  #endif
  #ifdef USE_SHEEN
    sheenSpecularIndirect *= open * open;
    sheenSpecularDirect *= shine;
  #endif
}
`;

// `models` are the two hand models of a figure, `unit` the length of a
// millimetre on them. `occlude` adds the shading to a
// material, `part` is the share of the hand in it.
export function createHandOcclusion(models, unit) {
  const links = models.flatMap(model => DIGITS.flatMap((digit, d) => {
    const chain = model.digits[digit].filter(h => !h.name.endsWith('_metacarpal')).map(h => h.bone);
    const own = chain.map((bone, k) => ({ bone, to: chain[k + 1], radius: RADII[d][k] }));
    return d ? [...own, { bone: chain[0], palm: model.hand, radius: PALM }] : own;
  }));
  const value = new Float32Array(16 * LINKS), meet = { value: false }, a = new Vector3(), b = new Vector3(), at = new Vector3(), view = new Matrix4();
  const size = ({ hand }) => at.setFromMatrixColumn(hand.matrixWorld, 1).length();
  function update(camera) {
    view.copy(camera.matrixWorldInverse);
    links.forEach(({ bone, to, palm, radius }, i) => {
      a.setFromMatrixPosition(bone.matrixWorld);
      const long = at.setFromMatrixColumn(bone.matrixWorld, 1).length();
      if (palm) b.setFromMatrixPosition(palm.matrixWorld).lerp(a, .25);
      else if (to) b.setFromMatrixPosition(to.matrixWorld);
      // The last link ends a radius short of the fingertip.
      else b.copy(a).addScaledVector(at.normalize(), long * unit * (25 - radius));
      a.applyMatrix4(view);
      b.applyMatrix4(view).sub(a);
      a.toArray(value, 8 * i);
      value[8 * i + 3] = radius * unit * long;
      b.toArray(value, 8 * i + 4);
      value[8 * i + 7] = 1 / b.lengthSq();
    });
    meet.value = a.fromArray(value, 8 * MIDDLE).distanceTo(b.fromArray(value, 8 * (LINKS + MIDDLE))) < APART * size(models[0]);
  }
  return {
    occlude(material, part = '1.0') {
      const before = material.onBeforeCompile, key = material.customProgramCacheKey(), draw = material.onBeforeRender;
      material.onBeforeCompile = (shader, renderer) => {
        before.call(material, shader, renderer);
        shader.uniforms.handLinks = { value };
        shader.uniforms.handsMeet = meet;
        shader.fragmentShader = '' + edit('hands', shader.fragmentShader)
          .replace('void main() {', fragmentHead + 'void main() {')
          .replace('#include <aomap_fragment>', '#include <aomap_fragment>' + fragmentBody(part));
      };
      material.customProgramCacheKey = () => key + ':closed-hands';
      material.onBeforeRender = (renderer, scene, camera, ...rest) => {
        draw.call(material, renderer, scene, camera, ...rest);
        update(camera);
      };
    },
  };
}
