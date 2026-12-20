# Eye–head coordination, reading and the pupil

The ocular gaze solver moves the eyes, head, lids and pupils the way people do when they look around, read and walk. Saccades follow the oculomotor main sequence; large shifts bring the head along after the eyes; the vestibulo-ocular reflex (VOR) holds gaze on a target while the head moves; reading produces fixations, regressions and return sweeps; blinks accompany large shifts; and the pupil follows ambient luminance. Angles are in degrees, time in seconds and lengths in metres.

## Look at something

```js
import { assembleHuman } from 'parametric-human';
import { gazeAnatomyOf, planGazeShifts, sampleOcularGaze } from 'parametric-human/solvers/ocular-gaze';

const human = assembleHuman(base, { quality: 'studio' });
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
| `root` | Only when motion supplies a root or a bob |

Merge your own joints and morphs into it, for example `{ ...frame.pose, joints: { ...arms, ...frame.pose.joints } }`.

The sample also reports `eyes` (eye-in-head yaw and pitch), `head`, `gaze` (`yaw`, `pitch`, `distance` of the line of sight in world space), `eyePosition`, `phase` (`'saccade'` or `'fixation'`), `fixation` (index of the current event), `kind`, `line`, `blink` and `pupilDiameter` in millimetres.

## Plans

| Function | Plan |
| --- | --- |
| `planGazeShifts(options)` | `options.shifts` is a list of `{ t, target, latency? }`. Each target appears at `t`; the saccade starts after a visual latency |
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
| `anatomy` | Female base at the origin | `{ neck, head, eyes }` rest positions; use `gazeAnatomyOf(figure)` after `setPose({})` |
| `root` | Origin, facing +z | `{ x, y, z, yaw }` of the figure, as `setPose` reads it (yaw in radians) |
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

## Live use

```js
import { createOcularGaze } from 'parametric-human/solvers/ocular-gaze';

const gaze = createOcularGaze({ anatomy: gazeAnatomyOf(human), luminance: 300 });
gaze.look([0.4, 1.6, 1.2]);                 // a new target, now
gaze.read(phoneSurface, { lines: 8 });     // replaces anything not yet started
gaze.setLuminance(2);                       // walked indoors

function frame(dt, walk) {
  const f = gaze.step(dt, { root: walk.root, head: walk.headSway, bob: walk.bob });
  human.setPose({ ...walk.pose, ...f.pose, joints: { ...walk.pose.joints, ...f.pose.joints } });
}
```

| Method | Effect |
| --- | --- |
| `look(target, { latency })` | Schedules a gaze shift to a world point. It may be called every frame: a target that moves before the eyes leave re-aims the saccade in preparation, and a moving target is followed in catch-up saccades |
| `read(surface, text)`, `inspect(regions, settings)` | Start a scan once the current saccade ends |
| `setLuminance(cdm2)` | Changes the light; the pupil responds after its latency. It may be called every frame with a sensor reading |
| `step(dt, motion)` | Advances time and returns a frame. `step(0)` repeats the current frame |
| `sample(motion)` | The current frame without advancing |
| `reset()` | Back to the start state |
| `time`, `plan` | Current time and the accumulated plan, which `sampleOcularGaze` can replay. The plan keeps the last 256 luminance changes |

Stepping uses the same plan as sampling, so any frame rate follows the same trajectory. Only the VOR delay is interpolated between the motion samples you pass.

## Head motion and the VOR

Pass motion as an object, or to `sampleOcularGaze` as a function of time:

| Field | Meaning |
| --- | --- |
| `root` | `{ x, y, z, yaw }` of the figure. The path is tracked exactly, as smooth pursuit and visual feedback would |
| `head` | `{ yaw, pitch, tilt }` added to the head joint: walking sway, a turn of the head, vibration |
| `bob` | `[x, y, z]` translation added to the root: the vertical and lateral bob of walking |

The eyes counter-rotate against `head` and `bob` with gain `vorGain` and delay `vorLatency`. The compensation includes translation, so a near target (a phone at 0.4 m) needs more eye rotation per centimetre of bob than a far one. With the walking solver, pass its pelvis bob as `bob` and its head angles as `head`.

## The model and its sources

**Saccades.** Duration follows Carpenter (1988): 2.2 ms per degree plus 21 ms. The velocity profile is symmetric for saccades under 5° and skews with amplitude until the peak falls at a third of the duration at 25° and above (Van Opstal & Van Gisbergen 1987). Peak velocity rises steeply and saturates: about 230 deg/s at 5°, 350 at 10°, 515 at 20°, 650 at 40° and 700 at 60°, within the main-sequence data of Bahill, Clark & Stark (1975) and Baloh et al. (1975). Visually triggered saccades start 200 ms (±12%) after the target appears. Saccades over 5° undershoot by up to 10% of the amplitude (Becker 1989) and a corrective saccade follows 100–150 ms later.

**Eye–head coordination.** Shifts within the 16° eye-only range move the eyes alone (Stahl 1999). Beyond it the head joins: it starts 40–70 ms after the eyes (Zangemeister & Stark 1982; Guitton & Volle 1987) and moves along a minimum-jerk path lasting 0.15 s + 6 ms per degree, so its peak velocity stays between roughly 50 and 200 deg/s against the eyes' 300–700 (Freedman & Sparks 1997). Its amplitude leaves the eyes EOR²/A from centre at the end: 16° at the edge of the range, 6° after a 40° shift, 4° after 60°. While the head catches up the eyes counter-rotate at VOR gain 1, so gaze stays on the target and the eyes drift back towards centre. Eye-in-head angles never pass the contract's `eyeAim` limits (35° sideways, 25° up, 30° down); when a fast shift reaches them, gaze completes with the head.

**VOR.** Gain 0.95 with a 10 ms delay (Collewijn & Smeets 2000). Under head rotation of 1–3° at step frequency with a 2 cm bob, comparable to the head motion measured during walking by Grossman et al. (1989), the residual gaze error is 0.17° RMS for a target at 3 m and 0.27° for one at 0.4 m, against 1.7° and 3.1° without the reflex. A 5–6 Hz vibration of up to half a degree leaves 0.15° RMS instead of 0.43°.

**Reading.** Fixations last a median 215 ms with a lognormal spread (mean about 230 ms, 90–600 ms); forward saccades average 7.5 characters (sd 2.5); 12% of saccades regress 2–8 characters; return sweeps aim at the third character of the next line, land 4–7 characters short and correct after 140–220 ms (Rayner 1998). The head follows horizontal gaze on surfaces wider than 25° of visual angle, taking up to 45% of it on surfaces 60° wide; on a phone it stays put. Inspection dwells for a median 330 ms with a wider spread, typical of scene viewing (Henderson 2003).

**Fixational eye movements.** Drift below 0.05° and microsaccades of 0.12–0.5° about 1.4 times a second, biased back towards the fixation point and suppressed for 150 ms after each saccade (Martinez-Conde, Macknik & Hubel 2004; Rolfs 2009). They make no difference to reading fixations, which are mostly too short; they show during long dwells.

**Blinks.** The probability that a gaze shift carries a blink is logistic in its amplitude: about 3% at 10°, 16% at 20°, 50% at 30° and 97% at 50° (Evinger et al. 1994 report blinks accompanying most large head-free gaze shifts). The blink starts with the saccade. No evoked blink falls within 0.45 s before or 0.55 s after a spontaneous blink from `sampleEyeLife`, nor within 0.8 s of another evoked blink. Forward reading saccades never blink; return sweeps can.

**Pupil.** The steady-state entrance pupil is the unified formula of Watson & Yellott (2012): the Stanley & Davies (1995) function of corneal flux density (luminance × field area × monocular factor), with their age term. With a 60° field and both eyes open it gives 7.5 mm at 0.001 cd/m², 5.2 mm at 1, 2.9 mm at 100 and 2.2 mm at 10 000. The change starts 0.25 s after the light changes (Ellis 1981 reports 0.2–0.3 s), then approaches the new size exponentially with a 0.3 s time constant when constricting and 1.5 s when dilating, so constriction completes within about a second and redilation takes several. Fixating closer than 2 m narrows the pupil by 0.4 mm per dioptre, up to 1 mm (near response; Kasthurirangan & Glasser 2006). `pupilSize` is the actual pupil over the iris, before refraction: the entrance pupil divided by the corneal magnification of 1.13 and by an 11.8 mm iris. A 6 mm entrance pupil is therefore 0.45, the package's resting value. `pupilDiameter(luminance, options)` and `pupilSizeFor(diameter, options)` expose the two steps.

`saccadeMainSequence(amplitude)` returns `{ duration, peakVelocity, peakAt }` for one saccade and `saccadeDuration(amplitude)` the duration alone. `ocularLimits` holds the pose limits the solver respects.

## Limits

- The trunk is assumed upright: head angles are relative to a chest aligned with the root. A strong spine lean or twist shifts the line of sight by the same angle.
- The root yaw is honoured; root pitch and roll are not.
- The rig's eye range (35°) is narrower than the human one (about 50°), so very large fast shifts complete with the head a little later than in people.
- Smooth pursuit is not modelled. A moving target is followed in saccades, about five a second.
- Torsion of the eyes (Listing's law) and of the head about the line of sight is not modelled.
- Text reading uses character metrics, not words: no skipping of short words or longer fixations on rare ones.

## Verification

[`tests/ocular-gaze.test.mjs`](../tests/ocular-gaze.test.mjs) measures sampled trajectories against the published ranges: main-sequence duration and peak velocity from 2° to 30°, undershoot and correction, eye onset before head onset with the head at under half the eye's peak velocity, gaze held on target during head catch-up, eye limits for targets in every direction, VOR residual under walking and vibration, reading statistics over 40 lines, microsaccade rate and size, blink coupling, pupil range and dynamics, targets and light readings arriving every frame, seek/step agreement at 30 and 240 frames a second, determinism and input validation. With `HUMAN_BASES` set it drives both bases through a large shift and a reading scan and checks that each eye's line of sight passes within 1° of the target on every frame after landing, and that the rendered pupil matches `pupilSize`.

`node scripts/studio/ocular-gaze-demo.mjs <out>` writes trace plots (SVG) of a 40° shift, a reading scan, the VOR and the pupil response, and freezes face frames that `scripts/studio/render.py` renders: `gaze-shift-*` stills, a 30 frame-per-second `clip-*` sequence of the same shift, `reading-*` at the start and end of three lines of a book, and `pupil-bright`/`pupil-dim`.
