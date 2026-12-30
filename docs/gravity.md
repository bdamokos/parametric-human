# Gravity

Adult figures can walk and carry loads under Earth, lunar, Martian or stronger gravity. A world-space vector can pull hair, cloth and jewellery to the side. At zero gravity the locomotion solver floats the figure with relaxed hips, knees and elbows.

Pass `gravity` as a nonnegative acceleration in m/s² down world −Y, a vector `{ x, y, z }` in m/s², or a preset name. The supported weighted range is 0.15g–2.5g, about 1.47–24.53 m/s². Use exactly zero for weightlessness. Values below 0.000001 m/s² resolve to zero.

| Preset | Acceleration |
| --- | ---: |
| `earth` | 9.81 m/s² |
| `moon` | 1.619 m/s² |
| `mars` | 3.728 m/s² |
| `high` | 19.62 m/s² |
| `zero` or `microgravity` | 0 m/s² |

`resolveGravity` from `parametric-human/solvers/gravity` gives you a new Three.js `Vector3` as `vector`, its `magnitude` and the flags `microgravity` and `earth`. `floorGravity(vector)` gives the component into a level floor. The cloth, strand and hanging solvers also accept their existing `[x, y, z]` arrays.

## Pose and animate an adult

The third argument of `assembleHuman` or `prepareHuman` sets the field for fitted cloth, chest settling and hanging parts. Hair, garment and hanging motion read this value from the figure and also accept a `gravity` option of their own. Skeletal plans take the field explicitly.

```js
import { assembleHuman } from 'parametric-human';
import {
  createGarmentMotion, createHairPhysics, createHangingMotion,
  evaluateLocomotionPose, planFootsteps,
} from 'parametric-human/solvers';

const gravity = 'microgravity';
const figure = assembleHuman(base, {
  wardrobe: ['basic_top', 'a_line_skirt', 'chelsea_boot'],
  hair: 'long_waves',
  accessories: ['pendant', 'pearl_drop'],
}, { gravity });
const walk = planFootsteps({
  skeleton: figure.skeleton,
  targetPos: { x: 0, y: .3, z: 1 },
  gravity,
});
const cloth = createGarmentMotion(figure);
const hair = createHairPhysics(figure);
const jewellery = createHangingMotion(figure);

function advance(t, dt) {
  evaluateLocomotionPose(figure.skeleton, walk, t);
  figure.chest.settle();
  cloth.step(dt);
  hair.step(dt);
  jewellery.update(dt);
}
```

With a positive downward component, `planFootsteps` uses that component for its speed and stride timing. Floors and sole contacts stay in world space. A tilted field adds a bounded upstream lean. In weightlessness the plan has `kind: 'float'` and no steps, and a `mood` changes nothing. The start and target may include a Y offset from the pelvis's upright height. `speed` sets the translation speed in m/s and defaults to 0.25. For a float in place, omit `targetPos`. Plan from a new starting point to change the drift direction.

For a seek or cut, pose the skeleton first, then call `cloth.settle()`, `hair.settle()` and `jewellery.settle()`. Dispose these controllers when finished. Cloth and hair keep their attachments, and the jewellery retains its joint and link constraints.

Skirts spread on the floor, jumps, thrown and caught balls and scooter rides take the component of the figure's gravity into the floor:

- A jump rises to the `height` you ask for and takes longer to come down in weaker gravity. The limit of 0.7 m grows as the field gets weaker, to 4.2 m on the Moon.
- A ball flies in a straight line at zero gravity. In stronger gravity a throw needs more speed for the same target.
- A scooter leans further into a bend in weaker gravity. Motor, brakes and kicks lose strength with the grip of the tyres and shoes, so a stop takes a longer way.
- Jumps and scooter rides throw a `RangeError` without a pull towards the floor.

A front worn open keeps the fall it has on Earth in any field.

## Individual loads

| API | What the field controls |
| --- | --- |
| `human.chest.settle({ gravity })`, `solveChestMotion`, `solveSoftTissue` | The load relative to the pose and body acceleration. An adult at rest in zero gravity has the chest's unloaded shape. |
| `createClothSim`, `createGarmentMotion` | Cloth weight, the balance between bending and drape, and the settling of skirts, coat tails and cords. |
| `createChainSolver`, `createHairPhysics`, `createHangingSolver`, `createHangingMotion` | The pull on strands, pendulums and articulated chains. |
| `typicalWalker`, `walkDuration`, `assessRoute` | Froude scaling and effort on supported steps. |
| `assessPush`, `assessKerb`, `planPush`, `planKerb`, `planPropel`, `planPassenger` | Weight on wheels and the force along the route. Grounded plans require a downward component. |
| `assessLoad`, `planManipulation` | Work done by gravity along a rigid object's motion and the drop of a released object. `assessLoad` retains 9.80665 m/s² for calls that omit the field. |
