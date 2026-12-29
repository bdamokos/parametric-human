// Where the parts of a face lie on one mesh: the border of the lips, the edges of the
// lids and the brows. Lines on the flat map bend at every triangle, so whatever has a
// clear edge follows a smooth curve in space instead, in metres on the resting face.
import { Vector3 } from 'three';
import { chartAt, onHead, uvAt } from '../skin/chart.mjs';
import { numbersOf, skinFields } from '../skin/fields.mjs';
import { eyeShape } from '../optics/anatomy.mjs';
import { lidLine } from '../optics/lidline.mjs';

const { abs, exp, max, min } = Math;
const bell = (x, centre, width) => exp(-(((x - centre) / width) ** 2));

// The border of the red on the flat map, for one half of a lip from the middle to the corner.
const CORNER = .0755;
const upperEdge = d => .582 - .043 * max(0, 1 - (d / CORNER) ** 2) ** .6 + .005 * bell(d, 0, .009) - .004 * bell(d, .018, .012);
const lowerEdge = d => .582 + .049 * max(0, 1 - (d / CORNER) ** 2) ** .6;

/** The resting shape without the build of the person, which every map place keeps. */
export function restOf(mesh) {
  const { place } = skinFields(mesh);
  return place ? numbersOf(place) : mesh.geometry.attributes.position;
}

/**
 * The resting skin with its lids half closed, as three numbers per vertex. The skin of an
 * open lid is folded away, and only there does a millimetre of it look like one.
 */
export function lidded(mesh, share = .6) {
  const rest = restOf(mesh), out = new Float32Array(3 * rest.count), blink = mesh.geometry.morphAttributes.position?.[mesh.morphTargetDictionary?.blink], own = mesh.geometry.morphTargetsRelative ? 0 : share;
  for (let i = 0; i < rest.count; i++) for (let c = 0; c < 3; c++) out[3 * i + c] = rest.getComponent(i, c) * (1 - (blink ? own : 0)) + (blink ? share * blink.getComponent(i, c) : 0);
  return out;
}

// The point of the skin at a place on the flat map.
function placer(mesh) {
  const { attributes: { uv }, index } = mesh.geometry, rest = restOf(mesh), faces = [];
  for (let f = 0; f < index.count; f += 3) {
    const t = [index.getX(f), index.getX(f + 1), index.getX(f + 2)], p = t.map(i => [uv.getX(i), uv.getY(i)]);
    if (!p.every(q => onHead(...q))) continue;
    const [s, y] = chartAt(...p[0]);
    if (abs(s) < .14 && y > .48 && y < .68) faces.push({ t, p });
  }
  return (s, y) => {
    const [u, v] = uvAt(s, y);
    let best, least = Infinity;
    for (const { t, p: [a, b, c] } of faces) {
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (abs(area) < 1e-14) continue;
      const m = ((u - a[0]) * (c[1] - a[1]) - (v - a[1]) * (c[0] - a[0])) / area, n = ((b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0])) / area, off = max(0, -m, -n, m + n - 1);
      if (off < least) [least, best] = [off, [t, [1 - m - n, m, n]]];
      if (!off) break;
    }
    return best && best[0].reduce((sum, i, k) => sum.addScaledVector(new Vector3().fromBufferAttribute(rest, i), best[1][k]), new Vector3());
  };
}

// The closed border of both lips as seen from the front, even on both sides.
function lipBorder(mesh) {
  const at = placer(mesh), steps = 40, half = edge => Array.from({ length: steps + 1 }, (_, k) => {
    // Closer together towards the corner, where the border turns.
    const d = CORNER * Math.sin(.5 * Math.PI * k / steps), a = at(d, edge(d)), b = at(-d, edge(d));
    return a && b && [.5 * (a.x - b.x), .5 * (a.y + b.y), .5 * (a.z + b.z)];
  });
  const [top, low] = [half(upperEdge), half(lowerEdge)];
  if (![...top, ...low].every(Boolean)) return null;
  for (const line of [top, low]) for (let round = 0; round < 6; round++) {
    const was = line.map(p => [...p]);
    // The middle leans on its mirror image, the corner stays.
    for (let k = 0; k < steps; k++) for (let c = 0; c < 3; c++) {
      const back = k ? was[k - 1][c] : (c ? 1 : -1) * was[1][c];
      line[k][c] = .5 * was[k][c] + .25 * (back + was[k + 1][c]);
    }
    line[0][0] = 0;
  }
  const loop = [...top, ...low.slice(0, -1).reverse()], other = loop.slice(1, -1).reverse().filter(p => p[0] > 1e-6).map(([x, y, z]) => [-x, y, z]);
  const round = [...loop, ...other], heights = round.map(p => p[1]);
  return { loop: round, wide: max(...round.map(p => p[0])), low: min(...heights), high: max(...heights), bottom: low, top, middle: .5 * (top[0][1] + low[0][1]) };
}

/** Millimetres from a point to the border of the lips, positive on the red. */
export function lipDepth({ loop, wide, low, high }, x, y) {
  // Far away, the distance to the box round the lips is enough.
  const off = max(abs(x) - wide, y - high, low - y);
  if (off > .007) return -1000 * off;
  let least = Infinity, inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[j], b = loop[i], ax = a[0], ay = a[1], bx = b[0], by = b[1], dx = bx - ax, dy = by - ay;
    let t = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - ax - t * dx, ey = y - ay - t * dy, d = ex * ex + ey * ey;
    if (d < least) least = d;
    if ((ay > y) !== (by > y) && x < ax + (y - ay) / (by - ay) * dx) inside = !inside;
  }
  return (inside ? 1000 : -1000) * Math.sqrt(least);
}

// Take the corners of the triangles out of a line and leave its ends where they are.
function soften(line) {
  for (let round = 0; round < 16; round++) {
    const was = line.map(p => [...p]);
    for (let k = 1; k < line.length - 1; k++) for (let c = 0; c < line[k].length; c++) line[k][c] = .5 * was[k][c] + .25 * (was[k - 1][c] + was[k + 1][c]);
  }
  return line;
}

// The edges of both lids of each eye, from the inner to the outer corner.
function lidRims(mesh, meta) {
  if (!meta.eyes) return null;
  const rest = restOf(mesh), { geometry } = mesh, { radius } = eyeShape(meta.eyes), points = lidded(mesh), { uv } = geometry.attributes;
  const still = { geometry: { index: geometry.index, userData: geometry.userData, attributes: { position: rest, normal: geometry.attributes.normal } } };
  const eyes = ['l', 'r'].map((side, e) => {
    const centre = new Vector3(...meta.eyes[side]), sign = e ? -1 : 1, rims = lidLine(still, centre, radius, sign, 33);
    if (!rims) return null;
    const line = samples => samples.map(row => row.reduce((sum, [i, w]) => sum.addScaledVector(new Vector3().fromArray(points, 3 * i), w), new Vector3()).toArray());
    // How far down the flat map each edge runs. The margin of the lid starts there.
    const down = samples => soften(samples.map(row => {
      const seen = row.filter(([i]) => onHead(uv.getX(i), uv.getY(i))), sum = seen.reduce((sum, [, w]) => sum + w, 0);
      return [seen.reduce((y, [i, w]) => y + w * chartAt(uv.getX(i), uv.getY(i))[1], 0) / sum];
    })).flat();
    return { sign, upper: soften(line(rims.upper)), lower: soften(line(rims.lower)), upperAt: down(rims.upper), lowerAt: down(rims.lower) };
  });
  return eyes.every(Boolean) ? eyes : null;
}

// Points of the brow hairs on the resting skin below them, in a grid of 2 mm.
const CELL = .002, key = (x, y) => Math.floor(x / CELL) * 65536 + Math.floor(y / CELL);
function browHairs(mesh, hairs) {
  const rest = restOf(mesh), { uv } = mesh.geometry.attributes, skin = [], p = new Vector3();
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    if (!onHead(u, v)) continue;
    const [s, y] = chartAt(u, v);
    if (abs(s) < .3 && y > .2 && y < .36) skin.push([i, ...mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray()]);
  }
  const { steps, sides } = hairs.geometry.userData.strands, { position } = hairs.geometry.attributes, grid = new Map();
  for (let first = 0; first < position.count; first += (steps + 1) * sides) for (let k = 0; k <= steps; k++) {
    p.fromBufferAttribute(position, first + k * sides).applyMatrix4(hairs.matrixWorld);
    let best, least = 1e-4;
    for (const row of skin) {
      const d = (row[1] - p.x) ** 2 + (row[2] - p.y) ** 2 + (row[3] - p.z) ** 2;
      if (d < least) [least, best] = [d, row];
    }
    if (!best) continue;
    const x = rest.getX(best[0]) + p.x - best[1], y = rest.getY(best[0]) + p.y - best[2], id = key(x, y);
    if (!grid.has(id)) grid.set(id, []);
    grid.get(id).push([x, y]);
    grid.low = min(grid.low ?? y, y - CELL);
    grid.high = max(grid.high ?? y, y + CELL);
  }
  return grid;
}
/** How thick the hairs of the brow lie around a point, from 0 to about 1. */
export function browAt(grid, x, y) {
  let sum = 0;
  if (!grid.size || y < grid.low || y > grid.high) return 0;
  for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const [a, b] of grid.get(key(x + i * CELL, y + j * CELL)) ?? []) sum += exp(-((a - x) ** 2 + (b - y) ** 2) / 1.1e-6);
  return 1 - exp(-.28 * sum);
}

/** Read the guides of a figure on its finest skin. `hairs` is the mesh of its brows, if it has one. */
export function faceGuides(mesh, meta, hairs) {
  let brows;
  return { lips: lipBorder(mesh), eyes: lidRims(mesh, meta), get brows() { return brows ??= hairs?.geometry.userData.strands ? browHairs(mesh, hairs) : new Map(); } };
}
