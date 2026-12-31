import { Color, MathUtils, Vector3 } from 'three';
import { buttonBand } from './button-band.mjs';
import { details, overlapSide } from './coat-details.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { fitStand, oxfordStand } from './coat-lapel-shirt.mjs';
import { followNeck } from './neck-shape.mjs';
import { sew } from './notions.mjs';
import { includePatterns } from './patterns.mjs';
import { patchPocket } from './pockets.mjs';
import { sewOxford, turndown } from './coat-lapel-oxford.mjs';
import { tails } from './coat-tails.mjs';
import { upper } from './upper.mjs';
import { styling } from './styling-hooks.mjs';
import { sewn } from './sewn/garment.mjs';
import { binding, collar, neckline, opening, trueNeckline } from './shirt-collars.mjs';
import { breton, bretonFolds } from './shirt-breton.mjs';

const { lerp, smoothstep } = MathUtils;
const { sin, PI, abs } = Math;
const pearl = new Color('#f4ebd6'), horn = new Color('#543b2d');
const shade = (dye, light) => dye.clone().multiplyScalar(light);

// Work down from the actual opening. A short placket ends in a box of
// reinforcing stitches, a full one follows the shirt down to the belt.
function placket(ctx, { dye, count, buttons = pearl, width = .030, length, long = false }) {
  const top = opening(ctx) - .003;
  const bottom = length ? top - length : ctx.belt + (long ? .0005 : .006);
  const kind = buttons === horn ? 'horn' : buttons === pearl ? 'pearl' : 'snap';
  buttonBand(ctx, { top, bottom, count, dye, width, half: !!length, kind });
}

const fitCollar = (mesh, ctx) => ctx.options.collar === 'up' ? styling.fitPoppedCollar(mesh, ctx) : followNeck(mesh, ctx);

function pocket(ctx, side, flap = false) {
  const { grid, level, simple, main, spec } = ctx;
  const camp = spec.weave === 'linen';
  patchPocket({ ...details(ctx), grid, fine: !level && !simple }, {
    x: side * .081, top: flap ? .299 : .308, width: camp ? .090 : .086, height: flap ? .114 : .106,
    style: flap ? 'western' : camp ? 'camp' : 'oxford',
    thread: flap ? new Color('#d8b27b') : shade(main, 1.32), metal: flap ? pearl : null,
  });
}

// A straight Oxford back yoke or the pointed front and back seams of a
// snap shirt. End the stitching inboard of the moving shoulder cap.
function yoke({ grid, front, back, neck, shoulder, trim }, western = false) {
  const thread = western ? new Color('#d8b27b') : shade(trim, .68);
  const span = shoulder.x * .82;
  grid(32, 2, (u, v) => {
    const t = 2 * u - 1;
    const drop = western ? .164 - .059 * abs(t) : .126 - .009 * t * t;
    return back(t * span, neck.y - drop - .003 * v, .002 + .001 * sin(PI * v));
  }, thread);
  if (western) for (const side of [-1, 1]) grid(16, 2, (u, v) => {
    const drop = .151 - (u < .5 ? .046 : .031) * abs(2 * u - 1);
    return front(side * lerp(.015, span, u), neck.y - drop - .003 * v, .002 + .001 * sin(PI * v));
  }, thread);
}

// Gather the blouse sleeves into narrow cuffs, and release the two sets
// of small pleats over the bust before the waist folds take over.
function gather({ geometry, inset, shoulder, neck }) {
  const { position, normal } = geometry.attributes;
  const p = new Vector3(), n = new Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    n.fromBufferAttribute(normal, i);
    const x = abs(p.x), d = inset[i];
    if (x > shoulder.x + .09) {
      const puff = smoothstep(d, .022, .067) * (1 - smoothstep(d, .080, .21));
      p.addScaledVector(n, puff * (.008 + .003 * sin((p.x < 0 ? 9 : 7) * Math.atan2(n.z, n.y) + 10 * d)));
    } else if (p.z > neck.z + .035 && x < .09) {
      const depth = neck.y - p.y;
      const weight = smoothstep(d, .004, .035) * (1 - smoothstep(depth, .116, .216));
      p.z += weight * .005 * (1 + sin(205 * x - 14 * depth)) * (1 - smoothstep(x, .05, .09));
    }
    position.setXYZ(i, p.x, p.y, p.z);
  }
}

function pintucks(ctx) {
  const { neck, main, grid, front, button } = ctx;
  const at = neckline(ctx), start = opening(ctx) - .013;
  binding(ctx, at, .018);
  const shadow = shade(main, .72), crest = shade(main, 1.16);
  for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
    grid(3, 12, (u, v) => {
      const x = .015 + .013 * i + .009 * v + .005 * u;
      const y = lerp(start, neck.y - .173 + .018 * i, v);
      return front(side * x, y, .002 + .003 * sin(PI * u) * (1 - v));
    }, u => u === 1 ? shadow : crest);
  }
  for (let i = 0; i < 3; i++) button(front(0, start - .009 - i * .031, .004), .0045, pearl);
}

// How a shirt can be worn at the waist, and how far it blouses over it.
const waist = (depth, tail) => ({ ways: ['in', 'front', 'out'], depth, tail });

const oxford = upper({
  waist: waist(.021),
  extend: tails('oxford'),
  collared: true, popCollar: true, buttonCuff: true, color: '#a7c7df', trim: '#92b2cd', weave: 'oxford', long: true, sleeve: .95, ease: .012, worn: { turned: true },
  neck: -.017, vee: .065, veeWidth: .045,
  * decorate(ctx) {
    const { belt, neck, shoulder, options, main, trim } = ctx;
    const at = collarEdge(ctx), sx = shoulder.x / .18, sy = (neck.y - belt) / .47;
    // Grade the closed stand from the throat. An open front follows
    // the deeper cut of the V into the top of the placket.
    const buttoned = options.buttoned ?? true;
    const edge = (opening(ctx) - belt) / sy;
    const low = buttoned ? Math.min(.423, edge) : edge;
    const cut = { at, sx, sy, belt, low, face: details(ctx).face, hand: overlapSide(ctx),
      stand: oxfordStand(ctx, at, low) };
    yield* sewOxford(ctx, cut, main, trim, buttoned);
    yield;
    yield* turndown(ctx, cut, main, trim, buttoned, function* (make) {
      const part = yield* sew(ctx, make);
      fitStand(ctx, part);
      return part;
    });
    pocket(ctx, 1);
    yoke(ctx);
  },
  finishDetails(mesh, ctx) { fitStand(ctx, mesh); },
});

export const shirts = includePatterns({
  contrast_v_neck: upper({
    color: '#e5d7ba', trim: '#234d44', weave: 'knit', thin: .85, sleeve: .59, ease: .010, neck: -.020, vee: .070, waist: waist(.013), extend: tails('jersey'),
    decorate(ctx) { binding(ctx, trueNeckline(ctx), .020, ctx.main); },
  }),
  henley: upper({
    color: '#874837', trim: '#58332e', weave: 'rib', thin: .75, long: true, ribbed: true, sleeve: .95, worn: { depth: .009 }, ease: .008, neck: -.018, waist: waist(.013), extend: tails('jersey'),
    decorate(ctx) {
      const at = neckline(ctx);
      binding(ctx, at, .018);
      placket(ctx, { dye: ctx.trim, count: 4, length: .166, width: .033 });
    },
  }),
  pique_polo: upper({
    collared: true, popCollar: true, color: '#245958', trim: '#102d34', weave: 'pique', sleeve: .67, ease: .011, neck: -.014, vee: .026,
    waist: waist(.013), extend: tails('jersey'),
    decorate(ctx) {
      if (ctx.options.collar === 'up') styling.poppedPoloCollar(ctx);
      else collar(ctx, neckline(ctx, true), { dye: ctx.trim, start: .045, spread: .5, length: .062, tipping: pearl, stand: [.006, .018] });
      placket(ctx, { dye: ctx.main, count: 2, length: .116 });
    },
    finishDetails: fitCollar,
  }),
  oxford_shirt: sewn('shirt', { weave: 'oxford', color: '#a7c7df', long: true }, oxford),
  pintuck_blouse: upper({
    color: '#994f69', trim: '#75384e', weave: 'satin', long: true, sleeve: .64, ease: .016, neck: -.023, vee: .015, tucked: true, waist: waist(.019, tails('blouse')),
    shape: gather, decorate: pintucks,
  }),
  camp_shirt: upper({
    waist: waist(.019), extend: tails('camp'),
    collared: true, color: '#bf724f', trim: '#985236', weave: 'linen', sleeve: .77, ease: .016, neck: -.022, vee: .071, throat: .03,
    decorate(ctx) {
      const at = neckline(ctx, true);
      placket(ctx, { dye: ctx.main, count: 5, long: true, buttons: horn, width: .026 });
      collar(ctx, at, { dye: ctx.main, start: .28, spread: .46, length: .072, stand: [.002, .027], camp: true });
      pocket(ctx, 1);
    },
    finishDetails: followNeck,
  }),
  western_shirt: upper({
    collared: true, popCollar: true, buttonCuff: true, color: '#355375', trim: '#243d5c', weave: 'denim', long: true, sleeve: .95, worn: { turned: true }, ease: .009, neck: -.012, vee: .012, tucked: true, waist: waist(.018, tails('western')),
    decorate(ctx) {
      const at = neckline(ctx, true);
      placket(ctx, { dye: ctx.trim, count: 7, width: .032, buttons: null });
      if (ctx.options.collar === 'up') styling.poppedShirtCollar(ctx, at, { dye: ctx.trim, start: .13 });
      else collar(ctx, at, { dye: ctx.trim, start: .045, spread: .485, length: .079 });
      yoke(ctx, true);
      for (const side of [-1, 1]) pocket(ctx, side, true);
    },
    finishDetails: fitCollar,
  }),
  breton: upper({
    color: '#f3eddb', trim: '#152e50', weave: 'knit', thin: .85, long: true, sleeve: .50, worn: { depth: .009, finish: bretonFolds }, ease: .014, neck: -.025, waist: waist(.013), extend: tails('jersey'),
    decorate: breton,
  }),
});
