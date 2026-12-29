# Conversation

Plan the speaker's gestures, gaze and posture and the listeners' reactions on one timeline. Sample that timeline at any scene second. The plan contains ordinary data, so it can be saved as JSON, edited by a director, or drawn a frame at a time for a film.

`planConversation({ participants, turns, seed })` takes the floor order and speech timing. `sampleConversation(plan, id, t)` gives the hands, head, trunk, brows, blink and preparation breath of one participant. Give each participant an id and, for shared attention, a world-space eye position. Different seeds produce different performance choices without moving the accents. Simultaneous turns by different people are allowed.

## Time the speech

Each turn names a `speaker`, a scene offset `at` in seconds and one of these timing inputs. Times inside the input are relative to `at`.

| Input | Fields |
| --- | --- |
| `speech` | A `planSpeech` result. Conversation reads its `phrases` and `beats`, leaving articulation to the lip-sync layer. |
| `words` | An ordered list of `{ word, start, end, accent?, stress?, phraseEnd? }`. `accent` is the time of the accented syllable. `stress` ranges from 0 to 1. Without stress markup, the planner emphasizes a substantial word near the phrase end. Gaps of 180 ms, punctuation and `phraseEnd` divide phrases. Optional `pauses: [{ start, end }]` also marks breaks between words. |
| `prosody` | Ordered `{ t, loudness, pitch? }` frames. Use linear loudness from 0 to 1 and pitch in hertz, or `null` during unvoiced frames. Frames about 10–30 ms apart resolve brief accents. The planner finds local peaks using loudness and changes in pitch, and finds pauses from the quiet stretches. |

`addressee` selects who the speaker looks at. In a pair it defaults to the other person. At the end of a turn the hands start down with the last word, or an open palm waits for the answer, and the speaker lifts chin and brows a little and keeps the lips apart. A listener looks at the speaker and answers at the end of a clause, every few seconds at most, with one or two nods of about ten degrees or with a tilt of the head and the brows up. Trunk and shoulders are quiet while the head answers, so the nod shows from across a room. In between the listener is quiet, moves the weight and shoulders over every five seconds or so and now and then looks away. A nod, tilt or shake carries a matching facial reaction from the [expression solver](facial-expression.md). A nod that agrees at the end of a turn goes deeper and comes two or three times. Set `reactions: { sam: 'disagree' }` to direct Sam's response at the end of the turn, or use `'agree'`, `'neutral'` or `'none'`. When the turn calls for agreement or disagreement, earlier feedback uses a small, slow nod. The listener keeps their gaze on the speaker as the closing expression and weight shift settle into the pause. Timings alone do not convey the listener's beliefs.

Without cues, the planner picks the accents that get a hand stroke, the strongest first, and draws a stroke for each. Now and then a hand keeps its shape and beats once more in the same place. Such a gesture has `again: true` in the plan. The other accents get a beat of the head and brows, and a light one of any hand that is up. Some phrases are livelier than others, with more and larger strokes, in a long turn the hands rest for two or three seconds now and then, and some turns begin with the voice alone. Strokes up to two seconds apart follow each other in the air. A hand holds the end of a stroke for a moment, giving a little all the while, and goes on to the next one after half a second or so. No hand waits in the air for longer. The other hand joins in or takes over now and then, and drops to rest as soon as it has nothing to do. When the next stroke is more than three seconds away, both sink to rest, one after the other, in about a second, and stay there for a moment at least. In between, a lighter accent on the way gets a stroke as well, or the next one is left to head and brows. The first stroke after a rest is a smaller one. A palm held high stays turned inwards, and the wrist holds the hand up when the palm faces down. People with `mark` positions keep their hands on their own side of the middle, so two who stand close make smaller gestures.

`cues` gives specific gestures a time in the line. Leave .25 s between them. Two hands can point one after the other that quickly. The same hand needs about a second between targets far apart. A physical referent or the meaning of an enumeration comes from the scene.

| Cue | Fields besides `t` |
| --- | --- |
| Beat, down or slanting | `{ kind: 'beat' }` |
| Open palm towards the listener | `{ kind: 'present' }` |
| Across and out, palm down | `{ kind: 'sweep' }` |
| Two palms around something | `{ kind: 'frame' }` |
| From the side to the middle | `{ kind: 'gather' }` |
| Thumb and index finger together | `{ kind: 'pinch' }` |
| The forearm rolls outwards | `{ kind: 'turn' }` |
| Round and forward | `{ kind: 'circle' }` |
| Point | `{ kind: 'point', target: [x, y, z], style: 'index' }`. Use `style: 'open'` to indicate the target with the whole hand. Unless the cue names a `hand`, the one on the side of the target points. |
| Count | `{ kind: 'count', count: 1 }`. Give each number from 1 through 5 its own time. Counts close together share one hand lift. |
| Shrug | `{ kind: 'shrug' }` |

Each of these is a range of places, directions and turns of the palm, and of finger shapes that go with it: a loose open hand, a flat one on its edge, spread fingers, a hand round something, a fist, the index finger alone, and thumb and index finger together. The shapes of the last strokes seldom come again at once. For every new stroke the planner draws several and keeps the one least like the strokes of the last minute.

Pointing form varies with context and local convention. Index-finger and whole-hand pointing are both documented in Naples and among Arrernte speakers. Select the form for the scene. [Kita, §2.3](https://pure-oai.bham.ac.uk/ws/portalfiles/portal/12607038/2009_Kita_Culture_and_gestuture_1_.pdf#page=7).

Choose `hand: 'l'` or `'r'` on a cue or as the participant's preference. `occupied: ['r']` sends gestures to the left hand. If both are occupied, head and brow emphasis continue, and the eyes and the chest still turn to a target. `rate` sets the approximate number of spontaneous strokes per minute of speech, from 0 to 60. Without it a person makes 28 to 42. The other hand joins some strokes, a little later, lower and smaller, and is otherwise at rest. `size` scales the amplitude from 0 to 1.5 and `responsive` controls how often a listener reacts, from 0 to 1. `countFrom` selects `'thumb'`, `'index'` or `'pinky'`. The thumb-first default follows a pattern recorded across much of Europe. [Bender and Beller, Fig. 1](https://doi.org/10.1016/j.cognition.2012.05.005).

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

const mixer = createChannelMixer({ layers: { speech: { priority: 2, undertone: .2 } } });
const idle = createIdleLife({
  seed: 14, seekable: true, legs: measureLegs(human.skeleton),
  lean: t => sampleConversation(plan, 'mira', t).balance,
});
const layers = claimConversation(mixer, plan, 'mira', { rig });
const frame = t => idle.sample(t, { pose: rest, mixer, layers }).pose;
```

[Plan arm motion](solvers.md#arms-in-motion) once from `t => frame(t).hands`, using `pose: t => human.setPose(frame(t))` and the plan's `from` and `to`. Each frame, set the pose, solve the two arms from that arm plan, then drive the joint helpers. Use one arm plan per figure. Both wrists and their clothing then go through the same clearance solve. Give the arm solver `spine: false` when you want the torso timing to come entirely from the conversation and idle layers.

Build two layers of hand targets by giving a held object its own higher-priority claim and including that layer's frame in the same `layers` object. Reserve the corresponding hand in `occupied` so gestures are planned for the other side. Give the target of a cup or anything else that must stay still `contact: 1`, and the arm solver moves the free arm around it. For seated conversation, set `seated: true` on the participant, put the seat and leg pose in `rest` without any arm joints, and measure the rig there. The hands lift before the palms turn up, and stay clear of the lap. If a figure changes its mark or posture during a conversation, remeasure the stage and plan its arm motion for that section.

For a pair, measure both figures, pass their `eye` points into `participants`, and call `claimConversation` separately for each figure's mixer. Gaze is stage-directed, with the eyes leading the head. While it rests on somebody's face, it moves between the eyes and the mouth. You can omit `rig` when only the face and upper body need animation. Without an addressee, the speaker talks to someone straight ahead and looks away from there now and then. Hand targets sit in the frame of the chest, so they move with every lean and breath. A pointing hand keeps to its target in the scene. It bends the arm for something close, such as a cup on the table, and stops a few centimetres short of it. The blink track takes the place of the blinks from idle life while the conversation lasts.

`claimConversation(mixer, plan, id, { rig, quiet: [{ from: 12, to: 15, hands: ['r'] }] })` keeps gestures out of a stretch in which the hand does something else. The hand is down before it and rises again after it. `handSpans(plan, id)` lists the stretches in which each hand is away from rest, as `{ hand, from, to }`.

The solver leaves the mouth available for [lip-sync](speech.md#mood-head-and-hands) and the legs available for support, locomotion or seating. Claim the speech on the same mixer and pass its `frame` as `layers.speech` in the object from `claimConversation`. Pass `face: false` to `claimSpeech` beside it, since the conversation already moves the brows and blinks.

Give the pair `mark: { x, z }` values to plan their orientation before measuring the rigs. Apply each planned participant's `root` to their base pose, then measure the eyes and pass the measured positions to `claimConversation` as `eyes: { mira: [x, y, z], sam: [x, y, z] }`. The default `opening: 110` degrees keeps each body angled toward the other while leaving a shared space between them. `front` is the direction that space opens toward, in radians. An explicit `mark.yaw` sets the person's facing. Without marks the planner takes people to face whoever they talk with, or `front`, and times the way to a target by that. The `balance` sample describes their proposed weight shift in metres in the body's frame, with +X left and +Z forward. Feed it to a planted-foot solver to move the hips over their support. [Cristani and colleagues](https://doi.org/10.1371/journal.pone.0123783).

Use the same score and arm plan at each figure level. For distant doubles, pass the completed draw function to the [crowd clip baker](crowd.md#bake-people). The bake samples the fitted body motion before mesh simplification, so the torso and larger beats stay timed to the same accents.

## Hands at rest

Between gestures standing people let their arms hang or lay one hand in the other below the belt. Seated people lay a hand on each thigh, or one hand on a thigh and the other on its back. `measureConversationRig` lays the hands of the figure in each of these places once, over its clothes, and `claimConversation` keeps them there, so they lie still while the figure breathes. With `handRest` or arm joints in its pose, a seated figure keeps those instead.

Nobody returns to the same rest twice in a row: the hands lie together after they were apart, the other one is on top, or each comes down in another place. While there is nothing to say, the rest changes every ten seconds or so together with a shift of the body, at least two seconds away from a change by anybody else. The hands always come up for it, and the lower one is down before the upper one. People seldom lay their hands together while somebody else in the conversation does, least of all when they stand.

Set `rest: 'hanging'` for hands that start apart, or `'clasped'` for hands that start together. Hands that lie together rise together for a gesture, the upper one first, and the one that is not needed goes back to a place of its own. With an occupied hand the other one always rests by itself. The `rest` sample tells how far the hands lie together, from 0 to 1.

## Timing and sources

- Stroke apices fall 8–41 ms before the supplied accent, with different preparations and holds. Studies found manual and head prominence near prosodic prominence. The small lead used here is an animation choice based on the greater perceptual sensitivity to late beats measured by Leonard and Cummins. [Leonard and Cummins](https://doi.org/10.1080/01690965.2010.500218), [Esteve-Gibert and Prieto](https://doi.org/10.1044/1092-4388(2012/12-0049)), [Loehr](https://doi.org/10.1515/lp-2012-0006).
- Quiet gaps leave room for feedback. Late-utterance low pitch is one of several documented listener cues. Pause-based animation is a timing heuristic. The look back at the addressee and preparation breath use patterns reported in dyadic conversation. [Ward and Tsukahara](https://doi.org/10.1016/S0378-2166(99)00109-5), [Ho, Foulsham and Kingstone](https://doi.org/10.1371/journal.pone.0136905), [Torreira and colleagues](https://doi.org/10.3389/fpsyg.2015.00284).
- A nod can signal that a listener is following along or that they agree. Context, gaze and the form of the movement distinguish the two. The small early nod and larger closing cue are animation choices based on those distinctions. [Poggi and colleagues](https://aclanthology.org/L10-1407/).
- Strokes follow each other without a return to rest. In 226 minutes of one speaker, 38 strokes a minute took 40% of the time, holds 25% and preparations 19%. There were 8,655 strokes and 409 full retractions. Preparations averaged 0.45 seconds, strokes 0.62 and holds 0.66. Viewers find connected gestures more natural than single ones. [Ferstl, Neff and McDonnell, Table 1](https://par.nsf.gov/servlets/purl/10205508), [Kipp and colleagues](https://doi.org/10.1007/978-3-540-74997-4_2).
- The time of each movement follows from its length. Speakers in one motion capture study reached a mean top speed of 0.6–0.7 m/s in strokes 0.15–0.19 m long. The planner's strokes have about the same length and a median top speed of 0.85 m/s, and no wrist goes faster than about 1.7 m/s on its way, unless two targets far apart follow within a second. [Ferstl, Neff and McDonnell, 2020](https://arxiv.org/abs/2010.00995).
- Speakers look away for about two seconds with five seconds in between, more often at the start of a turn, and look back well before the end. Listeners look away for about one second in every eight. The shares of up, down and sideways follow the same recordings. [Andrist, Mutlu and Gleicher, Tables 1 and 2](https://doi.org/10.1007/978-3-642-40415-3_22).
- Blinks come 23 to 26 times a minute in conversation, less often in listeners, at intervals with a long tail. They gather at the ends of phrases and in pauses. [Bentivoglio and colleagues](https://pubmed.ncbi.nlm.nih.gov/9399231/), [Nakano and Kitazawa](https://doi.org/10.1007/s00221-010-2387-z).

Plan whole lines when available. `conversationLookahead` is 1.9 seconds. It covers the longest preparation and stroke from rest. Whether the hands stay up depends on the next stroke, which can lie several seconds ahead. With words or prosody alone, finish observing a phrase or pause before relying on its fallback stress and closing cues. Arm clearance is planned separately on the fitted figure. The pose sampler does not depend on frame order or playback rate.
