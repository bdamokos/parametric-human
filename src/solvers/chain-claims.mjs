// Who gets a hand when two tasks want it. Settled once, before any pose, in
// a fixed order: priority, then a later start, then the other hand, then a
// refusal that says why. No task is ever given half a hand. Seconds.

const HANDS = ['right', 'left'];
const other = hand => hand === 'left' ? 'right' : 'left';
const seconds = value => value.toFixed(1) + ' s';

// The hands a task may use, in the order it tries them, and whether it has
// no preference between them.
function choices(hand) {
  if (hand === 'either') return { hands: HANDS, free: true };
  const hands = Array.isArray(hand) ? hand : [hand];
  if (!hands.length || hands.some(side => !HANDS.includes(side)) || new Set(hands).size !== hands.length)
    throw new RangeError('Expected hand left, right, either, or both in the order to try them');
  return { hands, free: false };
}

/**
 * `tasks` are `{ id, hand, start, end, priority = 0, wait = 0 }`. `taken` are
 * the spans that solvers already own: `{ hand, from, to, by }`. Returns
 * `placed`, each task with its `hand`, `start`, `end` and an `outcome` of
 * 'as asked', 'later', 'other hand' or 'other hand, later', and `refused`,
 * each with the `reason`.
 */
export function settleHands(tasks, taken = []) {
  const spans = { left: [], right: [] };
  for (const { hand, from, to = Infinity, by } of taken) spans[hand].push({ from, to, by });
  const order = tasks.map((task, index) => ({ task, index, ...choices(task.hand) }))
    .sort((a, b) => (b.task.priority ?? 0) - (a.task.priority ?? 0) || a.task.start - b.task.start || a.index - b.index);
  const placed = [], refused = [];
  // What stands in the way of a span on a hand, the one that ends last first.
  const blocking = (hand, from, to) => spans[hand].filter(span => span.from < to - 1e-9 && span.to > from + 1e-9).sort((a, b) => b.to - a.to);
  // The first moment from `start` on at which the hand is free for `length`.
  function freeFrom(hand, start, length) {
    let from = start;
    for (let i = 0; i <= spans[hand].length; i++) {
      const [last] = blocking(hand, from, from + length);
      if (!last) return from;
      from = last.to;
    }
    return Infinity;
  }
  for (const { task, index, hands, free } of order) {
    const { start, end, wait = 0 } = task, length = end - start;
    if (!(length > 0) || !Number.isFinite(start) || !(wait >= 0)) throw new RangeError('Expected a start, a later end and a wait of zero or more for the hand task ' + (task.id ?? index + 1));
    const clear = hand => !blocking(hand, start, end).length;
    const waited = hand => {
      const from = freeFrom(hand, start, length);
      return from <= start + wait + 1e-9 ? from : Infinity;
    };
    let choice;
    const take = (hand, from, outcome) => { choice ??= Number.isFinite(from) ? { hand, start: from, end: from + length, delay: from - start, outcome } : undefined; };
    if (free) {
      // Somebody with no preference uses a hand that is free now, else the one that is free first.
      for (const hand of hands) if (clear(hand)) take(hand, start, 'as asked');
      const [first] = hands.map((hand, k) => ({ hand, k, from: waited(hand) })).sort((a, b) => a.from - b.from || a.k - b.k);
      take(first.hand, first.from, 'later');
    } else hands.forEach((hand, k) => {
      if (clear(hand)) take(hand, start, k ? 'other hand' : 'as asked');
      take(hand, waited(hand), k ? 'other hand, later' : 'later');
    });
    if (choice) {
      spans[choice.hand].push({ from: choice.start, to: choice.end, by: task.id ?? 'task ' + (index + 1) });
      placed.push({ task, index, ...choice });
      continue;
    }
    const why = hands.map(hand => {
      const [last] = blocking(hand, start, end), free = freeFrom(hand, start, length);
      return 'the ' + hand + ' hand has "' + last.by + '"' + (free === Infinity ? ' to the end' : ' until ' + seconds(free));
    });
    if (hands.length === 1) why.push('it may not use the ' + other(hands[0]) + ' hand');
    refused.push({ task, index, reason: why.join(', ') + (wait ? '; it may wait ' + seconds(wait) : '; it may not wait') });
  }
  const byIndex = (a, b) => a.index - b.index;
  return { placed: placed.sort(byIndex), refused: refused.sort(byIndex) };
}
