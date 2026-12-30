import { Color } from 'three';
import { buttonBand } from './button-band.mjs';
import { includePatterns } from './patterns.mjs';
import { binding, collar, neckline, opening } from './shirt-collars.mjs';
import { followNeck } from './neck-shape.mjs';
import { skirt } from './skirt.mjs';
import { crossover, necklineFit } from './wrap-bodice.mjs';

const { PI, sin } = Math;
const ivory = new Color('#f1debb');

function chambray(ctx) {
  const { belt, main, trim } = ctx;
  const at = neckline(ctx, true), start = opening(ctx) - .006;
  buttonBand(ctx, { dye: main, width: .026, top: start, bottom: belt + .001, count: 6 });
  collar(ctx, at, { dye: main, start: .06, spread: .52, length: .067, tipping: trim });
}

function shift(ctx) {
  const { grid, level, main, trim } = ctx;
  const at = neckline(ctx, true);
  binding(ctx, at, .017, ivory);
  grid(level ? 36 : 64, 5, (u, v) => {
    const a = (2 * u - 1) * PI;
    const drop = .017 + v * (.018 + .008 * (1 - Math.cos(2 * a)) / 2);
    return at(a, drop, .002 + .0015 * sin(PI * v));
  }, (_, v) => v === 1 ? main : trim);
}

// Length runs from hip (0), through knee (1), to ankle (2). Flare, fold
// amplitude and waistband width are specified in bind-space metres.
export const skirts = includePatterns({
  pencil_skirt: skirt({
    cut: 'pencil', color: '#42485a', trim: '#242636', weave: 'wool',
    length: 1.18, flare: 0, folds: 7, amplitude: .002, band: .033,
  }),
  pleated_skirt: skirt({
    cut: 'pleats', color: '#512b39', trim: '#361f2c', weave: 'twill',
    length: 1.26, flare: .097, folds: 18, amplitude: .021, band: .039,
  }),
  a_line_skirt: skirt({
    cut: 'aline', color: '#b4653e', trim: '#7d402b', weave: 'canvas',
    length: 1.43, flare: .107, folds: 8, amplitude: .012, band: .037,
  }),
  maxi_skirt: skirt({
    cut: 'maxi', color: '#33756f', trim: '#193e43', weave: 'linen',
    length: 1.86, flare: .152, folds: 11, amplitude: .021, band: .028,
  }),
  wrap_dress: skirt({
    cut: 'wrap', color: '#124941', trim: '#11453e', weave: 'crepe',
    length: 1.35, flare: .036, band: .066,
    bodice: { neck: -.026, vee: .163, veeWidth: .134, waistRise: .115,
      long: true, sleeve: .535, ease: .004, shape: necklineFit, decorate: crossover },
  }),
  shirt_dress: skirt({
    cut: 'shirt', color: '#4c7294', trim: '#2c4865', weave: 'denim',
    length: 1.09, flare: .042, folds: 8, amplitude: .007, band: .032,
    bodice: { collared: true, long: true, sleeve: .47, neck: -.012, vee: .021, ease: .013, decorate: chambray, finishDetails: followNeck },
  }),
  shift_dress: skirt({
    cut: 'shift', color: '#c98d42', trim: '#273948', weave: 'pique',
    length: .93, flare: .014, folds: 7, amplitude: .004, band: .018, loose: true,
    bodice: { neck: -.025, sleeve: .63, ease: .017, decorate: shift },
  }),
});
