// A short arm cast: tape wound over padding from below the elbow to the
// knuckles, with the stockinette folded back over its three rims. It is
// measured on the fitted skin and holds the wrist.
// Trim lines, position and materials follow the usual descriptions of the short
// arm cast (for example StatPearls, "Casting and splinting"): three finger
// breadths below the elbow crease, the distal palmar crease in front, the
// knuckles at the back, the thumb free at its base, the wrist a little extended.
import { BufferAttribute, BufferGeometry, Color, MathUtils, Quaternion, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { wristCarrier } from '../shared/forearm-twist.mjs';
import { createHelperDriver } from '../shared/helpers.mjs';
import { clamp, fittedSkin, lerp, mod, noise, reliefTile, step, surface, wear, worn } from './medical-kit.mjs';

const { abs, atan2, ceil, cos, exp, floor, hypot, max, min, PI, round, sin, sqrt } = Math, tau = 2 * PI;
// Millimetres: from the elbow joint to the rim, from the knuckles to the rim at
// the back and in the palm, the advance of the tape in one turn round the arm.
const start = 48, short = { back: 9, palm: 15 }, pitch = 36;
const room = { forearm: { padding: 4, wall: 6 }, hand: { padding: 2.6, wall: 3.6 } };
// The grid of the measured arm: directions round it and millimetres between rows.
const around = 96, spacing = 2.5;
// The hold of the wrist in degrees, and how far the forearm may turn in it.
const extended = 17, turned = 75;

/**
 * Where a cast holds the wrist, as the fields of a pose: `{ ...castHold({ side: 'l' }) }`
 * next to the rest of the entry. The hand rests with its fingers slightly bent.
 * The cast sets the wrist by itself after every pose. A solver that places
 * the hand can start from this.
 */
export function castHold({ side = 'l' } = {}) {
  if (side !== 'l' && side !== 'r') throw new RangeError('Expected the side of a cast as l or r');
  const name = side === 'l' ? 'left' : 'right', bend = (mcp, pip, dip) => ({ mcp, pip, dip });
  // The back of a hanging hand faces outwards and a little forwards.
  return {
    armOffset: { [name]: { ['wrist_' + side]: { flex: 8, abduct: 15 } } },
    fingers: { [name]: { index: bend(20, 24, 9), middle: bend(24, 28, 11), ring: bend(26, 32, 12), pinky: bend(28, 34, 13) } },
  };
}

// The arm in the frame of its cast, in millimetres from the wrist: `t` runs
// towards the fingers, `w` towards the thumb and `d` out of the back of the hand.
function armFrame({ figure, side }) {
  const s = side > 0 ? '_l' : '_r', at = name => worldPoint(figure.bones[name + s]), hand = at('hand');
  const A = at('middle_01').sub(at('lowerarm')).normalize(), W = at('index_01').sub(at('pinky_01'));
  W.addScaledVector(A, -W.dot(A)).normalize();
  const D = W.clone().cross(A).multiplyScalar(side), q = new Vector3();
  const local = p => { q.copy(p).sub(hand).multiplyScalar(1000); return [q.dot(A), q.dot(W), q.dot(D)]; };
  const world = (t, w, d) => hand.clone().addScaledVector(A, t / 1000).addScaledVector(W, w / 1000).addScaledVector(D, d / 1000);
  return { s, hand, A, W, D, local, world, joint: name => local(at(name)) };
}

// First places where the skin crosses rays from the middle of the arm, on a grid.
function measure(context, frame) {
  const { figure } = context, { s, local, joint } = frame, skin = fittedSkin(figure, 0), { points, index } = skin;
  const [arm, palm] = ['lowerarm|', ''].map(more => skin.carriedBy(new RegExp('^(' + more + 'hand|thumb|index|middle|ring|pinky)_.*' + s.slice(1) + '$')));
  const elbow = joint('lowerarm'), low = elbow[0] + 8, high = joint('index_01')[0] + 6, rows = ceil((high - low) / spacing) + 1;
  const places = new Map(), p = new Vector3(), place = i => {
    if (!places.has(i)) places.set(i, arm(i) > .4 ? [...local(p.fromArray(points, 3 * i)), palm(i)] : null);
    return places.get(i);
  };
  const cuts = Array.from({ length: rows }, () => []);
  for (let k = 0; k < index.length; k += 3) {
    const face = [place(index[k]), place(index[k + 1]), place(index[k + 2])];
    if (!face[0] || !face[1] || !face[2]) continue;
    const from = max(0, ceil((min(face[0][0], face[1][0], face[2][0]) - low) / spacing)), to = min(rows - 1, floor((max(face[0][0], face[1][0], face[2][0]) - low) / spacing));
    for (let row = from; row <= to; row++) {
      const t = low + row * spacing, ends = [];
      for (let e = 0; e < 3; e++) {
        const a = face[e], b = face[(e + 1) % 3];
        if (a[0] < t === b[0] < t) continue;
        const u = (t - a[0]) / (b[0] - a[0]);
        ends.push([1, 2, 3].map(c => lerp(a[c], b[c], u)));
      }
      if (ends.length === 2) cuts[row].push(ends);
    }
  }
  // The middle of the arm, and in the hand a line between the knuckles.
  const [index1, pinky] = [joint('index_01'), joint('pinky_01')], knuckles = [.5 * (index1[1] + pinky[1]), .5 * (index1[2] + pinky[2]) - 2];
  let centres = cuts.map((segments, row) => {
    const t = low + row * spacing, free = step(t, -25, 25);
    let box = [Infinity, -Infinity, Infinity, -Infinity];
    for (const ends of segments) for (const [w, d] of ends) box = [min(box[0], w), max(box[1], w), min(box[2], d), max(box[3], d)];
    return [0, 1].map(c => free < 1 && segments.length ? lerp(.5 * (box[2 * c] + box[2 * c + 1]), knuckles[c], free) : knuckles[c]);
  });
  for (let pass = 0; pass < 6; pass++) centres = centres.map((c, i) => c.map((v, k) => .5 * v + .25 * (centres[max(0, i - 1)][k] + centres[min(rows - 1, i + 1)][k])));
  const radius = new Float64Array(rows * around).fill(Infinity), hold = new Float64Array(rows * around);
  cuts.forEach((segments, row) => {
    const [cw, cd] = centres[row];
    for (const [a, b] of segments) {
      const u = [a[0] - cw, a[1] - cd], v = [b[0] - cw, b[1] - cd];
      let from = atan2(u[0], u[1]), to = atan2(v[0], v[1]), [first, last] = [u, v], ends = [a[2], b[2]];
      if (from > to) [from, to, first, last, ends] = [to, from, last, first, [ends[1], ends[0]]];
      // A segment behind the middle passes the end of the circle.
      if (to - from > PI) [from, to, first, last, ends] = [to, from + tau, last, first, [ends[1], ends[0]]];
      for (let j = ceil(from / tau * around - 1e-9); j <= to / tau * around + 1e-9; j++) {
        const x = sin(tau * j / around), y = cos(tau * j / around), s0 = first[0] * y - first[1] * x, s1 = last[0] * y - last[1] * x, w = s0 === s1 ? 0 : clamp(s0 / (s0 - s1));
        const r = lerp(first[0], last[0], w) * x + lerp(first[1], last[1], w) * y, at = row * around + mod(j, around);
        if (r > 1 && r < radius[at]) [radius[at], hold[at]] = [r, lerp(...ends, w)];
      }
    }
  });
  return { low, rows, centres, radius, hold, elbow };
}

// Values on the grid between its rows and directions.
const reader = ({ low, rows }, grid) => (t, turn) => {
  const y = clamp((t - low) / spacing, 0, rows - 1.001), x = mod(turn / tau * around, around), i = floor(y), j = floor(x), k = (j + 1) % around, u = x - j, v = y - i;
  return lerp(lerp(grid[i * around + j], grid[i * around + k], u), lerp(grid[(i + 1) * around + j], grid[(i + 1) * around + k], u), v);
};
// Neighbours even each other out, `fixed` ones stay.
function blur({ rows }, grid, passes, fixed) {
  let now = grid;
  for (let pass = 0; pass < passes; pass++) {
    const next = now.slice();
    for (let i = 0; i < rows; i++) for (let j = 0; j < around; j++) {
      const at = i * around + j;
      if (fixed?.[at]) continue;
      next[at] = .4 * now[at] + .15 * (now[max(0, i - 1) * around + j] + now[min(rows - 1, i + 1) * around + j] + now[i * around + (j + 1) % around] + now[i * around + (j + around - 1) % around]);
    }
    now = next;
  }
  return now;
}

// The walls of the cast on the measured arm, its rims and the opening for the thumb.
function form(context, frame) {
  const arm = measure(context, frame), { low, rows, centres, radius } = arm, { joint, local } = frame, { bones } = context.figure;
  const middle = t => {
    const y = clamp((t - low) / spacing, 0, rows - 1.001), i = floor(y);
    return [0, 1].map(c => lerp(centres[i][c], centres[i + 1][c], y - i));
  };
  const place = (t, turn, r) => { const [w, d] = middle(t); return [t, w + r * sin(turn), d + r * cos(turn)]; };
  // The thumb leaves where its skin comes past a plane across its first bone.
  const [root, knuckle] = [joint('thumb_01'), joint('thumb_02')], along = knuckle.map((v, k) => v - root[k]), long = hypot(...along);
  // Hands differ in size: this one next to that of the base.
  const size = joint('middle_01')[0] / 85.5, past = p => {
    const off = p.map((v, k) => v - lerp(root[k], knuckle[k], .60)), t = off.reduce((sum, v, k) => sum + v * along[k] / long, 0);
    return min(t, 29 * size - sqrt(max(0, hypot(...off) ** 2 - t * t)));
  };
  const open = Uint8Array.from(radius, (r, k) => +(!(r < Infinity) || past(place(low + floor(k / around) * spacing, tau * (k % around) / around, r)) > 0));
  // The curve round the opening, seen from its middle in the unrolled surface.
  const spots = [], girth = 38;
  for (let i = 0; i < rows; i++) for (let j = 0; j < around; j++) if (open[i * around + j] && radius[i * around + j] < Infinity && low + i * spacing > 5) {
    spots.push([low + i * spacing, girth * ((tau * j / around + PI / 4) % tau - PI / 4)]);
  }
  // Without a measured thumb the opening goes over its joints.
  if (!spots.length) {
    const [t, w, d] = root.map((v, k) => lerp(v, knuckle[k], .6)), [cw, cd] = middle(t);
    spots.push([t, girth * ((mod(atan2(w - cw, d - cd), tau) + PI / 4) % tau - PI / 4)]);
  }
  const hub = [0, 1].map(c => spots.reduce((sum, q) => sum + q[c], 0) / spots.length), petals = 72;
  // The rims below the elbow and before the knuckles, as places along the arm.
  const bend = local(worldPoint(bones['upperarm' + frame.s])), crook = atan2(bend[1] - arm.elbow[1], bend[2] - arm.elbow[2]);
  const loose = noise(context.side > 0 ? 5 : 9), [i1, p1] = [joint('index_01'), joint('pinky_01')];
  const upper = turn => arm.elbow[0] + start + 14 * cos(turn - crook) + 2.2 * (loose(5 * mod(turn / tau, 1), 1, 5) - .5);
  const lower = turn => {
    const [, w] = place(60, turn, 34), u = clamp((w - p1[1]) / (i1[1] - p1[1]), -.12, 1.12);
    return lerp(p1[0], i1[0], u) - lerp(short.palm, short.back, .5 + .5 * cos(turn)) + 6 * exp(-(((mod(turn, tau) - 1.85) / .55) ** 2))
      + 1.6 * (loose(5 * mod(turn / tau, 1), 4, 5) - .5);
  };
  let petal = Array.from({ length: petals }, (_, k) => {
    const turn = tau * k / petals, dt = cos(turn), ds = sin(turn);
    return 2.8 + max(6, ...spots.map(([t, s]) => { const x = t - hub[0], y = s - hub[1], u = x * dt + y * ds; return u > 0 && abs(x * ds - y * dt) < 5 ? u : 0; }));
  });
  // Leave a strap between thumb and index finger.
  const strap = petal.map((r, k) => { const dt = cos(tau * k / petals), s = hub[1] + r * sin(tau * k / petals); return dt > .15 ? (lower(s / girth) - 12.5 - hub[0]) / dt : Infinity; });
  for (let pass = 0; pass < 5; pass++) petal = petal.map((r, k) => min(strap[k], .5 * r + .25 * (petal[mod(k - 1, petals)] + petal[(k + 1) % petals])));
  const petalAt = turn => { const x = mod(turn / tau * petals, petals), i = floor(x); return lerp(petal[i], petal[(i + 1) % petals], x - i); };
  // Millimetres from the rim of the opening, inside it below zero.
  const beside = (t, turn) => { const s = girth * ((mod(turn, tau) + PI / 2) % tau - PI / 2), x = t - hub[0], y = s - hub[1]; return hypot(x, y) - petalAt(atan2(y, x)); };
  // Under the opening and past the knuckles the walls go straight on from what lies around.
  // Beside the strap a ray can still run on into the web of the thumb: nothing
  // there is wider than the side of the index finger.
  const side = round((i1[0] - 6 - low) / spacing), widest = 3 + max(...Array.from({ length: around / 4 }, (_, j) => radius[min(rows - 1, side) * around + j + around / 6]).filter(Number.isFinite));
  const known = Uint8Array.from(radius, (r, k) => +(r < (low + floor(k / around) * spacing > 38 * size ? widest : 75) && beside(low + floor(k / around) * spacing, tau * (k % around) / around) > -1.5));
  let skin = Float64Array.from(radius, (r, k) => known[k] ? r : 0);
  for (let i = 0; i < rows; i++) for (let j = 0; j < around; j++) if (!known[i * around + j]) {
    let sum = 0, total = 0;
    for (let k = 1; k < around / 2 && total < 2; k++) for (const n of [mod(j - k, around), (j + k) % around]) if (known[i * around + n]) { sum += skin[i * around + n] / k; total += 1 / k; }
    skin[i * around + j] = total ? sum / total : i ? skin[(i - 1) * around + j] : 30;
  }
  skin = blur(arm, skin, 120, known);
  const at = k => low + floor(k / around) * spacing, thick = (t, name) => lerp(room.forearm[name], room.hand[name], step(t, -10, 32));
  // Padding evens out the arm. The wall never comes closer to it than half of that.
  // Bent fingers spread the edge of the hand, so there is more on that side.
  const pad = k => thick(at(k), 'padding') + step(at(k), 10, 38) * 2.6 * sqrt(max(0, -sin(tau * (k % around) / around)));
  let inner = blur(arm, Float64Array.from(skin, (r, k) => r + pad(k)), 10);
  for (let pass = 0; pass < 6; pass++) inner = blur(arm, Float64Array.from(inner, (r, k) => max(r, skin[k] + .72 * pad(k))), 3);
  // The hand carries the cast as far as it carries the skin, without the fingers.
  const near = blur(arm, Float64Array.from(arm.hold, (v, k) => known[k] ? v : 1), 14);
  return { ...arm, place, upper, lower, hub, girth, petalAt, beside, thick, skinAt: reader(arm, skin), innerAt: reader(arm, inner), carried: reader(arm, near) };
}

// Millimetres of the outer wall over the padding: the edges of the turns, the
// edges of the layers below, and what the hands of the plasterer left.
function relief({ thick }, smooth, seed) {
  const rough = noise(seed), wide = noise(seed + 1);
  return (t, turn, lap) => {
    const u = mod(turn / tau, 1), below = mod((t + 47 * u) / 47, 1), old = exp(-(((below - .5) / .035) ** 2)) - .6 * step(below, .5, .95) * step(below, 1, .95);
    const swell = rough(t / 26, 5 * u, 0, 5) - .5, rub = wide(t / 9 + 3 * sin(tau * u), 7 * u, 0, 7) - .5;
    return thick(t, 'wall') + (smooth ? .32 * lap + 1.5 * swell + 1.0 * rub : .78 * lap + .20 * old + .7 * swell + .15 * rub);
  };
}

// Normals of a mesh in which some corners are there twice, at a seam.
function light(position, index) {
  const points = new Float32Array(position), first = new Map(), own = Array.from({ length: points.length / 3 }, (_, i) => {
    const key = [0, 1, 2].map(k => round(1e6 * points[3 * i + k])).join();
    if (!first.has(key)) first.set(key, i);
    return first.get(key);
  });
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3)).setIndex(index.map(i => own[i]));
  geometry.computeVertexNormals();
  return own.map(i => new Vector3().fromBufferAttribute(geometry.attributes.normal, i));
}

function cast(context) {
  const { options, figure, side } = context, { material = 'fibreglass', length = 'short', thumb = false } = options, id = 'cast';
  if (!['fibreglass', 'plaster'].includes(material)) throw new RangeError('Expected the material of cast as fibreglass or plaster');
  if (length !== 'short') throw new RangeError('Expected the length of cast as short');
  if (thumb !== false) throw new RangeError('Expected false for cast.thumb: the thumb stays free');
  const smooth = material === 'plaster', dye = new Color(options.color ?? (smooth ? '#e9e4d8' : '#2f62ad')), seed = (side > 0 ? 3 : 8) + (smooth ? 20 : 0);
  const frame = armFrame(context), shape = form(context, frame), high = relief(shape, smooth, seed), { bones, skeleton } = figure;
  const { place, upper, lower, hub, girth, petalAt, beside, innerAt, skinAt, carried } = shape, wander = noise(seed + 4);
  const joints = [wristCarrier(bones, frame.s.slice(1)), 'hand' + frame.s].map(name => skeleton.bones.indexOf(bones[name]));
  const carry = (t, turn) => { const share = clamp(carried(t, turn)); return share > .5 ? [[joints[1], share], [joints[0], 1 - share]] : [[joints[0], 1 - share], [joints[1], share]]; };
  const point = (t, turn, r) => frame.world(...place(t, turn, r));
  // How far the tape stays behind each rim, where the stockinette shows.
  const frill = noise(seed + 6), least = (turn, gap) => clamp(.30 * gap, 3.4, 10.5) + 1.6 * (frill(7 * mod(turn / tau, 1), 2, 7) - .5);
  const cuffs = {
    upper: turn => least(turn, 99),
    lower: turn => least(turn, max(12, beside(lower(turn), turn))),
    opening: turn => { const t = hub[0] + petalAt(turn) * cos(turn), s = (hub[1] + petalAt(turn) * sin(turn)) / girth; return min(6.5, least(turn, max(12, abs(lower(s) - t)))); },
  };
  const covers = (t, turn) => {
    const y = girth * ((mod(turn, tau) + PI / 2) % tau - PI / 2) - hub[1];
    return min(t - upper(turn) - cuffs.upper(turn), lower(turn) - t - cuffs.lower(turn), beside(t, turn) - cuffs.opening(atan2(y, t - hub[0])));
  };

  // The tape: each turn lies half over the one before it, on the side of the
  // hand, so its edges run round the arm as one long slant.
  // Nobody winds it evenly: the slant, the overlap and the line of the edge vary.
  const edge = total => pitch * total / tau + (8 + 5 * wander(total * .11, 7)) * sin(total - .5) + 15 * (wander(total * .16, 1) - .5) + 4 * (wander(total * .45, 5) - .5) + 1.6 * (wander(total * 1.9, 3) - .5);
  const columns = 80, steps = smooth ? 13 : 14, tiles = 12, turns = [floor((upper(0) - 60) / pitch), ceil((lower(0) + 60) / pitch)];
  const raw = { position: [], uv: [], cover: [], skin: [], shade: [], index: [] }, grain = noise(seed + 9);
  const count = turns[1] - turns[0];
  for (let n = 0; n < count * steps + 1; n++) for (let j = 0; j <= columns; j++) {
    const lap = floor(n / steps), k = n % steps, turn = tau * j / columns, total = turn + tau * (turns[0] + lap);
    // Two rows stand close together at the edge.
    const q = k === 0 ? 0 : k === 1 ? .014 : lerp(.014, 1, (k - 1) / (steps - 1)), t = lerp(edge(total), edge(total + tau), q);
    const rise = k === 0 ? 0 : 1 - (q - .014) / .986, r = innerAt(t, turn) + high(t, turn, k === 0 ? 0 : rise);
    raw.position.push(...point(t, turn, r).toArray());
    raw.uv.push(30 * j / columns, tiles * (lap + q));
    raw.cover.push(covers(t, turn));
    raw.skin.push(carry(t, turn));
    // Resin gathers under an edge, and a cast gets grubby where it rubs.
    const worn = 1 - .10 * step(grain(t / 17, 6 * turn / tau, 0, 6), .55, .9), dark = smooth ? 1 - .10 * exp(-q / .03) - .09 * step(grain(t / 31 + 5, 4 * turn / tau, 0, 4), .4, .9) : 1 - .34 * exp(-(1 - q) / .022) * (k ? 1 : 0) - .30 * (k === 0);
    raw.shade.push(worn * dark);
  }
  const wide = columns + 1;
  for (let n = 0; n < count * steps; n++) for (let j = 0; j < columns; j++) {
    const a = n * wide + j, b = a + 1, c = a + wide, d = c + 1;
    if ([a, b, c, d].every(i => raw.cover[i] < 0)) continue;
    raw.index.push(...side > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d]);
  }
  const normals = light(raw.position, raw.index), body = surface(), made = new Map(), p = new Vector3(), q = new Vector3();
  const vertex = (a, b = a, share = 0) => {
    const key = a < b ? a + ' ' + b : b + ' ' + a;
    if (made.has(key)) return made.get(key);
    const mix = (list, size, k) => lerp(list[size * a + k], list[size * b + k], share), skin = share < .5 ? raw.skin[a] : raw.skin[b], tone = mix(raw.shade, 1, 0);
    p.set(...[0, 1, 2].map(k => mix(raw.position, 3, k)));
    made.set(key, body.add(p, q.copy(normals[a]).lerp(normals[b], share).normalize(), skin, [mix(raw.uv, 2, 0), mix(raw.uv, 2, 1)], [tone, tone, tone]));
    return made.get(key);
  };
  for (let k = 0; k < raw.index.length; k += 3) {
    const ring = [], ids = raw.index.slice(k, k + 3);
    ids.forEach((a, j) => {
      const b = ids[(j + 1) % 3], u = raw.cover[a], v = raw.cover[b];
      if (u > 0) ring.push(vertex(a));
      if (u > 0 !== v > 0) ring.push(vertex(min(a, b), max(a, b), a < b ? u / (u - v) : v / (v - u)));
    });
    for (let j = 2; j < ring.length; j++) body.index.push(ring[0], ring[j - 1], ring[j]);
  }

  // Strips along the rims. `spot(share, d)` is the place `d` millimetres into
  // the cast from a rim, and the rows of a profile are [d, radius, shade].
  const rims = [
    { spot: (u, d) => [upper(tau * u) + d, tau * u], cuff: u => cuffs.upper(tau * u), columns: 96, flip: side < 0 },
    { spot: (u, d) => [lower(tau * u) - d, tau * u], cuff: u => cuffs.lower(tau * u), columns: 96, flip: side > 0 },
    { spot: (u, d) => { const r = petalAt(tau * u) + d; return [hub[0] + r * cos(tau * u), (hub[1] + r * sin(tau * u)) / girth]; }, cuff: u => cuffs.opening(tau * u), columns: 72, flip: side < 0 },
  ];
  const strip = (target, { spot, columns, flip }, rows, scale) => {
    const positions = [], index = [], from = target.size, skins = [], uv = [], shades = [];
    for (let i = 0; i < rows.length; i++) for (let j = 0; j <= columns; j++) {
      const u = (j % columns) / columns, { d, r, shade = 1 } = rows[i](u, spot), [t, turn] = spot(u, d);
      positions.push(...point(t, turn, r(t, turn)).toArray());
      skins.push(carry(t, turn));
      uv.push([scale[0] * j / columns, scale[1] * i / (rows.length - 1)]);
      shades.push(shade);
      if (i + 1 < rows.length && j < columns) {
        const a = i * (columns + 1) + j, b = a + 1, c = a + columns + 1, e = c + 1;
        index.push(...flip ? [a, c, b, b, c, e] : [a, b, c, b, e, c]);
      }
    }
    light(positions, index).forEach((n, i) => target.add(p.fromArray(positions, 3 * i), n, skins[i], uv[i], [shades[i], shades[i], shades[i]]));
    for (const i of index) target.index.push(from + i);
  };
  const cotton = surface(), pleat = noise(seed + 12);
  rims.forEach((rim, n) => {
    const outer = (t, turn) => innerAt(t, turn) + high(t, turn, .4), puff = u => .8 * (pleat(23 * u, n, 23) - .5) + 1.1 * (pleat(6 * u, n + 7, 6) - .5);
    const slack = n ? .75 : 1;
    // The padding on the skin, then the cotton from the inside over the rim.
    const lip = share => u => ({
      d: -1.3 * slack * sin(PI * share) - .5 * puff(u) * sin(PI * share) + (share > .5 ? 0 : 1.5 * (1 - 2 * share)),
      r: (t, turn) => lerp(skinAt(t, turn) + 1.5, outer(t, turn) + .1 + .55 * puff(u), .5 - .5 * cos(PI * share)), shade: .72 + .28 * step(share, 0, .5),
    });
    const over = (share, sink) => u => ({ d: 1.4 + share * (rim.cuff(u) + 2.2), r: (t, turn) => outer(t, turn) + .15 + .45 * puff(u) * (1 - share) - sink, shade: share > .6 ? 1 - .32 * step(share * (rim.cuff(u) + 2.2) + 1.4, rim.cuff(u) - 1.6, rim.cuff(u)) : 1 });
    strip(cotton, rim, [u => ({ d: 9, r: (t, turn) => skinAt(t, turn) + 1.2, shade: .55 }), lip(0), lip(.17), lip(.34), lip(.5), lip(.66), lip(.83), lip(1), over(.25, .1), over(.5, .3), over(.8, .7), over(1, 1.6)], [n === 2 ? 44 : 64, 6]);
    // The cut edge of the tape over the cotton.
    const lift = turn => (t, angle) => innerAt(t, angle) + high(t, angle, .55) - turn;
    strip(body, rim, [u => ({ d: rim.cuff(u) - .25, r: lift(1.9), shade: .55 }), u => ({ d: rim.cuff(u) - .1, r: lift(.35), shade: .85 }), u => ({ d: rim.cuff(u) + .5, r: lift(-.12), shade: 1 }), u => ({ d: rim.cuff(u) + 2.6, r: lift(.5), shade: 1 })], [30 * (n === 2 ? .5 : 1), .8]);
  });

  const knit = (x, y) => {
    // Open warp knit: thick wales along the tape, thinner laps that cross
    // between them, and holes in between that the resin only half fills.
    const wale = exp(-(((mod(2 * x, 1) - .5) / .19) ** 2)), swing = .5 + .34 * sin(tau * (2 * y + .5 * floor(2 * x))), lap = exp(-(((mod(2 * x + swing, 1) - .5) / .16) ** 2)), loop = .75 + .25 * cos(tau * 4 * y);
    return max(wale * loop, .8 * lap);
  };
  const gauze = (x, y) => .16 * max(sin(tau * 6 * x) ** 4, sin(tau * 6 * y) ** 4) + .84 * fine(8 * x, 8 * y, 8, 8), fine = noise(seed + 15);
  const wales = (x, y) => abs(sin(PI * 3 * x)) ** .6 * (.8 + .2 * sin(tau * 3 * y));
  const shell = smooth ? { color: dye, roughness: .94, normalMap: reliefTile('Accessory_cast_gauze', 128, gauze, .022, [1, .75]) }
    : { color: dye, roughness: .50, normalMap: reliefTile('Accessory_cast_knit', 128, knit, .055, [1, .5]) };
  const wall = wear(context, id, smooth ? 'plaster' : 'tape', body.build(), { metalness: 0, kind: smooth ? undefined : 'fabric', ...shell });
  wear(context, id, 'cotton', cotton.build(), { color: '#ece7db', roughness: .96, metalness: 0, kind: 'knit', normalMap: reliefTile('Accessory_cast_stockinette', 64, wales, .09, [1, 1]) });
  // A hanging arm keeps this wall off the body.
  wall.userData.onArm = true;
  return hold(context, frame);
}

// The cast keeps the wrist where it was set. The forearm still turns in it.
function hold({ figure }, { s, hand, A, D }) {
  const wrist = figure.bones['hand' + s], bind = wrist.quaternion.clone(), parent = wrist.parent.getWorldQuaternion(new Quaternion()), undo = parent.clone().invert();
  const axis = A.clone().cross(D).normalize(), back = new Quaternion().setFromAxisAngle(axis, MathUtils.degToRad(extended));
  const held = undo.clone().multiply(back).multiply(parent).multiply(bind);
  const along = hand.clone().sub(worldPoint(figure.bones['lowerarm' + s])).normalize().applyQuaternion(undo), drive = createHelperDriver(figure);
  const free = bind.clone().invert(), turn = new Quaternion(), most = MathUtils.degToRad(turned);
  return {
    afterPose() {
      turn.copy(wrist.quaternion).multiply(free);
      if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
      const angle = 2 * atan2(turn.x * along.x + turn.y * along.y + turn.z * along.z, turn.w);
      turn.setFromAxisAngle(along, clamp(angle, -most, most)).multiply(held);
      if (turn.angleTo(wrist.quaternion) < 1e-4) return;
      wrist.quaternion.copy(turn);
      wrist.updateWorldMatrix(false, true);
      drive();
    },
  };
}

export const parts = { cast: worn('cast', ['wrist_l', 'wrist_r'], cast, { measure: () => false, options: ['material', 'length', 'thumb'] }) };
export const catalog = [{ id: 'cast', label: 'Forearm cast', group: 'medical', family: 'male',
  shot: { at: 'lowerarm_l', offset: [.02, -.12, .06], span: .42, az: 40, el: 6, pose: { joints: { shoulder_l: { raise: 25, abduct: 16 }, elbow_l: { flex: 70 } } } } }];
