// Hats and caps. Each one is built on the scalp fit that the hairstyles use,
// so that it sits on the measured head, and registers a cover that presses
// the hair under it against the scalp.
import {
  BufferGeometry, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, MathUtils,
  NoColorSpace, RepeatWrapping, SphereGeometry, SRGBColorSpace, TorusGeometry, Vector3,
} from 'three';
import { registerCover } from '../hair/cover.mjs';
import { scalp } from '../hair/kit.mjs';
import { made } from '../shared/pose-grid.mjs';
import { generator } from '../strands.mjs';
import { part, steel, tau } from './kit.mjs';

const { sin, cos, abs, acos, sqrt, PI } = Math, { clamp, lerp, smoothstep, euclideanModulo } = MathUtils;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);

// Hair under a hat keeps so many millimetres over the scalp when it is `pressed`,
// or the `room` that the hat leaves it, and the hat a `gap` over the hair and the
// skin. Loose fibres stand `fuzz` off the locks.
const pressed = 4, gap = 1.2, fuzz = 4;
const steps = 48, stride = 2 * steps + 1;

// Values measured at even turns round the head, widened to their neighbours
// and eased, as a stiff edge cannot follow every lock: the value at any turn.
function around(share) {
  const count = share.length, window = values => values.map((_, i) => [-2, -1, 0, 1, 2].map(k => values[(i + k + count) % count]));
  const widest = window(share).map(values => Math.max(...values));
  const eased = window(widest).map(values => values.reduce((sum, value) => sum + value) / 5);
  return turn => {
    const at = euclideanModulo(turn / tau, 1) * count, i = Math.floor(at) % count;
    return lerp(eased[i], eased[(i + 1) % count], at - Math.floor(at));
  };
}

// The head under a hat. `over(turn, polar, distance)` is a point at a
// distance from everything the hat has to clear: the scalp envelope, the ears
// and brow that the envelope leaves out, and the pressed hair. `turn` runs
// from the front over the left ear and `polar` down from the top, both in the
// unit directions of the fit.
function measure(figure, surfaces, rim, room) {
  const fit = scalp(figure), { centre, radii } = fit;
  const reach = new Float32Array((steps + 1) * stride), lift = new Float32Array(reach.length), loose = new Float32Array(reach.length);
  const u = v(), q = v(), n = v();
  for (let i = 0; i <= steps; i++) for (let j = 0; j < stride; j++) {
    const polar = PI * i / steps, turn = PI * j / steps;
    u.set(sin(polar) * sin(turn), cos(polar), sin(polar) * cos(turn));
    reach[i * stride + j] = fit.offset(u, 0).sub(centre).length();
  }
  let a, b, i, j;
  const cell = () => {
    a = acos(clamp(u.y, -1, 1)) / PI * steps;
    b = euclideanModulo(Math.atan2(u.x, u.z), tau) / PI * steps;
    i = Math.min(Math.floor(a), steps - 1);
    j = Math.min(Math.floor(b), 2 * steps - 1);
  };
  const lookup = table => {
    cell();
    const s = a - i, t = b - j, k = i * stride + j;
    return (1 - s) * ((1 - t) * table[k] + t * table[k + 1]) + s * ((1 - t) * table[k + stride] + t * table[k + stride + 1]);
  };
  // Give each vertex to the four nodes around it, so that the interpolated
  // table never falls below a measured point.
  function raise(p, hair) {
    const length = q.copy(p).sub(centre).length();
    if (length > 170) return;
    u.copy(q).divide(radii).normalize();
    const excess = length - lookup(reach);
    if (excess <= 0) return;
    for (const k of [0, 1, stride, stride + 1]) loose[i * stride + j + k] = Math.max(loose[i * stride + j + k], excess);
    // Hair that hangs out below the hat is not in the way of its crown, and
    // the cover has pressed the hair under it to within its room.
    if (hair && u.y < rim(Math.atan2(u.x, u.z)) - .12) return;
    const height = hair ? Math.min(excess, room) + fuzz : excess;
    for (const k of [0, 1, stride, stride + 1]) lift[i * stride + j + k] = Math.max(lift[i * stride + j + k], height);
  }
  for (const { vertices } of surfaces) for (const p of vertices) raise(p, false);
  for (const mesh of new Set(figure.lod.flat())) {
    if (!mesh.material.name.startsWith('Hair_')) continue;
    const { array } = mesh.geometry.attributes.position, p = v();
    for (let k = 0; k < array.length; k += 3) {
      p.fromArray(array, k);
      if (mesh.isSkinnedMesh) p.sub(fit.origin);
      raise(p.multiplyScalar(1000), true);
    }
  }
  // The seam and the pole are shared points, even when hair was sampled
  // on only one side. A different radius there would split the crown.
  for (const table of [lift, loose]) {
    for (let k = 0; k < table.length; k += stride) table[k] = table[k + stride - 1] = Math.max(table[k], table[k + stride - 1]);
    table.fill(Math.max(...table.subarray(0, 2 * stride)), 0, stride);
  }
  // Give the lining full clearance on both sides of a sparse lock. On the
  // coarser groom a single card can span several cells. Beyond it slope
  // the steps down, as a stiff band bridges the hollow next to an ear.
  for (const table of [lift, loose]) for (let pass = 0; pass < 4; pass++) {
    const last = table.slice(), slope = table === lift && pass < 2 ? .92 : .62;
    for (let i = 1; i < steps; i++) for (let j = 0; j < stride; j++) {
      const k = i * stride + j, west = i * stride + (j + 2 * steps - 1) % (2 * steps), east = i * stride + (j + 1) % (2 * steps);
      table[k] = Math.max(last[k], slope * Math.max(last[west], last[east], last[k - stride], last[k + stride]));
    }
  }
  function over(turn, polar, distance = 0, target = v()) {
    u.set(sin(polar) * sin(turn), cos(polar), sin(polar) * cos(turn));
    const length = lookup(reach) + lookup(lift);
    n.copy(u).divide(radii).normalize();
    return target.copy(u).multiply(radii).normalize().multiplyScalar(length).add(centre).addScaledVector(n, gap + distance);
  }
  // The loose hair between this point and the head, which a soft edge sinks into.
  const haired = figure.lod.flat().some(mesh => mesh.material.name.startsWith('Hair_'));
  function nap(turn, polar) {
    u.set(sin(polar) * sin(turn), cos(polar), sin(polar) * cos(turn));
    return haired ? Math.min(fuzz, lookup(lift)) : 0;
  }
  // Push a free point of a brim or a blocked crown outside the same surface.
  function clear(p, distance = 0) {
    const length = q.copy(p).sub(centre).length();
    u.copy(q).divide(radii).normalize();
    const least = lookup(reach) + lookup(lift) + gap + distance;
    return length < least ? p.copy(q).multiplyScalar(least / length).add(centre) : p;
  }
  // Whether a point is free of everything, the loose hair below the hat too.
  function free(p) {
    const length = q.copy(p).sub(centre).length();
    u.copy(q).divide(radii).normalize();
    return length > lookup(reach) + lookup(loose);
  }
  // A brim rests on the hair that comes out under the hat. `point(turn,
  // along, raise, target)` is its underside, with its edge raised by so many
  // millimetres, and `most(turn)` the furthest it may be raised. The result
  // is the raise at each turn, eased around the head.
  function rest(point, most) {
    const p = v(), share = Array.from({ length: 72 }, (_, i) => {
      const turn = tau * i / 72, limit = most(turn);
      for (let raise = 0; raise < limit; raise += 3) {
        if ([.2, .35, .5, .7, .85, 1].every(along => free(point(turn, along, raise, p)))) return raise;
      }
      return limit;
    });
    return around(share);
  }
  return { over, nap, clear, free, rest };
}

// A grid of quads through at(s, k, target): s runs from 0 to 1 across, around
// the head when the sheet is a loop, and k counts the rows, from the top down
// on the outside. The cloth repeats `tiles` times across and every `pitch`
// millimetres along, or by `rule(k)`.
export function sheet(columns, rows, at, { tiles = 1, pitch = 20, rule, loop = true, across } = {}) {
  const width = columns + 1, count = width * (rows + 1);
  const positions = new Float32Array(3 * count), normals = new Float32Array(3 * count), uvs = new Float32Array(2 * count);
  const indices = [], p = v(), q = v(), e = v(), f = v();
  for (let i = 0; i <= columns; i++) {
    const s = across ? across(i) : i / columns;
    for (let k = 0; k <= rows; k++) at(s, k, p).toArray(positions, 3 * (k * width + i));
    let length = 0;
    for (let k = 0; k <= rows; k++) {
      const at = k * width + i;
      if (k) length += p.fromArray(positions, 3 * at).distanceTo(q.fromArray(positions, 3 * (at - width)));
      uvs[2 * at] = tiles * s;
      uvs[2 * at + 1] = rule ? rule(k) : length / pitch;
    }
  }
  function face(a, b, c) {
    p.fromArray(positions, 3 * a);
    e.fromArray(positions, 3 * b).sub(p).cross(f.fromArray(positions, 3 * c).sub(p));
    // Both a crown pole and a tapered bill end collapse one side of a quad.
    if (!e.lengthSq()) return;
    indices.push(a, b, c);
    for (const at of [a, b, c]) for (let x = 0; x < 3; x++) normals[3 * at + x] += e.getComponent(x);
  }
  for (let k = 0; k < rows; k++) for (let i = 0; i < columns; i++) {
    const a = k * width + i, b = a + 1, c = a + width, d = c + 1;
    face(a, c, b);
    face(b, c, d);
  }
  for (let k = 0; k <= rows; k++) {
    // Share the normals across the seam of a loop and around a closed pole.
    const row = k * width, pole = p.fromArray(positions, 3 * row).distanceTo(q.fromArray(positions, 3 * (row + (columns >> 1)))) < 1e-6;
    if (loop || pole) for (let x = 0; x < 3; x++) {
      const ends = [row, row + columns].map(at => 3 * at + x);
      let sum = normals[ends[0]] + normals[ends[1]];
      if (pole) {
        sum = 0;
        for (let i = 0; i <= columns; i++) sum += normals[3 * (row + i) + x];
        for (let i = 0; i <= columns; i++) normals[3 * (row + i) + x] = sum;
      } else normals[ends[0]] = normals[ends[1]] = sum;
    }
  }
  for (let at = 0; at < count; at++) p.fromArray(normals, 3 * at).normalize().toArray(normals, 3 * at);
  const geometry = new BufferGeometry().setIndex(indices);
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  return geometry;
}

// A light cord for seams, piping and edges, with a few sides only.
export function cord(points, radius, { closed = false, sides = 5, flat = 1 } = {}) {
  const n = points.length, side = v(), out = v(), tangent = v(), p = v();
  const rings = closed ? n + 1 : n;
  return sheet(sides, rings - 1, (s, k, target) => {
    const at = k % n, next = points[closed ? (at + 1) % n : Math.min(at + 1, n - 1)], last = points[closed ? (at + n - 1) % n : Math.max(at - 1, 0)];
    tangent.subVectors(next, last).normalize();
    // The points of a hat lie around the head, so away from the middle of
    // the cord is a steady reference for its section.
    out.copy(points[at]).sub(p.set(0, points[at].y - 40, 0)).addScaledVector(tangent, -out.dot(tangent)).normalize();
    side.crossVectors(tangent, out);
    const taper = closed || (k && k < n - 1) ? 1 : .05;
    return target.copy(points[at]).addScaledVector(side, -radius * taper * sin(tau * s)).addScaledVector(out, flat * radius * taper * cos(tau * s));
  }, { pitch: 4 });
}

// Small repeating swatches. The same height field tints the cloth and, as a
// bump map, raises its yarns.
const swatches = {};
function swatch(name, size, shade) {
  const random = generator(977), pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const value = 255 * clamp(shade(x / size, y / size, random), 0, 1);
    pixels.set([value, value, value, 255], 4 * (y * size + x));
  }
  return swatches[name] = pixels;
}
const wave = t => .5 - .5 * cos(tau * t);
// One within `inner` of a line, fading to nothing at `outer`.
const near = (distance, inner, outer) => 1 - smoothstep(abs(distance), inner, outer);
const patterns = {
  // Two ribs of plain stitches, each a pair of columns of chevrons, between
  // purl gaps. The ribs are centred on the edges and the middle of the tile.
  knit: [128, (x, y, random) => {
    const across = ((2 * x + .5) % 1 - .16) / .68;
    if (across < 0 || across > 1) return .4 + .1 * wave(4 * y) + .06 * random();
    const column = 2 * across % 1, leg = wave(4 * y + .9 * abs(2 * column - 1));
    return .56 + .2 * sin(PI * column) ** .5 + .22 * leg ** .7 + .05 * random();
  }],
  // The fine, even nap of fur felt and fulled wool.
  felt: [128, (x, y, random) => .8 + .1 * random() + .1 * random() * random()],
  // Braided straw sewn round in rows: plaits lean one way, then the other.
  straw: [128, (x, y, random) => {
    const row = Math.floor(4 * y), along = 4 * y % 1, lean = row % 2 ? 1 : -1;
    const plait = wave(8 * x + lean * 1.5 * along + .5 * row);
    return .46 + .4 * plait ** .7 * sin(PI * along) ** .35 + .1 * wave(64 * x + lean * 3 * along) * plait + .06 * random();
  }],
  // Cotton twill, with its diagonal wales.
  twill: [64, (x, y, random) => .74 + .16 * wave(8 * (x + y)) + .06 * wave(16 * (x - y)) + .06 * random()],
  // Twill with a row of topstitching along the middle of each tile.
  stitched: [128, (x, y, random) => {
    const cloth = .74 + .16 * wave(16 * (x + y)) + .06 * wave(32 * (x - y)) + .06 * random();
    const line = near(y - .5, .04, .08), dash = smoothstep(wave(6 * x), .12, .3);
    return lerp(cloth, lerp(.4, 1, dash), line) - .12 * near(y - .5, .08, .17) * (1 - line);
  }],
  // A felled seam: a ridge between two rows of topstitching.
  seam: [128, (x, y, random) => {
    const cloth = .74 + .14 * wave(16 * (x + y)) + .06 * random(), dash = smoothstep(wave(8 * y), .12, .3);
    const line = Math.max(near(x - .2, .03, .06), near(x - .8, .03, .06));
    return lerp(cloth, lerp(.4, 1, dash), line) - .22 * near(x - .5, .02, .05);
  }],
  // Herringbone tweed in two tones, with flecks.
  tweed: [128, (x, y, random) => {
    const lean = Math.floor(8 * x) % 2 ? 1 : -1, fleck = random();
    const stripe = smoothstep(wave(8 * y + lean * (8 * x % 1) * 2), .35, .65);
    return .46 + .34 * stripe + .12 * random() + (fleck > .985 ? .25 : fleck < .012 ? -.2 : 0);
  }],
  // Grosgrain ribbon: close ribs across its width.
  grosgrain: [64, (x, y, random) => .72 + .24 * wave(16 * x) ** .8 + .04 * random()],
};
function cloth(name, bumpScale) {
  const [size, shade] = patterns[name], pixels = swatches[name] ?? swatch(name, size, shade);
  const map = space => {
    const texture = new DataTexture(pixels, size, size);
    texture.name = name;
    texture.colorSpace = space;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.anisotropy = 4;
    texture.generateMipmaps = texture.needsUpdate = true;
    return texture;
  };
  // The finish disposes of each texture once, so the bump needs its own.
  return { uv: true, map: map(SRGBColorSpace), bumpMap: map(NoColorSpace), bumpScale };
}

const relief = { knit: .0011, felt: .00035, straw: .0011, twill: .0005, tweed: .0008 };
export const fabrics = Object.freeze(Object.keys(relief));
export function fabric(name) {
  if (!fabrics.includes(name)) throw new RangeError('Expected a hat fabric from ' + fabrics.join(', '));
  return { kind: name === 'felt' || name === 'knit' ? name : 'fabric', ...cloth(name, relief[name]) };
}

// A piece of headwear: its rim as an elevation around the head, the cover it
// registers for the hair and the part that builds it on the measured head.
// The cover starts `blend` below the edge of the hat, so the hair is flat by
// the time it gets there and flares out again below it.
// Behind the ears a brim that hangs down presses the hair `tuck` further.
export function hat(id, rim, make, { blend = .05, tuck = 0, opening, backward, options = [], adult = false, room = pressed } = {}) {
  // The rolled edge hangs below the seat. A bill also presses on the
  // temples at its corners, or behind the ears when worn backward.
  const press = (seat, bill) => angle => seat(angle) - blend - .04
    - tuck * smoothstep(abs(angle), 2.15, 2.65) - .18 * smoothstep(bill * cos(angle), .24, .52);
  registerCover(id, { rim: press(rim, backward ? 1 : 0), room, blend, opening, backward: backward && press(backward, -1) });
  return part(id, ['head'], function* (context) {
    const { backward: reversed = false } = context.options;
    if (typeof reversed !== 'boolean') throw new TypeError('Expected backward to be a boolean');
    const seat = reversed ? backward : rim, head = measure(context.figure, context.surfaces, seat, room);
    yield;
    // Rotate the pattern on the measured head, not the finished mesh. The
    // brow and ears still belong to the same side of the scalp.
    const orient = turn => reversed ? turn + PI : turn;
    const over = (turn, ...args) => head.over(orient(turn), ...args);
    yield* made(make({ ...context, ...head, over, edge: turn => acos(seat(orient(turn))) }));
  }, { options: ['fabric', ...options], adult });
}

// A band of leather or tape inside the rim, where the hat meets the brow.
// A blocked crown stands further out than the turned edge of a cap. Keep
// the band against the inside of that wall, above the temples.
const sweatband = (over, edge, depth, { inset = 1.1, columns = 96, across } = {}) => sheet(columns, 4, (s, k, target) =>
  over(tau * s, edge(tau * s) * 1.003 - depth * k / 4, inset, target), { tiles: 24, pitch: 20, across });

// A brim around the whole rim, from the top of its inner edge out, round the
// edge and back underneath. `base(turn)` is where it leaves the crown, `up`
// the axis of the hat and `middle` a point on it. `width(turn)` and
// `lift(turn, s)` are in millimetres. With `bound`, a ribbon is folded over
// the edge and returned as a second shape.
function brim({ base, up, middle }, { width, lift, thickness, clear, rest, rows = 10, bound = false, ...cloth }) {
  const out = v(), ring = [
    ...Array.from({ length: rows + 1 }, (_, k) => [k / rows, 0]), [1.012, .25], [1.012, .75],
    ...Array.from({ length: rows + 1 }, (_, k) => [1 - k / rows, 1]),
  ];
  function point(turn, along, raise, under, target) {
    base(turn, target);
    out.copy(target).sub(middle).addScaledVector(up, -out.dot(up)).normalize();
    return target.addScaledVector(out, width(turn) * along - 1.5).addScaledVector(up, lift(turn, along) + raise * along ** .8 - thickness * under);
  }
  const raise = rest((turn, along, by, target) => point(turn, along, by, 1, target), turn => 14 + Math.max(0, -lift(turn, 1)));
  const at = (turn, along, under, target) => clear(point(turn, along, raise(turn), under, target), under ? .3 : thickness);
  const shapes = [sheet(144, ring.length - 1, (s, k, target) => at(tau * s, ...ring[k], target), cloth)];
  if (bound) {
    // The ribbon covers the last row of the brim, and lies as flat as it.
    const inner = 1 - 1 / rows;
    const fold = [[inner, 0, 0], [inner, 0, 1], [1, 0, 1], [1.012, .25, 1], [1.012, .75, 1], [1, 1, 1], [inner, 1, 1], [inner, 1, 0]];
    shapes.push(sheet(144, fold.length - 1, (s, k, target) => {
      const [along, under, proud] = fold[k];
      at(tau * s, along, under, target);
      return target.addScaledVector(up, .35 * proud * (1 - 2 * under)).addScaledVector(out, along > 1 ? .35 : 0);
    }, { tiles: 120, pitch: 8 }));
  }
  return shapes;
}

// A ribbon round the crown, from `low` to `high` up it: the face and the two
// folded edges, creased where they meet. at(turn, rise, proud) is the crown.
function ribbon(low, high, proud, at) {
  const face = Array.from({ length: 7 }, (_, k) => [lerp(high, low, k / 6), proud]);
  return [[[high + .004, 0], face[0]], face, [face[6], [low - .004, 0]]].map(rows =>
    sheet(144, rows.length - 1, (s, k, target) => at(tau * s, ...rows[k], target), { tiles: 72, pitch: 8 }));
}

// A flat tailored bow: two pressed loops and the knot that gathers them.
// `place(x, y, z)` takes millimetres along the ribbon, up it and proud of it.
function bow(place, length, height) {
  const shapes = [];
  for (const side of [-1, 1]) shapes.push(sheet(14, 9, (s, k, target) => {
    const along = k / 9, angle = tau * s, end = k === 9 ? .08 : 1;
    const tall = lerp(.42, 1, sin(PI / 2 * along ** .6)) * height / 2, thick = (1.3 + 1.7 * sin(PI * along ** .8)) * end;
    const y = -side * tall * Math.sign(cos(angle)) * abs(cos(angle)) ** .45;
    return place(side * (2 + (length - 2) * along), y, thick * (.5 + .5 * Math.sign(sin(angle)) * abs(sin(angle)) ** .6), target);
  }, { tiles: 4, pitch: 8 }));
  shapes.push(sheet(12, 6, (s, k, target) => {
    const angle = tau * s, end = k === 0 || k === 6 ? .1 : 1;
    return place(-4.6 * end * cos(angle), .46 * height * (1 - k / 3), 4.6 * end * (.5 + .5 * sin(angle)), target);
  }, { tiles: 2, pitch: 8 }));
  return shapes;
}

// Ribbed knit with a deep folded cuff and a little slack at the crown. The
// ribs are modelled, and the cloth adds the stitches along them.
const ribs = 72;
// It is pulled on a little to one side, as knitwear is, down to the tops of
// the ears: hair pressed any lower would be pushed into them.
const beanie = hat('beanie', a => -.04 + .275 * cos(a) - .065 * cos(2 * a) + .012 * sin(a + .4), ({ over, edge, color = '#b3a892', options, finish }) => {
  const { slouch = .5 } = options;
  if (!Number.isFinite(slouch) || slouch < 0 || slouch > 1) throw new RangeError('Expected slouch from 0 to 1');
  const fold = .5, slack = v(.21, .76, -.61).normalize(), d = v();
  // Down the crown, out over the top of the cuff, down to its lower fold and
  // back up inside: [share of the way, distance, relief of the ribs].
  const crown = 18, stations = [
    ...Array.from({ length: crown + 1 }, (_, k) => [k / crown, 3, smoothstep(k / crown, .1, .42)]),
    [-.035, 5.4, 1], [-.02, 7, 1], [.03, 7.6, 1],
    ...Array.from({ length: 7 }, (_, k) => [.1 + .86 * k / 6, 7.6, 1]),
    [1.006, 6.4, 1], [1.022, 4, .8], [1.012, 1.2, .3], [.97, 0, 0], [.8, 0, 0],
  ];
  const knit = sheet(4 * ribs, stations.length - 1, (s, k, target) => {
    const [t, distance, relief] = stations[k], turn = tau * s, rim = edge(turn);
    const polar = k <= crown ? t * (rim - fold) : rim - fold * (1 - t);
    // Soft folds where the knit is not stretched over the head.
    const loose = k <= crown ? 1.3 * sin(PI * t) * sin(3 * turn + 5 * t + 1) : 0;
    over(turn, polar, distance + loose + 1.05 * relief * cos(tau * ribs * s), target);
    if (k > crown) return target;
    d.set(sin(polar) * sin(turn), cos(polar), sin(polar) * cos(turn));
    return target.addScaledVector(slack, 30 * slouch * smoothstep(d.dot(slack), .45, 1) ** 1.6);
  }, { tiles: ribs / 2, pitch: 15 });
  finish('knit', color, [knit], 0, .95, fabric(options.fabric ?? 'knit'));
  // A small leather label sewn on the cuff.
  const patch = sheet(8, 6, (s, k, target) => {
    const rimmed = s === 0 || s === 1 || k === 0 || k === 6, turn = .62 + .26 * (s - .5);
    return over(turn, edge(turn) - fold * (.6 - .3 * k / 6), rimmed ? 8.9 : 9.8, target);
  }, { tiles: 2, pitch: 12, loop: false });
  finish('label', options.trim ?? '#3a271a', [patch], 0, .6, { kind: 'leather', ...cloth('felt', .0003) });
}, { options: ['slouch', 'trim'] });

// Six cotton panels with a button, a stitched bill and a strap at the back.
const capRim = a => .02 + .23 * cos(a) - .05 * cos(2 * a);
const archHeight = .52;
const baseballCap = hat('baseball_cap', capRim, ({ over, clear, edge, color = '#111c30', options, finish }) => {
  // Sample the opening by arc angle. A uniform turn leaves long chords at
  // the vertical ends, which cut through the hairline on a reversed cap.
  const across = i => i < 64 ? i / 144 : i > 96 ? (i - 16) / 144 : .5 - cos(PI * (i - 64) / 32) / 18;
  const gapWidth = tau / 18, arch = turn => {
    const x = abs(turn - PI) / gapWidth;
    return x < 1 ? archHeight * sqrt(1 - x * x) : 0;
  };
  const low = turn => edge(turn) - arch(turn);
  // The two front panels are stiffened and stand a little proud of the head.
  const proud = (turn, t) => 1.6 + 9 * smoothstep(cos(turn), .1, .95) * sin(PI * t ** .8) ** .8;
  const rows = 26;
  const crown = sheet(160, rows + 5, (s, k, target) => {
    const turn = tau * s, rim = low(turn);
    if (k <= rows) return over(turn, rim * k / rows, proud(turn, k / rows), target);
    const [t, distance] = [[1.012, 1.3], [1.018, .5], [1.01, 0], [.95, 0], [.82, 0]][k - rows - 1];
    return over(turn, rim * t, distance, target);
  }, { tiles: 44, pitch: 13, across });
  // Each seam is felled flat and stitched down on both sides.
  const seams = [], eyelets = [], holes = [];
  for (let panel = 0; panel < 6; panel++) {
    const turn = panel * tau / 6, rim = low(turn);
    seams.push(sheet(4, 24, (s, k, target) => {
      const t = .085 + .915 * k / 24, polar = rim * t;
      const at = turn + (s - .5) * Math.min(.34, .115 / sin(polar));
      return over(at, Math.min(polar, low(at)), proud(at, t) + .35 + .5 * (1 - abs(2 * s - 1)), target);
    }, { pitch: 20, loop: false }));
    const at = turn + tau / 12, t = .36, p = over(at, low(at) * t, proud(at, t) + .1);
    const facing = over(at, low(at) * t, proud(at, t) + 10).sub(p).normalize();
    const place = shape => shape.lookAt(facing).translate(p.x, p.y, p.z);
    eyelets.push(place(new TorusGeometry(2.5, .7, 6, 18)));
    holes.push(place(new SphereGeometry(2.1, 12, 6).scale(1, 1, .2)));
  }
  const top = over(0, 0, 1.6);
  const button = new SphereGeometry(6.4, 20, 10).scale(1, .42, 1).translate(top.x, top.y + .8, top.z);
  // The edge of the opening is bound with a tape.
  const binding = cord(Array.from({ length: 33 }, (_, k) => {
    const turn = tau * across(64 + k);
    return over(turn, low(turn) * 1.004, 1.7);
  }), 1.3, { flat: .7 });
  finish('panels', color, [crown, button, ...eyelets, binding], 0, .9, fabric(options.fabric ?? 'twill'));
  finish('seams', color, seams, 0, .9, { kind: 'fabric', ...cloth('seam', .0009) });
  finish('eyelets', '#0d1016', holes, 0, .95);
  // Follow the same mesh columns round the arch. A coarser inner band
  // cuts across the curved corners, especially when worn over the brow.
  finish('sweatband', '#16181d', [sweatband(over, low, .3, { inset: -.45, columns: 160, across })], 0, .93, { kind: 'fabric', ...cloth('grosgrain', .0003) });

  // The bill: a stiff board curved across, wrapped in cloth and stitched in
  // rows that follow its edge.
  const span = 1.1, reach = 74, thickness = 3.2, base = v(), forward = v();
  const ring = [...Array.from({ length: 9 }, (_, k) => [k / 8, 0]), [1.02, .3], [1.02, .7], ...Array.from({ length: 9 }, (_, k) => [1 - k / 8, 1])];
  const bill = sheet(64, ring.length - 1, (s, k, target) => {
    const side = 2 * s - 1, turn = span * side, [out, under] = ring[k];
    over(turn, edge(turn), .4, base);
    const sign = options.backward ? -1 : 1;
    forward.set(sign * .4 * sin(turn), 0, sign * (.6 + .4 * cos(turn))).normalize();
    const length = reach * (1 - abs(side) ** 3.2) ** .58 * out;
    target.copy(base).addScaledVector(forward, length);
    const bend = 16 * side * side * (1 - side ** 12);
    target.y -= (options.backward ? -.06 : .17) * length + bend * out ** 1.2 + thickness * under * Math.min(1, 8 * (1 - abs(side)) + .12);
    return clear(target, under ? .2 : 1);
  }, { tiles: 14, rule: k => ring[k][0] * 8 + ring[k][1], loop: false });
  finish('bill', options.trim ?? color, [bill], 0, .9, { kind: 'fabric', ...cloth('stitched', .0009) });

  // A cloth strap across the opening, drawn through a metal slide.
  const strapRows = [[7, 2], [-7, 2], [-7, .8], [7, .8], [7, 2]];
  const strapAt = (turn, drop, distance, target) => {
    return over(turn, edge(turn) - .03 - drop / 96, distance, target);
  };
  const strap = sheet(24, 4, (s, k, target) => strapAt(PI + (gapWidth + .1) * (2 * s - 1), ...strapRows[k], target), { tiles: 10, pitch: 13, loop: false });
  finish('strap', color, [strap], 0, .9, fabric(options.fabric ?? 'twill'));
  const slide = [[-.05, -9], [-.05, 9], [.05, 9], [.05, -9]].map(([turn, drop]) => strapAt(PI + turn, drop, 2.7, v()));
  finish('slide', steel, [cord(slide, 1, { closed: true, sides: 6 }), cord([strapAt(PI, -9, 2.7, v()), strapAt(PI, 9, 2.7, v())], .9, { sides: 6 })], .9, .28);
}, {
  opening: cos(acos(capRim(PI)) - .58 * archHeight),
  backward: a => .085 + .14 * cos(a) - .02 * cos(2 * a),
  options: ['backward', 'trim'],
});

// The frame of a blocked hat: where the crown leaves the brim all round, the
// axis the crown stands on and the middle of the head opening. A stiff crown
// cannot follow hair that begins above its edge, so given `clear` the opening
// is widened until a wall that leans in by `taper` stands free of it.
function block(over, edge, distance, clear, taper = 0) {
  const seat = (turn, target = v()) => over(turn, edge(turn), distance, target);
  const front = seat(0), back = seat(PI), left = seat(PI / 2), right = seat(3 * PI / 2);
  const up = front.clone().sub(back).cross(left.clone().sub(right)).normalize();
  const middle = front.add(back).add(left).add(right).multiplyScalar(.25);
  if (!clear) return { base: seat, up, middle };
  const out = v(), p = v(), q = v(), r = v();
  // `out` is left pointing from the axis to the seat, as long as it is far.
  const outward = (turn, target) => out.copy(seat(turn, target)).sub(middle).addScaledVector(up, -out.dot(up));
  const widen = around(Array.from({ length: 72 }, (_, i) => {
    outward(tau * i / 72, q);
    let most = 0;
    for (let rise = .08; rise < .6; rise += .08) {
      p.copy(q).addScaledVector(up, 100 * rise).addScaledVector(out, -taper * rise ** 1.3);
      most = Math.max(most, clear(r.copy(p), distance).distanceTo(p));
    }
    return most;
  }));
  const base = (turn, target = v()) => {
    outward(turn, target).normalize();
    return target.addScaledVector(out, widen(turn));
  };
  return { base, up, middle };
}

// Fur felt with a teardrop crown pinched at the front, a grosgrain band with
// a bow on the left and a bound brim snapped down in front and up behind.
const fedora = hat('fedora', a => .045 + .17 * cos(a) - .025 * cos(2 * a), ({ over, clear, rest, edge, color = '#8a6238', options, finish }) => {
  const frame = block(over, edge, 2.4, clear, .17), { base, up, middle } = frame;
  const side = v();
  const wrap = turn => euclideanModulo(turn + PI, tau) - PI;
  const pinch = turn => Math.exp(-(((abs(wrap(turn)) - .62) / .46) ** 2));
  // A point on the crown: `rise` up the wall and `radius` in from it over
  // the top, with the dent of the teardrop and the two pinches.
  function wall(turn, rise, radius, proud, target) {
    base(turn, target);
    side.copy(target).sub(middle).addScaledVector(up, -side.dot(up));
    const span = side.length(), a = wrap(turn);
    const tip = .5 + .09 * (1 - cos(a)) + .3 * Math.exp(-((a / .5) ** 2));
    const dent = 17 * (1 - smoothstep(radius, tip - .32, tip));
    const waist = 1 - .17 * rise ** 1.3 - 9 / span * pinch(turn) * smoothstep(rise, .3, 1) * smoothstep(radius, .45, .95);
    // Fade the uneven height of the seat towards one point at the centre.
    return target.lerp(middle, 1 - radius).addScaledVector(side, (waist - 1) * radius + proud / span)
      .addScaledVector(up, (108 - 2 * radius * cos(turn)) * rise - dent * (rise === 1 ? 1 : 0));
  }
  // From the middle of the top out to the ridge, round it and down the wall.
  const stations = [
    ...Array.from({ length: 13 }, (_, k) => [1, .82 * k / 12]), [1, .87], [1, .91], [.994, .945], [.978, .972], [.95, .99],
    ...Array.from({ length: 12 }, (_, k) => [.9 * (1 - k / 11), 1]),
  ];
  const crown = sheet(144, stations.length - 1, (s, k, target) => clear(wall(tau * s, ...stations[k], 0, target), 2.4), { tiles: 12, pitch: 48 });
  const [snap, binding] = brim(frame, {
    width: turn => 61 + 3 * cos(turn) + cos(2 * turn),
    lift: (turn, s) => (4.75 - 19.5 * cos(turn) + 1.75 * cos(2 * turn)) * s ** 1.5 + 2.5 * smoothstep(s, .8, 1),
    thickness: 2.6, bound: true, tiles: 16, pitch: 48, clear, rest,
  });
  finish('felt', color, [crown, snap], 0, .92, fabric(options.fabric ?? 'felt'));
  // The band: its face and the two folded edges, creased where they meet.
  const low = .012, high = .33, proud = .9;
  // The band lies on the crown wherever the head has pushed that out.
  const banded = (turn, rise, out, target) => clear(wall(turn, rise, 1, 0, target), 2.4).addScaledVector(side, out / side.length());
  const band = ribbon(low, high, proud, banded);
  const place = (x, y, z, target = v()) => banded(PI / 2 + x / 82, (low + high) / 2 + y / 108, proud + z, target);
  finish('band', options.trim ?? '#0b0a09', [...band, ...bow(place, 30, 31), binding], 0, .7, { kind: 'fabric', ...cloth('grosgrain', .00035) });
  finish('sweatband', '#4a3424', [sweatband(over, edge, .34)], 0, .55, { kind: 'leather', ...cloth('felt', .0002) });
}, { options: ['trim'] });

// Braided straw sewn round and round, with a wide soft brim and a ribbon.
// Each ring of the hat takes a whole number of braids.
const sunHat = hat('sun_hat', a => .04 + .19 * cos(a) - .03 * cos(2 * a), ({ over, clear, rest, edge, color = '#b98f48', options, finish }) => {
  const frame = block(over, edge, 2.6), { base, up, middle } = frame, out = v();
  const wide = turn => 104 + 6 * cos(turn);
  const droop = (turn, s) => -(15 + 4 * cos(2 * turn + .7)) * s ** 1.5 + 5 * s * s * sin(3 * turn + 1) + 3 * s * s * sin(5 * turn);
  // The profile from the middle of the crown to the edge of the brim, then
  // back underneath: q runs 0 to 1 down the crown and 1 to 2 along the brim.
  function profile(turn, q, under, target, raise = lifted(turn)) {
    if (q <= 1) {
      const polar = q * edge(turn);
      // A blocked crown: flat on top with a round shoulder.
      return over(turn, polar, 2.6 + 9 * smoothstep(q, .25, .6) * (1 - smoothstep(q, .6, 1)) + 5 * (1 - smoothstep(q, 0, .5)), target);
    }
    const s = q - 1;
    base(turn, target);
    out.copy(target).sub(middle).addScaledVector(up, -out.dot(up)).normalize();
    target.addScaledVector(out, wide(turn) * s - 1.5).addScaledVector(up, droop(turn, s) + raise * s ** .8 - 2.8 * under);
    return clear(target, under ? .3 : 2.8);
  }
  const lifted = rest((turn, along, raise, target) => profile(turn, 1 + along, 1, target, raise), turn => 14 - droop(turn, 1));
  const braid = 6.5, rings = [[0, .12, 0], [.12, .3, 0], [.3, .55, 0], [.55, .78, 0], [.78, 1, 0],
    [1, 1.2, 0], [1.2, 1.4, 0], [1.4, 1.6, 0], [1.6, 1.8, 0], [1.8, 2, 0], [2, 2.012, .5], [2.012, 2, 1],
    [2, 1.75, 1], [1.75, 1.5, 1], [1.5, 1.25, 1], [1.25, 1, 1]];
  const p = v(), q = v();
  const straw = rings.map(([from, to, under]) => {
    const edging = abs(to - from) < .1 && from >= 2;
    const length = profile(.4, from, under, p).distanceTo(profile(.4, to, under, q));
    const round = Math.hypot(p.x + q.x, p.z + q.z) * PI;
    const rows = edging ? 1 : Math.max(1, Math.round(length / braid)), steps = edging ? 2 : Math.max(2, Math.ceil(length / 12));
    return sheet(144, steps, (s, k, target) => {
      const at = lerp(from, to, k / steps), end = edging ? k / steps : under;
      return profile(tau * s, at, to === 2.012 ? .5 * end : from === 2.012 ? .5 + .5 * end : under, target);
    }, { tiles: Math.max(4, Math.round(round / 26)), rule: k => rows * k / steps / 4 });
  });
  finish('straw', color, straw, 0, .82, fabric(options.fabric ?? 'straw'));
  const low = .012, high = .3, proud = .9;
  const ribbonAt = (turn, rise, out, target) => over(turn, edge(turn) * (1 - rise), 2.6 + 9 * smoothstep(1 - rise, .25, .6) * (1 - smoothstep(1 - rise, .6, 1)) + out, target);
  const band = ribbon(low, high, proud, ribbonAt);
  const place = (x, y, z, target = v()) => ribbonAt(2.2 + x / 84, (low + high) / 2 + y / 92, proud + z, target);
  // Two tails fall from the knot onto the brim, their ends cut to a point.
  const tails = [-1, 1].map(side => sheet(4, 12, (s, k, target) => {
    const t = k / 12, q = lerp(.86, 1.47 - .08 * side, t) - (k === 12 ? .05 * (1 - abs(2 * s - 1)) : 0);
    const turn = 2.2 + side * (.03 + .1 * t) + (s - .5) * 21 / (84 + wide(2.2) * Math.max(0, q - 1));
    if (q < 1) return ribbonAt(turn, 1 - q, proud + 1.2 - .6 * abs(2 * s - 1), target);
    return profile(turn, q, 0, target).addScaledVector(up, 1.6 + 1.5 * sin(PI * t) - .4 * abs(2 * s - 1) + 3 * (1 - smoothstep(q, 1, 1.08)));
  }, { tiles: 3, pitch: 8, loop: false }));
  finish('ribbon', options.trim ?? '#0f1a2c', [...band, ...bow(place, 30, 27), ...tails], 0, .7, { kind: 'fabric', ...cloth('grosgrain', .00035) });
  finish('sweatband', '#cdbf9f', [sweatband(over, edge, .3)], 0, .9, { kind: 'fabric', ...cloth('grosgrain', .0003) });
}, { blend: .12, tuck: .08, options: ['trim'] });

// Washed cotton twill: a soft crown with a flat seamed top, brass eyelets
// and a downturned brim stitched in rows.
const bucketHat = hat('bucket_hat', a => .04 + .2 * cos(a) - .04 * cos(2 * a) + .01 * sin(a - .3), ({ over, clear, rest, edge, color = '#5f5d33', options, finish }) => {
  const frame = block(over, edge, 1.8, clear, .19), { base, up, middle } = frame, side = v();
  // Unlined cotton sags and creases a little, differently all the way round.
  const soft = (turn, t) => sin(PI * Math.min(1, t)) * (1.4 * sin(3 * turn + 5 * t + .8) + .9 * sin(7 * turn - 3 * t));
  // `rise` up the side panel and `radius` in from it across the top.
  function wall(turn, rise, radius, proud, target) {
    base(turn, target);
    side.copy(target).sub(middle).addScaledVector(up, -side.dot(up));
    const span = side.length(), sag = 5 * (1 - radius * radius) + soft(turn, rise + 1 - radius);
    return target.lerp(middle, 1 - radius).addScaledVector(side, -.19 * rise * radius + (proud + (radius === 1 ? soft(turn, rise) : 0)) / span)
      .addScaledVector(up, (84 + 3 * radius * sin(turn + 1)) * rise + (rise === 1 ? sag : 0) + (radius < 1 ? proud : 0));
  }
  const corner = [[1, .93], [.995, .965], [.975, .99]];
  const top = sheet(144, 13, (s, k, target) => clear(wall(tau * s, ...(k <= 10 ? [1, .88 * k / 10] : corner[k - 11]), 0, target), 1.8), { tiles: 44, pitch: 13 });
  const sides = sheet(144, 12, (s, k, target) => clear(wall(tau * s, .975 * (1 - k / 12), 1, 0, target), 1.8), { tiles: 44, pitch: 13 });
  // The top is felled to the side panel and stitched down.
  const lap = [[1, .9], [1, .93], [.995, .965], [.975, .99], [.94, 1], [.9, 1]];
  const seam = sheet(144, 5, (s, k, target) => clear(wall(tau * s, ...lap[k], k % 5 ? .7 : .1, target), 1.9), { tiles: 40, rule: k => .15 + .7 * k / 5 });
  const [fall] = brim(frame, {
    width: turn => 50 + 3 * cos(turn),
    lift: (turn, s) => -(32 + 4 * cos(turn - .4) + 3 * sin(3 * turn + 1)) * s ** 1.12 + 2.5 * s * sin(5 * turn + 2),
    thickness: 2.4, rows: 8, tiles: 40, rule: k => k <= 8 ? k * 7 / 8 : k >= 11 ? (19 - k) * 7 / 8 + .5 : 7, clear, rest,
  });
  finish('cotton', color, [top, sides], 0, .93, fabric(options.fabric ?? 'twill'));
  finish('stitching', options.trim ?? color, [seam, fall], 0, .93, { kind: 'fabric', ...cloth('stitched', .0009) });
  const eyelets = [], p = v(), facing = v();
  for (const half of [-1, 1]) for (const turn of [1.42, 1.74]) {
    wall(half * turn, .62, 1, .2, p);
    wall(half * turn, .62, 1, 10, facing).sub(p).normalize();
    eyelets.push(new TorusGeometry(2.6, .85, 8, 20).lookAt(facing).translate(p.x, p.y, p.z));
  }
  finish('eyelets', '#b08d57', eyelets, .9, .3);
  finish('sweatband', color, [sweatband(over, edge, .26)], 0, .93, { kind: 'fabric', ...cloth('grosgrain', .0003) });
}, { blend: .12, tuck: .22, options: ['trim'] });

// Herringbone tweed cut close to the head and pulled forward over a short,
// stiff peak, with a seam over the top from front to back.
const flatCap = hat('flat_cap', a => .02 + .21 * cos(a) - .05 * cos(2 * a), ({ over, clear, edge, color = '#4f4a42', options, finish }) => {
  const span = 1, reach = 50, base = v(), forward = v(), rim = v(), front = v();
  // The peak, as on the baseball cap but shorter and flatter.
  function peak(turn, along, under, target) {
    const side = clamp(turn / span, -1, 1);
    over(turn, edge(turn), .4, base);
    forward.set(.4 * sin(turn), 0, .6 + .4 * cos(turn)).normalize();
    const length = reach * (1 - abs(side) ** 3) ** .6 * along;
    target.copy(base).addScaledVector(forward, length);
    target.y -= .3 * length + 7 * side * side * along + 3 * under * Math.min(1, 8 * (1 - abs(side)) + .12);
    return clear(target, under ? .2 : 1);
  }
  const ring = [...Array.from({ length: 7 }, (_, k) => [k / 6, 0]), [1.02, .3], [1.02, .7], ...Array.from({ length: 7 }, (_, k) => [1 - k / 6, 1])];
  const board = sheet(48, ring.length - 1, (s, k, target) => peak(span * (2 * s - 1), ...ring[k], target), { tiles: 10, pitch: 16, loop: false });
  // The body lies on the head behind and runs out to the front of the peak.
  const wrap = turn => euclideanModulo(turn + PI, tau) - PI;
  function body(turn, t, proud, target) {
    const a = wrap(turn), full = 2 + 5 * sin(PI * smoothstep(t, .2, 1)) * smoothstep(-cos(a), -.6, .5) + .9 * sin(PI * t) * sin(3 * a + 4 * t + .5);
    over(a, t * edge(a), full + proud, target);
    if (abs(a) >= span) return target;
    over(a, edge(a), 2, rim);
    peak(a, .86, 0, front).y += 2.6;
    return target.add(front.sub(rim).multiplyScalar(smoothstep(t, .12, 1) ** 1.25));
  }
  const rows = [...Array.from({ length: 25 }, (_, k) => [k / 24, 0]), [1.012, -1.2], [1.006, -2.2], [.96, -2.2]];
  const crown = sheet(144, rows.length - 1, (s, k, target) => body(tau * s, ...rows[k], target), { tiles: 20, pitch: 30 });
  const lining = sheet(96, 3, (s, k, target) => over(tau * s, edge(tau * s) * (1.004 - .09 * k), k ? 0 : .3, target), { tiles: 20, pitch: 30 });
  finish('tweed', color, [crown, board, lining], 0, .95, fabric(options.fabric ?? 'tweed'));
  const seam = sheet(4, 48, (s, k, target) => {
    // From the front of the body over the top and down the back.
    const t = k / 24 - 1, across = (s - .5) * Math.min(.34, .1 / Math.max(.05, sin(abs(t) * edge(PI))));
    return body(t < 0 ? -across : PI + across, abs(t) * .995, .3 + .5 * (1 - abs(2 * s - 1)), target);
  }, { pitch: 20, loop: false });
  finish('seam', color, [seam], 0, .95, { kind: 'fabric', ...cloth('seam', .0009) });
});

// A cotton square folded over the head and tied at the nape. It has no shape of
// its own, so it follows the head closely, and its pleats run into the knot.
const headscarf = hat('headscarf', a => -.035 + .305 * cos(a) - .06 * cos(2 * a), ({ over, free, edge, color = '#4b6f78', options, finish }) => {
  const back = edge(PI) - .06, knot = v(0, cos(back), -sin(back)), up = v(0, sin(back), cos(back)), d = v();
  // How far a pleat stands up, in millimetres, `near` the knot more than at the brow.
  const pleats = (turn, polar) => {
    d.set(sin(polar) * sin(turn), cos(polar), sin(polar) * cos(turn));
    const round = Math.atan2(d.x, d.dot(up)), off = acos(clamp(d.dot(knot), -1, 1)), near = 1 - smoothstep(off, .2, 1.7);
    const ridge = .6 * wave((9 * round + .9 * sin(2 * round) + .7) / tau) ** 1.6 + .4 * wave((16 * round + 1.4 * sin(3 * round + 1)) / tau) ** 1.6;
    return lerp(.9, 4.4, near) * ridge * smoothstep(off, .03, .2);
  };
  // Down over the head, over the edge that is folded in double, and back up inside.
  const crown = 34, stations = [
    ...Array.from({ length: crown + 1 }, (_, k) => [k / crown, 1.3]), [1.012, 1], [1.01, .4], [.96, 0], [.84, 0],
  ];
  const wrap = sheet(144, stations.length - 1, (s, k, target) => {
    const [t, distance] = stations[k], turn = tau * s, polar = t * edge(turn);
    const hem = .7 * smoothstep(t, .865, .885), outside = k <= crown ? 1 : .35 * smoothstep(distance, 0, 1.3);
    return over(turn, polar, distance + outside * (hem + pleats(turn, polar) * (1 - .3 * smoothstep(t, .86, 1))), target);
  }, { tiles: 48, pitch: 12 });
  // The knot, a pull of cloth round two ends that hang down behind the neck.
  const middle = over(PI, back + .02, 9.5), c = v();
  const tied = sheet(28, 14, (s, k, target) => {
    const down = PI * k / 14, angle = tau * s, crease = 1 + .09 * sin(5 * down + 2.2 * sin(angle)) * sin(down);
    return target.set(15 * crease * sin(down) * sin(angle), 10.5 * cos(down), 8.5 * crease * sin(down) * cos(angle)).add(middle);
  }, { tiles: 5, pitch: 12 });
  const ends = [-1, 1].map(side => {
    const t = k => Math.min(k, 13) / 13, wide = k => lerp(5, 14.5, t(k) ** .7), long = side > 0 ? 62 : 52;
    const place = (k, x, target) => target.set(side * (5 + 13 * t(k) ** .8) + wide(k) * x, -5 - long * t(k) + side * 9 * t(k) * x,
      // Never quite flat.
      -3 - 7 * sin(PI * t(k)) ** 2 - 3 * t(k) + 2.4 * t(k) * sin(2.6 * x + 4 * t(k) + side)).add(middle);
    // Long hair comes out under the edge, and the ends lie on it.
    let far = 0;
    const back = Array.from({ length: 15 }, (_, k) => {
      while (far < 60 && ![-1, 0, 1].every(x => free(place(k, x, c).add(d.set(0, 0, 3 - far))))) far += 1.5;
      return far;
    }), eased = back.map((_, k) => [-2, -1, 0, 1, 2].reduce((sum, i) => sum + back[clamp(k + i + 1, 0, 14)] / 5, 0));
    return sheet(20, 14, (s, k, target) => {
      const angle = tau * s, thick = k === 14 ? .05 : lerp(3.4, .9, smoothstep(t(k), 0, .4));
      place(k, sin(angle), target).z += thick * cos(angle) - eased[k];
      return target;
    }, { tiles: 4, pitch: 12 });
  });
  finish('cotton', color, [wrap, tied, ...ends], 0, .88, fabric(options.fabric ?? 'twill'));
});

export const parts = { beanie, baseball_cap: baseballCap, fedora, sun_hat: sunHat, bucket_hat: bucketHat, flat_cap: flatCap, headscarf };
// A front three-quarter view and a second one of the back or side.
const three = { at: 'eyes', offset: [0, .06, -.02], az: 32, el: 4, height: .4 };
const entry = (id, label, family, hair, second, first) => {
  const shots = [{ ...three, hair, ...first }, { ...three, hair, ...second }];
  return { id, label, group: 'headwear', family, shot: shots[0], shots };
};
export const catalog = [
  entry('beanie', 'Ribbed beanie', 'female', { id: 'long', color: '#5a3424' }, { az: 150 }),
  entry('baseball_cap', 'Baseball cap', 'male', { id: 'short', color: '#2c1d18' }, { az: 165, el: 8 }),
  entry('fedora', 'Felt fedora', 'male', { id: 'short', color: '#33241c' }, { az: 100, el: -4 }),
  entry('sun_hat', 'Straw sun hat', 'female', { id: 'long', color: '#8a5a34' }, { az: 150, el: 12, height: .5 }, { height: .5 }),
  entry('bucket_hat', 'Bucket hat', 'female', { id: 'ponytail', color: '#2a1c18' }, { az: 112, el: 2 }),
  entry('flat_cap', 'Tweed flat cap', 'male', { id: 'short', color: '#6b5a4a' }, { az: 95, el: 0 }),
  entry('headscarf', 'Cotton headscarf tied at the nape', 'female', { id: 'long', color: '#2a1c18' }, { az: 140, el: 2 }),
];
