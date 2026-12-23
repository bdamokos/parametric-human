// Living skin: regions, pigment, relief and blood of one figure. All of it
// comes from one description on the resting body, and only a few uniforms
// change with a pose. Folds follow the weights of the expressions on the GPU.
import { BufferAttribute, Vector2, Vector3, Vector4 } from 'three';
import { contract } from './contract.mjs';
import { releaseShared, shareGeometry } from './geometry.mjs';
import { fine } from './face-features.mjs';
import { reaches } from './ladder.mjs';
import { finite } from './math.mjs';
import { random } from './skin/chart.mjs';
import { creaseMaps, lasting, ownLines } from './skin/creases.mjs';
import { grainTile, marksTile } from './skin/patterns.mjs';
import { foldRelief, openings, paintedSkin, vellus } from './skin/film.mjs';
import { regionFields } from './skin/regions.mjs';
import { skinShader } from './skin/shader.mjs';
import { atWork, strainTable, strainTexture, sumStrain, TARGETS } from './skin/strain.mjs';
import { pigments } from './skin/tone.mjs';
import { chartAt, onHead } from './skin/chart.mjs';

const { asset, targets } = contract;

/** Traits of the skin and what a recipe leaves unsaid. */
export const skinDefaults = Object.freeze({ freckles: 0, moles: .3, pores: 1, oil: .4, fuzz: .5, creases: 1, lips: .5 });

// What a person keeps for life. Weight, muscle, age and a build named in the
// recipe change over the years, and freckles stay where they were. So do they
// for a finer feature of the same face or another skull.
const kept = ['curvy', 'height_delta', 'shoulder_width', 'face_narrow'];
/** What tells one person from another, however the recipe was written. */
export function personOf({ family, variant, skinHex, morphs = {}, face, asymmetry }) {
  const shape = (values, names) => names.filter(name => Math.round(1e3 * values?.[name])).sort().map(name => [name, Math.round(1e3 * values[name])]);
  return [family, variant, skinHex?.toLowerCase?.(), shape(morphs, kept), shape(face, Object.keys(face ?? {}).filter(name => !fine.includes(name) && !name.startsWith('skull'))), asymmetry?.seed ?? 0];
}

/**
 * Complete the traits of a recipe. Without a `seed`, freckles and moles follow
 * from `person`, so each figure has its own and keeps them.
 */
export function skinTraits(given = {}, person = '') {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected skin as an object');
  const traits = { ...skinDefaults, seed: 0 };
  for (const letter of JSON.stringify(person)) traits.seed = Math.imul(traits.seed ^ letter.charCodeAt(0), 16777619) >>> 0;
  for (const [name, value] of Object.entries(given)) {
    if (!Object.hasOwn(traits, name)) throw new RangeError('Unknown skin trait ' + name);
    const top = name === 'seed' ? 2 ** 32 : ['pores', 'creases'].includes(name) ? 2 : 1;
    if (finite(value, 'skin.' + name) < 0 || value > top) throw new RangeError('Expected skin.' + name + ' from 0 to ' + top);
    traits[name] = value;
  }
  return traits;
}

const bloodKeys = ['blush', 'heat', 'pallor'];
export function bloodFlow(given = {}) {
  if (given === null || typeof given !== 'object') throw new TypeError('Expected blood as an object');
  const flow = { blush: 0, heat: 0, pallor: 0 };
  for (const [name, value] of Object.entries(given)) {
    if (!bloodKeys.includes(name)) throw new RangeError('Unknown blood flow ' + name);
    if (finite(value, 'blood.' + name) < 0 || value > 1) throw new RangeError('Expected blood.' + name + ' from 0 to 1');
    flow[name] = value;
  }
  return flow;
}

/**
 * Prepare one skin mesh. `rich` meshes get the shader, others only the tone of
 * each region in their vertex colours.
 */
export function installSkin(figure, { traits, years }) {
  const { meta, skeleton, lod, detail } = figure, cleanup = [], fine = reaches(detail, 'skin', 'layered');
  if (!reaches(detail, 'skin', 'mapped')) return null;
  const reference = meta.appearance?.albedoReference ?? 1, lines = years?.lines ?? 0;
  const age = years ? (lines.front + lines.outer + lines.smile + lines.mouth) / 4 : 0, dry = years?.dry ?? 0;
  const bodies = [...new Set(lod.flat())].filter(mesh => mesh.material.name === asset.materials.skin && mesh.material.map && mesh.geometry.attributes.uv);
  if (!bodies.length) return null;
  const tone = pigments(bodies[0].material.color.clone().multiplyScalar(reference).toArray());
  const next = random(traits.seed), folds = ownLines(traits.seed + 5);
  const uniforms = {
    // Where folding begins, where it is complete, and how deep it goes. Older skin gives way sooner.
    skinGive: { value: new Vector4(.04 - .015 * age, .21 - .06 * age, (.66 + .34 * age) * traits.creases, 0) },
    skinBlood: { value: new Vector4(0, 0, 0, 1) },
    // Pigment of a freckle and of a mole, then how uneven pigment and blood lie.
    skinLook: { value: new Vector4(.42 / (1 + .5 * tone.melanin), 1.25, .08 + .06 * tone.melanin + .1 * dry, .07 + .16 * dry) },
    // Sun spots, then tendons and veins on the back of the hands.
    skinAge: { value: new Vector2(years ? years.spots / (1 + 1.2 * tone.melanin) : 0, years?.hands ?? 0) },
    skinSeed: { value: new Vector3(next(), next(), next()) },
    skinShow: { value: new Vector2(traits.freckles ** .4, .55 * traits.moles) },
    // Relief shows by its shine on dark skin, so the same depth would look coarser there.
    skinWet: { value: new Vector3(traits.pores / (1 + .12 * tone.melanin), 2 * traits.oil, 1 / (1 + .2 * tone.melanin)) },
    // Down is as dark as the hair of the head. Melanin also stops light that would spread.
    skinDown: { value: new Vector2(.2 * traits.fuzz / (1 + 1.6 * tone.melanin), 1.1 / (1 + .35 * tone.melanin)) },
    skinMarks: { value: null }, skinGrain: { value: null }, skinPits: { value: null }, skinSlopes: { value: null }, skinHeights: { value: null },
    skinStrain: { value: null }, skinWork: { value: null }, skinTargets: { value: 0 }, skinGradient: { value: 1 },
  };
  const rich = [];
  for (const mesh of bodies) {
    const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source), { position, uv } = source.attributes;
    const fields = regionFields({ mesh, skeleton, pigment: tone, rich: lod[0].includes(mesh), seed: traits.seed, lips: traits.lips, uneven: years?.uneven, folds: years?.lines.neck });
    geometry.setAttribute('color', new BufferAttribute(fields.tone, 3));
    mesh.material.vertexColors = true;
    cleanup.push(() => {
      mesh.geometry = source;
      releaseShared(geometry, source);
    });
    if (!lod[0].includes(mesh)) continue;
    const table = strainTable(mesh, targets.expression), fold = new Float32Array(4 * position.count);
    for (let i = 0; i < position.count; i++) {
      const u = uv.getX(i), v = uv.getY(i), [a, b] = onHead(u, v) ? lasting(...chartAt(u, v), lines, folds) : [0, 0];
      fold.set([a * traits.creases, b * traits.creases, table.rows[i], table.rows[i]], 4 * i);
      // Older skin divides into coarser cells and gives less oil.
      fields.zone[4 * i + 1] *= 1 + 1.3 * dry;
      fields.zone[4 * i + 2] -= .25 * dry;
    }
    geometry.setAttribute('skinZone', new BufferAttribute(fields.zone, 4));
    geometry.setAttribute('skinFlow', new BufferAttribute(fields.flow, 4));
    geometry.setAttribute('skinMark', new BufferAttribute(fields.marks, 3));
    geometry.setAttribute('skinBack', new BufferAttribute(fields.back, 4));
    geometry.setAttribute('skinFold', new BufferAttribute(fold, 4));
    // The lips and lids move in `position`. Pores stay where they were.
    geometry.setAttribute('skinPlace', new BufferAttribute(position.array.slice(), 3));
    const maps = creaseMaps(fine ? 2048 : 1024);
    const strain = strainTexture(table), work = new Float32Array(2 * TARGETS);
    cleanup.push(strain.release);
    const own = { ...uniforms, skinStrain: { value: strain.texture }, skinTargets: { value: table.width }, skinWork: { get value() { return atWork(table, mesh.morphTargetInfluences, work); } },
      skinSlopes: { value: maps.slopes }, skinHeights: { value: maps.heights }, skinMarks: { value: marksTile() },
      skinGrain: { value: fine ? grainTile().slopes : null }, skinPits: { value: fine ? grainTile().pits : null }, skinGradient: { value: maps.gradient } };
    const { material } = mesh;
    material.onBeforeCompile = shader => skinShader(shader, own, fine);
    material.customProgramCacheKey = () => fine ? 'skin-fine' : 'skin';
    material.userData.skin = { ...traits, melanin: tone.melanin, blood: tone.blood };
    rich.push({ mesh, table });
    if (fine) cleanup.push(richerSkin(mesh, table, uniforms, { ...traits, amount: traits.fuzz, melanin: tone.melanin }));
  }
  // Every level has the same UVs, so the copy of any of them shows what the finest has.
  const finest = rich[0]?.mesh, whole = {};
  for (const mesh of finest ? bodies : []) {
    mesh.userData.wholeColour = width => {
      const blood = uniforms.skinBlood.value;
      if (whole.width !== width || !blood.equals(whole.blood)) Object.assign(whole, { width, blood: blood.clone(), map: paintedSkin(finest, uniforms, { width, whole: true }) });
      return whole.map;
    };
    cleanup.push(() => delete mesh.userData.wholeColour);
  }
  const flow = { blush: 0, heat: 0, pallor: 0 };
  return {
    traits, tone, uniforms,
    /** Strain per vertex of the finest body: pressure across the two layers of creases, and the change of area. */
    strain: () => rich.map(({ mesh, table }) => sumStrain(table, mesh.morphTargetInfluences)),
    update(entry) {
      Object.assign(flow, bloodFlow(entry.blood));
      uniforms.skinBlood.value.set(.42 * flow.blush, .4 * flow.heat, .25 * flow.pallor, 1);
      // Heat brings sweat, which gathers where the skin is oily.
      uniforms.skinWet.value.y = 2 * traits.oil + .9 * flow.heat;
    },
    dispose: () => cleanup.reverse().forEach(release => release()),
  };
}

// What only a path tracer can use, made when an exporter asks for it.
function richerSkin(mesh, table, uniforms, traits) {
  const film = mesh.userData.film ??= {}, had = Object.getOwnPropertyDescriptors(film);
  const forearms = mesh.skeleton.bones.map(bone => /^lowerarm/.test(bone.name));
  const arms = i => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    let sum = 0;
    for (let j = 0; j < skinWeight.itemSize; j++) if (forearms[skinIndex.getComponent(i, j)]) sum += skinWeight.getComponent(i, j);
    return sum;
  };
  let folds, paint, colour;
  Object.defineProperties(film, {
    displacement: { configurable: true, enumerable: true, get() {
      const links = mesh.geometry.attributes.skinFold, rows = new Int32Array(2 * links.count);
      for (let i = 0; i < links.count; i++) rows.set([links.getZ(i), links.getW(i)], 2 * i);
      folds?.dispose();
      const relief = foldRelief(mesh, openings(sumStrain(table, mesh.morphTargetInfluences, rows), links, uniforms.skinGive.value), traits.melanin);
      folds = relief.map;
      const other = had.displacement?.get ? had.displacement.get.call(film) : had.displacement?.value;
      return other ? [other, relief].flat() : relief;
    } },
    surface: { configurable: true, enumerable: true, get() {
      const blood = uniforms.skinBlood.value;
      // Frames with the same blood share one picture.
      if (!paint || !blood.equals(colour)) {
        paint?.base_color.map.dispose();
        colour = blood.clone();
        paint = { base_color: { map: paintedSkin(mesh, uniforms), value: mesh.material.color.toArray() },
          subsurface_radius: .0015 / (1 + .38 * traits.melanin), coat_weight: .06 + .2 * traits.oil, coat_roughness: .36 };
      }
      return paint;
    } },
    strands: { configurable: true, enumerable: true, value: () => traits.fuzz ? vellus(mesh, traits, arms) : null },
  });
  return () => {
    folds?.dispose();
    paint?.base_color.map.dispose();
    for (const name of ['displacement', 'surface', 'strands']) delete film[name];
    Object.defineProperties(film, had);
  };
}

/** Give the corners that subdivision adds the strain between their parents. It may run once for every pass. */
export function linkFolds(geometry, edges, start) {
  const { skinFold } = geometry.attributes, a = skinFold.array;
  edges.forEach(([i, j], k) => {
    const o = 4 * (start + k), first = a[4 * i + 2], last = a[4 * j + 3];
    a[o] = .5 * (a[4 * i] + a[4 * j]);
    a[o + 1] = .5 * (a[4 * i + 1] + a[4 * j + 1]);
    a[o + 2] = first;
    a[o + 3] = last === first ? a[4 * j + 2] : last;
  });
}
