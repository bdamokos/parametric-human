// A laugh that goes round a group. One begins, the others join a moment later,
// one by one, and some only smile. Sources: docs/groups.md.
import { randomOf } from './conversation-timing.mjs';
import { planFacialExpression, sampleFacialExpression } from './facial-expression.mjs';
import { smoothstep } from './vectors.mjs';

// Shared laughs in ten minutes, and seconds until somebody joins in.
const OFTEN = 5, JOIN = .5;

/** Laughs at the end of some turns: [{ by, at, until }], seconds. */
export function planLaughs(turns, { duration, seed = 0 }) {
  const random = randomOf(seed, 'laughs'), list = [];
  let last = 0;
  for (const { speaker, until, aside } of turns) {
    if (aside || until < 1 || until > duration - 3) continue;
    // More likely the longer the last one is ago.
    if (random() < (until - last) * OFTEN / 600) list.push({ by: speaker, at: until - .3 * random(), until: until + 1.2 + 1.6 * random() });
    last = until;
  }
  return list;
}

/** When and how hard each of `count` people laughs: `share` from 0 to 1. */
export function shareLaughs(laughs, { count, present, seed = 0 }) {
  return Array.from({ length: count }, (_, i) => laughs.flatMap(({ by, at, until = at + 2 }, k) => {
    if (!present(at).includes(i)) return [];
    const random = randomOf(seed, 'laugh', i, k), first = by === i, smiles = !first && random() < .2;
    const start = first ? at : at + JOIN * (.4 + 1.2 * random());
    return [{ at: start, until: Math.max(start + .8, until + .8 * (random() - .4)), share: first ? .85 : smiles ? .3 : .5 + .4 * random() }];
  }));
}

// What a laugh adds to the state of a figure, or null. The smile stays longest.
export function createLaughter(list, seed) {
  const plans = list.map((laugh, k) => ({ ...laugh, face: planFacialExpression('belly_laugh', `${seed} laugh ${k}`) }));
  return t => {
    const now = plans.findLast(({ at, until }) => at <= t && t < until + 2.6);
    if (!now) return null;
    const { at, until, share, face } = now, { expressions, breathCue, headNodDeg } = sampleFacialExpression(face, t - at);
    const loud = share * (1 - smoothstep((t - until + .2) / .7)), warm = Math.min(1, 1.3 * share) * (1 - smoothstep((t - until) / 2.6));
    return {
      expressions: Object.fromEntries(Object.entries(expressions).filter(([, x]) => x).map(([key, x]) => [key, x * (/smile/.test(key) ? warm : loud)])),
      breathCue: Object.fromEntries(Object.entries(breathCue).map(([key, x]) => [key, x * loud])),
      nod: headNodDeg * loud, bend: 5 * loud * smoothstep((t - at) / .8),
    };
  };
}
// That on top of what the face does anyway.
export function laughing(state = {}, laugh) {
  if (!laugh) return state;
  const expressions = { ...state.face?.expressions };
  for (const [key, x] of Object.entries(laugh.expressions)) expressions[key] = Math.max(expressions[key] ?? 0, x);
  return { ...state, face: { ...state.face, expressions, breathCue: laugh.breathCue } };
}
