// How a bare foot gives way under weight and what its toes do, as rules for the
// points of ../shared/bare-feet.mjs. No Three.js. Lengths in millimetres, angles in
// degrees, load in body weights. A foot at load .5 with straight toes is the foot
// as modelled, so every rule is zero there. Sources: docs/foot-biomechanics.md.
const { abs, max, min, exp, sin, cos, atan2, PI } = Math;
const RAD = PI / 180;
export const clamp = (x, lo = 0, hi = 1) => max(lo, min(hi, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + t * (b - a);
const bell = x => exp(-.5 * x * x);

// Half of the body rests on each foot of someone who stands.
export const STANCE = .5;
// Soft tissue gives most of its way under the first part of a load.
const press = load => 1 - exp(-load / .28), PRESSED = press(STANCE);
// How far the back of the foot comes down from hanging free to bearing all it can,
// and what the pull of the toes on the plantar fascia lifts it by.
const SINK = 14.5, WIND = 9, FULL = 65;
// A flat foot is loose, and one with a high arch stiff.
const LOOSE = { sink: 1.12, wind: .75 }, STIFF = { sink: .65, wind: .7 };
// Free height under the inner edge of a normal arch, and how far flat and high ones are from it.
const NORMAL = 13.5, DOWN = 14.7, UP = 11.5;
// How far each pad can be pressed together, and its share of the weight in stance.
const PADS = ['heel', 'ball', 'toe', 'edge'], THICK = { heel: 7.5, ball: 3.5, toe: 2.6, edge: 2.6 }, SHARE = { heel: .58, ball: .27, toe: .07, edge: .08 };
// A pad that is pressed stands out the most at this height over the floor.
const HIGHEST = 13;
// No pad gets wider or narrower than this on each side.
const MOST = [5, 5, 1.5, 3];
// Skin this far over the floor counts as standing on it, and past the second as free.
const NEAR = [2, 11];
// The bones of the forefoot go apart by so much, from hanging free to full load.
const SPLAY = 6, APART = [-.5, -.2, .02, .24, .5];
// Which way each toe turns when they fan out: with the load, on purpose, and to make room for
// a neighbour that curls.
const FAN = [-1.5, -.3, .4, 1.2, 2.2], SPREAD = [-10, -3.5, 1.5, 7, 13], CURLED = [-3, 1, 1, 1, 1];
// Toes that grip, on a floor and round an edge or in the air: middle and end joint, and the first.
const GRIP = { floor: [40, 16], air: [36, 21], first: 17, big: [26, 32] };
// The outer toes curl less than the second.
const CURLS = [1, 1, .95, .9, .8];
const REST = [13, 9];
// Toes come down to ground this near, and not to any beyond the second.
const WITHIN = [8, 18];

/** What someone's own arch does to the way it moves, from its free height in stance. */
export function archOf(free) {
  const kind = clamp(free < NORMAL ? (free - NORMAL) / DOWN : (free - NORMAL) / UP, -1, 1), other = kind < 0 ? LOOSE : STIFF;
  return { kind, sink: SINK * lerp(1, other.sink, abs(kind)), wind: WIND * lerp(1, other.wind, abs(kind)) };
}

/** Millimetres by which arch, length and breadth differ from the foot in stance. `toes` is how far the toes are bent back. */
export function archUnder({ load, toes, grip }, arch) {
  const weight = arch.sink * (PRESSED - press(load)), pull = sin(clamp(toes, -25, FULL) / FULL * PI / 2);
  return { weight, wind: arch.wind * pull + 2.2 * grip, shorter: { weight: .3 * weight, wind: 5 * pull + 1.2 * grip }, splay: SPLAY * (press(load) - PRESSED) };
}

// Turn a point about a level axis through `at`, across the way [x, z]: down for positive angles, and to the outside by `aside`.
function hinge(p, at, way, down, aside, lift = 0) {
  const ax = way[0], az = way[1], x = p[0] - at[0], up = p[1] - at[1], z = p[2] - at[2], c = cos(down * RAD), s = sin(down * RAD);
  let along = x * ax + z * az, side = x * az - z * ax;
  const forward = along;
  let high = up * c - along * s;
  along = along * c + up * s;
  // The upper skin is far enough from the axis to buckle if turned in
  // place. Round the inside of the bend between the two tangents, as on
  // a raised heel. The pad below the joint still rolls on the ground.
  if (lift && up > 0 && abs(forward) < REACH[1]) {
    const u = .5 + forward / (2 * REACH[1]), near = up * Math.tan(lift / 2);
    const radius = REACH[1] - near, over = smooth(0, 7, up);
    high = lerp(high, up + radius * u * u * sin(lift), over);
    along = lerp(along, radius * (u * u * cos(lift) - (1 - u) ** 2) - near, over);
  }
  if (aside) {
    const d = cos(aside * RAD), e = sin(aside * RAD);
    [along, side] = [along * d - side * e, side * d + along * e];
  }
  p[0] = at[0] + along * ax + side * az;
  p[1] = at[1] + high;
  p[2] = at[2] + along * az - side * ax;
}

const REACH = [-6, 22], ASIDE = [4, 26];
// Skin round a joint of a toe that bends with it, as a share of the bone in front, and at the big toe.
const ROUND = .5, WIDE = 13;
// One toe on its joints, from the tip back.
function curl(p, toe, s, k, { bends, first, aside }) {
  for (let j = toe.bends.length; j > 0; j--) if (bends[j - 1]) {
    const at = toe.bends[j - 1], wide = k ? clamp(ROUND * ((toe.bends[j] ?? toe.reach) - at), 4, 7.5) : WIDE, share = smooth(at - wide, at + wide, s);
    if (share) hinge(p, toe.points[j], toe.ways[j], bends[j - 1] * share, 0);
  }
  const share = smooth(REACH[0], REACH[1], s);
  if (share || first < 0) hinge(p, toe.points[0], toe.ways[0], first * share, aside * smooth(ASIDE[0], ASIDE[1], s), max(0, -first) * RAD);
}

// How far the underside of a toe stands over the ground, as its joints and the last bone carry it.
const q = [0, 0, 0];
function toeOver(toe, k, turn, frame, ground) {
  let least = Infinity;
  for (const [x, y, z, s] of toe.soles) {
    q[0] = x; q[1] = y; q[2] = z;
    curl(q, toe, s, k, turn);
    const at = i => frame[24 + i] * q[0] + frame[27 + i] * q[1] + frame[30 + i] * q[2] + frame[33 + i];
    least = min(least, at(1) - ground(at(0), at(2)));
  }
  return least;
}

/** Joint angles of the toes. One that has ground within reach comes down to it. */
export function toesOf(foot, { load, grip, spread, lift }, frame, ground) {
  return foot.toes.map((toe, k) => {
    const straight = { bends: [], first: 0, aside: 0 }, over = toeOver(toe, k, straight, frame, ground), down = 1 - smooth(...WITHIN, over);
    const hang = (1 - down) * (1 - smooth(0, STANCE, load)), free = 1 - smooth(0, 12, max(0, lift[k])), own = grip * free;
    const bends = k ? toe.bends.map((_, j) => lerp(hang * REST[j], CURLS[k] * lerp(GRIP.air[j], GRIP.floor[j], down), own)) : [lerp(.6 * hang * REST[0], lerp(GRIP.big[1], GRIP.big[0], down), own)];
    const turn = { bends, first: 0, aside: 0 }, { stands } = toe;
    // The first joint turns until the pad stands where it does in stance.
    let floor = 0;
    if (down && (own || abs(over - stands) > .02)) {
      let low = -50, high = 30;
      for (let i = 0; i < 20; i++) { turn.first = (low + high) / 2; if (toeOver(toe, k, turn, frame, ground) < stands) high = turn.first; else low = turn.first; }
      floor = low;
    }
    turn.first = lerp(lerp(-.3 * hang * REST[0], CURLS[k] * GRIP.first, own), floor, down) - lift[k];
    turn.aside = (FAN[k] * smooth(STANCE, 1, load) + SPREAD[k] * spread) * (1 - .8 * grip) + CURLED[k] * grip - (k ? 0 : .12 * max(0, lift[0]));
    return turn;
  });
}

// The skin over the joint of the toes. Weighted between two bones it folds into a
// notch beside the big toe, so it turns bit by bit from one bone to the other here.
// The line across the joints runs back to the little toe.
const FOLD = [-24, 18], ASLANT = 16;
// On the sole skin turns about the joint, `share` of the way. The back of the foot would come
// closer to the joint like that and the foot get a neck. There the skin behind the joint
// and that on the toes keep their height over the bones, up to a round corner between them. It begins
// further back by some of the height over the joint.
const WEDGE = [58, 28], TALLER = [.5, 50], BACK = [.2, .7];
function fold(p, [, by, bz], share, behind, before, over, w, angle, ca, sa, half) {
  const y = p[1] - by, z = p[2] - bz, c = cos(angle * share), s = sin(angle * share);
  let up = y * c + z * s, ahead = z * c - y * s;
  if (over) {
    // How far along the curve, which is where it was when nothing bends.
    const u = clamp((behind + z) / (behind + Math.sqrt(max(0, behind * behind + (before - behind) * (behind + z)))));
    if (u > 0 && u < 1) {
      // The corner is nearer than the joint for skin above it.
      const above = max(0, y), below = y - above, near = above * half;
      // It is pressed together bit by bit, or a sloping instep would get a step where that begins. That has evened out
      // before the toes, where the skin has the least room.
      const a = max(4, behind - near * (1 + clamp(behind / near - 1, 0, 2) * u * (1 - u) ** 2)) * (1 - u) ** 2, b = max(4, before - near) * u * u;
      up += over * (above + below * c + b * sa - up);
      ahead += over * (b * ca - a - near - below * s - ahead);
    }
  }
  // What the bones make of the point is taken out again.
  const a = w * ca + 1 - w, b = w * sa, size = a * a + b * b;
  p[1] = by + (a * up - b * ahead) / size;
  p[2] = bz + (a * ahead + b * up) / size;
}

// Along a toe, where a foot without weight stops being narrower.
const NARROW = [-10, 30];

/**
 * What a table asks of its points again and again, which only depends on where they are. `ease` is how far a point goes
 * for each millimetre of the arch and of the breadth, `folds` how it goes round the joint of the toes.
 */
export function learn(foot, table) {
  const { rest, t: at, across, high, toe, along, bone, count } = table;
  const ease = table.ease = new Float64Array(7 * count), folds = table.folds = new Float64Array(4 * count), curls = table.curls = new Uint8Array(count);
  for (let n = 0; n < count; n++) {
    const y = rest[3 * n + 1], z = rest[3 * n + 2], t = at[n], m = across[n];
    let apart = 0, keep = 0;
    for (let k = 0; k < 5; k++) {
      const w = toe[5 * n + k];
      if (w < 1e-4) continue;
      if (along[5 * n + k] > -REACH[1] - 5) curls[n] = 1;
      apart += w * APART[k];
      keep += w * smooth(...NARROW, along[5 * n + k]);
    }
    const low = 1 - smooth(45, 100, y), wider = apart * smooth(.42, .68, t) * low;
    // Up under the arch, for weight and for the pull of the toes.
    let weight = 0, wind = 0, aside = 0;
    if (t < .85) {
      // The sole is free between heel and ball, most on the inner side, and the back of the foot goes along.
      // What the toes pull up ends well behind the ball, or the foot would be thin there on a raised heel.
      const sole = smooth(.17, .42, t), back = smooth(.16, .46, t) * lerp(1, .62, m), upper = smooth(.15, .85, high[n]), leg = 1 - smooth(72, 112, y);
      weight = leg * lerp(sole * (1 - smooth(.44, .64, t)) * lerp(1, .22, smooth(.15, .95, m)), back * (1 - smooth(.52, .82, t)), upper);
      wind = leg * lerp(sole * (1 - smooth(.38, .56, t)) * (1 - smooth(.25, .7, m)), back * (1 - smooth(.5, .78, t)), upper);
      aside = smooth(.2, .45, t) * (1 - smooth(.52, .72, t)) * ((1 - m) ** 2 * .42 - m * m * .26) * bell((y - 20) / 24);
    }
    // A foot without weight is narrower, but its toes keep their distance. Under weight the forefoot goes ahead, and a
    // pull on the fascia draws the heel to the ball.
    ease.set([weight, wind, aside, wider, wider * (1 - keep), low * (1 - smooth(.14, .5, t)), low * smooth(.2, .66, t)], 7 * n);
    // The heel stays with its bones.
    if (t <= .25) { folds[4 * n] = bone[3 * n + 2]; continue; }
    const slant = ASLANT * (m - .3), from = z - foot.ball[2], behind = WEDGE[0] + slant + TALLER[0] * clamp(y - foot.ball[1], 0, TALLER[1]), before = WEDGE[1] - slant;
    // The shin stays where it is.
    folds.set([smooth(...FOLD, from + slant), behind, before, from > -behind && from < before ? smooth(...BACK, high[n]) * (1 - smooth(0, .3, bone[3 * n])) : 0], 4 * n);
  }
}

/** Lay the points of a table as bones and toes carry them, before the floor presses. `bent` is how far the joint of the toes is bent back. */
export function bendFoot(foot, table, by, turns, bent) {
  const { rest, moved, toe, along, bone, count, ease, folds, curls } = table, p = [0, 0, 0], arch = by.weight + by.wind, breadth = by.splay < 0 ? 4 : 3;
  const angle = bent * RAD, c = cos(angle), s = sin(angle), half = Math.tan(angle / 2), bends = abs(bent) > 1e-3;
  for (let n = 0; n < count; n++) {
    const o = 3 * n, e = 7 * n, x = rest[o], y = rest[o + 1], z = rest[o + 2];
    if (curls[n]) {
      p[0] = p[1] = p[2] = 0;
      for (let k = 0; k < 5; k++) {
        const w = toe[5 * n + k];
        if (w < 1e-4) continue;
        q[0] = x; q[1] = y; q[2] = z;
        if (along[5 * n + k] > -REACH[1] - 5) curl(q, foot.toes[k], along[5 * n + k], k, turns[k]);
        p[0] += w * q[0]; p[1] += w * q[1]; p[2] += w * q[2];
      }
    } else { p[0] = x; p[1] = y; p[2] = z; }
    p[0] += by.splay * ease[e + breadth] + arch * ease[e + 2];
    p[1] += by.weight * ease[e] + by.wind * ease[e + 1];
    p[2] += by.shorter.wind * ease[e + 5] - by.shorter.weight * ease[e + 6];
    if (bends) {
      const f = 4 * n, w = bone[o + 2], over = folds[f + 3];
      if (over || folds[f] !== w) fold(p, foot.ball, folds[f], folds[f + 1], folds[f + 2], over, w, angle, c, s, half);
    }
    moved[o] = p[0]; moved[o + 1] = p[1]; moved[o + 2] = p[2];
  }
}

// Which pad each point belongs to, and the way out from its middle, as long as the share
// of the way to the rim. Toes lie side by side, so their pads give way to the front.
export function findPads(foot, table) {
  const { rest, t: at, across, front, toe, count } = table, whose = table.whose = new Float64Array(4 * count), out = table.out = new Float64Array(3 * count);
  table.swell = new Float64Array(3 * count);
  // How far its skin hangs down and goes out to the side for each millimetre, free of weight and under it.
  const hangs = table.hangs = new Float64Array(3 * count);
  for (let n = 0; n < count; n++) {
    const t = at[n], heel = (1 - smooth(.2, .34, t)) * (1 - front[n]), ball = smooth(.47, .6, t) * (1 - front[n]), x = rest[3 * n], z = rest[3 * n + 2];
    whose.set([heel, ball, front[n], max(0, 1 - heel - ball - front[n]) * smooth(.35, .75, across[n])], 4 * n);
    const add = (w, [cx, , cz], wide, long, sides) => {
      if (w < 1e-4) return;
      const a = (x - cx) / wide, b = (z - cz) / long, far = a * a + b * b, size = Math.sqrt(far) || 1;
      out[3 * n] += w * far;
      out[3 * n + 1] += w * sides * a / size;
      out[3 * n + 2] += w * b / size;
    };
    add(heel, foot.pads.heel, foot.wide[0], .155 * foot.length, 1);
    add(ball, foot.pads.ball, foot.wide[1], .12 * foot.length, 1);
    if (front[n]) for (let k = 0; k < 5; k++) add(front[n] * toe[5 * n + k], foot.toes[k].pad, k ? 7.5 : 11.5, k ? 9 : 14, .15);
    if (table.nails) continue;
    const y = rest[3 * n + 1], ends = whose[4 * n + 2], far = out[3 * n], over = max(0, y) / HIGHEST;
    hangs.set([(1 - whose[4 * n + 3]) * max(-.7, 1 - far) * low(y, ends), min(1, far) * lerp(1 - smooth(6, 36, y), low(y, 1), ends), min(1, far) * lerp(over * exp(1 - over), low(y, 1), ends)], 3 * n);
  }
}

/** Mix the maps of the bones in the frame of a table for each of its points. Whatever asks where a point is over the floor needs that first. */
export function carry(table) {
  const { bone, count, frame } = table, maps = table.maps ??= new Float64Array(12 * count);
  for (let n = 0; n < count; n++) {
    const a = bone[3 * n], b = bone[3 * n + 1], c = bone[3 * n + 2];
    for (let i = 0; i < 12; i++) maps[12 * n + i] = a * frame[i] + b * frame[12 + i] + c * frame[24 + i];
  }
}
// The affine map of one point, and where it takes a way and a place.
let maps, map = 0;
const placed = (table, n) => { maps = table.maps; map = 12 * n; };
const onto = (i, x, y, z) => maps[map + i] * x + maps[map + 3 + i] * y + maps[map + 6 + i] * z;
const spot = (i, x, y, z) => onto(i, x, y, z) + maps[map + 9 + i];
// The way in the bind pose that a way over the floor comes from.
const back = [0, 0, 0];
function undo(x, y, z) {
  const a = maps[map], b = maps[map + 1], c = maps[map + 2], d = maps[map + 3], e = maps[map + 4], f = maps[map + 5], g = maps[map + 6], h = maps[map + 7], i = maps[map + 8], A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, size = a * A + b * B + c * C;
  back[0] = (A * x + B * y + C * z) / size;
  back[1] = ((c * h - b * i) * x + (a * i - c * g) * y + (b * g - a * h) * z) / size;
  back[2] = ((b * f - c * e) * x + (c * d - a * f) * y + (a * e - b * d) * z) / size;
}

/** Where the bones carry the points of a table. */
export function posedAs(table) {
  const { moved, count } = table, out = table.posed ??= new Float64Array(3 * count);
  for (let n = 0; n < count; n++) {
    placed(table, n);
    const o = 3 * n, x = moved[o], y = moved[o + 1], z = moved[o + 2];
    for (let k = 0; k < 3; k++) out[o + k] = spot(k, x, y, z);
  }
  return out;
}

// Heel and ball that nothing presses are round. How far each point goes for that is found once:
// some of the way to the middle of its neighbours and three quarters of that back out, again and again,
// more often where points lie closer, so that every level gets as round.
const EVEN = [.6, -.45], OFTEN = 9, APART_BY = 15;
export function hangRound(table) {
  const { rest, whose, near, from, count } = table, share = new Float64Array(count);
  let long = 0, all = 0;
  for (let n = 0; n < count; n++) if (from[n + 1] > from[n]) {
    share[n] = min(1, whose[4 * n] + whose[4 * n + 1]) * (1 - smooth(18, 60, rest[3 * n + 1]));
    if (share[n] > .5) for (let i = from[n]; i < from[n + 1]; i++) {
      const o = 3 * near[i];
      long += Math.hypot(rest[o] - rest[3 * n], rest[o + 1] - rest[3 * n + 1], rest[o + 2] - rest[3 * n + 2]);
      all++;
    }
  }
  const now = Float64Array.from(rest), next = Float64Array.from(rest), passes = 2 * Math.round(OFTEN * min(20, (APART_BY * all / long) ** 2));
  for (let pass = 0; pass < passes; pass++) {
    for (let n = 0; n < count; n++) if (share[n]) for (let k = 0; k < 3; k++) {
      let sum = 0;
      for (let i = from[n]; i < from[n + 1]; i++) sum += now[3 * near[i] + k];
      next[3 * n + k] = lerp(now[3 * n + k], sum / (from[n + 1] - from[n]), EVEN[pass % 2] * share[n]);
    }
    now.set(next);
  }
  table.round = now.map((v, o) => v - rest[o]);
  // Where the back of a raised heel and the joint of bent toes get round, and by how much.
  const { t } = table, turns = table.turns = new Float64Array(2 * count);
  for (let n = 0; n < count; n++) if (from[n + 1] > from[n]) {
    const y = rest[3 * n + 1], sole = 1 - smooth(10, 20, y);
    turns[2 * n] = (1 - smooth(.06, .16, t[n])) * smooth(25, 50, y) * (1 - smooth(95, 125, y));
    turns[2 * n + 1] = smooth(.48, .56, t[n]) * (1 - smooth(lerp(.78, .62, sole), lerp(.86, .68, sole), t[n]));
  }
  table.turning = Uint32Array.from({ length: count }, (_, n) => n).filter(n => turns[2 * n] || turns[2 * n + 1]);
  // How much of the flat faces between the points of the base is gone by then.
  table.smoothed = share.map(by => 1 - (1 - .3 * by) ** passes);
}

// So is skin over the joint of the toes when they bend back: it goes some of the way to the
// middle of its neighbours, and a little further out again so that the foot stays as big as it is.
const ROUNDS = [.6, -.55, .6, -.55, .6, -.5];
// The back of the heel shortens as the ankle points. Spread that loss
// over the tendon instead of concentrating it in one row of skin weights.
function easeHeel(table, frame, n, bend) {
  const { moved, rest, t, bone } = table, o = 3 * n, h = rest[o + 1];
  const share = bend * (1 - smooth(.06, .16, t[n])) * smooth(25, 50, h) * (1 - smooth(95, 125, h));
  if (!share) return;
  const change = share * (smooth(20, 145, h) - bone[o]);
  const delta = k => (frame[k] - frame[k + 12]) * moved[o] + (frame[k + 3] - frame[k + 15]) * moved[o + 1]
    + (frame[k + 6] - frame[k + 18]) * moved[o + 2] + frame[k + 9] - frame[k + 21];
  placed(table, n);
  undo(delta(0), delta(1), delta(2));
  for (let k = 0; k < 3; k++) moved[o + k] += change * back[k];
  // The tendon still spans the inside of the bend. Fill the hollow
  // above the calcaneus, fading across the two sides of the ankle.
  moved[o + 2] -= share * 6 * bell((h - 81) / 18) * (1 - smooth(.025, .115, t[n]));
}

// How far the foot points down from its shin, in degrees past the few of somebody who stands.
function pointing(frame) {
  const dot = c => frame[18] * frame[c] + frame[19] * frame[c + 1] + frame[20] * frame[c + 2];
  return max(0, atan2(-dot(3), dot(6)) / RAD - 5);
}

export function roundOff(table, give, bent) {
  const { frame, moved, whose, near, from, round, t: at, count, turns, turning } = table, pointed = pointing(frame), [folded, eased] = [bent, pointed].map(angle => sin(clamp(angle, 0, 60) * RAD));
  if (!near) return;
  const free = [0, 1].map(k => clamp(-give[k] / (THICK[PADS[k]] * PRESSED))), share = table.share ??= new Float64Array(count), even = table.even ??= new Float64Array(count);
  even.fill(0);
  if (free[0] || free[1]) for (let n = 0; n < count; n++) {
    const by = (whose[4 * n] * free[0] + whose[4 * n + 1] * free[1]) / (whose[4 * n] + whose[4 * n + 1] || 1);
    if (!by) continue;
    even[n] = by * table.smoothed[n];
    for (let k = 3 * n; k < 3 * n + 3; k++) moved[k] += by * round[k];
  }
  if (folded < 1e-3 && eased < 1e-3) { share.fill(0); return; }
  for (let n = 0; n < count; n++) if (at[n] < .16) easeHeel(table, frame, n, smooth(0, 35, pointed));
  const was = posedAs(table);
  let [now, next] = table.rounds ??= [new Float64Array(3 * count), new Float64Array(3 * count)];
  now.set(was);
  next.set(was);
  for (const n of turning) share[n] = eased * turns[2 * n] + folded * turns[2 * n + 1];
  for (const by of ROUNDS) {
    for (const n of turning) {
      const start = from[n], end = from[n + 1], o = 3 * n, part = by * share[n];
      let x = 0, y = 0, z = 0;
      for (let i = start; i < end; i++) { const o = 3 * near[i]; x += now[o]; y += now[o + 1]; z += now[o + 2]; }
      next[o] = lerp(now[o], x / (end - start), part);
      next[o + 1] = lerp(now[o + 1], y / (end - start), part);
      next[o + 2] = lerp(now[o + 2], z / (end - start), part);
    }
    [now, next] = [next, now];
  }
  for (const n of turning) if (share[n]) {
    placed(table, n);
    const o = 3 * n;
    undo(now[o] - was[o], now[o + 1] - was[o + 1], now[o + 2] - was[o + 2]);
    for (let k = 0; k < 3; k++) moved[o + k] += back[k];
  }
}

/** The way in the bind pose that the way x, y, z over the floor comes from at point `n`. */
export function wayBack(table, n, x, y, z) {
  placed(table, n);
  undo(x, y, z);
  return back;
}

/** How far each pad of the finest table stands over the floor. `points` are those of the table that count. */
export function restingOn(table, points, ground) {
  const low = [Infinity, Infinity, Infinity, Infinity], { rest, whose, count } = table;
  for (let n = 0; n < count; n++) {
    const o = 3 * n, w = 4 * n;
    if (rest[o + 1] > 26) continue;
    placed(table, n);
    const x = points[o], y = points[o + 1], z = points[o + 2], h = spot(1, x, y, z) - ground(spot(0, x, y, z), spot(2, x, y, z));
    for (let k = 0; k < 4; k++) if (whose[w + k] > .5 && h < low[k]) low[k] = h;
  }
  return Object.fromEntries(PADS.map((pad, k) => [pad, low[k]]));
}

/** Which pads touch, from 0 to 1. */
export const touching = low => Object.fromEntries(PADS.map(pad => [pad, 1 - smooth(...NEAR, low[pad])]));

/** Millimetres by which each pad is pressed, negative for one that is freer than in stance. */
export function pressedBy(load, touch) {
  const held = PADS.reduce((sum, pad) => sum + SHARE[pad] * touch[pad], 0);
  // What one pad does not carry goes to the others.
  return PADS.map(pad => THICK[pad] * (press(load * touch[pad] / (held + .05 * (1 - held))) - PRESSED));
}

// The underside of a pad. A toe has little of it below its nail.
const low = (y, toe) => 1 - smooth(lerp(3, 2, toe), lerp(22, 9, toe), y);

/**
 * Press the pads of all `tables` of a foot on the floor. What a pad loses in height it
 * gains in breadth, as much as keeps its volume. Returns millimetres of that for each pad.
 */
export function pressFoot(tables, give, ground, depth) {
  // A foot far below the ground doesn't stand on it.
  const stands = 1 - smooth(14, 30, depth), lost = [0, 0, 0, 0], room = [0, 0, 0, 0];
  tables.forEach((table, first) => {
    const { moved, count, area, whose, swell, out: ways, hangs } = table;
    for (let n = 0; n < count; n++) {
      const o = 3 * n, w = 4 * n, by = whose[w] * give[0] + whose[w + 1] * give[1] + whose[w + 2] * give[2] + whose[w + 3] * give[3];
      // A pad without weight hangs down round. `deeper` is how far its skin goes away from the bone.
      let deeper = by < 0 ? -by * hangs[o] : 0;
      moved[o + 1] -= deeper;
      placed(table, n);
      const x = moved[o], y = moved[o + 1], z = moved[o + 2], h = spot(1, x, y, z) - ground(spot(0, x, y, z), spot(2, x, y, z));
      let to = h;
      if (h < 60) {
        const fade = 1 - smooth(12, 52, h);
        if (by > 0) {
          const q = h - by * fade, e = .7 * by * fade;
          to = q >= e ? q : q <= -e ? 0 : (q + e) ** 2 / (4 * e);
        } else to = h - by * fade * smooth(0, 9, h);
        to = max(0, to);
        to = lerp(h, to, stands);
        if (by > 0) deeper = h - to - by * fade;
        if (to !== h) {
          undo(0, to - h, 0);
          for (let k = 0; k < 3; k++) moved[o + k] += back[k];
        }
      }
      // The sides of a pad go out, most a little over the floor.
      const out = hangs[o + (by < 0 ? 1 : 2)], wx = ways[o + 1], wz = ways[o + 2];
      if (out) undo(out * onto(0, wx, 0, wz), 0, out * onto(2, wx, 0, wz));
      else back[0] = back[1] = back[2] = 0;
      swell[o] = back[0]; swell[o + 1] = back[1]; swell[o + 2] = back[2];
      if (!first) for (let k = 0; k < 4; k++) if (whose[w + k]) {
        // Only the underside changes how much there is between bone and floor.
        lost[k] -= whose[w + k] * min(0, area[o + 1]) * deeper;
        room[k] += whose[w + k] * (area[o] * back[0] + area[o + 1] * back[1] + area[o + 2] * back[2]);
      }
    }
  });
  const wider = lost.map((v, k) => abs(room[k]) < 1 ? 0 : clamp(-v / room[k], -MOST[k], MOST[k]));
  for (const table of tables) if (!table.nails) for (let n = 0; n < table.count; n++) {
    const { moved, swell, whose } = table, o = 3 * n, w = 4 * n, much = whose[w] * wider[0] + whose[w + 1] * wider[1] + whose[w + 2] * wider[2] + whose[w + 3] * wider[3];
    if (much) for (let k = 0; k < 3; k++) moved[o + k] += much * swell[o + k];
    if (ground.level !== undefined || !stands) continue;
    placed(table, n);
    const x = moved[o], y = moved[o + 1], z = moved[o + 2], h = spot(1, x, y, z) - ground(spot(0, x, y, z), spot(2, x, y, z));
    if (h >= 0) continue;
    undo(0, -h * stands, 0);
    for (let k = 0; k < 3; k++) moved[o + k] += back[k];
  }
  return Object.fromEntries(PADS.map((pad, k) => [pad, wider[k]]));
}
