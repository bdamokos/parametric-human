// Who talks, and where everybody looks meanwhile. Planned once from a seed as a
// list of glances for each person, so any second can be asked for in any order.
// The shares and delays come from measurements: docs/groups.md.
import { habits } from './personal-choices.mjs';
import { randomOf } from './conversation-timing.mjs';
import { smoothstep } from './vectors.mjs';

/**
 * A talk among those present: [{ speaker, at, until, addressee }], seconds.
 * `present(t)` lists who can speak then. Without an `addressee` a turn is for
 * everybody. Among four or more, two neighbours sometimes talk beside the others
 * for a while. Their turns have `aside: true`. `place(i, t)` is where one stands.
 */
export function planTurns({ present, place, duration, seed = 0 }) {
  const random = randomOf(seed, 'turns'), beside = randomOf(seed, 'asides'), turns = [];
  let t = -.6 - 2 * random(), last = null, before = null, apart = { until: 0, who: [] };
  while (t < duration) {
    const there = present(Math.max(0, t)).filter(i => t > apart.until || !apart.who.includes(i)), others = there.filter(i => i !== last);
    if (!others.length) {
      last = null;
      t += 1;
      continue;
    }
    // The one who spoke before the last one often comes back.
    const speaker = others.includes(before) && random() < (others.length > 1 ? .45 : 1) ? before : others[Math.floor(random() * others.length)];
    const u = random(), long = u < .3 ? .7 + 1.1 * random() : u < .82 ? 1.8 + 3.2 * random() : 5 + 6 * random();
    const listeners = there.filter(i => i !== speaker), addressee = listeners.length < 2 ? listeners[0] : random() < .5 ? listeners.includes(last) && random() < .7 ? last : listeners[Math.floor(random() * listeners.length)] : undefined;
    turns.push({ speaker, at: t, until: t + long, ...addressee !== undefined && { addressee } });
    [before, last] = [last, speaker];
    if (listeners.length > 2 && t > apart.until + 6 && beside() < ASIDE.chance * (listeners.length - 1)) {
      const at = t + .3 + 1.2 * beside(), until = at + 5 + 8 * beside(), who = neighbours(listeners.filter(i => i !== addressee && present(until + 1).includes(i)), i => place(i, at), beside);
      if (who) turns.push(...exchange(who, at, (apart = { until, who }).until, beside));
    }
    t += long + (random() < .3 ? -.25 * random() : .05 + .45 * random() ** 2);
  }
  return turns.sort((a, b) => a.at - b.at);
}

// Two who stand side by side, or null.
const ASIDE = { chance: .06, reach: 1.1, trunk: .5, gap: 3 };
function neighbours(list, place, random) {
  const pairs = list.flatMap((a, k) => list.slice(k + 1).map(b => ({ who: random() < .5 ? [a, b] : [b, a], far: Math.hypot(place(a).x - place(b).x, place(a).z - place(b).z) }))).filter(({ far }) => far < ASIDE.reach);
  return pairs.length ? to(pairs, random).who : null;
}
// A few short turns between the two.
function exchange([a, b], at, until, random) {
  const turns = [];
  for (let t = at, [speaker, addressee] = [a, b]; t < until; [speaker, addressee] = [addressee, speaker]) {
    const end = Math.min(until, t + .8 + 2.4 * random());
    turns.push({ speaker, addressee, at: t, until: end, aside: true });
    t = end + .1 + .3 * random();
  }
  return turns;
}

/** When two of them talk beside the others, as [{ at, until, who }]. */
export function asidesOf(turns) {
  const list = [];
  for (const { speaker, addressee, at, until = at + 3, aside } of turns) if (aside) {
    const known = list.findLast(({ who }) => who.includes(speaker) && who.includes(addressee));
    if (known && at < known.until + ASIDE.gap) known.until = Math.max(known.until, until);
    else list.push({ at, until, who: [speaker, addressee] });
  }
  return list;
}
// Those who talk with person `i` at a second, themselves among them.
export function company(asides, i, t, present) {
  const now = asides.filter(({ at, until }) => at <= t && t < until);
  return now.find(({ who }) => who.includes(i))?.who ?? present(t).filter(j => !now.some(({ who }) => who.includes(j)));
}
// The turns that person `i` follows: while two talk aside, theirs alone. Then
// they come back to whoever speaks to all.
export function followed(turns, asides, i) {
  const mine = asides.filter(({ who }) => who.includes(i)), within = t => mine.find(({ at, until }) => at <= t && t < until);
  return turns.flatMap(turn => {
    if (turn.aside) return [turn.speaker, turn.addressee].includes(i) ? [turn] : [];
    const busy = within(turn.at), back = busy ?? mine.find(({ at }) => at > turn.at && at < turn.until), rest = back && turn.speaker !== i && back.until + 1 < turn.until ? [{ ...turn, at: back.until + .2 }] : [];
    return busy ? rest : [turn, ...rest];
  }).sort((a, b) => a.at - b.at);
}

// Somewhere beside the faces, in degrees to the left and down.
const aside = random => ({ yaw: (random() < .5 ? -1 : 1) * (14 + 26 * random()), pitch: random() < .6 ? 8 + 14 * random() : -6 - 8 * random() });

/**
 * Where person `i` looks, as [{ at, to | away }] in order of time: `to` is the
 * index of somebody, `away` a direction beside the faces.
 */
export function planGlances(i, turns, { present, duration, seed = 0, notes = [] }) {
  const random = randomOf(seed, 'glances', i), list = [];
  let near = false;
  const look = (at, to) => list.push(typeof to === 'number' ? { at, to, ...near && { near } } : { at, away: to });
  turns.forEach((turn, k) => {
    const { speaker, at, until = at + 3, addressee } = turn, end = Math.min(until + .5, turns[k + 1]?.at ?? until), before = turns[k - 1], there = present(Math.max(0, at)).filter(j => j !== i);
    if (!there.length || !present(Math.max(0, at)).includes(i)) return;
    near = !!turn.aside;
    if (speaker === i) {
      // Many look away as they start, and come back to a face before they end.
      let t = at - .1;
      if (random() < .6 && until - at > 1.2) {
        look(t, aside(random));
        t += .5 + .9 * random();
      }
      const close = until - .4 - .6 * random();
      let face = addressee ?? before?.speaker;
      while (t < close) {
        // One person in most looks, or everybody in turn.
        const to = addressee !== undefined ? random() < .78 ? addressee : there[Math.floor(random() * there.length)] : there.includes(face) ? face : there[0];
        look(t, to);
        t += .7 + 1.1 * random();
        if (t < close && random() < (addressee !== undefined ? .95 : .7)) {
          look(t, aside(random));
          t += .9 + 1.7 * random();
        }
        if (there.length > 1) face = there.filter(j => j !== to)[Math.floor(random() * (there.length - 1))];
      }
      look(Math.max(at + .2, close), addressee ?? there.find(j => j === turns[k + 1]?.speaker) ?? to(there, random));
      return;
    }
    // Listeners turn to the next speaker around the end of the turn before,
    // most of them just before it, some a second after.
    const over = before ? Math.min(before.until ?? at, at) : at;
    let t = random() < .6 ? over - .55 * random() ** 1.6 : at + .05 + 1.1 * random() ** 1.5;
    if (until - at < .9 && random() < .45) return;
    while (t < end - .5) {
      look(t, speaker);
      t += (there.length > 1 ? 1 : 1.4) + (there.length > 1 ? 2.4 : 3.2) * random();
      if (t > end - .7) break;
      if (there.length > 1 && random() < .3) {
        const other = to(there.filter(j => j !== speaker), random);
        look(t, addressee !== undefined && addressee !== i && random() < .6 ? addressee : other);
      } else look(t, aside(random));
      t += (there.length > 1 ? .8 : .7) + 1.6 * random();
    }
  });
  // In a pause, look across the ring or down and back, even after the
  // final turn. Build these separately so the next speaker still gets the
  // same response, however long the pause.
  const quiet = habits(seed, 'pause ' + i);
  let start = 0;
  near = false;
  for (const turn of [...turns, { at: duration, until: duration }]) {
    let last = list.findLast(g => g.at <= start)?.to;
    for (let t = start + (start ? 1.6 + quiet() : 0); t < turn.at - 1.1; t += 2.3 + 2.8 * quiet()) {
      const here = present(t), others = here.filter(j => j !== i);
      if (!here.includes(i) || !others.length) continue;
      const across = others.filter(j => j !== last);
      look(t, !across.length || last != null && quiet() < .5 ? aside(quiet) : to(across, quiet));
      last = list.at(-1).to;
    }
    start = Math.max(start, turn.until ?? turn.at + 3);
  }
  // What happens around the group takes the eyes for a moment, then they are
  // back where they would have been.
  for (const { at, until, to } of notes) {
    const back = list.filter(g => g.at <= until).sort((a, b) => a.at - b.at).at(-1), kept = list.filter(g => g.at < at || g.at > until);
    list.length = 0;
    list.push(...kept, { at, to });
    if (back && (back.to == null || present(until).includes(back.to))) list.push({ ...back, at: until });
    else look(until, aside(quiet));
  }
  list.sort((a, b) => a.at - b.at);
  return list.filter((g, k) => g.at < duration + 1 && !(k && list[k - 1].to !== undefined && list[k - 1].to === g.to));
}

// A new turn often starts with the weight on the other leg, and now and then
// those who see it do the same a little later, never more than half of them.
// For each person a list of [{ at, until }] on the other leg.
const SHIFT = { chance: .27, long: 2.5, spreads: .4 };
export function planShifts(turns, { count, present, duration, seed = 0 }) {
  const random = randomOf(seed, 'shifts'), shifts = Array.from({ length: count }, () => []);
  const change = (i, at) => at < duration && (shifts[i].at(-1)?.until ?? -Infinity) + SHIFT.long < at && shifts[i].push({ at, until: at + 9 + 12 * random() });
  for (const { speaker, at } of turns) {
    if (at < 0 || random() > SHIFT.chance || !change(speaker, at - .5 + random()) || random() > SHIFT.spreads) continue;
    const others = present(at).filter(i => i !== speaker).sort(() => random() - .5);
    let t = at;
    for (const i of others.slice(0, Math.ceil(others.length / 2 * random()))) change(i, t += .9 + 1.8 * random());
  }
  return shifts;
}
// How much of the weight a shift has moved by now, from 0 to 1.
export const shifted = ({ at, until }, t) => smoothstep((t - at) / SHIFT.long) - smoothstep((t - until) / SHIFT.long);

// Nobody listens like a statue. Around a new turn, and in between when one is
// long, people lean in or back a little and hold the head another way, each at
// their own moment. For each person a list of [{ at, lean, tilt }], degrees
// forward and to the left shoulder.
const LEAN = { talk: 1, addressed: 2, aside: 4, others: 0, vary: 5, tilt: 12, long: 1.6 };
export function planLeans(turns, { asides = [], count, duration, seed = 0 }) {
  return Array.from({ length: count }, (_, i) => planLean(followed(turns, asides, i), i));
  function planLean(turns, i) {
    const random = randomOf(seed, 'leans', i), bell = () => (random() + random() + random() - 1.5) / 1.5, list = [];
    for (let k = 0, at = -3; at < duration;) {
      while (turns[k + 1]?.at <= at + .5) k++;
      const { speaker, addressee, aside } = turns[k] ?? {}, much = aside ? LEAN.aside : speaker === i ? LEAN.talk : addressee === i ? LEAN.addressed : LEAN.others;
      list.push({ at, lean: much + LEAN.vary * bell(), tilt: LEAN.tilt * bell() });
      const next = turns[k + 1]?.at + .2 + 1.6 * random(), sooner = at + 4 + 6 * random();
      at = Math.max(at + 2.5, random() < .7 && next < sooner + 3 ? next : sooner);
    }
    return list;
  }
}
export const leaning = (list, t) => follow(list, t, { lag: 0, long: () => LEAN.long, value: ({ lean, tilt }) => [lean, tilt] });

const to = (list, random) => list[Math.floor(random() * list.length)];

// A calm turn of the head by `angle` degrees takes this many seconds, and the
// eyes arrive long before it.
export const HEAD = angle => .25 + .008 * Math.abs(angle);
export const EYES = angle => .03 + .0022 * Math.abs(angle);
// The head starts a little after the eyes, the trunk after the head.
export const LAG = { eyes: 0, head: .055, trunk: .25 };
// The part of a look aside that the head takes. The eyes do the rest.
export const HEAD_SHARE = .69;

// How far the trunk turns with a look at `angle` degrees. Up to 30 degrees the
// head does it alone. For a talk aside the shoulders turn to the other, while the
// feet stay with the group.
export const trunkFor = (angle, near) => near ? ASIDE.trunk * angle : Math.sign(angle) * .35 * Math.max(0, Math.abs(angle) - 30);
// Whoever looks down at somebody who sits or is small bends to them a little.
export const bowFor = angle => Math.min(6, .3 * Math.max(0, angle - 6));

/**
 * Follow a list of goals: each takes over from the last from `goal.at + lag` on,
 * within `goal.long` seconds. `value(goal)` may change as people move.
 */
export function follow(goals, t, { lag, long, value }) {
  let k = goals.length - 1;
  while (k > 0 && goals[k].at + lag > t) k--;
  // Whatever began this long ago has arrived.
  let first = k;
  while (first > 0 && t - goals[first].at - lag < 3) first--;
  let out = null;
  for (let j = first; j <= k; j++) {
    const v = value(goals[j]), u = smoothstep((t - goals[j].at - lag) / long(goals[j]));
    out = out === null ? v : v.map((x, n) => out[n] + (x - out[n]) * u);
  }
  return out;
}

// As someone approaches, one person meets their eye and welcomes them.
// Someone leaving takes the initiative instead. Schedule both halves against
// the actual walk, which may have had to wait for room.
export function greetings({ people, present, duration }, notes, seen, facing) {
  const responses = notes.map(() => []);
  // The first sign that somebody is welcome, from afar.
  for (const { who, to, at } of seen) if (at >= 0 && at < duration) responses[who].push({ kind: 'notice', to, at, until: at + .62, depth: 8 });
  function exchange(i, at, kind) {
    if (at < 0 || at >= duration) return;
    const partners = present(at).filter(j => j !== i);
    const cost = j => Math.abs(facing(j, i, at)) + Math.abs(facing(i, j, at));
    const other = partners.sort((a, b) => cost(a) - cost(b))[0];
    if (other === undefined) return;
    const [first, next] = kind === 'hello' ? [other, i] : [i, other];
    for (const who of [first, next]) {
      const to = who === first ? next : first, start = who === first ? at : at + .39;
      notes[who].push({ at: Math.max(0, at - .85), until: at + 1.4, to });
      responses[who].push({ kind, to, at: start, until: start + .78, depth: who === first ? 13 : 10 });
    }
  }
  people.slice(0, notes.length).forEach(({ joined, left, from }, i) => {
    if (joined !== undefined) exchange(i, Math.max(from, joined + .18), 'hello');
    if (left !== undefined) exchange(i, Math.max(from, left - 1.9), 'goodbye');
  });
  return responses;
}

// Answer with a small dip and a slower recovery. A listener needs a whole
// glance on the speaker for it, with no words of their own or laugh over it.
export function listenerNods({ turns, glances, laughs, responses, present, duration, seed }) {
  glances.forEach((looks, i) => {
    const random = habits(seed, 'listener ' + i), list = responses[i];
    looks.forEach(({ at, to }, k) => {
      if (to == null) return;
      const end = looks[k + 1]?.at ?? duration;
      for (let t = Math.max(0, at) + .75 + random(); t < end - .75; t += 3 + random() * 4) {
        const here = present(t), turn = turns.find(q => q.speaker === to && q.at < t && q.until > t);
        if (!turn || !here.includes(i) || !here.includes(to) || (turn.aside && turn.addressee !== i)) continue;
        if (random() > (turn.addressee === i ? .85 : .46)) continue;
        if (turns.some(q => q.speaker === i && q.at < t + .75 && q.until > t - .2)
          || laughs[i].some(q => q.at < t + .75 && q.until > t - .5)
          || list.some(q => q.at < t + 2 && q.until > t - 2)) continue;
        list.push({ kind: 'listen', to, at: t, until: t + .52 + .2 * random(), depth: 6 + 4 * random() });
      }
    });
    list.sort((a, b) => a.at - b.at);
  });
}

export function responseAt(list, t) {
  const cue = list.findLast(({ at, until }) => at <= t && t < until);
  if (!cue) return 0;
  const u = (t - cue.at) / (cue.until - cue.at);
  return cue.depth * (smoothstep(u / .39) - smoothstep((u - .39) / .61));
}
