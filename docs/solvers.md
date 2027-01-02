# Solvers

Import from `parametric-human/solvers`. Kinematic solvers use world metres and radians. [Facial expression](facial-expression.md) uses seconds and returns degrees.

Skeletal solvers accept a Three.js `Skeleton` with the [contract’s joint names](../CONTRACT.md#rig). They calibrate from inverse binds to accommodate bent elbows and arbitrary bone roll. They write local rotations and, for walking, chair transfers and whole-body reach, pelvis position.

`parametric-human/solvers` loads every solver. Six of the most used also have a smaller entry with the same functions:

| Entry | Functions | Needs Three.js |
| --- | --- | --- |
| `parametric-human/solvers/hand-ik` | `solveHandChain`, `solveTwoHandTargets`, `solveFingerGrasp`, `gripTarget` | Yes |
| `parametric-human/solvers/whole-body-ik` | `solveWholeBodyReach` | Yes |
| `parametric-human/solvers/footstep` | `planFootsteps`, `evaluateLocomotionPose`, `measureLegs`, `measureLegLength`, `walkDuration`, `plateauSpeed` | Yes |
| `parametric-human/solvers/grip` | `solveGrip` | No |
| `parametric-human/solvers/load` | `assessLoad`, `gripStrength`, `strengthReferences`, `frictionPresets`, `hardwarePresets` | No |
| `parametric-human/solvers/rigid-motion` | `motionPath`, `pointAt`, `directionAt`, `partVertices`, `movingGeometry` | No |

The three without Three.js, and `parametric-human/solvers/scapulohumeral`, also run in a module Web Worker without an import map.

| Function | Purpose |
| --- | --- |
| `planFacialExpression`, `sampleFacialExpression`, `createFacialExpressionEngine` | [Facial channels](facial-expression.md), emotion blends, appraisal, masking and distance-dependent detail |
| `sampleBloodFlow`, `stepBloodFlow` | [Blush, heat, pallor and the flush of each region](skin.md#blood) from emotion, exertion, embarrassment, cold and warmth |
| `planSweating` | [Sweat, wet clothes and flush](sweat.md#hours-of-work-and-rest) through hours of work and rest. Seekable |
| `shiver`, `sampleShivering` | [Shivering](cold.md#shivering) on top of any pose |
| `planFluid`, `playFluidEvents`, `planeSurface`, `meshSurface`, `sampleFluid`, `sampleFilm`, `sampleStrand` | [Jets, drops, runs and puddles](fluids.md) of water, saliva, tears and other liquids on the body and around it |
| `planBleeding`, `bloodStage`, `bruisePigments`, `woundStage` | [Bleeding, clotting and healing](fluids.md#bleeding) |
| `readSpeech`, `hearSpeech`, `planSpeech`, `sampleViseme`, `claimSpeech`, `sampleEmphasis` | [Lip-sync](speech.md) from timed speech-engine or aligner output, IPA in any language, plain text (English, French, Hungarian or Vietnamese) or recordings with their text or IPA |
| `breatheSpeech`, `sampleSpeechBreath` from `parametric-human/solvers/speech-breath` | [Breath before a phrase](speech.md#breath), in the mouth and the chest |
| `articulate`, `poseSound` | Still [mouth shapes](mouth.md#speech) by viseme or IPA sound |
| `planSitting` | [Ordinary ways to sit](life.md#ordinary-ways-to-sit), one for each seed |
| `planStanding` | [Ordinary ways to stand](life.md#ordinary-ways-to-stand), one or more for each seed |
| `createIdleLife`, `createPortraitAttention`, `sampleEyeLife` | [Shifts in stance, blinks, gaze and viewer response](life.md) |
| `samplePosturalSway`, `sampleStance`, `sampleHandTremor`, `sampleGait`, `sampleMotorNoise` | [Seeded human variability](life.md#natural-variability) |
| `planGazeShifts`, `planReading`, `planInspection`, `sampleOcularGaze`, `createOcularGaze`, `pupilDiameter` | [Saccades with eye–head coordination, causal smooth pursuit with catch-up saccades, VOR across walking and non-upright frames, reading/inspection scans, gaze-evoked blinks and the pupil light response](ocular-gaze.md) |
| `planRecovery`, `sampleRecovery` | [Getting the breath back](life.md#getting-the-breath-back) after an effort |
| `sampleBreathing`, `stepBreathing`, `solveSoftTissue`, `createTissueMotion` | [Respiration, compression profiles and reversible motion](life.md) |
| `createMuscleTissue`, `forearmTwistProfile`, `measureForearmTwist`, `sampleMuscleTension`, `sampleSeatedCompression`, `MUSCLE_GROUPS` | [Anatomical forearm twist, muscle tension and seated soft-tissue compression](muscle-tissue.md). From `parametric-human/solvers/muscle-tissue` |
| `createClothSim`, `extractClothColliders`, `bakeCloth` | [XPBD cloth](drape.md), contact snapshots and mesh export |
| `createHairPhysics`, `extractHairColliders`, `extractWornColliders`, `createChainSolver`, `HAIR_STRUCTURES` | [Real-time hair motion](hair-physics.md) on guide chains with colliders for the body and worn collars, hoods, scarves, bag straps, headbands and implant coils, plus the chain solver for other dangling parts |
| `createWeather`, `createWetLook`, `createRainfall` | [Wind and rain](weather.md) that hair, clothes and scarves share, wet cloth and skin, and falling drops |
| `createUmbrellaHold` | [An umbrella in the hand](weather.md#in-the-hand), over any standing or walking pose |
| `solveArmClearance(skeleton, { left, right, swing, up })` | [Rest free arms against the body and clothes](#free-arms) after custom arm animation |
| `createPocketHands(figure, { left, right })` | [Hands in pockets](#hands-in-pockets), standing or walking, with the cloth lying over the fingers |
| `solveHandChain(skeleton, side, target, options)` | Wrist target `{ position, quaternion }` or `{ position, palmNormal, fingerDir }` with optional `elbowPole`, `swivelBias` or `grasp`. The forearm avoids trunk, head and thigh capsules. Answers one instant: use the next two for motion. `elbowFixed: true` keeps the elbow exactly on the side of `elbowPole`, so that it moves smoothly with it; the hand then turns as far as the wrist allows. `swivel`, in radians, sets the elbow as the `swivel` of a result tells it. |
| `planArmMotion(skeleton, targets, { from, to, pose })` | [Arms that move through time](#arms-in-motion) towards known targets, clear of the body and of each other. Seekable. |
| `prepareArmMotion(skeleton, targets, options)` | The same plan, made between frames |
| `createArmMotion(skeleton, options)` | The same for targets that arrive live |
| `createTouch(human)` | [Touch, rest, press or stroke](touch.md) on named places of the face, body, clothes and the other hand |
| `slingArm(figure, { side, height }, pose)` | The pose of [an arm in a sling](sling.md#the-pose) |
| `createLandmarkContact(human)` | [Touch, press, brush or hold a landmark](landmark-contact.md) by name, with a hand that suits it and a report of the contact. From `parametric-human/solvers/landmark-contact` |
| `solveTwoHandTargets(skeleton, left, right, options)` | Both wrists with one shared spine correction |
| `solveFingerGrasp(skeleton, side, grasp)` | Shapes the fingers in the hand's own space |
| `solveHandshape(skeleton, side, shape)`, `planHandshape`, `planHandTransition(skeleton, side, from, to)` | [Handshapes](hands.md#handshapes) whose digits meet on the figure's skin, and the clear way from one to another |
| `solveGrip`, `gripTarget` | [Fit the fingers and thumb to opposing surfaces](#grips-and-loads) and pose the hand |
| `motionPath`, `assessLoad`, `gripStrength` | Move a rigid body and compare force or torque with the contact capacity |
| `solveWholeBodyReach(skeleton, { left, right }, { plantedFeet })` | Bends the spine, hips and knees only when the arms fall short. Throws if the centre of mass would leave the support polygon. |
| `planFootsteps(options)` and `evaluateLocomotionPose(skeleton, plan, t)` | Seekable [walking](#walking) on [real ground](walking.md) and [running](walking.md#running-on-the-level) on the level. |
| `createFootBiomechanics(human, { ground })`, `raiseHeels`, `sampleToes` | [Bare feet that give way](foot-biomechanics.md): the arch under weight, pads that press flat, heels that rise and toes that grip. From `parametric-human/solvers/foot-biomechanics` |
| `createArrival(human, { route, seed })` | A walk that [ends in a stance](life.md#arrive-and-stand) and goes on as idle motion |
| `groundStairs`, `groundSlope`, `groundCobbles`, `groundHeightfield`, `footprintsAt`, `pressFootprints` | [Ground to walk on](walking.md#ground), and the prints left in it |
| `typicalWalker(options)` | [What a person of an age can do](walking.md#the-walker) |
| `assessRoute(skeleton, plan, options)` and `ROUTE_REFERENCES` | [What a route asks](walking.md#what-a-route-asks) of the person: clearance, support, knee effort, grip |
| `planBalanceRecovery(options)`, `evaluateBalanceRecovery(skeleton, plan, t)` and `sampleBalanceRecovery` | [Trips, slips and shoves](recovery.md) caught in a walk, in a run or standing, or told as a fall. From `parametric-human/solvers/recovery` |
| `planFall({ skeleton, fall, seed })`, `evaluateFall(skeleton, plan, t)` and `sampleFall` | [A fall](recovery.md#falls) of somebody whom nothing could catch: hands to the floor, knees and hips after them, and then the body lies still. From `parametric-human/solvers/fall` |
| `planGetUp({ skeleton, from, way, side, age })`, `evaluateGetUp(skeleton, plan, t)` and `sampleGetUp` | [Up from the floor](get-up.md) after a fall or from lying: over the side, the hands and knees and one foot ahead, or sitting up and out of a crouch. From `parametric-human/solvers/get-up` |
| `planHandrail(options)` and `evaluateHandrail(skeleton, plan, t)` | [A hand on a rail](walking.md#a-hand-on-the-rail) beside the walk |
| `planQueue`, `planPassing`, `yieldTo`, `measureOutline`, `createMeetingActor` | [Queues, corridors and doorways](meeting.md) with people who keep their feet planted and don't touch |
| `planGroup`, `sampleGroup`, `createGroupActor` | [Groups in conversation](groups.md): two to eight people who stand, turn to who speaks and make room |
| `planHandInHand(options)`, `evaluateHandInHand(plan, t)` and `claspHands` | [Two people walk hand in hand](children.md#hand-in-hand), whatever their heights. From `parametric-human/solvers/hand-holding` |
| `planHandshake`, `planHandover`, `planGuiding`, each with its `evaluate…` | [Two people together](encounters.md): shaking hands, passing something on, a sighted guide. From `parametric-human/solvers/encounters` |
| `planSitToStand(options)` and `evaluateSitToStandPose(skeleton, plan, t)` | [Stand up or sit down](#chair-transfers) with optional hand support. |
| `shoulderGirdle(skeleton)` | Collarbone, blade and arm as [one mechanism](shoulder.md), for solvers that turn an arm themselves |
| `shoulderRhythm`, `armPlane`, `clavicleDelta`, `scapulaDelta` | The shoulder rhythm behind it. Also available without imports as `parametric-human/solvers/scapulohumeral`. |

Create a [helper driver](../CONTRACT.md#rig) once per figure and call it after the last solver that rotates a limb. It reads the skeleton’s inverse binds. On custom rigs without inverse binds, create it in the bind pose.

## Free arms

On an assembled figure, `human.setPose({})` lets the arms hang under their own weight, with the forearms near plumb, the elbows slightly bent and the fingers relaxed. Standing poses, including poses from `createIdleLife`, rest each arm against the body and the clothes as that pose drapes them. Every level gives the same arms.

To pose an arm yourself, supply a shoulder, elbow or wrist control on that side. Even `shoulder_l: { abduct: 0 }` keeps the left arm straight down. With `seat: true`, free arms bring the hands to rest on the thighs, palms and fingers down on the clothes. A breath or a turn of the head leaves them where they lie, and `armOffset` lifts them off for a gesture. `handRest` moves each hand along or across the thigh, on to the other hand or to an armrest, and [`planSitting`](life.md#ordinary-ways-to-sit) picks a place for each. On a high perch, where the thighs slope steeply, and where no lap is within reach, the arms hang down instead. Floor-sitting and kneeling poses keep their own arm positions. Walking adjusts the free arms through the swing. Set `armSwing: { right: false }` in the plan to reserve the right arm for a gesture or grip. In a chair transfer, a released hand returns to this hang.

For custom animation, call `solveArmClearance(human.skeleton, { right: false })` once after sampling the arm rotations and before hand IK and the helper driver. Both sides default to enabled. Pass a number from 0 to 1 for a side to ease contact in, `swing: 1` for a full walking swing, and `up` when the whole figure is tilted. The result gives the added shoulder angles in radians as `{ left, right }`. The solver uses the fitted skin and garment shapes, before secondary cloth motion. It fades out for raised arms and returns zero on standalone skeletons without fitted surfaces.

## Arms in motion

Many elbow positions fit one wrist. `solveHandChain` picks the best one for a single instant, and the best one can switch sides from one frame to the next. For a moving hand, plan the whole reach. The elbow then follows one smooth path, and both arms make room for the body and for each other.

```js
import { Vector3 } from 'three';
import { createHelperDriver } from 'parametric-human';
import { planArmMotion } from 'parametric-human/solvers';

const ease = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (10 + u * (6 * u - 15)); };
const chest = { position: new Vector3(.06, 1.25, .2), palmNormal: new Vector3(0, 0, -1), fingerDir: new Vector3(-1, .15, 0) };
const targets = t => ({ left: { ...chest, weight: ease(t / .8) * (1 - ease((t - 1.6) / .8)) } });
const pose = t => human.setPose({});
const reach = planArmMotion(human.skeleton, targets, { to: 2.4, pose });
const driveHelpers = createHelperDriver(human);

function draw(seconds) {
  pose(seconds);
  reach.solve(seconds);
  driveHelpers();
}
```

- **Targets** are functions of seconds. Return `left` and `right`, or a mixer’s `hand_l` and `hand_r`, each with the fields of `solveHandChain`. `weight` from 0 to 1 blends from the pose to the target, so a hand leaves and returns without a path of your own. Leave a side out when its arm is free.
- **`pose(seconds)`** sets the figure before its targets are read and the arms are solved. Planning calls it once for every thirtieth of a second between `from` (default 0) and `to`. Set `step` to change that. Playback does not call it: pose the figure yourself, then call `solve`.
- **Contact.** On an assembled figure the arms keep clear of the skin and the clothes as measured on that figure, and of each other. Where the arms cross, each keeps to one side of the other from the first touch until they part. Thick clothes press flat under a forearm, and hands rest on the cloth. Where a target puts the hand or its fingers into the body or the other arm, the wrist gives way.
- **Hands that meet.** Targets that bring the wrists or the palms within 14 cm of each other mean the hands to touch: a mug held in both, a clap, joined palms. The hands then go where the targets say, and the rest of the arms still keep clear.
- **Arms that lie on each other.** `planArmMotion(skeleton, targets, { to, laid: true })` leaves the arms to targets that already bring them round each other, as folded arms do, and keeps them clear of the body alone.
- **Hands that touch.** `contact` from 0 to 1 says that a hand is meant to lie on the body, on the other arm or on an object it holds. At 1 the wrist keeps its place, as deep as the target puts it, and the elbow makes room. It takes hold as `weight` nears 1. Without a fade by weight, raise it over the last few centimetres.
- **Targets on a joint.** With `frame: 'spine_03'` or any other joint, `position`, `quaternion`, `palmNormal`, `fingerDir` and `elbowPole` are in the space of that joint and move with it. `elbowFrame` names another joint for `elbowPole`. Use `frame: 'head'` for a hand to the ear, the face or the glasses. A target in the room does not follow the head, and once it lies inside the neck, where no hand can go, the arm can jump. On a joint of the other arm, such as `frame: 'hand_l'`, the hand goes along wherever that arm ends up. A channel mixer can cross over between such a target and one in the room.
- **Results** hold `position`, `quaternion`, `elbow`, `shoulder`, `weight`, `positionError`, `orientationError` and `swivel` for each side, and the smallest `bodyClearance` and `armClearance` in metres, `Infinity` beyond about 2 cm. `positionError` is the distance to the full target, so it is large while `weight` is below 1. At full weight it says how far the wrist gave way.
- **Whole-body reach.** Call `solveWholeBodyReach` inside `pose` and pass `spine: false`, so the trunk bends once.
- **Cost.** Each second of motion takes 0.3 to 0.5 s to plan on a bare figure or in light clothes and 1 to 2 s in a coat with a backpack, most of it for `pose`. `planArmMotion` blocks for that long. Playback takes 0.1 to 0.5 ms a frame. Plan again when the targets change.
- **Between frames.** `await prepareArmMotion(skeleton, targets, options)` makes the same plan in slices of `budget` milliseconds (default 5) while the page keeps drawing. One slice holds at least one `pose`, which can take 50 ms in heavy clothes. Pose the figure anew in every frame meanwhile, as planning leaves its clothes in another pose. Stop it with an `AbortSignal` in `signal`; it then resolves to `null`.

`createArmMotion(skeleton)` returns `{ solve(targets, dt), reset() }` for a hand that follows a pointer or a tracker. The elbow chases the best answer with limited speed. It sees only the present, so where two arms run into each other the hand waits at the other arm or slides round it, `positionError` says how far it is behind, and it catches up when the way is free. A hand whose target sits on a joint of the other arm comes down on it from the side of its palm. An arm that starts inside the body passes through after 0.3 s if there is no other way, so start from a clear pose: free arms are clear of the body in every standing pose and lie on the lap with `seat: true`. When a target goes missing, the arm holds the last one for a fifth of a second and then lets go over half a second. Call `reset()` after a cut.

## Hands in pockets

Put one hand or both in the pockets of whatever the figure wears. The hand goes in through the pocket's own mouth, the cloth rises over the knuckles and fingers, and the arm follows the pocket in every pose.

```js
import { assembleHuman } from 'parametric-human';
import { createPocketHands } from 'parametric-human/solvers';

const human = assembleHuman(base, { wardrobe: ['oxford_shirt', 'jeans', 'derby'] });
const hands = createPocketHands(human, { left: 'auto', right: { pocket: 'auto', thumb: 'out' } });

function draw(seconds) {
  human.setPose({ joints: { spine: { twist: 8 * Math.sin(seconds) } } });
  hands.apply();
}
```

- Call `apply()` after every pose or walking sample, in place of the helper driver. The next `setPose` puts the arms and the clothes back.
- A pose can ask for it too: `human.setPose({ pockets: { left: { depth: 1, thumb: 'out' } } })`, without `apply()`. Call `createPocketHands(human)` once before. `planStanding` does that for people who [stand with a hand in a pocket](life.md).
- `'auto'` takes the outermost garment with a pocket on that side. `hands.pockets('left')` lists the names you can use instead: `'front'` for trousers, `'side'` for a coat or jacket and `'pouch'` for a hoodie. Clothes without a pocket in reach throw a `RangeError` that names the pockets there are.
- `thumb: 'out'` rests the thumb along the outside of the pocket. `thumb: 'hook'` does the opposite: the thumb goes in and the hand stays outside. It hooks in the `'waistband'` where that shows, or in the front pocket below a shirt, and `hands.hooks('left')` lists what there is. `depth` runs from 0, beside the pocket, to 1, all the way in. The cloth is shaped again for each new depth. For both hands that takes 15 to 55 ms on a laptop, or 6 to 13 ms with `setLOD(1)`, so it is quick enough to scrub but drops frames in a game.
- `hands.set({ left: null })` takes a hand out. A side you leave out stays with the pose, so the other arm can swing, wave or hold something.
- `aside`, from 0 to 1, sweeps the coat or the hem over the pocket out of the way before the hand gets there, for a hand that brings something.
- With `'front'` under an open jacket or a cardigan, the front is swept back and catches behind the wrist. The hem of an untucked shirt rides up. A long buttoned coat covers the trouser pockets. A `lab_coat`, open or closed, and an apron cover every pocket beneath them.

A figure has one pair of hands, so a second `createPocketHands(human)` returns the same object.

The first `apply()` prepares the hands and their pockets in about half a second. Call it once while loading. After that, two hands in pockets add about 1 ms to a frame, or 0.4 ms with `setLOD(1)`.

## Walking

Plan once per route, then sample in seconds. You can scrub backwards or jump straight to a footfall. A positive yaw turns right.

```js
import { createHelperDriver } from 'parametric-human';
import { planFootsteps, evaluateLocomotionPose } from 'parametric-human/solvers';

const { skeleton } = human;
const helpers = createHelperDriver(human);
const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 }, speed: 1.3 });
function walk(seconds) {
  const pose = evaluateLocomotionPose(skeleton, route, seconds);
  helpers();
  return pose;
}
```

- `speed` is the desired cruise speed in m/s. Short routes and tight bends slow the figure down. The default is `sqrt(0.22 × 9.81 × L)`, where `L` is the measured hip-to-ankle length. Pass `legLength` in place of `skeleton` to plan offline. Replan after a scale change.
- `walker` says what the person can do: `{ age: 80 }`, a comfortable speed, leg strength, stiff joints, caution or one weaker side. See [the walker](walking.md#the-walker).
- `mood` walks tired, hurried, cold, relaxed, confident or sad, or a mix of them. See [moods](walking.md#moods).
- `ground` puts the walk on stairs, kerbs, slopes, cobbles, ice or soft ground, through a height callback or an object. See [walking on real ground](walking.md#ground). Without it the floor is Y = 0.
- `stairs: 'step-to'` brings [both feet on to every step](walking.md#both-feet-on-every-step), up and down, with the same foot always first.
- Every step has [its own length, width, timing and arm swing](life.md#natural-variability), as in healthy walking. `seed` picks the variation, `variability` scales it, and `variability: 0` gives even steps.
- `profile: 'child'` takes longer steps for the legs, for [child figures](children.md#movement). A number from 0 for a child to 1 for an adult gives the walk of a teenager.
- `startPos`, `waypoints` and `targetPos` use floor coordinates `{ x, z }`. Set `startYaw` and `targetYaw` in radians. A change of facing at the same position produces a turn on the spot. Who sets off to the side or back [walks out of the turn](walking.md#turning-round). In any turn the foot on that side opens first and the other one follows round it, twice beyond 90°, so the toes turn in towards each other by about 10° at most.
- `stepWidth` separates the walking tracks. `stanceWidth` sets the standing width and, when explicitly supplied, the default walking width. Pregnancy and [full thighs](body-fat.md#groin-and-inner-thighs) widen the default steps. Distances are in metres.
- `short` lets the last foot stop that far behind the other one, as most people stand. The plan returns `apart`, how far the left foot is ahead. Pass it on to `createIdleLife(…).sample(t, { apart })`, so that the feet stay there.
- `standing` takes a plan from `planStanding`, and the last two feet land in that stance. `createArrival` poses the walk and [the way into it](life.md#arrive-and-stand).
- The initial weight shift takes 0.72 s for walking or 0.58 s for adjustments and turns. Set `apaDuration` to tune it or `enableApa: false` to omit it. Set `headLead: false` or `armSwing: { right: false }` to leave those local rotations to another animation.

`route.duration` runs to the moment the body has settled, about 1.4 s after the last footfall. From then on the pose stays as it is. For somebody who stays in view, plan the walk with `standing` and pose it with `createArrival`, which goes on as idle motion.

Each step reports `lift` and `land` times. During stance, `pose.feet.left.plant.position` stays fixed while the ankle rolls over the heel, flat sole and forefoot. The `patch` is `'heel'`, `'flat'`, `'ball'` or `null` in swing. The solver measures the fitted LOD0 sole on assembled figures. It estimates the heel pivot on meshes that lack a heel and both pivots on standalone skeletons.

At ordinary walking speed the knee bends about 16° under load, straightens over the supporting foot and reaches about 60° in swing. The free hip drops early in single support. A larger hip span relative to shoulder span adds up to one degree of pelvic list. During double support the solver fits the pelvis to both legs, keeping the head level while the shoulders counter-rotate.

### Walking references

The phase sequence follows [Perry’s description of normal gait](https://www.oandplibrary.org/alp/chap13-01.asp). The animation curves are analytic approximations. Their timing and amplitudes draw on these measurements.

- [Fukuchi, Fukuchi and Duarte (2018)](https://doi.org/10.7717/peerj.4640) provide [normalised joint angles](https://doi.org/10.6084/m9.figshare.5722711). Across the 42 available comfortable overground records, averaging the two sides gives about 15° knee flexion at 15% of the stride and 62° at 75%.
- [Schreiber and Moissenet (2019)](https://doi.org/10.1038/s41597-019-0124-4) provide [whole-body marker trajectories](https://doi.org/10.6084/m9.figshare.7734767). The usual-speed trials informed the lateral shift, vertical excursion and opposing shoulder and pelvic rotations. The breadth adjustment is an animation choice informed by [whole-body gait variation](https://pubmed.ncbi.nlm.nih.gov/25548119/).
- [Walking on real ground](walking.md#compared-with-recorded-people) compares the current figure with recorded stops, stairs, ramps and ages, and lists those sources.

## White cane navigation

`createCaneWalk` layers a mobility cane over an adult walking route. Give it the prop factory, add `prop` to the scene and sample the controller in seconds. Blind and low-vision travellers use the cane to read the surface ahead as they walk. The travel technique and which hand holds the cane are choices for the character.

```js
import { createWhiteCane } from 'parametric-human/props/white-cane';
import { createCaneWalk } from 'parametric-human/solvers/white-cane';

function caneRoute(human, scene) {
  const walk = createCaneWalk(human, {
    createProp: createWhiteCane,
    side: 'left',
    technique: 'constant-contact',
    cane: { variant: 'folding', tip: 'roller' },
    targetPos: { x: 0, z: 4 },
    ground: (x, z) => z < 1.8 ? 0 : .12,
    tactile: (x, z) => Math.abs(x) < .7 && z >= 2.8 && z < 3.25,
  });
  scene.add(walk.prop);
  return walk;
}
```

- **Travel.** The default `technique: 'two-point'` taps at opposite heel strikes and brings the tip to centre for pivots and stops. `'constant-contact'` sweeps along the surface, just outside the shoulders, with the opposite foot landing at each reversal. The wrist guides the sweep. The roller turns around the cane shaft in proportion to the part of the sweep it can roll through. It can slide forward as the traveller advances. The cane is fitted to the figure's stance height and reach. Use `length` in metres for a specified fit.
- **Prop.** `createWhiteCane` accepts `variant: 'rigid'` or `'folding'`, and `tip: 'roller'`, `'pencil'` or `'ball'`. Set `lod` to 0 for close-up, 1 for mid-distance or 2 for distant views. The explicit variants have a rubber grip, wrist loop and white and red visibility tape. The folding cane has four sections and can be created with `folded: true` for carrying or storage. The origin is at the grip and the open shaft runs down local −Y. Use the open cane for walking. Calling the factory without variant or tip options gives the telescoping-collar cane with its rounded nylon tip.
- **Surface changes.** Constant contact checks sharp rises and drops in `ground` by default. Supply `tactile(x, z)` to mark detectable paving. The walker comes to double support and feels the change with the tip before stepping on. `detect` overrides the default feature checks. The solver reads a height field and a tactile footprint. Use a foot-traversable route and keep a carried bag beside the opposite hand.
- **Time.** `sample(seconds)` can seek in any order. Sample times, `duration`, and the times in `taps` and `events` include pauses. The underlying footstep `plan` and the sample's `walkTime` use the walking clock. Each event gives the surface kind, world-space point, and `found`, `pause` and `resume` times. `dispose()` removes and releases the cane.

### Walls, posts and rails

Give `obstacle(from, to)` and the cane meets upright things too. It gets two world-space points and returns the first thing on the line between them as `{ point, normal }`, or `null`. Whatever else you put on that object comes back as `hit`.

```js
import { Raycaster } from 'three';
import { createWhiteCane } from 'parametric-human/props/white-cane';
import { createCaneWalk } from 'parametric-human/solvers/white-cane';

function caneToTheDesk(human, scene, furniture) {
  const ray = new Raycaster();
  const walk = createCaneWalk(human, {
    createProp: createWhiteCane,
    targetPos: { x: 0, z: 6 },
    obstacle(from, to) {
      const way = to.clone().sub(from);
      ray.far = way.length();
      ray.set(from, way.normalize());
      const [hit] = ray.intersectObject(furniture, true);
      return hit ? { point: hit.point, normal: hit.normal, name: hit.object.name } : null;
    },
  });
  scene.add(walk.prop);
  for (const tap of walk.taps) if (tap.hit) console.log(tap.time, tap.hit.name, tap.height);
  return walk;
}
```

- **Tap.** The tip stops where it touches, the wrist gives while the body moves on, and the next sweep starts back from there and still meets the opposite footfall. `taps` lists these touches among the taps on the floor, with the `time`, the `point` and its `height` above the floor, the `normal`, `on` (`'tip'` or `'shaft'`) and your `hit`. During a touch, `sample()` gives it as `touch`. Beside a wall every sweep to that side ends at the wall, which is how a traveller follows it.
- **Stop.** A thing that the body would walk into ends the walk. The traveller stops with the feet together and the tip against the thing, usually with the hips 40 to 70 cm before it, at a thin post as at a wall. Give `stopAtObstacle` a number of metres to ask for another distance: `stopAtObstacle: .3` lets the traveller come closer. It is a wish: something in the first two steps of the walk or a slanted wall can leave less room. `events` ends with `{ kind: 'obstacle', point, found, pause, hit }`. To walk on, make the next walk from that place with `startPos` and `startYaw`. The steps before the stop can be a little longer, shorter or slower than without the thing, or start with the other foot, so that a sweep meets it in time, and the step under way at the tap can be shorter, so that room is left. With `stopAtObstacle: false` the traveller keeps to the route and only the cane reacts: use it where the route itself goes round the thing or a door opens in time.
- **What the cane misses.** The function is asked only along the shaft, from the hand to the tip, and along the way of the tip. A post or a narrow leg between two sweeps can stay unnoticed, as it can in life. When it stands right in the way of the body, the walk is timed so that a sweep meets it, unless `stopAtObstacle` is `false`. The cane finds nothing that hangs above the hand, and the front of a counter or a sign on a post only when the shaft is already close to it. That is the reason for the rule on protruding objects in the [2010 ADA Standards, section 307.2](https://www.law.cornell.edu/cfr/text/36/appendix-D_to_part_1191): what has its lower edge more than 27 and not more than 80 inches (685 to 2030 mm) above the floor may stick out into the way by 4 inches (100 mm) at most. A thing whose edge is at 27 inches or lower is [within the sweep of the cane](https://www.access-board.gov/ada/guides/chapter-3-protruding-objects/). To see whether a design is safe, look for things that the body reaches and `events` does not name.
- **Cost.** All questions are asked once, when the walk is made: about 500 for each second of it, and up to twenty times that before a stop. Leave the floor out of `obstacle`. Kerbs stay with `ground`, and a hit on a kerb that `ground` has is left to its check.

### Orientation and mobility references

- [Guide Dogs UK](https://www.guidedogs.org.uk/getting-support/information-and-advice/life-skills/getting-around-safely/touch-technique-with-your-long-cane/) teaches a light grip and a movement from the wrist, with the hand no further than halfway down the handle, so that the cane does not go into the stomach when it meets something. The [travel guide of the American Printing House for the Blind, chapter 5](https://tech.aph.org/omwc/xhtml/chapter-05.xhtml) describes following a wall: in constant contact the tip "hits the shoreline each time it sweeps to the side closest to the shoreline". It also has travellers practise pulling up to an obstacle and then backing or turning away.
- [Kim and Wall Emerson (2018)](https://pmc.ncbi.nlm.nih.gov/articles/PMC6435300/) had people walk towards obstacles up to 7 inches high. They found about 60% of them with constant contact, more in the middle of the path than 6 inches beside it. Overhanging things above the waist are "inherently undetectable" with a long cane.

- [Able Australia's orientation and mobility guide, page 6](https://ableaustralia.org.au/wp-content/uploads/2020/11/Deafblind-Orientation-and-Mobility-Best_Practice_Principles-Leaflet-Updated-20-11-2020.pdf#page=6) describes alternating the cane with foot contact for both techniques and keeping the arc just outside the shoulders. The constant-contact arc here extends 2.5 cm past each shoulder, the allowance in the [ESC Region 17 guide to basic O&M techniques](https://www.esc17.net/upload/page/0179/Basic%20O%20and%20M%20Guide%20Techniques.pdf#page=3).
- The [study of cane tips and drop-off detection](https://pmc.ncbi.nlm.nih.gov/articles/PMC3013374/) describes the contact and release cues behind drop-off detection and compares techniques and tips. [Kim and colleagues' cane-length and arc-width study](https://pmc.ncbi.nlm.nih.gov/articles/PMC5737748/) discusses fitting the cane to the traveller and the effect of exaggerated sweep widths.
- [APH ConnectCenter's guide to cane tips](https://aphconnectcenter.org/familyconnect/education/ecc/orientation-and-mobility/om-whats-in-a-tip-a-cane-tip-that-is/) describes the rounded marshmallow roller and the uses of pencil and ball tips. [The Carroll Center for the Blind](https://carroll.org/product/ambutech-marshmallow-roller-tip/) describes the bearing aligned with the shaft.
- [A study of guided-touch instruction](https://link.springer.com/article/10.1007/s10746-023-09690-6) documents feeling the face of a rising kerb and drawing the tip up it. [Sauerburger](https://www.sauerburger.org/JVIBcane.html) describes extending the cane over a descending kerb to feel the change at the wrist. The 0.72 s check is an animation choice. [Lighthouse Guild](https://lighthouseguild.org/news/detectable-warning-surfaces-and-their-importance-to-pedestrians-everywhere/) describes using tactile paving as a route cue.

## Chair transfers

Set `direction: 'rise'` to stand up or `direction: 'sit'` to sit down. You can scrub either movement in seconds. On the way up, each heel lifts, the foot moves back under the knee and the sole rolls flat. The trunk swings forward before the hips leave the seat. Hips and knees then open together, and the trunk is upright last. On the way down, the trunk gives a little as weight settles onto the seat, then straightens as the feet move forward one at a time.

```js
import { createHelperDriver } from 'parametric-human';
import { planSitToStand, evaluateSitToStandPose } from 'parametric-human/solvers/sit-to-stand';

const { skeleton } = human;
const helpers = createHelperDriver(human);
const chair = planSitToStand({
  skeleton, seatHeight: .455, direction: 'rise',
  seed: 'Ada', walker: { strength: 1.2 }
});
function sample(seconds) {
  const pose = evaluateSitToStandPose(skeleton, chair, seconds);
  helpers();
  return pose;
}
```

Set `position` to the floor point between the ankles, as `{ x, y, z }`. It defaults to the world origin. Positive `yaw` turns right. Place the chair at `chair.seat`, the centre of its flat top surface. The seat is `0.48 × chair.legLength` deep and `0.56 × chair.legLength` wide. The two `chair.armrests` give palm targets on horizontal rails. As the body passes over a hand on a rail, the heel of the hand comes up and the knuckles stay where they are.

- Lengths are in metres. The seat height above the floor defaults to 53% of leg length and accepts 38–72%. The default armrest height above the seat is 26.5% and the centre-to-centre armrest width is 64%. Set `seatHeight`, `armrestHeight` and `armrestWidth` to match the furniture.
- `armrestFront` is how far the front ends of the armrests lie ahead of the middle of the seat. The hands then hold those ends with the fingers round the edge. Without it an armrest is taken as longer than the hand, which lies flat on it.
- `walker` says who gets up, with the fields of [the walker](walking.md#the-walker), such as `{ age: 78 }` or `{ strength: 1.1 }`. It chooses `assistance`, `lean`, `duration` and the place of the hands, as [below](#who-gets-up). Without it they are the same for everybody.
- `seed`, a whole number or a string, gives one person the same habits on every chair and in both directions: a little more or less lean and haste, which foot moves first and, with a `walker`, how soon the hands help.
- `lean`, from 25 to 60, is how far the trunk leans forward, in degrees. The default of 41 suits an adult who gets up easily.
- The hands feel for the clothes at even steps of the movement, fifteen in a second, and go on smoothly from one to the next. A moment looks the same forwards, backwards and at any frame rate.
- Without a `walker` or a `seed`, duration defaults to 2 seconds for rising and 2.3 for sitting down at a leg length of 0.82 m and scales with the square root of leg length. Replan after scaling the figure.
- All three modes rest the hands on the thighs when seated. In `unassisted` (the default) the hands stay there until the hips are off the seat, and come back to the lap as the hips land. In `thigh_push` they press on until about 0.3 seconds after the hips have left, and take hold of the thighs well before they land. In `armrest_push` they do the same on the armrests, sliding up to 3% of leg length outwards to pass a wide coat, and open as they lift away.
- On assembled figures the solver fits the seat, palms and individual fingers to the posed LOD0 surfaces, including trousers and the lap of a skirt or coat as it is draped in that pose. The sitting bones carry the weight. Trousers are pressed flat on the seat, loose hems of skirts bear nothing, and flesh further out gives way by up to 60% of what lies under the bone, a share set by eye: under the sitting bones about half was measured ([Slade et al. 2023](https://cds.ismrm.org/protected/23MProceedings/PDFfiles/2778_XuiTUTQfN.html)). The mesh is not pressed flat there: the skin of soft thighs goes up to 4 cm into the front edge of the seat, and with a thinner seat that shows from below. Elbows turn out until the sleeves clear the trunk and the lap, a cuff too thick to lie flat lifts the wrist on to the knuckles, and a belly on the lap sends the hands towards the knees, as far as the arms reach with the elbows a little bent. Each hand reports its wrist `position`, measured palm `gap` in metres and `contact` ('thigh', 'armrest' or null). An unreachable support has no contact. Without surface geometry the solver estimates the pose and returns null for gap and contact.

### Who gets up

```js
const chair = planSitToStand({ skeleton, walker: { age: 78, sex: 'female' }, seatHeight: .43 });
console.log(chair.assistance, chair.effort); // 'thigh_push', about 0.8
```

The knees work harder the lower the seat is, and `effort` is the share of their strength that rising without hands takes. It is about a third for a young adult on a chair and close to 1 for somebody frail on a low sofa. Everything follows from it in even steps:

| | Effort 0.35 | 0.6 | 1 |
| --- | --- | --- | --- |
| Lean of the trunk | 41° | 46° | 54° |
| Time to rise, legs of 0.82 m | 2.0 s | 2.2 s | 2.8 s |
| Hands that push on the thighs, from hip to knee | 62 % | 66 % | 74 % |

- `assistance` is `'thigh_push'` from an effort of about 0.6, or `'armrest_push'` from about 0.5 when you give the size of an armrest. `seed` moves that point, because some use their hands long before they must. A weak person pushes for longer, and the hands slide back up the thighs as the trunk rises, so the arms never lock.
- Age only fills in a typical strength. A strong 85-year-old gets up like a 25-year-old of the same strength.
- A `weaker` leg raises the effort. The figure still rises evenly on both.
- Anything you set yourself, such as `lean` or `assistance`, stays as it is.

Weaker older adults lean further, and a seat at 80% of the usual height adds 4° of lean and 6% of time ([van Lummel et al. 2018](https://doi.org/10.3390/s18041235)). Impaired older people needed 97% of their knee strength on the lowest seat they could leave ([Hughes et al. 1996](https://pubmed.ncbi.nlm.nih.gov/8945648/)). A high stool more than halves the load on the knees ([Arborelius et al. 1992](https://doi.org/10.1080/00140139208967399)). The curves between those findings, and the points where the hands come in, are choices for animation.

The four phases follow [Schenkman et al. (1990)](https://doi.org/10.1093/ptj/70.10.638). During `flexion_momentum` the trunk leans over the feet. `momentum_transfer` starts at seat-off and ends at maximum ankle dorsiflexion. `extension` brings the hips and knees upright, then `stabilization` settles the posture. Sitting down goes through them in reverse order. The return value includes `phase`, `seated`, `trunkLean` and `ankleDorsiflexion`. The phase timing and angles approximate an adult transfer for animation. Assistance changes the arm motion and support targets without estimating muscle forces.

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

An infeasible fit returns `null`. A fit includes the wrist, palm frame, joint angles in radians, 15 links and contact pads with points and outward normals. `gripTarget` converts it to a Three.js wrist target and grasp. On a built base, `solveHandChain` then rests the skin of every digit on the parts, whatever the proportions of the hand. A figure without hand skin takes the link directions as they are.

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

## Keyframe transitions

`createTransitionSolver` interpolates between two pose entries or captured snapshots along a quintic minimum-jerk curve (`minJerk`, `10t³ − 15t⁴ + 6t⁵`) with hierarchical nullspace damped least-squares (DLS) IK across the articulated skeleton, swing-twist anatomical ROM clamping (`TRANSITION_JOINT_LIMITS`), contact pins (`TRANSITION_PIN_SITES`), and capsule self-collision avoidance (`bodyCapsules`).

```js
import { createTransitionSolver } from 'parametric-human/solvers/transition';

const seated = { surfaceY: 0, joints: { spine: { lean: 12 }, hip_l: { raise: 80 }, hip_r: { raise: 80 }, knee_l: { flex: 85 }, knee_r: { flex: 85 } } };
const standing = { surfaceY: 0, joints: { spine: { lean: 0 } } };
const transition = createTransitionSolver(human, {
  from: seated,
  to: standing,
  duration: 2,
  pins: [
    { site: 'foot_l', start: 0, end: 1 },
    { site: 'foot_r', start: 0, end: 1 },
  ],
});

const mid = transition.sample(1); // stateless and deterministic at any time in [0, duration]
```

Each pin accepts `site` (`'foot_l'`, `'foot_r'`, `'ball_l'`, `'ball_r'`, `'knee_l'`, `'knee_r'`, `'hand_l'`, `'hand_r'`, `'palm_l'`, `'palm_r'`, `'pelvis'`, `'back'`, or any bone name), an explicit `target` or `surface` plane (`{ y, normal }` or `{ point, normal }`), optional `orientation`, `start`/`end` window in `[0, 1]`, `fadeIn`/`fadeOut` smooth ramps, `weight`, and `priority`. When `target` is omitted, the site locks to its world position in `from` or `to`.

## Cyclical motion and secondary followers

`createCyclicalDriver` drives smooth rhythmic motion for everyday exercise (`squat`, `pushup`, `rowing`), walking, running, dancing, rocking, and breathing (`CYCLICAL_PRESETS`).

- Online changes to `frequency`, `amplitude`, `phaseBias`, and `exertion` pass through an exact C² triple-pole filter (`createTriplePoleFilter`, `stepTriplePole`) so speed or amplitude changes never click or spike velocity.
- Phase advances by the exact closed-form integral of the filtered frequency and evaluates a bounded minimum-jerk wave (`clampedMinJerkWave`) with smooth zero-velocity turnarounds and optional top/bottom dwells, matching across single large steps and fine substeps.
- Secondary followers use exact matrix-exponential damped springs (`stepExactSpring`, `stepExactSpringVec3`, `stepExactSpringQuat`) for scalar, vector, and quaternion channels across under-, critically-, and over-damped regimes, unconditionally stable for any `dt >= 0`.
- `coupleBreathPhase` ties exertion and stroke phase to [`breathing.mjs`](life.md#getting-the-breath-back) for locomotor-respiratory entrainment.

```js
import { createCyclicalDriver } from 'parametric-human/solvers/cyclical';

const cycle = createCyclicalDriver({
  preset: 'squat',
  followers: {
    headNod: { type: 'scalar', frequency: 3.5, dampingRatio: 0.8, gain: 0.15 },
    torsoTilt: { type: 'quat', frequency: 3, dampingRatio: 0.85, gain: 0.12, axis: [1, 0, 0] },
  },
});

cycle.setTarget({ frequency: 0.65, amplitude: 0.9 });
const cycleFrame = cycle.step(1 / 60);
```

## Site-frame docking

`solveDocking` and `createDockingSolver` align named anatomical or prop 6-DoF site frames (`DOCKING_SITES`, `readSiteFrame`, `composeSiteFrame`, `relativeSiteError`) between one or more figures and props or fixtures—such as hand-to-cup, cheek-to-violin, mouth-to-instrument, clinical stethoscope placement, forehead-to-shoulder lean, or a two-person dance hold.

```js
import { Group } from 'three';
import { createDockingSolver, readSiteFrame } from 'parametric-human/solvers/docking';

human.setPose({ surfaceY: 0 });
const chest = readSiteFrame(human, 'chest');
const cup = new Group();
cup.position.set(chest.position.x - 0.15, chest.position.y - 0.05, chest.position.z + 0.30);
cup.userData.sites = { handle: { position: [0, 0, -0.03], quaternion: [0, 0, 0, 1] } };

const docker = createDockingSolver({ iterations: 20 });
const docked = docker.solve(
  { person: { figure: human, rootMode: 'fixed' }, cup },
  [{
    source: { body: 'person', site: 'palm_r' },
    target: { body: 'cup', site: 'handle' },
    distanceOffset: 0.01,
    positionWeight: 1,
    orientationWeight: 0.4,
  }],
);
```

Constraints support `priority` tiers, `compliance`/`softness`, `distanceOffset` (scalar along target axis or local `[x, y, z]`), `relativeRotation`, `alignAxis`, and per-body `rootMode` (`'fixed'`, `'grounded'`, `'free'`) and `mobility` weights, alongside anatomical swing-twist ROM clamping and inter-body trunk capsule separation.

## Sources and limits

- **Shoulder rhythm.** Ludewig et al. 2009, J Bone Joint Surg Am 91:378 (12 adults, measured to 120°). [Shoulders](shoulder.md) lists what sets the values beyond.
- **Walking.** Default walking speed scales with the square root of leg length. See the [footstep model](../src/solvers/footstep-plan.mjs).
- **Whole-body reach** is quasi-static. It uses adult segment masses and does not model strength or fatigue.

The models have no clinical or safety validation.
