import { Color, MathUtils, Vector3 } from 'three';
import { around } from './last.mjs';

const { PI, sin, cos, acos } = Math;
const { lerp, smoothstep } = MathUtils;
const tau = PI * 2;
const shade = (dye, value) => dye.clone().multiplyScalar(value);
// What touches the ground has walked: scuffed and dusty, it is paler than the
// sides. Fresh black rubber would flash like a hole with every step.
const dust = new Color('#9a9087');
export const trodden = dye => dye.clone().lerp(dust, .22);

// Close the underside across the width of the sole at each longitudinal
// station. A fan from the centre would flatten the shank and toe spring.
function underside({ face }, loop) {
  const n = loop.length;
  for (let i = 0; i < n / 2; i++) {
    if (i) face(loop[i], loop[n - i], loop[i + 1]);
    if (i + 1 < n / 2) face(loop[(n - i) % n], loop[n - i - 1], loop[i + 1]);
  }
}

// A laminated heel with a separate rubber top piece. Its breast stops
// before the arch. The heel seat follows the width of this foot's counter.
function stackedHeel(ctx, pattern, { rubber, sole, welt }) {
  const { last, vertex, strip, face } = ctx;
  const ground = last.floor - pattern.depth, high = ground + pattern.heel + .004;
  const start = acos(-pattern.breast);
  const mid = last.outline(start).lerp(last.outline(tau - start), .5).lerp(last.outline(PI), .5);
  const cut = pattern.narrow ?? .93;
  const shape = Array.from({ length: 25 }, (_, i) => {
    const theta = lerp(start, tau - start, i / 24);
    return { theta, p: last.outline(theta) };
  });
  const a = shape.at(-1), b = shape[0];
  for (let i = 1; i < 10; i++) {
    const p = a.p.clone().lerp(b.p, i / 10);
    p.z -= .004 * sin(PI * i / 10);
    shape.push({ theta: i < 5 ? a.theta : b.theta, p });
  }
  const base = ground + .0013, edge = shade(rubber, .58);
  const layers = [[0, cut - .026, trodden(rubber)], [.07, cut, rubber], [.24, cut, rubber], [.26, cut - .009, edge]];
  const count = Math.round((high - base) / .004);
  for (let i = 0; i < count; i++) {
    const height = .71 / count, t = .26 + i * height, width = lerp(cut, 1, i / count);
    const ply = sole.clone().lerp(welt, i % 2 ? .14 : .23);
    layers.push([t + .02, width, ply], [t + .82 * height, width + .004, sole],
      [t + height, width - .006, shade(sole, .55)]);
  }
  let previous;
  for (const [t, scale, color] of layers) {
    const loop = shape.map(({ p, theta }) => {
      const q = mid.clone().lerp(p, scale);
      q.y = lerp(base, high, t);
      return vertex(q, color, [theta, 0]);
    });
    if (previous) strip(previous, loop, true);
    else {
      const centre = vertex(mid.clone().setY(base), trodden(rubber), [PI, 0]);
      loop.forEach((v, i) => face(centre, loop[(i + 1) % loop.length], v));
    }
    previous = loop;
  }
  // Transverse heel bars leave a narrow gutter around the perimeter.
  for (let j = 0; j < 8; j++) {
    const points = [];
    for (const side of [-1, 1]) for (const t of side > 0 ? [.9, .1] : [.1, .9]) {
      const v = lerp(-.97, -pattern.breast - .052, (j + t) / 8), angle = side * acos(v);
      const q = mid.clone().lerp(last.outline(angle), cut - .056).setY(ground);
      points.push({ q, angle });
    }
    pad(ctx, points, trodden(rubber), .0013);
  }
}

function pad({ vertex, strip, face }, points, color, height) {
  const middle = points[0].q.clone().lerp(points[points.length / 2].q, .5);
  const loop = points.map(({ q, angle }) => vertex(q.clone().lerp(middle, .046), color, [angle, 0]));
  const bevel = points.map(({ q, angle }) => vertex(q.clone().setY(q.y + height * .32), color, [angle, 0]));
  const dark = shade(color, .66);
  const lip = points.map(({ q, angle }) => vertex(q.clone().setY(q.y + height + .001), dark, [angle, 0]));
  strip(loop, bevel, true);
  strip(bevel, lip, true);
  for (let j = 1; j < loop.length - 1; j++) face(loop[0], loop[j + 1], loop[j]);
}

// Each rubber lug spans a fraction of the actual width at its own station.
// Two rows of chevrons leave a flex channel through the middle.
function tread(ctx, { depth, lug = .0013, style, heel }, { rubber, sole }) {
  const { last } = ctx;
  const trail = style === 'trail', running = style === 'running';
  const count = heel ? 12 : trail ? 11 : running ? 13 : style === 'court' ? 26 : 18;
  const pitch = (heel ? .81 : 1.76) / count;
  const corners = [[0, .13], [.08, 0], [.92, 0], [1, .13], [1, .87], [.92, 1], [.08, 1], [0, .87]];
  for (let i = 0; i < count; i++) for (const side of [-1, 1]) {
    const v = (heel ? .095 : -.89) + (i + .5) * pitch;
    if (running && i === 5) continue;
    const color = (running && (i === 0 || i > 9)) || (trail && i === 7) ? trodden(sole) : trodden(rubber);
    const points = corners.map(([s, t]) => {
      const slant = (s - .5) * (trail ? .31 : .53) * (v < 0 ? 1 : -1);
      const angle = acos(v + pitch * ((t - .5) * .74 + slant));
      const q = last.outline(side * angle);
      q.lerp(last.outline(-side * angle), lerp(.465, trail ? .009 : .045, s));
      q.y -= .004 + depth;
      return { q, angle: side * angle };
    });
    if (side > 0) points.reverse();
    pad(ctx, points, color, lug);
  }
}

// From the ground up. Each section gives a fraction of the sole height,
// an outward offset in metres and the colour at that crease.
function sections(style, { rubber, sole, welt, shade, main, trim }) {
  switch (style) {
    case 'running': return [
      [0, -.001, rubber], [.06, .002, rubber], [.13, .004, rubber],
      [.16, .005, shade], [.22, .006, sole], [.49, .007, sole],
      [.54, .005, welt], [.59, .004, welt], [.62, .006, sole],
      [.84, .004, sole], [.94, .003, sole], [.98, .001, shade],
    ];
    case 'trail': return [
      [0, -.001, rubber], [.08, .003, rubber], [.26, .004, rubber],
      [.32, .003, rubber], [.35, .003, shade], [.39, .003, sole],
      [.69, .004, sole], [.74, .003, trim], [.79, .002, trim],
      [.82, .003, rubber], [.95, .003, rubber], [.99, .001, shade],
    ];
    case 'canvas': return [
      [0, -.001, rubber], [.07, .002, rubber], [.16, .003, rubber],
      [.18, .003, sole], [.65, .003, sole], [.68, .003, trim],
      [.76, .003, trim], [.78, .003, sole], [.93, .003, sole], [.98, .001, sole],
    ];
    case 'court': return [
      [0, -.001, rubber], [.06, .002, rubber], [.15, .003, rubber],
      [.17, .0028, shade], [.21, .0034, welt], [.26, .0035, sole], [.61, .0035, sole],
      [.66, .0032, sole], [.69, .0028, shade], [.76, .0028, welt], [.8, .0034, sole],
      [.9, .0031, sole], [.96, .0024, sole], [.98, .001, welt],
    ];
    default: return [
      [0, -.001, rubber], [.08, .0025, rubber], [.26, .0035, rubber],
      [.29, .0032, shade], [.32, .0037, sole], [.5, .0039, sole], [.54, .004, welt],
      [.58, .0038, sole], [.64, .004, sole], [.67, .0035, shade], [.72, .0049, welt],
      [.8, .0052, welt], [.87, .0047, welt], [.87, .0014, welt], [.91, .001, shade], [.95, .0006, main],
    ];
  }
}

// On a welt the needle enters from above. On a cupsole it comes through
// the side wall into a recessed channel. Space the stitches by length,
// interpolating on the actual bevel so they stay seated around the toe.
function perimeter({ vertex, strip, stitch, last }, profile, { sole, welt }) {
  const court = last.court;
  const thread = court ? shade(sole, 1.17) : shade(welt, 1.7);
  const rib = shade(sole, .85);
  for (let i = 0; i < profile.length; i++) {
    const a = profile[i], b = profile[(i + 1) % profile.length];
    const length = a.p.distanceTo(b.p);
    function at(t, height, offset) {
      const angle = around(i + t, profile.length);
      const p = a.p.clone().lerp(b.p, t);
      p.y = lerp(lerp(a.bottom, b.bottom, t), p.y, height);
      const n = new Vector3(sin(angle), 0, cos(angle));
      p.addScaledVector(n, offset);
      if (!court) n.set(0, 1, 0);
      return { p, n, point: [angle, 0] };
    }
    const count = Math.max(1, Math.round(length / (court ? .0047 : .0041)));
    const seam = t => court ? at(t, .726, .0031) : at(t, .888, .003);
    for (let j = 0; j < count; j++) {
      stitch(seam((j + .09) / count), seam((j + .91) / count), thread, court ? .00051 : .00044);
    }
    // Fine moulded ribs wrap the impact zones on the toe and heel.
    if (!court || Math.abs(a.v) < .64) continue;
    const ribs = Math.max(1, Math.round(length / .0023));
    for (let j = 0; j < ribs; j++) {
      const line = h => [-1, 0, 1].map(s => {
        const { p, point } = at((j + .5 + .4 * s) / ribs, h, s ? .00336 : .00392);
        return vertex(p, s ? rib : sole, point);
      });
      strip(line(.24), line(.58));
    }
  }
}

export function outsole(ctx, pattern, colors) {
  const { last, vertex, strip, simple } = ctx;
  const { style, depth, lug, heel } = pattern;
  const sides = simple ? 48 : last.dress || last.court ? 96 : 72;
  const profile = Array.from({ length: sides }, (_, i) => {
    const angle = around(i, sides), p = last.outline(angle), v = cos(angle);
    const arch = 1 - smoothstep(Math.abs(v + .22), 0, .49);
    const bottom = p.y - .004 - depth + (lug ?? .0013 * smoothstep(v, -.15, .08)) + arch * (heel ? .003 : .001);
    return { p, bottom, angle, v };
  });
  let previous;
  for (const [t, d, dye] of sections(style, colors)) {
    const color = previous ? dye : trodden(dye), loop = profile.map(({ p, bottom, angle, v }) => {
      const q = p.clone();
      // Flare the foam below the heel and scoop it away over the arch.
      const offset = style === 'running' ? d * (1 - .4 * v) : d;
      const waist = style === 'running' ? .004 * sin(t * PI) * smoothstep(-v, -.53, .59) : 0;
      q.x += offset * sin(angle);
      q.z += offset * v;
      q.y = lerp(bottom, p.y, t) + waist;
      return vertex(q, color, [angle, 0]);
    });
    if (previous) strip(previous, loop, true);
    else underside(ctx, loop);
    previous = loop;
  }
  if (heel) stackedHeel(ctx, pattern, colors);
  tread(ctx, pattern, colors);
  if (!simple && (last.dress || last.court)) perimeter(ctx, profile, colors);
  return previous;
}
