// Drawings for tattoos, our own work and free for any use (CC0, see LICENSE-CC0).
//
// `size` is width and height in millimetres, with the middle at zero and `y` up.
// Shapes go over one another in order:
//   { line, width, closed, sharp }  a pen line; `width` may be a list along it
//   { circle, r, width }            a disc, or a ring when it has a width
//   { fill, sharp }                 an area with a smooth or a sharp outline
// A line or a fill is a list of points, or a path in the notation of SVG with
// absolute M, L, C, S and Z. Each takes `ink`, `opacity`, `clear: true` for bare
// skin, `clip`, an outline that it stays in, and `shade: { from, to, dense: [a, b], grain }`, which goes from one
// density to another: in 'pepper', the fine dots of a needle that whips off the
// skin, in 'dots', one by one and a little larger, or 'smooth', a grey wash.

const { cos, sin, PI, hypot, max, min } = Math;
/** Light that comes back from a full cover of each ink, linear. */
export const INKS = Object.freeze({ black: [.012, .013, .015], red: [.4, .022, .022], dark_red: [.16, .012, .016], green: [.035, .15, .05], dark_green: [.014, .05, .026], blue: [.025, .09, .33], yellow: [.72, .43, .035], brown: [.12, .05, .022], white: [.78, .76, .7] });

const mix = (a, b, t) => a + (b - a) * t;
const range = (n, make) => Array.from({ length: n }, (_, i) => make(i, n > 1 ? i / (n - 1) : 0));
const polar = (r, a, x = 0, y = 0) => [x + r * cos(a), y + r * sin(a)];

// A leaf from its foot to its tip: skin kept clear, one half shaded, a rib with
// side veins, and an outline that swells in the middle.
function leaf(foot, tip, wide, bend, { ink = 'black', tint = null, line = .42, veins = 5 } = {}) {
  const dx = tip[0] - foot[0], dy = tip[1] - foot[1], long = hypot(dx, dy), nx = -dy / long, ny = dx / long;
  const at = (t, off) => [foot[0] + dx * t + nx * (off + bend * 4 * t * (1 - t)), foot[1] + dy * t + ny * (off + bend * 4 * t * (1 - t))];
  const half = t => wide * sin(PI * t ** .82) * (1.12 - .5 * t), edge = way => range(9, (_, t) => at(t, way * half(t))), rib = range(9, (_, t) => at(.94 * t, 0));
  const [up, down] = [edge(1), edge(-1)], all = [...up, ...down.slice(1, -1).reverse()], side = way => [...edge(way), ...range(7, (_, t) => at(1 - (t + .1) / 1.2, 0))];
  return [
    { fill: all, clear: true },
    ...tint ? [{ fill: all, ink: tint, opacity: .82 }] : [],
    { fill: side(-1), ink, shade: { from: at(.3, .1 * wide), to: at(.45, -wide), dense: [.85, .08], grain: 'pepper' } },
    { fill: side(1), ink, shade: { from: at(0, 0), to: at(.7, .3 * wide), dense: [.7, 0], grain: 'pepper' } },
    ...range(veins, i => [-1, 1].map(way => {
      const t = .16 + .62 * i / veins, reach = .78 * half(t + .12);
      return { line: [at(t, 0), at(t + .07, way * .45 * reach), at(t + .16, way * reach)], width: [.26, .2, .08], ink };
    })).flat(),
    { line: rib, width: [.6 * line + .25, .4, .15], ink },
    { line: up, width: [.7 * line, 1.25 * line, .8 * line, .5 * line], ink }, { line: down, width: [.7 * line, 1.7 * line, 1.1 * line, .5 * line], ink },
  ];
}

function sprig() {
  const stem = y => 4 * sin((y + 46) / 19), list = [], stalk = range(12, (_, t) => [stem(-46 + 82 * t), -46 + 82 * t]);
  for (const [y, x, top, bend, wide] of [[-35, -21, -21, 2.2, 4.2], [-27, 21, -10, -2.4, 4.7], [-16, -22, 3, 2.8, 5], [-5, 22, 13, -2.8, 4.9], [6, -18, 25, 2.4, 4.4], [16, 17, 34, -2.2, 3.9], [26, -10, 43, 1.6, 3.1]]) list.push(...leaf([stem(y), y], [x, top], wide, bend));
  list.push(...leaf([stem(35), 35], [4, 53], 2.9, -1.2, { veins: 4 }), { line: stalk, width: [1.25, 1, .8, .5] });
  // Buds on thin stalks between the leaves.
  for (const [y, x, top, r] of [[-42, 9.5, -38, 1.3], [21, -13, 30, 1]]) list.push({ line: [[stem(y), y], [mix(stem(y), x, .55), mix(y, top, .35)], [x, top]], width: [.4, .22] }, { circle: [x, top], r: r + .35, clear: true }, { circle: [x, top], r, shade: { from: [x - r, top - r], to: [x + r, top + r], dense: [1, .25], grain: 'smooth' } }, { circle: [x, top], r, width: .3 });
  return { size: [48, 104], shapes: list };
}

const at3 = (p, t) => [0, 1].map(k => (1 - t) ** 3 * p[0][k] + 3 * (1 - t) ** 2 * t * p[1][k] + 3 * (1 - t) * t * t * p[2][k] + t ** 3 * p[3][k]);
const put = ([x, y]) => x.toFixed(2) + ' ' + y.toFixed(2);
// A smooth path through points, as cubic curves.
const smoothly = points => points.slice(1).reduce((text, p, i) => {
  const a = points[max(0, i - 1)], b = points[i], c = points[min(points.length - 1, i + 2)];
  return text + ' C ' + [[0, 1].map(k => b[k] + (p[k] - a[k]) / 6), [0, 1].map(k => p[k] - (c[k] - b[k]) / 6), p].map(put).join(' ');
}, 'M ' + put(points[0]));

// A scythe of a wing between its front and its rear edge, two cubic curves from
// the shoulder to the tip: a black arm, short feathers under it and long ones
// that fan out to the tip.
function wing(front, rear) {
  const list = [], on = (t, s) => {
    const a = at3(front, min(1, t)), b = at3(rear, min(1, t));
    return [mix(a[0], b[0], s), mix(a[1], b[1], s)];
  };
  // A feather lies between two lines from the front to the rear edge, which lean to the tip.
  const feather = (t0, t1, s0, s1, lean, shade) => {
    const side = (t, s) => on(t + lean * ((s - s0) / (s1 - s0)) ** 1.4, s), q = s => s0 + (s1 - s0) * s, m = mix(t0, t1, .5);
    const shape = smoothly([side(t0, q(0)), side(t0, q(.5)), side(t0, q(.84)), side(mix(t0, t1, .16), q(.965)), side(mix(t0, t1, .56), q(1.015)), side(mix(t0, t1, .9), q(.94)), side(t1, q(.78)), side(t1, q(.4)), side(t1, q(0))]) + ' Z';
    list.push({ fill: shape, clear: true }, { fill: shape, shade: { from: side(m, q(.05)), to: side(m, q(.9)), dense: shade, grain: 'pepper' } }, { line: shape, width: .42 },
      { line: smoothly([side(m, q(.1)), side(m, q(.5)), side(m, q(.86))]), width: [.4, .3, .1] });
  };
  // From the tip in, so that each feather covers the root of the next.
  const long = [0, .11, .215, .315, .41, .5, .585, .665, .74, .81];
  for (let i = long.length - 1; i > 0; i--) feather(long[i - 1], long[i] + .012, .36, 1, .16, [1, 1, .5, .12, 0]);
  const short = [0, .1, .195, .285, .37, .45, .525, .595, .66];
  for (let i = short.length - 1; i > 0; i--) feather(short[i - 1], short[i] + .01, .2, .56, .06, [1, .95, .3, 0]);
  const arm = [...range(12, (_, t) => on(t, 0)), ...range(20, (_, t) => on(1 - t, .27 + .14 * max(0, min(1, (.42 - t) / .08)) + .45 * max(0, 1 - 5 * t)))];
  list.push({ fill: smoothly(arm) + ' Z' }, { line: smoothly(range(12, (_, t) => on(t, 0))), width: [.8, .9, .9, .7, .3] });
  return list;
}

// A swallow in flight, as sailors wore it: seen from the side and a little above.
function swallow() {
  const tail = [
    'M 9 -6.5 C 17 -9 27 -10.5 40 -8.5 C 29 -13.5 20 -14.5 11.5 -11.5 Z',
    'M 8 -8.5 C 13 -14 18 -23 20.5 -36 C 21 -24 19 -15 13 -9 Z',
    'M 10 -8 C 16 -12 21 -16 26 -21.5 C 23 -14.5 18 -10.5 12 -8 Z',
  ];
  const body = 'M -24 13.2 C -21.8 14 -20.6 15 -19 15.9 C -15.6 17.6 -11.6 16.2 -9 13 C -3 7.6 6 1.4 14 -9.6 C 7 -9.8 -1.5 -9 -7.5 -5 C -13 -1.6 -17.4 3.4 -19 8.8 C -19.9 11 -21.6 12.4 -24 13.2 Z';
  const back = 'M -24 13.2 C -21.8 14 -20.6 15 -19 15.9 C -15.6 17.6 -11.6 16.2 -9 13 C -3 7.6 6 1.4 14 -9.6 C 8 -7 1 -2 -4 2.6 C -7.4 6 -10.6 9 -14.6 10.6 C -17.4 11.8 -20.4 12.4 -24 13.2 Z';
  const throat = 'M -20.6 12.1 C -18.6 11.8 -16.4 11.2 -14.4 10.3 C -12.6 9.2 -12.4 6.8 -13.6 4.8 C -14.4 3.6 -15.2 3 -16.2 2.8 C -17.6 5 -18.6 6.8 -19.2 8.9 C -19.6 10.2 -20 11.2 -20.6 12.1 Z';
  return { size: [78, 82], shapes: [
    ...wing([[-9, 11], [-9, 24], [2, 38], [36, 39]], [[6, -1], [9, 9], [17, 24], [36, 39]]),
    ...tail.flatMap(fill => [{ line: fill, width: 1.2, clear: true }, { fill }]),
    { line: 'M 13.5 -9.6 C 20 -11.4 26 -11.4 33 -10.2 M 12.2 -11.6 C 16 -16 18.6 -22 19.6 -29', width: [.1, .45, .1], clear: true },
    ...wing([[-15, 6], [-28, 1], [-36, -14], [-25, -40]], [[2, -5], [-6, -10], [-17, -20], [-25, -40]]),
    { line: body, width: 1.5, clear: true }, { fill: body, clear: true },
    { fill: body, shade: { from: [-2, 1], to: [-8, -5], dense: [1, .45, .1, 0], grain: 'pepper' } },
    { fill: back }, { fill: throat, ink: 'red' }, { line: 'M -14.4 10.3 C -12.6 9.2 -12.4 6.8 -13.6 4.8 C -14.4 3.6 -15.2 3 -16.2 2.8', width: [.3, .55, .3] },
    { line: body, width: [.4, .8, .8, .5, .7, .8, .4] },
    ...range(6, i => ({ line: `M ${-9 + 3.1 * i} ${.2 - 1.25 * i} C ${-8.8 + 3.1 * i} ${-1.4 - 1.1 * i} ${-7.6 + 3.1 * i} ${-2 - 1.1 * i} ${-6.4 + 3.1 * i} ${-1.7 - 1.1 * i}`, width: [.12, .32, .12] })),
    { circle: [-17.6, 13.4], r: .95, clear: true }, { circle: [-17.5, 13.4], r: .5 },
    { line: 'M -23 13 C -21.4 12.9 -20.2 12.7 -19 12.4', width: [.1, .3, .1], clear: true },
  ] };
}

function compass() {
  const list = [{ circle: [0, 0], r: 25.6, shade: { from: [-15, 19], to: [17, -21], dense: [.02, .5], grain: 'dots' } }, { circle: [0, 0], r: 18.2, clear: true }];
  for (const [r, width] of [[29, .75], [27.4, .25], [18.6, .3], [17.4, .55]]) list.push({ circle: [0, 0], r, width });
  for (let i = 0; i < 72; i++) {
    const a = i * PI / 36, long = i % 18 === 0 ? 0 : i % 6 === 0 ? 3.4 : i % 2 ? 1.2 : 2;
    if (long) list.push({ line: [polar(27.4, a), polar(27.4 - long, a)], width: i % 6 ? .24 : .5 });
  }
  // A star point is two halves, one solid and one with a light shade.
  const point = (a, long, waist) => {
    const tip = polar(long, a), [l, r] = [polar(waist, a + PI / 4), polar(waist, a - PI / 4)];
    list.push({ line: [l, tip, r], sharp: true, width: 1.3, clear: true }, { fill: [[0, 0], l, tip, r], sharp: true, clear: true }, { fill: [[0, 0], l, tip], sharp: true }, { fill: [[0, 0], tip, r], sharp: true, shade: { from: [0, 0], to: polar(.75 * long, a), dense: [.65, 0], grain: 'pepper' } }, { line: [[0, 0], r, tip, [0, 0]], sharp: true, width: .4 });
  };
  for (let i = 0; i < 4; i++) point(PI / 4 + i * PI / 2, 19.5, 5.6);
  for (let i = 0; i < 4; i++) point(i * PI / 2, i === 1 ? 37 : 32, 6.4);
  list.push({ circle: [0, 0], r: 2.7, clear: true }, { circle: [0, 0], r: 2.5, width: .5 }, { circle: [0, 0], r: 1 });
  // An arrow head marks the north.
  list.push({ fill: [[0, 45], [2.4, 39.4], [0, 40.7], [-2.4, 39.4]], sharp: true });
  return { size: [66, 92], shapes: list };
}

// One repeat of a band: solid rows whose dots thin out over the skin, and a
// chain of lozenges, black on one side and hatched on the other.
function armband() {
  const w = 24, list = [], row = (y, high) => list.push({ fill: [[-13, y], [13, y], [13, y + high], [-13, y + high]], sharp: true });
  row(13.5, 5.5);
  row(-19, 5.5);
  for (const way of [-1, 1]) list.push({ fill: [[-12, way * 13.6], [12, way * 13.6], [12, way * 7], [-12, way * 7]], sharp: true, shade: { from: [0, way * 13.6], to: [0, way * 7], dense: [.6, .3, .1, 0], grain: 'dots' } }, { line: [[-13, way * 20.6], [13, way * 20.6]], width: .45 });
  for (const x of [-8, 0, 8]) {
    const lozenge = [[x - 3.7, 0], [x, 9], [x + 3.7, 0], [x, -9]];
    list.push({ fill: lozenge, sharp: true, clear: true }, { fill: [[x, 9], [x + 3.7, 0], [x, -9]], sharp: true });
    for (let i = 1; i < 6; i++) list.push({ line: [[x - 3.7 + .62 * i, -1.5 * i], [x, 9 - 3 * i]], width: .26 });
    list.push({ line: lozenge, sharp: true, closed: true, width: .5 }, { circle: [x + 4, 5.4], r: .55 }, { circle: [x + 4, -5.4], r: .55 });
  }
  return { size: [w, 42], wrap: true, shapes: list };
}

// A rose from a little above, its outer petals open and their rims rolled over.
function rose() {
  const list = [
    { line: 'M 1 -14 C 3 -22 -1 -30 2 -42', width: [2.4, 2, 1.5, .6], ink: 'dark_green' }, { line: 'M 2.2 -14 C 4.2 -22 .2 -30 2.8 -42 M .1 -14 C 1.9 -22 -1.9 -30 1.6 -42', width: [.6, .5, .3] },
    ...leaf([3, -17], [27, -20], 6.4, 3, { tint: 'green', line: .5 }), ...leaf([-1, -16], [-26, -23], 6.6, -3, { tint: 'green', line: .5 }), ...leaf([.5, -30], [18, -37], 4.4, 2, { tint: 'green', line: .45, veins: 4 }),
  ];
  // From the back to the front. `rim` is the part that rolls over, `foot` and
  // `tip` say where the shading starts and ends.
  const petal = ({ edge, rim, foot, tip, folds = '' }) => list.push(
    { line: edge, width: 1.1, clear: true }, { fill: edge, clear: true }, { fill: edge, ink: 'red' },
    { fill: edge, ink: 'dark_red', shade: { from: foot, to: tip, dense: [.9, .5, .1, 0], grain: 'smooth' } },
    { fill: edge, shade: { from: foot, to: tip, dense: [1, .8, .34, .08, 0], grain: 'pepper' } },
    ...folds ? [{ line: folds, width: [.4, .3, .08] }] : [],
    ...rim ? [{ line: rim, width: .9, clear: true, clip: edge }, { fill: rim, ink: 'red', clip: edge }, { line: rim, width: .45, clip: edge }] : [], { line: edge, width: [.7, .85, .75, .9, .7] });
  petal({ edge: 'M -13 14 C -18.6 23 -12 33 -2.4 31.6 C 1 31 2.4 29.6 4 30 C 13 31.4 19 23 14 14 Z', rim: 'M -20 20 C -14 40 14 40 20 20 C 15 26 9.6 27.4 4 26.2 C 1.8 25.8 .4 27.6 -2.6 28 C -8 28.6 -13.4 26 -15.6 20.6 Z', foot: [0, 17], tip: [0, 29] });
  petal({ edge: 'M -7 20 C -15 26 -27 20 -26 10 C -26 3 -18 -2 -10 1 Z', rim: 'M -14 26 C -36 26 -34 -4 -14 -2 C -20.4 3.4 -22.4 7.4 -22 12 C -21.6 17 -19.4 20.8 -16 23.6 Z', foot: [-10, 11], tip: [-23, 13] });
  petal({ edge: 'M 8 20 C 15 24 22.4 21.6 24.4 16.4 C 25.4 14 25 12.6 26 10.4 C 28 3 20 -3 10 1 Z', rim: 'M 14 26 C 36 26 34 -6 14 -4 C 19.6 -.6 22.6 4 21.8 9 C 21.4 11.4 20.4 12.6 20.2 15 C 19.8 18.4 17.8 20.8 14 21.4 Z', foot: [10, 11], tip: [23, 12] });
  petal({ edge: 'M -10 8 C -20 8 -29 0 -25 -9 C -22 -17 -10 -19 -2 -13 C 1 -6 -3 4 -10 8 Z', rim: 'M -26 -1 C -36 -22 -10 -26 2 -13.4 C -7 -13.8 -12 -13.4 -16 -11.4 C -20.4 -9.4 -23.4 -6.6 -25.6 -2.6 Z', foot: [-7, 2], tip: [-18, -11], folds: 'M -12 3 C -15 0 -17 -3 -18 -6.4 M -8 0 C -10 -4 -11 -7 -11.4 -10' });
  petal({ edge: 'M 10 7 C 20 7 29 -2 24.6 -11 C 20 -18.4 9 -18.6 2 -13 C -1 -6 3 3 10 7 Z', rim: 'M 26 -2 C 36 -24 8 -26 0 -13 C 7 -14.2 11.6 -14 15.6 -12.2 C 20 -10.4 23 -8 25.2 -4 Z', foot: [7, 1], tip: [18, -12], folds: 'M 12 2 C 15 -1 17 -4 17.6 -7.4 M 8 -1 C 10 -5 10.8 -8 11 -11' });
  petal({ edge: 'M -10 2 C -16 -7 -13 -19.6 -4 -20.4 C -1.4 -20.6 -.4 -19.4 1.6 -19.2 C 10.4 -18.6 14.4 -8 9 2 Z', rim: 'M -18 -8 C -16 -28 14 -28 18 -7 C 12 -9.6 9.4 -14.6 3.4 -15.4 C .4 -15.8 -1.4 -17.4 -4 -17 C -8.6 -16.2 -10.6 -12.4 -13.4 -9 Z', foot: [0, -4], tip: [0, -16.5], folds: 'M -5 -6 C -6.4 -9 -6.8 -11 -6.6 -13 M 4.6 -6 C 6.2 -9 6.8 -11 6.4 -13 M 0 -7 C -.4 -9.6 -.2 -12 .2 -13.6' });
  petal({ edge: 'M 3 24 C -7 27.6 -17 20 -16 10 C -15 1 -8 -5 1 -6 C -3 4 -5 14 3 24 Z', rim: 'M 6 26 C -12 34 -24 20 -17 11 C -11.6 19.4 -6 21.8 -.4 20.4 Z', foot: [-3, 6], tip: [-14, 13] });
  petal({ edge: 'M -3 24 C 8 27.4 17 19 16 9 C 15 0 8 -5.6 -1 -6 C 5 3 6 14 -3 24 Z', rim: 'M 18 8 C 24 30 2 32 -6 24.6 C 3.4 22.4 7.6 19.4 9.8 15.4 C 11.6 12.4 12.6 9 12.2 3 Z', foot: [3, 5], tip: [14, 14] });
  // The bud: petals wound round each other, darkest in the middle.
  petal({ edge: 'M -10 12 C -11 19 -5 23.4 1 23 C 7 22.6 11 18 10 11 C 9 4 5 0 0 0 C -5 0 -9 5 -10 12 Z', foot: [0, 12], tip: [0, 25] });
  petal({ edge: 'M 9 15.6 C 7.4 21.6 -2.6 23 -6 18.6 C -7 14 4 8.6 9.4 10.6 C 9.8 12.4 9.6 14 9 15.6 Z', foot: [2.4, 12], tip: [2, 21.6] });
  petal({ edge: 'M -8.8 9.4 C -10 15.6 -5.8 19.8 -.6 18.8 C 3.8 17.8 6 14.4 4.8 10.4 C 0 7.4 -5 7 -8.8 9.4 Z', foot: [.6, 10], tip: [-5, 17.4] });
  petal({ edge: 'M 5 13.4 C 4.6 16.6 -.4 17.2 -2.4 14.6 C -3.4 12.6 -1.6 9.4 1.6 8.8 C 4.4 9.4 5.2 11.4 5 13.4 Z', foot: [1, 10], tip: [1.6, 16.4] });
  list.push({ line: 'M 3.4 12.6 C 2.8 14.4 .2 14.4 -.2 12.8 C -.4 11.6 1 10.8 2 11.4', width: [.4, .45, .2] });
  petal({ edge: 'M 9.8 14.4 C 11 6 8 -4.6 -1 -6.4 C -8 -6 -12.6 2 -11 12 C -8 7.6 -4.4 6.4 -.4 7.8 C 3.4 9.4 7 11.6 9.6 14.6 Z', rim: 'M 12 18 C 8 14 0 6 -14 16 L -11.6 9 C -10.8 7.4 -7.4 3.8 -3 4 C 2.4 4.4 7.8 7.6 10.2 12 Z', foot: [0, -5], tip: [-1, 5.5], folds: 'M -5.6 -2 C -6.4 0 -6.6 1.4 -6.4 3 M 3.6 -2.6 C 5 0 5.6 2.4 5.6 5' });
  return { size: [60, 82], shapes: list };
}

// A crescent moon with stars, small enough for a wrist or behind an ear.
function moon() {
  const crescent = 'M 5 11.6 C -3.4 13 -11 7.4 -11.6 -.6 C -12 -8.6 -5 -14.4 3.4 -13 C 6 -12.4 8.2 -11 9.6 -9 C 3 -10.6 -3.4 -7 -4.4 -.8 C -5 4.6 -1 9.8 5 11.6 Z';
  const star = (x, y, r) => ({ fill: `M ${x} ${y + r} C ${x + .12 * r} ${y + .22 * r} ${x + .2 * r} ${y + .14 * r} ${x + .72 * r} ${y} C ${x + .2 * r} ${y - .14 * r} ${x + .12 * r} ${y - .22 * r} ${x} ${y - r} C ${x - .12 * r} ${y - .22 * r} ${x - .2 * r} ${y - .14 * r} ${x - .72 * r} ${y} C ${x - .2 * r} ${y + .14 * r} ${x - .12 * r} ${y + .22 * r} ${x} ${y + r} Z` });
  return { size: [26, 30], shapes: [
    { fill: crescent, shade: { from: [-12, -5], to: [-2, 4], dense: [1, .75, .35, .08], grain: 'dots' } }, { line: crescent, width: [.3, .75, .8, .75, .3, .45, .5, .3] },
    star(5.4, 1.6, 4.4), star(10, 8.4, 2.1), star(1.6, -5, 1.6), { circle: [9.6, -3], r: .38 }, { circle: [.8, 6.2], r: .3 }, { circle: [11.2, 2.6], r: .26 },
  ] };
}

/** Drawings by name. */
export const tattooArt = Object.freeze({ sprig: sprig(), swallow: swallow(), compass: compass(), armband: armband(), rose: rose(), moon: moon() });
