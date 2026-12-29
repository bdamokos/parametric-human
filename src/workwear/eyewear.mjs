// Safety glasses: one curved polycarbonate lens that wraps round to the
// temples, a soft nose bridge and flat arms that go back over the ears.
import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';
import { part, sorted, tau } from '../accessories/kit.mjs';
import { mount, roundedBox, shell, slab } from './headgear.mjs';

const { abs, cos, hypot, max, min, sign, sin, sqrt, PI } = Math, { clamp, lerp, smoothstep } = MathUtils;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const range = (from, to, steps) => Array.from({ length: steps + 1 }, (_, i) => lerp(from, to, i / steps));
// The larger of two values, eased over `k` where they meet.
const softMax = (a, b, k) => max(a, b) + max(k - abs(a - b), 0) ** 2 / (4 * k);

const tints = {
  clear: { edge: '#a9c9cc', edges: .5 },
  amber: { edge: '#c97a10', edges: .72, tint: '#f0a21c', opacity: .4 },
  smoke: { edge: '#22272b', edges: .85, tint: '#23282c', opacity: .72 },
};

const safetyGlasses = part('safety_glasses', ['head'], function* ({ local, surfaces, options, finish }) {
  const look = tints[options.lens ?? 'clear'];
  if (!look) throw new RangeError('Unknown safety lens: ' + options.lens);
  const color = options.color ?? '#23272c', eye = local('eye_l').lerp(local('eye_r'), .5), y0 = eye.y;
  const skin = surfaces.filter(s => s.material === 'Human_skin');
  const near = p => p.y > y0 - 60 && p.y < y0 + 45;
  const ahead = yield* sorted(surfaces, ['x', 'y', 'z'], p => near(p) && p.z > eye.z - 50);
  yield;
  const across = yield* sorted(skin.slice(0, 1), ['z', 'y', 'x'], near);
  yield;
  const front = (x, y) => max(...ahead(x, y0 + y), ...ahead(-x, y0 + y));
  // The side of the skull: the innermost crossing, so without the ear.
  const skull = (z, y) => max(...[1, -1].map(s => min(...across(z, y).map(x => s * x).filter(x => x > 40))).filter(Number.isFinite), 0);
  const hinge = 13, tailZ = eye.z - 44;
  const wide = max(...[-4, 4, hinge, 18].flatMap(y => [0, 8, 16].map(z => skull(tailZ + z, y0 + y)))) + 3.4;
  const n = 2.45, deep = 70;
  // The inner face: `a` runs from the wearer's right (-1) to the left (1).
  let ahead0 = 0;
  const plan = (a, y, out = 0) => {
    const t = a * PI / 2, s = abs(sin(t)), c = max(0, cos(t)), k = (s ** n + c ** n) ** (-1 / n);
    const lean = -.0042 * (y - 4) ** 2 + .05 * y;
    const x = wide * s * k, z = deep * c * k, nx = (x / wide) ** (n - 1) / wide, nz = (z / deep) ** (n - 1) / deep, d = hypot(nx, nz);
    return v(sign(a) * (x + (nx / d) * (lean + out)), y0 + y, tailZ + ahead0 + z + (nz / d) * (lean + out));
  };
  const apex = -5.5, notch = x => apex - 23 * (abs(x) / 17.5) ** 1.75;
  const limits = a => {
    const s = abs(a), x = abs(plan(a, 0).x), end = sqrt(max(0, 1 - max(0, (s - .9) / .1) ** 2.4));
    const high = 19.5 - 3 * smoothstep(s, .35, 1) - .9 * (1 - smoothstep(x, 0, 16)), low = softMax(-27 + 20 * smoothstep(s, .5, 1) ** 1.2, notch(x), 5);
    const middle = hinge - 3;
    return [lerp(middle, low, .08 + .92 * end), lerp(middle, high, .08 + .92 * end)];
  };
  // Move the lens out until the brows, lashes and cheeks are clear of it.
  let need = 0;
  for (const a of range(0, .8, 32)) {
    const [low, high] = limits(a);
    for (const t of range(0, 1, 8)) {
      const p = plan(a, lerp(low, high, t)), z = front(p.x, p.y - y0);
      if (Number.isFinite(z)) need = max(need, z + 2.6 - p.z);
    }
    if (a % .2 < .01) yield;
  }
  // The arms start where the lens ends.
  ahead0 = need;
  const thick = 2.2, columns = [...range(-1, -.86, 10), ...range(-.84, -.24, 26), ...range(-.225, .225, 40), ...range(.24, .84, 26), ...range(.86, 1, 10)];
  const heights = range(0, 1, 8);
  // One loop down the outside, round the lower edge, up the inside and over.
  const loop = [...heights.toReversed().map(t => [t, thick]), [0, thick * .85, -.35], [0, thick * .5, -.5], [0, thick * .15, -.35],
    ...heights.map(t => [t, 0]), [1, thick * .15, .35], [1, thick * .5, .5], [1, thick * .85, .35]];
  const at = (k, [t, out, by = 0]) => {
    const a = columns[k], [low, high] = limits(a);
    return plan(a, lerp(low, high, t) + by, out);
  };
  const lens = shell(loop.length, columns.length, (i, k) => at(k, loop[i]));
  yield;
  // The cut edge catches the light and gathers the colour of the lens.
  const bead = [];
  for (const top of [0, 1]) {
    const section = [[top, thick + .06, 0], [top, thick * .85, .4], [top, thick * .5, .56], [top, thick * .15, .4], [top, -.06, 0], [top, thick * .5, -.7]]
      .map(([t, out, by]) => [t, out, top ? by : -by]);
    bead.push(shell(section.length, columns.length, (i, k) => at(k, section[i])));
  }
  const glass = { kind: 'lens', transparent: true, depthWrite: false };
  if (look.tint) finish('tint', look.tint, [lens.clone()], 0, .3, { ...glass, opacity: look.opacity }).castShadow = false;
  finish('lens', '#f4fbfd', [lens], .92, .035, { ...glass, opacity: look.tint ? .14 : .2 }).castShadow = false;
  finish('lens_edge', look.edge, bead, .1, .12, { ...glass, opacity: look.edges }).castShadow = false;
  yield;

  // A soft bridge along the notch, with a pad down each side of the nose.
  const saddle = range(-1, 1, 36).map(s => {
    const x = 15.2 * sign(s) * abs(s) ** 1.1;
    let a = 0, b = .5;
    for (let i = 0; i < 18; i++) if (plan((a + b) / 2, 0).x < abs(x)) a = (a + b) / 2; else b = (a + b) / 2;
    a *= sign(x) || 1;
    return { s, a, x, y: limits(a)[0] };
  });
  const bridge = shell(12, saddle.length + 2, (i, k) => {
    const { s, a, x, y } = saddle[clamp(k - 1, 0, saddle.length - 1)], end = k === 0 || k === saddle.length + 1 ? 0 : 1, t = tau * i / 12;
    // Into the notch, towards the nose.
    const slope = 23 * 1.75 / 17.5 * (abs(x) / 17.5) ** .75 * sign(x), d = hypot(slope, 1), inward = [-slope / d, -1 / d];
    const p = plan(a, y, thick * .5), flare = smoothstep(abs(s), .15, .75);
    const c = max(-.75, cos(t)), depth = lerp(2.2, 4.8, flare), back = lerp(1, 3.4, flare);
    p.x += end * inward[0] * 1.5 * sin(t);
    p.y += end * inward[1] * 1.5 * sin(t);
    p.z += end * (c * depth) - back;
    // Rest on the nose, not in it.
    p.z = max(p.z, ...[-1, 0, 1].map(d => front(p.x + d, p.y - y0) + .7).filter(Number.isFinite));
    return p;
  });
  finish('nose_bridge', color, [bridge], 0, .7);

  // The arms: broad and flat at the hinge, slim over the ear and down behind.
  const ears = skin[0].vertices.filter(p => p.z < 26 && p.z > -45 && p.y < y0 + 28 && p.y > y0 - 50 && abs(p.x) > skull(p.z, p.y) + 2.5);
  const top = min(y0 + 24, ears.reduce((y, p) => max(y, p.y), y0 + 6)), back = ears.reduce((z, p) => min(z, p.z), -16);
  const start = plan(.93, hinge - 3, thick + .9), level = top + 2.6, corner = min(-14, back + 4);
  const way = [start, v(0, lerp(start.y, level, .5), lerp(start.z, corner, .4)), v(0, level, lerp(start.z, corner, .78)), v(0, level - .8, corner + 3), v(0, level - 9, corner - 8), v(0, level - 27, corner - 18)];
  const drawn = new CatmullRomCurve3(way, false, 'centripetal'), stations = range(0, 1, 40).map(t => drawn.getPoint(t));
  const half = t => lerp(6.4, 2.5, smoothstep(t, .02, .62)) + 1.1 * smoothstep(t, .8, .95), gauge = t => lerp(1.7, 1.25, smoothstep(t, 0, .6));
  let side = stations.map((p, i) => max(...[-1, 0, 1].map(k => skull(p.z, p.y + k * half(i / 40)))) + gauge(i / 40) + .7);
  side = side.map((_, i) => max(...side.slice(max(0, i - 2), i + 3)));
  // Straight from the hinge to the widest place, level past it, then along the skull.
  const slopes = side.slice(4, 26).map((x, i) => (x - start.x) / (i + 4)), splay = max(0, ...slopes), widest = 4 + max(0, slopes.indexOf(splay));
  side = side.map((x, i) => i <= 26 ? max(start.x + splay * min(i, widest), i > min(20, widest) ? x : 0) : x);
  for (let i = 27; i <= 40; i++) side[i] = max(side[i], side[i - 1] - 1.8);
  stations.forEach((p, i) => { p.x = i ? side[i] : start.x; });
  const arms = [], pins = [];
  for (const s of [-1, 1]) {
    const rows = [0, ...stations.keys(), 40];
    arms.push(shell(16, rows.length, (i, k) => {
      const at = rows[k], t = at / 40, p = stations[at].clone(), tangent = stations[min(40, at + 1)].clone().sub(stations[max(0, at - 1)]).normalize();
      const out = v(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize(), up = out.clone().cross(tangent), a = tau * i / 16;
      const end = k === 0 || k === rows.length - 1 ? 0 : k === 1 || k === rows.length - 2 ? .8 : 1, square = u => sign(u) * abs(u) ** .5;
      p.addScaledVector(out, end * gauge(t) * square(cos(a))).addScaledVector(up, end * half(t) * square(sin(a)));
      p.x *= s;
      return p;
    }));
    // A moulded clip holds the end of the lens to the arm.
    const lead = plan(s * .93, hinge - 3, thick), ahead = plan(s * .8, hinge - 3, thick), out = lead.clone().sub(plan(s * .93, hinge - 3, 0));
    const place = mount(lead, ahead.sub(lead).multiplyScalar(s), out);
    arms.push(slab(roundedBox(17, 13.5, 3.6), 2.6, 1, (x, y, z) => place(x + s * 1.5, y, z), -3.4));
    pins.push(slab(range(0, tau, 16).slice(0, 16).map(a => [1.7 * cos(a), 1.7 * sin(a)]), 3, .3, (x, y, z) => place(x - s * 2, y, z), 2));
  }
  finish('arms', color, arms, 0, .42);
  finish('pins', '#9aa0a6', pins, .8, .35);
}, { measure: (socket, material) => /^Human_(skin|brows|lashes|brow_fibres|lash_fibres)$/.test(material), options: ['lens'] });

export const eyewear = { safety_glasses: safetyGlasses };
