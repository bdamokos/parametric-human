import { Color } from 'three';
import { buttonBand } from './button-band.mjs';
import { contract } from '../contract.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { trimColor } from '../shared/trim.mjs';
import { highFront } from './high-front.mjs';
import { readCut, shaping } from './cut.mjs';
import { hasTop, includePatterns } from './patterns.mjs';
import { binding, collar, neckline, opening } from './shirt-collars.mjs';
import { empire, maternity } from './maternity.mjs';
import { followNeck } from './neck-shape.mjs';
import { patternPieces } from './skirt-patterns.mjs';
import { skirtShell } from './skirt-shell.mjs';
import { styling } from './styling-hooks.mjs';
import { textileInSteps } from './textiles.mjs';
import { upper } from './upper.mjs';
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

// Straight skirts keep the width of the hip down to the hem. Fitted ones lie
// closer over the seat and close in, unless they flare.
function shapedSkirt(pattern, options) {
  const { cut, flare } = pattern, shape = shaping({ options }), wide = ['aline', 'maxi', 'pleats'].includes(cut);
  if (!shape) return pattern;
  return shape < 0 ? { ...pattern, shape, taper: 0, flare: wide ? .42 * flare : .5 * flare }
    : { ...pattern, shape, taper: cut === 'pencil' ? .024 : 0, flare: wide ? flare : .5 * flare };
}

function skirt(drawn) {
  const cut = more => upper({ ...drawn.bodice, ...more, loose: drawn.loose, color: drawn.color, trim: drawn.trim, weave: drawn.weave });
  const bodice = drawn.bodice && cut();
  return {
    slots: bodice ? ['top', 'bottom'] : ['bottom'], options: ['color', 'trim', 'cut', 'maternity', 'wear'],
    install: Object.assign(function* (context) {
      const { figure, recipe, options, own } = context;
      readCut(options);
      let wear = 0;
      if (options.wear !== undefined) {
        adultsOnly(figure, 'Wardrobe styling');
        if (!styling.wearSkirt) throw new RangeError('Call enableWardrobeStyling() from parametric-human/wardrobe/styling');
        wear = styling.readWear(options);
      }
      const pattern = shapedSkirt(drawn, options);
      const worn = bodice ? 'none' : maternity(figure, 'bottom', options.maternity);
      // The waist seam of a dress moves up above the bump.
      const usual = drawn.bodice?.waistRise, lifted = bodice && figure.pregnancy > 0 && options.maternity !== 'none' ? empire(figure, usual) : null;
      const rise = lifted?.share ? lifted.rise : usual, raise = (rise ?? 0) - (usual ?? 0);
      const top = bodice && (yield* (lifted?.share ? cut({ waistRise: rise, lifted: lifted.share, raise }) : bodice).install(context));
      const main = new Color(options.color ?? pattern.color), trim = trimColor(main, options, pattern);
      const material = yield* textileInSteps('bottom', own, !figure.atLeast('cloth', 'woven'), pattern.weave);
      const design = (fit, level) => patternPieces(pattern, fit, level, main, trim);
      const pieces = [];
      for (const level of [0, 1]) {
        yield;
        const body = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
        pieces.push(yield* skirtShell(figure, body, level, material, own, Boolean(bodice) || hasTop(recipe),
          pattern, design, top ? rise : 0, worn, lifted?.share, raise, wear));
        if (!top) yield* highFront(figure, recipe, body, level, material, main, own);
      }
      if (top) pieces.unshift(top);
      return {
        * fit() { yield* top?.fit() ?? []; },
        update() { top?.update(); },
        drape(state, level) { top?.drape(state, level); },
        sleeves: top?.sleeves,
        ask(level) { top?.ask(level); },
        ahead: level => top?.ahead(level) ?? [],
        dispose() { for (const piece of pieces.reverse()) piece.dispose(); },
      };
    }, { dye: drawn.color }),
  };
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
