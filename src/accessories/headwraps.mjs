// Wrapped cloth, measured in millimetres in the head socket.
import { DoubleSide, Float32BufferAttribute, MathUtils } from 'three';
import { registerCover } from '../hair/cover.mjs';
import { measureScalp } from '../hair/kit.mjs';
import { generator } from '../strands.mjs';
import { catalog as eyewear } from './eyewear.mjs';
import { dressedSurfaces, part, point, tau } from './kit.mjs';
import { relief, sheet, softParts, tile } from './wraps.mjs';

const { abs, cos, exp, max, min, PI, sin, sqrt } = Math, { clamp, lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x);
const run = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const direction = (angle, latitude) => point(cos(latitude) * sin(angle), sin(latitude), cos(latitude) * cos(angle));

// A plain weave. Each thread goes over and under its neighbours in turn.
function cotton(fine) {
  if (!fine) return {};
  const random = generator(239), map = tile('Cotton', 128, (u, v) => {
    const x = cos(16 * tau * u), y = cos(16 * tau * v);
    return 222 + 12 * (x + y) + 10 * sin(8 * tau * u) * sin(8 * tau * v) + 15 * random();
  });
  return { map, bumpMap: map, bumpScale: .00012 };
}

// Shade the turned edge of each fold where the next layer cuts off the light.
function shade(shape, at) {
  const values = run(shape.attributes.position.count, k => at(k));
  return shape.setAttribute('color', new Float32BufferAttribute(values.flatMap(x => [x, x, x]), 3));
}

// The first turn dips to a point at the brow. The cloth goes over the tops
// of the ears, then down around the hair gathered at the back.
const rim = a => .025 + .275 * cos(a) - .08 * cos(2 * a) - .1 * bell(sin(a / 2) / .16);
const room = 4;
registerCover('turban', { rim, room, gather: true });

function* turban({ figure, options: { color = '#365675', volume = .55 }, finish }) {
  if (!Number.isFinite(volume) || volume < 0 || volume > 1) throw new RangeError('Expected turban volume from 0 to 1');
  const fit = yield* measureScalp(figure), fine = figure.atLeast('trim', 'fitted');
  const around = fine ? 96 : 56, rows = fine ? 25 : 16, edge = a => Math.asin(rim(a));
  const place = (a, h, out) => {
    const d = direction(a, h), side = abs(d.x), lift = smoothstep(d.y, -.2, .95);
    const depth = room + 2.5 + 6 * side ** 4 + (6 + volume * 14) * smoothstep(h - edge(a), 0, .66);
    const p = fit.offset(d, depth + out);
    p.y += (4 + 16 * volume) * lift;
    return p;
  };
  // Cloth stretched over the crown, drawn together in long creases.
  const cap = sheet(rows + 1, around, (i, j) => {
    const a = tau * j / around, h = lerp(PI / 2, edge(a), i / rows), d = direction(a, h);
    const x = d.x + .13 * d.z + .08 * sin(d.z * 4 + d.x);
    return place(a, h, (1.3 * cos(16 * x) + .65 * sin(28 * x + 1.4)) * smoothstep(h, .27, .88));
  }, (i, j) => [j * 40 / around, i * 12 / rows], { closeColumns: true });
  const shapes = [shade(cap, k => lerp(1, .56, smoothstep(k / (around + 1) / rows, .53, .98)))];
  yield;
  // Successive half turns lie alternately across the left and right sides
  // of the brow. Each starts under the opposite turn, rises over the temple
  // and trails off under the folds at the back.
  const steps = fine ? 80 : 42;
  const profile = fine ? [0, .015, .042, .09, .16, .25, .36, .48, .6, .72, .85, .96, 1] : [0, .04, .16, .38, .6, .84, 1];
  for (let k = 0; k < 8; k++) {
    const side = k % 2 ? 1 : -1, pair = k >> 1;
    const strip = sheet(profile.length, steps + 1, (i, j) => {
      const t = lerp(-.52, PI + .54, j / steps), a = side * t, u = profile[i];
      const front = 1 - smoothstep(abs(t), 0, 1.22), tail = smoothstep(t, 2.7, PI + .53);
      const high = [.01, .196, .36, .571][pair] + .024 * sin(3 * a + k * 1.8) + .021 * side;
      const slope = (.22 + .05 * pair) * sin(t) * front + .061 * sin(t - .4) - .08 * tail;
      const width = .35 + .065 * sin(2 * t + k) + .035 * pair;
      const h = edge(a) + max(.002, high + slope + width * u);
      const tuck = smoothstep(t, -.51, -.04 + side * .11) * (1 - smoothstep(t, PI - .08 * side, PI + .52));
      const crest = 1.9 * sin(PI * (u ** .61)) + .74 * sin(12 * u + 1.2 * sin(3 * t + k)) * sin(PI * u);
      const lip = 3.8 * smoothstep(u, 0, .085) - 4.5 * smoothstep(u, .55, 1);
      const out = lerp(-2, 1 + .6 * pair + lip + crest + 1.6 * sin(t + k) * u, tuck);
      return place(a, h, out);
    }, (i, j) => [j / steps * 27, profile[i] * 2.7], { flip: side > 0 });
    shapes.push(shade(strip, k => {
      const u = profile[Math.floor(k / (steps + 1))];
      return .52 + .52 * smoothstep(u, .005, .09) - .4 * smoothstep(u, .41, 1);
    }));
    if (k % 2) yield;
  }
  finish('cotton', color, shapes, 0, .9, { kind: 'fabric', uv: true, colors: true, side: DoubleSide, ...cotton(fine) });
}

// The face opening starts on the forehead and closes below the chin. Farther
// round, the same rows climb away from the shoulders at the back.
registerCover('hijab', { rim: () => -1, room, gather: true });

function chinOf(skin, eye) {
  let chin = eye.y - 80;
  for (const { vertices } of skin) for (const p of vertices) {
    if (p.y > eye.y - 151 && p.z > .86 * eye.z && abs(p.x) < 20) chin = min(chin, p.y);
  }
  return chin;
}

// Around the temples the cloth hangs vertically. Above them, take the
// measurements along rays that turn up towards the crown.
function hood(skin, fit, chin, glasses, around, top, face) {
  const { centre, radii } = fit, eye = centre.y - 16;
  const latitude = .355, bottom = chin - 8;
  const reach = relief(skin, p => {
    if (p.y < bottom - 14) return null;
    const r = Math.hypot(p.x, p.z), y = p.y - centre.y;
    return [90 * Math.atan2(p.x, p.z), y < 0 ? y : 90 * Math.atan2(y, r), Math.hypot(r, max(0, y))];
  }, [-90 * PI, 90 * PI, -185, 145], 3, 90 * tau);
  const stations = run(top + face + 1, i => {
    const t = max(0, i - top) / face, v = .5 - .5 * cos(PI * t);
    const open = sin(PI * t) * (.79 + .34 * cos(PI * t) + (glasses ? .155 : 0));
    return run(around + 1, j => {
      const turn = tau * j / around;
      const a = lerp(open, tau - open, j / around);
      const front = cos(a), side = sin(a);
      const rise = (1 - smoothstep(cos(turn), .42, .97)) * (1 - .24 * cos(turn));
      const y = lerp(centre.y + 90 * latitude, bottom + rise * (eye - bottom - 51), v);
      const h = i < top ? lerp(PI / 2, latitude, i / top) : max(0, y - centre.y) / 90;
      const high = sin(h), wide = cos(h), depth = wide * front;
      const brow = 101 + (radii.z - 85) * .5;
      const oval = Math.hypot(radii.x * side, (front > 0 ? brow : radii.z) * front);
      const floor = Math.hypot(oval * wide, radii.y * high) - 13 * v * max(0, front);
      const measured = reach(90 * (a > PI ? a - tau : a), i < top ? 90 * h : y - centre.y);
      const held = glasses ? smoothstep(y - eye, -39, -15) * (1 - smoothstep(y - eye, 26, 48)) : 0;
      const temple = held * (radii.x + 10) * smoothstep(front, -.62, -.16) / max(.74, abs(side));
      const r = max(floor, lerp(Number.isFinite(measured) ? measured : floor, radii.y, smoothstep(h, 1.15, 1.5)), temple);
      return { a, y, high, wide, depth, r, v };
    });
  });
  // Cloth spans the hollows around the ear and beside the jaw.
  let radiiAt = stations.map(row => row.map(p => p.r));
  for (let pass = 0; pass < 24; pass++) radiiAt = radiiAt.map((row, i) => row.map((r, j) => {
    const l = j ? j - 1 : i > top && i < top + face ? 0 : around - 1;
    const right = j < around ? j + 1 : i > top && i < top + face ? around : 1;
    const near = row[l] + row[right] + radiiAt[max(0, i - 1)][j] + radiiAt[min(top + face, i + 1)][j];
    return max(stations[i][j].r - 1, .2 * (r + near));
  }));
  return stations.map((row, i) => row.map(({ a, y, high, wide, depth, v }, j) => {
    const along = min(j, around - j) / around * 2, cheek = (1 - smoothstep(along, .28, .75)) * sin(PI * v);
    const gather = 1 - smoothstep(along, .01, .17);
    const line = 1 - depth + .25 * v + .07 * sin(a * 2) * wide;
    const fold = (1.3 + 2.8 * cheek) * (.5 + .5 * cos(23 * line + 1.5 * sin(6 * line))) ** 1.4;
    const jaw = 4.2 * bell((along - .08 - .12 * (1 - v)) / .048) * smoothstep(v, .34, .91);
    const puff = (7 + 7 * smoothstep(v, .1, 1)) * smoothstep(-depth, -.35, .9);
    const r = radiiAt[i][j] + room + 2 + puff + fold + jaw + 1.6 * gather * sin(PI * v);
    return point(wide * r * sin(a), min(centre.y, y) + high * r, depth * r);
  }));
}

// In front, measure out from the chest. Around the sides, turn the same
// ruler up to measure the slope from the neck to the outside of the shoulder.
function mantle(surfaces, neck, seam, tucked, rows, around) {
  const slope = a => .31 + 1.04 * sin(a) ** 4;
  const support = relief(surfaces, p => {
    const a = Math.atan2(p.x, p.z), r = Math.hypot(p.x, p.z);
    if (p.y < neck.y - 300 || p.y > neck.y + 54 || r > 248) return null;
    const c = cos(slope(a)), s = sin(slope(a));
    return [a * 120, r * s - p.y * c, r * c + p.y * s];
  }, [-120 * PI, 120 * PI, 0, 490], 4, 120 * tau);
  const panels = seam.map((p, j) => {
    const a = tau * j / around, c = cos(slope(a)), s = sin(slope(a)), r = Math.hypot(p.x, p.z);
    const front = cos(a), left = sin(a);
    const drop = max(0, cos(a + .23)) ** 3;
    const fall = tucked ? 36 : 52 + 126 * drop + 56 * max(0, -front) ** 3 + 10 * sin(3 * a);
    const radius = tucked ? 81 : 145 + 20 * sin(a + .5);
    const start = s * r - c * p.y, end = s * radius - c * (neck.y - fall);
    const from = c * r + s * p.y;
    const line = run(rows + 1, i => {
      const t = i / rows, along = lerp(start, max(start + 36, end), t);
      const height = support((a > PI ? a - tau : a) * 120, along);
      const room = 11 + 4 * left ** 2;
      const rest = max(height + room, from - (along - start) * (.85 + .15 * front));
      return { along, rest: i ? rest : from };
    });
    return { a, s, c, line };
  });
  // Bridge the hollow above the chest, then ease the cloth across the slots
  // between the lapels and around the edge of a collar.
  let heights = panels.map(({ line }) => line.map(p => p.rest));
  for (let pass = 0; pass < 36; pass++) heights = heights.map((line, j) => line.map((h, i) => {
    if (!i) return h;
    const above = line[i - 1], below = line[min(rows, i + 1)];
    const left = heights[j ? j - 1 : around - 1][i], right = heights[j === around ? 1 : j + 1][i];
    return max(panels[j].line[i].rest - 1, .3 * (above + below) + .2 * (left + right));
  }));
  return run(rows, k => panels.map(({ a, s, c, line }, j) => {
    const i = k + 1, { along } = line[i], t = i / rows, front = cos(a);
    const waves = 10 * a + 1.7 * sin(4 * a + 2 * t) + 1.6 * t;
    const folds = 5 * (.5 + .5 * sin(waves)) ** 2 + 2.8 * cos(17 * a - 2 * t) + 3 * sin(5 * a + t);
    const sweep = (26 * t + 6 * sin(a - .8) - 5 * cos(a + .3) + 2 * t * sin(a));
    const cross = (4 * sin(sweep) + 1.6 * sin(2 * sweep + .9)) * (tucked ? .55 : 1);
    const h = heights[j][i] + smoothstep(t, 0, .28) * (5 + lerp(folds, cross, smoothstep(front, .28, .9)));
    const r = c * h + s * along;
    return point(r * sin(a), s * h - c * along, r * cos(a));
  }));
}

function* hijab(context) {
  const { figure, local, surfaces, options: { color = '#527b80', style = 'draped', trim = '#31434a' } } = context;
  if (!['draped', 'tucked'].includes(style)) throw new RangeError('Expected a draped or tucked hijab');
  const fit = yield* measureScalp(figure), fine = figure.atLeast('trim', 'fitted'), tucked = style === 'tucked';
  const skin = surfaces.filter(s => s.material === 'Human_skin'), eye = local('eye_l'), neck = local('neck_01');
  const glasses = figure.recipe.accessories.some(p => eyewear.some(e => e.id === (p.id ?? p)));
  const around = fine ? 96 : 60, top = fine ? 22 : 14, face = fine ? 40 : 26, rows = fine ? 36 : 23;
  const join = top + face, end = join + rows, chin = chinOf(skin, eye);
  const grid = hood(skin, fit, chin, glasses, around, top, face);
  yield;
  grid.push(...mantle(surfaces, neck, grid[join], tucked, rows, around));
  yield;
  const cloth = softParts(context, 'hijab');
  const anchors = cloth.anchors({ rows: 3, columns: 16, closeColumns: true, smooth: 0,
    at: (t, u) => t === 0 ? point(0, fit.centre.y + fit.radii.y, 0) : grid[join + Math.round(t * rows)][Math.round(u * around)],
  });
  function locate(i, j) {
    const u = j / around, back = 1 - smoothstep(cos(tau * u), .36, 1);
    const fall = (i - join) / rows;
    return [.5 * smoothstep(fall, -.36 * back, .54 - .15 * back) + .5 * smoothstep(fall, .5, 1), u];
  }
  const main = sheet(grid.length, around + 1, (i, j) => grid[i][j], (i, j) => [j * 40 / around, i * .29]);
  cloth.add('cloth', shade(main, k => 1 - .12 * bell((Math.floor(k / (around + 1)) - join) / 6)), anchors,
    k => locate(Math.floor(k / (around + 1)), k % (around + 1)));

  // Turn a narrow hem back inside the opening and along the lower edge.
  function hem(count, at) {
    const profile = [[0, 0], [-.65, .38], [-.8, 1.15], [-.2, 1.88], [3, 2.45]];
    const shape = sheet(profile.length, count, (i, j) => {
      const [row, col, dr, dc] = at(j), p = grid[row][col], [along, inset] = profile[i];
      const tangent = grid[row + dr][col + dc].clone().sub(p).normalize();
      const n = point().fromBufferAttribute(main.attributes.normal, row * (around + 1) + col);
      return p.clone().addScaledVector(tangent, along).addScaledVector(n, -inset);
    }, (i, j) => [j * .33, i * .06]);
    cloth.add('cloth', shade(shape, k => 1 - .13 * Math.floor(k / count)), anchors, k => locate(...at(k % count)));
  }
  hem(around + 1, j => [end, j, -1, 0]);
  hem(face * 2 + 1, j => [top + abs(j - face), j < face ? around : 0, 0, j < face ? -1 : 1]);

  // Bring one end over the other. The top edge doubles back under itself.
  // The folds spread over the chest and narrow to a pinch on the shoulder.
  if (!tucked) {
    const span = Math.round(around * .28), count = 2 * span + 1;
    const profile = fine ? [0, 0, .008, .02, .04, .08, .14, .2, .27, .35, .43, .52, .61, .69, .77, .85, .92, .97, .99, 1, 1] :
      [0, .015, .055, .15, .26, .4, .55, .7, .85, .97, 1];
    const places = [];
    const end = sheet(profile.length, count, (i, j) => {
      const col = j < span ? around + j - span : j - span, a = tau * (j - span) / around;
      const u = profile[i], width = .11 + .45 * bell((a + .31) / 1.09);
      const t = .27 + .06 * cos(2 * a) - .16 * sin(a) + width * u;
      const row = join + rows * t, k = Math.floor(row);
      places.push(locate(row, col));
      const p = grid[k][col].clone().lerp(grid[k + 1][col], row - k);
      const side = sin(a), up = .33 + .89 * side ** 4;
      const fan = 4 * sin(10 * u + .7 * sin(2 * a)) + 2.4 * cos(19 * u + 2 * a);
      const lift = 5 + width * (7 + fan) + 1.8 * bell((u - .058) / .068);
      const fold = i === 0 || i === profile.length - 1 ? 2.6 : 0;
      const pin = smoothstep(j / span, 0, .26) * smoothstep(2 - j / span, 0, .2);
      return p.addScaledVector(point(side * cos(up), sin(up), cos(a) * cos(up)), lerp(-2, lift - fold, pin));
    }, (i, j) => [j * .43, profile[i] * 6]);
    cloth.add('cloth', shade(end, k => {
      const i = Math.floor(k / count);
      return i && i < profile.length - 1 ? 1 : .53;
    }), anchors, k => places[k]);
  }

  const width = Math.round(face * .27);
  const band = sheet(6, width * 2 + 1, (i, j) => {
    const col = j < width ? around : 0, row = top + abs(j - width);
    const p = grid[row][col], down = 9 * (1 - ((j - width) / width) ** 2) * (i / 5 - .2);
    return p.clone().add(point(0, -down, -3.1 + .21 * down));
  }, (i, j) => [j * .4, i * .12]);
  cloth.add('cap', band, anchors, () => [0, 0]);
  const look = { kind: 'fabric', roughness: .88, side: DoubleSide };
  cloth.finish({ cloth: { color, ...look, colors: true, ...cotton(fine) }, cap: { ...look, color: trim } });
}

export const parts = {
  hijab: part('hijab', ['head'], hijab, { measure: dressedSurfaces, options: ['style', 'trim'] }),
  turban: part('turban', ['head'], turban, { measure: () => false, options: ['volume'] }),
};
const portrait = { at: 'eyes', offset: [0, .01, -.04], az: 26, el: 4, height: .42, hair: 'short' };
const shoulders = { at: 'eyes', offset: [0, -.11, -.04], az: 24, el: 4, height: .58, hair: 'long' };
export const catalog = [
  { id: 'hijab', label: 'Hijab', group: 'headwear', family: 'female', shot: shoulders,
    shots: [shoulders, { ...shoulders, az: -42, options: { style: 'tucked' } }] },
  { id: 'turban', label: 'Turban', group: 'headwear', family: 'male', shot: portrait, shots: [portrait, { ...portrait, az: 128, el: 12 }] },
];
