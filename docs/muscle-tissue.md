# Muscle tension, forearm twist and seated compression

Use `createMuscleTissue(human)` from `parametric-human/solvers/muscle-tissue` to add secondary anatomical surface deformations on adult figures at runtime:

- **Forearm pronation–supination twist distribution** across the elbow-to-wrist axis (`setPose`, `solveHandChain`, and seated lap hands), preventing wrist collapse and proximal elbow pinching while keeping the elbow silhouette stable.
- **Bent wrists** that curve from the forearm into the hand when the wrist flexes, extends or bends sideways, as in a grip on a sloping handrail.
- **Load- and pose-driven muscle tension** across biceps, triceps, forearm flexors, deltoid, upper trapezius, neck sternocleidomastoid, quadriceps and gastrocnemius, modulated by build and load.
- **Seated and backrest soft-tissue compression** with volume-preserving lateral spread across posterior thighs, glutes and upper back, cooperating with shorts and trousers without penetrating the seat plane.

The driver operates on owned per-figure geometry buffers (positions and shading normals) with no extra skin attributes, varyings or texture units. Adult figures only; minor bases are rejected.

Skin near the wrist turns with the hand, and skin near the elbow hardly at all. In 34 forearms of body donors, turned by 70° each way, it shifted against the ulna by 4 mm on average beside the elbow, 16 to 18 mm in the middle and 34 mm at the wrist ([Kulesh and others 2015](https://doi.org/10.1051/sicotj/2015005), means of the first table). The figure's skin takes 43 % of the turn halfway along and 86 % near the wrist. Those two shares are our own choice.

## Quick example

Pose the figure first, then call `apply()` on the current pose. Call `clear()` before setting a new pose, and `dispose()` before disposing the figure. Each `apply()` works through the skin and clothes again, which takes tens of milliseconds at the `live` level, so use it for poses that hold for a while.

```js
import { createMuscleTissue } from 'parametric-human/solvers/muscle-tissue';

const tissue = createMuscleTissue(human);

human.setPose({
  surfaceY: 0,
  joints: {
    shoulder_l: { raise: 35, abduct: 12 },
    elbow_l: { flex: 90 },
    wrist_l: { twist: 75 },
    head: { yaw: 28 },
  },
});

const state = tissue.apply({
  forearmTwist: true,
  muscleTension: { load: 0.75, grip: 0.6 },
});

tissue.clear();
tissue.dispose();
```

Without a load the pose alone decides. The calf tenses as the heel lifts, on tiptoe and at the end of each step. The front of the thigh tenses on stairs and in a squat, and rests in a leg that swings and in somebody who sits or lies. `load`, `grip`, `heelRaise`, `carry` and `push` add to that.

## Seated soft-tissue compression

Pass `seat` with the seat plane height `surfaceY` in world metres. Any posterior thigh or glute tissue below `surfaceY` compresses smoothly onto the plane with lateral spread, and skin and trousers move together so layers stay ordered.

Unless you set `depth`, the flesh gives way by 6 to 24 mm, depending on the build. In an MRI scanner it gave way by 21 mm on average under the sitting bones of six people, more in obese ones than in others ([Al-Dirini and others 2015](https://doi.org/10.1016/j.clinbiomech.2015.05.008)). How far a tense muscle bulges is our own choice.

```js
import { createMuscleTissue } from 'parametric-human/solvers/muscle-tissue';

const seatedTissue = createMuscleTissue(human);

human.setPose({
  seat: true,
  surfaceY: 0.45,
  joints: {
    hip_l: { raise: 90 }, hip_r: { raise: 90 },
    knee_l: { flex: 90 }, knee_r: { flex: 90 },
  },
});

seatedTissue.apply({
  forearmTwist: true,
  seat: { surfaceY: 0.45 },
});

seatedTissue.dispose();
```

## API reference

| Export | Purpose |
| --- | --- |
| `MUSCLE_GROUPS` | Ordered list of the eight muscle groups (`biceps`, `triceps`, `forearm`, `deltoid`, `trapezius`, `neck`, `quadriceps`, `gastrocnemius`). |
| `forearmTwistProfile(t, angle)` | Smooth monotonic twist share and angle at normalized elbow-to-wrist station `t` in `[0, 1]`. |
| `measureForearmTwist(skeleton, side)` | Measures total, elbow and wrist axial twist in radians and degrees from the posed skeleton, and how far the hand bends off the forearm (`bend`, in radians, about `bendAxis`). |
| `sampleMuscleTension(skeleton, options)` | Returns deterministic `[0, 1]` activations for each muscle group and side from pose angles, `load`, `grip`, `heelRaise`, `carry`, `push`, `athleticism` and `bodyFat`. Per-group overrides accept a number or `{ left, right }`. |
| `sampleSeatedCompression(skeleton, options)` | Computes seated compression depth, lateral spread ratio and contact band from `bodyFat`, `muscleTone`, `pressure` (kPa) and `surfaceY`. |
| `createMuscleTissue(figure, options)` | Creates `{ apply(state), clear(), dispose() }` for an adult figure. `state` accepts `forearmTwist` (default `true`, wrist bend included), `muscleTension` (number or options object) and `seat` (boolean or `{ surfaceY, depth, lateralSpread, seatFrontZ, seatBackZ, backrest }`). |
