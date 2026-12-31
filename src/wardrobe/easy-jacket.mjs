// A jacket that one gets into sitting down: two zips run from the hem to the top
// of the collar, so the whole front comes away and there is nothing to pull over
// the head or down behind the back. The hem ends above the lap.
import { Color, MathUtils } from 'three';
import { standingCollar } from './band-collar.mjs';
import { shade } from './coat-details.mjs';
import { stayed } from '../shared/stays.mjs';
import { coat } from './coats.mjs';
import { tails } from './coat-tails.mjs';

const { round, PI, sin } = Math;
const { lerp, smoothstep } = MathUtils;
const nickel = new Color('#c3c7c8'), sides = [-1, 1];
const fine = ({ level, simple }) => !level && !simple;
const line = .072;

// Tape and teeth along a path of stitches that lie on the cloth.
const teeth = [-.0095, -.004, -.0033, -.0028, -.0003, .0003, .0028, .0033, .004, .0095];
const zipper = (ctx, ...given) => stayed(ctx.grid, .06, () => sewZip(ctx, ...given));
function sewZip({ grid, simple, level, trim }, length, at) {
  const rows = Math.ceil(length / (simple || level ? .008 : .0024)), phase = v => round(v * rows) % 2 ? 1 : -1;
  const tooth = u => u > .2 && u < .8;
  grid(9, rows, (u, v) => {
    const mid = Math.abs(u - .5) < .1;
    return at(teeth[round(9 * u)] + (mid ? .0009 * phase(v) : 0), v, tooth(u) ? .0058 + (mid ? .0006 * phase(v) : 0) : .0034);
  }, (u, v) => tooth(u) ? shade(nickel, .84 + .2 * phase(v) * (u < .5 ? 1 : -1)) : trim, { metalness: u => tooth(u) ? .75 : 0 });
}

// Webbing long enough to hook a finger or a thumb through.
function pull({ grid, band }, at, color) {
  grid(6, 5, (u, v) => at((u - .5) * (.0105 + .0035 * v), .015 * v, .0068 + .0036 * sin(PI * u) ** .42), nickel, { metalness: .8 });
  const loop = Array.from({ length: 17 }, (_, i) => {
    const t = i / 16, a = PI * (2 * t - 1);
    return at(.0088 * sin(a) * smoothstep(Math.abs(a), 0, 2.2) + .0014 * Math.sign(a), .010 + .040 * (1 + Math.cos(a)) / 2, .0125);
  });
  band(loop, .0021, color);
}

const loopColor = ({ options }) => new Color(options.trim ?? '#e0a13f');

function* decorate(ctx) {
  const { front, grid, belt, neck, shoulder, main } = ctx, sx = shoulder.x / .18, sy = (neck.y - belt) / .47;
  const collar = standingCollar(ctx, { height: .044, throat: .025, dye: main, room: .0095, whole: true });
  yield;
  // From the side of the lap up the chest, then in to the collar.
  const turnIn = .62, top = collar.point(turnIn, 0, 0), high = collar.point(turnIn, 1, 0);
  const rise = lerp(belt, top.y, .52), chest = top.y - belt, count = fine(ctx) ? 44 : 22;
  for (const s of sides) {
    const middle = Array.from({ length: count + 1 }, (_, i) => {
      const y = belt + .001 + chest * i / count, x = lerp(line * sx, top.x, smoothstep(y, rise, top.y + .02) / smoothstep(top.y, rise, top.y + .02));
      return { x, y };
    });
    const along = (across, v, lift) => {
      const t = v * count, i = Math.min(count - 1, Math.floor(t)), a = middle[i], b = middle[i + 1], f = t - i;
      const p = middle[Math.max(0, i - 1)], q = middle[Math.min(count, i + 2)], dx = q.x - p.x, dy = q.y - p.y, n = Math.hypot(dx, dy);
      const x = lerp(a.x, b.x, f), y = lerp(a.y, b.y, f);
      const on = front(s * (x + across * s * dy / n), y - across * s * dx / n, lift);
      // Close to the neck it goes on in the wall of the collar.
      const near = smoothstep(v, .90, 1);
      return near ? on.lerp(collar.point(s * turnIn + across / .068, 0, lift), near) : on;
    };
    zipper(ctx, chest, along);
    const wall = (across, v, lift) => collar.point(s * turnIn + across / .068, v, lift);
    zipper(ctx, high.y - top.y, wall);
    pull(ctx, (across, down, lift) => wall(across, .97 - down / (high.y - top.y), lift), loopColor(ctx));
    yield;
    // A slanted pocket on the front panel, up where a seated hand finds it.
    const lip = (u, v, lift) => front(s * sx * (.022 + .030 * v + .011 * (u - .5)), belt + sy * (.150 - .098 * v + .005 * (u - .5)), lift);
    grid(4, fine(ctx) ? 14 : 8, (u, v) => lip(u, v, .0012 + .0030 * sin(PI * u)), u => shade(main, u ? 1.06 : .55));
    for (const v of [0, 1]) grid(3, 2, (u, w) => lip(1.3 * u - .15, v + .05 * (w - .5), .0046), shade(main, .8));
  }
}

// Both zips open from below as well.
function hem(ctx) {
  const { front, belt, length, shoulder } = ctx, x = line * shoulder.x / .18, reach = length - .004;
  for (const s of sides) zipper(ctx, reach, (across, v, lift) => {
    const p = front(s * x + across, belt + .001 - (reach + .001) * v, lift);
    return { ...p, atX: p.x };
  });
}

export const easyJacket = coat({
  color: '#4d6a73', trim: '#2b3d44', weave: 'fleece', adult: true, raglan: true, setIn: false, ease: .017, neck: -.004, collared: true,
  extend: tails('easy', { pattern: { drop: .085, ease: .008, softness: .62, bias: .4, facing: .03 }, trim: hem }),
  cut: (x, y) => .0025 * smoothstep(y, .02, .12),
  decorate: (_, ctx) => decorate(ctx),
});
