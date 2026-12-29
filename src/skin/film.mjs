// The same skin for a path tracer. WebGL draws folds, freckles and down in a
// shader, so here they become a height map, a colour map and real hairs, for
// the face as it is posed at that moment. Each is made when an exporter reads it.
import { DataTexture, FloatType, LinearFilter, RedFormat, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector3 } from 'three';
import { chartAt, random, WINDOW } from './chart.mjs';
import { creaseHeights, DEEPER, foldShade, FULL, METRES, NARROW, SOFT } from './creases.mjs';
import { HORN } from './layers.mjs';
import { MARKS, markFields } from './patterns.mjs';
import { raster } from './raster.mjs';
import { BLOOD, cloudy, MELANIN, veinTint } from './tone.mjs';
import { readTexture } from '../shared/read.mjs';
import { skinFields } from './fields.mjs';

const { abs, exp, floor, max, min, round } = Math;
const step = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function image(data, width, format, type) {
  const texture = new DataTexture(data, width, width, format, type);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** How far the creases of both layers stand open at each vertex. The shader has the same sum. */
export function openings(strain, creases, give) {
  const count = strain.length / 3, out = new Float32Array(2 * count);
  for (let i = 0; i < count; i++) for (let k = 0; k < 2; k++) {
    const press = strain[3 * i + k], rest = creases.get(i, k), fold = step(give.x, give.y, press);
    out[2 * i + k] = min(1.25 + .5 * give.w + DEEPER * give.w * fold, min(1.25 + .5 * give.w, (1 + give.w) * rest * exp(-9 * max(0, -press))) + (1 - (.6 - .35 * give.w) * rest) * give.z * fold);
  }
  return out;
}

// The folds that run down the face with everything narrower than `soft` millimetres rounded off.
function relaxed(soft, firm, size = 512) {
  const height = creaseHeights(size, firm)[1], sigma = .5 * soft / (1000 * METRES * WINDOW.size / size), reach = Math.ceil(2.5 * sigma), weights = [];
  for (let i = -reach; i <= reach; i++) weights.push(exp(-.5 * (i / sigma) ** 2));
  const sum = weights.reduce((a, b) => a + b);
  const pass = (from, stride, other) => {
    const out = new Float32Array(size * size);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      let h = 0;
      for (let k = -reach; k <= reach; k++) h += weights[k + reach] * from[j * other + max(0, min(size - 1, i + k)) * stride];
      out[j * other + i * stride] = h / sum;
    }
    return out;
  };
  return between(pass(pass(height, 1, size), size, 1), size);
}

// Reads a square grid at a place from 0 to 1 each way.
const between = (grid, size) => (x, y) => {
  const u = max(0, min(size - 1.001, x * size - .5)), v = max(0, min(size - 1.001, y * size - .5)), i = floor(u), j = floor(v), a = u - i, b = v - j, o = j * size + i;
  return (1 - b) * ((1 - a) * grid[o] + a * grid[o + 1]) + b * ((1 - a) * grid[o + size] + a * grid[o + size + 1]);
};

// The shade of the smile fold over the face, from 0 to 1. The shader darkens the
// skin there. Light that spreads in the skin of a film would fill so fine a
// crease, so there the cheek stands up to `CHEEK` millimetres higher as the line
// opens beyond what lasts, and the skin along a line that lasts is up to `SHADE`
// darker. Dark skin scatters less and keeps more of its own shade.
const CHEEK = 1.5, SHADE = .55;
const besideSmile = (size = 256) => between(Float32Array.from({ length: size * size }, (_, o) =>
  foldShade(...chartAt(WINDOW.u + (o % size + .5) / size * WINDOW.size, WINDOW.v + (floor(o / size) + .5) / size * WINDOW.size))[0]), size);

// How far the creases stand open, evened out from vertex to vertex. A fold runs over
// many small triangles, and steps between them would dent its edge like a chain.
function evened({ geometry: { index, attributes: { position } } }, open, rounds = 5) {
  const at = new Map(), own = Uint32Array.from({ length: position.count }, (_, i) => {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map(x => round(2e4 * x)).join();
    return at.get(key) ?? at.set(key, i).get(key);
  });
  let from = Float32Array.from(open);
  for (let n = 0; n < rounds; n++) {
    const sum = new Float32Array(from.length), count = new Float32Array(position.count);
    for (let f = 0; f < index.count; f += 3) for (let k = 0; k < 3; k++) {
      const a = own[index.getX(f + k)], b = own[index.getX(f + (k + 1) % 3)];
      for (const [i, j] of [[a, b], [b, a]]) {
        for (let c = 0; c < 2; c++) sum[2 * i + c] += from[2 * j + c];
        count[i]++;
      }
    }
    from = from.map((_, i) => {
      const v = own[i >> 1];
      return count[v] ? .4 * from[2 * v + (i & 1)] + .6 * sum[2 * v + (i & 1)] / count[v] : from[i];
    });
  }
  return from;
}

/** Height of the open creases in metres, on `firm` skin or on skin with lines of age. */
export function foldRelief(mesh, opening, give, melanin, firm, width = 4096) {
  const open = evened(mesh, opening);
  const { attributes: { uv }, index } = mesh.geometry, { creases } = skinFields(mesh), layers = creaseHeights(width, firm), soft = relaxed(SOFT, firm), full = relaxed(3 * SOFT, firm), shade = firm ? () => 0 : besideSmile(), data = new Float32Array(width * width);
  raster(uv, index.array, { ...WINDOW }, width, (at, t, w) => {
    const [a, b] = layers, x = (at % width + .5) / width, y = (floor(at / width) + .5) / width, calm = soft(x, y);
    if (!a[at] && !b[at] && abs(calm) < 1e-4 && shade(x, y) < 1e-3) return;
    let first = 0, second = 0, lasts = 0;
    for (let k = 0; k < 3; k++) {
      first += w[k] * open[2 * t[k]];
      second += w[k] * open[2 * t[k] + 1];
      lasts += w[k] * (1 + give.w) * (creases?.get(t[k], 1) ?? 0);
    }
    // As in the shader, a fold draws in as it is pressed.
    const wide = (1 - step(...NARROW, second)) * step(0, .15, second - first) * step(.054, .078, abs(y - .5));
    // Rounding takes depth from a narrow valley, and none from the round edge of the cheek above it.
    data[at] = .001 * (a[at] * first + (b[at] * (1 - wide) + (calm + FULL * (calm - full(x, y))) * wide) * second - CHEEK * shade(x, y) * max(0, second - .7 * lasts));
  });
  const map = image(data, width, RedFormat, FloatType);
  map.name = 'Skin_folds';
  // From the coordinates of the whole skin to the window of the face.
  map.repeat.setScalar(1 / WINDOW.size);
  map.offset.set(-WINDOW.u / WINDOW.size, -WINDOW.v / WINDOW.size);
  // Light that spreads in the skin fills a fold, so the surface needs more
  // depth than the shader. In dark skin it spreads less.
  return { map, scale: 1.05 + .3 / (1 + melanin), mid: 0 };
}

/** Height of veins and marks in metres, one map for each part of the skin that has some. */
export function layerRelief({ windows, scan }, width = 1024) {
  return windows.map((window, i) => {
    const data = new Float32Array(width * width);
    scan(window, width, (at, out) => { data[at] = out[3]; });
    const map = image(data, width, RedFormat, FloatType);
    map.name = 'Skin_relief_' + i;
    map.repeat.setScalar(1 / window.size);
    map.offset.set(-window.u / window.size, -window.v / window.size);
    return { map, scale: 1, mid: 0 };
  });
}

const SIDE = 512;
let fields;
// The four fields of the marks tile at a point, times `share`, added to `out`.
function addMarks(out, x, y, share) {
  fields ??= markFields(SIDE);
  const px = x * SIDE - .5, py = y * SIDE - .5, i = floor(px), j = floor(py), a = px - i, b = py - j, last = SIDE - 1;
  const low = (j & last) * SIDE, high = (j + 1 & last) * SIDE, left = i & last, right = i + 1 & last;
  for (let k = 0; k < 4; k++) {
    const f = fields[k];
    out[k] += share * ((f[low + left] * (1 - a) + f[low + right] * a) * (1 - b) + (f[high + left] * (1 - a) + f[high + right] * a) * b);
  }
}

// How much brighter than the skin the paint gets, per channel. A map holds no
// more than 1, so for pale marks on dark skin the rest goes into its factor.
function brightest({ windows, scan }, tone, tint) {
  const most = [1, 1, 1];
  for (const window of windows) scan(window, 128, (_, [melanin, red, vein]) => {
    for (let c = 0; c < 3; c++) most[c] = max(most[c], exp(-melanin * tone.filter[c] - red * BLOOD[c] - vein * tint[c]));
  });
  return most;
}

/**
 * The colour map of the skin with freckles, moles, uneven pigment, veins,
 * marks and the blood of the moment. With `whole` it also holds the colour of the person and the
 * tone of each region, for programs that can't read vertex colours. Without, the
 * colour of the skin is `map.userData.factor` times the map. `flush(vertex)` adds blood of its own.
 */
export function paintedSkin(mesh, uniforms, layers, tone, { width = 4096, whole = false, ink = null, flush = null } = {}) {
  // Cloth can settle away from the cut and texture filters reach past it.
  // Paint through the hem on the full mesh, including its refined edges.
  const { attributes, index, userData } = mesh.geometry, { uv } = attributes;
  const source = readTexture(mesh.material.map), size = source.channels.length, data = new Uint8Array(4 * width * width);
  const { skinBlood: { value: blood }, skinLook: { value: look }, skinSeed: { value: seed }, skinShow: { value: show }, skinRise: { value: rise } } = uniforms;
  const linear = Float32Array.from({ length: 256 }, (_, i) => (i /= 255) <= .04045 ? i / 12.92 : ((i + .055) / 1.055) ** 2.4);
  const code = Uint8Array.from({ length: 4097 }, (_, i) => round(255 * ((i /= 4096) ** 2 <= .0031308 ? 12.92 * i * i : 1.055 * i ** (1 / 1.2) - .055)));
  const encode = v => code[round(4096 * Math.sqrt(min(1, v)))], colour = mesh.material.color.toArray();
  const cloud = cloudy(tone.melanin), tint = veinTint(tone.melanin), bright = layers && !whole ? brightest(layers, tone, tint) : [1, 1, 1], own = whole ? colour : bright.map(v => 1 / v);
  const from = at => size * (floor(floor(at / width) * source.height / width) * source.width + floor(at % width * source.width / width));
  // Smaller copies of the map blend in what lies between the pieces, so that has the plain colour of the person.
  const plain = own.map(v => Uint8Array.from(linear, c => encode(c * v)));
  for (let at = 0; at < width * width; at++) for (let c = 0, k = from(at); c < 4; c++) data[4 * at + c] = c === 3 ? size > 3 ? source.data[k + 3] : 255 : plain[c][source.data[k + c]];
  // Per vertex: where it lies in the marks tile, its normal, flush, warmth, freckles, moles, lasting folds and tone.
  const { normal: n, color } = attributes, { place, blush, heat, freckle, mole, creases } = skinFields(mesh), V = whole ? 15 : 12, vertex = new Float32Array(V * uv.count);
  for (let i = 0; i < uv.count; i++) {
    vertex.set([place.get(i, 0) / MARKS + seed.x, place.get(i, 1) / MARKS + seed.y, place.get(i, 2) / MARKS + seed.z,
      n.getX(i), n.getY(i), n.getZ(i), blush.get(i), heat.get(i), freckle.get(i), mole.get(i), flush?.(i) ?? 0, creases?.get(i, 1) ?? 0], V * i);
    if (whole) vertex.set([color.getX(i), color.getY(i), color.getZ(i)], V * i + 12);
  }
  // Cover and light of the ink, as square roots because most of it is dark.
  const inked = ink && new Uint8Array(4 * width * width), over = ink?.over;
  ink?.scan({ u: 0, v: 0, size: 1 }, width, (at, out) => {
    for (let c = 0; c < 4; c++) inked[4 * at + c] = round(255 * Math.sqrt(max(0, min(1, out[c]))));
  });
  const more = rise.toArray(), shade = besideSmile(), much = SHADE * (1 - .6 * step(.3, 1.7, tone.melanin));
  const q = new Float64Array(V), tile = new Float64Array(4);
  const project = (axis, share) => {
    const turn = .37 * Math.sign(q[3 + axis]);
    addMarks(tile, q[(axis + 1) % 3] + turn, q[(axis + 2) % 3] + turn, share);
  };
  raster(uv, (userData.fullIndex ?? index).array, { u: 0, v: 0, size: 1 }, width, (at, t, w) => {
    for (let k = 0; k < V; k++) q[k] = w[0] * vertex[V * t[0] + k] + w[1] * vertex[V * t[1] + k] + w[2] * vertex[V * t[2] + k];
    // The two sides that face the surface most, as in the shader.
    const x = abs(q[3]), y = abs(q[4]), z = abs(q[5]), length = Math.sqrt(x * x + y * y + z * z) || 1;
    const first = x > y && x > z ? 0 : y > z ? 1 : 2, last = x < y && x < z ? 0 : y < z ? 1 : 2, mid = 3 - first - last;
    const a = max(0, (abs(q[3 + first]) / length - .5773) / .4227) ** .7, b = max(0, (abs(q[3 + mid]) / length - .5773) / .4227) ** .7;
    const share = a + b > 0 ? a / (a + b) : 1;
    tile.fill(0);
    project(first, share);
    if (share < 1) project(mid, 1 - share);
    const freckle = 1 - show.x * q[8], mole = 1 - show.y * q[9];
    const melanin = (show.x ? step(freckle, freckle + .42, tile[0]) * look.x : 0) + (show.y ? step(mole, mole + .4, tile[1]) * look.y : 0), uneven = (tile[2] - .5) * look.z;
    const risen = blood.x * q[6] + blood.y * q[7] + q[10], red = (tile[3] - .5) * look.w - blood.z * (.55 + .45 * q[7]);
    const s = ((at % width + .5) / width - WINDOW.u) / WINDOW.size;
    const r = ((floor(at / width) + .5) / width - WINDOW.v) / WINDOW.size;
    const lit = q[11] > 0 && min(s, r) > 0 && max(s, r) < 1 ? 1 - much * q[11] * shade(s, r) : 1;
    const cover = inked ? (inked[4 * at + 3] / 255) ** 2 : 0;
    for (let c = 0, k = from(at); c < 3; c++) {
      let light = linear[source.data[k + c]] * (whole ? q[12 + c] : 1);
      if (cover) light = light * (1 - cover) + over[c] * (inked[4 * at + c] / 255) ** 2 / max(colour[c], .002);
      data[4 * at + c] = encode(light * exp(-melanin * MELANIN[c] - uneven * cloud[c] - red * BLOOD[c] - risen * more[c]) * own[c] * lit);
    }
  });
  // The scan passes some texels twice, first beside a triangle and then inside the next.
  const under = layers && data.slice();
  layers?.scan({ u: 0, v: 0, size: 1 }, width, (at, [melanin, red, vein, , , , , horn]) => {
    for (let c = 0; c < 3; c++) data[4 * at + c] = encode(linear[under[4 * at + c]] * exp(-melanin * tone.filter[c] - red * BLOOD[c] - vein * tint[c] - horn * HORN[c]));
  });
  const map = image(data, width, RGBAFormat, UnsignedByteType);
  map.name = 'Skin_painted';
  map.colorSpace = SRGBColorSpace;
  map.userData.factor = colour.map((v, c) => whole ? 1 : v * bright[c]);
  return map;
}

/**
 * Down: short fair hairs that lie along the skin. They stand on the unposed
 * mesh and follow it. `arms` tells the vertices of the forearms from the head,
 * and `downy` says that body hair brings the down of the forearms.
 */
export function vellus(mesh, { amount, melanin, seed, bald }, arms, downy = false) {
  const { attributes: { position, normal }, index } = mesh.geometry, { fuzz } = skinFields(mesh), next = random(seed ^ 0x5eed), points = [], counts = [], radius = [];
  const [a, b, c, n, at, way, q] = Array.from({ length: 7 }, () => new Vector3());
  for (let f = 0; f < index.count; f += 3) {
    const t = [0, 1, 2].map(k => index.getX(f + k));
    const thick = (fuzz.get(t[0]) + fuzz.get(t[1]) + fuzz.get(t[2])) / 3;
    if (thick < .02) continue;
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, t[k]));
    const square = 5e3 * q.crossVectors(b.clone().sub(a), c.clone().sub(a)).length(); // square centimetres
    const arm = arms ? arms(t[0]) : 0, wanted = downy && arm > .5 ? 0 : 2 * amount * thick * square * (arm > .5 ? 9 : 55);
    for (let k = floor(wanted) + (next() < wanted % 1 ? 1 : 0); k > 0; k--) {
      let u = next(), v = next();
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      at.copy(a).multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v);
      n.set(0, 0, 0);
      t.forEach((id, j) => n.addScaledVector(q.fromBufferAttribute(normal, id), [1 - u - v, u, v][j]));
      n.normalize();
      // Down on the face runs down and away from the midline.
      way.set(Math.sign(at.x) * (arm > .5 ? .2 : .55), -1, -.25).add(q.set(next() - .5, next() - .5, next() - .5).multiplyScalar(.9));
      way.addScaledVector(n, -way.dot(n)).normalize();
      if (bald?.(at, true)) continue;
      const length = (arm > .5 ? 3.2 + 4.5 * next() : .45 + 1.1 * next() ** 1.6) * .001, lift = .35 + .4 * next();
      for (let i = 0; i < 4; i++) {
        const s = i / 3;
        q.copy(at).addScaledVector(way, length * s).addScaledVector(n, length * lift * s * (1 - .55 * s));
        points.push(q.x, q.y, q.z);
        radius.push((arm > .5 ? 2 : 1.3) * (9e-6 - 7e-6 * s * s));
      }
      counts.push(4);
    }
  }
  return { space: 'bind', points: Float32Array.from(points), counts, radius: Float32Array.from(radius), melanin: min(.85, .08 + .38 * melanin), roughness: .35 };
}
