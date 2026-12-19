# Facial expression

[`planFacialExpression`, `sampleFacialExpression` and `createFacialExpressionEngine`](../src/solvers/facial-expression.mjs) share one score and one clock. They are exported by `parametric-human/solvers`. Import `parametric-human/solvers/facial-expression` in a worker to avoid any renderer or package dependencies.

## Apply a frame

```js
import { planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';

const plan = planFacialExpression({
  emotion: 'quiet_melancholy', masking: 1, discomfort: .79,
  politeness: .94, cause: 'worry', stiffness: .8,
}, 18);

function poseAt(human, seconds, facePixels) {
  const f = sampleFacialExpression(plan, seconds, facePixels);
  human.setPose({
    surfaceY: 0,
    morphs: f.expressions,
    joints: {
      shoulder_l: { abduct: 13 }, shoulder_r: { abduct: 13 },
      head: { pitch: f.headNodDeg, tilt: f.headTiltDeg },
    },
    eyes: { yaw: f.gazeYawDeg, pitch: -f.gazePitchDeg },
  });
  return f.phase;
}
```

Sample at 0.50 s and 1.52 s for the last two portraits in the [gallery](media/expressions.webp). You can seek backwards. The same seed preserves side, timing and left–right stagger. Supply the previous body pose with each call if the figure is already moving. `setPose` takes a complete pose.

For interactive playback, use `const actor = createFacialExpressionEngine('contentment', 18)`. Call `actor.step(dt, facePixels)` with nonnegative seconds, `actor.sample(facePixels)` to read without advancing, or `actor.setState({ blend: { curious_quirk: 2, amused_smirk: 1 } }, facePixels)` to interrupt a performance. A transition starts at the last full-detail pose. A distant camera therefore leaves no residual attenuation after a cut.

## Plan controls

| Field | Effect |
| --- | --- |
| `emotion` or a string | A named score from `FACIAL_EMOTIONS` |
| `blend` | Relative weights by score name. Weights must be finite and nonnegative with a positive sum. Takes precedence over `emotion` |
| `valence`, `dominance` | Signed appraisal from −1 to 1, used with `arousal` when no score or blend is supplied |
| `arousal`, `socialWarmth`, `novelty`, `fatigue`, `effort` | Appraisal controls from 0 to 1. Unspecified inputs rest at zero |
| `intensity` | Overall strength from 0 to 1, default 1 |
| `masking` | How far the display replaces the underlying expression, default 0 |
| `discomfort`, `politeness` | Reaction strength and social smile from 0 to 1. Defaults are 0.48 plus up to 0.32 for negative valence, and 1 respectively |
| `cause` | `mixed`, `revulsion`, `worry`, `bite_back` or `disagree` biases which action appears first |
| `familiarity`, `cognitiveLoad`, `stiffness` | Familiarity weakens the cover. Load delays it. Stiffness sharpens the pause. Defaults are social warmth, effort and 0.5 |
| `stopped` | Removes the covering smile. Very high discomfort also suppresses it |
| `pixelHeight` | Projected face height, default 480. The optional argument to a sample overrides this. Fine actions fade first, all weights reach zero by 24 px and full detail returns at 350 px |
| `seed` | Number or string, default 0. An explicit seed argument takes precedence |

The [22 named scores](../src/solvers/facial-expression.mjs) range from `neutral` to `belly_laugh` and `sleepy_yawn`. A shock peaks at 0.15 s. A yawn lasts 4.5 s. A mask runs once through a pause, a brief asymmetric reaction, an optional polite smile, gaze aversion, release and reset. The underlying score continues throughout.

`expr_lip_pout_bite` combines lip protrusion, eversion and compression. `expr_jaw_clench` combines compression, retraction, neck tension and a stronger chin contour. These are [original blends of the core targets](../blender/human/shapes.py). They approximate the visible action without solving contact forces.

## What the solver drives

- `expressions` maps the 22 keys in `FACIAL_EXPRESSION_KEYS` to weights in [0, 1]. Both body meshes accept them directly as `morphs`. The rig also provides independent `blink`, `blink_l`, `blink_r`, `smile`, `jaw_open` and `expr_lip_pucker` controls.
- `activeEmotion` names the strongest score. `blendedLabel` lists contributors. `phase` reports the display phase. `headMicroFreeze` and `gazeAversion` are normalized cues. The frame already incorporates their effect on the generated head and gaze directions.
- Angles are degrees. Positive `headNodDeg` looks down, positive `gazePitchDeg` looks up. `blinkRateScale` multiplies a blink scheduler's rate. `browBias` is a signed cue for custom brow rigs. `breathCue` contains `laughPulse`, `gasp`, `sigh` and `yawn` envelopes. The caller decides how to use these cues.
- The actions are FACS-inspired animation controls. Several combine muscle movements. The engine neither implements every FACS action unit nor infers emotions or intentions from a face.
