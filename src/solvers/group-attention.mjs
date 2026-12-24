// Who talks, and where everybody looks meanwhile. Planned once from a seed as a
// list of glances for each person, so any second can be asked for in any order.
// The shares and delays come from measurements: docs/groups.md.
import { randomOf } from './conversation-timing.mjs';
import { smoothstep } from './vectors.mjs';

/**
 * A talk among those present: [{ speaker, at, until, addressee }], seconds.
 * `present(t)` lists who can speak then. Without an `addressee` a turn is for
 * everybody.
 */
export function planTurns({ present, duration, seed = 0 }) {
  const random = randomOf(seed, 'turns'), turns = [];
  let t = -.6 - 2 * random(), last = null, before = null;
  while (t < duration) {
    const there = present(Math.max(0, t)), others = there.filter(i => i !== last);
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
    t += long + (random() < .3 ? -.25 * random() : .05 + .45 * random() ** 2);
  }
  return turns;
}

// Somewhere beside the faces, in degrees to the left and down.
const aside = random => ({ yaw: (random() < .5 ? -1 : 1) * (14 + 26 * random()), pitch: random() < .6 ? 8 + 14 * random() : -6 - 8 * random() });

/**
 * Where person `i` looks, as [{ at, to | away }] in order of time: `to` is the
 * index of somebody, `away` a direction beside the faces.
 */
export function planGlances(i, turns, { present, duration, seed = 0, notes = [] }) {
  const random = randomOf(seed, 'glances', i), list = [], look = (at, to) => list.push(typeof to === 'number' ? { at, to } : { at, away: to });
  turns.forEach((turn, k) => {
    const { speaker, at, until = at + 3, addressee } = turn, end = turns[k + 1]?.at ?? until, before = turns[k - 1], there = present(Math.max(0, at)).filter(j => j !== i);
    if (!there.length || !present(Math.max(0, at)).includes(i)) return;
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
      look(Math.max(at + .2, close), addressee ?? turns[k + 1]?.speaker ?? to(there, random));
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
  // What happens around the group takes the eyes for a moment, then they are
  // back where they would have been.
  for (const { at, until, to } of notes) {
    const back = list.filter(g => g.at <= until).sort((a, b) => a.at - b.at).at(-1), kept = list.filter(g => g.at < at || g.at > until);
    list.length = 0;
    list.push(...kept, { at, to }, ...back ? [{ ...back, at: until }] : []);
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
const LEAN = { talk: 2, addressed: 3, others: 0, vary: 8, tilt: 12, long: 1.6 };
export function planLeans(turns, { count, present, duration, seed = 0 }) {
  return Array.from({ length: count }, (_, i) => {
    const random = randomOf(seed, 'leans', i), bell = () => (random() + random() + random() - 1.5) / 1.5, list = [];
    for (let k = 0, at = -3; at < duration;) {
      while (turns[k + 1]?.at <= at + .5) k++;
      const { speaker, addressee } = turns[k] ?? {}, much = speaker === i ? LEAN.talk : addressee === i ? LEAN.addressed : LEAN.others;
      list.push({ at, lean: much + LEAN.vary * bell(), tilt: LEAN.tilt * bell() });
      const next = turns[k + 1]?.at + .2 + 1.6 * random(), sooner = at + 4 + 6 * random();
      at = Math.max(at + 2.5, random() < .7 && next < sooner + 3 ? next : sooner);
    }
    return list;
  });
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
// head does it alone.
export const trunkFor = angle => Math.sign(angle) * .35 * Math.max(0, Math.abs(angle) - 30);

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
