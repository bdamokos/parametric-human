import { MathUtils } from 'three';
import { backSeam, laceUp, overlay, pullTab } from './uppers.mjs';

const { PI, sin, cos } = Math;
const { lerp, clamp, smoothstep } = MathUtils;
const mirrored = [-1, 1];
const toeFirm = (span, edge, strength) => (theta, row) => {
  const x = theta / span;
  return Math.abs(x) > 1.15 ? 0 : strength * (1 - smoothstep(row - edge(clamp(x, -1, 1)), -.15, .55));
};

export function* court(ctx, colors) {
  const { main, trim, shade, panel: leather, thread, sole, steel } = colors;
  const { panel, stitches, eyelet, cord, simple, last } = ctx;
  const capEdge = x => 3.26 - 3 * x ** 2;
  const cap = overlay(ctx, 0, 1.16, capEdge, leather, thread);
  (last.firm ??= []).push(toeFirm(1.16, capEdge, .65));
  stitches(u => cap(.10 + .8 * u, .844), 34, thread, .00199);
  overlay(ctx, PI, 1.14, x => 6.65 - 6.45 * x ** 2, leather, thread);
  for (const s of mirrored) {
    yield;
    // Swept quarters, double topstitching and two banks of side vents.
    const quarter = (u, t) => [
      s * lerp(.46 + .74 * (1 - t) ** 2, 2.45 + .22 * t, u),
      .06 + t * (9.74 - 1.67 * sin(PI * u)),
    ];
    panel(quarter, simple ? 24 : 36, simple ? 16 : 38, main, .0011, s < 0);
    for (const u of [.035, .068]) stitches(t => quarter(u, t), 33, thread, .0015);
    stitches(u => quarter(u, .953), 31, thread, .0015);
    cord(u => quarter(u, .998), 32, leather, .00138, .00136, .00092);
    for (let i = 0; i < 5; i++) for (const j of [0, 1]) {
      eyelet([s * (1.22 + .1 * i - .075 * j), 3.12 + .45 * i + .93 * j], .00183, .00142, leather, shade, .00045);
    }
  }
  // The heel flash finishes just below the rim.
  const flash = (u, t) => [PI + 1.14 * (2 * u - 1), lerp(6.34 + 1.53 * (2 * u - 1) ** 2, 9.91, t)];
  panel(flash, 26, 6, trim, .0022);
  stitches(u => flash(u, .09), 27, thread, .00246);
  for (let j = 0; j < 3; j++) for (let i = j - 4; i <= 4 - j; i++) {
    eyelet([.094 * i, 3.57 + .465 * j + .011 * i ** 2], .00166, .00017, leather, shade, .00039);
  }
  yield;
  laceUp(ctx, colors, {
    eyes: [[.27, 5.29], [.32, 6.07], [.36, 6.78], [.41, 7.52], [.46, 8.29], [.51, 9.07]],
    stay: leather, tongue: main, laces: sole, metal: steel, badge: trim,
  });
}

export function* running(ctx, colors) {
  const { trim, panel: suede, shade, thread, sole, steel, lining } = colors;
  const { panel, stitches, cord, last } = ctx;
  // A light bonded toe film and an upturned heel stabiliser.
  const filmEdge = x => 2.66 - 2.49 * x ** 2 + .34 * sin(PI * x) * last.sign;
  overlay(ctx, 0, 1.35, filmEdge, suede);
  (last.firm ??= []).push(toeFirm(1.35, filmEdge, .55));
  overlay(ctx, PI, 1.47, x => 5.84 - 5.56 * x ** 2, lining, thread, .002);
  const clip = (u, t) => [PI + 1.52 * (2 * u - 1),
    .08 + t * (3.25 + .85 * cos(PI * 4 * u) - 3.76 * (2 * u - 1) ** 2)];
  panel(clip, 42, 6, trim, .0031);
  // Three light ribs fan out from the waist to support the eyestay.
  for (const s of mirrored) {
    yield;
    for (let i = 0; i < 3; i++) {
      const rib = (u, t) => [
        s * (lerp(1.13 + .42 * i, .43 + .085 * i, t) + (u - .5) * (.135 + .1 * t) + .17 * sin(PI * t)),
        .07 + t * (5.66 + 1.44 * i - .42 * u),
      ];
      panel(rib, 4, 16, i === 1 ? trim : suede, .0019, s < 0);
      if (i !== 1) cord(t => rib(.63, t), 18, steel, .00212, .00082);
    }
    const sling = (u, t) => [s * lerp(.64, 2.88, u), 7.5 - 2.5 * sin(PI * u) + 1.37 * u + .69 * t];
    panel(sling, 32, 3, lining, .00135, s < 0);
    stitches(u => sling(u, .52), 33, thread, .00174);
  }
  cord(t => [PI, 3.85 + 6.06 * t], 18, trim, t => .003 + .011 * sin(PI * t) ** 3, .006, .0013);
  yield;
  laceUp(ctx, colors, {
    eyes: [[.29, 4.65], [.345, 5.58], [.395, 6.46], [.47, 7.31], [.55, 8.25], [.56, 9.15]],
    stay: lining, tongue: suede, laces: sole, metal: trim, badge: trim,
  });
}

export function* highTop(ctx, colors) {
  const { panel, stitches, eyelet, cord, last } = ctx;
  const { main, trim, thread, sole, steel, shade, panel: canvas } = colors;
  const edge = x => 4.06 - 3.76 * x ** 2, cap = overlay(ctx, 0, 1.14, edge, sole);
  // The rubber cap keeps its shape.
  (last.firm ??= []).push(toeFirm(1.14, edge, 1));
  cord(t => cap(t, .93), 36, trim, .00192, .00085);
  for (const s of mirrored) {
    yield;
    const quarter = (u, t) => [
      s * lerp(1.07 - .55 * sin(PI * t * .63), PI, u),
      .08 + t * (14.69 - 1.27 * sin(u * PI)),
    ];
    panel(quarter, 32, 24, canvas, .00128, s < 0);
    for (const u of [.028, .055]) stitches(t => quarter(u, t), 47, thread, .0017);
    for (const v of [.942, .97]) stitches(t => quarter(t, v), 27, thread, .0017);
    if (s !== last.sign) {
      // The inner quarter has two large ventilation grommets.
      for (const x of [1.32, 1.63]) eyelet([s * x, 2.18], .0048, .00152, steel, shade, .00114);
    }
  }
  cord(t => [lerp(.57, 2 * PI - .57, t), 14.86], 56, trim, .00125, .00155);
  yield;
  backSeam(ctx, main, thread, .21);
  laceUp(ctx, colors, {
    eyes: [[.285, 5.27], [.36, 6.35], [.42, 7.39], [.48, 8.5], [.53, 9.69],
      [.56, 11.14], [.565, 12.59], [.57, 14.04]],
    stay: main, tongue: main, laces: sole, metal: steel,
  });
}

export function* hiking(ctx, colors) {
  const { panel, stitches, cord, last } = ctx;
  const { main, trim, lining, rubber, shade, panel: suede, thread, brass } = colors;
  // A continuous rubber rand, rising over the toe and around the heel.
  const randTop = theta => 1.1 + 2.52 * cos(theta) ** 4 - .54 * cos(theta);
  const rand = (u, t) => {
    const theta = 2 * PI * u;
    return [theta, .027 + t * randTop(theta)];
  };
  (last.firm ??= []).push((theta, row) => .85 * (1 - smoothstep(row - randTop(theta), -.1, .55)));
  panel(rand, 72, 8, rubber, .00285);
  cord(t => rand(t, .98), 72, shade, .00287, .00107);
  for (const s of mirrored) {
    yield;
    const quarter = (u, t) => [s * lerp(.58 + .78 * (1 - t) ** 2, 2.89, u),
      .56 + t * (11.8 - 3 * sin(PI * u) + 2.13 * u)];
    panel(quarter, 29, 24, suede, .00138, s < 0);
    for (const v of [.91, .95]) stitches(t => quarter(t, v), 36, thread, .00178);
    const insert = (u, t) => [s * (.83 + 1.7 * u), 9.93 - 1.75 * sin(PI * u) + 2.96 * t];
    panel(insert, 24, 7, lining, .00194, s < 0);
    for (const v of [.23, .51, .79]) cord(t => insert(t, v), 20, suede, .00214, .00137);
  }
  const pad = (u, t) => [lerp(.58, 2 * PI - .58, u), lerp(12.05 + .77 * sin(PI * u), 14.99, t)];
  panel(pad, 48, 8, lining, (u, t) => .0025 + .0034 * sin(t * PI));
  stitches(t => pad(t, .03), 55, thread, .0032);
  overlay(ctx, PI, 1.11, x => 8.92 - 7.92 * x ** 2, main, thread, .0023);
  yield;
  backSeam(ctx, lining, thread, .25);
  pullTab(ctx, lining, trim);
  laceUp(ctx, colors, {
    eyes: [[.32, 4.61], [.36, 5.73], [.43, 6.84], [.51, 7.95], [.59, 9.21],
      [.62, 10.77], [.62, 12.27], [.63, 13.81]],
    stay: main, tongue: lining, laces: trim, metal: brass, hooks: 3,
  });
}
