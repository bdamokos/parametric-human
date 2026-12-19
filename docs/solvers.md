# Solvers

`parametric-human/solvers` includes skeleton solvers and functions for manipulating rigid objects. The skeleton solvers accept any `Skeleton` with the contract's joint names. The kinematic solvers use world metres and radians. [Facial expression](facial-expression.md) uses seconds and emits angles in degrees. The skeleton solvers only write local joint rotations, except for the pelvis position in a whole-body reach or a walk. They calibrate from the inverse binds, so A-pose rigs with bent elbows and arbitrary bone roll work.

| Function | Purpose |
| --- | --- |
| `planFacialExpression`, `sampleFacialExpression`, `createFacialExpressionEngine` | [22 facial channels](facial-expression.md), emotion blends, appraisal, masking and distance-dependent detail |
| `createIdleLife`, `createPortraitAttention`, `sampleEyeLife` | [Shifts in stance, blinks, gaze and viewer response](life.md) |
| `sampleBreathing`, `stepBreathing`, `solveSoftTissue`, `createTissueMotion` | [Respiration, compression profiles and reversible motion](life.md) |
| `createClothSim`, `extractClothColliders`, `bakeCloth` | [XPBD cloth](drape.md), contact snapshots and mesh export |
| `solveHandChain(skeleton, side, target, options)` | Places one wrist. The target is `{ position, quaternion }` or `{ position, palmNormal, fingerDir }`, with an optional `elbowPole`, `swivelBias` or `grasp`. The trunk, head and thighs act as capsules that the forearm avoids. |
| `solveTwoHandTargets(skeleton, left, right, options)` | Both wrists with one shared spine correction |
| `solveFingerGrasp(skeleton, side, grasp)` | Shapes the fingers in the hand's own space |
| `solveGrip`, `gripTarget` | [Fit the fingers and thumb to opposing surfaces](#grips-and-loads) and pose the hand |
| `motionPath`, `assessLoad`, `gripStrength` | Move a rigid body and compare force or torque with the contact capacity |
| `solveWholeBodyReach(skeleton, { left, right }, { plantedFeet })` | Bends the spine, hips and knees only when the arms fall short. Throws if the centre of mass would leave the support polygon. |
| `planFootsteps(options)` and `evaluateLocomotionPose(skeleton, plan, t)` | A footstep plan and a seekable walking pose. The floor is Y = 0. |
| `scapulohumeralRhythm`, `rhythmFromDirection`, `clavicleDelta`, `scapulaDelta` | Shoulder rhythm from bone-pin measurements. Also available without imports as `parametric-human/solvers/scapulohumeral`. |

Run `createHelperDriver(figure)()` after the last solver, because the half-angle helpers follow the final limb rotations.

## Grips and loads

Fit a hand to an object once. Use that fit both to pose a skeleton and to estimate how much effort the movement takes. This example pulls a flat panel along a horizontal slide.

```js
import { solveGrip, motionPath, gripTarget, assessLoad, solveHandChain } from 'parametric-human/solvers';

const panel = { half: [.16, .009, .10] };
const grip = solveGrip(panel, { side: 'right', point: [0, 0, -.10], normal: [0, 0, -1] });
if (!grip) throw Error('No grip at this edge');
const motion = { type: 'linear', start: [-.25, 1.1, .6], end: [-.25, 1.1, .45] };
const report = assessLoad({ motion, parts: [panel], contacts: [grip], load: { friction: .5 } });
console.log(report.status, report.peak.required, report.peak.unit);

const path = motionPath(motion);
function pose(human, t) {
  return solveHandChain(human.skeleton, grip.side, gripTarget(grip, path.at(t)));
}
```

### Contact geometry

Use metres, +Y up, and `[x, y, z]` arrays in the object's local coordinates. Each part can have a `center` and a `yaw` in radians. Set `point` on the surface and `normal` pointing outwards.

| Part | Where to place the anchor |
| --- | --- |
| Box with `half: [x, y, z]` half extents | On the narrow edge. The fingers spread along its longer dimension and oppose the thumb across its width. Each finger can reach a different depth on a broad panel. |
| `{ type: 'cylinder', height, radius }` | On the curved surface with a radial normal |
| `{ type: 'prism', height, radius, sides: 3 }` | On a longitudinal corner with the normal bisecting the adjoining faces. Radius runs to a vertex. The first corner points along −Z before yaw. |

Rails and prisms run along Y, or X with `horizontal: true`. `partVertices(part)` returns triangle vertices, with cylinder facets tangent to the circular grip surface. `movingGeometry(parts, transform)` returns flat world triangle arrays by part.

`solveGrip(part, options)` defaults to the right hand, 0.189 m `handLength` and 0.083 m `handBreadth` scaled with length. Choose `side: 'left'`, `reverse: true` to swap faces, or `style: 'pinch'` for thumb and index only. Supply raised strips as `trim: [part, …]`. The search checks finger capsules against each other, the grip surface and the trim's bounding boxes in the grip frame. `limits` accepts `maxApertureM` (0.115), `minExtensionBendDeg` (0) and `maxFingerBendDeg` (105).

The aperture limit caps the search. Joint reach also limits the fit. For example, the default hand can wrap a 54 mm rail but cannot close around a 60 mm rail.

The result contains the wrist and palm frame, joint angles in radians, 15 links and the contacting pads with their surface points and outward normals. An infeasible fit returns `null`. `gripTarget` turns the fit into a Three.js wrist target with a grasp. It transfers link directions and preserves the rig's own bone lengths, so pad positions can differ on a differently proportioned hand.

### Paths and effort

`motionPath(motion).at(t)` returns a position and an xyzw quaternion for a fraction from 0 to 1. Apply `pointAt(transform, point)` or `directionAt(transform, direction)` to local arrays.

- `linear` takes `start` and `end`. `waypoints` takes a `waypoints` array with equal time per segment. Each key is a position or `{ position, rotation }`. Translation is linear and rotation follows the shortest quaternion arc.
- `hinge` and `rotor` take a world `pivot`, `axis`, `startAngleDeg` (default 0) and `endAngleDeg`. The local origin sits at the pivot. Positive angles follow the right-hand rule. A rotor can have detents spaced by `stepDeg`.

`assessLoad` samples 32 steps per segment by default. It checks breakaway at the start and at each intermediate detent. Inspect `loads`, peak utilisation (`peak`) and `firstOverload`, or query `at(t, mode)` for `'start'`, `'moving'` or `'hold'`. The estimate balances work along the constrained path. Translation uses newtons (`N`), rotation uses newton metres (`Nm`), and combined motion includes translational work per radian. Negative `effort` calls for braking.

- **Load.** Supply `load.massKg` and a local `centerOfMass`, or let the solver use part volumes and `densityKgM3` (450). With no parts, supply mass and the centre defaults to the origin. Override `hardwarePresets` with `resistanceN` or `resistanceNm` for motion, `breakawayN` or `breakawayNm` for starting, and `staticSupportN` or `staticSupportNm` for holding. Specifying running resistance alone also sets breakaway.
- **Friction.** Set `load.friction` or choose a `surface` from `frictionPresets`. The aluminium (0.6) and rubber (0.9) presets use [Seo and Armstrong's mean sliding measurements](https://pmc.ncbi.nlm.nih.gov/articles/PMC6756432/). Static friction can differ. The standard (0.5) and smooth (0.3) values are modelling choices.
- **Strength.** `gripStrength(strength)` scales the [Mathiowetz et al. adult group means](https://www.carolinatherapy.net/wp-content/uploads/Grip-and-Pinch-Strength-Normative-Data-for-Adults.pdf) (1985, tables 2, 3 and 5). Choose `reference: 'women'` (default) or `'men'` from `strengthReferences`. Override maxima in newtons with e.g. `strength: { right: { gripN: 180, tipN: 30, palmarN: 45 } }`. Rails use grip, two-pad pinches use tip pinch, and other grips use palmar pinch. A palm contact `{ side, point, normal }` requires a `pushN` maximum. `workingFraction` (0.20) and `holdFraction` (0.12) set the usable shares.

Each hand gets one contact. Fingers share one force budget equally and the thumb has a matching budget. Each pad can push inward and apply shear within its friction cone. Compare `required` with `direct` (normal force alone) and `available` (including friction). Status is `within-limit`, `friction-dependent` or `over-limit`. Utilisation is `null` for positive demand with no capacity. The estimate excludes acceleration and fatigue.

## Sources and limits

- **Shoulder rhythm.** Ludewig et al. 2009, J Bone Joint Surg Am 91:378 (12 adults, measured to 120°), checked against McClure et al. 2001, J Shoulder Elbow Surg 10:269. Values above 120° are extrapolated for animation.
- **Walking.** Speeds scale with leg length from a 0.82 m reference leg. The refits are described in `src/solvers/footstep-plan.mjs`. The data come from adults.
- **Whole-body reach** is quasi-static. It uses adult segment masses and does not model strength or fatigue.

These are animation tools. They are not validated for clinical or safety decisions.
