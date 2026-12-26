// MIT code · CC0 1.0 procedural geometry. The driver's cell of a car, cut cleanly
// the way a car maker shows it, drawn from the measures in shared/vehicle.mjs,
// with a seat, a steering wheel, pedals, a gear lever and a door that move. Metres.
import { BufferGeometry, Color, Float32BufferAttribute, Group, MathUtils, Matrix4, MeshPhysicalMaterial, MeshStandardMaterial, Quaternion, ShapeUtils, Vector2 } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { hand, hipOf, pedalAt, plain, readCar, rimOf } from '../shared/vehicle.mjs';
import { addGrain } from './aid-grain.mjs';
import { DETAIL, builder, smoothNormals, v } from './parts.mjs';

const { clamp, lerp } = MathUtils, ease = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, degree = Math.PI / 180, X = v(1, 0, 0), Y = v(0, 1, 0);

// `grain` borrows a normal map from aid-grain.mjs by the name it goes by there.
const looks = {
  body: { color: '#0f4a52', roughness: .34, metalness: .55, clearcoat: 1, clearcoatRoughness: .06, physical: true },
  trim: { color: '#2a2c30', roughness: .72, grain: 'Thing_plastic' },
  light: { color: '#b9b2a6', roughness: .7, grain: 'Thing_plastic' },
  seat: { color: '#303237', roughness: .92, grain: 'Thing_fabric' },
  panel: { color: '#6f6d69', roughness: .95, grain: 'Thing_fabric' },
  carpet: { color: '#232427', roughness: 1, grain: 'Thing_fabric' },
  stitch: { color: '#c9b48f', roughness: .8 },
  section: { color: '#8f9397', roughness: .75 },
  seal: { color: '#141517', roughness: .85 },
  gloss: { color: '#0b0c0e', roughness: .16, metalness: .1 },
  metal: { color: '#b4b7ba', roughness: .32, metalness: .9 },
  glass: { color: '#a9c4c0', roughness: .04, metalness: 0, transparent: true, opacity: .16, depthWrite: false, physical: true },
  mirror: { color: '#c9d2d8', roughness: .08, metalness: 1, emissive: '#8fa3b0', emissiveIntensity: .25 },
  lit: { color: '#0c1114', roughness: .4, emissive: '#bfe4ee', emissiveIntensity: .85 },
  accent: { color: '#1a0f08', roughness: .4, emissive: '#f0803a', emissiveIntensity: .9 },
  map: { color: '#0a1013', roughness: .3, emissive: '#1f4650', emissiveIntensity: .7 },
  red: { color: '#b3261e', roughness: .45 },
};

function paint(colors) {
  expectOptions(colors, Object.keys(looks), 'colour of a car');
  return Object.fromEntries(Object.entries(looks).map(([key, { physical, grain, color, ...look }]) => {
    const m = new (physical ? MeshPhysicalMaterial : MeshStandardMaterial)({ ...look, color: new Color(colors[key] ?? color) });
    m.name = grain ?? 'Car_' + key;
    return [key, m];
  }));
}

// A flat outline, given as pairs, with each corner rounded to `r`.
function soften(points, r, steps) {
  return points.flatMap((p, i) => {
    const a = points.at(i - 1), b = points[(i + 1) % points.length], q = Array.isArray(r) ? r[i] : r, la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]), f = Math.min(q, .48 * la, .48 * lb);
    if (!f) return [p];
    return Array.from({ length: steps + 1 }, (_, k) => {
      const t = k / steps, u = (1 - t) ** 2 * f / la, w = t * t * f / lb;
      return [0, 1].map(j => p[j] + (a[j] - p[j]) * u + (b[j] - p[j]) * w);
    });
  });
}
const around = ring => ring.reduce((sum, [x, y], i) => { const [a, b] = ring[(i + 1) % ring.length]; return sum + x * b - a * y; }, 0) / 2;
// The outline moved inwards by `d`.
function inset(ring, d) {
  const turn = Math.sign(around(ring)) * d;
  return ring.map(([x, y], i) => {
    const a = ring.at(i - 1), b = ring[(i + 1) % ring.length], one = [x - a[0], y - a[1]], two = [b[0] - x, b[1] - y], l1 = Math.hypot(...one) || 1, l2 = Math.hypot(...two) || 1;
    const nx = -(one[1] / l1 + two[1] / l2), ny = one[0] / l1 + two[0] / l2, l = Math.max(.5, (nx * nx + ny * ny) / 2);
    return [x + turn * nx / l, y + turn * ny / l];
  });
}
const rounded = (w, h, r, steps) => soften([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], r, steps);

// Gathers closed solids, whichever way round they are drawn. `q` is 0 in a crowd,
// 1 live and 2 close by.
function forge(level, base) {
  const detail = { ...DETAIL[level], close: false }, q = level === 'crowd' ? 0 : level === 'live' ? 1 : 2, b = builder(detail);
  let turn = base;
  const put = (material, list) => {
    const p = [], flip = turn.determinant() < 0;
    for (const [a, c, d] of list) {
      if (c.clone().sub(a).cross(d.clone().sub(a)).lengthSq() < 1e-19) continue;
      for (const m of flip ? [a, d, c] : [a, c, d]) p.push(...m.clone().applyMatrix4(turn).toArray());
    }
    if (!p.length) return;
    const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(p, 3));
    smoothNormals(g);
    b.put(material, g);
  };
  const f = {
    q, put, pick: (...n) => n[q],
    within(matrix, draw) { const old = turn; turn = old.clone().multiply(matrix); draw(); turn = old; },
    // A skin over closed rings of equal length. `material` may depend on the place
    // in the ring, `caps` close the ends, and `loop` joins the last to the first.
    skin(material, rings, { caps = material, loop = false } = {}) {
      const by = {}, add = (key, t) => (by[key ?? 'none'] ??= []).push(t), n = rings[0].length, of = typeof material === 'function' ? material : () => material;
      for (let i = loop ? 0 : 1; i < rings.length; i++) for (let j = 0; j < n; j++) {
        const k = (j + 1) % n, r = rings.at(i - 1), s = rings[i];
        add(of(j, i), [r[j], r[k], s[k]]); add(of(j, i), [r[j], s[k], s[j]]);
      }
      if (!loop) for (const [ring, way, key] of [[rings[0], -1, Array.isArray(caps) ? caps[0] : caps], [rings.at(-1), 1, Array.isArray(caps) ? caps[1] : caps]]) {
        const normal = v(), c = v();
        ring.forEach((p, i) => { const o = ring[(i + 1) % n]; normal.add(p.clone().sub(ring[0]).cross(o.clone().sub(ring[0]))); });
        if (normal.length() < 1e-9) continue;
        const e = ring.reduce((far, p) => p.distanceToSquared(ring[0]) > far.distanceToSquared(ring[0]) ? p : far, ring[0]).clone().sub(ring[0]).normalize(), o = normal.clone().normalize().cross(e);
        for (const t of ShapeUtils.triangulateShape(ring.map(p => new Vector2(c.copy(p).sub(ring[0]).dot(e), c.dot(o))), [])) {
          const [a, d, g] = t.map(m => ring[m]), out = d.clone().sub(a).cross(g.clone().sub(a)).dot(normal) * way > 0;
          add(typeof key === 'function' ? 'none' : key, out ? [a, d, g] : [a, g, d]);
        }
      }
      let volume = 0;
      const o = rings[0][0], m = v(), l = v(), r = v();
      for (const t of Object.values(by).flat()) volume += m.copy(t[0]).sub(o).dot(l.copy(t[1]).sub(o).cross(r.copy(t[2]).sub(o)));
      for (const [key, list] of Object.entries(by)) if (key !== 'none' && key !== 'false' && key !== 'null') put(key, volume < 0 ? list.map(([a, d, g]) => [a, g, d]) : list);
    },
    // A bar of one section, `place(point, t)` along `ts`, its ends rounded by `edge` of the way.
    bar(material, ring, place, ts, { caps, edge = 0, bevel = 0 } = {}) {
      const rings = ts.map(t => ring.map(p => place(p, t)));
      if (edge && q) {
        const small = inset(ring, bevel || .004), [a, z] = [ts[0], ts.at(-1)], s = Math.sign(z - a) * edge;
        rings[0] = ring.map(p => place(p, a + s)); rings[rings.length - 1] = ring.map(p => place(p, z - s));
        const soft = inset(ring, .3 * (bevel || .004));
        rings.unshift(small.map(p => place(p, a)), soft.map(p => place(p, a + .3 * s)));
        rings.push(soft.map(p => place(p, z - .3 * s)), small.map(p => place(p, z)));
      }
      f.skin(material, rings, { caps: caps ?? (typeof material === 'string' ? material : 'section') });
    },
    // A warped block: `at(s, t, u)` maps the unit cube, u = 1 is the outer face, whose
    // edges are rounded to `round`. Materials by face; null leaves one out. `n` counts the
    // steps along each side, or lists them.
    block(mats, at, { n = [1, 1], round = 0, back = 0 } = {}) {
      const m = { ...{ s0: mats.side ?? mats.out, s1: mats.side ?? mats.out, t0: mats.side ?? mats.out, t1: mats.side ?? mats.out, in: mats.out }, ...mats }, middle = at(.5, .5, 1), deep = middle.distanceTo(at(.5, .5, 0));
      const long = [at(0, .5, 1).distanceTo(at(1, .5, 1)), at(.5, 0, 1).distanceTo(at(.5, 1, 1))], K = q === 2 ? 3 : 2;
      const wide = q ? Math.max(round, back) : 0, lines = [0, 1].map(i => {
        const list = [], k = wide / long[i];
        for (let j = 0; j < (wide ? K : 0); j++) { const a = j / K * Math.PI / 2; list.push([k * (1 - Math.cos(a)), 1 - Math.sin(a)]); }
        const inner = Array.isArray(n[i]) ? [k, ...n[i].filter(t => t > k + .004 && t < .996 - k), 1 - k] : steps(k, 1 - k, n[i]);
        return [...list, ...inner.map(t => [t, 0]), ...list.map(([p, d]) => [1 - p, d]).reverse()];
      });
      const face = (r, top) => lines[0].map(([s, a]) => lines[1].map(([t, c]) => { const d = r / deep * (1 - (1 - a) * (1 - c)); return at(s, t, top ? 1 - d : d); }));
      const outer = face(q ? round : 0, true), inner = face(q ? back : 0, false), lists = {};
      const e = 1e-3, o = at(.5, .5, .5), det = at(.5 + e, .5, .5).sub(o).cross(at(.5, .5 + e, .5).sub(o)).dot(at(.5, .5, .5 + e).sub(o));
      const quad = (key, a, c, d, g) => key && (lists[key] ??= []).push(...(det > 0 ? [[a, c, d], [a, d, g]] : [[a, d, c], [a, g, d]]));
      for (const [grid, key, up] of [[outer, m.out, 1], [inner, m.in, 0]]) for (let i = 1; i < grid.length; i++) for (let j = 1; j < grid[0].length; j++) {
        const [a, c, d, g] = [grid[i - 1][j - 1], grid[i][j - 1], grid[i][j], grid[i - 1][j]];
        up ? quad(key, a, c, d, g) : quad(key, a, g, d, c);
      }
      const edge = (grid, side) => side === 's0' ? grid[0] : side === 's1' ? grid.at(-1) : grid.map(row => side === 't0' ? row[0] : row.at(-1));
      for (const side of ['s0', 's1', 't0', 't1']) {
        const a = edge(outer, side), c = edge(inner, side), turned = side === 's0' || side === 't1';
        for (let i = 1; i < a.length; i++) turned ? quad(m[side], c[i - 1], a[i - 1], a[i], c[i]) : quad(m[side], c[i - 1], c[i], a[i], a[i - 1]);
      }
      for (const [key, list] of Object.entries(lists)) put(key, list);
    },
    // A plate of an outline in X and Y with its face at z = 0, `deep` thick, its front edge rounded.
    plate(material, ring, deep, round = .002, { face = material, bulge = 0 } = {}) {
      const steps = round && q ? f.pick(0, 2, 3) : 0, at = (d, z) => (d ? inset(ring, d) : ring).map(([x, y]) => v(x, y, z)), rings = [at(0, -deep)];
      for (let i = 0; i <= steps; i++) { const a = i / (steps || 1) * Math.PI / 2; rings.push(at(steps ? round * (1 - Math.cos(a)) : 0, steps ? -bulge - round * (1 - Math.sin(a)) : -bulge)); }
      if (bulge && q) { const c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]); for (const k of [.8, .5, .2]) rings.push(inset(ring, round).map(([x, y]) => v(lerp(c[0], x, k), lerp(c[1], y, k), -bulge * k * k))); }
      f.skin(material, rings, { caps: [material, face] });
    },
    tile: (material, w, h, deep, r = .004, round = .002, more) => f.plate(material, rounded(w, h, r, f.pick(1, 3, 5)), deep, round, more),
    // Flat marks on a face at z = 0.
    flat(material, ring, z = .0004) {
      const p = ring.map(([x, y]) => v(x, y, z)), list = ShapeUtils.triangulateShape(ring.map(p => new Vector2(...p)), []).map(t => t.map(i => p[i]));
      put(material, list.map(([a, c, d]) => c.clone().sub(a).cross(d.clone().sub(a)).z > 0 ? [a, c, d] : [a, d, c]));
    },
    arc(material, r, wide, from, to, z, [x, y] = [0, 0]) {
      const n = Math.max(2, Math.ceil(Math.abs(to - from) * f.pick(2, 5, 12))), at = (q, i) => { const a = lerp(from, to, i / n); return [x + q * Math.sin(a), y + q * Math.cos(a)]; };
      f.flat(material, [...Array.from({ length: n + 1 }, (_, i) => at(r, i)), ...Array.from({ length: n + 1 }, (_, i) => at(r - wide, n - i))], z);
    },
    line(material, points, wide, z) {
      for (let i = 1; i < points.length; i++) {
        const [a, c] = [points[i - 1], points[i]], l = Math.hypot(c[0] - a[0], c[1] - a[1]), n = [(a[1] - c[1]) / l * wide / 2, (c[0] - a[0]) / l * wide / 2];
        f.flat(material, [[a[0] - n[0], a[1] - n[1]], [c[0] - n[0], c[1] - n[1]], [c[0] + n[0], c[1] + n[1]], [a[0] + n[0], a[1] + n[1]]], z);
      }
    },
    // A tube through points with rounded corners and ends. `r` may be a function of the way along.
    tube(material, points, r, { fillet = .03, closed = false, sides = f.pick(4, 8, 14), flat = 1, up = null, bend = f.pick(2, 4, 8) } = {}) {
      const path = [], count = points.length, list = points.map(p => p.isVector3 ? p : v(...p));
      list.forEach((p, i) => {
        const a = list[closed ? (i + count - 1) % count : i - 1], c = list[closed ? (i + 1) % count : i + 1];
        if (!a || !c || !fillet) return path.push(p);
        const la = p.distanceTo(a), lc = p.distanceTo(c), s = Math.min(fillet, .48 * la, .48 * lc), from = p.clone().lerp(a, s / la), to = p.clone().lerp(c, s / lc);
        for (let k = 0; k <= bend; k++) { const t = k / bend; path.push(from.clone().lerp(p, t).lerp(p.clone().lerp(to, t), t)); }
      });
      const n = path.length, way = path.map((_, i) => path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)].clone().sub(path[closed ? (i + n - 1) % n : Math.max(0, i - 1)]).normalize());
      let side = up ? v(...up) : Math.abs(way[0].y) < .9 ? Y.clone() : X.clone();
      const size = t => typeof r === 'function' ? r(t) : r, ring = (c, w, s) => {
        if (up) side = v(...up);
        side = side.clone().addScaledVector(w, -side.dot(w)).normalize();
        const other = w.clone().cross(side);
        return Array.from({ length: sides }, (_, j) => { const a = 2 * Math.PI * (j + .5) / sides; return c.clone().addScaledVector(side, s * Math.cos(a)).addScaledVector(other, s * flat * Math.sin(a)); });
      };
      const rings = path.map((c, i) => ring(c, way[i], size(i / (n - 1))));
      if (!closed && q) for (const [i, k] of [[0, -1], [n - 1, 1]]) for (const a of q === 2 ? [.35, .7, .95] : [.6, .95]) {
        const s = size(i ? 1 : 0), end = ring(path[i].clone().addScaledVector(way[i], k * s * a * .8), way[i], s * Math.sqrt(1 - a * a));
        k < 0 ? rings.unshift(end) : rings.push(end);
      }
      f.skin(material, rings, { loop: closed });
    },
    // Turned about Z: [z, radius] pairs from one end to the other.
    turned(material, profile, count = f.pick(8, 18, 40)) {
      f.skin(material, profile.map(([z, r]) => Array.from({ length: count }, (_, i) => { const a = 2 * Math.PI * i / count; return v(Math.max(r, 1e-5) * Math.cos(a), Math.max(r, 1e-5) * Math.sin(a), z); })));
    },
    // A row of stitches along points.
    stitch(points, r = .0009) {
      if (!q) return;
      if (q === 1) return f.tube('stitch', points, r, { fillet: 0, sides: 3 });
      let left = 0, on = true, start = points[0];
      for (let i = 1; i < points.length; i++) {
        let a = points[i - 1];
        const c = points[i];
        for (let d = a.distanceTo(c); d > 1e-6; d = a.distanceTo(c)) {
          const need = (on ? .0052 : .0026) - left;
          if (d < need) { left += d; break; }
          a = a.clone().lerp(c, need / d); left = 0;
          if (on) f.tube('stitch', [start, a], r, { fillet: 0, sides: 5 }); else start = a;
          on = !on;
        }
      }
    },
    done(materials, name, origin) {
      detail.close = q === 2; // the group then gets the UVs of the grain
      const group = b.group(materials, name);
      if (origin) group.position.set(...origin);
      return group;
    },
  };
  return f;
}

// The frame of a face at `p` that looks along `normal`, with `up` up.
function facing(p, normal, up = Y) {
  const z = normal.clone().normalize(), x = up.clone().cross(z).normalize();
  return new Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(...(p.isVector3 ? p.toArray() : p));
}
const steps = (from, to, n) => Array.from({ length: n + 1 }, (_, i) => lerp(from, to, i / n));
// Between points [t, value], smoothly.
function through(points, t) {
  const i = clamp(points.filter(p => p[0] < t).length, 1, points.length - 1), [a, b] = [points[i - 1], points[i]], h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1), slope = j => {
    const p = points[Math.max(0, j - 1)], q = points[Math.min(points.length - 1, j + 1)];
    return (q[1] - p[1]) / (q[0] - p[0]);
  };
  return (2 * u ** 3 - 3 * u * u + 1) * a[1] + (u ** 3 - 2 * u * u + u) * h * slope(i - 1) + (3 * u * u - 2 * u ** 3) * b[1] + (u ** 3 - u * u) * h * slope(i);
}

// What the parts of the body share, for a car driven from the left.
function lines(car) {
  const { opening, half, middle, door: { hinge: [skin], waist, thick }, sill, floor } = car, from = i => opening[i], cut = middle - .13;
  const edge = list => y => { const i = clamp(list.filter(p => p[1] < y).length, 1, list.length - 1), [a, b] = [list[i - 1], list[i]]; return lerp(a[0], b[0], clamp((y - a[1]) / (b[1] - a[1]), 0, 1)); };
  const rear = edge(opening.slice(0, 3)), front = edge(opening.slice(3).reverse()), top = from(3)[1];
  // The flank below the glass, with a crease, and the glass that leans in above it.
  const flank = y => skin + through([[.15, -.03], [.25, -.004], [.42, .002], [.6, -.006], [.74, .002], [.795, .0065], [.83, .001], [.9, -.012], [.96, -.026]], y + .955 - waist);
  const upper = y => skin - .026 - .056 * Math.max(0, (y - waist) / (top - waist)) ** 1.15;
  const bulge = x => .13 * (1 - ((x - middle) / .8) ** 2);
  // The windscreen lies `off` outside the line of its pillar.
  const [a, b] = [from(3), from(4)], long = Math.hypot(b[0] - a[0], b[1] - a[1]), way = [(b[0] - a[0]) / long, (b[1] - a[1]) / long], out = [-way[1], way[0]];
  const screen = (x, d, off = .068) => v(x, a[1] + d * way[1] + off * out[1] + .17 * bulge(x) * (1 - clamp(d / long, 0, 1)), a[0] + d * way[0] + off * out[0] + bulge(x));
  const roof = x => top + .072 + (car.roof - top - .072) * (1 - ((x - middle) / .73) ** 2);
  // Every panel of the flank bends at the same heights.
  const heights = [.52, .62, .68, .72, .76, .785, .8, .82, .85, .88, .905, .93].map(y => (y - sill.top) / (waist - sill.top));
  return { car, heights, opening, half, middle, skin, waist, thick, sill, floor, cut, rear, front, top, flank, upper, bulge, screen, roof, way, out, long, back: -.6, nose: 1.15, deck: (x, z) => .944 - .085 * (z - .6) + .022 * (1 - ((x - middle) / .8) ** 4) };
}

// Points along the opening with rounded corners, and the way out of it: [z, y, nz, ny].
function rim(points, fillet, n, closed) {
  const list = closed ? soften(points, fillet, n) : points.flatMap((p, i) => {
    if (!i || i === points.length - 1) return [p];
    return soften([points[i - 1], p, points[i + 1]], [0, fillet, 0], n).slice(1, -1);
  });
  return list.map((p, i) => {
    const a = closed ? list.at(i - 1) : list[Math.max(0, i - 1)], b = closed ? list[(i + 1) % list.length] : list[Math.min(list.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [...p, -(b[1] - a[1]) / l, (b[0] - a[0]) / l];
  });
}

function bodywork(f, L, open) {
  const { car, heights, half, sill, floor, cut, rear, front, top, waist, flank, upper, screen, roof, back, nose, deck, opening } = L, n = f.q + 1;
  // The sill, with its scuff plate.
  const hull = [[half - .02, floor - .02], [half - .02, sill.top - .02], [half + .012, sill.top - .001], [half + sill.deep - .012, sill.top - .001], [half + sill.deep + .003, sill.top - .02], [half + sill.deep + .002, .3], [half + sill.deep - .014, .215], [half + .05, .19], [half - .02, .19]];
  const sole = soften(hull, [0, .004, .012, .012, .012, .05, .02, .02, 0], f.pick(1, 3, 5));
  f.bar(j => sole[j][0] < half + .02 && sole[(j + 1) % sole.length][0] < half + .02 ? 'trim' : 'body', sole, ([x, y], z) => v(x, y, z), [back, nose], { caps: 'section' });
  f.bar('seal', soften([[half + sill.deep - .01, .185], [half + sill.deep + .001, .19], [half + sill.deep + .006, .235], [half + sill.deep - .012, .24]], .004, 2), ([x, y], z) => v(x, y, z), [back + .001, nose - .001], { caps: 'seal' });
  f.within(facing([half + .062, sill.top - .0004, .16], Y, v(-1, 0, 0)), () => { f.tile('trim', .92, .07, .004, .012, .0012); if (f.q) f.within(new Matrix4().setPosition(0, 0, .0004), () => f.tile('metal', .5, .022, .002, .004, .0006)); });
  // The floor with its carpet, the toe board and the bulkhead.
  // The open car has a low one, so that the feet can be seen from ahead.
  const high = open ? .56 : .87, base = [[back, floor - .003], [.9, floor - .003], [1.08, .5], [1.08, high], [1.11, high], [1.11, floor - .035], [back, floor - .035]];
  f.bar('carpet', soften(base, [0, .06, .05, 0, 0, 0, 0], f.pick(1, 4, 7)), ([z, y], x) => v(x, y, z), [half, cut], { caps: ['carpet', 'section'] });
  // Ahead of it the bulkhead as the engine sees it: dark, with pressed fields.
  f.block({ out: 'trim', s0: 'section' }, (s, t, u) => v(lerp(cut, half + .062, s), lerp(.2, high + (open ? .004 : .018), t), lerp(1.105, nose - .03, u)), { round: .012 });
  if (f.q) for (const [x, y, w, h] of [[-.32, .72, .27, .2], [.1, .72, .46, .2], [-.32, .4, .27, .25], [.1, .4, .46, .25]].slice(open ? 2 : 0)) f.within(facing([x, y, nose - .022], v(0, 0, 1)), () => f.tile('trim', w, h, .012, .035, .008));
  // A mat under the heels, bound at its edge.
  const mat = [[.29, .36], [.29, .74], [.24, .83], [-.2, .83], [-.235, .74], [-.235, .36]], heel = f.pick(1, 4, 6);
  f.within(new Matrix4().makeBasis(X, v(0, 0, 1), v(0, -1, 0)).multiply(new Matrix4().makeScale(1, 1, -1)).setPosition(0, floor, 0), () => {
    f.plate('trim', soften(mat, .035, heel), .0035, .0015);
    if (f.q) f.tube('seal', soften(inset(mat, .003), .033, heel).map(([x, z]) => v(x, z, -.0008)), .003, { closed: true, fillet: 0, sides: 6 });
  });
  // The rests of the left foot.
  const { at, size, tilt } = car.pedals.rest, a = tilt * degree;
  f.within(new Matrix4().makeScale(hand(car), 1, 1).multiply(facing(at, v(0, Math.cos(a), -Math.sin(a)), v(0, Math.sin(a), Math.cos(a)))), () => {
    f.tile('trim', size[0] + .012, size[1] + .015, .05, .012, .003);
    f.within(new Matrix4().setPosition(0, 0, .0005), () => { f.tile('metal', size[0], size[1], .003, .008, .0008); });
    for (const y of steps(-.4, .4, f.pick(0, 5, 7))) if (f.q) f.within(new Matrix4().setPosition(0, y * size[1], .0012), () => f.tile('seal', size[0] * .78, .009, .003, .004, .0008));
  });
  // Trim inside, before and behind the opening.
  f.block({ out: 'light', s1: 'section' }, (s, t, u) => { const y = lerp(floor - .003, waist - .01, t); return v(lerp(half + .06, half - .004, u), y, lerp(Math.min(rear(y), -.36), back, s)); }, { n: [1, 3], round: .008 });
  f.block({ out: 'trim', s1: 'section' }, (s, t, u) => v(lerp(half + .05, half - .004, u), lerp(floor - .003, open ? sill.top - .002 : .9, t), lerp(.684, 1.1, s)), { round: .006 });
  // Behind the door stands the next one: skin, shoulder and glass.
  const quarter = (y, u) => v(lerp(half + .03, flank(y), u), y, 0);
  f.block({ out: 'body', s1: 'section' }, (s, t, u) => { const y = lerp(sill.top, waist - .004, t); return quarter(y, u).setZ(lerp(rear(y) - .003, back, s)); }, { n: [1, f.q ? heights : 4], round: .005 });
  f.block({ out: 'trim', s1: 'section' }, (s, t, u) => { const z = lerp(rear(waist) - .004, back, s); return v(lerp(half - .012, flank(waist) - .002, t), lerp(waist - .012, waist + .008, u), z); }, { round: .006 });
  // The front wing with its shoulder. The open car has none.
  const wing = [[flank(sill.top), sill.top], ...(f.q ? heights.slice(0, -2) : [.35, .6, .8]).map(t => { const y = lerp(sill.top, waist, t); return [flank(y), y]; }), [flank(waist) + .004, waist - .036], [flank(waist) - .012, waist - .018], [flank(waist) - .04, waist - .009], [flank(waist) - .1, waist - .008]];
  if (!open) f.block({ out: 'body', s1: 'section' }, (s, t, u) => {
    const i = Math.min(wing.length - 2, Math.floor(t * (wing.length - 1))), k = t * (wing.length - 1) - i, [x, y] = [0, 1].map(j => lerp(wing[i][j], wing[i + 1][j], k)), z = lerp(front(Math.min(y, waist)) + .004 + .008 * ease(y, waist - .06, waist - .02), nose, s), fall = .085 * (z - .6) * ease(y, waist - .2, waist);
    const inwards = ease(y, waist - .05, waist - .008);
    return v(x - .028 * (1 - inwards) * (1 - u), y - fall - .028 * inwards * (1 - u), z);
  }, { n: [f.pick(1, 2, 4), wing.length - 1], round: .0035 });
  if (!open) f.block({ out: 'body', s0: 'section', t1: 'section' }, (s, t, u) => { const x = lerp(cut, flank(waist) - .104, s), z = lerp(.852 + L.bulge(x), nose, t); return v(x, deck(x, z) - .008 * ease(x, .1, .36) - .016 * (1 - u), z); }, { n: [f.pick(3, 8, 16), 2], round: .005 });
  if (!open) f.block({ out: 'seal', s0: 'section' }, (s, t, u) => { const x = lerp(cut, half - .01, s), z = lerp(.76, .87, t) + L.bulge(x); return v(x, Math.min(deck(x, z) - .014, .925) - .02 * (1 - u), z); }, { n: [f.pick(2, 6, 12), 1] });
  // The seal round the opening.
  const bead = open ? [opening[1], opening[0], opening.at(-1)] : [...opening].reverse(), r = .0065, path = rim(bead, .018, f.pick(1, 4, 8), !open);
  if (f.q) f.tube('seal', path.map(([z, y, nz, ny]) => v(lerp(half, upper(y) - .06, ease(y, waist, top)) - .005, y - ny * r, z - nz * r)), r, { closed: !open, fillet: 0, sides: f.pick(4, 6, 10) });
  if (open) return;
  // The rail over the door and the windscreen pillar are one bow.
  const { way } = L, foot = opening[4], rise = (opening[3][1] - opening[2][1]) / (opening[3][0] - opening[2][0]), bow = rim([[back, opening[2][1] + .002 + rise * (back - opening[2][0])], [opening[3][0] + .005, opening[3][1] + .014], [foot[0] + .002, foot[1] + .002], [foot[0] + .16 * way[0], foot[1] + .16 * way[1]]], .09, f.pick(2, 5, 10));
  const skinOf = [[0, 0], [.004, .003], [.016, .004], [.034, -.001], [.052, -.012], [.066, -.03], [.072, -.055], [.07, -.075]], lining = [[.058, -.088], [.03, -.078], [.006, -.066], [0, -.058], [-.0002, -.03]], section = [...skinOf, ...lining];
  f.skin(j => j < skinOf.length - 1 ? 'body' : j > section.length - 3 ? 'seal' : 'light', bow.map(([z, y, nz, ny]) => section.map(([d, x]) => v(upper(Math.min(y, top)) + x, y + d * ny, z + d * nz))), { caps: 'section' });
  // The pillar behind the door in gloss black, lined, and the next window.
  f.block({ out: 'gloss' }, (s, t, u) => { const y = lerp(waist - .003, top + .01, t); return v(upper(y) - .002 - .02 * (1 - u), y, lerp(rear(y) - .003, rear(y) - .1, s)); }, { n: [1, 4], round: .004 });
  f.block({ out: 'light' }, (s, t, u) => { const y = lerp(waist - .03, top + .02, t); return v(upper(y) - .018 - .038 * u, y, lerp(rear(y) - .002, rear(y) - .125 - .06 * ease(y, waist + .12, waist - .03), s)); }, { n: [1, 6], round: .014 });
  f.block({ out: 'glass' }, (s, t, u) => { const y = lerp(waist, top + .01, t); return v(upper(y) - .012 - .004 * (1 - u), y, lerp(rear(y) - .1, back, s)); }, { n: [1, 3] });
  // A strip of roof with its lining, and the frame above the windscreen.
  const edge = x => screen(x, .02).z, side = upper(top) - .066, strip = .2;
  const sheet = (x, z) => lerp(roof(x), screen(x, .02).y + .003, ease(z, edge(x) - .2, edge(x) + .06) / ease(.2, 0, .26));
  const cover = (x0, x1, z0, z1, cuts, n) => {
    f.block({ out: 'body', in: 'section', ...cuts }, (s, t, u) => { const x = lerp(x0, x1, s), z = lerp(z0(x), z1(x), t); return v(x, sheet(x, z) - .006 * (1 - u), z); }, { n });
    f.block({ out: 'light', ...cuts }, (s, t, u) => { const x = lerp(x0, x1, s), z = lerp(z0(x), z1(x), t); return v(x, sheet(x, z) - .0055 - .024 * u, z); }, { n });
  };
  const header = x => edge(x) - .13;
  cover(strip, side + .004, () => back, header, { s0: 'section', t0: 'section', t1: null }, [f.pick(1, 3, 6), f.pick(1, 2, 3)]);
  cover(cut, side + .004, header, edge, { s0: 'section', t0: 'section', t1: 'seal' }, [f.pick(4, 12, 24), f.pick(1, 3, 5)]);
  // The windscreen in its black border, down to the deck.
  const wide = upper(1.1) - .052, pane = (x0, x1, d0, d1, off, thick, material, n) => f.block({ out: material, s0: material === 'glass' ? 'mirror' : material }, (s, t, u) => { const d = lerp(d0, d1, t), x = lerp(x0, x1 + .03 * (d / L.long - .5), s); return screen(x, d, off - thick * (1 - u)); }, { n: [n, 1] });
  const across = f.pick(3, 10, 20), end = L.long + .17;
  pane(cut, wide, .0, end, .07, .005, 'glass', across);
  pane(cut, wide, .0, .035, .0645, .001, 'gloss', across);
  pane(cut, wide, end - .05, end, .0645, .001, 'gloss', across);
  pane(wide - .02, wide + .005, 0, end, .0648, .001, 'gloss', 1);
  // The inside mirror hangs a little behind the glass.
  const [mx, my, mz] = car.mirrors.inside, glass = d => screen(mx, d).z - .042, d = [...Array(60).keys()].map(i => i / 100).find(d => screen(mx, d).y < my + .02) ?? .1, at0 = v(mx, my, Math.min(mz, glass(d)));
  f.within(facing(at0, v(-mx * .55, -.08, -1)), () => {
    const oval = soften([[-.115, -.024], [.115, -.03], [.118, .026], [-.112, .03]], .022, f.pick(1, 4, 8));
    f.plate('trim', oval, .024, .008);
    f.within(new Matrix4().setPosition(0, 0, .0006), () => f.plate('mirror', inset(oval, .006), .003, .0008));
  });
  if (f.q) {
    const foot = screen(mx, Math.max(.05, d - .05), .055);
    f.tube('trim', [at0.clone().add(v(0, .01, .02)), foot.clone().add(v(0, -.012, -.012)), foot], .0085, { fillet: .01 });
    f.within(facing(foot, v(0, -.79, -.6)), () => f.tile('trim', .07, .06, .02, .012, .006));
    // A sun visor folded up under the roof.
    f.block({ out: 'light' }, (s, t, u) => { const x = lerp(-.13, .2, s), z = edge(x) - lerp(.165, .04, t); return v(x, sheet(x, z) - .032 - .014 * u, z); }, { n: [3, 1], round: .006 });
  }
}

function dashboard(f, L) {
  const { car, half, cut, bulge, screen: glass } = L, right = half - .008, n = f.pick(3, 10, 22), xs = steps(right, cut, n), lip = x => .632 - .035 * ease(x, .18, .36), end = x => .75 + bulge(x);
  const run = (material, r, points, caps) => f.skin(material, xs.map(x => soften(points(lip(x), end(x)), r, f.pick(1, 3, 5)).map(([z, y]) => v(x, y, z))), { caps: ['trim', caps ?? 'section'] });
  run('trim', [.012, .02, .04, .02, .0, .0], (z, e) => [[z + .006, .872], [z - .006, .925], [z + .022, .962], [e, .93], [e, .86], [z + .04, .866]]);
  run('metal', .002, z => [[z + .003, .8685], [z + .003, .8735], [z + .06, .8735], [z + .06, .8685]]);
  run('gloss', .002, (z, e) => [[z + .013, .826], [z + .011, .869], [e - .01, .869], [e - .01, .826]]);
  run('light', [.012, .03, .05, .02, 0, 0], (z, e) => [[z + .006, .829], [z - .012, .795], [z + .02, .69], [z + .08, .672], [e, .67], [e, .83]]);
  // Its dark back, and the bracket that the pedals hang from.
  f.block({ out: 'trim', s0: 'section' }, (s, t, u) => { const x = lerp(cut, right, s); return v(x, lerp(.668, .934, t), end(x) + lerp(-.02, .012, u)); }, { n: [n, 1], round: .01 });
  const { brake, clutch } = car.pedals, k = hand(car), span = [brake.at[0] - .03, clutch.at[0] + .03];
  f.block({ out: 'trim' }, (s, t, u) => v(k * lerp(...span, s), lerp(brake.pivot[0] - .022, brake.pivot[0] + .03, t), lerp(.78, brake.pivot[1] + .02, u)), { round: .008 });
  if (f.q) for (const [y, dz] of [[.9365, .0012], [.7965, -.0093]]) f.stitch(xs.map(x => v(x, y, lip(x) + dz + (y > .9 ? .0005 : .0032))));
  // Slim vents beside the wheel and below the screen.
  for (const [x, w] of [[.275, .105], [car.screen.at[0], .22]]) if (f.q) f.within(facing([x, .8485, lip(x) + .0108], v(0, .04, -1)), () => {
    f.tile('metal', w + .008, .034, .004, .006, .001);
    f.within(new Matrix4().setPosition(0, 0, .0008), () => f.tile('seal', w, .027, .004, .004, .0006));
    for (const y of f.q === 2 ? [-.0075, 0, .0075] : [-.005, .005]) f.within(new Matrix4().makeRotationX(.5).setPosition(0, y, .0022), () => f.tile('trim', w - .004, .0036, .003, .001, .0006));
    for (const k of w > .15 ? [-.055, .055] : [0]) f.within(new Matrix4().setPosition(k, 0, .005), () => f.tile('metal', .009, .012, .004, .002, .001));
    if (w > .15) f.within(new Matrix4().setPosition(0, 0, .0035), () => f.tile('metal', .004, .028, .004, .001, .001));
  });
  // The instruments under their hood.
  const arch = (w, h, low) => [...f.pick([0, 45, 90, 135, 180], steps(0, 180, 14), steps(0, 180, 30)).map(a => [w * Math.sign(Math.cos(a * degree)) * Math.abs(Math.cos(a * degree)) ** .55, low + (h - low) * Math.sin(a * degree) ** .6])];
  const hood = [...arch(.165, 1.036, .945), ...arch(.157, 1.027, .945).reverse()];
  f.skin('trim', steps(0, 1, f.pick(1, 4, 8)).map(t => hood.map(([x, y]) => v(x * (1 + .05 * t), y - .075 * ease(t, .15, 1.1) * ease(y, .93, 1.03) - .003, .585 + .15 * t + .012 * ease(1.03 - y, .02, .09)))));
  f.within(facing([0, .985, .622], v(0, .2, -1)), () => {
    f.tile('gloss', .3, .1, .03, .012, .002);
    if (!f.q) return;
    for (const k of [-1, 1]) {
      const c = [k * .088, .001];
      f.arc('lit', .037, .0016, -2.2, 2.2, .0006, c);
      f.arc('accent', .0335, .003, -2.2, k > 0 ? -.7 : -1.2, .0006, c);
      for (const a of steps(-2.2, 2.2, 10)) f.line('lit', [[.03, a], [.0265, a]].map(([r, a]) => [c[0] + r * Math.sin(a), c[1] + r * Math.cos(a)]), .0011, .0006);
      const a = k > 0 ? -.7 : -1.2;
      f.line('lit', [[c[0] + .008 * Math.sin(a), c[1] + .008 * Math.cos(a)], [c[0] + .029 * Math.sin(a), c[1] + .029 * Math.cos(a)]], .0018, .0008);
    }
    // The lane ahead, as driver aids show it.
    f.flat('map', [[-.032, -.036], [.032, -.036], [.009, .024], [-.009, .024]], .0005);
    for (const k of [-1, 1]) f.line('lit', [[k * .032, -.036], [k * .009, .024]], .0014, .0007);
    f.flat('lit', soften([[-.008, -.022], [.008, -.022], [.0065, -.009], [-.0065, -.009]], .003, 2), .0008);
  });
  // The screen in the middle of the car: its face is where a finger touches it.
  const { at, size: [w, h], tilt } = car.screen, a = tilt * degree;
  f.within(facing(at, v(0, Math.sin(a), -Math.cos(a))), () => {
    f.within(new Matrix4().setPosition(0, 0, -.0015), () => f.tile('metal', w + .014, h + .014, .007, .012, .002));
    f.within(new Matrix4().makeRotationY(Math.PI).setPosition(0, 0, -.019), () => f.tile('trim', w + .004, h + .004, .012, .02, .009));
    f.within(new Matrix4().setPosition(0, 0, 0), () => f.tile('gloss', w + .009, h + .009, .008, .010, .0012));
    const x = k => k * w, y = k => k * h, z = .0003;
    f.flat('map', rounded(w * .84, h * .82, .004, 2).map(([p, o]) => [p + x(.07), o + y(.065)]), z);
    if (!f.q) return;
    const inside = (list, wide, material, up) => f.line(material, list.map(([p, o]) => [x(p), y(o)]), wide, z + up);
    for (const road of [[[-.34, .3], [-.05, .2], [.14, .28], [.48, .22]], [[-.34, -.08], [-.1, -.02], [.2, -.1], [.48, .02]], [[-.12, .46], [-.05, .2], [-.1, -.02], [-.18, -.33]], [[.3, .46], [.26, .24], [.2, -.1], [.27, -.33]], [[-.34, -.24], [-.13, -.2], [.24, -.22], [.48, -.27]]]) inside(road, .0017, 'mirror', .0003);
    inside([[-.15, -.33], [-.1, -.02], [.2, -.1], [.262, .24], [.48, .22]], .0036, 'accent', .0006);
    f.flat('lit', [[-.012, -.012], [0, -.007], [.012, -.012], [0, .014]].map(([p, o]) => [x(-.12) + .55 * p, y(-.12) + .55 * o]), z + .0009);
    for (let i = 0; i < 4; i++) f.flat(i ? 'mirror' : 'accent', rounded(.0085, .0085, .002, 2).map(([p, o]) => [p + x(-.425), o + y(.34 - .2 * i)]), z + .0003);
    for (const [p, q] of [[-.2, .08], [.07, .2], [.33, .08]]) f.flat('lit', rounded(q * w, .003, .001, 1).map(([a, o]) => [a + x(p), o + y(-.42)]), z + .0003);
  });
  if (f.q) f.within(facing([at[0], .955, at[2] + .025], v(0, 0, -1)), () => f.tile('trim', .12, .05, .05, .01, .004));
}

function middle(f, L) {
  const { car: { console: { x: [x0, x1], y, z: [z0, z1] }, gear: { foot } }, floor } = L, mid = (x0 + x1) / 2, wide = x1 - x0, wall = .02;
  // An open box with a lid that has two cups in it.
  const box = [[x0, floor - .003], [x0, y], [x0 + wall, y], [x0 + wall, y - .09], [x1 - wall, y - .09], [x1 - wall, y], [x1, y], [x1, floor - .003]];
  f.bar('light', soften(box, [0, .012, 0, 0, 0, 0, .012, 0], f.pick(1, 3, 5)), ([x, h], z) => v(x + (x > mid ? -1 : 1) * .012 * ease(h, y - .05, floor), h - .0005, z), [z0, z1 + .06], { edge: .012, bevel: .009, caps: 'light' });
  if (f.q) for (const x of [x0 + .0015, x1 - .0015]) f.stitch(steps(z0 + .01, z1 - .01, 3).map(z => v(x, y - .018, z)));
  const lid = (material, a, b, h = y, r = .004) => f.within(facing([mid, h, (a + b) / 2], Y, v(0, 0, 1)), () => f.tile(material, wide - .042, b - a, .012, r, .0022));
  // The armrest, and black around the lever.
  f.within(facing([mid, y, (z0 - .005 + .035) / 2], Y, v(0, 0, 1)), () => f.tile('trim', wide + .004, .04 - z0, .045, .02, .012));
  if (f.q) f.stitch(steps(z0 + .02, .015, 2).map(z => v(mid, y + .0006, z)));
  lid('gloss', .213, .47, y - .001);
  const cups = [.082, .168], r = .036, side = f.pick(8, 20, 40), low = y - .062;
  f.within(facing([mid, y - .001, 0], Y, v(0, 0, 1)), () => {
    // Each half of the lid is drawn from the rim of its cup to its corners.
    const k = -1;
    for (const c of cups) {
      const h = .0432, ring = t => Array.from({ length: side }, (_, i) => { const a = 2 * Math.PI * i / side; return t(Math.cos(a), Math.sin(a)); }), square = (x, s) => { const m = Math.max(Math.abs(x) / (wide / 2 - .021), Math.abs(s) / h); return [x / m, s / m]; };
      f.skin('gloss', [ring((x, s) => { const [p, o] = square(x, s); return v(p, c + o, -.012); }), ring((x, s) => { const [p, o] = square(x, s); return v(p, c + o, 0); }), ring((x, s) => v(r * x, c + r * s, 0)), ring((x, s) => v(r * x, c + r * s, -.012))], { loop: true });
      f.within(new Matrix4().setPosition(0, c, 0), () => {
        f.turned('seal', [[-.0622, 0], [-.0622, r + .002], [-.002, r + .002], [-.002, r - .001], [-.06, r - .005], [-.06, 0]]);
        if (f.q) f.skin('metal', [[-.004, r + .0005], [.0012, r + .0005], [.0016, r + .0028], [0, r + .0034]].map(([z, q]) => ring((x, s) => v(q * x, q * s, z))), { loop: true });
      });
    }
  });
  f.within(facing([mid, y - .001, (z1 + .64) / 2 + .025], Y, v(0, 0, 1)), () => f.tile('light', wide - .03, .1, .1, .004, .001));
  // A tray under the middle of the dashboard, and the stack with its knobs.
  f.within(facing([mid, y - .006, .545], Y, v(0, 0, 1)), () => f.tile('seal', wide - .02, .14, .01, .012, .001));
  const stack = [[.648, .84], [.632, .7], [.622, .6], [.63, y - .02]];
  f.block({ out: 'light', s0: 'light', s1: 'light' }, (s, t, u) => { const z = through(stack.map(([z, h]) => [-h, z]), -lerp(.84, y - .02, t)); return v(lerp(x0 + .003, x1 - .003, s), lerp(.84, y - .02, t), z + .1 * (1 - u)); }, { n: [1, f.pick(1, 5, 9)], round: .012 });
  f.within(facing([mid, .725, .6335], v(0, .09, -1)), () => {
    f.tile('gloss', wide - .024, .07, .008, .008, .0015);
    if (!f.q) return;
    for (const k of [-1, 1]) f.within(new Matrix4().setPosition(k * .049, .003, 0), () => {
      f.turned('metal', [[-.004, 0], [-.004, .0165], [.013, .0155], [.0148, .0143], [.0148, .0125]]);
      f.turned('gloss', [[.01, 0], [.01, .013], [.0143, .0127], [.0146, 0]]);
      f.arc('lit', .0205, .0012, -2, k > 0 ? .6 : 0, .0008); f.arc('accent', .0205, .0012, k > 0 ? .6 : 0, k > 0 ? .9 : .3, .0008);
    });
    f.flat('lit', rounded(.02, .0025, .001, 1).map(([a, o]) => [a, o + .012]), .0006);
    for (const h of [0, -.012, -.024]) f.within(new Matrix4().setPosition(0, h, .001), () => f.tile('trim', .032, .009, .003, .002, .0008));
  });
  if (f.q) f.within(facing([mid, .637, .6225], v(0, -.05, -1)), () => { for (let i = 0; i < 5; i++) f.within(new Matrix4().setPosition((i - 2) * .027, 0, 0), () => { f.tile(i === 2 ? 'red' : 'gloss', .0245, .018, .006, .003, .0012); f.flat('lit', rounded(.009, .0014, .0005, 1), .0006); }); });
  // The switch of the parking brake and the frame round the gaiter.
  if (f.q) f.within(facing([mid - .049, y, .236], Y, v(0, 0, 1)), () => { f.tile('metal', .02, .036, .004, .004, .001); f.within(new Matrix4().setPosition(0, 0, .004), () => f.tile('trim', .016, .03, .006, .003, .002)); });
  f.within(facing([foot[0], y + .003, foot[2] - .006], Y, v(0, 0, 1)), () => {
    const rim = d => rounded(.112 - d, .124 - d, .024 - d / 2, f.pick(1, 4, 8));
    f.skin('metal', [[-.006, 0], [0, 0], [.0008, .002], [0, .009], [-.006, .0095]].map(([z, d]) => rim(d).map(([x, s]) => v(x, s, z))), { loop: true });
  });
}

// An upholstered body on XY, along Y, with its face at z = 0: a panel with
// channels between bolsters. `wide`, `hump` and `dish` go by the share of the way along.
function upholster(f, { from, to, deep, inner, wide, hump, channels, end = .05, start = .03, lean = () => 0 }) {
  const m = f.pick(2, 5, 9), k = f.pick(3, 7, 14), rows = [];
  // Across: the panel, the seam, the bolster and round to the back.
  const half = [...steps(0, 1, m).map(s => ['panel', s]), ...steps(0, 1, k).slice(1).map(s => ['seat', s]), ['back', .3], ['back', 1]];
  const core = t => Math.min(inner, wide(t) - .05), profile = t => half.map(([part, s]) => {
    const w = wide(t), h = hump(t), inner = core(t);
    if (part === 'panel') return [inner * s, -.0045 * ease(s, .93, 1)];
    if (part === 'seat') { const a = s * Math.PI * .86; return [inner + (w - inner) * (1 - Math.cos(a)) / (1 - Math.cos(Math.PI * .86)), -.0045 * (1 - ease(s, 0, .1)) + h * Math.sin(Math.min(a * 1.12, Math.PI)) ** .8 - .03 * ease(s, .72, 1)]; }
    return [w - (s < .5 ? .001 : .03), -deep * (s < .5 ? .6 : 1)];
  });
  const long = to - from, groove = y => Math.max(0, ...channels.map(c => 1 - Math.abs(y - c) / .006));
  const ys = f.q ? [...steps(0, 1, f.pick(1, 4, 6)).map(a => from + start * (1 - Math.cos(a * Math.PI / 2))), ...channels.flatMap(c => f.q === 2 ? [c - .006, c - .003, c, c + .003, c + .006] : [c - .006, c, c + .006]), ...steps(from + start, to - end, f.pick(4, 7, 16)).filter(y => !channels.some(c => Math.abs(c - y) < .012)), ...steps(0, 1, f.pick(2, 5, 8)).map(a => to - end + end * Math.sin(a * Math.PI / 2))].sort((a, b) => a - b).filter((y, i, l) => !i || y - l[i - 1] > 1e-5) : [from, from + start, (from + to) / 2, to - end, to - .3 * end, to];
  for (const y of ys) {
    const t = (y - from) / long, a = clamp(1 - (y - from) / start, 0, 1), b = clamp(1 - (to - y) / end, 0, 1), tuck = 1 - Math.sqrt(Math.max(0, 1 - Math.max(a, b) ** 2)), half = profile(t).map(([x, z], i) => {
      const face = i <= m, d = face ? -.0045 * groove(y) : 0;
      return [x - .025 * tuck * x / wide(t), lerp(z + d, -deep * .5, tuck * .93) + lean(t)];
    });
    rows.push([...half.map(([x, z]) => v(x, y, z)), ...half.slice(1).reverse().map(([x, z]) => v(-x, y, z))]);
  }
  const n = rows[0].length, last = half.length;
  f.skin(j => j < m || j >= n - m ? 'panel' : 'seat', rows, { caps: 'seat' });
  // The seams beside the panel.
  if (f.q) for (const s of [-1, 1]) f.stitch(steps(from + start + .012, to - end - .004, f.pick(1, 6, 12)).map(y => { const t = (y - from) / long; return v(s * (core(t) + .0065), y, .0012 + .16 * hump(t) + lean(t)); }));
}

const cushionOf = (car, hip) => { const a = car.seat.cushion * degree, up = v(0, Math.cos(a), -Math.sin(a)); return { at: v(...hip).addScaledVector(up, -.095), up, ahead: v(0, Math.sin(a), Math.cos(a)) }; };
const backOf = (car, hip) => { const a = car.seat.back * degree, ahead = v(0, Math.sin(a), Math.cos(a)), up = v(0, Math.cos(a), -Math.sin(a)); return { at: v(...hip).addScaledVector(ahead, -.115), up, ahead, hinge: v(...hip).addScaledVector(ahead, -.15).addScaledVector(up, -.075) }; };

function cushion(f, car, hip) {
  const w = car.seat.width / 2, { at, up, ahead } = cushionOf(car, hip), to = car.seat.length - .125;
  f.within(facing(at, up, ahead), () => upholster(f, { from: -.15, to, deep: .1, inner: .185, wide: t => lerp(w - .026, w, ease(t, .2, .6)), hump: t => .012 + .02 * ease(t, .1, .5) * (1 - .4 * ease(t, .8, 1)), channels: f.q ? steps(-.02, to - .1, f.pick(1, 4, 5)) : [], end: .06 }));
  // A shell under the cushion, side covers with their levers, and feet in the rails.
  const [, y, z] = hip, base = (s, t) => v(lerp(-w + .025, w - .025, s), 0, 0);
  f.block({ out: 'trim' }, (s, t, u) => { const p = at.clone().addScaledVector(ahead, lerp(-.13, to - .05, t)).addScaledVector(up, -.09 - .045 * (1 - u)); return p.setX(base(s).x); }, { round: .01, back: .015 });
  for (const k of [-1, 1]) {
    f.block({ out: 'trim' }, (s, t, u) => { const p = at.clone().addScaledVector(ahead, lerp(-.2, to - .1, s)); const high = lerp(-.02, -.045, s) + .035 * ease(s, .22, .02), low = lerp(-.125, -.105, s); return p.addScaledVector(up, lerp(low, high, t)).setX(k * lerp(w - .035, w - (k < 0 ? .012 : -.012), u)); }, { n: [f.pick(1, 6, 12), 2], round: .009 });
    for (const dz of [-.1, .2]) f.tube('metal', [v(k * .19, y - .175, z + dz + .03), v(k * .195, car.floor + .035, z + dz)], .012, { sides: 6 });
    f.block({ out: 'metal' }, (s, t, u) => v(k * .195 + lerp(-.014, .014, s), car.floor + lerp(.018, .036, u), lerp(z - .16, z + .27, t)));
  }
  if (f.q) {
    f.tube('metal', [v(-.1, car.floor + .05, z + .27), v(-.1, car.floor + .06, z + .335), v(.1, car.floor + .06, z + .335), v(.1, car.floor + .05, z + .27)], .006, { fillet: .025 });
    const p = at.clone().addScaledVector(ahead, .03).addScaledVector(up, -.075).setX(w + .013);
    f.within(facing(p, X, up), () => { f.tile('gloss', .11, .024, .01, .01, .003); });
    f.within(facing(at.clone().addScaledVector(ahead, -.135).addScaledVector(up, -.05).setX(w + .012), X), () => f.turned('gloss', [[-.004, 0], [-.004, .026], [.009, .025], [.012, .022], [.012, 0]]));
  }
}

function backrest(f, car, hip) {
  const w = car.seat.width / 2, { at, up, ahead } = backOf(car, hip), h = car.seat.height - .03;
  f.within(facing(at, ahead, up), () => {
    upholster(f, { from: -.075, to: h, deep: .085, inner: .18, wide: t => through([[0, w - .025], [.25, w - .01], [.6, w], [.8, w - .015], [1, w - .065]], t), hump: t => through([[0, .006], [.25, .038], [.55, .044], [.8, .02], [1, .008]], t), channels: f.q ? steps(.05, h - .16, f.pick(1, 5, 7)) : [], end: .06 });
    // The hard shell behind it, and the head restraint on its posts.
    f.block({ out: 'trim' }, (s, t, u) => { const y = lerp(-.06, h - .035, t), half = through([[0, w - .05], [.5, w - .03], [1, w - .085]], t); return v(lerp(half, -half, s), y, -.07 - .042 * u * (1 - .25 * Math.abs(2 * s - 1) ** 3)); }, { n: [f.pick(1, 6, 10), f.pick(2, 5, 10)], round: .016 });
    if (f.q) f.block({ out: 'seal' }, (s, t, u) => v(lerp(.13, -.13, s), lerp(.08, .33, t), -.108 - .008 * u), { round: .004 });
    for (const k of [-1, 1]) { f.tube('metal', [v(k * .055, h - .03, -.045), v(k * .055, h + .08, -.03)], .0065); if (f.q) f.within(new Matrix4().makeBasis(X, v(0, 0, -1), Y).setPosition(k * .055, h - .002, -.043), () => f.turned('trim', [[-.01, 0], [-.01, .015], [.004, .015], [.007, .011], [.007, 0]], f.pick(6, 12, 20))); }
    const rows = f.pick(4, 9, 18), across = f.pick(8, 24, 44);
    f.skin((j, i) => 'seat', steps(-1, 1, rows).map(s => {
      const e = Math.sqrt(Math.max(0, 1 - Math.abs(s) ** 3.4)), y = h + .118 + .088 * s;
      return Array.from({ length: across }, (_, j) => { const a = 2 * Math.PI * j / across, c = Math.cos(a), o = Math.sin(a), hw = (.137 - .012 * s) * (.8 + .2 * e), x = hw * Math.sign(c) * Math.abs(c) ** .62; return v(x, y, .008 + .046 * Math.sign(o) * Math.abs(o) ** .7 * e + .012 * (x / .137) ** 2 + .01 * s); });
    }));
    if (f.q) f.stitch(steps(-.105, .105, f.pick(1, 8, 16)).map(x => { const c = (Math.abs(x) / .1296) ** (1 / .62), o = Math.sqrt(1 - c * c); return v(x, h + .158, .0128 + .0444 * o ** .7 + .012 * (x / .137) ** 2); }));
  });
}

// The column stands in the plane of the rim: X to the driver's right, Z towards the driver.
function column(f) {
  const ring = (w, h, y, z) => rounded(w, h, .022, f.pick(1, 4, 7)).map(([x, o]) => v(x, y + o, z));
  f.skin('trim', [ring(.082, .078, -.004, -.05), ring(.09, .088, -.006, -.054), ring(.092, .096, -.008, -.12), ring(.1, .11, -.004, -.27)]);
  if (f.q) f.skin('seal', [[-.0838, .0936, .0908], [-.0852, .0936, .0908], [-.0852, .08, .08], [-.0838, .08, .08]].map(([z, w, h]) => ring(w, h, -.007, z)), { loop: true });
  for (const k of [-1, 1]) {
    f.tube('trim', [v(k * .03, .005, -.078), v(k * .085, .012, -.074), v(k * .142, .02, -.066)], t => .0068 + .003 * ease(t, .5, .75), { flat: .72, fillet: .02 });
    if (f.q) f.tube('gloss', [v(k * .143, .0202, -.0658), v(k * .149, .021, -.0648)], .0075, { flat: .72, fillet: 0 });
  }
}

function steering(f, car) {
  const { radius: R, grip: r } = car.wheel, count = f.pick(16, 44, 96), sides = f.pick(5, 10, 18);
  f.skin('trim', Array.from({ length: count }, (_, i) => { const a = 2 * Math.PI * i / count; return Array.from({ length: sides }, (_, j) => { const o = 2 * Math.PI * j / sides, q = R + r * Math.cos(o); return v(q * Math.sin(a), q * Math.cos(a), r * Math.sin(o)); }); }), { loop: true });
  // The seam of the leather on the inside of the rim, but for the spokes.
  if (f.q) for (const [from, to] of [[-78, 78], [113, 168], [192, 247]]) f.stitch(steps(from, to, f.pick(1, 12, 40)).map(a => v((R - r - .0002) * Math.sin(a * degree), (R - r - .0002) * Math.cos(a * degree), .001)), .001);
  // Spokes that grow out of the boss, with a bright edge and keys under the thumbs.
  for (const k of [-1, 1]) {
    const spoke = d => soften([[k * .045, .026 - d], [k * .1, .012 - d], [k * (R - r * .6), .003 - d], [k * (R - r * .6), -.026 + d], [k * .1, -.036 + d], [k * .045, -.045 + d]], [0, .03, 0, 0, .03, 0], f.pick(1, 4, 7));
    f.within(new Matrix4().setPosition(0, 0, -.004), () => f.plate('metal', spoke(0), .011, .002));
    f.within(new Matrix4().setPosition(0, 0, -.0028), () => f.plate('gloss', spoke(.0045).map(([x, y]) => [Math.abs(x) > .13 ? k * .15 : x, y]), .008, .002));
    if (f.q) for (const [x, y] of [[.092, -.004], [.092, -.022], [.12, -.012]]) f.within(new Matrix4().setPosition(k * x, y, -.0012), () => { f.tile('trim', x > .1 ? .018 : .022, x > .1 ? .026 : .013, .004, .004, .0012); f.flat('lit', rounded(.005, .0012, .0004, 1), .0005); });
  }
  const low = soften([[-.03, -.045], [-.019, -.1], [-.026, -R + r * .55], [.026, -R + r * .55], [.019, -.1], [.03, -.045]], [0, .03, 0, 0, .03, 0], f.pick(1, 4, 7));
  f.within(new Matrix4().setPosition(0, 0, -.004), () => f.plate('metal', low, .011, .002));
  // The cushion of the airbag, softly domed, on the hub.
  const pad = soften([[-.064, .04], [.064, .04], [.07, .0], [.047, -.058], [-.047, -.058], [-.07, .0]], [.02, .02, .03, .026, .026, .03], f.pick(1, 5, 8));
  f.within(new Matrix4().setPosition(0, 0, .012), () => f.plate('trim', pad, .036, .009, { bulge: .005 }));
  f.within(new Matrix4().setPosition(0, .001, .0125), () => f.q && f.skin('metal', [[-.0016, .0125], [0, .0125], [.0004, .0117], [0, .0108], [-.0016, .0108]].map(([z, q]) => rounded(2.6 * q, 1.5 * q, .75 * q, f.pick(1, 5, 9)).map(([x, y]) => v(x, y, z))), { loop: true }));
  f.turned('trim', [[-.05, 0], [-.05, .036], [-.03, .043], [-.014, .05], [-.014, 0]], f.pick(8, 20, 36));
}

function pedal(f, car, name) {
  const { at, size: [w, h], tilt, pivot } = car.pedals[name], a = tilt * degree, face = facing(at, v(0, Math.cos(a), -Math.sin(a)), v(0, Math.sin(a), Math.cos(a))), stands = pivot[0] < at[1];
  f.within(face, () => {
    f.tile('metal', w, h, .009, .007, .002);
    const rows = f.pick(0, stands ? 7 : 3, stands ? 9 : 4);
    for (let i = 0; i < rows; i++) f.within(new Matrix4().setPosition(0, ((i + .5) / rows - .5) * h * .86, .0002), () => f.tile('seal', w * .8, .0085, .004, .003, .0006));
    if (!f.q) f.within(new Matrix4().setPosition(0, 0, .0003), () => f.tile('seal', w * .8, h * .8, .004, .003));
    if (stands) f.tile('trim', w * .7, h * .9, .02, .006, .002);
  });
  const behind = v(at[0], at[1], at[2]).addScaledVector(v(0, Math.cos(a), -Math.sin(a)), -.012);
  if (stands) f.tube('trim', [v(at[0], ...pivot), behind.clone().lerp(v(at[0], ...pivot), .6)], .012, { fillet: 0 });
  else f.tube('gloss', [v(at[0], ...pivot), v(at[0], lerp(pivot[0], at[1], .5), pivot[1] + .035), v(at[0], at[1] + .05, at[2] + .075), behind], .0105, { fillet: .07, flat: .62 });
}

function lever(f, car) {
  const { at, foot, radius: r } = car.gear, up = v(...at).sub(v(...foot)), long = up.length();
  f.within(facing(foot, up, v(0, 0, 1)), () => {
    f.turned('metal', [[.02, 0], [.02, .0065], [long - .8 * r, .006], [long - .8 * r, 0]], f.pick(6, 12, 20));
    f.turned('metal', [[long - 1.42 * r, 0], [long - 1.42 * r, .0095], [long - 1.36 * r, .0112], [long - .86 * r, .0135], [long - .8 * r, 0]], f.pick(6, 16, 28));
    f.turned('trim', [...steps(-62, 62, f.pick(3, 10, 18)).map(a => [long + r * Math.sin(a * degree) * (a > 0 ? .93 : 1), r * Math.cos(a * degree)]), [long + .87 * r, 0]]);
    f.within(new Matrix4().setPosition(0, 0, long + .868 * r), () => {
      f.turned('metal', [[-.003, 0], [-.003, .0118], [0, .0115], [.0004, .0106], [.0004, 0]]);
      if (!f.q) return;
      for (const x of [-.0055, 0, .0055]) f.line('seal', [[x, -.0055], [x, .0055]], .001, .0006);
      f.line('seal', [[-.006, 0], [.006, 0]], .001, .0006);
    });
    // The gaiter in folds.
    const n = f.pick(3, 14, 28), top = long - 1.4 * r, corner = f.pick(1, 4, 7);
    f.skin('trim', steps(0, 1, n).map(t => {
      const s = (1 - t) ** 1.35, wave = f.q ? .0026 * Math.sin(t * 5 * 2 * Math.PI) * Math.sin(Math.PI * Math.min(1, t * 1.2 + .1)) : 0, w = lerp(.022, .088, s) + wave, d = lerp(.022, .106, s) + wave;
      return rounded(w, d, .011 + .01 * s, corner).map(([x, y]) => v(x, y, lerp(-.012, top, t)));
    }));
    if (f.q) f.stitch(steps(.06, .9, 12).map(t => { const s = (1 - t) ** 1.35; return v(0, -lerp(.022, .106, s) / 2 - .0008 - .0013 * Math.sin(t * 10 * Math.PI) * Math.sin(Math.PI * Math.min(1, t * 1.2 + .1)), lerp(-.012, top, t)); }));
  });
}

function leaf(f, L) {
  const { car, heights, opening, skin, waist, thick, sill, rear, front, top, flank, upper } = L, gap = .0035, z = along => car.door.hinge[1] - along, [pull, high] = car.door.pull;
  const a = y => rear(y) + gap, c = y => front(y) - gap, low = sill.top + .008;
  // The skin and the box behind it.
  f.block({ out: 'body' }, (s, t, u) => { const y = lerp(low, waist, t); return v(lerp(skin - thick + .03, flank(y), u), y, lerp(a(y), c(y), s)); }, { n: [f.pick(1, 2, 4), f.q ? heights : 4], round: .005 });
  f.block({ out: 'seal' }, (s, t, u) => { const y = lerp(low + .012, waist - .02, t); return v(skin - thick + lerp(.034, .018, u), y, lerp(a(y) + .012, c(y) - .012, s)); }, { n: [1, 3], round: .006 });
  // The card inside: a dark shoulder, a light middle and a dark foot with a pocket.
  const card = (material, y0, y1, d, more = {}) => f.block({ out: material }, (s, t, u) => { const y = lerp(y0, y1, t); return v(skin - thick + lerp(.03, d, u), y, lerp(a(y) + .02, c(y) - .02, s)); }, { n: [1, 3], round: .01, ...more });
  card('trim', waist - .125, waist + .006, 0, { round: .016 });
  card('light', .628, waist - .127, .006, { round: .006 });
  card('trim', low + .012, .626, .002, { round: .012 });
  const face = (along, y, d = 0) => facing([skin - thick + d, y, z(along)], v(-1, 0, 0));
  if (f.q) {
    f.stitch([v(skin - thick - .0006, waist - .1, a(waist) + .035), v(skin - thick - .0006, waist - .1, c(waist - .1) - .035)]);
    f.within(face(.5, waist - .126, .003), () => f.tile('metal', .86, .004, .01, .002, .001));
  }
  // The armrest leaves room for fingers round the bar of the pull.
  const rest = soften([[.012, .628], [-.03, .632], [-.054, .652], [-.054, .682], [.012, .685]], [0, .02, .012, .01, 0], f.pick(1, 3, 6));
  f.bar('trim', rest, ([d, y], s) => v(skin - thick + d, y, z(s)), [.17, .3, .6, .88], { edge: .02, bevel: .012, caps: 'trim' });
  if (f.q) f.stitch([v(skin - thick - .0545, .668, z(.2)), v(skin - thick - .0545, .668, z(.85))]);
  const bar = skin - thick - .035;
  for (const s of [-1, 1]) f.tube('trim', [v(skin - thick + .012, high, z(pull + s * .115)), v(bar + .002, high, z(pull + s * .108)), v(bar, high, z(pull + s * .07))], .0118, { fillet: .025 });
  f.tube('metal', [v(bar, high, z(pull - .078)), v(bar, high, z(pull + .078))], .0125, { sides: f.pick(6, 12, 20) });
  if (f.q) {
    // Window switches, the catch, a loudspeaker and the pocket.
    f.within(facing([skin - thick - .03, .6855, z(.24)], Y, v(0, 0, 1)), () => { f.tile('gloss', .038, .09, .006, .006, .0012); for (const y of [-.02, .008]) f.within(new Matrix4().setPosition(0, y, .003), () => f.tile('trim', .026, .02, .006, .003, .002)); });
    f.within(face(.215, .795, .004), () => { f.tile('gloss', .11, .036, .006, .012, .0015); f.within(new Matrix4().setPosition(.004, .001, .009), () => f.tile('metal', .086, .017, .006, .007, .003)); });
    f.within(face(.2, .528, .001), () => { f.turned('metal', [[-.004, 0], [-.004, .073], [.001, .072], [.0016, .069], [-.001, .0665], [-.001, 0]]); f.turned('seal', [[-.003, 0], [-.003, .067], [.0006, .065], [.0022, .03], [.0026, 0]]); });
    f.within(face(.62, .53, -.012), () => { f.tile('trim', .52, .1, .03, .02, .006); f.within(new Matrix4().setPosition(0, .044, .0004), () => f.tile('seal', .48, .008, .004, .003, .0008)); });
    f.within(facing([flank(.835), .835, z(.95)], v(1, .1, 0)), () => { f.tile('seal', .19, .044, .006, .016, .0008); f.within(new Matrix4().setPosition(0, .003, .011), () => { f.tile('body', .18, .024, .012, .011, .004); f.within(new Matrix4().setPosition(0, -.0135, -.003), () => f.tile('metal', .15, .003, .003, .001, .0005)); }); });
    // Strips where the glass goes down.
    for (const [x, material] of [[flank(waist) - .004, 'gloss'], [skin - thick + .02, 'seal']]) f.block({ out: material }, (s, t, u) => v(x + lerp(-.007, .005, t), waist + lerp(-.006, .009, u), lerp(a(waist) + .004, c(waist) - .006, s)), { round: .003 });
  }
  // The frame of the window with its glass.
  const wide = car.door.frame, bow = rim([[rear(waist), waist - .003], opening[2], opening[3], [front(waist), waist - .003]], .07, f.pick(1, 4, 8));
  const section = soften([[-gap, -.004], [-wide, -.006], [-wide, -.016], [-wide + .004, -.052], [-gap - .004, -.056], [-gap, -.03]], .004, f.pick(1, 2, 3));
  f.skin('gloss', bow.map(([pz, y, nz, ny]) => section.map(([d, x]) => v(upper(y) + x, y + d * ny, pz + d * nz))));
  f.block({ out: 'glass' }, (s, t, u) => { const y = lerp(waist - .01, top - .02, t); return v(upper(y) - .014 - .004 * (1 - u), y, lerp(rear(y) + .02, front(y) - .025, s)); }, { n: [1, f.pick(1, 4, 8)] });
  // The mirror on its foot.
  const [mx, my, mz] = car.mirrors.left, oval = soften([[-.105, -.056], [.07, -.062], [.1, -.03], [.095, .05], [-.085, .06], [-.11, .03]], [.03, .03, .03, .035, .035, .03], f.pick(1, 5, 8));
  f.within(facing([mx, my, mz], v(-.12, 0, -1)), () => {
    const cup = (d, deep) => inset(oval, d).map(([x, y]) => v(x, y, -deep)), rings = [[.003, -.004], [0, 0], [0, .02], [.006, .05], [.022, .078], [.042, .092]];
    f.skin((j, i) => 'body', rings.map(([d, deep]) => cup(d, deep)), { caps: ['gloss', 'body'] });
    f.within(new Matrix4().setPosition(0, 0, .0046), () => f.plate('mirror', inset(oval, .008), .003, .0008));
  });
  f.skin('gloss', steps(0, 1, f.pick(1, 4, 6)).map(t => rounded(.09 - .02 * t, .03 - .008 * t, .01, f.pick(1, 3, 5)).map(([p, y]) => v(lerp(flank(waist) - .02, mx - .035, t), lerp(waist - .03, my - .062, ease(t, 0, 1)) + y, lerp(mz - .02, mz + .035, t) + p))));
}

function buckle(f, car) {
  const p = v(...car.belt.buckle), up = v(0, .93, .36).normalize(), foot = v(p.x, car.floor + .06, p.z - .075);
  f.tube('seal', [foot, p.clone().addScaledVector(up, -.115), p.clone().addScaledVector(up, -.05)], .0085, { flat: .6, up: [1, 0, 0], fillet: .04 });
  f.within(facing(p, up, X), () => {
    // X runs across the webbing here, and the slot lies along it.
    const at = z => [rounded(.052, .023, .007, f.pick(1, 3, 6)), z];
    f.skin('trim', [[-.066, .004], [-.06, 0], [-.004, 0], [-.0008, .0012], [0, .0034]].map(([z, d]) => inset(at(z)[0], d).map(([x, y]) => v(x, y, z))));
    f.within(new Matrix4().setPosition(0, .0035, 0), () => f.tile('red', .034, .0095, .008, .003, .001));
    f.within(new Matrix4().setPosition(0, -.0055, .0003), () => f.tile('seal', .036, .0035, .002, .001, 0));
  });
}
// The tongue in the slot, with the bar that the webbing goes round.
function tongue(f, car) {
  const p = v(...car.belt.buckle), up = v(0, .93, .36).normalize();
  f.within(facing(p, up, X), () => f.within(new Matrix4().makeBasis(X, v(0, 0, 1), v(0, -1, 0)).setPosition(0, -.0045, 0), () => {
    f.plate('metal', soften([[-.0125, -.03], [.0125, -.03], [.0125, .008], [.03, .014], [.03, .019], [-.03, .019], [-.03, .014], [-.0125, .008]], .003, 3), .0024, .0006);
    for (const s of [-1, 1]) f.tube('trim', [v(s * .029, .016, -.0012), v(s * .029, .04, -.0012)], .004);
    f.tube('trim', [v(-.029, .04, -.0012), v(.029, .04, -.0012)], .0045);
  }));
}

// The lower end: a boot over the webbing, and a steel tab bolted to a stay on the floor.
function lowerEnd(f, car) {
  const p = v(...car.belt.anchor), along = v(0, car.seat.hip[1] + .08 - p.y, car.seat.hip[2] + .11 - p.z).normalize(), bolt = p.clone().addScaledVector(along, -.058);
  f.within(facing(p, X, along), () => {
    f.within(new Matrix4().setPosition(0, -.006, -.0065), () => f.tile('trim', car.belt.width + .012, .05, .014, .006, .003));
    f.within(new Matrix4().setPosition(0, -.052, -.0015), () => f.tile('metal', .026, .05, .003, .008, .0006));
    if (f.q) f.within(new Matrix4().setPosition(0, -.058, 0), () => f.turned('metal', [[0, 0], [0, .009], [.005, .009], [.0065, .0075], [.0065, 0]], 6));
  });
  f.tube('trim', [bolt.clone().add(v(-.006, .008, .003)), bolt.clone().add(v(-.006, -.02, -.012)), v(bolt.x - .02, car.floor - .004, bolt.z - .02)], .011, { flat: .6, up: [1, 0, 0], fillet: .02 });
}

// The loop on the pillar that the webbing slides through at `belt.guide`.
function guide(f, car, L, open) {
  const p = v(...car.belt.guide), lean = v(0, 1, -.32).normalize(), wall = L.upper(p.y + .05) - .05, half = car.belt.width / 2 + .006;
  f.within(facing(p, v(-1, 0, 0), lean), () => {
    const loop = d => soften([[-half - .008, -.013], [half + .008, -.013], [half + .004, .014], [.016, .05], [-.016, .05], [-half - .004, .014]].map(p => p), [.01, .01, .02, .014, .014, .02], f.pick(1, 4, 7)), slot = f.pick(1, 4, 7);
    const outer = loop(0), hole = soften([[-half, -.0035], [half, -.0035], [half, .0035], [-half, .0035]], .0032, slot);
    // The bar below the slot is round, so that the webbing runs over it.
    f.tube('trim', [v(-half - .004, -.0085, 0), v(half + .004, -.0085, 0)], .0058, { fillet: 0 });
    for (const s of [-1, 1]) f.tube('trim', [v(s * (half + .004), -.0085, 0), v(s * (half + .004), .012, 0), v(s * .008, .05, 0)], .0052, { fillet: .012 });
    f.within(new Matrix4().setPosition(0, 0, .003), () => f.plate('trim', soften([[-half - .002, .0065], [half + .002, .0065], [half - .002, .016], [.018, .052], [-.018, .052], [-half + .002, .016]], .006, slot), .006, .002));
    f.within(new Matrix4().setPosition(0, .043, 0), () => { f.turned('trim', [[-(wall - p.x) - .012, 0], [-(wall - p.x) - .012, .016], [.004, .0155], [.0075, .013], [.0085, .008], [.0085, 0]]); });
  });
  if (open) f.tube('section', [v(L.half + .05, L.waist - .02, p.z - .1), v(L.half + .05, p.y - .02, p.z - .075), v(p.x + .02, p.y + .045, p.z - .014)], .012, { fillet: .05 });
}

// `car` is a record of measures or the options of one. The people sit where
// `hipOf(car)` says; `moveCar` sets everything that moves.
export function createCar(car, options = {}) {
  car = readCar(car);
  const { level = 'live', colors = {}, shell = 'cell' } = options;
  expectOptions(options, ['level', 'colors', 'shell'], 'option for a car');
  if (!DETAIL[level]) throw RangeError('Unknown level ' + level);
  if (!['cell', 'open'].includes(shell)) throw RangeError('Expected shell cell or open');
  const materials = paint(colors), k = hand(car), L = lines(car), open = shell === 'open', root = new Group(), side = new Matrix4().makeScale(k, 1, 1);
  root.name = 'Car';
  // Parts are drawn where they stand and then moved to their own origin.
  const part = (name, origin, draw, parent = root, mirrored = true) => {
    const f = forge(level, mirrored ? side : new Matrix4());
    draw(f);
    const own = v(...origin), group = f.done(materials, name), from = parent === root ? v() : parent.userData.origin;
    for (const mesh of group.children) mesh.geometry.translate(-own.x, -own.y, -own.z);
    group.position.copy(own).sub(from);
    group.userData.origin = own;
    parent.add(group);
    return group;
  };
  const fixed = part('shell', [0, 0, 0], f => { bodywork(f, L, open); dashboard(f, L); middle(f, L); rails(f, car); lowerEnd(f, car); });
  const hip = hipOf(car), seat = part('seat', hip, f => cushion(f, car, hip));
  part('seat_back', backOf(car, hip).hinge.toArray(), f => backrest(f, car, hip), seat);
  // The column is drawn as the driver sees it, about the middle of the rim.
  const pillar = forge(level, new Matrix4()), wheel = forge(level, new Matrix4());
  column(pillar); steering(wheel, car);
  const stem = pillar.done(materials, 'column');
  stem.add(wheel.done(materials, 'rim'));
  root.add(stem);
  for (const name of ['gas', 'brake', 'clutch']) part(name, [car.pedals[name].at[0], ...car.pedals[name].pivot], f => pedal(f, car, name), root, false);
  part('gear', [k * car.gear.foot[0], car.gear.foot[1], car.gear.foot[2]], f => lever(f, car));
  if (!open) part('door', [k * car.door.hinge[0], 0, car.door.hinge[1]], f => leaf(f, L));
  const [bx, by, bz] = car.belt.buckle, catcher = part('buckle', [k * bx, by, bz], f => buckle(f, car));
  if (level !== 'crowd') part('tongue', [k * bx, by, bz], f => tongue(f, car), catcher).visible = false;
  const [gx, gy, gz] = car.belt.guide;
  part('guide', [k * gx, gy, gz], f => guide(f, car, L, open));
  root.traverse(o => { if (o.material === materials.glass) { o.castShadow = false; o.renderOrder = 2; } });
  const grain = level === 'crowd' || level === 'live' ? [] : addGrain(materials);
  Object.assign(root.userData, { car, setting: { ...plain }, materials, dispose() {
    root.traverse(o => o.geometry?.dispose()); Object.values(materials).forEach(m => m.dispose()); grain.forEach(t => t.dispose());
  } });
  fixed.matrixAutoUpdate = true;
  moveCar(root, { setting: {}, steer: 0 });
  return root;
}

// The rails that the seat slides on, bolted to the floor.
function rails(f, car) {
  const [from, to] = car.seat.slide;
  for (const k of [-1, 1]) {
    f.bar('trim', soften([[-.021, 0], [-.021, .02], [-.0145, .02], [-.0145, .008], [.0145, .008], [.0145, .02], [.021, .02], [.021, 0]], .002, 1), ([x, y], z) => v(k * .195 + x, car.floor - .003 + y, z), [from - .1, to + .24]);
    if (f.q) for (const z of [from - .085, to + .225]) f.within(facing([k * .195, car.floor + .006, z], Y, v(0, 0, 1)), () => f.turned('metal', [[-.004, 0], [-.004, .0085], [.005, .0085], [.007, .007], [.007, 0]], 6));
  }
}

const turn = new Quaternion();
// Sets what `state` names and leaves the rest: { position, quaternion, setting:
// { slide, lift, back, reach, rise }, steer in radians, pedals: { gas, brake,
// clutch } from 0 to 1, gear: the place of the knob, door in degrees, buckled }.
export function moveCar(root, state) {
  const { car, setting } = root.userData, part = name => root.getObjectByName(name), k = hand(car);
  if (state.position) root.position.copy(state.position);
  if (state.quaternion) root.quaternion.copy(state.quaternion);
  if (state.setting) {
    expectOptions(state.setting, Object.keys(plain), 'setting of a car');
    Object.assign(setting, state.setting);
    part('seat').position.set(...hipOf(car, setting));
    part('seat_back').rotation.x = -setting.back * degree;
    const { at, out, up } = rimOf(car, setting);
    part('column').position.set(...at);
    part('column').quaternion.setFromRotationMatrix(facing(at, v(...out), v(...up)));
  }
  if (state.steer !== undefined) part('rim').rotation.z = -state.steer;
  if (state.pedals) {
    expectOptions(state.pedals, ['gas', 'brake', 'clutch'], 'pedal of a car');
    for (const [name, press] of Object.entries(state.pedals)) if (press !== undefined) part(name).rotation.x = pedalAt(car, name, press).turn;
  }
  if (state.gear) {
    const lever = part('gear'), rest = v(...car.gear.at).sub(v(...car.gear.foot)), to = v(...state.gear).sub(lever.position);
    rest.x *= k;
    lever.scale.setScalar(to.length() / rest.length());
    lever.quaternion.copy(turn.setFromUnitVectors(rest.normalize(), to.normalize()));
  }
  if (state.door !== undefined && part('door')) part('door').rotation.y = -k * state.door * degree;
  if (state.buckled !== undefined && part('tongue')) part('tongue').visible = !!state.buckled;
}
