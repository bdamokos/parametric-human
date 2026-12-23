// The same skin for a path tracer. WebGL draws folds, freckles and down in a
// shader, so here they become a height map, a colour map and real hairs, for
// the face as it is posed at that moment. Each is made when an exporter reads it.
import { DataTexture, FloatType, LinearFilter, RedFormat, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector3 } from 'three';
import { random, WINDOW } from './chart.mjs';
import { creaseHeights } from './creases.mjs';
import { MARKS, markFields } from './patterns.mjs';
import { BLOOD, MELANIN } from './tone.mjs';
import { readTexture } from '../shared/read.mjs';

const { abs, ceil, exp, floor, max, min, round } = Math;
const step = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Call `visit(texel, corners, weights)` for every texel under the triangles.
function raster(uv, index, { u, v, size }, width, visit) {
  const seen = new Uint8Array(width * width), w = [0, 0, 0];
  for (let f = 0; f < index.length; f += 3) {
    const t = [index[f], index[f + 1], index[f + 2]];
    const X = t.map(i => (uv.getX(i) - u) / size * width - .5), Y = t.map(i => (uv.getY(i) - v) / size * width - .5);
    const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (Y[1] - Y[0]) * (X[2] - X[0]);
    if (abs(area) < 1e-9) continue;
    // Reach two texels past the edge, so filtering finds no seam.
    const slack = 2 * max(...X.map((x, k) => Math.hypot(x - X[(k + 1) % 3], Y[k] - Y[(k + 1) % 3]))) / abs(area);
    const left = max(0, floor(min(...X) - 2)), right = min(width - 1, ceil(max(...X) + 2));
    const bottom = max(0, floor(min(...Y) - 2)), top = min(width - 1, ceil(max(...Y) + 2));
    const ax = (Y[2] - Y[0]) / area, ay = (X[0] - X[2]) / area, bx = (Y[0] - Y[1]) / area, by = (X[1] - X[0]) / area;
    for (let j = bottom; j <= top; j++) {
      for (let i = left; i <= right; i++) {
        w[1] = (i - X[0]) * ax + (j - Y[0]) * ay;
        w[2] = (i - X[0]) * bx + (j - Y[0]) * by;
        w[0] = 1 - w[1] - w[2];
        const low = min(w[0], w[1], w[2]), at = j * width + i;
        // Texels inside a triangle win over those beside one.
        if (low < -slack || seen[at] === 2 || (low < 0 && seen[at])) continue;
        seen[at] = low < 0 ? 1 : 2;
        visit(at, t, w);
      }
    }
  }
}

function image(data, width, format, type) {
  const texture = new DataTexture(data, width, width, format, type);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** How far the creases of both layers stand open at each vertex. The shader has the same sum. */
export function openings(strain, fold, give) {
  const count = strain.length / 3, out = new Float32Array(2 * count);
  for (let i = 0; i < count; i++) for (let k = 0; k < 2; k++) {
    const press = strain[3 * i + k], rest = fold.array[4 * i + k];
    out[2 * i + k] = min(1.25, rest * exp(-9 * max(0, -press)) + (1 - .6 * rest) * give.z * step(give.x, give.y, press));
  }
  return out;
}

/** Height of the open creases in metres. */
export function foldRelief(mesh, open, melanin, width = 4096) {
  const { attributes: { uv }, index } = mesh.geometry, layers = creaseHeights(width), data = new Float32Array(width * width);
  raster(uv, index.array, { ...WINDOW }, width, (at, t, w) => {
    const [a, b] = layers;
    if (!a[at] && !b[at]) return;
    let first = 0, second = 0;
    for (let k = 0; k < 3; k++) {
      first += w[k] * open[2 * t[k]];
      second += w[k] * open[2 * t[k] + 1];
    }
    data[at] = .001 * (a[at] * first + b[at] * second);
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

/**
 * The colour map of the skin with freckles, moles, uneven pigment and the blood
 * of the moment. With `whole` it also holds the colour of the person and the
 * tone of each region, for programs that can't read vertex colours.
 */
export function paintedSkin(mesh, uniforms, { width = 4096, whole = false } = {}) {
  const { attributes, index } = mesh.geometry, { uv } = attributes;
  const source = readTexture(mesh.material.map), size = source.channels.length, data = new Uint8Array(4 * width * width);
  const { skinBlood: { value: blood }, skinLook: { value: look }, skinSeed: { value: seed }, skinShow: { value: show } } = uniforms;
  const linear = Float32Array.from({ length: 256 }, (_, i) => (i /= 255) <= .04045 ? i / 12.92 : ((i + .055) / 1.055) ** 2.4);
  const code = Uint8Array.from({ length: 4097 }, (_, i) => round(255 * ((i /= 4096) ** 2 <= .0031308 ? 12.92 * i * i : 1.055 * i ** (1 / 1.2) - .055)));
  const encode = v => code[round(4096 * Math.sqrt(min(1, v)))], own = whole ? mesh.material.color.toArray() : [1, 1, 1];
  const from = at => size * (floor(floor(at / width) * source.height / width) * source.width + floor(at % width * source.width / width));
  // Smaller copies of the map blend in what lies between the pieces, so that has the plain colour of the person.
  const plain = own.map(v => Uint8Array.from(linear, c => encode(c * v)));
  for (let at = 0; at < width * width; at++) for (let c = 0, k = from(at); c < 4; c++) data[4 * at + c] = c === 3 ? size > 3 ? source.data[k + 3] : 255 : plain[c][source.data[k + c]];
  // Per vertex: where it lies in the marks tile, its normal, flush, warmth, freckles, moles and tone.
  const { normal: n, skinPlace: place, skinFlow: flow, skinMark: mark, color } = attributes, V = whole ? 13 : 10, vertex = new Float32Array(V * uv.count);
  for (let i = 0; i < uv.count; i++) {
    vertex.set([place.getX(i) / MARKS + seed.x, place.getY(i) / MARKS + seed.y, place.getZ(i) / MARKS + seed.z,
      n.getX(i), n.getY(i), n.getZ(i), flow.getX(i), flow.getY(i), flow.getW(i), mark.getX(i)], V * i);
    if (whole) vertex.set([color.getX(i), color.getY(i), color.getZ(i)], V * i + 10);
  }
  const q = new Float64Array(V), tile = new Float64Array(4);
  const project = (axis, share) => {
    const turn = .37 * Math.sign(q[3 + axis]);
    addMarks(tile, q[(axis + 1) % 3] + turn, q[(axis + 2) % 3] + turn, share);
  };
  raster(uv, index.array, { u: 0, v: 0, size: 1 }, width, (at, t, w) => {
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
    const melanin = (show.x ? step(freckle, freckle + .42, tile[0]) * look.x : 0) + (show.y ? step(mole, mole + .14, tile[1]) * look.y : 0) + (tile[2] - .5) * look.z;
    const red = blood.x * q[6] + blood.y * q[7] - blood.z * (.55 + .45 * q[7]) + (tile[3] - .5) * look.w;
    for (let c = 0, k = from(at); c < 3; c++) data[4 * at + c] = encode(linear[source.data[k + c]] * exp(-melanin * MELANIN[c] - red * BLOOD[c]) * (whole ? own[c] * q[10 + c] : 1));
  });
  const map = image(data, width, RGBAFormat, UnsignedByteType);
  map.name = 'Skin_painted';
  map.colorSpace = SRGBColorSpace;
  return map;
}

/**
 * Down: short fair hairs that lie along the skin. They stand on the unposed
 * mesh and follow it. `arms` tells the vertices of the forearms from the head.
 */
export function vellus(mesh, { amount, melanin, seed }, arms) {
  const { attributes: { position, normal, skinZone }, index } = mesh.geometry, next = random(seed ^ 0x5eed), points = [], counts = [], radius = [];
  const [a, b, c, n, at, way, q] = Array.from({ length: 7 }, () => new Vector3());
  for (let f = 0; f < index.count; f += 3) {
    const t = [0, 1, 2].map(k => index.getX(f + k));
    const thick = (skinZone.getW(t[0]) + skinZone.getW(t[1]) + skinZone.getW(t[2])) / 3;
    if (thick < .02) continue;
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, t[k]));
    const square = 5e3 * q.crossVectors(b.clone().sub(a), c.clone().sub(a)).length(); // square centimetres
    const arm = arms ? arms(t[0]) : 0, wanted = 2 * amount * thick * square * (arm > .5 ? 9 : 55);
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
