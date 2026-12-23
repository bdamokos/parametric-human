# Hair physics

`createHairPhysics` makes the free lengths of a [hairstyle](hair.md) swing, lag behind a turn of the head, slide over the shoulders, rest on bag straps, headphones and implant coils, and settle. It is opt-in. Without it a figure keeps the static skin between `head` and `spine_03`, and `setPose` stays deterministic. Time is in seconds and lengths are in metres.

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

Call `step(dt)` once per frame, after the last change to the pose and to `human.root`. Attachment fits the visible hair around worn items immediately. The lengths then follow the head when you step, settle or reset.

| Method | Effect |
| --- | --- |
| `step(dt)` | Advances the hair by `dt` seconds in equal substeps of at most 1/120 s. The same sequence of poses and steps always gives the same motion. |
| `settle(seconds = 1.5)` | Puts the hair at rest in the current pose, whatever came before. Use it for stills and before the first frame of a shot. |
| `reset()` | Restores the original styled shape for the current pose. This bypasses garment contact until the next step or settle. |
| `dispose()` | Hands the lengths back to the figure's skeleton. Call it before `human.dispose()`. A figure has one simulation at a time. |

`step(0)` and jumps faster than 12 m/s count as cuts. The hair arrives as it hung, with no whip. A long frame advances at most 1/15 s.

`hair.particles` and `hair.chains` report the size of the simulation, `hair.colliders` the capsules in use and `hair.solver` the [chain solver](#other-dangling-things). On a style without free lengths, such as `short` or `bun`, every method does nothing and `particles` is 0.

## What moves

A style records guide chains for everything it builds into its free lengths: one for a ponytail or braid, one for every two locks of `bob` and `long`. Physics picks up to 24 of them, spread evenly over the hair, and limits the simulation to `particles` points (default 144). The backing and cards on both levels of detail share the motion of the nearest pair of chains, so loose hair turns as one curtain and `setLOD` preserves its motion. A tail or braid stays on its own chain.

Hair that lies on the scalp stays with the head. A lock frees up where its styled line leaves the skull, and from there it behaves as a strand hanging from that point. A lock at rest follows its styled shape until it meets a surface. Tilting the head lets the lengths hang towards the ground. Loose lengths also drag a little over the back when the spine twists or leans, as far as the structure's `anchor` says.

The GPU skins the moving meshes, and `mesh.getVertexPosition` returns the same deformed hair. Near a collar or strap a second set of bones carries a sparse grid. Each vertex in the grid has four weights, one per corner of its tetrahedron. The top row follows the skull exactly. Below it the influence of the guides increases over three rows. The solver moves those corners with the guides, slides them over the outer clothing surface and limits the distance between neighbors. This lets a strand tip beyond the last guide bend over a shoulder. The two levels of detail share the grid.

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
| `anchor` | 0.8 for straight hair on a torso envelope, otherwise from the structure | How much of the static skin's hold on the back remains, 0 to 1. At 0 the lengths hang from the head alone. At 1 their resting place twists and leans with the spine as the static hair does. |
| `particles` | 144 | Upper limit for simulated points, at least 8. Fewer points merge neighbouring guides. |
| `gravity` | `[0, -9.81, 0]` | World gravity in m/s² |
| `colliders` | `extractHairColliders(human)` | Capsules to slide over, body and worn |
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

`extractHairColliders(human)` measures the figure in its bind pose and returns capsules as `{ name, bone, a, b, radius }`. `a` and `b` are the ends of the axis in bind space and each capsule rides on one joint. Create the physics after dressing the figure, so hair rests on a jacket and not under it.

The body capsules are measured on the skin and clothes together: `skull`, `jaw`, `neck`, three `back_n` and `chest_n` pairs across the ribcage, and a `shoulder` and `upperarm` on each side. Each chain is as thick as the lock it carries. A body capsule never claims more room than the styled hair leaves it, so the resting shape is not pushed around.

`extractWornColliders(human, { necklines })`, which `extractHairColliders(human, meshes, options)` includes with the same options, adds capsules for what the figure wears. Each also has a `kind`, and the thin ones have `thin: true`. Collars, scarves and hoods participate by default. To leave them out, pass `necklines: false` when extracting the colliders.

```js
import { extractHairColliders } from 'parametric-human/solvers';

const colliders = extractHairColliders(human, undefined, { necklines: false });
const hair = createHairPhysics(human, { colliders });
```

| Kind | From | Shape | Joint |
| --- | --- | --- | --- |
| `neckline` | Garments, `knit_scarf` and `neckerchief` | A ring of 10 mm capsules along the top of the collar, hood or scarf, in sixteen sectors round the neck. Sectors where the cloth lies within 10 mm of the skin, such as a crew neck, add nothing. | The joint that carries most of the rim, usually `spine_03` or `neck_01` |
| `hood` | Folded hood of `hoodie` | Overlapping horizontal sections from the lower seam up to the shoulder line | The dominant joint in each section |
| `pack` | Backpack canvas | Cross sections of the upper pack behind the straps | The dominant joint in each section, plus the rigid refit of the canvas as the spine turns |
| `strap` | The straps of `backpack` and the bags | Capsules along the centre line of each strap, as thick as the strap, down to 45 cm below the shoulders | `spine_02` or `spine_03`, as the strap is skinned |
| `band` | The band of any pair of headphones | Capsules along the band over the crown, for hair that swings up against it | `head` |
| `coil` | The transmitter of `cochlear_implant` | A ball under the outer face of the coil | `head` |
| `processor` | The housing of a hearing aid or sound processor | Short capsules along the housing behind the ear | `head` |

Collars, hoods, scarves, straps and the pack form one convex envelope in the frame of the upper spine. Each moving capsule contributes its outermost point along each sampled direction. A solid surface spans the opening of a folded hood. The skinning grid also uses the outer extent of the upper garment between the sampled rims. A strap with hair on both sides supports the cards in between.

The solver alternates link-length and contact corrections at the points and midpoints of each chain. When the targets and clothing stop moving, damping dissipates residual slip. A change in the pose or colliders restores full motion.

Headbands and devices meet individual locks with up to 4 mm of strand thickness. A thin capsule outside the envelope, such as a hearing aid housing, checks the swept link and catches it on the side where it started. In a pinch between the head and a device, the body takes precedence.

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
| `colliders` | `[]` | `{ a, b, radius, kind, thin }` in the same rest space |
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

Each step first compares the bounds of the moving points and colliders. A point outside the clothing often stays outside the same face on the next step, so the solver tests that face first. As the grid relaxes, it revisits only edges whose endpoints have moved. The benchmark allows 1 ms per step for a hoodie, scarf, backpack, headphones and implant worn together.

## Limits

- Chains do not collide with each other or with other hair. Hats, the cups of headphones and other rigid headwear are not colliders.
- The torso envelope bridges gaps between adjacent surfaces. Hair drapes over the outside of a backpack or scarf and cannot be threaded under a strap or tucked inside a standing collar.
- Capsules approximate the body. Thin cards can still graze the skin in extreme poses, and nothing keeps hair off the forearms and hands unless you add capsules there.
- The static skin stretches hair between the head and the back in a turn. Physics keeps its length and follows the head more closely, so a settled turn does not match the static pose.
- A style's crown, including a bun, stays rigid on the head.
- There is no wind.

## Verification

Run `node --test tests/hair-physics.test.mjs tests/hair-physics-wrap.test.mjs`. The first suite checks that the styled shape is the equilibrium, determinism, the `anchor` option, that neighbouring locks stay together in a turn, the hand-back on `dispose` and a budget of 1 ms a step. It runs every catalog style with free lengths through uneven frame times, cuts and long frames and checks length and capsule clearance. With `HUMAN_BASES` set it also runs the four original styles and `long_straight`, `long_curls`, `shag`, `lob` and `twin_braids` through turns, nods and a raised arm on both bases, then checks that the settled hair does not cross the skin upright, in a 45° turn and in a 25° downward look.

The second suite measures card stretch through reversals and checks the full triangle surfaces through head turns up to ±75°, seated and standing torso twists, and attachment with the backpack already posed. It checks that the worn colliders sit on their parts and follow their joints, that a 3 mm strap sweeping through hanging hair at 3 m/s catches it, and that `long`, `shoulder_layers` and `braid` over `backpack`, `crossbody_bag`, `headphones_everyday` and `cochlear_implant`, and over the rims of `jacket`, `blazer`, `hoodie` and `knit_scarf`, keep their length and clear of each worn thing through turns, tilts, nods and a shrug, then come to rest. It also checks determinism, cuts and the 1 ms budget with all of them worn at once. With `HUMAN_BASES` set it adds `long_straight`, `lob` and `ponytail` on both bases with the default colliders, checks that sampled hair vertices stay out of headbands, coils and processors in a settled turn and tilt, and checks a settled `ponytail` against the collars of `blazer` and `field_jacket`. The surface checks use the actual triangles of the dressed figure, including the cards between guides. The tests cover settled head turns through ±75°, standing and seated torso twists with a backpack, and the first frame after attaching to a posed figure. They measure edge stretch across bends and changes in vertex velocity during a rapid turn.

`scripts/studio/hair-wrap-demo.mjs` captures a ponytail over a blazer collar, long hair over a hoodie and long hair over backpack straps through a turn, a tilt and a nod, for `style-render.py`. The capture stores each moving ribbon’s resting dimensions so the same fibres follow it from frame to frame. Cycles replaces the strand cards with fibres and keeps the recessed backing. Set `PLATE_FIBRES=0` to inspect the cards and backing together. Both follow the same contact grid.

To check the field jacket, scarf, crossbody strap, headband and implant on the male base at 15 fps, use the same camera and head motion with a comma-separated list of looks. The last argument can also be `female` (the default).

```sh
node scripts/studio/hair-wrap-demo.mjs frames '000$|012$|024$' field,scarf,crossbody,headphones,implant 15 male
blender -b --factory-startup -P scripts/studio/style-render.py -- frames
```
