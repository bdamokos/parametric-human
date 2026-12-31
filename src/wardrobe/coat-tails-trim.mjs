import { Color, MathUtils, Vector3 } from 'three';
import { made } from '../shared/pose-grid.mjs';
import { stayed } from '../shared/stays.mjs';
import { details, forepart, frontTurn, knitBand, overlapSide, shade, taping } from './coat-details.mjs';
import { isFitted } from './cut.mjs';
import { navalButton } from './coat-lapel-buttons.mjs';
import { section } from './coat-tails-fit.mjs';
import { band as hemBand } from './knit-hem.mjs';
import { patchPocket, pouchMouth } from './pockets.mjs';

const { abs, sin, cos, PI } = Math;
const { lerp, clamp, smoothstep } = MathUtils;
const sides = [-1, 1];

// Draft the same stamped anchors as on the chest, then fold their
// coordinates with the lap. The relief lies in the plane of each button.
function brassButtons(ctx, grid, front, sx, sy) {
  const face = (x, y, h) => new Vector3(x * sx, ctx.belt + y * sy, h);
  const stamp = (cols, rows, at, dye, finish) => grid(cols, rows, (u, v) => {
    const p = at(u, v);
    return front(p.x, p.y, p.z);
  }, dye, finish);
  function band(points, radius, dye, finish) {
    const last = points.length - 1;
    stamp(4, last, (u, v) => {
      const i = Math.round(v * last), p = points[i];
      const axis = (points[i + 1] ?? p).clone().sub(points[i - 1] ?? p).normalize();
      const offset = radius * (2 * u - 1);
      return new Vector3(p.x - axis.y * offset, p.y + axis.x * offset, p.z + radius * sin(PI * u));
    }, dye, finish);
  }
  stamp.stay = grid.stay;
  const brass = new Color('#c29b62');
  for (const sign of sides) navalButton({ ...ctx, grid: stamp, band }, face, sign * .048, -.061, brass);
}

// The pockets a hand can go in, as points across the front and down from the
// waist: a welt that opens to the side, or a mouth under a flap.
export function coatPocket(style, ctx) {
  const { shoulder, neck, belt, spec } = ctx;
  const sx = shoulder.x / .18, sy = (neck.y - belt) / .47, fitted = isFitted(ctx);
  const along = (a, b) => Array.from({ length: 9 }, (_, i) => [sx * lerp(a[0], b[0], i / 8), sy * lerp(a[1], b[1], i / 8)]);
  if (style === 'peacoat') return {
    name: 'side', shared: true, arched: true, give: .022, mouth: along([.1312, .028], [.100, .139]), heading: 1, entry: .5, hand: 'loose', bag: sx * .125 / sin(1), wide: .11, sink: .030,
    cloth: { thickness: .005, spread: .12, edge: 3, round: .018 },
  };
  if (style === 'blazer' && !spec.dinner) return {
    name: 'side', lined: true, ahead: fitted ? .046 : .052, give: .016, mouth: along(...fitted ? [[.058, .0101], [.166, .0327]] : [[.063, .0198], [.166, .0296]]), heading: fitted ? -.1 : .16, entry: fitted ? .76 : .56, sink: fitted ? .028 : .026,
    // The front of a short jacket has room for a curled hand.
    ...fitted && { hand: 'curled', bag: sy * .084 },
    cloth: { thickness: .0035, spread: .09, edge: 4, round: .012 },
  };
  // The fingers of both hands meet in the middle of the pouch.
  if (style === 'hoodie') return {
    name: 'pouch', shared: true, arched: true, sewn: true, give: .005, pouch: hemBand + .004, mouth: Array.from({ length: 11 }, (_, i) => pouchMouth(.04 + .96 * i / 10)).map(([x, y]) => [sx * x, -y]),
    heading: 1.2, entry: .5, hand: 'loose', bag: sx * .130 / sin(1.2), wide: .10, sink: .020,
    cloth: { thickness: .004, spread: .10, edge: 2, round: .012 },
  };
  return null;
}

// Work in the same paper pattern as the lapels and chest pockets. Convert
// the horizontal measurements into grain lines on each changing section.
export function* finish(ctx, style, fit, grid, courses, vent, edge, trimming) {
  const { main, trim, level, simple, shoulder, neck, belt } = ctx;
  const over = overlapSide(ctx);
  const { length } = fit, flaps = fit.flaps = [], shades = fit.shades = [], fine = !simple && !level, rows = fine ? 24 : 14;
  let facing;
  const sx = shoulder.x / .18, sy = (neck.y - belt) / .47;
  const dark = shade(main, .38), snap = new Color('#544e3e');
  function front(x, y, lift) {
    const d = belt - y, { width } = section(fit, d);
    return { a: Math.asin(clamp(x / width, -.99, .99)), d, lift, x };
  }
  function button({ x, d, lift }, radius, dye, metalness) {
    const profile = [[.02, -.22], [.93, -.22], [1, -.10], [1, .13], [.86, .26], [.62, .25], [.52, .11], [.01, .10]];
    stayed(grid, 0, () => grid(fine ? 16 : 10, 7, (u, v) => {
      const [r, h] = profile[Math.round(7 * v)], a = 2 * PI * u;
      return front(x + radius * r * cos(a), belt - d + radius * r * sin(a), lift + h * radius);
    }, (_, v) => shade(dye, v < .38 ? .51 : v > .75 ? .81 : 1), { metalness }));
  }
  // Where the stitches of the last piece begin and end.
  let sewn;
  const counted = (cols, rows, ...rest) => {
    const made = grid(cols, rows, ...rest);
    sewn = [made.first, made.first + (cols + 1) * (rows + 1)];
    return made;
  };
  counted.stay = grid.stay;
  // Continue the pressed button stand below the waist and turn the
  // outside corners of the pocket flaps down over the lap.
  const { strip, fold, stud, pocket, face, undone } = details({ ...ctx, front, grid: counted, button },
    style === 'field' && !ctx.parts && !ctx.open);
  const seam = (a, start, end, dye = dark) => grid(4, rows, (u, v) =>
    ({ a: a + (u - .5) * .021, d: lerp(start, end, v), lift: .00035 + .0007 * sin(PI * u) }),
    u => u === .5 ? dye : u < .5 ? main : shade(main, 1.05));
  const end = length / sy;
  const sideEnd = fit.sewn ? fit.sewn * length : style === 'camp' ? .64 * length : /^(oxford|western)$/.test(style) ? length - .069
    : length - .008;
  if (!/^(blazer|hoodie|sweater)$/.test(style)) {
    for (const sign of sides) seam(sign * PI / 2, .002, sideEnd, shade(main, .82));
  }

  // The cut edge is on the far side of the button line. Turn it
  // through a 1.5 mm radius and press the face flat into the forepart.
  function overlap(reach, offset, over, under = 0) {
    const dinner = ctx.spec.dinner, peak = style === 'peacoat';
    const turn = dinner ? frontTurn : forepart(peak, sx, ctx.open === 1), cols = turn.length - 1;
    // Both layers must fold at the same rows, especially at the hip
    // and at the hem where the outer cloth turns back on itself.
    const depths = dinner ? null : [0, ...courses
      .filter(row => !row.turn && row.d < length * reach - 1e-6)
      .map(row => row.d / length), reach];
    const count = dinner ? rows : depths.length - 1;
    facing = grid(cols, count, (u, row) => {
      const t = dinner ? row * reach : depths[Math.round(row * count)], v = t / reach;
      const [x, h] = turn[Math.round(u * cols)];
      // The unfastened quarters open below the pockets. Narrow the
      // facing with the cutaway so its far corner stays inside the dart.
      const width = dinner || peak ? 1 : 1 - .92 * smoothstep(v, .41, 1);
      const atX = over * (offset(t) + width * x);
      const tuck = dinner ? .003 * smoothstep(x, .047, .084) * smoothstep(v, 0, .74) : 0;
      // The peacoat has a doubled allowance where it meets the hem.
      const hem = under ? -under - h + Math.min(h, .0012) : peak ? .0018 * smoothstep(length * (t - reach), -.040, 0) : 0;
      const rise = dinner ? h * (1 - smoothstep(v, .80, 1)) - tuck : h + hem;
      return { ...front(atX, belt - length * t, rise), atX };
    }, u => shade(main, under ? .7 : !u ? .61 : u * cols < 2 ? .87 : dinner ? 1.015 : 1), { under: under > 0 });
  }

  if (style === 'blazer' || style === 'cardigan') {
    const knit = style === 'cardigan';
    if (!knit) {
      // The long straight part of the overlap gradually rolls off the
      // underlap before the two rounded quarters separate.
      overlap(vent.start, t => -.032 * (1 - (t / vent.start) ** 2), over);
      seam(PI, 0, length - .004, shade(main, .86));
    }
    for (const sign of sides) {
      if (knit) {
        ctx.on(ctx.open === 1 && sign, () => stayed(grid, .05, () => grid(knitBand, rows, (u, t) => {
          const top = sign === over;
          const closed = ctx.open === 1 ? 0 : Math.max(0, 1 - (t / vent.start) ** 2);
          const span = .037 * u * (top ? 1 : 1 - .5 * closed);
          const d = length * t, { width } = section(fit, d);
          const { a, shorten } = edge(sign, t, span / width);
          const lift = .003 + .0015 * sin(PI * u) - (top ? 0 : .0022 * closed);
          return { a: a - (top ? sign * .0185 * closed / width : 0), d: d - shorten, lift };
        }, u => u ? trim : shade(trim, .67)), ctx.open === 1));
        patchPocket({ grid, face, main, trim, fine }, {
          x: sign * .100, top: -.036, width: .096, height: .124, style: 'knit', thread: shade(main, .86),
        });
      } else if (ctx.spec.dinner) {
        ctx.spec.dinner({ grid, front, sign, sx, sy, belt, main });
      } else {
        // A pressed flap hangs from a narrow welt. Its outer end sits
        // slightly lower, with a small turn at each bottom corner.
        const fitted = isFitted(ctx);
        stayed(grid, .05, () => {
        const welt = (u, d, h) => front(sign * sx * (fitted ? .064 + .092 * u : .076 + .100 * u),
          belt - sy * ((fitted ? .009 + .019 * u : .017 + .010 * u) + d), h);
        grid(20, 3, (u, v) => welt(u, .0027 * v, .0009 + .00065 * sin(PI * v)),
          (_, v) => shade(main, v > .66 ? .46 : 1.035));
        const flap = (u, v, h = 0) => {
          const inset = .024 * v ** 12, x = lerp(inset, 1 - inset, u);
          const round = .0027 * abs(2 * u - 1) ** 18 * v ** 5;
          const lift = .00135 + .00046 * sin(PI * u) + .00082 * v;
          return welt(x, .0027 + (fitted ? .029 : .036) * v - round, lift + h);
        };
        const { first } = grid(20, 7, (u, v) => flap(u, v), (u, v) => shade(main, !v ? .82 : 1.04));
        grid(20, 2, (u, v) => flap(u, 1, -.0021 * v), (_, v) => shade(main, .87 - .41 * v));
        for (const end of [0, 1]) grid(2, 7, (u, v) => flap(end, v, -.0017 * u), shade(main, .71));
        flaps.push(first, first + 21 * 8 + 21 * 3 + 2 * 3 * 8);
        });
      }
    }
  } else if (style === 'peacoat') {
    // The overlap rolls up out of the shadow of the fly. Its stitched
    // edge continues the offset closure above the waist.
    const parted = ctx.open === 1, lap = (...side) => overlap(1 - .011 / length, t => sx * (parted ? -.020 : lerp(-.068, -.064, t)), ...side);
    const row = forepart(true, sx, true).length;
    if (parted) for (const s of sides) ctx.on(s, () => stayed(grid, .08, () => { lap(s); lap(s, .003); }, false, k => k % row < taping));
    else lap(over);
    seam(PI, 0, length * .48);
    brassButtons(ctx, grid, front, sx, sy);
    for (const sign of sides) {
      // The shadow below the welt goes in with a hand.
      stayed(grid, .06, () => {
        strip([sign * .089, -.142], [sign * .126, -.009], .022, dark);
        shades.push(...sewn);
        fold([[sign * .083, -.144], [sign * .100, -.139], [sign * .137, -.007], [sign * .120, -.012]],
          shade(main, 1.18), .005, .003);
      });
    }
  } else if (style === 'field') {
    for (const sign of sides) pocket(sign, .092, -.034, .110, .137, trim, snap, true);
    if (ctx.open === 1) undone(.0185, .036, [-end + .002, .012], main); else strip([0, 0], [0, -end + .004], .044, dark);
    ctx.on(over, () => strip([over * .002, 0], [over * .002, -end + .004], .04, shade(main, 1.1), .006));
    for (const y of [-.055, -.155]) {
      ctx.on(over, () => stud(0, y, .0075, snap, .011));
      if (ctx.open === 1) ctx.on(-over, () => stud(0, y, .0062, snap, .0045));
    }
  } else if (style === 'oxford' || style === 'camp' || style === 'western') {
    const camp = style === 'camp', snaps = style === 'western', width = camp ? .026 : snaps ? .032 : .030;
    const band = snaps ? trim : main, seam = shade(band, .61);
    stayed(grid, .05, () => grid(6, rows, (u, v) => front(over * (u - .5) * width, belt - (length - .003) * v, .002 + .002 * sin(PI * u)),
      u => u === 0 ? seam : u === 1 ? shade(band, .83) : band));
    for (const d of camp ? [.054] : [.041, .116]) {
      button(front(0, belt - d, .0056), .0058, snaps ? shade(trim, 2.8) : new Color(camp ? '#543b2d' : '#f4ebd6'), snaps ? .76 : 0);
    }
  }
  yield;
  yield* made(trimming?.({ ...ctx, front, grid, length, button }));
  return facing;
}
