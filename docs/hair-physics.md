# Hair physics

`createHairPhysics` puts a [hairstyle](hair.md) in motion. Long hair swings, falls over the shoulders in locks, and slides over collars, hoods, scarves and bags. Hair on the head sways and settles after a quick turn. It is opt-in. Without it a figure keeps the static skin between `head` and `spine_03`, and `setPose` stays deterministic. Time is in seconds and lengths are in metres.

## Start with an assembled figure

```js
import { assembleHuman } from 'parametric-human';
import { createHairPhysics } from 'parametric-human/solvers';

const human = assembleHuman(base, { hair: { id: 'ponytail', color: '#392528' } });
const hair = createHairPhysics(human);

function draw(pose, dt) {
  human.setPose(pose);
  hair.step(dt);
  renderer.render(scene, camera);
}
```

Call `step(dt)` once per frame, after the last change to the pose and to `human.root`. If the figure wears a bag or a scarf, the hair already lies over it. The hair follows the head from the first step.

| Method | Effect |
| --- | --- |
| `step(dt)` | Advances the hair by `dt` seconds in equal substeps of at most 1/120 s. The same sequence of poses and steps always gives the same motion. |
| `settle(seconds = 1.5)` | Puts the hair at rest in the current pose, whatever came before. Use it for stills and before the first frame of a shot. |
| `reset()` | Restores the original styled shape for the current pose. The strands still stay clear of the clothes. |
| `dispose()` | Hands the lengths back to the figure's skeleton. Call it before `human.dispose()`, and before you create the physics again. |

`step(0)` and jumps faster than 12 m/s count as cuts. The hair arrives as it hung, with no whip. A long frame advances at most 1/15 s.

`hair.particles` and `hair.chains` report the size of the simulation, `hair.surface` is [what the hair falls on](#the-surface), `hair.colliders` lists the capsules in use and `hair.solver` is the [chain solver](#other-dangling-things). A style without free lengths, such as `short` or `bun`, has no chains: it only sways, and `particles` is 0. Without hair every method does nothing.

Pass `weather` from [`createWeather`](weather.md) and the hair blows in the same gusts as the clothes, and hangs heavier when wet.

## What moves

**Free lengths** follow guide chains. A style records them for everything it builds into its lengths: one for a ponytail or braid, one for every two locks of `bob` and `long`. Physics picks up to 24, spread evenly over the hair, and limits the simulation to `particles` points (default 144).

A lock frees up where its styled line leaves the skull, and from there it hangs like a strand from that point. At rest it follows its styled shape until it meets a surface. Loose hair that lies on the shoulders stays there while the head turns a little, as far as the structure's `anchor` says.

Every strand card goes as a whole with the two chains that run nearest to it. Neighbouring locks therefore move together, and where a turn, a strap or a shoulder pulls them apart, the hair opens between the cards and closes again when it settles. A tail or braid stays on its own chain. Both levels of detail share the chains, so `setLOD` preserves the motion.

**Hair on the head** lags behind a sudden movement on two damped springs, one for a shift and one for a turn. The further a strand stands from the scalp, the more it sways, so an afro bounces and a buzz cut keeps still. A hat holds the hair above its rim to the head, and the lengths below it swing.

**Every vertex** is then pushed out of the surface below it on the graphics card. Hair keeps the order of its layers but presses closer together where it lies on something. The solid backing is drawn up to 6 mm behind its place, so it stays under the cards where they turn over each other. A lock that slides aside lays bare the one below it. The shade that was measured there on the styled hair therefore fades to the tone of the hair on top as soon as a lock leaves its place by a finger's width, and the lock is lit from the side that then shows. A tail or braid moves as one and keeps its shade. `mesh.getVertexPosition` returns the same result on the processor, for exports and tests.

## The surface

`createHairSurface(human)` measures the skin of the neck, shoulders and trunk with everything worn over them, once, with the arms hanging. The result is one signed distance field with cells of 11 mm. Folded hoods, collars, scarves, bag straps and a backpack are all part of it, with no shapes to set up. A gap narrower than about 3 cm, such as the one under a strap, is closed, so that hair falls over it and not into it. With a backpack the limit is 10 cm, which takes in its carrying handle.

The field follows the figure with the joint weights of the skin and clothes it was measured on. The contact directions are smoothed over the clavicles, collar rims and straps, so a lock can slide across a ridge together. At the top of the field the neck contact fades into the region handled by the head colliders. A backpack carries its part along when it is fitted to a new pose. Bags are measured on the standing figure, so the pose at that moment does not matter. Create the physics after dressing the figure, and create it again when the clothes change. Pass one `surface` to several solvers to share the measurement.

## Lying down

Loose hair needs to know what a figure lies on, or it hangs down through the bed. `ground` is a height callback `(x, z) => metres` in the world, or `{ height }` as for [walking](walking.md).

```js
const hair = createHairPhysics(human, { ground: () => 0 }); // lies on the floor
hair.settle();
```

On a bed pass `pressed` of the plan from [`planLying`](lying.md), which has the pillow and the hollow under the head.

Hair that lies there keeps its place while the figure breathes, and locks that are styled side by side run on together. It follows when the head turns far enough to pull it along.

`pressed` of a [way in or out of bed](bed-transfer.md) works too, but it measures the pillow anew in every frame, which takes about 0.1 s. That suits a recording. Live, pass `() => exit.surface`.

## Tuning

A style sets `structure` when it is defined. Pass `structure` to override it, or scale single properties.

```js
const hair = createHairPhysics(human, { structure: 'wavy', stiffness: 1.2, damping: .8 });
```

| Option | Default | Effect |
| --- | --- | --- |
| `structure` | From the style | One of the rows below |
| `stiffness` | 1 | Scales how firmly a lock returns to its styled line. Higher values swing faster and less far. |
| `damping` | 1 | Scales how quickly a swing dies down |
| `bend` | 1 | Scales how well a lock keeps its curve while it swings |
| `reach` | From the structure | How far, in metres, a second chain may pass from a card and still carry part of it. 0 keeps every card on one chain. |
| `anchor` | From the structure | How much of the static skin's hold on the back remains, 0 to 1. At 0 the lengths hang from the head alone. At 1 their resting place twists and leans with the spine as the static hair does. |
| `particles` | 144 | Upper limit for simulated points, at least 8. Fewer points merge neighbouring guides. |
| `gravity` | `[0, -9.81, 0]` | World gravity in m/s² |
| `colliders` | `extractHairColliders(human)` | Capsules for the head, the upper arms and what is worn on the head |
| `surface` | `createHairSurface(human)` | The skin and clothes to lie on |
| `ground` | – | What the hair of somebody who lies down [comes to rest on](#lying-down) |
| `substep`, `maxSubsteps` | 1/120, 8 | Longest substep and the most substeps in one step |

`HAIR_STRUCTURES` lists the presets. `stiffness` 1 swings like a free-hanging strand of the same length. `shape` adds a spring back to the styled position, `bend` and `anchor` run from 0 to 1, `damping` is the decay per second and `reach` is in metres.

| Structure | Stiffness | Shape | Bend | Damping | Anchor | Reach | Character |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `straight` | 1 | 0 | 0.15 | 3 | 0.8 | 0.06 | Silky, follows through freely |
| `wavy` | 1.3 | 12 | 0.35 | 3.5 | 0.8 | 0.06 | A little more body |
| `curly` | 2 | 45 | 0.6 | 4.5 | 0.8 | 0.06 | Springs back, keeps its curls |
| `coily` | 3.5 | 160 | 0.85 | 6 | 0.8 | 0.06 | Holds its volume, small quick bounce |
| `tail` | 1.15 | 0 | 0.5 | 3 | 0 | 0 | A heavy bundle that swings from the tie |
| `braid` | 1.2 | 0 | 0.8 | 2.8 | 0.4 | 0 | Swings as one firm rope |

A single `tail` chain of 18 cm swings 1.47 times a second, and each swing is a fifth to a quarter as wide as the last. [Bechthold and others (2018)](https://library.scconline.org/v069n05/38) measured 1.48 swings a second on pigmented strands of that length. In the ponytails of women with less than 5 % grey hair, each swing kept about 23 % of the last. The values of the other structures are our own choice.

## Colliders

`extractHairColliders(human)` returns capsules for the parts that move on their own, as `{ name, bone, a, b, radius }`. `a` and `b` are the ends of the axis in bind space and each capsule rides on one joint. It measures `skull`, `jaw`, `neck` (the nape) and an `upperarm` on each side.

`extractWornColliders(human)`, which `extractHairColliders` includes, adds what the figure wears on its head. Each has a `kind` and uses `thin: true` to check the lengths between guide particles as well as the particles themselves.

| Kind | From | Shape |
| --- | --- | --- |
| `band` | The band of any pair of headphones | Capsules along the band over the crown |
| `coil` | The transmitter of `cochlear_implant` | A ball under the outer face of the coil |
| `processor` | The housing of a hearing aid or sound processor | Short capsules along the housing behind the ear |

A chain passes through a capsule that its styled shape already touches, up to the depth it was styled at. A `thin` capsule checks the whole path of a link and catches it on the side where it started. In a pinch between the head and a device, the head takes precedence.

An arm raised beside the head gets thinner for the hair to leave it 4 cm, and fills out slowly again, so the hair there is never squeezed out. `leaves: { skull: .04 }` on a capsule sets that distance in metres, by the name of the other capsule.

Add your own capsules to the list. This one keeps hair off the left hand.

```js
import { createHairPhysics, extractHairColliders } from 'parametric-human/solvers';

const hand = { name: 'hand', bone: 'hand_l', a: [.62, 1.05, .05], b: [.70, .98, .05], radius: .04 };
const hair = createHairPhysics(human, { colliders: [...extractHairColliders(human), hand] });
```

Give a capsule a `kind` to treat it as worn and `thin: true` for anything narrower than a few centimetres.

## Other dangling things

`createChainSolver(chains, options)` is the solver without a figure, for earrings, tassels or scarf ends. Each chain is `{ points, mobility, stiffness, shape, bend, damping, radius, through }` with rest `points` as `[x, y, z]`. The first point is pinned and `mobility` (0 to 1 per point) holds others in place. `through` lists colliders the chain ignores. `options` takes:

| Option | Default | Effect |
| --- | --- | --- |
| `gravity` | `[0, -9.81, 0]` | m/s² |
| `ground` | – | Height callback `(x, z) => metres` in the world, or `{ height }` |
| `colliders` | `[]` | `{ a, b, radius, kind, thin, leaves }` in the same rest space |
| `substep`, `maxSubsteps` | 1/120, 8 | Longest substep and the most substeps in one step |
| `friction` | 0.1 | Share of the sliding motion a contact takes away each substep |
| `grip` | 0.5 | Static friction. A resting contact holds still while it would slip less than `grip` times its push. |
| `sheet` | 0.004 | Thickness in metres that a chain keeps against a worn collider |
| `maxSpeed` | 12 | Faster jumps of the targets, in m/s, are cuts |

```js
import { Quaternion, Vector3 } from 'three';
import { createChainSolver, HAIR_STRUCTURES } from 'parametric-human/solvers';

// Three links of a drop earring, in the space of the object that carries it.
const points = [[0, 0, 0], [0, -.012, 0], [0, -.024, 0]];
const solver = createChainSolver([{ points, ...HAIR_STRUCTURES.tail }]);
const p = new Vector3(), turn = new Quaternion();

function draw(carrier, dt) {
  carrier.updateWorldMatrix(true, false);
  carrier.getWorldQuaternion(turn);
  points.forEach((point, i) => {
    solver.targets.set(carrier.localToWorld(p.fromArray(point)).toArray(), 3 * i);
    solver.turns.set(turn.toArray(), 4 * i);
  });
  solver.step(dt);
  return solver.positions;
}
```

Write `targets` (three numbers per point), `turns` (four) and `capsules` (six per collider: both ends of its axis) before each step. Read `positions` and `rotations` afterwards. `rotations` swing each point's rest frame onto the chain. Set `solver.scale` for a uniformly scaled rest shape. `free` flags the points that move.

## Cost

A step takes 0.01 to 0.06 ms for short hair, braids and tails and 0.1 to 0.35 ms for long hair over a hood, a scarf or a pack, on one core of a laptop. The draw calls stay the same. Creating the motion measures the dressed figure once: 0.3 to 0.4 s in light clothes, up to 1.2 s with a pack or a scarf. `settle()` runs 1.5 seconds of motion at once, 20 to 60 ms.

On a bed with a pillow, `settle()` goes on until loose hair lies still, 0.15 to 0.2 s in one go. Call it while the page loads or before the figure comes into view. A step takes 1.5 to 2.5 ms there.

## Limits

- Locks do not collide with each other. They keep the order they were styled in.
- Hair lies over a strap, a scarf or a standing collar. It cannot be threaded under them.
- Hands and forearms push nothing aside unless you add capsules for them.
- A tail, a bun or a braid keeps its shape. Only its place changes.

## Verification

| Test | Checks |
| --- | --- |
| [`hair-physics.test.mjs`](../tests/hair-physics.test.mjs) | Every style with free lengths through uneven frame times, cuts and long frames: length, clearance, determinism, rest. On the bases, turns, nods and a raised arm. |
| [`hair-physics-wrap.test.mjs`](../tests/hair-physics-wrap.test.mjs) | Hair over bags, headphones, an implant, coats, a hood and a scarf through turns, tilts, nods and a shrug, and that it comes to rest |
| [`speed/hair-physics.test.mjs`](../tests/speed/hair-physics.test.mjs) | The milliseconds of a step, bare and over everything worn, with `npm run test:speed` |
| [`hair-physics-hats.test.mjs`](../tests/hair-physics-hats.test.mjs) | That no hair comes through a hat or a beanie in turns and nods |
| [`hair-physics-cloth.test.mjs`](../tests/hair-physics-cloth.test.mjs) | The triangles of the hair against those of a hood, a scarf, straps and a pack. Checks lock stretch on turns, resting hair through small arm movements and strap clearance through two walking strides. |
| [`hair-physics-arms.test.mjs`](../tests/hair-physics-arms.test.mjs) | Both arms up beside the head and down again: no hair is squeezed out or jumps |

[`hair-motion-demo.mjs`](../scripts/studio/hair-motion-demo.mjs) captures hair in motion, bare and over collars, hoods and straps, for [`style-render.py`](studio.md). The last two arguments are the frame rate and the base.

```sh
node scripts/studio/hair-motion-demo.mjs frames '000$|012$|024$' field,scarf,crossbody,headphones,implant 15 male
blender -b --factory-startup -P scripts/studio/style-render.py -- frames
```
