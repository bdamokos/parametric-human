// The 28 crowns of an adult's detailed teeth, read back from the mesh: where each
// one stands, which way it faces, and points on the side it turns to the lips.
import { Vector3 } from 'three';

const KINDS = ['central', 'lateral', 'canine', 'premolar1', 'premolar2', 'molar1', 'molar2'];
const ROWS = [[1, 'l', 20], [1, 'r', 10], [-1, 'l', 30], [-1, 'r', 40]];
const TURN = 2 * Math.PI;

// Share of the height of a crown at a vertex: 0 at the biting edge, 1 at the
// neck and up to 1.28 at the end of the root stub.
export const shareAt = (uv, i) => (.96 - uv.getY(i)) * 1.28 / .96;

// The mesh lists the crowns one after the other, each in rings from the root to
// the tip and on to the middle of the biting surface. A ring starts at the side
// towards the midline and passes the lips a quarter of the way round. Its last
// point repeats the first.
function rings(uv, first, count) {
  const result = [];
  for (let i = first; i < first + count; i++) {
    const last = result.at(-1);
    // The middle of the biting surface may stand at the share of the ring before it.
    if (last && last.ids.length < last.size) last.ids.push(i);
    else result.push({ share: Math.max(0, shareAt(uv, i)), ids: [i], size: result[0]?.size ?? 0 });
    if (!result[0].size) {
      let size = 1;
      while (size < count && Math.abs(uv.getY(first + size) - uv.getY(first)) < 1e-6) size++;
      result[0].size = size;
    }
  }
  for (const ring of result) ring.ids.sort((a, b) => uv.getX(a) - uv.getX(b));
  return result;
}

/**
 * The crowns of `Human_teeth` (LOD0) in `positions`, which are the points of the
 * mesh as a flat list with its identity targets applied (`fitted`).
 *
 * `number` is the FDI number, `jaw` 1 for the upper row and -1 for the lower,
 * `side` that of the figure. `centre` is the middle of the crown between neck and
 * edge. A `missing` tooth has its place but no triangles. `out` points to the
 * lip, `along` away from the midline and `up` from the biting edge to the gum,
 * whichever the jaw. Lengths are those of the positions.
 */
export function readCrowns(mesh, positions) {
  const { index, attributes: { uv } } = mesh.geometry, starts = [0], drawn = new Set(index.array);
  for (let i = 1; i < uv.count; i++) if (uv.getY(i) < uv.getY(i - 1) - .5) starts.push(i);
  if (starts.length !== 28) throw new RangeError('Expected 28 crowns, found ' + starts.length);
  return starts.map((first, k) => {
    const [jaw, side, tens] = ROWS[Math.floor(k / 7)], count = (starts[k + 1] ?? uv.count) - first;
    const grid = rings(uv, first, count).map(({ share, ids }) => ({ share, ids, points: ids.map(i => new Vector3().fromArray(positions, 3 * i)) }));
    const crown = { jaw, side, kind: KINDS[k % 7], number: tens + 1 + k % 7, first, count, missing: !drawn.has(first), grid };
    const middle = share => {
      const ring = ringAt(crown, share).slice(1);
      return ring.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(ring.length);
    };
    const neck = middle(1), edge = middle(.03), up = neck.clone().sub(edge).normalize();
    const lip = around(crown, .5, .25).sub(around(crown, .5, .75)), far = around(crown, .5, .5).sub(around(crown, .5, 0));
    const along = far.addScaledVector(up, -far.dot(up)).normalize();
    const out = new Vector3().crossVectors(up, along);
    if (out.dot(lip) < 0) out.negate();
    let [low, high, near, wide, back, front] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (const { share, points } of grid) if (share <= 1.001) for (const p of points) {
      const [h, a, o] = [up, along, out].map(axis => p.dot(axis));
      [low, high, near, wide, back, front] = [Math.min(low, h), Math.max(high, h), Math.min(near, a), Math.max(wide, a), Math.min(back, o), Math.max(front, o)];
    }
    high = neck.dot(up);
    return Object.assign(crown, { centre: neck.add(edge).multiplyScalar(.5), out, along, up, width: wide - near, height: high - low, depth: front - back });
  });
}

// The ring at a share of the height, between those of the mesh.
function ringAt({ grid }, share) {
  const wall = grid.filter(ring => ring.share > .025);
  let k = wall.findIndex(ring => ring.share <= share);
  if (k < 0) k = wall.length - 1;
  if (k === 0) k = 1;
  const a = wall[k - 1], b = wall[k], t = Math.min(1, Math.max(0, (a.share - share) / (a.share - b.share)));
  return a.points.map((p, i) => p.clone().lerp(b.points[i], t));
}

// The point at a share of the height and a part of the way round.
export function around(crown, share, turn) {
  const ring = ringAt(crown, share), u = (turn - Math.floor(turn)) * (ring.length - 1), i = Math.floor(u);
  return ring[i].clone().lerp(ring[Math.min(i + 1, ring.length - 1)], u - i);
}

/**
 * A point on the lip side of a crown and the normal there. `across` runs from -1
 * at the side towards the midline to 1 at the far side, and `high` from 0 at the
 * biting edge to 1 at the gum.
 */
export function faceOf(crown, across, high) {
  // Seen from the lip, equal steps across are equal steps of the cosine.
  const turnOf = x => Math.acos(-Math.min(1, Math.max(-1, x))) / TURN, share = Math.min(1, Math.max(.03, high));
  const at = (x, h) => around(crown, Math.min(1.1, Math.max(.03, h)), turnOf(x)), d = .12;
  const point = at(across, share), wide = at(Math.min(.98, across + d), share).sub(at(Math.max(-.98, across - d), share));
  const tall = at(across, share + d).sub(at(across, share - d)), normal = wide.cross(tall).normalize();
  if (normal.dot(crown.out) < 0) normal.negate();
  return { point, normal };
}

/**
 * The side of a crown towards the lip as heights over the plane through its
 * middle: `(x, y)` in lengths along and up from the centre gives the length out.
 * Beyond the sides and the ends it stays at the last value.
 */
export function reliefOf(crown, columns = 48, rows = 48) {
  const { centre, along, up, out, width } = crown, q = new Vector3(), lines = [];
  for (let r = 0; r <= rows; r++) {
    const ring = ringAt(crown, .03 + 1.07 * r / rows), half = ring.slice(0, (ring.length >> 1) + 1).map(p => [along, up, out].map(axis => q.copy(p).sub(centre).dot(axis)));
    half.sort((a, b) => a[0] - b[0]);
    let k = 1;
    lines.push(Array.from({ length: columns + 1 }, (_, c) => {
      const x = width * (c / columns - .5);
      while (k < half.length - 1 && half[k][0] < x) k++;
      const [a, b] = [half[k - 1], half[k]], t = Math.min(1, Math.max(0, (x - a[0]) / (b[0] - a[0] || 1)));
      return [a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
    }));
  }
  const column = (c, y) => {
    let r = 1;
    while (r < rows && lines[r][c][0] < y) r++;
    const [a, b] = [lines[r - 1][c], lines[r][c]], t = Math.min(1, Math.max(0, (y - a[0]) / (b[0] - a[0] || 1)));
    return a[1] + t * (b[1] - a[1]);
  };
  return (x, y) => {
    const u = Math.min(columns, Math.max(0, (x / width + .5) * columns)), c = Math.min(columns - 1, Math.floor(u)), near = column(c, y);
    return near + (u - c) * (column(c + 1, y) - near);
  };
}
