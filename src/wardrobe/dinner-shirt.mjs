import { Color, MathUtils } from 'three';
import { shade } from './coat-details.mjs';
import { turndown } from './coat-lapel-oxford.mjs';
import { shank } from './dinner-silk.mjs';

const { abs, sin, cos, PI, max, min } = Math;
const { lerp, smoothstep } = MathUtils;
const white = new Color('#faf9f4'), edge = shade(white, .81);

// The two returns of the TV fold share the pitch of the wool welt. A
// little more of the back one shows at the armhole. Roll the tops and
// turn both outer edges back into the pocket, clear of the satin.
export function breastPocket({ grid, main, figure }, face) {
  const start = figure.meta.family === 'female' ? .080 : .073;
  const at = (u, y, h) => face(start + .077 * u + .07 * y,
    .260 + .0118 * u - .0019 * sin(PI * u) + y, h);
  const lip = (u, v) => .001 + smoothstep(u, .18, .42) * smoothstep(1 - u, 0, .11)
    * (.0006 + .0009 * sin(PI * v) + .0022 * v);
  grid(20, 2, (u, v) => at(u, -.0015 + .003 * v, .0008), shade(main, .41));
  grid(20, 7, (u, v) => at(u, .017 * (v - 1), lip(u, v)),
    (_, v) => shade(main, !v ? .55 : v === 1 ? .94 : 1.06));
  grid(20, 2, (u, v) => at(u, 0, lerp(lip(u, 1), .0005, v)), (_, v) => shade(main, .91 - .51 * v));
  return cotton => {
    for (const front of [false, true]) {
      const leaf = (u, v, tuck = 0) => {
        const w = min(1, v / .6), roll = PI * max(0, (v - .6) / .4);
        const y = (front ? .0098 - .0025 * u : .0099 + .0013 * u)
          + .00036 * sin(PI * (2 * u + .4)) - .001 * u ** 12;
        const h = (front ? .0025 : .0012) + .0004 * sin(PI * u)
          - .00055 * (1 - cos(roll)) - .00036 * u ** 9;
        const x = .28 + (front ? .604 : .645) * u + .014 * w;
        return at(x - .012 * tuck, lerp(-.002, y, w) + .00055 * sin(roll),
          h * (.43 + .57 * smoothstep(w, 0, .26)) - .0008 * tuck);
      };
      const linen = front ? white : shade(white, .88);
      cotton.grid(18, 10, (u, v) => leaf(u, v),
        (u, v) => shade(linen, .86 + .15 * smoothstep(v, .1, .6) - .11 * u ** 8));
      cotton.grid(2, 6, (u, v) => leaf(1, .6 * v, u), shade(linen, .68));
    }
  };
}

// Lay the tucks parallel to the placket, irrespective of how much of
// each one shows in the opening. The last few millimetres are caught
// under the satin. Turn the top into the base of the measured neckband.
function bib(ctx, cut) {
  const { grid, level, simple } = ctx;
  const { face, hand, sx, roll, cross, lip, stand } = cut;
  const fine = !level && !simple, rows = fine ? 38 : 23;
  const rim = Array.from({ length: 49 }, (_, i) => stand(1.23 * (i / 24 - 1), 0));
  const top = x => {
    const i = rim.findIndex(p => p.x > x);
    if (i < 0) return rim.at(-1);
    if (!i) return rim[0];
    return rim[i - 1].clone().lerp(rim[i], (x - rim[i - 1].x) / (rim[i].x - rim[i - 1].x));
  };
  const end = lip - .008, first = end - .083, spacing = (first - cross) / 3;
  const placket = x => .0015 + .00055 * cos(PI * x / .029);
  const surface = (x, y, h) => {
    const allowance = abs(x) - sx * roll(y);
    const turn = smoothstep(y, end - .016, end);
    const ripple = .00041 * sin(PI * (first - y) / spacing) * cos(24 * x);
    // Press the placket flat where the lapels cross. Only the single
    // thickness of the bib reaches the tip of the opening.
    const fold = smoothstep(y, cross + .009, cross + .044);
    const lift = .0025 + fold * (.0009 + h + ripple);
    const free = smoothstep(y, cross - .004, cross + .009) * (1 - smoothstep(allowance, 0, .006));
    const depth = lerp(-.001, lift, free);
    const p = face(x / sx, y, depth);
    if (turn) p.lerp(top(x), .98 * turn);
    return p;
  };

  // Use one transverse section for the whole bib, including the two
  // lines of stitching and the little shadow under each folded edge.
  const half = [[.002, placket(.002), 1], [.005, placket(.005), 1],
    [.009, placket(.009), 1], [.010, .0011, .84], [.011, .0015, 1],
    [.0135, .0013, 1], [.014, 0, .74]];
  const fold = fine ? [[.15, .0007, 1.04], [.32, .00084, 1], [.42, -.0003, .72], [1, 0, .97]]
    : [[.24, .00084, 1.06], [.46, -.00024, .78], [1, 0, .97]];
  for (let k = 0; k < 8; k++) for (const [t, h, light] of fold) {
    half.push([.014 + .008 * (k + t), h, light]);
  }
  const section = [...half.toReversed().map(([x, h, l]) => [-x, h, l]), [0, placket(0), 1], ...half];
  const cols = section.length - 1;
  grid(cols, rows, (u, v) => {
    const [x, h] = section[Math.round(cols * u)];
    return surface(hand * x, lerp(cross - .004, end, v), h);
  }, u => shade(white, section[Math.round(cols * u)][2]));
  for (let i = 0; i < 3; i++) {
    const y = first - spacing * i;
    shank(ctx, (x, dy, h) => surface(x, y + dy, placket(x) + .00056 + h), .0052, true);
  }
}

export function* collar(ctx, cut, bind) {
  yield* turndown(ctx, cut, white, edge, true, bind);
}

export function shirt(ctx, cut, cuffs) {
  bib(ctx, cut);

  // A double cuff showing a half inch of white beyond the coat sleeve.
  const hem = [[.006, -.003], [-.008, -.002], [-.009, -.0024], [-.010, -.002],
    [-.012, -.002], [-.0126, -.0026], [-.0126, -.0036], [-.011, -.0044]];
  for (const wrist of cuffs) ctx.grid(ctx.simple || ctx.level ? 28 : 48, 7, (u, v) => {
    const [d, h] = hem[Math.round(v * 7)];
    return wrist(2 * PI * u, d, h);
  }, (_, v) => v === 2 / 7 || v > .75 ? edge : white);
}
