# Eye–head coordination, reading and the pupil

Use a saccade to shift attention to a new point, smooth pursuit to follow a moving object, or a reading plan to scan text. The eyes lead the head on large turns. The vestibulo-ocular reflex (VOR) stabilises gaze through head and trunk motion. The solver also drives eyelid closure and pupil size. Use metres, seconds and degrees, except for root yaw in radians.

## Look at something

```js
import { assembleHuman } from 'parametric-human';
import { gazeAnatomyOf, planGazeShifts, sampleOcularGaze } from 'parametric-human/solvers/ocular-gaze';

const human = assembleHuman(base, { level: 'preview' });
human.setPose({});
const plan = planGazeShifts({
  anatomy: gazeAnatomyOf(human),       // pivots of this figure, read in the rest pose
  luminance: 120,                  // cd/m², enables the pupil
  shifts: [{ t: 0.5, target: [1.1, 1.7, 1.3] }],
});

function draw(t) {
  human.setPose(sampleOcularGaze(plan, t).pose);
  renderer.render(scene, camera);
}
```

`sampleOcularGaze(plan, t)` is a pure function of the plan and the time, so a timeline can scrub, seek backwards or render frames in any order. Its `pose` goes straight into `setPose`:

| Field | Contents |
| --- | --- |
| `joints.head` | `{ yaw, pitch, tilt }` head controls. Setting them stops the pose bridge from aiming the head itself |
| `gaze` | World point on the current line of sight, at the distance of the fixated target. The pose bridge aims each eye at it, so near targets get the right vergence |
| `morphs.blink` | Lid closure, 0–1 |
| `pupilSize` | Only when the plan has a luminance |
| `root` | When the plan or motion supplies a root, or motion supplies a bob |
| `joints.spine` | When the plan or motion supplies spine controls |

Merge your own joints and morphs into it, for example `{ ...frame.pose, joints: { ...arms, ...frame.pose.joints } }`.

The sample also reports `eyes` (yaw and pitch of the [line of sight](optics.md#what-an-eye-looks-at) in the head), `head`, `gaze` (`yaw`, `pitch`, `distance` of the line of sight in world space), `eyePosition`, `phase` (`'saccade'`, `'pursuit'` or `'fixation'`), `fixation` (index of the current event), `kind`, `line`, `blink` and `pupilDiameter` in millimetres.

## Plans

| Function | Plan |
| --- | --- |
| `planGazeShifts(options)` | `options.shifts` is a list of `{ t, target, latency? }`. Each target appears at `t` and the saccade starts after a visual latency. An optional `pursuit` track follows the shifts |
| `planReading(surface, options)` | Reads the text on a rectangle, line by line. `options.text` holds the text metrics, `options.t` the start |
| `planInspection(regions, options)` | Hops between regions of interest. `regions` are points or `{ centre, radius, weight }`; `options.fixations` and `options.dwell` (median seconds, default 0.33) set the length |
| `appendReading(plan, surface, text, start)`, `appendInspection(plan, regions, settings)` | Continue an existing plan |

A surface is `{ origin, right, down, width, height }`: the top-left corner in world space, two directions along the text and down the page, and the size in metres. A book on a lap, a phone in the hand, a monitor and a wall sign are all surfaces.

| `text` field | Default | Meaning |
| --- | --- | --- |
| `lines` | 6 | Lines to read |
| `charsPerLine` | 40, or from `charWidth` | Characters per line |
| `charWidth` | — | Character pitch in metres |
| `lineHeight` | `height / lines` | Line spacing in metres |
| `margin` | 6% of the width | Left and right margin |
| `top` | 0 | Offset of the first line |
| `regressionRate` | 0.12 | Share of saccades that go back |
| `headFollow` | From the angular width | Share of horizontal gaze the head takes over |

### Options shared by every plan

| Option | Default | Effect |
| --- | --- | --- |
| `seed` | 0 | All random choices. The same seed gives the same plan |
| `anatomy` | Female base at the origin | `{ hip, spine, neck, head, eyes }` rest pivots. Use `gazeAnatomyOf(figure)` after `setPose({})` |
| `root` | Origin, facing +z | `{ x, y, z, yaw, pitch, roll }` as `setPose` reads it |
| `spine` | Straight | `{ lean, twist, side }` in degrees, as in `joints.spine` |
| `start` | 2 m straight ahead | First fixation point |
| `head` | Aimed at `start` | Initial head `{ yaw, pitch }` |
| `latency` | 0.2 | Saccadic latency to a new target |
| `eyeOnly` | 16 | Eye-only range in degrees |
| `headRecruitment` | 1 | Scales the head's share beyond that range, 0–1 |
| `headLag` | 0.04 | Head onset after eye onset |
| `vorGain`, `vorLatency` | 0.95, 0.01 | Reflex gain and delay |
| `blinkThreshold`, `blinkSlope` | 30, 6 | Amplitude at which half of shifts blink, and the spread |
| `microsaccades` | true | Fixational microsaccades |
| `spontaneousBlinks` | `{ seed, blinkRateScale: 1 }` | Merges `sampleEyeLife` blinks; `false` disables them |
| `luminance` | — | Ambient luminance in cd/m²; enables the pupil |
| `pupil` | See below | `{ age, fieldDegrees, eyes, irisDiameter, latency, constrict, dilate, near }` |

Inputs are checked: non-finite numbers throw `TypeError`, out-of-range values `RangeError`. A target behind the head, a target at the eyes, a repeated target and a zero-size surface all give finite poses.

## Follow a moving target

Supply time-ordered observations in world coordinates. For example, an object passes from right to left over two seconds.

```js
const pursuit = Array.from({ length: 121 }, (_, i) => ({
  t: i / 60,
  target: [-0.5 + i / 120, 1.65, 1.8],
}));
const tracking = planGazeShifts({ anatomy: gazeAnatomyOf(human), start: pursuit[0].target, pursuit });
const halfway = sampleOcularGaze(tracking, 1);
```

For live tracking, call `gaze.pursue(worldPoint)` at observation time, then advance with `gaze.step(dt, motion)`. Supply observations at 20 Hz or faster for continuous prediction. The solver stores one state per observation for replay. If observations stop, gaze settles on the last point. A duplicate timestamp replaces its observation. A new `look`, `read` or `inspect` takes over after the response delay.

The controller estimates angular and radial velocity from consecutive samples. After a 90 ms visual delay it extrapolates for up to 55 ms between observations, combining velocity matching with position feedback. Smooth motion saturates at 40°/s across both axes. If the error exceeds 2° for 55 ms and predicted slip will keep it above 1.5°, a main-sequence saccade closes the remaining gap while smooth motion continues. The head follows the acquired direction. These timing and speed settings are animation parameters. A catch-up frame has `kind: 'pursuit'` and `phase: 'saccade'`.

## Live use

```js
import { createOcularGaze, gazeAnatomyOf } from 'parametric-human/solvers/ocular-gaze';

const gaze = createOcularGaze({ anatomy: gazeAnatomyOf(human), luminance: 300 });
const letter = { origin: [.1, 1.3, .4], right: [-1, 0, 0], down: [0, -.8, -.6], width: .2, height: .28 };
gaze.look([0.4, 1.6, 1.2]);                 // a new target, now
gaze.read(letter, { lines: 8 });            // replaces anything not yet started
gaze.setLuminance(2);                       // walked indoors

function frame(dt, pose, headSway, bob) {
  const f = gaze.step(dt, { root: pose.root, spine: pose.joints?.spine, head: headSway, bob });
  human.setPose({ ...pose, ...f.pose, joints: { ...pose.joints, ...f.pose.joints }, morphs: { ...pose.morphs, ...f.pose.morphs } });
}
```

| Method | Effect |
| --- | --- |
| `look(target, { latency })` | Schedules a shift to a world point. A new point before onset re-aims the pending saccade |
| `pursue(target)` | Observe a moving point at the current time |
| `read(surface, text)`, `inspect(regions, settings)` | Start a scan once the current saccade ends |
| `setLuminance(cdm2)` | Changes the light; the pupil responds after its latency. It may be called every frame with a sensor reading |
| `step(dt, motion)` | Advances time and returns a frame. `step(0)` repeats the current frame |
| `sample(motion)` | The current frame without advancing |
| `reset()` | Back to the start state |
| `time`, `plan` | Current time and the accumulated plan, which `sampleOcularGaze` can replay. The plan keeps the last 256 luminance changes |

Stepping uses the same plan as sampling, so any frame rate follows the same trajectory. Only the VOR delay is interpolated between the motion samples you pass.

### Layer gaze on a walking skeleton

When a solver has already posed the skeleton, use `stepRig` after that solver. Calibrate once at rest. The live chest rotation and neck position then drive the head and eyes while the pelvis, stride and arm swing stay in place.

```js
import { Vector3 } from 'three';
import { createGazeDriver } from 'parametric-human';
import { planFootsteps, evaluateLocomotionPose } from 'parametric-human/solvers';

human.setPose({});
const eyes = createOcularGaze({ figure: human, eyeDriver: createGazeDriver(human), luminance: 100 });
const walk = planFootsteps({ skeleton: human.skeleton, targetPos: new Vector3(0, 0, 2.5) });

function advance(dt, movingPoint, expressions) {
  eyes.pursue(movingPoint);
  evaluateLocomotionPose(human.skeleton, walk, eyes.time + dt);
  return eyes.stepRig(dt, expressions);
}
```

`stepRig(dt, morphs)` writes neck, head, eyes, blink and pupil controls directly. Pass any other expression weights in `morphs`. Its return value includes `binocular.l` and `binocular.r`, each with the actual eye angles and a `reached` flag. The assembled figure's `updateOptics({ morphs, pupilSize }, binocular)` refreshes eyelids, waterlines and studio fibres from those angles. `stepRig` calls it automatically. Render the resulting skeleton directly. Calling `setPose` again would replace the walking pose.

## Head motion and the VOR

Pass motion as an object, or to `sampleOcularGaze` as a function of time:

| Field | Meaning |
| --- | --- |
| `root` | `{ x, y, z, yaw, pitch, roll }` replaces the plan root. Translation along the path recruits the head as the bearing changes |
| `spine` | `{ lean, twist, side }` replaces the plan spine for this frame |
| `head` | `{ yaw, pitch, tilt }` added to the head joint: walking sway, a turn of the head, vibration |
| `bob` | `[x, y, z]` translation added to the root: the vertical and lateral bob of walking |

Set the plan root and spine to the reference posture, for example `root: { pitch: -75, roll: 12 }, spine: { lean: 8, side: 5 }` for a reclined figure. The solver rotates about the hip midpoint, then shares the chest rotation across three spine pivots and the head rotation across neck and skull. Root roll follows the pose bridge's local Y rotation after pitch. Use spine side bend for a lateral lean. The default fixation uses the reference chest frame, so a page overhead works like a page in front of a standing reader. During motion, the head turns relative to the current chest. Live commands measure angular distance, saccade duration and pursuit velocity from the latest eye position. Call `step(0, motion)` or `stepRig(0)` before issuing the first command if the figure has already moved.

A live glance starts from the sightline and head pose at saccade onset. The preceding head turn continues through the visual latency. The eyes keep the arc chosen at onset, even if the viewer moves past the midpoint between two opposite targets. When a target leaves the forward field, the solver gradually releases the fixation toward centre as the target moves directly behind the trunk. Voluntary head motion in the live controller is limited to 260°/s during a shift and 160°/s during pursuit.

For a recorded walk, pass a pure time-to-motion function to `sampleOcularGaze`. The solver samples the trajectory at shift and pursuit observations to reconstruct the viewing distances even when seeking backwards. During overlapping turns it integrates neck travel on a 120 Hz grid anchored at the first shift, so seek order does not change the result. It caches the result by plan and function identity. Use a new function for a different trajectory.

Voluntary tracking uses the midpoint between the current chest pose and its pose 75 ms earlier. The eyes counter-rotate against the remaining root and spine motion, head sway and bob with gain `vorGain` and delay `vorLatency`. The compensation includes translation, so a near target (a phone at 0.4 m) needs more eye rotation per centimetre of bob than a far one. Pass pelvis bob separately only if the root does not already include it. A motion callback supplies delayed samples for the VOR. A single motion object in a pure sample gives the instantaneous response.

## The model and its sources

**Saccades.** Each shift follows a great circle between sightlines. A large glance between two low targets nearly opposite each other goes round the neck’s axis instead, so it stays level. The observer’s movement adds a parallax correction along the way. A scan that starts during another turn picks up the line of sight when the first saccade starts. Duration follows Carpenter (1988): 2.2 ms per degree plus 21 ms. The velocity profile is symmetric for saccades under 5° and skews with amplitude until the peak falls at a third of the duration at 25° and above (Van Opstal & Van Gisbergen 1987). Peak velocity rises steeply and saturates: about 230 deg/s at 5°, 350 at 10°, 515 at 20°, 650 at 40° and 700 at 60°, within the main-sequence data of Bahill, Clark & Stark (1975) and Baloh et al. (1975). Visually triggered saccades start 200 ms (±12%) after the target appears. Saccades over 5° undershoot by up to 10% of the amplitude (Becker 1989) and a corrective saccade follows 100–150 ms later.

**Eye–head coordination.** Shifts within the 16° eye-only range move the eyes alone (Stahl 1999). Beyond it the head joins: it starts 40–70 ms after the eyes (Zangemeister & Stark 1982; Guitton & Volle 1987) and moves along a minimum-jerk path lasting 0.15 s + 6 ms per degree, so its peak velocity stays between roughly 50 and 200 deg/s against the eyes' 300–700 (Freedman & Sparks 1997). Its amplitude leaves the eyes EOR²/A from centre at the end: 16° at the edge of the range, 6° after a 40° shift, 4° after 60°. While the head catches up the eyes counter-rotate at VOR gain 1, so gaze stays on the target and the eyes drift back towards centre. Eye-in-head angles never pass the contract's `eyeAim` limits (35° sideways, 25° up, 30° down); the eyes decelerate over the final two degrees of travel and the head completes the shift.

**VOR.** Gain 0.95 with a 10 ms delay (Collewijn & Smeets 2000). Under head rotation of 1–3° at step frequency with a 2 cm bob, comparable to the head motion measured during walking by Grossman et al. (1989), the residual gaze error is 0.17° RMS for a target at 3 m and 0.27° for one at 0.4 m, against 1.7° and 3.1° without the reflex. A 5–6 Hz vibration of up to half a degree leaves 0.15° RMS instead of 0.43°.

**Reading.** Fixations last a median 215 ms with a lognormal spread (mean about 230 ms, 90–600 ms); forward saccades average 7.5 characters (sd 2.5); 12% of saccades regress 2–8 characters; return sweeps aim at the third character of the next line, land 4–7 characters short and correct after 140–220 ms (Rayner 1998). The head follows horizontal gaze on surfaces wider than 25° of visual angle, taking up to 45% of it on surfaces 60° wide; on a phone it stays put. Inspection dwells for a median 330 ms with a wider spread, typical of scene viewing (Henderson 2003).

**Fixational eye movements.** Drift below 0.05° and microsaccades of 0.12–0.5° about 1.4 times a second, biased back towards the fixation point and suppressed for 150 ms after each saccade (Martinez-Conde, Macknik & Hubel 2004; Rolfs 2009). They make no difference to reading fixations, which are mostly too short; they show during long dwells.

**Blinks.** The probability that a gaze shift carries a blink is logistic in its amplitude: about 3% at 10°, 16% at 20°, 50% at 30° and 97% at 50° (Evinger et al. 1994 report blinks accompanying most large head-free gaze shifts). The blink starts with the saccade. No evoked blink falls within 0.45 s before or 0.55 s after a spontaneous blink from `sampleEyeLife`, nor within 0.8 s of another evoked blink. Forward reading saccades never blink; return sweeps can.

**Pupil.** The steady-state entrance pupil is the unified formula of Watson & Yellott (2012): the Stanley & Davies (1995) function of corneal flux density (luminance × field area × monocular factor), with their age term. With a 60° field and both eyes open it gives 7.5 mm at 0.001 cd/m², 5.2 mm at 1, 2.9 mm at 100 and 2.2 mm at 10 000. The change starts 0.25 s after the light changes (Ellis 1981 reports 0.2–0.3 s), then approaches the new size exponentially with a 0.3 s time constant when constricting and 1.5 s when dilating, so constriction completes within about a second and redilation takes several. Fixating closer than 2 m narrows the pupil by 0.4 mm per dioptre, up to 1 mm (near response; Kasthurirangan & Glasser 2006). `pupilSize` is the share of the visible iris that the pupil fills, both as seen through the cornea: the entrance pupil divided by an iris 11.5 mm across. The resting value of 0.36 is a pupil of 4.1 mm, as in a lit room. `pupilDiameter(luminance, options)` and `pupilSizeFor(diameter, options)` expose the two steps.

`saccadeMainSequence(amplitude)` returns `{ duration, peakVelocity, peakAt }` for one saccade and `saccadeDuration(amplitude)` the duration alone. `ocularLimits` holds the pose limits the solver respects.

## Limits

- The rig's eye range (35°) is narrower than the human one (about 50°), so very large fast shifts complete with the head a little later than in people.
- Torsion of the eyes (Listing's law) and of the head about the line of sight is not modelled.
- Text reading uses character metrics, not words: no skipping of short words or longer fixations on rare ones.

## Verification

[`tests/ocular-gaze.test.mjs`](../tests/ocular-gaze.test.mjs) measures sampled trajectories against the published ranges: main-sequence duration and peak velocity from 2° to 30°, undershoot and correction, eye onset before head onset with the head at under half the eye's peak velocity, gaze held on target during head catch-up, eye limits for targets in every direction, VOR residual under walking and vibration, reading statistics over 40 lines, microsaccade rate and size, blink coupling, pupil range and dynamics, targets and light readings arriving every frame, seek/step agreement at 30 and 240 frames a second, determinism and input validation. Pursuit checks cover velocity matching, stops, reversal, jumps, sustained fast targets and live replay. Rotating a reading scene through 90° tests that the scanpath survives the world pitch singularity. With `HUMAN_BASES` set it compares the predicted eye midpoint with both rigs during a walk and a reclined tracking task. The tests check live turns of 90°, 120° and 180°, continuous reclining through the zenith, vibration at the root and saccade and pursuit speeds after walks of 3 m and 5 m. At 60 and 480 Hz the tests measure single-frame head and eye speeds through overlapping glances, rear targets, pursuit and turning walks on both rigs. The suite also drives both bases through a large shift and a reading scan and checks that each eye's line of sight passes within 1° of the target on every frame after landing, and that the rendered pupil matches `pupilSize`.

`node scripts/studio/ocular-gaze-demo.mjs <out>` writes trace plots (SVG) of a 40° shift, a reading scan, pursuit, the VOR and the pupil response, and freezes face frames for `scripts/studio/style-render.py`, including `gaze-shift-*` stills, a 30 frame-per-second `clip-*` sequence of the same shift, `pursuit-*` during tracking and reacquisition, `vor-*` during trunk sway and `vor-recline` at the end of a continuous 90° recline, `walk-*` on a walking skeleton, a 20 fps `turn-*` sequence with a blink and a 90° turn, `reading-*` at the start and end of three lines of a book, and `pupil-bright`/`pupil-dim`.
