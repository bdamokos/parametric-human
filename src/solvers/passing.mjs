// People who meet in a corridor or a doorway. Everybody keeps to a side, gives
// way where it is wide, turns the shoulders where it is narrow, and slows down
// or lets the others through first where nothing else helps.
import { buildPlan } from './footstep-plan.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { canTurn, depth, farthest, halfWidth, outlineGap, placeBars } from './outline.mjs';
import { polyline } from './queue.mjs';
import { planRide } from './seated-route.mjs';
import { burden, closest, legsOf, mayMeet, outlineAt, sampleAt, TICK, trackAt } from './track.mjs';
import { clamp, known, smoothstep as smooth } from './vectors.mjs';

const { PI, cos, sin, hypot, sqrt, abs } = Math;

// The room people keep round themselves in passing: 2.5 cm beside the
// shoulders and 5.5 cm before the chest, as measured in a narrow corridor
// (docs/meeting.md).
const COMFORT = { side: .025, front: .055 };
// Wheels can't turn away, and a bag makes the chest deeper.
function roomOf(outline) {
  const { trunk, arm, things } = outline;
  if (!canTurn(outline)) return { a: halfWidth(outline) + COMFORT.side, b: halfWidth(outline) + COMFORT.side };
  const { front, behind } = depth({ ...outline, foot: { toe: 0 }, things: things?.filter(({ trail }) => !trail) });
  return { a: arm.x + arm.out + Math.min(arm.r, .07) + COMFORT.side, b: (things?.length ? Math.max(trunk.r, (front + behind) / 2) : trunk.r) + COMFORT.front };
}
// Width of a body seen as an ellipse, turned by `angle`.
const widthAt = ({ a, b }, angle) => 2 * hypot(a * cos(angle), b * sin(angle));

// How far apart two people must walk for their outlines to clear each other
// at any point of the step, with their shoulders turned by `angle`.
const kept = new WeakMap();
function beside(own, other, angle) {
  const degrees = Math.round(angle * 180 / PI), key = own.rides && other.rides ? 0 : degrees;
  if (!kept.has(own)) kept.set(own, new WeakMap());
  const known = kept.get(own).get(other) ?? kept.get(own).set(other, new Map()).get(other);
  if (!known.has(key)) {
    const a = envelope(own, 0), b = envelope(other, 0), at = canTurn(own) ? angle : 0, bt = canTurn(other) ? angle : 0;
    const clear = apart => Math.min(...[at, -at].map(turn => outlineGap(a(0, 0, 0, turn), b(apart, 0, PI, bt))));
    let lo = .2, hi = 1.2;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      if (clear(mid) < 0) lo = mid; else hi = mid;
    }
    known.set(key, hi);
  }
  return known.get(key);
}

/**
 * How two people share `width` metres as they pass: how far each turns the
 * shoulders, in radians, and how far each walks from the middle.
 */
export function sharePassage(own, other, width) {
  const a = roomOf(own), b = roomOf(other), sum = angle => widthAt(a, angle) + widthAt(b, angle);
  let lo = 0, hi = PI / 2;
  if (sum(0) <= width) hi = 0;
  else if (sum(PI / 2) >= width) lo = PI / 2;
  else for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (sum(mid) > width) lo = mid; else hi = mid;
  }
  let angle = (lo + hi) / 2, wa, wb, tight, apart, need;
  // Bodies aren't quite ellipses: elbows and hands may ask for more.
  for (const most = canTurn(own) || canTurn(other) ? PI / 2 : angle; ; angle = Math.min(most, angle + PI / 36)) {
    wa = widthAt(a, angle);
    wb = widthAt(b, angle);
    tight = Math.min(1, width / (wa + wb));
    // Where there is room they leave a little air, up to a forearm's length.
    const free = Math.max(0, width - wa - wb);
    need = beside(own, other, angle);
    apart = Math.max((wa + wb) / 2 * tight + Math.min(.3, free * .4), Math.min((wa + wb) / 2 * tight + free, need));
    if (apart >= need || angle >= most) break;
  }
  // Wheels keep close to the wall for someone who has to turn.
  const most = Math.max(0, width / 2 - wa / 2 * tight), aside = !canTurn(own) && canTurn(other) && angle > .35 ? most + COMFORT.side : Math.min(most, apart / 2);
  return { angle: canTurn(own) ? angle : 0, aside: Math.max(aside, apart - Math.max(0, width / 2 - wb / 2 * tight)), apart, least: (wa + wb) / 2 * tight, fits: width - (wa + wb) / 2 * tight >= need - .01 };
}

// Arms swing less beside a neighbour, and hang still while squeezing by.
const tuck = angle => 1 - .95 * Math.min(1, abs(angle) / (PI / 3));
// The hips take a third of the turn, and more once the spine is at its end.
const hipsAt = angle => Math.sign(angle) * Math.max(.3 * abs(angle), abs(angle) - .8);
// Turning the shoulders costs time: two thirds of a second at a right angle.
const paceAt = angle => 1 - .34 * (abs(angle) / (PI / 2)) ** 1.5;

// Outlines are a little wider than people: so far they may reach into a wall,
// the body and the hands.
const SCRAPE = .03, BRUSH = .06;
// Parts of an outline that belong to the body. Things follow.
const BODY = 13;
const PACING = .12, COLUMN = .4, LEAD = 1.6, BEYOND = 1.4, RUN = 1.3, PACES = [1, .85, .65, .4];
// A step from the heel behind to the toes ahead.
const STRIDE = { half: .38, ahead: .045 };
// What a found way may cost more than the best one, a column: it keeps the search
// from trying every variant of an easy stretch.
const EAGER = .2, BEAM = 20, LATER = 12;
// People keep so far behind somebody who walks slower: metres from middle to
// middle at a stand on foot, more with a pram or behind a case, and seconds of
// their pace on top.
const BEHIND = [.5, .85];
// Nobody overtakes for less than that, in metres per second.
const SOONER = .25;
// Two who belong together come in so soon after each other, in seconds.
const TOGETHER = 1.5;
// People make room for others who pass closer than this, sleeve to sleeve.
const NEAR = .45;
const SWIVEL = .7, CLOSE = .01, TRIES = [[.03], [.015], [.015, false, true], [.015, true], [0], [0, true], [-.015], [-.015, true], [0, false, true], [.015]];

// The middle of a corridor with its corners rounded off, as people walk them:
// at every place the mean of the line up to `half` metres to either side. A
// place beside a sharp corner would lie on both arms of it at once.
function rounded(path, half) {
  const line = polyline(path), { at, length, point } = line, bent = at.slice(1, -1), sharp = s => bent.some(a => abs(a - s) < half);
  return { ...line,
    point(s) {
      if (!sharp(s)) return point(s);
      const ends = [s - half, ...bent.filter(a => abs(a - s) < half), s + half], mean = { x: 0, z: 0 };
      for (let i = 1; i < ends.length; i++) {
        const p = point(ends[i - 1]), q = point(ends[i]), share = (ends[i] - ends[i - 1]) / (4 * half);
        mean.x += (p.x + q.x) * share;
        mean.z += (p.z + q.z) * share;
      }
      return mean;
    },
    back(s) {
      if (!sharp(s)) return line.back(s);
      const p = point(s - half), q = point(s + half);
      return Math.atan2(q.x - p.x, p.z - q.z);
    },
    length };
}
// How far to either side a corner is rounded, as a share of the width: as much
// as leaves half the width between the middle and the inner corner.
const ROUND = .58;

// A walking body at any phase of its step, for the search: across, along at
// the height of the hands and along at the feet.
function envelope(o, extra) {
  const things = (x, z, yaw, angle) => (o.things ?? []).flatMap(({ bars, on, trail, hitch }) => trail
    ? placeBars(bars, x + hitch[0] * cos(yaw + angle) - hitch[1] * sin(yaw + angle) + trail * sin(yaw), z + hitch[0] * sin(yaw + angle) + hitch[1] * cos(yaw + angle) - trail * cos(yaw), yaw, extra + .02)
    : placeBars(bars, x, z, on === 'chest' ? yaw + angle : yaw, extra + .015));
  if (o.rides) return things;
  const { trunk, hips, arm, forearm, leg, head } = o, r = trunk.r + .01 + extra, wide = o.grips ? halfWidth(o) - arm.r : arm.x + arm.out;
  return (x, z, yaw, angle) => {
    const way = yaw + PI / 2, chest = yaw + angle, c = cos(chest), s = sin(chest);
    const bar = (ox, oz, turn, half, radius, low, high) => {
      const u = cos(turn) * half, v = sin(turn) * half;
      return [ox - u, oz - v, ox + u, oz + v, radius, low, high];
    };
    const swing = .02 + .22 * tuck(angle), parts = [bar(x - trunk.z * s, z + trunk.z * c, chest, trunk.half, r, trunk.low, head.high), bar(x, z, yaw + hipsAt(angle) + .3 * (angle - hipsAt(angle)), hips.half, hips.r + .01 + extra, hips.low, hips.high), bar(x, z, chest, wide, arm.r + extra, arm.low, arm.high),
      bar(x + STRIDE.ahead * cos(way), z + STRIDE.ahead * sin(way), way, STRIDE.half, leg.x + .05 + extra, 0, leg.high),
      bar(x, z, yaw + hipsAt(angle), leg.x, leg.r + extra, leg.knee, leg.high)];
    for (const side of [-1, 1]) parts.push(bar(x + side * wide * c - .06 * s, z + side * wide * s + .06 * c, chest + PI / 2, swing, forearm.r + extra, forearm.low, arm.low + .1));
    return o.things ? [...parts, ...things(x, z, yaw, angle)] : parts;
  };
}

// How far such a body reaches from its middle, whichever way it is turned, and
// from how far a gap to somebody else counts.
const widest = body => Math.max(...Array.from({ length: 13 }, (_, i) => farthest(body(0, 0, 0, (i - 6) * PI / 12), 0, 0))) + .02, MINDS = .4;

/**
 * The same rule for a walker who is steered live. `self` and each neighbour
 * are { outline, x, z, yaw, speed }, yaw in radians to the right from +Z.
 * `corridor` holds the free floor from the walker's middle to the wall on the
 * own `left` and `right`, in metres. Comes back with how far to move over to
 * the own left, how far to turn the shoulders to the right in radians, the
 * share of the arm swing and of the speed to keep, and whom to look at.
 */
export function yieldTo({ self, neighbours = [], corridor: { left = Infinity, right = Infinity } = {}, side = 'right', open = false }) {
  const hand = side === 'right' ? -1 : 1, way = open ? hand : -hand, out = { aside: 0, turn: 0, swing: 1, pace: 1, gaze: null, wait: false };
  const c = cos(self.yaw), s = sin(self.yaw), speed = Math.max(self.speed ?? 1.3, .1), width = left + right, middle = (left - right) / 2, half = roomOf(self.outline).a;
  let nearest = Infinity;
  for (const other of neighbours) {
    const dx = other.x - self.x, dz = other.z - self.z, ahead = dz * c - dx * s, beside = dx * c + dz * s, facing = cos(other.yaw - self.yaw), closing = speed - (other.speed ?? 0) * facing;
    // Every answer fades in and out, so that nobody is ever dropped: with how
    // far the other one comes towards them or stands, and how soon they meet.
    const reach = half + roomOf(other.outline).a + .15, matters = Math.max(smooth((.5 - facing) / .4), 1 - smooth(((other.speed ?? 0) - .1) / .3)) * smooth(closing / .3) * (width === Infinity ? smooth((1.6 * reach - abs(beside)) / (.8 * reach)) : 1);
    if (!matters) continue;
    const { angle, aside, apart, fits } = sharePassage(self.outline, other.outline, Math.min(width, 3)), place = width === Infinity ? beside + hand * apart : middle + hand * aside;
    const near = (flat, fade) => matters * smooth((flat + fade - abs(ahead)) / fade), time = ahead / closing;
    const over = near(1, (ahead > 0 ? 1.6 : 1) * closing) * (hand > 0 ? Math.max(0, place) : Math.min(0, place)), turned = near(.4, .9 * Math.max(1, closing / 2)) * angle;
    // Whoever asks for more decides.
    if (abs(over) > abs(out.aside)) out.aside = over;
    if (turned > abs(out.turn)) Object.assign(out, { turn: way * turned, swing: tuck(turned), pace: paceAt(turned) });
    if (matters < .5) continue;
    if (!fits && ahead > 0 && time < 1.5) out.wait = true;
    if (time > .8 && time < 1.9 && time < nearest) [nearest, out.gaze] = [time, { x: other.x, z: other.z }];
  }
  return out;
}

export function planPassing(plan) {
  known(plan, ['people', 'path', 'width', 'duration', 'side', 'rounds'], 'planPassing');
  const { people, path, width = 2, duration = 60, side = 'right', rounds = 3 } = plan;
  if (side !== 'left' && side !== 'right') throw RangeError('People keep to the "left" or the "right"');
  const room = typeof width === 'function' ? width : () => width, { length } = polyline(path), narrow = Math.min(...Array.from({ length: Math.ceil(length / .1) + 1 }, (_, i) => room(Math.min(length, .1 * i)))), line = rounded(path, clamp(ROUND * narrow, .3, 1)), hand = side === 'right' ? -1 : 1;
  const walkers = people.map((person, i) => {
    const draw = channel => clamp(sampleMotorNoise(0, { seed: person.seed ?? 0, channel }).value, -2, 2);
    const way = person.from === 'end' ? -1 : 1, speed = person.speed ?? person.walker?.speed ?? 1.3 + .12 * draw(210);
    // Own distance walked, u, to the place on the floor. Aside is to the own left.
    const place = (u, aside) => {
      const s = way > 0 ? u : length - u, { x, z } = line.point(s), yaw = line.back(s) + (way > 0 ? PI : 0);
      return { x: x + aside * cos(yaw), z: z + aside * sin(yaw), yaw };
    };
    const free = u => Math.max(.02, room(clamp(way > 0 ? u : length - u, 0, length)) / 2);
    const half = roomOf(person.outline).a;
    // Alone, people walk a little to their side of the middle.
    const base = u => hand * clamp((.15 + .13 * draw(211)) * (free(u) - half), -.5, .5);
    // Most men turn towards the other, most women away.
    const open = person.open ?? draw(212) < (person.sex === 'female' ? -.25 : .5);
    // Places to walk are tried every five centimetres, or more often where it is
    // narrow, and one of them is as close to the wall as shoulders allow.
    let tight = Infinity;
    for (let u = 0; u <= length; u += .1) tight = Math.min(tight, free(u));
    const most = tight - .01 - half + COMFORT.side, grid = most > .15 ? most / Math.ceil(most / .05) : .025;
    // What they pull follows the hand like a trailer.
    const thing = person.outline.things?.find(({ trail }) => trail), tow = thing && { hitch: thing.hitch, behind: thing.trail - thing.hitch[1], share: 1 - Math.exp(-COLUMN / thing.trail), half: Math.max(...thing.bars.map(([x0, , x1, , r]) => Math.max(abs(x0), abs(x1)) + r)) - SCRAPE + .01 };
    return { person, i, soon: 1.75 + .3 * draw(213), tow, grid, way, speed, place, free, base, open, enter: person.enter ?? 0, due: person.enter ?? 0, later: 0, seed: person.seed ?? i, pad: 0, meets: [], press: new Map(), track: null };
  });

  // Who walks beside whom: the first of them on the outside, by the wall.
  const links = [];
  people.forEach(({ beside }, i) => {
    if (beside === undefined) return;
    const w = walkers[i], mate = walkers[beside];
    if (!mate || beside >= i) throw RangeError('`beside` is the index of someone earlier in the list');
    const apart = halfWidth(w.person.outline) + halfWidth(mate.person.outline) + .08;
    Object.assign(w, { mate, apart, way: mate.way, enter: mate.enter, due: mate.due });
    mate.inner = w;
    const pace = Math.min(w.speed, mate.speed);
    for (let v = w; v; v = v.mate) v.speed = pace;
    let gap;
    links.push({ ends: [mate, w], between() {
      if (gap?.link[0] !== mate.track || gap.link[1] !== w.track) gap = { person: mate.person, link: [mate.track, w.track], placed: new Map() };
      return gap;
    } });
  });
  for (const w of walkers) {
    let outer = 0;
    for (let v = w; v.inner; v = v.inner) outer += v.inner.apart;
    let all = outer;
    for (let v = w; v.mate; v = v.mate) all += v.apart;
    // Together they are as far from the middle as one alone would be.
    const { base } = w;
    if (all) w.base = u => clamp(base(u) + hand * (outer - all / 2), -Math.max(0, w.free(u) - roomOf(w.person.outline).a), Math.max(0, w.free(u) - roomOf(w.person.outline).a));
  }
  const company = w => [w.mate, w.inner].filter(Boolean);
  // Everybody else, and the places between two who belong together.
  const othersOf = (w, ...without) => [...walkers.filter(v => v !== w && v.track && !without.includes(v)).map(v => v.track),
    ...links.filter(({ ends }) => !ends.includes(w) && ends.every(v => v.track && !without.includes(v))).map(({ between }) => between())];

  const order = [...walkers].sort((a, b) => a.enter - b.enter || a.i - b.i);
  // Settled tracks keep their geometry until the final shoulder responses.
  // Reuse a pair's clearance across rounds while both courses are unchanged.
  const clearances = new WeakMap();
  function needsRoom(track, others) {
    if (!track || track.from === Infinity) return true;
    const [a, b] = span(track), pairs = clearances.get(track) ?? new WeakMap();
    clearances.set(track, pairs);
    return others.some(other => {
      if (!pairs.has(other)) {
        const clear = closest(track, [other], a, b, CLOSE).gap >= CLOSE;
        pairs.set(other, clear);
        const reverse = clearances.get(other) ?? new WeakMap();
        clearances.set(other, reverse);
        reverse.set(track, clear);
      }
      return !pairs.get(other);
    });
  }
  for (const w of walkers) {
    // What an undisturbed walk needs to each column.
    const count = Math.ceil((length + LEAD + BEYOND) / COLUMN), plan = walk(w, u => w.base(u), () => 0, () => 1), track = trackOf(w, plan, 0);
    w.clock = track.times;
    w.count = count;
  }
  for (let round = 0; round < rounds; round++) {
    meetings(walkers, room, length, hand);
    for (const w of order) {
      const others = othersOf(w);
      // Where it is wide, a walk that stays clear is good as it is, unless it
      // turns for somebody who has moved over by now.
      if (!round || narrow > 1.5 && w.turned > .2 + Math.max(0, ...w.meets.map(({ share }) => share)) || w.beside !== w.mate?.track || w.meets.some(m => m.changed) || needsRoom(w.track, others)) settle(w, others);
    }
    // People who belong together don't leave anyone behind: they all come later.
    for (const w of order) if (w.inner && !w.mate) {
      const row = [w];
      while (row.at(-1).inner) row.push(Object.assign(row.at(-1).inner, { outer: w }));
      const all = () => row.every(v => v.gap >= 0 && v.track.from - w.track.from < TOGETHER);
      for (let late = 1; !all() && late < 15; late *= 1.4) {
        w.later = late;
        row.forEach((v, i) => settle(v, othersOf(v, ...row.slice(i + 1)), true));
      }
    }
    // Whoever still can't get through asks those who come along to make more
    // room, and does the same. At last one of them turns the other way round,
    // or both do.
    for (let ask = 0; ask < 13; ask++) for (const w of order) {
      if (w.gap >= 0 && w.track.from - w.enter - w.later < (ask < 4 ? .1 : 1)) continue;
      const partners = w.meets.map(m => walkers[m.with]).filter(v => v.track === w.block || v.person === w.block?.person), all = [...partners, ...partners.flatMap(company), w, ...company(w)].filter((v, i, list) => list.indexOf(v) === i);
      if (!partners.length || ask > 3 && ![w, ...partners].every(v => canTurn(v.person.outline))) continue;
      const before = all.map(v => [v, { track: v.track, times: v.times, gap: v.gap, course: v.course, beside: v.beside, enter: v.enter, open: v.open }]), score = () => all.reduce((sum, v) => sum + v.track.from - v.enter + (v.gap < 0 ? 100 : 0), 0), was = score();
      if (ask > 3) for (const v of [[w, ...partners], [w], partners][ask % 3]) v.open = !v.open;
      const more = ask > 3 && Math.floor((ask - 4) / 3) * PI / 12;
      for (const v of partners) for (const [a, b] of [[v, w], [w, v]]) a.press.set(b.i, ask > 3 ? more : Math.min(PI / 2, (a.press.get(b.i) ?? 0) + PI / 12));
      for (const v of all) lean(v);
      all.forEach((v, i) => settle(v, othersOf(v, ...all.slice(i + 1)), true));
      if (score() >= was) for (const [v, old] of before) Object.assign(v, old);
    }
  }
  // A busy entrance can stay blocked longer than the ordinary search window.
  // Once traffic clears, try the unobstructed route before dropping anyone.
  const missing = order.filter(w => w.track.from === Infinity || w.gap < 0
    && (closest(w.track, othersOf(w), ...span(w.track)).gap < 0 || !insideWalls(w, w.track)));
  if (missing.length) {
    for (const w of missing) w.track = { ...w.track, from: Infinity, placed: new Map() };
    for (const w of missing) enterLater(w);
    meetings(walkers, room, length, hand);
  }
  makeRoom(walkers);
  return { kind: 'passing', people: walkers.map(w => Object.assign(w.track, w.mate && { beside: w.mate.i }, { person: w.person, meets: w.meets, delay: w.track.from - w.due })), duration, line, width: room };

  // From a side offset and a turn along the way to footsteps: one walk, or
  // several with a stand in between, at the distances `stops`.
  function walk(w, aside, turn, pace, stops = []) {
    // Turned hips carry the body over to where they face.
    const over = u => aside(u) + (w.person.outline.rides ? 0 : .05 * sin(hipsAt(turn(u))));
    const { person } = w, far = length + BEYOND + 1.6, legs = [];
    for (let k = 0; k <= stops.length; k++) {
      const last = legs.at(-1)?.plan, first = last ? stops[k - 1] : -LEAD - RUN, end = stops[k] ?? far, from = last ? { ...last.targetPos, yaw: last.targetYaw } : w.place(first, aside(-LEAD)), points = [];
      for (let u = first + (k ? .5 : 1); u < end - .5; u += k ? .5 : .8) points.push(w.place(u, over(u)));
      const goal = w.place(end, over(end)), way = { startPos: from, startYaw: from.yaw, targetPos: goal, waypoints: points, speed: w.speed, ...k < stops.length && { targetYaw: goal.yaw } };
      // Arms come to rest before the shoulders turn towards a wall.
      const most = u => [-.6, -.3, 0, .3, .6, .9].reduce((v, d) => Math.max(v, abs(turn(u + d))), 0);
      const load = s => ({ face: hipsAt(turn(s + first)), pace: pace(s + first), stride: sqrt(pace(s + first)), turn: 1 - .5 * abs(turn(s + first)) / (PI / 2), swing: tuck(most(s + first)) });
      legs.push({ first, plan: person.outline.rides ? planRide({ ...way, pace: s => pace(s + first), rolling: !k, radius: .4 })
        : buildPlan({ ...legsOf(person), seed: w.seed + 31 * k, ...last && { leftFoot: last.feet.left, rightFoot: last.feet.right }, ...way, ...burden(person, load) }) });
    }
    return legs;
  }
  // `enter` is when they come into the plan, at full pace after a few steps.
  // After a stand they set off so as to be `going[k].u` along at `going[k].time`.
  function trackOf(w, legs, enter, turn, going = []) {
    const track = { person: w.person, walks: [], placed: new Map(), from: enter, until: Infinity }, clocks = legs.map(leg => clockOf(w, leg));
    legs.forEach(({ plan }, k) => {
      const { reached, along } = clocks[k], last = track.walks.at(-1);
      const start = last ? Math.max(last.start + last.plan.duration - .4, going[k - 1].time - reached(going[k - 1].u)) : enter - reached(-LEAD);
      track.walks.push({ start, plan, ...turn && { twist: t => turn(along(t)) - hipsAt(turn(along(t))), look: t => hipsAt(turn(along(t))) } });
    });
    track.times = Array.from({ length: Math.ceil((length + LEAD + BEYOND) / COLUMN) + 1 }, (_, c) => {
      const u = -LEAD + c * COLUMN, next = legs.findIndex(({ first }, k) => k && first >= u - 1e-6), k = next < 0 ? legs.length - 1 : next - 1;
      return track.walks[k].start + clocks[k].reached(u) - enter;
    });
    track.until = enter + track.times.at(-1);
    return track;
  }
  // Keep the times of the plan by walking up to an eighth faster or slower than
  // the steps were laid. Comes back with how late they still are at most.
  function retime(track, wanted) {
    const walk = track.walks.at(-1), first = track.walks.length > 1 ? track.walks.at(-2).start + track.walks.at(-2).plan.duration + 1 : track.from;
    const at = track.times, own = at.map((v, c) => (track.from + v < first ? 0 : wanted[c] == null ? null : wanted[c] - v));
    for (let c = 1; c < own.length; c++) own[c] ??= own[c - 1] ?? 0;
    const even = own.map((_, c) => [-2, -1, 0, 1, 2].reduce((sum, d) => sum + [.4, .25, .05][abs(d)] * own[clamp(c + d, 0, own.length - 1)], 0)), late = [0];
    // What can't be made up at once is made up before or after.
    for (let c = 1; c < even.length; c++) late[c] = clamp(even[c], late[c - 1] - PACING * (at[c] - at[c - 1]), late[c - 1] + PACING * (at[c] - at[c - 1]));
    track.times = at.map((v, c) => v + late[c]);
    const clock = track.times.map(v => v + track.from), slope = late.map((_, c) => (late[Math.min(c + 1, late.length - 1)] - late[Math.max(c - 1, 0)]) / (clock[Math.min(c + 1, late.length - 1)] - clock[Math.max(c - 1, 0)]));
    walk.late = t => {
      if (t <= clock[0]) return 0;
      let lo = 0, hi = clock.length - 1;
      if (t >= clock[hi]) return late[hi];
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (clock[mid] > t) hi = mid; else lo = mid;
      }
      const h = clock[hi] - clock[lo], x = (t - clock[lo]) / h, y = 1 - x;
      return y * y * ((1 + 2 * x) * late[lo] + x * h * slope[lo]) + x * x * ((1 + 2 * y) * late[hi] - y * h * slope[hi]);
    };
    track.until = track.from + track.times.at(-1);
    track.placed.clear();
    return Math.max(...own.map((v, c) => abs(v - late[c])));
  }
  // The distance on the line of somebody at a point, from a guess close by.
  function along(w, u, x, z) {
    for (let k = 0, step = 1; k < 12 && abs(step) > 1e-5; k++) {
      const p = w.place(u, 0);
      u += step = (z - p.z) * cos(p.yaw) - (x - p.x) * sin(p.yaw);
    }
    return u;
  }
  // Distance walked at a time after the start, straight from the body, and the
  // seconds until a distance is reached.
  function clockOf(w, { plan, first }) {
    const table = [], dt = .1;
    let u = first;
    for (let t = 0; t <= plan.duration + dt; t += dt) {
      const { x, z } = sampleAt(plan, t);
      table.push(u = along(w, u, x, z));
    }
    return {
      along(t) {
        const x = clamp(t / dt, 0, table.length - 1.001), i = Math.floor(x);
        return table[i] + (table[i + 1] - table[i]) * (x - i);
      },
      reached(u) {
        const at = table.findIndex(v => v >= u), k = at < 0 ? table.length - 1 : Math.max(1, at);
        return dt * (k - 1 + clamp((u - table[k - 1]) / Math.max(1e-6, table[k] - table[k - 1]), 0, 1));
      },
    };
  }
  // By how much a walk reaches into the walls, at each column, and what it tows.
  function scrapes(w, track, a = span(track)[0], b = span(track)[1]) {
    const tight = [], towed = [];
    let u = -LEAD;
    for (let k = a; k <= b; k++) {
      const parts = outlineAt(track, k);
      if (!parts) continue;
      u = along(w, u, parts.x, parts.z);
      const p = w.place(u, 0), c = cos(p.yaw), s = sin(p.yaw);
      if (Math.min(w.free(u - .3), w.free(u), w.free(u + .3)) > 1.2) continue;
      let over = 0, behind = 0;
      parts.forEach(([x0, z0, x1, z1, r], part) => {
        const may = !w.person.outline.rides && (part === 4 || part === 9) ? BRUSH : SCRAPE;
        for (const m of [0, .5, 1]) {
          const x = x0 + (x1 - x0) * m - p.x, z = z0 + (z1 - z0) * m - p.z;
          const v = abs(x * c + z * s) + r - may - w.free(u + z * c - x * s);
          if (w.tow && part >= BODY) behind = Math.max(behind, v); else over = Math.max(over, v);
        }
      });
      const at = Math.round((u + LEAD) / COLUMN);
      for (const [list, v] of [[tight, over], [towed, behind]]) if (v > 0) for (const i of [at - 1, at, at + 1]) list[i] = Math.max(list[i] ?? 0, v);
    }
    return { tight, towed };
  }
  // Every moment where a walk comes too close to somebody, and by how much.
  function misses(track, others, a, b) {
    const found = [], open = new Map();
    for (let k = a; k <= b; k++) {
      const own = outlineAt(track, k);
      if (own) for (const who of others) {
        const parts = outlineAt(who, k);
        if (!parts || !mayMeet(own, parts, CLOSE)) continue;
        const gap = outlineGap(own, parts, CLOSE);
        if (gap >= CLOSE) continue;
        let miss = open.get(who);
        if (!miss || k - miss.last > 5) {
          open.set(who, miss = { who, k, more: 0 });
          found.push(miss);
        }
        miss.last = k;
        const more = Math.min(.15, CLOSE - gap + .005);
        if (more > miss.more) Object.assign(miss, { k, more });
      }
    }
    return found;
  }
  function span(track) {
    return [Math.ceil(track.from / TICK), Math.floor(track.until / TICK)];
  }
  function insideWalls(w, track) {
    const { tight, towed } = scrapes(w, track);
    return !tight.length && !towed.length;
  }

  function enterLater(w) {
    const others = othersOf(w).filter(({ link, from }) => link || Number.isFinite(from));
    const start = Math.max(w.due, ...others.map(other => other.link
      ? Math.max(...other.link.filter(track => Number.isFinite(track.from)).map(track => track.until))
      : other.until)) + TICK;
    settle(w, others, true, start);
  }

  // Who comes towards whom, where, and how they would share the width. With
  // `late`, as if that one came at `start`.
  function meetings(list, room, length, hand, late, start, courseClock) {
    const from = w => w === late ? start : w.track?.from ?? w.enter;
    const at = (w, t) => {
      const clock = (w === late && courseClock) || (w.track ? w.times : w.clock), x = t - from(w);
      if (x < 0 || x > clock.at(-1)) return null;
      let c = 0;
      while (c < clock.length - 2 && clock[c + 1] < x) c++;
      return -LEAD + COLUMN * (c + (x - clock[c]) / Math.max(1e-6, clock[c + 1] - clock[c]));
    };
    const before = new Map(list.map(w => [w, w.meets]));
    for (const w of list) w.meets = [];
    list.forEach((a, i) => list.slice(0, i).forEach(b => {
      if (a.way === b.way) return;
      let last = null;
      for (let t = Math.max(from(a), from(b)); t < duration + 5; t += .1) {
        const ua = at(a, t), ub = at(b, t);
        if (ua === null || ub === null) break;
        const gap = length - ub - ua;
        if (last !== null && gap <= 0) {
          const s = clamp(a.way > 0 ? ua : length - ua, 0, length), width = narrowest(room, s, length);
          const { angle, aside, apart, least } = sharePassage(a.person.outline, b.person.outline, width);
          const other = sharePassage(b.person.outline, a.person.outline, width);
          for (const [w, v, u, mine] of [[a, b, ua, aside], [b, a, ub, other.aside]])
            w.meets.push({ time: t, u, with: v.i, apart, share: w === a ? angle : other.angle, mine, least, most: width / 2 - roomOf(w.person.outline).a });
          lean(a);
          lean(b);
          return;
        }
        last = gap;
      }
    }));
    // Two abreast stay so where the one outside still finds room by the wall,
    // and whoever comes along moves over for them. Else they go one after the
    // other.
    const outside = w => {
      const row = [w];
      for (let v = w; v.mate; v = v.mate) row.push(v.mate);
      return row;
    };
    for (const a of list) for (const m of a.meets) {
      const b = list[m.with], rows = [outside(a), outside(b)];
      if (a.i > b.i || a.inner || b.inner || rows.every(row => row.length < 2)) continue;
      const own = [m, b.meets.find(o => o.with === a.i)];
      // How far from the middle the ones inside may walk.
      const reach = rows.map((row, k) => row.slice(0, -1).reduce((sum, v) => sum - v.apart, own[k].most)), wide = !m.share && reach[0] + reach[1] >= m.least + .04;
      if (wide) {
        own[0].mine = Math.min(own[0].mine, reach[0]);
        own[1].mine = Math.min(reach[1], Math.max(own[1].mine, m.least + .04 - own[0].mine));
        own[0].mine = Math.max(own[0].mine, m.least + .04 - own[1].mine);
      }
      rows.forEach((row, k) => {
        let at = own[k].mine;
        row.forEach((v, n) => {
          if (n) at += row[n - 1].apart;
          for (const o of v.meets) if (rows[1 - k].some(u => u.i === o.with)) {
            if (wide) o.mine = at;
            else o.file = row.length > 1;
          }
          lean(v);
        });
      });
    }
    for (const w of list) for (const m of w.meets) {
      const old = before.get(w).find(o => o.with === m.with);
      m.changed = (m.angle || m.file) && (!old || abs(old.u - m.u) > .2);
    }
  }

  // Where it is wide enough to walk straight on, people still turn a shoulder and
  // keep the arm on that side in for somebody who comes close, each at a
  // moment of their own, if nobody else is in the way.
  function makeRoom(list) {
    for (const w of list) w.track.turns = [];
    for (const w of list) for (const m of w.meets) {
      const v = list[m.with], a = Math.ceil((m.time - 2) / TICK), { person: { outline, support } } = w;
      if (v.track.from === Infinity || w.track.from === Infinity) continue;
      let least = Infinity, tick = null;
      for (let k = a; k <= a + 40; k++) {
        const own = outlineAt(w.track, k), other = outlineAt(v.track, k), d = own && other ? hypot(own.x - other.x, own.z - other.z) : Infinity;
        if (d < least) [least, tick] = [d, k];
      }
      if (tick === null) continue;
      m.time = tick * TICK;
      if (!canTurn(outline) && !support) continue;
      const { gap } = closest(w.track, [v.track], tick - 5, tick + 5, NEAR), draw = channel => clamp(sampleMotorNoise(7.3 * m.with, { seed: w.seed, channel }).value, -2, 2), state = trackAt(w.track, m.time);
      if (gap >= NEAR || abs(state.chest - state.yaw) > .3) continue;
      const own = outlineAt(w.track, tick), other = outlineAt(v.track, tick), left = (other.x - own.x) * cos(state.yaw) + (other.z - own.z) * sin(state.yaw) > 0 ? 1 : -1;
      const near = clamp((NEAR - gap) / .3, 0, 1), size = (.15 + .21 * near) * (1 + .1 * draw(214));
      const at = m.time + .1 * draw(215), side = left > 0 ? 'left' : 'right', others = othersOf(w);
      const ticks = [Math.floor((at - 1.2) / TICK), Math.ceil((at + 1) / TICK)], before = closest(w.track, others, ...ticks).gap;
      const forget = () => { for (let k = ticks[0]; k <= ticks[1]; k++) w.track.placed.delete(k); };
      for (const scale of [1, .6]) {
        const found = (w.open ? [-left, left] : [left, -left]).some(way => {
          w.track.turns.push({ at, angle: way * size * scale * (support ? .65 : 1), side,
            tilt: support ? 0 : left * (.035 + .045 * near) * scale, tuck: support?.hand === side ? 0 : .8 });
          forget();
          const { tight, towed } = scrapes(w, w.track, ...ticks);
          if (!tight.length && !towed.length && closest(w.track, others, ...ticks).gap >= Math.min(before, CLOSE)) return true;
          w.track.turns.pop();
          forget();
          return false;
        });
        if (found) break;
      }
    }
  }

  // The share of a meeting, and more of it where that was too little.
  function lean(w) {
    for (const m of w.meets) {
      const more = canTurn(w.person.outline) ? w.press.get(m.with) ?? 0 : 0;
      m.angle = (w.open ? hand : -hand) * Math.min(PI / 2, m.share + more);
      m.aside = hand * (m.mine + .06 * (w.press.get(m.with) ?? 0));
    }
  }

  // Where to be and how far to turn, with everybody who comes along in mind.
  function wish(w) {
    const near = (u, m, flat, fade) => smooth((flat + fade - abs(u - m.u)) / fade);
    const { mate, meets } = w, wall = u => Math.max(0, w.free(u) - roomOf(w.person.outline).a);
    // How much two walk side by side, and where that puts the one inside.
    const abreast = u => Math.min(1 - meets.reduce((most, m) => m.file ? Math.max(most, near(u, m, .8, 1.8)) : most, 0), smooth((wall(u) + Math.max(0, mate.free(u) - roomOf(mate.person.outline).a) - w.apart) / .1 + 1));
    return {
      meets,
      way: w.open ? hand : -hand,
      mate: mate?.times && { times: mate.times, from: mate.track.from },
      aside(u) {
        const base = mate?.course ? clamp(mate.course(u) - hand * w.apart * abreast(u), -wall(u), wall(u)) : w.base(u);
        if (mate?.course && abreast(u) > .5) return base;
        let most = 0, total = 0, sum = 0;
        for (const m of meets) {
          const k = near(u, m, .5, w.soon), target = hand > 0 ? Math.max(base, m.aside) : Math.min(base, m.aside);
          most = Math.max(most, k);
          total += k * k;
          sum += k * k * target;
        }
        return total ? base + most * (sum / total - base) : base;
      },
      turn: u => meets.reduce((best, m) => {
        // Turned shoulders reach further along the way.
        const v = near(u, m, .4 + .4 * abs(m.angle) / (PI / 2), .9) * m.angle;
        return abs(v) > abs(best) ? v : best;
      }, 0),
    };
  }

  // Search the way through what everybody else does, in place and time.
  function search(w, others, start, want, lessons, { tight, towed }) {
    const { count, clock, grid } = w, body = envelope(w.person.outline, w.pad), far = widest(body), lanes = Math.ceil(Math.max(...Array.from({ length: count }, (_, c) => w.free(-LEAD + c * COLUMN))) / grid);
    const slim = roomOf(w.person.outline), turns = canTurn(w.person.outline), long = w.person.outline.things?.length, swerve = Math.round((long ? .1 : .15) / grid), best = new Map(), blocks = new Map(), heap = [], cost0 = clock[count];
    const push = node => {
      heap.push(node);
      for (let i = heap.length - 1; i;) {
        const p = (i - 1) >> 1;
        if (heap[p].f <= heap[i].f) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1].f < heap[c].f) c++;
          if (heap[c].f >= heap[i].f) break;
          [heap[c], heap[i]] = [heap[i], heap[c]];
          i = c;
        }
      }
      return top;
    };
    // What rolls behind goes through a door later, on its own line.
    const { tow } = w, grip = (aside, turn) => aside + tow.hitch[0] * cos(turn) - tow.hitch[1] * sin(turn);
    const columns = Array.from({ length: count + 1 }, (_, c) => {
      const u = -LEAD + c * COLUMN;
      // A door is walked through straight.
      const around = u => Math.min(w.free(u - .3), w.free(u), w.free(u + .3)), free = around(u) - (tight[c] ?? 0);
      return { u, aside: want.aside(u), turn: want.turn(u), free, ...tow && { lane: around(u - tow.behind) - tow.half - (towed[c] ?? 0) } };
    });
    // Alone too, a narrow place takes a turn, and shoulders need a moment to
    // come round for it.
    const reach = turn => widthAt({ a: slim.a - COMFORT.side, b: slim.b - COMFORT.front }, turn) / 2;
    const need = columns.map(({ free }) => {
      let turn = 0;
      while (turns && turn < PI / 2 && reach(turn) > free) turn += PI / 36;
      return turn;
    });
    columns.forEach((column, c) => {
      const least = need.reduce((most, v, i) => Math.max(most, v - SWIVEL * abs(i - c)), 0);
      if (abs(column.turn) < least) column.turn = (Math.sign(column.turn) || want.way) * least;
    });
    // Head for a door in time.
    const fits = columns.map(({ free, turn }, c) => {
      const most = Math.max(0, free - .01 - reach(turn));
      if (!tow) return [-most, most];
      // The hand has to be in line some steps before, or the thing cuts the corner.
      const lane = Math.min(...columns.slice(c, c + 4).map(({ lane }) => lane)), off = grip(0, turn), low = Math.max(-most, -lane - off), high = Math.min(most, lane - off);
      return low < high ? [low, high] : [(low + high) / 2, (low + high) / 2];
    });
    columns.forEach((column, c) => {
      const [low, high] = [0, 1].map(k => fits.reduce((edge, v, i) => (k ? Math.min : Math.max)(edge, v[k] - (k ? -1 : 1) * .8 * swerve * grid * abs(i - c)), k ? Infinity : -Infinity));
      column.aside = low < high ? clamp(column.aside, low, high) : (low + high) / 2;
    });
    // Who is on the floor at a moment.
    const traffic = others.filter(({ link, from, until }) => link || from !== Infinity && until >= start - TICK);
    const present = new Map(), presentAt = k => {
      if (!present.has(k)) present.set(k, traffic.map(other => ({ other, parts: outlineAt(other, k) })).filter(({ parts }) => parts));
      return present.get(k);
    };
    // Smallest gap to the others around one moment, and the turn it takes.
    const known = new Map(), gapAt = (c, lane, turn, time, d = 0) => {
      const k = Math.round(time / TICK), key = (((4 * c * 2000 + 1000 + 4 * lane) * 500 + Math.round(100 * turn) + 250) * 20 + d + 7) * 10000 + k;
      let gap = known.get(key);
      if (gap === undefined) known.set(key, gap = measure(c, lane, turn, k, long ? Math.atan(d * grid / COLUMN) : 0));
      return gap;
    };
    // Quarters of columns and lanes, and who is near a column at a moment.
    const spots = new Map(), spotAt = (c, lane) => {
      const key = 4 * c * 2000 + 4 * lane;
      if (!spots.has(key)) spots.set(key, w.place(-LEAD + c * COLUMN, lane * grid));
      return spots.get(key);
    };
    const about = new Map(), aboutAt = (c, k) => {
      const key = 4 * c * 1e5 + k;
      let list = about.get(key);
      if (!list) {
        const p = spotAt(c, 0), along = [-sin(p.yaw), cos(p.yaw)];
        about.set(key, list = presentAt(k).filter(({ parts }) => abs((parts.x - p.x) * along[0] + (parts.z - p.z) * along[1]) < far + parts.far + MINDS && hypot(parts.x - p.x, parts.z - p.z) < lanes * grid + far + parts.far + MINDS));
      }
      return list;
    };
    const measure = (c, lane, turn, k, veer) => {
      const list = aboutAt(c, k);
      if (!list.length) return Infinity;
      const p = spotAt(c, lane);
      let least = Infinity, own = null;
      for (const { other, parts } of list) {
        if (hypot(parts.x - p.x, parts.z - p.z) > far + parts.far + MINDS) continue;
        own ??= body(p.x, p.z, p.yaw - veer, turn);
        const more = lessons.reduce((sum, l) => l.who === other && abs(l.k - k) <= 7 ? sum + l.more : sum, 0), gap = outlineGap(own, parts, Math.min(least + more, .25)) - more;
        if (gap < least) least = gap;
        if (gap < 0) blocks.set(other, (blocks.get(other) ?? 0) + 1);
      }
      return least;
    };
    const first = w.mate ? -hand * Math.ceil(-hand * columns[0].aside / grid - 1e-6) : Math.round(columns[0].aside / grid);
    const lagAt = (c, time) => want.mate ? time - want.mate.from - want.mate.times[c] : 0;
    // Out of sight, before the corridor, one may as well start further over.
    for (let d = -2 * lanes; d <= 2 * lanes; d++) {
      const lane = first + d, g = abs(d) < 5 ? .02 * d * d : .5 + .1 * (abs(d) - 5);
      if (d && (w.mate || abs(lane * grid) + slim.a > columns[0].free) || gapAt(0, lane, 0, start) < 0) continue;
      push({ c: 0, lane, time: start, g, f: g + cost0, turn: 0, from: null, ...tow && { line: grip(lane * grid, 0) } });
    }
    // Where it is wide, shoulders turn further only if nothing else helped.
    const twists = turns && (w.close || lanes * grid < 1.2) ? 4 : 1;
    const taken = new Uint16Array(2 * LATER * count);
    // Whoever comes later or stands meets the others elsewhere than wished for.
    const alert = tow || w.patient || start > w.enter + .1;
    let tries = 0;
    while (heap.length && ++tries < 40000) {
      const node = pop();
      // The best of each column are enough: of those on time, of those who come
      // later, and of those who stood before.
      if (node.c < count && ++taken[2 * (node.c * LATER + Math.min(LATER - 1, Math.max(0, Math.floor((node.time - start - clock[node.c]) / .5)))) + (node.stood ? 1 : 0)] > BEAM) continue;
      // Stand for a moment, where the pace has come down for it.
      if (w.patient && node.pace <= .4 && node.c > 4 && node.c < count - 4 && (node.hold ?? 0) < 15) {
        const time = node.time + .5, hold = (node.hold ?? 0) + .5, g = node.g + .5 + (node.hold ? 0 : .6), key = node.c * 1e6 + (node.lane + 200) * 1e3 + Math.round((time - start - clock[node.c]) / .15) + .5;
        if (Math.min(...[.25, .5].map(dt => gapAt(node.c, node.lane, node.turn, node.time + dt))) >= 0 && g < (best.get(key) ?? Infinity)) {
          best.set(key, g);
          push({ ...node, time, hold, stood: true, g, f: node.f - node.g + g, d: 0, arrived: node.arrived ?? node.time });
        }
      }
      if (node.c === count) {
        const way = [];
        for (let n = node; n; n = n.from) way.unshift(n);
        return { way };
      }
      // To stop and set off again takes that long.
      if (node.hold < 2.5) continue;
      const c = node.c + 1, { u, aside: wanted, turn: turned, free } = columns[c], step = clock[c] - clock[c - 1];
      // From a stand the first steps go any way.
      const loose = c - (node.rest ?? -9) < 4, far = loose ? 2 * swerve : swerve, ease = loose ? .3 : 1;
      // Nobody about or coming: straight to where one would like to be.
      const alone = gapAt(c, Math.round(wanted / grid), turned, node.time + step) === Infinity && (!alert || [2, 4].every(n => c + n > count || !aboutAt(c + n, Math.round((node.time + (n + 1) * step) / TICK)).length)), ideal = Math.sign(wanted) * Math.min(Math.round(abs(wanted) / grid), Math.max(0, Math.floor((free - .01 - reach(turned)) / grid + 1e-6))), best0 = clamp(ideal - node.lane, -far, far);
      for (let d = alone ? best0 : -far; d <= (alone ? best0 : far); d++) {
        const lane = node.lane + d, aside = lane * grid;
        if (abs(lane) > lanes) continue;
        let roomy = false;
        for (const pace of lagAt(c - 1, node.time) > .15 ? [1.15, ...PACES] : PACES) {
          if (roomy && !w.patient) break;
          // Feet can't change their pace all at once.
          if (abs(pace - (node.pace ?? pace)) > .26) continue;
          let turn = turned, done = false;
          for (let k = 0; k < twists && !done; k++) {
            if (k) {
              const next = abs(turned) + k * PI / 6;
              if (next > PI / 2 + .3) break;
              turn = (turned ? Math.sign(turned) : want.way) * Math.min(next, PI / 2);
            }
            if (abs(aside) + reach(turn) > free - .01 + 1e-6) continue;
            const line = tow && node.line + (grip(aside, turn) - node.line) * tow.share;
            if (tow && abs(line) > columns[c].lane) continue;
            const real = pace * Math.min(1, paceAt(turn) / Math.min(1, pace)), time = node.time + step / real;
            // Worse than another way to the same place and time, whatever the gap.
            const key = c * 1e6 + (lane + 200) * 1e3 + Math.round((time - start - clock[c]) / .15), least = best.get(key) ?? Infinity;
            const plain = node.g + step / real + ease * 14 * (d * grid) ** 2 + ease * 6 * ((d - (node.d ?? 0)) * grid) ** 2 + 1.2 * step * (aside - wanted) ** 2 / .09
              + .25 * abs(turn - turned) + .12 * abs(turn - node.turn) + 1.5 * Math.max(0, abs(turn - node.turn) - SWIVEL) + (pace < 1 ? .05 : 0) + .3 * abs(pace - (node.pace ?? 1)) + (want.mate ? .8 * step * Math.min(4, lagAt(c, time) ** 2) : 0);
            if (plain >= least) break;
            let gap = gapAt(c, lane, turn, time, d);
            // On the way there too, more often where it takes longer.
            for (let i = 1, n = time - node.time > .4 ? 4 : 2; i < n && gap > 0; i++) gap = Math.min(gap, gapAt(c - i / n, lane - d * i / n, turn, time + (node.time - time) * i / n, d));
            if (gap < 0) continue;
            done = true;
            roomy = gap > .15;
            const g = plain + (gap < .2 ? 3 * (.2 - gap) : 0);
            if (g >= least) continue;
            best.set(key, g);
            push({ c, lane, time, g, f: g + clock[count] - clock[c] - EAGER * c, turn, pace: real, d, stood: node.stood, rest: node.hold ? node.c : node.rest, line, from: node });
          }
        }
      }
    }
    return { block: [...blocks].sort((a, b) => b[1] - a[1])[0]?.[0] };
  }

  // A smooth course through the columns of a found way.
  function course(way, key, width) {
    const values = way.map(key), c = u => (u + LEAD) / COLUMN;
    return u => {
      const x = c(u);
      let sum = 0, total = 0;
      for (let i = Math.floor(x - 3 * width); i <= x + 3 * width + 1; i++) {
        const k = Math.exp(-.5 * ((i - x) / width) ** 2);
        total += k;
        sum += k * values[clamp(i, 0, values.length - 1)];
      }
      return sum / total;
    };
  }

  // The same for paces, by the time that they take.
  function even(paces, width) {
    const slow = course(paces, v => 1 / v, width);
    return u => 1 / slow(u);
  }

  // Whoever comes later meets the others elsewhere.
  function wishLater(w, start, clock) {
    const now = walkers.map(v => v.meets);
    meetings(walkers, room, length, hand, w, start, clock);
    const want = wish(w);
    walkers.forEach((v, i) => { v.meets = now[i]; });
    return want;
  }

  // When somebody reaches each column who follows whoever is ahead on the same
  // course, or null if nobody holds them up.
  function behind(w, others, start, aside) {
    const { front } = depth(w.person.outline), clock = [0], dt = TICK, usual = u => {
      const c = clamp(Math.floor((u + LEAD) / COLUMN), 0, w.clock.length - 2);
      return COLUMN / (w.clock[c + 1] - w.clock[c]);
    };
    let u = -LEAD, v = usual(u), held = null;
    for (let k = Math.round(start / dt); clock.length < w.clock.length; k++) {
      if ((k * dt - start) > w.clock.at(-1) * 3) return null;
      const p = w.place(u, aside(u)), s = -sin(p.yaw), n = cos(p.yaw), wish = usual(u);
      let push = 1 - (v / wish) ** 4;
      for (const other of others) {
        const now = outlineAt(other, k), next = now && outlineAt(other, k + 10);
        if (!next) continue;
        const ahead = (now.x - p.x) * s + (now.z - p.z) * n, speed = (next.x - now.x) * s + (next.z - now.z) * n;
        if (ahead < .2 || ahead > 4 || speed < .2 || abs((now.x - p.x) * n - (now.z - p.z) * s) > .45) continue;
        const room = BEHIND[0] + Math.max(0, front + depth(other.person.outline).behind - .35) + Math.max(0, BEHIND[1] * v + v * (v - speed) / 1.6);
        push = Math.min(push, 1 - (v / wish) ** 4 - (room / ahead) ** 2);
        if (room > .7 * ahead) held ??= other;
      }
      v = clamp(v + .8 * clamp(push, -1.5, 1) * dt, .3 * wish, wish);
      const next = u + v * dt;
      while (clock.length < w.clock.length && next >= -LEAD + clock.length * COLUMN) clock.push(k * dt - start + (-LEAD + clock.length * COLUMN - u) / v);
      u = next;
    }
    return held && { clock, who: held };
  }

  // Try the free pace first, then spend more of the approach following before
  // pulling out. Each pass must clear the actual traffic and both walls.
  function around(w, who, start, following, others) {
    const v = walkers.find(({ track }) => track === who);
    if (!v || v.mate || v.inner || w.mate || w.inner || w.person.outline.things?.length || w.speed - v.speed < SOONER) return null;
    const half = halfWidth(w.person.outline), apart = half + halfWidth(v.person.outline), { clock } = w;
    // At least three more metres to catch up, clear the person and move back.
    for (let leave = 0; leave < clock.length - 8; leave += 3) {
      const times = [0];
      for (let c = 1; c < clock.length; c++) {
        const weight = leave ? smooth((leave + 3 - c) / 3) : 0;
        const step = clock[c] - clock[c - 1], slow = following[c] - following[c - 1];
        times.push(times[c - 1] + step + weight * (slow - step));
      }
      if (times.at(-1) > following.at(-1) - .5) break;
      const columns = times.map((t, c) => {
        const u = -LEAD + COLUMN * c, there = trackAt(who, start + t);
        if (!there) return { u, k: 0 };
        const at = along(w, u, there.x, there.z), p = w.place(at, 0), gap = at - u;
        const k = smooth((2.8 - gap) / 1.7) * smooth((gap + 2.2) / 1.2) * (leave ? smooth((c - leave + 5) / 5) : 1);
        const side = (there.x - p.x) * cos(p.yaw) + (there.z - p.z) * sin(p.yaw);
        return { u, k, gap, side, wall: Math.max(0, w.free(u) - half) };
      });
      const near = columns.filter(({ gap, k }) => abs(gap) <= .8 && k > .9);
      if (!near.length || !columns.some(({ gap }) => gap > .8) || !columns.some(({ u, gap }) => u < length && gap < -1)) continue;
      const space = way => Math.min(...near.map(({ side, wall }) => wall - side * way - apart));
      const sides = [1, -1].sort((a, b) => space(b) - space(a));
      if (space(sides[0]) < -.06) continue;
      const want = wishLater(w, start, times);
      const natural = even(pacesFor(clock, times), .8), turn = want.turn;
      const pace = u => Math.min(natural(u), paceAt(turn(u)));
      for (const margin of [.12, .06, .01]) for (const way of sides) {
        if (space(way) < margin - .06) continue;
        const aside = course(columns, ({ u, k, side, wall }) => {
          const base = want.aside(u);
          return k ? base + k * (clamp(side + way * (apart + margin), -wall, wall) - base) : base;
        }, .8);
        const track = trackOf(w, walk(w, aside, turn, pace), start, turn);
        retime(track, times);
        const gap = closest(track, others, ...span(track)).gap;
        if (gap < CLOSE || track.until > start + following.at(-1) - .3 || !insideWalls(w, track)) continue;
        // Check the finished footsteps have pulled ahead inside the corridor.
        const passed = track.times.some((t, c) => {
          const u = -LEAD + COLUMN * c;
          if (u < near[0].u || u > length) return false;
          const own = trackAt(track, track.from + t), slow = trackAt(who, track.from + t);
          return own && slow && along(w, u, own.x, own.z) - along(w, u, slow.x, slow.z) > .8;
        });
        if (!passed) continue;
        return { track, times: track.times, gap, aside, turned: Math.max(...columns.map(({ u }) => abs(turn(u)))) };
      }
    }
    return null;
  }

  function pacesFor(clock, times) {
    return times.map((_, c) => {
      c = Math.max(1, c);
      return (clock[c] - clock[c - 1]) / (times[c] - times[c - 1]);
    });
  }

  function settle(w, others, anew = false, retryFrom) {
    let want = wish(w);
    const before = anew ? null : w.track;
    let kept = null, lessons = [], narrow = { tight: [], towed: [] };
    const tries = retryFrom !== undefined ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : w.later || w.outer?.later ? [0, 2, 10, 11, 12] : Array.from({ length: w.mate ? 13 : anew ? 20 : 40 }, (_, i) => i);
    for (let k = 0, again = 0; k < tries.length; k++) {
      const attempt = tries[k];
      // First with some air, then closer, then slowing down or standing in
      // time, then with the back to the other one, and at last a little later.
      const start = retryFrom ?? w.enter + w.later + .35 * Math.max(0, attempt - TRIES.length + 1) ** 1.25 + 1e-3, [pad, flip, patient] = TRIES[Math.min(attempt, TRIES.length - 1)];
      Object.assign(w, { pad, patient, close: attempt > 0 });
      if ((retryFrom !== undefined || attempt >= TRIES.length) && !again) want = wishLater(w, start, retryFrom !== undefined ? w.clock : undefined);
      const wanted = flip ? { aside: want.aside, turn: u => -want.turn(u), way: -want.way } : want;
      const { way, block } = search(w, others, start, wanted, lessons, narrow);
      if (!attempt && !again) w.block = block;
      if (!way) {
        [lessons, narrow, again] = [[], { tight: [], towed: [] }, 0];
        continue;
      }
      const aside = course(way, n => n.lane * w.grid, 1.1), turn = course(way.map((n, c) => ({ turn: [way[c - 1], way[c + 1]].reduce((most, o) => o && abs(o.turn) > abs(most) ? o.turn : most, n.turn) })), n => n.turn, .75), pace = even(way.map(n => n.pace ?? 1), .8);
      const stands = way.filter(n => n.hold), stops = stands.map(n => -LEAD + n.c * COLUMN), going = stands.map(({ c }) => ({ u: -LEAD + (c + 2) * COLUMN, time: way[c + 2].time }));
      const arrival = n => (n.arrived ?? n.time) - start, near = way.map((n, c) => stands.some(s => abs(s.c - c) < 3));
      let track, times;
      const step = pace => {
        track = trackOf(w, walk(w, aside, turn, pace, stops), start, turn, going);
        ({ times } = track);
      };
      step(pace);
      // Steps don't follow a pace to the letter. Correct it until the walk
      // keeps the times of the plan, where that matters.
      let rate = way.map(n => n.pace ?? 1);
      for (let k = 0; k < 4; k++) {
        const off = retime(track, way.map((n, c) => near[c] ? null : arrival(n)));
        if (off < (w.mate ? .2 : .1) || !w.mate && closest(track, others, ...span(track)).gap >= CLOSE) break;
        rate = rate.map((v, c) => {
          if (near[c]) return v;
          const [a, b] = [Math.max(0, c - 1), Math.min(way.length - 1, c + 1)], planned = way[b].time - way[a].time, now = times[b] - times[a];
          return clamp(v * (now / planned) ** .9, .3, 1.25);
        });
        step(even(rate, .6));
      }
      const { gap: apart, who, time } = closest(track, others, ...span(track)), over = scrapes(w, track), gap = over.tight.length || over.towed.length ? Math.min(apart, -.001) : apart;
      if (!attempt && !again && gap < CLOSE) w.block = who;
      const turned = Math.max(...way.map(n => abs(n.turn)));
      if (!kept || gap > kept.gap) kept = { track, times: track.times, gap, aside, turned };
      // Behind somebody slower they come up gently and take over the pace.
      if (gap >= CLOSE && !w.mate && !stops.length) {
        const { clock, who } = behind(w, others, start, aside) ?? {};
        if (clock) {
          let own = pacesFor(w.clock, clock);
          for (let k = 0; k < 4; k++) {
            step(even(own, .8));
            const off = retime(track, clock), near = closest(track, others, ...span(track)).gap, over = scrapes(w, track);
            if (near >= CLOSE && !over.tight.length && !over.towed.length) {
              kept = { track, times: track.times, gap: near, aside, turned };
              if (off < .2) break;
            }
            own = own.map((v, c) => {
              const [a, b] = [Math.max(0, c - 1), Math.min(clock.length - 1, c + 1)];
              return clamp(v * ((times[b] - times[a]) / (clock[b] - clock[a])) ** .9, .3, 1.25);
            });
          }
          // Or they walk past, where there is room for it.
          kept = around(w, who, start, clock, others) ?? kept;
        }
      }
      if (gap >= (again ? .002 : CLOSE) || attempt + 1 >= TRIES.length && kept.gap >= 0) break;
      // Where the walk itself came too close, plan more room and look again.
      if (again < 6) {
        if (apart < CLOSE) lessons.push(...misses(track, others, ...span(track)));
        for (const key of ['tight', 'towed']) over[key].forEach((v, c) => { narrow[key][c] = (narrow[key][c] ?? 0) + v + .005; });
        again++;
        k--;
      } else [lessons, narrow, again] = [[], { tight: [], towed: [] }, 0];
    }
    if (kept && before && kept.gap < CLOSE) {
      const old = closest(before, others, ...span(before)).gap;
      if (old >= kept.gap) return;
    }
    if (!kept || retryFrom !== undefined && kept.gap < 0) {
      // Too narrow, or too busy for as long as anybody would wait.
      if (!w.track || anew) Object.assign(w, { track: { ...trackOf(w, walk(w, u => w.base(u), () => 0, () => 1), 0), from: Infinity }, times: w.clock, course: w.base, gap: 0 });
      return;
    }
    w.track = kept.track;
    w.course = kept.aside;
    w.beside = w.mate?.track;
    if (w.inner) w.inner.enter = w.track.from;
    w.times = kept.times;
    w.gap = kept.gap;
    w.turned = kept.turned;
  }
}

function narrowest(room, s, length) {
  let least = Infinity;
  for (const d of [-.25, 0, .25]) least = Math.min(least, room(clamp(s + d, 0, length)));
  return least;
}
