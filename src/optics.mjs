import { Mesh } from 'three';
import { attachMesh } from './attach.mjs';
import { contract } from './contract.mjs';
import { finite, worldPoint } from './math.mjs';
import { fitGlobe } from './optics/globe.mjs';
import { fitLids } from './optics/lids.mjs';
import { studioLight } from './optics/pigment.mjs';

function pupilSize(value) {
  finite(value, 'pupilSize');
  if (value < .15 || value > .85) throw new RangeError('Expected pupilSize from 0.15 to 0.85');
  return value;
}

// Install in the fitted bind pose. Both pupils share geometry and a control,
// but the gaze pivots carry them independently through convergence.
export function installOptics(figure, recipe) {
  const rest = pupilSize(recipe.pupilSize === undefined ? .45 : recipe.pupilSize);
  const cleanup = [], resources = new Set(), movers = [];
  let previous, light, trace;
  function own(resource) {
    resources.add(resource);
    return resource;
  }
  function release(fn) {
    cleanup.push(fn);
  }
  function add(geometry, material, bone) {
    const mesh = new Mesh(own(geometry), own(material));
    mesh.name = 'LOD0_' + material.name.slice('Human_'.length) + (bone === 'head' ? '' : '_' + bone.slice(-1));
    if (bone !== 'head') mesh.position.copy(worldPoint(figure.bones[bone]));
    mesh.castShadow = mesh.receiveShadow = !material.transmission;
    mesh.frustumCulled = false;
    attachMesh(figure, mesh, { bone, space: 'fitted', lod: 0 });
    release(() => {
      mesh.removeFromParent();
      const index = figure.lod[0].indexOf(mesh);
      if (index >= 0) figure.lod[0].splice(index, 1);
    });
    return mesh;
  }
  function dispose() {
    for (const fn of cleanup.splice(0).reverse()) fn();
    for (const resource of resources) resource.dispose();
    resources.clear();
  }
  function update(entry) {
    const size = entry.pupilSize === undefined ? rest : pupilSize(entry.pupilSize);
    if (size !== previous) for (const move of movers) move(size);
    previous = size;
    return { pupilSize: size };
  }

  try {
    const pivots = figure.bones.eye_l && figure.bones.eye_r;
    const detailed = figure.detail.textures && figure.quality !== 'low' && Boolean(pivots);
    const tools = { add, own, release, environment: () => light ??= own(studioLight()) };
    for (const [level, meshes] of figure.lod.entries()) {
      const globe = meshes.find(mesh => mesh.material.name === contract.asset.materials.eyes);
      if (!globe || !figure.meta.eyes) continue;
      const move = fitGlobe(figure, recipe, globe, detailed && !level, tools);
      if (move) movers.push(move);
    }
    if (detailed) trace = fitLids(figure, tools);
    // Plugins can inspect the fitted surfaces before the first pose.
    update({});
    trace?.();
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    update,
    afterPose(state) {
      trace?.(state.gaze);
    },
    dispose,
  };
}
