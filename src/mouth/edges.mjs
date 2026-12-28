// Finer skin along the edges of the lips. A base has a point there every 4 to 5 mm, too few
// for the small opening of rounded lips: three of them would make all of its lower edge.
import { chartAt } from './chart.mjs';

const { abs, floor, hypot, min } = Math;
const LONG = .001, HALF = .016, NEAR = .007, CELL = .001;

/** Picks the edges to divide, on the resting base: longer than a millimetre across the face and close to the line of the lips. */
export function lipEdges({ geometry: { attributes: { uv1, position } } }) {
  if (!uv1) return () => () => false;
  // Where the lips meet, for every millimetre across. A midpoint has no place on the chart yet, but it has one in space.
  const line = new Map();
  for (let i = 0; i < position.count; i++) {
    const at = chartAt(uv1, i), x = position.getX(i);
    if (!at || abs(at[0]) > 1 || abs(x) > HALF + .006) continue;
    const key = floor(x / CELL);
    for (let k = key - 3; k <= key + 3; k++) {
      if (!line.has(k)) line.set(k, []);
      line.get(k).push([position.getY(i), position.getZ(i)]);
    }
  }
  return ({ position }) => (a, b) => {
    const xa = position.getX(a), xb = position.getX(b), x = .5 * (xa + xb);
    if (abs(xa - xb) <= LONG || abs(x) >= HALF) return false;
    // Those that slant would only make slivers.
    if (abs(xa - xb) < .7 * hypot(xa - xb, position.getY(a) - position.getY(b), position.getZ(a) - position.getZ(b))) return false;
    const y = .5 * (position.getY(a) + position.getY(b)), z = .5 * (position.getZ(a) + position.getZ(b));
    let least = Infinity;
    for (const [h, d] of line.get(floor(x / CELL)) ?? []) least = min(least, hypot(y - h, z - d));
    return least < NEAR;
  };
}
