// Where a diner looks between mouthfuls: up across the table, to one side,
// back to the plate. The eyes jump first, the head follows part of the way.
import { draw, keyOf } from '../shared/seeded.mjs';

const HEAD = { yaw: .5, pitch: .6 };

// A stop is a time and a direction from straight ahead, in degrees: yaw to
// the left, pitch down.
export function regard(stops, ease) {
  const along = (axis, t, delay, seconds) => stops.reduce((value, stop, i) =>
    value + (stop[axis] - (stops[i - 1]?.[axis] ?? stop[axis])) * ease((t - stop.at - delay) / seconds), stops[0][axis]);
  return t => {
    const head = {}, eyes = {};
    for (const axis of ['yaw', 'pitch']) {
      head[axis] = HEAD[axis] * along(axis, t, .07, .55);
      eyes[axis] = along(axis, t, 0, .10) - head[axis];
    }
    return { head, eyes };
  };
}

// `spans` lists when the eyes are off the plate, one [from, to] per mouthful.
export function wandering(seed, spans, ease) {
  const key = keyOf(seed, 71), pick = (slot, low, high) => low + (high - low) * draw(key, slot);
  let side = pick(0, 0, 1) < .5 ? -1 : 1, slot = 10;
  const stops = [];
  for (const [i, [from, to]] of spans.entries()) {
    // Across the table, to one side, and in every other round back to what is
    // left on the plate.
    const places = [() => [side * pick(slot + 1, 1, 7), pick(slot + 2, 1, 6)], () => [-side * pick(slot + 1, 13, 24), pick(slot + 2, 2, 9)],
      () => i % 2 ? [side * 3, pick(slot + 2, 24, 30)] : [side * pick(slot + 1, 5, 12), pick(slot + 2, 4, 13)]];
    for (let at = from, k = i % 2; at === from || at < to - .7; at += pick(slot, 1.2, 2.3), k++, slot += 4) {
      const [yaw, pitch] = places[k % 3]();
      stops.push({ at, yaw, pitch });
      if (k % 3 === 2) side = -side;
    }
  }
  return regard(stops, ease);
}

// Nobody sits quite still. Slow and unrelated swings of the trunk, in degrees.
export const shifting = t => ({ lean: .7 * Math.sin(.61 * t + .4) + .4 * Math.sin(1.37 * t + 2), side: .9 * Math.sin(.47 * t + 1.9) + .4 * Math.sin(1.09 * t),
  twist: .9 * Math.sin(.53 * t + 4.1) + .5 * Math.sin(.97 * t + 1) });
