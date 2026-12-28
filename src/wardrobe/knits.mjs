import { Color, MathUtils, Vector3 } from 'three';
import { buttonBand } from './button-band.mjs';
import { tails } from './coat-tails.mjs';
import { accentColor } from '../shared/trim.mjs';
import { layered, upper } from './upper.mjs';
import { details, overlapSide } from './coat-details.mjs';
import { foldedNeck } from './roll-neck.mjs';
import { fitHood, hoodie } from './knit-hood.mjs';
import { band as hemBand } from './knit-hem.mjs';
import { includePatterns } from './patterns.mjs';
import { pouchPocket } from './pockets.mjs';

const { PI, sin, cos } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const sample = (steps, at) => Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
const sides = [-1, 1];
const fine = ({ level, simple }) => !level && !simple;
const bell = x => Math.exp(-x * x);
const raglan = (shoulder, y) => .42 * shoulder.x + .58 * (shoulder.y + .075 - y);

// Blouse fleece out above the waist rib and gather the forearm at the
// cuffs. Leave the openings, inner elbow and shoulder fit undisturbed.
function gather(waist, sleeve) {
  return ({ geometry, shoulder, belt, inset }) => {
    const { position, normal } = geometry.attributes;
    const p = new Vector3(), n = new Vector3();
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      const x = Math.abs(p.x), d = inset[i], h = p.y - belt;
      const arm = smoothstep(x, shoulder.x + .028, shoulder.x + .094);
      const body = 1 - smoothstep(x, shoulder.x - .02, shoulder.x + .016);
      const puff = waist * body * bell((h - .085 - .11 * x - .060 * p.x) / .083);
      const fold = sleeve * arm * (p.x > 0
        ? bell((d - .083 + .014 * sin(p.z * 49)) / .065)
        : .85 * bell((d - .072 - .017 * cos(37 * p.z)) / .053));
      p.addScaledVector(n, smoothstep(d, .026, .06) * (puff + fold));
      position.setXYZ(i, p.x, p.y, p.z);
    }
  };
}

// Work down to the centre front on the actual cut edge. Coarse triangles
// can bring the tip of a V a few millimetres higher than the paper pattern.
function opening({ geometry, neck }) {
  const { position } = geometry.attributes, index = geometry.index.array;
  let top = neck.y - .17;
  for (let i = 0; i < index.length; i++) {
    const a = index[i], b = index[i % 3 === 2 ? i - 2 : i + 1];
    const x = position.getX(a), other = position.getX(b);
    if (x > 0 || other <= 0) continue;
    const t = -x / (other - x);
    if (lerp(position.getZ(a), position.getZ(b), t) > neck.z + .037) {
      top = Math.max(top, lerp(position.getY(a), position.getY(b), t));
    }
  }
  return top - .003;
}

// How far up the front goes at each distance from the middle: to the seam of
// the neckband, and beside it to the line of the shoulder.
const neckSeam = .0295;
function ceiling({ geometry, inset, neck }) {
  const { position } = geometry.attributes, index = geometry.index.array, edges = [], step = .002;
  for (let i = 0; i < index.length; i++) {
    const a = index[i], b = index[i % 3 === 2 ? i - 2 : i + 1];
    if (Math.max(position.getY(a), position.getY(b)) > neck.y - .07 && position.getX(a) < position.getX(b)) edges.push([a, b]);
  }
  const at = new Map();
  return x => {
    const k = Math.round(x / step);
    if (!at.has(k)) {
      let top = neck.y - .07;
      for (const [a, b] of edges) {
        const t = (k * step - position.getX(a)) / (position.getX(b) - position.getX(a));
        if (!(t >= 0 && t <= 1) || lerp(inset[a], inset[b], t) < neckSeam || lerp(position.getZ(a), position.getZ(b), t) < neck.z + .012) continue;
        top = Math.max(top, lerp(position.getY(a), position.getY(b), t));
      }
      at.set(k, top);
    }
    return at.get(k);
  };
}

// Each cable has two plies. At each crossing one rises while the other
// sinks into the knit. The narrow cables at either side turn oppositely.
// They run from the neckband on below the waist to the rib of the hem.
function* cables(ctx) {
  const { front, grid, main, neck, belt, shoulder, length } = ctx;
  // Pieces below the waist are sewn from the top down.
  const low = length ? hemBand - length : 0, seam = length ? null : ceiling(ctx);
  const offset = shoulder.x * .38;
  // The height at a share of the way, sheared at the top to follow the seam.
  const { half } = ctx.spec, foot = half ? belt + .004 : belt;
  const climb = (centre, x, t) => seam ? lerp(foot, seam(centre), t) + (seam(x) - seam(centre)) * smoothstep(t, .8, 1) : belt + low * t;
  // Over a half tuck they turn under with the cloth.
  const last = (x, t) => half && seam
    ? 1 - (1 - smoothstep(half.drop(Math.asin(x / shoulder.x), 1), .2, .5)) * (1 - smoothstep(climb(x, x, t) - belt, .006, .026)) : 1;
  for (const column of [-1, 0, 1]) {
    const centre = column * offset, turns = column ? 5 : 4;
    const width = column ? .010 : .014, direction = column < 0 ? -1 : 1;
    // A turn takes the same length of cloth on every piece.
    const pitch = (neck.y - .046 + .005 * Math.abs(column) - belt) / turns, reach = climb(centre, centre, 1) - belt;
    for (const ply of sides) {
      yield;
      const phase = t => 2 * PI * reach * t / pitch;
      const edge = t => smoothstep((1 - t) * Math.abs(reach), 0, .011);
      grid(fine(ctx) ? 6 : 4, Math.ceil(Math.abs(reach) / pitch * (fine(ctx) ? 18 : 10)), (u, t) => {
        const a = phase(t), over = ply * direction * sin(a);
        const x = centre + width * (ply * cos(a) + 1.65 * (u - .5));
        const height = .003 + .0025 * over + .0036 * sin(PI * u) ** .65;
        return front(x, climb(centre, x, t), .0008 + height * edge(t) * last(x, t) - .008 * (1 - last(x, t)));
      }, (u, t) => main.clone().multiplyScalar(lerp(1, .69 + .34 * sin(PI * u)
        + .08 * ply * direction * sin(phase(t)), edge(t))));
    }
  }
  // Slim raised wales separate the three chains.
  for (const side of sides) for (const fraction of [.56, 1.48]) {
    yield;
    const centre = side * offset * fraction;
    grid(4, length ? 8 : fine(ctx) ? 48 : 25, (u, v) => {
      const x = centre + .009 * (u - .5);
      return front(x, climb(centre, x, v), .001 + .0027 * sin(PI * u) - .010 * (1 - last(x, v)));
    }, main);
  }
}

const pouch = ctx => pouchPocket(ctx, hemBand);

// Both fronts have a ribbed band. The one that lies on top carries the
// buttonholes, the other one the buttons.
const cardiganEdge = .0185;
function cardigan(ctx) {
  const top = opening(ctx), low = ctx.belt + .0005, { open, belt, neck } = ctx, foot = lerp(top, low, open);
  const rib = { dye: ctx.trim, width: 2 * cardiganEdge, knit: true, kind: 'horn' }, count = 5;
  if (!open) return buttonBand(ctx, { ...rib, top, bottom: low, count });
  const { undone } = details(ctx), hand = overlapSide(ctx), sy = (neck.y - belt) / .47, above = clamp(Math.round(count * open), 1, count);
  if (open < 1) buttonBand(ctx, { ...rib, top: foot, bottom: low, count: Math.max(2, count - above) });
  undone(cardiganEdge, 2 * cardiganEdge, [(foot - belt) / sy, (top - belt) / sy], ctx.trim);
  ctx.on(hand, () => buttonBand(ctx, { ...rib, top, bottom: foot, count: Math.max(2, above), buttons: false }));
  ctx.on(-hand, () => buttonBand(ctx, { ...rib, top, bottom: foot, count: Math.max(2, above), slits: false }));
}

// The zip of a front that comes undone, on the chest and on through the hem.
const steel = new Color('#adbcc3');
function frontZip(ctx, top) {
  const { belt, neck } = ctx, sy = (neck.y - belt) / .47;
  details({ ...ctx, trim: ctx.main.clone().multiplyScalar(.45) }).closure([0, .007], [0, (top - belt) / sy], steel);
}
function hemZip(ctx) {
  const { belt, neck, length } = ctx, sy = (neck.y - belt) / .47;
  details({ ...ctx, trim: ctx.main.clone().multiplyScalar(.45), open: Math.floor(ctx.open) }).closure([0, (.003 - length) / sy], [0, .007], steel);
}

// Dye the raglan panels up to the seam cut by tailor. Use the existing
// boundary vertices for the fine stripe around the cuffs and neck.
function sportPanels({ geometry, inset, shoulder, main, belt }, sleeve, rib, stripe, width) {
  const { position, color } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = Math.abs(position.getX(i)), y = position.getY(i), seam = x - raglan(shoulder, y);
    // The hem has a rib of its own.
    const d = y < belt + .06 && x < 1.2 * shoulder.x ? 1 : inset[i];
    let dye;
    if (d < width - .001) dye = d > width - .003 ? stripe : rib;
    else if (seam > 0) dye = sleeve;
    else if (d < width + .0005) dye = main;
    if (dye) color.setXYZ(i, dye.r, dye.g, dye.b);
  }
}

// A chenille varsity letter with block serifs and a contrast cord around
// the felt backing. Both halves finish flat at the base of the letter.
const varsityRib = ctx => ({ trim: ctx.main.clone().multiplyScalar(.64), stripe: accentColor(ctx, '#c09457') });
function varsity(ctx) {
  const { front, grid, band, main, trim, shoulder, neck, belt } = ctx;
  const { trim: rib, stripe } = varsityRib(ctx), gold = stripe;
  sportPanels(ctx, trim, rib, gold, .030);
  // Grade the position to the chest but use the same 52 mm badge on
  // every size. The piping follows the perimeter of both serifs.
  const centre = .44 * shoulder.x, y = lerp(belt, neck.y, .655), size = .052 / .164;
  for (const side of sides) {
    const at = (x, drop) => front(centre + side * size * x, y - size * drop, .0023);
    grid(6, fine(ctx) ? 18 : 10, (u, v) => {
      const inner = Math.max(0, .036 - .052 * v);
      return at(lerp(inner, .068 - .051 * v, u), .021 + .124 * v);
    }, trim);
    grid(8, 3, (u, v) => at(.020 + .062 * u, .021 * v), trim);
    const edge = [[0, .145], [.017, .145], [.068, .021], [.082, .021], [.082, 0],
      [.020, 0], [.020, .021], [.036, .021], [0, .021 + .124 * .036 / .052]];
    const path = [at(...edge[0])];
    for (let i = 1; i < edge.length; i++) {
      const [x0, y0] = edge[i - 1], [x, drop] = edge[i];
      const steps = Math.ceil(size * Math.hypot(x - x0, drop - y0) / .004);
      for (let j = 1; j <= steps; j++) path.push(at(lerp(x0, x, j / steps), lerp(y0, drop, j / steps)));
    }
    band(path, .0011, gold);
  }
}

// Two racing tapes across the yoke turn up toward the sleeve seams. The
// zip is sewn over the tapes, with the pull loop lifted off the slider.
function track(ctx) {
  const { grid, band, front, back, main, trim, shoulder, belt, button } = ctx;
  const tape = main.clone().multiplyScalar(.45), metal = new Color('#adbcc3');
  const accent = accentColor(ctx, '#edac49');
  for (const side of sides) {
    for (const surface of [front, back]) {
      const stripe = (u, v) => {
        const y = shoulder.y - .114 + .075 * u ** 1.4 + .031 * v;
        const x = lerp(surface === back ? 0 : .004, raglan(shoulder, shoulder.y - .039 + .031 * v), u);
        return surface(side * x, y, .003);
      };
      grid(16, 4, stripe, trim);
      band(sample(16, u => stripe(u, 0)), .0025, accent);
    }
    const welt = (u, v) => front(side * (.107 - .053 * v + .014 * u),
      belt + .046 + .106 * v + .007 * u, .003 + .002 * sin(PI * u));
    grid(3, 14, welt, tape);
    band(sample(14, v => welt(0, v)), .0018, trim);
  }
  const top = opening(ctx), rows = fine(ctx) ? 78 : 44;
  if (ctx.open) return frontZip(ctx, top);
  const zip = (u, v) => front(.020 * (u - .5), lerp(belt, top, v), .005);
  grid(4, rows, zip, tape);
  band(sample(rows, v => zip(.5, v)), .0021, metal);
  button(front(0, top - .011, .009), .006, metal);
  const pull = (x, dy) => front(x, top - dy, .013);
  band([pull(-.003, .011), pull(-.004, .032), pull(.004, .032), pull(.003, .011)], .0017, accent);
}

// The zip runs on through the hem.
function trackZip(ctx) {
  if (ctx.open) return hemZip(ctx);
  const { grid, front, main, belt, length } = ctx;
  const at = (width, lift) => (u, v) => front(width * (u - .5), belt - (length - .003) * v, lift);
  grid(4, 12, at(.020, .005), main.clone().multiplyScalar(.45));
  grid(4, 12, (u, v) => at(.0042, .005 + .0021 * sin(PI * u))(u, v), new Color('#adbcc3'));
}

// Match the printed seven on the front and back, reversing its horizontal
// axis on the back panel so both read correctly to a spectator.
function jersey(ctx) {
  const { grid, front, back, main, trim, neck, shoulder } = ctx;
  const ink = main.clone().multiplyScalar(.45), gold = accentColor(ctx, '#efb645');
  sportPanels(ctx, ink, trim, gold, .016);
  for (const side of sides) {
    const print = side === 1 ? front : back;
    const size = side === 1 ? .124 : .201;
    const top = neck.y - (side === 1 ? .179 : .105);
    const number = (u, v) => print(side * size * u, top - size * v, .0035);
    grid(12, 4, (u, v) => number(.64 * u - .32, .19 * v), trim);
    grid(4, fine(ctx) ? 20 : 12, (u, v) => number((1 + 2 * u) * .32 / 3 - .36 * v, .19 + .81 * v), trim);
  }
  // Split-colour pennant with a gold chief above the heart.
  const badge = (u, v) => front(.45 * shoulder.x + .042 * (u - .5),
    neck.y - .119 - (.036 + .015 * sin(PI * u)) * v, .003);
  grid(8, 6, badge, (u, v) => v < .17 ? gold : u < .5 ? trim : ink);
}

// Thick cloth all round the inside of a waistband would not lie flat.
const halfTuck = { ways: ['front', 'out'], depth: .020 };

export const knits = includePatterns({
  cable_sweater: upper({
    color: '#e5d6b8', tone: .68, weave: 'knit', long: true, ribbed: true, sleeve: .95, worn: { depth: .017 }, neck: -.018,
    waist: halfTuck, ease: .015, shape: gather(.008, .008), extend: tails('sweater', { trim: cables }), decorate: cables,
  }),
  rib_turtleneck: upper({
    color: '#62384d', tone: .65, weave: 'rib', long: true, ribbed: true, sleeve: .95, worn: { depth: .010 }, neck: .001,
    waist: halfTuck, ease: .009, extend: tails('sweater'), decorate: foldedNeck,
  }),
  cardigan: layered({
    color: '#587466', tone: .48, weave: 'wool', long: true, ribbed: true, sleeve: .95, worn: { depth: .012 }, neck: -.016, vee: .111,
    opens: { top: .66, gap: .044, more: .03 },
    ease: .013, extend: tails('cardigan'), decorate: cardigan,
    fastening: { line: (y, hand) => -cardiganEdge * hand * smoothstep(y, -.06, 0) },
    // Its bands then run up to the collarbones.
  }, { ease: .015, vee: 0 }),
  hoodie: layered({
    color: '#c5b194', tone: .88, weave: 'cashmere', long: true, ribbed: true, sleeve: .93, worn: { depth: .018 }, neck: -.022,
    ease: .013, snug: true, extend: tails('hoodie', { trim(ctx) { pouch(ctx); if (ctx.open) hemZip(ctx); } }), finishDetails: fitHood,
    // Undone, it is one with a zip.
    decorate(ctx) { hoodie(ctx); pouch(ctx); if (ctx.open) frontZip(ctx, opening(ctx)); }, fastening: { line: () => 0 },
  }, { ease: .015 }),
  varsity_sweatshirt: upper({
    raglan: true,
    color: '#662d38', trim: '#e1d7c2', weave: 'cotton', long: true, ribbed: true, sleeve: .95, worn: { depth: .014 }, neck: -.021,
    waist: halfTuck, ease: .016, shape: gather(.012, .008), extend: tails('sweater', { dyes: varsityRib }), decorate: varsity,
  }),
  track_top: layered({
    raglan: true,
    color: '#243750', trim: '#48aca6', weave: 'nylon', long: true, ribbed: true, sleeve: .95, worn: { depth: .011 }, neck: -.003,
    ease: .009, extend: tails('sweater', { trim: trackZip }), decorate: track, fastening: { line: () => 0 },
  }, { ease: .013 }),
  athletic_jersey: upper({
    raglan: true,
    color: '#126254', trim: '#f6edce', weave: 'pique', sleeve: .63, neck: -.021, vee: .049,
    ease: .012, extend: tails('jersey'), decorate: jersey,
  }),
});
