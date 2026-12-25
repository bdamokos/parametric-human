// Movements that try the physics of hair, as steps of [seconds since the last frame, pose].

// Quick turns, a nod, a twist and a shrug, with uneven frame times.
export function* turning(seconds = 3) {
  const steps = [1 / 60, 1 / 60, 1 / 144, 1 / 30, 0, 1 / 60, 1 / 24, 1 / 90];
  for (let t = 0, i = 0; t < seconds; t += steps[i++ % steps.length]) {
    const yaw = 62 * Math.sin(5 * t) * (t < 2), pitch = 24 * Math.sin(3.1 * t);
    const lift = { raise: 40 + 40 * Math.sin(2 * t), abduct: 20 };
    yield [steps[i % steps.length], { joints: { head: { yaw, pitch }, spine: { twist: 18 * Math.sin(4 * t), lean: 8 * Math.sin(1.7 * t) }, shoulder_l: lift } }];
  }
}

// Turns, tilts, nods and a shrug, with uneven frame times.
export function* shrugging(seconds = 2.5) {
  const steps = [1 / 60, 1 / 60, 1 / 144, 1 / 30, 1 / 60, 1 / 24, 1 / 90, 1 / 60];
  for (let t = 0, i = 0; t < seconds; t += steps[i++ % steps.length]) {
    const shrug = { raise: 18 + 18 * Math.sin(2.3 * t), abduct: 12 };
    yield [steps[i % steps.length], {
      joints: {
        head: { yaw: 60 * Math.sin(3.4 * t), pitch: 22 * Math.sin(2.1 * t), tilt: 12 * Math.sin(1.6 * t) },
        neck: { pitch: 5 * Math.sin(2.1 * t) },
        spine: { twist: 12 * Math.sin(2.7 * t) },
        shoulder_l: shrug, shoulder_r: shrug,
      },
    }];
  }
}
