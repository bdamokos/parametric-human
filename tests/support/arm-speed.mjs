import assert from 'node:assert/strict';
import { Vector3 } from 'three';

// A grip can stay exact while the elbow switches sides at a wrist limit.
// Measure the actual elbow over adjacent milliseconds, including the free
// approach. A hand moving at the daily limit of 3 m/s needs about 40 ms
// to stop even at the upper bound here.
export function checkElbows(plan, from = 0, to = plan.duration) {
  const previous = {};
  let speed = 0, acceleration = 0;
  for (let ms = Math.ceil(1000 * from); ms <= Math.floor(1000 * to); ms++) {
    const { arms } = plan.sample(ms / 1000);
    for (const side of ['left', 'right']) {
      if (!arms[side]) continue;
      const { elbow } = arms[side], last = previous[side];
      const velocity = last && new Vector3().subVectors(elbow, last.elbow).multiplyScalar(1000);
      if (velocity) speed = Math.max(speed, velocity.length());
      if (last?.velocity) acceleration = Math.max(acceleration, 1000 * velocity.distanceTo(last.velocity));
      assert.ok(speed <= 3, `${side} elbow moves at ${speed} m/s at ${ms} ms`);
      assert.ok(acceleration <= 80, `${side} elbow accelerates at ${acceleration} m/s² at ${ms} ms`);
      previous[side] = { elbow, velocity };
    }
  }
  return { speed, acceleration };
}

export function checkGripTransitions(plan) {
  const { contact, release, duration } = plan;
  for (const t of [contact, (contact + release) / 2, release]) {
    const time = Math.round(t * 1000) / 1000;
    checkElbows(plan, Math.max(0, time - .003), Math.min(duration, time + .003));
  }
}
