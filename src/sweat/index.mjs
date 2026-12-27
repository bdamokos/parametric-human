// Sweat for a figure: a plugin that makes its skin and clothes answer to the `sweat`
// of a pose. Without the plugin none of this is loaded, and with it nothing is made
// before the first drop.
import { Vector3 } from 'three';
import { definePlugin } from '../plugins.mjs';
import { finite } from '../math.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { amounts, ZONES } from '../skin/zones.mjs';
import { wetness } from './rates.mjs';
import { wetCloth } from './cloth.mjs';
import { sweatLayer } from './shader.mjs';

export { ZONES as sweatZones } from '../skin/zones.mjs';
export { sweatRates } from './rates.mjs';

const fields = ['level', 'zones', 'gloss', 'beads', 'runs', 'time', 'cloth'], dry = Object.freeze(ZONES.map(() => 0));

function unit(value, label) {
  if (finite(value, label) < 0 || value > 1) throw new RangeError('Expected ' + label + ' from 0 to 1');
  return value;
}
const spread = (level, zones, label) => {
  const own = amounts(zones, ZONES, label), all = level ? wetness(level) : dry;
  return ZONES.map((zone, z) => own[zone] ?? all[z]);
};

/** Complete the `sweat` of a pose: wetness of skin and cloth and gloss, each in the order of the zones. */
export function readSweat(given = {}) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected sweat as an object');
  for (const name of Object.keys(given)) if (!fields.includes(name)) throw new RangeError('Unknown ' + name + ' in sweat. Use ' + fields.join(', '));
  const { level = 0, beads = 1, runs = 1, time = 0, cloth } = given, skin = spread(unit(level, 'sweat.level'), given.zones, 'sweat.zones');
  let worn = skin, reached;
  if (typeof cloth === 'number') worn = spread(unit(cloth, 'sweat.cloth'), {}, '');
  else if (cloth !== undefined) {
    if (cloth === null || typeof cloth !== 'object') throw new TypeError('Expected sweat.cloth as a number or an object');
    for (const name of Object.keys(cloth)) if (!['level', 'zones', 'reached'].includes(name)) throw new RangeError('Unknown ' + name + ' in sweat.cloth. Use level, zones, reached');
    worn = spread(unit(cloth.level ?? 0, 'sweat.cloth.level'), cloth.zones, 'sweat.cloth.zones');
    // How far each patch had come before it began to dry.
    if (cloth.reached) reached = spread(0, cloth.reached, 'sweat.cloth.reached');
  }
  return { skin, cloth: worn, ...reached && { reached }, gloss: spread(0, given.gloss, 'sweat.gloss'), beads: unit(beads, 'sweat.beads'), runs: unit(runs, 'sweat.runs'), time: finite(time, 'sweat.time') };
}

/** The plugin. Give it to `assembleHuman` in `plugins`. */
export const sweating = () => definePlugin({
  id: 'sweat', needs: ['skin'],
  install({ figure }) {
    adultsOnly(figure, 'sweating');
    const uniforms = { skinSweat: { value: new Float32Array(ZONES.length) }, skinGlaze: { value: new Float32Array(ZONES.length) }, skinRunning: { value: 1 }, skinDrops: { value: new Vector3(1, 1, 0) }, skinArm: { value: new Vector3() } };
    let drawn = false, clothes;
    return {
      update(entry) {
        const { skin, cloth, reached, gloss, beads, runs, time } = readSweat(entry?.sweat);
        if (cloth.some(Boolean) || reached?.some(Boolean)) clothes ??= wetCloth(figure);
        clothes?.update(cloth, reached);
        uniforms.skinSweat.value.set(skin);
        uniforms.skinGlaze.value.set(gloss);
        uniforms.skinRunning.value = runs;
        uniforms.skinDrops.value.set(beads, runs, time);
        if (drawn || !figure.skin?.zones || !(skin.some(Boolean) || gloss.some(Boolean))) return;
        drawn = true;
        figure.skin.zones();
        figure.skin.extend(sweatLayer(uniforms));
      },
      dispose() { clothes?.dispose(); },
    };
  },
});
