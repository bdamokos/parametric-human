// MIT code · CC0 1.0 procedural geometry. Things that a hand carries by the
// handle: a small suitcase and a cotton tote. Metres. The origin is the middle of
// the handle, the length runs along Z and the thing hangs below. Sizes come from
// shared/carried-things.mjs.
import { CARRIED_THINGS } from '../shared/carried-things.mjs';
import { builder, DETAIL, dress, outline, v } from './parts.mjs';

export { CARRIED_THINGS };

/**
 * The thing of one hand. `item` names one of `CARRIED_THINGS`; for a record that
 * `planCarrying` takes as `item`, bring a mesh of your own. `size` gives another
 * [length, height, thickness]. `update` takes an entry of `things` from
 * `evaluateCarrying` and puts it in the hand.
 */
export function createCarriedThing(item = 'suitcase', { size = CARRIED_THINGS[item]?.size, level = 'live', colors = {} } = {}) {
  const detail = DETAIL[level], build = builds[item];
  if (!detail) throw new RangeError('Unknown level ' + level);
  if (item && typeof item === 'object') throw new TypeError(`createCarriedThing draws ${Object.keys(builds).join(' and ')}. For an item of your own { size, grip, radius }, place your own mesh by an entry of things from evaluateCarrying`);
  if (!build) throw new RangeError(`Unknown thing ${item}. Expected ${Object.keys(builds).join(', ')}`);
  const b = builder(detail), materials = dress(colors, build(b, size, CARRIED_THINGS[item])), group = b.group(materials, item);
  // Leave out the colours of what this thing does not have.
  const used = new Set(group.children.map(mesh => mesh.material));
  for (const [key, material] of Object.entries(materials)) if (!used.has(material)) { material.dispose(); delete materials[key]; }
  group.userData.materials = materials;
  return { group, update({ position, quaternion }) {
    group.position.copy(position);
    group.quaternion.copy(quaternion);
  }, dispose() {
    group.removeFromParent();
    for (const mesh of group.children) mesh.geometry.dispose();
    for (const material of Object.values(materials)) material.dispose();
  } };
}

// Rings of a rounded box, from the floor up.
const ring = (b, y, thick, length, power) => outline(2 * b.detail.round, thick / 2, length / 2, power, (x, z) => v(x, y, z));

const builds = {
  suitcase(b, [length, height, thick], { grip, radius }) {
    const high = -grip, low = high - height, edge = .022, steps = b.detail.bend;
    const end = up => Array.from({ length: steps + 1 }, (_, i) => {
      const t = Math.PI / 2 * i / steps, inset = 2 * edge * (1 - (up ? Math.cos(t) : Math.sin(t)));
      return ring(b, up ? high - edge * (1 - Math.sin(t)) : low + edge * (1 - Math.cos(t)), thick - inset, length - inset, 9);
    });
    const [floor, lid] = [low, high].map(y => ring(b, y, thick - 2 * edge, length - 2 * edge, 9)), flat = r => r.map(() => v(0, r[0].y, 0));
    b.loft('shell', [flat(floor), floor, ...end(false).slice(1), ...end(true), flat(lid)]);
    // The seam between the two halves, the corners, the locks and the feet.
    const run = [[low + edge, 1], [high - edge, 1], [high - edge, -1], [low + edge, -1]];
    b.tube('frame', [...run, run[0]].map(([y, k], i) => v(0, y + (i === 1 || i === 2 ? edge : i === 0 || i === 3 || i === 4 ? -edge : 0), k * (length / 2 + .001))), .0045, { fillet: 2 * edge });
    for (const k of [-1, 1]) {
      const z = k * .33 * length;
      b.rod('metal', [-.016, high + .001, z], [.016, high + .001, z], .008);
      b.rod('metal', [thick / 2 - .004, high - .03, z - .014], [thick / 2 - .004, high - .03, z + .014], .007);
      for (const x of [-.3, .3]) b.rod('frame', [x * thick, low - .006, z], [x * thick, low + .004, z], .009);
      // The handle stands on two mounts.
      b.rod('metal', [0, high - .003, k * .067], [0, high + .012, k * .067], .008);
    }
    b.tube('grip', [[0, high + .006, -.067], [0, 0, -.058], [0, 0, .058], [0, high + .006, .067]], radius, { fillet: .02 });
    return { shell: { color: '#7a4a2b', roughness: .55 }, frame: { color: '#3b2718', roughness: .6, metalness: 0 }, metal: { color: '#c2a566', roughness: .35, metalness: .85 }, grip: { color: '#3b2718', roughness: .6 } };
  },
  tote(b, [length, height, thick], { grip, radius }) {
    // Slack at the rim, full at the bottom, where what is inside lies.
    const rows = [[1, .8, .86], [.985, .93, .95], [.92, 1, .985], [.6, .98, 1], [.3, .74, 1], [.08, .5, 1], [0, .42, 1]];
    const rings = rows.map(([down, wide, long]) => ring(b, -grip - down * height, wide * thick, long * length, 3)), floor = rings[0].map(() => v(0, rings[0][0].y, 0));
    b.loft('cloth', [floor, ...rings], { both: true, slack: .003 });
    b.cord('hem', rings.at(-1), .0022, { closed: true });
    // Both straps come together in the hand.
    for (const k of [-1, 1]) {
      const rim = -grip, x = .2 * thick * k, z = .24 * length, wide = v(0, 0, .013);
      const line = [[x * 1.6, rim - .07, z], [x * 1.05, rim, z], [k * .012, -.055, .062], [k * .4 * radius, -.002, .04]].map(p => v(...p));
      for (const m of [-1, 1]) b.strap('hem', line.map(p => v(p.x, p.y, m * p.z)), wide);
      b.tube('hem', [[k * .4 * radius, -.012, -.05], [k * .4 * radius, 0, -.036], [k * .4 * radius, 0, .036], [k * .4 * radius, -.012, .05]], .62 * radius, { fillet: .012 });
    }
    return { cloth: { color: '#d8ccb2', roughness: .95 }, hem: { color: '#8c7a58', roughness: .95 } };
  },
};
