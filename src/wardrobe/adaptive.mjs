import { Color, MathUtils } from 'three';
import { buttonBand } from './button-band.mjs';
import { tails } from './coat-tails.mjs';
import { details, overlapSide } from './coat-details.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { oxfordStand } from './coat-lapel-shirt.mjs';
import { turndown } from './coat-lapel-oxford.mjs';
import { sew } from './notions.mjs';
import { opening } from './shirt-collars.mjs';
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
  const room = tucked ? .024 : has(recipe, 'basic_top', 'long_sleeve', 'jacket') ? .012 : 0;
  for (const { p, a } of edge) {
    const height = rise(p.z), turn = .30 + .70 * smoothstep(height, -.015, .048);
    p.y += Math.min(0, height);
    p.x += room * sin(a) * turn;
    p.z += room * cos(a) * turn;
  }
}

function seatedTrim({ leg, at, panel, stitch, fit, waist, main, trim, edge, light, dark, coarse }) {
  // Turn both edges of the tape under. The ends lie flat beneath
  // two bar tacks and the middle lifts just clear of the waistband.
  const width = .014 / ((fit.front - fit.back) * PI / 6);
  const loop = (u, v, lift, dye) => at(.735 + width * (u - .5), .004 + (waist - .008) * v,
    .0047 + .005 * sin(PI * v) ** 2 + lift, dye);
  panel(8, 16, (u, v) => loop(u, v, .0005 * sin(PI * u), !u || u === 1 ? edge : main));
  for (const x of [0, 1]) panel(2, 16, (u, v) => loop(x, v, -.0015 * (x ? u : 1 - u), edge));
  for (const end of [.04, .91]) panel(8, 2, (u, v) => loop(u, end + .05 * v, .0008, light));

  // Short darts take up cloth at the outseam and release it over the kneecap.
  for (const sign of [-1, 1]) {
    const dart = (u, v, lift, dye) => at(.974 - .74 * v,
      fit.cap + sign * (.060 - .032 * v) + .007 * (u - .5) * (1 - .9 * v),
      (.0007 + .0013 * sin(PI * u) * (1 - v) + lift) * smoothstep(v, 0, .15), dye);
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
    const corner = smoothstep(v, .76, 1), across = smoothstep(Math.min(u, 1 - u), 0, .22);
    const gap = across * (.002 + .0045 * (1 - v) ** 4) * smoothstep(1 - v, 0, .19);
    return at(.17 + (.81 - .11 * corner) * (u - .5), top + height * v - .006 * u - .008 * corner * (1 - across) + drop,
      .0013 + lift + (front ? gap : 0), dye);
  };
  patchBag({ panel, pocket, cols: coarse ? 18 : 32, rows: coarse ? 16 : 26, main, edge });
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
    magnetic: true, collared: true, color: '#91bfb9', tone: 1, weave: 'cotton',
    long: true, sleeve: .93, ease: .019, neck: -.017,
    extend: tails('magnetic', {
      trim(ctx) { band(ctx, ctx.belt + .001, ctx.belt - ctx.length, 0); },
    }),
    * decorate(ctx) {
      const { trim, belt } = ctx;
      const at = collarEdge(ctx), sx = ctx.shoulder.x / .18, { face } = details(ctx);
      const top = opening(ctx) - .002;
      band(ctx, top, belt + .0005, 6);
      // A low point on the chest gives a soft fall to the closed collar.
      const cut = { at, sx, face, hand: overlapSide(ctx), tipHeight: .398,
        stand: oxfordStand(ctx, at, .423) };
      yield* turndown(ctx, cut, trim, trim, true, make => sew(ctx, make));
    },
  }),
  seated_trousers: pantsPattern({
    style: 'seated', weave: 'twill', color: '#35495b', tone: 1,
    waist: .044, cuff: .023, knee: .081, opening: .071, ease: .016,
    riseAt: z => .049 - .066 * smoothstep(z, -.100, .118),
    band: seatedBand, finish: seatedTrim,
  }),
};
