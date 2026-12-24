// Drawings for tattoos, our own work and free for any use (CC0, see LICENSE-CC0).
//
// `size` is width and height in millimetres, with the middle at zero and `y` up.
// Shapes go over one another in order:
//   { line, width, closed, sharp }  a pen line; `width` may be a list along it
//   { circle, r, width }            a disc, or a ring when it has a width
//   { fill, sharp }                 an area with a smooth or a sharp outline
// Each takes `ink`, `opacity`, `clear: true` for bare skin, and `shade:
// { from, to, dense: [a, b], grain }`, which goes from one density to another
// in 'pepper' (a needle that whips off the skin), in 'dots' or 'smooth'.

const { cos, sin, PI, hypot, sqrt, exp } = Math;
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
  for (const [y, x, top, r] of [[-31, 10, -25, 1.3], [21, -13, 30, 1]]) list.push({ line: [[stem(y), y], [mix(stem(y), x, .55), mix(y, top, .35)], [x, top]], width: [.4, .22] }, { circle: [x, top], r: r + .35, clear: true }, { circle: [x, top], r, shade: { from: [x - r, top - r], to: [x + r, top + r], dense: [1, .25], grain: 'smooth' } }, { circle: [x, top], r, width: .3 });
  return { size: [48, 104], shapes: list };
}

// A swallow from above in a turn: the wings dark with clear gaps between the
// feathers, a red throat and long tail streamers.
function swallow() {
  const list = [];
  const wing = (root, elbow, tip, trail, way) => {
    // The front edge, then feathers that fan from it, the longest at the tip.
    const front = t => [0, 1].map(k => (1 - t) ** 2 * root[k] + 2 * t * (1 - t) * elbow[k] + t * t * tip[k]);
    for (let i = 0; i < 8; i++) {
      const t = .12 + .088 * i, u = i / 9, end = [mix(trail[0], tip[0], u ** 1.15), mix(trail[1], tip[1], u ** 1.5)], [x, y] = front(t).map((v, k) => v + (end[k] - v) * Math.min(.5, 2.6 / hypot(end[0] - front(t)[0], end[1] - front(t)[1]))), dx = end[0] - x, dy = end[1] - y, l = hypot(dx, dy) || 1, n = [-dy / l * way, dx / l * way], w = mix(2, 1.15, u);
      const blade = [[x - n[0] * w, y - n[1] * w], [mix(x, end[0], .6) - n[0] * w, mix(y, end[1], .6) - n[1] * w], end, [mix(x, end[0], .55) + n[0] * w, mix(y, end[1], .55) + n[1] * w], [x + n[0] * w, y + n[1] * w]];
      list.push({ line: blade, closed: true, width: .75, clear: true }, { fill: blade, clear: true }, { fill: blade, shade: { from: [x, y], to: end, dense: [1, .42], grain: 'pepper' } }, { line: blade, closed: true, width: .3 }, { line: [[x, y], end], width: [.35, .15] });
    }
    const arm = [...range(9, (_, t) => front(t)), ...range(8, (_, t) => {
      const s = .93 - .93 * t, [x, y] = front(s), w = 4.4 * (1 - s) ** .7 + .5;
      return [x + (trail[0] - root[0]) * .02 * w, y - w];
    })];
    list.push({ line: arm, closed: true, width: 1, clear: true }, { fill: arm });
  };
  wing([3, 5], [15, 23], [35, 14], [8, -7], 1);
  wing([-3, 6], [-10, 27], [-33, 25], [-8, -5], -1);
  // Tail.
  for (const [way, x, y] of [[-1, -10, -34], [1, 8, -36]]) list.push({ fill: [[way * .3, -9], [way * 3, -12], [mix(way * 3, x, .55), -22], [x, y], [mix(way * 1.2, x, .35), -21]], sharp: false }, { line: [[mix(way * 2, x, .5), -21], [x * 1.02, y - 2]], width: [.8, .25] });
  const body = [[0, 15], [3, 12.5], [4.3, 7], [4, 0], [2.4, -8], [0, -13], [-2.4, -8], [-4, 0], [-4.3, 7], [-3, 12.5]];
  list.push({ line: body, closed: true, width: 1.3, clear: true }, { fill: body, clear: true }, { fill: body, shade: { from: [-4.5, 3], to: [4.5, 0], dense: [1, .22], grain: 'pepper' } }, { line: body, closed: true, width: [.6, .5, .4, .5, .6] });
  const head = [[-.6, 21.6], [2.7, 20.4], [3.6, 17.2], [2.6, 13.8], [0, 12.4], [-2.8, 13.8], [-3.6, 17], [-2.9, 20.2]];
  list.push({ line: head, closed: true, width: .9, clear: true }, { fill: head }, { fill: [[-.4, 25], [.9, 21.2], [-1.6, 21.2]], sharp: true });
  const throat = [[-2.4, 13.6], [0, 12.6], [2.4, 13.8], [2.6, 10.6], [0, 8.8], [-2.6, 10.6]];
  list.push({ line: throat, closed: true, width: .8, clear: true }, { fill: throat, ink: 'red' }, { circle: [1.7, 18.4], r: .55, clear: true });
  return { size: [74, 78], shapes: list };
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

// One breaking wave in fine lines that all run into the curl.
function wave() {
  const list = [], n = 9;
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1), points = [], cx = 9, cy = 5, turns = 1.55 - .75 * s, r = mix(12.5, 3.4, s ** .8);
    // Up the back of the wave, over the crest, and round into the curl.
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      points.push([mix(-36 + 2.5 * s, cx - 1, t), mix(-11 - 6 * s, cy + r, t * t * (3 - 2 * t)) - 1.4 * sin(PI * t) * (1 - s)]);
    }
    for (let k = 1; k <= 22; k++) {
      const t = k / 22, a = PI / 2 - 2 * PI * turns * t, q = r * exp(-1.15 * t * turns);
      points.push([cx + q * cos(a) * 1.12, cy + q * sin(a)]);
    }
    list.push({ line: points, width: i ? [.2, .34, .36, .28, .12] : [.35, .6, .75, .6, .25] });
  }
  // The trough in front, and small ripples under it.
  for (let i = 0; i < 6; i++) list.push({ line: range(9, (_, t) => [mix(-30 + 5 * i, 37 - 2.2 * i, t), -11.5 - 2.3 * i + 2.2 * sin(5.2 * t + .55 * i) * (1 - .12 * i) + 4.5 * (1 - i / 6) * t ** 3]), width: [.1, .4, .3, .1] });
  // Spray, and a low sun behind.
  for (const [x, y, r] of [[17, 21, .55], [21, 18.5, .4], [23.5, 14, .5], [13, 22.5, .35], [25, 9.5, .32], [27, 17, .3], [19, 24.5, .28]]) list.push({ circle: [x, y], r });
  list.push({ line: range(17, (_, t) => polar(9, PI * mix(.02, 1.02, t), -17, 12)), width: [.2, .4, .2] });
  for (let i = 0; i < 7; i++) list.push({ line: [polar(11, PI * (.08 + .14 * i), -17, 12), polar(i % 2 ? 13 : 14.6, PI * (.08 + .14 * i), -17, 12)], width: [.4, .15] });
  return { size: [78, 56], shapes: list };
}

// One repeat of a band: solid rows, triangles that leave the skin free, fine lines.
function armband() {
  const w = 14, list = [], row = (y, high) => list.push({ fill: [[-9, y], [9, y], [9, y + high], [-9, y + high]], sharp: true });
  row(13, 4.5);
  row(-17.5, 4.5);
  for (const y of [19.3, 11.4, -11.4, -19.3]) list.push({ line: [[-8, y], [8, y]], width: .5 });
  // Two rows of teeth that leave a zigzag of skin, with a diamond in each gap.
  for (const way of [-1, 1]) for (const x of [-7, 0, 7]) list.push({ fill: [[x - 3.1, way * 9.9], [x + 3.1, way * 9.9], [x, way * 3.6]], sharp: true });
  for (const x of [-7, 0, 7]) list.push({ fill: [[x - 2.6, 0], [x, 2.5], [x + 2.6, 0], [x, -2.5]], sharp: true }, { circle: [x + (x > 0 ? -3.5 : 3.5), 0], r: .55 });
  return { size: [w, 42], wrap: true, shapes: list };
}

function rose() {
  const list = [], cx = 0, cy = 9;
  list.push({ line: [[0, 0], [1.5, -12], [-1, -24], [1, -37]], width: [1.6, 1.4, 1.1, .7], ink: 'dark_green' }, { line: [[.7, 0], [2.2, -12], [-.3, -24], [1.5, -37]], width: [.4, .35, .3] });
  list.push(...leaf([1, -12], [19, -8], 4.6, 2, { tint: 'green' }), ...leaf([-1, -21], [-19, -13], 4.8, -2, { tint: 'green' }), ...leaf([0, -28], [14, -29], 3.4, 1.6, { tint: 'green', veins: 4 }));
  // Petals from the outside in. Each hides the ones behind it, is dark at its
  // foot and has a rim that rolls over.
  const petal = (a, from, to, wide, turn) => {
    const at = (r, s) => polar(r, a + s, cx, cy), edge = [at(from, -.9 * wide), at(mix(from, to, .6), -1.05 * wide), at(.97 * to, -.62 * wide), at(1.03 * to, -.12 * wide + turn), at(.98 * to, .55 * wide), at(mix(from, to, .6), 1.05 * wide), at(from, .9 * wide)];
    const shape = [...edge, at(.4 * from, 0)], rim = [at(.95 * to, -.7 * wide), at(1.03 * to, -.12 * wide + turn), at(.97 * to, .6 * wide), at(.925 * to, .1 * wide + turn)];
    list.push({ line: shape, closed: true, width: .9, clear: true }, { fill: shape, clear: true }, { fill: shape, ink: 'red', opacity: .9 }, { fill: shape, ink: 'dark_red', shade: { from: at(from, 0), to: at(.95 * to, 0), dense: [1, 0], grain: 'smooth' } }, { fill: shape, shade: { from: at(from, .5 * wide), to: at(mix(from, to, .7), -.2 * wide), dense: [.75, 0], grain: 'pepper' } }, { fill: rim, ink: 'red' }, { line: rim.slice(2).concat([rim[0]]), width: [.12, .3, .12] }, { line: edge, width: [.3, .55, .75, .5, .7, .5, .3] });
  };
  for (let i = 0; i < 5; i++) petal(.35 + i * 2 * PI / 5, 8, 17.5, .74, i % 2 ? .1 : -.08);
  for (let i = 0; i < 5; i++) petal(1.02 + i * 2 * PI / 5, 5.4, 12.6, .76, i % 2 ? -.12 : .1);
  for (let i = 0; i < 4; i++) petal(.2 + i * PI / 2, 2.8, 8.4, .92, .1);
  list.push({ circle: [cx, cy], r: 4.6, clear: true }, { circle: [cx, cy], r: 4.5, ink: 'red' }, { circle: [cx, cy], r: 4.5, ink: 'dark_red', shade: { from: [cx + 1, cy - 1], to: [cx - 3, cy + 3.6], dense: [1, .1], grain: 'smooth' } }, { circle: [cx, cy], r: 4.5, width: .5 });
  list.push({ line: range(26, (_, t) => polar(4.1 * sqrt(1 - .93 * t), 1 + 13 * t, cx + .3 * t, cy - .2 * t)), width: [.6, .5, .4, .3] });
  return { size: [48, 78], shapes: list };
}

/** Drawings by name. */
export const tattooArt = Object.freeze({ sprig: sprig(), swallow: swallow(), compass: compass(), wave: wave(), armband: armband(), rose: rose() });
