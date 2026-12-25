// The depth map of the lamp behind the person, from which the skin reads how much
// flesh its light has come through. Only a still draws it.
import { DepthTexture, Matrix4, Mesh, MeshDepthMaterial, NearestFilter, OrthographicCamera, SkinnedMesh, UnsignedIntType, Vector3, WebGLRenderTarget } from 'three';
import { readMorphs } from '../shared/morphs.mjs';

export const ENTRY = 768, ENTRY_BYTES = ENTRY * ENTRY * 8;
const LAYER = 26, DEEP = 5;

export function entryMap(scene, uniforms) {
  const target = new WebGLRenderTarget(ENTRY, ENTRY), camera = new OrthographicCamera(-1, 1, 1, -1, .05, .05 + DEEP), project = new Matrix4(), shades = new Map();
  target.depthTexture = new DepthTexture(ENTRY, ENTRY, UnsignedIntType);
  target.depthTexture.minFilter = target.depthTexture.magFilter = NearestFilter;
  camera.layers.set(LAYER);
  const drawn = [];
  scene.traverseVisible(mesh => {
    const { material } = mesh;
    if (!mesh.isMesh || !mesh.castShadow || Array.isArray(material) || material.transparent || !mesh.layers.isEnabled(0) || !(mesh.constructor === Mesh || mesh.constructor === SkinnedMesh)) return;
    const { map, alphaMap, alphaTest, alphaToCoverage, side } = material, shade = new MeshDepthMaterial({ map, alphaMap, alphaTest: alphaToCoverage ? .5 : alphaTest, side, colorWrite: false });
    shades.set(mesh, readMorphs(shade, mesh));
    drawn.push(mesh);
  });
  return {
    /** Look along the light at a square of `span` metres round `middle`. */
    draw(renderer, light, middle, span) {
      Object.assign(camera, { left: -span / 2, right: span / 2, top: span / 2, bottom: -span / 2 });
      camera.updateProjectionMatrix();
      const way = new Vector3().setFromMatrixPosition(light.matrixWorld).sub(new Vector3().setFromMatrixPosition(light.target.matrixWorld)).normalize();
      camera.position.copy(middle).addScaledVector(way, DEEP / 2);
      camera.lookAt(middle);
      camera.updateMatrixWorld();
      uniforms.studioEntry.value = target.depthTexture;
      uniforms.studioEntryView.value = project.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      uniforms.studioEntrySize.value.set(1 / ENTRY, 1000 * span / ENTRY, 1000 * DEEP);
      const before = renderer.getRenderTarget(), { background, fog, overrideMaterial } = scene, own = drawn.map(({ material, onBeforeRender }) => ({ material, onBeforeRender }));
      Object.assign(scene, { background: null, fog: null, overrideMaterial: null });
      drawn.forEach(mesh => {
        mesh.material = shades.get(mesh);
        // What a mesh prepares before it is drawn is for its own material. Only a body needs it here too.
        if (!mesh.customDepthMaterial) mesh.onBeforeRender = () => {};
        mesh.layers.enable(LAYER);
      });
      try {
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, camera);
      } finally {
        drawn.forEach((mesh, i) => {
          Object.assign(mesh, own[i]);
          mesh.layers.disable(LAYER);
        });
        Object.assign(scene, { background, fog, overrideMaterial });
        renderer.setRenderTarget(before);
      }
    },
    dispose() {
      target.depthTexture.dispose();
      target.dispose();
      for (const shade of shades.values()) shade.dispose();
      uniforms.studioEntry.value = null;
      uniforms.studioEntrySize.value.set(0, 1, 0);
    },
  };
}
