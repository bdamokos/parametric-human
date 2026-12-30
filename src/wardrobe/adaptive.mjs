import { Color, MathUtils, Vector3 } from 'three';
import { library as standard } from '../library/default.mjs';
import { triangleCells } from '../shared/closest.mjs';
import { buttonBand } from './button-band.mjs';
import { tails } from './coat-tails.mjs';
import { details, overlapSide, shade } from './coat-details.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { oxfordStand } from './coat-lapel-shirt.mjs';
import { turndown } from './coat-lapel-oxford.mjs';
import { easyJacket } from './easy-jacket.mjs';
import { sew } from './notions.mjs';
import { opening } from './shirt-collars.mjs';
import { has, includePatterns } from './patterns.mjs';
import { upper } from './upper.mjs';
import { seatedRise } from './pants-block.mjs';
import { pantsPattern } from './pants.mjs';
import { patchBag } from './pants-trim.mjs';

const { sin, cos, PI } = Math;
const { lerp, smoothstep } = MathUtils;

// Carry the band over a tucked hem. The first course folds back to
// the skin edge so the top can run down inside without leaving a gap.
function seatedBand(edge, rise, recipe) {
  const room = has(recipe, 'jacket') ? .030 : has(recipe, 'basic_top', 'long_sleeve') ? .019 : 0;
  for (const { p, a } of edge) {
    const height = rise(p.z), turn = .30 + .70 * smoothstep(height, -.015, .048);
    p.y += Math.min(0, height);
    p.x += room * sin(a) * turn;
    p.z += room * cos(a) * turn;
  }
}

// Draft the gathers in the flat so the pocket and dart fold with
// the leg. The fitter applies them in proportion to each joint bend.
const ridge = x => Math.exp(-x * x) - .56 * Math.exp(-((x - 1.53) ** 2));
function seatedFold({ fork, cap }, { sign }, t, d) {
  const h = d - fork, s = d - cap;
  if (h < -.13 || s > .15) return;
  const u = sin(t * PI / 2), front = cos(t * PI / 2), out = sign * u;
  const support = h > -.1 && h < .015 && front < -.55;
  const seat = smoothstep(-front, .07, .94) * smoothstep(h, -.074, .008) * (1 - smoothstep(s, -.196, -.068));
  // Fan two shallow folds out from the hip, clear of the pocket mouth.
  const hipFold = smoothstep(front, -.36, .51) * smoothstep(t, -.47, -.11)
    * (.008 * ridge((h + .058 - .037 * u) / .019) + .007 * ridge((h + .001 + .025 * u) / .016));
  // Short hollows behind the knee, a longer one above the cap.
  const back = smoothstep(-front, -.48, .55), skew = .014 * u + .004 * sign;
  const kneeFold = back * (.0058 * ridge((s + .041 - skew) / .017) + .004 * ridge((s - .002 + skew) / .015)
    + .005 * ridge((s - .047 - skew) / .017)) + (1 - back) *
    (.0034 * ridge((s + .071 + 1.65 * skew) / .021) + .0014 * ridge((s - .057 + skew) / .023));
  return { support, seat, hipFold, kneeFold, out, front };
}

function seatedTrim({ leg, at, panel, stitch, fit, waist, main, trim, edge, light, dark, coarse }) {
  // Turn both edges of the tape under. The ends lie flat beneath
  // two bar tacks and the middle lifts just clear of the waistband.
  const width = .015 / ((fit.front - fit.back) * PI / 6);
  const loop = (u, v, lift, dye) => at(.735 + width * (u - .5), .003 + (waist - .006) * v,
    .0042 + .010 * sin(PI * v) ** 2 + .0007 * sin(PI * u) + lift, dye);
  panel(8, 20, (u, v) => loop(u, v, 0, !u || u === 1 ? edge : light));
  panel(8, 20, (u, v) => loop(1 - u, v, -.002, edge));
  for (const x of [0, 1]) panel(4, 20, (u, v) =>
    loop(x + (x ? 1 : -1) * .05 * sin(PI * u), v, -.002 * (x ? u : 1 - u), u === .5 ? main : edge));
  for (const end of [.04, .91]) panel(8, 2, (u, v) => loop(u, end + .05 * v, .0008, light));

  // Take up a single short dart from the outseam. The eased side
  // puckers a little along the stitches, dying away at the tip.
  panel(12, coarse ? 18 : 32, (u, v) => {
    const tuck = smoothstep(v, 0, .13) * (1 - smoothstep(v, .54, 1));
    const wave = .00036 * sin(32 * v) * tuck;
    const crest = (.0026 + wave) * sin(PI * u) ** 2;
    const seam = .0013 * Math.exp(-(((u - .59) / .11) ** 2));
    return at(.975 - .59 * v, fit.cap - .058 + .028 * v + .019 * (u - .5) * (1 - .68 * v) + wave,
      (crest - seam) * tuck - .0004, u === 7 / 12 ? shade(main, .83) : main);
  });

  if (leg.sign > 0) {
    // The zip opens through the waistband. A folded strap hangs from
    // the slider so it can be pulled without pinching the metal.
    const nickel = new Color('#937e61');
    const depth = fit.fork - .020;
    const zip = (u, d, lift, dye, metal) => at(.945 + .055 * u, d,
      .0006 + .003 * (1 - smoothstep(d, waist, waist + .004)) + lift, dye, metal);
    panel(6, 32, (u, v) => zip(u, .003 + depth * v, .0005 * sin(PI * u), u === .5 ? dark : main));
    panel(6, 4, (u, v) => zip(u, .006 + .012 * v, .002 + .0007 * sin(PI * u), nickel, .70));
    const tab = (u, v, lift) => zip(u - 1.8 * v, .013 + .053 * v,
      .0026 + .0025 * sin(PI * v) + .0007 * sin(PI * u) + lift, trim);
    panel(6, 18, (u, v) => tab(u, v, 0));
    for (const x of [0, 1]) panel(2, 18, (u, v) => tab(x, v, -.0017 * (x ? u : 1 - u)));
    panel(6, 2, (u, v) => tab(u, 1, -.0017 * v));
    return;
  }

  // The mouth faces the wearer. Round off both corners and roll
  // the lower edge back under the pocket before it meets the leg.
  const top = fit.fork + .041, height = .57 * (fit.cap - top);
  const pocket = (u, v, lift, dye, front = true, drop = 0) => {
    const corner = Math.max(0, (v - .83) / .17) ** 2, across = smoothstep(Math.min(u, 1 - u), 0, .22);
    const fold = 1 - smoothstep(v, .055, .082);
    const gap = across * (.0026 + .0055 * (1 - v) ** 4 + .0018 * fold) * smoothstep(1 - v, 0, .19);
    const d = top + height * v - .006 * u - .011 * corner * (1 - across);
    const turn = smoothstep(v, .95, 1);
    return at(.17 + (.81 - .12 * corner) * (u - .5), d + drop,
      .0013 + lift + (front ? gap : 0) - .0018 * turn, dye);
  };
  patchBag({ panel, pocket, cols: coarse ? 18 : 32, rows: coarse ? 22 : 36, main, edge, lining: edge });
  // Fold a facing inside the opening and catch the lower edge with a topstitch.
  panel(coarse ? 18 : 32, 6, (u, v) => pocket(u, .064 * v, .0011 * sin(PI * v), v === 1 ? edge : light));
  for (const x of [.036, .964]) {
    stitch(height, (u, v, dye, lift) => pocket(x + .007 * u, v * .95, lift, dye), true);
    stitch(.123, (u, v, dye, lift) => pocket(.04 + .92 * v, (x < .5 ? .054 : x) + .007 * u, lift + (x < .5 ? .00065 : 0), dye));
  }
}

// The overlap runs all the way to the front hem. The magnets sit
// between its layers, so even the dressed-up version needs no slits.
function band(ctx, top, bottom, count) {
  const first = top - .015, last = bottom + .030;
  const hand = -overlapSide(ctx);
  const between = y => y < first && y > last ? sin(PI * (count - 1) * (y - last) / (first - last)) ** 2 : 0;
  function front(x, y, h) {
    if (!count) {
      // Press the overlap into the last course before turning the hem.
      h *= smoothstep(y - bottom, 0, .012);
    } else if (!ctx.options.buttons) {
      // The fixed edge lies flat. Only the free fold springs out
      // between the six pairs of magnets inside the placket.
      const loose = between(y) * smoothstep(hand * x, -.010, .0165);
      h += .0031 * loose * smoothstep(h, .0005, .002);
      x += hand * .0016 * loose;
    }
    return ctx.front(x, y, h);
  }
  if (count && !ctx.options.buttons) {
    // The fold shades a wider strip of cloth as it lifts.
    const y = v => lerp(last, first, v);
    ctx.grid(4, count * 10, (u, v) =>
      ctx.front(hand * (.014 + u * (.005 + .004 * between(y(v)))), y(v), .00055),
    (u, v) => shade(ctx.main, 1 - .34 * (1 - u) * between(y(v))));
  }
  buttonBand({ ...ctx, front }, { top, bottom, count, dye: ctx.main, width: .033, magnetic: true });
}

// Turn the two faces around a rounded edge. Follow the cross grain
// out of the leaf and the lengthwise grain at each leading edge.
function rollCollar(ctx, at) {
  // The straight path from a point to the shoulder cuts into the
  // clavicle. Find the outside of the finished shirt under each
  // stitch and lay the return three millimetres above that surface.
  const { index, attributes: { position, color } } = ctx.geometry;
  const corners = [], stations = new Map(), rim = [];
  for (let i = 0; i < index.count; i += 3) {
    const j = index.getX(i);
    if (position.getY(j) < ctx.neck.y - .13 || Math.abs(position.getX(j)) > .15) continue;
    for (let k = i; k < i + 3; k++) {
      const v = index.getX(k);
      corners.push(position.getX(v), position.getY(v), position.getZ(v));
    }
  }
  const cells = triangleCells(corners, .04);
  function edge(hem, angle) {
    const a = Math.abs(angle);
    if (a < .3) return;
    if (!stations.has(angle)) {
      // Across the back follow the smooth neckline instead of every
      // fold of the shoulder underneath.
      const back = at(angle, .026, .0056);
      const normal = back.clone().sub(at(angle, .026, 0)).normalize();
      if (a < 1.75) {
        const probe = hem.clone(), near = new Vector3(), q = new Vector3();
        probe.y += .021 * sin(a * .85 + .25);
        probe.z += .021 * cos(a);
        const limit = { least: .04 };
        cells.begin();
        for (const ring of [0, 1]) cells.ring(probe.x, probe.y, probe.z, ring, limit, (_, spot) => {
          const gap = q.fromArray(spot).distanceTo(probe);
          if (gap < limit.least) { limit.least = gap; near.copy(q); }
        });
        if (limit.least < .04) {
          const n = probe.sub(near).normalize(), shoulder = 1 - smoothstep(a, 1.30, 1.75);
          back.lerp(near.addScaledVector(n, .0052), shoulder);
          normal.lerp(n, shoulder).normalize();
        }
      }
      // Allow for the longer chord across the shoulder at low detail.
      const crest = Math.exp(-(((a - 1.53) / .16) ** 2));
      back.y += (ctx.level ? .002 : .0008) * crest;
      stations.set(angle, { back, normal });
    }
    const { back, normal } = stations.get(angle);
    hem.lerp(back, smoothstep(a, .3, .72));
    return normal;
  }
  function turn({ grid, leaf, cols, rows, depth, dye }) {
    function roll(n, at, inside) {
      const curve = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n, top = at(t, 0), bottom = at(t, -depth);
        const across = top.clone().sub(inside(t)).normalize();
        curve.push({ top, bottom, across });
        rim.push(bottom);
      }
      grid(n, 6, (t, v) => {
        const { top, bottom, across } = curve[Math.round(t * n)];
        return top.clone().lerp(bottom, .5 - .5 * cos(PI * v))
          .addScaledVector(across, .5 * depth * sin(PI * v) * smoothstep(t, 0, .05) * smoothstep(1 - t, 0, .05));
      }, (_, v) => shade(dye, 1.04 - .38 * v));
    }
    roll(cols, (u, h) => leaf(u, 1, h), u => leaf(u, .92));
    roll(rows, (v, h) => leaf(0, v, h), v => leaf(.04, v));
  }

  // The leaf screens the cloth below it from ambient light. Fade
  // that shade into the chest and shoulders over a stitch's width.
  function shadow() {
    const p = new Vector3();
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) < ctx.neck.y - .15 || Math.abs(position.getX(i)) > .16) continue;
      p.fromBufferAttribute(position, i);
      let gap = Infinity;
      for (const q of rim) gap = Math.min(gap, p.distanceToSquared(q));
      const light = .55 + .45 * smoothstep(Math.sqrt(gap), .004, .018);
      color.setXYZ(i, color.getX(i) * light, color.getY(i) * light, color.getZ(i) * light);
    }
  }
  return { edge, turn, shadow, thickness: .0022 };
}

export const adaptive = includePatterns({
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
      const rolled = rollCollar(ctx, at);
      const cut = { at, sx, face, rolled, hand: overlapSide(ctx), stand: oxfordStand(ctx, at, .423),
        tip: side => face(side * .075, .398, .006),
        settle(p, a, w, h) {
          if (a >= .9 || w < .18) return;
          const chest = ctx.front(p.x, p.y, .006 + h + .003 * (1 - w), true);
          if (chest && chest.z > ctx.neck.z) {
            const fall = smoothstep(w, .30, 1) * (1 - smoothstep(a, .40, .90));
            p.z = lerp(p.z, chest.z, fall);
          }
        },
      };
      yield* turndown(ctx, cut, trim, trim, true, make => sew(ctx, make));
      rolled.shadow();
    },
  }),
  seated_trousers: pantsPattern({
    style: 'seated', weave: 'twill', color: '#35495b', tone: 1,
    waist: .044, cuff: .023, knee: .073, opening: .071, ease: .016,
    riseAt: seatedRise,
    band: seatedBand, finish: seatedTrim, fold: seatedFold,
  }),
  easy_jacket: easyJacket,
});

const registered = new WeakSet();

/** Add the three adaptive garments to the built-in wardrobe or one of your own. */
export function registerAdaptive(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, piece] of Object.entries(adaptive)) library.wardrobe.register(id, piece);
  registered.add(library);
  return library;
}
