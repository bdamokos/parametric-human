// Skirts and dresses from a paper pattern, over the bodice if they have one.
import { Color } from 'three';
import { contract } from '../contract.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { trimColor } from '../shared/trim.mjs';
import { readCut, shaping } from './cut.mjs';
import { highFront } from './high-front.mjs';
import { empire, maternity } from './maternity.mjs';
import { hasTop } from './patterns.mjs';
import { patternPieces } from './skirt-patterns.mjs';
import { skirtShell } from './skirt-shell.mjs';
import { styling } from './styling-hooks.mjs';
import { textileInSteps } from './textiles.mjs';
import { upper } from './upper.mjs';

// Straight skirts keep the width of the hip down to the hem. Fitted ones lie
// closer over the seat and close in, unless they flare.
function shapedSkirt(pattern, options) {
  const { cut, flare } = pattern, shape = shaping({ options }), wide = ['aline', 'maxi', 'pleats', 'robe'].includes(cut);
  if (!shape) return pattern;
  return shape < 0 ? { ...pattern, shape, taper: 0, flare: wide ? .42 * flare : .5 * flare }
    : { ...pattern, shape, taper: cut === 'pencil' ? .024 : 0, flare: wide ? flare : .5 * flare };
}

export function skirt(drawn) {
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
        * drape(state, level) { yield* top?.drape(state, level) ?? []; },
        sleeves: top?.sleeves,
        ask(level) { top?.ask(level); },
        ahead: level => top?.ahead(level) ?? [],
        dispose() { for (const piece of pieces.reverse()) piece.dispose(); },
      };
    }, { dye: drawn.color }),
  };
}
