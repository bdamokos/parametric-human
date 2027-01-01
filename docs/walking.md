# Walking on real ground

`planFootsteps` plans one walk from the first weight shift to the moment the body has settled, on a level floor or on the ground you give it. `evaluateLocomotionPose` poses the skeleton at any second of it. This page covers the ground, the person and what a route asks of them. The [basic options](solvers.md#walking) are in the solver guide.

```js
import { assessRoute, createArrival, groundStairs, planFootsteps, planStanding } from 'parametric-human/solvers';

const seed = 4, targetPos = { x: 0, z: 4 };
const ground = groundStairs({ rise: .17, run: .29, count: 5, start: 1 });
const mark = { root: { ...targetPos, yaw: 0 }, surfaceY: ground(targetPos.x, targetPos.z) };
const standing = planStanding(human, { seed, ground, mark }); // how the person stands at the top
const route = planFootsteps({
  skeleton: human.skeleton, targetPos, ground, seed, standing,
  walker: { age: 72, sex: 'female', weaker: { side: 'left', strength: .6 } },
});
const report = assessRoute(human.skeleton, route); // margins and knee effort, step by step
const arrival = createArrival(human, { route, seed });

// Call this in your render loop. It poses the whole figure, for as long as you like.
function walk(seconds) {
  arrival.pose(seconds);
}
```

With `standing` and `createArrival` a person comes to rest: the walk goes over into [a stance of its own](life.md#arrive-and-stand), and the figure keeps breathing and shifting its weight. To write only the joints of the walk, after your own `human.setPose(...)`, call `evaluateLocomotionPose(human.skeleton, route, seconds)`. It holds its last pose from `route.duration` on.

`human` is a [loaded figure](../README.md). Positions are world metres with Y up, and the walk starts where `startPos` says, by default at the origin. The solver places the pelvis itself, so leave `human.root` where it is. Any second can be posed in any order, for scrubbing and for offline frames.

On an assembled figure the solver reads the sole of the shoe or bare foot the figure is wearing. Change shoes, scale or proportions, and plan again.

## Carrying

`carrying` leans the trunk over a load, so that the two together stay over the feet: `planFootsteps({ skeleton, targetPos, carrying: { share: .15 } })`. The lean comes in with the walk and goes out as it ends. The steps stay the same.

| Field | Unit | Default | Meaning |
| --- | --- | --- | --- |
| `share` | – | 0 | Weight of the load as a share of body weight, 0 to 1 |
| `behind` | m | 0.22 | How far the load lies behind the hips. A load in front is negative, such as −0.22 for a baby on the chest |
| `above` | m | 0.3 | How far it lies above the hips |

For the whole change of a walk, with shorter steps, the turn of the pelvis, the shoulders and the swing of each arm, take `carriedLoad` from `parametric-human/solvers/carrying`. [Walk with a load](carrying.md) describes it for backpacks, shoulder and crossbody bags, cases, totes and boxes, and closes the hands round them.

An array holds several loads. A [mood](#moods) that bends the trunk the same way shares its lean with the load: somebody tired under a pack of 30 % leans about 20°, less than the two leans added up.

## Pregnancy

A figure with a [`pregnancy`](../CONTRACT.md#assembling-a-human) walks slower, with its feet further apart, and turns less at pelvis and chest. The body goes further over the foot that carries it, and the back stays hollow. All of it grows with the belly.

| From no pregnancy to the last weeks | Measured | Female figure |
| --- | --- | --- |
| Hips from side to side | 4.6 to 6.0 cm | 4.0 to 5.2 cm |
| Neck from side to side | 4.7 to 6.5 cm | 5.3 to 6.5 cm |
| Speed | 1.47 to 1.28 m/s | 1.31 to 1.16 m/s |
| Step width | 1.0 cm more | 1.4 cm more |

The measurements are those of [McCrory and others 2014](https://doi.org/10.1016/j.jbiomech.2014.07.009). [Gilleard 2013](https://doi.org/10.1186/1471-2393-13-71) followed women through the second half of pregnancy and found steps 1.2 cm wider in week 38 than in week 24, and less turn of the pelvis. At rest the feet stand 3.5 cm further apart. [Opala-Berdzik and others 2015](https://doi.org/10.1371/journal.pone.0124207) measured 2.2 cm.

## Raised heels

A walk follows the heels of the shoes that a figure has on: the evening pump and the block heel of the [wardrobe](wardrobe.md), and open shoes with their `heelHeight`. Plan the route once the shoes are on. `heels` sets another height in metres, from 0 to 0.13, or `{ left, right }`. `heels: 0` walks as in flat shoes. People who [pass or queue](meeting.md) follow their shoes too.

| At 6 cm over a flat shoe | Measured | Figure |
| --- | --- | --- |
| Speed and stride | 4 to 9 % less at the same beat, [Esenyel and others 2003](https://doi.org/10.7547/87507315-93-1-27), [Tanigawa and others 2025](https://doi.org/10.1371/journal.pone.0327250) | 6 to 7 % less |
| Knee as the foot lands, under load and in the swing | 5° and 4° more, 4.5° less, Esenyel | 3.5° and 4° more, 5° less |
| Foot to the floor as it lands and leaves | about 20 % flatter, Tanigawa | 18 and 21 % flatter |
| Stance | 1.3 % of the stride longer at 8 cm, [Totorean and others 2026](https://doi.org/10.3390/life16060977) | 1.5 % longer |

Studies disagree on the speed. The 75 women of Totorean and others walked no slower in heels of 8 and 12 cm (1.54 m/s) than in flat shoes (1.52 m/s).

The pelvis tips forward by up to 2° and keeps its turn on the shorter steps. The hollow of the back changes no further, as [one study](https://pubmed.ncbi.nlm.nih.gov/28407504/) found it flatter in heels and others deeper.

## Running on the level

Set `gait: 'auto'` to let a route on firm, level ground accelerate from standing through a walk into a run and brake back to standing. Plan a straight route with room to build speed and slow down. If the route is too short to run or the requested pace is below the transition speed, the figure walks.

```js
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';

const runningRoute = planFootsteps({
  skeleton: human.skeleton,
  targetPos: { x: 0, z: 20 },
  gait: 'auto',
  speed: 3.5,
  strike: 'midfoot',
});
function move(seconds) {
  return evaluateLocomotionPose(human.skeleton, runningRoute, seconds);
}
```

- `speed` sets the cruise target in m/s. For a leg length of 0.82 m, 2.5 m/s is an easy jog, 3.5 m/s is a run and 4.5 m/s is the upper limit. Multiply these by `Math.sqrt(measureLegLength(skeleton) / .82)` for the same gait on a taller or shorter person. Omit `speed` for the scaled easy jog.
- `strike` selects `'heel'`, `'midfoot'` or `'forefoot'`. The default is heel below the scaled equivalent of 3.35 m/s and midfoot above it. This default is an animation choice. Fukuchi et al. found no systematic change in strike pattern with speed in their runners.
- The transition centres on Froude 0.5, about 2 m/s for a leg of 0.82 m. The overlapping contacts of a walk shorten until a gap opens between the trailing toe leaving the floor and the leading foot landing. Cadence, arm swing and posture change over the same steps.
- On a running route, `route.steps` records each `lift`, `land` and `takeoff` in seconds. `route.flights` gives the open intervals between feet, as `{ from, to, step }`. During an interval `frame.airborne` is true and `frame.mass` follows a parabola under 9.81 m/s² of gravity. Mass is estimated from the posed body segments. `frame.feet[side].patch` gives `'heel'`, `'flat'` (midfoot), `'ball'` or `null`.
- Running takes a route that faces straight ahead. Ground slopes, steps, loads, walking moods, mobility profiles and custom opening or closing stances belong to walking routes, and so does other [gravity](gravity.md). Use `assessRoute` on walking routes.

The running curves use the shorter stance, loading dip and swing-knee timing described by [Novacheck (1998), Figures 2, 3 and 6](https://doi.org/10.1016/S0966-6362(97)00038-6). The cadence and lower-limb ranges use [Fukuchi et al. (2017), Figure 3 and Table 4](https://doi.org/10.7717/peerj.3298), which report 162, 171 and 183 footfalls/min and peak swing knee flexion of 94°, 109° and 119° across the three paces. The curves are procedural and the package includes no motion-capture data.

## Ground

`ground` is a height callback `(x, z) => metres`, or an object. Every field except `height` takes a callback or a constant.

| Field | Unit | Default | Meaning |
| --- | --- | --- | --- |
| `height(x, z)` | m | required | Height of the surface. It may return all four fields in one object. |
| `normal` | direction | from the heights | Upward normal, `[x, y, z]` or `{ x, y, z }`. The feet are placed on the heights. `normal` only sets the slope that grip must hold, for heights too coarse to show it. |
| `sink` | m | 0 | How far a loaded sole presses in, at most 0.2 m |
| `friction` | – | 0.8 | Dry floor 0.8, wet tiles about 0.3, wet ice about 0.1 |

Four functions return a height callback. They face +Z, and a walk from the origin meets them after `start` metres.

| Function | Shape |
| --- | --- |
| `groundStairs({ rise, run, count, start })` | Stairs up, or down with a negative `rise`. `count: 1` is a kerb. |
| `groundSlope({ pitch, roll, start, length })` | A ramp of `pitch` degrees and a side slope of `roll` degrees |
| `groundCobbles({ size, height, uneven, seed, start, length })` | Rounded setts in offset rows |
| `groundHeightfield({ heights, columns, rows, width, depth })` | A grid of heights, for scans and terrain |

To turn or move a shape, wrap it. Stairs that begin at `(2, 5)` and climb towards +X:

```js
const flight = groundStairs({ rise: .17, run: .29, count: 5, start: 0 });
const ground = (x, z) => flight(5 - z, x - 2);
```

The figure looks for footholds along the whole route before the first step. It shortens or stretches its steps on the way to a kerb, comes up close to a flight of stairs, takes it one tread at a time, steps aside a few centimetres for a better stone and leads with the stronger leg going up and the weaker one going down. A rigid sole rests on the highest points under it, so it bridges the joints between stones and hangs over a narrow tread. Going up, the foot rises first and travels after. Going down, it passes over the edge and is then lowered. It clears what lies in its way. The head bends towards a stair before the first tread, stays a step or two ahead of the feet and comes up again on the last treads. The first two or three steps beyond a stair are shorter and slower, most of all for a weak or limping walker.

The hip on the higher tread lifts as the foot lands. The trunk turns with the step and leans into the climb over the first two treads. Going down it stays a little back through the landing. The walker's `seed` sets the rhythm of the small nod within each step and how the lean varies from tread to tread.

A stop or a start where the shoes do not fit, such as the middle of a tread, moves along the walk to the nearest place where they do, at most 18 cm for a leg of 0.82 m. `route.startPos` and `route.targetPos` are the places after that, and `route.moved.start` and `route.moved.stop` say how far they moved, in metres. Feet you give with `leftFoot` and `rightFoot` stay where they are.

- **Slippery ground** asks for shorter steps, a flatter foot at landing and more time on both feet, only where the slippery part lies.
- **Soft ground** gives way under the weight and stays down. `footprintsAt(route, seconds)` lists the prints made so far. `pressFootprints(route, seconds, rest, out)` presses them into the vertices of a ground mesh.

### Both feet on every step

Small children, older people, somebody with a sore knee and whoever carries a lot bring both feet on to a step before they take the next one. Ask for it with `stairs: 'step-to'`:

```js
const careful = planFootsteps({
  skeleton: human.skeleton,
  targetPos: { x: 0, z: 4 },
  ground: groundStairs({ rise: .17, run: .29, count: 5, start: 1 }),
  stairs: { pattern: 'step-to', lead: 'left' },
});
```

One foot takes every edge, up and down, and the other comes to stand beside it. `lead` names that foot. Left out, it is the stronger one going up and the weaker one going down for a walker with a `weaker` leg, and the right one for everybody else. Each step takes longer than in an ordinary climb, with a moment of rest on both feet. Steps lower than 6 cm and slopes are walked as usual. It goes with every `walker`, `mood`, [load](carrying.md) and `profile`, and a [hand on the rail](#a-hand-on-the-rail) moves on while both feet stand.

## The walker

`walker` says what a person can do. Give any of these, and `age` fills in the rest with a typical value.

| Field | Unit | Typical at 30 | Meaning |
| --- | --- | --- | --- |
| `age` | years | 30 | 16 to 110. Only used for what you leave out. |
| `sex` | – | mean of both | `'female'` or `'male'`, for typical strength |
| `speed` | m/s | `sqrt(0.22 × 9.81 × L)` | Comfortable speed on the level, with `L` the leg length in metres |
| `strength` | N·m/kg | 1.7 women, 2.3 men | Peak knee extension per kilogram of body mass |
| `ankle` | degrees | 42 | Furthest the shin leans forward over a flat foot, knee bent |
| `knee` | degrees | 110 | Furthest the knee bends under load in comfort |
| `balance` | 0 to 1 | 1 | 1 is steady. Less gives shorter, flatter steps with more time on both feet. |
| `weaker` | – | none | `{ side, strength, ankle, knee }`. Here `strength` is a share of the other leg, from 0 to 1. The figure limps, and takes stairs with [both feet on each step](#both-feet-on-every-step), slowly, when one leg needs it. |
| `spread`, `seed` | – | 0, the seed of the walk | `spread: 1` draws a person from the range found at that age. The same seed gives the same person. |

`typicalWalker(options)` returns the completed record, which is also on `route.walker`. A sporty 80-year-old is `{ age: 80, speed: 1.35, strength: 1.6 }`.

Every walk varies a little from step to step. On stairs the time on each tread varies too, and whoever brings both feet on to every tread rests a little longer now and then. `seed` picks the variation, `variability` scales it, and `variability: 0` gives perfectly even steps.

## Moods

`mood` lets a walk show how somebody feels. It takes a name, or how much of each from 0 to 1.

```js
const home = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 8 }, mood: { tired: .7, cold: .4 } });
```

| Mood | Pace | Body |
| --- | --- | --- |
| `tired` | 34 % slower, uneven, feet hardly lifted at the heel and toe | Trunk hangs forward, shoulders sink, arms dangle, knees stay soft |
| `hurried` | 36 % faster, mostly in quicker steps | Trunk forward, eyes ahead, elbows bent, fists loosely closed, arms swing far |
| `cold` | Short, quick steps | Shoulders up and forward, chin down, forearms folded in front of the belly, fists closed |
| `relaxed` | 16 % slower | Leans back a little, loose hips and shoulders, arms swing freely |
| `confident` | 10 % faster, long steps | Chest open, head high, elbows out, wide arm swing |
| `sad` | 26 % slower, short steps | Head bowed low, back rounded, more sway from side to side, arms hang almost still |

Moods add up, need not sum to 1 and change smoothly with their amounts. They change the pace and posture that `walker` gives, so an old, weak or limping person can be tired or in a hurry too, and stairs and slopes are walked as usual. The feet stay planted. `speed` in m/s overrides the pace of the mood. The figure takes up the posture in the first 0.8 s and lets go of it in the last 0.9 s, so the walk still joins any stance at both ends. `WALKING_MOODS` lists the values.

Against the cold, hands can also go into [pockets](solvers.md#hands-in-pockets). Call `apply()` of `createPocketHands(human, { left: 'auto', right: 'auto' })` after each `evaluateLocomotionPose`.

Slow pace, small arm swing, a bowed head, a rounded back and more sway in sad walkers follow the two studies under [Sources](#sources). How large each change is, and the other moods, are animation choices.

## Turning round

Who sets off to the side or back by more than 65° on level ground walks out of the turn. The eyes go first, then the head, the chest, the hips and the feet.

| Turn by 180° | Measured, 22 and 67 years | The figure at 22 and 67 |
| --- | --- | --- |
| Time | 2.3 s and 2.5 s | 2.3 s and 2.3 s |
| Head ahead of the chest at most | 22° and 19° | 21° and 18° |
| Head ahead of the hips at most | 28° and 20° | 26° and 22° |
| Fastest turn of the head | 173°/s and 140°/s | 143°/s and 111°/s |

The people measured turned on the spot, as fast as they safely could. That older people than these take still smaller steps and hold head and chest closer together is an assumption.

The walk moves the head but not the eyes. To let them lead, turn them after each pose:

```js
const back = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: -3 } });
const pose = evaluateLocomotionPose(human.skeleton, back, .8);
human.updateOptics({ eyes: { yaw: (pose.headYaw - pose.gazeYaw) * 180 / Math.PI, pitch: 0 } });
```

## Stopping

The step before the last is shorter, the trunk leans back into the braking foot while the hips sink behind it, the other foot closes in, and the hips roll a few millimetres past their final place and settle. `route.duration` includes the settling, about 1.4 s after the last footfall. `route.arrival.feet` is the second at which the last foot lands. With a [`standing` plan](life.md#arrive-and-stand) the last two feet land in a stance of its own, and idle motion takes over while they do, on level ground and on slopes. Without one the figure keeps the last pose of the walk. Where a foot lies on a slope or stones, `route.steps.at(-1).to.rest` tells, with its slopes `along` and `across`.

Somebody who [trips, slips or is shoved](recovery.md) on the way, also on stairs or in a run, catches the balance and goes on.

## A hand on the rail

```js
import { planHandrail, evaluateHandrail } from 'parametric-human/solvers';

// Rail beside the stairs above: centre line from start to end, in metres.
const rail = planHandrail({
  skeleton: human.skeleton, route, radius: .02,
  points: [[.36, .9, .65], [.36, 1.07, 1], [.36, 1.75, 2.16], [.36, 1.75, 2.56]],
});

// Straight after evaluateLocomotionPose, for the same second.
function holdRail(seconds) {
  evaluateHandrail(human.skeleton, rail, seconds);
}
```

Up a stair the hand comes to the rail close to the body, glides on with it and closes. It holds while the body climbs past, then lifts about 3 cm and takes the next hold in 0.4 to 0.6 s, with the elbow well bent. Down a stair and on the level a loose hand runs along the rail a little ahead of the body. As a foot lets the body down the hand slows and closes, harder for someone who needs the rail, and loosens again. No two holds are quite alike.

During a hold the wrist stays where it is. All four fingers close until they touch the rail, and loosen as the hand moves on. Someone with a weak leg or poor balance, or who brings both feet on to every step, moves the hand while both feet are down. The last hold ends beside the body, and the hand goes straight into its swing. The feet, trunk and other arm are untouched.

- `rail` chooses **when** to use the rail. Omit it or give `'hold'` to take the rail wherever it is in reach. Use `'off'` to leave the arm free.
- `rail: { from: 3, to: 6 }` asks for contact from the third through the sixth tread. Count risers over 6 cm beside **this rail**, starting at 1 in walking order. Count along the sloping parts in the direction the rail rises or falls with the walker. For a level rail, count along its whole length. Continue across flights served by the same rail. A kerb before the rail and a foot joining the other on a tread add nothing. Both bounds are inclusive. Omit `from` to take the rail at the start or `to` to keep it to the end. The reach starts before the first selected tread and the arm swings free after release.
- `rail: 'auto'` lets the walker choose. Only this setting samples a choice. For a person from `samplePeople`, pass `walker: person.walker` to `planFootsteps` and `rail: 'auto', seed: person.id` to `planHandrail`. Older walkers and people going down reach for support more often. A long climb can prompt a late pickup, and a steady walker may let go partway. These are animation choices. With a weaker leg, strength below 1.1, balance below 0.7, age 75 or more going down or `stairs: 'step-to'`, the walker asks for support throughout. On a route without risers, `'auto'` asks for the whole rail.
- `grip` chooses **how** the hand travels while in contact. Use `'hold'` for successive fixed grips or `'slide'` for one moving grip. By default the hand holds uphill and slides elsewhere. It also slides uphill for part of a flight or when `'auto'` calls for continuous support. An explicit `grip` takes precedence over that default.
- `seed` varies the holds. `variability` runs from 0 to 3 and controls variation within the chosen span.
- `points` are two or more corners of the centre line. Plan the walk 0.35 to 0.5 m beside it. Any closer and the arm has to fold up to pass. `radius` runs from 0.01 to 0.04 m.
- `body` poses the figure for a time in seconds when more than the walk moves it, such as `t => evaluateAided(human, plan, t)` for someone with [a stick or a crutch](walking-aids.md#stairs) in the other hand. The hand then meets the rail from where the shoulder really is.
- `side` picks `'left'` or `'right'`. By default the hand nearer the rail takes it.
- Heights of 0.85 to 1 m above the edge of the treads suit the built-in bodies. A rail beside the body that is too high or too low for it throws a `RangeError` that says by how much. The highest is about 1 m on the way up, 1.05 m on the way down and 1.2 m on the level. For a woman of 1.50 m it is 0.9, 0.95 and 1.05 m.
- `rail.use` gives the chosen `'hold'`, `'off'` or inclusive tread range. `rail.holds` lists the actual contacts within reach. Each has `s`, metres along the rail where it begins, and `touch`, `from` and `until`, the seconds when the hand reaches the rail, takes hold and lets go. A sliding hand has one entry. The list is empty for `'off'` or a rail too far to the side.
- `evaluateHandrail` returns `hold`, the number of the current hold or `null` while the hand moves, and `miss`, the distance in metres between wrist and target.

The rail does not change the steps, and `assessRoute` takes no weight off the legs for it.

## What a route asks

`assessRoute(skeleton, route, { mass, load, references })` measures each step of a planned walk. `mass` is the body mass and `load` what the person carries, in kilograms.

| Field of a step | Unit | Flagged by default |
| --- | --- | --- |
| `clearance` | m, smallest gap under the swinging sole | below 0.02 over an edge |
| `support` | share of the sole with ground under it | below 0.8 |
| `kneeMoment` | N·m/kg, knee extension | – |
| `effort` | share of that leg's `strength` | above 1 |
| `kneeFlex`, `shinLean` | degrees, under load | beyond the walker's `knee` and `ankle` |
| `frictionUsed`, `frictionThere` | – | less than 0.1 to spare |
| `duration`, `length`, `rise` | s, m, m | – |

`report.high` lists every flag as `{ step, side, margin, value, reference, reason }`. Change the limits with `references`.

The report states demand, for comparing one stair, shoe or person with another. High effort or little clearance are reasons to look at a handrail or a lower riser. It does not certify a stair as safe. The knee moment comes from the balance of forces on the moving body and is scaled to force-plate measurements on stairs. Tests of older adults on stairs have found the knee working at anything from [42 %](https://eprints.lancs.ac.uk/id/eprint/235936) to [120 %](https://strathprints.strath.ac.uk/id/eprint/37368) of its measured maximum, depending on how the maximum was measured. Compare `effort` between cases.

## Compared with recorded people

Means and standard deviations between people. The figures are the two built-in bodies on default settings.

| Measure | People | Figure |
| --- | --- | --- |
| Level, comfortable: side-to-side travel of pelvis, shoulders, head | 4.2 ± 0.9, 4.8 ± 1.5, 4.7 ± 1.8 cm | 3.8 to 4.0, 4.7 to 5.0, 5.1 to 5.4 cm |
| Pelvis turn, twist between shoulders and pelvis | 9.9 ± 3.7°, 15.8 ± 4.4° | 10.0°, 16.7° |
| Knee bend as the heel lands | 5 ± 5° | 7° |
| Knee bend as the toe leaves the ground | 45 ± 5° | **38°** to 42° |
| Way the foot has gone halfway through its swing | 56 % | 58 % |
| Pelvis rise and fall | 3.9 ± 0.8 cm | 3.5 to 4.2 cm barefoot, **2.8** to 3.5 cm in shoes |
| Stop: length and time of the step before the last, against a steady one | 0.89 ± 0.08, 1.04 ± 0.04 | 0.86 to 0.90, 1.02 to 1.04 |
| Stop: hip speed at the last two footfalls, against cruising | 0.87 ± 0.09, 0.29 ± 0.03 | **0.70**, 0.32 |
| Stop: peak braking | 3.4 ± 0.7 m/s² | 4.1 m/s² |
| Stop: hips sink while braking, against standing | 5.0 ± 0.8 cm | 5.5 to 5.8 cm |
| Stop: time from the last footfall until the hips stay below 5 cm/s, median and middle half of 91 stops | 0.9 s, 0.55 to 1.6 s | 0.65 s |
| Stop: way of the hips still to go 0.2, 0.4 and 0.6 s after the last footfall | 4.3 ± 1.6, 1.8 ± 1.2, 0.6 ± 0.9 cm | 5.8, 2.2, 0.4 cm |
| Stop: hips pass the mark by | 0.65 ± 0.45 cm | 0.6 cm |
| Stairs, risers of 11 to 18 cm: time for two steps, up and down | 1.20, 1.11 s | 1.20 to 1.22, 1.12 to 1.14 s |
| Peak knee extension moment up, risers 11 and 18 cm | 0.85 ± 0.23, 1.18 ± 0.27 N·m/kg | 0.5 to 0.9, 1.0 to 1.3 |
| Peak knee extension moment down, risers 11 and 18 cm | 1.13 ± 0.25, 1.32 ± 0.24 N·m/kg | 0.8 to 1.0, 1.2 to 1.4 |
| The same on the first step down from a landing | 1.14 ± 0.29, 1.42 ± 0.29 N·m/kg | **1.4 to 1.9**, 1.3 to 1.7 |
| Furthest the ankle bends, up, risers 11 and 18 cm | 14 ± 3°, 17 ± 3° | 13 to 18°, **28 to 29°** |
| Furthest the ankle bends, down, risers 11 and 18 cm | 27 ± 2°, 29 ± 3° | 27 to 30°, **32 to 35°** |
| Quickest straightening of the knee before a foot lands on a lower tread, 18 cm | 380°/s | 350°/s |
| Toe over the edge it lands on, going up | 4.1 ± 0.8 cm | 4.9 to 5.1 cm |
| Toe over the edge it passes, going up | 11 ± 3 cm | 8.3 to 8.5 cm |
| Toe over a 12 cm kerb | 11.8 ± 3.0 cm | 10 to 11 cm |
| Peak knee bend over a 12 cm kerb | 96° | 100 to 104° |
| Ramp of 18° up and down: speed | 0.95 ± 0.22, 0.97 ± 0.23 m/s | 1.09 to 1.12, 1.02 to 1.03 m/s |
| Ramp of 18° up: trunk lean | 20 ± 5° | 15° |

Values in bold lie outside one standard deviation. The recorded people have legs of 0.92 m on average, the built-in bodies 0.82 and 0.86 m. On stairs the shin of the figure leans further over the foot, and on low stairs it drops onto the first step down harder than people do. Its knee is less bent as the toe leaves the ground. Side slopes, cobbles, ice and soft ground follow the direction and size of published findings, one study each, and have not been compared curve by curve.

## Cost

Processor time for a dressed figure on an Intel Core Ultra 9 185H, routes of 4 to 5 m:

| Call | Time |
| --- | --- |
| `planFootsteps`, level | 3 to 5 ms |
| `planFootsteps`, slope, stairs, cobbles | 90 to 190 ms |
| `evaluateLocomotionPose`, first call on a route | 40 to 330 ms |
| `evaluateLocomotionPose`, any later call | 5 to 10 ms, nearly all to keep the arms clear of the clothes. 0.2 to 0.4 ms with `armSwing: false`. |
| `evaluateHandrail` | 2 ms |
| `planHandrail` | 100 to 450 ms |
| `assessRoute` | 80 to 280 ms |

Plan and assess before the walk starts, not between two frames. A plan holds functions and belongs to one skeleton, so pose it in the thread that made it. The solver moves the skeleton, so every level of detail and every garment follows the same steps.

## Sources

| Used for | Source | Licence |
| --- | --- | --- |
| Level walking | [Schreiber and Moissenet 2019](https://doi.org/10.6084/m9.figshare.7734767), 50 people | CC BY 4.0 |
| Walking and age | [Van Criekinge and others 2023](https://doi.org/10.6084/m9.figshare.24192480), 138 people aged 21 to 86 | CC0 |
| Stops, stairs, ramps, knee moments | [Camargo and others 2021](https://doi.org/10.17632/fcgm3chfff.2) and [part 2](https://doi.org/10.17632/k9kvm5tn3f.2), 10 young adults | CC BY 4.0 |
| Turning round | [Khobkhun and others 2022](https://doi.org/10.3390/app12115474), 40 people, and for the eyes [Degani and others 2010](https://doi.org/10.1016/j.humov.2010.02.003), 8 people | Findings only, no data included |
| Sad walking | [Michalak and others 2009](https://doi.org/10.1097/PSY.0b013e3181a2515c), 14 patients and 23 students, and [Gross and others 2012](https://doi.org/10.1016/j.humov.2011.05.001), 16 people | Findings only, no data included |
| Kerbs | [Jendro and others 2026](https://doi.org/10.1371/journal.pone.0338968), 60 people | CC BY 4.0 |
| Soft ground | [Grant and others 2024](https://doi.org/10.1242/jeb.246787) and [2022](https://doi.org/10.1098/rsif.2022.0483) | CC BY 4.0 |
| Cobbles, side slopes, slippery floors | [Voloshina 2013](https://doi.org/10.1242/jeb.081711), [Breloff 2022](https://doi.org/10.1016/j.ergon.2021.103254), [Cham 2002](https://doi.org/10.1016/s0966-6362(01)00150-3), [Cappellini 2010](https://doi.org/10.1152/jn.00499.2009) | Findings only, no data included |
| Typical strength from 50 on | [NHANES 1999 to 2002](https://wwwn.cdc.gov/nchs/nhanes/), knee extension at 60°/s | Public domain |

Typical strength between 30 and 50 runs in a straight line to the value of young adults. Two values are choices rather than measurements: slippery steps shorten by up to a third, because walkers cut their need for friction by 16 to 33 %, and the typical `ankle`, `knee` and `balance` follow the direction found with age and not a survey.
