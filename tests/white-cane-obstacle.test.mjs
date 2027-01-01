import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Ray, Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { createWhiteCane } from '../src/props/white-cane.mjs';
import { createCaneWalk } from '../src/solvers/white-cane.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// A room of boxes [name, x, y, z, width, height, depth], and what the line between two points meets first.
const room = (...things) => {
  const boxes = things.map(([thing, x, y, z, ...size]) => ({ thing, box: new Box3().setFromCenterAndSize(new Vector3(x, y, z), new Vector3(...size)) }));
  return (from, to) => {
    const way = to.clone().sub(from), far = way.length(), ray = new Ray(from, way.normalize());
    let first = null;
    for (const { thing, box } of boxes) {
      const point = ray.intersectBox(box, new Vector3()), distance = point?.distanceTo(from);
      if (!(distance <= far) || distance >= first?.distance) continue;
      const middle = box.getCenter(new Vector3()), half = box.getSize(new Vector3()).multiplyScalar(.5), off = point.clone().sub(middle).divide(half);
      const axis = ['x', 'y', 'z'].reduce((a, b) => Math.abs(off[b]) > Math.abs(off[a]) ? b : a);
      first = { thing, distance, point, normal: new Vector3().setComponent('xyz'.indexOf(axis), Math.sign(off[axis])) };
    }
    return first;
  };
};
const wall = ['wall', 0, 1.2, 3.1, 3, 2.4, .2];
const human = assembleHuman(syntheticHuman({ family: 'male' }), { level: 'live', wardrobe: ['basic_top', 'trousers', 'shoes'] });
test.after(() => human.dispose());
function walkIn(t, obstacle, options) {
  const walk = createCaneWalk(human, { createProp: createWhiteCane, speed: 1.1, targetPos: { x: 0, z: 5 }, obstacle, ...options });
  t.after(() => walk.dispose());
  return walk;
}
const rolling = { technique: 'constant-contact', cane: { variant: 'folding', tip: 'roller' } };
// Moves the whole cane by a few millimetres, as a shaft that rests on something touches it.
function clear(obstacle, { grip, tipCenter }, slack = .008) {
  return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, z]) => {
    const aside = new Vector3(x, 0, z).multiplyScalar(slack);
    return !obstacle(grip.clone().add(aside), tipCenter.clone().add(aside));
  });
}

test('the cane stops at a wall, a post, a tapping rail and a plinth, and so does the walker', t => {
  // Without this the tip sweeps through things, the tap comes from nowhere or the body follows the cane into the wall.
  for (const [thing, on, options, ...things] of [
    ['wall', 'tip', {}, wall],
    ['post', 'tip', { side: 'left', stopAtObstacle: .28 }, ['post', -.1, .6, 2.6, .1, 1.2, .1]],
    ['rail', 'shaft', rolling, ['rail', 0, .17, 2.7, 1.6, .05, .05], ['screen', 0, 1, 3, 1.6, .5, .5]],
    ['plinth', 'tip', {}, ['top', 0, .86, 2.95, 1.6, .08, .8], ['plinth', 0, .41, 3.05, 1.4, .82, .5]],
    ['edge', 'shaft', rolling, ['edge', 0, .7, 3, 1.6, .04, 1]],
  ]) {
    const obstacle = room(...things), walk = walkIn(t, obstacle, options), front = Math.min(...things.map(([, , , z, , , depth]) => z - depth / 2));
    const event = walk.events.at(-1), tap = walk.taps.at(-1);
    assert.equal(event.kind, 'obstacle', thing);
    assert.equal(event.hit.thing, thing);
    assert.equal(tap.hit.thing, thing);
    assert.equal(tap.on, on, thing);
    assert.ok(Math.abs(obstacle(tap.point.clone().addScaledVector(tap.normal, .01), tap.point.clone().addScaledVector(tap.normal, -.01)).point.distanceTo(tap.point)) < 1e-6, thing + ': the tap lies on the thing');
    assert.ok(Math.abs(tap.height - tap.point.y) < 1e-9);
    assert.ok(event.found < event.pause - .3 && event.pause < walk.duration);
    const touched = walk.sample(event.found), stood = walk.sample(event.pause), last = walk.sample(walk.duration);
    assert.equal(touched.touch, tap);
    assert.ok(touched.tip.distanceTo(tap.point.clone().setY(touched.tip.y)) < (on === 'tip' ? .05 : 1), thing + ': the tip is where the tap is');
    const left = front - stood.pelvis.z;
    assert.ok(left > .2 && left < .95, `${thing}: the hips stop ${left} m before it`);
    assert.ok(stood.pelvis.distanceTo(last.pelvis) < .02, 'stands still at the end');
    for (const foot of [last.feet.left, last.feet.right]) assert.ok(foot.planted);
    let before;
    for (let time = 0; time <= walk.duration; time += 1 / 60) {
      const now = walk.sample(time);
      assert.ok(clear(obstacle, now), `${thing}: the cane goes through it at ${time}`);
      assert.ok(now.arm.positionError < .002, `${thing}: the hand leaves the cane at ${time}`);
      if (before) assert.ok(now.tip.distanceTo(before) < .075, `${thing}: the tip jumps ${now.tip.distanceTo(before)} m at ${time}`);
      before = now.tip;
    }
  }
});

test('a narrow post that two sweeps would pass on either side still stops the walker', t => {
  // Without this somebody at 1.2 m/s walks right through the post, and at 1 m/s the chest is against it before they stand.
  for (const [speed, side, x] of [[1.2, 'right', .05], [1, 'left', .05], [1.3, 'left', -.2]]) {
    const obstacle = room(['post', x, 1.1, 2.75, .09, 2.2, .09]), walk = walkIn(t, obstacle, { speed, side, targetPos: { x: 0, z: 6 } });
    assert.equal(walk.events.at(-1)?.hit.thing, 'post', `${speed} m/s, ${side}`);
    const left = 2.705 - walk.sample(walk.duration).pelvis.z;
    assert.ok(left > .2, `${speed} m/s, ${side}: the hips end ${left} m before the post`);
  }
});

test('at a thin post there is as much room as at a wall, unless less is asked for', t => {
  // Without this the walk ended with the hips 18 cm before the post, and the face and the hand against it.
  const roomBefore = (x, z, options, width = .08) => {
    const walk = walkIn(t, room(['thing', x, 1, z + .04, width, 2, .08]), options);
    assert.equal(walk.events.at(-1)?.hit.thing, 'thing');
    // The last step may be short. Without the slower pace the feet then pattered, six steps a second.
    for (const step of walk.plan.steps) if (step.lift < walk.events.at(-1).walkTime) assert.ok(step.duration > .3, `a step takes ${step.duration} s`);
    return z - walk.sample(walk.duration).pelvis.z;
  };
  for (const [side, speed, x, z] of [['left', 1.1, .1, 2], ['right', .8, -.1, 2.1], ['left', .8, .1, 2.5], ['right', 1.3, -.2, 3.3], ['right', 1.3, .24, 2.56]]) {
    const wall = roomBefore(0, z, { side, speed }, 3), post = roomBefore(x, z, { side, speed });
    assert.ok(wall > .37 && post > .37 && post < .8, `${side}, ${speed} m/s: ${post} m before the post, ${wall} m before the wall`);
  }
  const usual = roomBefore(.1, 2.5, { side: 'left', speed: .8 }), close = roomBefore(.1, 2.5, { side: 'left', speed: .8, stopAtObstacle: .15 });
  assert.ok(close > .1 && close < usual - .05, `${close} m where .15 is enough, ${usual} m otherwise`);
  assert.throws(() => walkIn(t, room(wall), { stopAtObstacle: 0 }), /distance in metres/);
});

test('along a wall every sweep to its side ends there and the next goes back in step', t => {
  const obstacle = room(['wall', .36, 1.2, 2.5, .2, 2.4, 8]);
  const free = walkIn(t, undefined), walk = walkIn(t, obstacle);
  assert.equal(walk.events.length, 0);
  assert.equal(walk.duration, free.duration, 'the walk goes on beside the wall');
  const wallTaps = walk.taps.filter(tap => tap.hit), floorTaps = walk.taps.filter(tap => !tap.hit);
  assert.ok(wallTaps.length >= 4);
  for (const tap of wallTaps) assert.ok(Math.abs(tap.point.x - .26) < 1e-6 && tap.side > .3);
  // The other side keeps its place on the floor and its foot.
  assert.deepEqual(floorTaps, free.taps.filter(tap => tap.side < 0));
  for (const tap of floorTaps) assert.ok(walk.sample(tap.time).tip.distanceTo(tap.point) < .012, 'the sweep comes late to the other side');
  const middle = wallTaps[2].time + .1, there = walk.sample(middle).tip;
  walk.sample(walk.duration); walk.sample(0);
  assert.ok(walk.sample(middle).tip.distanceTo(there) < 1e-9, 'another way after a seek');
});

test('the cane finds nothing above the hand, and nothing changes where nothing is met', t => {
  const free = walkIn(t, undefined, rolling);
  const asked = [], above = room(['cabinet', 0, 1.6, 3, 1, .6, .4]);
  const walk = walkIn(t, (from, to) => { asked.push(Math.max(from.y, to.y)); return above(from, to); }, rolling);
  assert.ok(asked.length > 500 && Math.max(...asked) < 1.3, 'asks above the hand');
  assert.deepEqual([walk.taps, walk.events, walk.duration], [free.taps, free.events, free.duration]);
  for (let time = 0; time < free.duration; time += .21) assert.ok(walk.sample(time).tip.distanceTo(free.sample(time).tip) < 1e-9);
  // Who goes on is asked to: the walk is as long as without the post.
  const on = walkIn(t, room(['post', 0, .6, 2.6, .1, 1.2, .1]), { stopAtObstacle: false });
  assert.ok(on.taps.some(tap => tap.hit) && on.events.length === 0 && on.duration > 4.9);
  assert.throws(() => walkIn(t, 3), /obstacle\(from, to\)/);
  assert.throws(() => walkIn(t, () => ({ normal: new Vector3() })), /\{ point, normal \}/);
});
