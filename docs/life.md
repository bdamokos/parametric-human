# Idle motion and portrait attention

A standing figure can shift weight, breathe, blink and glance at a viewer with a single pose per frame. Time is in **seconds**. Yaw turns toward the figure’s left, pitch looks down, and joint and eye controls use degrees. The pose bridge takes `root.yaw` in radians.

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

Supply the original pose each time. Feeding back the previous output would add the offsets again. The sampler leaves the input unchanged. The result includes `breath`, lateral hip `shift` in metres, micro `sway` in degrees and the current `attention` sample. The seed can be a string or number.

Measure leg length at the scale used for playback. The default is 0.82 m. In an upright, straight-legged stance, the hips move sideways and lower slightly as both legs swing back to keep the ankle pivots planted. The soles can roll a little. For exact sole constraints, walking or a custom stance, pass `stance: false`. An explicit hip, knee or ankle control, a tilted root, a seat, `kneel` or `floor_sit` also disables the transfer. Upper-body motion continues.

Use `idle.noteInteraction(seconds)` to fade out the posture and glance during direct manipulation. Breathing and spontaneous blinks continue. Idle motion returns after a short pause. A new viewer event can then prompt another look.

## Follow a camera

Call `setViewer` on a camera change. Calling it every frame would keep postponing the glance. Supply the direction **relative to the body** and distance in metres. Here the figure faces local +Z and the camera and figure share a world frame.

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

After 0.8–1.25 seconds of stillness, the eyes lead a head turn, hold contact through a small nod, then glance away. Large turns bring a blink. The figure occasionally looks back. Viewers outside 0.35–3.5 m, beyond 58° either side, above 31° or below 34° receive no new glance. Motion during a look releases it smoothly. Use `idle.setViewer(seconds, null)` when the viewer leaves.

- `createPortraitAttention({ seed })` exposes the same `setViewer`, `sample(seconds)` and `reset()` for a custom rig. Each sample has `phase` (`rest`, `turn`, `hold`, `away`, `release`), `weight`, `head`, `eyes`, `blink` and `smile`. The angles already include the fade. Idle motion additionally compensates the eye direction for the posed spine, neck and head.
- `sampleEyeLife(seconds, { seed, blinkRateScale })` returns `{ eyes, blink }` with small saccades, slow drift and occasional double blinks. A rate scale of 1 is the default, 0 suppresses spontaneous blinks and 2 doubles the opportunities. Changes in rate leave fixation times alone. Idle motion also accepts `blinkRateScale` when no facial score supplies it.
- Both controllers can sample in any order after their most recent event. To seek across an event, call `reset()` and replay events up to the desired time in chronological order. Sampling never advances a random stream.

Portrait attention is directional. Use a pose’s `gaze` for exact convergence on a world point. It preserves the bridge’s own head aim. Explicit `eyes` also take priority over generated eye controls. The bridge applies its normal angular limits.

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

The [facial score](facial-expression.md) supplies morphs, blink rate, head and gaze cues. Its positive-up gaze pitch is converted to the bridge convention. The score owns the smile while active. To let the sampler handle breathing, omit `breath` and pass `exertion` and `arousal` directly to `idle.sample`. The face’s gasp, laugh, yawn and sigh envelopes are then picked up automatically.

### Timing and units

- `sampleBreathing(seconds, state)` evaluates a fixed tempo. `exertion` and `arousal` are clamped to 0–1. Optional `breathPhase` and `pulsePhase` override the clocks in turns. The result gives `phase`, `pulsePhase`, `breathsPerMinute`, `beatsPerMinute`, normalized `inflation` and `pulse`, and `abdomen`, `chest` and `lift` excursions in metres. The ribcage follows the abdomen with a small delay.
- `stepBreathing(previous, dt, state)` integrates between successive rates. Use it for changing effort so that a tempo change does not restart the cycle. Supply the current inputs at each step. For a seek, resample at a known phase or replay the rate changes.
- `solveSoftTissue(skeleton, state, dt)` reads the posed spine and its inverse bind. Optional `acceleration: [x, y, z]` is world body acceleration in m/s², excluding gravity. A Three.js `Vector3` works too. The result contains torso-relative `offset` and `velocity` vectors in metres and m/s. Pass it back as `state.previous` for damping. With no history, zero time step or a gap over two seconds it samples equilibrium. Use a separate history for each figure.
- `createTissueMotion(meshes)` fits the surface once after assembly. Include both detail levels and any closely fitted skinned clothes that should follow. The layer uses a separate position buffer on each affected mesh and leaves the original indices, morphs, normals and skin weights intact. Call `apply(breath, soft)` after posing, `apply()` to clear offsets, and `dispose()` before disposing the figure. The soft component is optional. Use one layer per mesh. This small-displacement effect assumes an upright bind pose and relative morphs. It does not recompute normals or solve collisions with clothing.

## Estimate local compression

```js
import { sampleSoftTissue, compressSoftTissue, pressureForIndentation } from 'parametric-human/solvers';

const pad = sampleSoftTissue('forearm', { t: .6, angle: Math.PI / 2, muscleTone: .65 });
const load = compressSoftTissue(pad, 8);
const clearanceMetres = load.indentation / 1000;
const pressureKPa = pressureForIndentation(pad, 2);
```

Choose a region from `SOFT_TISSUE_REGIONS`. The coordinate `t` runs from the proximal or upper end (0) to the distal or lower end (1). The angle is in radians, with 0 in front, π/2 toward the outer side and π behind. Both here and in the motion solver, `bodyFat` and `muscleTone` range from 0 to 1 and default to 0.5.

The sample gives two approximate layer depths, total `thickness`, proximity to a shallow landmark (`bony`) and maximum indentation (`limit`). Lengths are **millimetres** and pressure is **kPa**. Compression returns remaining layer depths, thickness, indentation and fractional strain. For a uniform force, use `10 * newtons / squareCentimetres` as the pressure. The inverse returns `Infinity` at or beyond the limit. These parameters are artistic estimates for animation and contact previews. They have no clinical validation.

The breathing, idle and attention modules also load directly from `parametric-human/solvers/breathing`, `parametric-human/solvers/idle-life` and `parametric-human/solvers/portrait-attention` without Three.js. The `parametric-human/solvers/soft-tissue` module uses Three.js.
