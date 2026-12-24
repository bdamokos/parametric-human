# Conversation

Plan the speaker's gestures and the listeners' reactions on one timeline. Sample that timeline at any scene second. The plan contains ordinary data, so it can be saved as JSON, edited by a director, or drawn a frame at a time for a film.

`planConversation({ participants, turns, seed })` takes the floor order and speech timing. `sampleConversation(plan, id, t)` gives the active gesture, head angles, brow weights and preparation breath for one participant. Give each participant an id and, for shared attention, a world-space eye position. Different seeds produce different performance choices without moving the accents. Simultaneous turns by different people are allowed.

## Time the speech

Each turn names a `speaker`, a scene offset `at` in seconds and one of these timing inputs. Times inside the input are relative to `at`.

| Input | Fields |
| --- | --- |
| `speech` | A `planSpeech` result. Conversation reads its `phrases` and `beats`, leaving articulation to the lip-sync layer. |
| `words` | An ordered list of `{ word, start, end, accent?, stress?, phraseEnd? }`. `accent` is the time of the accented syllable. `stress` ranges from 0 to 1. Without stress markup, the planner emphasizes a substantial word near the phrase end. Gaps of 180 ms, punctuation and `phraseEnd` divide phrases. Optional `pauses: [{ start, end }]` also marks breaks between words. |
| `prosody` | Ordered `{ t, loudness, pitch? }` frames. Use linear loudness from 0 to 1 and pitch in hertz, or `null` during unvoiced frames. Frames about 10–30 ms apart resolve brief accents. The planner finds local peaks using loudness and changes in pitch, and finds pauses from the quiet stretches. |

`addressee` selects who the speaker looks at. In a pair it defaults to the other person. A listener looks at the speaker, gives brief feedback in the gaps and occasionally glances aside. Set `reactions: { sam: 'disagree' }` to direct Sam's response at the end of the turn, or use `'agree'`, `'neutral'` or `'none'`. When the turn calls for agreement or disagreement, earlier feedback uses a small, slow nod. The listener keeps their gaze on the speaker as the closing expression and weight shift settle into the pause. Timings alone do not convey the listener's beliefs.

`cues` gives specific gestures a time in the line. Without cues the score selects beats and occasional open-palm presentations. When nearby accents compete for one arm movement, the stronger one can take the hand stroke while the weaker one keeps its head and brow beat. A physical referent or the meaning of an enumeration comes from the scene.

| Cue | Fields besides `t` |
| --- | --- |
| Beat | `{ kind: 'beat' }` |
| Open palm | `{ kind: 'present' }` |
| Point | `{ kind: 'point', target: [x, y, z], style: 'index' }`. Use `style: 'open'` to indicate the target with the whole hand. |
| Count | `{ kind: 'count', count: 1 }`. Give each number from 1 through 5 its own time. Counts close together share one hand lift. |
| Shrug | `{ kind: 'shrug' }` |

Pointing form varies with context and local convention. Index-finger and whole-hand pointing are both documented in Naples and among Arrernte speakers. Select the form for the scene. [Kita, §2.3](https://pure-oai.bham.ac.uk/ws/portalfiles/portal/12607038/2009_Kita_Culture_and_gestuture_1_.pdf#page=7).

Choose `hand: 'l'` or `'r'` on a cue or as the participant's preference. `occupied: ['r']` sends gestures to the left hand. If both are occupied, head and brow emphasis continue. `rate` sets the approximate number of spontaneous gesture phrases per minute. A lift can carry a second stroke, and stronger presentations sometimes recruit the other hand. `size` scales the amplitude from 0 to 1.5 and `responsive` controls how often a listener reacts, from 0 to 1. `countFrom` selects `'thumb'`, `'index'` or `'pinky'`. The thumb-first default follows a pattern recorded across much of Europe. [Bender and Beller, Fig. 1](https://doi.org/10.1016/j.cognition.2012.05.005).

## Move the figure

```js
import {
  claimConversation, createChannelMixer, createIdleLife,
  measureConversationRig, measureLegs, planConversation, sampleConversation,
} from 'parametric-human/solvers';

const rest = { surfaceY: 0 };
human.setPose(rest);
const rig = measureConversationRig(human);
const plan = planConversation({
  seed: 8,
  participants: [{ id: 'mira', eye: rig.eye, hand: 'r' }],
  turns: [{
    speaker: 'mira', at: 1,
    words: [
      { word: 'Right', start: 0, end: .33 },
      { word: 'there.', start: .35, end: .67, accent: .43, stress: 1 },
    ],
    cues: [{ kind: 'point', t: .43, target: [-.8, 1.3, 1.9] }],
  }],
});

const mixer = createChannelMixer();
const idle = createIdleLife({
  seed: 14, seekable: true, legs: measureLegs(human.skeleton),
  lean: t => sampleConversation(plan, 'mira', t).balance,
});
const layers = claimConversation(mixer, plan, 'mira', { rig });
const frame = t => idle.sample(t, { pose: rest, mixer, layers }).pose;
```

[Plan arm motion](solvers.md#arms-in-motion) once from `t => frame(t).hands`, using `pose: t => human.setPose(frame(t))` and the plan's `from` and `to`. Each frame, set the pose, solve the two arms from that arm plan, then drive the joint helpers. Use one arm plan per figure. Both wrists and their clothing then go through the same clearance solve. Give the arm solver `spine: false` when you want the torso timing to come entirely from the conversation and idle layers.

Build two layers of hand targets by giving a held object its own higher-priority claim and including that layer's frame in the same `layers` object. Reserve the corresponding hand in `occupied` so gestures are planned for the other side. For seated conversation, put the seat and leg pose in `rest` and measure the rig there. Preparations for beats, presentations, and counts lift the wrists before turning the palms. If a figure changes its mark or posture during a conversation, remeasure the stage and plan its arm motion for that section.

For a pair, measure both figures, pass their `eye` points into `participants`, and call `claimConversation` separately for each figure's mixer. Gaze is stage-directed, with the eyes leading the head. You can omit `rig` when only the face and upper body need animation. The solver leaves the mouth available for lip-sync and the legs available for support, locomotion or seating.

Give the pair `mark: { x, z }` values to plan their orientation before measuring the rigs. Apply each planned participant's `root` to their base pose, then measure the eyes and pass the measured positions to `claimConversation` as `eyes: { mira: [x, y, z], sam: [x, y, z] }`. The default `opening: 110` degrees keeps each body angled toward the other while leaving a shared space between them. `front` is the direction that space opens toward, in radians. An explicit `mark.yaw` sets the person's facing. The `balance` sample describes their proposed weight shift in metres in the body's frame, with +X left and +Z forward. Feed it to a planted-foot solver to move the hips over their support. [Cristani and colleagues](https://doi.org/10.1371/journal.pone.0123783).

Set `rest: 'hanging'` or `'clasped'` to choose a participant's initial rest. The score changes it at selected turn ends, with seeded delays that give the outgoing speaker and listeners time to settle their hands separately. The `rest` sample gives the share of the clasp from 0 to 1. Use it as the weight of a low clasp on a lower-priority mixer layer. It lets the hands separate before a reach and settle after it. An occupied hand keeps the two-hand clasp unavailable. The planned arm solver can blend a world-space reach into a rest target attached to the thigh. The idle posture follows the world-space share of the reach as the wrist settles. A nod, tilt or shake carries a matching facial reaction from the [expression solver](facial-expression.md).

Use the same score and arm plan at each figure level. For distant doubles, pass the completed draw function to the [crowd clip baker](crowd.md#bake-people). The bake samples the fitted body motion before mesh simplification, so the torso and larger beats stay timed to the same accents.

## Timing and sources

- Stroke apices fall 8–41 ms before the supplied accent, with different preparations, holds and releases. Studies found manual and head prominence near prosodic prominence. The small lead used here is an animation choice based on the greater perceptual sensitivity to late beats measured by Leonard and Cummins. [Leonard and Cummins](https://doi.org/10.1080/01690965.2010.500218), [Esteve-Gibert and Prieto](https://doi.org/10.1044/1092-4388(2012/12-0049)), [Loehr](https://doi.org/10.1515/jlp-2012-0006).
- Quiet gaps leave room for feedback. Late-utterance low pitch is one of several documented listener cues. Pause-based animation is a timing heuristic. The look back at the addressee and preparation breath use patterns reported in dyadic conversation. [Ward and Tsukahara](https://doi.org/10.1016/S0378-2166(99)00109-5), [Ho, Foulsham and Kingstone](https://doi.org/10.1371/journal.pone.0136905), [Torreira and colleagues](https://doi.org/10.3389/fpsyg.2015.00284).
- A nod can signal that a listener is following along or that they agree. Context, gaze and the form of the movement distinguish the two. The small early nod and larger closing cue are animation choices based on those distinctions. [Poggi and colleagues](https://aclanthology.org/L10-1407/).
- The default gesture rate varies around the mean of 15.8 strokes per speaking minute in SaGA direction-giving conversations. A word-explanation study counted gestural units, including holds, over about 55–57% of task time. These tasks give reference points for the pacing. Short beats leave more time at rest than long demonstrations or holds. [Bergmann, §4.2.1](https://files01.core.ac.uk/download/15971673.pdf#page=86), [kinematic study presentation, slide 6](https://www.researchgate.net/publication/344725708_Measuring_nonverbal_strategies_of_Foreigner_Talk_a_kinematic_analysis_of_gestures_in_native-non-native_interactions/download).

Plan whole lines when available. `conversationLookahead` is 1.42 seconds, covering the longest preparation when a point starts from a clasp and the upcoming turn and its accents are known. With words or prosody alone, finish observing a phrase or pause before relying on its fallback stress and closing cues. Arm clearance is planned separately on the fitted figure. The pose sampler does not depend on frame order or playback rate.
