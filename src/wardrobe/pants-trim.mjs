import { Color, MathUtils } from 'three';
import { columns, courses, linenPocket, scoopLine } from './pants-cut.mjs';
import { closure } from './pants-details.mjs';
import { eveningPockets } from './pants-evening.mjs';

const { abs, sin, cos, PI, round } = Math;
const { lerp, smoothstep } = MathUtils;
const shade = (dye, factor) => dye.clone().multiplyScalar(factor);

function denimHem({ at, grid, stitch, leg, fit, cuff, thread, edge }) {
  const circumference = PI * (fit.opening + fit.depth);
  const line = fit.hem - cuff + .003;
  stitch(circumference, (u, v, color, lift) => at(-1 + 4 * v,
    line + .00074 * (u - .5), .0015 + lift, color), leg.sign > 0);

  // The straight needle thread shows outside. The looper forms a chain
  // on the reverse, disappearing into the same punctures on each turn.
  const count = Math.ceil(circumference / .0037);
  const looper = shade(thread, .68);
  for (const side of [-1, 1]) {
    grid(1, 3 * count, (u, v) => {
      const step = round(v * 3 * count) % 3;
      const spread = [0, .00042, .00065][step];
      return at(4 * v - 1, line + side * spread + .00034 * (u - .5),
        step ? -.004 : -.003, step ? looper : edge);
    }, leg.sign < 0);
  }
  // Two narrow red-line selvedges tucked inside the outseam.
  const ivory = new Color('#a4997d'), red = new Color('#782e28');
  for (const side of [-1, 1]) {
    grid(6, 5, (u, v) => {
      const x = side * (.0037 + .0036 * (u - .5));
      const lift = -.00245 - .00144 * v;
      return at(1 + x / (PI * .5 * fit.depth), fit.hem - .0013 - .0096 * v,
        lift, u === .5 ? red : u === 0 || u === 1 ? edge : ivory);
    }, leg.sign !== side);
  }
}

// Roll the free edge back inside the bag. The last row shares the
// front panel's mouth. Leave the space under the return open.
function pocketLip(panel, cols, lip, main) {
  const turn = [[.009, -.002, .33], [.001, -.0027, .51], [-.001, -.0022, .79],
    [-.0014, -.0009, 1.14], [-.0009, -.0002, 1.08], [0, 0, 1]];
  panel(cols, turn.length - 1, (u, v) => {
    const [drop, lift, tone] = turn[round(v * (turn.length - 1))];
    return lip(u, drop, lift, shade(main, tone));
  });
}

function scoopPocket({ at, panel, stitch, fit, spec, coarse, main, edge }) {
  const line = scoopLine(spec.waist);
  const turns = columns(coarse).filter(t => t >= .125 && t <= 1);
  const rows = courses(fit, spec, coarse).filter(row => row.d >= line && row.d <= fit.fork + .104);
  const cols = turns.length - 1;
  const front = (t, d, drop, lift, dye) => {
    const p = linenPocket(fit, spec.waist, t, d);
    return at(t, p.d + drop, p.face + lift, dye);
  };
  // Match the exact courses of the recessed leg panel. Only the top
  // edge stands away. The three sewn edges keep identical skin weights.
  panel(cols, rows.length - 1, (u, v) => {
    const t = turns[round(u * cols)], d = rows[round(v * (rows.length - 1))].d;
    return front(t, d, 0, 0, t === 1 ? edge : main);
  });
  pocketLip(panel, cols, (u, ...args) => front(turns[round(u * cols)], line, ...args), main);
  stitch(.172, (u, v, color, lift) => front(.125 + .875 * v, line, .004 + .001 * u, lift, color));
  for (const end of [.015, .937]) {
    panel(5, 2, (u, v) => front(.125 + .875 * (end + .048 * u), line, .001 + .002 * v, .001, edge));
  }
}

// Cut one piece from the mouth, around the bottom and back up to
// the top of the lining. Close the two sides at matching vertices.
export function patchBag({ panel, pocket, cols, rows, main, edge }) {
  const lining = shade(main, .30);
  panel(cols, 2 * rows, (u, v) => {
    const front = v < .5, down = 1 - abs(2 * v - 1);
    const dye = !front ? lining : u === 0 || u === 1 ? edge : main;
    return pocket(u, down, 0, dye, front);
  });
  pocketLip(panel, cols, (u, drop, lift, dye) => pocket(u, 0, lift, dye, true, drop), main);
}

function denimPatch({ at, panel, stitch, waist, main, edge }) {
  const patch = (u, v, lift, color, front = true, drop = 0) => {
    const corners = smoothstep(Math.min(u, 1 - u), 0, .13);
    const gap = corners * (.0037 + .0075 * (1 - v) ** 4) * smoothstep(1 - v, 0, .13);
    return at(1.59 + .73 * u + (.059 - .103 * u) * v,
      waist + .054 + .020 * u + (.082 + .018 * (1 - abs(2 * u - 1))) * v + drop,
      .0006 + (front ? gap : 0) + lift, color);
  };
  patchBag({ panel, pocket: patch, cols: 20, rows: 14, main: shade(main, 1.12), edge });
  for (const x of [.022, .064]) {
    for (const side of [x, 1 - x]) {
      stitch(.087, (u, v, color, lift) => patch(side + .008 * u, v * .975, lift, color));
      stitch(.129, (u, v, color, lift) => patch(v, side + .011 * u, lift, color));
    }
  }
  stitch(.135, (u, v, color, lift) => patch(v, .32 + .115 * sin(PI * v) + .011 * u, lift, color));
}

function cargo({ at, panel, stitch, main, trim, fit }) {
  const top = fit.fork + .060, height = .51 * (fit.cap - top);
  const edge = shade(main, .52), lip = shade(main, 1.17);
  // The pocket is cut along the outseam. Two narrow returns support
  // the bellows, which are tacked back into the cloth along the bottom.
  const folds = [0, 7, 3, 12, 14, 14, 15, 15, 11, 11, 15, 15, 14, 14, 12, 3, 7, 0];
  const pocket = (u, v, lift, color, front = true, drop = 0) => {
    const x = u * (folds.length - 1), i = Math.floor(x);
    const gap = lerp(folds[i], folds[i + 1] ?? 0, x - i) * smoothstep(1 - v, 0, .17);
    return at(.55 + .87 * u, top + height * v - .008 * u + drop,
      .0008 + lift + (front ? .001 * gap : 0), color);
  };
  patchBag({ panel, pocket, cols: folds.length - 1, rows: 14, main, edge });
  for (const x of [.05, .94]) {
    stitch(height, (u, v, color, lift) => pocket(x + .006 * u, v, lift, color));
  }
  stitch(.128, (u, v, color, lift) => pocket(v, .96 + .006 * u, lift, color));
  const flap = (u, v, lift, color) => at(.54 + .89 * u,
    top - .019 - .008 * u + (.036 + .011 * (1 - abs(2 * u - 1) ** 2)) * v,
    lift + (.021 + .005 * v) * smoothstep(v, 0, .36) * sin(PI * u) ** .34, color);
  panel(18, 8, (u, v) => flap(u, v, .0028, v === 1 ? edge : v === .125 ? lip : main));
  stitch(.138, (u, v, color, lift) => flap(v, .848 + .027 * u, .0034 + lift, color));
  for (const offset of [.20, .74]) {
    panel(4, 6, (u, v) => flap(offset + .079 * u, .05 + v, .0037, u === 0 || u === 1 ? edge : trim));
  }
  // Articulated knee seam. The grain changes direction across its dart.
  for (const h of [-.060, .073]) {
    const around = (u, v, lift, color) => at(-1 + 2 * v, fit.cap + h + .027 * sin(PI * v) + .005 * u, lift, color);
    panel(3, 32, (u, v) => around(u, v, .0011 + .0013 * sin(PI * u), !u ? edge : main));
    stitch(.26, (u, v, color, lift) => around(.69 + .18 * u, v, .0024 + lift, color));
  }
}

// The opening of the front pocket on the pattern, from the end nearest the fly
// to the outer one, and how the cloth over a hand behaves there.
export function frontPocket({ waist, style }) {
  if (style === 'denim') return {
    name: 'front', heading: .30, sink: .012, cloth: { spread: .06, edge: 4 },
    mouth: Array.from({ length: 13 }, (_, i) => {
      const a = 1.51 * i / 12;
      return [.047 + .81 * (1 - cos(a)) + .046 * cos(a), waist + .003 + .068 * sin(a)];
    }),
  };
  if (['track', 'linen', 'dinner', 'seated'].includes(style)) return null;
  // Behind the welt of the slanted pocket, down to the side seam.
  return {
    name: 'front', heading: .38, sink: .021, cloth: { spread: .08, edge: 3, round: .011 },
    mouth: Array.from({ length: 9 }, (_, i) => [.337 + .603 * i / 8 + .04, waist + .002 + .139 * i / 8]),
    // Between the two pleats.
    grain: style === 'pleated' ? Array.from({ length: 9 }, (_, i) => [.078, waist + .012 + .03 * i]) : undefined,
  };
}

// All distances are on the pattern. Following the same grain lines as the
// shell keeps the pocket corners and folded-over fly attached on a stride.
export function* finishBlock({ fit, spec, coarse, main, trim, grid, family, waistWidth, paired }) {
  const { legs, width } = fit, { waist, style } = spec;
  const denim = style === 'denim', thread = denim ? trim.clone().lerp(main, .26) : shade(main, 1.24);
  const dark = shade(main, .31), edge = shade(main, .64), light = shade(main, 1.12);
  const copper = new Color('#b97142'), horn = new Color('#49372e');
  function stud(face, x, d, depth, radius, dye, flip) {
    const profile = [[1, 0], [1, .17], [.91, .29], [.69, .29], [.56, .12], [.015, .12]];
    grid(coarse ? 10 : 18, profile.length - 1, (u, v) => {
      const [r, h] = profile[round(v * (profile.length - 1))], angle = u * 2 * PI;
      return face(x + r * cos(angle) * radius, d + r * sin(angle) * radius,
        depth + h * radius, shade(dye, v === .8 ? .44 : v === .4 ? 1.25 : 1), dye === copper ? .84 : .07);
    }, flip);
  }
  function stitch(length, path, flip = false) {
    const count = Math.ceil(length / (coarse ? .012 : .0037)) * 2;
    return grid(1, count, (u, v) => {
      const crown = coarse || round(v * count) % 2;
      return path(u, v, crown ? thread : edge, crown ? .00064 : .00008);
    }, flip);
  }

  if (!spec.finish) closure({ grid, fit, spec, family, waistWidth, stud, stitch, coarse, main, trim,
    dark, edge, light, thread, copper, horn });

  for (const leg of legs) {
    yield;
    const at = (...args) => [leg, ...args];
    const panel = (n, m, path) => grid(n, m, path, leg.sign < 0);
    if (spec.finish) {
      spec.finish({ leg, at, panel, stitch, fit, waist, main, trim, edge, light, dark, coarse });
      continue;
    }
    if (style === 'dinner') {
      eveningPockets({ panel, at, waistWidth, waist, main, dark, edge, light, coarse });
      continue;
    }
    if (style === 'track') {
      // Twin tapes bow towards the front before meeting the binding
      // around the running vent.
      for (const [offset, width] of [[-.065, .072], [.046, .028]]) {
        panel(4, 28, (u, v) => at(1 + offset + width * u - .069 * sin(PI * v),
          lerp(waist + .002, fit.hem - .008, v), .0015 + .0007 * sin(PI * u), trim));
      }
      continue;
    }
    if (denim) {
      if (!coarse) {
        const hem = fit.hem - spec.cuff, start = fit.fork + .112;
        denimHem({ at, grid, stitch, leg, fit, cuff: spec.cuff, thread, edge });
        for (const t of [2.945, 2.98]) {
          stitch(hem - start, (u, v, color, lift) => at(t + .007 * u,
            lerp(start, hem, v), .0009 + lift, color), leg.sign < 0);
        }
      }
      yield;
      // Curved front scoop with a narrow turned facing, two parallel
      // stitch lines, a rivet at each end and a recessed watch pocket.
      const scoop = (u, v, lift, dye) => {
        const a = 1.51 * v;
        return at(.047 + .81 * (1 - cos(a)) + .045 * u * cos(a),
          waist + .003 + (.075 - .007 * u) * sin(a), lift, dye);
      };
      panel(4, 20, (u, v) => scoop(u, v, .001 + .0028 * sin(PI * u), [dark, light, light, main, edge][round(4 * u)]));
      for (const x of [.25, .71]) {
        stitch(.165, (u, v, color, lift) => scoop(x + .12 * u, v, .0037 + lift, color));
      }
      for (const v of [.042, .97]) {
        const [, t, d] = scoop(.48, v);
        stud((x, ...args) => at(x / width, ...args), t * width, d, .0043, .0035, copper, leg.sign < 0);
      }
      if (leg.sign < 0) {
        const watch = (u, v, lift, color) => at(.224 + .275 * u, waist + .018 + .005 * u + .027 * v, lift, color);
        const [first] = panel(7, 5, (u, v) => watch(u, v, .0014 + .0018 * (1 - v), v ? light : dark));
        const [, end] = stitch(.049, (u, v, color, lift) => watch(v, .12 + .035 * u, .0034 + lift, color));
        // It is sewn on the piece behind the hand.
        leg.watch = [first, end];
      }
      yield;
      // A shaped back yoke runs all the way to the centre seam.
      const yoke = (u, v, lift, color) => at(1 + 1.5 * v, waist + .026 + .031 * v + .006 * u, lift, color);
      panel(3, 26, (u, v) => yoke(u, v, u === 0 ? .0009 : .002, u === 0 ? edge : light));
      for (const x of [.23, .79]) stitch(.234, (u, v, color, lift) => yoke(x + .15 * u, v, .0023 + lift, color));
      yield;
      denimPatch({ at, panel, stitch, waist, main, edge });
    } else if (style === 'linen') {
      scoopPocket({ at, panel, stitch, fit, spec, coarse, main, edge });
      const dart = (u, v) => at(2.07 - .12 * v + .014 * u * (1 - .9 * v),
        waist + .086 * v, .0012 + .0015 * (1 - v) * sin(PI * u), u === 1 ? edge : light);
      panel(3, 10, dart);
      continue;
    } else {
      // The slanted pocket mouth vanishes into the outseam. Roll the
      // welt into its shadow and bar-tack the two ends of the opening.
      const slash = (u, v, lift, color) => at(.337 + .603 * v + .054 * u,
        waist + .004 + .139 * v - .003 * u, lift * (.21 + .79 * sin(PI * v) ** .48), color);
      panel(5, 20, (u, v) => slash(u, v, [.001, .0023, .0036, .004, .0005, .0004][round(u * 5)],
        [main, main, light, main, dark, main][round(u * 5)]));
      stitch(.16, (u, v, color, lift) => slash(.32 + .091 * u, v, .0035 + lift, color));
      for (const v of [.024, .97]) panel(4, 1, (u, w) => slash(u, v + .014 * w, .005, edge));
      if (spec.elastic && leg.sign < 0) continue;
      yield;
      const welt = (u, v, lift, color) => at(1.64 + .628 * u, waist + .058 + .009 * u + .012 * v, lift, color);
      panel(16, 6, (u, v) => welt(u, v, .001 + .002 * sin(2 * PI * v) ** 2, v === .5 ? dark : light));
      if (spec.elastic) continue;
      stud((x, ...args) => at(x / width, ...args), 1.951 * width, waist + .084, .002, .005, horn, leg.sign < 0);
      if (style === 'cargo') cargo({ at, panel, stitch, main, trim, fit });
    }

    // One centre-back keeper and two on either side. Compress the ends
    // of each loop into the band and let its centre arch over the belt. The
    // coarse cloth of a top would let that arch through as its wearer bends, so
    // there the loop lies flat.
    yield;
    const arch = coarse && paired ? 0 : 1;
    for (const x of leg.sign > 0 ? [-.152, 1.421, 2.466] : [-.152, 1.421]) {
      const keeper = x < 0 && spec.pressed ? -.07 : x;
      const loop = (u, v, lift, color) => at(keeper + (u - .5) * (style === 'cargo' ? .098 : .068), .002 + (waist + .005) * v,
        lift + arch * (.004 * sin(PI * v) + .0023 * (1 - smoothstep(v, .78, .93))), color);
      panel(4, 9, (u, v) => loop(u, v, u === 0 || u === 1 ? .0013 : .003, u === 0 || u === 1 ? edge : light));
      if (!coarse) for (const side of [.19, .75]) {
        stitch(waist, (u, v, color, lift) => loop(side + .07 * u, v, .0034 + lift, color));
      }
      for (const end of [.038, .91]) panel(4, 1, (u, v) => loop(u, end + .038 * v, .0034, denim ? thread : main));
    }
  }
}
