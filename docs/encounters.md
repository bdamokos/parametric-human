# Two people together

Two people of any height pass something on, shake hands or walk as a sighted guide and the person they guide. Handshakes and guiding are for adult figures. Each has a plan, made once, and a function that poses both figures at any second in any order. Import them from `parametric-human/solvers/encounters`. Lengths are in metres, times in seconds and angles in degrees.

```js
import { assembleHuman } from 'parametric-human';
import { evaluateHandshake, planHandshake } from 'parametric-human/solvers/encounters';

const anna = assembleHuman(bases.female, { wardrobe: ['breton', 'jeans', 'court_sneaker'] });
const ben = assembleHuman(bases.male, { wardrobe: ['oxford_shirt', 'chinos', 'penny_loafer'] });
const plan = planHandshake(anna, ben, { at: { x: 0, z: 0, yaw: 90 } });

function draw(seconds) {
  evaluateHandshake(plan, seconds);
}
```

Making a plan takes a second or two, so do it before the scene starts. Dress the figures first, because the hands lie on what they wear. A pose of both takes a few milliseconds. Nothing of this is loaded or run until you import it.

`planHandshake` and `planHandover` share these options:

| Option | Meaning |
| --- | --- |
| `at: { x, z, yaw }` | The middle between the two and the way that the first one faces, 0 along +Z and 90 along +X. |
| `distance` | Between the two bodies. By default it suits the length of both arms |
| `start` | When the first hand sets out, 0.6 by default |
| `warmth` | How much they smile, and how far a handshake goes up and down. 1 by default, 0 for a sober face |
| `seed` | How each stands, breathes and blinks |
| `standing: { a, b }` | A plan from [`planStanding`](life.md#ordinary-ways-to-stand) for each |

`evaluateHandshake(plan, seconds, { a: { pose }, b: { pose } })` adds pose fields of your own, such as `morphs` for speech. `plan.times` lists the moments and `plan.duration` the end. Before and after, both stand with [idle life](life.md), and their arms hang.

## Shaking hands

`planHandshake(a, b, { hand, shakes })` has `a` offer a hand and `b` take it. The thumbs point up, web meets web, and the fingers of each close round the other hand until they touch it. The hands meet at a height and an angle that suit both arms, so a tall person reaches down and a short one up. They look at the hands as these come together, otherwise at each other.

It takes 0.9 s to reach, 2 s in touch and 0.8 s to take the hand back, and the hands go up and down almost three times a second, less each time, as [measured on people](https://doi.org/10.3389/frobt.2022.758519). `shakes` says how many times, 3 by default, and 0 holds them still. `hand: 'left'` has both give the left hand.

## Passing something

```js
import { createObjectProp } from 'parametric-human/props/objects';
import { evaluateHandover, planHandover } from 'parametric-human/solvers/encounters';

const book = {
  massKg: 0.4,
  parts: [{ id: 'book', half: [0.11, 0.0125, 0.155], color: '#2f5d73' }],
  handles: [
    { part: 'book', style: 'grip', point: [0, 0, -0.155], normal: [0, 0, -1] },
    { part: 'book', style: 'grip', point: [0, 0, 0.155], normal: [0, 0, 1] },
  ],
};
const prop = createObjectProp(book), plan = planHandover(anna, ben, book);

function draw(seconds) {
  const { object } = evaluateHandover(plan, seconds);
  prop.moving.position.fromArray(object.position);
  prop.moving.quaternion.fromArray(object.rotation);
}
```

The object is described as for [`planManipulation`](manipulation.md#describe-an-object), without a motion. The first handle is for the giver and the second for the taker. Leave room for both hands: on a bottle, one low and one high. On an edge, as here, each hand has its thumb above or below, whichever suits the arms.

It changes hands [about midway](https://doi.org/10.3389/fpsyg.2023.1147296), at a height that both can reach with ease. The taker sets out 0.3 s after the giver. Both hold it for a moment, then the giver lets go. The mass changes [only how long that takes](https://hal.science/hal-03615315). A bottle stays upright all the way. `holder` says who has it: `'a'`, `'both'` or `'b'`. `giverHand` and `takerHand` choose the hands, both right by default.

## A sighted guide

```js
import { evaluateGuiding, planGuiding } from 'parametric-human/solvers/encounters';

const plan = planGuiding(anna, ben, { points: [{ x: 0, z: 0 }, { x: 0, z: 6 }], side: 'left' });
```

`planGuiding(guide, guided, { points, side, speed })` has the guide walk along `points` and offer the arm on `side`. The guided person holds it just above the elbow, with [four fingers on the inside and the thumb on the outside](https://vic.guidedogs.com.au/?p=131), and walks [half a pace behind](https://media.rnib.org.uk/documents/How_to_guide_people_with_sight_loss_2022.pdf), so that they feel it when the guide turns. The guide's upper arm hangs straight. The hand stays on the same place of the sleeve for the whole walk.

They walk at 90% of the pace of the slower of the two, or at `speed`. `variability: { guide: 1, guided: 1 }` gives each walk its own unevenness. For two people who hold hands, see [Hand in hand](children.md#hand-in-hand).
