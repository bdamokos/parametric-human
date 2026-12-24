// Will a thing and the person behind it fit round a corner? Tries lines and
// turning radii and keeps the one with the most room. No Three.js. Metres.
import { readAid } from '../shared/aids.mjs';
import { rollingRoute } from './rolling.mjs';

const clampTo = (x, a, b) => Math.min(b, Math.max(a, x));

// Two passages that meet at a right angle: `before` and `after` are their
// widths. `clear` is the least gap to a wall, negative when it does not fit.
export function assessCorner({ thing: given, before = 1.2, after = before, pusher: { reach = .43, radius: girth = .27 } = {} }) {
  const thing = readAid(given, 'handles'), [width, , length] = thing.size, back = thing.handles.z - .06, front = back + length;
  if (!(before > 0 && after > 0)) throw RangeError('Expected positive widths');
  // Outline of the thing and of the pusher in the frame of the thing.
  const corners = [[-width / 2, back], [width / 2, back], [width / 2, front], [-width / 2, front]], body = thing.handles.z - reach;
  const leg = Math.max(3, length + 2), origin = thing.wheels.fixed.z;
  const gap = (route, inner) => {
    let least = Infinity;
    for (let s = 0; s <= route.length; s += .04) {
      const p = route.at(s), c = Math.cos(p.yaw), n = Math.sin(p.yaw);
      const place = (x, z) => [p.x + x * c - (z - origin) * n, p.z + x * n + (z - origin) * c];
      // The outer walls, and those of the leg it comes out of or goes into.
      const wall = ([x, z], r) => Math.min(before / 2 - x - r, leg + after / 2 - z - r);
      for (const [x, z] of corners) least = Math.min(least, wall(place(x, z), 0));
      const walker = place(0, body), dx = inner[0] - walker[0], dz = inner[1] - walker[1];
      least = Math.min(least, wall(walker, girth), Math.hypot(Math.max(0, walker[0] - inner[0]), Math.max(0, walker[1] - inner[1])) - girth);
      // Distance of the inner corner from the box of the thing.
      const u = inner[0] - p.x, w = inner[1] - p.z, x = u * c + w * n, z = -u * n + w * c + origin;
      const ox = Math.abs(x) - width / 2, oz = Math.max(back - z, z - front);
      least = Math.min(least, Math.max(ox, oz) < 0 ? Math.max(ox, oz) : Math.hypot(Math.max(0, ox), Math.max(0, oz)));
      // Straight stretches of the inner walls.
      for (const [a, b] of corners.map(q => place(...q))) if (b < inner[1]) least = Math.min(least, a - inner[0]); else if (a < inner[0]) least = Math.min(least, b - inner[1]);
      if (dx > 0 && dz > 0) least = Math.min(least, -Math.min(dx, dz));
    }
    return least;
  };
  const inner = [-before / 2, leg - after / 2], shift = w => clampTo((w - width) / 2, 0, .5);
  let best = { clear: -Infinity };
  for (const radius of [.12, .25, .4, .55, .7, .9, 1.2]) for (const a of [-.5, 0, .5, 1]) for (const b of [-1, -.6, -.3, 0, .5]) {
    // The axle keeps off the inner corner on the way in. The long front needs
    // room on the way out.
    const x = a * shift(before), z = leg + b * shift(after);
    const route = rollingRoute([[x, 0], [x, z], [x - leg, z]], { turnRadius: radius }), clear = gap(route, inner);
    if (clear > best.clear + 1e-4) best = { clear, turnRadius: radius, offset: [x, z - leg] };
  }
  return { ...best, before, after, fits: best.clear > 0 };
}
