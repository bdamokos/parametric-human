// The seat of plain trousers and shorts. Cloth spans the valley between the
// buttocks, and falls from their fullest line down the thigh instead of going into
// the crease below them. As a hip bends, the cloth below is drawn over the skin again,
// the valley stays spanned, and what lies on a seat is pressed flat.
// The front hangs in the same way from the belly down, and lies flat on a sitter's lap. Under a pregnant belly it
// goes back to the thighs, as the band and the cut have it.
import { MathUtils } from 'three';
import { plain } from '../geometry.mjs';
import { worldPoint } from '../math.mjs';
import { lapEase } from '../body-fat/apron.mjs';
import { RAMP, sitterOf } from '../body-fat/sitting.mjs';
import { before } from '../body-fat/steps.mjs';
import { standing } from '../body-fat/thighs.mjs';
import { clings } from './maternity.mjs';
import { hipBends } from '../shared/hip-bend.mjs';

const { abs, max, min } = Math, { lerp, smoothstep } = MathUtils;
const COLUMNS = 61, ROWS = 79, WIDE = .27, HIGH = .13, LOW = -.39;

// The upper hull of a row of heights, as a height for each place. Places without one stay so.
function hull(line) {
  const out = Float64Array.from(line), kept = [];
  for (let i = 0; i < line.length; i++) {
    if (Number.isNaN(line[i])) continue;
    while (kept.length > 1) {
      const [a, b] = kept.slice(-2);
      if ((line[b] - line[a]) * (i - a) > (line[i] - line[a]) * (b - a)) break;
      kept.pop();
    }
    kept.push(i);
  }
  for (let k = 1; k < kept.length; k++) for (let i = kept[k - 1] + 1; i < kept[k]; i++) out[i] = lerp(line[kept[k - 1]], line[kept[k]], (i - kept[k - 1]) / (kept[k] - kept[k - 1]));
  return out;
}

// How far each vertex of the back, or of the front with `way` one, moves so that the
// cloth hangs (`moves`), and how far with the hip bent (`bent`).
function fallOf(figure, geometry, inset, way) {
  const { position } = geometry.attributes, index = geometry.index.array, hip = worldPoint(figure.bones.thigh_l), size = figure.nativeHeight / 1.68;
  const du = 2 * WIDE / (COLUMNS - 1), dv = (HIGH - LOW) / (ROWS - 1), count = position.count;
  const u = i => (position.getX(i) / size + WIDE) / du, v = i => ((position.getY(i) - hip.y) / size - LOW) / dv, back = i => way * position.getZ(i);
  // The cloth from behind: how far back it lies at each place of a grid.
  const seen = new Float64Array(COLUMNS * ROWS).fill(NaN);
  for (let f = 0; f < index.length; f += 3) {
    const [a, b, c] = [index[f], index[f + 1], index[f + 2]], [ua, ub, uc, va, vb, vc] = [u(a), u(b), u(c), v(a), v(b), v(c)], det = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
    if (abs(det) < 1e-9) continue;
    for (let j = max(0, Math.ceil(min(va, vb, vc))); j <= min(ROWS - 1, max(va, vb, vc)); j++) for (let i = max(0, Math.ceil(min(ua, ub, uc))); i <= min(COLUMNS - 1, max(ua, ub, uc)); i++) {
      const s = ((i - ua) * (vc - va) - (uc - ua) * (j - va)) / det, t = ((ub - ua) * (j - va) - (i - ua) * (vb - va)) / det, at = j * COLUMNS + i;
      if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
      const d = back(a) + s * (back(b) - back(a)) + t * (back(c) - back(a));
      if (!(seen[at] >= d)) seen[at] = d;
    }
  }
  // Below a hem the inside of the other half shows. That is not this cloth.
  const lowest = seen.findIndex(d => !Number.isNaN(d)) / COLUMNS | 0;
  for (let at = COLUMNS * max(Math.round((-.135 - LOW) / dv), lowest + Math.round(.05 / dv)); at--;) if (!(seen[at] >= seen[at + COLUMNS] - .045 * size)) seen[at] = NaN;
  const middle = COLUMNS >> 1, level = v => (v - LOW) / dv;
  // Nor is the inside of the back above a band that dips below a pregnant belly.
  if (figure.pregnancy > 0) for (let i = 0; i < COLUMNS; i++) for (let j = Math.round(level(0)), last = -Infinity; j < ROWS; j++) {
    const at = j * COLUMNS + i;
    if (seen[at] < last - .045 * size) seen[at] = NaN;
    else if (!Number.isNaN(seen[at])) last = seen[at];
  }
  // The legs part where the middle has no cloth at the back any more.
  let fork = Math.round(level(-.02));
  while (fork > 0 && !Number.isNaN(seen[(fork - 1) * COLUMNS + middle]) && seen[(fork - 1) * COLUMNS + middle] > way * hip.z + (way < 0 ? -.02 : .03)) fork--;
  const over = Float64Array.from(seen), wide = Float64Array.from(seen);
  // Down first, from the fullest line to where the leg goes on by itself. That is further down at the back.
  const foot = max(0, fork - Math.round((way < 0 ? .23 : .125) / dv)), top = Math.round(level(way < 0 ? .06 : .1));
  for (let i = 0; i < COLUMNS; i++) {
    const line = Array.from({ length: top - foot }, (_, k) => seen[(foot + k) * COLUMNS + i]), high = hull(line);
    // A soft hint of the crease stays at the back.
    for (let k = 0; k < line.length; k++) if (!Number.isNaN(line[k])) over[(foot + k) * COLUMNS + i] = lerp(line[k], high[k], way < 0 ? .93 : 1);
  }
  // Then across, from one side to the other. Where the legs part, each has its own.
  for (const grid of [over, wide]) for (let j = 0; j < ROWS; j++) {
    const line = grid.subarray(j * COLUMNS, (j + 1) * COLUMNS), across = hull(line), share = smoothstep(j, fork + (way < 0 ? -.01 : 0) / dv, fork + (way < 0 ? .025 : .04) / dv) * (1 - smoothstep(j, level(.085), level(.13)));
    for (let i = 0; i < COLUMNS; i++) if (!Number.isNaN(line[i])) line[i] = lerp(line[i], across[i], share);
  }
  // Shorts fall nearly straight from the fullest line to the hem, as tubes that keep their curve, and so do
  // trousers until they meet the leg. The thighs lean, so level with the ground is a little less here.
  const hem = seen.findIndex(d => !Number.isNaN(d)) / COLUMNS | 0, short = hem > 1, end = short ? hem + Math.round(.035 / dv) : Math.round(level(-.34));
  const most = Array.from({ length: ROWS }, (_, j) => max(...over.subarray(j * COLUMNS, (j + 1) * COLUMNS).filter(d => !Number.isNaN(d)), -Infinity));
  let peak = end;
  for (let j = end; j < top; j++) if (most[j] > most[peak]) peak = j;
  const last = short ? max(most[end], most[peak] - (way < 0 ? .022 : .004) * size) : most[end];
  // The hem goes along with the cloth just above it.
  for (let j = short ? 0 : end; j < peak; j++) {
    const k = max(j, end), far = most[k], out = max(0, lerp(last, most[peak], (k - end) / (peak - end)) - far);
    for (let at = j * COLUMNS; at < (j + 1) * COLUMNS; at++) over[at] += out * smoothstep(over[at], far - .08 * size, far - .015 * size);
  }
  const soften = grid => {
    let fill = grid.map((d, at) => d - seen[at]);
    for (let pass = 0; pass < 5; pass++) fill = fill.map((d, at) => {
      if (Number.isNaN(d)) return d;
      const i = at % COLUMNS, near = [i ? at - 1 : at, i < COLUMNS - 1 ? at + 1 : at, at - COLUMNS, at + COLUMNS].map(k => Number.isNaN(fill[k] ?? NaN) ? d : fill[k]);
      return .4 * d + .15 * (near[0] + near[1] + near[2] + near[3]);
    });
    return fill;
  };
  // The edge of a hem reaches past the last row, and goes with it.
  const past = grid => {
    for (let at = short ? end * COLUMNS : 0; at--;) if (Number.isNaN(grid[at])) grid[at] = grid[at + COLUMNS];
    return grid;
  };
  // Beside the hip nothing moves, so the side seams stay straight.
  for (const grid of way < 0 ? [over, wide] : []) for (let j = 0; j < ROWS; j++) {
    const row = seen.subarray(j * COLUMNS, (j + 1) * COLUMNS), from = row.findIndex(d => !Number.isNaN(d)), to = row.findLastIndex(d => !Number.isNaN(d));
    for (let i = from; from >= 0 && i <= to; i++) if (!Number.isNaN(row[i])) grid[j * COLUMNS + i] = lerp(row[i], grid[j * COLUMNS + i], smoothstep(min(i - from, to - i), 0, 5));
  }
  const fill = past(soften(over)), span = way < 0 ? past(soften(wide)) : null;
  past(seen);
  const read = (grid, a, b) => {
    const i = min(a | 0, COLUMNS - 2), j = min(b | 0, ROWS - 2);
    let sum = 0, all = 0;
    for (const [k, w] of [[0, (1 - a + i) * (1 - b + j)], [1, (a - i) * (1 - b + j)], [COLUMNS, (1 - a + i) * (b - j)], [COLUMNS + 1, (a - i) * (b - j)]]) {
      const value = grid[j * COLUMNS + i + k];
      if (!Number.isNaN(value)) [sum, all] = [sum + w * value, all + w];
    }
    return all > .05 ? sum / all : NaN;
  };
  const ids = [], moves = [], bent = [], sides = [], ease = way < 0 ? () => 0 : lapEase(figure.root), amount = way < 0 ? 1 : 1 - clings(figure);
  for (let i = 0; i < count; i++) {
    const a = u(i), b = v(i);
    if (a < 0 || a > COLUMNS - 1 || b < 0 || b > ROWS - 1) continue;
    const by = read(fill, a, b), deep = read(seen, a, b) - back(i), spare = ease(position.getX(i), position.getY(i) - hip.y) * before((position.getZ(i) - hip.z) / size);
    if (!(by > 1e-4 || spare > 1e-4)) continue;
    const near = (1 - smoothstep(deep || 0, .012 * size, .055 * size)) * max(smoothstep(inset[i], .010, .045), short ? 1 - smoothstep(position.getY(i) - hip.y, -.1, -.05) : 0), share = amount * max(0, by || 0) * near;
    // It starts below the band and its seam, which stay as they are.
    // What is left on a bent hip: less than nothing where a lap takes some back.
    const kept = span ? max(0, read(span, a, b) || 0) * near : -spare;
    if (share > 1e-4 || abs(kept) > 1e-4) ids.push(i), moves.push(share), bent.push(kept), sides.push(smoothstep(position.getX(i), -.03, .03));
  }
  // Where the front turns under between the legs: the light runs on evenly there, without a line across.
  const calm = [];
  if (way > 0) for (let i = 0; i < count; i++) {
    const up = (position.getY(i) - hip.y) / size - LOW - fork * dv, by = (1 - smoothstep(abs(position.getX(i)) / size, .06, .11)) * smoothstep(up, -.09, -.05) * (1 - smoothstep(up, .02, .06)) * smoothstep((position.getZ(i) - hip.z) / size, -.02, .02);
    if (by > .01) calm.push([i, by]);
  }
  return { way, ids, moves, bent, sides, calm };
}

// How far the legs of clothes lap over the middle at the fork.
const LAP = .002;

/**
 * The seam between the legs hangs a little below the body, so no light shows through right under
 * it. The inner sides of both legs lap there by a hair and part gradually further down.
 */
export function closeFork(figure, geometry) {
  const { position } = geometry.attributes, hip = worldPoint(figure.bones.thigh_l).y, size = figure.nativeHeight / 1.68, step = .002 * size, rows = 70;
  // The seam is where the cloth stops crossing the middle. Further down full thighs may come as near.
  const index = plain(geometry.index), joined = new Uint8Array(rows), top = hip - .06 * size;
  let fork = top;
  const crossing = visit => {
    for (let e = 0; e < index.length; e++) {
      const a = index[e], b = index[e % 3 === 2 ? e - 2 : e + 1], from = position.getX(a), to = position.getX(b);
      if (from < 0 !== to < 0) visit(lerp(position.getY(a), position.getY(b), from / (from - to)));
    }
  };
  crossing(y => { const r = Math.floor((top - y) / step); if (r >= 0 && r < rows) joined[r] = 1; });
  const end = joined.findIndex((is, r) => is && !joined.slice(r + 1, r + 9).some(Boolean));
  if (end < 0) return;
  crossing(y => { if (y > top - (end + 1) * step) fork = min(fork, y); });
  // How far each leg keeps from the middle, by height below the seam: as it is cut, and on somebody who stands, whose legs come in.
  const place = name => worldPoint(figure.bones[name]).toArray(), stand = standing({ geometry, skeleton: figure.skeleton }, position.array, place);
  const cut = [1, -1].map(() => new Float64Array(rows).fill(Infinity)), reach = [1, -1].map(() => new Float64Array(rows).fill(Infinity));
  for (let e = 0; e < index.length; e++) {
    const a = index[e], b = index[e % 3 === 2 ? e - 2 : e + 1], from = (fork - position.getY(a)) / step, to = (fork - position.getY(b)) / step;
    if (from === to || stand[2 * a] !== stand[2 * a] || stand[2 * b] !== stand[2 * b]) continue;
    for (let r = max(0, Math.ceil(min(from, to))); r <= min(rows - 1, max(from, to)); r++) {
      const t = (r - from) / (to - from), x = lerp(position.getX(a), position.getX(b), t), side = x < 0 ? 1 : 0;
      cut[side][r] = min(cut[side][r], abs(x));
      reach[side][r] = min(reach[side][r], (side ? -1 : 1) * lerp(stand[2 * a], stand[2 * b], t));
    }
  }
  // The shortest legs end right below the seam and have nothing to close.
  const whole = smoothstep(reach[0].findLastIndex(Number.isFinite) * step, .01 * size, .03 * size);
  const read = (list, at) => { const r = Math.floor(at); return lerp(list[r], list[r + 1], at - r); };
  for (let i = 0; i < position.count; i++) {
    const below = fork - position.getY(i), at = below / step, x = position.getX(i), side = x < 0 ? 1 : 0;
    if (!(at >= 0 && at < rows - 1)) continue;
    const gap = read(cut[side], at), by = read(reach[side], at) + LAP * size * smoothstep(below, 0, .008 * size);
    if (!Number.isFinite(gap + by)) continue;
    // Cloth that would go on past the middle, into the other leg, comes back to it.
    const move = by > 0 ? min(by, .03 * size) * (1 - smoothstep(below, .04 * size, .12 * size)) : max(by, -.02 * size) * smoothstep(below, 0, .02 * size) * (1 - smoothstep(below, .096 * size, .132 * size));
    position.setX(i, x - Math.sign(x) * whole * move * (1 - smoothstep(abs(x) - gap, .005 * size, .07 * size)));
  }
  position.needsUpdate = true;
}

/**
 * Let the back and the front of `geometry` hang. `inset` is the way to the nearest hem. Returns a
 * part that draws it up for bent hips, with `update` and `afterPose(state)`. Its `lap(raise)` gives the
 * positions for both hips bent by so many degrees, for whatever is laid on it, and leaves the cloth as it is.
 */
export function hangSeat(figure, geometry, inset) {
  const { position } = geometry.attributes, count = position.count, rest = Float64Array.from({ length: count }, (_, i) => position.getZ(i)), falls = [], own = new Uint8Array(count);
  // One where clothes settle in every pose, nothing where they move with the joints alone.
  let hung = 1;
  // The two meet at the sides, so every place is the sum of both.
  const settle = taut => {
    const z = rest.slice();
    for (const { way, ids, moves, bent, sides } of falls) ids.forEach((i, k) => {
      const by = taut(sides[k]);
      z[i] += hung * way * lerp(moves[k], bent[k], by);
    });
    for (let i = 0; i < count; i++) if (own[i]) position.setZ(i, z[i]);
    position.needsUpdate = true;
  };
  for (const way of [-1, 1]) {
    falls.push(fallOf(figure, geometry, inset, way));
    for (const i of falls.at(-1).ids) own[i] = 1;
    settle(() => 0);
  }
  const sitter = sitterOf(figure);
  let pressed;
  if (sitter) {
    settle(() => 1);
    const from = position.array.slice();
    pressed = sitter.press(geometry.attributes, from, sitter.under(geometry, from), .004);
    pressed.forEach((d, k) => { if (d) own[k / 3 | 0] = 1; });
    settle(() => 0);
  }
  const at = pressed && position.array.slice(), calm = falls.at(-1).calm;
  for (const [i] of calm) own[i] = 1;
  const light = (taut = () => 0) => {
    geometry.computeVertexNormals();
    const { normal } = geometry.attributes;
    for (const [i, by] of calm) {
      const share = hung * .9 * by * (1 - taut(smoothstep(position.getX(i), -.03, .03))), x = lerp(normal.getX(i), .5 * normal.getX(i), share), y = lerp(normal.getY(i), 0, share), z = lerp(normal.getZ(i), 1, share), long = Math.hypot(x, y, z) || 1;
      normal.setXYZ(i, x / long, y / long, z / long);
    }
  };
  light();
  const bends = hipBends(figure.skeleton), hanging = position.array.slice();
  let drawn = false, lap = null;
  // Only a pose that has been taken has a lap: `bent` tells which.
  const draw = (taut, press, bent) => {
    if (lap) position.array.set(hanging);
    settle(taut);
    if (pressed) for (let i = 0; i < count; i++) if (own[i]) {
      const by = press(smoothstep(at[3 * i], -.018, .018));
      position.setX(i, at[3 * i] + by * pressed[3 * i]);
      position.setY(i, at[3 * i + 1] + by * pressed[3 * i + 1]);
      position.setZ(i, position.getZ(i) + by * pressed[3 * i + 2]);
    }
    if (hung && bent) lap?.lay(...bent);
  };
  const lay = (taut, press, bent) => {
    draw(taut, press, bent);
    const { normal } = geometry.attributes, before = normal.array.slice();
    light(taut);
    for (let i = 0; i < count; i++) if (!own[i]) for (let k = 3 * i; k < 3 * i + 3; k++) normal.array[k] = before[k];
    normal.needsUpdate = true;
  };
  // Clothes that settle once would take what hangs on someone who stands along to a seat. There the cut stays.
  const still = () => {
    const now = figure.level?.parts.motion === 'joints' ? 0 : 1;
    if (now !== hung) [hung, drawn] = [now, true];
    return !hung;
  };
  return {
    update() {
      still();
      if (drawn) lay(() => 0, () => 0);
      drawn = false;
    },
    // What moves the front onto the thighs of a sitter.
    settleOn(front) {
      lap = front;
      for (const i of front.ids) own[i] = 1;
    },
    // The seat is found with the cloth as it lies now, not as the last pose left it.
    sit() { this.afterPose(); },
    lap(raise, flex, blends) {
      const live = position.array.slice(), taut = smoothstep(raise, 15, 75), heavy = smoothstep(raise, ...RAMP);
      draw(() => taut, () => heavy, [raise, blends, flex]);
      const shape = position.array.slice();
      position.array.set(live);
      return shape;
    },
    afterPose() {
      const { l, r } = bends(), [left, right] = [l, r].map(bend => smoothstep(bend, 15, 75)), [heavy, light] = [l, r].map(bend => smoothstep(bend, ...RAMP));
      if (still() || !left && !right) return this.update();
      drawn = true;
      lay(side => lerp(right, left, side), side => lerp(light, heavy, side), []);
    },
  };
}
