// What a press on a fingertip does to the blood under its nail. From .3 N the
// veins close and the bed fills, which is complete at 1 N. From there to 4 N the
// blood is driven out of the free end of the bed, and a pale band grows there
// while the bone keeps the rest red (Mascaro and Asada, US patent 6,236,037; Sun et
// al. 2008, IEEE Trans Biomed Eng, doi.org/10.1109/TBME.2008.925691). Only the
// blood changes, so the pigment of the person stays as it is.
import { ShaderChunk } from 'three';
import { BLOOD } from '../skin/tone.mjs';
import { edit } from '../shared/shader-edit.mjs';

const { max, min } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const f = x => Number(x).toFixed(5);

// The most by which the bed fills, the share of it that the band takes, and the
// share of its blood that leaves the band. The share of the bed is our estimate.
const FULL = .35, BAND = .3, DRAINED = .72;
// How deep the blood of the bed colours the nail: without it the pink bed of a
// fair hand would be nearly as pale as the moon.
const DEPTH = .55;

/** What `newtons` on a fingertip do to its nail: how much more blood stands in the bed, how far the band reaches and how clear it is. */
export const nailBlood = newtons => ({ red: FULL * smooth(.3, 1, newtons), band: BAND * smooth(1, 4, newtons), pale: smooth(1, 1.5, newtons) });

/**
 * Let the nails of a mesh show force. Each of `nails` has the index of its joint,
 * `bed`: the root and the free end of the bed and the middle of the nail on the
 * picture and how far the end comes back towards the sides, and how much of the
 * bed is `seen` through what covers it. Returns press(nail number, newtons).
 */
export function showForce(material, nails) {
  const count = nails.length, blood = new Float32Array(3 * count);
  const uniforms = { nailJoint: { value: nails.map(({ joint }) => joint) }, nailBed: { value: new Float32Array(nails.flatMap(({ bed }) => bed)) }, nailBlood: { value: blood } };
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    // Both hands may share one picture, so the number of the nail goes along in
    // front of the point of its place on it, which lies between 0 and 1.
    shader.vertexShader = '' + edit('nails', shader.vertexShader).replace('void main() {', `uniform float nailJoint[${count}];\nvoid main() {`).replace('#include <uv_vertex>', `#include <uv_vertex>
#ifdef USE_SKINNING
  for (int i = 1; i < ${count}; i++) if (abs(skinIndex.x - nailJoint[i]) < 0.5) vMapUv.x += float(i);
#endif`);
    shader.fragmentShader = '' + edit('nails', shader.fragmentShader).replace('void main() {', `uniform vec4 nailBed[${count}]; uniform vec3 nailBlood[${count}];\nvoid main() {`).replace('#include <map_fragment>', `
float nailNumber = floor(vMapUv.x);
vec2 nailUv = vec2(vMapUv.x - nailNumber, vMapUv.y);
${edit('nails', ShaderChunk.map_fragment).replace(/vMapUv/g, 'nailUv')}
{
  vec3 felt = nailBlood[int(nailNumber)];
  if (felt.x + felt.z > 0.0) {
    // From 0 at the free end of the bed to 1 at its root.
    vec4 bed = nailBed[int(nailNumber)];
    float aside = nailUv.x - bed.z, end = bed.y - bed.w * aside * aside, x = (end - nailUv.y) / (end - bed.x);
    float drained = ${f(DRAINED)} * felt.z * (1.0 - smoothstep(0.6 * felt.y, felt.y + 0.04, x));
    float more = (1.0 + felt.x) * (1.0 - drained) - 1.0;
    diffuseColor.rgb *= exp(-${f(DEPTH)} * more * smoothstep(-0.03, 0.02, x) * (1.0 - smoothstep(0.95, 1.05, x)) * vec3(${BLOOD.map(f)}));
  }
}`);
  };
  material.customProgramCacheKey = () => key + ':nail-force' + count;
  return (k, newtons) => {
    const { red, band, pale } = nailBlood(newtons), { seen } = nails[k];
    blood.set([seen * red, band, seen * pale], 3 * k);
  };
}
