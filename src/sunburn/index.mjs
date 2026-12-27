// Sunburn for a figure: a plugin that burns, tans and peels its skin after a day in the
// sun. Without a dose nothing of it exists, and when a dose is taken back the skin is
// what it was before.
import { BufferAttribute, Color, Vector3, Vector4 } from 'three';
import { contract } from '../contract.mjs';
import { definePlugin } from '../plugins.mjs';
import { fittedPositions } from '../garment.mjs';
import { releaseShared, shareGeometry } from '../geometry.mjs';
import { finite } from '../math.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { chartAt, onHead, smooth } from '../skin/chart.mjs';
import { skinFields } from '../skin/fields.mjs';
import { skinSurface } from '../skin/layers.mjs';
import { cloud } from '../skin/noise.mjs';
import { pigments, shift } from '../skin/tone.mjs';
import { CLOTHING, openTo, wearer } from './clothing.mjs';
import { erythemaDose, peelsFrom, phototypeOf, skinAfterSun } from './course.mjs';
import { bodyShapes, flakes, rimsOf } from './flakes.mjs';
import { grown, holesIn, peelPicture } from './peeling.mjs';
import { burnShader } from './shader.mjs';
import { layLegs, lowerArms, sunShare } from './sky.mjs';

export { erythemaDose, phototypeOf, skinAfterSun } from './course.mjs';
/** What can have covered the skin. */
export const sunClothing = Object.freeze(Object.keys(CLOTHING));

const { exp, max, min, round } = Math, fields = ['dose', 'days'];

/** Complete the `sunburn` of a pose: `dose` in SED on flat ground, and `days` since. */
export function readSunburn(given = {}) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected sunburn as an object');
  for (const name of Object.keys(given)) if (!fields.includes(name)) throw new RangeError('Unknown ' + name + ' in sunburn. Use ' + fields.join(', '));
  const { dose = 0, days = 1 } = given;
  if (finite(dose, 'sunburn.dose') < 0 || dose > 100) throw new RangeError('Expected sunburn.dose from 0 to 100');
  if (finite(days, 'sunburn.days') < 0) throw new RangeError('Expected sunburn.days from 0');
  return { dose, days };
}

// Light crosses the melanin twice on its way to the vessels, while the pigment itself sends some back.
const shows = melanin => exp(-melanin) / (exp(-melanin) + .2);
const ARM = /^(upperarm|lowerarm|hand|\w+_metacarpal|(thumb|index|middle|ring|pinky)_)/, HAND = /^(hand|\w+_metacarpal|(thumb|index|middle|ring|pinky)_)/, FOOT = /^(foot|ball)/, LEG = /^(thigh|calf|foot|ball)/;

/** The body at rest, without the expression, the weight and the seat of the moment, with all that clothes may hide. */
function atRest(mesh, expressions) {
  const { geometry } = mesh, rest = [...mesh.morphTargetInfluences ?? []];
  for (const [name, m] of Object.entries(mesh.morphTargetDictionary ?? {})) if (expressions.has(name) || bodyShapes.includes(name)) rest[m] = 0;
  const { attributes, morphAttributes, morphTargetsRelative, userData } = geometry;
  return { geometry: { attributes, morphAttributes, morphTargetsRelative, userData, index: userData.fullIndex ?? geometry.index }, morphTargetInfluences: rest, bindMatrix: mesh.bindMatrix };
}

/**
 * How much sun each vertex of a skin mesh got. `share` is the part of the light on flat
 * ground, `edge` the distance to the nearest edge of what was worn, in units of its softness.
 */
function inTheSun(figure, mesh, clothing, expressions) {
  const { skeleton } = figure, coarse = figure.lod[1].find(m => m.material.name === mesh.material.name) ?? mesh;
  const shareOf = (source, pattern) => {
    const { skinIndex, skinWeight } = source.geometry.attributes, own = skeleton.bones.map(bone => pattern.test(bone.name));
    return Float32Array.from({ length: skinIndex.count }, (_, i) => {
      let sum = 0;
      for (let k = 0; k < 4; k++) if (own[skinIndex.getComponent(i, k)]) sum += skinWeight.getComponent(i, k);
      return sum;
    });
  };
  const surface = skinSurface(atRest(mesh, expressions), skeleton), { points, normals, joints, uv } = surface, arm = shareOf(mesh, ARM), hand = shareOf(mesh, HAND), foot = shareOf(mesh, FOOT);
  const hung = points.slice(), turned = normals.slice(), plain = atRest(coarse, expressions), shade = coarse === mesh ? points.slice() : fittedPositions(plain);
  lowerArms(hung, turned, arm, joints);
  lowerArms(shade, null, coarse === mesh ? arm : shareOf(coarse, ARM), joints);
  const share = sunShare(hung, turned, { points: shade, index: plain.geometry.index.array }), body = wearer(joints), n = points.length / 3, edge = new Float32Array(n), small = new Float32Array(n), dry = new Float32Array(n);
  layLegs(share, normals, shareOf(mesh, LEG));
  const p = new Vector3(), normal = new Vector3(), palm = Object.fromEntries(['l', 'r'].map(s => {
    const way = joints.get('index_01_' + s).clone().sub(joints.get('pinky_01_' + s)).cross(joints.get('middle_01_' + s).clone().sub(joints.get('hand_' + s))).normalize();
    return [s, s === 'l' ? way.negate() : way];
  }));
  for (let i = 0; i < n; i++) {
    p.fromArray(points, 3 * i);
    normal.fromArray(normals, 3 * i);
    const u = uv ? uv.getX(i) : 0, v = uv ? uv.getY(i) : 0, face = uv && onHead(u, v) ? [u, v] : null;
    // Cloth hangs in waves, a few centimetres long.
    edge[i] = openTo(body, clothing, p, { arm: arm[i], foot: foot[i], normal, face }) + (face ? 0 : .7 * cloud(38 * p.x, 38 * p.y, 38 * p.z, 3));
    // Palms and soles are too thick to burn, and the lining of the mouth sees no sun.
    if (hand[i] > .5) share[i] *= 1 - .85 * max(0, min(1, 2.5 * normal.dot(palm[p.x > 0 ? 'l' : 'r']) + .3));
    if (foot[i] > .5 && normal.y < -.3) share[i] = 0;
    if (u > .75 && v > .86) share[i] = 0;
    small[i] = face ? 1 : hand[i] > .5 ? .8 : 0;
    // The nose peels first of all. The red of the lips has no horny layer that comes off in sheets.
    dry[i] = 1;
    if (face) {
      const [s, y] = chartAt(...face);
      dry[i] = smooth(.9, 1.7, Math.hypot(s / .078, (y - .575) / .055)) * (1 + 1.4 * smooth(1.2, .5, Math.hypot(s / .055, (y - .4) / .09)));
    }
  }
  return { surface, share, edge, small, dry };
}

/**
 * The plugin. Give it to `assembleHuman` in `plugins`. `clothing` lists what was worn in
 * the sun and keeps it off. `dose` and `days` count until a pose brings a `sunburn` of its
 * own. The `phototype` from 1 to 6 follows from the colour of the skin unless it is given.
 */
export function sunburn({ clothing = ['tee', 'trousers', 'shoes'], phototype, seed, ...given } = {}) {
  if (!Array.isArray(clothing) || clothing.some(name => !Object.hasOwn(CLOTHING, name))) throw new RangeError('Expected clothing as a list of ' + sunClothing.join(', '));
  if (phototype !== undefined && (finite(phototype, 'phototype') < 1 || phototype > 6)) throw new RangeError('Expected phototype from 1 to 6');
  if (seed !== undefined) finite(seed, 'seed');
  const usual = readSunburn(given);
  return definePlugin({
    id: 'sunburn',
    install({ figure, meta }) {
      adultsOnly(figure, 'sunburn');
      const { skin } = contract.asset.materials, expressions = new Set(meta.targets.expression);
      const bodies = () => [...new Set(figure.lod.flat())].filter(mesh => mesh.material.name === skin);
      const known = new Map(), rich = mesh => Boolean(mesh.material.userData.skin);
      const uniforms = { sunState: { value: new Vector4() }, sunDead: { value: new Color() }, sunPeel: { value: null }, sunParts: { value: [] } };
      const shaded = new Map(), painted = new Map(), copies = [];
      let now = '', undo = [], strips = [], tone, type, lasting;
      const clear = () => {
        for (const release of undo.reverse()) release();
        undo = [];
        strips = [];
      };
      const sunOn = mesh => {
        if (!known.has(mesh)) known.set(mesh, inTheSun(figure, mesh, clothing, expressions));
        return known.get(mesh);
      };
      function draw({ dose, days }) {
        tone ??= figure.skin?.tone ?? pigments(new Color(figure.skinHex).toArray());
        type ??= phototype ?? phototypeOf(tone.rgb);
        lasting ??= seed ?? figure.skin?.traits.seed ?? 1;
        const seen = shows(tone.melanin), least = erythemaDose(type), dead = new Color(.80, .71, .62).lerp(new Color().fromArray(tone.rgb), .22 + .3 * (1 - seen));
        const table = Array.from({ length: 65 }, (_, i) => skinAfterSun(dose * i / 64, days, type)), worst = table.at(-1);
        for (const mesh of bodies()) {
          const { surface, share, edge, small, dry } = sunOn(mesh), n = share.length, sun = new Float32Array(4 * n), prone = new Float32Array(n);
          for (let i = 0; i < n; i++) {
            const { redness, tan, peeling } = table[round(64 * min(1, share[i]))];
            // On dark skin a burn looks dusky rather than red.
            sun[4 * i] = 1.28 * seen * redness;
            sun[4 * i + 1] = tan + .22 * (1 - seen) * redness;
            sun[4 * i + 2] = edge[i];
            sun[4 * i + 3] = max(0, min(1, (dose * share[i] / least - .8) / 2.4));
            // It comes off in some places first, a few centimetres wide.
            const [x, y, z] = [0, 1, 2].map(k => surface.points[3 * i + k] / (small[i] ? .022 : .04));
            prone[i] = edge[i] > .5 && peeling ? min(1.3, peeling * dry[i] * min(1, max(.2, dry[i] - 1) + .8 * smooth(-.5, .15, cloud(x, y, z, lasting + 5))) * (small[i] ? .1 + .9 * smooth(-.3, .2, cloud(2.4 * x, 2.4 * y, 2.4 * z, lasting + 6)) : 1)) : 0;
          }
          if (!rich(mesh)) {
            paint(mesh, sun);
            continue;
          }
          const fields = skinFields(mesh), { material } = mesh, fine = figure.atLeast('skin', 'layered');
          fields.add('sun', sun);
          undo.push(() => fields.remove('sun'));
          const peeling = days - peelsFrom(dose / least), holes = peeling > 0 && prone.some(x => x > .02) ? grown(holesIn(surface, i => prone[i], i => small[i], lasting + 31), peeling) : [];
          const picture = holes.length ? peelPicture(surface, holes, fine ? 1024 : 512) : null, parts = picture?.windows.length ?? 0;
          uniforms.sunState.value.set(worst.swelling, worst.dryness, seen, max(0, peeling));
          uniforms.sunDead.value.copy(dead);
          uniforms.sunPeel.value = picture?.texture ?? null;
          uniforms.sunParts.value = picture?.windows.map(({ u, v, size }) => new Vector3(u, v, 1 / size)) ?? [];
          shade(material, parts);
          undo.push(() => {
            shade(material, null);
            picture?.texture.dispose();
          });
          // Expressions move only the skin above the collarbones, so only its flakes carry them.
          const rims = rimsOf(holes), neck = surface.joints.get('neck_01').y - .06, look = { step: fine ? .55 : 1.1, rows: fine ? 6 : 4, color: dead.clone().lerp(new Color(1, 1, 1), .25), open: i => edge[i], seed: lasting };
          for (const [part, moving] of [[rims.filter(({ at }) => at.y > neck), expressions], [rims.filter(({ at }) => at.y <= neck), new Set()]]) {
            const strip = part.length ? flakes(mesh, surface, part, { ...look, moving }) : null;
            if (!strip) continue;
            strips.push(strip);
            strip.mesh.visible = mesh.visible;
            mesh.parent.add(strip.mesh);
            for (const level of figure.lod) if (level.includes(mesh)) level.push(strip.mesh);
            undo.push(() => {
              strip.mesh.removeFromParent();
              for (const level of figure.lod) if (level.includes(strip.mesh)) level.splice(level.indexOf(strip.mesh), 1);
              strip.mesh.geometry.dispose();
              strip.mesh.material.dispose();
            });
          }
        }
      }
      // Other layers may come to the material while the burn is there, so its hooks stay and
      // only what they add changes: the parts of the picture of the holes, or null without a burn.
      function shade(material, parts) {
        if (!shaded.has(material)) {
          const { onBeforeCompile, customProgramCacheKey } = material;
          material.onBeforeCompile = (shader, renderer) => {
            onBeforeCompile.call(material, shader, renderer);
            const now = shaded.get(material);
            if (now !== null) burnShader(shader, uniforms, now);
          };
          material.customProgramCacheKey = () => customProgramCacheKey.call(material) + (shaded.get(material) === null ? '' : '+sunburn' + shaded.get(material));
        }
        shaded.set(material, parts);
        material.needsUpdate = true;
      }
      // A body without the skin shader takes the colour into its vertices. The chest may give
      // its geometry more shapes meanwhile, so that stays too, and only the colours go back.
      function paint(mesh, sun) {
        const had = mesh.material.vertexColors, { color } = mesh.geometry.attributes, n = sun.length / 4, colour = new Float32Array(3 * n);
        for (let i = 0; i < n; i++) {
          const open = max(0, min(1, .5 + .5 * sun[4 * i + 2]));
          for (let c = 0; c < 3; c++) colour[3 * i + c] = (color && had ? color.getComponent(i, c) : 1) * shift(open * sun[4 * i + 1], open * sun[4 * i], c);
        }
        if (painted.get(mesh) !== mesh.geometry) {
          const source = mesh.geometry, copy = mesh.geometry = shareGeometry(source);
          painted.set(mesh, copy);
          copies.push(() => {
            if (mesh.geometry === copy) mesh.geometry = source;
            releaseShared(copy, source);
          });
        }
        const { geometry } = mesh;
        geometry.setAttribute('color', new BufferAttribute(colour, 3));
        if (!had) Object.assign(mesh.material, { vertexColors: true, needsUpdate: true });
        undo.push(() => {
          if (color) geometry.setAttribute('color', color);
          else geometry.deleteAttribute('color');
          if (!had) Object.assign(mesh.material, { vertexColors: had, needsUpdate: true });
        });
      }
      return {
        update(entry) {
          const state = entry?.sunburn ? readSunburn(entry.sunburn) : usual, key = state.dose ? state.dose + ' ' + state.days : '';
          if (key !== now) {
            clear();
            now = key;
            if (key) draw(state);
          }
          for (const strip of strips) strip.follow();
        },
        // The chest gives way to its weight after the pose, and to a jolt without one. The buttocks go with the hips.
        follow() { for (const strip of strips) strip.hang(); },
        dispose() {
          clear();
          for (const release of copies.splice(0).reverse()) release();
        },
      };
    },
  });
}
