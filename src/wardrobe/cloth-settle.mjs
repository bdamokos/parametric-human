// Settle the panel in its upright cutting frame, before binding the mesh
// or attaching trims. Yarn directions follow the rectangular pattern,
// independent of how the underlying body or the render mesh is triangulated.
import { MathUtils, Vector3 } from 'three';
import { clothSystem } from '../shared/cloth.mjs';
import { EARTH_GRAVITY, resolveGravity } from '../math.mjs';
import { finish } from '../shared/pose-grid.mjs';

const { smoothstep, lerp } = MathUtils;
const { sin, cos, min, max, abs, floor, round, hypot } = Math;

// Illustrative cloth parameters. Density is kg/m², warp/weft and diagonal
// compliance m/N, hinge compliance rad/(N m). A diagonal spring yields
// in shear much more readily than either yarn direction.
const cloth = {
  canvas: { density: .31, warp: .00031, weft: .00048, bias: .0038, bend: 3600, friction: .43, memory: .52 },
  linen:  { density: .17, warp: .00045, weft: .00075, bias: .0061, bend: 12600, friction: .32, memory: .29 },
  knit:   { density: .18, warp: .0018, weft: .0044, bias: .012, bend: 18500, friction: .54, memory: .32 },
  pique:  { density: .21, warp: .0014, weft: .0031, bias: .0095, bend: 10500, friction: .48, memory: .38 },
  rib:    { density: .23, warp: .0019, weft: .0065, bias: .014, bend: 15900, friction: .56, memory: .26 },
};

// The supporting form is stationary in this frame. Cancel tangential
// travel in sticking contact, then slide once it exceeds the friction
// cone. Friction must never slow cloth which is clear of the support.
const tangent = new Vector3();
export function clothContact({ p, old, plane }, mu) {
  const { normal, offset } = plane;
  const push = offset - p.dot(normal);
  if (push <= 0) return;
  p.addScaledVector(normal, push);
  tangent.subVectors(p, old);
  tangent.addScaledVector(normal, -tangent.dot(normal));
  const slip = tangent.length();
  if (slip) p.addScaledVector(tangent, -min(1, mu * push / slip));
}

// A periodic proxy carries the long-wave motion. Interpolate only the
// displacement so the high-resolution fold, hem and stitch relief survive.
// Rows advance from the upper seam towards the hem. d grows downwards.
function* settle(grid, weave, contact, tucked, returnWidth = 0, gravity) {
  const material = cloth[weave] ?? cloth.linen, last = grid.length - 1, count = grid[0].length;
  const field = resolveGravity(gravity);
  // Cut on an upright form. The posed garment responds to lateral pull
  // and to the extra load above Earth gravity when it follows the figure.
  const draftWeight = min(EARTH_GRAVITY, field.magnitude);
  const rows = min(last, tucked ? 12 : 22), cols = min(count, tucked ? 32 : 56);
  const points = [], indices = [], pins = [], planes = [];
  const rowAt = j => round(j * last / rows), colAt = i => round(i * count / cols);
  for (let j = 0; j <= rows; j++) for (let i = 0; i < cols; i++) {
    const v = grid[rowAt(j)][colAt(i)], id = points.length;
    const p = new Vector3(v.x, -v.d, v.z);
    points.push(p);
    if (!j || (tucked && j === rows)) pins.push(id);
    const normal = new Vector3(sin(v.a), 0, cos(v.a));
    planes.push({ normal, offset: normal.dot(p) - contact(v), start: p.clone() });
    if (!j) continue;
    const b = j * cols + (i + 1) % cols, a = id - cols, c = b - cols;
    // Alternate the bias to avoid pulling the entire hem into a spiral.
    if ((i + j) % 2) indices.push(a, id, b, a, b, c);
    else indices.push(a, id, c, id, b, c);
  }
  const { density, warp, weft, bias, bend, friction, memory } = material;
  const byGrain = (i, j) => floor(i / cols) === floor(j / cols) ? weft : abs(i - j) === cols ? warp : bias;
  const system = clothSystem(points, indices, {
    pins, density, bendCompliance: bend, creaseMemory: memory, gravity: draftWeight,
    drag: 19, dt: 1 / 240, iterations: 3,
  }, q => clothContact(q, friction), null, byGrain);
  for (const [i, q] of system.particles.entries()) {
    q.plane = planes[i];
    if (returnWidth && i >= rows * cols) {
      // The facing is sewn back against this course after the solve.
      // Lump half the weight of each adjoining strip at this sample.
      const start = rows * cols, column = i - start;
      const arc = q.p.distanceTo(points[start + (column + cols - 1) % cols])
        + q.p.distanceTo(points[start + (column + 1) % cols]);
      q.w = 1 / (1 / q.w + .5 * arc * returnWidth * density);
    }
  }
  for (let i = 0; i < (tucked ? 24 : 42); i++) {
    if (!(i % 4)) yield;
    system.step(i);
  }
  yield;
  for (const [i, p] of points.entries()) p.sub(planes[i].start);
  // The sewn hem solves on a coarser mesh than it draws. Ease local changes
  // in weight around each course before carrying them back to the pattern.
  if (!tucked && !field.earth) {
    const ease = .19 * (1 - draftWeight / EARTH_GRAVITY);
    if (ease) {
      const before = points.map(p => p.clone());
      for (let j = 1; j <= rows; j++) for (let i = 0; i < cols; i++) {
        const k = j * cols + i, p = points[k];
        p.multiplyScalar(1 - 2 * ease)
          .addScaledVector(before[j * cols + (i + cols - 1) % cols], ease)
          .addScaledVector(before[j * cols + (i + 1) % cols], ease);
        const { normal, offset, start } = planes[k];
        p.addScaledVector(normal, max(0, offset - start.dot(normal) - p.dot(normal)));
      }
    }
  }
  const delta = new Vector3();
  for (let j = 1, y = 0; j <= last; j++) {
    while (j > rowAt(y + 1)) y++;
    const fy = (j - rowAt(y)) / (rowAt(y + 1) - rowAt(y));
    for (let i = 0, x = 0; i < count; i++) {
      while (i > colAt(x + 1)) x++;
      const fx = (i - colAt(x)) / (colAt(x + 1) - colAt(x));
      const l = y * cols + x, r = y * cols + (x + 1) % cols;
      delta.copy(points[l]).lerp(points[r], fx).multiplyScalar(1 - fy)
        .addScaledVector(points[l + cols], (1 - fx) * fy).addScaledVector(points[r + cols], fx * fy);
      const p = grid[j][i];
      p.x += delta.x;
      p.z += delta.z;
      p.d -= delta.y;
    }
  }
}

export const relaxSkirt = (...given) => finish(relaxingSkirt(...given));
export function* relaxingSkirt(grid, fit, { weave }, returnWidth, gravity) {
  // At the hip the lining rests just inside the draft. Below the seat
  // the cloth can fall into the flare, down to the envelope of the legs.
  yield* settle(grid, weave, ({ x, z, d, a }) => {
    const r = hypot(x, z);
    const reach = 1 / hypot(sin(a) / (fit.leg + .013), cos(a) / (z > 0 ? fit.front : fit.back));
    return lerp(.0012, max(.0012, r - reach), smoothstep(d, .17, .36));
  }, false, returnWidth, gravity);
}

export const relaxJersey = (...given) => finish(relaxingJersey(...given));
export function* relaxingJersey(grid, weave) {
  yield* settle(grid, weave, ({ d }) => lerp(.0008, .004, smoothstep(d, .07, .19)), true);
}
