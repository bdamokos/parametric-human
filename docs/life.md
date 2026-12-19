# Idle motion and portrait attention

`createIdleLife` adds weight shifts, breathing, blinks and glances to a pose. Time is in seconds. Joint and eye angles use degrees, with positive yaw towards the figure’s left and positive pitch down. `root.yaw` uses radians.

## Start with a standing figure

```js
import { createIdleLife, measureLegLength } from 'parametric-human/solvers';

const idle = createIdleLife({ seed: 12, legLength: measureLegLength(human.skeleton) });
const pose = { joints: { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 } } };
idle.setViewer(0, { yaw: 34, pitch: -6, distance: 2 });

function draw(seconds) {
  const frame = idle.sample(seconds, { pose });
  human.setPose(frame.pose);
  return frame;
}
```

Pass the original `pose` on every frame to avoid accumulating offsets. `sample` leaves it unchanged and returns `{ pose, breath, shift, sway, attention }`. Hip `shift` is in metres and `sway` in degrees. `seed` accepts a string or number.

Measure leg length at playback scale (default 0.82 m). The weight shift assumes straight legs and keeps the ankles planted, allowing some sole roll. Use `stance: false` for walking or fixed soles. Hip, knee or ankle controls, root pitch or roll, `seat`, `kneel` and `floor_sit` disable the shift automatically.

`idle.noteInteraction(seconds)` fades out posture changes and glances during manipulation. Breathing and spontaneous blinks continue. Send a new viewer event to prompt another look.

## Follow a camera

Call `setViewer` when the camera moves. Each call restarts the delay before a glance. Supply body-relative angles and distance in metres. This example assumes local +Z forward and a shared world frame.

```js
import { Quaternion, Vector3 } from 'three';

function cameraChanged(seconds, camera) {
  const centre = human.bones.eye_l.getWorldPosition(new Vector3())
    .lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const delta = camera.getWorldPosition(new Vector3()).sub(centre);
  delta.applyQuaternion(human.root.getWorldQuaternion(new Quaternion()).invert());
  idle.setViewer(seconds, {
    yaw: Math.atan2(delta.x, delta.z) * 180 / Math.PI,
    pitch: -Math.atan2(delta.y, Math.hypot(delta.x, delta.z)) * 180 / Math.PI,
    distance: delta.length(),
  });
}
```

A glance starts after 0.8–1.25 seconds of stillness, within 0.35–3.5 m, ±58° yaw and −31° to +34° pitch. The eyes lead the turn, followed by a nod and a look away. Motion releases the glance. Call `idle.setViewer(seconds, null)` when the viewer leaves.

- `createPortraitAttention({ seed })` exposes `setViewer`, `sample(seconds)` and `reset()` for custom rigs. Samples include `phase` (`rest`, `turn`, `hold`, `away`, `release`), `weight`, `head`, `eyes`, `blink` and `smile`. Angles already include the fade. `createIdleLife` also compensates for spine, neck and head rotation.
- `sampleEyeLife(seconds, { seed, blinkRateScale })` returns `{ eyes, blink }` with saccades, drift and occasional double blinks. `blinkRateScale` controls spontaneous blink frequency independently of fixation timing (default 1, off at 0). A facial score overrides the idle sampler’s rate.
- Both controllers allow seeking after the latest event. To seek earlier, call `reset()` and replay events in order up to the desired time.

For convergence on a world point, set `pose.gaze` to preserve the bridge’s head aim. Explicit `pose.eyes` also overrides generated eye angles. [Rotation limits](../CONTRACT.md#head-aim-and-eye-gaze) still apply.

## Combine a facial score, breathing and surface motion

```js
import {
  createTissueMotion, planFacialExpression, sampleFacialExpression,
  sampleBreathing, stepBreathing, solveSoftTissue,
} from 'parametric-human/solvers';

const score = planFacialExpression('contentment', 12);
const body = human.lod.flat().filter(mesh => mesh.material.name === 'Human_skin');
const motion = createTissueMotion(body);
let breath = sampleBreathing(0), soft;

function animate(seconds, dt, exertion) {
  const face = sampleFacialExpression(score, seconds);
  breath = stepBreathing(breath, dt, { exertion, breathCue: face.breathCue });
  const frame = idle.sample(seconds, { pose, face, breath });
  human.setPose(frame.pose);
  soft = solveSoftTissue(human.skeleton, { previous: soft }, dt);
  motion.apply(breath, soft);
}

function dispose() {
  motion.dispose();
  human.dispose();
}
```

The [facial score](facial-expression.md) supplies morphs, blink rate, head motion and gaze. `idle.sample` converts the score’s positive-up gaze pitch and leaves the smile to the score. For automatic breathing, omit `breath` and pass `exertion` and `arousal` to `idle.sample`. It incorporates gasp, laugh, yawn and sigh cues.

### Timing and units

`sampleBreathing(seconds, state)` samples a fixed tempo. `exertion` and `arousal` clamp to 0–1. Optional `breathPhase` and `pulsePhase` override the clocks in turns.

| Output | Units |
| --- | --- |
| `phase`, `pulsePhase` | Turns |
| `breathsPerMinute`, `beatsPerMinute` | Cycles per minute |
| `inflation`, `pulse` | Normalized amplitudes |
| `abdomen`, `chest`, `lift` | Metres |

For changing effort, `stepBreathing(previous, dt, state)` integrates successive rates without restarting the cycle. Pass current inputs at each step. To seek, supply a known phase or replay rate changes.

`solveSoftTissue(skeleton, state, dt)` reads the posed spine and its inverse bind. `state.acceleration` accepts a world-space triple or `Vector3` in m/s² excluding gravity. The result gives torso-relative `offset` (m) and `velocity` (m/s). Keep `state.previous` per figure for damping. Missing history, zero `dt` or a gap over two seconds resets the sample to equilibrium.

`createTissueMotion(meshes)` fits one layer per mesh after assembly. Include both LODs and any close-fitting skinned garments. Call `apply(breath, soft)` after posing, `apply()` to clear offsets and `dispose()` before disposing the figure. `soft` is optional.

The layer requires an upright bind pose and relative morphs. Only the position buffer changes. The layer leaves normals unchanged and skips clothing collisions.

## Estimate local compression

```js
import { sampleSoftTissue, compressSoftTissue, pressureForIndentation } from 'parametric-human/solvers';

const pad = sampleSoftTissue('forearm', { t: .6, angle: Math.PI / 2, muscleTone: .65 });
const load = compressSoftTissue(pad, 8);
const clearanceMetres = load.indentation / 1000;
const pressureKPa = pressureForIndentation(pad, 2);
```

Select a region from `SOFT_TISSUE_REGIONS`. `t` runs from the proximal or upper end (0) to the distal or lower end (1). `angle` runs from the front (0) through the outside (π/2) to the back (π), in radians. `bodyFat` and `muscleTone` range from 0 to 1 in both solvers (default 0.5).

Lengths are **millimetres** and pressures **kPa**. For uniform pressure, use `10 * newtons / squareCentimetres`.

- `sampleSoftTissue` estimates two layer depths, total `thickness`, proximity to bone (`bony`) and maximum indentation (`limit`).
- `compressSoftTissue` returns remaining depths, thickness, indentation and fractional strain.
- `pressureForIndentation` returns `Infinity` at or beyond `limit`.

The layer depths are animation estimates without clinical validation.

The [breathing, idle and attention subpaths](../CONTRACT.md#package-exports) work without Three.js. Soft tissue requires Three.js.
