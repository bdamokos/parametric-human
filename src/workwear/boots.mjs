// Six-inch safety boot: a steel cap under the leather, a rubber guard over the
// toe, a padded collar and a deep lugged sole with a heel.
import { MathUtils } from 'three';
import { pattern } from '../footwear/index.mjs';
import { trodden } from '../footwear/soles.mjs';
import { laceUp, pullTab } from '../footwear/uppers.mjs';

const { PI, sin, cos, abs, max, min } = Math;
const { lerp, smoothstep } = MathUtils;
const sides = [-1, 1];

// The cap rises steeply behind the welt and ends in a step across the toes.
// Both layers share this dome, so the guard follows the steel beneath it.
const dome = (x, t) => .0125 * (1 - x ** 4) * smoothstep(t, .02, .55) * (1 - .55 * smoothstep(t, .74, 1));

// Blocks of tread that reach up the side of the sole, round the forefoot and
// round the heel. The waist between them stays plain.
function sideLugs({ last, vertex, strip, face }, { depth, breast }, { rubber }) {
  const pitch = .0165, worn = trodden(rubber), ground = last.floor - depth;
  function block(from, to, heel) {
    const stations = [from, from, lerp(from, to, .5), to, to];
    const levels = [[0, .0042, worn], [.0022, .0066, rubber], [heel ? .0125 : .0145, .0066, rubber], [heel ? .0145 : .0172, .0030, rubber]];
    const rings = levels.map(([up, out, color]) => stations.map((theta, i) => {
      const p = last.outline(theta), inside = i === 0 || i === 4, d = inside ? -.004 : out;
      p.y = (heel ? ground : p.y - .004 - depth) + up;
      p.x += d * sin(theta);
      p.z += d * cos(theta);
      return vertex(p, color, [theta, 0]);
    }));
    for (let j = 1; j < rings.length; j++) strip(rings[j - 1], rings[j]);
    const [low, high] = [rings[0], rings.at(-1)];
    for (let i = 1; i < 4; i++) { face(low[0], low[i + 1], low[i]); face(high[0], high[i], high[i + 1]); }
  }
  // Step round the outline by its length, so the blocks are equally wide.
  let start = 0, run = 0, before = last.outline(0);
  for (let k = 1; k <= 720; k++) {
    const theta = 2 * PI * k / 720, p = last.outline(theta);
    run += Math.hypot(p.x - before.x, p.z - before.z);
    before = p;
    if (run < pitch) continue;
    const to = lerp(start, theta, .70), v = [cos(start), cos(to)];
    if (min(...v) > .02) block(start, to, false);
    else if (max(...v) < -breast - .02) block(start, to, true);
    [start, run] = [theta, 0];
  }
}

function* safety(ctx, colors) {
  const { panel, stitches, cord, simple, last } = ctx;
  const { main, trim, thread, rubber, shade, panel: leather, brass } = colors;
  const seams = (path, count, lift, rows) => { for (const v of rows) stitches(u => path(u, v), count, thread, lift, .0006); };

  sideLugs(ctx, sole, colors);
  // Leather over the steel, with twin rows of thread behind its raised edge.
  const span = 1.32, capTop = x => 4.55 - 2.05 * x * x;
  // The steel toe cap stays rigid; the leather bends behind its seam.
  (last.firm ??= []).push((theta, row) => {
    const x = theta / span;
    return abs(x) > 1.15 ? 0 : (1 - smoothstep(row - capTop(MathUtils.clamp(x, -1, 1)), -.25, .45));
  });
  const cap = (u, t) => { const x = 2 * u - 1; return [span * x, lerp(.03, capTop(x), t)]; };
  const over = (u, t) => .0024 + dome(2 * u - 1, t);
  panel(cap, simple ? 24 : 48, simple ? 10 : 22, main, over);
  for (const v of [.90, .955]) stitches(u => cap(.03 + .94 * u, v), 52, thread, over(.5, v) + .0004, .0006);
  // The rubber guard stops short of that seam, thick enough to show its rim.
  const guardTop = x => 3.2 - 2.55 * x * x;
  const guard = (u, t) => { const x = 2 * u - 1; return [1.24 * x, lerp(.03, guardTop(x), t)]; };
  const thick = (u, t) => {
    const [a, row] = guard(u, t), x = a / span;
    return .0044 + dome(x, row / capTop(x));
  };
  panel(guard, simple ? 24 : 48, simple ? 8 : 16, rubber, thick);
  cord(u => guard(.012 + .976 * u, .955), 48, rubber, u => thick(.012 + .976 * u, .955) + .0002, .0016, .0011);
  yield;

  // Quarters with a swept front edge, triple stitched to the vamp.
  for (const s of sides) {
    const quarter = (u, t) => [s * lerp(.62 + .72 * (1 - t) ** 2.2, 2.9, u), .10 + t * (12.7 - 1.0 * sin(PI * u))];
    panel(quarter, simple ? 20 : 30, simple ? 18 : 34, leather, .0019, s < 0);
    for (const u of [.022, .040, .072]) stitches(t => quarter(u, t), 58, thread, .0023, .0006);
    // A saddle strap from the sole up to the eyelets.
    const strap = (u, t) => [s * (lerp(1.92, .86, t) + (u - .5) * (.40 - .10 * t)), .08 + 8.6 * t];
    panel(strap, 8, simple ? 12 : 22, main, .0031, s < 0);
    seams((t, v) => strap(v, t), 34, .0035, [.09, .91]);
    yield;
  }
  // The heel counter and the back strap over it.
  const counter = (u, t) => { const x = 2 * u - 1; return [PI + 1.12 * x, lerp(.05, 6.9 - 3.4 * x * x, t)]; };
  panel(counter, 32, 14, main, .0036);
  seams(counter, 44, .0040, [.90, .95]);
  const back = (u, t) => [PI + .17 * (2 * u - 1), lerp(5.6, last.rows - 1.9, t)];
  panel(back, 6, 20, main, .0044);
  seams((t, v) => back(v, t), 26, .0048, [.14, .86]);
  yield;

  // Two padded rolls round the collar in a darker, softer leather.
  const pad = (u, t) => [lerp(.62, 2 * PI - .62, u), lerp(12.0 + .5 * sin(PI * u), 14.97, t)];
  panel(pad, simple ? 32 : 56, simple ? 10 : 20, trim, (u, t) => .0024 + .0052 * abs(sin(2 * PI * t)) ** .8 * smoothstep(sin(PI * u), 0, .14));
  seams(pad, 60, .0030, [.03, .5]);
  pullTab(ctx, trim, main);
  yield;
  laceUp(ctx, { ...colors, shade }, {
    eyes: [[.33, 5.10], [.37, 6.05], [.43, 7.05], [.50, 8.10], [.58, 9.35], [.61, 10.85], [.62, 12.30], [.63, 13.75]],
    stay: main, tongue: trim, laces: colors.lace ?? shade, metal: brass, hooks: 3,
  });
}

const sole = { depth: .026, breast: .34 };

export const boots = {
  work_boot: pattern({
    firm: true, foam: .0014, leather: { depth: .0028, width: 1.05, ridge: .0014 },
    weave: 'leather', color: '#b47a3a', trim: '#4a2e1f', sole: '#2b2521', rubber: '#1b1a1a', welt: '#c98d4c', thread: .8, contrast: .95,
    toe: .86, toeExtension: .007, length: .018, ease: .016, waist: .002, spring: .011, ...sole, lug: .0015,
    heel: .014, narrow: .97,
    cut: [.018, .028, .018], padding: .017, roll: .008, shaft: .21, dip: .006,
  }, safety),
};
