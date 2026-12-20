import { CatmullRomCurve3, Color, MathUtils, Vector3 } from 'three';
import { skinBlender } from '../garment.mjs';
import { neckline } from './shirt-collars.mjs';

const { sin, cos, PI } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const bell = x => Math.exp(-x * x);
const sample = (steps, at) => Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
const nickel = new Color('#77736c');

// Cross sections run from the seam inside the hood, under the fold, then
// up the visible face to the turned edge of the casing. Distances in mm.
function pattern(ctx) {
  const { neck, shoulder, back, front } = ctx;
  const cut = neckline(ctx), width = clamp(.70 * shoulder.x, .116, .132);
  const seam = degrees => cut(degrees * PI / 180, .002, .001);

  // The knit lies almost flat at centre front. Spread the two layers
  // apart gradually as the edge climbs the collarbone on either side.
  function throat(degrees, drop, rise, fullness) {
    const base = seam(degrees);
    function onChest(t, lift) {
      const y = base.y + .001 * lerp(-drop, rise, t);
      const h = Math.min(y, base.y - .008);
      const p = front(base.x, h, 0);
      // Above the cut a ray can hit the lining. Continue the chest
      // slope up to the seam instead.
      p.z = Math.max(base.z, p.z - (y - h) * .52) + .001 * lift * fullness;
      p.y = y;
      return p;
    }
    const hem = Math.min(.60, 16 / (drop + rise));
    return [base, onChest(.72, 2), onChest(.82, 5), onChest(.63, 6),
      onChest(.35, 4), onChest(.09, 3), onChest(0, 5), onChest(.08, 9),
      onChest(.23, 11), onChest(1 - hem, 12), onChest(1 - .5 * hem, 13),
      onChest(1, 13), onChest(1.045, 10.5), onChest(.92, 9)];
  }

  // Pull the lower fold out over the shoulder, letting the loose edge
  // turn back towards the neck. The inner fold supports the casing.
  function shoulderFold(degrees, height, spread) {
    const a = degrees * PI / 180, base = seam(degrees);
    // Locate the underside of the turn on this particular yoke. The
    // same reach across a sloping shoulder can require twice the drop.
    const reach = Math.abs(base.x) + .040 * spread * Math.abs(sin(a));
    let low = 0, high = .075;
    for (let i = 0; i < 7; i++) {
      const d = (low + high) / 2;
      if (Math.abs(cut(a, d, 0).x) < reach) low = d;
      else high = d;
    }
    const shell = cut(a, (low + high) / 2, 0);
    const slope = clamp((base.y + .006 * height - shell.y - .0045) / .040, .27, .87);
    return [[0, 0], [2, 10], [9, 15], [16, 11], [21, 7], [33, 5],
      [40, 6], [45, 13], [44, 21], [38, 26], [32, 32], [25, 36],
      [21, 35], [20, 29]].map(([d, h]) => new Vector3(
      base.x + sin(a) * d * spread * .001,
      base.y + (height * h - slope * d) * .001,
      base.z + cos(a) * d * spread * .001));
  }

  function wing(s) {
    const base = seam(112 * s);
    return [[0, 0, 0], [3, 10, 4], [9, 14, 11], [17, 5, 15], [27, -10, 16],
      [41, -37, 22], [47, -47, 25], [57, -41, 35], [59, -23, 39],
      [54, -7, 39], [48, 4, 38], [42, 12, 35], [38, 12, 32], [35, 6, 28]]
      .map(([dx, dy, dz]) => new Vector3(base.x + s * dx * .001,
        base.y + dy * .001, base.z - dz * .001));
  }

  function crown(degrees, span, drop, depth, opening) {
    const base = seam(degrees), x = span * width;
    const turn = (t, h, z) => new Vector3(lerp(base.x, x, t), base.y + .001 * h,
      base.z - .001 * z);
    const fall = (scale, d, z) => back(x * scale + .007 * d / drop,
      neck.y - .001 * d, .001 * z);
    return [base, turn(.1, 12, 6), turn(.22, 16, 15), fall(.72, .12 * drop, 12),
      fall(.9, .53 * drop, 9), fall(.91, drop - 9, 8), fall(.93, drop, 14),
      fall(.96, drop - 5, 23), fall(1, .63 * drop + .37 * opening, depth),
      fall(1.01, opening + 19, depth - 13), fall(.99, opening + 10, depth - 10),
      fall(.96, opening, depth - 6), fall(.943, opening - 1, depth - 9),
      fall(.932, opening + 4, depth - 13)];
  }

  function side(s) {
    const left = s > 0;
    return [
      throat(10 * s, left ? 24 : 21, left ? 3 : 7, .77),
      throat(24 * s, left ? 28 : 22, left ? 11 : 13, 1),
      throat(44 * s, left ? 28 : 23, left ? 21 : 16, left ? 1.22 : 1.43),
      shoulderFold(68 * s, left ? .88 : 1.07, .84),
      shoulderFold(85 * s, left ? .90 : .78, .94),
      shoulderFold(98 * s, left ? 1.04 : .97, .99),
      wing(s),
      crown(126 * s, .84 * s, left ? 90 : 102, left ? 54 : 60, left ? 3 : 10),
      crown(143 * s, .64 * s, left ? 146 : 156, left ? 51 : 58, left ? 35 : 21),
      crown(162 * s, .36 * s, left ? 178 : 171, left ? 59 : 44, left ? 52 : 32),
    ];
  }
  return [crown(180, 0, 189, 47, 43), ...side(-1).reverse(), throat(-2, 23, -1, .61), ...side(1)];
}

// The weight of the crown puts the outside layer on the bias. One long
// crease runs down from the shoulder. A shorter one breaks into the seam.
function settle(p, v, neck) {
  const h = neck.y - p.y, x = p.x;
  const outside = smoothstep(v, .46, .58) * smoothstep(neck.z - p.z, .035, .072);
  const drag = h - .095 + .54 * x + 3.2 * x * x;
  const tuck = h - .13 - .13 * x + 5.2 * x * x;
  const long = (.008 * bell(drag / .023) - .006 * bell((drag + .024) / .017))
    * bell((x - .019) / .092);
  const short = (.007 * bell(tuck / .019) - .004 * bell((tuck - .023) / .015))
    * bell((x + .053) / .046);
  p.z -= outside * (long + short);
  return p;
}

function layout({ level, simple }) {
  const fine = !level && !simple, step = fine ? 3 : 2;
  return { fine, step, cols: fine ? 110 : 66, rows: 13 * step };
}

export function hoodie(ctx) {
  const { grid, band, main, trim } = ctx;
  const { fine, step, cols, rows } = layout(ctx);
  const sections = pattern(ctx).map(points => new CatmullRomCurve3(points));
  const courses = sample(rows, v => new CatmullRomCurve3(sections.map(c => c.getPoint(v)), true));
  const surface = (u, v) => settle(courses[Math.round(v * rows)].getPoint(u), v, ctx.neck);
  const edging = main.clone().lerp(trim, .54);
  grid(cols, rows, surface, (_, v) => v < .46 ? edging : main);
  band(sample(cols, u => surface(u, 9 / 13)), .00057, edging);
  band(sample(5 * step, t => surface(0, (6 + t * 5) / 13)), .00082, edging);

  for (const side of [-1, 1]) {
    const u = .5 + side * 2 / sections.length, v = 10 / 13;
    const eye = surface(u, v);
    const across = surface(u + 1 / cols, v).sub(surface(u - 1 / cols, v)).normalize();
    const up = surface(u, v + 1 / rows).sub(surface(u, v - 1 / rows)).projectOnPlane(across).normalize();
    const fold = surface(u + side * .01, 7 / 13);
    drawstring(ctx, fine, side, eye, across, up, fold);
  }
}

// Measure the knit along the casing, then down each column and around
// the turn. Projecting the yarn onto a plane flattens it at one shoulder.
function hoodGrain({ position, uv }, { cols, rows }) {
  const a = new Vector3(), b = new Vector3(), stride = cols + 1;
  const length = (i, j) => a.fromBufferAttribute(position, i)
    .distanceTo(b.fromBufferAttribute(position, j)) / .064;
  let u = 0;
  for (let i = 0; i <= cols; i++) {
    const edge = rows * stride + i;
    if (i) u += length(edge - 1, edge);
    let v = 0;
    for (let k = edge; k >= 0; k -= stride) {
      if (k < edge) v -= length(k, k + stride);
      uv.setXY(k, u, v);
    }
  }
}

// On a lifted shoulder the two faces of a fold must move together.
// Average the transferred weights in space, including the turned edge
// and its stitching. Keep the centre front and the free cords separate.
export function fitHood({ geometry }, ctx) {
  const { neck } = ctx;
  hoodGrain(geometry.attributes, layout(ctx));
  const { position, skinWeight, skinIndex } = geometry.attributes;
  const blend = skinBlender(geometry.attributes), patch = [];
  const radius = .019;
  for (let i = 0; i < position.count; i++) {
    const p = new Vector3().fromBufferAttribute(position, i);
    if (Math.abs(p.x) > .052 && p.y > neck.y - .115) patch.push({ i, p });
  }
  patch.sort((a, b) => a.p.x - b.p.x);
  let start = 0;
  for (const point of patch) {
    const { i, p } = point;
    const t = smoothstep(Math.abs(p.x), .052, .073) * smoothstep(p.y - neck.y, -.115, -.083);
    if (!t) continue;
    while (patch[start].p.x < p.x - radius) start++;
    const neighbours = [];
    let sum = 0;
    for (let j = start; j < patch.length && patch[j].p.x <= p.x + radius; j++) {
      const d = p.distanceToSquared(patch[j].p) / (radius * radius);
      if (d >= 1) continue;
      const w = (1 - d) ** 2;
      sum += w;
      neighbours.push([patch[j].i, t * w]);
    }
    neighbours.push([i, sum * (1 - t)]);
    point.skin = blend(neighbours);
  }
  for (const { i, skin } of patch) {
    if (!skin) continue;
    for (let j = 0; j < 4; j++) {
      skinIndex.setComponent(i, j, skin[j]?.[0] ?? 0);
      skinWeight.setComponent(i, j, skin[j]?.[1] ?? 0);
    }
  }
}

// Seat a rolled flange flush in the casing, then curve the braid over
// the lower lip and down onto the front panel. The final length of each
// cord is turned into a closed metal end by band().
function drawstring({ grid, band, front, main }, fine, side, eye, across, up, fold) {
  const normal = across.clone().cross(up);
  const rim = [[3, -1.6], [4.1, -.8], [4.65, .25], [4.45, .97], [3.8, 1.36],
    [2.98, 1.28], [2.52, .94], [2.46, .11], [2.46, -1.66]];
  grid(fine ? 24 : 12, rim.length - 1, (u, v) => {
    const [r, h] = rim[Math.round(v * (rim.length - 1))], a = 2 * PI * u;
    return eye.clone().addScaledVector(across, .001 * r * cos(a))
      .addScaledVector(up, .001 * r * sin(a)).addScaledVector(normal, .001 * h);
  }, (_, v) => nickel.clone().multiplyScalar(v > .76 ? .36 : v < .3 ? .71 : 1), { metalness: .82 });

  const distance = side > 0 ? .164 : .147;
  const bend = eye.clone().addScaledVector(normal, .0045);
  const exit = eye.clone().addScaledVector(normal, .008).addScaledVector(up, -.0026);
  const lace = t => {
    const drift = side > 0 ? .012 * t + .003 * sin(4.5 * t)
      : -.009 * sin(3.55 * t) - .009 * t;
    const x = exit.x + drift, y = exit.y - distance * t;
    const p = front(x, y, .0052 + .001 * t);
    // Reserve room for the inward swing over the convex chest. The
    // pinned end stays fixed while the ferrule can cross the grain.
    const swing = distance * .23 * t * t * (1.6 - .6 * t);
    p.z = Math.max(p.z, front(x - side * swing, y, .0055).z);
    // The lower turn of the hood projects beyond the eyelet, especially
    // on a steep chest. Use it as the last support before the free fall.
    const run = clamp((exit.y - p.y) / (exit.y - fold.y), 0, 1);
    const support = Math.max(exit.z, fold.z + .0055);
    const slack = lerp(exit.z, support, run * (2 - run)) - .004 * t - p.z;
    p.z += .5 * (slack + Math.hypot(slack, .006));
    return p;
  };
  const path = [eye, bend, exit, ...sample(fine ? 21 : 12, t => lace(.034 + .876 * t)), lace(1)];
  band(path, .00214, main.clone().multiplyScalar(1.13), nickel);
}
