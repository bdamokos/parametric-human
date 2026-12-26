// A coat worn open over a pregnant belly. The fronts are cut and sewn as on the
// closed coat, then each one is drawn aside round the belly with all that is
// sewn to it. Behind them hangs the top that is worn underneath.
import { BufferAttribute, Color, MathUtils, Vector3 } from 'three';
import { overlapSide, shade } from './coat-details.mjs';
import { sewButton } from './coat-lapel-buttons.mjs';
import { sew } from './notions.mjs';
import { armTest, coverBeneath } from './patterns.mjs';
import { textileInSteps, withHardware } from './textiles.mjs';

const { abs, atan2, ceil, cos, floor, hypot, max, min, PI, sign, sin } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const step = .008, turns = 180, flank = 1.9;
const linings = new WeakMap();

const wrapped = a => a - 2 * PI * Math.round(a / (2 * PI));

/** Cut the shell open down the middle, up to `top`. Both edges stay in place. */
export function slit(geometry, inset, top) {
  const { position } = geometry.attributes, index = geometry.index.array, edge = new Map(), seen = new Map();
  const near = i => position.getZ(i) > 0 && position.getY(i) < top && abs(position.getX(i)) < .03;
  for (let k = 0; k < index.length; k += 3) {
    const side = sign(position.getX(index[k]) + position.getX(index[k + 1]) + position.getX(index[k + 2]));
    for (let j = k; j < k + 3; j++) {
      const i = index[j];
      if (!near(i)) continue;
      if (!seen.has(i)) seen.set(i, side);
      else if (seen.get(i) !== side) {
        if (!edge.has(i)) edge.set(i, position.count + edge.size);
        index[j] = edge.get(i);
      }
    }
  }
  if (!edge.size) return inset;
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const { array, itemSize, normalized } = attribute, more = new array.constructor(array.length + edge.size * itemSize);
    more.set(array);
    for (const [from, to] of edge) more.set(array.subarray(itemSize * from, itemSize * (from + 1)), itemSize * to);
    geometry.setAttribute(name, new BufferAttribute(more, itemSize, normalized));
  }
  // The two edges keep their order round the body, also where they meet.
  for (const [from, to] of edge) for (const i of [from, to]) {
    const x = geometry.attributes.position.getX(i);
    if (abs(x) < .003) geometry.attributes.position.setX(i, 1e-6 * (i === to ? -seen.get(from) : seen.get(from)));
  }
  geometry.userData.slit = true;
  const out = new inset.constructor(position.count + edge.size);
  for (let i = 0; i < position.count; i++) out[i] = inset[i];
  for (const [from, to] of edge) out[to] = inset[from];
  return out;
}

// How far out the closed coat reaches, by angle and height.
function reach(meshes, z, low, top) {
  const rows = ceil((top - low) / step) + 1, map = new Float32Array(rows * turns);
  for (const { points, index, skip } of meshes) {
    const at = i => [atan2(points[3 * i], points[3 * i + 2] - z) * turns / (2 * PI), (points[3 * i + 1] - low) / step, hypot(points[3 * i], points[3 * i + 2] - z)];
    for (let k = 0; k < index.length; k += 3) {
      if (skip?.(index[k]) || skip?.(index[k + 1]) || skip?.(index[k + 2])) continue;
      const a = at(index[k]), b = at(index[k + 1]), c = at(index[k + 2]);
      for (const v of [b, c]) v[0] -= turns * Math.round((v[0] - a[0]) / turns);
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (abs(area) < 1e-9) continue;
      for (let j = max(0, ceil(min(a[1], b[1], c[1]))); j <= min(rows - 1, max(a[1], b[1], c[1])); j++) {
        for (let i = ceil(min(a[0], b[0], c[0])); i <= max(a[0], b[0], c[0]); i++) {
          const u = ((i - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (j - a[1])) / area, v = ((b[0] - a[0]) * (j - a[1]) - (i - a[0]) * (b[1] - a[1])) / area;
          if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
          const cell = j * turns + (i % turns + turns) % turns;
          map[cell] = max(map[cell], a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]));
        }
      }
    }
  }
  // Over the slit itself lies no cloth, or only the turned edge far inside.
  // Bridge it from one front to the other.
  for (let j = 0; j < rows; j++) {
    const at = i => j * turns + (i + turns) % turns, beside = way => { for (let k = 2; k < 6; k++) if (map[at(way * k)]) return map[at(way * k)]; return 0; };
    const over = max(beside(1), beside(-1));
    for (const i of [-1, 0, 1]) if (map[at(i)] < .95 * over) map[at(i)] = over;
  }
  // Past the hem and above the shoulders it goes on as it is there.
  for (let j = 1; j < rows; j++) for (let i = 0; i < turns; i++) map[j * turns + i] ||= map[(j - 1) * turns + i];
  for (let j = rows - 2; j >= 0; j--) for (let i = 0; i < turns; i++) map[j * turns + i] ||= map[(j + 1) * turns + i];
  return (a, y) => {
    const u = (a / (2 * PI) + 1) % 1 * turns, v = clamp((y - low) / step, 0, rows - 1), i = floor(u), j = min(rows - 2, floor(v));
    const cell = (i, j) => map[j * turns + i % turns];
    return lerp(lerp(cell(i, j), cell(i + 1, j), u - i), lerp(cell(i, j + 1), cell(i + 1, j + 1), u - i), v - j);
  };
}

// The pieces that hang together, by their vertices.
function piecesOf(count, index, from = 0) {
  const root = Int32Array.from({ length: count }, (_, i) => i);
  const find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (let k = from; k < index.length; k += 3) for (const j of [k + 1, k + 2]) root[find(index[j])] = find(index[k]);
  const pieces = new Map();
  for (let k = from; k < index.length; k++) {
    const r = find(index[k]);
    if (!pieces.has(r)) pieces.set(r, new Set());
    pieces.get(r).add(index[k]);
  }
  return [...pieces.values()].map(ids => [...ids]);
}

function faceNormals(points, index) {
  const out = new Float32Array(points.length);
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [3 * index[k], 3 * index[k + 1], 3 * index[k + 2]];
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const i of [a, b, c]) for (let j = 0; j < 3; j++) out[i + j] += n[j];
  }
  return out;
}

/** Draw both fronts aside. `gap` is half the opening over the belly, `more` what the hem adds to it. */
export function* openFront(ctx, { mesh, details, tail }, { top, gap, more = 0 }) {
  const { figure, belt, belly, own, level } = ctx, z = belly.middle, hand = overlapSide(ctx);
  const length = tail?.length ?? 0, low = belt - length - .02, onArm = armTest(figure, mesh);
  const read = mesh => ({ mesh, points: mesh.geometry.attributes.position.array.slice(), index: mesh.geometry.index.array });
  const shell = { ...read(mesh), skip: onArm, faces: mesh.geometry.index.count };
  const skirt = tail && { ...read(tail.mesh), faces: tail.faces }, trims = details && { ...read(details), skip: armTest(figure, details), faces: 0 };
  const radius = reach([shell, ...skirt ? [{ ...skirt, index: skirt.index.subarray(0, skirt.faces) }] : []], z, low, belt + .42);
  yield;
  yield* underneath(ctx, { mesh, tail, radius, low, top });
  yield;

  const angle = (points, i) => atan2(points[3 * i], points[3 * i + 2] - z), all = [shell, trims, skirt].filter(Boolean);
  // To which front each piece belongs. One that laps the middle goes with the
  // front it is sewn to, a belt or a seam across both is cut with the shell.
  const cut = [], rows = ceil((belt + .5 - low) / .01), lap = new Float32Array(rows), row = y => clamp(Math.round((y - low) / .01), 0, rows - 1);
  for (const { points, index, skip, faces } of all) {
    const side = new Int8Array(points.length / 3), sewn = new Uint8Array(side.length), rigid = [];
    for (let i = 0; i < side.length; i++) side[i] = sign(points[3 * i]) || 1;
    for (const ids of piecesOf(side.length, index, faces)) {
      let left = 0, right = 0, high = -Infinity, deep = Infinity, front = 0;
      for (const i of ids) {
        if (skip?.(i) || points[3 * i + 2] < z) continue;
        front++;
        left = max(left, points[3 * i]);
        right = max(right, -points[3 * i]);
        high = max(high, points[3 * i + 1]);
        deep = min(deep, points[3 * i + 1]);
      }
      if (!front) continue;
      const small = left + right < .04 && high - deep < .04, [less, most] = [min(left, right), max(left, right)];
      if (left * right > 0 && less > .78 * most && most > .035) continue;
      const mine = less > .78 * most ? hand : left > right ? 1 : -1;
      for (const i of ids) { side[i] = mine; sewn[i] = 1; }
      if (small) rigid.push(ids);
      else if (mine === hand) for (const i of ids) if (points[3 * i + 2] > z) lap[row(points[3 * i + 1])] = min(lap[row(points[3 * i + 1])], hand * points[3 * i]);
    }
    cut.push({ side, sewn, rigid });
    yield;
  }
  // Even out the line of the overlap from row to row.
  const line = lap.map((_, j) => min(...[-2, -1, 0, 1, 2].map(k => lap[clamp(j + k, 0, rows - 1)])));
  const edge = y => { const v = clamp((y - low) / .01, 0, rows - 1), j = min(rows - 2, floor(v)); let sum = 0; for (let k = -2; k <= 2; k++) sum += lerp(line[clamp(j + k, 0, rows - 1)], line[clamp(j + 1 + k, 0, rows - 1)], v - j); return sum / 5; };
  // How far round the body a stitch goes. The overlap ends at the opening, and so
  // does the front it is sewn to.
  function shift(a, y, side, lapped = true) {
    const free = smoothstep(top - y, 0, top - belt);
    if (!free) return 0;
    const r = radius(0, y), from = lapped && side === hand ? edge(y) / r : 0, to = (gap + more * smoothstep(belt - y, 0, length || 1)) / r;
    return side * free * (to - from) * (1 - smoothstep(side * a, from, flank));
  }
  const move = (p, a, turn) => {
    const r = hypot(p[0], p[2] - z) + radius(wrapped(a + turn), p[1]) - radius(a, p[1]);
    return [r * sin(a + turn), p[1], z + r * cos(a + turn)];
  };
  for (const [n, { mesh, points, index, skip, faces }] of all.entries()) {
    const { side, sewn, rigid } = cut[n], moved = points.slice(), given = new Map();
    // A button on the fly rides on the front below it, and keeps its shape.
    for (const ids of rigid) {
      const middle = [0, 1, 2].map(k => ids.reduce((sum, i) => sum + points[3 * i + k], 0) / ids.length);
      const mine = middle[1] < top && hand * middle[0] > edge(middle[1]) - .002 ? hand : side[ids[0]], turn = shift(atan2(middle[0], middle[2] - z), middle[1], mine);
      for (const i of ids) given.set(i, turn);
    }
    for (let i = 0; i < side.length; i++) {
      if (skip?.(i) || points[3 * i + 1] >= top) continue;
      const a = angle(points, i), turn = given.get(i) ?? shift(a, points[3 * i + 1], side[i], sewn[i]);
      if (turn) moved.set(move(points.subarray(3 * i, 3 * i + 3), a, turn), 3 * i);
    }
    // No stitch joins the two edges any more.
    const apart = i => points[3 * i + 1] < top && points[3 * i + 2] > z && abs(points[3 * i]) < .06;
    for (let k = 0; k < (faces || index.length); k += 3) {
      const [a, b, c] = [index[k], index[k + 1], index[k + 2]];
      if (apart(a) && apart(b) && apart(c) && (side[a] !== side[b] || side[a] !== side[c])) index[k + 1] = index[k + 2] = a;
    }
    const before = faceNormals(points, index), after = faceNormals(moved, index), { position, normal } = mesh.geometry.attributes;
    for (let i = 0; i < points.length; i += 3) {
      if (moved[i] === points[i] && moved[i + 2] === points[i + 2]) continue;
      const u = hypot(before[i], before[i + 1], before[i + 2]) || 1, v = hypot(after[i], after[i + 1], after[i + 2]) || 1;
      const to = [0, 1, 2].map(k => normal.array[i + k] + after[i + k] / v - before[i + k] / u), size = hypot(...to) || 1;
      for (let k = 0; k < 3; k++) normal.array[i + k] = to[k] / size;
    }
    position.array.set(moved);
    position.needsUpdate = normal.needsUpdate = true;
    yield;
  }
  for (const place of tail?.mouths ?? []) place.forEach((p, i) => {
    const a = atan2(p[0], p[2] - z);
    place[i] = move(p, a, shift(a, p[1], sign(p[0])));
  });
  tail?.refit();
}

// The top beneath, as far as one can see it between the fronts.
function* underneath(ctx, { mesh, tail, radius, low, top }) {
  const { figure, recipe, belly, belt, own, level, simple, dip, spec } = ctx, { color, trim, shirt } = coverBeneath(recipe, spec);
  const dye = new Color(color), z = belly.middle, fine = !level && !simple, wide = 1.05, high = top + .045;
  const bottom = tail ? max(low + .035 + (shirt ? .017 : .008), belt - .11) : belt + .0004;
  // The hem hangs lowest in front. Further up the coat is all but closed, and its
  // sides lie close to a full chest.
  const curve = tail ? shirt ? .034 : .016 : 0, hem = a => bottom - curve * (cos(a) ** 2 - .5);
  const point = (a, y, lift = 0) => {
    const down = tail ? 0 : dip?.({ x: sin(a), z: z + cos(a) }) ?? 0;
    const Y = y - down * (1 - smoothstep(y - belt, 0, .2));
    // Half-way between the coat and the skin where the coat lies close.
    const r = radius(a, y), skin = belly.skin(a, Y), room = max(.002, r - skin), tuck = .006 * smoothstep(y, top - .02, high) + .01 * smoothstep(abs(a), .45, 1);
    // Never outside the coat. The skin itself is left out below it.
    const out = min(max(skin + .002, r - min(.013, .45 * room) - tuck), r - .003) + lift;
    return new Vector3(out * sin(a), Y, z + out * cos(a));
  };
  const insert = yield* sew(ctx, make => {
    const cols = fine ? 40 : 22, rows = ceil((high - bottom) / (fine ? .012 : .022));
    // A turned hem at the lower edge.
    make.grid(cols, rows + 2, (u, v) => {
      const j = Math.round(v * (rows + 2)), t = max(0, j - 2) / rows, a = (2 * u - 1) * lerp(wide, .5, smoothstep(t, .45, .85));
      return point(a, lerp(hem(a), high, t), j === 0 ? -.0025 : 0);
    }, (_, v) => shade(dye, v * (rows + 2) < 1.5 ? .72 : 1));
    if (!shirt) return;
    const hand = overlapSide(ctx), r = radius(0, belt);
    make.grid(6, rows, (u, v) => point(hand * .028 * (u - .5) / r, lerp(hem(0), high, v), .0012 + .0008 * sin(PI * u)), u => u ? dye : shade(trim, .8));
    for (let y = high - .06; y > bottom + .03; y -= .077) sewButton(make, (x, dy, h) => point(x / r, y + dy, .0022 + h), .0054, 'pearl', y * 23);
  });
  const cloth = mesh.material;
  if (!linings.has(cloth)) linings.set(cloth, yield* textileInSteps(spec.slot ?? 'top', own, simple, shirt ? 'oxford' : 'knit'));
  insert.material = withHardware(insert.geometry, linings.get(cloth));
  insert.userData.beneath = true;
}
