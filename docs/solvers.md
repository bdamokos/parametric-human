# Solvers

Import from `parametric-human/solvers`. Kinematic solvers use world metres and radians. [Facial expression](facial-expression.md) uses seconds and returns degrees.

Skeletal solvers accept a Three.js `Skeleton` with the [contract’s joint names](../CONTRACT.md#rig). They calibrate from inverse binds to accommodate bent elbows and arbitrary bone roll. They write local rotations and, for walking and whole-body reach, pelvis position.

| Function | Purpose |
| --- | --- |
| `planFacialExpression`, `sampleFacialExpression`, `createFacialExpressionEngine` | [22 facial channels](facial-expression.md), emotion blends, appraisal, masking and distance-dependent detail |
| `createIdleLife`, `createPortraitAttention`, `sampleEyeLife` | [Shifts in stance, blinks, gaze and viewer response](life.md) |
| `sampleBreathing`, `stepBreathing`, `solveSoftTissue`, `createTissueMotion` | [Respiration, compression profiles and reversible motion](life.md) |
| `createClothSim`, `extractClothColliders`, `bakeCloth` | [XPBD cloth](drape.md), contact snapshots and mesh export |
| `createHairPhysics`, `extractHairColliders`, `createChainSolver`, `HAIR_STRUCTURES` | [Real-time hair motion](hair-physics.md) on guide chains with body colliders, and the chain solver for other dangling parts |
| `solveHandChain(skeleton, side, target, options)` | Wrist target `{ position, quaternion }` or `{ position, palmNormal, fingerDir }` with optional `elbowPole`, `swivelBias` or `grasp`. The forearm avoids trunk, head and thigh capsules. |
| `solveTwoHandTargets(skeleton, left, right, options)` | Both wrists with one shared spine correction |
| `solveFingerGrasp(skeleton, side, grasp)` | Shapes the fingers in the hand's own space |
| `solveGrip`, `gripTarget` | [Fit the fingers and thumb to opposing surfaces](#grips-and-loads) and pose the hand |
| `motionPath`, `assessLoad`, `gripStrength` | Move a rigid body and compare force or torque with the contact capacity |
| `solveWholeBodyReach(skeleton, { left, right }, { plantedFeet })` | Bends the spine, hips and knees only when the arms fall short. Throws if the centre of mass would leave the support polygon. |
| `planFootsteps(options)` and `evaluateLocomotionPose(skeleton, plan, t)` | A footstep plan and a seekable walking pose. The floor is Y = 0. |
| `scapulohumeralRhythm`, `rhythmFromDirection`, `clavicleDelta`, `scapulaDelta` | Shoulder rhythm from bone-pin measurements. Also available without imports as `parametric-human/solvers/scapulohumeral`. |

Create a [helper driver](../CONTRACT.md#rig) once per figure and call it after the last solver that rotates a limb. It reads the skeleton’s inverse binds. On custom rigs without inverse binds, create it in the bind pose.

## Grips and loads

This example uses the same sliding-panel grip for the wrist target and the force estimate. `human` is an assembled figure.

```js
import { createHelperDriver } from 'parametric-human';
import { solveGrip, motionPath, gripTarget, assessLoad, solveHandChain } from 'parametric-human/solvers';

const panel = { half: [.16, .009, .10] };
const grip = solveGrip(panel, { side: 'right', point: [0, 0, -.10], normal: [0, 0, -1] });
if (!grip) throw Error('No grip at this edge');
const motion = { type: 'linear', start: [-.25, 1.1, .6], end: [-.25, 1.1, .45] };
const report = assessLoad({ motion, parts: [panel], contacts: [grip], load: { friction: .5 } });
console.log(report.status, report.peak.required, report.peak.unit);

const path = motionPath(motion);
const driveHelpers = createHelperDriver(human);
function pose(t) {
  const target = gripTarget(grip, path.at(t));
  const result = solveHandChain(human.skeleton, grip.side, target);
  driveHelpers();
  return result;
}
```

### Contact geometry

Specify `point` on the surface and `normal` facing outwards. Use object-local `[x, y, z]` arrays in metres, +Y up. Parts accept a `center` and a `yaw` in radians.

| Part | Where to place the anchor |
| --- | --- |
| `{ half: [x, y, z] }` (box half extents) | On the narrow edge. Fingers spread along its length, oppose the thumb across its width and can reach different depths on a broad panel. |
| `{ type: 'cylinder', height, radius }` | On the curved surface with a radial normal |
| `{ type: 'prism', height, radius, sides: 3 }` | On a longitudinal corner with the normal bisecting the adjoining faces. Radius runs to a vertex. The first corner points along −Z before yaw. |

Rails and prisms run along Y, or X with `horizontal: true`. `partVertices(part)` returns triangle vertices, with cylinder facets tangent to the circular grip surface. `movingGeometry(parts, transform)` returns flat world triangle arrays by part.

`solveGrip(part, options)` checks finger capsules against each other, the grip surface and the bounding boxes of any trim in the grip frame.

| Option | Default | Effect |
| --- | --- | --- |
| `side`, `reverse` | `'right'`, `false` | Use `reverse` to swap opposing faces independently of `side` (`'left'` or `'right'`). |
| `style` | `'grip'` | `'pinch'` limits contact to thumb and index. |
| `handLength`, `handBreadth` | 0.189 m, 0.083 m | Default breadth scales with length. |
| `limits` | `maxApertureM: 0.115`, `minExtensionBendDeg: 0`, `maxFingerBendDeg: 105` | Joint reach can restrict the opening further. For the default hand, a 54 mm diameter rail fits and a 60 mm rail exceeds reach. |
| `trim` | `[]` | Additional parts that obstruct individual fingers |

An infeasible fit returns `null`. A fit includes the wrist, palm frame, joint angles in radians, 15 links and contact pads with points and outward normals. `gripTarget` converts it to a Three.js wrist target and grasp. It transfers link directions while retaining the rig’s bone lengths, so different hand proportions can shift the pads.

### Paths and effort

`motionPath(motion).at(t)` returns `position` and `rotation` (an xyzw quaternion) for `t` from 0 to 1. Transform local arrays with `pointAt(transform, point)` or `directionAt(transform, direction)`.

- `linear` takes `start` and `end`. `waypoints` takes a `waypoints` array with equal time per segment. Each key is a position or `{ position, rotation }`. Translation is linear and rotation follows the shortest quaternion arc.
- `hinge` and `rotor` take a world `pivot`, `axis`, `startAngleDeg` (default 0) and `endAngleDeg`. The local origin sits at the pivot. Positive angles follow the right-hand rule. A rotor can have detents spaced by `stepDeg`.

`assessLoad` balances gravity and resistance along the path, ignoring acceleration and fatigue. Translation uses newtons (`N`), rotation uses newton metres (`Nm`) and combined motion includes translational work per radian. Negative `effort` means braking.

By default, `assessLoad` samples 32 steps per segment and checks breakaway at the start and intermediate detents. `loads` contains all samples. `peak` is the sample with highest utilisation and `firstOverload` is `null` if none exceed capacity. Query `at(t, mode)` with `'start'`, `'moving'` or `'hold'`.

### Load and strength settings

Supply `load.massKg` and a local `load.centerOfMass` or derive them from part volumes and `densityKgM3` (default 450). Without parts, `massKg` is required and the centre defaults to the origin.

| Override in `load` | Translation | Rotation |
| --- | --- | --- |
| Starting resistance | `breakawayN` | `breakawayNm` |
| Running resistance | `resistanceN` | `resistanceNm` |
| Static support | `staticSupportN` | `staticSupportNm` |

Defaults come from `hardwarePresets`. Setting only running resistance also sets breakaway to that value. An explicit breakaway must be at least as high.

Set `load.friction` directly or choose `load.surface` from `frictionPresets`. Aluminium (0.6) and rubber (0.9) use [Seo and Armstrong’s mean sliding measurements](https://pmc.ncbi.nlm.nih.gov/articles/PMC6756432/). Static friction can differ. `standard` (0.5) and `smooth` (0.3) are modelling choices.

`gripStrength(strength)` scales the adult group means from [Mathiowetz et al.](https://www.carolinatherapy.net/wp-content/uploads/Grip-and-Pinch-Strength-Normative-Data-for-Adults.pdf) (1985, tables 2, 3 and 5). `strength.reference` selects `'women'` (default) or `'men'` from `strengthReferences`. Override maxima in newtons per hand, e.g. `strength: { right: { gripN: 180, tipN: 30, palmarN: 45 } }`.

| Contact | Maximum |
| --- | --- |
| Rail grip | `gripN` |
| Two-pad pinch | `tipN` |
| Other opposed grips | `palmarN` |
| Palm `{ side, point, normal }` | Supply `pushN` |

`workingFraction` defaults to 0.20. `holdFraction` defaults to the smaller of 0.12 and `workingFraction`. Each hand has at most one contact. Fingers split the force equally and the thumb has a matching allowance. Each pad can push inward and apply shear within its friction cone.

Compare `required` with `direct` (normal force alone) and `available` (including friction). Status is `within-limit`, `friction-dependent` or `over-limit`. `utilization` is `null` for positive demand with zero capacity.

## Sources and limits

- **Shoulder rhythm.** Ludewig et al. 2009, J Bone Joint Surg Am 91:378 (12 adults, measured to 120°), checked against McClure et al. 2001, J Shoulder Elbow Surg 10:269. Values above 120° are extrapolated for animation.
- **Walking.** Adult walking speeds scale with leg length from a 0.82 m reference. See the [footstep model](../src/solvers/footstep-plan.mjs).
- **Whole-body reach** is quasi-static. It uses adult segment masses and does not model strength or fatigue.

The models have no clinical or safety validation.
