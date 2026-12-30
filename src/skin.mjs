// Living skin: regions, pigment, relief and blood of one figure. All of it
// comes from one description on the resting body, and only a few uniforms
// change with a pose. Folds follow the weights of the expressions on the GPU.
import { BufferAttribute, FrontSide, Vector2, Vector3, Vector4 } from 'three';
import { contract } from './contract.mjs';
import { releaseShared, shareGeometry } from './geometry.mjs';
import { fine } from './face-features.mjs';
import { reaches } from './ladder.mjs';
import { finite } from './math.mjs';
import { pressureAmounts } from './physiology/pressure.mjs';
import { random } from './skin/chart.mjs';
import { creaseMaps, isFirm, lasting, ownLines } from './skin/creases.mjs';
import { patternTiles } from './skin/patterns.mjs';
import { divideOf, sealSkin, skinFields } from './skin/fields.mjs';
import { rising } from './skin/flush-tint.mjs';
import { paintTiles, planTiles, sheetParts, tileShader } from './skin/tiles.mjs';
import { foldRelief, layerRelief, openings, paintedSkin, vellus } from './skin/film.mjs';
import { regionFields } from './skin/regions.mjs';
import { flushLayer, skinShader } from './skin/shader.mjs';
import { atWork, strainTable, strainTexture, sumStrain, TARGETS } from './skin/strain.mjs';
import { bloodClouds, cloudy, lightReach, lossSeen, pigments, veinTint } from './skin/tone.mjs';
import { layering, layerTexture, readSurface, skinSurface, vertexPaint } from './skin/layers.mjs';
import { anyLarge, paintPatches, sheenUniforms } from './skin/extra.mjs';
import { bareSpots, hairTest, hornLayer, paintConditions, paintMarks, plasters, skinConditions, skinMark, visibleFar } from './skin/marks.mjs';
import { plaster } from './skin/plaster.mjs';
import { striaePaint } from './skin/striae.mjs';
import { tan } from './skin/tan.mjs';
import { paintingVeins } from './skin/veins.mjs';
import { legVeins } from './skin/leg-veins.mjs';
import { chartAt, onHead } from './skin/chart.mjs';
import { tattooing } from './skin/ink.mjs';
import { amounts, bodyZones, FLUSH_REGIONS, SUN, zoneAttribute, ZONES } from './skin/zones.mjs';

const { asset, targets } = contract;

/** Traits of the skin and what a recipe leaves unsaid. */
export const skinDefaults = Object.freeze({ freckles: 0, moles: .3, pores: 1, oil: .4, fuzz: .5, creases: 1, lips: .5, veins: 0, varicose: 0, spider_veins: 0, tan_lines: 0,
  ...Object.fromEntries(skinConditions.map(name => [name, 0])), marks: Object.freeze([]), tattoos: Object.freeze([]) });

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
    if (!Object.hasOwn(traits, name)) throw new RangeError('Unknown skin trait ' + name + ', not one of ' + Object.keys(traits).join(', '));
    if (name === 'marks') {
      if (!Array.isArray(value)) throw new TypeError('Expected skin.marks as a list');
      traits.marks = value.map(skinMark);
      continue;
    }
    if (name === 'tattoos') {
      if (!Array.isArray(value)) throw new TypeError('Expected skin.tattoos as a list');
      traits.tattoos = value.map(tattooing.check);
      continue;
    }
    const top = name === 'seed' ? 2 ** 32 : ['pores', 'creases'].includes(name) ? 2 : 1;
    if (finite(value, 'skin.' + name) < 0 || value > top) throw new RangeError('Expected skin.' + name + ' from 0 to ' + top);
    traits[name] = value;
  }
  return traits;
}

const bloodKeys = ['blush', 'heat', 'pallor', 'sunburn'], flushed = Object.keys(FLUSH_REGIONS);
export function bloodFlow(given = {}) {
  if (given === null || typeof given !== 'object') throw new TypeError('Expected blood as an object');
  const flow = { blush: 0, heat: 0, pallor: 0, sunburn: 0, regions: {} };
  for (const [name, value] of Object.entries(given)) {
    if (name === 'regions') {
      flow.regions = amounts(value, flushed, 'blood.regions');
      continue;
    }
    if (!bloodKeys.includes(name)) throw new RangeError('Unknown blood flow ' + name + ', not one of ' + [...bloodKeys, 'regions'].join(', '));
    if (finite(value, 'blood.' + name) < 0 || value > 1) throw new RangeError('Expected blood.' + name + ' from 0 to 1');
    flow[name] = value;
  }
  return flow;
}

/**
 * Prepare one skin mesh. `rich` meshes get the shader, others only the tone of
 * each region in their vertex colours. `sore` gives items of paint that go with
 * another part of the body, such as the skin round bitten nails.
 */
export function* installSkin(figure, { traits: given, identity, years, sore, patches = [], paint = () => [] }) {
  // Severe patchy loss also takes a part of the beard and of one brow.
  const { hairLoss: loss } = figure, traits = { ...given, fuzz: given.fuzz * (1 - (loss?.lost.down ?? 0)) };
  const spots = loss?.id === 'alopecia_areata' && loss.strength >= .6 ? ['l', 'r'].slice(loss.seed % 2).slice(0, 1).flatMap(side => [['jaw_' + side, 9 + 8 * loss.strength, [0, 0]], ['brow_' + side, 5 + 3 * loss.strength, [6, 0]]]) : [];
  if (figure.meta.stage !== 'adult' && traits.marks.some(({ id }) => id === 'healed_self_harm_scars')) throw new RangeError('healed_self_harm_scars are for adult figures');
  if (figure.meta.stage !== 'adult' && traits.marks.some(({ at }) => at === 'buttock')) throw new RangeError('Marks at buttock are for adult figures');
  const { meta, skeleton, lod, detail } = figure, cleanup = [], fine = reaches(detail, 'skin', 'layered'), adult = meta.stage === 'adult';
  const mapped = reaches(detail, 'skin', 'mapped'), recovery = figure.postpartum;
  const marked = patches.length || recovery?.striae || traits.marks.some(mark => mark.minutesSinceRelease === undefined || pressureAmounts(mark).depth) || skinConditions.some(name => traits[name]);
  // The skin over the veins of the hands gets thinner with age. Swelling hides them, and the tendons.
  const flat = 1 - .8 * (figure.swelling?.hands ?? 0), drawn = (traits.veins + .6 * (1 - traits.veins) * (years?.hands ?? 0)) * flat;
  const legs = traits.varicose || traits.spider_veins;
  const covers = traits.marks.some(({ id }) => id === 'plaster');
  const far = visibleFar(traits) || anyLarge(patches) || tattooing.far(traits.tattoos);
  if (!mapped && !far && !traits.tan_lines && !covers) return null;
  const reference = meta.appearance?.albedoReference ?? 1, lines = years?.lines ?? 0, firm = isFirm(years?.lines);
  const age = years ? (lines.front + lines.outer + lines.smile + lines.mouth) / 4 : 0, dry = years?.dry ?? 0, sheen = 2 * traits.oil - .5 * dry;
  const bodies = [...new Set(lod.flat())].filter(mesh => mesh.material.name === asset.materials.skin && (mesh.material.map || !mapped) && mesh.geometry.attributes.uv);
  if (!bodies.length) return null;
  const tone = pigments(bodies[0].material.color.clone().multiplyScalar(bodies[0].material.map ? reference : 1).toArray()), tint = veinTint(tone.melanin);
  // Scars of the chest lie on its middle or on the fold below, wherever its shape puts them.
  const operated = (side, on) => {
    const { chest } = figure, middle = chest?.middle(side), fold = middle && chest.fold(side);
    return middle && { point: on === 'fold' ? fold : middle, down: Math.max(20, 1080 * middle.distanceTo(fold) - 18) };
  };
  const itemsOn = surface => [
    ...paintMarks(surface, traits.marks, { seed: traits.seed, skin: tone, apex: operated }),
    ...paintConditions(surface, traits, { seed: traits.seed, skin: { ...tone, adult: figure.meta.stage === 'adult' } }),
    ...paintPatches(surface, patches, figure),
    ...(recovery?.striae ? striaePaint(surface, recovery, traits.seed, tone) : []),
  ];
  let bald = null, white = null;
  const drawings = traits.tattoos.length ? yield* tattooing.draw(traits.tattoos, traits.seed) : [];
  // A body without pictures of its own takes the large marks into its vertex colours.
  const stain = (mesh, colour) => {
    const surface = skinSurface(mesh, skeleton), items = itemsOn(surface);
    vertexPaint(surface, items.filter(item => item.large), colour, tint, tone.filter);
    if (!mapped) white ??= hairTest(surface, items.filter(item => item.large), mesh.geometry.attributes.position, 'white');
    if (drawings.length) tattooing.stain(surface, drawings, tone, colour);
  };
  const recolour = (mesh, colour) => {
    const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source);
    geometry.setAttribute('color', new BufferAttribute(colour, 3));
    mesh.material.vertexColors = true;
    cleanup.push(() => {
      mesh.geometry = source;
      releaseShared(geometry, source);
    });
    return geometry;
  };
  // Plasters copy the finished body, so they wait for the first pose.
  const strips = covers ? bodies.map(mesh => ({ mesh, rest: [...mesh.morphTargetInfluences ?? []], list: plasters(skinSurface(mesh, skeleton), traits.marks, traits.seed) })) : [];
  const cover = () => {
    for (const { mesh, rest, list } of strips.splice(0)) for (const { mark, frame } of list) {
      const strip = plaster(mesh, frame, mark, rest, lod[0].includes(mesh) ? .0007 : .0014);
      if (!strip) continue;
      strip.visible = mesh.visible;
      for (const level of lod) if (level.includes(mesh)) level.push(strip);
      cleanup.push(() => {
        strip.geometry.dispose();
        strip.material.dispose();
      });
    }
  };
  if (!mapped) {
    for (const mesh of bodies) {
      const { position, color } = mesh.geometry.attributes, colour = color ? Float32Array.from({ length: 3 * position.count }, (_, i) => color.getComponent(i / 3 | 0, i % 3)) : new Float32Array(3 * position.count).fill(1);
      if (traits.tan_lines) tan(mesh, skeleton, traits.tan_lines, tone, colour);
      if (far) stain(mesh, colour);
      recolour(mesh, colour);
    }
    return { traits, tone, white, uniforms: {}, strain: () => [], update(entry) {
      bloodFlow(entry.blood);
      cover();
    }, dispose: () => cleanup.reverse().forEach(release => release()) };
  }
  const next = random(traits.seed), folds = ownLines(traits.seed + 5);
  const uniforms = {
    // Where folding begins, where it is complete, and how deep it goes. Older skin gives way sooner, and its lines are cut deeper.
    skinGive: { value: new Vector4(.04 - .015 * age, .21 - .06 * age, (.66 + .34 * age) * traits.creases, .7 * age) },
    skinBlood: { value: new Vector4(0, 0, 0, 1) },
    // Pigment of a freckle and of a mole, then how uneven pigment and blood lie.
    skinLook: { value: new Vector4(.42 / (1 + .5 * tone.melanin), 1.25, .08 + .06 * tone.melanin + .2 * dry, (.07 + .3 * dry) * bloodClouds(tone.melanin)) },
    skinCloud: { value: new Vector3(...cloudy(tone.melanin)) },
    // What blood absorbs that rises into this skin.
    skinRise: { value: new Vector3(...rising(tone.melanin)) },
    // Sun spots, then tendons on the back of the hands.
    skinAge: { value: new Vector2(years ? years.spots / (1 + 1.2 * tone.melanin) : 0, (years?.hands ?? 0) * flat) },
    skinSeed: { value: new Vector3(next(), next(), next()) },
    skinShow: { value: new Vector2(traits.freckles ** .4, .55 * traits.moles) },
    // Keep full pores and micro-furrows on dark skin so highlights break up naturally; calm the broad shine gently.
    skinWet: { value: new Vector4(traits.pores * (1 + .5 * dry), sheen, 1 + .8 * dry, .028 * Math.min(1, .55 * tone.melanin)) },
    // Down is as dark as the hair of the head. Melanin also stops light that would spread.
    skinDown: { value: new Vector2(.2 * traits.fuzz / (1 + 1.6 * tone.melanin), 1.1 / (1 + .35 * tone.melanin)) },
    skinPattern: { value: null }, skinCrease: { value: null }, skinDivide: { value: null },
    skinStrain: { value: null }, skinWork: { value: null }, skinTargets: { value: 0 }, skinGradient: { value: 1 },
  };
  const rich = [], layers = [], flush = new Float32Array(ZONES.length + 1), drained = Math.min(1, lossSeen(tone.melanin) / lossSeen(.7));
  const zones = new Map(), bloodNow = () => [...uniforms.skinBlood.value.toArray(), ...flush].join();
  // The mesh keeps the shape of the base, but the joints have moved with the identity.
  const joints = new Map(skeleton.bones.map(({ name }, i) => {
    const at = new Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
    for (const [target, offsets] of Object.entries(figure.meta.jointOffsets)) if (identity[target] && offsets[name]) at.addScaledVector(new Vector3().fromArray(offsets[name]), -identity[target]);
    return [name, at];
  }));
  for (const mesh of bodies) {
    yield;
    const { position, uv } = mesh.geometry.attributes;
    const fields = yield* regionFields({ mesh, skeleton, joints, pigment: tone, rich: lod[0].includes(mesh), seed: traits.seed, lips: traits.lips, form: figure.form.skin, uneven: years?.uneven, folds: years?.lines });
    if (traits.tan_lines) tan(mesh, skeleton, traits.tan_lines, tone, fields.tone, i => fields.marks[3 * i + 1]);
    if (!lod[0].includes(mesh) && far) stain(mesh, fields.tone);
    yield;
    const geometry = recolour(mesh, fields.tone);
    if (!lod[0].includes(mesh)) continue;
    const table = yield* strainTable(mesh, targets.expression, adult), fold = new Float32Array(4 * position.count);
    yield;
    for (let i = 0; i < position.count; i++) {
      const u = uv.getX(i), v = uv.getY(i), [a, b] = onHead(u, v) ? lasting(...chartAt(u, v), lines, folds, adult) : [0, 0];
      fold.set([a * traits.creases, b * traits.creases, table.rows[i], table.rows[i]], 4 * i);
      // Older skin has deeper fine lines and gives less oil.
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
    yield;
    const creases = yield* creaseMaps(fine ? 2048 : 1024, firm), pattern = yield* patternTiles(fine);
    yield;
    const strain = strainTexture(table), work = new Float32Array(2 * TARGETS);
    cleanup.push(strain.release);
    const own = { ...uniforms, skinStrain: { value: strain.texture }, skinTargets: { value: table.width }, skinWork: { get value() { return atWork(table, mesh.morphTargetInfluences, work); } },
      skinPattern: { value: pattern }, skinCrease: { value: creases.texture }, skinGradient: { value: creases.gradient }, skinDivide: { value: new Vector2() } };
    // Holes of piercings, a few millimetres wide.
    const { material } = mesh, holes = paint(tone), body = holes.length || marked || drawings.length || spots.length || drawn > .02 || legs || sore ? yield* readSurface(mesh, skeleton) : null, items = body ? [...itemsOn(body), ...bareSpots(body, spots), ...holes, ...sore?.(mesh, tone) ?? []] : [];
    yield;
    const tattooed = drawings.length ? yield* tattooing.on(body, drawings, tone, fine, width => drawing && (width ? painted(width) : true)) : null, ink = tattooed?.ink;
    if (tattooed) items.push(...tattooed.marks);
    yield;
    const vessels = body ? yield* veins(body, drawn, traits.seed, identity, years?.hands) : [];
    if (body && legs) vessels.push(...yield* legVeins(body, traits, { seed: traits.seed, skin: tone, soft: Math.max(0, identity.weight ?? 0, identity.body_fat_soft ?? 0) }));
    yield;
    const drawing = body && (yield* layering(body, [...items, ...vessels], tone.melanin)), size = fine ? 512 : 256, tiles = drawing && planTiles(items, drawing.windows.length && size);
    let share = 0, sheens = null;
    const parts = drawing && [...drawing.windows.map(({ u, v, size }) => new Vector4(u, v, 1 / size, 0)), ...sheetParts(tiles)];
    // The slopes have a scale of their own in each part.
    const painted = width => {
      const raise = fine ? 1 : 1.8, { texture, slopes, ...more } = tiles ? paintTiles(drawing, tiles, width, raise) : layerTexture(drawing, width, raise);
      ({ share } = more);
      slopes.forEach((slope, i) => { parts[i].w = slope; });
      return texture;
    };
    bald ??= body && hairTest(body, items, position, 'bald');
    white ??= body && hairTest(body, items, position, 'white');
    if (drawing) {
      let plain = null;
      sheens = sheenUniforms(items);
      // Painted when the figure is first drawn. Marks and ink of one person share a picture.
      const picture = () => ink ? ink.picture() : plain ??= painted(tiles?.width ?? size);
      Object.assign(own, { skinVein: { value: new Vector3(...tint) }, skinFilter: { value: new Vector3(...tone.filter) }, skinParts: { get value() { return picture() && parts; } }, skinOwn: { get value() { return picture(); } } }, sheens);
      cleanup.push(() => plain?.dispose());
    }
    if (ink) cleanup.push(ink.dispose);
    // The body is closed, so its inside is never in view.
    material.side = FrontSide;
    // Skin holds no metal, so the picture of it would take a texture unit for nothing.
    if (!material.metalness) material.metalnessMap = null;
    material.onBeforeCompile = shader => {
      skinShader(shader, own, fine, layers);
      if (tiles) tileShader(shader, tiles, () => own.skinOwn.value && share);
      ink?.shade(shader);
    };
    material.customProgramCacheKey = () => (fine ? 'skin-fine' : 'skin') + (drawing ? '-' + parts.length : '') + (sheens ? '-sheen' + sheens.skinSheenAt.value.length : '') + (tiles ? '-tiles' + tiles.count + '-' + tiles.sheets : '') + (ink?.key ?? '');
    material.userData.skin = { ...traits, melanin: tone.melanin, blood: tone.blood };
    rich.push({ mesh, table, drawing, ink, divide: own.skinDivide.value });
    yield;
    if (fine) cleanup.push(richerSkin(mesh, table, uniforms, drawing, { ...traits, amount: traits.fuzz, melanin: tone.melanin, tone, bald, firm, ink, scale: figure.form.skin.down, flushOf, bloodNow }));
  }
  // The flush of each vertex as in the shader, without its patches.
  function flushOf(mesh) {
    const own = flush.some(Boolean) && zones.get(mesh), { blush, heat } = skinFields(mesh);
    return own ? i => {
      let sum = 0;
      for (let z = 0; z < ZONES.length; z++) sum += flush[z] * own.at(i, z);
      const face = own.at(i, 0) + own.at(i, 1);
      return sum * (1 - face + face * (.64 + .3 * blush.get(i) + .25 * heat.get(i))) + flush[ZONES.length] * own.at(i, SUN);
    } : null;
  }
  // Every level has the same UVs, so the copy of any of them shows what the finest has.
  const { mesh: finest, drawing, ink } = rich[0] ?? {}, whole = {};
  for (const mesh of finest ? bodies : []) {
    mesh.userData.wholeColour = width => {
      const blood = bloodNow();
      if (whole.width !== width || blood !== whole.blood) Object.assign(whole, { width, blood, map: paintedSkin(finest, uniforms, drawing, tone, { width, whole: true, ink, flush: flushOf(finest) }) });
      return whole.map;
    };
    cleanup.push(() => delete mesh.userData.wholeColour);
  }
  // Another layer on the skin: what it adds to the shader, and `prepare(mesh, zones, material)`
  // for attributes. One that is `over` the others comes after them. Nothing of it exists until then.
  function extend(layer) {
    if (layers.some(({ key }) => key === layer.key)) return;
    layers.push(layer);
    // What runs over all the others comes last.
    layers.sort((a, b) => !!a.over - !!b.over);
    for (const { mesh } of rich) {
      const { material } = mesh, key = material.customProgramCacheKey;
      material.customProgramCacheKey = () => key.call(material) + '+' + layer.key;
      layer.prepare?.(mesh, zones.get(mesh), material);
      material.needsUpdate = true;
    }
  }
  /** Shares of the zones of the body on each finest skin mesh. The first call measures them. */
  function zoned() {
    if (!zones.size) {
      for (const { mesh } of rich) zones.set(mesh, bodyZones(mesh, skeleton));
      extend({ ...flushLayer(flush), prepare: (mesh, own) => mesh.geometry.setAttribute('skinZones', zoneAttribute(own)) });
    }
    return zones;
  }
  if (traits.marks.some(({ id }) => id === 'callus')) extend(hornLayer);
  const flow = { blush: 0, heat: 0, pallor: 0, sunburn: 0, regions: {} };
  return {
    traits, tone, uniforms, extend, zones: zoned,
    /** Whether a scar keeps hair away from a point, and whether hairs have lost their colour there, or null. */
    bald, white,
    /** Pack what the skin carries, once every vertex of it is there. */
    seal() {
      for (const { mesh: { geometry }, divide } of rich) {
        sealSkin(geometry);
        divide.fromArray(divideOf(geometry));
      }
    },
    /** Strain per vertex of the finest body: pressure across the two layers of creases, and the change of area. */
    strain: () => rich.map(({ mesh, table }) => sumStrain(table, mesh.morphTargetInfluences)),
    update(entry) {
      cover();
      Object.assign(flow, bloodFlow(entry.blood));
      uniforms.skinBlood.value.set(.42 * flow.blush, .4 * flow.heat, .21 * drained * flow.pallor, drained);
      flush.fill(0);
      // The heat of a pose already reddens face, neck and chest, and a blush the face, so there a region adds only what is missing.
      for (const [region, value] of Object.entries(flow.regions)) for (const zone of FLUSH_REGIONS[region]) flush[ZONES.indexOf(zone)] = .64 * value * (['face', 'neck', 'chest'].includes(region) ? 1 - .6 * flow.heat : 1) * (region === 'face' ? 1 - .5 * flow.blush : 1);
      flush[ZONES.length] = 1.3 * flow.sunburn;
      if (rich.length && flush.some(Boolean)) zoned();
      // Heat brings sweat, which gathers where the skin is oily.
      uniforms.skinWet.value.y = sheen + .9 * flow.heat;
    },
    dispose: () => cleanup.reverse().forEach(release => release()),
  };
}

// Veins stand out on lean, muscular and older bodies. Fat hides them.
function* veins(surface, amount, seed, { weight = 0, muscle = 0, muscle_upper = 0, body_fat_soft = 0 }, old = 0) {
  if (amount <= .02) return [];
  const lean = Math.max(.15, Math.min(1.5, 1 - .8 * weight - .5 * body_fat_soft + .35 * Math.max(muscle, muscle_upper) + .35 * old));
  // Fat blurs their colour too, though the largest still show through.
  return yield* paintingVeins(surface, { amount, seed, raise: .85 * amount * lean, clear: Math.min(1, .25 + .75 * lean) });
}

// What only a path tracer can use, made when an exporter asks for it.
function richerSkin(mesh, table, uniforms, layers, traits) {
  const film = mesh.userData.film ??= {}, had = Object.getOwnPropertyDescriptors(film);
  const forearms = mesh.skeleton.bones.map(bone => /^lowerarm/.test(bone.name));
  const arms = i => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    let sum = 0;
    for (let j = 0; j < skinWeight.itemSize; j++) if (forearms[skinIndex.getComponent(i, j)]) sum += skinWeight.getComponent(i, j);
    return sum;
  };
  let folds, paint, colour, own;
  Object.defineProperties(film, {
    displacement: { configurable: true, enumerable: true, get() {
      const { strain, creases } = skinFields(mesh), rows = Int32Array.from({ length: 2 * strain.count }, (_, k) => strain.get(k >> 1, k & 1));
      folds?.dispose();
      const relief = foldRelief(mesh, openings(sumStrain(table, mesh.morphTargetInfluences, rows), creases, uniforms.skinGive.value), uniforms.skinGive.value, traits.melanin, traits.firm);
      folds = relief.map;
      own ??= layers ? layerRelief(layers) : [];
      const other = had.displacement?.get ? had.displacement.get.call(film) : had.displacement?.value;
      const all = [other, relief, own].flat().filter(Boolean);
      return all.length > 1 ? all : relief;
    } },
    surface: { configurable: true, enumerable: true, get() {
      const blood = traits.bloodNow();
      // Frames with the same blood share one picture.
      if (!paint || blood !== colour) {
        paint?.base_color.map.dispose();
        colour = blood;
        const map = paintedSkin(mesh, uniforms, layers, traits.tone, { ink: traits.ink, flush: traits.flushOf(mesh) });
        const reach = lightReach(traits.melanin);
        paint = { base_color: { map, value: map.userData.factor },
          // Light spreads less far in a small face.
          subsurface_radius: .001 * reach[0] * traits.scale, subsurface_radius_scale: reach.map(x => x / reach[0]), coat_weight: .06 + .2 * traits.oil, coat_roughness: .36 };
      }
      return paint;
    } },
    strands: { configurable: true, enumerable: true, value: (human, { downy = false } = {}) => traits.fuzz ? vellus(mesh, traits, arms, downy) : null },
  });
  return () => {
    folds?.dispose();
    own?.forEach(({ map }) => map.dispose());
    paint?.base_color.map.dispose();
    for (const name of ['displacement', 'surface', 'strands']) delete film[name];
    Object.defineProperties(film, had);
  };
}
