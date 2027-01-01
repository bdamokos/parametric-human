# Luggage on wheels

An adult pulls a case on two wheels behind them. The case follows the hand like a trailer and rides on the ground as it is: on cobbles it rocks from wheel to wheel, and the arm and the trunk hold against it.

```js
import { createTrolleyCase, moveAid } from 'parametric-human/props/luggage';
import { groundCobbles } from 'parametric-human/solvers';
import { createCasePull } from 'parametric-human/solvers/case-pull';

const pull = createCasePull(human, { hand: 'right', mass: 12, targetPos: { x: 0, z: 6 }, ground: groundCobbles({ height: .012 }) });
const suitcase = createTrolleyCase({ record: pull.record });
scene.add(suitcase);

function draw(seconds) {   // from 0 to pull.duration
  const { thing, force } = pull.sample(seconds);
  moveAid(suitcase, thing);
  return { roll: thing.roll, force };
}
```

- `hand`: `'right'` (default) or `'left'`
- `record`: `trolleyCase` or your own, with two fixed wheels and a `pull` handle
- `mass` of the packed case, 1 to 32 kg (default 9)
- `startPos`, `targetPos`, `speed`, `ground`, `seed` and so on, as in [walking](walking.md)

A sample has the `thing` for `moveAid`, with its `roll` and the `loads` on both wheels in newtons, and the `force` in the hand. `pull.thingAt(seconds)` gives the case without the figure. If the case nearly tips, `pull.looks` is the second at which the person looks round for it. An edge above 5 cm raises a `RangeError`, because the wheels of a case do not climb it by themselves.

## How it works

1. **Way.** The axle trails the grip, so it cuts corners. The arm hangs back, a little out and nearly straight, with the hand behind the hip, so that the heel in front of the case stays clear of it. Behind a tall person the case stands steeper, and rolls further out to the side.
2. **Wheels.** Each wheel is a stiff, damped spring on the ground below it, and lifts off when it is unloaded. The case has its mass, its height and its inertia about the line it rolls along. On two wheels a case rocks once it is pulled fast enough, because every turn of its path tips it over one wheel ([Facchini, Sekimoto and du Pont 2017](https://doi.org/10.1098/rspa.2017.0076)).
3. **Hand.** The rocking case swings its grip from side to side. The hand gives way like a soft spring, and the wrist and the elbow follow.
4. **Trunk.** The loaded shoulder and hip stay back, the lower back bends and straightens further with each stride than in a free walk, and the trunk leans away from the side to which the case pulls.

The stiffness of the wheels and of the hand and the share of the trunk are modelled.
