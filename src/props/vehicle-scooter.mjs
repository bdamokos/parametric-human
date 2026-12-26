// MIT code · CC0 1.0 procedural geometry. A standing electric scooter: deck,
// steering, wheels and brake lever, each of which moves by itself. Metres.
import { BufferGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, Group, Quaternion, TubeGeometry, Vector3 } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { barFrame, leverAt, readEScooter } from '../shared/vehicle.mjs';
import { addGrain } from './aid-grain.mjs';
import { turned } from './aid-joints.mjs';
import { DETAIL, builder, dress, smoothNormals, v } from './parts.mjs';

const looks = {
  frame: { color: '#5a5d62', roughness: .44, metalness: .4 }, accent: { color: '#e4571b', roughness: .42 },
  plastic: { color: '#212327', roughness: .58 }, rubber: { color: '#191a1c', roughness: .88 }, tyre: { color: '#28292b', roughness: .9 },
  metal: { color: '#b4b8bd', roughness: .3, metalness: .9 }, glass: { color: '#08090b', roughness: .12 },
  lamp: { color: '#c9d2d9', roughness: .1 }, tail: { color: '#a5121a', roughness: .22 }, digits: { color: '#dfeaf2', roughness: .5 },
};
const SHINE = { lamp: ['#fff4e0', 2.6], tail: ['#ff1010', .7], digits: ['#e8f4ff', 1.1] };
const X = v(1, 0, 0), UP = v(0, 1, 0), AHEAD = v(0, 0, 1);
const plus = (p, ...steps) => steps.reduce((q, [way, far]) => q.addScaledVector(way, far), p.clone());

// A rectangle of half sides a and b with corners rounded to r, in the plane of u and w.
function rounded(b, at, u, w, a, c, r) {
  const steps = b.detail.close ? 6 : b.detail.spokes ? 2 : r > .0105 ? 1 : 0, ring = [];
  r = steps ? Math.min(r, a * .999, c * .999) : 0;
  for (let q = 0; q < 4; q++) for (let i = 0; i <= steps; i++) {
    const t = Math.PI / 2 * (q + i / (steps || 1)), x = q === 0 || q === 3 ? 1 : -1, y = q < 2 ? 1 : -1;
    ring.push(plus(at, [u, x * (a - r) + r * Math.cos(t)], [w, y * (c - r) + r * Math.sin(t)]));
  }
  return ring;
}

// A closed skin over rings of equal length, flat at both ends, facing outwards.
function skin(b, material, rings) {
  const p = [], n = rings[0].length, face = (...c) => {
    if (c.some((q, i) => q.distanceToSquared(c[(i + 1) % 3]) < 1e-14)) return;
    for (const q of c) p.push(q.x, q.y, q.z);
  };
  for (let i = 1; i < rings.length; i++) for (let j = 0; j < n; j++) {
    const k = (j + 1) % n, [s, t, q, o] = [rings[i - 1][j], rings[i - 1][k], rings[i][k], rings[i][j]];
    face(s, t, q); face(s, q, o);
  }
  for (const [ring, back] of [[rings[0], true], [rings.at(-1), false]]) for (let j = 1; j < n - 1; j++) back ? face(ring[0], ring[j + 1], ring[j]) : face(ring[0], ring[j], ring[j + 1]);
  let volume = 0;
  const [x, y, z] = p;
  for (let i = 0; i < p.length; i += 9) {
    const [a, c, d] = [0, 3, 6].map(k => v(p[i + k] - x, p[i + k + 1] - y, p[i + k + 2] - z));
    volume += a.dot(c.cross(d));
  }
  if (volume < 0) for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) [p[i + 3 + k], p[i + 6 + k]] = [p[i + 6 + k], p[i + 3 + k]];
  const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(p, 3));
  smoothNormals(g);
  b.put(material, g);
}

// A cushion-shaped plate: half sides a along u and c along w, `thick` from `at` along `out`.
function plate(b, material, at, u, w, [a, thick, c], r, bevel = Math.min(thick * .45, .004)) {
  const out = u.clone().cross(w).normalize(), steps = b.detail.close ? 3 : b.detail.spokes ? 1 : 0;
  const edge = Array.from({ length: steps + 1 }, (_, i) => { const t = Math.PI / 2 * i / Math.max(1, steps); return steps ? [bevel * (1 - Math.sin(t)), bevel * (1 - Math.cos(t))] : [0, 0]; });
  const rings = [...edge.map(([far, up]) => [far, -thick / 2 + up]), ...edge.reverse().map(([far, up]) => [far, thick / 2 - up])];
  skin(b, material, rings.map(([far, up]) => rounded(b, plus(at, [out, up]), u, w, a - far, c - far, Math.max(.0004, r - far))));
}

// A bar of rounded section along a line in the plane x = `x`: stations are
// [y, z, half width, half height, corner].
function limb(b, material, stations, x = 0) {
  const points = stations.map(([y, z]) => v(x, y, z)), curve = new CatmullRomCurve3(points, false, 'centripetal'), each = b.detail.close ? 5 : b.detail.spokes ? 2 : 1, last = stations.length - 1;
  skin(b, material, Array.from({ length: last * each + 1 }, (_, i) => {
    const t = i / each, k = Math.min(last - 1, Math.floor(t)), f = t - k, s = f * f * (3 - 2 * f), way = curve.getTangent(t / last), size = [2, 3, 4].map(j => stations[k][j] + s * (stations[k + 1][j] - stations[k][j]));
    return rounded(b, curve.getPoint(t / last), X, way.clone().cross(X).normalize(), ...size);
  }));
}

const cap = (b, material, at, way, r, high = .003, round = .0012) => turned(b, material, at, way, [[0, r], [high - round, r], [high, r - round], [high, 0]], b.detail.close ? 28 : b.detail.spokes ? 14 : 6);
function screw(b, at, way, r = .0035) {
  if (!b.detail.spokes) return;
  turned(b, 'metal', at, way, b.detail.close ? [[0, r], [.0008, r], [.0014, r * .8], [.0014, r * .5], [.0004, r * .42], [.0004, 0]] : [[0, r], [.0012, r * .8], [.0012, 0]], b.detail.close ? 18 : 6);
}

// Turned about X.
const lathe = (b, material, profile, [x, y, z] = [0, 0, 0], round) => turned(b, material, v(x, y, z), X, profile, round);
// A thin pipe or cable through points.
const pipe = (b, material, points, r, segments, sides) => b.put(material, new TubeGeometry(new CatmullRomCurve3(points.map(p => p.isVector3 ? p : v(...p)), false, 'centripetal'), segments, r, sides));
// Flat faces given as four corners each.
function quads(b, material, list) {
  const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(list.flatMap(c => [0, 1, 2, 0, 2, 3].flatMap(k => c[k])), 3));
  smoothNormals(g);
  b.put(material, g);
}

// An air-filled tyre: smooth walls, and blocks between grooves on the crown.
function tyre(b, r, width) {
  const w = width / 2, { close, spokes } = b.detail, deep = spokes ? .0021 : 0, side = close ? 9 : spokes ? 4 : 2, wall = r * .62;
  // The section from the bead over the crown, by an angle from the middle.
  const section = a => [w * Math.sin(a) * (1 - .1 * Math.cos(a) ** 2), wall + (r - wall) * Math.max(0, Math.cos(a)) ** .72];
  const list = Array.from({ length: 2 * side + 1 }, (_, i) => { const [x, q] = section((i / side - 1) * Math.PI / 2 * .995); return [x, q - deep * Math.min(1, Math.max(0, (q - wall) / (r - wall) - .5) * 4)]; });
  lathe(b, 'tyre', [[-w * .72, wall - .006], ...list, [w * .72, wall - .006]], undefined, close ? 96 : spokes ? 32 : 13);
  if (!spokes) return;
  const count = close ? 40 : 22, step = 2 * Math.PI / count, faces = [], across = close ? 4 : 1;
  const blocks = close ? [[-.1, .1, 0, 0], [.19, .55, .1, .5], [-.19, -.55, .1, .5], [.64, 1.02, .6, .3], [-.64, -1.02, .6, .3]] : [[.07, .5, 0, .4], [-.07, -.5, .5, .4], [.6, 1, .5, .3], [-.6, -1, 0, .3]];
  for (let i = 0; i < count; i++) for (const [from, to, late, lean] of blocks) {
    const row = (e, u, sunk) => { const f = from + (to - from) * u, [x, q] = section(f), a = (i + late + lean * u + (e ? .64 : 0)) * step, y = q - sunk; return [x, y * Math.cos(a), y * Math.sin(a)]; };
// Seen from outside, blocks on one side run the other way round.
    const quad = (...c) => faces.push(to > from ? c.reverse() : c);
    for (let k = 0; k < across; k++) {
      const [u, m] = [k / across, (k + 1) / across];
      quad(row(0, u, 0), row(1, u, 0), row(1, m, 0), row(0, m, 0));
      quad(row(0, m, deep), row(0, u, deep), row(0, u, 0), row(0, m, 0));
      quad(row(1, u, deep), row(1, m, deep), row(1, m, 0), row(1, u, 0));
    }
    quad(row(0, 0, deep), row(1, 0, deep), row(1, 0, 0), row(0, 0, 0));
    quad(row(1, 1, deep), row(0, 1, deep), row(0, 1, 0), row(1, 1, 0));
  }
  quads(b, 'tyre', faces);
}

// Turned about X on both sides of the wheel.
const both = (b, material, profile, round) => {
  lathe(b, material, profile, undefined, round);
  lathe(b, material, profile.map(([x, r]) => [-x, r]).reverse(), undefined, round);
};

function wheel(detail, { radius: r, width }, motor, materials, name, side = 1) {
  const b = builder(detail), w = width / 2, rim = r * .62, turns = detail.close ? 72 : detail.spokes ? 20 : 10, bolts = detail.close ? 8 : 6;
  tyre(b, r, width);
  if (!detail.spokes) {
    // Far away both are a dished disc or a ring with five spokes.
    if (motor) both(b, 'frame', [[w * .8, rim + .002], [w * .9, rim * .7], [w * .9, 0]], turns);
    else {
      both(b, 'frame', [[0, rim - .008], [w * .8, rim - .006], [w * .8, rim + .002]].reverse(), turns);
      lathe(b, 'metal', [[-w * .8, 0], [-w * .8, .026], [w * .8, .026], [w * .8, 0]], undefined, turns);
      for (let i = 0; i < 5; i++) { const a = 2 * Math.PI * i / 5, c = Math.cos(a), s = Math.sin(a), at = (q, x) => [0, q * c - x * s, q * s + x * c]; for (const k of [-1, 1]) quads(b, 'frame', [[at(.02, .008 * k), at(.02, -.008 * k), at(rim, -.008 * k), at(rim, .008 * k)]]); }
    }
  } else if (motor) {
    // The motor fills the wheel: a shallow cover on each side, with a step and screws.
    both(b, 'frame', [[w * .5, rim + .002], [w * .8, rim + .0005], [w * .84, rim - .003], [w * .7, rim - .006], [w * .72, rim - .012], [w * .92, rim - .02], [w * .96, rim * .42], [w * .8, rim * .38], [w * .8, .0]], turns);
    for (const k of [-1, 1]) for (let i = 0; i < bolts; i++) { const a = 2 * Math.PI * (i + .5) / bolts, q = rim - .0265; screw(b, v(k * w * .925, q * Math.cos(a), q * Math.sin(a)), v(k, 0, 0), .0032); }
    both(b, 'accent', [[w * .945, rim * .56], [w * .985, rim * .55], [w * .985, rim * .51], [w * .95, rim * .5]], turns);
  } else {
    both(b, 'frame', [[0, rim - .009], [w * .5, rim - .009], [w * .7, rim - .007], [w * .84, rim - .003], [w * .8, rim + .0005], [w * .5, rim + .002]].reverse(), turns);
    lathe(b, 'frame', [[-w * .7, 0], [-w * .7, .017], [-w * .5, .02], [w * .5, .02], [w * .7, .017], [w * .7, 0]], undefined, turns);
    // The drum of the brake, on the side of the cable.
    const drum = [[w * .2, .02], [w * .2, .031], [w * .78, .031], [w * .84, .029], [w * .84, 0]];
    lathe(b, 'metal', side > 0 ? drum : drum.map(([x, r]) => [-x, r]).reverse(), undefined, turns);
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) {
      const a = 2 * Math.PI * i / 5, turn = a + s * .2, from = v(0, .016 * Math.cos(a + s * .55), .016 * Math.sin(a + s * .55)), to = v(0, (rim - .007) * Math.cos(turn), (rim - .007) * Math.sin(turn)), way = to.clone().sub(from).normalize(), wide = way.clone().cross(X);
      skin(b, 'frame', [[from, 1.25], ...detail.close ? [[from.clone().lerp(to, .45), .9]] : [], [to, 1.05]].map(([p, f]) => rounded(b, p, X, wide, w * .4 * f, .0036 * f, .0022)));
    }
    b.rod('metal', [w * .3, (rim - .01) * Math.cos(.63), (rim - .01) * Math.sin(.63)], [w * .3, (rim - .027) * Math.cos(.63), (rim - .027) * Math.sin(.63)], .0026);
  }
  return b.group(materials, name);
}

// A bent sheet over a wheel, from angle `from` to `to`, counted from the top to the front.
function mudguard(b, material, [, y, z], r, half, from, to) {
  const n = b.detail.close ? 40 : b.detail.spokes ? 12 : 4, across = b.detail.close ? 12 : b.detail.spokes ? 4 : 2, thick = .0022;
  skin(b, material, Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, a = from + (to - from) * t, end = Math.min(t, 1 - t) * Math.abs(to - from) * r, h = half * (end < .014 ? .72 + .28 * Math.sqrt(1 - (1 - end / .014) ** 2) : 1);
    const at = (u, q) => { const d = q - .007 * Math.abs(u) ** 3; return v(h * u, y + d * Math.cos(a), z + d * Math.sin(a)); };
    const row = Array.from({ length: across + 1 }, (_, j) => 2 * j / across - 1);
    return [...row.map(u => at(u, r + thick)), ...row.reverse().map(u => at(u * .97, r))];
  }));
}

function makeFrame(b, scooter, { at, axis }) {
  const { deck, wheels: { rear, radius, width } } = scooter, { top, from, to } = deck, half = deck.width / 2, low = top - deck.thick, middle = (from + to) / 2, long = (to - from) / 2, { close, spokes } = b.detail, mat = .0045;
  const A = v(...axis), F = X.clone().cross(A), on = y => plus(v(...at), [A, (y - at[1]) / A.y]);
  // The deck is a long shell, the battery below it a tray with a seam between them.
  const lid = top - mat + .001;
  plate(b, 'frame', v(0, (low + lid) / 2, middle), AHEAD, X, [long, lid - low, half], .04, .009);
  plate(b, 'plastic', v(0, low - .008, middle - .01), AHEAD, X, [long - .035, .022, half - .02], .03, .007);
  for (const x of [-1, 1]) {
    if (spokes) plate(b, 'accent', v(x * half, (low + lid) / 2 - .004, middle - .01), AHEAD, UP, [long - .075, .0012, .0035], .003, .0004);
    for (const z of [-.6, -.2, .2, .6]) if (close) screw(b, v(x * (half - .032), low - .019, middle + z * long), v(0, -1, 0));
  }
  // The mat, with leaning ribs that end at the height of the soles.
  plate(b, 'rubber', v(0, top - .0035, middle), AHEAD, X, [long - .012, .004, half - .009], .032, .001);
  if (spokes) {
    const rows = close ? 32 : 15, room = long - .034, size = close ? .0036 : .005;
    for (let i = 0; i < rows; i++) for (const k of [-1, 1]) {
      const z = middle + room * (2 * i / (rows - 1) - 1), end = Math.max(0, Math.abs(z - middle) - (long - .046)), wide = (half - .02 - end * .55 - .005) / 2, way = v(k, 0, -.42).normalize(), side = way.clone().cross(UP), at = v(k * (.005 + wide), top, z + .004);
      const ring = (far, down) => [[-1, -.5], [-.94, -1], [.94, -1], [1, -.5], [1, .5], [.94, 1], [-.94, 1], [-1, .5]].map(([x, y]) => plus(at, [way, x * (wide * 1.05 + far)], [side, y * (size + far)], [UP, -down]).toArray());
      const over = ring(-.0009, 0), foot = ring(0, .002);
      quads(b, 'rubber', [[0, 1, 2, 3], [0, 3, 4, 7], [4, 5, 6, 7]].map(c => c.map(j => over[j]).reverse()).concat(over.map((_, j) => [over[j], over[(j + 1) % 8], foot[(j + 1) % 8], foot[j]])));
    }
  } else plate(b, 'rubber', v(0, top - .001, middle), AHEAD, X, [long - .02, .002, half - .016], .03);
  // The neck: a cast knee from the deck, the folding joint, and the arm up to the head.
  const joint = v(0, low + .062, to + .044), head = on(at[1] + .115), way = head.clone().sub(joint).normalize();
  limb(b, 'frame', [[low + .029, to - .05, half - .024, .019, .012], [low + .031, to - .008, half - .03, .021, .014], [low + .044, to + .026, .038, .021, .014], [joint.y, joint.z, .031, .02, .012]]);
  limb(b, 'frame', [[joint.y, joint.z, .029, .019, .012], [joint.y + way.y * .05, joint.z + way.z * .05, .025, .019, .014], [head.y - .03, head.z - .024, .0225, .019, .015], [head.y + .022, head.z - .013, .019, .016, .0145], [head.y + .044, head.z - .004, .014, .012, .0115]]);
  b.rod('plastic', [-.038, joint.y, joint.z], [.038, joint.y, joint.z], .0205);
  for (const k of [-1, 1]) {
    if (spokes) cap(b, 'frame', v(k * .037, joint.y, joint.z), v(k, 0, 0), .0225, .006, .002);
    if (spokes) cap(b, 'metal', v(k * .043, joint.y, joint.z), v(k, 0, 0), .009, .0025, .001);
  }
  if (spokes) {
    // The latch lies along the arm.
    const across = way.clone().cross(X), latch = plus(joint, [X, -.0465], [way, .036]);
    plate(b, 'accent', latch, way, across, [.038, .007, .0085], .007, .002);
  }
  // The head of the steering, with a ring at each end.
  const h = on(at[1] + .058), tall = on(at[1] + .162).distanceTo(h);
  turned(b, 'frame', h, A, !spokes ? [[0, .03], [tall + .004, .03]] : [[0, 0], [0, .0275], [.002, .0305], [.014, .0305], [.017, .0285], [tall - .017, .0285], [tall - .014, .0305], [tall - .002, .0305], [tall, .0275], [tall, 0]], close ? 40 : spokes ? 14 : 6);
  if (close) plate(b, 'accent', plus(on(at[1] + .11), [F, .0288]), X, A, [.006, .0016, .02], .005, .0006);
  // Two arms hold the rear wheel, with a cover over the end of the axle.
  const axle = v(0, radius, rear), gap = width / 2 + .009;
  for (const k of [-1, 1]) {
    limb(b, 'frame', [[low + .028, from + .05, .009, .02, .006], [low + .024, from - .005, .008, .019, .006], [radius + .003, rear + .045, .006, .0165, .005], [radius, rear - .004, .006, .017, .0055]], k * (gap + .007));
    if (spokes) cap(b, 'frame', v(k * (gap + .008), radius, rear), v(k, 0, 0), .0205, .008, .003);
    if (spokes) { cap(b, 'plastic', v(k * (gap + .016), radius, rear), v(k, 0, 0), .0125, .003, .0012); b.rod('metal', [k * width * .3, radius, rear], [k * (gap + .004), radius, rear], .007); }
  }
  // The mudguard, its two stays, the tail light and a reflector.
  mudguard(b, 'plastic', axle.toArray(), radius + .013, width / 2 + .009, .86, -1.42);
  const bend = (a, r) => v(0, radius + r * Math.cos(a), rear + r * Math.sin(a));
  if (spokes) for (const k of [-1, 1]) pipe(b, 'metal', [plus(bend(-.95, radius + .010), [X, k * (width / 2 + .0095)]), plus(axle, [X, k * (gap + .0145)], [AHEAD, -.012], [UP, .008])], .0024, 1, close ? 10 : 6);
  if (spokes) plate(b, 'plastic', plus(bend(.74, radius + .008), [AHEAD, .006], [UP, -.014]), X, v(0, .92, -.4).normalize(), [.017, .006, .022], .004, .0015);
  const out = v(0, Math.cos(-1.02), Math.sin(-1.02)), down = X.clone().cross(out);
  plate(b, 'plastic', bend(-1.02, radius + .019), X, down, [.027, .012, .021], .01, .004);
  plate(b, 'tail', bend(-1.02, radius + .025), X, down, [.0225, .006, .0165], .008, .0025);
  if (spokes) {
    // The stand, folded back below the edge of the deck, and the cap of the socket.
    const x = half - .016, y = low - .011;
    plate(b, 'metal', v(x, y + .004, middle + .05), AHEAD, X, [.02, .012, .011], .006, .002);
    pipe(b, 'metal', [[x + .002, y - .002, middle + .05], [x + .004, y - .004, middle - .1], [x + .012, y - .002, middle - .135]], .0062, close ? 24 : 6, close ? 16 : 8);
    b.ball('rubber', v(x + .013, y - .002, middle - .138), .0085);
    cap(b, 'rubber', v(-half + .001, (low + lid) / 2 - .002, to - .06), v(-1, 0, 0), .0105, .0028, .001);
  }
}

// Seven strokes of a digit: from [x, y] to [x, y] in half heights.
const strokes = [[-.5, 1, .5, 1], [.5, 1, .5, 0], [.5, 0, .5, -1], [-.5, -1, .5, -1], [-.5, 0, -.5, -1], [-.5, 1, -.5, 0], [-.5, 0, .5, 0]];
const shapes = { 1: [1, 2], 8: [0, 1, 2, 3, 4, 5, 6] };

function makeSteering(b, scooter, { at, axis, bar }) {
  const { bar: { half, grip, length }, wheels: { front, radius, width } } = scooter, { close, spokes } = b.detail, B = v(...bar), A = v(...axis), F = X.clone().cross(A), k = scooter.bar.lever === 'left' ? 1 : -1, inner = half - length;
  const on = y => plus(v(...at), [A, (y - at[1]) / A.y]), P = (x, y, z) => v(B.x + x, B.y + y, B.z + z), high = plus(B, [A, 0]).distanceTo(on(at[1] + .165));
  // The fork: a crown over the tyre and a leg on each side, with a round end on the axle.
  const crown = on(at[1] + .043), axle = v(0, radius, front), gap = width / 2 + .010;
  plate(b, 'frame', crown, X, F, [gap + .012, .023, .024], .014, .005);
  for (const s of [-1, 1]) {
    limb(b, 'frame', [[crown.y + .004, crown.z, .0065, .02, .006], [crown.y - .035, crown.z + .007, .0065, .019, .006], [radius + .035, front - .025, .006, .0155, .0055], [radius - .004, front, .006, .0155, .0055]], s * (gap + .0055));
    if (spokes) cap(b, 'frame', v(s * (gap + .007), radius, front), v(s, 0, 0), .0185, .008, .003);
    if (spokes) { cap(b, 'accent', v(s * (gap + .015), radius, front), v(s, 0, 0), .0115, .0025, .001); b.rod('metal', [s * width * .3, radius, front], [s * (gap + .004), radius, front], .006); }
  }
  mudguard(b, 'plastic', axle.toArray(), radius + .010, width / 2 + .006, .98, -1.62);
  // The stem: a clamped collar, a thick tube, and the neck of the cockpit.
  const foot = on(at[1] + .165);
  if (spokes) b.rod('plastic', on(at[1] + .05).toArray(), foot.toArray(), .024);
  turned(b, 'frame', foot, A, !spokes ? [[0, 0], [0, .03], [.035, .029], [.06, .025], [high - .1, .024]] : [[0, 0], [0, .029], [.0015, .0305], [.03, .0305], [.034, .029], [.05, .0258], [.06, .0252], [high - .1, .0238], [high - .02, .0238], [high - .02, 0]], close ? 40 : spokes ? 14 : 6);
  if (spokes) {
    turned(b, 'accent', plus(foot, [A, .0345]), A, [[0, .0285], [0, .0302], [.0035, .0296], [.0035, .0275]]);
    plate(b, 'plastic', plus(foot, [A, .016], [F, -.032]), X, A, [.011, .012, .011], .004, .002);
    screw(b, plus(foot, [A, .016], [F, -.038]), F.clone().negate());
  }
  const section = (up, a, c, r, ahead = 0) => rounded(b, plus(B, [A, up], [F, ahead]), X, F, a, c, r);
  skin(b, 'plastic', [section(-.105, .0248, .0248, .0245), section(-.103, .0262, .0262, .0255), section(-.07, .0266, .0272, .025), section(-.035, .029, .03, .021, .001), section(-.008, .032, .032, .018, .002), section(.008, .033, .032, .016, .002), section(.013, .03, .029, .014, .002)].filter((_, i) => close || (spokes ? [0, 1, 3, 4, 5, 6] : [1, 3, 6]).includes(i)));
  // The display leans towards the rider.
  const lean = .5, over = v(0, Math.cos(lean), -Math.sin(lean)), ahead = X.clone().cross(over), pod = plus(B, [over, .023], [ahead, .006]);
  plate(b, 'plastic', pod, X, ahead, [.034, .021, .048], .015, .006);
  plate(b, 'glass', plus(pod, [over, .0102]), X, ahead, [.0285, .0022, .042], .011, .0008);
  if (spokes) {
    const lit = [], mark = (x, y, a, c) => lit.push([[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([p, q]) => plus(pod, [over, .0115], [X, p * a - x], [ahead, y + q * c]).toArray()));
    [1, 8].forEach((digit, i) => shapes[digit].forEach(n => {
      const [x, y, p, q] = strokes[n], c = (i - .5) * .017 - .0052;
      mark(c + (x + p) / 2 * .0105, .010 + (y + q) / 2 * .0095, x === p ? .0008 : .0042, x === p ? .0039 : .0008);
    }));
    for (let i = 0; i < 5; i++) mark((i - 2) * .0072, -.013, .0027, .0016);
    quads(b, 'digits', lit);
    cap(b, 'rubber', plus(pod, [over, .0108], [ahead, -.029]), over, .0062, .0014, .0005);
  }
  // The headlight looks out of the neck of the cockpit.
  const beam = v(0, -.06, 1).normalize(), eye = plus(B, [A, -.052], [F, .026]);
  turned(b, 'plastic', eye, beam, spokes ? [[-.012, .0205], [.006, .0215], [.0095, .0205], [.0095, .0178], [.0065, .0172]] : [[-.012, .021], [.0065, .021]], close ? 40 : spokes ? 14 : 6);
  turned(b, 'lamp', eye, beam, spokes ? [[.0052, .0132], [.0078, .0115], [.0094, .006], [.0098, 0]] : [[.0065, .021], [.0095, 0]], close ? 40 : spokes ? 14 : 6);
  if (spokes) turned(b, 'metal', eye, beam, [[.0068, .0176], [.0052, .0128]], close ? 40 : 14);
  // The bar, and grips with shallow grooves between raised flanges.
  b.rod('frame', P(1 - inner - 1, 0, 0).toArray(), P(inner, 0, 0).toArray(), .0135);
  const steps = close ? 20 : 5, ends = !spokes ? [[inner, .0125], [inner, grip]] : [[inner, .0125], [inner, grip + .0022], [inner + .0028, grip + .0022], [inner + .0042, grip]], tail = spokes ? [[half - .009, grip], [half - .0078, grip + .0012], [half - .002, grip + .0012], [half, grip - .001], [half, 0]] : [[half, grip], [half, 0]];
  const ridges = spokes ? Array.from({ length: steps }, (_, i) => { const p = length - .0132, a = inner + .0042 + p * (i + .5) / steps, wide = close ? .0021 : .004; return close ? [[a - wide, grip], [a - wide / 2, grip - .0011], [a + wide / 2, grip - .0011], [a + wide, grip]] : [[a - wide, grip], [a, grip - .0013], [a + wide, grip]]; }).flat() : [];
  const profile = [...ends, ...ridges, ...tail], turns = close ? 32 : spokes ? 11 : 6;
  lathe(b, 'rubber', profile, bar, turns);
  lathe(b, 'rubber', profile.map(([x, r]) => [-x, r]).reverse(), bar, turns);
  // The bracket of the brake lever, and the thumb throttle on the other side.
  const ring = (material, x, r, wide) => lathe(b, material, [[-wide, 0], [-wide, r - .0015], [.0015 - wide, r], [wide - .0015, r], [wide, r - .0015], [wide, 0]], P(x, 0, 0).toArray(), close ? 40 : spokes ? 10 : 6);
  const { pivot } = leverAt(scooter), hinge = P(...pivot);
  ring('plastic', pivot[0] - k * .001, .0185, .0115);
  plate(b, 'plastic', P(pivot[0] - k * .001, pivot[1], .022), X, AHEAD, [.0125, .0155, .021], .008, .003);
  if (spokes) cap(b, 'metal', plus(hinge, [UP, .0075]), UP, .0045, .0018, .0007);
  const t = -k * (inner - .0165);
  if (spokes) ring('plastic', t, .0205, .0135);
  if (spokes) {
    const down = v(0, -.5, -.86).normalize();
    plate(b, 'plastic', P(t, -.0165, -.012), X, down, [.0085, .009, .016], .004, .002);
    plate(b, 'accent', P(t, -.0262, -.0315), X, down, [.0125, .0065, .0125], .005, .002);
    // The bell, with the spring for the thumb.
    const x = k * .055;
    ring('plastic', x, .0162, .0055);
    turned(b, 'metal', P(x, .0155, .004), UP, [[0, .0135], [.0015, .0148], [.005, .0144], [.0095, .0115], [.0125, .0065], [.0136, 0]]);
    plate(b, 'plastic', P(x, .0195, -.0145), X, v(0, .8, -.6), [.0035, .0035, .008], .002, .001);
  }
  // The cable of the brake leaves the lever, runs down the stem and ends on the drum.
  const s = k, beside = (y, off = .019, before = .0185) => plus(on(y), [X, s * off], [F, before]), leg = gap + .0135;
  const run = [P(pivot[0] - k * .012, pivot[1], .036), P(k * .058, -.011, .047), P(k * .036, -.04, .054), beside(B.y - .115, .025, .026), beside(B.y - .17), beside(B.y - .4), beside(at[1] + .42), beside(at[1] + .25), beside(at[1] + .2, .024, .029), beside(at[1] + .11, .03, .036), v(k * leg, radius + .085, front - .036), v(leg * k, radius + .045, front - .03)];
  pipe(b, 'accent', run, .0024, close ? 120 : spokes ? 32 : 12, close ? 10 : spokes ? 5 : 3);
  if (spokes) {
    for (const y of [B.y - .2, B.y - .42, at[1] + .4]) plate(b, 'plastic', plus(beside(y), [F, .0012], [X, s * .001]), X.clone().multiplyScalar(.7).addScaledVector(F, -s * .7).normalize(), A, [.0055, .0062, .005], .002, .001);
    cap(b, 'metal', v(k * (leg - .003), radius + .045, front - .03), v(0, -1, 0), .004, .012, .001);
    pipe(b, 'metal', [v(k * (leg + .001), radius + .034, front - .03), v(k * (leg + .002), radius + .012, front - .012)], .0022, 1, 6);
  }
}

// The blade of the lever, from its hinge. The rod of `leverAt` lies inside it.
function makeLever(b, scooter) {
  const { a, b: end, radius, pivot } = leverAt(scooter), from = v(...a).sub(v(...pivot)), to = v(...end).sub(v(...pivot)), at = t => from.clone().lerp(to, t);
  const steps = b.detail.close ? 14 : b.detail.spokes ? 4 : 1, path = [[v(0, 0, .004), .006, .0055], [from.clone().multiplyScalar(.5).add(v(0, 0, .006)), .0062, .006]];
  for (let i = 0; i <= steps; i++) { const t = i / steps; path.push([at(t), radius, .0078 - .0014 * t]); }
  if (b.detail.spokes) path.push([at(1.02), radius * .88, .0056], [at(1.04), radius * .45, .003]);
  const curve = new CatmullRomCurve3(path.map(([p]) => p), false, 'centripetal'), last = path.length - 1;
  skin(b, 'metal', path.map(([p, thick, high], i) => rounded(b, p, UP, curve.getTangent(i / last).cross(UP).normalize(), high, thick, thick * .85)));
  b.rod('metal', [0, -.0085, 0], [0, .0085, 0], .0075);
}

export function createEScooter(scooter, options = {}) {
  const { level = 'live', colors = {} } = options;
  expectOptions(options, ['level', 'colors'], 'option for a scooter');
  expectOptions(colors, Object.keys(looks), 'colour of a scooter');
  scooter = readEScooter(scooter);
  const detail = DETAIL[level], root = new Group(), frame = barFrame(scooter), { wheels } = scooter;
  if (!detail) throw RangeError('Unknown level ' + level);
  const all = dress(colors, looks), materials = Object.fromEntries(Object.keys(looks).map(key => [key, all[key]])), spare = Object.keys(all).filter(key => !(key in looks));
  for (const key of spare) all[key].dispose();
  const grain = detail.close ? addGrain(materials) : [];
  for (const [key, [glow]] of Object.entries(SHINE)) materials[key].emissive = new Color(glow);
  root.name = 'E_Scooter';
  const part = (name, make) => { const b = builder(detail); make(b); return b.group(materials, name); };
  const fixed = part('frame', b => makeFrame(b, scooter, frame)), steering = part('steering', b => makeSteering(b, scooter, frame));
  // Drawn where it stands, and moved to turn about its own origin.
  for (const mesh of steering.children) mesh.geometry.translate(...frame.at.map(x => -x));
  steering.position.set(...frame.at);
  const front = wheel(detail, wheels, false, materials, 'front_wheel', scooter.bar.lever === 'left' ? 1 : -1), rear = wheel(detail, wheels, true, materials, 'rear_wheel'), lever = part('lever', b => makeLever(b, scooter));
  front.position.set(0, wheels.radius, wheels.front).sub(steering.position);
  rear.position.set(0, wheels.radius, wheels.rear);
  lever.position.set(...leverAt(scooter).pivot).add(v(...frame.bar)).sub(steering.position);
  steering.add(front, lever);
  fixed.add(rear);
  root.add(fixed, steering);
  root.userData.scooter = scooter;
  root.userData.lamps = { materials, lights: false, brake: 0 };
  root.userData.dispose = () => { root.traverse(o => o.geometry?.dispose()); Object.values(materials).forEach(m => m.dispose()); grain.forEach(map => map.dispose()); };
  shine(root, {});
  return root;
}

function shine(root, { lights, brake }) {
  const lamps = root.userData.lamps, { materials } = lamps;
  if (lights !== undefined) lamps.lights = lights;
  if (brake !== undefined) lamps.brake = brake;
  materials.lamp.emissiveIntensity = lamps.lights ? SHINE.lamp[1] : 0;
  materials.tail.emissiveIntensity = SHINE.tail[1] * ((lamps.lights ? .5 : 0) + (lamps.brake > .02 ? 1.2 : 0));
  materials.digits.emissiveIntensity = SHINE.digits[1];
}

const way = new Quaternion(), line = new Vector3();
// `steer` turns to the right, clockwise seen from above. What `state` leaves out stays.
export function moveEScooter(root, state) {
  expectOptions(state, ['position', 'quaternion', 'steer', 'spin', 'brake', 'lights'], 'state of a scooter');
  const { position, quaternion, steer, spin = {}, brake } = state, { scooter } = root.userData, part = name => root.getObjectByName(name);
  if (position) root.position.copy(position);
  if (quaternion) root.quaternion.copy(quaternion);
  if (steer !== undefined) part('steering').quaternion.copy(way.setFromAxisAngle(line.set(...barFrame(scooter).axis), -steer));
  if (spin.front !== undefined) part('front_wheel').rotation.x = spin.front;
  if (spin.rear !== undefined) part('rear_wheel').rotation.x = spin.rear;
  if (brake !== undefined) part('lever').rotation.y = leverAt(scooter, brake).turn;
  shine(root, state);
}
