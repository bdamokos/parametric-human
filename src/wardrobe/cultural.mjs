// Dress of the Arabian Peninsula and South Asia: an ankle-length robe, a long tunic
// and the full trousers worn under it. The three are cut straight and share a
// standing collar that is drafted on the measured neck.
import { MathUtils, Vector3 } from 'three';
import { library as standard } from '../library/default.mjs';
import { drapes, motionPanels, wornLevels } from '../shared/cloth.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { wearsSkirt } from '../shared/lap-cloth.mjs';
import { holdCollar, standingCollar } from './band-collar.mjs';
import { buttonBand } from './button-band.mjs';
import { details, shade } from './coat-details.mjs';
import { tails } from './coat-tails.mjs';
import { pantsPattern } from './pants.mjs';
import { coversTop, hasCoat, includePatterns } from './patterns.mjs';
import { opening } from './shirt-collars.mjs';
import { skirt } from './skirt.mjs';
import { skirtBelow } from './under-coat.mjs';
import { upper } from './upper.mjs';

const { PI, sin } = Math;
const { lerp } = MathUtils;

// The placket ends in a point sewn flat to the chest.
function placket(ctx, { length, count, width, dye, kind = 'pearl', edge }) {
  const { grid, front, level, simple } = ctx, top = opening(ctx) - .003, bottom = top - length * (ctx.neck.y - ctx.belt) / .47;
  buttonBand(ctx, { top, bottom, count, dye, width, half: true, kind });
  if (edge) for (const s of [-1, 1]) grid(2, level || simple ? 14 : 30, (u, v) =>
    front(s * (width / 2 + .0030 + .0045 * u), lerp(top - .003, bottom, v), .0014 + .0006 * sin(PI * u)), edge);
  return { top, bottom };
}

// For adults, with the cut that it has unless the recipe asks for the other one.
function grown(piece, name, cut, ready) {
  const { install } = piece;
  return { ...piece, install: Object.assign(context => {
    adultsOnly(context.figure, name);
    ready?.(context.figure);
    return install(cut ? { ...context, options: { cut, ...context.options } } : context);
  }, { dye: install.dye }) };
}

// A hand feels for a coat as it was cut, before it falls over the lap. The tunic is
// thin and spans the thighs well above that cut, so a hand lies on it as it is drawn, up to where it climbs to the waist.
function feelLap(figure) {
  const { skeleton } = figure, parts = new WeakMap(), q = new Vector3();
  wornLevels.get(skeleton).lap = () => figure.lod[drapes.get(skeleton).lay()].filter(mesh => mesh.userData.contact === false && mesh.material.name === 'Garment_top').map(mesh => {
    const { index, attributes: { position: { count } } } = mesh.geometry;
    if (!parts.has(mesh)) parts.set(mesh, { climbs: true, faces: index.array, ids: Uint32Array.from({ length: count }, (_, i) => i), points: new Float32Array(3 * count), flat: new Float64Array(3 * count) });
    const part = parts.get(mesh);
    for (let i = 0; i < count; i++) mesh.getVertexPosition(i, q).applyMatrix4(mesh.matrixWorld).toArray(part.points, 3 * i);
    return part;
  });
}

const thobe = skirt({
  cut: 'robe', color: '#ece8dd', tone: 1, trim: '#d9d2c1', weave: 'crepe',
  length: 1.90, flare: .062, folds: 7, amplitude: .012, band: .018, loose: true,
  bodice: {
    long: true, sleeve: .95, ease: .017, neck: -.004, collared: true, whole: true, finishDetails: holdCollar,
    decorate(ctx) {
      const { main } = ctx, { strip, face } = details(ctx);
      standingCollar(ctx, { height: .031, throat: .019, dye: main });
      placket(ctx, { length: .235, count: 4, width: .030, dye: main });
      // One patch pocket on the left of the chest, with a turned hem.
      const seam = shade(main, .8), box = [[.052, .305], [.118, .305], [.118, .205], [.085, .192], [.052, .205]];
      strip([.085, .305], [.085, .194], .066, shade(main, 1.01), .0016, face);
      for (let i = 0; i < box.length; i++) strip(box[i], box[(i + 1) % box.length], .0016, seam, .0036);
      strip([.052, .290], [.118, .290], .0014, seam, .0038);
    },
  },
});

const tunic = {
  color: '#7c93a0', trim: '#e6dcc4', weave: 'linen', long: true, sleeve: .94, ease: .017, neck: -.004, collared: true, whole: true,
  extend: tails('kurta', {
    pattern: { drop: .86, ease: .006, softness: .74, bias: .42, thin: true, facing: .03, vents: [-1.70, 1.70].map(a => ({ a, start: .52, width: .040 })) },
  }),
  finishDetails: holdCollar,
  decorate(ctx) {
    standingCollar(ctx, { height: .030, throat: .018, dye: ctx.main, edge: ctx.trim });
    placket(ctx, { length: .215, count: 4, width: .027, dye: ctx.main, edge: ctx.trim });
  },
};
const whole = upper(tunic);
// Under a closed coat the bodice reads its options and makes nothing. The skirt hangs out below,
// unless there is another skirt to hang over.
const kurta = { ...whole, install: Object.assign(function* (context) {
  const { figure, recipe } = context;
  let worn = yield* whole.install(context);
  const alone = coversTop(recipe) && !wearsSkirt(recipe);
  if (alone) worn = yield* skirtBelow(tunic, context);
  if (hasCoat(recipe)) for (const { kind, mesh, data } of motionPanels(figure)) if (kind === 'tails' && mesh.material.name === 'Garment_top') data.tunic = { alone };
  return worn;
}, { dye: whole.install.dye }) };

const shalwar = pantsPattern({
  style: 'shalwar', weave: 'linen', color: '#e9e2d2', trim: '#cfc4ab', elastic: true,
  waist: .042, cuff: .036, knee: .102, opening: .056, ease: .032, tapered: true,
});

export const cultural = includePatterns({
  thobe: grown(thobe, 'A thobe', 'straight'), kurta: grown(kurta, 'A kurta', 'straight', feelLap), shalwar: grown(shalwar, 'A shalwar'),
});

const registered = new WeakSet();

/** Add the thobe, kurta and shalwar to the built-in wardrobe or one of your own. */
export function registerCultural(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, piece] of Object.entries(cultural)) library.wardrobe.register(id, piece);
  registered.add(library);
  return library;
}
