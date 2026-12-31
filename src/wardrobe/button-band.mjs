// The button line stays on centre front. The free folded edge faces
// the wearer's left on a fitted shirt and right on a straight one.
// The stitched edge is caught in the front panel on the other side.
import { MathUtils } from 'three';
import { stayed } from '../shared/stays.mjs';
import { buttonhole, sewButton } from './coat-lapel-buttons.mjs';
import { overlapSide, shade } from './coat-details.mjs';

const { lerp } = MathUtils;
const { sin, PI } = Math;

export const buttonBand = (ctx, options) => stayed(ctx.grid, .05, () => sewBand(ctx, options), Boolean(ctx.open));
function sewBand(ctx, options) {
  const { top, bottom, count, dye, width = .030, knit = false, half = false, kind = 'pearl', slits = true, buttons = true } = options;
  const { front, grid, level, simple } = ctx;
  const side = -overlapSide(ctx);
  const fine = !level && !simple, rise = knit ? .0045 : .0034;
  const rows = Math.ceil((top - bottom) / (fine ? .009 : .015));
  const cross = [
    [-.50, .14, .82], [-.46, .64, .93], [-.41, .81, 1], [-.35, .69, .83], [-.30, .85, 1],
    [0, 1, 1], [.38, .94, 1], [.46, .96, 1], [.5, .76, .9], [.5, .35, .64], [.46, .15, .55],
  ];
  const section = u => cross[Math.round(u * (cross.length - 1))];
  const y = t => lerp(bottom, top, t);
  grid(cross.length - 1, rows, (u, t) => {
    const [x, h] = section(u);
    return front(side * x * width, y(t), rise * h);
  }, u => shade(dye, section(u)[2]));

  // The return is visible in the shadow of the overlap.
  grid(2, rows, (u, t) => front(side * (.43 + .135 * u) * width, y(t), .00045 + .0007 * sin(PI * u)),
    u => shade(dye, .51 + .49 * u));
  if (fine && !knit) {
    const steps = Math.round((top - bottom) / .0036);
    const thread = shade(dye, 1.18);
    for (let i = 0; i < steps; i++) {
      grid(1, 1, (u, t) => front(side * (-.35 * width + .00047 * (u - .5)),
        y((i + .16 + .67 * t) / steps), .00028 + rise * .69), thread);
    }
  }
  if (half) {
    const seam = shade(dye, .68);
    for (const sign of [-1, 1]) grid(4, 1, (u, v) =>
      front(sign * (u - .5) * width * .8, bottom + .003 + .018 * u + .0013 * v, rise + .0005), seam);
    grid(4, 1, (u, v) => front((u - .5) * width, bottom + .022 + .0015 * v, rise + .0005), seam);
  }
  const radius = knit ? .0095 : .0056;
  for (let i = 0; i < count; i++) {
    const h = lerp(top - .015, bottom + (half ? .037 : .030), i / (count - 1));
    const at = (x, y, z) => front(x, h + y, rise + z);
    if (kind === 'snap') {
      ctx.button(at(0, 0, .0017), radius, shade(dye, 2.8), .76);
      continue;
    }
    if (options.magnetic) {
      if (ctx.options.buttons) sewButton(ctx, at, radius, kind, i * .742 + side * .17);
      continue;
    }
    const slit = knit
      ? (u, v, lift) => at(side * (u - .004), v, lift)
      : (u, v, lift) => at(v, u, lift);
    if (slits) buttonhole(ctx, slit, dye, 2 * radius + .002, knit ? .0029 : .0019);
    if (buttons) sewButton(ctx, (x, y, z) => at(x, y, z + .001), radius, kind, i * .742 + side * .17);
  }
}
