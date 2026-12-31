# Uneven ground and athletic movement

Two optional modules for adults. `parametric-human/solvers/terrain` sets feet down on any surface you can describe. `parametric-human/solvers/athletic` throws, catches, jumps, steps down and stretches. Nothing of them loads until you import it.

Everything here takes an assembled figure and returns a controller. `sample(seconds)` poses the figure for that moment, for any second from 0 to `duration` in any order, and lays its clothes. `dispose()` ends the controller, not the figure. Positions are world metres with Y up. `yaw` is in radians, positive to the right.

## Describe the ground

`sample(x, z)` returns the height of the surface, or an object:

| Field | Unit | Default | Meaning |
| --- | --- | --- | --- |
| `y` | m | required | Height of the surface |
| `normal` | direction | from the heights | Upward normal, `[x, y, z]` or `{ x, y, z }`. It sets the slope that grip must hold. The feet follow the heights. |
| `compliance` | m | from `surface` | How far the shoe of a 70 kg adult sinks under full load |
| `friction` | – | from `surface` | 0.8 dry floor, 0.1 wet ice |

`surface` fills in what the callback leaves out: `firm`, `grass`, `gravel`, `sand`, `snow`, `wet`, `ice`, or your own `{ compliance, friction }`. `SURFACES` lists their values. `mass` in kilograms scales how far soft ground gives. Heights may jump, so a kerb is a comparison.

## Walk over it

```js
import { createTerrainWalk, createTerrainStance } from 'parametric-human/solvers/terrain';

const beach = createTerrainWalk(human, {
  sample: (x, z) => ({ y: .08 * z + .02 * Math.sin(5 * x), compliance: z > 2 ? .034 : 0 }),
  targetPos: { x: 0, z: 4 },
});
// In the render loop, with the seconds since the start.
function walk(seconds) {
  beach.sample(Math.min(seconds, beach.duration));
}
```

`createTerrainWalk` takes every option of [`planFootsteps`](walking.md) except `ground`, and `plan` is what that returns, so `assessRoute` and `pressFootprints` work with it. Feet look for places that hold the whole sole, ankles take the slope and the camber, a swinging knee lifts the shoe over what is in its way, and the hips stay as high as the lower leg allows.

- **Soft ground** gives by a different amount under the heel and under the forefoot. The heel comes down first and hardest and goes in deepest, unless the ground there is firmer.
- **Slippery ground** makes the whole walk careful once any part of the way has a friction below 0.34: shorter steps, a flatter foot at contact, arms held out.

`readTerrain(sample, options)` returns the ground on its own, for `planFootsteps({ ground })` or for `ground.height(x, z)`.

## Stand on it

`createTerrainStance` lays any other pose on the terrain: idle life, a gesture, a clip or a pose entry made for a flat floor. Call `conform()` once after each pose.

```js
const hill = createTerrainStance(human, { sample: (x, z) => .2 * x + .1 * z });
human.setPose({ surfaceY: 0, joints: { shoulder_l: { raise: 50 }, elbow_l: { flex: 80 } } });
hill.conform();
```

Each foot keeps its place, its turn and its height above the floor of the pose, which is `floor` (0 by default). The hips ride between the two feet and come down as far as the lower leg needs, and the knee on the higher side bends. Trunk, head and arms keep their shape.

## Throw and catch

```js
import { createCatch, createThrow } from 'parametric-human/solvers/athletic';

const thrown = createThrow(human, { style: 'overhand', hand: 'right', target: { x: 0, y: 1.4, z: 9 } });
function play(seconds, ball) {
  const { ball: { position, quaternion } } = thrown.sample(seconds);
  ball.position.copy(position);
  ball.quaternion.copy(quaternion);
}
```

`createThrow` takes `style` (`'overhand'` or `'underhand'`), `hand`, `target`, `speed` in m/s and the `radius` of the ball. It sets the pace of the movement and its last turn so that the hand itself moves with the speed and direction that carry the ball to the target. The ball leaves the fingers without a jump and arrives at `arrival` seconds. A speed that cannot reach the target raises an error that says what would.

`createCatch` takes `hands` (`'two'`, `'left'` or `'right'`), `from`, `at`, `speed`, the `start` second at which the ball leaves the other person, and `radius`. The eyes follow the ball. The hands are up and open before it is there, start to go back with it a tenth of a second before contact and take 6 to 24 cm to stop it. Fingers point up for a high ball and down for a low one. A ball out of reach raises an error.

To pass a ball, plan the catch first and aim the throw at it:

```js
function pass(thrower, catcher, at) {
  const throwing = createThrow(thrower, { target: at });
  const { position } = throwing.sample(throwing.release).ball;
  return [throwing, createCatch(catcher, { hands: 'right', from: position.clone(), at, speed: throwing.speed, start: throwing.release, position: { x: at.x, z: at.z + .4 }, yaw: Math.PI })];
}
```

## Jump, hop and step down

```js
import { createJump, createStepDown } from 'parametric-human/solvers/athletic';

const kerb = (x, z) => z < .25 ? .16 : 0;
const hop = createJump(human, { height: .1, distance: .6, tuck: .15, terrain: kerb });
const step = createStepDown(human, { distance: .5, lead: 'left', terrain: kerb });
```

`createJump` leaves with both feet: a dip with the arms back, a push with the arms coming up and ankles, knees and hips straightening, a flight with the legs drawn up by `tuck` (0 to 1), and a landing on the balls of the feet. `height` is how far the centre of mass rises after take-off. The harder the landing, the deeper ankles, knees and hips give. `terrain` takes the same callback as above, or the result of `readTerrain`, and the feet land on whatever is `distance` metres ahead: lower for a ledge, higher for a box. `takeoff`, `touchdown`, `impact` (m/s) and `drop` tell what was planned.

`createStepDown` goes down one foot first, up to 0.45 leg lengths. Toes stand about 0.2 m ahead of `position`.

## Warm up

`createStretch(human, { kind, side, hold })` goes into a stretch, holds it for `hold` seconds while the body breathes and sways, and comes back.

| `kind` | Movement |
| --- | --- |
| `overhead` | Both arms up, heels just off the ground, a slow bend to each side |
| `hamstring` | One heel ahead with the leg nearly straight, hips back, the hand closes over the toes and the other rests on the thigh of the bent leg |
| `quad` | On one leg, the hand holds the other ankle behind the seat, the free arm balances |
| `calf` | One foot far back with the heel down and the knee straight, the front knee bent, both hands on the front thigh |
| `twist` | Arms at chest height, the trunk turns to `side` |

`side` is the leg that gets stretched, or the way the trunk turns. With `wall: true` the hands of a calf stretch lie flat on a wall instead. Put your wall `stretch.wall` metres ahead of `position`, upright and across the way the person faces.

Hands that hold on are fitted to the limb over what the person wears, skin on cloth, and then move with it. Where an arm is too short for the ankle, the trunk leans towards it. This takes about a second when you create the stretch. Create it before you show it, and again after a change of clothes or shoes.

## Method

Curves give the turn of pelvis, chest and head, the footprints and the arms. The hips then move until the centre of mass of the whole body lies where the movement needs it: over the standing foot in a quad stretch, on a parabola in a jump. Segment masses are those of Winter. In flight the centre of mass falls at the figure's [gravity](gravity.md), 9.81 m/s² unless you set another. On the ground it follows curves that match its position, speed and acceleration at take-off and landing.

A throw turns the pelvis first, then the trunk, then swings the elbow open and snaps the wrist. In a pitch the pelvis is fastest at 28 to 35 % of the time from foot contact to release and the trunk at 47 to 53 % (Fortenbaugh). The curves keep that order for an easier throw. They come from one hand-made movement for each style, not from a recording, and so do the jump, the catches and the stretches. The depths and friction in `SURFACES` are typical choices.

## Sources

| Used for | Source |
| --- | --- |
| Segment masses and centres | Winter DA (2009), Biomechanics and Motor Control of Human Movement, 4th ed., table 4.1 |
| Proximal-to-distal order of a throw | Putnam CA (1993), [J Biomech 26 Suppl 1:125–135](https://pubmed.ncbi.nlm.nih.gov/8505347/) |
| Timing of pelvis and trunk | Fortenbaugh D, Fleisig GS, Andrews JR (2009), [Sports Health 1:314–320](https://pmc.ncbi.nlm.nih.gov/articles/PMC3445126/) |
| Arm swing in a jump | Lees A, Vanrenterghem J, De Clercq D (2004), [J Biomech 37:1929–1940](https://pubmed.ncbi.nlm.nih.gov/15519601/) |
| Gait on ground that may be slippery | Cham R, Redfern MS (2002), Gait Posture 15:159–171 |
| Walking on sand | Lejeune TM, Willems PA, Heglund NC (1998), [J Exp Biol 201:2071–2080](https://pubmed.ncbi.nlm.nih.gov/9622579/) |
