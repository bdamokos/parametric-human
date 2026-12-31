// What a crown looks like up close, drawn in its own millimetres: the clear edge
// of an incisor with the lobes of dentine behind it, fine cracks,
// dentine that wear has laid bare, and fillings.
import { BufferAttribute, Vector3 } from 'three';
import { edit } from '../../shared/shader-edit.mjs';

const MM = 1000;
const FRONT = { central: 1, lateral: 1, canine: .4 };
export const FILLED = { amalgam: 1, composite: 2 };

/**
 * Two attributes in the frame of each crown. `crownAt`: distance from its middle
 * (away from the midline), from the edge and towards the lip in mm, and the kind
 * of filling. `crownOf`: half its width, its height, how much of an incisor it is
 * and a number of its own from 0 to 1.
 */
export function crownAttributes(crowns, points, count, seeds, fillings) {
  const at = new Float32Array(4 * count), of = new Float32Array(4 * count), p = new Vector3();
  crowns.forEach((crown, k) => {
    const filled = fillings.find(({ tooth }) => tooth === crown.number);
    for (let i = crown.first; i < crown.first + crown.count; i++) {
      p.fromArray(points, 3 * i).sub(crown.centre);
      at.set([p.dot(crown.along) * MM, (p.dot(crown.up) + crown.height / 2) * MM, p.dot(crown.out) * MM, filled ? FILLED[filled.material] : 0], 4 * i);
      of.set([crown.width * MM / 2, crown.height * MM, FRONT[crown.kind] ?? 0, seeds[k]], 4 * i);
    }
  });
  return { crownAt: new BufferAttribute(at, 4), crownOf: new BufferAttribute(of, 4) };
}

const head = /* glsl */`
varying vec4 vCrownAt; varying vec4 vCrownOf;
uniform vec3 crownAge; // detail of enamel, share of the years, wear in mm
float crownMetal, crownRough;
float crownWave(float a) { return sin(a) + 0.5 * sin(2.3 * a + 1.7) + 0.25 * sin(5.1 * a + 4.0); }
`;

const colour = /* glsl */`
{
  float x = vCrownAt.x, h = vCrownAt.y, o = vCrownAt.z, seed = vCrownOf.w, front = vCrownOf.z, u = x / vCrownOf.x;
  float fine = max(fwidth(x), 1e-4), wide = max(fwidth(h), 1e-4), lip = smoothstep(-0.2, 0.8, o);
  float detail = crownAge.x, old = crownAge.y, worn = crownAge.z;
  crownMetal = 0.0; crownRough = 0.0;
  // Enamel alone forms the edge. It lets the dark of the mouth through, bluish,
  // up to where the three lobes of the dentine end. Wear takes this rim away.
  float lobes = 0.5 + 0.5 * cos(9.42 * u + 0.6 * (seed - 0.5)), reach = mix(2.1, 1.35, lobes) + 0.35 * crownWave(2.0 * u + 20.0 * seed) * 0.4;
  reach = max(0.25, reach * (1.0 - 0.55 * old) );
  float up = h - worn, clear = front * (1.0 - smoothstep(0.45 * reach, 1.3 * reach, up));
  clear = max(clear, 0.55 * front * smoothstep(0.74, 0.98, abs(u)) * (1.0 - smoothstep(3.0, 6.5, h)));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.77, 0.82, 0.87), 0.75 * detail * clear);
  // Light caught in the very edge draws a pale line round it.
  float halo = front * lip * exp(-pow((up - 0.12) / 0.17, 2.0)) * (1.0 - 0.8 * old);
  diffuseColor.rgb *= 1.0 + detail * halo * vec3(0.24, 0.18, 0.10);
  // Where the edge has worn flat, the dentine shows as a yellow core.
  float core = smoothstep(0.35, 0.9, worn) * front * smoothstep(0.22, 0.04, up) * smoothstep(0.75, 0.35, abs(o + 0.4)) * smoothstep(0.92, 0.7, abs(u));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.86, 0.68, 0.45), 0.8 * core);
  // Soft clouds and streaks in the enamel, different in each tooth.
  float cloud = crownWave(0.9 * x + 31.0 * seed) * crownWave(0.7 * h + 17.0 * seed);
  diffuseColor.rgb *= 1.0 + detail * 0.018 * cloud * vec3(1.0, 1.05, 1.2);
  // Fine cracks run from the edge towards the gum. They gather with the years.
  float crack = 0.0;
  for (int i = 0; i < 3; i ++) {
    float own = fract(seed * (7.31 + 5.17 * float(i)) + 0.37 * float(i));
    float line = abs(x - vCrownOf.x * (1.5 * own - 0.75) - 0.10 * crownWave(0.8 * h + 40.0 * own));
    float most = (0.35 + 0.6 * fract(own * 13.7)) * vCrownOf.y;
    crack += smoothstep(0.45 + 0.4 * own, 0.0, 0.5 - old + 0.3 * float(i) * (1.0 - old)) * smoothstep(0.022 + fine, 0.0, line) * min(1.0, 0.05 / fine) * smoothstep(most, 0.6 * most, h);
  }
  crack *= detail * lip;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.72, 0.60, 0.46), min(1.0, 0.7 * crack));
  crownRough += 0.15 * crack;
  if (vCrownAt.w > 0.5) {
    // On a chewing face a filling follows the fissures. On a front tooth it
    // rebuilds a corner.
    float back = 1.0 - step(0.2, front), wavy = 0.12 * crownWave(2.6 * x + 9.0 * seed) + 0.10 * crownWave(3.1 * o + 5.0 * seed);
    float groove = max(abs(x) - 0.64 * vCrownOf.x, abs(o) - 0.85 - 0.55 * pow(abs(cos(3.4 * u + 0.4)), 2.0));
    float middle = max(abs(o) - 0.30 * vCrownOf.x * 2.0, abs(x - 0.12 * vCrownOf.x) - 0.75);
    float chewing = max(min(groove, middle) + wavy, h - 3.0);
    float side = seed > 0.5 ? 1.0 : -1.0;
    vec2 corner = vec2((x * side - 0.95 * vCrownOf.x) / (1.05 * vCrownOf.x), (h - 0.2) / 3.6);
    float mended = mix((length(corner) - 1.0) * 3.0 + 0.6 * wavy, chewing, back);
    float soft = 0.04 + max(fine, wide), in1 = smoothstep(soft, -soft, mended), rim = smoothstep(0.10 + soft, 0.0, abs(mended));
    if (vCrownAt.w < 1.5) {
      float tarnish = 0.5 + 0.25 * crownWave(1.9 * x + 11.0 * seed) * crownWave(2.3 * o + 3.0);
      // The silver shines grey through the enamel around it.
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.74, 0.77, 0.80), smoothstep(1.4, 0.0, mended) * (1.0 - in1));
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.30, 0.30, 0.31), vec3(0.50, 0.50, 0.49), clamp(tarnish, 0.0, 1.0)), in1);
      diffuseColor.rgb *= 1.0 - 0.55 * rim;
      crownMetal = 0.7 * in1; crownRough += 0.16 * in1;
    } else {
      // Resin is of one even colour, a little off that of its tooth, and duller.
      vec3 resin = mix(vec3(0.70, 0.60, 0.43), vec3(0.76, 0.69, 0.55), back) * vCrownResin;
      diffuseColor.rgb = mix(diffuseColor.rgb, resin, 0.85 * in1);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.80, 0.68, 0.52), 0.6 * rim);
      crownRough += 0.16 * in1;
    }
  }
}
`;

/** Let the material of the teeth draw this. Returns the way back. */
export function paintEnamel(material, uniforms) {
  const { onBeforeCompile: before, customProgramCacheKey: key } = material, name = 'dentition:' + key.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'attribute vec4 crownAt; attribute vec4 crownOf; attribute vec3 crownResin; varying vec4 vCrownAt; varying vec4 vCrownOf; varying vec3 vCrownResin;\n'
      + edit('teeth', shader.vertexShader).replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrownAt = crownAt; vCrownOf = crownOf; vCrownResin = crownResin;');
    shader.fragmentShader = head + 'varying vec3 vCrownResin;\n' + edit('teeth', shader.fragmentShader)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + colour)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = min(1.0, roughnessFactor + crownRough);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = max(metalnessFactor, crownMetal);');
  };
  material.customProgramCacheKey = () => name;
  // The lines of growth in the relief of the base are deeper than close-ups bear.
  const relief = material.normalScale.clone();
  material.normalScale.multiplyScalar(.25);
  material.needsUpdate = true;
  return () => {
    Object.assign(material, { onBeforeCompile: before, customProgramCacheKey: key });
    material.normalScale.copy(relief);
  };
}
