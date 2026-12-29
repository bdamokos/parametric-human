import { Color, MathUtils, Vector3 } from 'three';
import { nearestSkin } from '../garment.mjs';
import { buttonBand } from './button-band.mjs';
import { details, overlapSide } from './coat-details.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { fitStand, neckRadius, oxfordStand } from './coat-lapel-shirt.mjs';
import { sew } from './notions.mjs';
import { includePatterns } from './patterns.mjs';
import { patchPocket } from './pockets.mjs';
import { sewOxford, turndown } from './coat-lapel-oxford.mjs';
import { tails } from './coat-tails.mjs';
import { upper } from './upper.mjs';
import { styling } from './styling-hooks.mjs';
import { sewn } from './sewn/garment.mjs';
import { binding, collar, neckline, opening } from './shirt-collars.mjs';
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

const poloHalf = level => level ? 24 : 40;

// The rib turns over the neck seam in one piece. Fit its inner edge to
// the throat and its free edge to the shirt, then bridge the roll between
// them. The pale stripe is knitted in so it follows every bend of the edge.
function poloCollar(ctx) {
  const { grid, level, neck, trim } = ctx;
  const at = neckline(ctx), radius = neckRadius(ctx), half = poloHalf(level);
  const stations = Array.from({ length: 2 * half + 1 }, (_, i) => {
    const side = i < half ? -1 : 1, t = 1 - abs(i - half) / half;
    const a = side * lerp(.045, PI, t), out = new Vector3(sin(a), 0, Math.cos(a));
    const base = at(a, .005, .001), seam = at(a, 0, 0);
    // Let the points settle onto the placket, leaving room at the
    // front for the throat to move forward as the head tips down.
    const rise = .009 * smoothstep(abs(a), 0, .6);
    const origin = neck.clone().setY(seam.y + rise);
    const room = lerp(.008, level ? .006 : .0035, smoothstep(abs(a), .85, 1.32));
    const reach = Math.min(Math.hypot(seam.x, seam.z - neck.z), radius(origin, out) + room);
    const top = origin.addScaledVector(out, reach);
    const bend = seam.addScaledVector(out, .012);
    bend.y += rise + .003;
    const angle = a + side * .565 * (1 - t) ** 3;
    const edge = at(angle, .033 + .029 * (1 - t) ** 8, .005);
    return { base, top, bend, edge, out };
  });
  // A rib spans the little hollows between the collarbones and the
  // trapezius. Smooth along the courses before turning the cloth down.
  for (let pass = 0; pass < 3; pass++) for (const key of ['top', 'bend', 'edge']) {
    const row = stations.map(s => s[key]);
    for (let i = 1; i < row.length - 1; i++) {
      stations[i][key] = row[i].clone().lerp(row[i - 1].clone().lerp(row[i + 1], .5), .5);
    }
  }
  const fall = [0, .14, .28, .42, .56, .70, .815, .825, .89, .90, .98, 1];
  const rows = 6 + fall.length - 1;
  const edge = shade(trim, .70);
  grid(2 * half, rows, (u, v) => {
    const { base, top, bend, edge, out } = stations[Math.round(u * 2 * half)];
    const j = Math.round(v * rows);
    if (j < 2) return base.clone().lerp(top, j / 2);
    if (j < 6) {
      const turn = PI * (j - 2) / 4;
      const p = top.clone().addScaledVector(out, .003 * (1 - Math.cos(turn)));
      p.y += .003 * sin(turn);
      return p;
    }
    const f = fall[j - 6], start = top.clone().addScaledVector(out, .006);
    return start.lerp(bend, f).lerp(bend.clone().lerp(edge, f), f);
  }, (u, v) => {
    const f = fall[Math.round(v * rows) - 6];
    return f === .825 || f === .89 ? pearl : !u || u === 1 || v === 1 ? edge : trim;
  });
}

// A raised shoulder can draw the fold through the throat. The inner
// courses follow the skin beneath them while the hem stays on the shirt.
function fitPolo({ geometry }, { body, level }) {
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const skin = nearestSkin(body, .04), width = 2 * poloHalf(level) + 1;
  const p = new Vector3();
  for (let i = width; i < 7 * width; i++) {
    const weights = skin(p.fromBufferAttribute(position, i));
    if (!weights) continue;
    for (let j = 0; j < 4; j++) {
      const [joint, weight] = weights[j] ?? [0, 0];
      skinIndex.setComponent(i, j, joint);
      skinWeight.setComponent(i, j, weight);
    }
  }
}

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
    color: '#e5d7ba', trim: '#234d44', weave: 'knit', sleeve: .59, ease: .010, neck: -.020, vee: .070, waist: waist(.013), extend: tails('jersey'),
    decorate(ctx) { binding(ctx, neckline(ctx), .020, ctx.main); },
  }),
  henley: upper({
    color: '#874837', trim: '#58332e', weave: 'rib', long: true, ribbed: true, sleeve: .95, worn: { depth: .009 }, ease: .008, neck: -.018, waist: waist(.013), extend: tails('jersey'),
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
      else poloCollar(ctx);
      placket(ctx, { dye: ctx.main, count: 2, length: .116 });
    },
    finishDetails(mesh, ctx) {
      if (ctx.options.collar === 'up') styling.fitPoppedCollar(mesh, ctx);
      else fitPolo(mesh, ctx);
    },
  }),
  oxford_shirt: sewn('shirt', { weave: 'oxford', color: '#a7c7df', long: true }, oxford),
  pintuck_blouse: upper({
    color: '#994f69', trim: '#75384e', weave: 'satin', long: true, sleeve: .64, ease: .016, neck: -.023, vee: .015, tucked: true, waist: waist(.019, tails('blouse')),
    shape: gather, decorate: pintucks,
  }),
  camp_shirt: upper({
    waist: waist(.019), extend: tails('camp'),
    collared: true, color: '#bf724f', trim: '#985236', weave: 'linen', sleeve: .77, ease: .016, neck: -.022, vee: .071,
    decorate(ctx) {
      const at = neckline(ctx, true);
      placket(ctx, { dye: ctx.main, count: 5, long: true, buttons: horn, width: .026 });
      collar(ctx, at, { dye: ctx.main, start: .28, spread: .46, length: .072, camp: true });
      pocket(ctx, 1);
    },
  }),
  western_shirt: upper({
    collared: true, popCollar: true, buttonCuff: true, color: '#355375', trim: '#243d5c', weave: 'denim', long: true, sleeve: .95, worn: { turned: true }, ease: .009, neck: -.012, vee: .012, tucked: true, waist: waist(.018, tails('western')),
    decorate(ctx) {
      const at = neckline(ctx, true);
      placket(ctx, { dye: ctx.trim, count: 7, width: .032, buttons: null });
      if (ctx.options.collar === 'up') styling.poppedShirtCollar(ctx, at, { dye: ctx.trim, start: .13 });
      else collar(ctx, at, { dye: ctx.trim, start: .13, spread: .40, length: .079 });
      yoke(ctx, true);
      for (const side of [-1, 1]) pocket(ctx, side, true);
    },
    finishDetails(mesh, ctx) {
      if (ctx.options.collar === 'up') styling.fitPoppedCollar(mesh, ctx);
    },
  }),
  breton: upper({
    color: '#f3eddb', trim: '#152e50', weave: 'knit', long: true, sleeve: .50, worn: { depth: .009, finish: bretonFolds }, ease: .014, neck: -.025, waist: waist(.013), extend: tails('jersey'),
    decorate: breton,
  }),
});
