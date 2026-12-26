// The navel: a rim of skin round a cup with the stump of the cord on its floor.
// The skin of the middle of the belly is laid along one profile that runs from
// the belly over the rim and down the wall to the floor. The profile may turn
// back under itself, so a fold can hang over the opening. Applied to the skin as
// it is drawn, after subdivision, so it adds no target and no texture.
//
// Sizes follow measurements of adults: 23 by 21 mm across the rim (Yu et al. 2016,
// Ann Plast Surg 76:346) and 15 mm deep, deeper and lower with more weight
// (Delpierre et al. 2012, Ann Chir Plast Esthet 57:14).
import { Color, MathUtils, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { fittedPositions } from './garment.mjs';
import { plain } from './geometry.mjs';
import { finite } from './math.mjs';

const { abs, atan2, cos, exp, hypot, max, min, PI, sin, sqrt } = Math, { lerp, smoothstep } = MathUtils;
const { ranges } = contract.navel;
// Every base has the same UV layout, with the navel here. Its rings of vertices are taller than wide.
const AT = [.3805, .4363], TALL = 1.45;
// Rings of the profile, this many millimetres of the resting skin apart.
// Round them the faces grow evenly to the size that they have on the belly.
const STEP = 3, RINGS = 8, WIDE = 45;

// What most people have: a round opening under a slight fold, a little upright in women.
const USUAL = { female: { aspect: .25, hood: .4 }, male: { aspect: -.1, hood: .4 } };

/** `{ size: .3 }` checked and completed. `false` keeps the smooth belly of the base. */
export function readNavel(value = {}, sex) {
  if (value === false) return null;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected navel as an object of traits, or false');
  const traits = { ...Object.fromEntries(Object.keys(ranges).map(name => [name, 0])), ...USUAL[sex] };
  for (const [name, v] of Object.entries(value)) {
    if (!Object.hasOwn(ranges, name)) throw new RangeError('Unknown navel trait ' + name + ', not one of ' + Object.keys(ranges).join(', '));
    const [low, high] = ranges[name];
    if (finite(v, 'navel.' + name) < low || v > high) throw new RangeError('Expected navel.' + name + ' from ' + low + ' to ' + high);
    traits[name] = v;
  }
  return traits;
}

/** Traits to millimetres, on a body with this much fat (0 to 1) and slack skin (0 to 1). */
export function navelShape({ size, aspect, depth, button, hood, bar, height, turn }, { fat = 0, slack = 0 } = {}) {
  const across = 14.5 * 1.38 ** size * (1 + .12 * fat), ratio = 3.4 ** (aspect - .25 * slack * (1 - abs(aspect)));
  return {
    a: .5 * across * ratio ** (ratio > 1 ? -.62 : -.24), b: .5 * across * ratio ** (ratio > 1 ? .36 : .95),
    depth: (11 + 6 * fat) * 1.75 ** depth, button, hood: max(-1, min(1, hood + .3 * slack)), bar,
    // The skin sinks towards the opening from two centimetres away, and fat stands up round it.
    dish: (3.4 + 2.6 * fat) * (1 - .78 * smoothstep(button, .34, .94)), rim: .25 + .9 * fat + .4 * slack,
    // Down on heavy and older bodies.
    shift: 12 * height - 5 * fat - 4 * slack,
    // The groove in the middle of a lean belly, above the navel.
    groove: 1.1 * max(0, 1 - 1.6 * fat), turn: turn * PI / 9,
  };
}

const bump = (x, at, size) => exp(-.5 * ((x - at) / size) ** 2);
// How much wider than tall, from 0 when round to 1 for a slit across.
const slit = ({ a, b }) => smoothstep(a / b, 1.1, 2.3), shut = ({ a, b }) => smoothstep(a / b, 1.4, 2.4), mostCover = shape => min(11, lerp(lerp(.5, 1.1, smoothstep(shape.a / shape.b, .4, .9)), 1.8, slit(shape)) * shape.b);
// How deep the furrow is that a wide opening lies in under its fold, in millimetres.
// The fold over a wide opening always closes a good part of it.
const foldOf = shape => (shape.hood < 0 ? -1 : 1) * max(abs(shape.hood), .68 * slit(shape));
const furrowOf = shape => 3.6 * max(.76 * slit(shape), .8 * shape.bar) * abs(foldOf(shape)) * (1 - shape.button);

// How far the middle of a slit is raised, so that the edge of its fold ends in its corners, and is not a step below them.
const raiseOf = shape => (shape.hood < 0 ? -1 : 1) * slit(shape) * max(0, .92 * abs(foldOf(shape)) * mostCover(shape) - shape.b) * (1 - shape.button);

// The opening as a distance from its middle in the direction f, in millimetres.
function outline({ a, b, bar, hood }, f) {
  // Under a fold the lower edge is a full curve from corner to corner, but a slit closes slowly towards its ends.
  const n = 2 + .7 * bar + lerp(min(1, 2 * abs(hood)), -.35, smoothstep(a / b, 1.1, 2.3)) * smoothstep((hood < 0 ? 1 : -1) * sin(f), 0, .6), oval = 1 / (abs(cos(f) / (a * (1 - .3 * bar))) ** n + abs(sin(f) / b) ** n) ** (1 / n);
  if (!bar) return oval;
  // A T: one flat arch over the upright cleft, which narrows quickly below its arms.
  const up = (hood < 0 ? -1 : 1) * sin(f), arm = (a + 5) * bar;
  const top = arm / (abs(cos(f)) ** 2.3 + abs(up * arm / (.3 * b)) ** 2.3) ** (1 / 2.3), arch = up > 0 ? top : arm * bump(Math.asin(-up), 0, .3);
  return (((1 - .75 * bar * smoothstep(up, -.1, .3)) * oval) ** 2.5 + arch ** 2.5) ** .4;
}

// The rings of the profile at an angle on the resting skin: [to the side, up, out], in millimetres,
// and the light that is lost there, from 0 to 1.
// `ring` is the distance between them on a body of this size.
function rings(shape, angle, ring, seed) {
  // The skin comes in evenly from all round, so the part above a wide opening spreads over its
  // whole width: the angle on the resting skin is that along the ellipse, not that from its middle.
  const { a, b, depth, button: p, hood, rim } = shape, C = cos(angle), S = sin(angle), mean = .5 * (a + b), X = lerp(a, mean, p) * C, Y = lerp(b, mean, p) * S / TALL;
  const f = atan2(Y, X), c = cos(f), s = sin(f), g = atan2(s / b, c / a), calm = 1 - .65 * slit(shape), A = outline(shape, f) * lerp(.86, 1, max(slit(shape), p)) * (1 + calm * (.1 * cos(g + 1.9 * seed) + .05 * cos(2 * g + seed) + .02 * cos(3 * g + 2.7 * seed))), free = ring / hypot(C, S / TALL), end = RINGS * free;
  const across = slit(shape), up = hood < 0 ? -1 : 1, above = r => smoothstep(up * s * r / (b + .3 * r), -.35, .8);
  const cover = abs(foldOf(shape)) * mostCover(shape) * (1 + .25 * shape.bar), over = above(A), low = smoothstep(-up * s, -.5, .9);
  // Folds of the scar run up the walls from the floor.
  const plump = smoothstep(a / b, .35, 1.1) * calm, knot = plump * (.9 - .4 * p) * (cos(2 * g + seed) + .8 * cos(3 * g + 2.3 * seed)), folds = 1 + plump * (.07 * cos(3 * g + 1.7 * seed) + .04 * cos(5 * g + .6 * seed));
  // Under the fold the opening widens to a pocket, most of all in a slit. Elsewhere the skin rolls over
  // a wide lip and slopes down like a funnel. The floor lies up under the fold.
  // The scar rises from the middle of the floor, with a groove round it.
  const rise = plump * (1 - p) * (.28 + .12 * sin(2.6 * seed)) * depth;
  const under = lerp(.45 + .4 * abs(hood), 1, across) * smoothstep(up * s, lerp(-.15, -.8, across), 1), lip = 2.4 + 5.8 * (1 - under) * (1 - across * c * c), lift = lerp(.22, .52, across) * b * up;
  const pocket = lerp(A, 1 / hypot(c / max(a, .62 * b), s / max(.8 * b, .7 * a)), .75), wall = (slope, round) => folds * lerp(slope * A, round, under);
  // Spread the turn from wall to belly over three rings, except where
  // the top turns back underneath a hood.
  const roll = lip * (1 - under) * (1 - across) * (1 - shape.bar);
  const cup = [
    [0, lift, 2.2 - depth + rise],
    [wall(.2, .36 * pocket), lift, 1.4 * knot + .4 - lerp(.86, 1, under) * depth + .75 * rise, min(.42, .3 - .22 * knot)],
    [wall(.42, .78 * pocket), .7 * lift, .9 * knot - lerp(.6, .92, under) * depth, min(.36, .24 - .17 * knot)],
    [wall(.69, .97 * lerp(A, pocket, .6)) + .05 * roll, .25 * lift, -lerp(.36, .6, under) * depth],
    [A + .19 * roll, 0, -lerp(.15, .18, under) * depth - .38],
    [A + lip, 0, rim * (1 - .55 * across) - .9 - .3 * (1 - under)],
  ];
  // Unequal lobes of a raised stump. A crease divides them and dies away
  // on the side where the stump runs straight into the belly.
  const size = r => max(4.8, min(7.2, .7 * r)), angleOut = f - 2.1 * seed;
  const lobes = .72 * cos(2 * angleOut + .9) + .45 * cos(3 * angleOut - seed) + .35 * sin(angleOut);
  const wide = size(A) * (1 + .12 * lobes + .09 * cos(f + 1.3 * seed)), dome = .5 + .45 * p * size(b), droop = -.16 * size(b);
  const cleft = exp((cos(angleOut) - 1) / .14), joined = smoothstep(cos(angleOut - 2.2), -.55, .7), groove = 1 - joined;
  const out = [
    [0, droop, dome, 0],
    [.4 * wide, droop, .9 * dome + lobes - 1.65 * cleft, .72 * cleft],
    [.72 * wide, .7 * droop, (.48 + .26 * joined) * dome + .73 * lobes - 1.25 * cleft, .48 * cleft],
    [wide, .3 * droop, .45 * dome * joined - .84 * groove + .25 * lobes, .51 * groove],
    [1.28 * wide + .5, 0, .24 * dome * joined - .56 * groove, .28 * groove],
    [1.48 * wide + 2, 0, .1 * dome * joined - .15 * groove, .04 * groove],
  ];
  // The upright cleft of a T is a groove that runs out below.
  if (shape.bar) for (const ring of cup.slice(1, 5)) ring[2] = lerp(ring[2], -.8, .7 * shape.bar * low);
  // A slit fades earlier on one side, with a shorter fold there.
  const corner = across * cos(g) ** 4, side = cos(g) * sin(1.7 * seed + .6);
  for (const ring of cup.slice(1, 5)) ring[2] *= 1 - corner * (.72 + .21 * side);
  const k = smoothstep(p + .38 * (1 - p) * smoothstep(p, .34, .58), 0, 1);
  const list = cup.map((ring, i) => out[i].map((v, j) => lerp(ring[j] ?? 0, v, k)));
  // From there the skin is drawn in evenly.
  const edge = list[5][0];
  list.push([max(edge + 3, lerp(edge, end, .33)), 0, rim * (.8 + .2 * over) - .35 * (1 - k) * (1 - under), 0], [lerp(edge, end, .67), 0, .5 * rim, 0]);
  // The fold hangs over the opening and keeps its thickness.
  [0, 0, .04, .22, .95, .85, .3, 0].forEach((share, i) => {
    const held = cover * above(list[i][0]) * (1 - corner * (.62 + .25 * side)) * (1 - .9 * k);
    list[i][1] -= up * share * held * (1 - .14 * across);
    list[i][2] += [0, 0, 0, 0, .1, .22, .12, 0][i] * (1 - .33 * across) * held;
  });
  const place = ([r, v, h, dim], i) => {
    const t = min(1, (8 - i) / 3), x = lerp(C, c, t), y = lerp(S, s, t), n = r / hypot(x, y);
    return [n * x, n * y + v, h, dim];
  }, at = list.map(place), far = i => [i * free * C, i * free * S, 0, 0];
  // Through the middle, which is as high from every side, to the ring on the other side.
  const level = lerp(1.6 - depth + rise, .93 * dome, k);
  at[0][2] = 1.5 * level - .5 * at[1][2];
  at[0][3] = -.5 * at[1][3];
  at.unshift(place([-list[1][0], list[1][1], list[1][2], list[1][3]], 1));
  at.push(far(8), far(9), far(10));
  return at;
}

// The skin of the belly round one navel, as functions on its own tangent frame in millimetres.
export function field(shape, ring, seed) {
  const { shift, turn, dish, groove, button, a, b } = shape, spread = 62, furrow = furrowOf(shape), C = cos(turn), S = sin(turn);
  const across = slit(shape) * (1 - button), bend = across * a * (.02 + .07 * cos(5 * seed)), raise = raiseOf(shape);
  const round = smoothstep(a / b, .34, .8) * (1 - slit(shape)) * (1 - .7 * shape.bar);
  const knot = round * (1 - smoothstep(button, .28, .68)) * min(3.6, .29 * shape.depth);
  const offset = .52 * sin(seed + 1.1), lower = shape.hood < 0 ? 1 : -1;
  return (u, v, out) => {
    const rho = hypot(u, v / TALL) / ring;
    let x = u, y = v, h = 0, dim = 0;
    if (rho < RINGS + 1) {
      const at = rings(shape, atan2(v, u), ring, seed), i = min(RINGS, Math.floor(rho)), t = rho - i, q = 1 - t;
      const w = [q * q * q / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, t * t * t / 6];
      x = y = 0;
      for (let k = 0; k < 4; k++) {
        const p = at[i + k];
        x += w[k] * p[0];
        y += w[k] * p[1];
        h += w[k] * p[2];
        dim += w[k] * p[3];
      }
      // The scar is narrower than a ring. Raise it after the spline has
      // rounded the floor, off centre towards the exposed wall.
      const U = u / ring, V = v / (TALL * ring), side = (x / a) ** 2;
      h += knot * bump(U, offset + .16 * V, .69) * bump(V, lower * .65, .88);
      // Pinch the raised stump on one side of the join.
      h -= 1.35 * button ** 3 * bump(U, .42 * cos(2.1 * seed), .36) * bump(V, .42 * sin(2.1 * seed), .52);
      // One short vertical pull breaks the horizontal fold.
      const pinch = across * bump(x, .37 * a * sin(seed + .8), 1.45) * bump(y, .2 * lower * b, 5);
      h -= 1.35 * pinch;
      y += lower * .74 * pinch;
      y += (raise * exp(-side * side) - bend * side / (1 + .6 * side)) * (1 - smoothstep(rho, 4, RINGS));
      // Turned in the middle and level at the edge.
      const k = 1 - smoothstep(rho, 4, RINGS), cs = lerp(1, C, k), sn = S * k, px = x;
      x = cs * x - sn * y;
      y = sn * px + cs * y;
    }
    // A fold that hangs over a wide opening lies in a furrow across the belly.
    if (rho < 11) h -= (dish * exp(-((rho / (5 + across)) ** 2)) + furrow * exp(-((u / (14 + 5 * across)) ** 2) - ((v + 2) / (8 + 4 * across)) ** 2) + groove * exp(-((u / 6) ** 2)) * smoothstep(v, 3, 14)) * (1 - smoothstep(rho, 6, 11));
    const slide = 1 - min(1, (u * u + v * v) / spread ** 2);
    out[0] = x;
    out[1] = y + shift * slide * slide;
    out[2] = h;
    out[3] = dim;
    return out;
  };
}

const centreOf = uv => {
  let best = Infinity, at = -1;
  for (let i = 0; i < uv.count; i++) {
    const d = (uv.getX(i) - AT[0]) ** 2 + (uv.getY(i) - AT[1]) ** 2;
    if (d < best) [best, at] = [d, i];
  }
  return best < 1e-4 ? at : -1;
};

/**
 * Picks the edges round the navel of the resting base that are too long for its shape.
 * The skin is drawn in there, so an edge gets shorter along the rim and longer across it.
 */
export function navelEdges({ geometry }) {
  const { uv } = geometry.attributes, at = uv ? centreOf(uv) : -1;
  if (at < 0) return null;
  const c = new Vector3().fromBufferAttribute(geometry.userData.fullPosition ?? geometry.attributes.position, at);
  return ({ position }) => (i, j) => {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i), a = position.getX(j), b = position.getY(j), d = position.getZ(j);
    if (abs(.5 * (z + d) - c.z) > .05) return false;
    const u = 500 * (x + a) - 1000 * c.x, v = 500 * (y + b) - 1000 * c.y, r = hypot(u, v) || 1, rho = hypot(u, v / TALL);
    if (rho > WIDE) return false;
    const out = ((x - a) * u + (y - b) * v) / r, along = hypot(x - a, y - b, z - d) ** 2 - out * out, drawn = 1 - smoothstep(rho, 11, 22);
    return 1000 * sqrt(max(0, along) * (1 - .42 * drawn) ** 2 + (out * (1 + .4 * (1 - smoothstep(rho, 22, 30)))) ** 2) > 1.4 + .6 * max(0, rho - 17);
  };
}

// Solves m x = d for rows [...m, d], which it overwrites.
function solve(m) {
  const n = m.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (abs(m[r][i]) > abs(m[p][i])) p = r;
    [m[i], m[p]] = [m[p], m[i]];
    for (let r = 0; r < n; r++) if (r !== i) {
      const f = m[r][i] / m[i][i];
      if (f) for (let k = i; k <= n; k++) m[r][k] -= f * m[i][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

// The least-squares surface w = Q(u, v) through points, of the third degree.
const terms = (u, v) => [1, u, v, u * u, u * v, v * v, u * u * v, v * v * v];
function surfaceThrough(points) {
  const n = 8, m = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const [u, v, w] of points) {
    const t = terms(u / 40, v / 40);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) m[i][j] += t[i] * t[j];
      m[i][n] += t[i] * w;
    }
  }
  for (let i = 0; i < n; i++) m[i][i] += 1e-6 * points.length;
  const k = solve(m);
  return (u, v) => terms(u / 40, v / 40).reduce((sum, t, i) => sum + t * k[i], 0);
}

// A smooth surface near points [u, v, w]: at each place the parabola that fits its surroundings best.
function smoothNear(points) {
  const n = 6, m = Array.from({ length: n }, () => new Float64Array(n + 1)), t = new Float64Array(n + 1);
  return (u, v) => {
    for (const row of m) row.fill(0);
    for (const [a, b, w] of points) {
      const x = (a - u) / 13, y = (b - v) / 13, share = exp(-.5 * (x * x + y * y));
      if (share < 1e-3) continue;
      t.set([1, x, y, x * x, x * y, y * y, w]);
      for (let i = 0; i < n; i++) for (let j = 0; j <= n; j++) m[i][j] += share * t[i] * t[j];
    }
    for (let i = 0; i < n; i++) m[i][i] += 1e-5;
    return solve(m)[0];
  };
}

// Where subdivision without end takes the corners `ids` of a mesh of triangles.
// A film renderer rounds a body with it, so the skin round the navel has to meet that.
function limits(ids, index, point, held) {
  const round = new Map(ids.map(i => [i, []]));
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) round.get(index[k + j])?.push(index[k + (j + 1) % 3], index[k + (j + 2) % 3]);
  return new Map([...round].map(([i, list]) => {
    const beside = [...new Set(list)], n = beside.length, own = point(i);
    // On an open edge or at a hem the corner stays.
    if (n < 3 || list.length !== 2 * n || held.has(i) || beside.some(j => held.has(j))) return [i, own];
    const b = (.625 - (.375 + .25 * cos(2 * PI / n)) ** 2) / n, w = 1 / (.375 / b + n), others = beside.map(point);
    return [i, own.map((v, a) => (1 - n * w) * v + w * others.reduce((sum, p) => sum + p[a], 0))];
  }));
}

// Fraction of a uniform sky visible from a wall with normal n. The lights and
// their shadows supply the direction. Integrate over the elliptical opening.
const SKY = Array.from({ length: 24 }, (_, i) => [sqrt((i + .5) / 24), i * 2.399963]);
export function opening(shape, x, y, h, n) {
  const { a, b, bar } = shape, hood = foldOf(shape), tall = max(.8, b - .5 * abs(hood) * mostCover(shape)), wide = a + 1.5 * bar, own = y - raiseOf(shape) * exp(-((x / a) ** 4)), plane = .4 - .85 * shape.dish - .9 * furrowOf(shape), mid = -.5 * hood * mostCover(shape);
  if (h >= plane) return 1;
  let sum = 0;
  for (const [r, f] of SKY) {
    const dx = r * wide * cos(f) - x, dy = mid + r * tall * sin(f) - own, dz = plane - h, d = dx * dx + dy * dy + dz * dz;
    sum += max(0, n[0] * dx + n[1] * dy + n[2] * dz) * dz / (d * d + 4);
  }
  return min(1, sum * wide * tall / SKY.length * 1.15);
}

// Film rounds a body from the corners it was modelled with, which are too few for
// a navel. These are its faces with those round the navel divided as on the
// screen. `inside(i, j)` tells the edges to divide.
function filmFaces({ sourceIndex, sourceEdges, sourceVertexCount }, inside) {
  const middles = new Map(), all = new Map(), out = [], key = (i, j) => min(i, j) * 4194304 + max(i, j);
  sourceEdges.forEach(([i, j], k) => {
    all.set(key(i, j), sourceVertexCount + k);
    if (i >= sourceVertexCount || j >= sourceVertexCount || inside(i, j)) middles.set(key(i, j), sourceVertexCount + k);
  });
  // A face with an edge in more than two parts has its other edges divided too, or
  // it would become a fan of splinters.
  const parts = (i, j) => {
    const m = middles.get(key(i, j));
    return m && (middles.has(key(i, m)) || middles.has(key(m, j)));
  };
  for (let k = 0; k < sourceIndex.count; k += 3) {
    const [a, b, c] = [0, 1, 2].map(n => sourceIndex.getX(k + n)), edges = [[a, b], [b, c], [c, a]];
    if (edges.some(e => parts(...e))) for (const e of edges) if (all.has(key(...e))) middles.set(key(...e), all.get(key(...e)));
  }
  const add = (a, b, c) => {
    let ab = middles.get(key(a, b)), bc = middles.get(key(b, c)), ca = middles.get(key(c, a));
    const parts = !!ab + !!bc + !!ca;
    if (!parts) return void out.push(a, b, c);
    while (!ab || parts === 2 && !bc) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
    add(a, ab, parts === 3 ? ca : c);
    if (parts === 1) add(ab, b, c);
    else if (parts === 2) {
      add(ab, bc, c);
      add(ab, b, bc);
    } else {
      add(ab, b, bc);
      add(ca, bc, c);
      add(ab, bc, ca);
    }
  };
  for (let k = 0; k < sourceIndex.count; k += 3) add(sourceIndex.getX(k), sourceIndex.getX(k + 1), sourceIndex.getX(k + 2));
  return Uint32Array.from(out);
}

/** Shape the skin in its bind pose and return the vertices that moved. */
export function seatNavel(mesh, traits, { fat = 0, slack = 0, seed = 0, colour = '#c69076' } = {}) {
  const { geometry } = mesh, { position, normal, uv, color, skinMark, skinPlace, skinBack } = geometry.attributes, { fullPosition: full, sourceVertexCount } = geometry.userData, middle = traits && uv ? centreOf(uv) : -1;
  if (middle < 0) return [];
  const points = fittedPositions(mesh), bind = plain(full ?? position), at = (from, i, to) => to.fromArray(from, 3 * i);
  const c = at(points, middle, new Vector3()), rest = at(bind, middle, new Vector3()), p = new Vector3(), q = new Vector3(), near = [], x = new Vector3(), y = new Vector3(), n = new Vector3();
  for (let i = 0; i < position.count; i++) if (abs(points[3 * i] - c.x) < .1 && abs(points[3 * i + 1] - c.y) < .115 && abs(points[3 * i + 2] - c.z) < .06 && normal.getZ(i) > 0) near.push(i);
  // Clothes over it hide what it would show.
  const { array } = geometry.index, close = new Set(near.filter(i => at(points, i, p).distanceTo(c) < .02));
  if (!array.some(i => close.has(i))) return [];
  // Midpoints of subdivision crowd round the navel, so the vertices of the base decide on its surroundings.
  const ours = near.filter(i => i < (sourceVertexCount ?? position.count));
  // Skin at a hem is drawn in under the cloth. It stays where it is, and an edge
  // that crosses the opening leaves no room for one.
  const hem = !full || full === position ? [] : ours.filter(i => [0, 1, 2].some(k => position.getComponent(i, k) !== full.getComponent(i, k)));
  if (hem.some(i => at(points, i, p).distanceTo(c) < .014)) return [];
  // The belly round the navel as a smooth surface over the plane that touches it.
  const ringed = list => list.filter(([u, v]) => hypot(u, v / TALL) > 13 && hypot(u, v) < 52);
  x.set(1, 0, 0);
  y.set(0, 1, 0);
  n.set(0, 0, 1);
  const local = i => (at(points, i, p).sub(c), [1000 * p.dot(x), 1000 * p.dot(y), 1000 * p.dot(n)]);
  let Q = surfaceThrough(ringed(ours.map(local)));
  n.set(-(Q(.5, 0) - Q(-.5, 0)), -(Q(0, .5) - Q(0, -.5)), 1).normalize();
  y.addScaledVector(n, -y.dot(n)).normalize();
  x.crossVectors(y, n);
  Q = surfaceThrough(ringed(ours.map(local)));
  // The picture of the skin lies on the shaped skin as evenly as on the smooth belly.
  const flat = ours.map(i => [i, ...local(i)]).filter(([, u, v]) => hypot(u, v) < 60), [U, V] = [0, 1].map(k => surfaceThrough(flat.map(([i, u, v]) => [u, v, uv.getComponent(i, k)]))), laid = uv.clone();
  // The size of this body against the base, from the skin round the navel.
  let wider = 0, count = 0;
  for (const i of ours) {
    const d = at(bind, i, p).distanceTo(rest);
    if (d < .014 || d > .04) continue;
    wider += at(points, i, q).distanceTo(c) / d;
    count++;
  }
  const shape = navelShape(traits, { fat, slack }), ring = STEP * wider / count, hems = hem.map(local), o = [0, 0, 0], e = .02, moved = [], Ct = cos(shape.turn), St = sin(shape.turn);
  // The skin moves less towards a hem, but the opening keeps its form and stays away from it.
  const room = hems.reduce((least, [u, v]) => min(least, hypot(u, v / TALL)), Infinity), clear = max(5, min(14, room - 5.5 * ring));
  // An edge between two vertices of a hem is part of it.
  if (hem.length) {
    const held = new Set(hem), ends = geometry.userData.sourceEdges ?? [], beside = new Set(near);
    ends.forEach(([a, b], k) => {
      if (!held.has(a) || !held.has(b)) return;
      held.add(sourceVertexCount + k);
      if (beside.has(sourceVertexCount + k)) hems.push(local(sourceVertexCount + k));
    });
  }
  if (hems.length) shape.shift = max(-clear / 1.9, min(clear / 1.9, shape.shift));
  const map = field(shape, ring, seed % 6.283);
  const place = (u, v, out) => {
    map(u, v, out);
    const share = hems.reduce((least, [a, b]) => min(least, smoothstep(hypot(u - a, v - b), 0, clear)), 1);
    if (share < 1) [out[0], out[1], out[2], out[3]] = [lerp(u, out[0], share), lerp(v, out[1], share), out[2] * share, out[3] * share];
    return out;
  }, surface = (u, v, out) => {
    place(u, v, o);
    return out.set(o[0], o[1], Q(o[0], o[1]) + o[2]);
  };
  const beside = new Set(ours), m = new Vector3(), du = new Vector3(), dv = new Vector3(), was = new Vector3(), inner = [0, 0, 0];
  const pigment = .09 * (1 - smoothstep(new Color(colour).r, .08, .55)), plane = -.85 * shape.dish - .9 * furrowOf(shape);
  // Added vertices lie on the straight edges of the base. Round the navel they come up
  // to the curve of the belly, or its flat faces would show.
  const { sourceFull, sourceIndex } = geometry.userData, corners = sourceIndex ? limits(ours, (sourceFull ?? sourceIndex).array, local, new Set(hem)) : new Map(ours.map(i => [i, local(i)]));
  const forms = smoothNear([...corners.values()]);
  for (const i of near) {
    const [u, v, w] = local(i), rho = hypot(u, v / TALL) / ring;
    if (rho > 22) continue;
    // The lip and floor overlap in the laid UVs. Keep separate coordinates
    // from before the fold, well above the knuckles in skinBack.y. Keep w
    // for sun spots, and extend xy beyond the last nonzero weight.
    if (skinBack && rho < RINGS) skinBack.setXYZ(i, u / ring, 16 + v / ring, 1 - smoothstep(rho, 4, 6));
    // Small forms of the belly stay outside the rim. The base has a shallow dent within it.
    const own = (lerp(forms(u, v), w, smoothstep(rho, 17, 22)) - Q(u, v)) * smoothstep(rho, 4.5, RINGS + 1);
    surface(u, v, m);
    surface(u + e, v, du).sub(m);
    surface(u, v + e, dv).sub(m);
    const [a, b, h, dim] = place(u, v, inner), before = Q(u, v);
    // Turn the normal of the vertex as far as the smooth surface turns.
    was.set(-(Q(u + e, v) - before) / e, -(Q(u, v + e) - before) / e, 1).normalize();
    du.cross(dv).normalize();
    p.set(m.x - u, m.y - v, m.z + own - w);
    if (p.lengthSq() < 1e-8) continue;
    q.set(0, 0, 0).addScaledVector(x, .001 * p.x).addScaledVector(y, .001 * p.y).addScaledVector(n, .001 * p.z);
    if (skinPlace) skinPlace.setXYZ(i, skinPlace.getX(i) + q.x, skinPlace.getY(i) + q.y, skinPlace.getZ(i) + q.z);
    laid.setXY(i, uv.getX(i) + U(m.x, m.y) - U(u, v), uv.getY(i) + V(m.x, m.y) - V(u, v));
    for (const to of full && full !== position ? [position, full] : [position]) to.setXYZ(i, to.getX(i) + q.x, to.getY(i) + q.y, to.getZ(i) + q.z);
    const keep = smoothstep(rho, 5, RINGS + 1), length = p.fromBufferAttribute(normal, i).length() || 1;
    p.divideScalar(length);
    q.set(p.dot(x), p.dot(y), p.dot(n)).sub(was).multiplyScalar(keep).add(du).normalize();
    p.set(0, 0, 0).addScaledVector(x, q.x).addScaledVector(y, q.y).addScaledVector(n, q.z);
    normal.setXYZ(i, p.x, p.y, p.z);
    moved.push(i);
    if (rho >= 6) continue;
    // Screen and film share the same albedo. A little more pigment around
    // the opening and blood in the scar are independent of illumination.
    if (color) {
      const tone = 1 - pigment * (1 - smoothstep(rho, 1, 6)), scar = (1 - .55 * shut(shape)) * (1 - smoothstep(rho, 1.5, 4.7));
      color.setXYZ(i, color.getX(i) * tone, color.getY(i) * tone * (1 - .07 * scar), color.getZ(i) * tone * (1 - .06 * scar));
    }
    if (skinMark && skinBack) {
      // Measure depth and the visible opening in the same frame as the cup.
      // Taper over several rings to leave the rolled lip open to reflections.
      const down = b - shape.shift, deep = smoothstep(plane - h, 0, 6) * (1 - smoothstep(rho, 2.5, 5));
      const sky = deep ? opening(shape, Ct * a + St * down, Ct * down - St * a, h, [Ct * du.x + St * du.y, Ct * du.y - St * du.x, du.z]) : 1;
      const lost = deep * (1 - sky);
      skinMark.setZ(i, max(skinMark.getZ(i), lost + (1 - lost) * max(0, dim)));
    }
  }
  if (skinBack) skinBack.needsUpdate = true;
  if (color) color.needsUpdate = true;
  if (skinMark) skinMark.needsUpdate = true;
  if (skinPlace) skinPlace.needsUpdate = true;
  if (moved.length) geometry.setAttribute('uv', laid);
  position.needsUpdate = normal.needsUpdate = true;
  if (full) full.needsUpdate = true;
  if (moved.length && sourceVertexCount) geometry.userData.filmIndex = filmFaces(geometry.userData, (i, j) => {
    const [a, b] = local(i), [d, f] = local(j);
    return hypot(.5 * (a + d), .5 * (b + f) / TALL) < 13 * ring && beside.has(i);
  });
  return moved;
}
