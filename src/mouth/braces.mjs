// Fixed orthodontic braces: a bracket on every tooth up to the second premolars,
// rings or bonded tubes on the first molars, an archwire through the slots and
// ties that hold it. They are laid on the crowns of the fitted face, and move
// with the head and the jaw.
import { BufferAttribute, Color, MeshBasicMaterial, MeshPhysicalMaterial, SkinnedMesh } from 'three';
import { definePlugin } from '../plugins.mjs';
import { fitBraces } from './braces/fit.mjs';
import { readBraces } from './braces/options.mjs';
import { readCrowns } from './dentition/crowns.mjs';
import { dressEvenGums } from './dentition/dress.mjs';
import { fitted } from './fitted.mjs';
import { edit } from '../shared/shader-edit.mjs';

/** Stages of life whose detailed teeth braces fit. */
export const BRACES_STAGES = Object.freeze(['adult']);
const MM = .001;

const SURFACES = {
  // Polished steel under a film of saliva.
  metal: { metalness: 1, roughness: .2, clearcoat: .25, clearcoatRoughness: .1 },
  // Satin rubber: a mirror-bright film would wash its colour out.
  plain: { metalness: 0, roughness: .5, ior: 1.4, clearcoat: .3, clearcoatRoughness: .12 },
};
// The tooth shows through ceramic and clear rings.
SURFACES.glass = { ...SURFACES.plain, ior: 1.5, transparent: true, opacity: .46, roughness: .3, clearcoat: 1, clearcoatRoughness: .05 };
SURFACES.elastics = { ...SURFACES.plain, roughness: .5, clearcoat: .7 };
// The same film for a path tracer.
const film = { surface: { coat_weight: 1, coat_ior: 1.336, coat_roughness: .06 } };

// Polished steel is black next to white, because it mirrors single things: a bright
// window above, the dark lips, the pale teeth below and the dim room behind whoever
// looks. An environment map is too soft to hold them for parts this small, so
// they are drawn here, as bright as the light of the scene allows.
// `diffuseColor.rgb`: The light of the mouth would add the colour of a dull surface, which metal has not.
const MIRROR = `#include <lights_fragment_maps>
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  {
    vec3 way = reflect(-geometryViewDir, normal);
    float window = smoothstep(0.10, 0.24, way.y) * smoothstep(0.80, 0.62, way.y) * smoothstep(-0.95, -0.7, way.x - 0.3 * way.y);
    float lamp = smoothstep(0.42, 0.5, way.x) * smoothstep(0.74, 0.64, way.x) * smoothstep(-0.45, -0.3, way.y);
    float front = 0.62 * smoothstep(-0.22, 0.02, way.y) + 0.42 * smoothstep(-0.30, -0.42, way.y) * smoothstep(-0.78, -0.6, way.y);
    vec3 seen = vec3(0.05) + front + 2.6 * window + 1.1 * lamp * (1.0 - window);
    seen = mix(seen, vec3(0.16, 0.055, 0.045), smoothstep(0.78, 0.97, abs(way.y)));
    float level = dot(getIBLIrradiance(geometryNormal), vec3(0.333)) * RECIPROCAL_PI;
    radiance = mix(level * seen, radiance * seen, 0.3);
  }
  #endif
  diffuseColor.rgb = vec3(0.0);`;
// The smooth normals of such small parts turn away from the eye at their outlines,
// where a wet film would mirror nothing and draw a black line.
const FACING = `#include <emissivemap_fragment>
  {
    vec3 eye = normalize(vViewPosition);
    normal = normalize(normal + max(0.0, 0.25 - dot(normal, eye)) * eye);
    clearcoatNormal = normalize(clearcoatNormal + max(0.0, 0.25 - dot(clearcoatNormal, eye)) * eye);
  }`;
// Ceramic is clear where the eye looks straight into it and dark along its edges.
const EDGES = `
  {
    float edge = 1.0 - smoothstep(0.25, 0.85, abs(dot(normal, normalize(vViewPosition))));
    diffuseColor.rgb *= 1.0 - 0.55 * edge;
    diffuseColor.a = mix(diffuseColor.a, 0.85, edge);
  }`;
function shadeParts(material, name) {
  const metal = name === 'metal', facing = name === 'glass' ? '#include <emissivemap_fragment>' + EDGES + FACING.replace('#include <emissivemap_fragment>', '') : FACING;
  material.onBeforeCompile = shader => {
    shader.fragmentShader = metal ? '' + edit('braces', shader.fragmentShader).replace('#include <lights_fragment_maps>', MIRROR) : '' + edit('braces', shader.fragmentShader).replace('#include <emissivemap_fragment>', facing);
  };
  material.customProgramCacheKey = () => 'braces ' + (metal || name === 'glass' ? name : 'plain');
}

/**
 * Braces on the teeth of an adult. They show on the detailed figure (LOD0) only.
 * A plugin that moves teeth or takes them out goes in front of this one.
 *
 * @param {object} [options]
 * @param {'both'|'upper'|'lower'} [options.jaws] which row wears them
 * @param {'metal'|'ceramic'} [options.brackets]
 * @param {string|string[]} [options.ties] '#rrggbb' for elastic rings, a list of colours that repeats along the row, 'clear' or 'steel'
 * @param {'niti'|'steel'|'tooth'} [options.wire] thin and round, rectangular, or coated in the colour of teeth
 * @param {boolean} [options.bands] steel rings on the first molars instead of bonded tubes
 * @param {'class2'|'class3'|null} [options.elastics] rubber bands from the canines of the upper or the lower row to the molars of the other
 */
export const braces = options => {
  const look = readBraces(options);
  return definePlugin({
    id: 'mouth/braces', stages: BRACES_STAGES, needs: ['mouth'],
    install({ figure, meta, addMesh, own }) {
      const teeth = figure.lod[0].find(mesh => mesh.material.name === 'Human_teeth');
      if (!teeth) return {};
      const undo = [];
      dressEvenGums(figure, meta, f => undo.push(f));
      const positions = fitted(teeth, meta.targets.identity).map(value => value / MM), joint = name => figure.skeleton.bones.indexOf(figure.bones[name]);
      // A tooth that is missing keeps its points and loses its faces.
      const drawn = new Set(teeth.geometry.index.array), crowns = readCrowns(teeth, positions).filter(({ first }) => drawn.has(first));
      // The colour of each crown, from its own points.
      const { color: enamel } = teeth.geometry.attributes;
      for (const crown of crowns) {
        crown.tone = new Color(0, 0, 0);
        for (let i = crown.first; i < crown.first + crown.count; i++) crown.tone.add(new Color().fromBufferAttribute(enamel, i));
        crown.tone.multiplyScalar(1 / crown.count);
      }
      const parts = fitBraces(crowns, look, { 1: joint('head'), [-1]: joint('jaw') }, 7), meshes = [];
      for (const [name, part] of Object.entries(parts)) {
        if (!part.index.length) continue;
        const shadow = name === 'shadow', material = own(shadow
          ? new MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })
          : new MeshPhysicalMaterial(SURFACES[name]));
        Object.assign(material, { name: 'Braces_' + name, vertexColors: true });
        if (!shadow) {
          shadeParts(material, name);
          material.userData.mouthPart = 'teeth';
        }
        const geometry = own(part.geometry().scale(MM, MM, MM)), { color } = geometry.attributes;
        // A dark sheet, as dense as the light it takes away.
        if (shadow) geometry.setAttribute('color', new BufferAttribute(new Float32Array(4 * color.count).map((_, i) => i % 4 < 3 ? .012 : 1 - color.getX(i >> 2)), 4));
        const mesh = new SkinnedMesh(geometry, material);
        mesh.name = 'LOD0_braces_' + name;
        mesh.castShadow = !shadow && name !== 'glass';
        mesh.receiveShadow = !shadow;
        mesh.frustumCulled = false;
        // The shadow lies on the enamel, under what is see-through.
        if (name === 'glass') mesh.renderOrder = 1;
        Object.assign(mesh.userData, { contact: false, underLips: !['elastics', 'shadow'].includes(name) }, shadow ? {} : { film });
        meshes.push(addMesh(mesh, { lod: 0 }));
      }
      return { meshes, dispose() { meshes.forEach(mesh => mesh.removeFromParent()); for (const f of undo.reverse()) f(); } };
    },
  });
};
