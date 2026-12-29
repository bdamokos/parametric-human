// What a smile does to the lips beyond its targets, which are straight lines
// from rest to full strength. A felt smile bares the upper teeth once it is
// strong, and so does any smile on an open jaw: the upper lip draws up and
// turns thin while the lower one stays behind. The muscles that pull the
// corners into the cheek keep their hold while the jaw drops, and pull them
// further out. The jaw target alone would drag them down and in, and a laugh
// would look like a shout.
import { finish } from '../shared/pose-grid.mjs';
import { smooth } from './chart.mjs';

const { abs, max, min, sqrt } = Math;
// Targets that drop the jaw, and how far as a share of the first.
const JAWS = Object.entries({ jaw_open: 1, expr_jaw_drop: .55, expr_lip_part: .14 });
// Lips that close, fold or push forward are not free to part.
const BUSY = ['expr_lip_seal', 'expr_lip_tuck', 'expr_lip_press', 'expr_lip_roll', 'expr_lip_funnel', 'expr_lip_pucker'];
const FELT = 'expr_smile_duchenne';
// The laugh target holds the movement left over after a full felt smile.
// Only refit the cheek to the extent that both are present.
export const broadLaugh = weights => min(weights[FELT] ?? 0, weights.expr_laugh ?? 0);
const HOLD = .8;         // share of the drop that a full smile takes back at the corner
const SPREAD = 1.3;      // millimetres that the corners go further out on an open jaw, and as much back
const RAISE = 2.7;       // millimetres that the edge of the upper lip rises to bare the teeth
const STAY = 5;          // and that the lower lip stays behind
const PART = [.2, .95];  // strengths of a felt smile between which the lips part
const THICK = 1;         // millimetres of flesh that stay between the skin and the lining
// Rest, a full smile and the lips of a laugh, in which the skin has to stay in front of lining and gums.
const STRETCHED = [{}, { [FELT]: 1 }, { [FELT]: 1, expr_upper_lip_raise_l: .5, expr_upper_lip_raise_r: .5, expr_lower_lip_depress: .75 }, { [FELT]: 1, expr_laugh: 1 }];
const TIGHT = .7;        // millimetres of room that make a point of the red part hold its neighbours
const RED = 8;           // how far that part reaches from the edge of the lip
const EVEN = .3;         // millimetres that the room may grow over one millimetre beside such a point
const WIDE = .25;        // the opening of the jaw at which every smile bares the teeth

/**
 * What each vertex around the mouth takes part in: `hold` is the share of the
 * drop it takes back, most at the corners and nothing on the chin, and `spread`
 * the way out in millimetres. `rise` and `stay` are the ways up and down of the
 * two lips, and `left` is how far it belongs to that side of the face.
 */
export function smileOf({ d, across, up }) {
  const [hold, spread, rise, stay] = [1, 2, 3, 4].map(() => new Float32Array(d.length)), left = Float32Array.from(across, a => smooth(-.4, .4, a));
  d.forEach((away, v) => {
    const a = abs(across[v]), top = smooth(-.15, .15, up[v]), low = 1 - top, inner = smooth(-26, -8, away);
    // The edge of a lip slides over its lining, which stays with the gums.
    const edge = smooth(-16, -2, away);
    // The lower lip lets go of the corner sooner than the cheek does.
    const lip = low * smooth(26, 6, away);
    hold[v] = HOLD * smooth(.3 + .35 * lip, .95 + .05 * lip, a) * smooth(58, 30, away) * inner;
    spread[v] = Math.sign(across[v]) * SPREAD * hold[v] / HOLD;
    rise[v] = RAISE * edge * top * (1 - .65 * smooth(0, 12, away) - .35 * smooth(12, 26, away)) * max(0, 1 - a * a) ** 1.5;
    stay[v] = STAY * edge * low * smooth(26, 5, away) * (1 - a ** 3);
  });
  return { hold, spread, rise, stay, left };
}

const freeOf = weights => 1 - min(1, max(...BUSY.map(name => weights[name] ?? 0)));

/** How tightly a smile stretches the lips over the teeth, from 0 to 1. */
export function tightness(weights) {
  const w = name => weights[name] ?? 0;
  return freeOf(weights) * min(1, w('smile') + w(FELT) + .5 * (w('expr_smile_social_l') + w('expr_smile_social_r')));
}

/**
 * How far each point of the skin can go back, in millimetres, before it reaches
 * the lining of the lips at rest, in a full smile or in a laugh. A child has
 * little there. `wall(v, x, h)` is where the gums lie behind point `v`: in the
 * smallest children they lie in front of the lining.
 */
export const slackOf = (...given) => finish(measureSlack(...given));
export function* measureSlack({ d, up, lining, own }, rest, deltas, wall = () => Infinity) {
  const n = d.length, out = new Float32Array(n).fill(Infinity);
  const posed = new Float64Array(rest.length);
  const across = new Float64Array(lining.length), behind = new Float64Array(lining.length), high = new Float64Array(lining.length);
  for (const pose of STRETCHED) {
    const moves = Object.entries(pose).filter(([name]) => deltas.has(name)).map(([name, weight]) => [weight, deltas.get(name)]);
    posed.set(rest);
    for (const [weight, delta] of moves) for (let i = 0; i < posed.length; i++) posed[i] += weight * delta[i];
    for (let k = 0; k < lining.length; k++) {
      const [v, w] = lining[k], a = 3 * v, b = 3 * w;
      across[k] = .5 * (posed[a] + posed[b]);
      behind[k] = .5 * (posed[a + 1] + posed[b + 1]);
      high[k] = .5 * (posed[a + 2] + posed[b + 2]);
    }
    for (let v = 0; v < n; v++) {
      if (!(v % 512)) yield;
      if (d[v] < 2 || d[v] > 36) continue;
      const q = 3 * v, x = posed[q], y = posed[q + 1], h = posed[q + 2];
      let sum = 0, total = 0, beside = Infinity;
      for (let k = 0; k < across.length; k++) {
        const dx = across[k] - x, dh = high[k] - h, gap = dx * dx + dh * dh, soft = gap + .1, w = 1 / (soft * soft * soft);
        sum += w * behind[k];
        total += w;
        if (gap < beside) beside = gap;
      }
      // Beyond the edge of the lining only the gums are in the way.
      const gums = wall(v, x, h) - y - THICK;
      out[v] = min(out[v], max(0, sum / total - y - THICK) + 9 * smooth(2.5, 5, sqrt(beside)));
      if (gums < out[v]) out[v] = max(0, gums);
    }
  }
  yield;
  // The red part bends evenly: beside a point that has to stay, others stay as well.
  // Only the points of the plain body count, so that a subdivided one smiles alike.
  const skin = [];
  for (let v = 0; v < n; v++) if (d[v] > 0 && d[v] < 36) skin.push(v);
  const first = out.slice();
  for (let wi = 0; wi < skin.length; wi++) {
    const w = skin[wi], fw = first[w];
    if (!own[w] || d[w] >= RED || fw >= TIGHT) continue;
    const upw = up[w] > 0, wx = rest[3 * w], wy = rest[3 * w + 1], wz = rest[3 * w + 2];
    for (let vi = 0; vi < skin.length; vi++) {
      const v = skin[vi];
      if (up[v] > 0 !== upw) continue;
      const lim = (out[v] - fw) / EVEN;
      if (lim <= 0) continue;
      const q = 3 * v, dx = rest[q] - wx, dy = rest[q + 1] - wy, dz = rest[q + 2] - wz, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < lim * lim) out[v] = fw + EVEN * sqrt(d2);
    }
  }
  return out;
}

/**
 * Writes that part of a smile to `out`, in millimetres of the mouth. False if there is none.
 * `parting` scales how far the lower lip stays behind.
 */
export function smile({ deltas, smiling, n }, weights, out, parting = 1) {
  const w = name => weights[name] ?? 0, both = w('smile') + w(FELT);
  out.fill(0);
  if (!both && !w('expr_smile_social_l') && !w('expr_smile_social_r')) return false;
  const free = freeOf(weights), [l, r] = ['l', 'r'].map(side => free * min(1, both + w('expr_smile_social_' + side)));
  const jaws = JAWS.filter(([name]) => w(name) && deltas.has(name)).map(([name]) => [w(name), deltas.get(name)]);
  const open = smooth(0, WIDE, JAWS.reduce((sum, [name, share]) => sum + share * w(name), 0)), felt = free * smooth(...PART, w(FELT));
  if (!open && !felt) return false;
  // Lips that another target already draws apart need less.
  const up = 1 - .8 * max(w('expr_upper_lip_raise_l'), w('expr_upper_lip_raise_r')), down = 1 - w('expr_lower_lip_depress');
  const { hold, spread, rise, stay, left } = smiling;
  for (let v = 0; v < n; v++) {
    if (!hold[v] && !rise[v] && !stay[v]) continue;
    const k = r + (l - r) * left[v], q = 3 * v;
    for (const [drop, delta] of jaws) for (let i = q; i < q + 3; i++) out[i] -= k * drop * hold[v] * delta[i];
    out[q] += k * open * spread[v];
    out[q + 1] += k * open * abs(spread[v]);
    out[q + 2] += max(felt, k * open) * (up * rise[v] - down * parting * stay[v]);
  }
  return true;
}
