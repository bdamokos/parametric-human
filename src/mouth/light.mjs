// Light reaches the mouth only through the lips. Every point inside sees the
// opening under some angle, and that share scales all light on it. The lining
// of the lips and cheeks belongs to the skin mesh and gets the same shade, plus
// the colour of mucosa in place of the skin tone.
import { Vector2, Vector4 } from 'three';

const INSIDE = ['Human_teeth', 'Human_gums', 'Human_tongue', 'Human_throat', 'Human_mouth'];

// Pale teeth would shine out of a dark mouth, so they fade a little faster.
const share = depth => `#define DEPTH ${depth}
uniform vec4 mouthOpening; uniform vec2 mouthPlane; varying vec4 vMouth;
float mouthLight() {
  // The opening leans back with the lower lip.
  float back = vMouth.y - mouthPlane.x - mouthPlane.y * (vMouth.z - mouthOpening.y);
  if (back <= 0.0) return 1.0;
  vec2 low = mouthOpening.xy - mouthOpening.zw - vMouth.xz, high = mouthOpening.xy + mouthOpening.zw - vMouth.xz;
  vec2 seen = 0.5 * (high / sqrt(high * high + back * back) - low / sqrt(low * low + back * back));
  return pow(max(0.0, seen.x * seen.y), DEPTH);
}`;

export function lightMouth(figure, toMouth, levels) {
  const opening = { value: new Vector4(0, 0, 20, 2) }, plane = { value: new Vector2(-2, 0) }, matrix = { value: toMouth.clone() };
  const head = { value: figure.skeleton.bones.indexOf(figure.bones.head) };
  function patch(material, lining) {
    const before = material.onBeforeCompile, teeth = material.name === 'Human_teeth', key = (lining ? 'lining:' : teeth ? 'teeth:' : 'mouth:') + before.toString();
    material.userData.mouth = { opening: opening.value, plane: plane.value, toMouth: matrix.value };
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      Object.assign(shader.uniforms, { mouthOpening: opening, mouthPlane: plane, toMouth: matrix, mouthHead: head });
      shader.vertexShader = 'uniform mat4 toMouth; uniform int mouthHead; varying vec4 vMouth;\n' +
        (lining ? 'attribute float lipDistance;\n' : '') + (lining
        ? shader.vertexShader.replace('#include <skinning_vertex>', `
          vMouth = vec4((toMouth * vec4(transformed, 1.0)).xyz, lipDistance);
          #include <skinning_vertex>`)
        : shader.vertexShader.replace('#include <skinning_vertex>', `#include <skinning_vertex>
          #ifdef USE_SKINNING
            vMouth = vec4((toMouth * inverse(bindMatrix) * inverse(getBoneMatrix(float(mouthHead))) * modelMatrix * vec4(transformed, 1.0)).xyz, 1.0);
          #else
            vMouth = vec4((toMouth * vec4(transformed, 1.0)).xyz, 1.0);
          #endif`));
      shader.fragmentShader = share(teeth ? '1.25' : '0.8') + '\n' + shader.fragmentShader
        .replace('#include <roughnessmap_fragment>', lining ? `
          float lining = smoothstep(-3.0, -7.0, vMouth.w);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.44, 0.135, 0.115), lining);
          #include <roughnessmap_fragment>` : '#include <roughnessmap_fragment>')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          {
            float seen = mouthLight();
            ${lining ? 'seen = mix(1.0, seen, smoothstep(-1.0, -5.0, vMouth.w));' : ''}
            float direct = pow(seen, 0.7);
            // What the walls throw back is red.
            vec3 around = vec3(seen) + (1.0 - seen) * (seen * vec3(0.55, 0.12, 0.09) + vec3(0.05, 0.012, 0.009));
            reflectedLight.directDiffuse *= direct;
            reflectedLight.directSpecular *= direct;
            reflectedLight.indirectDiffuse *= around;
            reflectedLight.indirectSpecular *= seen;
            #ifdef USE_CLEARCOAT
              clearcoatSpecularDirect *= direct;
              clearcoatSpecularIndirect *= seen;
            #endif
          }`);
    };
    material.customProgramCacheKey = () => key;
  }
  for (const mesh of new Set(figure.lod.flat())) if (INSIDE.includes(mesh.material.name)) patch(mesh.material, false);
  for (const { mesh } of levels) patch(mesh.material, true);

  return profile => {
    // The opening between the lips, as the smallest box around it.
    const { open, height, x, depth: [front, lower] } = profile;
    let area = 0, top = -Infinity, low = Infinity, left = Infinity, right = -Infinity;
    for (let j = 0; j < open.length; j++) {
      if (open[j] < .4) continue;
      const w = .5 * Math.abs((x[j + 1] ?? x[j]) - (x[j - 1] ?? x[j]));
      area += w * open[j];
      left = Math.min(left, x[j] - w / 2);
      right = Math.max(right, x[j] + w / 2);
      top = Math.max(top, height[j] + open[j] / 2);
      low = Math.min(low, height[j] - open[j] / 2);
    }
    if (!area) return void opening.value.set(0, 0, 1e-3, 1e-3);
    const slope = Math.max(-3, Math.min(0, (front - lower) / Math.max(4, top - low)));
    plane.value.set((front + lower) / 2 + 4.5, slope);
    // Keep the area: an ellipse fills less than its box.
    const fill = Math.sqrt(Math.min(1, area / ((right - left) * (top - low))));
    opening.value.set((left + right) / 2, (top + low) / 2, fill * (right - left) / 2, fill * (top - low) / 2);
  };
}
