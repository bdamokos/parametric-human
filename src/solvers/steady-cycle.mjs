// One loop from the middle of a walk with an aid, a push or a drive, for a clip
// that plays over and over. After `duration` seconds the person is in the same
// pose again, farther along the route.
export function steadyCycle({ walk, supports, pieces }) {
  let starts;
  if (walk) {
    const [{ side }] = walk.steps;
    starts = walk.steps.filter(step => step.side === side).map(step => step.land);
  } else if (supports) {
    const { count, beat, begin } = supports;
    starts = Array.from({ length: count + 1 }, (_, i) => begin + i * beat);
  } else {
    // The longest stretch straight on.
    const { start, cycle } = pieces.reduce((a, b) => (b.cycle.duration > a.cycle.duration ? b : a));
    starts = cycle.phases.filter(phase => phase.kind === 'push').map(phase => start + phase.start);
  }
  if (starts.length < 4) throw RangeError('Expected a longer route: the steady part needs two whole cycles');
  const i = (starts.length - 1) >> 1;
  return { start: starts[i], duration: starts[i + 1] - starts[i] };
}
