// Where a face folds. A crease is a line on the face map with a depth and a
// half width in millimetres. Creases that run across the face and those that
// run down it go to separate layers, because skin pressed together from above
// opens the first and skin pressed from the side opens the second.
//
// Places and spacing follow the muscles that make the lines (Lemperle et al.
// 2001, Plast Reconstr Surg 108:1735): frontalis, corrugator, procerus,
// orbicularis oculi and oris, zygomaticus and mentalis.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from 'three';
import { bell, chartAt, random, smooth, UNIT, uvAt, WINDOW } from './chart.mjs';
import { pixels } from '../shared/pixels.mjs';
import { finish, rows } from '../shared/pose-grid.mjs';

const { abs, cos, exp, floor, hypot, max, min, PI, sin, sqrt } = Math;
export const DEEP = 2;    // millimetres that a full scale height stands for
export const SOFT = 1.8;   // millimetres over which a fold down a relaxed face is rounded
export const FULL = 2.2;   // how much deeper such a valley is drawn, since rounding takes from its depth
export const NARROW = [.56, .78]; // opening at which it begins to draw in, and at which it is a narrow line
export const DEEPER = .8;  // how much further than at rest a pressed line of the oldest skin opens
const SLOPE = 2;           // steepest slope the map can hold
export const METRES = UNIT / 1000 / .3; // metres to one unit of UV

const across = 0, down = 1;
// The smile fold and the fold below the corner of the mouth, on the flat map. The
// adult smile fold bends round the corner of the mouth and runs out beside the other.
const SMILE_YOUNG = [[.05, .436], [.067, .455], [.0895, .492], [.1085, .53], [.1185, .57], [.12, .61]];
export const SMILE = [...SMILE_YOUNG.slice(0, -1), [.1205, .61], [.1178, .645], [.1135, .678]];
export const CORNER = [[.078, .59], [.0865, .615], [.093, .645], [.095, .685]];
/** Whether the skin of a face is still firm, from the shares of its lines of age. */
export const isFirm = lines => !(lines?.smile >= .25);

// Some folds are drawn in by the muscles that end in them, although the skin on
// both sides moves together: the smile fold by those that lift the lip and its
// corner, the frown by the corrugators. Targets in `led` turn the cheek over the
// whole fold at once. There the triangles beside it are pressed unevenly, which
// would break the line into pieces, so `by` alone says how far it opens.
const led = ['smile', 'expr_smile_duchenne', 'expr_smile_social', 'expr_laugh'];
const smilePull = { smile: .08, expr_laugh: .025, expr_dimpler_smirk: .1, expr_upper_lip_raise: .08 };
const frownPull = { path: [[.021, .345], [.022, .25]], from: .235, to: .27, by: { expr_brow_furrow: .14 } };
// The muscle round the eye draws the skin beside its outer corner into a fan and gathers the
// lower lid, though on the model that skin glides along whole. Only a felt smile does so, no
// polite one. The muscle of the chin dimples the pad that it lifts and spreads.
const eyePulls = [
  { layer: across, path: [[.172, .347], [.235, .352]], reach: [.066, .03], by: { smile: .05, expr_smile_duchenne: .11, expr_laugh: .05, expr_lid_tighten: .17, expr_nose_wrinkle: .02 } },
  { layer: across, path: [[.086, .374], [.114, .388], [.145, .388]], reach: [.034, .016], by: { expr_lid_tighten: .15 }, led: ['expr_lid_tighten'] },
];
const chinPull = { layer: across, path: [[0, .674], [.026, .68]], reach: [.05, .032], by: { expr_chin_frown: .22, expr_lip_pout_bite: .06 }, led: ['expr_chin_frown'] };
// The brow lifts the whole forehead against the scalp, so its folds reach further than the brow's own way.
const frontPulls = [
  { layer: across, path: [[0, .195], [.1, .195]], reach: [.062, .034], by: { expr_brow_raise: .06 } },
  { layer: across, path: [[0, .195], [.03, .195]], reach: [.062, .034], by: { expr_inner_brow_raise: .05 } },
];
// Rounded lips lose half of their width. Their flesh takes most of that up in depth, and only
// what is left gathers the skin into lines.
const rounding = { path: [[0, .58], [.035, .58]], reach: [.095, .06], by: { expr_lip_pucker: .15, expr_lip_funnel: .09 }, led: ['expr_lip_pucker', 'expr_lip_funnel'] };
const PULLS = {
  adult: [{ path: SMILE, from: .72, to: .64, by: { ...smilePull, expr_smile_duchenne: .13, expr_smile_social: .11 }, led }, frownPull, ...frontPulls, ...eyePulls, chinPull, rounding],
  young: [{ path: SMILE_YOUNG, from: .62, to: .56, by: { ...smilePull, expr_smile_duchenne: .09, expr_smile_social: .08 }, led }, frownPull],
};

/**
 * Shade in the folds beside the mouth, where the cheek keeps the light off: 0 to
 * 1 beside a full smile fold and a full fold from the corner of the mouth. It is
 * darkest in the crease and fades slowly up the cheek, quickly towards the lip.
 */
export function foldShade(s, y) {
  return [[SMILE, [.6, 1, .96, .95, .94, .88, .58, 0]], [CORNER, [.2, .7, .5, 0]]].map(([path, deep]) => {
    let near = Infinity, shade = 0;
    for (let i = 0; i + 1 < path.length; i++) {
      const [[a, b], [c, d]] = [path[i], path[i + 1]], x = abs(s) - a, z = y - b, t = max(0, min(1, (x * (c - a) + z * (d - b)) / ((c - a) ** 2 + (d - b) ** 2)));
      const p = x - t * (c - a), q = z - t * (d - b), far = hypot(p, q) * UNIT;
      if (far >= near) continue;
      near = far;
      shade = (deep[i] + t * (deep[i + 1] - deep[i])) * exp(-((far / (p * (d - b) - q * (c - a) > 0 ? 6.5 : 2.2)) ** 2));
    }
    return shade;
  });
}

/**
 * Pressure across the lines of one layer, by default those that run down the face, which a
 * target adds to what the surface shows, and the share of the surface's own that it replaces.
 */
export function foldPull(name, s, y, adult = true, layer = down) {
  const [, whole, side] = /^(.+?)(_[lr])?$/.exec(name);
  if (side && (side === '_l') !== s > 0) return [0, 0];
  let sum = 0, instead = 0;
  for (const { layer: on = down, path, reach = [.05, .02], from, to, by, led } of adult ? PULLS.adult : PULLS.young) if (on === layer && by[whole]) {
    let near = Infinity;
    for (let i = 0; i + 1 < path.length; i++) {
      const [[a, b], [c, d]] = [path[i], path[i + 1]], t = max(0, min(1, ((abs(s) - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2)));
      near = min(near, hypot(abs(s) - a - t * (c - a), y - b - t * (d - b)));
    }
    sum += by[whole] * smooth(...reach, near) * (to ? smooth(from, to, y) : 1);
    if (led?.includes(whole)) instead = max(instead, smooth(...reach, near));
  }
  return [sum, instead];
}

function anatomy(firm, adult) {
  const lines = [];
  // `ends` thins a line towards its ends, `wander` lets it stray from the curve,
  // `swell` is how far the skin rounds up beside it, and `soft` is the share of
  // the depth that lies in a wide valley instead of the line at its bottom.
  // `roll` makes a fold instead of a line: the skin on the outer side turns over
  // the crease in a round edge of this height in millimetres, highest `turn`
  // millimetres away, and the inner side runs flat into it. `course` lists how
  // deep it is at even steps from its beginning to its end.
  const line = (layer, depth, width, points, { both = true, wander = 1, ends = [.25, .3], broken = 0, swell = .42, soft = 0, roll = 0, turn = 3, step = 0, course = null } = {}) => {
    lines.push({ layer, depth, width, points, wander, ends, broken, swell, soft, roll, turn, step, course });
    if (both) lines.push({ layer, depth, width, points: points.map(([s, y]) => [-s, y]), wander, ends, broken, swell, soft, roll, turn, step, course });
  };
  // Forehead. Soft horizontal folds across several heights (no high-frequency breaks that read as dots).
  const wing = (depth, points, broken = .08) => line(across, depth, 1.65, points, { both: false, ends: [.32, .36], broken, soft: .72, swell: .45 });
  wing(.64, [[-.11, .246], [-.05, .239], [.01, .245], [.07, .24], [.13, .249]]);
  wing(.88, [[-.155, .214], [-.095, .201], [-.045, .202], [0, .209], [.05, .202], [.1, .2], [.15, .213]]);
  wing(.74, [[-.145, .18], [-.095, .164], [-.045, .165], [-.008, .171]]);
  wing(.66, [[.006, .175], [.05, .166], [.095, .165], [.138, .176]]);
  wing(.54, [[-.12, .148], [-.06, .142], [0, .146], [.06, .143], [.12, .15]]);
  wing(.46, [[-.055, .124], [-.005, .13], [.045, .124], [.09, .128]]);
  line(across, .12, 1.1, [[.02, .224], [.06, .22], [.11, .224]], { broken: .15, wander: 1.1, soft: .5 });
  line(across, .1, 1.1, [[-.1, .14], [-.06, .142], [-.03, .146]], { both: false, broken: .15, wander: 1.1, soft: .5 });
  // Frown: two lines that lean towards each other between the heads of the brows,
  // one long and deep, one short. Full pads stand beside them, and finer lines
  // end at other heights.
  line(down, 1.25, .9, [[.0245, .342], [.021, .318], [.0215, .291], [.0265, .262]], { both: false, ends: [.45, .65], swell: .42, wander: .6, soft: .62 });
  line(down, .85, .75, [[-.027, .334], [-.0235, .316], [-.0225, .3], [-.0245, .281]], { both: false, ends: [.45, .6], swell: .36, wander: .7, soft: .64 });
  line(down, .3, .55, [[.041, .309], [.0445, .295], [.0495, .279]], { both: false, ends: [.4, .6] });
  line(down, .24, .5, [[-.0405, .318], [-.0435, .299], [-.0505, .27]], { both: false, ends: [.3, .7] });
  // Root of the nose, and the slanting lines on its sides.
  for (const [y, d] of [[.317, .22], [.335, .3], [.352, .2]]) line(across, d, 1, [[-.03, y - .006], [0, y], [.03, y - .006]], { both: false, soft: .5 });
  line(across, .34, .8, [[.022, .347], [.038, .36], [.052, .381]]);
  line(across, .3, .8, [[.02, .368], [.036, .383], [.048, .405]]);
  line(across, .2, .7, [[.024, .392], [.035, .402], [.044, .42]]);
  // Crow's feet fan out from beside the corner of the eye. Each
  // starts at its own distance, the lowest bend a little towards the cheekbone, and
  // finer lines lie between.
  for (const [angle, from, to, depth, bend] of [[-33, .026, .08, .34, -.18], [-16, .02, .1, .62, -.08], [3, .022, .108, .66, .05], [20, .019, .102, .6, .13], [37, .023, .092, .44, .2],
    [-24, .058, .092, .15, -.1], [-7, .05, .088, .18, .02], [12, .061, .104, .17, .08], [28, .054, .085, .15, .15]]) {
    const points = [];
    for (let i = 0; i <= 4; i++) {
      const r = from + (to - from) * i / 4, a = angle * PI / 180 + bend * (i / 4) ** 2;
      points.push([.147 + r * cos(a), .347 + .9 * r * sin(a)]);
    }
    line(across, depth, .85, points, { ends: [.3, .6], wander: 1.1, soft: .55, swell: .28 });
  }
  // Under the eye: folds along the lid that part from each other outwards, and
  // the long one that ends the socket.
  line(across, .38, .6, [[.082, .367], [.096, .378], [.114, .384], [.131, .381]], { ends: [.25, .5], wander: 1.2 });
  line(across, .32, .7, [[.071, .374], [.09, .392], [.115, .401], [.152, .4]], { ends: [.3, .5], broken: .4, wander: 1.3 });
  line(across, .16, .7, [[.079, .399], [.092, .412], [.108, .418]], { ends: [.3, .5], broken: .5, wander: 1.5 });
  line(across, .12, .45, [[.121, .389], [.139, .388], [.158, .379]], { ends: [.4, .5], wander: 1.6 });
  // Smile and corner folds: firm skin relies on geometry rather than drawn
  // normal-map slopes (which read as a scar or dark corner pinch); older skin
  // carries the fold on the same path as `ageing/face.mjs` so it deepens with a
  // smile or laugh. It stands open as far as its end and gets shallower on the way.
  if (!firm && adult) {
    line(down, .62, 1.5, SMILE, { wander: .55, step: 4, course: [.55, 1, .97, .96, .96, .96, .95, .92, .85, .7, .47, .2, 0] });
    line(down, .40, 1.9, CORNER, { ends: [.5, .6], wander: .5, step: 2.4 });
  } else if (!firm) {
    line(down, .62, 1.5, SMILE_YOUNG, { wander: .55, step: 4, course: [.55, 1, .95, .85, .74, .7, .6, .4, .18, 0] });
    line(down, .55, 1.4, CORNER, { ends: [.4, .55], wander: .5, step: 2.4 });
  }
  // Fine lines standing round the lips.
  const next = random(47);
  for (let i = 0; i < 9; i++) {
    const s = -.05 + .0125 * i + .004 * (next() - .5), lean = .16 * s;
    line(down, .27 + .13 * next(), .6, [[s, .55], [s + lean, .526], [s + 1.8 * lean, .508 + .008 * next()]], { both: false, ends: [.05, .6] });
    line(down, .17 + .1 * next(), .55, [[.85 * s, .612], [.85 * s + .8 * lean, .633], [.85 * s + 1.4 * lean, .643]], { both: false, ends: [.05, .6] });
  }
  // The red of the lips is pleated from the moist inner edge to the border, least at the corners.
  for (const [top, bottom, reach] of [[.5445, .582, .058], [.584, .6175, .052]]) {
    for (let s = -reach; s < reach; s += .0042 + .0026 * next()) {
      const edge = 1 - (abs(s) / reach) ** 2, middle = .583, lean = .1 * s;
      const a = middle + (top - middle) * (.3 + .7 * edge), b = middle + (bottom - middle) * (.3 + .7 * edge);
      line(down, (.11 + .11 * next()) * smooth(0, .6, edge), .3 + .16 * next(), [[s + (top < middle ? lean : 0), a], [s, (a + b) / 2], [s + (top < middle ? 0 : lean), b]],
        { both: false, ends: [.2, .2], wander: .8 });
    }
  }
  // The edges of the flat muscle of the throat, where it tenses. At rest an old neck has them in its shape.
  line(down, .7, 2.6, [[.034, .735], [.04, .78], [.05, .85]], { ends: [.3, .2] });
  // Chin: the bow under the lower lip. A grown chin that tenses dimples in `pits` instead of lines.
  line(across, .5, 2.1, [[-.055, .634], [-.03, .6445], [0, .648], [.03, .6445], [.055, .634]], { both: false, ends: [.3, .3], wander: .5 });
  if (!adult) for (let i = 0; i < 26; i++) {
    const s = .088 * (next() - .5), y = .662 + .045 * next(), a = 2 * PI * next(), r = .004 + .004 * next();
    line(across, .14 + .12 * next(), 1.6, [[s - r * cos(a), y - .6 * r * sin(a)], [s, y + .001], [s + r * cos(a), y + .6 * r * sin(a)]], { both: false, ends: [.4, .4] });
  }
  return lines;
}

// Smooth curve through the points, sampled about every third of a millimetre.
function trace({ points, wander, broken, ends, width, course }, next) {
  const out = [], n = points.length;
  const phases = Array.from({ length: 6 }, () => 2 * PI * next());
  const at = i => points[max(0, min(n - 1, i))];
  let along = 0, last;
  for (let i = 0; i + 1 < n; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const steps = max(2, Math.ceil(hypot(c[0] - b[0], c[1] - b[1]) * UNIT / .35));
    for (let k = i ? 1 : 0; k <= steps; k++) {
      const t = k / steps, p = [0, 1].map(j => .5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t
        + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t) * UNIT);
      if (last) along += hypot(p[0] - last[0], p[1] - last[1]);
      last = p;
      out.push([p[0], p[1], along]);
    }
  }
  // A fine line deepens and fades as it goes. A wide fold runs evenly.
  const total = along, uneven = course ? .3 : smooth(3, 1.5, width);
  return out.map(([x, y, l], i) => {
    const [px, py] = out[max(0, i - 1)], [qx, qy] = out[min(out.length - 1, i + 1)], length = hypot(qx - px, qy - py) || 1;
    const stray = wander * (.34 * sin(l / 3.1 + phases[0]) + .11 * sin(l / 1.3 + phases[1]) + .03 * sin(l / .5 + phases[2]));
    const t = l / total, k = course && min(course.length - 2, floor(t * (course.length - 1)));
    const end = course ? smooth(0, .12, t) * (course[k] + (course[k + 1] - course[k]) * (t * (course.length - 1) - k)) : smooth(0, ends[0], t) * smooth(1, 1 - ends[1], t);
    const wave = .5 + .5 * sin(l / 4.1 + phases[3]) * sin(l / 9.7 + phases[4]);
    return [x - stray * (qy - py) / length, y + stray * (qx - px) / length, end * (1 - broken * wave) * (.76 + uneven * (.16 * sin(l / 2.7 + phases[5]) + .08 * sin(l / 1.1 + phases[2]))),
      (qx - px) / length, (qy - py) / length, t];
  });
}

// Noise between 0 and 1 that is smooth over one unit each way.
const table = (next => Float32Array.from({ length: 4096 }, next))(random(83));
function noise(x, y) {
  const i = floor(x), j = floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  const o = Math.imul(i, 157) + Math.imul(j, 1013), p = table[o & 4095], q = table[o + 1013 & 4095];
  return (p + (table[o + 157 & 4095] - p) * u) * (1 - v) + (q + (table[o + 1170 & 4095] - q) * u) * v;
}
// Where fine lines show: all over the face but for the lips, the nose and most of the chin.
const lined = (d, y) => smooth(.08, .13, y) * smooth(.73, .69, y) * smooth(.285, .2, d) * (1 - bell(y, .582, .034) * smooth(.1, .07, d)) * (1 - smooth(.085, .05, d) * smooth(.3, .34, y) * smooth(.5, .47, y)) * (1 - .5 * smooth(.6, .66, y));

// Old skin is finely lined all over. The lines are the levels of a noise that is
// long one way and short the other, so they wander, part and meet again. One set
// runs with the smile fold, soft enough not to look scratched, the other crosses it and lies level on the forehead.
function crepe(s, y) {
  const d = abs(s);
  const face = lined(d, y);
  if (!face) return [0, 0];
  const cheek = smooth(.3, .42, y), stray = .012 * noise(40 * s + 9, 34 * y) + .004 * noise(130 * s, 120 * y + 5);
  const line = (across, along, near, long, seed, soft = 1) => {
    const wide = noise(across / near + seed, along / long + seed), fine = noise(across / near * 2.3 + seed + 31, along / long * 1.7 + seed), much = .35 + .9 * noise(across * 22 + seed, along * 22 + 3);
    return -much * (exp(-(((wide - .5) / (.075 * soft)) ** 2)) + .5 / soft ** 2 * exp(-(((fine - .5) / (.1 * soft)) ** 2)));
  };
  return [face * .062 * line(y + .3 * cheek * d + stray, s, .0066, .05, 7), face * cheek * smooth(.27, .15, d) * .038 * line(d - .42 * (y - .45) + stray, y, .0072, .045, s < 0 ? 57 : 19, 1.5)];
}

// Soft hollows of a tensed chin, no two alike: some long and shallow, some small, about 5 mm apart.
// Each is `[s, y, depth, length, width, cos, sin]` in millimetres.
const pits = (next => Array.from({ length: 35 }, (_, i) => {
  const row = floor(i / 7), s = UNIT * .015 * (i % 7 - 3 + .5 * (row & 1) + 1.2 * (next() - .5)), y = UNIT * (.656 + .013 * (row + 1.2 * (next() - .5)));
  const width = .9 + .8 * next(), angle = 1.4 * (next() - .5);
  return [s, y, (.1 + .24 * next()) * onPad(s / UNIT, y / UNIT), width * (1.1 + 1.3 * next()), width, cos(angle), sin(angle)];
}))(random(29));
/** How far a place lies on the pad of the chin. */
function onPad(s, y) { return smooth(.066, .022, hypot(s, 1.25 * (y - .682))); }
function dimpled(s, y) {
  if (hypot(s, y - .682) > .08) return 0;
  return -pits.reduce((sum, [a, b, depth, length, width, c, d]) => {
    const p = s * UNIT - a, q = y * UNIT - b;
    return sum + depth * exp(-.5 * (((p * c + q * d) / length) ** 2 + ((q * c - p * d) / width) ** 2));
  }, 0);
}

const drawn = [];
const traced = (firm = false, adult = true) => drawn[firm ? 0 : adult ? 1 : 2] ??= (() => {
  const next = random(11);
  return anatomy(firm, adult).map(line => ({ ...line, path: trace(line, next) }));
})();

/**
 * Height of the fully open creases in millimetres, as two square images over
 * the window of the face. Rows run along V and columns along U. `firm` skin
 * folds softly beside the mouth and has no fine lines.
 */
export const creaseHeights = (size, firm) => finish(measuredCreases(size, firm));
function* measuredCreases(size, firm) {
  const layers = [new Float32Array(size * size), new Float32Array(size * size)];
  const texel = METRES * 1000 * WINDOW.size / size; // millimetres
  const nearest = new Float32Array(size * size).fill(Infinity), share = new Float32Array(size * size), outer = new Float32Array(size * size), way = new Float32Array(size * size);
  let seen = 0;
  for (const { layer, depth, width, swell, soft, roll, turn, step: slope, path } of traced(firm)) {
    const reach = max((4.6 + 2.6 * soft) * width, 3.2 * turn * (roll > 0), 4 * slope), touched = [];
    // Samples closer than a third of the half width add nothing. Each stands
    // for a short straight piece, so the floor of the crease stays even.
    const step = max(1, floor(width / 3 / .35)), half = .5 * step * .4;
    for (let k = 0; k < path.length; k += step) {
      const [x, y, strength, tx, ty, t] = path[k], before = path[k - step] ?? path[k], after = path[k + step] ?? path[k];
      const [u, v] = uvAt(x / UNIT, y / UNIT), px = (u - WINDOW.u) / WINDOW.size * size - .5, py = (v - WINDOW.v) / WINDOW.size * size - .5;
      const r = reach / texel;
      if ((seen += (2 * r + 1) ** 2) > 98304) {
        seen = 0;
        yield;
      }
      for (let j = max(0, Math.ceil(py - r)); j <= min(size - 1, floor(py + r)); j++) {
        for (let i = max(0, Math.ceil(px - r)); i <= min(size - 1, floor(px + r)); i++) {
          const o = j * size + i, a = (i - px) * texel, b = (j - py) * texel, on = a * ty - b * tx, along = max(0, abs(on) - half), beside = a * tx + b * ty;
          const d = Math.sqrt(along * along + beside * beside);
          if (d >= reach || d >= nearest[o]) continue;
          if (nearest[o] === Infinity) touched.push(o);
          nearest[o] = d;
          const next = on < 0 ? before : after, part = min(1, abs(on) / (.35 * step));
          share[o] = strength + (next[2] - strength) * part;
          way[o] = t + (next[5] - t) * part;
          outer[o] = x < 0 ? beside : -beside;
        }
      }
    }
    const out = layers[layer];
    yield;
    for (let n = 0; n < touched.length; n++) {
      if (n % 32768 === 32767) yield;
      const o = touched[n], x = nearest[o] / width;
      // A narrow floor in a soft valley, and skin that rounds up on both sides.
      const wall = (1 - soft) * exp(-1.5 * x * x / (.35 + x)) + soft * exp(-x * x / 3.2);
      const shoulder = swell * exp(-(((x - 2.1 - 1.4 * soft) / (1.05 + .6 * soft)) ** 2)) * (1 - x * width / reach);
      let h = depth * share[o] * (shoulder - wall);
      if (roll) {
        // On the outer side the round edge drops into the crease, on the inner
        // side the skin runs down to it. The edge grows out of the flat skin at
        // the beginning and sinks back into it at the end.
        const far = nearest[o] / turn, side = smooth(-.3 * width, .3 * width, outer[o]), up = hypot(far, .12) - .12;
        const round = up * exp(1 - up) * smooth(3.2, 1.4, far) * smooth(0, .24, way[o]) * smooth(1, .75, way[o]);
        const flat = .75 * exp(-.6 * x * x) + .25 * exp(-x * x / 6), edge = depth * exp(-.6 * x * x) - roll * round;
        h = -share[o] * (depth * flat + (edge - depth * flat) * side);
      }
      if (slope) {
        // The cheek hangs over the lip: flat skin runs right up to the line on the
        // inner side, on the outer side it climbs slowly out of the shade.
        const d = Math.sqrt(nearest[o] ** 2 + .04) - .2, side = smooth(-.25 * width, .25 * width, outer[o]);
        h = -share[o] * depth * smooth(4 * slope, 2.4 * slope, nearest[o]) * (exp(-1.4 * d / width) * (1 - side) + exp(-d / slope) * side);
      }
      // A line cuts through the swelling of another without a step.
      const old = out[o];
      out[o] = old < 0 ? h < 0 ? min(old + .35 * h, h) : old + h - .5 * min(h, -old) : h < 0 ? max(old + 2 * h, h) : max(old, h);
      nearest[o] = Infinity;
    }
  }
  yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const o = j * size + i, [s, y] = chartAt(WINDOW.u + (i + .5) / size * WINDOW.size, WINDOW.v + (j + .5) / size * WINDOW.size);
      layers[0][o] += dimpled(s, y);
      if (firm) continue;
      const fine = crepe(s, y);
      // The floor of a deep line has no room for finer ones.
      layers[0][o] += fine[0] * smooth(-.5, 0, layers[0][o]);
      layers[1][o] += fine[1] * smooth(-.5, 0, layers[1][o]);
    }
  });
  return layers;
}

function filtered(texture) {
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const maps = new Map();

/**
 * Slopes of both sets of creases, and above them in one picture their heights, shared by all
 * figures of one level with `firm` skin or with lines of age. It is no array of two layers, as some
 * graphics drivers read those without anisotropy where a shader brings its own slopes.
 */
export function* creaseMaps(size = 1024, firm = false) {
  const key = firm ? -size : size;
  if (maps.has(key)) return maps.get(key);
  const texture = new DataTexture(null, size, 2 * size);
  yield* pixels(texture.image, () => creasePixels(size, firm));
  // Another figure may have drawn them in the meantime.
  if (maps.has(key)) return maps.get(key);
  const result = {
    texture: filtered(texture),
    // Multiply a coded slope with this to get metres per unit of UV.
    gradient: SLOPE * METRES,
  };
  maps.set(key, result);
  return result;
}
function* creasePixels(size, firm) {
  const layers = yield* measuredCreases(size, firm), texels = size * size, data = new Uint8Array(8 * texels).fill(128);
  const texel = METRES * 1000 * WINDOW.size / size, code = x => Math.round(127.5 + 127.5 * max(-1, min(1, x)));
  for (const [layer, h] of layers.entries()) yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const o = j * size + i, left = h[i ? o - 1 : o], right = h[i < size - 1 ? o + 1 : o], low = h[j ? o - size : o], high = h[j < size - 1 ? o + size : o];
      data[4 * o + 2 * layer] = code((right - left) / (2 * texel * SLOPE));
      data[4 * o + 2 * layer + 1] = code((high - low) / (2 * texel * SLOPE));
      data[4 * (texels + o) + layer] = code(h[o] / DEEP);
    }
  });
  return data;
}

// Which way the creases of each layer open, on a coarse grid over the map. The
// direction is stored at twice its angle, because a line has no sign.
const GRID = 72, FIELD = { s: .3, top: 0, bottom: .86 };
const fields = [];
export function* directions(adult = true) {
  if (fields[+adult]) return fields[+adult];
  // Without a line nearby, layer 0 opens up and down and layer 1 sideways.
  const sums = Float64Array.from({ length: GRID * GRID * 4 }, (_, k) => [-.02, 0, .02, 0][k % 4]), end = GRID - 1;
  const xs = Array.from({ length: GRID }, (_, i) => FIELD.s * (2 * i / end - 1) * UNIT), ys = xs.map((_, j) => (FIELD.top + (FIELD.bottom - FIELD.top) * j / end) * UNIT);
  // A line reaches the few rows and columns that are near it.
  const near = 500, from = (list, at) => max(0, list.findIndex(v => v >= at - sqrt(near)));
  for (const { layer, depth, path } of traced(false, adult)) {
    yield;
    for (let k = 3; k < path.length; k += 7) {
      const [px, py, strength, tx, ty] = path[k], first = from(xs, px);
      for (let j = from(ys, py); j < GRID && ys[j] <= py + 23; j++) for (let i = first; i < GRID && xs[i] <= px + 23; i++) {
        const d2 = (px - xs[i]) ** 2 + (py - ys[j]) ** 2, o = 4 * (j * GRID + i) + 2 * layer;
        if (d2 > near) continue;
        const w = depth * strength * exp(-d2 / 60);
        // Across the line, at twice the angle.
        sums[o] += w * (ty * ty - tx * tx);
        sums[o + 1] += w * -2 * tx * ty;
      }
    }
  }
  return fields[+adult] = Float32Array.from(sums);
}

/** Unit vectors on the map across the creases of both layers, `[s0, y0, s1, y1]`. */
export function openingAt(u, v, out = [0, 1, 1, 0], adult = true) {
  const [s, y] = chartAt(u, v), grid = fields[+adult] ?? finish(directions(adult));
  const fx = min(GRID - 1.001, max(0, (s / FIELD.s + 1) / 2 * (GRID - 1))), fy = min(GRID - 1.001, max(0, (y - FIELD.top) / (FIELD.bottom - FIELD.top) * (GRID - 1)));
  const i = floor(fx), j = floor(fy), a = fx - i, b = fy - j;
  for (let layer = 0; layer < 2; layer++) {
    const read = c => {
      const at = (x, z) => grid[4 * (z * GRID + x) + 2 * layer + c];
      return (1 - a) * (1 - b) * at(i, j) + a * (1 - b) * at(i + 1, j) + (1 - a) * b * at(i, j + 1) + a * b * at(i + 1, j + 1);
    };
    const angle = .5 * Math.atan2(read(1), read(0));
    out[2 * layer] = cos(angle);
    out[2 * layer + 1] = sin(angle);
  }
  return out;
}

// How far lines stand open on a relaxed face. A young face keeps the pleats of
// the lips and next to nothing of the smile folds. Age leaves
// the others behind, each group at its own pace: `age` is one share for all, or
// one for each group.
// `own` makes some lines of a person deeper than others.
const groups = ['front', 'outer', 'under', 'frown', 'smile', 'mouth', 'lips', 'neck'];
export function lasting(s, y, age, own = () => 1, adult = true) {
  const d = abs(s), side = s < 0 ? -1 : 1, here = own(s, y), L = typeof age === 'number' ? Object.fromEntries(groups.map(name => [name, name === 'neck' ? .5 * age : age])) : age;
  const all = groups.reduce((sum, name) => sum + L[name], 0) / groups.length;
  const lips = bell(y, .582, .03) * smooth(.062, .05, d); // they end at the corner
  const smileEnd = adult ? smooth(.73, .65, y) * (1 - .15 * smooth(.49, .61, y)) : smooth(.63, .58, y) * (1 - .5 * smooth(.49, .575, y));
  const smile = smooth(.045, .06, d) * smooth(.145, .118, d) * smooth(.43, .47, y) * smileEnd;
  const chin = bell(y, .646, .012) * smooth(.06, .04, d);
  const socket = smooth(.06, .08, d) * smooth(.155, .135, d) * smooth(.36, .372, y) * smooth(.42, .4, y);
  const outer = smooth(.146, .164, d) * smooth(.25, .22, d) * bell(y, .35, .06);
  const front = smooth(.27, .24, y) * smooth(.09, .12, y);
  const frown = smooth(.06, .03, d) * smooth(.21, .24, y) * smooth(.34, .32, y);
  const around = smooth(.09, .06, d) * max(bell(y, .522, .022), bell(y, .634, .015)), bracket = smooth(.06, .072, d) * smooth(.108, .098, d) * smooth(.592, .61, y) * smooth(.73, .68, y);
  // One fold is as deep in a person at its end as at its beginning.
  const beside = smile && own(.108 * side, .53), below = bracket && own(.088 * side, .64);
  // The deeper lines have places of their own.
  const fine = L.mouth * lined(d, y) * (.5 + .5 * here) * (1 - max(front, outer, socket, frown, chin));
  const throat = smooth(.725, .765, y) * smooth(.24, .18, d), pad = adult ? 1 - .5 * onPad(s, y) : 1;
  return [
    pad * min(1, .85 * fine + .3 * chin + .13 * socket + .01 * front + here * (.95 * L.under * socket + .95 * L.outer * outer + .78 * L.front * front + .3 * L.mouth * chin + .9 * L.neck * throat + .14 * all)),
    min(1, .9 * fine * (1 - max(min(1, 2 * smile), bracket)) + .6 * lips + below * .72 * L.mouth * bracket + min(.51, .04 + beside * (.31 * L.smile + .19 * L.mouth)) * smile + .01 * frown + here * (.3 * L.frown * frown + .5 * L.lips * lips + 1.1 * L.lips * around + .15 * all) * (1 - throat)),
  ];
}

/** How the lines of one person differ from those of another, from `seed`: a factor around one for a place on the face. */
export function ownLines(seed) {
  const next = random(seed), wide = 7, high = 26, grid = Float32Array.from({ length: wide * high }, () => .4 + 1.05 * next());
  // Give each person their own forehead band emphasis and left-right tilt so older foreheads never repeat one pattern.
  const bands = Array.from({ length: 5 }, () => { const r = next(); return r < .28 ? .28 + .27 * next() : .68 + .67 * r; });
  const frontTilt = .55 * (next() - .5), foldTilt = .38 * (next() - .5);
  return (s, y) => {
    const u = max(0, min(wide - 1.001, (s / .3 + 1) / 2 * (wide - 1))), v = max(0, min(high - 1.001, y / .8 * (high - 1)));
    const i = floor(u), j = floor(v), a = smooth(0, 1, u - i), b = smooth(0, 1, v - j), at = (x, z) => grid[z * wide + x];
    let own = (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    const onFront = smooth(.28, .24, y) * smooth(.09, .12, y);
    if (onFront > 0) {
      const f = max(0, min(3.999, (y - .12) / .13 * 4)), k = floor(f), t = smooth(0, 1, f - k);
      const band = bands[k] * (1 - t) + bands[k + 1] * t;
      const side = 1 + frontTilt * max(-1, min(1, s / .14));
      own *= 1 + onFront * (band * side - 1);
    }
    const onFold = smooth(.42, .48, y) * smooth(.72, .65, y);
    if (onFold > 0) own *= 1 + onFold * foldTilt * max(-1, min(1, s / .1));
    return own;
  };
}
