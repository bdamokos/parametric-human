// Wrapped cloth, measured in millimetres in the head socket.
import { DoubleSide, Float32BufferAttribute, MathUtils } from 'three';
import { registerCover } from '../hair/cover.mjs';
import { measureScalp } from '../hair/kit.mjs';
import { generator } from '../strands.mjs';
import { part, point, tau } from './kit.mjs';
import { sheet, tile } from './wraps.mjs';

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

export const parts = {
  turban: part('turban', ['head'], turban, { measure: () => false, options: ['volume'] }),
};
const portrait = { at: 'eyes', offset: [0, .01, -.04], az: 26, el: 4, height: .42, hair: 'short' };
export const catalog = [
  { id: 'turban', label: 'Turban', group: 'headwear', family: 'male', shot: portrait, shots: [portrait, { ...portrait, az: 128, el: 12 }] },
];
