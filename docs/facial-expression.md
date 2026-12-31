# Facial expression

`planFacialExpression` creates a timed sequence of facial movements. Sample it at any time with `sampleFacialExpression`, or use `createFacialExpressionEngine` for interactive playback. All three are available from `parametric-human/solvers` and the dependency-free `parametric-human/solvers/facial-expression` subpath.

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
      head: { pitch: f.headNodDeg, tilt: f.headTiltDeg },
    },
    eyes: { yaw: f.gazeYawDeg, pitch: -f.gazePitchDeg },
  });
  return f.phase;
}
```

Sample at 0.50 s and 1.52 s to reproduce the last two [gallery portraits](media/expressions.webp). A fixed seed preserves timing, side and left–right stagger. Include any body animation in each call to `setPose`, which replaces the full pose.

For interactive playback, create `const actor = createFacialExpressionEngine('contentment', 18)`.

| Method | Effect |
| --- | --- |
| `actor.step(dt, facePixels)` | Advances by `dt` seconds (≥ 0) |
| `actor.sample(facePixels)` | Samples without advancing |
| `actor.setState({ blend: { curious_quirk: 2, amused_smirk: 1 } }, facePixels)` | Starts a transition from the last full-detail pose, before distance attenuation |

## Plan controls

| Field | Effect |
| --- | --- |
| `emotion` or a string | A named score from `FACIAL_EMOTIONS` |
| `blend` | Relative weights by score name, finite and nonnegative with a positive sum. Overrides `emotion` |
| `valence`, `dominance` | Signed appraisal from −1 to 1, used with `arousal` when no score or blend is supplied |
| `arousal`, `socialWarmth`, `novelty`, `fatigue`, `effort` | Appraisal controls from 0 to 1. Unspecified inputs rest at zero |
| `intensity` | Overall strength from 0 to 1, default 1 |
| `masking` | Strength of the expression covering the underlying score, default 0 |
| `discomfort`, `politeness` | Reaction strength and social smile from 0 to 1. Defaults are 0.48 plus up to 0.32 for negative valence, and 1 respectively |
| `cause` | `mixed`, `revulsion`, `worry`, `bite_back` or `disagree` biases which action appears first |
| `familiarity`, `cognitiveLoad`, `stiffness` | Weaken the mask, delay it or sharpen the pause, respectively. Defaults are `socialWarmth`, `effort` and 0.5 |
| `stopped` | Removes the covering smile. Very high discomfort also suppresses it |
| `pixelHeight` | Projected face height in pixels (default 480). The sample argument overrides it. Fine actions fade first, with zero weights at 24 px and full detail at 350 px |
| `seed` | Number or string, default 0. An explicit seed argument takes precedence |

The [22 named scores](../src/solvers/facial-expression.mjs) have distinct timing. Smiles arrive as slowly as [Guo and others (2018)](https://doi.org/10.3389/fpsyg.2018.00202) measured, about 1 s when felt and 0.6 s when posed, with wide differences between people: contentment takes 1.5 s and warm affection 1.35 s. Shock peaks at 0.15 s and a yawn lasts 4.5 s. A mask runs once through a pause, an asymmetric reaction, an optional polite smile, gaze aversion, release and reset. The underlying score continues.

Exasperation fills the cheeks with air and lets it go with a sigh. Holding back tears rolls the lips inwards.

Two [morph blends](../blender/human/shapes.py) combine several actions. `expr_lip_pout_bite` adds protrusion, eversion and compression. `expr_jaw_clench` adds compression, retraction, neck tension and chin definition.

## Smiles and laughs

| Target | Smile |
| --- | --- |
| `expr_smile_duchenne` | Felt, with the eyes: the cheeks push the lower lids up, and from about .4 the lips part over the upper teeth |
| `smile` | Posed, with the mouth only: the lips stay closed and the eyes calm |
| `expr_smile_social_l`, `_r` | One side of a small polite smile |
| `expr_laugh` | What a laugh adds to a felt smile on an open jaw: the cheeks rise further, the eyes close to slits and the nose widens |

To keep the lips of a felt smile together, add `expr_lip_seal: 1`. In a recipe, [`asymmetry.smile`](anthropometry.md) pulls every smile a little to one side, felt or polite.

While somebody smiles, an open jaw leaves the corners of the mouth up in the cheeks. A still laugh is a felt smile, `expr_laugh` and a jaw that has dropped halfway. For a quieter one, lower the last two together:

```js
human.setPose({ morphs: { expr_smile_duchenne: 1, expr_laugh: 1, expr_jaw_drop: .5 } });
```

The scores `belly_laugh` and `nervous_laughter` laugh over time. After 0.6 s of smile and breath come groups of two to seven bursts, each group on one breath. The bursts come about five times a second, never quite evenly, and fade as the air runs out. The first group is the loudest. Every burst opens the jaw, lifts the cheeks, narrows the eyes and nods the head, and `breathCue.laughPulse` peaks with it, so a sound can follow. In the loudest groups the eyes stay shut for the first bursts. [Idle life](life.md) also shakes the shoulders and the trunk. `seed` chooses the groups.

When the mood changes, a smile takes two seconds to leave the face. A startle, fear or anger wipes it off at once.

## Sources

- [Du and others (2014)](https://doi.org/10.1073/pnas.1322355111) coded the faces of 230 people and found a mixture of muscle movements of its own for each of 21 emotions. Which targets stand for them here, and how strongly, is our own choice.
- [Guo and others (2018)](https://doi.org/10.3389/fpsyg.2018.00202) timed the smiles of 400 people. The mouth took 0.9 to 1.2 s to arrive at a genuine smile and 0.6 s at a posed one, by two ways of measuring, with wide differences between people. `warm_affection` takes 1.35 s here, `contentment` 2.1 s. The timing of the other scores is our own choice.

## What the solver drives

- `expressions` maps 27 FACS-inspired `FACIAL_EXPRESSION_KEYS` to weights from 0 to 1. Pass it as `morphs` at either LOD. The rig also accepts `blink`, `blink_l`, `blink_r`, `smile`, `jaw_open` and the [speech shapes of the mouth](mouth.md) independently. To speak with an expression, pass the weights through `articulate`.
- `activeEmotion` names the strongest score and `blendedLabel` lists contributors. `phase` tracks the display. The head and gaze angles already include the normalized `headMicroFreeze` and `gazeAversion` cues.
- Angles use degrees. Positive `headNodDeg` looks down and positive `gazePitchDeg` looks up. Negate `gazePitchDeg` for the pose bridge.
- `blinkRateScale` multiplies the blink rate. `browBias` is a signed cue for custom brow rigs. `breathCue` contains `laughPulse`, `gasp`, `sigh` and `yawn` envelopes, `laugh`, the share of the breath a laugh has taken over, and `laughAir`, the air it has left.
