import { MathUtils } from 'three';
import { backSeam, laceUp, overlay, pullTab } from './uppers.mjs';

const { PI, sin, cos } = Math;
const { lerp, clamp, smoothstep } = MathUtils;
const mirrored = [-1, 1];
const toeCapFirm = (span, edge, strength) => (theta, row) => {
  const x = theta / span;
  return Math.abs(x) > 1.15 ? 0 : strength * (1 - smoothstep(row - edge(clamp(x, -1, 1)), -.2, .5));
};

export function* derby(ctx, colors) {
  const { main, panel: hide, trim, shade, thread } = colors;
  const { simple, eyelet, panel, stitches, cord, last } = ctx;
  const capEdge = x => 4.86 - 4.68 * x ** 2;
  const cap = overlay(ctx, 0, 1.14, capEdge, hide, thread, .00142);
  // A structured toe cap holds its dome; creases break cleanly behind the seam.
  (last.firm ??= []).push(toeCapFirm(1.14, capEdge, .94));
  // Broguing between two rows of saddle stitch and a smaller medallion
  // on the toe. Alternate large holes with paired pinpricks.
  stitches(t => cap(.07 + .86 * t, .825), 43, thread, .0018);
  for (let i = 0; i < 23; i++) {
    const u = .107 + i * .0357;
    eyelet(cap(u, .89), .00182, .00169, main, shade, .00027);
    if (!simple && i < 22) {
      for (const v of [.861, .916]) eyelet(cap(u + .01785, v), .00093, .00164, main, shade, .00021);
    }
  }
  for (const s of mirrored) {
    yield;
    for (let j = s > 0 ? 1 : 0; j < 6; j++) {
      const t = (j + .5) / 6;
      eyelet([s * .47 * t, 3.91 - .41 * sin(1.34 * PI * t) - .8 * t], .00164, .00166, main, shade, .0003);
    }
    // Open quarters sweep back from under the bottom eyelet.
    const facing = (u, t) => [
      s * lerp(.13 + 1.32 * (1 - t) ** 3, 2.67, u),
      .04 + t * (9.74 - 1.02 * sin(PI * u)),
    ];
    panel(facing, simple ? 28 : 44, simple ? 18 : 54, hide, .00112, s < 0);
    for (const u of [.035, .066]) stitches(t => facing(u, t), 37, thread, .00162);
    stitches(u => facing(u, .953), 35, thread, .00167);
    cord(u => facing(u, .994), 30, hide, .00135, .00102, .00069);
  }
  overlay(ctx, PI, 1.03, x => 6.96 - 6.62 * x ** 2, hide, thread);
  yield;
  backSeam(ctx, main, thread, .12);
  laceUp(ctx, colors, {
    eyes: [[.21, 6.03], [.236, 6.85], [.267, 7.59], [.295, 8.38], [.326, 9.16]],
    stay: hide, tongue: main, laces: trim, metal: main, bars: true,
  });
}

export function* loafer(ctx, colors) {
  const { main, trim, panel: hide, thread, shade } = colors;
  const { panel, cord, stitches } = ctx;
  // Turn the raised apron all the way around the ball of the foot.
  const apron = (u, t) => {
    const x = 2 * u - 1;
    return [x * (.655 + .265 * t), lerp(3.21 + .98 * x ** 4, 9.84 - 1.46 * x ** 2, t)];
  };
  panel(apron, 20, ctx.simple ? 12 : 30, hide, .0016);
  // The seam round it is as thick as a cord and creases less than the leather.
  (ctx.last.firm ??= []).push(
    toeCapFirm(1.05, x => 3.1 - 2.6 * x ** 2, .80),
    (theta, row) => .6 * Math.exp(-(((Math.abs(theta) - .7) / .16) ** 2)) * smoothstep(row, 2.9, 3.6),
    (theta, row) => .72 * (1 - smoothstep(Math.abs(theta), 1.05, 1.48)) * smoothstep(row, 5.5, 6.1) * (1 - smoothstep(row, 7.1, 7.8)),
  );
  const moccasin = t => t < .3 ? apron(0, 1 - t / .3)
    : t > .7 ? apron(1, (t - .7) / .3) : apron((t - .3) / .4, 0);
  cord(moccasin, 70, main, .00175, .00203);
  stitches(moccasin, 54, thread, .00391, .00063);
  // Split the saddle along a curved slit. A darker backing shows through
  // the opening and a pair of rows of stitching fasten the ends.
  const saddle = (u, t) => {
    const x = 2 * u - 1;
    return [x * 1.44, 6.58 - 3.03 * x ** 4 + (t - .5) * (1.36 + 2.94 * x ** 4)];
  };
  panel((u, t) => saddle(.38 + .24 * u, .27 + .46 * t), 12, 4, shade, .00375);
  for (const s of mirrored) {
    yield;
    panel((u, t) => {
      const lip = Math.max(0, 1 - ((u - .5) / .116) ** 2);
      return saddle(u, .5 + s * lerp(.15 * lip, .5, t));
    }, 40, 4, trim, .00436, s < 0);
  }
  for (const t of [.11, .89]) stitches(u => saddle(u, t), 47, thread, .00482);
  for (const u of [.022, .978]) stitches(t => saddle(u, t), 8, thread, .0048);
  cord(t => [lerp(.75, PI * 2 - .75, t), 9.65], 54, trim, .00117, .00138);
  yield;
  backSeam(ctx, main, thread);
}

export function* chelsea(ctx, colors) {
  const { main, trim, shade, panel: hide, thread, welt } = colors;
  const { simple, panel, stitches, cord, last } = ctx;
  // Structured toe puff stays rounded while the wholecut vamp breaks behind it.
  (last.firm ??= []).push(toeCapFirm(1.08, x => 3.35 - 2.85 * x ** 2, .82));
  for (const s of mirrored) {
    yield;
    // Stretch gores run almost to the opening. The rounded lower edge
    // spreads the tension of the vertical ribs across the quarter.
    const gore = (u, t) => {
      const x = 2 * u - 1;
      return [s * (1.61 - .07 * t + x * (.44 + .21 * t)), lerp(6.7 + 1.96 * x ** 4, 14.94, t)];
    };
    panel(gore, 22, 20, trim, .00131, s < 0);
    const ribs = simple ? 9 : 23;
    for (let i = 1; i < ribs; i++) {
      cord(t => gore(i / ribs, t), 17, shade, .00148, .00058, .00043);
    }
    for (const u of [.01, .99]) {
      cord(t => gore(u, t), 16, hide, .00159, .00142);
      stitches(t => gore(u, t), 29, thread, .00314);
      stitches(t => gore(u < .5 ? -.052 : 1.052, t), 29, thread, .00051, .00034);
    }
    cord(t => gore(t, .013), 20, hide, .00159, .00142);
    stitches(t => gore(t, .013), 15, thread, .00314);
  }
  overlay(ctx, PI, 1.02, x => 5.84 - 5.54 * x ** 2, hide, thread);
  yield;
  backSeam(ctx, main, thread, .19);
  pullTab(ctx, trim, welt);
  stitches(t => [2 * PI * t, 14.72], 73, thread, .00063);
}

export function blockHeel(ctx, colors) {
  const { main, trim, brass, thread } = colors;
  const { cord, stitches, panel, last } = ctx;
  const capEdge = x => 4.12 - 3.93 * x ** 2;
  const cap = overlay(ctx, 0, 1.03, capEdge, trim);
  (last.firm ??= []).push(toeCapFirm(1.03, capEdge, .85));
  cord(t => cap(t, .98), 36, main, .00187, .00091);
  stitches(t => cap(.035 + .93 * t, .91), 47, thread, .00212, .00031);
  overlay(ctx, PI, 1.1, x => 7.79 - 7.66 * x ** 2, trim, thread);
  cord(t => [PI * 2 * t, 9.86], 72, trim, .00088, .0014);
  // A narrow strap angles towards a brass buckle on the outside of
  // each foot. Curve the buckle with the instep and round its corners.
  const strap = (u, t) => {
    const x = 2 * u - 1;
    return [last.sign * 1.64 * x, 7.9 - 2.46 * x ** 4 + .6 * x + (t - .5) * .79];
  };
  panel(strap, 42, 4, trim, .00218, last.sign < 0);
  for (const v of [.12, .88]) stitches(t => strap(t, v), 41, thread, .00253, .00029);
  const rounded = t => Math.sign(t) * Math.abs(t) ** .35;
  cord(t => strap(.763 + .056 * rounded(cos(2 * PI * t)), .5 + .81 * rounded(sin(2 * PI * t))),
    36, brass, .00384, .00114);
  cord(t => strap(.763 - .055 * t, .5), 4, brass, .00413, .00091);
}
