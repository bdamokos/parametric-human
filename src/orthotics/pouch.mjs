// An ostomy pouch: a skin barrier on the lower belly and a soft bag with a cloth
// cover that hangs from it. It is worn on the skin, under the clothes, with its
// lower part inside the waistband.
import { clamp, lerp, smooth, tau, vec } from './field.mjs';
import { fabrics } from './fabrics.mjs';
import { createPress } from './laying.mjs';
import { Limb, columns, step } from './limb.mjs';
import { choose, colour, orthosis } from './part.mjs';
import { roundedBar } from './solids.mjs';
import { Work } from './work.mjs';

const { abs, hypot, max, min, sin, sqrt } = Math, none = 8;
// Every base has the same UV layout, with the navel here.
const NAVEL = [.3805, .4363];
// The middle of the barrier: to the side of the navel and below it.
const ASIDE = .078, BELOW = .034;
// Half the width of the bag, and how far it reaches above and below the middle of the barrier.
const HALF = .061, shapes = { closed: { top: .060, foot: .132, sides: 2.6 }, drainable: { top: .060, foot: .152, sides: 5 } };

// A square laid on a disc, so that a sheet of rows and columns gets a round edge.
const round = (s, t) => { const u = 2 * s - 1, v = 2 * t - 1; return [u * sqrt(1 - v * v / 2), v * sqrt(1 - u * u / 2)]; };

// The places of a sheet inside an outline: metres to the side and down, and how far out from 0 in the middle to 1 at the edge.
function cut(nu, nv, middle, inside) {
  const places = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const [u, v] = round(i / nu, j / nv), out = hypot(u, v), x = out ? u / out : 1, y = out ? v / out : 0;
    let near = 0, far = .3;
    for (let k = 0; k < 24; k++) { const half = (near + far) / 2; if (inside(x * half, middle + y * half)) near = half; else far = half; }
    places.push([x * near * out, middle + y * near * out, min(1, out)]);
  }
  return places;
}

function outline(style) {
  const { top, foot, sides } = shapes[style];
  return (x, y) => {
    if (y < -top || y > foot) return false;
    // A drainable bag narrows to its outlet.
    const wide = style === 'closed' ? HALF : lerp(HALF, .033, smooth(y, .070, .128)), end = style === 'closed' ? .066 : .018;
    const low = max(0, (y - foot + end) / end), high = max(0, (top - .056 + -y - .004) / .056);
    return abs(x) < wide * min((1 - low ** sides) ** (1 / sides), (1 - min(1, high) ** 2.1) ** (1 / 2.1));
  };
}

// The nearest vertex of the skin to the navel, in the world. A stand-in without a UV layout has none.
function navelOf(figure) {
  const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), { uv } = skin.geometry.attributes;
  let best = Infinity, at = 0;
  if (!uv) return null;
  for (let i = 0; i < uv.count; i++) {
    const d = hypot(uv.getX(i) - NAVEL[0], uv.getY(i) - NAVEL[1]);
    if (d < best) [best, at] = [d, i];
  }
  return skin.getVertexPosition(at, vec()).applyMatrix4(skin.matrixWorld);
}

function* pouch({ figure, options, own, addMesh, socket, sides: [side, ...more] }) {
  const style = choose(options.style ?? 'closed', Object.keys(shapes), 'style'), { fill = .25 } = options;
  if (more.length) throw new RangeError('Expected side as l, r');
  if (typeof fill !== 'number' || !(fill >= 0 && fill <= 1)) throw new RangeError('Expected fill from 0 to 1');
  const way = side === 'l' ? 1 : -1, { foot } = shapes[style], work = new Work(figure, 'ostomy_pouch', { own, addMesh, socket }), cover = colour(options.color, '#c9b299');
  work.finish('barrier', { color: '#c59a72', roughness: .62 });
  work.finish('cover', { color: cover, roughness: .94, tile: .016, kind: 'fabric', bumpMap: fabrics.nonwoven(), bumpScale: .5 });
  work.finish('trim', { color: cover.clone().multiplyScalar(.45), roughness: .8 });
  figure.root.updateMatrixWorld(true);
  const limb = new Limb(figure, {
    joints: ['spine_03', 'spine_02', 'pelvis'], tip: vec(0, -.16, .012), from: -.10, to: .30, reach: [.05, .09], front: vec(0, 0, 1), radius: .5, far: .42,
    turns: [{ bone: 'spine_01' }, { bone: 'pelvis', from: .07, to: .13 }], on: joint => /^(pelvis|spine|thigh)/.test(joint),
  });
  yield;
  const { press, lift: release } = createPress(figure), { field, number } = limb, out = [0, 0, 0];
  const nu = 40, nv = 56, bag = cut(nu, nv, (foot - .060) / 2, outline(style)), panel = work.sheet('cover', nu, nv, { size: [2 * HALF, .06 + foot] });
  const mu = 32, plate = cut(mu, mu, -.004, (x, y) => (abs(x) / .066) ** 2.3 + (abs(y + .004) / .063) ** 2.3 < 1), barrier = work.sheet('barrier', mu, mu, { thick: .0014, size: [.13, .13] });
  // The outlet of a drainable bag is folded up in front of it and held by its own closure.
  const flap = style === 'drainable' ? work.sheet('cover', 16, 8, { thick: .0030, size: [.06, .026] }) : null, tab = flap && work.sheet('trim', 12, 3, { thick: .0010, size: [.044, .008] });
  const vent = work.solid('trim', roundedBar(.0085, .0085, .0009, .0042, .0003));
  // How far the front of the bag stands off its back.
  const loft = ([x, y, edge]) => {
    const inner = clamp(1 - (edge / .93) ** 2), soft = inner ** .6, low = smooth(y, -.040, foot - .045);
    const crease = .0005 * sin(95 * x + 60 * y) * sin(70 * y - 40 * x + 1) * (1 - .6 * fill), ring = .0010 * (1 - smooth(abs(hypot(x, y) - .029), .001, .005));
    return .0009 + soft * (.0020 + crease + fill * lerp(.004, .024, low)) + inner * ring;
  };
  const lofts = bag.map(loft);
  limb.pose();
  // Where the navel is on the resting figure. The barrier keeps its place on the skin.
  const navel = navelOf(figure), seat = navel && limb.locate(navel.x, navel.y, navel.z, out) ? limb.from + out[1] * step : 0, height = clamp(seat + BELOW, -.02, .09);
  // Lengths are kept along the surface of the resting figure: down from the middle of the barrier, then to the side.
  const rest = limb.wrap(limb.draw(['skin']), { passes: 9, gap: .0024 }), near = vec(), beyond = vec(), spot = (a, s, to) => limb.place(way * a, s, limb.read(rest, way * a, s), to);
  const down = table(-.09, .18, .003, (s, by) => .006 * by / max(.003, spot(.42, s - .003, near).distanceTo(spot(.42, s + .003, beyond))), height);
  const across = new Map(), aside = (x, s) => {
    const row = Math.round(s / .004);
    if (!across.has(row)) across.set(row, table(-.09, .16, .004, (a, by) => .06 * by / max(.003, spot(a - .03, row * .004, near).distanceTo(spot(a + .03, row * .004, beyond))), 0));
    return across.get(row)(x);
  };
  const place = ([x, y]) => { const s = down(y), t = s / .004, k = Math.floor(t); return [way * lerp(aside(ASIDE + x, k * .004), aside(ASIDE + x, k * .004 + .004), t - k), s]; };
  const grid = (n, m, at) => Array.from({ length: (n + 1) * (m + 1) }, (_, k) => at(k % (n + 1) / n, Math.floor(k / (n + 1)) / m));
  const stripe = (wide, from, to, n, m) => grid(n, m, (s, t) => place([(2 * s - 1) * wide, lerp(from, to, t)]));
  const bagRest = bag.map(place), plateRest = plate.map(place), bagHold = grip(figure, limb, bagRest), plateHold = grip(figure, limb, plateRest);
  const flapRest = flap && stripe(.0315, foot - .029, foot - .002, 16, 8), tabRest = tab && stripe(.0225, foot - .0215, foot - .0125, 12, 3), ventRest = [place([.020, -.038])];
  // What lies on the bag goes along with the nearest places of it.
  const along = list => list?.map(([a, s]) => {
    const next = bagRest.map(([b, t], k) => [1 / (1e-6 + (.14 * (a - b)) ** 2 + (s - t) ** 2), k]).sort((x, y) => y[0] - x[0]).slice(0, 4), sum = next.reduce((all, [w]) => all + w, 0);
    return next.map(([w, k]) => [w / sum, k]);
  });
  const mean = (near, of) => near.reduce((sum, [w, k]) => sum + w * of(k), 0);
  const flapBy = along(flapRest), tabBy = along(tabRest), ventBy = along(ventRest);
  yield;
  return () => {
    release();
    limb.pose();
    const joint = s => [number.pelvis, number.spine_01, .5 * (1 - smooth(s, .02, .12))];
    // What the clothes leave free over the skin, with `give` metres more. It widens from their edges on.
    const room = (give, passes = 14) => {
      const map = limb.draw(['top', 'bottom'], true).map(r => (r < none ? r - .0012 + give : r));
      for (let pass = 0; pass < passes; pass++) {
        const before = Float32Array.from(map);
        for (let v = 0; v < field.rows; v++) for (let u = 0; u < columns; u++) {
          const at = v * columns + u;
          for (const k of [v * columns + field.column(u - 1), v * columns + field.column(u + 1), max(0, v - 1) * columns + u, min(field.rows - 1, v + 1) * columns + u]) if (before[k] < none) map[at] = min(map[at], before[k] + (pass ? .002 : 0));
        }
      }
      return map;
    };
    // The barrier sticks to its patch of skin. The bag goes along evenly, without the creases of the skin beneath it.
    const held = bagHold(), moved = even(held.map(([a, s], k) => [a - bagRest[k][0], s - bagRest[k][1]]), nu, nv), shift = (list, by) => list.map(([a, s], k) => [a + mean(by[k], n => moved[n][0]), s + mean(by[k], n => moved[n][1])]);
    const spots = bagRest.map(([a, s], k) => [a + moved[k][0], s + moved[k][1]]), own = held.map(([, , r]) => r);
    // It spans the hollows of the belly.
    let base = own.map(r => [r + .0024]);
    for (let pass = 0; pass < 9; pass++) base = even(base, nu, nv, 1).map(([r], k) => [max(r, own[k] + .0024)]);
    const heights = (map, close) => spots.map(([a, s], k) => max(close ? own[k] + .0014 : base[k][0] + .0010, min(base[k][0] + lofts[k], limb.read(map, a, s))));
    const at = (s, t, n, m) => Math.round(t * m) * (n + 1) + Math.round(s * n), skinOf = list => (s, t) => joint(list[at(s, t, list.n, list.m)][1]);
    Object.assign(spots, { n: nu, m: nv });
    // On the right the rows are read from the other side, so that the sheet faces out.
    const mirror = s => (way > 0 ? s : 1 - s);
    const triangles = [];
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; triangles.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2); }
    // Lays the bag and draws its front into a map, for what lies on it.
    const layBag = (high, map) => {
      panel.lay((s, t, p) => {
        const k = at(mirror(s), t, nu, nv), [a, down] = spots[k];
        limb.place(a, down, high[k], p);
        return max(.0008, high[k] - base[k][0] + .0004);
      }, (s, t) => skinOf(spots)(mirror(s), t));
      const points = panel.p.slice(0, 3 * bag.length);
      return field.draw([{ points, places: new Float32Array(points.length), triangles }], limb.locate, map);
    };
    // The clothes give way by a few millimetres and are eased out over the bag. Then it takes the room they leave, in a soft bend at their edges.
    const push = layBag(heights(room(.005), false), field.map());
    for (let k = 0; k < push.length; k++) if (push[k]) push[k] += .002;
    press(limb, push, ['bottom', 'top'], () => ({ tight: 1, share: 0 }));
    const free = room(0), edge = room(0, 3), loose = k => base[k][0] + lofts[k], pressed = even(heights(free, true).map((h, k) => [h - loose(k)]), nu, nv, 8);
    const high = pressed.map(([by], k) => max(own[k] + .0014, min(loose(k) + by, limb.read(edge, ...spots[k])))), front = layBag(high, field.map());
    const pads = plateHold(), flat = even(pads.map(([, , r]) => [r]), mu, mu, 4);
    // It is stiff enough to span a crease.
    pads.forEach((pad, k) => { pad[2] = clamp(flat[k][0], pad[2], pad[2] + .002); });
    Object.assign(pads, { n: mu, m: mu });
    barrier.lay((s, t, p) => { const [a, down, low] = pads[at(mirror(s), t, mu, mu)]; limb.place(a, down, max(low + .0004, min(low + .0012, limb.read(free, a, down) - .0006)), p); }, (s, t) => skinOf(pads)(mirror(s), t));
    const strip = (piece, list, by, n, m, lift, thick) => piece.lay((s, t, p) => {
      const k = at(mirror(s), t, n, m), [a, down] = list[k];
      limb.place(a, down, mean(by[k], n => high[n]) + lift, p);
      return thick;
    }, () => joint(list[0][1]));
    const flapSpots = flap && shift(flapRest, flapBy);
    if (flap) {
      strip(flap, flapSpots, flapBy, 16, 8, .0032, .0030);
      strip(tab, shift(tabRest, tabBy), tabBy, 12, 3, .0042, .0010);
    }
    const [[a, s]] = shift(ventRest, ventBy);
    vent.lay(limb.stand(front, a, s, -.0002), joint(s));
    // Leave out what lies well inside the clothes: they are open at the waist and at the hem.
    const bottom = limb.draw(['bottom'], true), upper = limb.draw(['top'], true), coat = limb.draw(['outerwear'], true), last = limb.from + (field.rows - 1) * step;
    const under = (map, a, s, depth) => limb.read(map, a, s) < none && limb.read(map, a, clamp(s + depth, limb.from, last)) < none;
    const hidden = ([a, s]) => under(bottom, a, s, -.03) || under(upper, a, s, .03) || under(coat, a, s, .03) && under(coat, a, s, -.03);
    // Where a seated fold presses the cloth on the skin, no room is left for the bag.
    const worn = limb.draw(['top', 'bottom'], true), pinned = ([a, s], k, list) => limb.read(worn, a, s) < (list === pads ? pads[k][2] : own[k]) + .0014;
    const hide = (piece, spots, n, m) => {
      const gone = spots.map(hidden), tight = spots.map(pinned);
      piece.hide((s0, t0, s1, t1) => { const corners = [[s0, t0], [s1, t0], [s0, t1], [s1, t1]].map(([s, t]) => at(mirror(s), t, n, m)); return corners.every(k => gone[k]) || corners.some(k => tight[k]); });
    };
    hide(panel, spots, nu, nv);
    hide(barrier, pads, mu, mu);
    vent.shown = hidden([a, s]) ? [] : null;
    if (flap) flap.shown = tab.shown = hidden(flapSpots[Math.floor(flapSpots.length / 2)]) ? [] : null;
    work.finishUp();
  };
}

// Holds places [angle, distance down] to the skin where they are now. Gives them and their height again in any later pose.
function grip(figure, limb, places) {
  const mesh = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), piece = limb.pieces.find(piece => piece.mesh === mesh), cells = new Map(), holds = places.map(() => null), out = [0, 0, 0], p = vec();
  const spots = places.map(([a, s], k) => { const u = a / tau * columns, v = limb.row(s), key = Math.floor(u) + ',' + Math.floor(v); if (!cells.has(key)) cells.set(key, []); cells.get(key).push(k); return [u, v]; });
  limb.draw(['skin']);
  const { triangles, points, places: laid } = piece ?? { triangles: [] };
  for (let k = 0; k < triangles.length; k += 3) {
    const corners = [triangles[k], triangles[k + 1], triangles[k + 2]], [r0, r1, r2] = corners.map(i => laid[3 * i + 2]), [v0, v1, v2] = corners.map(i => laid[3 * i + 1]);
    const [u0, u1, u2] = corners.map(i => { const u = laid[3 * i]; return u > columns / 2 ? u - columns : u; }), area = (u1 - u0) * (v2 - v0) - (v1 - v0) * (u2 - u0);
    if (!(abs(area) > 1e-9) || max(u0, u1, u2) - min(u0, u1, u2) > columns / 3) continue;
    for (let v = Math.floor(min(v0, v1, v2)); v <= max(v0, v1, v2); v++) for (let u = Math.floor(min(u0, u1, u2)); u <= max(u0, u1, u2); u++) for (const i of cells.get(u + ',' + v) ?? []) {
      const [x, y] = spots[i], s = ((x - u0) * (v2 - v0) - (y - v0) * (u2 - u0)) / area, t = ((u1 - u0) * (y - v0) - (v1 - v0) * (x - u0)) / area, r = r0 + s * (r1 - r0) + t * (r2 - r0);
      if (s > -1e-4 && t > -1e-4 && s + t < 1.0001 && !(holds[i]?.r >= r)) holds[i] = { r, corners, shares: [1 - s - t, s, t] };
    }
  }
  return () => holds.map((hold, i) => {
    p.set(0, 0, 0);
    if (hold) hold.corners.forEach((at, j) => { for (const [n, axis] of ['x', 'y', 'z'].entries()) p[axis] += hold.shares[j] * points[3 * at + n]; });
    if (!hold || !limb.locate(p.x, p.y, p.z, out)) return [...places[i], limb.read(limb.draw(['skin']), ...places[i])];
    return [(out[0] > columns / 2 ? out[0] - columns : out[0]) / columns * tau, limb.from + out[1] * step, out[2]];
  });
}

// Lists of values on a sheet of n by m cells, evened out.
function even(list, n, m, passes = 12) {
  for (let pass = 0; pass < passes; pass++) {
    const before = list;
    list = before.map((_, k) => {
      const i = k % (n + 1), j = Math.floor(k / (n + 1)), round = [before[k + (i < n ? 1 : 0)], before[k - (i ? 1 : 0)], before[k + (j < m ? n + 1 : 0)], before[k - (j ? n + 1 : 0)]];
      return before[k].map((value, x) => .2 * (value + round.reduce((sum, other) => sum + other[x], 0)));
    });
  }
  return list;
}

// Adds up steps from 0 to both sides. `by(value, length)` is the change over a length at a value. Gives the value at a length.
function table(from, to, pace, by, start) {
  const low = Math.floor(from / pace), high = Math.ceil(to / pace), values = new Float32Array(high - low + 1);
  values[-low] = start;
  for (let k = 1; k <= high; k++) values[k - low] = values[k - 1 - low] + by(values[k - 1 - low], pace);
  for (let k = -1; k >= low; k--) values[k - low] = values[k + 1 - low] - by(values[k + 1 - low], pace);
  return x => { const v = clamp(x / pace - low, 0, values.length - 1.001), k = Math.floor(v); return lerp(values[k], values[k + 1], v - k); };
}

export const pouchParts = { ostomy_pouch: orthosis(pouch, ['side', 'style', 'fill']) };
