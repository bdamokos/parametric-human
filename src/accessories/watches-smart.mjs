// Smartwatches and fitness bands, keyed by library id, and their catalog
// entries. Each is built in the frame of its dial, in millimetres: X towards
// three o'clock, Y towards twelve and Z out of the glass. The case sits on a
// plane fitted to the back of the wrist, and the strap follows the measured
// outline from one end of the case to the other.
//
// A screen shows the time and date of `options.time` (see `clock` in the kit)
// and these `options.readings`, which setWatchTime(root, time, readings) can
// change later, one or several at a time:
//   heartRate  beats per minute, 64 unless given
//   steps      steps taken today; until given it follows the time of day
//   stepGoal   steps that fill the step scale, 10000 unless given
//   battery    charge in percent, 78 unless given
// Every face shows them all, with the weekday and day of the month; the
// analog face has the day alone in its window.
import {
  BufferGeometry, CatmullRomCurve3, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three';
import { clock, count, part, section, tau } from './kit.mjs';

const V = (x, y, z) => new Vector3(x, y, z);
const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const cases = { midnight: '#2b2e35', silver: '#d8d9da', graphite: '#4b4a4e', starlight: '#e4d9c8' };

// What each step spends: segments of a case corner and of its profile,
// crown teeth and points around the crown, strap spacing in millimetres,
// points on a strap edge and around half a hole, and the height of the screen
// picture in pixels. `fine` keeps the millimetre features: ports, seams, weave.
const tiers = {
  simple: { corner: 6, lower: 3, upper: 2, glass: 4, teeth: 0, around: 20, step: 5, edge: 2, hole: 0, pixels: 256, fine: false },
  fitted: { corner: 12, lower: 5, upper: 3, glass: 8, teeth: 32, around: 96, step: 2.2, edge: 4, hole: 4, pixels: 512, fine: true },
  fine: { corner: 32, lower: 12, upper: 6, glass: 20, teeth: 48, around: 288, step: .7, edge: 9, hole: 10, pixels: 1024, fine: true },
};

function solid(points, indices, uv) {
  const g = new BufferGeometry().setIndex(indices);
  g.setAttribute('position', new Float32BufferAttribute(points.flatMap(p => [p.x, p.y, p.z]), 3));
  if (uv) g.setAttribute('uv', new Float32BufferAttribute(points.flatMap(uv), 2));
  g.computeVertexNormals();
  return g;
}

// Quads between successive closed rings of equal length. Rings that run
// anticlockwise seen from outside, in order along the outward turn, face
// outwards. `start` and `end` close an end with a fan. Lofts that repeat a
// ring meet in a crisp edge.
function loft(rings, { start = false, end = false, uv } = {}) {
  const n = rings[0].length, points = rings.flat(), indices = [];
  for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n;
    indices.push(a, b, a + n, a + n, b, b + n);
  }
  const fan = (ring, flip) => {
    const centre = points.length, base = ring * n;
    points.push(rings[ring].reduce((sum, p) => sum.add(p), V(0, 0, 0)).divideScalar(n));
    for (let j = 0; j < n; j++) indices.push(centre, base + (flip ? j : (j + 1) % n), base + (flip ? (j + 1) % n : j));
  };
  if (start) fan(0, false);
  if (end) fan(rings.length - 1, true);
  return solid(points, indices, uv);
}

// A rounded rectangle whose corners ease in like a superellipse, so that a
// highlight runs around them without a kink where an arc would begin.
// `power` 1 gives plain arcs, and so a circle when the radius fills the box.
function squircle(a, b, r, m, z = 0, power = .8) {
  // Without straight sides the corners meet, and share their end points.
  const ring = [], ends = a - r > 1e-6 || b - r > 1e-6 ? m : m - 1;
  for (let q = 0; q < 4; q++) for (let k = 0; k <= ends; k++) {
    const t = k / m * tau / 4, c = r * Math.cos(t) ** power, s = r * Math.sin(t) ** power;
    const [x, y] = q % 2 ? [s, c] : [c, s];
    ring.push(V((q % 3 ? -1 : 1) * (a - r + x), (q < 2 ? 1 : -1) * (b - r + y), z));
  }
  return ring;
}
const circle = (r, n, z = 0) => Array.from({ length: n }, (_, j) => V(r * Math.cos(tau * j / n), r * Math.sin(tau * j / n), z));

// Turn a profile of [radius, height, knurled] about Z. Knurled rows alternate
// crest and groove `teeth` times around.
function turned(profile, n, teeth = 0, depth = 0) {
  const tooth = teeth && n / teeth;
  return loft(profile.map(([r, z, knurled]) => Array.from({ length: n }, (_, j) => {
    const radius = r - (knurled && tooth && j % tooth >= tooth / 2 ? depth : 0);
    return V(radius * Math.cos(tau * j / n), radius * Math.sin(tau * j / n), z);
  })), { end: true });
}

function mirrored(shape) {
  shape.scale(-1, 1, 1);
  const index = shape.index.array;
  for (let k = 0; k < index.length; k += 3) [index[k + 1], index[k + 2]] = [index[k + 2], index[k + 1]];
  shape.computeVertexNormals();
  return shape;
}

// Sweep a strap through `points`. `width`, `thick`, `lean` and `rise` (a
// shift off the wrist) are functions of the length run so far, `edge` the
// radius of its rounded sides and `sign` the side of the dial it leaves from. `holes` are { at, long, wide } ovals
// cut through it: the strap is made as two halves that part around each hole
// and share its wall. Returns the shape, its length and the frame at a length.
function sweep(points, { width, thick, edge, sign, lean = () => 0, rise = () => 0, holes = [], tier, tile = 1, blunt = false, from = 0, to = Infinity }) {
  const curve = new CatmullRomCurve3(points, false, 'centripetal');
  curve.arcLengthDivisions = 500;
  const length = curve.getLength(), last = Math.min(to, length), stops = [];
  const frame = at => {
    const u = clamp(at / length), p = curve.getPointAt(u), t = curve.getTangentAt(u);
    const turn = lean(at), n = V(sign * Math.cos(turn), 0, sign * Math.sin(turn)).cross(t).normalize();
    return { p: p.addScaledVector(n, rise(at)), t, n, e: t.clone().cross(n) };
  };
  const cut = tier.hole ? holes : [];
  const spans = Math.ceil((last - from) / tier.step);
  for (let i = 0; i <= spans; i++) {
    const at = from + (last - from) * i / spans;
    if (!cut.some(hole => Math.abs(at - hole.at) < hole.long / 2 + .15)) stops.push({ at, gap: 0 });
  }
  for (const hole of cut) for (let k = 0; k <= 2 * tier.hole; k++) {
    const turn = tau / 2 * k / (2 * tier.hole);
    stops.push({ at: hole.at - hole.long / 2 * Math.cos(turn), gap: hole.wide / 2 * Math.sin(turn) ** (hole.slot ? .3 : 1) });
  }
  stops.sort((a, b) => a.at - b.at);
  // Each half runs from the hole across the outer face, round the edge and
  // back along the inner face. A second point beside the hole keeps the
  // soft rim of its wall from shading the whole face.
  const row = tier.edge + 5, vertices = [], indices = [], uv = [];
  for (const { at, gap } of stops) {
    const { p, n, e } = frame(at), half = width(at) / 2, h = thick(at) / 2, r = Math.min(edge, half);
    for (const side of [1, -1]) for (let j = 0; j < row; j++) {
      const turn = tau / 4 - tau / 2 * clamp((j - 2) / tier.edge), flat = j < 2 || j > row - 3;
      const across = flat ? Math.min(gap + (j % (row - 1) ? .4 : 0), half - r) : half - r + r * Math.cos(turn);
      const up = j < 2 ? h : j > row - 3 ? -h : h * Math.sin(turn);
      vertices.push(p.clone().addScaledVector(e, side * across).addScaledVector(n, up));
      uv.push(sign * side * across / tile, at / tile);
    }
  }
  const quad = (a, b, c, d, flip) => flip ? indices.push(a, c, b, b, c, d) : indices.push(a, b, c, c, b, d);
  for (let i = 0; i + 1 < stops.length; i++) for (const half of [0, 1]) {
    const base = (2 * i + half) * row, next = base + 2 * row, walled = stops[i].gap > 0 || stops[i + 1].gap > 0;
    for (let j = 0; j < row - (walled ? 0 : 1); j++) {
      const k = (j + 1) % row;
      quad(base + j, base + k, next + j, next + k, half === 1);
    }
  }
  if (blunt) for (const [i, front] of [[0, false], [stops.length - 1, true]]) {
    const centre = vertices.length, { p } = frame(stops[i].at);
    vertices.push(p);
    uv.push(0, stops[i].at / tile);
    for (const half of [0, 1]) for (let j = 0; j + 1 < row; j++) {
      const a = (2 * i + half) * row + j;
      if (front === (half === 0)) indices.push(centre, a, a + 1);
      else indices.push(centre, a + 1, a);
    }
  }
  return { shape: solid(vertices, indices, (_, i) => [uv[2 * i], uv[2 * i + 1]]), length, frame, curve };
}

// The picture on a screen: anti-aliased shapes from their distance fields,
// in millimetres from the centre of the glass with Y up, on true black.
function painter(w, h, scale) {
  const data = new Uint8Array(4 * w * h);
  function fill(distance, [r, g, b], x0, y0, x1, y1) {
    const i0 = Math.max(0, Math.floor(x0 * scale + w / 2) - 1), i1 = Math.min(w - 1, Math.ceil(x1 * scale + w / 2) + 1);
    const j0 = Math.max(0, Math.floor(y0 * scale + h / 2) - 1), j1 = Math.min(h - 1, Math.ceil(y1 * scale + h / 2) + 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cover = clamp(.5 - scale * distance((i + .5 - w / 2) / scale, (j + .5 - h / 2) / scale));
      if (!cover) continue;
      const o = 4 * (j * w + i);
      data[o] += (r - data[o]) * cover;
      data[o + 1] += (g - data[o + 1]) * cover;
      data[o + 2] += (b - data[o + 2]) * cover;
    }
  }
  // A line of the given width through `points`, with round ends and joins.
  function stroke(points, width, color) {
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]), r = width / 2;
    fill((x, y) => {
      let best = Infinity;
      for (let k = 0; k < points.length - 1 || k === 0; k++) {
        const [ax, ay] = points[k], [bx, by] = points[k + 1] ?? points[k];
        const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
        const t = l ? clamp(((x - ax) * dx + (y - ay) * dy) / l) : 0;
        best = Math.min(best, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
      }
      return Math.sqrt(best) - r;
    }, color, Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r);
  }
  const disc = (x, y, r, color) => stroke([[x, y]], 2 * r, color);
  // Part of a circle, by angles clockwise from twelve as fractions of a turn.
  const arc = (x, y, r, from, to, width, color) => stroke(Array.from({ length: 49 }, (_, i) => {
    const turn = tau * (from + (to - from) * i / 48);
    return [x + r * Math.sin(turn), y + r * Math.cos(turn)];
  }), width, color);
  // Digits, colons and the capitals of the weekdays at the given cap height,
  // with `y` on the baseline.
  function text(string, x, y, height, color, align = .5, weight = .1) {
    const advance = c => (widths[c] ?? .78) * height;
    let left = x - align * ([...string].reduce((sum, c) => sum + advance(c), 0) - .22 * height);
    for (const c of string) {
      for (const line of glyphs[c] ?? []) {
        stroke(line.map(([gx, gy]) => [left + (gx + (shifts[c] ?? 0)) * height, y + gy * height]), (c === ':' ? 1.35 : 1) * weight * height, color);
      }
      left += advance(c);
    }
  }
  // A battery cell that fills from the left, `long` wide about (x, y).
  function cell(x, y, long, share, color) {
    const w = long / 2, h = long / 4;
    stroke([[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h], [x - w, y - h]], long / 15, color);
    stroke([[x + w + long / 9, y - h / 2.5], [x + w + long / 9, y + h / 2.5]], long / 11, color);
    stroke([[x - w + h * .8, y], [x - w + h * .8 + (long - h * 1.6) * share, y]], h * 1.05, share < .2 ? coral : sage);
  }
  const heart = (x, y, size, color) => {
    for (const side of [-1, 1]) stroke([[x + side * .27 * size, y + .2 * size], [x, y - .36 * size]], .5 * size, color);
  };
  return { data, w, h, stroke, disc, arc, text, heart, cell, clear: () => { for (let o = 0; o < data.length; o += 4) data.set([0, 0, 0, 255], o); } };
}

const bend = (cx, cy, rx, ry, from, to, n = 16) => Array.from({ length: n + 1 }, (_, i) => {
  const turn = (from + (to - from) * i / n) * tau / 360;
  return [cx + rx * Math.cos(turn), cy + ry * Math.sin(turn)];
});
const six = [[[.46, 1], [.25, .77], [.09, .55], [.01, .378], ...bend(.28, .3, .28, .3, 165, 525, 28).slice(1)]];
// Rounded numerals drawn as strokes in a box .56 wide and 1 high.
const glyphs = {
  0: [[...bend(.28, .72, .28, .28, 180, 0), ...bend(.28, .28, .28, .28, 0, -180), [0, .72]]],
  1: [[[.08, .78], [.34, 1], [.34, 0]]],
  2: [[...bend(.28, .72, .27, .28, 165, -38), [.02, 0], [.56, 0]]],
  3: [[...bend(.27, .745, .25, .255, 150, -90), ...bend(.27, .265, .28, .265, 90, -150)]],
  4: [[[.44, 0], [.44, 1], [0, .28], [.56, .28]]],
  5: [[[.5, 1], [.09, 1], [.05, .56], ...bend(.26, .31, .3, .31, 125, -150)]],
  6: six,
  7: [[[.02, 1], [.56, 1], [.2, 0]]],
  8: [bend(.28, .75, .235, .25, 0, 360, 24), bend(.28, .265, .275, .265, 0, 360, 24)],
  9: six.map(line => line.map(([x, y]) => [.56 - x, 1 - y])),
  ':': [[[.07, .26]], [[.07, .72]]],
  A: [[[0, 0], [.28, 1], [.56, 0]], [[.1, .32], [.46, .32]]],
  D: [[[.04, 0], [.04, 1], [.22, 1], ...bend(.22, .5, .32, .5, 90, -90), [.04, 0]]],
  E: [[[.5, 1], [.04, 1], [.04, 0], [.5, 0]], [[.04, .52], [.42, .52]]],
  F: [[[.5, 1], [.04, 1], [.04, 0]], [[.04, .52], [.42, .52]]],
  H: [[[.04, 0], [.04, 1]], [[.52, 0], [.52, 1]], [[.04, .52], [.52, .52]]],
  I: [[[.28, 0], [.28, 1]]],
  M: [[[.02, 0], [.02, 1], [.31, .3], [.6, 1], [.6, 0]]],
  N: [[[.04, 0], [.04, 1], [.52, 0], [.52, 1]]],
  R: [[[.04, 0], [.04, 1], [.28, 1], ...bend(.28, .74, .24, .26, 90, -90), [.04, .48]], [[.26, .48], [.52, 0]]],
  S: [[...bend(.28, .74, .24, .26, 30, 270), ...bend(.28, .26, .26, .26, 90, -150)]],
  T: [[[0, 1], [.56, 1]], [[.28, 1], [.28, 0]]],
  U: [[[.04, 1], [.04, .28], ...bend(.28, .28, .24, .28, 180, 360), [.52, 1]]],
  W: [[[0, 1], [.15, 0], [.31, .72], [.47, 0], [.62, 1]]],
};
glyphs.O = glyphs[0];
const widths = { ':': .36, 1: .58, I: .34, ' ': .42, M: .84, W: .86 }, shifts = { 1: -.1, I: -.21 };
const weekdays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const white = [246, 246, 248], grey = [112, 116, 124], dark = [44, 46, 52];
const sand = [226, 198, 152], sage = [142, 186, 156], coral = [236, 124, 98];
const two = n => String(Math.floor(n)).padStart(2, '0');
const whole = n => String(Math.max(0, Math.round(n)));
const date = time => weekdays[(time.weekday % 7 + 7) % 7] + ' ' + two(time.day);
// Steps for a watch that has not been told them: they grow through the day,
// so that a ticking watch stays plausible.
const strolled = time => Math.round(clamp((time.hours * 60 + time.minutes) / 1260) * 960) * 10;
const walked = read => clamp(read.steps / read.stepGoal), charge = read => clamp(read.battery / 100);
// The day's steps: the count over a scale of seven dots that fill with it.
function tally(p, x, y, read, k) {
  p.text(whole(read.steps), x, y + .2 * k, 2.1 * k, white, .5, .13);
  for (let i = 0; i < 7; i++) p.disc(x + (i - 3) * 1.02 * k, y - 1.7 * k, .34 * k, i < Math.round(7 * walked(read)) ? sage : dark);
}

// Faces draw the time and the readings. `k` scales a layout drawn for a
// glass 45 mm tall.
const faces = {
  // Large numerals, the date and seconds above, three complications below.
  digital(p, time, read, k) {
    p.text(two(time.hours) + ':' + two(time.minutes), 0, -3.4 * k, 9 * k, white, .5, .105);
    p.text(date(time), -12.6 * k, 10.9 * k, 2.7 * k, sand, 0, .125);
    p.stroke([[-12.5 * k, 9.5 * k], [-1.9 * k, 9.5 * k]], .3 * k, sand);
    p.text(':' + two(time.seconds), 12.6 * k, 10.9 * k, 2.7 * k, grey, 1, .125);
    tally(p, -9.6 * k, -11.9 * k, read, k);
    p.heart(0, -9.4 * k, 2.5 * k, coral);
    p.text(whole(read.heartRate), 0, -14.6 * k, 2.6 * k, white, .5, .13);
    p.arc(9.6 * k, -11.4 * k, 3.3 * k, 0, 1, .66 * k, dark);
    p.arc(9.6 * k, -11.4 * k, 3.3 * k, 0, charge(read), .66 * k, charge(read) < .2 ? coral : sage);
    p.text(whole(read.battery), 9.6 * k, -12.5 * k, (read.battery > 99.5 ? 1.7 : 2.2) * k, white, .5, .13);
  },
  // Drawn hands over hour markers, a date window at three, steps, pulse and
  // charge.
  analog(p, time, read, k) {
    const towards = (turn, r) => [r * Math.sin(turn) * k, r * Math.cos(turn) * k];
    for (let i = 0; i < 60; i++) {
      const turn = tau * i / 60, hour = i % 5 === 0;
      if (i === 15) continue;
      p.stroke([towards(turn, hour ? 12.3 : 14.2), towards(turn, 14.9)], (hour ? i % 15 ? .85 : 1.25 : .26) * k, hour ? white : grey);
    }
    p.stroke([[10.1 * k, 0], [13.7 * k, 0]], 4.1 * k, grey);
    p.stroke([[10.1 * k, 0], [13.7 * k, 0]], 3.6 * k, [0, 0, 0]);
    p.text(two(time.day), 11.9 * k, -1.2 * k, 2.4 * k, sand, .5, .13);
    tally(p, 0, 6.4 * k, read, k);
    p.cell(-9.3 * k, 0, 3.4 * k, charge(read), grey);
    p.heart(-1.9 * k, -6.4 * k, 1.9 * k, coral);
    p.text(whole(read.heartRate), 2.2 * k, -7.5 * k, 2.3 * k, white, .5, .13);
    for (const [turn, reach, width] of [[time.hour, 8.2, 1.5], [time.minute, 12.8, 1.15]]) {
      p.stroke([[0, 0], towards(turn, 2.6)], .5 * k, white);
      p.stroke([towards(turn, 2.6), towards(turn, reach)], width * k, white);
      p.stroke([towards(turn, 3.3), towards(turn, reach - .7)], .36 * width * k, dark);
    }
    p.stroke([towards(time.second + tau / 2, 3.2), towards(time.second, 14.2)], .3 * k, coral);
    p.disc(0, 0, .95 * k, coral);
    p.disc(0, 0, .36 * k, [0, 0, 0]);
  },
  // A round face: the time across the middle inside a ring of the day's steps.
  orbit(p, time, read, k) {
    p.arc(0, 0, 14.6 * k, 0, 1, .7 * k, dark);
    if (walked(read)) p.arc(0, 0, 14.6 * k, 0, walked(read), .7 * k, sage);
    p.text(two(time.hours) + ':' + two(time.minutes), 0, -3.1 * k, 7 * k, white, .5, .105);
    p.text(date(time), 0, 6.5 * k, 2.3 * k, sand, .5, .13);
    p.heart(-2.3 * k, -7.3 * k, 2 * k, coral);
    p.text(whole(read.heartRate), 2 * k, -8.4 * k, 2.4 * k, white, .5, .13);
    p.cell(0, -11.3 * k, 2.9 * k, charge(read), grey);
  },
  // Hours over minutes on a tall screen, with the date, pulse, charge and steps.
  stacked(p, time, read, k) {
    p.text(date(time), 0, 11.7 * k, 1.85 * k, grey, .5, .14);
    p.text(two(time.hours), 0, 2.9 * k, 7.4 * k, white, .5, .11);
    p.text(two(time.minutes), 0, -5.9 * k, 7.4 * k, sand, .5, .11);
    p.heart(-4.6 * k, -9.3 * k, 1.8 * k, coral);
    p.text(whole(read.heartRate), -1.3 * k, -10.3 * k, 2.1 * k, white, .5, .13);
    p.cell(3.7 * k, -9.3 * k, 2.7 * k, charge(read), grey);
    p.stroke([[-3.6 * k, -13 * k], [3.6 * k, -13 * k]], .62 * k, dark);
    if (walked(read)) p.stroke([[-3.6 * k, -13 * k], [(-3.6 + 7.2 * walked(read)) * k, -13 * k]], .62 * k, sage);
  },
};

// The weave of a Milanese loop, as a colour map that shades the gaps between
// the wires and a normal map: rows of slanted wire that lean left and right
// in turn. One tile is two rows.
function weave() {
  const n = 64, height = new Float32Array(n * n), colour = new Uint8Array(4 * n * n), normal = new Uint8Array(4 * n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = y / n * 2, rowAt = v % 1, lean = v < 1 ? 1 : -1;
    const q = ((x / n * 2 + lean * .55 * (rowAt - .5)) % 1 + 1) % 1;
    height[y * n + x] = Math.sqrt(Math.max(0, 1 - ((q - .5) / .44) ** 2)) * Math.sin(tau / 2 * rowAt) ** .6;
  }
  const at = (x, y) => height[(y + n) % n * n + (x + n) % n];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = 4 * (y * n + x), dx = (at(x + 1, y) - at(x - 1, y)) * 2.4, dy = (at(x, y + 1) - at(x, y - 1)) * 2.4;
    const l = Math.hypot(dx, dy, 1), shade = 96 + 159 * at(x, y) ** .7;
    normal.set([127.5 - 127.5 * dx / l, 127.5 - 127.5 * dy / l, 127.5 + 127.5 / l, 255], o);
    colour.set([shade, shade, shade, 255], o);
  }
  return [colour, normal].map((data, i) => {
    const texture = new DataTexture(data, n, n);
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    if (!i) texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  });
}

// One wrist computer. `spec` gives the case: half width `a` and half height
// `b` of its outline with corner radius `r`, the profile below (`below`, in by
// `tuck`) and above (`above`, in by `dome`) its widest line, the glass seam
// as a share of the upper curve, the sensor `bump` and the strap.
function device({ surfaces, side, options, finish, figure }, spec) {
  const tier = tiers[figure.detail.trim], y0 = -4.5, clear = .9;
  const { strap = spec.straps[0], face = spec.faces[0], metal = spec.metal } = options;
  if (!spec.straps.includes(strap) || !spec.faces.includes(face)) throw new RangeError('Unknown strap or face for this watch');
  const steel = metal === 'steel', tone = cases[options.case ?? spec.tone] ?? options.case;
  const thick = strap === 'milanese' ? 1.1 : spec.band[2];

  // The wrist where the strap goes round it, in dial coordinates and sorted
  // by the turn from the back of the wrist towards twelve.
  const cut = section(surfaces, y0, spec.band[0], clear), flat = p => V(0, -p.z, -side * p.x);
  const inner = cut(0).map(flat), outer = cut(1).map(flat);
  const ys = inner.map(p => p.y), middle = (Math.max(...ys) + Math.min(...ys)) / 2, wide = Math.max(...ys) - Math.min(...ys);
  const rim = inner.map((p, i) => ({ p: p.setY(p.y - middle), grow: outer[i].setY(outer[i].y - middle).sub(p) }))
    .map(point => ({ ...point, turn: Math.atan2(point.p.y, point.p.z) })).sort((a, b) => a.turn - b.turn);
  const wrap = turn => turn - tau * Math.round(turn / tau);
  function around(turn, out) {
    turn = wrap(turn);
    const k = Math.max(0, rim.findIndex(point => point.turn > turn)), next = rim[k], last = rim[(k + count - 1) % count];
    const span = (next.turn - last.turn + tau) % tau || 1, t = (turn - last.turn + tau) % tau / span;
    return last.p.clone().lerp(next.p, t).addScaledVector(last.grow.clone().lerp(next.grow, t), out);
  }

  // A larger case for a wider wrist, unless `size` (its height in mm) asks.
  const scale = (options.size ?? (wide > spec.wide ? spec.sizes[1] : spec.sizes[0])) / spec.sizes[1];
  const a = spec.a * scale, b = spec.b * scale, r = spec.r * scale, { bump, below, tuck, above, dome, seam } = spec;
  const widest = bump + below, top = widest + above, bandWidth = spec.band[0] * scale;
  // How far the flank stands in from the outline at a height.
  const curve = (run, rise, z) => run * (1 - Math.sqrt(Math.max(0, 1 - (z / rise) ** 2)));
  const inset = z => z > widest ? curve(dome, above, z - widest) : curve(tuck, below, widest - z);
  const outline = (d, z) => squircle(a - d, b - d, Math.max(r - d, .5), tier.corner, z, spec.power);

  // Fit a plane to the back of the wrist under the case: the forearm thickens
  // towards the elbow, and a level case would stand off the skin at one side.
  const under = [];
  for (const { vertices } of surfaces) for (const p of vertices) {
    const q = V(side * (p.y - y0), -p.z - middle, -side * p.x);
    if (Math.abs(q.x) < a + 4 && Math.abs(q.y) < b + 2 && q.z > 4 && q.z < 60) under.push(q);
  }
  const strip = under.filter(q => Math.abs(q.y) < 8 && Math.abs(q.x) < a);
  const mean = key => strip.reduce((sum, q) => sum + q[key], 0) / strip.length, mx = mean('x'), mz = mean('z');
  const slope = clamp(strip.reduce((sum, q) => sum + (q.x - mx) * (q.z - mz), 0) / strip.reduce((sum, q) => sum + (q.x - mx) ** 2, 0), -.2, .2);
  const rest = clear + Math.max(...under.map(q => q.z - slope * q.x - (Math.hypot(q.x, q.y) < spec.sensor * scale ? 0 : bump)));
  const tilt = Math.atan(slope), place = new Matrix4().makeRotationY(-tilt).setPosition(0, 0, rest);
  const wear = new Matrix4().makeBasis(V(0, side, 0), V(0, 0, -1), V(-side, 0, 0)).setPosition(0, y0, -middle);
  const set = shape => shape.applyMatrix4(place).applyMatrix4(wear);

  // Case: the back, the pillowed flank up to the seam, then the glass.
  const lower = Array.from({ length: tier.lower + 1 }, (_, i) => tau / 4 * (1 - i / tier.lower))
    .map(turn => outline(tuck * (1 - Math.cos(turn)), widest - below * Math.sin(turn)));
  const upper = turn => outline(dome * (1 - Math.cos(turn)), widest + above * Math.sin(turn));
  const seamAt = seam * tau / 4;
  const flank = Array.from({ length: tier.upper }, (_, i) => upper(seamAt * (i + 1) / tier.upper));
  const lens = Array.from({ length: tier.glass + 1 }, (_, i) => upper(seamAt + (tau / 4 - seamAt) * i / tier.glass));
  const reach = Math.min(a, b) - 1.5;
  for (const share of [.3, .65, 1]) lens.push(outline(dome + (reach - dome) * share, top));
  const metalShapes = [loft([...lower, ...flank], { start: true })];
  const glass = loft(lens, { end: true, uv: p => [(p.x + a) / (2 * a), (p.y + b) / (2 * b)] });

  // A raised pill on the right flank that follows its curve, and the bow of a
  // round case: a button, or a flush inlay when `lift` is slight.
  function boss(y, z, long, width, lift, soft) {
    const n = tier.fine ? tier.edge + 2 : 3, half = (long - width) / 2;
    const ring = (shrink, out) => Array.from({ length: 2 * n + 2 }, (_, k) => {
      const end = k <= n ? 1 : -1, turn = tau / 2 * (k <= n ? k / n - .5 : (k - n - 1) / n + .5);
      const py = end * half + (width / 2 - shrink) * Math.cos(turn), pz = (width / 2 - shrink) * Math.sin(turn);
      const edge = a - inset(z + pz);
      return V((spec.power === 1 ? Math.sqrt(edge ** 2 - (y + py) ** 2) : edge) + out, y + py, z + pz);
    });
    // Rows towards the middle keep the face on the curve of the flank.
    const rows = soft ? [[0, -.6], [0, lift - .09], [.1, lift], [.45, lift], [width / 4, lift], [width / 2 - .05, lift]]
      : [[0, -.3], [0, lift], [width / 4, lift], [width / 2 - .03, lift]];
    return loft(rows.map(row => ring(...row)), { end: true });
  }

  const ports = [], seams = [];
  if (spec.crown) {
    const [y, radius] = [spec.crown[0] * b, spec.crown[1] * scale], lip = radius - .28;
    const profile = [[radius * .62, -1.2], [radius * .62, .36], [lip, .36], [radius, .6, true], [radius, 1.75, true], [lip, 2], [lip - .5, 2.12],
      [lip - .62, 2.06], [lip - .75, 2.12], [.5, 2.18]].filter((_, i) => tier.fine || i < 6 || i > 8);
    metalShapes.push(turned(profile, tier.around, tier.teeth, .16).rotateY(tau / 4).translate(a - .2, y, widest));
    if (tier.fine) seams.push(boss(y, widest, 2 * radius + .5, 2 * radius + .5, .03, false));
  }
  if (spec.button) {
    const [y, long] = [spec.button[0] * b, spec.button[1] * scale];
    metalShapes.push(boss(y, widest, long, 3.3, .2, true));
    if (tier.fine) seams.push(boss(y, widest, long + .3, 3.6, .03, false));
  }
  // Speaker slots and a microphone on the left flank.
  if (tier.fine) for (const [at, long] of spec.ports ?? []) ports.push(mirrored(boss(at * b, widest - .2, long * scale, .9, .03, false)));
  if (spec.groove && tier.fine) {
    for (const left of [false, true]) {
      const inlay = boss(0, widest, spec.groove * b, 1.7, .03, false);
      ports.push(left ? mirrored(inlay) : inlay);
    }
  }
  // The sensor window stands proud of the back and rests on the skin.
  const sensor = Array.from({ length: tier.glass + 1 }, (_, i) => {
    const k = .1 + .9 * i / tier.glass, z = (bump + .2) * k ** 2.6;
    return spec.pill ? squircle(spec.sensor * scale * k * .62, spec.sensor * scale * k, spec.sensor * scale * k * .55, tier.corner, z)
      : circle(spec.sensor * scale * k, 4 * tier.corner + 4, z);
  });
  const back = [loft(sensor, { start: true })];

  // Strap. Each side leaves the case low on its end and meets the wrist where
  // a straight line from the slot first touches the measured outline.
  const slot = bump + thick / 2 + .25, mid = clear + thick / 2;
  const leave = sign => [V(0, sign * (b - 7), slot + 1.3), V(0, sign * (b - 1.2), slot)].map(p => p.applyMatrix4(place));
  function touch(sign, out) {
    const from = leave(sign)[1];
    let best = -Infinity, turn = 1.3;
    for (let t = .45; t < 2.5; t += .03) {
      const q = around(sign * t, out), fall = Math.atan2(q.z - from.z, sign * (q.y - from.y));
      if (q.z < from.z - 1 && fall > best) [best, turn] = [fall, t];
    }
    while (around(sign * turn, out).distanceTo(from) < 5) turn += .05;
    return turn;
  }
  const route = (sign, to, out = () => mid) => {
    const points = leave(sign), first = touch(sign, out(0)), spans = Math.ceil((to - first) / .15);
    for (let i = 0; i <= spans; i++) {
      const turn = first + (to - first) * i / spans;
      points.push(around(sign * turn, out(turn)));
    }
    return points;
  };
  // The case leans with the wrist and the strap straightens out below it.
  const lean = at => tilt * (1 - smooth(4, 34, at));
  const taper = at => bandWidth + (spec.band[1] * scale - bandWidth) * smooth(5, 34, at);
  const bandShapes = [], steelShapes = [], meshShapes = [];
  if (strap === 'milanese') {
    // One woven loop from twelve round to six, through the lug and back over
    // itself to a magnetic bar.
    const there = route(1, tau / 2 + .1), back6 = route(-1, tau / 2 - .25).reverse();
    const loop = sweep([...there, ...back6], { width: () => bandWidth - 1, thick: () => thick, edge: .5, sign: 1, tier, tile: 1.6 });
    const fold = sweep(route(-1, touch(-1, mid) + 2.1, () => mid + thick + .12).map((p, i) => i < 2 ? p.setZ(p.z + .9) : p),
      { width: () => bandWidth - 1, thick: () => thick, edge: .5, sign: -1, lean, tier, tile: 1.6 });
    meshShapes.push(loop.shape, fold.shape);
    const bar = sweep(fold.curve.points, { width: () => bandWidth - .4, thick: () => 2.5, edge: .7, sign: -1, lean, tier, blunt: true,
      from: fold.length - 7.2 });
    steelShapes.push(bar.shape);
    for (const sign of [1, -1]) {
      const lug = sweep(route(sign, 2.4), { width: () => bandWidth, thick: () => below - .35, rise: () => (below - .35 - thick) / 2 - .2, edge: 1.4, sign, lean, tier,
        blunt: true, from: 2, to: 9.2 });
      steelShapes.push(lug.shape);
    }
  } else {
    // A pin piece from twelve and a holed piece from six that lies over it,
    // takes the pin through one hole and tucks its tail under.
    // At the case the strap swells into a lug that fills the end below the
    // widest line, flush with the metal.
    const body = at => thick + (below - .35 - thick) * (1 - smooth(6.5, 14, at)), rise = at => (body(at) - thick) / 2;
    const edge = thick / 2, slim = taper(99);
    // Where a point on the wrist lies along a swept strap.
    const along = (strip, point) => {
      let best = 0, nearest = Infinity;
      for (let at = 0; at < strip.length; at += .25) {
        const d = strip.frame(at).p.distanceTo(point);
        if (d < nearest) [nearest, best] = [d, at];
      }
      return best;
    };
    const pinPath = route(1, tau / 2 + .5), pinned = sweep(pinPath, { width: taper, thick: body, rise, edge, sign: 1, lean, tier });
    const round = at => Math.sqrt(Math.max(.0004, 1 - clamp((at - pinned.length + slim / 2) / (slim / 2)) ** 2));
    const eye = { at: along(pinned, around(tau / 2 - .63, mid)), long: 3.4, wide: .86 * slim, slot: true };
    bandShapes.push(sweep(pinPath, { width: at => taper(at) * round(at), thick: body, rise, edge, sign: 1, lean, tier, holes: [eye] }).shape);
    const ride = turn => mid + (thick + .15) * (smooth(tau / 2 - 1.05, tau / 2 - .62, turn) - smooth(tau / 2 + .54, tau / 2 + .72, turn));
    const path = route(-1, tau / 2 + .78, ride), plain = sweep(path, { width: taper, thick: body, rise, edge, sign: -1, lean, tier });
    const dive = at => smooth(plain.length - 5.5, plain.length - 2, at), tail = at => 1 - .2 * smooth(plain.length - 30, plain.length - 8, at);
    // The pin goes through a hole just past the middle of the underside.
    const pinAt = along(plain, around(-(tau / 2 + .08), ride(tau / 2 + .08))), pitch = spec.band[3], holes = [];
    for (let k = -6; k <= 1; k++) holes.push({ at: pinAt + k * pitch, long: 3.5, wide: 2.5 });
    const holed = sweep(path, { width: at => taper(at) * tail(at), thick: at => body(at) * (1 - .6 * dive(at)), rise, edge, sign: -1,
      lean, tier, holes: holes.filter(hole => hole.at > 22 && hole.at < plain.length - 12) });
    bandShapes.push(holed.shape);
    const { p, e, t, n } = holed.frame(pinAt);
    metalShapes.push(turned([[1.1, -1.6], [1.1, 0], [2.35, 0], [2.6, .22], [2.45, .5], [1.4, .72]], Math.max(16, tier.around / 4))
      .applyMatrix4(place.clone().invert().multiply(new Matrix4().makeBasis(e, t, n).setPosition(p.addScaledVector(n, body(pinAt) / 2 - .05)))));
  }

  finish('case', tone, metalShapes.map(set), 1, steel ? .1 : .46);
  if (seams.length + ports.length) finish('ports', '#07080a', [...seams, ...ports].map(set), .3, .7);
  finish('back', spec.back(tone), back.map(set), 0, .12, { kind: 'enamel' });
  const settle = shape => shape.applyMatrix4(wear);
  if (bandShapes.length) finish('band', options.color ?? spec.color, bandShapes.map(settle), 0, .6);
  if (steelShapes.length) finish('clasp', steel ? tone : '#d3d5d8', steelShapes.map(settle), 1, .1);
  if (meshShapes.length) {
    const [map, normalMap] = tier.fine ? weave() : [];
    finish('mesh', steel ? tone : '#c9ccd0', meshShapes.map(settle), 1, .3, tier.fine ? { uv: true, map, normalMap } : {});
  }

  // The screen: one picture for the whole glass, black out to the seam.
  const high = tier.pixels, across = 4 * Math.round(high * a / b / 4), paint = painter(across, high, high / (2 * b));
  const picture = new DataTexture(paint.data, across, high);
  picture.colorSpace = SRGBColorSpace;
  picture.magFilter = LinearFilter;
  picture.minFilter = LinearMipmapLinearFilter;
  picture.generateMipmaps = true;
  picture.anisotropy = 8;
  let readings = { heartRate: 64, stepGoal: 10000, battery: 78, ...options.readings };
  const show = (time, change) => {
    readings = { ...readings, ...change };
    paint.clear();
    faces[face](paint, time, { ...readings, steps: readings.steps ?? strolled(time) }, b / spec.b * spec.layout);
    picture.needsUpdate = true;
  };
  show(clock(options.time));
  const screen = finish('screen', '#ffffff', [set(glass)], 0, .05, { kind: 'screen', uv: true, map: picture });
  screen.material.emissive.set('#ffffff');
  screen.material.emissiveMap = picture;
  screen.userData.setTime = show;
}

const light = tone => /^#[d-f]/i.test(tone) ? '#e9e6e0' : '#17181b';
const smartWatch = context => device(context, {
  a: 19, b: 22.5, r: 11.6, sizes: [41, 45], wide: 57, bump: 1, below: 4.2, tuck: 3.4, above: 5.6, dome: 4.8, seam: .34,
  sensor: 14.4, crown: [.3, 3.25], button: [-.3, 10.4], ports: [[-.5, 7.6], [-.085, 7.6], [.2, .9]], band: [24, 21.5, 2.3, 6.6], straps: ['sport', 'milanese'], faces: ['digital', 'analog'], layout: 1,
  metal: 'aluminium', tone: 'midnight', color: '#1f2023', back: light,
});
const fitnessBand = context => device(context, {
  a: 10, b: 18.6, r: 8.4, sizes: [37.2, 37.2], wide: 0, bump: .9, below: 3.6, tuck: 3, above: 4.9, dome: 4.2, seam: .34,
  sensor: 9.4, pill: true, groove: .52, band: [17.6, 13.5, 2.2, 5.6], straps: ['band'], faces: ['stacked'], layout: 1,
  metal: 'aluminium', tone: 'graphite', color: '#1f2023', back: () => '#17181b',
});

const roundSmartWatch = context => device(context, {
  a: 20.6, b: 20.6, r: 20.6, power: 1, sizes: [41.2, 41.2], wide: 0, bump: 1, below: 4.3, tuck: 4.4, above: 5.1, dome: 7.6, seam: .22,
  sensor: 12.6, button: [.36, 7.4], ports: [[.3, .9]], band: [20, 17.5, 2.3, 6.2], straps: ['sport'], faces: ['orbit', 'analog'], layout: 1.04,
  metal: 'aluminium', tone: 'starlight', color: '#b9b2a4', back: light,
});

const common = ['case', 'metal', 'size', 'time', 'readings'];
export const parts = {
  smart_watch: part('smart_watch', ['wrist_l', 'wrist_r'], smartWatch, { options: ['strap', 'face', ...common] }),
  fitness_band: part('fitness_band', ['wrist_l', 'wrist_r'], fitnessBand, { options: common }),
  round_smart_watch: part('round_smart_watch', ['wrist_l', 'wrist_r'], roundSmartWatch, { options: ['face', ...common] }),
};

// The left arm held out level with the back of the wrist to the camera, so
// that the screen reads upright and the crown points along the picture.
const held = { surfaceY: 0, joints: { shoulder_l: { abduct: 96, twist: -64 }, shoulder_r: { abduct: 12 }, elbow_l: { flex: 4 }, elbow_r: { flex: 7 } } };
const front = { at: 'wrist_l', pose: held, offset: [-.004, .003, .028], az: 7, el: 8, height: .062 };
const flank = { at: 'wrist_l', pose: held, offset: [-.002, .002, .018], az: 54, el: 27, height: .078 };
const graphite = { strap: 'milanese', face: 'analog', metal: 'steel', case: 'graphite' };
export const catalog = [
  { id: 'smart_watch', label: 'Smartwatch', group: 'wrist', family: 'male', shot: { ...front, outfit: 'long' }, shots: [
    { ...front, outfit: 'long' },
    { ...flank, outfit: 'tee', options: { case: 'silver', color: '#26334a', time: '07:42:18' } },
    { ...front, outfit: 'long', options: graphite },
    { ...flank, outfit: 'tee', options: { ...graphite, case: 'silver', time: '16:20:05' } },
  ] },
  { id: 'round_smart_watch', label: 'Round smartwatch', group: 'wrist', family: 'female', shot: { ...front, outfit: 'long' }, shots: [
    { ...front, outfit: 'long' },
    { ...flank, outfit: 'tee', options: { face: 'analog', case: 'midnight', color: '#5b6148', time: '13:52:24' } },
  ] },
  { id: 'fitness_band', label: 'Fitness band', group: 'wrist', family: 'female', shot: { ...front, outfit: 'tee', height: .056 }, shots: [
    { ...front, outfit: 'tee', height: .056 },
    { ...flank, outfit: 'tee', height: .07, options: { case: 'starlight', color: '#b9b2a4', time: '06:45:10' } },
  ] },
];
