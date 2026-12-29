// Cold skin for a figure: a plugin that makes it answer to the `cold` of a pose.
// The vessels of fingers, toes, ears, nose and lips close first. What blood is left
// there gives up its oxygen, so they turn pale and then dusky, and the small muscles
// at the hairs pull goose bumps up on the limbs. Without the plugin none of this is
// loaded, and with it nothing is made before the first shiver.
import { Color, Vector2 } from 'three';
import { definePlugin } from '../plugins.mjs';
import { finite } from '../math.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { coldShares } from './cold-map.mjs';
import { chill, coldLayer, lossSeen } from './cold-shader.mjs';
import { skinFields } from '../skin/fields.mjs';
import { nailBed, palmar } from '../skin/tone.mjs';

const fields = ['level', 'goosebumps', 'pallor', 'cyanosis'], { max, min } = Math;
const ramp = (from, to, x) => max(0, min(1, (x - from) / (to - from)));

/**
 * Complete the `cold` of a pose. `level` runs from 0, comfortable, over .4, cold
 * hands and goose bumps, to 1, chilled through. The others follow from it unless given.
 */
export function readCold(given = {}) {
  if (typeof given === 'number') given = { level: given };
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected cold as a number or an object');
  for (const [name, value] of Object.entries(given)) {
    if (!fields.includes(name)) throw new RangeError('Unknown ' + name + ' in cold. Use ' + fields.join(', '));
    if (finite(value, 'cold.' + name) < 0 || value > 1) throw new RangeError('Expected cold.' + name + ' from 0 to 1');
  }
  const { level = 0 } = given;
  // Vessels close before the hairs rise, and blood pools without oxygen last.
  return { goosebumps: ramp(.15, .55, level), pallor: ramp(0, .5, level), cyanosis: ramp(.3, 1, level), ...given, level };
}

/** The plugin. Give it to `assembleHuman` in `plugins`. */
export const cold = () => definePlugin({
  id: 'cold', needs: ['skin'],
  install({ figure }) {
    adultsOnly(figure, 'cold');
    const uniforms = { skinCold: { value: new Float32Array(4) }, skinColdSeen: { value: new Vector2() } }, down = figure.skin?.uniforms.skinDown?.value, soft = down?.x;
    const nails = figure.lod.flat().filter(mesh => mesh.material.name === 'Human_nails').map(({ material }) => ({ material, own: material.color.clone() }));
    const painted = nails.length && figure.recipe.nails && ['color', 'pictures', 'tip'].some(name => figure.recipe.nails[name] !== undefined);
    let drawn = false;
    return {
      update(entry) {
        const { goosebumps, pallor, cyanosis } = readCold(entry?.cold);
        figure.chest?.print?.chill(goosebumps);
        if (!figure.skin?.zones || !(drawn || goosebumps || pallor || cyanosis)) return;
        if (!drawn) {
          drawn = true;
          const { melanin } = figure.skin.tone;
          uniforms.skinColdSeen.value.set(lossSeen(melanin), lossSeen(palmar(melanin)));
          figure.skin.zones();
          figure.skin.extend({ ...coldLayer(uniforms), prepare(mesh) {
            const { zones, changed } = skinFields(mesh);
            coldShares(mesh, figure.skeleton, zones.attribute.array);
            changed('zones');
          } });
        }
        uniforms.skinCold.value.set([goosebumps, pallor, cyanosis, figure.skin.tone.melanin]);
        // Down stands on end with the bumps and catches more light.
        if (down) down.x = soft * (1 + 1.2 * goosebumps);
        // The bed shows through a clear nail.
        if (!painted) for (const { material, own } of nails) material.color.copy(own).multiply(new Color(...chill(pallor, cyanosis, nailBed(figure.skin.tone.melanin), 1.2)));
      },
    };
  },
});
