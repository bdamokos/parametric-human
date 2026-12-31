# Riding in a vehicle

People ride in a bus, a tram, a metro, a train or on a ferry while the floor speeds up, brakes and sways. Who stands holds on to a pole, a rail or a strap, or to a pram or a rollator with its brakes on. The body leans into the push, the hand pulls, the hips swing when that is not enough, and a foot steps out before the person would fall. A jolt that is too hard for the hand takes it off the hold: the person catches the fall with a long step, stands up again and takes hold once more. A free arm flies out in a jolt and sinks back when the feet stand. In a steady vehicle people sway, shift their weight, look around and bend their knees before a brake that builds up slowly. Nobody gets ready for a sudden one. Who rides in a wheelchair, a power chair or on a scooter sways in the seat while the wheels stay put. Everything is a function of time, so you can seek to any frame.

```js
import { evaluatePassenger, planPassenger, vehicleMotion } from 'parametric-human/solvers';
import { createHold, moveHold } from 'parametric-human/props/holds';

const motion = vehicleMotion('tram');
const plan = planPassenger({ human, motion, hold: 'strap', hand: 'right' });
const strap = createHold(plan.hold);
scene.add(strap);

function draw(seconds) {
  const { hold } = evaluatePassenger(human, plan, seconds);
  moveHold(strap, hold);
}
```

Lengths are in metres, forces in newtons, times in seconds and angles in degrees. An option with a name that is not on this page raises an error that lists the right ones.

## The ride

`vehicleMotion(kind, options)` is a ride from one stop to the next.

| `kind` | Speeds up, brakes (m/s²) | The floor |
|---|---|---|
| `'bus'` | 1.3, 1.8 | shakes the most |
| `'tram'` | 1.0, 1.2 | hums and sways |
| `'metro'` | 1.1, 1.1 | shakes sideways |
| `'train'` | 0.55, 0.7 | sways slowly |
| `'ferry'` | 0.12, 0.15 | rolls on the waves |

- `legs`: your own ride, such as `[{ speed: 9, seconds: 12 }, { speed: 9, seconds: 5, radius: 60 }, { speed: 0, seconds: 8 }]`. The vehicle goes to each `speed` in m/s and holds it. A positive `radius` bends to the left.
- `seed`: other bumps.
- `speed`, `acceleration`, `braking`, `jerk`, `shake`, `waves`: replace a number of the vehicle. `shake: null` gives a smooth floor.

`motion.at(t)` returns the acceleration of the floor `{ x, y, z }` in m/s², with +Z ahead and +X left, and `motion.speed(t)` the speed. A bend and a tilted floor push sideways. For a recorded ride, or a single jolt, pass an object of your own: `{ duration, at: t => ({ x, z }) }`.

## The person

`planPassenger` options:

- `human`: the assembled figure. `motion`: the ride.
- `hold`: `'pole'`, `'rail'` or `'strap'` in a good place for this person, or `null` for none. [`standHold`](#the-hold) places one of your own.
- `hand`: the hand that holds on, `'right'` by default.
- `place`: `{ x, z, yaw }` in the vehicle. With a `yaw` of 0 the person faces ahead, with 90 to the left of the vehicle and with 180 to the rear.
- `stance`: `width` between the feet, `stagger`, how far the left foot is ahead, and `out`, the turn of the toes.
- `person`: `{ mass, strength }`.
- `steps`: `false` keeps the feet where they are. Figures of minors ride along and sway, but a ride that would make one take a step raises an error.
- `letGo`: `false` keeps the hand on its hold, and refuses a ride that would tear it off.
- `seed`: another way to sway, to look around and to get ready for a push. Give people who stand together different ones.

`plan.steps` lists the steps, each `{ side, lift, land }` in seconds, with `back: true` for those that bring the feet together again or lead back to the hold. `plan.releases` lists the times when the hand is off its hold, as `{ lift, reach, hold }`: it comes off at `lift`, reaches out at `reach` and has the hold again from `hold` on. `reach` and `hold` are `null` if the ride ends before that.

A ride that would throw this person over raises a `RangeError` that says when. Nobody falls down in a vehicle: `planFall` of [recovery](recovery.md) shows falls of people who walk, run or stand on a floor that stays still. A hold out of reach, behind the person or in the way of the body or the arm does too.

`evaluatePassenger(human, plan, t, options)` poses the figure and returns:

- `hands`, with elbow and wrist angles in radians, and `held: false` for a hand that is off its hold
- `force`: what each hand pulls with, `{ left: { x, z }, right: { x, z } }`, to the left and ahead
- `margin`: how far inside the shoes the body would come to rest. Negative means it needs a step.
- `lean` of the trunk, `{ x, z }` to the left and ahead
- `pressure`, the point under the shoes that carries the body
- `planted`, `{ left, right }`: the whole shoe is on the floor. `step`: the side of the foot in the air
- `hold` for `moveHold`, with `held`, and `thing` for `moveAid`

A seated person has `hands`, `force`, `lean`, `hold` and `thing`.

Its options are `pose`, for the free arm, the head and the face, `life` from `createIdleLife({ seekable: true })` for breathing and blinking, and `vehicle`, `{ position, quaternion }` of a vehicle that drives through your scene.

After it, run the [helper driver](../CONTRACT.md#rig), and then a [garment controller](drape.md#animate-fitted-clothing) if skirts and coats should hang and swing.

## The hold

`standHold(human, type, options)` returns a hold in the frame of the person, who faces +Z, as `{ type, hand, at, axis, radius, length }`. Pass it to `planPassenger` as `hold`.

Draw the hold at `plan.hold`.

- `hand`: `'right'` by default. `height` of the hand, and `aside`, how far the hold is from the middle at least. By default a rail runs above the head, up to 1.95 m high.
- `at`: `[x, y, z]` of the hand, in place of `height` and `aside`. `axis`: the direction of a rail, across the person by default.
- `radius` of the bar, and `length` of a strap below its rail.

`createHold(plan.hold, options)` builds it.

- `level`: `'live'` by default, one of the [levels](levels.md).
- `ceiling`: how high the vehicle is inside, 2.15 by default. `span`: how much of the rail you see, 1.2 by default.
- `colors`: `{ grip, strap, metal }`.

## With wheels

A `thing` is an [aid with handles](aids.md): `'pram'`, `'pushchair'`, `'rollator'` or your own record. It stands in front of the person with its brakes on.

```js
import { createAid, moveAid } from 'parametric-human/props/aids';

const plan = planPassenger({ human, motion, thing: 'pram', hold: 'pole', hand: 'right' });
const pram = createAid(plan.thing), pole = createHold(plan.hold);

function draw(seconds) {
  const { thing, hold } = evaluatePassenger(human, plan, seconds);
  moveAid(pram, thing);
  moveHold(pole, hold);
}
```

Without a `hold` both hands are on the handles. `hands: 'left'` or `'right'` leaves one free, and `load` is what the thing carries in kilograms.

A `seat` is an aid to sit in: `'wheelchair'`, `'power_chair'`, `'scooter'`, `'scooter_3w'` or your own record. `place` is where it stands.

```js
const plan = planPassenger({ human, motion, seat: 'wheelchair', board: true, place: { x: -0.6, z: 1.7, yaw: 180 }, hold: 'rail', hand: 'left' });
```

- `board: true`: the back of the chair is against a board, as in the wheelchair space of many buses, where people face the rear.
- `hold`: a `'pole'` or a `'rail'` beside the seat. The other hand rests on `'armrests'` or the `'lap'`, as `hands: { right: 'lap' }` says.
- `seed`: other small movements.

`plan.margins` tells how far the thing or the chair is from tipping over (`tip`) and from sliding with its brakes on (`slide`), as shares: 1 is no push at all and 0 is the limit. Below 0 the person keeps it from sliding with up to 120 N. A ride that needs more, or that tips it over, raises a `RangeError`.

## The free hand

A shoulder bag is an [accessory](accessories.md) and stays on. For a hand in a [pocket](solvers.md#hands-in-pockets), call `apply()` of `createPocketHands(human, { left: 'auto' })` after `evaluatePassenger`, in place of the helper driver. To read a [phone](phones.md) with the other hand, give the phone a figure whose `setPose` stands in the vehicle:

```js
import { createPhone } from 'parametric-human/props/phones';
import { createPhoneInteraction } from 'parametric-human/solvers/phone-interaction';

const plan = planPassenger({ human, motion, hold: 'strap', hand: 'right' });
let now = 0, frame;
const rider = { ...human, setPose: pose => { frame = evaluatePassenger(human, plan, now, { pose }); } };
const reading = createPhoneInteraction(rider, createPhone('smartphone'), { hand: 'left', mode: 'scroll', freeHand: 'busy' });

function draw(seconds) {
  now = seconds;
  reading.sample(now);
  moveHold(strap, frame.hold);
}
```

`freeHand: 'busy'` leaves the hand on the hold alone. Use a mode that needs one hand: `read`, `scroll`, `idle`, or `type` with `one_hand_thumb`. In a jolt the phone goes along with the trunk.

## How it works

1. **Balance.** The body stands on the floor as an inverted pendulum with a trunk that can swing about the hips. The ankles move the point of pressure under the shoes. When it reaches their edge, the trunk turns with the fall and holds the rest of the body back, by up to about 29° ahead, 20° to the side and 9° back. Nerves and muscles answer a push after 0.1 s. When the push is over the body swings once past the middle, by up to 20 % of the way, or less than 10 % with a hand on a pole, and comes to rest.
2. **Hold.** A hand on a pole or a rail takes about half of a push, up to 75 and 48 N, and a strap about a third, up to 45 N. Two hands on a pram or a rollator take up to 70 N each. High above the head these forces work on a longer lever. As long as that takes no step, the body sways with the vehicle by 10 cm or more and hangs on the arm. The knees give with the load on the hands, and an arm on a strap straightens. All that people bend their knees for in a push comes to 6 cm at most, and to less where a long step takes the hips down already, so nobody sinks into a squat. Once the push is steady the knees straighten again, within about a second. An arm that gets straight holds up to 300 N. An arm on a pole also braces: when a brake throws the person at the pole, the elbow gives way softly and takes the speed out, the trunk bends by no more than about 14° and the face stays clear of the hand. A strap hangs aslant, in line with the pull, and the hand goes along. Where a hand would come off its hold, the person grips 1.7 times as hard from the start and keeps the arm bent. The elbow follows one path through the whole ride, the cheapest in comfort, room beside the body and turning, so it never jumps from one side to the other.
3. **Letting go.** A hand comes off when the body gets more than 7 cm further away than the arm reaches, or when the arm could only stay on through the head. People let go up to 0.45 s sooner if that saves them steps. The arm goes on for a moment the way it went, folds and comes down in front of the shoulder within 0.75 s, and a strap swings by itself. When the push is over, the person walks back if the hold is out of reach, upright, with a foot 30 cm past the other one every 0.49 s. Before the first step both feet push the body off, so that it falls the way the person goes and never hangs over the toes. The eyes find the hold 0.6 s before the hand sets off, the head turns up to it, and both stay there until the hand has it. After 0.35 s of steady standing the hand goes back in 0.65 s with a bent elbow, opens on the way and closes on the hold.
4. **Steps.** The place where the body would come to rest follows from its position, its speed and the floor. When it leaves the shoes, one foot goes 4 cm past the place where the body will be when it lands. A push that builds up slowly shows where it is going, and the foot goes early. In a sudden one the person knows no more than the body has felt so far. The foot takes 0.17 to 0.2 s in the air and 0.08 s more for each metre. It is at least 8 cm long, so nobody steps on the spot. Of the two feet the one with the shorter way goes, which is seldom the one that has just landed. The feet do not cross, come no further than 0.72 m apart, or 0.86 m in a push beyond 3.2 m/s², and stay as far apart as they are while the floor pushes. If one step is not enough, the next follows 0.12 s after it. When jolts follow each other within a second or so, the [search that catches a stumble](recovery.md#how-it-works) places the feet as well, so that they go one after the other. A foot stops 10 to 20 cm before the pole that the hand holds, unless it passes more than 34 cm beside it. With a hand on a pole a foot that has caught the body stands for at least 0.35 s as a rule, and the other one closes up. Once the push has faded, the arm and the ankles take up what is left of the sway, up to 5 cm past the shoes, without another step. A person who would still fall lifts a foot earlier, steps further or goes down into a lunge, and one who would need more than two steps in a row, or whose hips would sink far, looks for a way with fewer steps and higher hips. The front knee bends, the hips go towards the foot that is far off, and the heel of the foot that stays behind comes up. An ankle bends by about 30°. Where the shin leans further, the heel comes up and the ball of the foot stays in its place. Then that foot comes along if it is far behind. Otherwise people stay where they landed. Only feet far apart come together. When the floor is quiet again and they are 0.24 m further from each other than at first, both feet push the body off and one of them closes up, about 1.5 s after the catch. If the arm does not reach there, both go back to where they stood, one after the other. Somebody who hardly stands on both feet closes them from 8 cm on, and somebody who still hangs on the arm beside the shoes steps under the body within about 0.6 s. While a push of up to 1.4 m/s² lasts, one foot comes a part of the way from 0.42 m sideways or 0.45 m lengthwise on, once the other foot has the weight or a hand holds the rest of it. Without a hold a person takes a second small step inwards if that push stays even.
5. **Between the pushes.** The body sways as in quiet standing. Every five seconds or so the weight goes from one leg to the other: that knee is nearly straight, the other one soft, and the hip on its side drops by up to 8°. People without a hold have more to do: the weight goes over every three or four seconds and never waits between the legs, the hip drops by up to 13°, and ankles, hips and shoulders make small corrections, each at their own pace. Their arms hang a little away from the body, and the one on the high side goes out. The head stays within 9 cm over any two seconds. A free hand comes up in front of the body now and then, and the eyes go down to it. Trunk, head and hanging arms answer the shaking floor like damped pendulums, one after the other. The eyes drift and now and then glance aside, and the head goes after them. People feel a push build up: 0.3 to 0.5 s before one of more than about 0.6 m/s² the knees and hips give by up to 2.5 cm, the trunk leans a little into it and the gaze goes ahead. A jolt, which changes by more than 0.9 m/s² within 0.1 s, finds them as they stand, and the trunk, the knees and the gaze answer it from 0.1 s after it began. In a push beyond 1.9 m/s² they crouch. Who has a pram draws up to it.
6. **Wheels.** Only the fixed wheels have brakes, and rubber on the floor holds 0.6 of the weight on them. When the vehicle brakes, that weight moves to the front wheels, so a chair that faces ahead slides sooner than one that faces the rear. A thing tips over the wheels when the push on its centre of mass is stronger than its weight: a manual chair with a person of 70 kg tips back at 2.1 m/s². On its tyres it rocks by up to 1°. A pram's carrycot can swing up to 2° on the chassis, which carries the handle and wheels.
7. **Seat.** Trunk and head sway like two damped pendulums, as in a [pushed wheelchair](pushing.md). The trunk leans into a push that lasts, and a hand on a pole takes half of it.
8. **Manner.** Each person sways in their own way, which follows from `seed`, height, stance and hold. The push gets to the body up to 0.2 s later in one than in another. The pelvis takes 30 to 60 % of the lean, and the trunk follows 0.09 to 0.17 s after it with 80 %. People with a hold also differ in the pace of the ankles, in how far they lean into the push, or hang back from it with both hands on something, and in how much they pull, as long as that takes no step.
9. **Body.** Pelvis and trunk follow the balance, the knees give a little, take up the shaking and let the body down in good time for a long step. The head stays nearly level, with a small nod as the trunk sets off. In a step it goes along with the trunk for a moment and the eyes look for the floor. The free arms go up and out as soon as the person feels the step coming, the one on the other side of the step furthest, and sink back within 0.7 s after the foot has landed. A push that is hard but takes no step lifts them by a third of that. Otherwise a free arm hangs a little away from the trunk on the side it leans to. The palm lies on the hold in every frame, and the shoulder blade comes up with a raised arm. When the body goes far to one side, the hand slides along its rail or pulls the strap with it, and the trunk goes along with an arm that is stretched out.

In a push that lasts, ahead or back, people without a hold take a step from 0.8 to 1.0 m/s² on and people with one from 1.6 to 1.8. An arm on a rail braces too: thrown forwards, its owner stands up to 2.8. From the side, with the feet apart, it is 1.4 to 1.6 without a hold and 2.0 to 2.4 with one. On a pole the hand stays on in a push of 4.2 m/s² from any side, and on a rail in one of 4. It comes off a strap from about 4 m/s² on, and sooner off one that hangs higher than `standHold` puts it: 5 to 10 cm higher, 3.6 m/s² for 1.2 s is enough. People get through a jolt of 4 m/s² for half a second, and through 3.2 m/s² that lasts, with a hold or without. Beyond about 4.5 m/s² nobody without a hold keeps standing. [Karekla and Tyler 2018](https://discovery.ucl.ac.uk/id/eprint/10059606/) ask vehicles to keep below 0.9 for people without a hold and 2.0 for those with one. On the default ride of a bus a person without a hold takes about 4 steps, on a tram one or two, and one with a hold none.

[Krašna et al. 2021](https://doi.org/10.3389/fbioe.2021.680883) moved the floor under 24 volunteers without a hold. The time from the start of the push until the first foot leaves the floor, on average for people who face the push and for people with their back to it:

| Push | Builds up in | Volunteers | Here |
|---|---|---|---|
| 1.5 m/s² | 0.2 s | 0.41 to 0.51 s | 0.48 s |
| 1.5 m/s² | 0.4 s | 0.54 to 0.63 s | 0.58 to 0.59 s |
| 2.5 m/s² | 2.2 s | 1.24 to 1.26 s | 1.30 to 1.49 s |
| 3.0 m/s² | 0.8 s | 0.58 to 0.67 s | 0.40 to 0.43 s |

The foot is in the air for 0.14 to 0.18 s there and for 0.22 to 0.33 s here. Most volunteers took two or three steps, as people do here. In the push of 1.0 m/s² that builds up in 4.4 s more than half of the volunteers stepped, and here people lean into it.

For a person in a sweater, trousers and shoes, on one core of a cloud server: planning a ride of 38 s takes 0.1 to 0.7 s, and up to 3 s the first time, while the hand is fitted to its hold. It takes one to several seconds longer for a ride with a push that tears the hand off, or on which a person has to try several ways to step. A frame takes 6 ms at the [level](levels.md) `crowd` and 30 ms at `live`, most of it in `setPose`. A coat over a shirt adds 1 to 2 ms.
