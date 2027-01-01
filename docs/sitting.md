# Crossed legs, desks and sofas

Three ways to sit that need more than a chair: one leg over the other, work at a desk, and slouching on a sofa. The [ordinary ways to sit](life.md#ordinary-ways-to-sit) are the start for all of them. Metres and degrees, +Y up. A figure at rest faces +Z, and +X is to its left.

## Crossed legs

Call `enableSeatedFolds` from `parametric-human/wardrobe/seated-folds` before assembling the figure to fit its clothes over crossed legs: skirts, dresses, trousers and the hem of a top worn over them. A coat lies on top, open or closed. Without the call the clothes lie as over two legs side by side. A knee can come through a skirt, and the hem of a top stands open beside the raised thigh. `planSitting` says so once for each dressed figure.

```js
import { planSitting } from 'parametric-human/solvers';

const { pose } = planSitting(human, { seat: .45, legs: 'knee_over_knee', cross: 'left' });
human.setPose(pose);
```

| `legs` | |
| --- | --- |
| `knee_over_knee` | The upper thigh lies on the lower one just behind its knee, the shank hangs beside it and the foot is relaxed |
| `ankle_over_knee` | The shank lies across the other thigh and the knee falls out to the side. Not with a skirt or a dress |

`cross` is the leg on top, `'left'` or `'right'`. Without it the seed picks one. A seed never crosses legs by itself: they come from `legs` only.

The lower foot stays flat on the floor. The upper leg comes down until its skin or its shoe rests on what the lower leg wears, so the legs touch on any build and in any trousers. In `knee_over_knee` a skirt or a dress lies over both thighs and hangs down beside the lower leg.

In an ankle over knee the ankle lies just above the other knee, and the shank is nearly level. With age and weight the hip turns out less, and the upper knee stays higher.

The hands hang over the legs: one over the upper knee and the other one on its back, or on the shin that lies across. Every finger bends until it touches the cloth. Who can't reach folds the hands, unless you ask for `hands: 'thighs'`. `hands` takes `clasp`, `crossed` and `armrests` as well. `lap` and `between` give the same as `thighs`. The clothes of children, teenagers and babies have no skin under them for a hand to lie on. Over crossed legs they fold their hands, and `thighs` throws a `RangeError` unless the knee is bare.

Crossed legs take a few seconds to plan, several times as long as other ways to sit, because legs and fingers settle on the clothes. Plan them while the scene loads and keep the pose: to show it costs no more than any other pose.

## Skirts and coats that fall over the seat

Skirts, dresses and the tails of long coats can fall over the seat as they do [on the floor](floor-postures.md#clothes): over the legs from standing on, each on what is worn below it, spread on the chair and down over its edges. They cover the gap between the knees and both crossed legs.

```js
import { createClothOver, prepareClothOver } from 'parametric-human/solvers/cloth-over';

const { pose } = planSitting(human, { seat: .45, legs: 'knee_over_knee' });
const seated = await prepareClothOver(human, { pose, seat: { height: .45, wide: .46, deep: .44, thick: .05 } });
seated.pose();                 // the figure in its pose
seated.sample(1.2);            // or on the way down to it, 0 to seated.duration seconds
seated.dispose();
```

- `seat` is a box: its `height`, `wide` from side to side and `deep` from front to back. It goes down to the floor unless you say how `thick` the seat is. For a chair with room under it give `thick: .05`: then the cloth goes in there with feet that are tucked back, and legs do not come through a long skirt. Its middle lies `ahead` (.06) of the hips, or at `x` and `z`. `yaw`, in degrees, is where its front faces, as the pose does unless you say otherwise. `floorY` is the height of the floor.
- `seated.seat` is that box as the cloth lies on it, to draw the chair by: `x` and `z` of its middle in the world, `height`, `wide`, `deep` and `thick` in metres, and `yaw` in degrees. The joint `pelvis` is up to 1 cm further ahead than the hips, and a seat that is drawn from it comes through the skirt at its front edge.
- `seat.back` gives the chair a backrest that cloth lies against: `true`, or `{ from, to, thick, lean, wide }`, in metres above the seat and degrees that it leans back. It rises from the hind edge of the seat. For somebody who rests against it, plan with the same place: `planSitting(human, { backrest: { lean: 8, behind: .17 } })` goes with `seat: { deep: .44, x: 0, z: .05, back: { lean: 8 } }`, where the hind edge is .17 behind the middle.
- `solids` are other things that cloth lies on or hangs over, see [below](#cloth-over-other-things).
- `pose` is an entry for `setPose` with the figure on that seat. Without one the figure just sits down.
- `motion: { duration, sample, ends }` takes a movement of your own instead. It begins on both feet and ends `'seated'`, or the other way round with `ends: 'standing'`. `sample(seconds)` poses the figure.
- `prepareClothOver` lets a worker do the long part, so that a page keeps drawing. It takes `signal`, `budget` and `wait` as [`prepareClothes`](wardrobe.md) does. The figure goes through its poses meanwhile, so leave it alone and out of sight until it is done. `createClothOver` does all of it at once. Both need some seconds, most for a skirt under a coat.

Before you play the way down, let the sleeves get ready for it as well. Otherwise the first pictures of it come late:

```js
import { prepareClothes } from 'parametric-human/solvers';

const times = Array.from({ length: Math.ceil(10 * seated.duration) + 1 }, (_, i) => i / 10);
await prepareClothes(human, { poses: times.map(time => () => seated.sample(time)) });
```

`pose` and `sample` give the same cloth in any order. With the next `setPose` the clothes hang as before. Trousers, short jackets and tops stay as they are in any other pose.

### Cloth over other things

Hand over what an object is made of as `solids`: boxes, rods and discs, in metres and in the world of the figure, with +Y up.

```js
import { chairSolids, prepareClothOver } from 'parametric-human/solvers/cloth-over';
import { deskSolids } from 'parametric-human/props/desk';

const { pose } = planSitting(human, { seat: .45 });
const seated = await prepareClothOver(human, { pose, seat: { height: .45, back: true }, solids: deskSolids({ height: .73, edge: .3 }) });
seated.dispose();
```

- A box is `{ box: { at, size, turn } }` with its middle, its three sizes and a quaternion, a rod `{ rod: { a, b, radius } }` between two points, where `[.07, .02]` is a radius at each end, and a disc `{ disc: { at, axis, radius, thick } }`.
- `bears: true` marks what somebody sits on. Cloth is held there between body and object. With such a solid and no `seat` there is no other seat. `chairSolids({ x, z, yaw, height, wide, deep, thick, back })` lists a chair in this way.
- `comes: [0, .6, 0]` keeps a thing so far from its place until somebody sits, and then moves it there, all for the cloth alone. `deskSolids` does so: who stands before the chair stands where the desk will be, and a board that comes from above presses a loose skirt down on the lap. Show the desk once the figure sits.
- `part: 'frame'` puts a solid in the axes of something that moves. `where(seconds)` then returns `{ frame: { position, quaternion } }`, and cloth that lies on it goes along.
- Round the edges of the chair that you draw by about 1 cm. Sharp ones can show as a thin line where cloth bends over them.
- Leave room for the lap: a desk that presses on the legs pushes the cloth into folds along its edge.

## Work at a desk

```js
import { createDesk } from 'parametric-human/props/desk';
import { planDeskWork } from 'parametric-human/solvers/desk-work';

const desk = createDesk({ height: .73, edge: .3 });
scene.add(desk);
const work = planDeskWork(human, { ...desk.layout, seat: .45, task: 'typing', seed: 4 });

function draw(seconds) {
  human.setPose(work.pose(seconds));
  desk.show(work.props(seconds));
}
```

`pose` and `props` take any second in any order. The work begins again after `work.duration` seconds without a jump.

| `task` | |
| --- | --- |
| `typing` | Both hands over the home row. Every finger strikes the keys of touch typing, and the hand goes along by a key or two. `text` is what is typed, in lower case |
| `mouse` | The palm on the mouse, a finger on each button. It moves, stops and clicks, and the other hand is over the keys |
| `reading` | The eyes go along lines on the screen, with a turn of the wheel in between |

`hand` holds the mouse. `backrest` is `{ lean, behind }` as in `planSitting`. Who can't reach the desk from there sits up without it. The elbows hang near the body and go out as far as the edge of a high desk makes them. If the arms don't reach, the forearms can't clear the desk or the knees don't fit under it, `planDeskWork` throws a `RangeError` with the measures.

`createDesk` lays out a desk, a keyboard, a mouse and a monitor. `edge` is how far ahead of the hips the desk begins. For a desk of your own, pass the same numbers:

| Option | |
| --- | --- |
| `desk` | `{ height, edge, depth, thickness }` |
| `keyboard` | `{ keys, travel }`: for each key by name `{ at, width }`, `at` in the middle of its top, and how far keys go down |
| `mouse` | `{ position, size, round }`: the middle of its base, half its width, its height and half its length, and how boxy it is: 2 is an ellipsoid |
| `monitor` | `{ position, width, height }` |

## On a sofa

```js
import { planLounging } from 'parametric-human/solvers/lounging';

const { pose } = planLounging(human, {
  sofa: { seat: .43, depth: .56, lean: 14, give: .06, height: .42 },
  legs: 'stretched', arms: 'backrest', seed: 3,
});
```

The hips slide forward, the pelvis rolls back, the back rounds and the shoulders rest on the backrest. `root` is the middle of the line where the seat meets the backrest. `seat` is the height of the seat with nobody on it, and the figure sinks into it by `give`: your cushion has to give way there. `height` is that of the backrest above the seat.

| `legs` | |
| --- | --- |
| `stretched` | Both out in front on their heels |
| `ankles` | One ankle in front of the other. Throws a `RangeError` where the seat is too high for short legs to slope |
| `ankle_over_knee`, `knee_over_knee` | As above. With a skirt or a dress, `knee_over_knee` needs `enableSeatedFolds()` |
| `bent` | Both soles on the floor |

| `arms` | |
| --- | --- |
| `backrest` | One arm along the top of the backrest, the other hand on the thigh |
| `armrest` | One hand on `sofa.armrests`, `{ left: [x, y, z], right }` |
| `belly` | Hands folded in the lap or on the belly. Not with `knee_over_knee`, whose thigh is in the way: use `thighs` |
| `thighs` | One on each thigh, or both on the upper knee with `knee_over_knee` |
| `pockets` | Both hands in the outermost [pockets](solvers.md#hands-in-pockets), such as the pouch of a hoodie. The hand beside a raised thigh lies on it instead |
| `hooked` | Both thumbs in the waistband or the front pockets |
| `behind_head` | Both palms on the back of the head, the elbows out |
| `propped` | The elbow on top of the backrest and the head on a loose fist, the other hand on the thigh. Throws a `RangeError` where the backrest is too low or too high for that |

What you leave out comes from the seed, which never picks `knee_over_knee`, `pockets`, `hooked`, `behind_head` or `propped`. `side` picks the arm on the backrest or the armrest or under the head, and the leg on top. `look: 'down'` bends the head to something in the hands.

## Where the numbers come from

- ISO 9241-5 describes sitting at a screen: forearms about level, wrists straight, shoulders relaxed, feet supported. Keys are 19 mm apart (ISO 9241-410).
- The rhythm of typing follows Dhakal et al. (2018), *Observations on typing from 136 million keystrokes*: about 52 words a minute on average.
- The American Academy of Orthopaedic Surgeons gives about 45° for how far a hip turns out and about 45° for how far it moves to the side.
- How far the trunk slides on a sofa, how the legs give where they meet and how much people differ are estimates, set by eye.
