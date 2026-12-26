// How a shirt is worn at the waist: tucked in all round, only at the front, or
// out. What goes into the waistband leaves a soft blouse above it. A half tuck
// frees the hem on both sides, and it falls away to its full length at the back.
//
// The width of a half tuck and the depth of a blouse are choices.
import { MathUtils, Vector3 } from 'three';
import { armTest } from './patterns.mjs';

const { abs, atan2, cos, hypot, max, min, PI, sin } = Math;
const { clamp, lerp, smoothstep } = MathUtils;

// In radians round the waist from the middle of the front, positive to the left:
// where a half tuck is centred, how far it goes to either side, and how far on
// the hem falls to its full length.
const centre = .10, reach = .55, fall = 1.2;
const off = a => abs(atan2(sin(a - centre), cos(a - centre))) - reach;

export const half = {
  // How far the hem hangs below the waist at this angle.
  drop: (a, length) => length * sin(PI / 2 * clamp((off(a) - .03) / fall, 0, 1)) ** .85,
  // Where a stitch of the full tail lies when the hem hangs at `drop`: the cloth
  // near the hem keeps its rows, and the rest is drawn up.
  lay(d, length, drop) {
    const free = d - length + drop, least = .15 * d * drop / length, soft = .3 * drop * (1 - drop / length);
    return .5 * (free + least + hypot(free - least, soft));
  },
  // Beside the tuck the cloth climbs out of the waistband, and then goes over
  // its edge.
  climb: a => smoothstep(off(a), -.09, 0),
  over: a => smoothstep(off(a), 0, .07),
  // How firmly the waistband holds it.
  held: a => 1 - smoothstep(off(a), .06, .40),
  // Higher up the slack over the tuck runs out more gently into the loose side.
  loose: (a, h) => lerp(half.over(a), smoothstep(off(a), -.40, .30), smoothstep(h, .006, .060)),
  // The hem needs stitches of its own where it turns.
  turns: [-1, 1].flatMap(side => [-.09, -.045, 0, .02, .04, .07, .11, .16].map(s => centre + side * (reach + s))),
};

// Slack cloth sags over the waistband in a soft roll with a few gathers.
function blouse({ figure, geometry, belt, inset }, depth, share = () => 1) {
  const { position } = geometry.attributes, sleeve = armTest(figure, { geometry }), p = new Vector3(), high = .13;
  let [front, back] = [-Infinity, Infinity];
  for (let i = 0; i < position.count; i++) if (!inset[i] && abs(position.getY(i) - belt) < .012 && !sleeve(i)) {
    front = max(front, position.getZ(i));
    back = min(back, position.getZ(i));
  }
  const middle = (front + back) / 2;
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const h = p.y - belt;
    if (h <= 1e-4 || h >= high || sleeve(i)) continue;
    const r = hypot(p.x, p.z - middle), a = atan2(p.x, p.z - middle), side = sin(a) ** 4;
    const much = share(a) * (1 - .45 * side);
    if (!much) continue;
    // Gathers rise from the waistband, each to a height of its own.
    const gather = (.34 * sin(8 * a + .9 + 9 * h) + .32 * sin(15 * a + 2.1 * sin(2 * a) - 6 * h)) * (1 - smoothstep(h, .03, .085 + .02 * sin(3 * a)));
    const lean = 1 + .18 * sin(2 * a + .6) + .10 * sin(3 * a - 1);
    const out = depth * much * smoothstep(h, 0, .022) * (1 - smoothstep(h, .030, high)) * (lean + gather);
    const sag = .6 * depth * much * lean * smoothstep(h, 0, .014) * (1 - smoothstep(h, .028, .10));
    position.setXYZ(i, p.x * (1 + out / r), belt + max(.0012, h - sag), middle + (p.z - middle) * (1 + out / r));
  }
  geometry.computeVertexNormals();
}

// The pattern of a top worn this way. `waist` lists the ways it takes, first
// the one it is cut for, with the depth of its blouse and the tail it gets if it
// has none of its own.
export function tucked(spec, { tuck }) {
  if (tuck === undefined) return spec;
  const { waist: { ways, depth, tail }, shape, extend = tail } = spec;
  if (!ways.includes(tuck)) throw new RangeError('Expected tuck as ' + ways.join(' or '));
  if (tuck === 'out') return { ...spec, tucked: false, extend };
  const share = tuck === 'front' ? a => 1 - smoothstep(off(a), -.12, .40) : undefined;
  return {
    ...spec, tucked: tuck === 'in', extend: tuck === 'in' ? undefined : extend, half: tuck === 'front' ? half : undefined,
    shape(ctx) {
      shape?.(ctx);
      blouse(ctx, depth, share);
    },
  };
}
