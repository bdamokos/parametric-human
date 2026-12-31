// Light reaches the mouth only through the lips. Every point inside sees the
// opening under some angle, and that share scales all light on it. The lining
// of the lips and cheeks belongs to the skin mesh and gets the same shade, plus
// the colour of mucosa in place of the skin tone.
import { ShaderChunk, Vector3, Vector4 } from 'three';
import { ATTRIBUTES } from '../skin/fields.mjs';
import { softShadow } from '../soft-shadow.mjs';
import { edit } from '../shared/shader-edit.mjs';

const EDGE = 1; // mm above the edges of the upper incisors
const INSIDE = ['Human_teeth', 'Human_gums', 'Human_tongue', 'Human_throat', 'Human_mouth'];
// Whatever else is worn in the mouth says so with `material.userData.mouthPart`:
// 'teeth' for what stands in the light of the teeth, or 'lining' for the depth behind them.
const isInside = ({ name, userData }) => INSIDE.includes(name) || Boolean(userData.mouthPart);

// The front teeth stand in the light of the room. Behind them only the gap
// between the two rows lets it in, and the dark sets in along the arch, sooner
// on the tongue and the walls than on the teeth. The lower row lies in the
// shadow of the upper one. Behind the small hole of rounded lips all of them are in the dark.
const share = teeth => `uniform vec4 mouthOpening; uniform vec4 mouthGap; uniform vec3 mouthPlane;
float mouthLight() {
  float under = ${teeth ? `smoothstep(${(EDGE - 1).toFixed(1)}, ${(EDGE - 10).toFixed(1)}, vMouth.z)` : '1.0'};
  float middle = mix(mouthOpening.y, mouthGap.y, under), tall = mix(mouthOpening.w, mouthGap.w, under);
  // The opening leans back with the lower lip.
  float back = vMouth.y - mouthPlane.x - mouthPlane.y * (vMouth.z - middle);
  float left = mouthOpening.z + mouthOpening.x - vMouth.x, right = mouthOpening.z - mouthOpening.x + vMouth.x;
  float top = tall + middle - vMouth.z, low = tall - middle + vMouth.z;
  float deep = max(back, 1.0) * max(back, 1.0);
  float across = 0.5 * (left / sqrt(left * left + deep) + right / sqrt(right * right + deep));
  float along = 0.5 * (top / sqrt(top * top + deep) + low / sqrt(low * low + deep));
  return (1.0 - 0.4 * mouthPlane.z) * mix(1.0, max(0.0, across * along), smoothstep(${teeth ? 'mix(mix(5.0, 3.0, under), 0.0, mouthPlane.z), mix(mix(30.0, 20.0, under), 6.0, mouthPlane.z)' : 'mix(2.0, 0.0, mouthPlane.z), mix(17.0, 9.0, mouthPlane.z)'}, back));
}`;

// Lips and tongue are soft all through, and light spreads in them. The edge of a shadow on
// them is this many metres wide on either side, however sharp the lamp draws it elsewhere.
const SPREAD = .0022, own = 'directionalLightShadow.shadowRadius';
function spreadShadows(fragment, share) {
  // The shader of fine skin has these lines in full already.
  const lamps = '#include <lights_fragment_begin>', matrix = 'uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];';
  // The rows of the matrix tell how much of the shadow map a metre takes.
  const wide = `max(${own}, ${share} * ${SPREAD} * length(vec3(directionalShadowMatrix[ i ][0].x, directionalShadowMatrix[ i ][1].x, directionalShadowMatrix[ i ][2].x)) * directionalLightShadow.shadowMapSize.x)`;
  return (fragment.includes(matrix) ? '' : `#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0\n${matrix}\n#endif\n`)
    + edit('the mouth', fragment.replace(lamps, () => ShaderChunk.lights_fragment_begin)).replace(RegExp(own, 'g'), wide);
}

export function lightMouth(figure, toMouth, levels, flat = false) {
  // How the shade of closed lips sets in towards the corners, and how much of the shine it
  // takes. A border would show on dark skin, where the shine is most of the light.
  const [sides, taken] = flat ? ['6.0, 12.0', '0.8'] : ['4.0, 18.0', '0.4'];
  const opening = { value: new Vector4(0, 0, 20, 2) }, gap = { value: opening.value.clone() }, plane = { value: new Vector3(-2, 0, 0) }, matrix = { value: toMouth.clone() };
  const head = { value: figure.skeleton.bones.indexOf(figure.bones.head) };
  function patch(material, lining) {
    const teeth = material.name === 'Human_teeth' || material.userData.mouthPart === 'teeth', throat = material.name === 'Human_throat', gums = material.name === 'Human_gums', tongue = material.name === 'Human_tongue';
    // `material.userData.mouthDeep` lets the light fall off sooner, down to dark, the less the lips are open.
    const deep = !lining && material.userData.mouthDeep;
    // What reaches the back teeth has been red cheeks and gums before. Any dimmer or yellower
    // and the row of an adult is a brown pattern in the corner of the mouth.
    const bright = teeth && !flat && !deep;
    const before = material.onBeforeCompile, key = (deep ? 'deep:' : '') + (flat && (lining || teeth || tongue) ? 'flat-' : '') + (lining ? 'lining:' : teeth ? 'teeth:' : throat ? 'throat:' : gums ? 'gums:' : tongue ? 'tongue:' : 'mouth:') + material.customProgramCacheKey();
    material.userData.mouth = { opening: (teeth ? opening : gap).value, plane: plane.value, toMouth: matrix.value };
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      Object.assign(shader.uniforms, { mouthOpening: opening, mouthGap: gap, mouthPlane: plane, toMouth: matrix, mouthHead: head });
      // The shader of the skin has room for the place in the mouth, and calls it vMouth.
      const together = lining && shader.vertexShader.includes('vSkinSite'), passed = together ? '' : 'varying vec4 vMouth;\n';
      shader.vertexShader = 'uniform mat4 toMouth; uniform int mouthHead;\n' + passed +
        (lining && !together ? `attribute float ${ATTRIBUTES.lips};\n` : '') + (together
        ? edit('the mouth', shader.vertexShader).replace('#include <skinning_vertex>', `
          if (vSkinPlace.y > skinDivide.y) vSkinSite.xyz = (toMouth * vec4(transformed, 1.0)).xyz;
          #include <skinning_vertex>`)
        : lining
        ? edit('the mouth', shader.vertexShader).replace('#include <skinning_vertex>', `
          vMouth = vec4((toMouth * vec4(transformed, 1.0)).xyz, ${ATTRIBUTES.lips});
          #include <skinning_vertex>`)
        : edit('the mouth', shader.vertexShader).replace('#include <skinning_vertex>', `#include <skinning_vertex>
          #ifdef USE_SKINNING
            vMouth = vec4((toMouth * inverse(bindMatrix) * inverse(getBoneMatrix(float(mouthHead))) * modelMatrix * vec4(transformed, 1.0)).xyz, ${deep && teeth ? 'int(skinIndex.x) == mouthHead ? 1.0 : 0.0' : '1.0'});
          #else
            vMouth = vec4((toMouth * vec4(transformed, 1.0)).xyz, 1.0);
          #endif`));
      const light = share(teeth || deep && gums) + '\n';
      shader.fragmentShader = '' + edit('the mouth', together ? '' + edit('the mouth', shader.fragmentShader).replace('void main() {', () => light + 'void main() {') : '' + edit('the mouth', passed + light + shader.fragmentShader).replace('#include <shadowmap_pars_fragment>', softShadow))
        .replace('#include <roughnessmap_fragment>', lining ? `
          float lining = smoothstep(-3.0, -7.0, vMouth.w);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.44, 0.135, 0.115), lining);
          #include <roughnessmap_fragment>` : '#include <roughnessmap_fragment>')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          {
            // How far the lips open below the edges of the upper teeth, in mm.
            float below = mouthOpening.w - mouthOpening.y;
            float seen = mouthLight();${deep && teeth ? `
            seen = mix(0.76 * pow(seen, mix(1.5, 0.8, smoothstep(3.0, 16.0, below))), seen, mouthPlane.z);` : ''}
            ${lining ? 'seen = mix(1.0, pow(seen, mix(0.5, 1.2, smoothstep(-4.0, -12.0, vMouth.w))), smoothstep(-1.0, -5.0, vMouth.w));' : ''}
            // What the walls throw back is red, and fades towards the throat. Teeth
            // also light each other, or the last ones would pass for gums.
            float near = exp(-max(0.0, vMouth.y - mouthPlane.x) / 17.0);
            float direct = pow(seen, ${teeth ? 'mix(2.0, 0.8, smoothstep(0.2, 0.7, near))' : '0.8'});
            vec3 around = vec3(seen${teeth ? ' * mix(0.8, 1.0, smoothstep(0.2, 0.7, near))' : ''}) + (1.0 - seen) * (1.0 - 0.6 * mouthPlane.z) * (${teeth ? bright ? 'seen * vec3(0.66, 0.565, 0.555) + near * vec3(0.66, 0.56, 0.555)' : 'seen * vec3(0.60, 0.52, 0.45) + near * vec3(0.42, 0.37, 0.32)' : 'seen * vec3(0.55, 0.12, 0.09) + near * vec3(0.26, 0.07, 0.06)'});
            reflectedLight.directDiffuse *= direct;
            ${lining ? `// Closed lips keep the lamps from the wet edge between them.
            float shut = max(smoothstep(2.0, 0.5, mouthOpening.w), smoothstep(0.0, 3.0, abs(vMouth.x - mouthOpening.x) - mouthOpening.z));
            float beside = shut * smoothstep(${sides}, abs(vMouth.x)), edge = smoothstep(5.0 + 3.0 * (shut + beside), -1.0 + 2.0 * shut + 3.0 * beside, vMouth.w);` : ''}
            float glint = direct * ${lining ? 'mix(1.0, 0.1 - 0.1 * beside, edge)' : 'seen'};
            reflectedLight.directSpecular *= glint;
            vec3 room = reflectedLight.indirectDiffuse;
            ${lining ? '' : `// It enters from the front, so the underside of the tongue is not lit by the floor.
            #ifdef USE_ENVMAP
              room = max(room, RECIPROCAL_PI * diffuseColor.rgb * getIBLIrradiance(geometryViewDir));
            #endif`}
            ${teeth ? `// The cheeks keep it from the teeth further back, and from the lower ones the
            // tongue and the upper row do too.
            vec3 kept = mix(vec3(1.0), mix(${bright ? 'vec3(0.80, 0.705, 0.72), vec3(0.84, 0.77, 0.77)' : 'vec3(0.55, 0.50, 0.46), vec3(0.70, 0.65, 0.61)'}, smoothstep(-2.5, 0.5, vMouth.z)), smoothstep(6.0, 24.0, vMouth.y - mouthPlane.x));
            ${bright ? `// Towards the last ones the red of the cheeks takes over, and behind a small round
            // opening the row is lost in the dark, also behind that of an open o. A shine
            // would bring its fissures out again.
            float hole = max(smoothstep(0.0, 0.5, mouthPlane.z), smoothstep(22.0, 16.0, mouthOpening.z));
            float lost = hole * smoothstep(3.0, 12.0, vMouth.y - mouthPlane.x);
            kept *= mix(vec3(1.0), mix(vec3(0.68, 0.53, 0.52), vec3(0.32, 0.14, 0.13), hole), smoothstep(mix(9.0, 3.0, hole), mix(29.0, 17.0, hole), vMouth.y - mouthPlane.x));` : ''}
            reflectedLight.directDiffuse *= kept${bright ? ' * (1.0 - 0.9 * lost)' : ''};${bright ? `
            #ifdef USE_ENVMAP
              room = mix(room, 0.8 * RECIPROCAL_PI * vec3(0.72, 0.62, 0.55) * getIBLIrradiance(geometryViewDir), lost);
            #endif` : ''}
            reflectedLight.directSpecular *= kept${bright ? ' * kept' : ''};
            reflectedLight.indirectSpecular *= kept${bright ? ' * kept' : ''};
            room *= kept;` : ''}
            // A little comes through the cheeks too, so no corner is black.
            vec3 glow = dot(room, vec3(0.333)) * (0.4 + 0.6 * near) * (1.0 - 0.6 * mouthPlane.z) * vec3(0.42, 0.15, 0.125);${throat ? `
            // Beside the back teeth the wall of the mouth shows, right behind the cheek.
            glow = mix(glow, room / max(diffuseColor.rgb, vec3(0.02)) * vec3(0.11, 0.033, 0.029), smoothstep(9.0, 20.0, abs(vMouth.x)));` : ''}
            reflectedLight.indirectDiffuse = room * around + ${lining ? 'smoothstep(-3.0, -8.0, vMouth.w) * ' : ''}(1.0 - seen) * glow;
            reflectedLight.indirectSpecular *= seen${lining ? ` * (1.0 - ${taken} * beside * edge)` : ''};
            #ifdef USE_CLEARCOAT
              clearcoatSpecularDirect *= glint;${tongue ? `
              // Its film is uneven, so an edge does not flash white.
              clearcoatSpecularDirect /= 1.0 + 3.0 * clearcoatSpecularDirect;` : ''}
              clearcoatSpecularIndirect *= seen${tongue ? ' * smoothstep(9.0, -3.0, vMouth.y - mouthPlane.x)' : ''}${lining ? ` * (1.0 - ${taken} * beside * edge)` : ''};
            #endif${deep ? `
            // Gums darken in step with the teeth they hold, the tongue and the throat sooner.
            float fall = ${tongue ? 'mix(1.0, 0.5, smoothstep(22.0, 16.0, mouthOpening.z) * smoothstep(1.0, 14.0, vMouth.y - mouthPlane.x))' : '1.0'} * (0.34 + 0.66 * exp(-max(0.0, vMouth.y - mouthPlane.x - 5.0) / (${teeth ? '14.0 + 0.8' : gums ? '11.0 + 0.8' : '4.0 + 1.1'} * max(0.0, below))));
            // A mouth wide open lets light in as far as the palate and the throat.
            fall = mix(fall, 1.0, 0.4 * smoothstep(3.0, 16.0, below));${teeth ? `
            // Behind lips that are hardly open the lower row is in the dark.
            fall *= mix(mix(0.45, 1.0, smoothstep(1.0, 6.0, below)), 1.0, vMouth.w);` : ''}
            // Behind rounded lips it is dark already.
            fall = mix(fall, 1.0, mouthPlane.z);
            reflectedLight.directDiffuse *= fall;
            reflectedLight.indirectDiffuse *= fall;${teeth || gums ? '' : `
            // What the walls throw to and fro is warm and dim, and leaves no black behind a gap.
            reflectedLight.indirectDiffuse += (1.0 - fall) * dot(room, vec3(0.333)) * vec3(0.05, 0.022, 0.018);`}
            reflectedLight.directSpecular *= fall;
            reflectedLight.indirectSpecular *= fall;
            #ifdef USE_CLEARCOAT
              clearcoatSpecularDirect *= fall;
              clearcoatSpecularIndirect *= fall;
            #endif` : ''}
          }`);
      if (!flat && (lining || tongue)) shader.fragmentShader = spreadShadows(shader.fragmentShader, lining ? 'smoothstep(16.0, 6.0, abs(vMouth.w))' : '1.0');
    };
    material.customProgramCacheKey = () => key;
  }
  for (const mesh of new Set(figure.lod.flat())) if (isInside(mesh.material)) patch(mesh.material, false);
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
    if (!area) return void [opening, gap].forEach(o => o.value.set(0, 0, 1e-3, 1e-3));
    const full = top - low, slope = Math.max(-3, Math.min(0, (front - lower) / Math.max(4, full)));
    const small = flat ? 0 : Math.min(1, Math.max(0, (12 - area / full / 2) / 6));
    plane.value.set((front + lower) / 2 + 4.5 - 8 * small, slope * (1 - small), small);
    // Keep the area: an ellipse fills less than its box.
    const fill = Math.sqrt(Math.min(1, area / ((right - left) * full)));
    const box = (o, top) => o.value.set((left + right) / 2, (top + low) / 2, fill * (right - left) / 2, fill * (top - low) / 2);
    box(opening, top);
    // The upper teeth stand in the light that would fall on what lies behind them.
    box(gap, Math.max(low + .5, Math.min(top, EDGE)));
  };
}
