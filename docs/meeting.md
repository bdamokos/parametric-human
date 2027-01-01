# Queues and corridors

`planQueue` plans a line of people that moves up, stops and takes new arrivals. `planPassing` plans people who meet in a corridor or a doorway, keep to a side, turn their shoulders where it is narrow, walk past somebody slower or fall in behind them, and let others through where it is too narrow. Both plan whole bodies with the feet on the floor: a standing foot stays where it is, and strangers don't touch.

```js
import { assembleHuman } from 'parametric-human';
import { createMeetingActor, describeWalker, measureOutline, planPassing } from 'parametric-human/solvers';

const humans = [assembleHuman(bases.female), assembleHuman(bases.male)];
const people = humans.map((human, i) => {
  human.setPose({ surfaceY: 0 });
  return describeWalker(human, measureOutline(human), { seed: i, from: i ? 'end' : 'start' });
});
const plan = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 10 }], width: 1.2, duration: 20 });
const actors = humans.map((human, i) => createMeetingActor(human, plan.people[i], { people: plan.people }));

// Call this in your render loop.
function draw(seconds) {
  actors.forEach((pose, i) => {
    const { from, until } = plan.people[i], { root } = humans[i];
    root.visible = seconds >= from && seconds <= until;
    if (root.visible) pose(seconds);
  });
}
```

Plan once. Then ask for any second in any order, for scrubbing and for offline frames. Before `from` and after `until`, an actor stays as it was at that second. A queue of 60 people takes about 5 seconds to plan, an open corridor for 60 about 4, and a narrow door with eight people up to 15, so in a live page plan in a [worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API). The same people and seeds give the same plan. Positions are world metres, and a positive yaw turns right.

## People

`measureOutline(human)` reads the room a dressed figure takes on the floor, part by part, with the heights between which each part lies. It is plain numbers, so you can measure once and plan on a server. `describeWalker` adds the legs and whatever you pass:

| Field | Meaning |
| --- | --- |
| `seed` | Draws the walking speed, the side, the distance they keep and how soon they notice a gap |
| `speed` | Walking speed in m/s. Somebody faster by at least 0.25 m/s can pass a slower walker where traffic and the walls leave room. They may follow at the slower pace until there is an opening. |
| `sex` | Most men turn towards the person they pass, most women away. `open: true` or `false` decides it. |
| `beside` | Index of someone earlier in the list whom they walk or stand next to: a couple, a parent and a child. They keep to the pace of the slower one, may brush sleeves, and nobody goes between them. In a narrow place they go one after the other. |

### Children

A figure from [`assembleChild`](children.md) goes through `describeWalker` like anybody else. It walks at a child's speed with a child's steps, takes the room of its own small body, and shifts its weight more often while it waits. Children under 10 don't get a phone to read. Put a child next to a parent with `beside`:

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assembleChild } from 'parametric-human/children';
import { describeWalker, measureOutline, planQueue } from 'parametric-human/solvers';

const kid = assembleChild(await new GLTFLoader().loadAsync('/child_07.glb'));
const parent = describeWalker(human, measureOutline(human));
const child = describeWalker(kid, measureOutline(kid), { beside: 0, side: 'left' });   // 0 is the parent's place in the list
const plan = planQueue({ people: [parent, child], path: [{ x: 0, z: 0 }, { x: 0, z: -5 }] });
```

`side: 'left'` puts the child on the parent's left. A second child can stand on the other side. To walk [hand in hand](children.md#hand-in-hand), use `planHandInHand`.

### With a pram, luggage, a stick or a wheelchair

```js
import { createAid, moveAid } from 'parametric-human/props/aids';
import { createTravelPack, createTrolleyCase, travelPack, trolleyCase } from 'parametric-human/props/luggage';
import { createMeetingActor, createRiderActor, describeRider, describeWalker, measureOutline } from 'parametric-human/solvers';

const parent = describeWalker(human, measureOutline(human), { pushes: 'pram' });
const attendant = describeWalker(human, measureOutline(human), { pushes: 'wheelchair', rider: true });
const traveller = describeWalker(human, measureOutline(human), { pulls: trolleyCase, hand: 'left' });
const hiker = describeWalker(human, measureOutline(human), { carries: travelPack, hand: 'right' });
const elder = describeWalker(human, measureOutline(human), { uses: 'stick', hand: 'right' });
const driver = describeRider(human, 'power_chair');
```

| Field | What they do |
| --- | --- |
| `pushes` | The name or [record](aids.md) of a pram, a pushchair, a rollator or a wheelchair. Both hands hold it, and the steps stay behind its wheels. `rider: true` leaves room for somebody in it. |
| `pulls` | A case that rolls behind one `hand` and follows it like a trailer |
| `carries` | A bag with a loop on top, in one `hand`. In a queue it stands on the floor before the feet. When the line moves, the foot that steps pushes it on. They bend down to set it down when they join and to take it up when they leave. |
| `uses: 'stick'` | They walk with a stick in `hand`, slower, and spare the other leg |
| `loads` | The weight of the bags they wear, as for [`carriedLoad`](carrying.md#loads): `{ as: 'backpack', share: .15 }`. They walk under it in a crowd as they do alone. Put the bag on before `measureOutline`, so that others leave room for it. |

`describeRider` is for people in a chair of their own. In one with handrims they drive it: the hands turn with the wheels, let go and come back for the next stroke, along the rim when they are slow. Where somebody passes close by, they roll on with their hands in the lap, so that their elbows need no room. Pass `people` to the actor for that, as above.

The planners leave room for a person and their equipment as one body. An attendant and the passenger they push count as one person in the plan and two figures when drawn.

`createMeetingActor` draws all of them. What they have comes back for `moveAid`:

```js
import { assembleHuman } from 'parametric-human';
import { planPassing } from 'parametric-human/solvers';

const friend = assembleHuman(bases.female);
const [track] = planPassing({ people: [attendant], path: [{ x: 0, z: 0 }, { x: 0, z: 10 }], duration: 20 }).people;
const chair = createAid(attendant.aid), push = createMeetingActor(human, track);
const ride = createRiderActor(friend, track);   // sits in what the attendant pushes

function draw(seconds) {
  push(seconds);
  moveAid(chair, ride(seconds).thing);
}
```

`thingAt(track, seconds)` gives the same without a figure: position, turn, and how far each wheel has rolled and each caster has swung.

For someone driving the standard manual chair, use the `thing` from `createRiderActor` when drawing the chair so that `moveAid` can place any [fitted footplate inserts](wheelchair.md#plan-a-drive). A pushed rider can request them with `createRiderActor(human, track, { risers: true })`.

For anything else, `withThings(outline, thing, …)` adds boxes `[[x, y, z], [x, y, z]]` in the frame of the person. A thing with `grips: [x, z]` is held with both hands. A thing with `on: 'chest'` turns with the shoulders, like a backpack. A thing with `trail` rolls that far behind the hand.

## Queues

```js
import { planQueue } from 'parametric-human/solvers';

const plan = planQueue({
  people,                                            // from the head of the line to its tail
  path: [{ x: 0, z: 0 }, { x: 0, z: -5 }, { x: 2.6, z: -5 }], // from the counter to the end of the line
  exit: [{ x: -1, z: .2 }, { x: -4, z: -2 }],        // where served people go
  entrance: [{ x: 6, z: -6 }],                       // where arrivals come from
  service: i => 20 + 5 * (i % 3),                    // seconds at the counter
  duration: 120,
});
```

Someone with `arrive: seconds` walks in along `entrance` and joins the end. People are there from its first point to the last one of `exit`, so keep both out of the picture. Everybody steps up when the gap ahead is worth a step to them, so a start at the counter runs down the line, and small gaps close further back. `room`, `patience` and `notice` set the distance, the gap that is worth a step in metres and the delay in seconds for one person. `plan.people[i].served` holds the seconds at which a person reaches and leaves the counter.

Nobody stands exactly in line. People stop a few centimetres to one side and face a little away from the one ahead, by a different amount at every place. Two who came together turn to each other. Whoever pushes, leans on a stick or sits in a chair stays straight. Where the line folds, leave 1 m between its lanes, or 1.9 m if people stand side by side.

Everybody stands on feet of their own, 16 to 28 cm wide, turned out by 3 to 15 degrees, one of them 5 to 18 cm behind the other. People settle over one leg while both feet stay down, and sometimes take a small step before shifting back. `plan.people[i].shifts` lists the weight transfers with both feet down. `plan.people[i].shuffles` lists the small steps. Both come often enough for a short shot. In a line that waits for minutes, `restlessness: 0.5` on each person makes them [rarer](life.md#start-with-a-standing-figure). When people move up, their steps get shorter before they stop. Whoever leaves steps into the turn, with the foot on that side first. Hands on a pram or a stick keep the feet level and in place.

While they wait, people hold their hands together in front or behind their back, or look at a phone, each in ways of their own. They change it after some ten to forty seconds, and let their arms hang for a few seconds in between. Some lift a wrist to check the time. Whoever holds a case or a stick has the other hand free for a phone or to lay on the belly. People glance around at different rates and for different lengths of time. Their eyes move first and their head follows. Those further back lean out to see the counter. `plan.people[i].waits` and `plan.people[i].peeks` list what they do and when. A stance or a look that would touch the next one isn't taken. `waits: ['clasp', 'belly', 'behind', 'phone', 'watch']` on a person limits the choice, and `waits: []` leaves the arms alone. Those who read a phone keep it in the hand, also as they walk on, and don't fold their hands. Give every actor a phone, and those who read take it:

```js
import { createPhone } from 'parametric-human/props/phones';

const actor = createMeetingActor(human, plan.people[0], { people: plan.people, phone: createPhone('smartphone') });
```

## Corridors and doors

`width` is a number or a function of the metres along `path`, so a door is a narrow stretch:

```js
planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 10 }], width: s => Math.abs(s - 5) < .15 ? .9 : 2.4 });
```

`from` is `'start'` or `'end'` of the path and `enter` the requested entry time. `side: 'left'` puts approaching walkers on the left. If the entrance stays blocked, a walker can enter after the traffic clears, including after `duration`. `delay` records the wait. A walker has `from: Infinity` when the planner finds no route through the corridor.

`plan.people[i].meets` lists whom a walker meets, when, and how far each turns to fit. Walkers glance at someone approaching about two seconds before they pass. When they pass within 45 cm, they may turn a shoulder and quiet the free arm beside the other person. These movements are in `plan.people[i].turns`. A cane user can turn the shoulders while keeping their grip and tip in place. Walkers round the corners of the path.

## Draw hundreds of them

People far away can be members of a [crowd](crowd.md) on the same plan. `followTrack` moves a member along its track, in step with the feet of the plan, and turns its shoulders in narrow places. Short steps and stands blend the walking clip with the standing one, so bake both:

```js
import { bakePerson, createCrowd, followTrack, standClip, walkClip } from 'parametric-human/crowd';

const doubles = humans.map(human => bakePerson(human, { clips: { walk: walkClip, stand: standClip } }));
const crowd = createCrowd(doubles, { members: plan.people.length });
scene.add(crowd.root);
const steps = plan.people.map((track, i) => followTrack(crowd.add(doubles[i % doubles.length]), track));

renderer.setAnimationLoop(ms => {
  steps.forEach(step => step(ms / 1000));
  crowd.update(camera, ms / 1000, { height: renderer.domElement.height });
  renderer.render(scene, camera);
});
```

Give everybody in the plan the outline of the double they wear.

Someone with a pram, a case or a chair needs clips of their own, which `personClips` makes from their entry in the plan. The thing is baked into the double:

```js
import { bakePerson, personClips } from 'parametric-human/crowd';
import { createAid, moveAid } from 'parametric-human/props/aids';

const pram = createAid(parent.aid);
const double = bakePerson(human, {
  clips: personClips(human, parent, { move: ({ thing }) => moveAid(pram, thing) }),
  things: [pram],
});
```

Draw a bag that somebody `carries` on its own, and place it with `moveAid(pack, thingAt(track, seconds))`. It leaves the hand when it stands on the floor.

A passenger is a double too. Make their clips and their `followTrack` with `sits: true`, from the entry of whoever pushes them.

## Steer people yourself

`yieldTo({ self, neighbours, corridor })` answers the same question for one moment, for people who follow a player or your own path finding. `self` and each neighbour are `{ outline, x, z, yaw, speed }`. It returns how far to move over, how far to turn the shoulders, how much of the arm swing and speed to keep, whom to look at, and `wait: true` where the two don't fit past each other. It looks only at people who come towards you or stand, and every answer fades in and out as they do. Check for contact with `outlineGap`.

## Compared with published widths

The [1991 ADA Standards](https://archive.ada.gov/1991standards/adastd94-archive.pdf) state how much room people need to pass each other (A4.2.1 and figure A2). The plans use figures in everyday clothes, 0.70 to 0.72 m wide with their arms.

| Who meets | ADA Standards | `planPassing` |
| --- | --- | --- |
| Two people on foot | 1.625 m to pass with ease | Nobody turns from 1.5 m. They turn by 50° in 1.2 m, and one waits outside under about 0.95 m. |
| A wheelchair and someone on foot | 1.22 m at least, and the one on foot has to twist | The one on foot turns by 76° in 1.22 m and waits in 1 m |
| Two wheelchairs | 1.525 m at least | They pass in 1.5 m, and one waits in 1.2 m |

[Yamamoto et al. (2019)](https://arxiv.org/abs/1903.07742) watched pairs of people in light clothes pass between rows of boxes 0.62 m high. They turned further the narrower it was, and passed each other even at 0.6 m, with their shoulders above the boxes. `planPassing` treats the sides of a corridor as full-height walls and keeps sleeves off them, so its people need more. The room they keep in front of the chest and beside the shoulders comes from this experiment.

In queues, people on foot stand 0.54 m apart at the median, measured between their middles, and most of them 0.48 to 0.75 m. A start at the counter reaches the next person after about a second.
