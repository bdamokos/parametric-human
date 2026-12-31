// Every material whose shader the library edits, on figures and things for adults.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ShaderLib } from 'three';
import { assembleHuman } from 'parametric-human';
import { bakePerson, createCrowd } from 'parametric-human/crowd';
import { eyeConditions } from 'parametric-human/eyes/conditions';
import { handDetails } from 'parametric-human/hands/wear';
import { makeup } from 'parametric-human/makeup';
import { braces } from 'parametric-human/mouth/braces';
import { dentition } from 'parametric-human/mouth/dentition';
import { loadHuman } from 'parametric-human/node';
import { cold } from 'parametric-human/physiology';
import { createFluidMesh } from 'parametric-human/physiology/fluid-mesh';
import { createUmbrella } from 'parametric-human/props/umbrella';
import { createHairPhysics, createWeather, createWetLook, planFluid, planeSurface } from 'parametric-human/solvers';
import { sunburn } from 'parametric-human/sunburn';
import { sweating } from 'parametric-human/sweat';
import { crying } from 'parametric-human/tears';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';
import { ground } from '../../src/studio/stage.mjs';
import { dress } from '../../src/studio/surfaces.mjs';
import { syntheticHuman } from './synthetic.mjs';

const sources = { MeshDepthMaterial: 'depth', MeshDistanceMaterial: 'distance', MeshBasicMaterial: 'basic', MeshPhysicalMaterial: 'physical', MeshStandardMaterial: 'physical' };

/** The shader of a material before and after the edits. `change` may alter what three.js hands over. */
export function edited(material, change = shader => shader) {
  const { vertexShader, fragmentShader } = ShaderLib[sources[material.type]], shader = change({ vertexShader, fragmentShader, uniforms: {}, defines: {} });
  material.onBeforeCompile(shader, null);
  return shader;
}

/** Calls `look(label, material)` for each material that edits its shader, once per program. With `folder`, for the skin, eyes and mouth of its adults too. */
export async function editedMaterials(look, folder) {
  const seen = new Set();
  const show = (label, ...roots) => {
    for (const root of roots) root.traverse(mesh => {
      for (const material of [mesh.material, mesh.customDepthMaterial, mesh.customDistanceMaterial].flat()) {
        if (!sources[material?.type] || !Object.hasOwn(material, 'onBeforeCompile')) continue;
        const key = material.type + material.name + material.customProgramCacheKey();
        if (seen.has(key)) continue;
        seen.add(key);
        look(label + ', ' + (material.name || material.type), material);
      }
    });
  };
  const figure = (label, base, recipe, { plugins = [], library, then } = {}) => {
    const human = assembleHuman(base, recipe, { plugins, ...library && { library } });
    show(label, human.root);
    then?.(human);
    human.dispose();
  };
  const studio = human => {
    const undress = dress(human.lod.flat(), {});
    show('studio', human.root);
    undress();
  };
  const synthetic = syntheticHuman(), library = registerLegwear(), weather = createWeather({ velocity: [0, 0, -4], rain: 4, wetness: .7 }), dye = [{ kind: 'highlights' }];
  const wet = human => {
    const hair = createHairPhysics(human), umbrella = createUmbrella();
    show('moving hair', human.root);
    const wetness = createWetLook(human, weather, { umbrella });
    show('rain', human.root, umbrella);
    wetness.dispose();
    hair.dispose();
    umbrella.userData.dispose();
  };
  figure('dressed', synthetic, { level: 'live', wardrobe: ['oxford_shirt', 'jeans', 'derby'], hair: 'long_layers', accessories: ['glasses', 'knit_scarf'] }, { then: human => { studio(human); wet(human); } });
  figure('evening', synthetic, { level: 'still', wardrobe: ['wrap_dress', { id: 'sheer_tights', sheen: 'satin' }], hair: { id: 'long_waves', color: '#4a2f22', dye }, accessories: ['stud'] }, { library, then: studio });
  figure('curls', synthetic, { level: 'live', hair: { id: 'afro', color: '#231a15', dye } });
  figure('beard', synthetic, { level: 'live', hair: 'buzz', facialHair: 'full_beard', wardrobe: ['peacoat', 'trousers'] }, { then: wet });
  figure('stubble', synthetic, { level: 'preview', hair: 'shaved', facialHair: 'stubble' });
  figure('crowd level', synthetic, { level: 'crowd', hair: 'short', wardrobe: ['hoodie', 'jeans'] });

  const human = assembleHuman(synthetic, { wardrobe: ['hoodie', 'jeans'] }), nod = { duration: 1, frames: 4, pose: (human, t) => human.setPose({ surfaceY: 0, joints: { neck: { pitch: 20 * t } } }) };
  const person = bakePerson(human, { levels: [{ triangles: 1200, texels: 256, reach: .03, samples: 1 }, { triangles: 300, texels: 64, reach: .06, samples: 1 }], clips: { nod } });
  const crowd = createCrowd([person], { blocks: false }), release = crowd.promote(crowd.add(person), human, { clips: { nod } });
  show('crowd', crowd.root, human.root);
  release();
  crowd.dispose();
  human.dispose();

  for (const fluid of ['water', 'juice', 'blood']) {
    const film = createFluidMesh(planFluid({ fluid, at: [0, .3, .1], direction: [0, .2, -1], diameter: .002, speed: 1.5, duration: .1, surfaces: [planeSurface()] }), { detail: .002 });
    show(fluid, film.object);
    film.dispose();
  }
  look('studio, floor', ground({}).material);

  if (folder) for (const [file, bare] of [['female_base', false], ['male_base', true]]) {
    const path = join(folder, file + '.glb');
    if (!existsSync(path)) continue;
    const base = await loadHuman(path), wardrobe = ['basic_top', 'basic_shorts'], nails = { length: 3, color: '#7d1f2d' };
    figure(file, base, { level: 'live', wardrobe, nails }, { then: studio });
    figure(file + ' for a crowd', base, { level: 'crowd', wardrobe });
    figure(file + ' with every layer', base, { level: 'preview', age: 58, wardrobe, nails, hair: bare ? 'buzz' : { id: 'long_waves', color: '#4a2f22', dye }, brows: { color: '#6d4a2f' }, bodyHair: { chest: .8, arms: .8 }, accessories: ['lobe_stud', 'nostril_stud', 'lip_stud', 'tragus_stud'] }, {
      plugins: [handDetails({ calluses: .6, arthritis: .4 }), eyeConditions({ ptosis: { eye: 'l' }, bloodshot: .5 }), crying(), sweating(), sunburn({ clothing: ['tee'] }), cold(), makeup({ foundation: true, lipstick: { color: '#a3303b' }, eyeliner: true, blush: true }), ...bare ? [dentition({ missing: [14] })] : [braces({ ties: ['#d8307a'], elastics: 'class2' })]],
      then(human) {
        human.setPose({ sweat: { level: .7 }, sunburn: { dose: 16, days: 5 }, cold: .8, tears: { level: 1, time: 2 } });
        show(file + ' posed', human.root);
        studio(human);
        wet(human);
      },
    });
  }
}
