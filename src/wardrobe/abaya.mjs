// The abaya: a loose robe of black crepe, closed in front, with sleeves that widen
// towards the hand. It is worn over other clothes, and often with a headscarf, which is
// an accessory of its own: `hijab`.
import { Color } from 'three';
import { library as standard } from '../library/default.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { holdCollar, standingCollar } from './band-collar.mjs';
import { shade } from './coat-details.mjs';
import { includePatterns } from './patterns.mjs';
import { skirt } from './skirt.mjs';
import { textileInSteps } from './textiles.mjs';
import { wideSleeves } from './wide-sleeve.mjs';

const { PI, sin } = Math;
const cloth = { color: '#23242a', trim: '#8d7a55', weave: 'crepe' };

// Two fine lines of thread run down the front from the collar to the waist, where the
// closure is hidden.
function lines({ grid, front, neck, belt, level, simple, trim, main }) {
  const top = neck.y - .064, rows = level || simple ? 16 : 40;
  for (const s of [-1, 1]) grid(2, rows, (u, v) => front(s * (.013 + .0022 * u), top + (belt + .012 - top) * v, .0012 + .0006 * sin(PI * u)), trim);
  grid(1, rows, (u, v) => front(.0012 * (u - .5), top + (belt + .004 - top) * v, .0006), shade(main, .6));
}

const robe = skirt({
  ...cloth, cut: 'robe', length: 1.94, flare: .085, folds: 7, amplitude: .013, band: .018, loose: true,
  bodice: {
    // The sleeve of the dress beneath covers the forearm when a hand is raised.
    long: true, dropped: true, sleeve: .92, ease: .021, neck: -.004, collared: true, whole: true, finishDetails: holdCollar,
    decorate(ctx) {
      standingCollar(ctx, { height: .019, throat: .015, dye: ctx.main, edge: ctx.trim });
      lines(ctx);
    },
  },
});

const abayaPiece = {
  ...robe, options: ['color', 'trim', 'wear'],
  install: Object.assign(function* (context) {
    const { figure, options, own } = context;
    adultsOnly(figure, 'An abaya');
    const first = figure.lod[0].length, body = yield* robe.install({ ...context, options: { cut: 'straight', trim: cloth.trim, ...options } });
    const made = figure.lod[0].slice(first).filter(m => /^Garment_(top|bottom)$/.test(m.material.name)), h = (figure.nativeHeight ?? 1.65) / 1.65;
    const dye = new Color(options.color ?? cloth.color), trim = new Color(options.trim ?? cloth.trim);
    const material = yield* textileInSteps('sleeves', own, !figure.atLeast('cloth', 'woven'), cloth.weave);
    const wide = yield* wideSleeves({ figure, own, shells: made.filter(m => m.material.name === 'Garment_top'), under: made, material, dye, lining: shade(dye, .8), cut: {
      seam: .070, reach: 1.02, hole: .205 * h, depth: .275 * h, bell: true, edging: { dye: trim, lines: [[.012, .015], [.021, .029], [.035, .038]] },
    } });
    const { sleeves } = body;
    return { ...body, sleeves: {
      * hang(level) { yield* sleeves?.hang(level) ?? []; yield; wide.hang(level); },
      release(level) { wide.release(level); sleeves?.release(level); },
      * ahead(level) { yield* sleeves?.ahead?.(level) ?? []; },
    } };
  }, { dye: cloth.color }),
};

export const abaya = includePatterns({ abaya: abayaPiece });

const registered = new WeakSet();

/** Add the abaya to the built-in wardrobe or one of your own. */
export function registerAbaya(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, piece] of Object.entries(abaya)) library.wardrobe.register(id, piece);
  registered.add(library);
  return library;
}
