// The ways that tears take down a face: always down the steepest slope of the
// skin at rest, so a deep groove beside the nose catches them and a round cheek
// sends them outwards. They are found on the figure's own face and kept as places
// on the plain base, which is where the skin shader measures.
import { Vector3 } from 'three';
import { lidLine, sourceFaces } from '../optics/lidline.mjs';
import { createRandom } from '../shared/random.mjs';
import { closestOnTriangle } from '../shared/closest.mjs';
import { numbersOf, skinFields } from '../skin/fields.mjs';

export const POINTS = 18;
const STEP = .0015, CELL = .006, ASIDE = .004;
const { floor, hypot, max, min, sin } = Math;

// The front of the face as triangles: `rest` on the base, `at` on this figure.
function face(mesh, influences, eyes) {
  const { geometry } = mesh, { array, count } = numbersOf(skinFields(mesh).place);
  const [cx, cy, cz] = eyes.l, within = new Uint8Array(count), at = Float64Array.from(array);
  for (let i = 0; i < count; i++) within[i] = Math.abs(array[3 * i]) < .1 && array[3 * i + 1] < cy + .015 && array[3 * i + 1] > cy - .16 && array[3 * i + 2] > cz - .07 ? 1 : 0;
  geometry.morphAttributes.position?.forEach((delta, t) => {
    const w = influences[t];
    if (w) for (let i = 0; i < count; i++) if (within[i]) {
      at[3 * i] += w * delta.getX(i);
      at[3 * i + 1] += w * delta.getY(i);
      at[3 * i + 2] += w * delta.getZ(i);
    }
  });
  const faces = sourceFaces(geometry, within), corners = new Float64Array(9 * faces.length), cells = new Map();
  // Normals are summed over vertices that share a place, or a seam of the texture would show as an edge.
  const key = i => array[3 * i].toFixed(6) + array[3 * i + 1].toFixed(6) + array[3 * i + 2].toFixed(6), normals = new Map(), keys = new Map();
  faces.forEach((ids, f) => {
    const [a, b, c] = ids.map(i => new Vector3(at[3 * i], at[3 * i + 1], at[3 * i + 2]));
    [a, b, c].forEach((p, j) => p.toArray(corners, 9 * f + 3 * j));
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    for (const i of ids) {
      if (!keys.has(i)) keys.set(i, key(i));
      if (!normals.has(keys.get(i))) normals.set(keys.get(i), new Vector3());
      normals.get(keys.get(i)).add(n);
    }
    const low = [0, 1, 2].map(j => floor(min(a.getComponent(j), b.getComponent(j), c.getComponent(j)) / CELL)), high = [0, 1, 2].map(j => floor(max(a.getComponent(j), b.getComponent(j), c.getComponent(j)) / CELL));
    for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
      const cell = x + ',' + y + ',' + z;
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push(f);
    }
  });
  for (const n of normals.values()) n.normalize();
  const spot = new Float64Array(3);
  // The nearest skin to a point, its normal, and the same place on the base.
  function near(p) {
    const seen = new Set(), [x, y, z] = [p.x, p.y, p.z].map(v => floor(v / CELL)), best = { d: Infinity };
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (let k = z - 1; k <= z + 1; k++) for (const f of cells.get(i + ',' + j + ',' + k) ?? []) {
      if (seen.has(f)) continue;
      seen.add(f);
      closestOnTriangle(corners, 9 * f, p.x, p.y, p.z, spot);
      const d = hypot(spot[0] - p.x, spot[1] - p.y, spot[2] - p.z);
      if (d < best.d) Object.assign(best, { d, f, x: spot[0], y: spot[1], z: spot[2] });
    }
    if (best.f === undefined) return null;
    const ids = faces[best.f], [a, b, c] = [0, 1, 2].map(j => new Vector3().fromArray(corners, 9 * best.f + 3 * j)), point = new Vector3(best.x, best.y, best.z);
    const u = b.sub(a), v = c.sub(a), w = point.clone().sub(a), uu = u.dot(u), uv = u.dot(v), vv = v.dot(v), wu = w.dot(u), wv = w.dot(v), det = uu * vv - uv * uv || 1;
    const s = (vv * wu - uv * wv) / det, t = (uu * wv - uv * wu) / det, share = [1 - s - t, s, t];
    const normal = new Vector3(), rest = new Vector3();
    ids.forEach((i, j) => {
      normal.addScaledVector(normals.get(keys.get(i)), share[j]);
      rest.addScaledVector(new Vector3().fromArray(array, 3 * i), share[j]);
    });
    return { point, normal: normal.normalize(), rest };
  }
  // How hollow the skin is across a stream: metres that it rises on both sides.
  const hollow = ({ point, normal }, side) => [1, -1].reduce((sum, sign) => {
    const beside = near(point.clone().addScaledVector(side, sign * ASIDE));
    return sum + (beside ? beside.point.sub(point).dot(normal) : 0);
  }, 0);
  const place = row => row.reduce((sum, [i, w]) => sum.addScaledVector(new Vector3().fromArray(at, 3 * i), w), new Vector3());
  return { near, place, hollow };
}

/**
 * Four ways of `POINTS` places each on the base and their lengths: from the inner corner of the
 * left and the right eye, then from the outer half of either lower lid. `influences` are the
 * weights of the face at rest. Each place has a `width` as well: a stream spreads where it
 * slows down. Returns null for a mesh without lids.
 */
export function tearPaths(mesh, influences, eyes, radius, seed = 1) {
  const rims = ['l', 'r'].map((side, e) => lidLine(mesh, new Vector3(...eyes[side]), radius, e ? -1 : 1));
  if (!rims.every(Boolean)) return null;
  // The fold beside the mouth shows best on a face that moves, and it is there that tears find it.
  const folded = [...influences], fold = mesh.morphTargetDictionary.expr_smile_duchenne;
  if (fold !== undefined) folded[fold] = max(folded[fold], .7);
  const plain = face(mesh, influences, eyes), creased = face(mesh, folded, eyes), random = createRandom(seed), down = new Vector3(0, -1, 0);
  // From the wing of the nose a face that cries has a deep fold, which leads out to the corner of the mouth and past it.
  const wing = noseTip(mesh, eyes).y - .004, led = y => .75 * max(0, min(1, (wing - y) / .008)) * max(0, min(1, (y - wing + .036) / .008));
  return [.1, .1, .64, .5].map((share, k) => {
    const skin = k < 2 ? creased : plain, { lower } = rims[k % 2], start = skin.place(lower[Math.round(share * (lower.length - 1))]), phase = 6.283 * random();
    let at = skin.near(start), way = down.clone();
    const line = [at.rest], widths = [1], lowest = start.y - .125;
    for (let i = 0; i < 110 && at; i++) {
      const { point, normal } = at;
      // Under the jaw a drop lets go.
      if (i > 20 && normal.y < -.72 || point.y < lowest) break;
      const slope = down.clone().addScaledVector(normal, normal.y);
      // Pores turn a thin stream a little to either side, and what is on its way keeps its heading.
      const fall = slope.length(), side = normal.clone().cross(slope).normalize();
      // Water clings to a hollow, so the stream turns to the side that is more so.
      const [left, here, right] = [1, 0, -1].map(sign => {
        const spot = sign ? skin.near(point.clone().addScaledVector(side, .5 * sign * ASIDE)) : at;
        return spot ? skin.hollow(spot, side) : 0;
      }), pull = k < 2 ? max(-.7, min(.7, 900 * (left - right))) + led(at.rest.y) * (k ? -1 : 1) : 0;
      slope.normalize().addScaledVector(side, pull).addScaledVector(normal.clone().cross(slope), .36 * sin(.17 * i + (k < 2 ? phase : 1.9 * k)) + .16 * sin(.42 * i + phase));
      way.multiplyScalar(.7).add(slope.multiplyScalar(.3));
      way.addScaledVector(normal, -way.dot(normal)).normalize();
      const next = skin.near(point.clone().addScaledVector(way, STEP));
      if (!next || next.point.distanceTo(point) < .2 * STEP) break;
      at = next;
      line.push(at.rest);
      widths.push(min(1.6, .85 + 1.6 * (1 - fall) + 500 * max(0, here) + .3 * Math.abs(pull)));
    }
    // Take the corners of the mesh out of the line. The ends stay where they are.
    for (let pass = 0; pass < 12; pass++) for (let i = 1; i < line.length - 1; i++) {
      line[i].multiplyScalar(2).add(line[i - 1]).add(line[i + 1]).multiplyScalar(.25);
      widths[i] = (2 * widths[i] + widths[i - 1] + widths[i + 1]) / 4;
    }
    // Even steps along the way.
    const along = [0];
    for (let i = 1; i < line.length; i++) along.push(along[i - 1] + line[i].distanceTo(line[i - 1]));
    const length = along.at(-1), points = [];
    for (let j = 0, i = 1; j < POINTS; j++) {
      const s = length * j / (POINTS - 1);
      while (i < line.length - 1 && along[i] < s) i++;
      const t = (s - along[i - 1]) / (along[i] - along[i - 1] || 1), width = line.length < 2 ? 1 : widths[i - 1] + t * (widths[i] - widths[i - 1]);
      points.push(Object.assign(line.length < 2 ? line[0].clone() : line[i - 1].clone().lerp(line[i], t), { width }));
    }
    return { points, length };
  });
}

/** The tip of the nose on the base. */
export function noseTip(mesh, eyes) {
  const attribute = numbersOf(skinFields(mesh).place), tip = new Vector3(0, 0, -Infinity), p = new Vector3();
  for (let i = 0; i < attribute.count; i++) {
    p.fromBufferAttribute(attribute, i);
    if (Math.abs(p.x) < .008 && p.y < eyes.l[1] - .015 && p.y > eyes.l[1] - .06 && p.z > tip.z) tip.copy(p);
  }
  return tip;
}
