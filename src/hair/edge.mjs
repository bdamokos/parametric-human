// Where hair begins. Cards end in a straight cut of many roots, and a row of them
// along the hairline looks like the teeth of a comb. Real hair gets denser over the
// first centimetre: each hair of a card starts at a place of its own. The shader
// leaves out the hairs that have not started yet, and those at the very edge are
// drawn blended, since the few samples of a pixel show single hairs as dots.
import { BufferGeometry, MathUtils, Vector3 } from 'three';
import { generator } from '../strands.mjs';
import { cardsOf } from './thin.mjs';

const { max, min, sin, atan2 } = Math, { lerp, smoothstep } = MathUtils;

// In units of the head's radius, some 95 mm: how far in from the hairline all
// hairs have started, how far in a row of roots still shows, and how high free
// lengths can lie over the skin and still root in it. What does not hang free all
// grows there, but for a knot.
const deep = .13, bared = [.3, .6], high = [.15, .26], knot = [.32, .45];
// The share of the hairs that start on the line itself, and the millimetres over
// which those of one card start.
const first = .14, run = 20;
// The millimetres after which a hair of a card has started wherever it lies: combed
// down from a parting or away from the hairline.
const grown = { free: [3, 15], held: [14, 36] };

// Writes `part.rooted`, three numbers for each vertex of the cards of `part`: the share
// of the hairs that have not started there, a random number of its card, and
// how far it belongs to the edge. `inside(d)` is the distance to the hairline and
// `inside.deep(d)` the way over which a cut thins out towards it. Hairs too short to
// lie together in locks stand apart: `inside.apart(d)` is the share of a card
// that they fill, and beyond the line they end one by one. `skin(d)` is the
// reach of the scalp and `free` marks lengths. A level without `blended` strands keeps
// them all solid.
export function* feather(part, { inside, skin, fit, free, blended }) {
  const { positions, uv, bind, fine, temples = [] } = part, count = positions.length / 3, rooted = part.rooted = new Float32Array(3 * count);
  const random = generator(9311), p = new Vector3(), before = new Vector3(), d = new Vector3();
  const within = (ranges, i) => ranges.some(([from, to]) => i >= from && i < to), single = fine ? [[fine.start, fine.end], ...fine.grown ? [fine.grown] : []] : [];
  let done = 0;
  for (const { start, across, rows } of cardsOf(uv)) {
    if (++done % 512 === 0) yield;
    const turn = random(), shift = .03 * (random() - .5), late = .75 + .5 * random();
    const middle = (row, target) => {
      const a = 3 * (start + row * across + (across >> 1)), b = 3 * (start + row * across + (across - 1 >> 1));
      return target.set(positions[a] + positions[b], positions[a + 1] + positions[b + 1], positions[a + 2] + positions[b + 2]).multiplyScalar(.5);
    };
    // Single hairs laid out as such are few enough. Wisps beside the face are
    // combed out of a lock, so each holds a part of its hairs only.
    const alone = within(single, start), wisp = within(temples, start), sleeve = across > 3;
    let share = 0, way = 0, long = 0, open = 1, left = 1, parting = 0, mat = false;
    if (!alone && !wisp && !sleeve) for (let row = 1; row < rows; row++) long += middle(row, p).distanceTo(middle(row - 1, before));
    for (let row = 0; row < rows; row++) {
      if (sleeve) {
        // A mat that starts on the scalp gathers its hairs from the skin round it.
        // Nothing but its guide tells one mat from the next.
        const at = 2 * (start + row * across), next = !row || bind[at] !== bind[at - 2];
        middle(row, p);
        way = next ? 0 : way + p.distanceTo(before);
        if (next) mat = d.copy(p).sub(fit.centre).divide(fit.radii).length() - (skin?.(d.normalize())?.reach ?? 1) < .15;
        before.copy(p);
        share = mat ? smoothstep(way, -3, 9) : 1;
      } else if (alone) share = row ? .6 : .25;
      else if (wisp) share = .45 + .4 * turn;
      else {
        d.copy(middle(row, p)).sub(fit.centre).divide(fit.radii);
        if (row) way += p.distanceTo(before);
        before.copy(p);
        const reach = d.length(), over = smoothstep(reach - (skin?.(d.normalize())?.reach ?? 1), ...free ? high : knot);
        const angle = atan2(d.x, d.z), ragged = .014 * sin(19 * angle + 5 * d.y) + .01 * sin(43 * angle + 2), rim = inside(d);
        // A row of cards that starts further in shows its roots as well.
        // At a parting the skin between two rows shows as it is, up to its front end.
        if (!row) {
          parting = inside.beside ? smoothstep(rim, -.05, 0) * (1 - smoothstep(inside.beside(d), .14, .24)) : 0;
          open = max(over, smoothstep(rim, ...bared), parting);
        }
        const span = inside.deep?.(d) ?? deep, line = max(parting, smoothstep(rim + ragged + shift, -.02, span)), own = max(open, min(1, way / (min(run * min(1, span / deep), .4 * long) * late)));
        // Once started, a hair goes on, also out over the skin again.
        // Long ones that follow the line are complete soon.
        share = max(share, lerp(lerp(first, 1, line ** 1.4) * own, 1, max(over, smoothstep(way, ...free || inside.beside && !inside.apart && !inside.back?.(d) ? grown.free : grown.held))));
        if (inside.apart && !free) left = (blended ? inside.apart(d) : .5 + .5 * inside.apart(d)) * (1 - .8 * smoothstep(ragged + shift - rim, 0, .08) * smoothstep(way, .3 * long, long));
      }
      const edge = !blended ? 0 : alone || wisp ? 1 : 1 - smoothstep(share, .8, 1);
      for (let i = start + row * across, end = i + across; i < end; i++) rooted.set([1 - share * left, turn, edge], 3 * i);
    }
  }
}

// The triangles of `geometry` at the edge, over the same attributes, kept in step
// with whatever is done to it.
export function edgeOf(own) {
  let from, index, version, edge;
  return geometry => {
    if (from === geometry && index === geometry.index && version === index.version) return edge;
    edge ??= own(new BufferGeometry());
    [from, index] = [geometry, geometry.index];
    version = index.version;
    const { rooted } = geometry.attributes, { array } = index, kept = [];
    for (let k = 0; k < array.length; k += 3) {
      if (max(rooted.getZ(array[k]), rooted.getZ(array[k + 1]), rooted.getZ(array[k + 2])) > 0) kept.push(array[k], array[k + 1], array[k + 2]);
    }
    edge.attributes = geometry.attributes;
    edge.userData = geometry.userData;
    edge.setIndex(kept);
    return edge;
  };
}

// For the shader: what is left of the hair at a fragment. `rank` is the place of
// its hair among those of the card, `lanes` the strands that stand for them
// from further off, as far as `blend`.
export const rootShader = /* glsl */`
  float hairStarted( const in float rank, const in float lanes, const in float blend, const in vec3 rooted ) {
    float share = 1.0 - rooted.x, order = fract( rank + rooted.y );
    float turn = fract( sin( dot( vec2( floor( lanes ), floor( 997.0 * rooted.y ) ), vec2( 41.317, 23.417 ) ) ) * 24634.6345 );
    return mix( smoothstep( order - .1, order + .1, share * 1.2 - .1 ), smoothstep( turn - .2, turn + .2, share * 1.4 - .2 ), blend );
  }
`;
