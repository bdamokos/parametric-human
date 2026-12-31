// The line of a lead between the hand and the collar.
import { Vector3 } from 'three';

// The sag is chosen for the length of the polyline the viewer draws.
// Once it reaches the floor, leave excess line there as slack.
export function drape(start, end, length, floor) {
  const count = 24, line = Array.from({ length: count + 1 }, () => new Vector3());
  function place(drop) {
    let used = 0;
    for (let i = 0; i <= count; i++) {
      const t = i / count, p = line[i].lerpVectors(start, end, t);
      p.y = Math.max(floor, p.y - drop * 4 * t * (1 - t));
      if (i) used += p.distanceTo(line[i - 1]);
    }
    return used;
  }
  let lo = 0, hi = length;
  if (start.distanceTo(end) < length) {
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (place(mid) < length) lo = mid;
      else hi = mid;
    }
  }
  const used = place(lo);
  return { line, slack: Math.max(0, length - used), extension: Math.max(0, used - length) };
}
