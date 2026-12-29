// The way of an ear loop: from the cheek over the root of the ear, down the
// crease behind it and out under the lobe. In metres, in the space of the head.
import { Matrix4 } from 'three';
import { isCover } from '../hair/cover.mjs';
import { clamp, gather, pose, vec } from './field.mjs';

const { abs, hypot, max, min, floor, PI } = Math;
const solid = ({ material: { name = '' } }) => {
  if (name === 'Human_skin') return 'skin';
  // Headwear and headphones go on over the loop.
  return /^Accessory_/.test(name) && !/_mask_|respirator|_chain/.test(name) && !isCover(name.slice(10, name.lastIndexOf('_'))) ? 'worn' : null;
};

// Where lines along x cross triangles, by height and depth.
function crossings(pieces, side, frame) {
  const size = .003, cells = new Map(), p = vec(), key = (a, b) => (a + 512) * 1024 + b + 512;
  for (const { points, triangles } of pieces) {
    const at = new Float32Array(points.length);
    for (let k = 0; k < points.length; k += 3) { p.fromArray(points, k).applyMatrix4(frame); p.x *= side; p.toArray(at, k); }
    for (let k = 0; k < triangles.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map(j => 3 * triangles[k + j]);
      const area = (at[b + 1] - at[a + 1]) * (at[c + 2] - at[a + 2]) - (at[b + 2] - at[a + 2]) * (at[c + 1] - at[a + 1]);
      if (abs(area) < 1e-12) continue;
      const face = [at[a], at[a + 1], at[a + 2], at[b], at[b + 1], at[b + 2], at[c], at[c + 1], at[c + 2], area], span = j => [floor(min(at[a + j], at[b + j], at[c + j]) / size), floor(max(at[a + j], at[b + j], at[c + j]) / size)];
      const [y0, y1] = span(1), [z0, z1] = span(2);
      for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) { const id = key(y, z); if (!cells.has(id)) cells.set(id, []); cells.get(id).push(face); }
    }
  }
  return (y, z) => {
    const out = [];
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz, area] of cells.get(key(floor(y / size), floor(z / size))) ?? []) {
      const s = ((y - ay) * (cz - az) - (z - az) * (cy - ay)) / area, t = ((by - ay) * (z - az) - (bz - az) * (y - ay)) / area;
      if (s >= -1e-4 && t >= -1e-4 && s + t <= 1.0001) out.push(ax + s * (bx - ax) + t * (cx - ax));
    }
    return out.sort((a, b) => a - b);
  };
}

// The convex outline of points [y, z], counterclockwise.
function hull(points) {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = list => {
    const out = [];
    for (const p of list) {
      while (out.length > 1 && (out.at(-1)[0] - out.at(-2)[0]) * (p[1] - out.at(-2)[1]) - (out.at(-1)[1] - out.at(-2)[1]) * (p[0] - out.at(-2)[0]) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(points), ...half([...points].reverse())];
}

/**
 * Measures one ear. Returns route(from, to, count), the points of a loop between
 * two corners of a mask, all in the space of the head. The loop is a flat elastic,
 * `radius` to each side and twice `half` thick.
 */
export function earOf(figure, side, radius, half) {
  const { head } = figure.bones, socket = figure.socket('ear_' + (side > 0 ? 'l' : 'r')), level = object => figure.lod[0].includes(object);
  const pieces = pose(gather(figure, { centre: vec().setFromMatrixPosition(socket.matrixWorld).add(vec(0, .02, -.005)), radius: .10, kind: mesh => (level(mesh) ? solid(mesh) : null) }));
  // The socket looks forward and up. Heights and depths count from it.
  const place = head.matrixWorld.clone().invert().multiply(socket.matrixWorld), toEar = socket.matrixWorld.clone().invert();
  const skin = crossings(pieces.filter(({ what }) => what === 'skin'), side, toEar), worn = crossings(pieces.filter(({ what }) => what === 'worn'), side, toEar);
  const flap = (y, z) => {
    const at = skin(y, z).filter(x => x > (y < -.012 ? -.055 : -.03));
    // Below the lobe, the neck and the jaw are all there is.
    return y >= -.012 && at.length > 2 ? { head: at[0], back: at[1] } : { head: at.at(y < -.012 ? -1 : 0) ?? -Infinity };
  };
  // The crease: for every direction round the ear, the innermost place behind it with room for the loop.
  const middle = [.024, -.006], crease = [], room = 1.5 * half;
  for (let k = 0; k < 64; k++) {
    const angle = 2 * PI * k / 64, dy = Math.cos(angle), dz = Math.sin(angle);
    let found = null;
    for (let r = .046; r > .006; r -= .0008) {
      const { head: h, back } = flap(middle[0] + r * dy, middle[1] + r * dz);
      if (back !== undefined && back - h > room) found = r; else if (found !== null) break;
    }
    // The elastic pulls into the fold.
    if (found !== null) crease.push([middle[0] + (found - .0012) * dy, middle[1] + (found - .0012) * dz]);
  }
  // What else is worn there, such as the arm of a pair of glasses: the loop goes round it.
  const others = [], top = max(...crease.map(([y]) => y), .03), front = max(...crease.map(([, z]) => z), 0);
  for (let y = -.012; y < top + .014; y += .0012) for (let z = -.05; z < front - .001; z += .0012) if (worn(y, z).length) others.push([y, z]);
  const p = vec(), back = new Matrix4().copy(place);
  function route(from, to, count) {
    const inside = place.clone().invert(), ends = [from, to].map(end => { const at = end.clone().applyMatrix4(inside); at.x *= side; return at; });
    const wide = 1.05 * radius + .0004, round = ([y, z]) => Array.from({ length: 8 }, (_, i) => [y + wide * Math.cos(PI * i / 4), z + wide * Math.sin(PI * i / 4)]);
    const outline = hull([...ends.map(({ y, z }) => [y, z]), ...crease, ...hull([...others]).flatMap(round)]), index = ({ y, z }) => outline.findIndex(q => q[0] === y && q[1] === z);
    // From the upper corner round the back to the lower one, not straight along the cheek.
    const [i, j] = ends.map(index), n = outline.length, way = step => { const list = []; for (let k = i; ; k = (k + step + n) % n) { list.push(outline[k]); if (k === j || list.length > n) break; } return list; };
    const long = list => list.reduce((sum, q, k) => sum + (k ? hypot(q[0] - list[k - 1][0], q[1] - list[k - 1][1]) : 0), 0);
    let line = i < 0 || j < 0 ? [[ends[0].y, ends[0].z], ...crease.filter(([, z]) => z < 0).sort((a, b) => b[0] - a[0]), [ends[1].y, ends[1].z]] : way(1);
    if (i >= 0 && j >= 0 && long(way(-1)) > long(line)) line = way(-1);
    const total = long(line), flat = [];
    for (let k = 0, at = 0, m = 1; k < count; k++) {
      const goal = total * k / (count - 1);
      while (m < line.length - 1 && at + hypot(line[m][0] - line[m - 1][0], line[m][1] - line[m - 1][1]) < goal) { at += hypot(line[m][0] - line[m - 1][0], line[m][1] - line[m - 1][1]); m++; }
      const t = (goal - at) / (hypot(line[m][0] - line[m - 1][0], line[m][1] - line[m - 1][1]) || 1);
      flat.push([line[m - 1][0] + t * (line[m][0] - line[m - 1][0]), line[m - 1][1] + t * (line[m][1] - line[m - 1][1])]);
    }
    for (let pass = 0; pass < 2; pass++) for (let k = 1; k < count - 1; k++) for (let x = 0; x < 2; x++) flat[k][x] = .5 * flat[k][x] + .25 * (flat[k - 1][x] + flat[k + 1][x]);
    // How far out it lies: on the head, and behind the ear where the ear stands off.
    const gap = half + .0003, around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
    const low = [], high = [];
    flat.forEach(([y, z], k) => {
      let least = -Infinity, most = Infinity;
      const behind = crease.some(([a, b]) => hypot(a - y, b - z) < .006), away = hypot(y - middle[0], z - middle[1]) || 1, places = [];
      for (const [a, b] of around) places.push(flap(y + a * radius, z + b * radius));
      // In the fold itself the ear joins the head. The slot just outside it tells how far out the loop lies.
      if (behind) for (const by of [.0012, .0024, .0036]) places.push(flap(y + by * (y - middle[0]) / away, z + by * (z - middle[1]) / away));
      const slots = behind ? places.filter(slot => slot.back !== undefined) : [];
      for (const { head: h, back } of slots.length ? slots : places.slice(0, around.length)) {
        least = max(least, h + gap);
        if (back !== undefined && back - h > 2 * half) most = min(most, back - gap);
      }
      for (const [a, b] of around) {
        const things = worn(y + a * radius, z + b * radius);
        if (things.length && z > front - .012) least = max(least, things.at(-1) + gap);
      }
      low[k] = least;
      // Where the slot is narrow, the loop presses into the bone and not through the ear.
      if (least > most) low[k] = most;
      high[k] = max(most, low[k]);
    });
    const depth = low.map((_, k) => clamp(ends[0].x + (ends[1].x - ends[0].x) * k / (count - 1), low[k], high[k]));
    depth[0] = ends[0].x;
    depth[count - 1] = ends[1].x;
    for (let pass = 0; pass < 300; pass++) for (let k = 1; k < count - 1; k++) depth[k] = clamp(.5 * (depth[k - 1] + depth[k + 1]), low[k], high[k]);
    return flat.map(([y, z], k) => p.set(side * depth[k], y, z).applyMatrix4(back).clone());
  }
  return route;
}
