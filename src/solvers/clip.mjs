// Somebody in a line steps on the heel of the one ahead, or rolls a case into
// it. One pulls the foot away, stands on the other leg for a moment and looks
// back over the shoulder. The other one stops short, draws back and shows a
// palm. All of it is a function of the seconds since the contact.
import { outlineGap, placeBars, placeOutline } from './outline.mjs';
import { closest, outlineAt, TICK, trackAt } from './track.mjs';
import { clamp, known, smoothstep as ease } from './vectors.mjs';
import { standing } from './waiting.mjs';

const { PI, abs, cos, max, min, sin } = Math, sides = ['left', 'right'];
const other = side => (side === 'left' ? 'right' : 'left'), sign = side => (side === 'left' ? 1 : -1);
// Seconds before the contact at which the step begins to show, and after it
// until both stand as before.
const BEFORE = 1.1, AFTER = 4.7;
// Air at the contact, and the least and the furthest that a foot or a case goes
// for it, in metres.
const TOUCH = .002, LEAST = .05, MOST = { foot: .46, case: .42 };
// A low toe can slip a few millimetres under the cuff. A case needs room
// for the shin above it, especially when the foot stands ahead of the hips.
const HEM = { foot: -.005, case: .003 };
// How far a foot may go to the side to meet the heel, and a case.
const ASIDE = { foot: .11, case: .18 };

// From 0 to 1 between two seconds, and there and back.
const rise = (t, a, b) => ease((t - a) / (b - a)), pulse = (t, a, b, c, d) => rise(t, a, b) * (1 - rise(t, c, d));
const hump = (t, a, b) => (t > a && t < b ? sin(PI * (t - a) / (b - a)) ** 2 : 0);
// A step that is stopped before it has slowed down.
const strike = u => ease(.78 * clamp(u, 0, 1)) / ease(.78);

/**
 * What the one ahead does `t` seconds after the contact, in their own frame:
 * metres to the left (x), up (y) and ahead (z), and radians. Feet are where
 * they are against where they stood.
 */
export function startleAt({ side, ahead, hop, strength }, t) {
  // Pull the heel clear, then plant that foot ahead to catch the weight.
  // Leave it there through the look back, until the return step.
  const k = sign(side), stay = other(side), land = .49, back = 2.95;
  const up = .085 * strength * pulse(t, .07, .23, .24, land), step = rise(t, .07, land) - rise(t, back, back + .5);
  const pulled = { x: k * .012 * step, y: up + .026 * hump(t, back, back + .5), z: .65 * ahead * step, pitch: -3.2 * up, moving: t > .07 && t < land ? (t - .07) / (land - .07) : t > back && t < back + .5 ? 2 * (t - back) : 0 };
  const held = { x: 0, y: hop * (.034 * hump(t, .17, .43) + .022 * hump(t, 3.75, 4.2)), z: hop * .3 * ahead * (rise(t, .17, .43) - rise(t, 3.75, 4.2)), pitch: 0, moving: hop && t > .17 && t < .43 ? (t - .17) / .26 : 0 };
  const catchStep = hump(t, land - .13, land + .39);
  const over = pulse(t, .05, .24, .32, land + .1) - .4 * catchStep, look = pulse(t, .24, .85, 2.05, 2.95);
  return {
    feet: { [side]: pulled, [stay]: held }, stay, over,
    hips: { y: -.012 * strength * (pulse(t, .06, .26, .45, 1.1) + catchStep) + hop * .026 * hump(t, .17, .43), z: .5 * ahead * (rise(t, .09, land + .12) - rise(t, 2.7, 3.6)), turn: -k * .27 * look },
    twist: -k * .55 * look, lean: (.12 + .54 * ahead) * strength * pulse(t, .07, .3, .42, 1.15) + .03 * look, tilt: -k * .05 * over, shrug: .11 * strength * pulse(t, .06, .22, .5, 1.3),
    out: .32 * strength * pulse(t, .1, .36, .44, 1.2), bend: .55 * strength * pulse(t, .1, .36, .53, 1.4),
    // First the heel, then whoever it was.
    look: { weight: pulse(t, .16, .62, 2.15, 2.85), face: rise(t, .95, 1.35) }, blink: pulse(t, .05, .1, .14, .27),
    wince: pulse(t, .08, .3, 1, 2.3), smile: 0, palm: 0, nod: 0,
  };
}

/** The same for the one behind, whose foot or case it was. */
export function sorryAt({ foot, reach, aside, shove, gesture, back }, t) {
  const k = sign(foot), from = -.46, gone = strike((t - from) / -from) - rise(t, .05, .47), go = t > from && t < .47, moving = go ? (t < 0 ? .5 * (1 + t / .46) : .5 + t / .94) : 0;
  // Keep the toe low enough to catch the back of the shoe under the cuff.
  const step = { x: aside * gone, y: (t < 0 ? .046 * sin(PI * clamp((t - from) / -from, 0, 1)) + .006 * rise(t, from, -.12) : .006 * (1 - rise(t, .3, .47)) + .03 * hump(t, .05, .47)) * go, z: reach * gone, pitch: .025 * pulse(t, -.3, -.02, .05, .3), moving };
  // With a case ahead of them they lean back once it comes back too.
  const recoil = shove ? pulse(t, .16, .5, .7, 1.6) : pulse(t, .04, .34, .62, 1.55), drawn = back * recoil, palm = gesture ? pulse(t, .5, 1, 2.15, 2.95) : 0, push = shove ? shove.ahead * pulse(t, -.56, -.04, .1, .5) : 0;
  return {
    feet: { [foot]: step, [other(foot)]: { x: 0, y: 0, z: 0, pitch: 0, moving: 0 } }, stay: other(foot), over: .85 * rise(t, -.8, -.4) * (1 - rise(t, .3, .95)),
    hips: { y: -.012 * pulse(t, -.45, -.1, .2, .7) - .012 * recoil, z: .34 * reach * (rise(t, -.5, .02) - rise(t, .02, .4)) - .05 * drawn, turn: 0 },
    twist: push && -Math.sign(shove.turn) * push, lean: .3 * push + .05 * pulse(t, -.5, -.05, .02, .22) - .15 * drawn + .05 * back * palm, tilt: 0, shrug: .1 * recoil + .07 * palm, out: .16 * recoil, bend: .3 * recoil,
    look: { weight: pulse(t, .1, .45, 2.5, 3.2), face: rise(t, .8, 1.2) }, blink: pulse(t, .06, .12, .16, .3),
    wince: pulse(t, .1, .35, 1.3, 2.4), smile: pulse(t, .9, 1.4, 2.4, 3.2), palm, nod: hump(t, 1.15, 1.85), k,
    ...shove && { shove: { ahead: shove.ahead * strike((t + .56) / .56) - (shove.ahead + .03) * rise(t, .02, .5) + .03 * rise(t, 1.5, 2.5), aside: shove.aside * rise(t, -.56, -.06) - (shove.aside + shove.away) * rise(t, .05, .42) + shove.away * rise(t, 1.5, 2.5), turn: shove.turn * pulse(t, .3, .75, 1.5, 2.4) } },
  };
}

// A point of the frame of a person as metres in the world.
const placed = ({ x, z, yaw }, a, b) => [x + a * cos(yaw) - b * sin(yaw), z + a * sin(yaw) + b * cos(yaw)];

// The hand that shows its palm, in metres from the hips: beside the ribs, where
// it stays clear of the one ahead.
export const palmAt = ({ arm, trunk }) => ({ out: arm.x + .13, ahead: trunk.z + trunk.r + .07 });

// How the outline of either one follows. Feet, trunk and what they roll are what
// others have to stay clear of.
function react(clip, moves, state, t) {
  const time = t - clip.at;
  if (time < -BEFORE || time > AFTER) return;
  const move = moves(clip, time), { yaw } = state, { hips: { z }, over, stay } = move, across = over * .5 * ((state.feet[stay].x - state.x) * cos(yaw) + (state.feet[stay].z - state.z) * sin(yaw)), feet = {};
  for (const side of sides) {
    const foot = state.feet[side], { x, z, moving } = move.feet[side], [a, b] = placed({ ...foot, yaw }, x, z);
    feet[side] = { ...foot, x: a, z: b, swing: moving, small: true };
  }
  [state.x, state.z] = placed(state, across, z);
  state.feet = feet;
  state.head = (state.chest ?? yaw) + 2.4 * move.twist;
  state.chest = (state.chest ?? yaw) + move.hips.turn + move.twist;
  state.pelvis = (state.pelvis ?? yaw) + move.hips.turn;
  state.lean = (state.lean ?? 0) + move.lean;
  if (move.palm > (state.hold?.weight ?? 0)) {
    const { out, ahead } = palmAt(clip.outline), k = sign(clip.gesture);
    state.hold = { [clip.gesture]: [k * (out + .1), ahead + .06], weight: move.palm, high: clip.outline.arm.high, elbow: 0 };
  }
}

// Leave out what somebody would do with their feet, eyes and hands meanwhile.
function interrupted(track, at, duration, { react: own, shove, ...how }) {
  const from = at - BEFORE, until = at + AFTER, { shuffles = [], peeks = [], shifts, waits = [] } = track, kept = [];
  const outside = event => event.until < from || event.from > until;
  for (let i = 0; i < shuffles.length; i += 2) if (shuffles[i + 1].at + .6 < from || shuffles[i].at - .8 > until) kept.push(shuffles[i], shuffles[i + 1]);
  // Hands let go at the contact, and some take up the same again.
  const hands = waits.flatMap(wait => {
    if (wait.until < at || wait.from > until) return [wait];
    const parts = [];
    if (wait.from < at - .9) parts.push({ ...wait, until: at + .5, leave: .45 });
    if (wait.until > until + 3) parts.push({ ...wait, from: until - .4 });
    return parts;
  });
  const both = (a, b) => (a && b ? (...args) => { a(...args); return b(...args); } : a ?? b);
  return { ...track, ...how, placed: new Map(), shuffles: kept, waits: hands, peeks: peeks.filter(outside),
    ...shifts && { shifts: shifts.filter(outside) }, react: both(track.react, own), calm: max(track.calm ?? 0, min(until, duration)),
    ...shove && { shove: t => { const was = track.shove?.(t), now = shove(t); return was ? Object.fromEntries(Object.entries(now).map(([key, value]) => [key, value + was[key]])) : now; } } };
}

// Whether two keep clear of each other from the knees up. Below, only the foot
// or the case that hits comes close, and that stops at the heel.
function apart(one, two, from, until) {
  for (let k = from; k <= until; k++) {
    const [a, b] = [one, two].map(track => outlineAt(track, k).filter(([, , , , , low]) => low > .4));
    if (outlineGap(a, b, .1) < 0) return false;
  }
  return true;
}

// The feet that would meet, and how far the one behind has to go: straight on,
// until the outlines touch.
function meet(front, behind, by, t, want) {
  const a = trackAt(front, t), b = trackAt(behind, t), { outline } = behind.person, { foot: shoe } = outline, { foot: hit } = front.person.outline, options = [];
  const lane = ({ x, z }) => (x - b.x) * cos(b.yaw) + (z - b.z) * sin(b.yaw);
  const trailing = ({ x, z }) => clamp((a.z - z) * cos(a.yaw) - (a.x - x) * sin(a.yaw), 0, .05);
  // The sole of a foot, with the hem of the trousers where that comes first.
  const sole = ({ x, z, yaw }, { r, toe, high }, back) => { const at = d => [x - d * sin(yaw), z + d * cos(yaw)]; return [...at(back + r), ...at(toe - r), r, 0, high]; };
  const march = (side, place) => {
    const heel = min(hit.heel, (front.person.hem ?? 0) - HEM[by] + (by === 'case' ? .4 * trailing(a.feet[side]) : 0));
    const theirs = [sole(a.feet[side], hit, heel)];
    for (let far = 0; far <= MOST[by]; far += .002) if (outlineGap(place(far), theirs, .05) < TOUCH) return far - .002;
    return null;
  };
  if (by === 'case') {
    const spot = b.trails[0], k = sign(behind.person.hand), { boxes: [[low, high]], bars } = outline.things[0], half = (high[0] - low[0]) / 2;
    for (const side of sides) {
      // Behind the hips the shin slopes away. Bring more of the rounded
      // front of the case across the heel there.
      const inner = lane(spot) - k * half, edge = lane(a.feet[side]) + k * (.5 * hit.r - trailing(a.feet[side])), aside = k * min(0, k * (edge - inner));
      if (abs(aside) > ASIDE.case) continue;
      const reach = march(side, far => { const [x, z] = placed({ ...spot, yaw: b.yaw }, aside, far); return placeBars(bars, x, z, spot.yaw); });
      if (reach > LEAST) options.push({ side, foot: other(behind.person.hand), reach, aside, cost: reach + abs(aside) });
    }
  } else for (const side of sides) for (const step of sides) {
    // Aim the toe cap at the heel even when both feet turn out.
    const foot = b.feet[step], target = a.feet[side];
    const offset = lane(target) - (hit.heel + hit.r) * sin(target.yaw - b.yaw) - lane(foot) + (shoe.toe - shoe.r) * sin(foot.yaw - b.yaw);
    const aside = clamp(offset, -ASIDE.foot, ASIDE.foot);
    // Nobody steps across their own other foot.
    if (abs(offset - aside) > .5 * shoe.r || sign(step) * (lane(foot) + aside - lane(b.feet[other(step)])) < 2 * shoe.r) continue;
    const reach = march(side, far => { const [x, z] = placed({ ...foot, yaw: b.yaw }, aside, far); return [sole({ x, z, yaw: foot.yaw }, shoe, shoe.heel)]; });
    if (reach > LEAST) options.push({ side, foot: step, reach, aside, cost: reach + abs(aside) });
  }
  return options.filter(({ side }) => !want || side === want).sort((p, q) => p.cost - q.cost)[0];
}

/**
 * Let somebody clip the heel of the one ahead in a plan from `planQueue`, at the
 * first moment from the second `at` on when both stand and the line lets them.
 * `front` and `behind` are places in the list. `by` is 'foot' or 'case', and
 * `side` the foot that is hit. `hop` has the other foot leave the floor as well.
 * Comes back as a new plan, with the contact last in its `clips`.
 */
export function planClip(plan, options = {}) {
  known(options, ['front', 'behind', 'at', 'by', 'side', 'hop', 'strength', 'gesture'], 'planClip');
  const { people, duration } = plan, { front = 0, at = 0, side, strength = 1, gesture = true } = options, behind = options.behind ?? people.findIndex((track, i) => i > front && !track.mate), pair = [people[front], people[behind]];
  if (pair.some(track => !track) || front === behind) throw RangeError('`front` and `behind` are places of two people in the line');
  const [a, b] = pair, by = options.by ?? (b.person.rolls ? 'case' : 'foot');
  if (!(by in MOST)) throw RangeError("Expected `by` as 'foot' or 'case'");
  if (side && !sides.includes(side)) throw RangeError("Expected `side` as 'left' or 'right'");
  if (!(strength > 0 && strength <= 1.2)) throw RangeError('Expected `strength` above 0, up to 1.2');
  if (pair.some(({ person }) => person.stage !== undefined && person.stage !== 'adult')) throw new RangeError('Clipped-heel reactions are for adult figures only');
  if (by === 'case' && !b.person.rolls) throw RangeError('The one behind needs a case beside them: describeQueuer with `rolls`');
  for (const { person: { outline, support } } of pair) if (outline.rides || outline.grips || support) throw RangeError('Someone who rides, pushes or leans on a stick keeps their feet to themselves');
  if (by === 'foot' && b.person.bag) throw RangeError('The bag before their feet is in the way of the one behind');
  const stands = pair.map(track => track.walks.map((_, i) => standing(track, i, duration))), quiet = t => stands.every((list, i) => list.some(([from, until]) => t - BEFORE >= from && t + AFTER <= until && !(pair[i].served?.[1] < t + AFTER)));
  const others = people.filter(track => !pair.includes(track)), tick = t => Math.round(t / TICK);
  let near = false;
  for (let t = max(at, BEFORE); t < duration - AFTER; t += .1) {
    if (!quiet(t) || pair.some(track => track.clips?.some(when => abs(when - t) < BEFORE + AFTER))) continue;
    const bare = pair.map(track => interrupted(track, t, duration, {})), found = meet(...bare, by, t, side);
    if (!found) continue;
    near = true;
    // The palm on the side where the other one's elbow doesn't come round.
    const phone = bare[1].waits.find(({ kind }) => kind === 'phone')?.side, free = b.person.hand || phone ? other(b.person.hand ?? phone) : other(found.side);
    const clip = { at: t, by, front, behind, side: found.side, foot: found.foot, ahead: 0, back: 1, strength, hop: +(options.hop ?? by === 'case'), gesture: gesture && (typeof gesture === 'string' ? gesture : free), outline: b.person.outline }, k = sign(b.person.hand ?? 'right');
    Object.assign(clip, by === 'case' ? { reach: .3 * found.reach, aside: 0, shove: { ahead: found.reach, aside: found.aside, away: -k * .05, turn: -k * .14 } } : { reach: found.reach, aside: found.aside });
    const window = [tick(t - BEFORE), tick(t + AFTER)], clear = track => closest(track, others, ...window).gap >= 0;
    // With little room ahead the foot goes up more than forward, and with little
    // behind the other one hardly leans back.
    const one = (a.person.bag ? [0] : [.28, .22, .16, .1, .05, 0]).map(ahead => interrupted(a, t, duration, { react: (state, now) => react({ ...clip, ahead }, startleAt, state, now), ahead })).find(clear);
    const two = one && [1, .6, .25, 0].map(back => interrupted(b, t, duration, { react: (state, now) => react({ ...clip, back }, sorryAt, state, now), ...clip.shove && { shove: now => sorryAt(clip, clamp(now - t, -BEFORE, AFTER)).shove }, back })).find(clear);
    if (!two || !apart(one, two, ...window)) continue;
    Object.assign(clip, { ahead: one.ahead, back: two.back });
    delete one.ahead;
    delete two.back;
    for (const track of [one, two]) track.clips = [...track.clips ?? [], t];
    one.startles = [...a.startles ?? [], clip];
    two.sorry = [...b.sorry ?? [], clip];
    return { ...plan, people: people.map(track => (track === a ? one : track === b ? two : track)), clips: [...plan.clips ?? [], clip] };
  }
  throw RangeError(near ? 'No room for a startled step at any moment' : 'They never stand long and close enough for it. Try a later or an earlier `at`, a longer plan or a smaller `room` for the one behind');
}

// The clip that somebody is in at a second, with how they move for it, or null.
export function clipAt({ startles = [], sorry = [] }, t) {
  for (const [list, moves, part] of [[startles, startleAt, 'front'], [sorry, sorryAt, 'behind']]) for (const clip of list) {
    const time = t - clip.at;
    if (time > -BEFORE && time < AFTER) return { clip, part, time, ...moves(clip, time) };
  }
  return null;
}
