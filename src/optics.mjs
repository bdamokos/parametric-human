import { Mesh } from 'three';
import { attachMesh } from './attach.mjs';
import { contract } from './contract.mjs';
import { finite, worldPoint } from './math.mjs';
import { eyeShape } from './optics/anatomy.mjs';
import { fitGlobe } from './optics/globe.mjs';
import { fitLids } from './optics/lids.mjs';

function pupilSize(value) {
  finite(value, 'pupilSize');
  if (value < .15 || value > .85) throw new RangeError('Expected pupilSize from 0.15 to 0.85');
  return value;
}

// Install in the fitted bind pose. Both pupils share geometry and a control,
// but the gaze pivots carry them independently through convergence.
export function* installOptics(figure, recipe) {
  const rest = pupilSize(recipe.pupilSize === undefined ? .36 * (1 - (figure.years?.eyes.pupil ?? 0)) : recipe.pupilSize);
  const cleanup = [], resources = new Set(), movers = [];
  let previous, lids;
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
  function restore() {
    lids?.contact.restore();
  }

  try {
    figure.root.updateMatrixWorld(true);
    const tools = { add, own, release };
    const shape = figure.meta.eyes && eyeShape(figure.meta.eyes);
    let live;
    for (const [level, meshes] of figure.lod.entries()) {
      const globe = meshes.find(mesh => mesh.material.name === contract.asset.materials.eyes);
      if (!globe || !shape) continue;
      yield;
      const eye = yield* fitGlobe(figure, recipe, globe, shape, figure.atLeast('eyes', 'layered') && !level, tools);
      movers.push(eye.dilate);
      live ??= eye.material;
    }
    yield;
    if (shape) lids = yield* fitLids(figure, shape, live?.userData.eye, tools);
    // Plugins can inspect the fitted surfaces before the first pose.
    update({});
    yield;
    yield* lids?.contact.ready() ?? [];
    lids?.pose();
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    // Put the lids back to the skin's own shape, as before the first pose.
    restore,
    // Read the skin again once it is the one that will be drawn.
    ready: () => lids?.contact.ready() ?? [],
    update(entry) {
      restore();
      return update(entry);
    },
    afterPose() {
      lids?.pose();
    },
    // A pose switches to LOD0 to measure. Lids only care about what is drawn.
    setLOD(level, display = level) {
      lids?.show(display);
    },
    dispose,
  };
}
