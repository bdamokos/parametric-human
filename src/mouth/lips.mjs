// Lips that meet, seal and rest on the teeth. Works in millimetres in the frame
// of the mouth: x to the left, a backwards, h up.
//
// The second UV set of the body is a polar chart of the mouth. Its angle runs
// round the opening. Its radius is the distance along the skin from the line
// where the lips meet. The chart cuts both lips into columns, and each column
// is a cross-section from the lining to the skin around the lip.
import { BufferAttribute, Vector3 } from 'three';
import { glance, plain } from '../geometry.mjs';
import { markMoved } from '../shared/lowest.mjs';
import { upload } from '../shared/upload.mjs';
import { ATTRIBUTES } from '../skin/fields.mjs';
import { chartAt, HALVES, smooth, SPAN, WHOLE } from './chart.mjs';
import { broadLaugh, measureSlack, smile, smileOf, tightness } from './smile.mjs';

export { chartAt, HALVES, smooth };

const { abs, cos, max, min, PI } = Math;
const COLUMNS = 17, ROWS = [-14, -11, -8.5, -6.5, -5, -3.5, -2.2, -1, 0, 1, 2.2, 3.5, 5, 6.5, 8.5, 11, 14], SEAM = ROWS.indexOf(0);
const K = ROWS.length, REACH = 60;
export const SEAL = 'expr_lip_seal', TUCK = 'expr_lip_tuck';
const SKIN = .25;   // Clearance to the teeth.
const GATHER = .16; // How much further than the targets rounded lips draw in, as a share of their width.
const HOLE = 1.2;   // How much further in mm the lips part for an open o, in bodies made for it.
const FLAT = 4;     // How far in mm they part for oo and w.
const WIDTH = .74;  // The share of the line between the drawn-in corners that they open for an open o, with ends that taper off.
const SPARE = [.1, .8, 1]; // What the lips leave out of the pucker sideways, at the corners backwards, and upwards. With all of it the corners lie further back and the upper lip lower than people's.
const FIRMER = 1.1; // How much harder in mm they press on each other beside it.
const LEVEL = .85;  // How far the lips even out to the middle of the opening they leave.
const FLESH = 1.6;  // How much more of it the skin around the lips keeps over the gums.
const GIVE = .55;   // Share by which a stretched lip gets thinner instead of standing off the teeth.
const WEB = 6;       // Pursed lips stay together up to this gap beside a small opening.
const LAP = 3;      // How far the upper lip lies in front of the lower one.
const PRESS = [.25, 1.2]; // Closed lips overlap by this much at each level of detail.
const FIRM = .7;   // A sealing lip presses this much harder.
const CLING = 1.1;  // Moist lips part only beyond this gap.
const STRETCH = 15; // The longest gap that lips can close.
const UPPER_SHARE = .3;

const charts = new WeakMap();

// The columns as barycentric samples of the mesh, and the vertices around them.
function* readChart(geometry) {
  const { uv1, position } = geometry.attributes;
  if (charts.has(uv1)) return charts.get(uv1);
  const ids = [], at = [], lookup = new Int32Array(position.count).fill(-1), flat = plain(uv1);
  for (let i = 0; i < position.count; i++) {
    // Most of the body lies far off the chart.
    if (abs(flat[2 * i] - .5) > .65 || abs(.5 - flat[2 * i + 1]) > .65) continue;
    if (i % 4096 === 4095) yield;
    const c = chartAt(uv1, i);
    if (!c || c[0] > REACH || c[0] < -45) continue;
    lookup[i] = ids.length;
    ids.push(i);
    at.push(c);
  }
  const samples = new Int32Array(2 * COLUMNS * K * 3).fill(-1), shares = new Float64Array(samples.length);
  const goals = [];
  for (let side = 0; side < 2; side++) for (let j = 0; j < COLUMNS; j++) for (let k = 0; k < K; k++) {
    const angle = PI * (j + .5) / COLUMNS, r = 1 + ROWS[k] / SPAN;
    goals.push([r * cos(angle), (side ? -1 : 1) * r * Math.sin(angle)]);
  }
  // A subdivided body closes its lips exactly like the plain one.
  const { array } = geometry.userData.sourceIndex ?? geometry.index, lining = new Map(), own = new Uint8Array(ids.length);
  const inner = v => at[v][0] < -2 && at[v][0] > -40;
  yield;
  for (let f = 0; f < array.length; f += 3) {
    if (!(f % 12288)) yield;
    const a = lookup[array[f]], b = lookup[array[f + 1]], c = lookup[array[f + 2]];
    if (a < 0 && b < 0 && c < 0) continue;
    for (const v of [a, b, c]) if (v >= 0) own[v] = 1;
    if (a < 0 || b < 0 || c < 0) continue;
    if (inner(a) && inner(b) && inner(c)) for (const [v, w] of [[a, a], [b, b], [c, c], [a, b], [b, c], [c, a]]) lining.set(min(v, w) * ids.length + max(v, w), [v, w]);
    const [, , , ax, ay] = at[a], [, , , bx, by] = at[b], [, , , cx, cy] = at[c];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (abs(area) < 1e-12) continue;
    const x0 = min(ax, bx, cx), x1 = max(ax, bx, cx), y0 = min(ay, by, cy), y1 = max(ay, by, cy);
    if (x0 > 1.25 || x1 < -1.25 || y0 > 1.25 || y1 < -1.25) continue;
    for (let g = 0; g < goals.length; g++) {
      const [x, y] = goals[g];
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const v = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area, w = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
      if (v < -1e-4 || w < -1e-4 || v + w > 1.0001) continue;
      samples.set([a, b, c], 3 * g);
      shares.set([1 - v - w, v, w], 3 * g);
    }
  }
  yield;
  if (samples.includes(-1)) throw new Error('The lip chart has holes');
  const chart = { ids, d: at.map(c => c[0]), across: at.map(c => c[1]), up: at.map(c => c[2]), lining: [...lining.values()], own, samples, shares };
  charts.set(uv1, chart);
  return chart;
}

// `rounded` bodies have targets that round the whole face. Others get what those lack from here.
export function* prepareLips(mesh, positions, names, toMouth, lod, maps, rounded = false) {
  const press = PRESS[lod];
  const chart = yield* readChart(mesh.geometry), { ids } = chart, n = ids.length;
  const rest = new Float64Array(3 * n), p = new Vector3(), m = toMouth.elements;
  ids.forEach((i, v) => p.fromArray(positions, 3 * i).applyMatrix4(toMouth).toArray(rest, 3 * v));
  yield;
  // Morph targets that reach the mouth, turned into the same frame.
  const deltas = new Map();
  for (const name of names) {
    const index = mesh.morphTargetDictionary[name], target = mesh.geometry.morphAttributes.position?.[index];
    if (!target) continue;
    const { array: source } = glance(target);
    const delta = new Float32Array(3 * n);
    let size = 0;
    for (let v = 0; v < n; v++) {
      const i = 3 * ids[v], x = source[i], y = source[i + 1], z = source[i + 2];
      if (!x && !y && !z) continue;
      for (let c = 0; c < 3; c++) size = max(size, abs(delta[3 * v + c] = m[c] * x + m[4 + c] * y + m[8 + c] * z));
    }
    if (size > .02) deltas.set(name, delta);
    if (deltas.size % 8 === 7) yield;
  }
  // How far each vertex goes along when the jaw slides sideways: with the
  // share that follows it down, fading out before the edge of the chart.
  const swing = new Float32Array(n), drop = deltas.get('jaw_open');
  if (drop) {
    let most = 0;
    for (let v = 0; v < n; v++) most = max(most, swing[v] = Math.hypot(drop[3 * v], drop[3 * v + 1], drop[3 * v + 2]));
    for (let v = 0; v < n; v++) swing[v] = smooth(0, .8, swing[v] / most) * smooth(56, 34, chart.d[v]);
  }
  yield;
  // Where each vertex sits between two columns, and how far a lip carries it.
  const place = new Float32Array(n), top = new Float32Array(n), flesh = new Float32Array(n);
  const wall = (v, x, h) => maps[w0(top[v]) ? 'lower' : 'upper'].wall.at(x, h);
  for (let v = 0; v < n; v++) {
    place[v] = min(COLUMNS - 1.001, max(0, Math.acos(min(1, max(-1, chart.across[v]))) / PI * COLUMNS - .5));
    // The lips part along a line, and share the skin around the corners.
    const blend = .02 + .16 * smooth(0, 7, abs(chart.d[v]));
    top[v] = smooth(-blend, blend, chart.up[v]);
    // A face at rest stays as it is, also where its skin is thinner. Only the
    // thin chin of a small child keeps off the gums that would show through it.
    const room = wall(v, rest[3 * v], rest[3 * v + 2]) - SKIN - rest[3 * v + 1];
    flesh[v] = room === room ? smooth(3, 8, chart.d[v]) * smooth(30, 22, chart.d[v]) * min(FLESH, maps.spaced ? max(1.2, room) : room) : 0;
  }
  yield;
  // Lips that round come forward in the middle and keep their height. The jaw alone moves the chin.
  const spare = false && deltas.get('expr_lip_pucker')?.map((move, i) => {
    const v = (i / 3) | 0, off = chart.d[v], [side, corner, rise] = SPARE;
    return move * smooth(58, 40, off) * [side, max(smooth(7, 20, off), corner * smooth(.4, .95, abs(chart.across[v]))), rise][i % 3];
  });
  yield;
  const position = mesh.geometry.attributes.position;
  const { uv1 } = mesh.geometry.attributes, distance = new Float32Array(uv1.count);
  for (let i = 0; i < distance.length; i++) {
    if (i % 8192 === 8191) yield;
    distance[i] = chartAt(uv1, i)?.[0] ?? 99;
  }
  mesh.geometry.setAttribute(ATTRIBUTES.lips, new BufferAttribute(distance, 1));
  const slack = yield* measureSlack(chart, rest, deltas, wall);
  const level = {
    mesh, chart, rounded: false, finer: rounded, spare, rest, deltas, swing, place, top, flesh, n, base: position.array.slice(),
    points: new Float64Array(3 * n), shift: new Float64Array(3 * n), smiling: smileOf(chart), slack, smiled: new Float64Array(3 * n), profile: new Float64Array(3 * 2 * COLUMNS * K),
    fit: null, hidden: new Float64Array(COLUMNS), open: new Float64Array(COLUMNS), x: new Float64Array(COLUMNS), height: new Float64Array(COLUMNS),
  };
  // The fitted face at rest decides how far its lips are from meeting.
  yield;
  pointsOf(level, {});
  sections(level);
  level.fit = Float64Array.from({ length: COLUMNS }, (_, j) => -gapAt(level, j) - press);
  level.hidden = level.hidden.map((_, j) => overlapAt(level, j));
  level.lap = Float64Array.from({ length: COLUMNS }, (_, j) => max(0, level.profile[slot(1, j, SEAM) + 1] - level.profile[slot(0, j, SEAM) + 1]));
  return level;
}

// Lowers the lower lip towards one corner. The slant runs from corner to corner, or
// the lip would kink in the middle.
function lean({ deltas, chart: { across }, n }, weights, out) {
  const [l, r] = HALVES.map(name => weights[name] ?? 0), delta = deltas.get(WHOLE);
  if (!delta || !l && !r) return false;
  for (let v = 0; v < n; v++) {
    const w = r + (l - r) * smooth(-1, 1, across[v]);
    if (w) for (let i = 3 * v; i < 3 * v + 3; i++) out[i] += w * delta[i];
  }
  return true;
}

function pointsOf(level, weights) {
  const { points, rest, deltas } = level;
  points.set(rest);
  for (const name in weights) {
    const w = weights[name], delta = w && deltas.get(name);
    if (delta) for (let i = 0; i < points.length; i++) points[i] += w * delta[i];
  }
}

function sections({ chart: { samples, shares }, points, profile }) {
  for (let s = 0; s < samples.length; s += 3) {
    const a = 3 * samples[s], b = 3 * samples[s + 1], c = 3 * samples[s + 2], u = shares[s], v = shares[s + 1], w = shares[s + 2];
    for (let i = 0; i < 3; i++) profile[s + i] = u * points[a + i] + v * points[b + i] + w * points[c + i];
  }
}

const slot = (side, j, k) => 3 * ((side * COLUMNS + j) * K + k);

// Where the line between the lips climbs to a corner, a look from the side
// passes under the upper lip unless the lower one stands this much higher.
function overlapAt({ profile }, j) {
  const a = slot(0, max(0, j - 1), SEAM), b = slot(0, min(COLUMNS - 1, j + 1), SEAM), lap = profile[slot(1, j, SEAM) + 1] - profile[slot(0, j, SEAM) + 1];
  return min(2, .7 * max(0, lap) * abs((profile[b + 2] - profile[a + 2]) / max(1, abs(profile[b] - profile[a]))));
}

// Smallest vertical distance between the two lips in one column. Around the
// corners the skin itself closes the ring, so only the red counts there.
function gapAt({ profile }, j) {
  const first = j < 2 || j > COLUMNS - 3 ? SEAM - 2 : 2, last = K - first;
  let gap = Infinity;
  for (const side of [0, 1]) for (let k = first; k < last; k++) {
    const p = slot(side, j, k), a = profile[p + 1], h = profile[p + 2];
    for (let q = first; q < last - 1; q++) {
      const s = slot(1 - side, j, q), a0 = profile[s + 1], a1 = profile[s + 4];
      if ((a0 - a) * (a1 - a) > 0) continue;
      const t = abs(a1 - a0) < 1e-6 ? .5 : (a - a0) / (a1 - a0), other = profile[s + 2] + t * (profile[s + 5] - profile[s + 2]);
      gap = min(gap, side ? other - h : h - other);
    }
  }
  // Lips far apart, or one wholly in front of the other: the lines where they meet.
  const seam = profile[slot(0, j, SEAM) + 2] - profile[slot(1, j, SEAM) + 2];
  return gap < Infinity ? gap + smooth(1, 12, seam) * min(0, seam - gap) : seam;
}

// Spread a list of pushes over the neighbours without losing contact.
function even(values) {
  const wide = values.map((v, j) => max(v, .8 * (values[j - 1] ?? v), .8 * (values[j + 1] ?? v)));
  return wide.map((v, j) => max(values[j], .25 * (wide[j - 1] ?? v) + .5 * v + .25 * (wide[j + 1] ?? v)));
}

// How far a point must come forward to leave a row of teeth, and how far past
// its biting edge: down for the upper row (sign -1), up for the lower one. Null
// outside the crowns and gums.
function inside(map, sign, x, a, h, clear = SKIN, surface = map.front) {
  const front = surface.at(x, h);
  if (!(a > front - clear)) return null;
  const edge = map.edge.at(x, a);
  return { forward: a - front + clear, away: edge === edge ? max(0, sign * (edge - h) + SKIN) : Infinity };
}

export function solveLips(level, weights, jaw, maps, slide = 0) {
  const { profile, chart, points, shift, swing, place, top, flesh, slack, n } = level, { d } = chart;
  const e = jaw.elements, { open, x: across, height } = level;
  const seal = weights[SEAL] ?? 0, tuck = weights[TUCK] ?? 0;
  const pucker = weights.expr_lip_pucker ?? 0, spare = pucker && level.spare;
  pointsOf(level, { ...weights, [SEAL]: 0 });
  if (spare) for (let i = 0; i < points.length; i++) points[i] -= pucker * spare[i];
  if (slide) for (let v = 0; v < n; v++) points[3 * v] += slide * swing[v];
  // A smile bares the teeth and holds the corners while the jaw drops.
  // A child's lower lip has to clear the tips of the upper teeth on a shorter way.
  const smiles = smile(level, weights, level.smiled, maps.spaced ? 1.3 : 1), leans = lean(level, weights, level.smiled);
  const laugh = level.cheek && broadLaugh(weights);
  if (laugh) for (const [q, y, z] of level.cheek) {
    level.smiled[q + 1] += laugh * y;
    level.smiled[q + 2] += laugh * z;
  }
  if (smiles || leans || laugh) for (let i = 0; i < points.length; i++) points[i] += level.smiled[i];
  sections(level);
  let raised = 0, apart;
  if (seal) {
    apart = level.fit.map((fit, j) => max(0, gapAt(level, j) + fit));
    // One unit of the target closes the widest jaw. Scale it to this opening.
    const unit = level.deltas.get(SEAL), s = chart.samples, w = chart.shares, mid = (COLUMNS - 1) / 2;
    let wide = 0, reach = 0;
    for (let j = mid - 2; j <= mid + 2; j++) {
      wide += max(0, gapAt(level, j) + level.fit[j]);
      for (const side of [0, 1]) for (let c = 0; c < 3; c++) {
        const q = slot(side, j, SEAM) + c;
        reach += (side ? 1 : -1) * w[q] * unit[3 * s[q] + 2];
      }
    }
    raised = min(1, seal * min(1, 5 * STRETCH / max(1, wide)) * wide / reach);
    for (let i = 0; i < points.length; i++) points[i] += raised * unit[i];
    sections(level);
  }
  // How far the lips are apart before the teeth push them.
  const met = level.fit.map((fit, j) => gapAt(level, j) + fit);
  // Pushes per column: [upper, lower] by [forward, up].
  const forward = [new Array(COLUMNS).fill(0), new Array(COLUMNS).fill(0)], up = [new Array(COLUMNS).fill(0), new Array(COLUMNS).fill(0)];
  // Undo the hinge of the jaw. It only turns about x.
  const c = e[5], s = e[6], ty = e[13], tz = e[14];
  const own = (a, h) => [c * (a - ty) + s * (h - tz), -s * (a - ty) + c * (h - tz)];
  // The crest of the lower lip slides back under the edges of the upper teeth.
  const back = new Array(COLUMNS).fill(0), held = new Array(COLUMNS).fill(0);
  let bite = Infinity;
  if (tuck) for (let j = 0; j < COLUMNS; j++) {
    let crest = slot(1, j, SEAM - 3);
    for (let k = SEAM - 2; k < SEAM + 6; k++) if (profile[slot(1, j, k) + 2] > profile[crest + 2]) crest = slot(1, j, k);
    const [a, h] = maps.upper.rim.at(profile[crest]);
    if (!(h < 9)) continue;
    held[j] = min(1, 1.1 * tuck) * smooth(1, .72, abs(cos(PI * (j + .5) / COLUMNS)));
    // Only the front teeth bite. Towards the corners the lip stays outside.
    back[j] = held[j] * smooth(15, 5, abs(profile[crest])) * min(7, max(-2, a + .3 - profile[crest + 1]));
    up[1][j] = held[j] * min(12, h + .15 - profile[crest + 2]);
  }
  for (let j = 0; j < COLUMNS; j++) for (const side of [0, 1]) {
    // The flesh behind a tucked lip gives way by itself. So does the bottom of
    // the shallow pocket behind a child's lip: were it to carry the lip along,
    // the lower one would stand in front of the upper one.
    for (let k = side && held[j] ? SEAM - 2 : maps.spaced ? 3 : 0; k < SEAM + 3; k++) {
      const q = slot(side, j, k), x = profile[q], a = profile[q + 1] + side * back[j], h = profile[q + 2] + up[side][j];
      const upper = inside(maps.upper, -1, x, a, h);
      if (upper && !(side && upper.away < upper.forward)) forward[side][j] = max(forward[side][j], min(6, upper.forward));
      const [a1, h1] = own(a, h), lower = side && inside(maps.lower, 1, x - slide, a1, h1);
      if (lower && lower.forward < 6) forward[side][j] = max(forward[side][j], lower.forward);
    }
  }
  // Gums hold the upper lip off, most beside the corners of a smile. The lower
  // lip goes along where the two meet, or one could look in between them. A lip
  // that bites goes its own way.
  const beside = j => abs(cos(PI * (j + .5) / COLUMNS)), middle = (COLUMNS - 1) / 2;
  forward[0] = even(forward[0]);
  const loose = smooth(.4, 0, tuck);
  if (loose) for (let j = 0; j < COLUMNS; j++) {
    const upper = slot(0, j, SEAM) + 1, lower = slot(1, j, SEAM) + 1, ahead = profile[lower] - forward[1][j] - profile[upper] + forward[0][j];
    const lap = max(level.lap[j], LAP * smooth(1, .7, beside(j)));
    forward[1][j] += loose * max(0, ahead - lap) * smooth(3, .5, gapAt(level, j) + level.fit[j]);
  }
  forward[1] = even(forward[1]);
  const give = GIVE * tightness(weights), thin = away => give * smooth(-5, 5, away);
  for (const side of [0, 1]) {
    if (side && tuck) forward[1] = forward[1].map((v, j) => v - back[j]);
    for (let j = 0; j < COLUMNS; j++) for (let k = 0; k < K; k++) {
      const q = slot(side, j, k);
      profile[q + 1] -= (1 - thin(ROWS[k])) * forward[side][j];
      profile[q + 2] += up[side][j];
    }
  }
  // How far the tucked lip lies from the biting edge.
  for (let j = 0; j < COLUMNS; j++) if (held[j] > .5) {
    const [a, h] = maps.upper.rim.at(profile[slot(1, j, SEAM)]);
    for (let k = SEAM - 4; k < SEAM + 6; k++) {
      const q = slot(1, j, k), t = (a - profile[q + 1]) / (profile[q + 4] - profile[q + 1]);
      if (t >= 0 && t <= 1) bite = min(bite, abs(h - profile[q + 2] - t * (profile[q + 5] - profile[q + 2])));
    }
  }
  // Rounded lips leave a small opening in the middle and stay together beside it. The
  // higher it is, the wider: 12 mm at 3 mm and 15 mm at 5 mm (Bonneau et al. 2009).
  // A lip that bites draws close to the upper one on both sides of the front teeth. With finer lips
  // only the edges of the two in the middle show. Those beside them would look like chips.
  const pursed = min(1, 1.6 * pucker + (weights.expr_lip_funnel ?? 0)), { rounded, finer } = level;
  const close = new Array(COLUMNS);
  const parted = max(0, gapAt(level, middle) + level.fit[middle]);
  // For oo and w the lips part about as far on every face, for an open o a little further than the jaw takes them.
  const tall = parted + (rounded ? pursed * ((FLAT - parted) * smooth(1, 2.6, parted) * smooth(6.5, 4.4, parted) + HOLE * smooth(4.4, 6.5, parted) * smooth(12, 6, parted)) : 0), reach = .18 + .03 * tall;
  const centre = profile[slot(0, middle, SEAM)], corner = abs(profile[slot(0, 0, SEAM)] - centre);
  // The opening for oo hardly depends on how far the corners have come in.
  const small = max((1.6 + .6 * tall) * (2 - pursed), rounded ? (WIDTH * corner + (3.4 + .3 * corner - WIDTH * corner) * smooth(7, 4, tall)) * smooth(.5, 4, tall) : 0);
  // A mouth that opens wide opens up to its corners, and so do lips that round only a little.
  const half = rounded ? small + max(0, corner - small) * max(smooth(9.5, 14, tall), smooth(.75, .2, pursed)) : 3.75 + .75 * tall;
  // An adult's opening tapers off into the shut line, or the lips would step down beside it.
  const ellipse = x => max(0, 1 - ((x - centre) / half) ** 2) ** (rounded ? 1.2 : .45), oval = j => ellipse(profile[slot(0, j, SEAM)]);
  for (let j = 0; j < COLUMNS; j++) {
    const gap = gapAt(level, j) + level.fit[j] + FIRM * seal;
    // Lips that met do not open by sliding past each other over the teeth.
    let left = gap < 0 ? 0 : gap * smooth(.25 * CLING, CLING, gap) * max(smooth(0, .5 * CLING, met[j]), smooth(0, .2, tuck));
    // The opening shrinks evenly with the weight, or lips would snap shut.
    if (seal) left = max(left - seal * STRETCH, min(left, apart[j] * (1 - seal)));
    // The rows of teeth hold the lips together at the sides of the ellipse.
    if (!maps.spaced) left = max(left, pursed * (1 - min(1, tuck)) * (1 - min(1, seal)) * min(tall * oval(j), left + 1.8));
    const round = maps.spaced ? smooth(reach - .22, reach + .12, beside(j)) : left > 0 ? max(0, 1 - tall * oval(j) / left) : 0;
    const together = max(pursed * round, min(1, tuck) * (finer ? .9 * smooth(.2, .5, beside(j)) : .5 * smooth(.4, .8, beside(j))));
    left = max(left - WEB * together, left * (1 - together));
    close[j] = gap - left + loose * max(0, overlapAt(level, j) - level.hidden[j]) * smooth(CLING, .25 * CLING, gap);
    // Beside the corners a child's lips are too short to hide the line between them.
    if (maps.spaced) close[j] += 1.2 * loose * smooth(.75, .85, beside(j)) * smooth(CLING, .25 * CLING, gap);
    open[j] = left;
    // While the lower lip slides under the teeth, the gap in front of them jumps. The upper lip waits for it.
    if (finer && tuck) close[j] = min(close[j], 1 + 8 * smooth(.4, .2, tuck) + .5 * smooth(.3, .6, beside(j)));
  }
  // The upper lip arches over a round opening, or its edge would stay a straight line.
  const arch = pursed * (1 - tuck) * min(1.6, .35 * max(...open));
  if (arch) for (let j = 0; j < COLUMNS; j++) {
    const b = beside(j), bend = arch * (.35 - .4 * smooth(.1, .75, b)) * smooth(1, .65, b);
    const less = min(.5 * open[j], .4 * max(0, -bend));
    up[0][j] += bend;
    up[1][j] += bend + less;
    open[j] -= less;
  }
  const calm = close.map((v, j) => max(v, .25 * (close[j - 1] ?? v) + .5 * v + .25 * (close[j + 1] ?? v)));
  for (let j = 0; j < COLUMNS; j++) {
    const v = calm[j] - level.fit[j];
    // A lip that is held under the teeth stays there, so the upper one moves. Round
    // the opening of rounded lips it comes down at the sides and arches in the middle.
    const share = UPPER_SHARE + (.9 - UPPER_SHARE) * tuck + pursed * (1 - tuck) * (.15 * smooth(.1, .7, beside(j)) - .1);
    up[0][j] -= share * v;
    up[1][j] += (1 - share) * v;
  }
  // Over small teeth that stand apart one column closes more than the next, and
  // the edges of the lips would run in waves.
  if (maps.spaced && loose) for (const side of [0, 1]) {
    const line = up[side].map((v, j) => profile[slot(side, j, SEAM) + 2] + v);
    let calmer = line;
    for (let pass = 0; pass < 3; pass++) calmer = calmer.map((v, j) => j && j < COLUMNS - 1 ? .25 * calmer[j - 1] + .5 * v + .25 * calmer[j + 1] : v);
    calmer.forEach((v, j) => { up[side][j] += loose * (v - line[j]); });
  }
  // Rounded lips gather in front of the teeth: the corners move in, the lower lip comes
  // as far forward as the upper one, and both hang lower, so the teeth show less.
  const gathered = maps.spaced ? 0 : pursed * (1 - min(1, tuck)) * (1 - min(1, seal));
  if (gathered) {
    const [top, bottom] = [0, 1].map(side => slot(side, middle, SEAM));
    const jut = gathered * min(2, max(0, profile[bottom + 1] - profile[top + 1] - .6));
    const dip = gathered * smooth(9, 6, tall) * min(2, .5 * max(0, profile[top + 2] + up[0][middle] - maps.upper.rim.at(centre)[1] - .8));
    for (let j = 0; j < COLUMNS; j++) {
      const share = smooth(.85, .2, beside(j)), less = min(open[j], .2 * dip * share);
      forward[1][j] += jut * share;
      up[0][j] -= dip * share;
      up[1][j] -= dip * share - less;
      open[j] -= less;
    }
    // The opening is as deep below its middle as it is high above, and beside it the lips
    // meet at half its height. Or it would look like a wedge.
    const edges = [0, 1].map(side => up[side].map((v, j) => profile[slot(side, j, SEAM) + 2] + v)), waist = (edges[0][middle] + edges[1][middle]) / 2;
    const pull = open.map((_, j) => LEVEL * gathered * smooth(.95, .6, beside(j)) * max(-2.5, min(2.5, waist - (edges[0][j] + edges[1][j]) / 2)));
    const lift = pull.map((v, j) => .25 * (pull[j - 1] ?? v) + .5 * v + .25 * (pull[j + 1] ?? v));
    for (const side of [0, 1]) lift.forEach((v, j) => { up[side][j] += v; });
  }
  // A body with targets for it gets the opening straight away: an ellipse on the level where the
  // lips meet beside it, and from there an even line to the corners.
  // A low opening lies mostly below that level, or the upper lip would rise over it in a narrow arch.
  const above = .35 + .15 * smooth(4, 7, tall), hole = rounded ? smooth(.2, 1, pursed) * (1 - min(1, 2 * tuck)) * smooth(.9, .3, seal) : 0;
  if (hole) {
    const high = side => close.map((_, j) => profile[slot(side, j, SEAM) + 2]), [upper, lower] = [high(0), high(1)];
    const ends = .25 * (upper[0] + lower[0] + upper[COLUMNS - 1] + lower[COLUMNS - 1]), most = max(half + 1, abs(profile[slot(0, 0, SEAM)] - centre));
    // The corners of the mouth lie hardly lower than the middle of the opening. A small one hangs
    // from the upper lip, which stays where it is.
    const free = upper[middle] - UPPER_SHARE * parted + .6 * (tall - parted) - .5 * tall, wide = free - max(-3, min(3, .5 * (free - ends)));
    const level = wide + (upper[middle] - .3 - above * tall - wide) * smooth(7, 4.2, tall);
    for (let j = 0; j < COLUMNS; j++) {
      const left = tall * oval(j), line = level + (ends - level) * smooth(.8 * half, most, abs(profile[slot(0, j, SEAM)] - centre));
      // Where the skin of the two lips touches, their edges are this far apart. Round the opening they
      // touch nowhere, and what is uneven in them at rest would bend its outline.
      const over = (upper[j] - lower[j] - met[j]) * smooth(.5, .05, oval(j)) - FIRMER * smooth(.5, 0, oval(j));
      up[0][j] += hole * (line + .5 * over + above * left - upper[j] - up[0][j]);
      up[1][j] += hole * (line - .5 * over - (1 - above) * left - lower[j] - up[1][j]);
      open[j] += hole * (left - open[j]);
    }
  }
  const spread = 1 + .07 * max(...calm.map(abs));
  // Round a small opening the edge of a lip follows a curve through the columns and the
  // ellipse between them, and what lies further out gives evenly. Or the lip would fold
  // into a point in the middle.
  const curved = maps.spaced ? 0 : pursed * (1 - min(1, tuck));
  let outer = up;
  if (curved) for (let pass = 0; pass < 4; pass++) outer = outer.map(list => list.map((v, j) => .25 * (list[j - 1] ?? v) + .5 * v + .25 * (list[j + 1] ?? v)));
  // A firm bite takes the lower lip under the edge of the teeth.
  const soft = 1 - .5 * smooth(.6, .9, tuck);
  for (let v = 0; v < n; v++) {
    const near = smooth(26 * spread, 8, d[v]) * smooth(-24, -11, d[v]), q = 3 * v;
    shift[q] = shift[q + 1] = shift[q + 2] = 0;
    if (near) {
      const j = place[v] | 0, t = place[v] - j, w = top[v];
      const mix = list => (1 - w) * (list[1][j] * (1 - t) + list[1][j + 1] * t) + w * (list[0][j] * (1 - t) + list[0][j + 1] * t);
      const ahead = mix(forward);
      let rise = mix(up);
      if (curved) {
        const bow = list => ((a, b, c, e) => b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - e + t * (3 * (b - c) + e - a))))(list[j - 1] ?? list[j], list[j], list[j + 1], list[j + 2] ?? list[j + 1]);
        const both = lists => (1 - w) * bow(lists[1]) + w * bow(lists[0]), far = smooth(1, 9, d[v]);
        const wider = open[middle] * ellipse(points[q]) - max(0, bow(open)), widen = (1 - hole) * (w - .7) * max(0, wider) + hole * (w - 1 + above) * wider;
        rise += curved * ((1 - far) * (both(up) + widen) + far * both(outer) - rise);
      }
      shift[q + 1] = -near * (ahead - min(thin(d[v]) * ahead, slack[v]));
      shift[q + 2] = near * rise;
      // The lining stays where it is, or it would run into the teeth beside the opening.
      if (gathered && !rounded) shift[q] = -GATHER * gathered * near * (points[q] - centre);
    }
    // What still touches a tooth or a gum is moved on its own.
    if (d[v] < 30 && d[v] > -26) {
      const clear = SKIN + flesh[v], surface = d[v] > 3 ? 'wall' : 'front';
      const x = points[q] + shift[q], a = points[q + 1] + shift[q + 1], h = points[q + 2] + shift[q + 2];
      const upper = inside(maps.upper, -1, x, a, h, w0(top[v]) ? SKIN : clear, maps.upper[surface]);
      let ahead = 0;
      if (upper) {
        // Just behind the front of the row a lip spans the notches between the teeth.
        const over = max(w0(top[v]) ? 0 : smooth(3, 8, d[v]), smooth(1.5, .9, upper.forward) * (w0(top[v]) ? soft : 1));
        if (over) upper.away = max(upper.away, over * (h - maps.upper.rim.at(x)[1] + SKIN));
        // Under the edge or in front of it, whichever is closer.
        const under = w0(top[v]) ? smooth(-.8, .8, upper.forward - upper.away) : 0;
        if (under) shift[q + 2] -= under * min(3, upper.away);
        ahead = (1 - under) * smooth(0, .7, upper.away) * min(4, upper.forward);
      }
      const [a1, h1] = own(a, h), lower = inside(maps.lower, 1, x - slide, a1, h1, clear, maps.lower[surface]);
      if (lower && lower.forward < 6 && !w0(1 - top[v])) ahead = max(ahead, lower.forward);
      shift[q + 1] -= ahead;
    }
  }
  if (slide) for (let v = 0; v < n; v++) shift[3 * v] += slide * swing[v];
  if (spare) for (let i = 0; i < 3 * n; i++) shift[i] -= pucker * spare[i];
  for (let j = 0; j < COLUMNS; j++) {
    const p = slot(0, j, SEAM), q = slot(1, j, SEAM);
    across[j] = .5 * (profile[p] + profile[q]);
    if (gathered && !rounded) across[j] -= GATHER * gathered * (across[j] - centre);
    height[j] = .5 * (profile[p + 2] + up[0][j] + profile[q + 2] + up[1][j]);
  }
  const depth = [0, 1].map(side => {
    const q = slot(side, (COLUMNS - 1) / 2, SEAM) + 1;
    return profile[q];
  });
  return { seal: raised, bite, open, x: across, height, depth };
}

// Belongs to the lower lip.
const w0 = top => top < .5;

// Add the solved shift to the rest shape. The morph targets go on top.
export function writeLips(level, linear) {
  // Another layer may have given the mesh its own copy of the positions.
  const { position } = level.mesh.geometry.attributes;
  const { chart: { ids }, base, shift, smiled } = level, { array } = position, m = linear.elements;
  let first = Infinity, last = -1;
  for (let v = 0; v < ids.length; v++) {
    const q = 3 * v, x = shift[q] + smiled[q], y = shift[q + 1] + smiled[q + 1], z = shift[q + 2] + smiled[q + 2], i = 3 * ids[v];
    for (let c = 0; c < 3; c++) {
      const value = Math.fround(base[i + c] + m[c] * x + m[4 + c] * y + m[8 + c] * z);
      if (array[i + c] === value) continue;
      array[i + c] = value;
      first = min(first, i);
      last = max(last, i + 3);
    }
  }
  if (last < 0) return;
  const { version } = position;
  upload(position, [[first, last - first]]);
  markMoved(position, ids, version);
}
