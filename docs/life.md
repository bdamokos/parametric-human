# Idle motion and portrait attention

`createIdleLife` adds weight shifts, breathing, blinks and glances to a pose. Time is in seconds. Joint and eye angles use degrees, with positive yaw towards the figure’s left and positive pitch down. `root.yaw` uses radians.

## Start with a standing figure

```js
import { createIdleLife, measureLegs } from 'parametric-human/solvers';

const idle = createIdleLife({ seed: 12, legs: measureLegs(human.skeleton) });
const pose = { root: { yaw: .3 } };
idle.setViewer(0, { yaw: 34, pitch: -6, distance: 2 });

function draw(seconds) {
  const frame = idle.sample(seconds, { pose });
  human.setPose(frame.pose);
  return frame;
}
```

Pass the original `pose` on every frame to avoid accumulating offsets. `sample` leaves it unchanged and returns `{ pose, breath, shift, sway, attention }`. Hip `shift` is in metres and `sway` in degrees. `seed` accepts a string or number.

Measure the legs at playback scale, once. The weight then moves from leg to leg at irregular moments: the hips lead out over one leg, the hip over the other one drops and its knee gives. The ribcage follows a sixth of a second later and the head after that, and both go less than half as far, so the shoulders slope against the hips. Both soles stay flat on the spot. At rest the hips are 4 cm ahead of the ankles, with the trunk upright above them, because people hang a little forward on their calves. In between, the body sways as people do on a force plate, each breath lifts the shoulders, and arms that hang freely wander and swing a little. With `legLength` alone the shift is smaller and the knees stay straight. Every `seed` stands in its own way, so give each figure its own.

- `restlessness` sets how often the weight moves. 1 is once every 20 s, the default 1.8 once every 11 s, 8 the most, and 0 keeps one stance. With `standing` the default is 1.2, and the hip over the free leg drops further: by 4 to 6° in ordinary standing and by 8° at most. Four times out of five that is a fidget: the weight goes off and comes back within a few seconds. The fifth is a shift, and the weight stays on the other leg. Over half an hour of standing, people fidgeted about every 50 seconds and shifted sideways about every 200 ([Duarte and Zatsiorsky 1999](https://doi.org/10.1123/mcj.3.1.12)), which is a restlessness of 0.5. Use that for long waits. The higher defaults are an animation choice for short shots.
- `habit` gives the figure a favourite leg, from −1 (right) to 1 (left). It puts less weight on the other one, or none at the ends of the range. Pass `recipe.asymmetry.stance`; the default 0 favours neither.
- `lean: seconds => ({ x, z, load })` moves the weight when you want it, such as towards a partner on taking the floor. It is in metres in the figure’s own directions (x to its left, z forward) and adds to the shifts. The soles stay planted, and chest and head follow the hips. Ease it over about a second. 1 to 2.5 cm forward or 2 to 4 cm sideways reads as a shift; more than about 5 cm is held back. `load` is the same as a share of the weight, from 1 all to the left to -1.
- `fastest: 0.4` leaves out sway and noise above that many hertz for figures in a crowd.
- Raising an arm moves the hips the other way, turns and tips the chest and lifts that shoulder, starting just before the arm, as real bodies do. With a [mixer](#share-the-figure-between-layers), idle motion reads its layers up to 0.14 s ahead for this. For a wrist target on a joint, such as a touch, it needs `legs` from `measureLegs` or a `standing` plan.
- An arm with shoulder, elbow or wrist controls holds its pose. When it is raised, the hand wanders by just under a centimetre, as nobody holds an arm quite still. `unsteadiness` scales this (default 1). Set it to 0 for a hand posed on a table or a rail. Seated and kneeling arms stay where they rest.
- Use `stance: false` when something else places the feet, or let the figure [arrive from a walk](#arrive-and-stand). Hip, knee, ankle or pelvis controls, root pitch or roll, `seat`, `kneel` and `floor_sit` disable the shift automatically.

`idle.noteInteraction(seconds)` fades out glances within half a second and posture changes within two during manipulation. Breathing and spontaneous blinks continue. Send a new viewer event to prompt another look.

## Ordinary ways to stand

Nobody waits with both feet parallel and both arms held out. `planStanding` gives each figure a stance of its own and something for its hands to do.

```js
import { createIdleLife, planStanding } from 'parametric-human/solvers';

const standing = planStanding(human, { seed: 12 });
const idle = createIdleLife({ seed: 12, standing });
```

The seed chooses how far apart the feet are, how much they turn out, which one is ahead, the leg that likes to carry, how each arm hangs and where the head goes. `standing.feet` gives the starting place and turn of each foot relative to rest.

On level ground a long wait brings a small step every minute or two. The weight goes over the supporting leg first. The other foot lifts a few centimetres and settles a little farther forward or back. It stays there until the next step. `standing.change` gives the foot (`side`), first lift time (`at`), `duration` and `period` in seconds, and the offsets `x`, `z` and `lift` in metres. Give the plan a ground surface or place either foot explicitly to keep the feet planted. Setting `restlessness: 0` on the idle life also stops the step.

`uses` says how many things the hands do now and then, 2 by default, or names them. `planStanding` picks what suits the clothes and the bag:

| Use | Hands | Picked |
| --- | --- | --- |
| `crossed` | The forearms fold over the lower ribs. One hand holds the other upper arm and the other goes under the arm, or both go under | Often, but only by name under a wheelchair cape |
| `clasp` | One hand on the back of the other, in front of the lap | Without a crossbody bag |
| `wrist` | One hand round the other wrist, in front of the lap | As `clasp` |
| `behind` | The same behind the back | Only by name. The wide sleeves of a kimono or an abaya crumple at the upper arm |
| `pocket` | One hand in the outermost [pocket](solvers.md#hands-in-pockets) on its side | With a pocket in reach, most often in trousers |
| `hooked` | The thumbs hook in the waistband, or in the front pockets where a shirt hangs over it, with the fingers on the hips. One hand in some | Only by name, with trousers or a skirt |
| `strap` | One hand on the strap of a bag | Often, with a bag |
| `hip` | One hand on the hip | Seldom, and only by name in an abaya, a man’s kimono or a wheelchair cape |

The seed also picks which arm is on top and how long it takes. The trunk gives first, then one arm goes and the other starts before it has arrived. The upper back rounds, the shoulders close round what the hands have found, and a breath out lets them sink. Just before the arms set out, some of the weight goes over towards the other leg, and it stays there for the next few seconds. To unfold, both forearms drop at once and swing apart, sooner than they came together, then on past where they hang and back. Meanwhile the figure looks somewhere else, eyes first. People whose arms do not reach round them do something else instead.

The arms hang, take up the first use for about half a minute, hang again, and so on. Seeds start at different points, so a row of people does different things. `createIdleLife({ standing, way: 1 })` stays with the first use, `way: 0` lets the arms hang.

For a phone in the hand, give the plan to the phone: [`createPhoneInteraction(human, phone, { seed: 12, standing })`](phones.md). It holds the phone, looks at it and stands the same way.

The hands hold on while the figure breathes and shifts its weight. Once a [mixer](#share-the-figure-between-layers) needs an arm, or the feet, they let go by themselves in about a second. With a claim made ahead of time they start early, so the arm is free when the claim has faded in. In a live session they start with the claim, and a reach waits until its hand is clear of the other arm, out from behind the back or out of the pocket. A wrist target or arm controls in the pose itself take the arm as far as the target's `weight` or `armShare` says, so fade those in. Fingers come along in the pose as `fingers`.

### On a ramp, a kerb or a stair

Tell `planStanding` about the ground and each foot finds its own height and slope. The soles lie flat on it, the higher knee bends, the lower leg carries, and the body stays upright.

```js
const ground = (x, z) => z > .3 ? .15 : 0; // height in metres: a kerb 30 cm ahead
const mark = { root: { x: 0, z: 0, yaw: 0 }, surfaceY: 0 };
const standing = planStanding(human, { seed: 12, ground, mark, leftFoot: { position: { x: .1, z: .45 }, yaw: 0 } });
const idle = createIdleLife({ seed: 12, standing });

function draw(seconds) {
  human.setPose(idle.sample(seconds, { pose: mark }).pose);
}
```

- `ground` is a height callback, or an object with `height(x, z)`, in world metres.
- `mark` is the pose entry that says where the figure stands. Pass the same one to `sample`, with `surfaceY` at the height of the ground there.
- `leftFoot` and `rightFoot` put an ankle at `position`, with `yaw` in radians and positive to the right, as in a walk. A foot that you leave out goes where the stance wants it, or to the closest place that holds the whole sole.

### When to plan

Planning takes 1 to 3 seconds for each use, so do it while the figure loads. `uses: 0` plans only the stance, in under a millisecond, and works on any figure. A new outfit, bag or place on uneven ground needs a new plan.

## Ordinary ways to sit

`planSitting` sits a figure down on a chair, a stool or a bench, each in a way of its own.

```js
import { createIdleLife, planSitting } from 'parametric-human/solvers';

const { pose } = planSitting(human, { seed: 12, seat: .45 });
const idle = createIdleLife({ seed: 12 });

function draw(seconds) {
  human.setPose(idle.sample(seconds, { pose }).pose);
}
```

`seat` is the height of the seat in metres above the floor, which lies at height 0. The hips are over `root`, so the seat goes under them. Both soles lie flat on the floor, and on a seat that is too high for the legs the heels come up. The seed picks which foot is ahead, how far the knees are apart, how the back curves, where the head goes and what the hands do. Two hands never lie alike.

| `hands` | | Picked |
| --- | --- | --- |
| `thighs` | One on each thigh | Often |
| `lap` | One on the back of the other, in the lap | Often |
| `clasp` | Folded on the belly | Often, against a backrest. Also when a wide trunk or short arms keep the hands off the lap |
| `between` | The figure leans forward, the forearms on the thighs, and one hand holds the other between the knees | By people who don't lean back or wear a skirt |
| `crossed` | The arms are folded | Seldom |
| `armrests` | On one armrest or both | Mostly, on a chair that has them |

Name one of them as `hands` to choose it. `legs` takes one of these:

| `legs` | |
| --- | --- |
| `even` | Both feet under the knees |
| `forward` | One foot ahead |
| `split` | One foot ahead, the other tucked back |
| `tucked` | Both feet back under the seat |
| `ankles` | The ankles crossed, not picked with a skirt |
| `knee_over_knee`, `ankle_over_knee` | One leg over the other, never picked by a seed. See [crossed legs, desks and sofas](sitting.md) |
| `together` | The knees together, most often with a skirt |
| `wide` | The knees apart, not picked with a skirt |

Without a backrest nobody leans back: the shoulders stay over the hips or a little in front of them. For a chair, pass how far its back leans in degrees, and how far behind `root` its front is at the height of the seat, in metres. Most people then slide back until they touch it and rest against it, some of them slumped. The result's `pose.root` says where the hips went. `armrests` gives the front end of the top of each in the world:

```js
planSitting(human, { seed: 12, backrest: { lean: 10, behind: .17 }, armrests: { left: [.27, .67, .2], right: [-.27, .67, .2] } });
```

To place the hands yourself, set [`handRest`](../CONTRACT.md#pose-entries) in the pose.

## Share the figure between layers

Speech, gestures, sign language and tasks each need some of the body while idle motion keeps the rest alive. `createChannelMixer` records who owns which channel and when. Idle motion and [emotions](facial-expression.md) fill whatever nobody owns.

```js
import { createChannelMixer, createEmotionTimeline } from 'parametric-human/solvers';

const mixer = createChannelMixer({ layers: {
  task: { priority: 1, wander: 1 },
  speech: { priority: 2, undertone: .2 },
  nods: { priority: 3, mode: 'add' },
} });
const moods = createEmotionTimeline({ seed: 12, initial: 'contentment' });
moods.feel(4, 'curious_quirk');
mixer.claim('speech', { channels: ['mouth'], at: 1.2, until: 3.4 });
mixer.claim('nods', { channels: ['head'], at: 1.2, until: 3.2 });
const pointing = mixer.claim('task', { channels: ['arm_r', 'gaze', 'head'], at: 2 });
pointing.release(5);

function draw(seconds) {
  const frame = idle.sample(seconds, { face: moods.sample(seconds), mixer, layers: {
    speech: t => ({ morphs: { jaw_open: .2 + .15 * Math.sin(12 * t) } }),
    nods: t => ({ joints: { head: { pitch: 3 * Math.sin(5 * t) } } }),
    task: { joints: { shoulder_r: { raise: 75 }, elbow_r: { flex: 10 } }, gaze: { target: [-.6, 1.4, 2], headShare: .6 } },
  } });
  human.setPose(frame.pose);
}
```

- **Layers** return part of a [pose entry](../CONTRACT.md#pose-entries), as an object or as a function of time that runs only while the layer owns something. Placement on the support (`surfaceY`, `seat`, `base`, `scale`) belongs to the base pose, and a layer that sets it gets an error. `replace` layers take a channel over. `add` layers offset whatever is there: a nod also shows on a head that follows a target, and a beat on an arm that hangs freely. The higher `priority` wins, and of two equal claims the later one. A claim can set its own `priority`.
- **Claims** name regions, single joints or expression targets. Fades start at `at` and `until`. Omit `until` and call `release(seconds)` when the end is not known yet. `weight: 0.8` lets a fifth of the mood show through. `fadeIn` and `fadeOut` override the defaults: `CHANNEL_REGIONS` lists the seconds for taking a region over, and letting go takes twice as long. An expression returns over 0.5 to 0.9 s.
- **An owner speaks for its whole region.** Channels it leaves out go to rest, so pressed lips cannot leak into a spoken vowel. `root`, `blood`, `pupilSize` and `controls` keep their values unless the owner sets them.
- **A smile survives speech.** `undertone` is the share of the mood’s smile that stays in the corners of the mouth and the cheeks while the layer owns the mouth. The smile fades to that share over the first 1.6 s, and `expr_smile_social_l` and `_r` give way further while the lips round, as in *oh*. For speech, .2 leaves the vowels their shape. Set it on a layer or a claim (default 0). Jaw and tongue remain the owner’s alone.
- **Strong feelings show in a speaking mouth.** From half strength on, more of a felt smile stays, and at full strength half of it with `undertone: .2`. So does half of a laugh, and the eyes stay narrow. Half of the raised lip of anger and of the chin pushed up before tears stays as well, less while the lips round and nothing while they shut or touch the teeth.
- **A held arm stays alive.** `wander` is the share of a raised arm’s natural unsteadiness that stays while the layer owns it. Set it on a layer or a claim. The default 0 keeps signs and contacts exact.
- **Several gestures** can share a layer. List them in `layers: { task: { frames: ['point', 'wave'] } }`, pass both to `sample` and choose one with `claim('task', { frame: 'wave', … })`. Overlapping claims cross over.
- **Hand-over** keeps position, speed and acceleration continuous, also when a claim is released during its own fade-in. Release a claim before it starts to cancel it. A free arm leaves its hang and returns to it without a jump. When a layer moves the head but not the gaze, the eyes stay on their target, up to a comfortable 20°.

| Selector | Channels |
| --- | --- |
| `mouth`, `brows`, `eyelids`, `nose`, `throat`, or `face` for all five | Expression targets, sorted by the body part in their name, such as `expr_brow_raise` or `browInnerUp`. `mouth` also covers the [`tongue`](mouth.md#tongue). |
| `blood` | [`blood`](skin.md#blood): `blush`, `heat` and `pallor`. `face` covers it too. |
| `gaze` | `gaze`, `eyes` and `pupilSize` |
| `head`, `spine`, `pelvis`, `torso`, `legs`, `root` | Joint controls and placement. `torso` is spine and pelvis. |
| `arm_l`, `arm_r`, `arms`, `shoulders` | Shoulder, elbow and wrist controls |
| `hand_l`, `hand_r`, `hands` | Wrist targets `{ position, quaternion, … }` in `pose.hands`, each with a `weight` for the arm solver, and finger joints |
| `controls` | Plugin inputs. Numbers fade, switches flip halfway. |
| `other` | Targets whose name says nothing about the face, such as `height_delta` |
| `expr_brow_raise`, `elbow_l`, … | One target, joint or control |

Place targets of your own with `createChannelMixer({ regions: { glow: 'brows' } })`. `mixer.layer(name, options)` declares a layer later on.

`mixer.owned(channel, seconds)` returns the share of a channel that is taken, from 0 to 1, and `mixer.owners(channel, seconds)` the share of each layer. Use them to quieten a solver of your own. `mixer.mix(seconds, pose, layers)` does the mixing without idle motion. If no hand-over is needed, `idle.sample(seconds, { pose, face, owned: ['mouth', 'brows'] })` protects those channels of `pose`.

### Hands that reach

A layer can own a hand and say where the wrist goes. Hips and chest counter the reach, and `planArmMotion` turns the mixed targets into [smooth arms](solvers.md#arms-in-motion):

```js
import { Vector3 } from 'three';
import { createHelperDriver } from 'parametric-human';
import { planArmMotion } from 'parametric-human/solvers';

const driveHelpers = createHelperDriver(human);
mixer.claim('task', { channels: ['hand_l'], at: 1, until: 3 });
const layers = { task: { hands: { hand_l: { position: [.06, 1.25, .2], palmNormal: [0, 0, -1], fingerDir: [-1, .15, 0] } } } };
const frame = seconds => idle.sample(seconds, { mixer, layers }).pose;
const arms = planArmMotion(human.skeleton, t => frame(t).hands, { to: 5, pose: t => human.setPose(frame(t)) });

function draw(seconds) {
  human.setPose(frame(seconds));
  arms.solve(seconds);
  driveHelpers();
}
```

Check `arms.unreachable` before playback. For a wrist target fixed in the room, the arm may have to bend farther than the elbow allows. For each affected side (`left` or `right`) the plan reports the largest shortfall over a millimetre as `{ at, short }`, in seconds and metres. Move that target farther from the shoulder and plan again. Playing through the shortfall can make the elbow jump.

A hand to the ear, the cheek, the hair or the glasses belongs on the head. The head moves as the figure breathes, shifts its weight and leans into the reach, so a point in the room that was beside the ear can end up inside the neck. Give such a target `frame: 'head'`, with the place and the directions in the space of that joint.

```js
human.setPose({});
human.root.updateMatrixWorld(true);
const { head, eye_l } = human.bones, eye = eye_l.getWorldPosition(new Vector3());
const inHead = head.matrixWorld.clone().invert(), turn = (x, y, z) => new Vector3(x, y, z).transformDirection(inHead).toArray();
const ear = { frame: 'head', position: head.worldToLocal(new Vector3(.13, eye.y - .13, eye.z - .06)).toArray(), // the wrist
  palmNormal: turn(-1, 0, .1), fingerDir: turn(-.15, 1, -.25) };
layers.task.hands.hand_l = ear; // before planArmMotion
```

### Record, seek and replay

Claims and moods are kept as events in time. A frame depends on the events up to that moment and on nothing that was drawn before. Pass `seekable: true` to `createIdleLife` or `createPortraitAttention` to keep viewer events and interactions as well. Frames can then be drawn in any order, at any rate and on another machine.

In a live session, pass `live: true` to the mixer. A claim or release that arrives late then starts from the last frame drawn instead of jumping, and the log keeps the time it really started.

`mixer.log` and `moods.log` are plain JSON. Restore a session with `createChannelMixer({ layers, log })` and `createEmotionTimeline({ seed, initial, entries: log })`. Add moods and viewer events in order of time. Claims can be added in any order. After a restore, `mixer.open()` returns the handles of claims that nobody has released yet. Finished claims cost no frame time.

### Arrive and stand

Give the walk the stance it ends in. Its last two steps then land where that stance has its feet, one a little ahead of the other and both turned out, and the leg that likes to carry closes the walk.

```js
import { createArrival, planFootsteps, planStanding } from 'parametric-human/solvers';

const seed = 12, targetPos = { x: 0, z: 4 }, targetYaw = 0;
const standing = planStanding(human, { seed });
const route = planFootsteps({ skeleton: human.skeleton, targetPos, targetYaw, seed, standing });
const arrival = createArrival(human, { route, seed });

function draw(seconds) {
  arrival.pose(seconds); // from the first step for as long as you like
}
```

Hips, trunk and arms go over into the stance from the moment the braking foot is down (`arrival.start`) until about a second and a half after the last footfall (`arrival.end`). The weight comes to rest on the favourite leg and the hands set out for what they do while the last foot still lands, so nothing starts a second time.

- `pose(seconds, state)` writes the whole figure, helper joints included. `state` is what `createIdleLife`’s `sample` takes, such as a face, and it returns the same result.
- `createArrival` takes the options of `createIdleLife` as well. The idle motion it runs on is `arrival.idle`, for `setViewer` and `noteInteraction`.
- On a slope, a kerb or a stair, give `planStanding` and `planFootsteps` the same `ground`, and `planStanding` the place where the walk ends: `mark: { root: { ...targetPos, yaw: -targetYaw }, surfaceY }`, with the height of the ground there. A walk counts right turns as positive, a pose left ones. The hips come down for the lower foot all through its step.
- It works for a few steps, a step aside and a turn on the spot as well.

A walk without a stance ends with both feet side by side. Hold its last pose with `evaluateLocomotionPose(human.skeleton, route, route.duration)`.

## Natural variability

People never hold quite still and never repeat a movement exactly. These samplers give the same value for the same seed and time, in any order and in every browser.

| Sampler | Result |
| --- | --- |
| `samplePosturalSway(seconds, { seed, amount })` | Sway of the centre of mass, `x` to the left and `z` forward, and of the `pressure` point under the feet, in metres |
| `sampleStance(seconds, { seed, restlessness, habit, stays, fidgets })` | `load` from −1 (right leg) to 1 (left leg), and `moving` from 0 to 1 while it changes. `stays` is the share of shifts that end with the weight between the legs, 0.18 by default. `fidgets` is how many times the weight goes off and comes back for each shift, 4 by default. |
| `sampleHandTremor(seconds, { seed, side, load, support })` | Offsets of a hand held in the air: `position` in metres and `rotation` in radians, three axes each. `side` is `'left'` or `'right'`, and `load` is what it holds in kilograms. `support` from 0 to 1 steadies it. |
| `sampleGait(step, { seed })` | Fractions by which one step differs in `duration`, `length`, `width` and arm `swing`, and `yaw` of the foot in degrees |
| `sampleMotorNoise(seconds, { seed, channel, slowest, fastest, fall })` | 1/f noise of unit variance with its `velocity` and `acceleration`, for anything else |

Add a hand offset to the target of an arm that holds a phone, a cup or a pointer:

```js
import { sampleHandTremor } from 'parametric-human/solvers';

function steadyTarget(seconds, [x, y, z]) {
  const { position } = sampleHandTremor(seconds, { seed: 12, side: 'right', load: .3 });
  return [x + position[0], y + position[1], z + position[2]];
}
```

`planFootsteps({ skeleton, targetPos, seed: 12 })` varies a walk from step to step. The route, the last footprints and the feet on the ground stay exact. `variability` scales the differences and 0 gives even steps.

### Measurements behind the motion

| Motion | Measured in people | Here, median of seeds |
| --- | --- | --- |
| Pressure point, forward and back | 3.6 mm (2.8–4.7) | 3.5 mm |
| Pressure point, side to side | 2.2 mm (1.5–2.9) | 2.1 mm |
| Speed of the pressure point | 8.3 mm/s (7.0–11.1) | 8.5 mm/s |
| Rise of the upper chest with a quiet breath | 1.9 mm (±1.1) | 2.9 mm |
| Abdomen forward with a quiet breath | 4.8 mm (±2.6) | 5.3 mm |
| Variation of stride time over an hour | 1.4–1.9 % | 1.6 % |
| Memory of the stride (DFA exponent, 0.5 is none) | 0.86–0.97 | 0.95 |

- **Stance.** The place of the feet follows [McIlroy and Maki (1997)](https://doi.org/10.1016/S0268-0033%2896%2900040-X): 17 cm between the heels and 14° between the feet on average over 262 people, with wide differences from one to the next. People who wait stand less evenly than people who are measured, so here it is 19 cm and 23°. That the weight mostly rests on one leg, and which, varies as much: in 15 minutes of relaxed standing it was shared unevenly by 33 % on average in women and 17 % in men ([Prado-Rico and Duarte 2019](https://pubmed.ncbi.nlm.nih.gov/31088256/), [Prado-Rico 2015](https://teses.usp.br/teses/disponiveis/39/39132/tde-11052015-103821/en.php)). How arms hang and what hands do are drawn from looking at people. No measurements were found.
- **Sitting.** The pelvis rolls back and the lower back loses most of its hollow, as in [50 adults measured standing and sitting](https://doi.org/10.1007/s00776-012-0281-1). How far knees are apart, where feet go and what hands do are drawn from looking at people.
- **Standing.** Standard deviations and quartiles from 47 healthy adults under 40 with eyes open, one minute each, in the [Human Balance Evaluation Database](https://physionet.org/content/hbedb/1.0.0/) ([Santos and Duarte 2016](https://doi.org/10.7287/peerj.preprints.2162v1)). The octaves of the noise are fitted to their mean spectrum. That the centre of mass rests 4.8 cm ahead of the ankles and the hips 6.2 cm follows [Hasegawa (2017)](https://doi.org/10.1111/joa.12586), 136 adults on a force plate. That people shift, fidget and drift follows [Duarte and Zatsiorsky (1999)](https://pubmed.ncbi.nlm.nih.gov/9924098/). How often is an animation choice.
- **Breathing.** Means and standard deviations of 15 seated men ([PMC5300799](https://pmc.ncbi.nlm.nih.gov/articles/PMC5300799), Table 3). The chest moves within one standard deviation above the mean, so that a breath shows through a shirt.
- **Walking.** `planFootsteps` over 4.3 km against ten one-hour walks in the [Long-term Recordings of Gait Dynamics](https://physionet.org/content/umwdb/1.0.0/) ([Hausdorff et al. 1996](https://pubmed.ncbi.nlm.nih.gov/8727526/)). Step length varies by about 2 % and step width by about 15 % ([Collins and Kuo 2013](https://pmc.ncbi.nlm.nih.gov/articles/PMC3756042/)).
- **Hands.** Physiological tremor lies between 7 and 11 Hz ([Lakie et al. 2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4594250/)). Its size of about 0.07 mm and the slower drift of about 1 mm are animation choices.

Both databases are published on PhysioNet under the [Open Data Commons Attribution License](https://opendatacommons.org/licenses/by/). The package contains statistics derived from them, no recordings.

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
- `sampleEyeLife(seconds, { seed, blinkRateScale, roam })` returns `{ eyes, blink }` with saccades, slow drift and occasional double blinks. By default the look keeps to one point, as for a portrait. `roam: 1` lets it go to a new place every second or two, 3.4° from the last one on average; people looking at a scene make steps of 2–4° (Henderson and Hollingworth 1998). `createIdleLife` does so with a `standing` plan, between glances at the viewer. `blinkRateScale` controls spontaneous blink frequency independently of fixation timing (default 1, off at 0). A facial score overrides the idle sampler’s rate.
- Both controllers allow seeking after the latest event. To seek earlier, pass `seekable: true` or call `reset()` and replay events in order.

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

The [facial score](facial-expression.md) supplies morphs, blink rate, head motion and gaze. `idle.sample` converts the score’s positive-up gaze pitch and leaves the smile to the score. For automatic breathing, omit `breath` and pass `exertion` and `arousal` to `idle.sample`, as numbers that stay the same or [over time](#timing-and-units). It incorporates gasp, laugh, yawn and sigh cues.

### Timing and units

`sampleBreathing(seconds, state)` samples the breath and the pulse at any second. `exertion` and `arousal` clamp to 0–1. For levels that change, pass a timeline or a function of seconds instead of a number:

```js
const exertion = [{ at: 0, value: 0 }, { at: 20, value: .8 }, { at: 60, value: .8 }, { at: 180, value: 0 }];
human.setPose(idle.sample(90, { exertion }).pose);
```

A timeline goes straight from one entry to the next and holds its ends. Both forms add up the rate from second 0, so breath and pulse speed up and slow down without a jump, and every second can be sampled by itself. Keep one function for the whole scene, since its sums are kept with it, and give it seconds within a day of 0. A number that differs from call to call belongs in `stepBreathing`: here it would rephase the whole performance.

Optional `breathPhase` and `pulsePhase` override the clocks in turns, `breathOffset` moves the breath on by a share of a turn, and `breathDepth` scales the excursions. Idle motion varies the rate and depth of its own breaths.

| Output | Units |
| --- | --- |
| `phase`, `pulsePhase` | Turns |
| `breathsPerMinute`, `beatsPerMinute` | Cycles per minute |
| `inflation`, `pulse` | Normalized amplitudes |
| `abdomen`, `chest`, `lift` | Metres |
| `jolt` | Metres. How far a burst of laughter tosses the shoulders |

For effort that is only known as it happens, `stepBreathing(previous, dt, state)` integrates successive rates without restarting the cycle. Pass current numbers at each step.

`solveSoftTissue(skeleton, state, dt)` reads the posed spine and its inverse bind. `state.acceleration` accepts a world-space triple or `Vector3` in m/s² excluding gravity. The result gives torso-relative `offset` (m) and `velocity` (m/s). Keep `state.previous` per figure for damping. Missing history, zero `dt` or a gap over two seconds resets the sample to equilibrium.

`createTissueMotion(meshes)` fits one layer per mesh after assembly. Include both LODs and any close-fitting skinned garments. Call `apply(breath, soft)` after posing, `apply()` to clear offsets and `dispose()` before disposing the figure. `soft` is optional.

The layer requires an upright bind pose and relative morphs. Only the position buffer changes. The layer leaves normals unchanged and skips clothing collisions.

### Getting the breath back

After a run or a flight of stairs, breath and heartbeat fall quickly at first and then slowly. `planRecovery` lays out the breaths one by one, and `sampleRecovery` gives the breath at any second, for scrubbing and for offline frames.

```js
import { planRecovery, sampleRecovery } from 'parametric-human/solvers';

const recovery = planRecovery({ exertion: .9, at: 4, seed: 7 }); // the effort ends at second 4
function catchBreath(seconds) {
  const breath = sampleRecovery(recovery, seconds);
  human.setPose(idle.sample(seconds, { pose: { ...pose, morphs: { ...pose.morphs, ...breath.morphs } }, breath }).pose);
}
```

- `exertion` from 0 to 1 is how hard it was. Up to second `at` the figure goes on breathing at that rate.
- `fitness` from 0 to 1 is how quickly somebody recovers. 0.5 is ordinary, 1 takes half as long and 0 half as long again.
- Now and then a deep breath with a long way out comes between the others, less often as the breath calms. `sighs` scales how many, up to 3, and 0 leaves them out. `seed` picks the breaths.
- `sampleRecovery` returns the outputs [above](#timing-and-units), `exertion`, what is left of the effort, for [`sampleBloodFlow`](skin.md#blood), `slump` from 0 to 1, how far a spent body hangs forward, which `createIdleLife` adds to the trunk and shoulders, and `sigh`, true during a deep breath. Its `morphs` open the mouth while the nose is not enough. The shoulders and the upper chest work hard at first and hand over to the belly.
- `recovery.end` is the second from which the breath is at rest. The plan is plain data.

After hard exercise adults were down to 1/e of the extra ventilation in 125 ± 37 s ([Armon and others 1991](https://doi.org/10.1203/00006450-199104000-00007)) and of the extra heartbeats in 66 ± 12 s, best described by two exponentials with 44 and 120 s ([Joseph and others 2023](https://ijpp.com/exponential-modelling-of-heart-rate-recovery-after-a-maximal-exercise/)). The figure takes 124 and 66 s. The size and number of the deep breaths are animation choices.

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
