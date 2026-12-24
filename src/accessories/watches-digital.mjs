// Digital quartz watches with liquid crystal displays, keyed by library id, and their
// catalog entries. Each watch is modelled in a wrist frame: X is the 3 o'clock
// direction of the display, Y is 12 o'clock and Z leaves the back of the wrist.
// Straps and bracelets are drawn flat and bent onto the measured skin.
//
// `options.time` is anything the kit's `clock` reads. A display shows its
// hours, minutes, seconds, day of the week and day of the month.
// `options.readings` sets what else a display shows, and
// `setWatchTime(root, time, readings)` changes any of it later:
//   hour24  true counts 24 hours (the default); false counts 12 and lights PM after noon
//   alarm   true lights ALM, the daily alarm (default false)
//   signal  true lights SIG, the hourly time signal (default false)
import {
  BufferGeometry, CatmullRomCurve3, Color, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, MathUtils,
  Matrix4, RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three';
import { contract } from '../contract.mjs';
import { generator } from '../strands.mjs';
import { clock, count, dressedSurfaces, part, point, section, tau, tube } from './kit.mjs';

const { abs, atan, atan2, ceil, cos, floor, hypot, max, min, round, sin, sqrt } = Math, { clamp, lerp, smoothstep } = MathUtils;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));

// ------------------------------------------------------------------ surfaces

// Triangles with shared corners, split where faces meet at more than `crease`
// degrees: chamfers stay crisp and moulded curves stay smooth. Closed shapes
// are turned to face outwards; `open` sheets keep the winding they are given.
function solid(points, faces, { crease = 38, open = false } = {}) {
  const unit = [], around = points.map(() => []), a = new Vector3(), b = new Vector3();
  let volume = 0;
  const kept = faces.filter(([p, q, r]) => {
    const n = a.subVectors(points[q], points[p]).cross(b.subVectors(points[r], points[p])), area = n.length();
    if (area < 1e-10) return false;
    volume += n.dot(points[p]);
    unit.push(n.clone().divideScalar(area));
    return true;
  });
  kept.forEach((face, f) => { for (const v of face) around[v].push(f); });
  const limit = cos(crease * tau / 360), positions = [], normals = [], index = kept.map(() => [0, 0, 0]);
  const out = !open && volume < 0 ? -1 : 1;
  for (const [v, touching] of around.entries()) {
    const groups = [];
    for (const f of touching) {
      let group = groups.find(g => unit[g.faces[0]].dot(unit[f]) > limit);
      if (!group) groups.push(group = { faces: [], normal: new Vector3() });
      group.faces.push(f);
      group.normal.add(unit[f]);
    }
    for (const { faces: members, normal } of groups) {
      for (const f of members) index[f][kept[f].indexOf(v)] = positions.length / 3;
      positions.push(points[v].x, points[v].y, points[v].z);
      normals.push(...normal.normalize().multiplyScalar(out).toArray());
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setIndex(index.flatMap(([p, q, r]) => out < 0 ? [p, r, q] : [p, q, r]));
  return geometry;
}

// Join rings of equal length. `closed` joins the last ring to the first; an
// open run ends in flat caps unless `caps` says otherwise.
function loft(rings, { closed = false, caps = true, ...options } = {}) {
  const n = rings[0].length, m = rings.length, faces = [];
  for (let i = 0; i < m - (closed ? 0 : 1); i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n, c = (i + 1) % m * n + j, d = (i + 1) % m * n + (j + 1) % n;
    faces.push([a, b, d], [a, d, c]);
  }
  // The flat ends take corners of their own, so that they never shade into the sides.
  const points = rings.flat(), ends = !closed && caps ? [rings[0], rings[m - 1]].map(end => end.map(p => points.push(p) - 1)) : [];
  ends.forEach((end, last) => { for (let j = 1; j < n - 1; j++) faces.push(last ? [end[0], end[j], end[j + 1]] : [end[0], end[j + 1], end[j]]); });
  return solid(points, faces, options);
}

// A rectangle of half size a by b, anticlockwise from its lower right corner.
// The corners are cut by cx and cy: flat chamfers, or arcs when `round`. `k`
// segments span a corner and `sides` split the right, top, left and lower edge.
function outline(a, b, cx, cy = cx, { k = 1, round: arc = 0, sides = [1, 1, 1, 1], at = [0, 0] } = {}) {
  const corners = range(4, q => {
    const x = (q < 2 ? 1 : -1) * (a - cx), y = (q === 1 || q === 2 ? 1 : -1) * (b - cy), from = tau * (q - 1) / 4;
    const start = [x + cx * cos(from), y + cy * sin(from)], end = [x + cx * cos(from + tau / 4), y + cy * sin(from + tau / 4)];
    return range(k + 1, i => {
      const t = i / k, angle = from + tau * t / 4;
      return [lerp(lerp(start[0], end[0], t), x + cx * cos(angle), arc), lerp(lerp(start[1], end[1], t), y + cy * sin(angle), arc)];
    });
  });
  return corners.flatMap((corner, q) => {
    const from = corner[k], to = corners[(q + 1) % 4][0];
    return [...corner, ...range(sides[q] - 1, i => [lerp(from[0], to[0], (i + 1) / sides[q]), lerp(from[1], to[1], (i + 1) / sides[q])])];
  }).map(([x, y]) => [x + at[0], y + at[1]]);
}
const pill = (a, b, k = 6) => outline(a, b, min(a, b), min(a, b), { k, round: 1 });
// An outline at a height, which may vary from place to place.
const level = (shape, z) => shape.map(([x, y]) => point(x, y, typeof z === 'function' ? z(x, y) : z));
// A flat band between two outlines, facing up.
const border = (outer, inner, z) => loft([level(outer, z), level(inner, z)], { caps: false, open: true });
// A rectangle that carries a picture.
function panel(x0, y0, x1, y1, z) {
  const geometry = new BufferGeometry().setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('position', new Float32BufferAttribute([x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z], 3));
  geometry.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geometry.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  return geometry;
}
// Paint a shape for a draw that takes its colours from the vertices.
function tint(shape, color) {
  const rgb = new Color(color).toArray(), n = shape.attributes.position.count;
  return shape.setAttribute('color', new Float32BufferAttribute(range(n, () => rgb).flat(), 3));
}

// Lay a picture flat over a shape, `tile` millimetres to a repeat, with its
// rows along x, or along y when `turned`.
function planar(shape, tile, turned = false) {
  const { array } = shape.attributes.position, uv = [];
  for (let i = 0; i < array.length; i += 3) uv.push(array[i + (turned ? 1 : 0)] / tile, array[i + (turned ? 0 : 1)] / tile);
  return shape.setAttribute('uv', new Float32BufferAttribute(uv, 2));
}

// Brushed steel: hairlines along u, as the tone, relief and roughness of one
// tile. Every draw takes its own textures of the shared pixels.
let hairlines;
function brushed() {
  if (!hairlines) {
    const size = 256, random = generator(811), depth = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0, line = random(); x < size; x++) {
        if (random() < .012) line = random();
        depth[y * size + x] = line;
      }
    }
    const tone = new Uint8Array(4 * size * size), relief = new Uint8Array(4 * size * size), rough = new Uint8Array(4 * size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, d = depth[i], lean = .3 * (depth[(y + 1) % size * size + x] - depth[(y + size - 1) % size * size + x]);
      const length = hypot(lean, 1), light = round(255 * (.86 + .14 * d)), grain = round(255 * (.26 + .14 * d));
      tone.set([light, light, light, 255], 4 * i);
      relief.set([128, round(128 - 127 * lean / length), round(128 + 127 / length), 255], 4 * i);
      rough.set([grain, grain, grain, 255], 4 * i);
    }
    hairlines = { size, tone, relief, rough };
  }
  const picture = (pixels, colour) => {
    const texture = new DataTexture(pixels, hairlines.size, hairlines.size);
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    if (colour) texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  };
  return { uv: true, map: picture(hairlines.tone, true), normalMap: picture(hairlines.relief), roughnessMap: picture(hairlines.rough) };
}

// ------------------------------------------------------------------ lettering

// Capitals and figures as strokes on a grid 4 wide and 6 high.
const font = {
  A: '00 26 40|13 33', B: '00 06 36 45 44 33 03|33 42 41 30 00', C: '45 36 16 05 01 10 30 41', D: '00 06 26 44 42 20 00',
  E: '40 00 06 46|03 33', F: '00 06 46|03 33', G: '45 36 16 05 01 10 30 41 43 23', H: '00 06|40 46|03 43', I: '20 26',
  J: '01 10 30 41 46', K: '00 06|46 03 40', L: '06 00 40', M: '00 06 23 46 40', N: '00 06 40 46',
  O: '10 30 41 45 36 16 05 01 10', P: '00 06 36 45 44 33 03', Q: '10 30 41 45 36 16 05 01 10|22 40',
  R: '00 06 36 45 44 33 03|23 40', S: '45 36 16 05 04 13 33 42 41 30 10 01', T: '06 46|20 26', U: '06 01 10 30 41 46',
  V: '06 20 46', W: '06 10 34 50 66', X: '00 46|06 40', Y: '06 23 46|23 20', Z: '06 46 00 40',
  0: '10 30 41 45 36 16 05 01 10', 1: '15 26 20', 2: '05 16 36 45 44 00 40', 3: '05 16 36 45 44 33 23|33 42 41 30 10 01',
  4: '30 36 02 42', 5: '46 06 03 33 42 41 30 10 01', 6: '36 16 05 01 10 30 41 42 33 03', 7: '06 46 10',
  8: '13 04 05 16 36 45 44 33 13 02 01 10 30 41 42 33', 9: '10 30 41 45 36 16 05 04 13 43',
  '-': '03 43', '/': '00 46', '.': '20', '·': '23',
};
// The strokes of a line of capitals `size` high, from its left end on the baseline.
function write(text, size, gap = 1.6) {
  const unit = size / 6, lines = [];
  let x = 0;
  for (const letter of text) {
    if (letter === ' ') {
      x += 2.4 * unit;
      continue;
    }
    const strokes = font[letter].split('|').map(stroke => stroke.split(' ').map(([a, b]) => [+a, +b]));
    const columns = strokes.flat().map(p => p[0]), left = min(...columns);
    for (const stroke of strokes) lines.push(stroke.map(([a, b]) => [x + (a - left) * unit, b * unit]));
    x += (max(...columns) - left + gap) * unit;
  }
  return { lines, width: x - gap * unit };
}

// A printed or painted legend as flat ribbons. `align` is -1, 0 or 1 for a
// line that starts, centres or ends at x.
function legend(text, size, weight, x, y, z, align = -1) {
  const { lines, width } = write(text, size), left = x - width * (align + 1) / 2, points = [], faces = [], w = weight / 2;
  const add = (px, py) => points.push(point(left + px, y + py, z)) - 1;
  for (const line of lines) {
    if (line.length === 1) {
      const [[px, py]] = line, corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => add(px + u * w * 1.2, py + v * w * 1.2));
      faces.push([corners[0], corners[1], corners[2]], [corners[0], corners[2], corners[3]]);
      continue;
    }
    const pairs = line.map(([px, py], i) => {
      const before = line[i - 1] ?? line[i], after = line[i + 1] ?? line[i];
      const d = [before, after].map(q => q === line[i] ? null : [q[0] - px, q[1] - py]).map((v, side) =>
        v && [v[0] / hypot(...v) * (side ? 1 : -1), v[1] / hypot(...v) * (side ? 1 : -1)]);
      const [d1, d2] = [d[0] ?? d[1], d[1] ?? d[0]];
      let mx = -(d1[1] + d2[1]), my = d1[0] + d2[0];
      const length = hypot(mx, my) || 1;
      mx /= length;
      my /= length;
      const reach = w / max(.5, mx * -d1[1] + my * d1[0]);
      // Square ends reach half a stroke past the last point.
      const ex = d[0] && d[1] ? 0 : (d[1] ? -d1[0] : d1[0]) * w, ey = d[0] && d[1] ? 0 : (d[1] ? -d1[1] : d1[1]) * w;
      return [add(px + ex - mx * reach, py + ey - my * reach), add(px + ex + mx * reach, py + ey + my * reach)];
    });
    for (let i = 0; i < pairs.length - 1; i++) {
      const [r0, l0] = pairs[i], [r1, l1] = pairs[i + 1];
      faces.push([r0, r1, l1], [r0, l1, l0]);
    }
  }
  return solid(points, faces, { open: true });
}

// ------------------------------------------------------------------ liquid crystal

// The seven bars of a figure w wide and h high, a to g, as convex outlines.
function bars(w, h, t) {
  const q = t * .15, m = h / 2, mirror = shape => shape.map(([x, y]) => [w - x, y]), drop = shape => shape.map(([x, y]) => [x, h - y]);
  const a = [[q, h], [w - q, h], [w - q - t, h - t], [q + t, h - t]];
  const f = [[0, h - q], [t, h - q - t], [t, m + t / 2 + q], [0, m + q]];
  const g = [[t + q, m + t / 2], [w - t - q, m + t / 2], [w - 2 * q - .1 * t, m], [w - t - q, m - t / 2], [t + q, m - t / 2], [2 * q + .1 * t, m]];
  return [a, mirror(f), mirror(drop(f)), drop(a), drop(f), f, g];
}
const figures = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg']
  .map(lit => [...lit].map(bar => 'abcdefg'.indexOf(bar)));
const weekdays = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const readings = { hour24: true, alarm: false, signal: false };
// The bars of a two figure number in a pair of figures; `blank` leaves a leading zero dark.
const number = (pair, value, blank) => [value > 9 || !blank ? floor(value / 10) % 10 : -1, floor(value) % 10]
  .flatMap((digit, i) => digit < 0 ? [] : figures[digit].map(bar => pair[i][bar]));
// The time and date every display tells, and the marks for its readings.
const told = ({ big, small, date, days, mode: [pm, day24], alarm, signal }, now, { hour24, alarm: set, signal: chimes }) => [
  ...number(big, hour24 ? now.hours : now.hours % 12 || 12, true), ...number(big.slice(2), now.minutes), ...number(small, now.seconds),
  ...number(date, now.day, true), days[now.weekday % 7], ...(hour24 ? [day24] : now.hours >= 12 ? [pm] : []), ...(set ? [alarm] : []), ...(chimes ? [signal] : []),
];

// Cells of a display w by h millimetres at `scale` pixels per millimetre,
// on glass that runs `margin` further under the plate around it. Each is a
// list of pixels and how much of each it covers. `plan` places them and
// returns the function that says which are dark at a given time with given
// readings.
const plans = new Map(), margin = 1.2;
function cells(key, w, h, scale, plan) {
  const id = key + '@' + scale;
  if (plans.has(id)) return plans.get(id);
  const width = round((w + 2 * margin) * scale), height = round((h + 2 * margin) * scale), list = [];
  const cell = (inside, x0, y0, x1, y1, ghost = .065) => {
    const pixels = [], cover = [];
    for (let py = max(0, floor((y0 + margin) * scale)); py < min(height, ceil((y1 + margin) * scale)); py++) {
      for (let px = max(0, floor((x0 + margin) * scale)); px < min(width, ceil((x1 + margin) * scale)); px++) {
        let hits = 0;
        for (let i = 0; i < 9; i++) if (inside((px + (i % 3 + .5) / 3) / scale - margin, (py + (floor(i / 3) + .5) / 3) / scale - margin)) hits++;
        if (hits) {
          pixels.push(py * width + px);
          cover.push(hits / 9);
        }
      }
    }
    return list.push({ pixels: Uint32Array.from(pixels), cover: Float32Array.from(cover), ghost }) - 1;
  };
  const convex = shape => {
    const xs = shape.map(p => p[0]), ys = shape.map(p => p[1]);
    return cell((x, y) => {
      let turns = 0;
      for (let i = 0; i < shape.length; i++) {
        const [ax, ay] = shape[i], [bx, by] = shape[(i + 1) % shape.length], side = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        turns |= side > 0 ? 1 : side < 0 ? 2 : 0;
        if (turns === 3) return false;
      }
      return true;
    }, min(...xs), min(...ys), max(...xs), max(...ys));
  };
  const tools = {
    figure: (x, y, fw, fh, t) => bars(fw, fh, t).map(shape => convex(shape.map(([px, py]) => [x + px, y + py]))),
    box: (x0, y0, x1, y1) => convex([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]),
    // A word in rounded strokes. Words that share a place leave no ghost.
    word(text, x, y, size, weight, ghost = 0) {
      const { lines, width: reach } = write(text, size), r = weight / 2;
      const strokes = lines.flatMap(line => line.length === 1 ? [[...line[0], ...line[0]]] : line.slice(1).map((p, i) => [...line[i], ...p]));
      return cell((px, py) => strokes.some(([ax, ay, bx, by]) => {
        const dx = bx - ax, dy = by - ay, u = clamp(((px - x - ax) * dx + (py - y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        return hypot(px - x - ax - u * dx, py - y - ay - u * dy) <= r;
      }), x - r, y - r, x + reach + r, y + size + r, ghost);
    },
  };
  const result = { width, height, list, dark: plan(tools) };
  plans.set(id, result);
  return result;
}

// A reflective display in two sheets a little apart: the liquid crystal,
// clear glass with dark bars and a ghost of the bars that are off, and the
// pale reflector behind it, which carries the faint shadow of the bars.
// `draw(clock, readings)` paints a time into both; the readings it is not
// given stay as they were.
function display(key, w, h, scale, plan, state, ground = '#a4ad9a', ink = '#1d221e') {
  const sheet = cells(key, w, h, scale, plan), { width, height, list, dark } = sheet;
  const dye = new Color(ink).convertLinearToSRGB().toArray().map(c => 255 * c);
  if (!sheet.paper) {
    // The reflector is a little brighter towards the top.
    const base = new Color(ground).convertLinearToSRGB().toArray(), paper = sheet.paper = new Uint8Array(4 * width * height).fill(255);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) paper[4 * (y * width + x) + c] = base[c] * 255 * (.94 + .06 * y / height);
  }
  const glass = new Uint8Array(sheet.paper.length), reflector = new Uint8Array(sheet.paper.length);
  for (let at = 0; at < glass.length; at += 4) glass.set(dye, at);
  const shift = round(.16 * scale) - round(.2 * scale) * width, sheets = [glass, reflector].map(data => {
    const texture = new DataTexture(data, width, height);
    texture.colorSpace = SRGBColorSpace;
    texture.magFilter = texture.minFilter = LinearFilter;
    return texture;
  });
  function draw(now, next) {
    if (next) state = { ...state, ...next };
    const on = new Set(dark(now, state));
    reflector.set(sheet.paper);
    for (let at = 3; at < glass.length; at += 4) glass[at] = 0;
    for (const [i, { pixels, cover, ghost }] of list.entries()) {
      const lit = on.has(i), amount = 255 * (lit ? .94 : ghost);
      if (amount) for (let p = 0; p < pixels.length; p++) {
        const at = 4 * pixels[p], below = at + 4 * shift;
        glass[at + 3] = max(glass[at + 3], amount * cover[p]);
        if (lit && below >= 0 && below < reflector.length) for (let c = 0; c < 3; c++) reflector[below + c] += (dye[c] - reflector[below + c]) * .14 * cover[p];
      }
    }
    for (const texture of sheets) texture.needsUpdate = true;
  }
  return { sheets, draw };
}

// Day and date above the time, with the seconds small beside the minutes.
const slimWindow = [19.5, 10.1];
function slimPlan({ figure, box, word }) {
  const big = [1, 4.15, 8.25, 11.4].map(x => figure(x, 1, 2.6, 5, .62)), small = [14.75, 16.95].map(x => figure(x, 1, 1.9, 3.5, .46));
  const date = [15.25, 17.2].map(x => figure(x, 7, 1.5, 2.3, .35)), colon = [2.35, 4.25].map(y => box(7.22, y, 7.84, y + .62));
  // PM and 24H share a place.
  const marks = { big, small, date, days: weekdays.map(name => word(name, 1, 7, 2.3, .38)), mode: [word('PM', 12.4, 7.95, .9, .16), word('24H', 12.05, 7.95, .9, .16)],
    alarm: word('ALM', 6.5, 7.95, .9, .16, .05), signal: word('SIG', 9.55, 7.95, .9, .16, .05) };
  return (now, state) => [...told(marks, now, state), ...colon];
}

// ------------------------------------------------------------------ fit

const first = -32, step = 5.5, compass = range(count, i => [cos(tau * i / count), sin(tau * i / count)]), top = count / 4;
// Measure the forearm about the socket. `a` runs along the arm towards the
// hand; direction i turns from 12 o'clock over the back of the wrist.
// `cuff` is how far a sleeve comes down the arm.
function measure(surfaces, side) {
  const skin = surfaces.filter(surface => surface.material === contract.asset.materials.skin);
  let cuff = -Infinity;
  for (const { vertices, material } of surfaces) {
    if (/^Garment_(top|outerwear)$/.test(material)) for (const p of vertices) if (p.y < 30 && hypot(p.x, p.z) < 60) cuff = max(cuff, p.y);
  }
  const rows = range(9, k => {
    const loop = section(skin, first + k * step, 2, 0)();
    return compass.map(([c, s]) => max(...loop.map(p => -p.z * c - side * p.x * s)));
  });
  const support = (i, a) => {
    const k = clamp((a - first) / step, 0, rows.length - 1.001), row = floor(k);
    return lerp(rows[row][i], rows[row + 1][i], k - row);
  };
  // The cone that encloses a band of skin: its reach at `a` and its slope towards the hand.
  const cone = (i, a, width) => {
    const slope = (support(i, a + width / 2) - support(i, a - width / 2)) / width;
    return { slope, reach: max(...range(5, k => (k / 4 - .5) * width).map(d => support(i, a + d) - slope * d)) };
  };
  return { support, cone, cuff };
}

// Set a flat case back, `half` long, down on the back of the wrist. It leans
// with the taper of the forearm and keeps clear of a sleeve.
function seat({ support, cuff }, side, rest, reach, half) {
  const a = min(max(rest, cuff + reach + 1.2), 6), slope = (support(top, a + half) - support(top, a - half)) / (2 * half);
  const base = max(...range(9, k => (k / 4 - 1) * half).map(d => support(top, a + d) - slope * d)) + .3;
  const matrix = new Matrix4().makeRotationY(-atan(side * slope)).setPosition(side * a, 0, base);
  return { a, matrix, lean: side * slope, set: shapes => shapes.map(shape => shape.applyMatrix4(matrix)) };
}

function hull(points) {
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const turn = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = list => {
    const chain = [];
    for (const p of list) {
      while (chain.length > 1 && turn(chain.at(-2), chain.at(-1), p) <= 0) chain.pop();
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

// The taut path of a strap `width` wide: from the 6 o'clock end of the case,
// under the wrist, to the 12 o'clock end. `ends` are those two places as
// [y, z]. In flat coordinates x runs along the path, y across it towards
// 3 o'clock and z away from the skin. A bracelet leaves the case level for
// the length `lead` of its end links.
function wrap(wrist, side, { a, lean }, width, clearance, ends, lead = 0) {
  const fits = range(count, i => wrist.cone(i, a, width));
  const corners = fits.map(({ reach }, i) => {
    const j = (i + 1) % count, [c1, s1] = compass[i], [c2, s2] = compass[j], r1 = reach + clearance, r2 = fits[j].reach + clearance;
    const det = c1 * s2 - s1 * c2;
    return [(r1 * s2 - r2 * s1) / det, (r2 * c1 - r1 * c2) / det];
  });
  const turns = ends.map(([y, z]) => [y + Math.sign(y) * lead, z]), taut = hull([...corners, ...turns]), line = [];
  const run = (p, q, pieces) => { for (let k = 0; k < pieces; k++) line.push(point(side * a, lerp(p[0], q[0], k / pieces), lerp(p[1], q[1], k / pieces))); };
  if (lead) run(ends[0], turns[0], 2);
  for (let i = taut.indexOf(turns[0]); taut[i] !== turns[1]; i = (i + 1) % taut.length) {
    const p = taut[i], q = taut[(i + 1) % taut.length];
    run(p, q, max(1, ceil(hypot(q[0] - p[0], q[1] - p[1]) / 2.5)));
  }
  run(turns[1], ends[1], lead ? 2 : 1);
  if (lead) run(ends[1], ends[1], 1);
  const curve = new CatmullRomCurve3(line, false, 'centripetal');
  curve.arcLengthDivisions = 900;
  const length = curve.getLength(), steps = ceil(length / .4);
  const stations = range(steps + 1, i => {
    const t = curve.getTangentAt(i / steps), n = point(0, t.z, -t.y).normalize();
    const k = MathUtils.euclideanModulo(atan2(n.z, n.y) / tau, 1) * count, slope = lerp(fits[floor(k) % count].slope, fits[ceil(k) % count].slope, k % 1);
    // Follow the taper of the arm, and the lean of the case beside it.
    const near = smoothstep(min(i, steps - i) * length / steps, 2, 16);
    const u = point(1, 0, lean * (1 - near)).addScaledVector(n, side * slope * near);
    u.addScaledVector(t, -u.dot(t)).normalize();
    return { p: curve.getPointAt(i / steps), t, u, n: t.clone().cross(u) };
  });
  const at = s => {
    const k = clamp(s / length, 0, 1) * steps, i = min(floor(k), steps - 1), a0 = stations[i], b0 = stations[i + 1];
    const mix = key => a0[key].clone().lerp(b0[key], k - i);
    return { p: mix('p'), t: mix('t').normalize(), u: mix('u').normalize(), n: mix('n').normalize() };
  };
  const map = ({ x, y, z }) => {
    const f = at(x);
    return f.p.addScaledVector(f.t, x - clamp(x, 0, length)).addScaledVector(f.u, y).addScaledVector(f.n, z);
  };
  return {
    length, map,
    // Curve a flat shape with the path.
    bend(shape) {
      const { position } = shape.attributes, p = new Vector3();
      for (let i = 0; i < position.count; i++) position.setXYZ(i, ...map(p.fromBufferAttribute(position, i)).toArray());
      shape.computeVertexNormals();
      return shape;
    },
  };
}

// ------------------------------------------------------------------ resin straps

// Places along a path: `pace` apart, and closer inside the `zones` [from, to, pace].
function stops(from, to, pace, zones) {
  const list = [from];
  for (let s = from; s < to - 1e-6;) {
    const zone = zones.find(([a, b]) => s >= a - 1e-6 && s < b - 1e-6);
    list.push(s = min(to, s + (zone ? zone[2] : pace)));
  }
  return list;
}

// A moulded strap with a pin buckle. The 6 o'clock piece carries the holes:
// it runs under the far side of the buckle, up through the frame, and over
// the 12 o'clock piece inside the keeper. `rows` are the rows of holes
// across the strap, one for each prong. At the case each piece swells into
// a shoulder, half `flare` wide and `high` thick, that fills the end of the
// case; the ribs begin where it has thinned, `reach` along.
function buckled(path, tier, { wide, narrow, thick, thin, ribs, flare, high, reach = 7, rib = .32, rows = [0], pitch = 5, spare = 4, holes = 9, tail = 30, loop = 4.4 }) {
  const { length } = path, bar = length / 2 + 3, far = bar - 5.6, tip = bar + tail, fine = tier > 1, start = reach + .4;
  const near = s => min(s, length - s), shoulder = s => 1 - smoothstep(near(s), .32 * reach, reach);
  const taper = s => lerp(lerp(wide, narrow, smoothstep(near(s), 3, 30)), flare, shoulder(s));
  const depth = s => lerp(lerp(thick, thin, smoothstep(near(s), 2, 14)), high, shoulder(s));
  const lift = s => (thin + .22) * smoothstep(s, bar - 4.6, bar - .6);
  // The free end is rounded off.
  const half = (s, free) => free && s > tip - 7 ? max(.3, taper(bar) * sqrt(max(0, 1 - ((s - tip + 7) / 7) ** 2.2))) : taper(free ? min(s, bar) : s);
  const ridges = tier ? range(ribs, k => start + 1.75 * k).flatMap(s => [s, length - s]) : [];
  const pits = tier ? range(holes, k => bar - 2.4 + (k - spare) * pitch).filter(s => s > 12 && s < tip - 5) : [];
  const inner = [...new Set(rows.flatMap(y => [-1.55, -1.2, -.6, 0, .6, 1.2, 1.55].map(d => y + d)))].sort((p, q) => p - q);
  const outer = [.5, .8, .9, .96, 1].filter(f => f * narrow > inner.at(-1) + .4);
  const lanes = h => tier ? [...outer.map(f => -f * h).reverse(), ...inner.map(y => y * min(1, h / narrow)), ...outer.map(f => f * h)] : [-1, -.9, 0, .9, 1].map(f => f * h);
  const piece = (from, to, under, holed) => {
    const fineRibs = fine ? .18 : .45, zones = [
      ...(tier ? [[0, start + 1.75 * ribs, fineRibs], [length - start - 1.75 * ribs, length, fineRibs]] : []),
      ...(holed && pits.length ? [[pits[0] - 1.7, pits.at(-1) + 1.7, fine ? .25 : .6]] : []), ...(holed ? [[tip - 7, tip, tier ? .5 : 1.4]] : []),
    ];
    return path.bend(loft(stops(from, to, [4, 2.2, 1.2][tier], zones).map(s => {
      const h = half(s, holed), base = holed ? depth(min(s, bar)) : depth(s), ridge = rib * ridges.reduce((most, r) => max(most, 1 - smoothstep(abs(s - r), .3, .55)), 0);
      const over = lanes(h).map(y => {
        const f = abs(y) / h, edge = f < .8 ? 1 : .45 + .55 * sqrt(max(0, 1 - ((f - .8) / .2) ** 2));
        const pit = holed ? pits.reduce((most, c) => max(most, ...rows.map(row =>
          1 - smoothstep((((s - c) / 1.05) ** 4 + ((y - row) / 1.25) ** 4) ** .25, .86, 1.12))), 0) : 0;
        return point(s, y, under(s) + base * edge * (1 - .86 * pit) + ridge * (1 - smoothstep(f, .82, .98)));
      });
      const foot = max(h * .6, h - .35);
      return [...over, point(s, foot, under(s)), point(s, -foot, under(s))];
    }), { crease: 42 }));
  };
  const resin = [piece(0, tip, lift, true), piece(bar - 1, length, () => 0, false)];
  // The keeper holds the free end down on the other piece.
  const at = bar + 13, room = thin * 2 + .22, ring = outline(taper(at) + .3, room / 2 + .1, 1, 1, { k: fine ? 4 : 2, round: 1, at: [0, room / 2 + .1] });
  const cut = [[-loop / 2, .12], [-loop / 2 + .3, .95], [loop / 2 - .3, .95], [loop / 2, .12], [loop / 2, 0], [-loop / 2, 0]];
  resin.push(path.bend(loft(ring.map(([y, z], i) => {
    const [py, pz] = ring.at(i - 1), [qy, qz] = ring[(i + 1) % ring.length], l = hypot(qy - py, qz - pz), ny = (qz - pz) / l, nz = -(qy - py) / l;
    return cut.map(([x, out]) => point(at + x, y + ny * out, z + nz * min(out, nz < -.3 ? .45 : out)));
  }), { closed: true, crease: 50 })));
  // Frame, bar and one prong for every row of holes.
  const span = taper(bar) + 1.35, low = thin / 2, crest = lift(far) + thin + .85, rise = s => lerp(low, crest, (bar - s) / (bar - far));
  const frame = outline((bar - far) / 2, span, 1.4, 1.4, { k: 3, round: 1, sides: [3, 1, 3, 1], at: [(bar + far) / 2, 0] });
  const steel = [tube(frame.map(([s, y]) => path.map(point(s, y, rise(s)))), .72, true)];
  for (const row of rows) {
    steel.push(tube([[bar + .2, low + .1], [bar - 1.2, lift(bar - 2.4) + thin + .5], [bar - 2.6, lift(bar - 2.4) + thin + .75], [far + .6, crest + .95], [far - .9, crest + .8]]
      .map(([s, z]) => path.map(point(s, row, z))), .58));
  }
  return { resin, steel, bar };
}

// A bracelet of folded steel links, every one drawn whole, with a sliding
// clasp under the wrist: a sleeve that grips the links beside a hinged cover.
const pitch = 4.45;
function folded(path, tier, { half = 9, thick = 2.2 } = {}) {
  const { length } = path, fine = tier > 1, k = [1, 2, 4][tier], middle = length / 2 + 2;
  // The links share out the whole length between the ends of the case.
  const n = round(length / pitch), fit = length / n, bar = outline(fit / 2 - .13, thick / 2, .8, .8, { k, round: 1 });
  const slice = (s, y, f) => bar.map(([ds, dz]) => point(s + ds * f, y, thick / 2 + dz * f));
  // The open ends show the fold of the strip each link is rolled from.
  const ends = tier ? [[.5, .5], [0, .56], [0, .92], [.14, 1]] : [[0, .92], [.14, 1]];
  const links = [], joints = [];
  for (let i = 0; i < n; i++) {
    const s = fit * (i + .5), under = abs(s - middle) < 10.4;
    if (!under) {
      links.push(path.bend(planar(loft([...ends.map(([inset, f]) => slice(s, -half + inset, f)), ...ends.map(([inset, f]) => slice(s, half - inset, f)).reverse()], { crease: 50 }), 7)));
    }
    if (i && !(under && abs(s - fit - middle) < 10.4)) {
      joints.push(path.bend(planar(loft([-1, 1].map(v => level(outline(1.5, .5, .45, .45, { k, round: 1, at: [s - fit / 2, .95] }), 0).map(p => point(p.x, v * (half - 1.5), p.y)))), 7)));
    }
  }
  // Cross-sections of the clasp run across the bracelet: [y, z] outlines along s.
  // They follow the curve of the wrist, as a sprung clasp does.
  const arch = (w, low, high, places) => path.bend(loft(places.flatMap(([s, f], i) => {
    const [next] = places[i + 1] ?? [s], pieces = max(1, ceil((next - s) / 1.5));
    return range(pieces, j => [lerp(s, next, j / pieces), f]);
  }).map(([s, f]) => outline(w * (.5 + f / 2), (high - low) / 2 * f, .9, .9, { k: k + 1, round: 1, at: [0, (low + high) / 2] }).map(([y, z]) => point(s, y, z))), { crease: 50 }));
  const from = middle - 11, to = middle + 11;
  const clasp = [
    arch(half + .55, .15, 3.5, [[from, .82], [from + .5, 1], [to - .5, 1], [to, .82]]),
    // The lip that lifts the cover, and the bar it hinges on.
    arch(4.2, 2.5, 3.25, [[to - .4, 1], [to + 1.5, 1], [to + 1.9, .7]]),
    tube([-1, 1].map(v => path.map(point(from - .4, v * (half + .9), 1.6))), .75),
    // The sleeve slides along the links; its lever locks it in place.
    arch(half + .75, -.1, thick + .75, [[from - 8.2, .9], [from - 7.9, 1], [from - 1.6, 1], [from - 1.3, .9]]),
    arch(half - 2.6, thick + .6, thick + 1.35, [[from - 7.2, .85], [from - 6.9, 1], [from - 3.1, 1], [from - 2.4, .55]]),
  ];
  if (tier) clasp.push(tube([-1, 1].map(v => path.map(point(from - 7.3, v * (half - 1.2), thick + .95))), .5));
  return { links: [...links, ...joints], clasp };
}

// ------------------------------------------------------------------ slim watches

const steel = '#b9bec4', tiers = { simple: 0, fitted: 1, fine: 2 };
const lens = { kind: 'lens', transparent: true, opacity: .1, depthWrite: false };
const printed = { colors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
const black = '#0c0d0f', pale = '#d6d9d6';

// Put a display w by h about (x, y) under its crystal, the liquid crystal
// at height z over its reflector, and let it tell a new time.
function show(finish, set, key, [w, h], [x, y], z, tier, plan, options) {
  const { sheets: [glass, reflector], draw } = display(key, w, h, tier > 1 ? 52 : 27, plan, { ...readings, ...options.readings });
  draw(clock(options.time));
  const sheet = level => set([panel(x - w / 2 - margin, y - h / 2 - margin, x + w / 2 + margin, y + h / 2 + margin, level)]);
  finish('reflector', '#ffffff', sheet(z - .42), 0, .5, { uv: true, map: reflector });
  const mesh = finish('display', '#ffffff', sheet(z), 0, .3, { uv: true, map: glass, transparent: true, depthWrite: false });
  mesh.castShadow = false;
  mesh.renderOrder = 1;
  mesh.userData.setTime = draw;
}
// The ends of the two pins that hold a strap, showing in the flanks at (±x, ±y, z).
const pins = (x, y, z, r, tier) => [-1, 1].flatMap(u => [-1, 1].map(v =>
  loft([[-.8, 1], [.18, 1], [.28, .72]].map(([h, f]) => level(pill(r * f, r * f, tier > 1 ? 6 : 3), h))).rotateY(u * tau / 4).translate(u * x, v * y, z)));
const back = (a, b, cut, tier) => [
  loft([[.45, 0], [0, .35], [0, .75]].map(([inset, z]) => level(outline(a - inset, b - inset, cut, cut), z))),
  ...(tier ? [-1, 1].flatMap(u => [-1, 1].map(v =>
    loft([level(pill(.95, .95), -.1), level(pill(1.1, 1.1), .05), level(pill(1.1, 1.1), .3)]).translate(u * (a - 3.1), v * (b - 2.9), 0))) : []),
];

// A slim case: a long octagon half sizes a by b with sloping ends, a raised
// rim around a flat crystal and three steel pushers in pockets in its
// flanks. `dress` finishes the shell and the rim; `prints` are the marks on
// the plate around the display. `lugs` are more shapes of the shell and
// `pin` is where the ends of the strap pins show.
function slim({ side, options, tier, wrist, finish }, { a, b, cx, cy, drop, tuck, dress, prints, lugs = [], pin }) {
  const fine = tier > 1, place = seat(wrist, side, -8, a + .5, a), { set } = place;
  const flank = tier ? ceil(2 * (b - cy) / (fine ? .3 : .75)) : 1, sides = [flank, 1, flank, 1];
  const body = (inset, z) => level(outline(a - inset, b - inset, cx - .5 * inset, cy - .5 * inset, { sides }), z);
  const frame = (inset, z, split = sides) => level(outline(a - 1.6 - inset, b - 5.4 - inset, 4.2 - .5 * inset, 4.2 - .5 * inset, { sides: split }), z);
  const glass = (inset, z, split) => level(outline(13.3 - inset, 12 - inset, 3.4 - .5 * inset, 3.4 - .5 * inset, { sides: split }), z);
  // The ends slope down from the rim to the strap.
  const hood = z => (x, y) => z - max(0, z - 2.6) * drop * clamp((abs(y) - (b - cy)) / cy, 0, 1);
  // Each pusher sits in a pocket in the flank.
  const pushers = [[-1, 6.6], [-1, -6.6], [1, -6.6]];
  const carve = ring => {
    for (const p of ring) for (const [at, y] of pushers) if (p.x * at > a - .01) {
      const reach = hypot(max(abs(p.y - y) - 1.75, 0), p.z - 3.4) - 1.25;
      p.x -= at * .62 * (1 - smoothstep(reach, -.2, .16));
    }
    return ring;
  };
  const walls = tier ? ceil(4.3 / (fine ? .3 : .75)) : 1, plain = [1, 1, 1, 1];
  const shell = loft([
    body(.5, .7), ...range(walls + 1, i => carve(body(0, hood(1.2 + 4.3 * i / walls)))), body(.55, hood(6.05)),
    glass(0, 6.05, sides), glass(0, 4.4, sides),
  ]);
  // The rim stands on the case as a part of its own: chamfered outside, and
  // inside sloping down to the rebate that seats the crystal.
  const rim = loft([frame(0, 6, plain), frame(0, 7.3, plain), frame(.35, 7.65, plain), glass(-.55, 7.65), glass(-.05, 7.25), glass(-.05, 6)], { closed: true });
  dress(set([shell, ...lugs]), set([planar(rim, 7, true)]));
  const push = ([at, y]) => loft([[1.9, .85, -.8], [1.9, .85, .28], [1.62, .57, .52]].map(([l, r, h]) => level(pill(r, l, fine ? 6 : 3), h)))
    .rotateY(at * tau / 4).translate(at * (a - .12), y, 3.4);
  finish('steel', steel, set([...back(a - .8, b - 4.6, 4, tier), ...pushers.map(push), ...pins(...pin, .55, tier)]), .92, .3);

  // Under the crystal lies the printed plate, and through its window, deeper, the display.
  const window = (inset, z) => level(outline(10.2 - inset, 5.5 - inset, .9 - .5 * inset, .9 - .5 * inset, { at: [0, -.8] }), z);
  finish('face', black, set([loft([glass(0, 6.1), window(0, 6.1), window(.15, 5.88)], { caps: false, open: true })]), 0, .32);
  const line = (inset, width, color) => tint(border(outline(13.3 - inset, 12 - inset, 3.4 - .5 * inset),
    outline(13.3 - inset - width, 12 - inset - width, 3.4 - .5 * (inset + width)), 6.13), color);
  finish('print', '#ffffff', set(prints(6.13, line)), 0, .45, printed);
  show(finish, set, 'slim', slimWindow, [0, -.8], 5.5, tier, slimPlan, options);
  const crystal = finish('crystal', '#ffffff', set([loft([glass(.05, 6.3), glass(.05, 7.13), glass(.17, 7.25)])]), 0, .03, lens);
  crystal.castShadow = false;
  crystal.renderOrder = 2;
  return { place, ends: [-1, 1].map(v => point(0, v * (b - tuck), 1).applyMatrix4(place.matrix)).map(p => [p.y, p.z]) };
}
const around = (color, z) => tint(border(outline(10.75, 6.05, 1.1, 1.1, { at: [0, -.8] }), outline(10.62, 5.92, 1.05, 1.05, { at: [0, -.8] }), z), color);

// The slim black resin everyday watch on its ribbed strap.
function everyday(ctx) {
  const { side, options, tier, wrist, finish } = ctx, resin = options.color ?? '#101113', blue = '#4f86d8', amber = '#e2a43a';
  const { place, ends } = slim(ctx, {
    a: 16.6, b: 19.1, cx: 5.4, cy: 7.6, drop: .58, tuck: 1.3, pin: [12.55, 17.1, 2.5],
    dress: (shell, rim) => finish('case', resin, [...shell, ...rim], 0, .46),
    prints: (z, line) => [line(.95, .2, blue), around(pale, z), ...(tier ? [
      tint(legend('QUARTZ', 1.5, .3, -9.6, 8.1, z), pale), tint(legend('LC-19', .95, .15, 9.6, 8.3, z, 1), blue),
      tint(legend('LIGHT', .8, .13, -9.9, 5.75, z), blue), tint(legend('ALARM CHRONOGRAPH', .8, .13, 9.9, 5.75, z, 1), amber),
      tint(legend('MODE', .8, .13, -9.9, -8.55, z), blue), tint(legend('WATER', .82, .14, -1.05, -8.55, z, 1), pale),
      tint(legend('RESIST', .82, .14, 1.05, -8.55, z), pale), tint(legend('ALARM', .8, .13, 9.9, -8.55, z, 1), amber),
      tint(border(outline(.55, .62, .12), outline(.01, .01, 0), z).translate(0, -8.14, 0), '#d8452f'),
    ] : [])],
  });
  const strap = buckled(wrap(wrist, side, place, 18, 1.2, ends), tier, { wide: 9, narrow: 8, thick: 2.5, thin: 1.9, ribs: 5, flare: 10.4, high: 3.05 });
  finish('strap', resin, strap.resin, 0, .58);
  finish('buckle', steel, strap.steel, .92, .28);
}

// The retro steel-tone watch: a chrome case with a brushed rim on a bracelet of folded links.
function retro(ctx) {
  const { side, options, tier, wrist, finish } = ctx, metal = options.color ?? '#cfd3d7', sky = '#8fb6e6', gilt = '#d9b25a';
  // Two horns at each end hold the pin of the bracelet, whose first link lies between them.
  const horn = [[17.7, 1.25], [20.5, 1.25], [21, 1.75], [21, 2.6], [20.2, 3.4], [17.7, 4.2]];
  const lugs = [-1, 1].flatMap(u => [-1, 1].map(v => loft([[9.4, .78], [9.62, 1], [11.58, 1], [11.8, .78]]
    .map(([x, f]) => horn.map(([y, z]) => point(u * x, v * lerp(19.3, y, f), lerp(2.6, z, f)))))));
  const { place, ends } = slim(ctx, {
    a: 16, b: 18.4, cx: 4.2, cy: 5.4, drop: .42, tuck: .7, lugs, pin: [11.72, 19.6, 2.3],
    dress(shell, rim) {
      finish('case', metal, shell, 1, .07);
      finish('rim', metal, rim, 1, 1, brushed());
    },
    prints: (z, line) => [line(.8, .1, pale), line(1.15, .1, pale), around(sky, z),
      // Fine rules run across the plate above and below the display.
      ...[6.35, 6.7, 7.05, -8.4, -8.75].map(y => tint(border(outline(11.2, .045, 0, 0, { at: [0, y] }), outline(.01, .01, 0, 0, { at: [0, y] }), z), sky)),
      ...(tier ? [
        tint(legend('QUARTZ', 1.35, .27, -9.8, 8.35, z), pale), tint(legend('ALARM CHRONO', .78, .13, 9.8, 8.55, z, 1), gilt),
        tint(legend('LIGHT', .72, .12, -9.8, 5.1, z), pale), tint(legend('LC-58', .72, .12, 9.8, 5.1, z, 1), pale),
        tint(legend('MODE', .72, .12, -9.8, -7.75, z), pale), tint(legend('WATER RESIST', .72, .12, 0, -9.95, z, 0), gilt),
        tint(legend('ALARM ON·OFF', .72, .12, 9.8, -7.75, z, 1), pale),
      ] : [])],
  });
  const band = folded(wrap(wrist, side, place, 18, .9, ends, pitch), tier);
  finish('bracelet', metal, band.links, 1, 1, brushed());
  finish('clasp', metal, band.clasp, 1, .16);
}

// ------------------------------------------------------------------ rugged watch

// A day in a box and the date above a rule, with large figures below.
const ruggedWindow = [20.6, 14.4];
function ruggedPlan({ figure, box, word }) {
  const big = [.8, 4.2, 8.5, 11.9].map(x => figure(x, 1.2, 2.8, 6.2, .7)), small = [15.3, 17.9].map(x => figure(x, 1.2, 2.2, 4.3, .5));
  const date = [15.5, 17.95].map(x => figure(x, 9.9, 1.95, 3.3, .44)), colon = [3.1, 5.2].map(y => box(7.4, y, 8.1, y + .7));
  const rule = [box(.7, 8.55, 19.9, 8.75), box(.7, 9.6, .9, 13.6), box(8.3, 9.6, 8.5, 13.6), box(.7, 9.6, 8.5, 9.8), box(.7, 13.4, 8.5, 13.6)];
  const marks = { big, small, date, days: weekdays.map(name => word(name, 2.5, 10.3, 2.6, .44)),
    mode: [word('PM', 9.9, 10.15, 1, .18, .065), word('24H', 9.9, 12.15, 1, .18, .065)],
    alarm: word('ALM', 12.3, 10.15, 1, .18, .065), signal: word('SIG', 12.8, 12.15, 1, .18, .065) };
  return (now, state) => [...told(marks, now, state), ...colon, ...rule];
}

// The square shock-resistant watch: a layered resin shell whose guards rise
// around four buttons, lettering in recessed panels, and a flat crystal sunk
// below the rim over a brick-patterned plate.
function rugged({ side, options, tier, wrist, finish }) {
  const fine = tier > 1, resin = options.color ?? '#0f1012', a = 20, b = 22.6, cx = 6.5, cy = 8.5, k = tier ? 3 : 1;
  const place = seat(wrist, side, -4, a + 1.6, a), { set } = place, pace = [99, .8, .32][tier];
  const sides = [ceil(2 * (b - cy) / pace), ceil(2 * (a - cx) / pace), ceil(2 * (b - cy) / pace), ceil(2 * (a - cx) / pace)];
  const ring = (ha, hb, cut, cutY, z, arc = 0) => level(outline(ha, hb, cut, cutY, { k, round: arc, sides }), z);
  const body = (inset, z) => ring(a - inset, b - inset, cx - .5 * inset, cy - .5 * inset, z);
  const upper = (inset, z) => ring(18.7 - inset, 21.5 - inset, 6.2 - .5 * inset, 8.2 - .5 * inset, z);
  const glass = (inset, z) => ring(13.6 - inset, 12.4 - inset, 2.4, 2.4, z, 1);
  const hood = z => (x, y) => z - max(0, z - 4) * .36 * clamp((abs(y) - (b - cy)) / cy, 0, 1);
  // Panels are sunk into the rim for the lettering: two long ones on the
  // sloping ends and one beside each button.
  const sunk = (x, y, [px, py, hx, hy]) => (1 - smoothstep(abs(x - px) - hx, -.15, .15)) * (1 - smoothstep(abs(y - py) - hy, -.15, .15));
  const panels = tier ? [[0, 17.3, 8.8, 1.7], [0, -17.3, 8.8, 1.7], ...[-1, 1].flatMap(u => [-1, 1].map(v => [u * 16.1, v * 6.6, 1.3, 4.3]))] : [];
  const slope = .17, top = (x, y) => 12.7 - slope * max(0, abs(y) - 13.4) - .4 * panels.reduce((most, panel) => max(most, sunk(x, y, panel)), 0);
  // A guard swells from the flank around each button, which sits in a pocket in it.
  const buttons = [-1, 1].flatMap(u => [-1, 1].map(v => [u, v * 9.5]));
  const carve = shape => {
    for (const p of shape) for (const [at, y] of buttons) if (p.x * at > a - .01) {
      const guard = (1 - smoothstep(abs(p.y - y), 3.5, 5.2)) * smoothstep(p.z, 2.4, 3.8) * (1 - smoothstep(p.z, 8.4, 9.7));
      const pocket = 1 - smoothstep(hypot(max(abs(p.y - y) - 1.5, 0), p.z - 6.2) - 1.75, -.22, .22);
      p.x += at * (1.4 * guard - 1.25 * pocket);
    }
    return shape;
  };
  const walls = tier ? ceil(7.9 / pace) : 2, across = [2, 6, 16][tier];
  const outer = upper(.55, 0), inner = glass(0, 0);
  const shell = loft([
    body(1, .8), ...range(walls + 1, i => carve(body(0, hood(1.8 + 7.9 * i / walls)))), body(.9, hood(10.3)),
    upper(0, hood(10.3)), upper(0, (x, y) => top(x, y) - .6),
    // The rim rises to a lip around the crystal.
    ...range(across + 1, i => outer.map((p, j) => p.clone().lerp(inner[j], i / across)).map(p => p.setZ(top(p.x, p.y) + .32 * smoothstep(i / across, .72, .82)))),
    glass(.3, 11), glass(.3, 8.3),
  ]);
  finish('case', resin, set([shell]), 0, .5);
  if (tier) {
    const tilt = atan(slope), deep = (x, y) => top(x, y) + .03;
    finish('paint', '#b9bcbb', set([
      legend('ALARM·CHRONO', 1.55, .31, 0, -.78, 0, 0).rotateX(-tilt).translate(0, 17.3, deep(0, 17.3)),
      legend('WR 200M', 1.7, .34, 0, -.85, 0, 0).rotateX(tilt).translate(0, -17.3, deep(0, -17.3)),
      ...[['ADJUST', -1, 1], ['MODE', -1, -1], ['LIGHT', 1, 1], ['START', 1, -1]].map(([text, u, v]) =>
        legend(text, 1.3, .25, 0, -.65, 0, 0).rotateZ(-u * tau / 4).translate(u * 16.1, v * 6.6, deep(u * 16.1, v * 6.6))),
    ]), 0, .55, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  const push = ([at, y]) => loft([[2.9, 1.45, -.9], [2.9, 1.45, 1.1], [2.5, 1.05, 1.42]].map(([l, r, h]) => level(pill(r, l, fine ? 6 : 3), h)))
    .rotateY(at * tau / 4).translate(at * (a - .2), y, 6.2);
  finish('steel', steel, set([...back(a - 1.3, b - 4.2, 5, tier), ...buttons.map(push), ...pins(15.1, 20.4, 3.6, .7, tier)]), .92, .3);

  // Under the crystal, bricks are printed on the plate around the window to the display.
  const pane = (inset, z) => level(outline(14 - inset, 12.8 - inset, 2.4, 2.4, { k: 4, round: 1 }), z);
  const window = (inset, z) => level(outline(10.7 - inset, 7.6 - inset, .8, .8, { k: 4, at: [0, -.9] }), z);
  finish('face', black, set([loft([pane(0, 9.9), window(0, 9.9), window(.15, 9.68)], { caps: false, open: true })]), 0, .32);
  const z = 9.93, bar = (x0, y0, x1, y1, color, lift = 0) => tint(border(outline((x1 - x0) / 2, (y1 - y0) / 2, 0, 0, { at: [(x0 + x1) / 2, (y0 + y1) / 2] }),
    outline(.001, .001, 0, 0, { at: [(x0 + x1) / 2, (y0 + y1) / 2] }), z + lift), color);
  const grey = '#8d9192', red = '#c9432e', prints = [
    tint(border(outline(11.25, 8.15, 1, 1, { at: [0, -.9] }), outline(11.1, 8, .95, .95, { at: [0, -.9] }), z), red),
    tint(border(outline(13.1, 11.9, 1.9, 1.9, { k: 4, round: 1 }), outline(12.96, 11.76, 1.8, 1.8, { k: 4, round: 1 }), z), pale),
  ];
  if (tier) {
    for (const [low, high] of [[7.75, 11.4], [-11.4, -9.55]]) {
      const rows = round((high - low) / .92), course = (high - low) / rows;
      for (let row = 0; row <= rows; row++) {
        prints.push(bar(-12.4, low + row * course - .04, 12.4, low + row * course + .04, grey));
        if (row < rows) for (let x = -12.4 + (row % 2 ? 1.25 : 0); x <= 12.4; x += 2.5) prints.push(bar(x - .04, low + row * course, x + .04, low + (row + 1) * course, grey));
      }
    }
    prints.push(
      bar(-7.2, 8.6, 7.2, 10.6, black, .015), tint(legend('DIGITAL QUARTZ', 1.05, .19, 0, 9.08, z + .03, 0), pale),
      bar(-7.6, -11, 7.6, -9.9, black, .015), tint(legend('WATER RESIST 20BAR', .68, .12, 0, -10.8, z + .03, 0), pale),
    );
  }
  finish('print', '#ffffff', set(prints), 0, .45, printed);
  show(finish, set, 'rugged', ruggedWindow, [0, -.9], 9.3, tier, ruggedPlan, options);
  const crystal = finish('crystal', '#ffffff', set([loft([pane(.1, 10.1), pane(.1, 10.86), pane(.25, 10.98)])]), 0, .02, lens);
  crystal.castShadow = false;
  crystal.renderOrder = 2;

  const ends = [-1, 1].map(v => point(0, v * (b - 1.5), 1.6).applyMatrix4(place.matrix)).map(p => [p.y, p.z]);
  const strap = buckled(wrap(wrist, side, place, 22, 1.2, ends), tier,
    { wide: 12, narrow: 10.5, thick: 3.3, thin: 2.5, ribs: 6, flare: 13.1, high: 5.3, reach: 9, rib: .45, rows: [-3.4, 3.4], pitch: 6, holes: 8, spare: 3, tail: 34, loop: 7 });
  finish('strap', resin, strap.resin, 0, .58);
  finish('buckle', steel, strap.steel, .92, .28);
}

const worn = (id, make) => part(id, ['wrist_l', 'wrist_r'], ({ surfaces, side, options, finish, figure }) => {
  const turn = new Matrix4().makeBasis(point(0, side, 0), point(0, 0, -1), point(-side, 0, 0));
  make({ side, options, tier: tiers[figure.detail.trim] ?? 1, wrist: measure(surfaces, side),
    finish: (name, color, shapes, ...rest) => finish(name, color, shapes.map(shape => shape.applyMatrix4(turn)), ...rest) });
}, { measure: dressedSurfaces, options: ['time', 'readings'] });

export const parts = {
  digital_watch: worn('digital_watch', everyday), steel_digital_watch: worn('steel_digital_watch', retro),
  rugged_digital_watch: worn('rugged_digital_watch', rugged),
};
// Two macros of a watch on the left arm, held out so that the display is
// square to the wearer's eye: the display from just above face on, where
// the crystal mirrors no light, and the 9 o'clock flank with its buttons
// and the strap on a bare forearm.
function views([raise, abduct, twist, flex], offset, [az, el], [az2, el2], height) {
  const pose = { surfaceY: 0, joints: { shoulder_l: { raise, abduct, twist }, elbow_l: { flex }, shoulder_r: { abduct: 12 }, elbow_r: { flex: 7 } } };
  const shot = { at: 'wrist_l', pose, outfit: 'long', offset, az, el, height };
  return { shot, shots: [shot, { ...shot, outfit: 'tee', az: az2, el: el2, height: height * 1.16 }] };
}
export const catalog = [
  { id: 'digital_watch', label: 'Everyday digital watch', group: 'wrist', family: 'male',
    ...views([102.9, 24.6, -74.4, 15.6], [-.011, .0214, -.0146], [-105.5, 72.7], [-139, 15.8], .053) },
  { id: 'steel_digital_watch', label: 'Retro steel digital watch', group: 'wrist', family: 'female',
    ...views([108.7, 38.3, -77.2, 19.4], [-.0125, .0164, -.017], [-113.6, 53.5], [-158, 26], .052) },
  { id: 'rugged_digital_watch', label: 'Shock-resistant digital watch', group: 'wrist', family: 'male',
    ...views([113.3, 33.3, -71.4, 34], [-.0126, .0205, -.0185], [-129.1, 56], [-173.8, 29.1], .066) },
];
