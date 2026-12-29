// Hats and other headwear press the hair under them against the scalp. A
// piece of headwear registers the line of its rim and the room it leaves, and
// every hairstyle in the same recipe is compressed to fit inside it.
import { MathUtils, Vector3 } from 'three';

const covers = new Map(), tables = new WeakMap();
const steps = 48, u = new Vector3(), d = new Vector3();

// `rim(angle)` is the elevation of the lower edge around the head, as the
// vertical part of a unit direction from the centre of the scalp fit. The
// angle is 0 at the front and π/2 over the left ear. Hair above the rim keeps
// at most `room` millimetres over the scalp envelope. `blend` is the width of
// the transition at the rim, in the same units as the elevation. Headwear
// that only touches part of the head gives `room(direction)` instead: the
// millimetres it leaves in that direction, more the further it is away.
// A cap can have a different seat when reversed. An opening lets a tied
// tail leave the crown at the given elevation while its roots stay pressed.
// A wrap can gather all hair, or long hair only.
export function registerCover(id, { rim, room = 5, blend = .07, opening, backward, gather }) {
  if (typeof rim !== 'function' && typeof room !== 'function') throw new TypeError('Headwear ' + id + ' needs a rim');
  covers.set(id, Object.freeze({ id, rim, room, blend, opening, gather,
    backward: backward && Object.freeze({ id, rim: backward, room, blend, gather }) }));
}

// Whether a piece of this name is worn over the hair.
export const isCover = id => covers.has(id);

// The cover of the first piece of registered headwear in a recipe.
export function coverFor(recipe) {
  for (const entry of recipe?.accessories ?? []) {
    const cover = covers.get(typeof entry === 'string' ? entry : entry?.id);
    if (cover) return cover.backward && entry.backward === true ? cover.backward : cover;
  }
  return null;
}

// Distance from the centre of the fit to the scalp envelope, sampled once
// over a grid of directions. offset() scans the whole crown on each call.
function radius(fit) {
  if (tables.has(fit)) return tables.get(fit);
  const table = new Float32Array((steps + 1) * (2 * steps + 1));
  const d = new Vector3();
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= 2 * steps; j++) {
    const polar = Math.PI * i / steps, turn = Math.PI * j / steps;
    d.set(Math.sin(polar) * Math.sin(turn), Math.cos(polar), Math.sin(polar) * Math.cos(turn));
    table[i * (2 * steps + 1) + j] = fit.offset(d.divide(fit.radii), 0).sub(fit.centre).length();
  }
  const lookup = u => {
    const a = Math.acos(MathUtils.clamp(u.y, -1, 1)) / Math.PI * steps;
    const b = MathUtils.euclideanModulo(Math.atan2(u.x, u.z), 2 * Math.PI) / Math.PI * steps;
    const i = Math.min(Math.floor(a), steps - 1), j = Math.min(Math.floor(b), 2 * steps - 1);
    const s = a - i, t = b - j, row = 2 * steps + 1;
    return (1 - s) * ((1 - t) * table[i * row + j] + t * table[i * row + j + 1]) +
      s * ((1 - t) * table[(i + 1) * row + j] + t * table[(i + 1) * row + j + 1]);
  };
  tables.set(fit, lookup);
  return lookup;
}

// Keep just the sampled scalp for the final comb and for offline fibres.
// The original fit also holds the whole figure and the skin measurement.
export function sampledScalp(fit) {
  const shape = { centre: fit.centre, radii: fit.radii, frame: fit.figure.socket('head').matrixWorld };
  tables.set(shape, radius(fit));
  return shape;
}

// Elevation and angle of a point in the head frame, as used by rim().
export function direction(point, fit, target = new Vector3()) {
  return target.copy(point).sub(fit.centre).divide(fit.radii).normalize();
}

// How far a point lies under a hat, from 0 below its rim to 1 above it.
export function under(point, fit, cover) {
  if (!cover?.rim) return 0;
  const { x, y, z } = direction(point, fit, d);
  return MathUtils.smoothstep(y - cover.rim(Math.atan2(x, z)), -2 * cover.blend, 0);
}

function pressure(point, fit, cover) {
  direction(point, fit, d);
  return cover.rim ? MathUtils.smoothstep(d.y - cover.rim(Math.atan2(d.x, d.z)), -cover.blend, cover.blend) : 1;
}

// A card can run from a pressed root to a loose end in one triangle. Press
// its first row outside the rim too, or the straight edge cuts the band.
export function pressures({ positions, triangles }, fit, cover) {
  if (!cover.rim) return;
  const at = new Float32Array(positions.length / 3);
  for (let i = 0; i < at.length; i++) at[i] = pressure(u.fromArray(positions, 3 * i), fit, cover);
  const full = at.slice();
  for (let k = 0; k < triangles.length; k += 3) {
    const a = triangles[k], b = triangles[k + 1], c = triangles[k + 2], most = Math.max(at[a], at[b], at[c]);
    full[a] = Math.max(full[a], most);
    full[b] = Math.max(full[b], most);
    full[c] = Math.max(full[c], most);
  }
  return full;
}

// Coarse hair sags between its points, so it gets this many millimetres more.
// The large faces of coils stand up under a hat and would come out at the band.
export const sag = (cover, low, structure) => !low ? 0 : cover.rim && structure === 'coily' ? .5 : 1.2;

// Move one point, in millimetres in the head frame, inside the cover. The
// mapping is monotonic, so layered cards keep their order under the hat.
// Coarse geometry sags between its points: give it `slack` millimetres.
export function compress(point, fit, cover, slack = 0, inside = pressure(point, fit, cover)) {
  const depth = typeof cover.room === 'function' ? cover.room(direction(point, fit, d)) : cover.room;
  if (!inside || depth > 120) return point;
  const length = u.copy(point).sub(fit.centre).length();
  const excess = length - radius(fit)(u.divideScalar(length));
  const room = depth + slack, floor = cover.rim ? Math.min(3.2 + slack, .8 * room) : .5 * room;
  if (excess <= floor) return point;
  const span = room - floor;
  // Levels off slowly, so that the outer layers stay apart enough to draw.
  const over = (excess - floor) / span, pressed = floor + span * over / (1 + over ** 1.5) ** (2 / 3);
  return point.addScaledVector(u, (pressed - excess) * inside);
}
