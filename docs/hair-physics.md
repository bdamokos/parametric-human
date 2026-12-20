# Hair physics

`createHairPhysics` makes the free lengths of a [hairstyle](hair.md) swing, lag behind a turn of the head, slide over the shoulders and settle. It is opt-in. Without it a figure keeps the static skin between `head` and `spine_03`, and `setPose` stays deterministic. Time is in seconds and lengths are in metres.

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

Call `step(dt)` once per frame, after the last change to the pose and to `human.root`. While physics is attached, the lengths only follow the head when you step, settle or reset.

| Method | Effect |
| --- | --- |
| `step(dt)` | Advances the hair by `dt` seconds in equal substeps of at most 1/120 s. The same sequence of poses and steps always gives the same motion. |
| `settle(seconds = 1.5)` | Puts the hair at rest in the current pose, whatever came before. Use it for stills and before the first frame of a shot. |
| `reset()` | Snaps the hair to the styled shape for the current pose, with no motion. |
| `dispose()` | Hands the lengths back to the figure's skeleton. Call it before `human.dispose()`. |

`step(0)` and jumps faster than 12 m/s count as cuts. The hair arrives as it hung, with no whip. A long frame advances at most 1/15 s.

`hair.particles` and `hair.chains` report the size of the simulation, `hair.colliders` the capsules in use and `hair.solver` the [chain solver](#other-dangling-things). On a style without free lengths, such as `short` or `bun`, every method does nothing and `particles` is 0.

## What moves

A style records guide chains for everything it builds into its free lengths: one for a ponytail or braid, one for every two locks of `bob` and `long`. Physics picks up to 24 of them, spread evenly over the hair, and limits the simulation to `particles` points (default 144). Every vertex of the backing and of the strand cards rides on the two chains that pass nearest to it, on both levels of detail, so loose hair turns as one curtain and `setLOD` shows the same motion. A tail or braid stays on its own chain.

Hair that lies on the scalp stays with the head. A lock frees up where its styled line leaves the skull, and from there it behaves as a strand hanging from that point. The styled shape is the resting shape: with the head upright nothing sags or drifts, and tilting the head lets the lengths hang towards the ground. Loose lengths also drag a little over the back when the spine twists or leans, as far as the structure's `anchor` says.

The meshes are rebound to a small skeleton of chain bones while physics is attached, so the GPU skins them as before and `mesh.getVertexPosition` returns the moving hair.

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
| `reach` | From the structure | How far apart, in metres, two guide chains may pass and still share the hair between them. Every vertex rides on its two nearest chains, so neighbouring locks move as one curtain. 0 keeps every lock on its own chain. |
| `anchor` | From the structure | How much of the static skin's hold on the back remains, 0 to 1. At 0 the lengths hang from the head alone. At 1 their resting place twists and leans with the spine as the static hair does. |
| `particles` | 144 | Upper limit for simulated points, at least 8. Fewer points merge neighbouring guides. |
| `gravity` | `[0, -9.81, 0]` | World gravity in m/s² |
| `colliders` | `extractHairColliders(human)` | Capsules to slide over |
| `substep`, `maxSubsteps` | 1/120, 8 | Longest substep and the most substeps in one step |

`HAIR_STRUCTURES` lists the presets. `stiffness` 1 swings like a free-hanging strand of the same length. `shape` adds a spring back to the styled position, `bend` and `anchor` run from 0 to 1, `damping` is the decay per second and `reach` is in metres.

| Structure | Stiffness | Shape | Bend | Damping | Anchor | Reach | Character |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `straight` | 1 | 0 | 0.15 | 3 | 0.15 | 0.06 | Silky, follows through freely |
| `wavy` | 1.3 | 12 | 0.35 | 3.5 | 0.15 | 0.06 | A little more body |
| `curly` | 2 | 45 | 0.6 | 4.5 | 0.15 | 0.06 | Springs back, keeps its curls |
| `coily` | 3.5 | 160 | 0.85 | 6 | 0.15 | 0.06 | Holds its volume, small quick bounce |
| `tail` | 1.15 | 0 | 0.5 | 3 | 0 | 0 | A heavy bundle that swings from the tie |
| `braid` | 1.2 | 0 | 0.8 | 2.8 | 0.4 | 0 | Swings as one firm rope |

## Colliders

`extractHairColliders(human)` measures the figure in its bind pose, clothes included, and returns capsules as `{ name, bone, a, b, radius }`. `a` and `b` are the ends of the axis in bind space and each capsule rides on one joint: `skull`, `jaw`, `neck`, three `back_n` and `chest_n` pairs across the ribcage, and a `shoulder` and `upperarm` on each side. Create the physics after dressing the figure, so hair rests on a jacket and not under it.

Each chain is as thick as the lock it carries. A capsule never claims more room than the styled hair leaves it, so the resting shape is not pushed around.

Add your own capsules to the list. This one keeps hair off the left hand.

```js
import { createHairPhysics, extractHairColliders } from 'parametric-human/solvers';

const hand = { name: 'hand', bone: 'hand_l', a: [.62, 1.05, .05], b: [.70, .98, .05], radius: .04 };
const hair = createHairPhysics(human, { colliders: [...extractHairColliders(human), hand] });
```

## Other dangling things

`createChainSolver(chains, options)` is the solver without a figure, for earrings, tassels or scarf ends. Each chain is `{ points, mobility, stiffness, shape, bend, damping, radius }` with rest `points` as `[x, y, z]`. The first point is pinned and `mobility` (0 to 1 per point) holds others in place. `options` takes `gravity`, `colliders` as `{ a, b, radius }` in the same rest space, `substep`, `maxSubsteps`, `friction` (default 0.1) and `maxSpeed` (default 12 m/s).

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

## Limits

- Chains do not collide with each other, with other hair or with headwear and accessories.
- Capsules approximate the body. Thin cards can still graze the skin in extreme poses, and nothing keeps hair off the forearms and hands unless you add capsules there.
- The static skin stretches hair between the head and the back in a turn. Physics keeps its length and follows the head more closely, so a settled turn does not match the static pose.
- A style's crown, including a bun, stays rigid on the head.
- There is no wind.

## Verification

Run `node --test tests/hair-physics.test.mjs`. The suite checks that the styled shape is the equilibrium, determinism, the `anchor` option, that neighbouring locks stay together in a turn, the hand-back on `dispose` and a budget of 1 ms a step. It runs every catalog style with free lengths through uneven frame times, cuts and long frames and checks length and capsule clearance. With `HUMAN_BASES` set it also runs the four original styles and `long_straight`, `long_curls`, `shag`, `lob` and `twin_braids` through turns, nods and a raised arm on both bases, then checks that the settled hair does not cross the skin upright, in a 45° turn and in a 25° downward look.
