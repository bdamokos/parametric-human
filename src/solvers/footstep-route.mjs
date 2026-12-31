// Choose every foothold of a walk over uneven ground at once. People look a
// few steps ahead and shorten or stretch their stride well before a kerb, so
// that the foot lands on it whole. A shortest-path search over the distance
// walked does the same. Lengths in metres.
import { draftSole, restSole } from './ground.mjs';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const opposite = side => side === 'left' ? 'right' : 'left';

// Slope of the way ahead, how slippery and how soft it is, by distance.
export function surveyRoute(ground, { distance, at, legLength }) {
  const ds = Math.min(.05, distance / 8), n = Math.max(8, Math.ceil(distance / ds)), step = distance / n;
  const samples = Array.from({ length: n + 1 }, (_, i) => {
    const p = at(i * step);
    return ground.at(p.x, p.z);
  });
  const look = i => samples[clamp(i, 0, n)];
  const reach = Math.max(1, Math.round(.42 * legLength / step));
  // Mean of a stretch ahead minus the mean of one behind: steps and stones
  // count as the slope they make up together.
  const incline = reach => samples.map((_, i) => {
    let up = 0, down = 0;
    for (let k = 0; k <= reach; k++) { up += look(i + k).height; down += look(i - k).height; }
    return (up - down) / ((reach + 1) * reach * step) || 0;
  });
  // Over twice the length a kerb hardly counts and a flight of stairs does.
  const slope = incline(reach), flight = incline(2 * reach).map(v => clamp((Math.abs(v) - .22) / .12, 0, 1));
  const mean = (i, key) => {
    let sum = 0;
    for (let k = -reach; k <= reach; k++) sum += key(look(i + k));
    return sum / (2 * reach + 1);
  };
  // A shoe slides on a slope and not on level treads, however steep the stair:
  // take the slant that most of the surface nearby has.
  const slant = i => {
    const near = Array.from({ length: 2 * reach + 1 }, (_, k) => Math.abs(look(i + k - reach).height - look(i + k - reach - 1).height) / step);
    return Math.min(Math.abs(slope[i]), near.sort((a, b) => a - b)[reach]);
  };
  const slip = samples.map((s, i) => slipperiness(mean(i, s => s.friction), s.steep === null ? slant(i) : mean(i, s => s.steep ?? 0)));
  const soft = samples.map((_, i) => mean(i, s => s.sink));
  const lookup = list => s => {
    const x = clamp(s / step, 0, n), i = Math.min(n - 1, Math.floor(x));
    return list[i] + (list[i + 1] - list[i]) * (x - i);
  };
  return { slope: lookup(slope), flight: lookup(flight), slip: lookup(slip), soft: lookup(soft) };
}

// 0 on dry ground, 1 on wet ice. Level walking uses a friction of about 0.2,
// and a slope adds its own.
export function slipperiness(friction, slope = 0) {
  const spare = friction - slope, t = clamp((.42 - spare) / .32, 0, 1);
  return t * t * (3 - 2 * t);
}

// How much shorter a comfortable step gets on a slope or stair. At 18° people
// keep 0.89 of it uphill and 0.80 downhill.
export const slopeStep = slope => 1 / (1 + (slope > 0 ? 1.2 : 2.4) * slope * slope);

// The last step before the feet come together hardly shortens in a slow walk
// and gives up a sixth of its length in a fast one.
export const lastStep = pace => clamp(.86 - .22 * (pace - 1), .78, .95);
const FIRST = .79;
// A higher edge than this is a step to climb, and not a rough spot. In metres.
export const EDGE = .06;

// How badly a sole rests: 0 for a whole one.
function poor(sole, rest) {
  const steep = Math.max(0, Math.abs(rest.along) - .3) + 1.5 * Math.max(0, Math.abs(rest.across) - .15);
  // A heel over the edge is common going up and costs less than toes in the air.
  const miss = (1 - rest.support) * (rest.support < 1 && Math.abs(rest.along) < .1 && rest.back - sole.back > sole.front - rest.front ? .6 : 1);
  // Nobody stands on the slant between two treads.
  return 10 * miss * miss + 40 * miss * Math.abs(rest.along) + (rest.held ? 0 : 6) + 30 * steep * steep;
}

// Leave the toes room to rise before an uphill riser, and the heel room to
// clear one behind it as the foot swings down.
function crowding(ground, sole, p, rest, scale) {
  const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw), frontRoom = .05 * scale, heelRoom = .025 * scale;
  let penalty = 0;
  for (let k = 1; k <= 4; k++) {
    const far = sole.front + frontRoom * k / 4;
    if (ground.height(p.x - sin * far, p.z + cos * far) - rest.height - rest.along * far > .05) {
      penalty += .5 * (1 - (k - 1) / 4) ** 2;
      break;
    }
  }
  for (let k = 0; k <= 5; k++) {
    const far = sole.back - heelRoom * k / 5;
    if (ground.height(p.x - sin * far, p.z + cos * far) - rest.height - rest.along * far > .05) {
      penalty += 4 * (1 - k / 6) ** 2;
      break;
    }
  }
  return penalty;
}

// How far to move a place to stand along `yaw`, in metres, so that both feet
// have ground under them. People asked to stop in the middle of a tread stop
// where their shoes fit. 0 where the place is good, or nothing near is better.
export function standingShift({ ground, soles, feet, yaw, legLength }) {
  const drafts = { left: draftSole(soles.left), right: draftSole(soles.right) }, scale = legLength / .82;
  const cost = shift => Math.max(...['left', 'right'].map(side => {
    const { position: { x, z }, yaw: toes } = feet[side], sole = drafts[side];
    const px = x - Math.sin(yaw) * shift, pz = z + Math.cos(yaw) * shift;
    const rest = restSole(sole, ground, px, pz, toes);
    return poor(sole, rest) + crowding(ground, sole, { x: px, z: pz, yaw: toes }, rest, scale);
  }));
  const here = cost(0);
  if (here < .05) return 0;
  let best = here, found = 0;
  for (let k = 1; k <= 36; k++) for (const shift of [-.005 * k * scale, .005 * k * scale]) {
    const c = cost(shift) + 20 * shift * shift;
    if (c < best) { best = c; found = shift; }
  }
  return best < .6 * here ? found : 0;
}

export function findFootholds({ ground, soles: full, survey, distance, foot, side, preferred, start, legLength, legs, pace = 1, caution = 0, wary = 0, maxStep = null, leader = null }) {
  const from = { height: start, along: survey.slope(0) }, soles = { left: draftSole(full.left), right: draftSole(full.right) };
  const scale = legLength / .82;
  const ds = clamp(distance / 900, .0125 * scale, .05 * scale), n = Math.max(1, Math.round(distance / ds)), step = distance / n;
  const grow = .012 * scale, unit = .33 * legLength, final = lastStep(pace);
  // The first steps beyond a stair are still short.
  const past = s => wary * clamp(Math.max(...[1, .85, .6, .3].map((share, k) => share * survey.flight(s - .6 * (k + 1) * preferred))) - survey.flight(s + .3 * preferred), 0, 1);
  const wish = s => (1 - .4 * past(s)) * (maxStep ? Math.min(preferred, maxStep(s)) : preferred) * slopeStep(survey.slope(s)) * (1 - .34 * Math.max(caution, survey.slip(s))) * (1 - .9 * Math.min(.25, survey.soft(s) / legLength));
  const memo = new Map();
  const hold = (s, which, key = null) => {
    if (key !== null && memo.has(key)) return memo.get(key);
    let best;
    // Step aside a little when the ground straight ahead is poor.
    // The walk ends on its mark.
    for (const aside of s >= distance - 1e-9 ? [0] : [0, .022, -.022, .044, -.044]) {
      const p = foot(s, which, aside * scale), rest = restSole(soles[which], ground, p.x, p.z, p.yaw, { grow });
      const cost = poor(soles[which], rest) + crowding(ground, soles[which], p, rest, scale) + .3 * slipperiness(rest.friction, rest.steep) + 60 * aside * aside;
      if (!best || cost < best.cost - 1e-9) best = { cost, rest, aside, s, side: which };
      if (best.cost < .02 + 60 * aside * aside) break;
    }
    if (key !== null) memo.set(key, best);
    return best;
  };
  const node = (i, which) => hold(i * step, which, 2 * i + (which === 'left' ? 0 : 1));
  // The leg that arrives higher lifts the body. Going down, the one that stays
  // behind lowers it.
  const climb = (rise, which, reach = 0) => {
    const { strength, knee, ankle } = legs[rise > 0 ? which : opposite(which)];
    // The knee that lifts or lowers the body bends about this far, and its
    // shin leans over the foot by a little under half of that, more on the
    // way down.
    const bend = 2 * Math.acos(clamp(.965 - Math.abs(rise) / legLength, .2, 1)) * 57.3;
    const tight = Math.max(0, bend - knee) + Math.max(0, .45 * bend - (rise > 0 ? 12 : -3) - ankle);
    // A long step puts the bent knee further from the weight, so people come
    // up close to a stair before they take it.
    const share = Math.abs(rise) * (1 + 1.5 * Math.max(0, reach / legLength - .4)) / (unit * strength);
    return (share < 1 ? 3 * share ** 4 : 12 * share - 9) + (rise ? .01 * tight * tight : 0);
  };
  // With both feet on every tread one foot takes every edge, and the other one
  // only comes to stand beside it.
  if (leader) from.along = hold(0, side).rest.along;
  const heights = leader ? Array.from({ length: Math.ceil(distance / .02) + 1 }, (_, i) => { const p = foot(i * .02, side); return ground.height(p.x, p.z); }) : [];
  const joins = (up, a, was, s, now, which) => {
    if (!leader || Math.abs(up) <= EDGE) return 0;
    // Low steps would tempt them to take two at once: is there a tread between the feet?
    const [low, high] = [was.height, now.height].sort((a, b) => a - b), end = Math.min(heights.length - 2, Math.floor(s / .02));
    let over = 0;
    for (let i = Math.max(1, Math.ceil(a / .02)); i <= end && !over; i++) {
      const h = heights[i];
      if (h > low + .02 && h < high - .02 && Math.abs(h - heights[i - 1]) < .003 && Math.abs(h - heights[i + 1]) < .003) over = 1;
    }
    return 50 * (over + (which !== leader(up > 0)));
  };
  // A slope is no climb for the knee: only what stands out from the lie of
  // both feet counts. A foot that hangs off an edge lies on no slope.
  const lie = rest => rest.along * clamp(((rest.support ?? 1) - .6) / .3, 0, 1);
  const between = (a, was, s, now, which, last) => {
    const advance = s - a, best = wish((a + s) / 2) * (a <= 0 ? FIRST : last ? final : 1);
    if (maxStep && advance > 1.1 * maxStep((a + s) / 2)) return Infinity;
    const up = now.height - was.height - (lie(was) + lie(now)) / 2 * advance, rise = joins(up, a, was, s, now, which) + climb(up, which, advance * Math.max(survey.flight(a), survey.flight(s))), off = (advance / best - 1) ** 2;
    // Reaching far costs more than a short step, and one tread at a time is a
    // short step that nobody minds.
    return advance < 1e-9 ? .5 + rise : off * (advance < best ? 1 - .8 * Math.min(survey.flight(a), survey.flight(s)) * Math.min(1, Math.abs(up) / (.1 * legLength)) : 3.5) + rise;
  };
  // Rough ground is rough all along: long steps do not make it cheaper.
  const share = (a, s) => Math.max(1, (s - a) / wish((a + s) / 2));
  // Best way to stand on `which` foot at distance i.
  const cost = [new Float64Array(n + 1).fill(Infinity), new Float64Array(n + 1).fill(Infinity)];
  const back = [new Int32Array(n + 1).fill(-1), new Int32Array(n + 1).fill(-1)];
  const names = ['left', 'right'];
  const longest = Math.ceil(1.25 * preferred / step), shortest = Math.max(1, Math.floor(.22 * preferred / step));
  for (let i = 0; i <= n; i++) for (let gather = 0; gather < 2; gather++) for (const k of [0, 1]) {
    const which = names[k];
    // Second pass: bring the other foot beside this one.
    if (gather) {
      if (!i || i === n || !(cost[1 - k][i] < Infinity) || back[1 - k][i] === i) continue;
      const a = node(i, names[1 - k]), b = node(i, which), rise = b.rest.height - a.rest.height, c = cost[1 - k][i] + b.cost + .5 + joins(rise, i * step, a.rest, i * step, b.rest, which) + climb(rise, which);
      if (c < cost[k][i] - 1e-9) { cost[k][i] = c; back[k][i] = i; }
      continue;
    }
    if (!i) continue;
    const here = node(i, which);
    if (i <= longest) {
      const c = here.cost * share(0, i * step) + between(0, from, i * step, here.rest, which, i === n) + (which === side ? 0 : .3);
      if (c < cost[k][i]) { cost[k][i] = c; back[k][i] = -2; }
    }
    for (let j = Math.max(1, i - longest); j <= i - shortest; j++) {
      if (!(cost[1 - k][j] < Infinity)) continue;
      const c = cost[1 - k][j] + here.cost * share(j * step, i * step) + between(j * step, node(j, names[1 - k]).rest, i * step, here.rest, which, i === n);
      if (c < cost[k][i]) { cost[k][i] = c; back[k][i] = j; }
    }
  }
  let k = cost[0][n] <= cost[1][n] ? 0 : 1, i = n;
  if (!(cost[k][n] < Infinity)) return [{ ...hold(distance, side), advance: distance }];
  const holds = [];
  for (let guard = 0; i >= 0 && guard < 4 * n; guard++) {
    holds.unshift(node(i, names[k]));
    const j = back[k][i];
    k = 1 - k;
    i = j;
  }
  // The search moves in small jumps. Even the steps out where the ground
  // allows it.
  const total = (a, b, c) => {
    const p = holds[a], q = holds[c];
    return b.cost * share(p?.s ?? 0, b.s) + q.cost * share(b.s, q.s) + between(p?.s ?? 0, p?.rest ?? from, b.s, b.rest, b.side, false)
      + between(b.s, b.rest, q.s, q.rest, q.side, c === holds.length - 1);
  };
  for (let sweep = 0; sweep < 24; sweep++) for (let m = 0; m < holds.length - 1; m++) {
    const now = holds[m], before = holds[m - 1]?.s ?? 0, after = holds[m + 1].s;
    if (now.s === before || now.s === after) continue;
    const a = wish((before + now.s) / 2) * (m ? 1 : FIRST), b = wish((now.s + after) / 2) * (m + 2 === holds.length ? final : 1);
    const ideal = (before * b * b + after * a * a + a * b * (b - a)) / (a * a + b * b);
    if (Math.abs(ideal - now.s) < 2e-4) continue;
    const next = hold(ideal, now.side);
    if (total(m - 1, next, m + 1) < total(m - 1, now, m + 1) - 1e-7) holds[m] = next;
  }
  return holds.map((h, m) => ({ ...h, advance: h.s - (holds[m - 1]?.s ?? 0) }));
}
