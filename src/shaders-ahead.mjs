// Ask the graphics driver for the shaders of a figure while the figure is still being
// put together. The browser compiles them beside the page, so the first picture waits less.
import { BackSide, DoubleSide, FrontSide, Light, MeshDepthMaterial, MeshDistanceMaterial, Scene, WebGLRenderTarget } from 'three';
import { contract } from './contract.mjs';
import { definePlugin } from './plugins.mjs';
import { likeShared } from './shared/morphs.mjs';
import { lightInside, needWebGL } from './shared/shader-edit.mjs';

const { asset } = contract;

// What a material has for itself and can't share with its stand-in. Everything else the
// stand-in reads from the material, and the material never learns of it. With a number of
// its own it counts as a material and not as a second name of one.
const standIn = material => Object.create(material, { _listeners: { value: undefined, writable: true }, uuid: { value: material.uuid } });
// Parts whose shaders are only known at the end.
const LATE = /^Human_(skin|nails|gums|throat)$/;
const inside = material => / inside/.test(material.customProgramCacheKey());
const behind = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide };

/**
 * A plugin that sends the shaders of every part to `renderer` as soon as the part is there.
 * `scene` has its lights, fog and surroundings already. `target` is what the scene is drawn
 * into, where that is not the page.
 */
export function shadersAhead({ renderer, scene, camera, target = null }) {
  needWebGL(renderer, 'shadersAhead');
  return definePlugin({
    id: 'shaders-ahead',
    install({ figure }) {
      // Shadows are drawn into a map, and the first time before three.js has counted the lights:
      // it knows then that there is a shadow, and of no lamp.
      const asked = new Map(), stands = [], map = new WebGLRenderTarget(1, 1), dark = new Scene(), { skin } = asset.materials;
      dark.add(Object.assign(new Light(), { castShadow: true }));
      const compile = (mesh, material, lit = scene) => {
        const { material: own, children } = mesh;
        Object.assign(mesh, { material, children: [] });
        try { renderer.compile(mesh, camera, lit); } finally { Object.assign(mesh, { material: own, children }); }
      };
      const shade = (mesh, material, round, body) => {
        const custom = round ? mesh.customDistanceMaterial : mesh.customDepthMaterial, { map, alphaMap, alphaToCoverage, alphaTest, displacementMap, wireframe, shadowSide, side } = material;
        const made = custom ? standIn(custom) : new (round ? MeshDistanceMaterial : MeshDepthMaterial)();
        Object.assign(made, { map, alphaMap, alphaTest: alphaToCoverage ? .5 : alphaTest, displacementMap, wireframe, side: shadowSide ?? behind[side] });
        return body && !custom ? likeShared(made, mesh) : made;
      };
      function ask(mesh, whole) {
        const lamps = new Set(), before = renderer.getRenderTarget(), { fog } = scene;
        if (renderer.shadowMap.enabled && mesh.castShadow) scene.traverseVisible(light => { if (light.isLight && light.castShadow) lamps.add(!!light.isPointLight); });
        for (const material of [mesh.material].flat()) {
          const body = mesh.isSkinnedMesh && material.name === skin;
          renderer.setRenderTarget(target);
          const stand = standIn(material);
          if (body) likeShared(stand, mesh);
          // What hangs on a part, such as the soft edge of hair, keeps the light of three.js.
          if (whole && !inside(stand)) lightInside(stand);
          compile(mesh, stand);
          stands.push(stand);
          if (!lamps.size) continue;
          scene.fog = null;
          renderer.setRenderTarget(map);
          for (const round of lamps) for (const lit of [dark, scene]) {
            const made = shade(mesh, material, round, body);
            compile(mesh, made, lit);
            stands.push(made);
          }
          scene.fog = fog;
        }
        renderer.setRenderTarget(before);
      }
      // Of what has come so far. The last one may still change while its part goes on, and
      // what `LATE` names changes with everything that is worn.
      function askAll(last) {
        const level = figure.detail.body === 'coarse' ? 1 : 0, meshes = [];
        for (const mesh of last ? figure.lod[level] : figure.lod[level].slice(0, -1)) mesh.traverseVisible(part => { if (part.isMesh) meshes.push(part); });
        // Skin last: its pictures of the hands are painted with it, and the driver works on the others meanwhile.
        meshes.sort((a, b) => (a.material.name === skin) - (b.material.name === skin));
        for (const mesh of meshes) {
          if (!last && [mesh.material].flat().some(({ name }) => LATE.test(name))) continue;
          const key = [mesh.material].flat().map(material => material.uuid + material.version + material.customProgramCacheKey()).join();
          if (asked.get(mesh) === key) continue;
          asked.set(mesh, key);
          ask(mesh, figure.lod[level].includes(mesh));
          // Off to the driver, which compiles beside the page.
          renderer.getContext().flush();
        }
      }
      const added = () => askAll(false);
      askAll(false);
      figure.root.addEventListener('childadded', added);
      return {
        ready() {
          figure.root.removeEventListener('childadded', added);
          askAll(true);
        },
        dispose() {
          figure.root.removeEventListener('childadded', added);
          for (const stand of stands.splice(0)) stand.dispatchEvent({ type: 'dispose' });
          map.dispose();
        },
      };
    },
  });
}
