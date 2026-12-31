// MIT code · CC0 1.0 procedural geometry.
import { Color, MathUtils } from 'three';

const { lerp, smoothstep, clamp } = MathUtils;
const { PI, cos, sqrt } = Math;
const shade = (dye, k) => dye.clone().multiplyScalar(k);

// Bridge gaps between sparse rings on the sides of the foot. The two
// halves stay independent, including the offset of the longest toes.
export function solePlan(last, style) {
  const { outline, length, heelX } = last;
  const tip = { flip_flop: .009, sandal: .009, slipper: .015, mule: .017, mary_jane: .016, slingback: .027 }[style];
  const margin = style === 'slipper' ? .009 : style === 'flip_flop' ? .008 : .0065;
  const end = length + tip, start = -.008;
  function side(s, t) {
    const z = t * length;
    let widest = -Infinity;
    for (const p of outline) widest = Math.max(widest, s * p.x - 15 * (p.z - z) ** 2);
    return s * (widest + margin);
  }
  const stations = [.15, .26, .4, .55, .7, .8].map(t => {
    const lo = side(-1, t), hi = side(1, t);
    return { z: t * length, x: (lo + hi) / 2, r: (hi - lo) / 2 };
  });
  const heel = stations[0], toe = stations.at(-1);
  const tipX = (side(-1, 1.13) + side(1, 1.13)) / 2;
  function cut(z) {
    if (z <= heel.z) {
      const t = clamp((heel.z - z) / (heel.z - start), 0, 1);
      return { x: lerp(heel.x, heelX, t * t), r: Math.max(.001, heel.r * sqrt(1 - t * t)) };
    }
    if (z >= toe.z) {
      const t = clamp((z - toe.z) / (end - toe.z), 0, 1);
      const power = style === 'slingback' ? 1.45 : style === 'mary_jane' ? 2.45 : 2;
      return { x: lerp(toe.x, tipX, smoothstep(t, 0, 1)), r: Math.max(.001, toe.r * sqrt(1 - t ** power)) };
    }
    const i = stations.findIndex(p => p.z >= z);
    const a = stations[Math.max(0, i - 2)], b = stations[i - 1], c = stations[i], d = stations[Math.min(i + 1, stations.length - 1)];
    const t = (z - b.z) / (c.z - b.z);
    const curve = k => lerp(b[k], c[k], t * t * (3 - 2 * t))
      + .5 * t * (1 - t) * ((1 - t) * (c[k] - a[k]) - t * (d[k] - b[k]));
    return { x: curve('x'), r: curve('r') };
  }
  return { cut, start, end };
}

// Join the shank and insole at equal longitudinal stations so both follow
// seat(z) exactly. A tip and a heel lift have distinct, flat contact faces.
export function sole({ grid, seam, last, plan, style, materials: m }) {
  const { cut, start, end } = plan, { length, ball } = last;
  const sneaker = style === 'flip_flop' || style === 'slipper';
  const base = m.sole.color, edge = m.edge.color, rubber = shade(base, .36);
  const inks = [rubber, rubber, shade(base, .7), base, base, edge, edge, shade(base, .6), base, m.bed.color];
  const heights = [0, .055, .15, .19, .45, .48, .57, .6, .9, 1];
  const offsets = [-.0016, -.00055, 0, .0002, .00025, .0005, .0005, .00005, -.0001, -.0015];
  function cuts(a, b, count) {
    return Array.from({ length: count + 1 }, (_, i) => {
      const z = lerp(a, b, .5 - .5 * cos(PI * i / count));
      return { z, ...cut(z) };
    });
  }
  function perimeter(stations) {
    return [1, -1].flatMap(s => (s === 1 ? stations : stations.slice().reverse()).map(p => ({ ...p, s })));
  }
  const stations = cuts(start, end, 64), rim = perimeter(stations);
  const side = grid('Layered welt and rand', m.layers, rim.length, heights.length - 1,
    { wrap: true, dye: (u, v, i, j) => inks[j] });
  const top = grid('Cushioned footbed', m.bed, 16, stations.length - 1, {
    width: 4, height: 10,
    dye: (u, v) => {
      const inset = Math.min(u, 1 - u, v * 3, (1 - v) * 3);
      return new Color().multiplyScalar(.61 + .39 * smoothstep(inset, 0, .17));
    },
  });
  const bottom = grid('Waist and outsole', m.sole, 3, stations.length - 1, { reverse: true });
  const line = m.thread;
  const seams = [-1, 1].map(s => {
    const row = s > 0 ? .966 : .034;
    return seam(top, 'Footbed topstitch', line, t => [row, .045 + .91 * t], 76, .00032, true);
  });
  const inset = (r, offset) => Math.max(.0005, r + offset);

  function pad(heel) {
    const rows = heel ? cuts(start + .003, .31 * length, 23) : cuts(.945 * ball, end - .0025, 33);
    const loop = perimeter(rows), name = heel ? 'Heel' : 'Forefoot sole';
    const levels = [0, .04, .12, .15, .25, .42, .62, .8, .94, 1];
    const wall = grid(name + ' lift', m.layers, loop.length, levels.length - 1, {
      wrap: true,
      dye: (u, v, i, j) => j < 3 || !heel ? rubber : j === 3 ? shade(base, .48) : j === 8 ? shade(base, .7) : base,
    });
    const contact = grid(name + ' contact pad', m.sole, 5, rows.length - 1, { reverse: true,
      dye: (u, v, i, j) => shade(new Color(), j % 3 ? .36 : .22) });
    const heelScale = style === 'slingback' ? .36 : style === 'mule' ? .78 : .84;
    const centre = .13 * length;
    return (seat, thickness, rise) => {
      const pinch = heel ? (1 - heelScale) * smoothstep(rise, 0, .03) : 0;
      function point(p, row, s, t) {
        const { x, r, z } = row;
        const taper = 1 - pinch * (1 - t ** (style === 'slingback' ? 4 : 1.4));
        const bevel = .001 * (1 - smoothstep(t, 0, .08));
        const width = inset(r, -.0026 - bevel) * taper;
        const depth = lerp(centre, z, taper);
        const h = Math.max(.0005, seat(depth) - thickness);
        p.set(lerp(last.heelX, x, taper) + s * width, t * (h + .00025), depth);
      }
      wall.update((p, u, v, i, j) => point(p, loop[i], loop[i].s, levels[j]));
      contact.update((p, u, v, i, j) => point(p, rows[j], 2 * u - 1, 0));
    };
  }
  const heel = pad(true), toe = pad(false);
  let under, lift, flexed;
  return ({ seat, soleHeight, heelHeight, bend }) => {
    const flex = bend?.angle ?? 0, newHeight = under !== soleHeight || lift !== heelHeight;
    if (!newHeight && flexed === flex) return;
    under = soleHeight;
    lift = heelHeight;
    flexed = flex;
    const thickness = under - Math.min(sneaker ? .003 : .002, .22 * under);
    side.update((p, u, v, i, j) => {
      const { x, r, s, z } = rim[i];
      p.set(x + s * inset(r, offsets[j]), seat(z) - thickness * (1 - heights[j]), z);
    });
    function face(p, u, j, top) {
      const { x, r, z } = stations[j];
      p.set(x + (2 * u - 1) * inset(r, top ? -.0015 : -.0016), seat(z) - (top ? 0 : thickness), z);
    }
    top.update((p, u, v, i, j) => face(p, u, j, true));
    bottom.update((p, u, v, i, j) => face(p, u, j, false));
    for (const update of seams) update();
    if (newHeight) heel(seat, thickness, lift);
    toe(seat, thickness, lift);
  };
}
