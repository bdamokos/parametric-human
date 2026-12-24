import assert from 'node:assert/strict';
import { Vector3 } from 'three';

// Check the actual skeleton after the pose and both arms have been applied.
// A smooth wrist target can hide an abrupt switch of elbow at a joint limit.
const joints = { upperarm: 'shoulder', lowerarm: 'elbow', hand: 'wrist' };
export function checkElbows(human, plan, from = 0, to = plan.duration) {
  const previous = {};
  let speed = 0, acceleration = 0;
  for (let ms = Math.ceil(1000 * from); ms <= Math.floor(1000 * to); ms++) {
    const { arms } = plan.sample(ms / 1000);
    for (const side of ['left', 'right']) {
      if (!arms[side]) continue;
      for (const [bone, joint] of Object.entries(joints)) {
        const name = bone + '_' + side[0], last = previous[name];
        const point = human.bones[name].getWorldPosition(new Vector3());
        const velocity = last && new Vector3().subVectors(point, last.point).multiplyScalar(1000);
        previous[name] = { point, velocity };
        if (!velocity) continue;
        const rate = velocity.length();
        assert.ok(rate <= 3, `${side} ${joint} moves at ${rate} m/s at ${ms} ms`);
        if (joint !== 'elbow') continue;
        speed = Math.max(speed, rate);
        // Even at 80 m/s², stopping from 3 m/s takes about 40 ms.
        if (last.velocity) acceleration = Math.max(acceleration, 1000 * velocity.distanceTo(last.velocity));
        assert.ok(acceleration <= 80, `${side} elbow accelerates at ${acceleration} m/s² at ${ms} ms`);
      }
    }
  }
  return { speed, acceleration };
}

export function checkGripTransitions(human, plan) {
  const { contact, release, duration } = plan;
  for (const t of [contact, (contact + release) / 2, release]) {
    const time = Math.round(t * 1000) / 1000;
    checkElbows(human, plan, Math.max(0, time - .003), Math.min(duration, time + .003));
  }
  // Chen & Chen, Human Hand: Kinematics, Statics, and Dynamics (2011),
  // p. 9, report Darling's 10 rad/s peak for natural PIP motion. Use
  // that as an animation budget for each control, including the thumb.
  // Sample the delivered hand after blending with the resting posture.
  const changing = plan.fits.some(f => f.spec.style === 'cap' || f.spec.writing);
  for (const [from, to] of [[0, contact], [contact, changing ? release : contact], [release, duration]]) {
    if (to <= from) continue;
    const n = Math.ceil(30 * (to - from)), dt = (to - from) / n;
    let before = plan.sample(from).hands;
    for (let i = 1; i <= n; i++) {
      const time = from + i * dt, after = plan.sample(time).hands;
      for (const side in after) {
        const { values } = after[side];
        for (let j = 0; j < values.length; j++) {
          const speed = Math.abs(values[j] - before[side].values[j]) / dt;
          assert.ok(speed <= 10, `${side} finger control ${j} moves at ${speed} rad/s at ${time} s`);
        }
      }
      before = after;
    }
  }
}
