// Pieces worn in the hair: bands, clips, pins and a tied bandana. Each one is
// laid on the measured head and presses the hair under it to a thin layer, so
// that locks lift again on both sides of it as they do under a real band.
import {
  BufferGeometry, Color, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter,
  MathUtils, Matrix4, Quaternion, Ray, RepeatWrapping, SphereGeometry, SRGBColorSpace, TorusGeometry, Vector3,
} from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { scalp } from '../hair/kit.mjs';
import { generator } from '../strands.mjs';
import { gold, part, silver, tau } from './kit.mjs';

const { sin, cos, abs, sign, min, max, sqrt, exp, PI } = Math, { lerp, smoothstep, clamp } = MathUtils;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);

// Distances at which rays from the centre of the head cross a surface, nearest
// first. Triangles are filed by direction, since one piece casts many rays.
function caster(soups, limit = 190) {
  const cells = new Map(), faces = [], size = 11, ray = new Ray(), hit = v();
  const key = (x, y, z) => (x * 64 + y) * 64 + z, cell = x => Math.floor((x + 1.2) * size);
  for (const { points, index } of soups) {
    const unit = points.map(p => p.clone().normalize());
    for (let k = 0; k < index.length; k += 3) {
      const ids = [index[k], index[k + 1], index[k + 2]];
      if (min(...ids.map(i => points[i].length())) > limit) continue;
      const at = faces.push(ids.map(i => points[i])) - 1, range = [];
      for (const axis of ['x', 'y', 'z']) {
        const values = ids.map(i => unit[i][axis]), low = min(...values), high = max(...values);
        const margin = .002 + (high - low) ** 2 / 4;
        range.push([cell(low - margin), cell(high + margin)]);
      }
      const [x, y, z] = range;
      for (let a = x[0]; a <= x[1]; a++) for (let b = y[0]; b <= y[1]; b++) for (let c = z[0]; c <= z[1]; c++) {
        const id = key(a, b, c);
        if (cells.has(id)) cells.get(id).push(at);
        else cells.set(id, [at]);
      }
    }
  }
  return d => {
    const hits = [];
    ray.direction.copy(d).normalize();
    for (const at of cells.get(key(cell(ray.direction.x), cell(ray.direction.y), cell(ray.direction.z))) ?? []) {
      if (ray.intersectTriangle(...faces[at], false, hit)) hits.push(hit.length());
    }
    return hits.sort((a, b) => a - b);
  };
}

// The measured head, in millimetres from the centre of the scalp. `skin(d)` is
// the radius of the skin and `hair(d)` the height of the hair over it.
function survey({ figure, frame, surfaces }) {
  const { centre, radii, offset } = scalp(figure), skins = [], hairs = [], locks = [];
  for (const { vertices, index } of surfaces) skins.push({ points: vertices.map(p => p.clone().sub(centre)), index });
  for (const mesh of new Set(figure.lod.flat())) {
    if (!mesh.material.name.startsWith('Hair_')) continue;
    // Crowns are authored in their socket, free lengths in the bind pose.
    const toHead = new Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z)
      .multiply(new Matrix4().makeScale(1000, 1000, 1000)).multiply(frame);
    if (!mesh.isSkinnedMesh) {
      mesh.updateWorldMatrix(true, false);
      toHead.multiply(mesh.matrixWorld);
    }
    const flat = fittedPositions(mesh);
    const points = Array.from({ length: flat.length / 3 }, (_, i) => v().fromArray(flat, 3 * i).applyMatrix4(toHead));
    locks.push({ mesh, points, back: toHead.invert() });
    hairs.push({ points, index: mesh.geometry.index.array });
  }
  const bare = caster(skins, 150), combed = caster(hairs);
  const envelope = d => offset(v().copy(d).divide(radii), 0).sub(centre).length();
  const skin = d => bare(d).at(-1) ?? envelope(d);
  const hair = d => {
    const base = skin(d);
    return max(0, (combed(d).findLast(r => r < base + 60) ?? base) - base);
  };
  // Protruding parts beside the skull are the ears. Keep their top and back.
  const ear = { top: -Infinity, back: Infinity };
  for (const { points } of skins) for (const p of points) {
    if (abs(p.x) < radii.x + 4 || p.y > 5 || p.y < -50 || abs(p.z) > 50) continue;
    ear.top = max(ear.top, p.y);
    ear.back = min(ear.back, p.z);
  }
  if (ear.top === -Infinity) Object.assign(ear, { top: -8, back: -22 });
  const normal = d => v().copy(d).normalize().divide(radii).divide(radii).normalize();
  const direction = (x, y, z) => v(x, y, z).multiply(radii).normalize();
  return { centre, radii, skin, hair, ear, normal, direction, locks };
}

// The contact in the direction closest to `d`, within about 37 degrees. Neighbours
// on a piece follow each other, so whole runs of them are ruled out at once.
function closest(contacts) {
  const runs = [];
  for (let k = 0; k < contacts.length; k += 24) {
    const run = contacts.slice(k, k + 24), centre = run.reduce((sum, { d }) => sum.add(d), v()).normalize();
    const wide = Math.acos(max(-1, min(...run.map(({ d }) => centre.dot(d)), 1)));
    runs.push({ run, centre, c: cos(wide), s: sin(wide) });
  }
  let last;
  return d => {
    let near, best = max(.8, last ? last.d.dot(d) - 1e-9 : 0);
    for (const { run, centre, c, s } of runs) {
      if (centre.dot(d) < best * c - sqrt(max(0, 1 - best * best)) * s - 1e-6) continue;
      for (const contact of run) {
        const dot = contact.d.dot(d);
        if (dot > best) [near, best] = [contact, dot];
      }
    }
    last = near ?? last;
    return [near, best];
  };
}

// Press the hair below a piece. Each contact holds the underside of the piece
// as a direction, a radius and the height it leaves over the skin. Parts of a clip reach
// `deep` below that, into the strands. With `under`, only the close layer
// gives way and loose locks fall over the piece.
function press({ skin, locks }, contacts, { reach = 9, spacing = 4, deep = 0 } = {}) {
  const d = v(), find = closest(contacts);
  for (const { mesh, points, back } of locks) {
    const { position } = mesh.geometry.attributes, solid = !mesh.material.map;
    let moved = false;
    // Hold all corners of any triangle that reaches under the piece, or its
    // far side would still cut through.
    const span = new Float32Array(points.length).fill(spacing), { array } = mesh.geometry.index;
    for (let k = 0; k < array.length; k++) {
      const a = array[k], b = array[k % 3 === 2 ? k - 2 : k + 1], length = min(points[a].distanceTo(points[b]), 22);
      span[a] = max(span[a], length);
      span[b] = max(span[b], length);
    }
    points.forEach((p, i) => {
      const length = p.length();
      if (length > 190) return;
      d.copy(p).divideScalar(length);
      const [near, best] = find(d);
      if (!near) return;
      const aside = Math.acos(min(best, 1)) * length;
      if (aside > span[i] + reach + 35) return;
      const base = skin(d), height = length - base;
      let share = 1 - smoothstep(aside, span[i], span[i] + reach + .55 * max(height, 0));
      if (near.under) share *= 1 - near.under * smoothstep(height, 8, 14);
      if (height <= 0 || share <= 0) return;
      // Over the rim of an ear the piece itself sets the limit. The solid
      // backing stays clear below the strands.
      const gap = min(near.room, near.radius - base + .35 * max(0, aside - spacing));
      const room = max(solid ? min(gap * .72, gap - deep - .8) : gap * .97, .6);
      const pressed = min(height, room * (1 - exp(-1.3 * height / room)));
      p.addScaledVector(d, (pressed - height) * share);
      d.copy(p).applyMatrix4(back).toArray(position.array, 3 * i);
      moved = true;
    });
    if (!moved) continue;
    position.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  }
}

// How high a piece rides over hair of a given depth, at most `most`.
const ride = (hair, most, bare = 1.3) => bare + most * (1 - exp(-1.2 * hair / most));

// Average a closed or open row with its neighbours.
function ease(values, passes, closed) {
  const n = values.length, at = i => closed ? (i + n) % n : clamp(i, 0, n - 1);
  for (let k = 0; k < passes; k++) values = values.map((x, i) => (values[at(i - 1)] + 2 * x + values[at(i + 1)]) / 4);
  return values;
}

// Lay a strip along a line of directions. Returns a surface: at(row, x, h) is
// the point `x` half widths across and `h` above the underside.
function strip(head, { rows, closed = false, line, half, ride: rise, under = () => 0, stiff = 10 }) {
  const { skin, hair, normal, centre } = head, lanes = 4;
  const count = closed ? rows : rows + 1;
  const dirs = Array.from({ length: count }, (_, i) => line(i / rows));
  // Steer by an even line, so that an ear doesn't twist the strip.
  const reach = ease(dirs.map(skin), 24, closed), mids = dirs.map((d, i) => d.clone().multiplyScalar(reach[i]));
  const sides = mids.map((p, i) => {
    const next = mids[closed ? (i + 1) % count : min(i + 1, count - 1)];
    const last = mids[closed ? (i + count - 1) % count : max(i - 1, 0)];
    return next.clone().sub(last).cross(normal(dirs[i])).normalize();
  });
  const toward = (i, x) => mids[i].clone().addScaledVector(sides[i], x * half(i / rows));
  const grid = mids.map((_, i) => Array.from({ length: 2 * lanes + 1 }, (_, j) => toward(i, j / lanes - 1).normalize()));
  const depth = ease(grid.map(row => row.reduce((sum, d) => sum + hair(d), 0) / row.length), 8, closed);
  // `under(t, y)` is the share of loose hair that falls over the strip there,
  // with y in millimetres up the head from its middle.
  const cover = grid.map((row, i) => row.map((_, j) => {
    const x = j / lanes - 1;
    return under(i / rows, x * half(i / rows) * sign(sides[i].y));
  }));
  const room = cover.map((row, i) => row.map(share => lerp(rise(depth[i], i / rows), 3.8, share)));
  // A taut strip bridges hollows. Smooth along it, but never into the skin.
  // Where hair covers an ear, ride over both.
  const near = (i, d) => {
    const wide = 2.5 + 8 * smoothstep(depth[i], 6, 14) * (1 - cover[i][lanes]);
    return max(skin(d), ...[[wide, 0], [-wide, 0], [0, wide], [0, -wide]].map(([x, y]) =>
      skin(d.clone().multiplyScalar(reach[i]).addScaledVector(sides[i], x).addScaledVector(v().crossVectors(sides[i], d), y))));
  };
  const raw = grid.map((row, i) => row.map(d => near(i, d))), radius = raw.map(row => [...row]);
  for (let j = 0; j <= 2 * lanes; j++) {
    const smooth = ease(raw.map(row => row[j]), stiff, closed);
    const lack = ease(smooth.map((r, i) => max(0, raw[i][j] - r)), max(3, stiff / 5), closed);
    smooth.forEach((r, i) => { radius[i][j] = max(r + lack[i], raw[i][j]) + room[i][j]; });
  }
  function at(row, x, h = 0) {
    const i = closed ? (row + count) % count : row, k = clamp((x + 1) * lanes, 0, 2 * lanes - 1e-6), j = Math.floor(k);
    const d = toward(i, x).normalize();
    return d.clone().multiplyScalar(lerp(radius[i][j], radius[i][j + 1], k - j)).addScaledVector(normal(d), h).add(centre);
  }
  const contacts = grid.flatMap((row, i) => row.map((d, j) => ({ d, radius: radius[i][j], room: room[i][j], under: cover[i][j] })));
  // Millimetres along the middle of the strip.
  const run = [0];
  for (let i = 1; i <= rows; i++) run.push(run[i - 1] + at(i, 0).distanceTo(at(i - 1, 0)));
  return { at, contacts, run };
}

// A seat for a small rigid piece: a smooth curved patch over the pressed hair.
// Returns place(x, y, h), with x along the piece and h above its underside.
function seat(head, { at, along, length, width, most, bare }) {
  const { skin, hair, normal, centre } = head, anchor = at.clone().multiplyScalar(skin(at));
  const n = normal(at), x = along.clone().addScaledVector(n, -along.dot(n)).normalize(), y = n.clone().cross(x);
  const samples = [];
  for (let i = -4; i <= 4; i++) for (let j = -2; j <= 2; j++) {
    const d = anchor.clone().addScaledVector(x, i * length / 8).addScaledVector(y, j * width / 4).normalize();
    const p = d.clone().multiplyScalar(skin(d)).sub(anchor);
    samples.push({ d, u: p.dot(x), w: p.dot(y), h: p.dot(n) });
  }
  // Least squares for h = a + bu + cw + du² + euw + fw². A pressed steel or
  // acetate part has one even curvature, not every bump of the skull.
  const terms = (u, w) => [1, u, w, u * u, u * w, w * w];
  const m = Array.from({ length: 6 }, () => Array(7).fill(0));
  for (const { u, w, h } of samples) {
    const row = [...terms(u / 30, w / 30), h];
    for (let r = 0; r < 6; r++) for (let c = 0; c < 7; c++) m[r][c] += row[r] * row[c];
  }
  for (let r = 0; r < 6; r++) {
    const pivot = m.slice(r).reduce((best, row, i) => abs(row[r]) > abs(m[best][r]) ? i + r : best, r);
    [m[r], m[pivot]] = [m[pivot], m[r]];
    for (let q = 0; q < 6; q++) if (q !== r) {
      const f = m[q][r] / m[r][r];
      for (let c = r; c < 7; c++) m[q][c] -= f * m[r][c];
    }
  }
  const k = m.map((row, r) => row[6] / row[r]);
  const level = (u, w) => terms(u / 30, w / 30).reduce((sum, t, i) => sum + t * k[i], 0);
  const lift = max(0, ...samples.map(({ u, w, h }) => h - level(u, w)));
  const deep = samples.reduce((sum, { d }) => sum + hair(d), 0) / samples.length;
  const room = ride(deep, most, bare);
  function place(u, w, h = 0) {
    const du = (level(u + .5, w) - level(u - .5, w)), dw = (level(u, w + .5) - level(u, w - .5));
    const up = n.clone().addScaledVector(x, -du).addScaledVector(y, -dw).normalize();
    return anchor.clone().addScaledVector(x, u).addScaledVector(y, w).addScaledVector(n, level(u, w) + lift)
      .addScaledVector(up, room + h).add(centre);
  }
  const contacts = samples.map(({ u, w }) => {
    const p = place(u, w).sub(centre), radius = p.length();
    return { d: p.divideScalar(radius), radius, room };
  });
  return { place, contacts };
}

// Loft a closed section along rows. at(i, j) gives a point and, when the part
// is textured, uv(i, j) its place on the cloth. `tips` close the two ends.
function loft(rows, sides, at, { uv, ring = false, tips = true } = {}) {
  const positions = [], uvs = [], index = [], stride = sides + 1;
  for (let i = 0; i <= rows; i++) {
    const pole = tips && !ring && (i === 0 || i === rows);
    for (let j = 0; j <= sides; j++) {
      const p = at(ring ? i % rows : i, pole ? 0 : j % sides);
      positions.push(p.x, p.y, p.z);
      if (uv) uvs.push(...uv(i, j));
      if (!i || !j) continue;
      const b = i * stride + j, a = b - stride;
      if (i > 1 || ring || !tips) index.push(a - 1, a, b - 1);
      if (i < rows || ring || !tips) index.push(a, b, b - 1);
    }
  }
  // Face outwards, whichever way the rows run.
  let volume = 0;
  const corner = i => v().fromArray(positions, 3 * i), base = corner(0);
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map(e => corner(index[k + e]).sub(base));
    volume += a.dot(b.cross(c));
  }
  if (volume < 0) for (let k = 0; k < index.length; k += 3) [index[k], index[k + 1]] = [index[k + 1], index[k]];
  const g = new BufferGeometry().setIndex(index);
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  if (uv) g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  // Share the normal where the seam or a tip repeats a point.
  const { normal } = g.attributes, share = ids => {
    const sum = ids.reduce((n, i) => n.add(v().fromBufferAttribute(normal, i)), v()).normalize();
    for (const i of ids) normal.setXYZ(i, sum.x, sum.y, sum.z);
  };
  for (let i = 0; i <= rows; i++) share([i * stride, i * stride + sides]);
  if (ring) for (let j = 0; j <= sides; j++) share([j, rows * stride + j]);
  else for (const i of [0, rows]) {
    const same = new Map();
    for (let k = i * stride; k < (i + 1) * stride; k++) {
      const id = positions.slice(3 * k, 3 * k + 3).map(x => x.toFixed(3)).join();
      if (same.has(id)) same.get(id).push(k);
      else same.set(id, [k]);
    }
    for (const ids of same.values()) if (ids.length > 1) share(ids);
  }
  return g;
}

// A rounded section, from -1 to 1 across and 0 to 1 high, with its seam below.
function slab(j, sides, corner = .55) {
  const a = tau * j / sides - PI / 2, c = cos(a), s = sin(a);
  return [sign(c) * abs(c) ** corner, .5 + .5 * sign(s) * abs(s) ** corner];
}

// The section of a soft strip: an evenly sampled upper face and a flat lower
// one. `across` unrolls it for the weave, as the upper face from -1 to 1.
const clothSides = 32;
function hem(j) {
  const top = 22, bottom = (clothSides - top) / 2, k = j % clothSides;
  if (k >= bottom && k <= bottom + top) {
    const x = 1 - 2 * (k - bottom) / top;
    return { x, y: 1, across: x };
  }
  const x = k < bottom ? k / bottom : (k - clothSides) / bottom;
  return { x, y: 0, across: j === clothSides ? -2 : sign(x || 1) * (2 - abs(x)) };
}

// The section of flat metal or acetate stock in millimetres: a fillet of
// radius r on every edge, catching one thin highlight, and a domed top.
const stock = [[0, -1, 0, 0]];
for (const [cx, cy, from] of [[1, -1, -1], [1, 1, 0], [-1, 1, 1], [-1, -1, 2]]) {
  for (let i = 0; i <= 3; i++) stock.push([cx, cy, cos(PI / 2 * (from + i / 3)), sin(PI / 2 * (from + i / 3))]);
  if (cx > 0 && cy > 0) for (const x of [.6, .3, 0, -.3, -.6]) stock.push([x, 1, 0, 1]);
}
function flat(j, width, height, r, dome = 0) {
  const [cx, cy, ax, ay] = stock[j % stock.length], x = cx * (width / 2 - r) + ax * r;
  return [x, cy * (height / 2 - r) + (cy < 0 && !cx ? -r : ay * r) + height / 2 + (ay > 0 ? dome * (1 - (2 * x / width) ** 2) : 0)];
}

// Flat stock along a list of { p, side, up, width, height }, rounded off at
// both ends.
function rod(stations, r = .2, dome = 0) {
  const last = stations.length - 1;
  return loft(last, stock.length, (i, j) => {
    const { p, side, up, width, height } = stations[i], [x, y] = flat(j, width, height, r, dome);
    const size = i === 0 || i === last ? 0 : 1;
    return p.clone().addScaledVector(side, size * x).addScaledVector(up, (y - height / 2) * size);
  });
}

// A plate cut to an outline and eased at the edges. The outline is a ring of
// [x, y] around the middle line from -foot to foot. `layers` climb from the
// middle of the back over the rim to the middle of the face, each as [inset
// from the edge in mm, height] or, with a third entry, a share of the way in.
function plate(outline, foot, layers, put, uv) {
  const reach = max(...outline.map(([x]) => x));
  const at = (i, k) => {
    const [x, y] = outline[k % outline.length], cx = clamp(x, -foot, foot), length = Math.hypot(x - cx, y);
    const dx = (cx - x) / length, dy = -y / length;
    const [inset, height, share = 0] = layers[i];
    // Spread the last step along the middle line, so no two points meet.
    const px = lerp(x + dx * inset, x * foot / reach, share), py = lerp(y + dy * inset, 0, share);
    return [px, py, typeof height === 'function' ? height(share) : height];
  };
  return loft(layers.length - 1, outline.length, (i, j) => put(...at(i, j)), {
    tips: false, uv: uv && ((i, j) => { const [x, y] = at(i, j); return uv(x, y); }),
  });
}

const upright = up => new Quaternion().setFromUnitVectors(v(0, 1), up);
// The same height field serves colour and relief.
function weave(mesh) {
  mesh.material.bumpMap = mesh.material.map;
}

// Square repeating swatches. `shade(x, y, random)` returns one value or RGB
// in 0..255 for a pixel.
function swatch(name, size, seed, shade, coloured = false) {
  const random = generator(seed), pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const value = shade(x, y, random), i = 4 * (y * size + x);
    pixels.set([...(Array.isArray(value) ? value : [value, value, value]).map(c => clamp(c, 0, 255)), 255], i);
  }
  const map = new DataTexture(pixels, size, size);
  map.name = name;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.anisotropy = 4;
  if (coloured) map.colorSpace = SRGBColorSpace;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}
// Satin wrapped over a core: fine floats, and small puckers where it turns
// under at both edges. One repeat spans the band, seam to seam.
const satin = () => {
  const random = generator(43), tuck = Array.from({ length: 24 }, () => [random(), .5 + random()]);
  return swatch('Satin', 256, 43, (x, y, random) => {
    const around = abs(abs(y / 128 - 1) * 2 - 1), k = Math.floor(x / 256 * 24), [phase, deep] = tuck[k];
    const pucker = deep * (1 - abs(2 * (x / 256 * 24 - k) - 1)) ** 2 * (1 - smoothstep(around, .05 + .2 * phase, .5));
    return 232 - 56 * pucker + 13 * cos(tau * (x + 2 * y) / 8) + 5 * sin(tau * y / 128 + 2 * sin(tau * x / 256)) + 22 * (random() - .5);
  });
};
// Tortoiseshell acetate: dark clouds in a clear amber ground.
const tortoise = () => {
  const random = generator(11), spots = Array.from({ length: 26 }, () => [random(), random(), .05 + .10 * random(), .5 + random()]);
  return swatch('Tortoise', 128, 47, (x, y) => {
    let dark = 0;
    for (const [a, b, r, stretch] of spots) {
      const dx = abs(x / 128 - a), dy = abs(y / 128 - b);
      const q = Math.hypot(min(dx, 1 - dx) / stretch, min(dy, 1 - dy)) / r + .16 * sin(x * .39 + a * 40) + .13 * sin(y * .44 + b * 40);
      dark = max(dark, 1 - smoothstep(q, .55, 1.25));
    }
    return [lerp(255, 46, dark), lerp(236, 24, dark), lerp(205, 17, dark)];
  }, true);
};
// A foulard print: small quatrefoils set on the diagonal with pin dots between
// them. The print keeps its own ivory, so the cloth colour is baked in
// instead of tinting the map.
function print(color) {
  const ground = new Color(color).getRGB({}, SRGBColorSpace), size = 512, repeats = 6, cell = 42 / repeats;
  return swatch('Print', size, 53, (x, y, random) => {
    const u = x / size * repeats, t = y / size * repeats;
    // Millimetres from the nearest motif and from the nearest dot.
    const from = shift => {
      const a = (u + shift) % 1 - .5, b = (t + shift) % 1 - .5;
      return [a * cell, b * cell];
    };
    let ink = 0;
    for (const shift of [0, .5]) {
      const [a, b] = from(shift), far = Math.hypot(a, b), turn = Math.atan2(b, a), edge = 1.02 + .42 * cos(4 * turn);
      ink = max(ink, (1 - smoothstep(far, edge - .08, edge + .08)) * smoothstep(far, .28, .42));
    }
    for (const [da, db] of [[.5, 0], [0, .5]]) {
      const far = Math.hypot((u + da) % 1 - .5, (t + db) % 1 - .5) * cell;
      ink = max(ink, 1 - smoothstep(far, .24, .38));
    }
    // A plain weave with a third of a millimetre between yarns.
    const over = (Math.floor(x / 4) + Math.floor(y / 4)) % 2, yarn = sin(PI * ((over ? y : x) % 4 + .5) / 4);
    const weave = .84 + .16 * yarn + .07 * (random() - .5);
    return [ground.r, ground.g, ground.b].map((c, i) => 255 * weave * lerp(c, [.93, .9, .83][i], ink * .92));
  }, true);
}

// Directions around the head by angle from the front and elevation.
const ring = (head, angle, height) => {
  const r = sqrt(1 - height * height);
  return head.direction(r * sin(angle), height, r * cos(angle));
};

function headband(context) {
  const { color, options: { material = 'satin' }, finish } = context, head = survey(context), { ear, radii } = head;
  // Over the top and down behind each ear.
  const back = (ear.back - 5) / radii.z, end = 1.97;
  const keys = [[0, .21], [.6, .17], [1.15, .06], [1.5, lerp(0, back, .35)], [1.78, back], [end, back - .04]];
  const rows = 150, lean = ease(Array.from({ length: rows + 1 }, (_, i) => {
    const a = abs(2 * i / rows - 1) * end, k = max(1, keys.findIndex(([next]) => a <= next + 1e-9));
    return lerp(keys[k - 1][1], keys[k][1], (a - keys[k - 1][0]) / (keys[k][0] - keys[k - 1][0]));
  }), 40);
  const line = t => {
    const a = (2 * t - 1) * end, z = lean[Math.round(t * rows)];
    return head.direction(sin(a) * sqrt(1 - z * z), cos(a), z);
  };
  const taper = t => smoothstep(abs(2 * t - 1), .55, .97);
  // Loose hair falls back over the tips. Tied hair leaves them in view.
  const loose = [-1, 1].reduce((sum, s) => sum + head.hair(head.direction(s * .93, -.12, back)) / 2, 0);
  const tucked = smoothstep(loose, 14, 24), base = strip(head, {
    rows, line, half: t => lerp(5.2, 2.9, taper(t)), ride: h => ride(h, 10, 1.2), stiff: 60,
    under: t => tucked * smoothstep(abs(2 * t - 1), .62, .84),
  });
  press(head, base.contacts, { reach: 11 });
  const sides = 44, total = base.run[rows], satiny = material === 'satin';
  const shell = loft(rows, sides, (i, j) => {
    const [x, y] = slab(j, sides, .62), t = i / rows, tip = min(base.run[i], total - base.run[i]);
    const round = sqrt(clamp(1 - (1 - min(tip / 5, 1)) ** 2, 0, 1)), tall = lerp(2.7, 1.9, taper(t));
    // The outer face is crowned and the inner one flat. On satin a seam holds
    // the padding inside each edge, and the wrap is folded over at the tips.
    const seam = satiny && y > .5 ? .3 * exp(-(((abs(x) - .78) / .07) ** 2)) : 0;
    const fold = satiny ? .28 * (1 - smoothstep(tip, 8.5, 9.6)) : 0;
    return base.at(i, x * round, (tall + fold) * lerp(.5, y * (1 - .28 * x * x), round) - seam * round);
  }, { uv: (i, j) => satiny ? [base.run[i] / 46, j / sides] : [base.run[i] / 70, j / sides * .36] });
  if (!satiny) finish('band', color ?? '#d18b45', [shell], .02, .14, { kind: 'enamel', uv: true, map: tortoise() });
  else weave(finish('band', color ?? '#1f2940', [shell], .02, .52, { kind: 'fabric', uv: true, map: satin(), bumpScale: .0003 }));
}

// The path of a soft band: across the top of the hairline, over the ears and
// down to the nape. Loose hair falls over it behind the ears.
function wrapped(head, { front, rows, half, most, nape = -.44 }) {
  const { ear, radii, hair } = head;
  const angle = t => PI + tau * t + .5 * sin(tau * t), from = a => abs(MathUtils.euclideanModulo(a + PI, tau) - PI);
  const wide = t => half(from(angle(t)));
  // Clear of the tip of the ear, which would push the lower edge out.
  const beside = (ear.top + half(1.5) + 7) / radii.y;
  const height = a => a < 1.4 ? lerp(front, beside, smoothstep(a, .15, 1.4)) : lerp(beside, nape, smoothstep(a, 1.72, 2.75));
  let loose = 0;
  for (let i = -4; i <= 4; i++) loose += hair(ring(head, PI + i * .17, -.36)) / 9;
  const free = smoothstep(loose, 18, 27);
  return strip(head, {
    rows, closed: true, line: t => ring(head, angle(t), height(from(angle(t)))), half: wide,
    ride: (h, t) => ride(h, most, 1.8 + 1.1 * smoothstep(from(angle(t)), 2, 2.7)),
    // The hair falls from above, so it covers the upper edge first.
    under: (t, y) => free * smoothstep(from(angle(t)) + .017 * y, 1.42, 2.15),
  });
}

// A folded square tied in a knot, with the two corners left free.
function bandana(context) {
  const { color = '#1d2740', options: { knot = 'top' }, finish } = context, head = survey(context);
  const onTop = knot === 'top', rows = 176;
  const tie = a => exp(-(((onTop ? a : PI - a) / (onTop ? .34 : .30)) ** 2));
  const half = a => (onTop ? lerp(20, 13, smoothstep(a, 1.6, 2.7)) : lerp(25, 12, smoothstep(a, .9, 2.6))) * (1 - .62 * tie(a));
  const base = wrapped(head, { front: onTop ? .74 : .70, rows, half, most: 9 });
  const at = onTop ? rows / 2 : 0;
  press(head, base.contacts, { reach: 12 });
  const middle = base.run[at], total = base.run[rows], tile = 42;
  const gap = i => { const s = abs(base.run[i] - middle); return min(s, total - s); };
  // Tied by hand: the folds wander and bunch, and no two corners match. Each
  // crease crosses the strip at its own angle and dies out along it.
  const random = generator(89), creases = Array.from({ length: 46 }, () => ({
    s: total * random(), x: 1.8 * random() - .9, turn: 2.4 * random() - 1.2,
    long: 9 + 20 * random(), wide: 1.5 + 2.2 * random(), high: .9 * random() - .25,
  }));
  const wander = Array.from({ length: 5 }, (_, k) => [tau * random(), (k + 1) * tau / total, .5 / (k + 1)]);
  const drift = s => wander.reduce((sum, [phase, rate, size]) => sum + size * sin(phase + rate * s), 0);
  const cloth = loft(rows, clothSides, (i, j) => {
    const { x, y } = hem(j), s = base.run[i], near = exp(-((gap(i) / 36) ** 2)), roll = (1 - x ** 8) ** .5;
    // Three laps of the folded square, gathered into pleats at the knot.
    const lap = x * 1.5 + .5 + .34 * drift(s), step = .95 * smoothstep(lap - Math.floor(lap), 0, .7) * (1 - near);
    const pleat = near * (1.2 * cos(PI * 4.2 * x + 2 * drift(s) + sin(s / 17)) + .7 * sin(7.3 * x + 1 + s / 29));
    let crease = 0;
    for (const fold of creases) {
      let along = s - fold.s;
      if (abs(along) > total / 2) along -= sign(along) * total;
      if (abs(along) > 40) continue;
      const side = (x - fold.x) * 20, c = cos(fold.turn), q = sin(fold.turn);
      crease += fold.high * exp(-(((along * c + side * q) / fold.long) ** 2) - ((side * c - along * q) / fold.wide) ** 2);
    }
    return base.at(i, x, y * (lerp(1.7, 4.6, near) * lerp(.5, 1, roll) + (step + pleat + crease * (1 - .6 * near)) * roll));
  }, { ring: true, uv: (i, j) => [base.run[i] / tile, .5 + hem(j).across * 21 / tile] });

  // Local axes at the knot: along the band, across it and out of the head.
  const origin = base.at(at, 0, 0), along = base.at(at + 1, 0).sub(base.at((at + rows - 1) % rows, 0)).normalize();
  const out = head.normal(origin.clone().sub(head.centre)), across = out.clone().cross(along).normalize();
  const local = (x, y, z) => origin.clone().addScaledVector(along, x).addScaledVector(across, y).addScaledVector(out, z);
  // The wrap of the knot goes once around the gathered band.
  const turns = 48;
  const loop = loft(turns, clothSides, (i, j) => {
    const a = tau * i / turns, { x, y } = hem(j), roll = (1 - x ** 6) ** .5;
    const bulge = y * (3.6 * roll * sqrt(1 - .6 * x * x) + .9 * roll * cos(PI * 3.4 * x + 1.4 * sin(a))
      + .5 * sin(3 * a + 3 * x + 1) + .35 * sin(5 * a - 4 * x));
    const radial = 1 + .07 * sin(2 * a + .8), lean = 3.6 * cos(a) + 1.5 * sin(2 * a + .5);
    return local(7.6 * x * (1 - .2 * cos(a) ** 2) + lean, cos(a) * (8 + bulge) * radial, max(5 + sin(a) * (6 + bulge), .5 + .1 * y));
  }, { ring: true, uv: (i, j) => [58 * i / turns / tile, hem(j).across * 14 / tile] });

  // Each corner leaves the knot as a pleat, opens and ends in a point, with a
  // narrow rolled hem sewn along its edges.
  const thread = [], ends = [-1, 1].map(s => {
    const full = s > 0 ? 15 : 12.5, open = s > 0 ? .44 : .36;
    const width = t => t < open ? lerp(5.2, full, smoothstep(t, 0, open)) : full * max(0, 1 - (t - open) / (1 - open)) ** .92;
    function leaf(t, x, h) {
      // One corner stands up and the other, shorter, flops over.
      const path = onTop
        ? s > 0 ? v(5 + 46 * t, 5 + 17 * t - 5 * t * t, 7 + 22 * sin(1.7 * t) * (1 - .2 * t) - 5 * t * t)
          : v(-5 - 33 * t - 4 * t * t, -5 + 3 * t, 7 + 17 * sin(2.3 * t) - 9 * t * t)
        : s > 0 ? v(5 + 27 * t, -2 - 38 * t, 7 + 9 * sin(PI * .8 * t)) : v(-5 - 33 * t, -2 - 20 * t, 7 + 11 * sin(PI * .75 * t));
      const wave = (1 - t) * 1.8 * cos(PI * 2.2 * x) + (s > 0 ? 3.4 * x * x - 2 * x : 2 * x * x + 3.6 * x) * t + 1.3 * sin(2.6 * x + 5 * t + s);
      const aside = onTop ? (s > 0 ? v(-.3, .95, .1) : v(.08, 1, -.05)) : s > 0 ? v(.82, .57, 0) : v(-.5, .86, 0), w = width(t);
      return local(path.x + aside.x * w * x, path.y + aside.y * w * x, path.z + wave + h);
    }
    for (const side of [-1, 1]) for (let t = .3; t < .88; t += s > 0 ? .06 : .078) {
      const at = k => { const u = t + (s > 0 ? .04 : .052) * k; return [u, side * (1 - 3 / width(u))]; };
      const stations = [0, .2, .5, .8, 1].map(k => ({
        p: leaf(...at(k), 1.02 + .2 * sin(PI * k)),
        side: leaf(at(k)[0], .1, 0).sub(leaf(at(k)[0], -.1, 0)).normalize(), up: out, width: .5, height: .4,
      }));
      thread.push(rod(stations, .18));
    }
    return loft(36, clothSides, (i, j) => {
      const t = i / 36, { x, y } = hem(j);
      const edge = smoothstep(abs(x) * width(t), width(t) - 3.9, width(t) - 3.3) * smoothstep(t, .2, .3) * .45;
      return leaf(t, x, y * (lerp(2.2, .75, smoothstep(t, 0, .4)) + edge));
    }, { uv: (i, j) => [i / tile, .3 + hem(j).across * max(width(i / 36), 4) / tile] });
  });
  weave(finish('cloth', '#ffffff', [cloth, loop, ...ends], 0, .88, { kind: 'fabric', uv: true, map: print(color), bumpScale: .0003 }));
  finish('stitching', '#efe6d6', thread, 0, .8, { kind: 'fabric' });
}

const sided = side => side === 'r' ? -1 : 1;

function barrette(context) {
  const { color, options: { side, material = 'tortoise' }, finish } = context, head = survey(context), s = sided(side);
  const length = 62, gap = 4.2;
  const { place, contacts } = seat(head, {
    at: head.direction(s * .86, .44, .16), along: v(0, -.30, -1), length, width: 12, most: 10, bare: gap + 2.3,
  });
  press(head, contacts, { reach: 11, spacing: 7, deep: gap + .8 });
  // Softly bowed sides and rounded ends.
  const foot = 25.5, outline = Array.from({ length: 112 }, (_, i) => {
    const a = tau * i / 112, c = cos(a), q = sign(c) * abs(c) ** .5;
    return [q * length / 2, sign(sin(a)) * abs(sin(a)) ** .62 * lerp(5.9, 5.1, q * q)];
  });
  const metal = material === 'metal', thick = metal ? 1.3 : 2.5, border = metal ? 2 : .9;
  const dome = share => thick + (metal ? 1.5 : 1.1) * (1 - (1 - share) ** 2);
  const face = plate(outline, foot, [
    [0, 0, 1], [0, 0, .5], [.35, 0], [.1, .1], [0, .35],
    ...[[0, .7], [.07, .434], [.25, .21], [.55, .056], [.9, 0]].map(([inset, drop]) => [inset, thick - drop]),
    // An engraved line inside the rim of the metal plate.
    ...metal ? [[1.2, thick], [1.38, thick - .26], [1.62, thick - .26], [1.8, thick]] : [],
    ...[.12, .3, .5, .7, .85, 1].map(share => [border, dome, share]),
  ], place, (x, y) => [.5 + x / 70, .5 + y / 70]);
  if (metal) finish('plate', color ?? gold, [face], .92, .2);
  else finish('plate', color ?? '#d18b45', [face], .02, .12, { kind: 'enamel', uv: true, map: tortoise() });
  // The French clasp: a base strip, a hinged spring bar and its catch.
  const strap = (from, to, width, height, rise) => rod(Array.from({ length: 33 }, (_, i) => {
    const t = .5 - .5 * cos(PI * i / 32), u = lerp(from, to, t), p = place(u, 0, rise(u));
    const side = place(u, 1, rise(u)).sub(place(u, -1, rise(u))).normalize();
    const up = place(u, 0, rise(u) + 1).sub(p), tip = min(u - from, to - u) / (width / 2);
    return { p, side, up, width: max(width * sqrt(1 - (1 - min(tip, 1)) ** 2), .6), height };
  }), min(.25, height * .4));
  const bow = u => -gap + .9 * (u / 31) ** 2, works = [
    strap(-33, 33, 5.4, .8, () => -.42), strap(-30.5, 30, 3.4, .7, bow), strap(-24, 22, 2.2, .5, u => bow(u) + 1.4 * cos(u / 23 * PI / 2)),
  ];
  for (const w of [-2.5, 2.5]) {
    const post = (u, lean) => rod(Array.from({ length: 7 }, (_, i) => {
      const t = i / 6, p = place(u + lean * t, w, lerp(-.9, -gap - .4, t));
      return { p, side: place(u + 1, w).sub(place(u, w)), up: place(u, w + 1).sub(place(u, w)), width: 2.6, height: .7 };
    }));
    works.push(post(-28.6, 0), post(27.6, .7));
  }
  works.push(strap(-30, -27.2, 6.6, 1.1, () => -gap + .6));
  finish('clasp', metal ? color ?? gold : gold, works, .9, .22);
}

function snapClips(context) {
  const { color = '#c9a366', options: { side }, finish } = context, head = survey(context), s = sided(side);
  const { place, contacts } = seat(head, {
    at: head.direction(s * .74, .58, .42), along: v(s * .42, -.55, -.62), length: 54, width: 36, most: 10, bare: 1.5,
  });
  press(head, contacts, { reach: 11, spacing: 7 });
  const plates = [], steel = [];
  for (const [x0, y0, lean] of [[-1, -8.4 * s, -.07 * s], [1.5, 8.4 * s, .07 * s]]) {
    // Clip coordinates run from the narrow nose to the round heel.
    const put = (x, y, h) => {
      const a = x - 23.5;
      return place(x0 + a * cos(lean) - y * sin(lean), y0 + a * sin(lean) + y * cos(lean), h);
    };
    // Outline of two circles and their common tangents, by angle.
    const nose = 2.1, heel = 6.4, reach = 47.5 - nose - heel - 2 * 1.5;
    const slope = Math.asin((heel - nose) / reach), steps = 72;
    const outline = Array.from({ length: steps }, (_, i) => {
      const t = i / steps * 4, k = Math.floor(t), f = t - k, wide = PI / 2 + slope;
      const on = (cx, r, a) => [cx + r * cos(a), r * sin(a), cos(a), sin(a)];
      const n = nose + 1.5, h = n + reach;
      if (k === 0) return on(h, heel, lerp(-wide, wide, f));
      if (k === 2) return on(n, nose, lerp(wide, tau - wide, f));
      const a = k === 1 ? wide : -wide, from = k === 1 ? on(h, heel, a) : on(n, nose, a), to = k === 1 ? on(n, nose, a) : on(h, heel, a);
      return from.map((value, e) => lerp(value, to[e], f));
    });
    const bend = x => 1.1 * sin(PI * clamp(x / 47, 0, 1));
    plates.push(loft(steps, stock.length, (i, j) => {
      const [cx, cy, nx, ny] = outline[i], [x, y] = flat(j, lerp(2, 2.7, smoothstep(cx, 6, 40)), .8, .2, .05);
      return put(cx + nx * x, cy + ny * x, .3 + bend(cx) + y);
    }, { ring: true }));
    // The tongue springs from the heel and lies in the middle of the frame.
    plates.push(loft(40, stock.length, (i, j) => {
      const t = i / 40, cx = lerp(45.8, 9.5, t), end = sqrt(1 - (1 - min(t * 40 / 3, (1 - t) * 40 / 3, 1)) ** 2);
      const wide = 2 * lerp(2.5, 1, smoothstep(t, .1, 1)) + 5 * (1 - smoothstep(t, .08, .26));
      const [x, y] = flat(j, max(wide * end, .6), .8, .2, .04);
      return put(cx, x, .2 + bend(cx) - .8 * smoothstep(t, .1, .5) * (1 - .6 * smoothstep(t, .6, 1)) + y);
    }));
    const pin = put(41.4, 0, .98 + bend(41.4)), up = put(41.4, 0, 1.98 + bend(41.4)).sub(pin).normalize();
    const dome = new SphereGeometry(1.25, 28, 12, 0, tau, 0, PI / 2).scale(1, .5, 1);
    steel.push(dome.applyQuaternion(upright(up)).translate(pin.x, pin.y, pin.z));
  }
  finish('clips', color, plates, .94, .24);
  finish('rivets', silver, steel, .92, .2);
}

// Rose and green overtones drift over a pearl, which is never quite round.
function nacre(sphere, seed) {
  const { position } = sphere.attributes, p = v(), tints = [];
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const tone = sin(.55 * p.x + .4 * p.y + 2 * seed) * cos(.45 * p.z - .3 * p.x + seed);
    tints.push(.92 + .08 * tone, .88 - .07 * tone, .86 - .03 * tone);
    p.multiplyScalar(1 + .012 * sin(.6 * p.y + .5 * p.x + 3 * seed)).toArray(position.array, 3 * i);
  }
  sphere.setAttribute('color', new Float32BufferAttribute(tints, 3));
  return sphere;
}

function hairPins(context) {
  const { color = gold, options: { side, set = 'bobby' }, finish } = context, head = survey(context), s = sided(side);
  const { place, contacts } = seat(head, {
    at: head.direction(s * .83, .5, .24), along: v(s * .12, -.22, -1), length: 58, width: 30, most: 10, bare: 3.6,
  });
  press(head, contacts, { reach: 11, spacing: 7, deep: 2.5 });
  const wires = [], tips = [], pearls = [];
  for (const k of [-1, 0, 1]) {
    const x0 = 5 * k, y0 = 7.4 * k * s, lean = .05 * k * s;
    const put = (x, h) => place(x0 + x, y0 + lean * x, h);
    // One flat wire: the straight leg, the bend and the crimped outer leg.
    const path = [];
    for (let i = 0; i <= 12; i++) path.push([lerp(20, -22.6, i / 12), -2.1]);
    for (let i = 1; i < 8; i++) path.push([-22.6 - 1.5 * sin(PI * i / 8), -.7 - 1.4 * cos(PI * i / 8)]);
    for (let i = 0; i <= 60; i++) {
      const x = lerp(-22.6, 25, i / 60), wave = smoothstep(x, -11, -8) * (1 - smoothstep(x, 8, 11));
      path.push([x, .7 + .6375 * wave * (1 - cos(tau * (x + 10) / 6.6)) - .5 * smoothstep(x, 8, 19) + 1.5 * smoothstep(x, 19, 25) ** 2]);
    }
    const points = path.map(([x, h]) => put(x, h));
    wires.push(rod(points.map((p, i) => {
      const tangent = points[min(i + 1, points.length - 1)].clone().sub(points[max(i - 1, 0)]).normalize();
      const side = place(path[i][0], y0 + 1).sub(place(path[i][0], y0 - 1)).normalize();
      return { p, side, up: side.clone().cross(tangent).normalize(), width: 1.55, height: .8 };
    }), .26));
    for (const p of [points[0], points.at(-1)]) tips.push(new SphereGeometry(1.15, 20, 14).translate(p.x, p.y, p.z));
    if (set !== 'pearl') continue;
    const rise = put(-21, 5), up = rise.clone().sub(put(-21, 1)).normalize();
    pearls.push(nacre(new SphereGeometry(4, 36, 26).applyQuaternion(upright(up)), k).translate(rise.x, rise.y, rise.z));
    const cup = put(-21, 2.2);
    tips.push(new TorusGeometry(2.5, .55, 8, 28).rotateX(PI / 2).applyQuaternion(upright(up)).translate(cup.x, cup.y, cup.z));
  }
  finish('wire', color, [...wires, ...tips], .88, .27);
  if (pearls.length) finish('pearls', '#ecd6ba', pearls, 0, .24, { kind: 'pearl', colors: true });
}

// Skin only: the survey reads the hair itself.
const measure = (socket, material) => material === contract.asset.materials.skin;
const options = { headband: ['material'], barrette: ['material', 'side'], snap_clips: ['side'], hair_pins: ['set', 'side'], bandana: ['knot'] };
const makers = { headband, barrette, snap_clips: snapClips, hair_pins: hairPins, bandana };
export const parts = Object.fromEntries(Object.entries(makers).map(([id, make]) => [id, part(id, ['head'], make, { measure, options: options[id] })]));

const bob = { id: 'bob', color: '#8a4a30' }, long = { id: 'long', color: '#5d3427' }, bun = { id: 'bun', color: '#3a2620' };
// The first shot doubles as the single view.
export const catalog = [
  { id: 'headband', label: 'Headband', group: 'hair', family: 'female', shots: [
    { at: 'eyes', offset: [0, .03, -.06], az: 38, el: 14, height: .33, hair: bob },
    { at: 'eyes', offset: [0, .02, -.08], az: 80, el: 8, height: .33, hair: bun, options: { material: 'acetate' } },
  ] },
  { id: 'barrette', label: 'French barrette', group: 'hair', family: 'female', shots: [
    { at: 'eyes', offset: [0, .02, -.07], az: 72, el: 10, height: .3, hair: bob },
    { at: 'eyes', offset: [.05, .055, -.07], az: 66, el: 14, height: .12, hair: bun, options: { material: 'metal' } },
  ] },
  { id: 'snap_clips', label: 'Snap clips', group: 'hair', family: 'female', shots: [
    { at: 'eyes', offset: [0, .03, -.05], az: 46, el: 14, height: .3, hair: bob },
    { at: 'eyes', offset: [.05, .07, -.035], az: 50, el: 26, height: .12, hair: long },
  ] },
  { id: 'hair_pins', label: 'Hair pins', group: 'hair', family: 'female', shots: [
    { at: 'eyes', offset: [0, .02, -.06], az: 68, el: 10, height: .3, hair: bun },
    { at: 'eyes', offset: [.05, .058, -.06], az: 60, el: 18, height: .12, hair: bob, options: { set: 'pearl' } },
  ] },
  { id: 'bandana', label: 'Tied bandana', group: 'hair', family: 'female', shots: [
    { at: 'eyes', offset: [0, .04, -.05], az: 26, el: 8, height: .34, hair: bun },
    { at: 'eyes', offset: [0, .01, -.09], az: 152, el: 8, height: .34, hair: bun, options: { knot: 'nape' } },
  ] },
].map(entry => ({ ...entry, shot: entry.shots[0] }));
