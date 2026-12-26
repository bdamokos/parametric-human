# Waiting in line

[`planQueue`](meeting.md#queues) moves a line of people up in short steps and gives them something to do while they wait. The entry `parametric-human/solvers/queue` adds what happens in lines at airports and stations: a case that stands beside its owner and rolls along, a bag moved on by hand, and a heel that gets clipped by a foot or a case. Nothing else imports it, so it costs nothing until you do.

```js
import { assembleHuman } from 'parametric-human';
import { createTravelPack, createTrolleyCase, moveAid, spinnerCase, travelPack } from 'parametric-human/props/luggage';
import { measureOutline } from 'parametric-human/solvers';
import { createQueueActor, describeQueuer, planClip, planQueue } from 'parametric-human/solvers/queue';

const humans = [assembleHuman(bases.female), assembleHuman(bases.male), assembleHuman(bases.female)];
const own = [{}, { rolls: spinnerCase, hand: 'right' }, { carries: travelPack, lifts: true }];
const people = humans.map((human, i) => {
  human.setPose({ surfaceY: 0 });
  return describeQueuer(human, measureOutline(human), { seed: i + 2, ...own[i] });
});
const line = planQueue({ people, path: [{ x: 0, z: 0 }, { x: 0, z: -5 }], apart: 0, service: 25, duration: 60 });
const plan = planClip(line, { front: 0, behind: 1, at: 3 });
const actors = humans.map((human, i) => createQueueActor(human, plan.people[i], { people: plan.people }));
const luggage = [null, createTrolleyCase({ record: spinnerCase }), createTravelPack()];

// Call this in your render loop.
function draw(seconds) {
  actors.forEach((pose, i) => {
    const { thing } = pose(seconds);
    if (thing) moveAid(luggage[i], thing);
  });
}
```

`describeQueuer` takes everything that [`describeWalker`](meeting.md#people) takes, and `createQueueActor` draws everything that `createMeetingActor` draws, phones, prams and sticks included. Ask for any second in any order.

## Moving up

A gap ahead sets somebody off after a moment of their own. The weight goes over one foot before the other one lifts, the arms hardly swing, and after a step or two the feet stand apart again. `room`, `patience` and `notice` [set how close and how soon](meeting.md#queues).

| Option of `describeQueuer` | What moves along |
| --- | --- |
| `rolls: spinnerCase` | A case on four casters beside one `hand`, which rests on the handle all the time. The arm sets it off a moment before the hips follow, and evens out their sway. Each caster rolls and swings round by the path of the case. |
| `carries: travelPack` | A bag on the floor before the feet. The foot that steps pushes it on. |
| `carries: travelPack, lifts: true` | The same bag, but they bend down for its loop, step up with it and set it down again |

While they wait they do [what everybody in a queue does](meeting.md#queues): shift their weight, fold their hands, read a phone or look at a watch. Those further back lean out to look past the line, and `leans` from 0 to 2 says how far (1.6).

`rolls` takes any record with four `wheels.casters` and a `pull` handle, and goes with nothing else in the hands. The other hand is free for a phone or a look at the wrist.

## A clipped heel

`planClip(plan, options)` returns a new plan in which one person hits the heel of the one ahead, at the first moment from `at` on when both stand and the line leaves them room.

The one ahead pulls the foot up and catches a step ahead on it, with the other leg carrying and the arms out, looks down at the heel and then back over the shoulder, and settles. The one behind stops short, draws the foot or the case back, leans away, looks at the heel and up again, and shows a palm with a nod. It takes about five seconds. Nobody passes through anybody or their luggage, and a foot that carries weight stays where it is.

| Option | Meaning | Default |
| --- | --- | --- |
| `front`, `behind` | Their places in the list of people | `0` and the next one |
| `at` | Earliest second of the contact | `0` |
| `by` | `'foot'` or `'case'`. A case needs `rolls`. | `'case'` for someone who has one |
| `side` | The foot that is hit, `'left'` or `'right'` | The one in reach |
| `hop` | The other foot leaves the floor too, in a small hop | `true` for a case |
| `strength` | How much the one ahead starts, above 0 up to 1.2 | `1` |
| `gesture` | The hand that shows its palm, `'left'` or `'right'`, or `false` for none | A free one |

`plan.clips` lists what was planned, with the second in `at`. While it lasts, a frame of either actor has `clip: { part, time, side }`: `'front'` or `'behind'`, the seconds since the contact (below 0 before it) and the foot. Use it to start a sound. To have more than one clip in a line, pass the new plan to `planClip` again.

It throws a `RangeError` when there is no such moment. Leave `apart: 0` at the counter for the first two in line, give the one behind a smaller `room`, or plan a longer queue. Whoever rides, pushes something or leans on a stick can't take part, and nobody with a bag before the feet clips the one ahead with a foot.
