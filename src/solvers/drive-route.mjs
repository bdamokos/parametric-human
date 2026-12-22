// The way to a goal for a vehicle that cannot slide sideways, reversing where
// that helps. No Three.js. Metres, radians, positive yaw turns right.
// The Reeds-Shepp formulas are arranged as in OMPL: see OMPL-NOTICE.txt.
const { PI } = Math, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), polar = (x, y) => [Math.hypot(x, y), Math.atan2(y, x)];
const nearly = x => x >= -1e-10;

// Curves of radius 1 from the origin to (x, y, phi): forwards x, left y. The
// numbers are signed lengths of L, S and R pieces.
const families = [
  ['LSL', (x, y, p) => { const [u, t] = polar(x - Math.sin(p), y - 1 + Math.cos(p)), v = wrap(p - t); return nearly(t) && nearly(v) && [t, u, v]; }],
  ['LSR', (x, y, p) => { const [r, a] = polar(x + Math.sin(p), y - 1 - Math.cos(p)); if (r < 2) return; const u = Math.sqrt(r * r - 4), t = wrap(a + Math.atan2(2, u)), v = wrap(t - p); return nearly(t) && nearly(v) && [t, u, v]; }],
  ['LRL', (x, y, p) => { const [r, a] = polar(x - Math.sin(p), y - 1 + Math.cos(p)); if (r > 4) return; const u = -2 * Math.asin(r / 4), t = wrap(a + u / 2 + PI); return nearly(t) && [t, u, wrap(p - t + u)]; }],
  ['LRLR', (x, y, p) => { const a = x + Math.sin(p), b = y - 1 - Math.cos(p), r = (2 + Math.hypot(a, b)) / 4; if (r > 1) return; const u = Math.acos(r), [t, v] = joined(u, -u, a, b, p); return nearly(t) && nearly(-v) && [t, u, -u, v]; }],
  ['LRLR', (x, y, p) => { const a = x + Math.sin(p), b = y - 1 - Math.cos(p), r = (20 - a * a - b * b) / 16; if (r < 0 || r > 1) return; const u = -Math.acos(r), [t, v] = joined(u, u, a, b, p); return nearly(t) && nearly(v) && [t, u, u, v]; }],
  ['LRSL', (x, y, p) => { const [r, a] = polar(x - Math.sin(p), y - 1 + Math.cos(p)); if (r < 2) return; const s = Math.sqrt(r * r - 4), u = 2 - s, t = wrap(a + Math.atan2(s, -2)), v = wrap(p - PI / 2 - t); return nearly(t) && nearly(-u) && nearly(-v) && [t, -PI / 2, u, v]; }],
  ['LRSR', (x, y, p) => { const [r, t] = polar(1 + Math.cos(p) - y, x + Math.sin(p)); if (r < 2) return; const u = 2 - r, v = wrap(t + PI / 2 - p); return nearly(t) && nearly(-u) && nearly(-v) && [t, -PI / 2, u, v]; }],
  ['LRSLR', (x, y, p) => { const a = x + Math.sin(p), b = y - 1 - Math.cos(p), r = Math.hypot(a, b); if (r < 2) return; const u = 4 - Math.sqrt(r * r - 4); if (u > 0) return; const t = wrap(Math.atan2((4 - u) * a - 2 * b, -2 * a + (u - 4) * b)), v = wrap(t - p); return nearly(t) && nearly(v) && [t, -PI / 2, u, -PI / 2, v]; }],
];
function joined(u, v, a, b, p) {
  const d = wrap(u - v), A = Math.sin(u) - Math.sin(d), B = Math.cos(u) - Math.cos(d) - 1, turn = 2 * (Math.cos(d) - Math.cos(v) - Math.cos(u)) + 3 < 0 ? PI : 0;
  const t = wrap(Math.atan2(b * A - a * B, a * A + b * B) + turn);
  return [t, wrap(t - u + v - p)];
}

// Drives a piece { length, turn } from a pose. An arc's chord lies along its
// mean heading.
export function along({ x, z, yaw }, { length, turn }, share = 1) {
  const a = turn * share / 2, k = length * share * (Math.abs(a) < 1e-6 ? 1 : Math.sin(a) / a), h = yaw + a;
  return { x: x - k * Math.sin(h), z: z + k * Math.cos(h), yaw: yaw + 2 * a };
}

function connections(from, to, { radius: R, pivots, reverse }) {
  const dx = from.x - to.x, dz = to.z - from.z, c = Math.cos(from.yaw), s = Math.sin(from.yaw), out = [];
  const add = list => {
    const pieces = list.filter(p => Math.abs(p.length) > 1e-6 || Math.abs(p.turn) > 1e-6), end = pieces.reduce((p, q) => along(p, q), from);
    if ((reverse || pieces.every(p => p.length >= 0)) && Math.hypot(end.x - to.x, end.z - to.z) < 1e-6 && Math.abs(wrap(end.yaw - to.yaw)) < 1e-6) out.push(pieces);
  };
  const x = (dx * s + dz * c) / R, y = -(dx * c - dz * s) / R, p = wrap(from.yaw - to.yaw);
  const X = x * Math.cos(p) + y * Math.sin(p), Y = x * Math.sin(p) - y * Math.cos(p);
  if (R) for (const [word, solve] of families) for (const back of [false, true]) for (const flip of [1, -1]) for (const mirror of [1, -1]) {
    const u = solve(flip * (back ? X : x), mirror * (back ? Y : y), flip * mirror * p);
    if (!u) continue;
    const list = u.map((v, i) => ({ length: flip * v * R, turn: word[i] === 'S' ? 0 : (word[i] === 'L' ? -1 : 1) * mirror * flip * v }));
    add(back ? list.reverse() : list);
  }
  if (pivots) {
    const d = Math.hypot(dx, dz), heading = Math.atan2(dx, dz);
    if (d < 1e-6) add([{ length: 0, turn: wrap(to.yaw - from.yaw) }]);
    else for (const back of [0, 1]) {
      const h = heading + back * PI, first = wrap(h - from.yaw);
      add([{ length: 0, turn: first }, { length: back ? -d : d, turn: 0 }, { length: 0, turn: wrap(to.yaw - h) }]);
    }
  }
  return out;
}

// Metres that a stop, a metre backwards and a turn on the spot are worth.
// Each piece is another movement, one shorter than `short` a fussy one, and
// `steer` is a change from one side to the other.
const COST = { change: 1.2, back: 1.6, turn: .5, pivot: .6, piece: .1, short: .35, steer: .5 };
function price(pieces, { way, side }, goesOn = false) {
  let sum = 0;
  for (const { length, turn } of pieces) {
    const now = Math.sign(length);
    sum += now > 0 ? length : -length * COST.back;
    if (!goesOn) sum += COST.piece + (now ? 2 * Math.max(0, COST.short - Math.abs(length)) : COST.pivot);
    if (!now) sum += COST.turn * Math.abs(turn);
    else {
      const to = now * Math.sign(turn);
      sum += COST.steer * Math.abs(to - side) / 2;
      if (way && now !== way) sum += COST.change;
      way = now; side = to;
    }
  }
  return { sum, way, side };
}

// Whether a whole movement fits: a few questions with a margin that covers all
// that lies between them, and closer ones only where that is not enough.
// `pose(u)` is the vehicle at u = 0..1 and `moved(a, b)` a bound on how far any
// point of it moves from a to b.
export function sweepFits(pose, moved, ask, tolerance = .01) {
  const part = (a, b) => {
    const m = (a + b) / 2, p = pose(m), margin = Math.max(moved(a, m), moved(m, b));
    if (margin <= .1 && ask(p, margin)) return true;
    if (margin <= tolerance || margin <= .1 && !ask(p, 0)) return false;
    return part(a, m) && part(m, b);
  };
  return part(0, 1);
}

const failure = ({ message, ...rest }) => Object.assign(RangeError(message), rest);

// Finds pieces from `start` to the best of `goals`, all { x, z, yaw } of the
// middle of the fixed wheels; a goal may carry a `penalty` in metres.
// `free(x, z, yaw, margin)` returns true when the vehicle, grown by `margin`,
// fits there. Any other answer means that it does not, and comes back as `hit`.
// `sweep` is how far the vehicle reaches from that point. `accept` has the last
// word on a way, and may return anything truthy for it. `calls` limits the
// questions to `free`. With `pivots`, a `radius` of 0 gives straights and turns
// on the spot, and `points` are then a route for the rims of a wheelchair.
export function findWay({ start, goals, radius, pivots = false, reverse = true, sweep = 1, free = () => true, accept = () => true, nodes = 6000, calls = 60000 }) {
  let asked = 0, hit = null;
  const device = { radius, pivots, reverse };
  const ask = (p, margin) => { asked++; const r = free(p.x, p.z, p.yaw, margin); if (r !== true && r) hit = r; return r === true; };
  const clear = (from, piece) => sweepFits(u => along(from, piece, u), (a, b) => (b - a) * (Math.abs(piece.length) + sweep * Math.abs(piece.turn)), ask);
  if (!ask(start, 0)) throw failure({ message: 'The vehicle does not fit where it starts', reason: 'start', hit });
  const open = goals.filter(g => ask(g, 0));
  if (!open.length) throw failure({ message: 'The vehicle does not fit at the goal', reason: 'goal', hit });
  const back = node => { const list = []; for (let n = node; n.parent; n = n.parent) list.push(n.piece); return list.reverse(); };
  const far = p => Math.min(...open.map(g => Math.hypot(p.x - g.x, p.z - g.z)));
  const tried = new Set();
  let refused = false;
  // Straight to a goal, cheapest first.
  const shoot = (node, tries, most) => {
    const list = open.flatMap(goal => connections(node.at, goal, device).map(pieces => ({ pieces, goal, sum: node.sum + price(pieces, node).sum + (goal.penalty ?? 0) }))).filter(c => c.sum < most).sort((a, b) => a.sum - b.sum);
    for (const { pieces, sum, goal } of list.slice(0, tries)) {
      let p = node.at;
      if (!pieces.every(q => { const ok = clear(p, q); p = along(p, q); return ok; })) continue;
      const all = merged([...back(node), ...pieces]), key = all.map(q => q.length.toFixed(2) + q.turn.toFixed(2)).join();
      if (tried.has(key)) continue;
      tried.add(key);
      const accepted = accept(all, ask);
      if (accepted) return { pieces: all, points: corners(all), goal, sum, accepted, asked };
      refused = true;
    }
    return null;
  };
  const corners = pieces => { const list = [start]; let p = start; for (const q of pieces) { p = along(p, q); if (q.length) list.push({ x: p.x, z: p.z, ...q.length < 0 && { reverse: true } }); } return list.map(({ yaw, ...point }) => point); };
  const root = { at: start, sum: 0, way: 0, side: 0 }, direct = shoot(root, 24, Infinity);
  if (direct) return direct;
  const step = .3, cell = .14, bins = 48, turn = step / radius;
  const moves = (reverse ? [1, -1] : [1]).flatMap(w => [{ length: w * step, turn: 0 }, ...radius ? [{ length: w * step, turn: w * turn }, { length: w * step, turn: -w * turn }] : []]);
  if (pivots) moves.push({ length: 0, turn: PI / 12 }, { length: 0, turn: -PI / 12 });
  const key = p => `${Math.round(p.x / cell)},${Math.round(p.z / cell)},${((Math.round(p.yaw / (2 * PI) * bins) % bins) + bins) % bins}`;
  const guess = p => 1.15 * far(p), best = new Map([[key(start), 0]]), closed = new Set(), heap = [{ ...root, f: guess(start) }];
  let found = null, stop = nodes, nearest = root, count = 0;
  for (; heap.length && count < stop && asked < calls; count++) {
    const node = pop(heap), k = key(node.at);
    if (found && node.f >= found.sum) break;
    if (closed.has(k)) { count--; continue; }
    closed.add(k);
    if (far(node.at) < far(nearest.at) - .01) nearest = node;
    if (count % 4 === 3) {
      const better = shoot(node, 4, found?.sum ?? Infinity);
      if (better) { found = better; stop = Math.min(stop, count + 60 + count / 4); }
    }
    for (const piece of moves) {
      const at = along(node.at, piece), id = key(at);
      if (closed.has(id)) continue;
      const added = price([piece], node, node.piece && same(node.piece, piece)), sum = node.sum + added.sum;
      if (sum >= (best.get(id) ?? Infinity) - 1e-9 || !clear(node.at, piece)) continue;
      best.set(id, sum);
      push(heap, { at, sum, way: added.way, side: added.side, parent: node, piece, f: sum + guess(at) });
    }
  }
  if (found) return { ...found, asked };
  const pieces = merged(back(nearest)), reason = heap.length ? 'budget' : refused ? 'steering' : 'blocked';
  // What stands in the way from the nearest pose towards the goal.
  hit = null;
  const aim = Math.atan2(nearest.at.x - open[0].x, open[0].z - nearest.at.z), ahead = Math.cos(aim - nearest.at.yaw) < 0 ? -1 : 1;
  clear(nearest.at, { length: ahead * .4, turn: 0 });
  const why = { blocked: 'Every way to the goal is blocked', budget: 'No way to the goal was found within the limits of the search', steering: 'The ways to the goal are too tight to steer' }[reason];
  throw failure({ message: why, reason, nearest: { ...nearest.at, pieces }, hit, asked });
}

const same = (a, b) => Math.sign(a.length) === Math.sign(b.length) && (a.length ? Math.abs(a.turn / a.length - b.turn / b.length) < 1e-9 : a.turn * b.turn > 0);
function merged(list) {
  const out = [];
  for (const p of list) { const last = out.at(-1); if (last && same(last, p)) { last.length += p.length; last.turn += p.turn; } else out.push({ ...p }); }
  return out;
}

function push(heap, node) {
  let i = heap.push(node) - 1;
  while (i) { const p = (i - 1) >> 1; if (heap[p].f <= heap[i].f) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
}
function pop(heap) {
  const top = heap[0], last = heap.pop();
  if (heap.length) {
    heap[0] = last;
    for (let i = 0; ;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c].f < heap[m].f) m = c; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; }
  }
  return top;
}
