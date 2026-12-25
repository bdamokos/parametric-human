// Teeth of one person: their shade, how they stand, what is missing and what a
// dentist has added. It changes the teeth and gums of the figure before the lips
// measure them, so speech and smiles meet the new row.
import { BufferAttribute, Color, Matrix3, Matrix4, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { ownPoints } from '../geometry.mjs';
import { definePlugin } from '../plugins.mjs';
import { createRandom, mixSeed } from '../population/math.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { arrange, axesOf } from './dentition/arrange.mjs';
import { readCrowns, shareAt } from './dentition/crowns.mjs';
import { crownAttributes, paintEnamel } from './dentition/enamel.mjs';
import { fitGums, normalsOf, samePlace, smooth, zoneAt } from './dentition/gums.mjs';
import { readDentition } from './dentition/options.mjs';
import { refineCrowns, refineGums } from './dentition/refine.mjs';
import { addRetainer } from './dentition/retainer.mjs';
import { shadeOf } from './dentition/shade.mjs';
import { toneOf, yearsOf } from './dentition/shades.mjs';
import { evenRow, fitted } from './fitted.mjs';

const { asset } = contract, MM = .001;
// How much of an incisor's height the years take, in mm at 80.
const WEAR = { central: 1.3, lateral: 1, canine: 1.2 };

/**
 * Teeth that differ from the even row of the bases. Without options it changes
 * nothing. Teeth have FDI numbers: 11 is the upper central incisor on the
 * figure's right, 21 its neighbour on the left, 31 to 47 are below.
 */
export function dentition(options) {
  const given = readDentition(options), { moved, toned, missing, fillings, retainer } = given;
  return definePlugin({
    id: 'mouth/dentition',
    install({ figure, recipe, meta, addMesh, own }) {
      if (!moved && !toned && !missing.length && !fillings.length && !retainer) return {};
      adultsOnly(figure, 'Dentition');
      const find = name => figure.lod.flat().find(mesh => mesh.material.name === name), undo = [], back = f => undo.push(f);
      const teeth = find('Human_teeth'), gums = find('Human_gums'), light = figure.lod[1].find(mesh => mesh.material.name === asset.materials.mouth);
      const names = meta.targets.identity, tilt = meta.mouth?.tilt ?? 0, gone = new Set(missing), next = createRandom(mixSeed(given.seed, 3));
      const age = given.age ?? recipe.age ?? null, years = toned && age !== null ? yearsOf(age) : 0;
      const tones = new Map(), matrices = new Map();
      // How dark the skin is. Dark lips and cheeks throw less light on the teeth.
      const skin = figure.skinHex ? new Color(figure.skinHex) : null, dark = skin ? 1 - smooth(.03, .22, .2126 * skin.r + .7152 * skin.g + .0722 * skin.b) : 0;
      let crowns = [];

      const makeOwn = mesh => {
        const { geometry } = mesh;
        ownPoints(mesh, back);
        back(() => { mesh.geometry = geometry; });
      };
      // Write fitted points back as points of the base, which its identity targets then move.
      const write = (mesh, points, before) => {
        const { position } = mesh.geometry.attributes;
        for (let i = 0; i < points.length; i++) position.array[i] += points[i] - before[i];
        position.needsUpdate = true;
      };
      const ownColour = mesh => {
        const { color } = mesh.geometry.attributes, copy = new BufferAttribute(new Float32Array(color.count * 3), 3);
        for (let i = 0; i < color.count; i++) for (let k = 0; k < 3; k++) copy.setComponent(i, k, color.getComponent(i, k));
        return mesh.geometry.attributes.color = copy;
      };

      if (teeth) {
        makeOwn(teeth);
        const plain = readCrowns(teeth, fitted(teeth, names)), placed = moved ? arrange(plain, given, tilt) : new Map();
        refineCrowns(teeth.geometry, plain);
        const before = fitted(teeth, names), points = before.slice();
        crowns = readCrowns(teeth, before);
        crowns.forEach((crown, k) => matrices.set(crown, placed.get(plain[k]) ?? new Matrix4()));
        for (const { material } of figure.lod.flat()) if (['Human_teeth', 'Human_gums', 'Human_tongue', 'Human_throat'].includes(material.name)) {
          material.userData.mouthDeep = true;
          back(() => { delete material.userData.mouthDeep; });
        }
        const { geometry } = teeth, { position, normal, uv } = geometry.attributes, p = new Vector3(), n = new Vector3(), turn = new Matrix3();
        const seeds = crowns.map(() => next()), color = ownColour(teeth), resin = new Float32Array(3 * position.count);
        if (toned || fillings.length) Object.assign(geometry.attributes, crownAttributes(crowns, before, position.count, seeds, fillings));
        crowns.forEach((crown, k) => {
          const tone = toneOf({ ...given, age, years }, crown, next), worn = (WEAR[crown.kind] ?? .5) * years * (.8 + .4 * seeds[k]) * MM;
          tones.set(crown, tone);
          turn.setFromMatrix4(matrices.get(crown));
          const upTo = i => p.fromArray(points, 3 * i).sub(crown.centre).dot(crown.up);
          let ground = -Infinity;
          if (worn) ground = worn + Math.min(...Array.from({ length: crown.count }, (_, i) => upTo(crown.first + i)));
          for (let i = crown.first; i < crown.first + crown.count; i++) {
            const high = upTo(i);
            p.fromArray(points, 3 * i);
            n.fromBufferAttribute(normal, i);
            if (high < ground) {
              // Worn nearly flat, across the corners too.
              p.addScaledVector(crown.up, .72 * (ground - high));
              n.addScaledVector(crown.up, -smooth(0, .3 * MM, ground - high) * 1.5).normalize();
            }
            p.applyMatrix4(matrices.get(crown)).toArray(points, 3 * i);
            n.applyMatrix3(turn).normalize();
            normal.setXYZ(i, n.x, n.y, n.z);
            const factor = toned ? tone(shareAt(uv, i)) : { r: 1, g: 1, b: 1 };
            color.setXYZ(i, color.getX(i) * factor.r, color.getY(i) * factor.g, color.getZ(i) * factor.b);
            resin.set([factor.r, factor.g, factor.b], 3 * i);
          }
        });
        write(teeth, points, before);
        const shade = shadeOf(crowns, before, points, gone).map(value => value * (1 - .32 * dark));
        for (let i = 0; i < color.count; i++) color.setXYZ(i, color.getX(i) * shade[i], color.getY(i) * shade[i] ** 1.15, color.getZ(i) * shade[i] ** 1.3);
        evenRow.set(teeth, before);
        if (gone.size) {
          const out = new Uint8Array(position.count), { index } = geometry;
          for (const crown of crowns) if (gone.has(crown.number)) out.fill(1, crown.first, crown.first + crown.count);
          geometry.setIndex([...index.array].filter((_, i) => !out[index.array[i - i % 3]]));
        }
        if (toned || fillings.length) {
          geometry.attributes.crownResin = new BufferAttribute(resin, 3);
          back(paintEnamel(teeth.material, { crownAge: { value: new Vector3(toned ? 1 : 0, years, WEAR.central * years) } }));
        }
      }

      const recession = 2 * years ** 1.5;
      if (gums && teeth) {
        makeOwn(gums);
        refineGums(gums.geometry);
        const before = fitted(gums, names), points = before.slice(), head = figure.skeleton.bones.indexOf(figure.bones.head);
        const { geometry } = gums, { uv, normal, skinIndex } = geometry.attributes, same = samePlace(before);
        const { ridge, rim } = fitGums(points, uv, crowns, matrices, i => skinIndex.getX(i) === head, { gone, recession, years, tilt });
        write(gums, points, before);
        evenRow.set(gums, before);
        // Turn the normals of the base by as much as the surface has turned.
        const [was, is] = [before, points].map(list => normalsOf(list, geometry.index, same));
        for (let i = 0; i < normal.count; i++) {
          const thin = Math.hypot(rim[3 * i], rim[3 * i + 1], rim[3 * i + 2]);
          const n = [0, 1, 2].map(k => ((normal.getComponent(i, k) - was[3 * i + k]) * (1 - ridge[i]) + is[3 * i + k]) * (1 - thin) + rim[3 * i + k]), length = Math.hypot(...n) || 1;
          normal.setXYZ(i, ...n.map(value => value / length));
        }
        // Gums hold the pigment of the skin around them, though less of it.
        const color = ownColour(gums), pigment = .75 * dark;
        // The dark of the pocket round a neck would draw a line on the enamel, and goes with a lost tooth.
        for (let i = 0; i < color.count; i++) if (Math.abs(zoneAt(uv, i) - .5) < .1) for (let k = 0; k < 3; k++) color.setComponent(i, k, Math.max(color.getComponent(i, k), .9 + .08 * ridge[i]));
        if (pigment) for (let i = 0; i < color.count; i++) [.62, .70, .72].forEach((share, k) => color.setComponent(i, k, color.getComponent(i, k) * (1 - pigment * share)));
      }

      if (retainer && teeth) {
        const now = readCrowns(teeth, fitted(teeth, names)), white = new Color(1, 1, 1);
        for (const jaw of [1, -1]) if (retainer === 'both' || (retainer === 'upper') === (jaw > 0)) addRetainer(now, jaw, toned ? tones.get(crowns.find(crown => crown.jaw === jaw))(.4) : white, { addMesh, own });
      }
      if (light) far(light);
      return { dispose() { for (const f of undo.reverse()) f(); } };

      // The plain mouth of the second level takes the same shade, places and spaces.
      function far(mesh) {
        const before = fitted(mesh, names), points = before.slice(), { up } = axesOf(tilt), p = new Vector3(), q = new Vector3();
        makeOwn(mesh);
        const color = ownColour(mesh), { normal, skinIndex } = mesh.geometry.attributes, jaw = figure.skeleton.bones.indexOf(figure.bones.jaw), turn = new Matrix3();
        const middle = toneOf({ ...given, age, years }, { kind: 'lateral' }, () => .5)(.3);
        for (let i = 0; i < color.count; i++) {
          // Among gums and tongue only the teeth are nearly grey.
          if (color.getZ(i) < .6 * color.getX(i)) continue;
          p.fromArray(points, 3 * i);
          let nearest = null, least = Infinity;
          for (const crown of crowns) if ((crown.jaw < 0) === (skinIndex.getX(i) === jaw)) {
            q.copy(p).sub(crown.centre);
            const d = q.addScaledVector(up, -.8 * q.dot(up)).lengthSq();
            if (d < least) [nearest, least] = [crown, d];
          }
          const tone = !toned ? { r: 1, g: 1, b: 1 } : nearest ? tones.get(nearest)(.3) : middle;
          color.setXYZ(i, color.getX(i) * tone.r, color.getY(i) * tone.g, color.getZ(i) * tone.b);
          if (!nearest) continue;
          if (gone.has(nearest.number)) p.copy(nearest.centre).addScaledVector(nearest.up, nearest.height).addScaledVector(nearest.out, -.3 * nearest.depth);
          p.applyMatrix4(matrices.get(nearest)).toArray(points, 3 * i);
          q.fromBufferAttribute(normal, i).applyMatrix3(turn.setFromMatrix4(matrices.get(nearest))).normalize();
          normal.setXYZ(i, q.x, q.y, q.z);
        }
        write(mesh, points, before);
      }
    },
  });
}
