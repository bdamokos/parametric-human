import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { groundStairs, planFootsteps } from 'parametric-human/solvers';
import { evaluateBalanceRecovery, planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human;
const at = name => human.bones[name].getWorldPosition(new Vector3());
const grounds = { up: groundStairs({ rise: .17, run: .29, count: 9, start: 1.6 }), down: groundStairs({ rise: -.17, run: .29, count: 9, start: 1.6 }), kerb: groundStairs({ rise: .13, run: 3, count: 1, start: 3.1 }), 'kerb beside': x => x > .35 ? -.13 : 0 };
const routes = Object.fromEntries(Object.entries(grounds).map(([name, ground]) => [name, planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, seed: 3, ground })]));
const shoves = { ahead: { z: 120 }, back: { z: -100 }, aside: { x: 120 } };

// The fault: a catching step lands in a riser, half over an edge, or hangs in the air beside the stairs.
test('on stairs and beside a kerb the feet that catch a shove or a trip land on a tread', () => {
  for (const [name, route] of Object.entries(routes)) for (const event of [{ type: 'trip' }, ...Object.values(shoves).map(force => ({ type: 'push', force }))]) for (const t of [2.4, 2.9]) {
    const plan = planBalanceRecovery({ skeleton, route, events: [{ ...event, at: t }] }), said = `${name}, ${JSON.stringify(event)} at ${t}: `, last = {};
    for (let s = t; s < t + 3; s += 1 / 30) {
      const { planted, pelvis } = evaluateBalanceRecovery(skeleton, plan, s); human.root.updateMatrixWorld(true);
      for (const side of ['left', 'right']) {
        const ball = at('ball_' + side[0]), up = ball.y - route.ground.height(ball.x, ball.z);
        assert.ok(up > -.005, `${said}the ${side} foot is ${-up} m in the ground after ${(s - t).toFixed(2)} s`);
        // Going down, the ball of the foot reaches over the edge of a stair of 17 cm.
        if (planted[side] && last[side]) { assert.ok(up < .23, `${said}the ${side} foot stands ${up} m above the ground after ${(s - t).toFixed(2)} s`); assert.ok(Math.hypot(ball.x - last[side].x, ball.z - last[side].z) < .02, `${said}the ${side} foot slides after ${(s - t).toFixed(2)} s`); }
        last[side] = planted[side] ? ball : null;
      }
      // Nor do the hips fall as if there were no legs under them.
      if (last.hips !== undefined) assert.ok(Math.abs(pelvis.y - last.hips) * 30 < 2.6, `${said}the hips move by ${Math.abs(pelvis.y - last.hips) * 30} m/s`);
      last.hips = pelvis.y;
    }
  }
});

test('a heel that slips over the edge of a stair is a fall, and going up the next stair stops it', () => {
  const slip = name => planBalanceRecovery({ skeleton, route: routes[name], events: [{ type: 'slip', at: 2.4 }] });
  assert.throws(() => slip('down'), error => error instanceof RangeError && error.fall.at > 2.4 && error.fall.event === 0);
  assert.ok(slip('up').events[0].slid < .1);
});
