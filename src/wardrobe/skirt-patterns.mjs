import { Color, MathUtils } from 'three';
import { wrapSkirt } from './wrap-skirt.mjs';

const { abs, sin, cos, exp, PI, max, min } = Math;
const { lerp, smoothstep } = MathUtils;
const shade = (dye, factor) => dye.clone().multiplyScalar(factor);
const bell = x => exp(-x * x);
const brass = new Color('#c59b61'), ivory = new Color('#f1debb');

// Concentrate stitches either side of the return on each pressed pleat.
// The remaining cloth is a broad, nearly flat face catching the light.
function grain(cut, level) {
  if (cut === 'pleats') {
    const fold = level ? [[0, -1], [.11, .96], [.26, 1], [.84, -.83]]
      : [[0, -.99], [.047, -.98], [.111, .98], [.158, 1], [.43, .58], [.78, -.55], [.93, -.95]];
    const columns = [];
    for (let i = -9; i < 9; i++) for (const [phase, crease] of fold) {
      columns.push({ a: (i + phase) * PI / 9, crease });
    }
    return columns;
  }
  const count = level ? 48 : 88;
  const angles = Array.from({ length: count }, (_, i) => (2 * i / count - 1) * PI);
  const add = a => angles.push(a, -a);
  if (cut === 'shirt') for (const a of [.016, .043, .055, .084]) add(a);
  if (cut === 'pencil') for (const a of [.60, .623, .638, PI - .02, PI - .052, PI - .09]) add(a);
  return angles.sort((a, b) => a - b).map(a => ({ a }));
}

// Cut horizontal rows at the lips of the belt, at seams and around the
// turned hem. Intermediate rows carry the changing section over the knee.
function courses({ cut, band }, { length }, level, main, trim) {
  const shadow = shade(trim, .62), thread = main.clone().lerp(trim, .42);
  const rows = [], add = (d, lift, color) => rows.push({ d, lift, color });
  const belt = cut === 'shift' ? main : trim;
  add(.0015, .003, belt);
  add(.0035, .004, belt);
  add(.005, .004, cut === 'shift' ? belt : thread);
  add(.0065, .004, belt);
  add(band - .006, .004, belt);
  add(band - .004, .004, cut === 'shift' ? belt : thread);
  add(band - .002, .0045, belt);
  add(band, .001, cut === 'shift' ? main : shadow);
  add(band + .002, .0017);

  const stripe = (gap, width, color) => {
    add(length - gap - width - .001, 0);
    add(length - gap - width, .0008, color);
    add(length - gap, .0008, color);
    add(length - gap + .001, 0);
  };
  if (cut === 'shift') {
    stripe(.026, .057, trim);
    stripe(.093, .007, ivory);
  }
  add(length - .012, 0);
  add(length - .009, .001, thread);
  add(length - .007, .001);
  add(length - .002, .0016);
  add(length, 0, thread);
  rows.sort((a, b) => a.d - b.d);
  const panel = [];
  let start = rows[0];
  for (const row of rows) {
    const n = Math.ceil((row.d - start.d) / (level ? .041 : .022));
    for (let i = 1; i < n; i++) {
      const d = lerp(start.d, row.d, i / n);
      const same = start.color === row.color && start.lift === row.lift;
      panel.push({ d, lift: same ? row.lift : 0, color: same ? row.color : undefined });
    }
    panel.push(row);
    start = row;
  }
  panel.push({ d: length - .001, lift: -.002, color: shadow },
    { d: length - .010, lift: -.004, color: shade(main, .76) });
  return panel;
}

function trimmings({ cut, band }, fit, level, main, trim, grid) {
  const shadow = shade(trim, .67), thread = shade(main, 1.15);
  // The chambray dress has the same ivory buttons above and below the belt.
  if (cut === 'shirt') {
    const profile = [[1, .003], [1, .005], [.78, .006], [.51, .0048], [.01, .0048]];
    for (let d = band + .045; d < fit.length - .04; d += .078) {
      grid(level ? 8 : 14, 4, (u, v) => {
        const [r, h] = profile[4 * v], a = 2 * PI * u;
        return [.0064 * r * cos(a) / fit.width, d + .0064 * r * sin(a), h, v ? ivory : brass];
      });
    }
  }
  if (cut === 'pencil' || cut === 'shirt') {
    for (const a of [-2.46, -1.32, -.68, .68, 1.32, 2.46]) {
      grid(4, 5, (u, v) => [a + (u - .5) * .075, .001 + v * (band + .004), .006 + .0025 * sin(PI * v),
        u === 0 || u === 1 ? shadow : main]);
    }
    // Narrow brass frame and tongue, rounded at the corners.
    grid(32, 3, (u, v) => {
      const corner = x => Math.sign(x) * abs(x) ** .42;
      const a = 2 * PI * u;
      return [(.125 + .029 * v) * corner(cos(a)), band / 2 + (.32 + .115 * v) * band * corner(sin(a)),
        .007 + .002 * sin(PI * v), v ? brass : shadow];
    });
    grid(6, 2, (u, v) => [.16 * u, band / 2 + .003 * (v - .5), .0095, brass]);
  }
}

// Vary the spacing and depth of loose folds independently on the two
// sides. Keep the same fabric coordinates at both levels of detail.
function softFold({ folds, amplitude }, a, t) {
  const pull = .19 * sin(2 * a + .63 * t) + .11 * sin(3 * a - 1.3 * t);
  const drift = .58 * cos(2 * a - .7 * t) + .37 * sin(3 * a + 1.4 * t) + .31 * cos(5 * a - t);
  const wave = folds * a + drift;
  const depth = amplitude * (.30 + .70 * t) * (sin(wave) + .34 * cos(2 * wave + .78));
  return depth * (1 + pull);
}

// Two cutting lines meet over the seat. Integrate a smooth change of
// slope across the whole hip instead of splicing a tube onto a cone.
function fall(start, seat, hem, drop, hip, length) {
  const upper = (seat - start) / hip, lower = (hem - seat) / (length - hip);
  const span = .26, t = smoothstepIntegral(drop - hip + span / 2, span);
  return start + upper * drop + (lower - upper) * t;
}

function smoothstepIntegral(x, span) {
  const u = min(1, max(0, x / span));
  return span * u ** 3 * (1 - .5 * u) + max(0, x - span);
}

function flared({ cut, band, flare, folds, amplitude }, fit, level, main, trim) {
  const linen = cut === 'maxi', robe = cut === 'robe', count = level ? 112 : linen ? 224 : 168;
  const columns = Array.from({ length: count }, (_, i) => ({ a: PI * (2 * i / count - 1), i }));
  const belt = main.clone().lerp(trim, linen ? .38 : .25);
  const thread = shade(belt, 1.18), edge = shade(belt, .78);
  const waist = [
    [.001, .0014, belt], [.003, .0029, belt], [.005, .0034, thread], [.006, .0035, belt],
    [band - .007, .0036, belt], [band - .005, .0036, thread], [band - .004, .0034, belt],
    [band - .002, .0025, belt], [band, .0018, edge],
  ];
  // A robe is cut in one from the shoulder: its seam at the waist does not show.
  if (robe) for (const row of waist) row.splice(1, 2, .0002, main);
  const start = band + .002, roll = linen ? .0014 : .0018;
  const length = fit.length - roll - start, hip = .245 - start;
  // Two fine rows of stitching bed into the linen facing. Keep the
  // heavier canvas clean down to the roll, with a blind hem inside.
  const stitch = shade(main, 1.15), bed = shade(main, .91);
  const finish = linen ? [
    [.022, 0, main], [.019, -.0002, bed], [.017, .0001, stitch], [.015, .00032, main],
    [.010, .00032, main], [.008, .0001, stitch], [.006, -.0002, bed], [.003, 0, main],
  ] : [];
  const rows = level ? 22 : linen ? 66 : 44;
  const width = min(fit.width + .006, fit.clearance);
  const centre = .5 * (fit.front - fit.back), depth = .5 * (fit.front + fit.back);
  function panel({ a, seam }, t) {
    const side = sin(a), front = cos(a), drop = length * t;
    const x = fall(seam.x, width * side, (fit.width + flare) * side, drop, hip, length);
    const z = fall(seam.z, centre + (depth + .009) * front * (1 + .30 * side ** 2),
      centre + (depth + .76 * flare) * front * (1 + .12 * side ** 2), drop, hip, length);

    // Broad flutes opening on the bias. Keep the side seams quiet and
    // stagger the hollows so they do not form a ring of identical waves.
    const opening = smoothstep(drop, 0, .23);
    const sweep = .57 * sin(2 * a - 1.6 * t) + .39 * cos(3 * a + .9 * t);
    const phase = folds * a + sweep + .48 * sin(a + 2.2 * t);
    const volume = (.76 + .20 * cos(3 * a + t) + .13 * sin(5 * a - 1.3 * t))
      * (1 - .78 * side ** 4);
    const wave = cos(phase) - .14 * cos(2 * phase + .6);
    const fold = amplitude * volume * wave * (.24 * opening + .76 * t);
    // A sewn dart closes smoothly below the waistband. Linen instead
    // gathers into short, uneven ripples at the back and sides.
    const gather = robe ? 0 : linen ? .0029 * sin(19 * a + 1.3 * sin(3 * a) + 3 * t) * (1 - .78 * front)
      : -.0017 * bell((abs(a) - .66 + .11 * t) / .064);
    const turn = max(0, 1 - (length - drop) / .11);
    const lift = fold + gather * smoothstep(drop, 0, .042) * (1 - smoothstep(drop, .062, .27))
      - .005 * turn * turn;
    const d = start + drop + t * t * (.30 * fold + .002 * sin(3 * a + .45));
    return { a, x: x + side * lift, z: z + front * lift, d, lift,
      flare: flare * smoothstep(drop, .12, length), color: main };
  }
  return { columns, waist, panel, start, rows, roll, finish, edge: robe ? main : edge, ...robe && { whole: true, proud: .0005, fair: 42 }, facing: shade(main, .78) };
}

export function patternPieces(pattern, fit, level, main, trim) {
  const { cut, band } = pattern;
  if (pattern.draft) return pattern.draft(pattern, fit, level, main, trim);
  if (cut === 'wrap') return wrapSkirt(pattern, fit, level, main, trim);
  if (['aline', 'maxi', 'robe'].includes(cut)) return flared(pattern, fit, level, main, trim);
  const { length, width, front, back, leg } = fit;
  const columns = grain(cut, level), rows = courses(pattern, fit, level, main, trim);
  const edge = shade(trim, .64), seam = shade(main, .60);
  function point({ a: grain, crease }, row) {
    const t = row.d / length, free = smoothstep(row.d, band, .24);
    const a = grain;
    let d = row.d, lift = row.lift, color = row.color;
    const release = max(0, (d - .193) / (length - .193));
    const flare = pattern.flare * release ** 1.24;
    let fold = cut === 'pleats' ? 0 : free * softFold(pattern, grain, t);
    if (cut === 'pleats') {
      fold = crease * (.007 + .014 * t) * smoothstep(d, band, .166);
      color ??= shade(main, 1 + .15 * crease * free);
    } else if (cut === 'pencil') {
      // Two narrow princess seams and a closed inverted kick pleat at back.
      const seamLine = abs(abs(a) - .623), vent = PI - abs(a);
      const spread = smoothstep(t, .62, .96);
      fold -= .002 * bell(seamLine / .021) + .011 * spread * bell(vent / .052);
      if (seamLine < .009 || vent < .016) color ??= seam;
      const creaseHeight = .113 + .079 * abs(sin(a)) + .014 * sin(2 * a);
      fold += (.0035 + .0011 * sin(a)) * bell((d - creaseHeight) / .021);
    } else if (cut === 'shirt' && d > band) {
      lift += .003 * (1 - smoothstep(abs(a), .052, .084));
      if (abs(a) === .055) color ??= seam;
      if (abs(a) < .055) color ??= shade(main, 1.08);
    }
    // Light tension under the band, then let the folds scallop the hem.
    const side = sin(a), facing = cos(a);
    // Keep the side folds pressed down beside the palms, then release
    // their full depth between the fingertips and the knee.
    const pressed = smoothstep(abs(side), .66, .96) * (1 - smoothstep(d - fit.lift, .244, .352));
    lift += fold * (1 - .72 * pressed) + .002 * smoothstep(d, band, .091);
    d += fold * .29 * t * t;
    const taper = cut === 'pencil' ? min(pattern.taper ?? .017, width - leg - .017) * smoothstep(t, .44, .99) : 0;
    const x = side * (width + flare - taper + lift - pressed * max(0, width + flare - fit.clearance));
    // A broad section spans both thighs with rounded corners. The flare
    // contributes more to the circumference than to the depth of the skirt.
    const z = facing * (1 + .42 * side ** 2) * ((facing > 0 ? front : back) + .75 * flare + lift);
    return { a, d, x, z, flare, color: color ?? main, lift };
  }
  return { rows, columns, point, edge, details: grid => trimmings(pattern, fit, level, main, trim, grid) };
}
