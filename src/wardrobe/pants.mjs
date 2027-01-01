import { Color } from 'three';
import { contract } from '../contract.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { trimColor } from '../shared/trim.mjs';
import { highFront } from './high-front.mjs';
import { bump, dip, maternity, panelSeam } from './maternity.mjs';
import { trouserBlock } from './pants-block.mjs';
import { braid } from './pants-braid.mjs';
import { trouserBreak } from './pants-break.mjs';
import { pantsShell } from './pants-shell.mjs';
import { ankleShare, coverBeneath, hasTop, includePatterns } from './patterns.mjs';
import { styling } from './styling-hooks.mjs';
import { textileInSteps } from './textiles.mjs';

export function pantsPattern(spec) {
  return {
    slots: ['bottom'], options: ['color', 'trim', 'break', 'cut', 'maternity', 'wear'],
    * install({ figure, recipe, options, own }) {
      if (spec.style === 'seated') adultsOnly(figure, 'Seated trousers');
      let wear = 0;
      if (options.wear !== undefined) {
        adultsOnly(figure, 'Wardrobe styling');
        if (!styling.wearTrouserPoint) throw new RangeError('Call enableWardrobeStyling() from parametric-human/wardrobe/styling');
        wear = styling.readWear(options);
      }
      const main = new Color(options.color ?? spec.color), trim = trimColor(main, options, spec);
      const simple = !figure.atLeast('cloth', 'woven'), material = yield* textileInSteps('bottom', own, simple, spec.weave);
      const share = spec.shorts ?? ankleShare(recipe);
      const bodies = figure.lod.map(lod => lod.find(m => m.material.name === contract.asset.materials.skin));
      yield;
      const fit = trouserBlock(figure, bodies[0], spec, share, options);
      fit.wear = wear;
      const worn = maternity(figure, 'bottom', options.maternity);
      fit.belly = bump(figure, { ease: .009, fall: .9, fitted: true });
      fit.dip = dip(figure, worn);
      fit.panel = panelSeam(figure, worn, spec.waist);
      if (fit.stack) trouserBreak(figure, fit, spec);
      const shells = [];
      for (const [level, body] of bodies.entries()) {
        yield;
        const shell = yield* pantsShell({ figure, body, fit, spec, level, simple, own, main, trim, material, paired: hasTop(recipe) });
        // The shirt under a closed coat is cut away. Leave what one sees of it above the waistband.
        shells.push({ level, ...shell, spread: yield* highFront(figure, recipe, body, level, material, new Color(coverBeneath(recipe, { slot: 'outerwear' }).color), own) });
      }
      if (spec.style === 'dinner') {
        const satin = yield* textileInSteps('bottom', own, simple, 'satin');
        for (const [level, body] of bodies.entries()) {
          shells.push({ level, ...yield* braid({ figure, body, fit, spec, level, simple, own, main, trim, satin }) });
        }
      }
      return {
        update() { for (const shell of shells) { shell.update(); shell.spread?.(0); } },
        * drape(state, level) {
          for (const shell of shells) if (shell.level === level) { const raised = yield* shell.afterPose(state); shell.spread?.(raised); }
        },
        // Ask for the breaks of the present pose without laying them.
        ask() { for (const leg of fit.legs) leg.ask?.(); },
        // The seat is measured on the detailed level before anything is draped.
        sit() { for (const shell of shells) if (!shell.level) shell.sit(); },
        dispose() { for (const shell of shells) shell.dispose?.(); },
      };
    },
  };
}


export const dinnerTrousers = pantsPattern({
  style: 'dinner', weave: 'hopsack', color: '#0e192c', trim: '#0c0d11',
  waist: .041, cuff: .025, knee: .075, opening: .051, ease: .014, pressed: true,
});

// Waist and cuff are band widths. Knee and opening are leg radii, all
// in bind-space metres. A short cut is measured along the thigh instead.
export const pants = includePatterns({
  jeans: pantsPattern({
    style: 'denim', weave: 'denim', color: '#101a2b', trim: '#89663e', thread: true,
    waist: .038, cuff: .015, knee: .073, opening: .056,
  }),
  pleated_trousers: pantsPattern({
    style: 'pleated', weave: 'wool', color: '#b3aa9b', trim: '#817767',
    waist: .042, cuff: .025, knee: .076, opening: .052, ease: .019, pressed: true,
  }),
  chinos: pantsPattern({
    style: 'chino', weave: 'twill', color: '#bd996b', trim: '#93714a',
    waist: .035, cuff: .026, knee: .078, opening: .071, ease: .017, turnup: true,
  }),
  wide_leg_trousers: pantsPattern({
    style: 'linen', weave: 'linen', color: '#dccfb7', trim: '#ac9070',
    waist: .055, cuff: .043, knee: .098, opening: .109, ease: .025,
  }),
  joggers: pantsPattern({
    style: 'jogger', weave: 'knit', color: '#454e59', trim: '#c6d1cf',
    waist: .046, cuff: .061, knee: .083, opening: .058, ease: .021, elastic: true,
  }),
  cargo_pants: pantsPattern({
    style: 'cargo', weave: 'canvas', color: '#687254', trim: '#424d39',
    waist: .043, cuff: .026, knee: .091, opening: .074, ease: .020,
  }),
  bermuda_shorts: pantsPattern({
    style: 'bermuda', weave: 'twill', color: '#32716f', trim: '#205050',
    waist: .037, cuff: .038, shorts: .745, ease: .020, turnup: true,
  }),
  track_shorts: pantsPattern({
    style: 'track', weave: 'nylon', color: '#913f4a', trim: '#f1dab0',
    waist: .044, cuff: .016, shorts: .64, ease: .026, elastic: true,
  }),
});
