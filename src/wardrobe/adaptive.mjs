import { Color, MathUtils } from 'three';
import { buttonBand } from './button-band.mjs';
import { tails } from './coat-tails.mjs';
import { binding, collar, neckline, opening } from './shirt-collars.mjs';
import { has } from './patterns.mjs';
import { upper } from './upper.mjs';
import { pantsPattern } from './pants.mjs';
import { patchBag } from './pants-trim.mjs';

const { sin, cos, PI } = Math;
const { smoothstep } = MathUtils;

// Carry the band over a tucked hem. The first course folds back to
// the skin edge so the top can run down inside without leaving a gap.
function seatedBand(edge, rise, recipe) {
  const tucked = has(recipe, 'western_shirt', 'pintuck_blouse');
  const room = tucked ? .026 : has(recipe, 'basic_top', 'long_sleeve', 'jacket') ? .012 : 0;
  for (const { p, a } of edge) {
    const height = rise(p.z), turn = smoothstep(height, 0, .032);
    p.y += Math.min(0, height);
    p.x += room * sin(a) * turn;
    p.z += room * cos(a) * turn;
  }
}

function seatedTrim({ leg, at, panel, stitch, fit, waist, main, trim, edge, light, dark, coarse }) {
  // A finger fits under the middle of the tape. Bar tacks hold both
  // ends to the band, a little forward of the side seam.
  const loop = (u, v, lift, dye) => at(.69 + .088 * u, .005 + (waist - .009) * v,
    .004 + .014 * sin(PI * v) ** 2 + lift, dye);
  panel(6, 14, (u, v) => loop(u, v, .001 * sin(PI * u), !u || u === 1 ? edge : main));
  for (const end of [.02, .92]) panel(6, 2, (u, v) => loop(u, end + .06 * v, .0014, light));

  // Short darts take up cloth at the outseam and release it over the kneecap.
  for (const sign of [-1, 1]) {
    const dart = (u, v, lift, dye) => at(1 - .77 * v,
      fit.cap + sign * (.060 - .032 * v) + .007 * (u - .5) * (1 - .9 * v),
      .0009 + .0021 * sin(PI * u) * (1 - v) + lift, dye);
    panel(4, 18, (u, v) => dart(u, v, 0, u === 1 ? edge : main));
    if (!coarse) stitch(.108, (u, v, dye, lift) => dart(.42 + .14 * u, v, lift, dye), leg.sign > 0);
  }

  if (leg.sign > 0) {
    // The zip opens through the waistband. A folded strap hangs from
    // the slider so it can be pulled without pinching the metal.
    const nickel = new Color('#937e61');
    const zip = (u, v, lift, dye, metal) => at(.90 + .067 * u, .003 + (fit.fork - .020) * v, .004 + lift, dye, metal);
    panel(6, 26, (u, v) => zip(u, v, .0012 * sin(PI * u), u === .5 ? dark : main));
    panel(6, 4, (u, v) => zip(.06 + .88 * u, .023 + .060 * v, .003 + .001 * sin(PI * u), nickel, .70));
    panel(6, 17, (u, v) => at(.905 + .05 * u - .07 * v, .014 + .059 * v,
      .009 + .004 * sin(PI * v) + .001 * sin(PI * u), !u || u === 1 || v === 1 ? edge : trim));
    return;
  }

  // The mouth faces the wearer. Both lower corners are clipped back
  // so the bag stops short of the darts.
  const top = fit.fork + .041, height = .57 * (fit.cap - top);
  const pocket = (u, v, lift, dye, front = true, drop = 0) => {
    const corner = smoothstep(v, .84, 1), across = smoothstep(Math.min(u, 1 - u), 0, .13);
    const gap = across * (.003 + .007 * (1 - v) ** 5) * smoothstep(1 - v, 0, .11);
    return at(.17 + (.81 - .17 * corner) * (u - .5), top + height * v - .009 * u + drop,
      .0013 + lift + (front ? gap : 0), dye);
  };
  patchBag({ panel, pocket, cols: coarse ? 12 : 22, rows: coarse ? 10 : 18, main, edge });
  for (const x of [.036, .964]) {
    stitch(height, (u, v, dye, lift) => pocket(x + .007 * u, v, lift, dye), true);
    stitch(.123, (u, v, dye, lift) => pocket(v, x + .007 * u, lift, dye));
  }
}

// The overlap runs all the way to the front hem. The magnets sit
// between its layers, so even the dressed-up version needs no slits.
function band(ctx, top, bottom, count) {
  buttonBand(ctx, { top, bottom, count, dye: ctx.main, width: .033, magnetic: true });
}

export const adaptive = {
  magnetic_shirt: upper({
    magnetic: true, collared: true, color: '#91bfb9', trim: '#74a59f', weave: 'cotton',
    long: true, sleeve: .93, ease: .019, neck: -.017, vee: .036,
    extend: tails('magnetic', {
      trim(ctx) { band(ctx, ctx.belt + .008, ctx.belt - ctx.length + .003, 0); },
    }),
    decorate(ctx) {
      const at = neckline(ctx);
      binding(ctx, at, .013);
      band(ctx, opening(ctx) - .002, ctx.belt, 6);
      collar(ctx, at, { dye: ctx.trim, start: .14, spread: .47, length: .068 });
    },
  }),
  seated_trousers: pantsPattern({
    style: 'seated', weave: 'twill', color: '#35495b', trim: '#917459',
    waist: .044, cuff: .023, knee: .081, opening: .071, ease: .016,
    riseAt: z => .049 * smoothstep(-z, -.026, .090) - .017 * smoothstep(z, .008, .089),
    band: seatedBand, finish: seatedTrim,
  }),
};
