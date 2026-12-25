// Where hands rest between gestures. Standing people let them hang or lay one in
// the other below the belt. Seated ones lay a hand on each thigh, or one hand on
// a thigh and the other on its back.
//
// A rest is { over, l, r }. `over` names the upper hand while they lie together
// and is null while they are apart. Then l and r, 0 or 1, tell in which of two
// places each of them is.
import { conversationEase, randomOf } from './conversation-timing.mjs';

const other = side => side === 'l' ? 'r' : 'l';

/** How far the hands lie together, 0 to 1. */
export function restShare(person, t) {
  const { rests } = person, i = rests.findLastIndex(({ from }) => from <= t), now = rests[i];
  if (!now) return +!!person.rest.over;
  const before = +!!(rests[i - 1] ?? person.rest).over;
  return before + (!!now.over - before) * conversationEase((t - now.from) / (now.to - now.from));
}

/** The first rest. Somebody with a full hand keeps the other one apart from it. */
export function firstRest(rest, occupied, random) {
  const folds = random() < .41, over = random() < .5 ? 'l' : 'r', place = Number(random() < .5);
  return { over: !occupied.length && (rest === undefined ? folds : rest === 'clasped') ? over : null, l: place, r: 1 - place };
}

/** The rests of one person, in the order in which they come. `others` have theirs already. */
export function createRests(person, others, seed) {
  const { rests } = person, gathers = .6 + .25 * randomOf(seed, person.id, 'rests')();
  // The last rest in which both hands were down.
  let last = person.rest;
  // Two people who stand with folded hands would look like a mirror.
  const folded = t => others.some(who => [0, 2, 4, 6].some(later => restShare(who, t + later) > .5)), beside = person.seated ? .12 : 0, busy = t => others.some(who => who.rests.some(({ from }) => Math.abs(from - t) < 2.6));
  const upper = random => last.over ? other(last.over) : random() < .5 ? 'l' : 'r';
  return {
    get now() { return rests.at(-1) ?? person.rest; },
    // Never two alike in a row, and seldom folded hands beside other folded hands.
    // `up` lists the hands that come down, `ready` those that could join them.
    next(t, up, ready, random) {
      const { now } = this, both = person.occupied.length ? false : ['l', 'r'].every(side => up.includes(side) || ready.includes(side));
      if (both && random() < (last.over ? .15 : folded(t + 1) ? beside : gathers)) return { ...now, over: upper(random) };
      return { over: null, ...Object.fromEntries(['l', 'r'].map(side => [side, up.includes(side) ? 1 - now[side] : now[side]])) };
    },
    // Another rest without a gesture in between, and the hands it takes. Null
    // while somebody else changes theirs.
    shift(t, random) {
      const { now } = this, turn = random();
      if (busy(t + .8)) return null;
      const side = random() < .5 ? 'l' : 'r', fold = !now.over && !person.occupied.length && random() < (folded(t + 1) ? beside : .6);
      if (now.over || fold) return { ...now, over: fold ? upper(random) : null, ...!fold && turn < .5 && { l: now.r, r: now.l }, sides: ['l', 'r'] };
      // Arms that hang have no other place nearby.
      const alone = person.occupied.length ? other(person.occupied[0]) : side;
      return person.seated && person.occupied.length < 2 ? { ...now, [alone]: 1 - now[alone], sides: [alone] } : null;
    },
    // Both hands are up at `at`, and down at `to`.
    change({ over, l, r }, at, to) {
      last = { over, l, r };
      rests.push({ at, from: at, to, ...last });
    },
    // Hands that lay together have come up.
    part(at) {
      const { l, r } = this.now;
      rests.push({ at, from: at - .5, to: at, over: null, l, r });
    },
  };
}
